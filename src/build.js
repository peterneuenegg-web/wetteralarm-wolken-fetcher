// Einen Lauf laden, prüfen und umrechnen: Kartenbilder (WebP) plus Werte an den Stationen.
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const { request } = require('./http');
const stac = require('./stac');
const grib = require('./grib');
const grid = require('./grid');
const { encodeValues, encodeDisplay } = require('./image');

const vars = Object.keys(cfg.variables);
const round1 = x => Math.round(x * 10) / 10;

async function pool(jobs, n) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < jobs.length) await jobs[i++](); }));
}

// Gitterkonstanten werden nur bei neuer Gitter-UUID geladen
async function mapping(name, model, uuid, stations) {
  const file = path.join(cfg.cacheDir, `${name}-constants-${uuid}.grib2`);
  const cached = fs.existsSync(file);
  const buf = cached ? fs.readFileSync(file) : await stac.constants(model);
  let lat, lon, hsurf;
  for (const m of grib.messages(buf)) {
    if (m.discipline !== 0) continue;
    if (m.uuid !== uuid) throw new Error('Gitter-UUID der Konstanten passt nicht');
    if (m.category === 191 && m.number === 1) lat = grib.values(m);
    if (m.category === 191 && m.number === 2) lon = grib.values(m);
    if (m.category === 3 && m.number === 6) hsurf ??= grib.values(m);
  }
  if (!lat || !lon || !hsurf) throw new Error('CLAT/CLON/HSURF fehlen');
  if (!cached) fs.writeFileSync(file, buf);
  const at = width => grid.buildMapping(lat, lon, cfg.bounds, width);
  const points = grid.pointMapping(lat, lon, cfg.bounds, stations);
  return { values: at(model.width), display: at(model.displayWidth), points, heights: grid.resample(points, hsurf) };
}

function check(m, run, hour, v) {
  const want = cfg.variables[v];
  if (m.discipline !== 0 || m.category !== want.category || m.number !== want.number || String(m.surfaces) !== String(want.surfaces)) throw new Error(`${v} +${hour}: falscher Parameter`);
  if (m.ref !== Date.parse(run) || grib.leadMinutes(m) !== hour * 60) throw new Error(`${v} +${hour}: falsche Zeit`);
  if (m.product !== 1 || m.member !== 0) throw new Error(`${v} +${hour}: kein Control-Member`);
}

const dirName = (name, run) => `${name}_${run.replace(/\D/g, '').slice(0, 10)}`;

// Neuester vollständiger Lauf (ohne Download der Felder)
const latestRun = name => stac.latestCompleteRun(cfg.models[name], vars, cfg.lookbackHours);

// found: Ergebnis von latestRun; stations: [{ id, lat, lon }]
async function buildModel(name, found, { maxHours = 120, stations = [] } = {}) {
  const model = cfg.models[name];
  const { run, hours, items } = found;
  const count = Math.min(hours, maxHours + 1);
  const dir = dirName(name, run);
  const tmp = path.join(cfg.outDir, dir + '.tmp'); // erst am Schluss umbenannt
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  console.log(`${name}: Lauf ${run}, ${count} Schritte, ${stations.length} Stationen`);
  let mapP, uuid, bytes = 0, down = 0, files = 0;
  const series = stations.map(() => []);
  const jobs = [];
  for (let h = 0; h < count; h++) jobs.push(async () => {
    const fields = {}, shown = {}, atPoints = {};
    let map;
    await Promise.all(vars.map(async v => {
      const buf = await request(items[v].get(h).href);
      const [m] = grib.messages(buf);
      check(m, run, h, v);
      uuid ??= m.uuid;
      if (m.uuid !== uuid) throw new Error('Gitter wechselt innerhalb des Laufs');
      map = await (mapP ??= mapping(name, model, uuid, stations));
      const cells = grib.values(m);
      fields[v] = grid.resample(map.values, cells);
      shown[v] = grid.resample(map.display, cells);
      atPoints[v] = grid.resample(map.points, cells);
      down += buf.length;
    }));
    shown.view = grid.visible(shown, cfg.weights);
    atPoints.view = grid.visible(atPoints, cfg.weights);
    stations.forEach((_, i) => {
      series[i].push({ lead: h, ...Object.fromEntries(Object.entries(atPoints).map(([k, a]) => [k, round1(a[i])])) });
    });
    const save = async (f, image) => {
      const buf = await image;
      fs.writeFileSync(path.join(tmp, `${f}_${String(h).padStart(3, '0')}.webp`), buf);
      bytes += buf.length;
      files++;
    };
    await Promise.all([
      ...vars.map(v => save(v, encodeValues(fields[v], map.values.width, map.values.height, cfg.levelStep))),
      ...Object.entries(cfg.layers).map(([l, f]) => save(l, encodeDisplay(shown[f], map.display.width, map.display.height, cfg.displayQuality))),
    ]);
  });
  await pool(jobs, cfg.concurrency);
  const map = await mapP;
  fs.rmSync(path.join(cfg.outDir, dir), { recursive: true, force: true });
  fs.renameSync(tmp, path.join(cfg.outDir, dir));
  console.log(`${name}: Download ${(down / 1e6).toFixed(0)} MB, Ausgabe ${(bytes / 1e6).toFixed(1)} MB, Ø ${(bytes / files / 1e3).toFixed(0)} kB pro Bild`);
  const points = stations.map((s, i) => ({ id: s.id, model_height: Math.round(map.heights[i]), hours: series[i].sort((a, b) => a.lead - b.lead) }));
  return { run, hours: count, dir, points };
}

module.exports = { latestRun, buildModel, vars };
