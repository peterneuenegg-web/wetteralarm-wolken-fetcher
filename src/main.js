// Einstieg: neue ICON-Läufe erkennen, umrechnen und an Wolkenkarte und Wolkenabgleich übergeben.
// Umgebung siehe README. Ohne Ingest-URLs (lokal) wird nur gerechnet und nach OUT_DIR geschrieben.
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const { allowUrl } = require('./http');
const { latestRun, buildModel, vars } = require('./build');
const { call, uploadMap, postPoints } = require('./upload');

const env = (k, d = '') => (process.env[k] ?? d).trim();
const MAP_URL = env('MAP_INGEST_URL'), MAP_TOKEN = env('MAP_INGEST_TOKEN');
const CMP_URL = env('ABGLEICH_INGEST_URL'), CMP_TOKEN = env('ABGLEICH_INGEST_TOKEN');
const DRY = env('DRY_RUN') === 'true', FORCE = env('FORCE') === 'true';
const MODELS = env('MODELS', 'ch1,ch2').split(',').map(s => s.trim()).filter(Boolean);
const MAX_HOURS = Number(env('MAX_HOURS', '120'));

async function stations() {
  if (CMP_URL) return (await call(CMP_URL, CMP_TOKEN, 'stations')).stations;
  const file = env('STATIONS_FILE');
  return file ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
}

// Status der Gegenseite; bei Fehler gilt "unbekannt", dann wird neu übergeben
async function status(url, token) {
  if (!url) return null;
  try { return (await call(url, token, 'status')).models || {}; } catch (e) { console.warn('Status nicht lesbar:', e.message); return {}; }
}

function writeLocalIndex(models) {
  const file = path.join(cfg.outDir, 'index.json');
  let index = { models: {} };
  try { index = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* erster Lauf */ }
  for (const [name, m] of Object.entries(models)) index.models[name] = { run: m.run, hours: m.hours, dir: m.dir };
  Object.assign(index, { generated: new Date().toISOString(), bounds: cfg.bounds, layers: Object.keys(cfg.layers), variables: vars });
  fs.writeFileSync(file + '.tmp', JSON.stringify(index));
  fs.renameSync(file + '.tmp', file);
  const keep = new Set(Object.values(index.models).map(m => m.dir));
  for (const d of fs.readdirSync(cfg.outDir)) if (/^ch[12]_\d{10}(\.tmp)?$/.test(d) && !keep.has(d)) fs.rmSync(path.join(cfg.outDir, d), { recursive: true });
}

(async () => {
  const t0 = Date.now();
  for (const u of [MAP_URL, CMP_URL]) if (u) allowUrl(u);
  if ((MAP_URL && !MAP_TOKEN) || (CMP_URL && !CMP_TOKEN)) throw new Error('Token fehlt');
  fs.mkdirSync(cfg.cacheDir, { recursive: true });
  fs.mkdirSync(cfg.outDir, { recursive: true });
  const list = await stations();
  const [mapState, cmpState] = await Promise.all([status(MAP_URL, MAP_TOKEN), status(CMP_URL, CMP_TOKEN)]);
  const built = {};
  let failed = 0;
  for (const name of MODELS) {
    if (!cfg.models[name]) throw new Error('unbekanntes Modell ' + name);
    const found = await latestRun(name);
    const needMap = !!MAP_URL && (FORCE || mapState?.[name]?.run !== found.run);
    const needCmp = !!CMP_URL && (FORCE || cmpState?.[name]?.run !== found.run);
    if ((MAP_URL || CMP_URL) && !needMap && !needCmp) {
      console.log(`${name}: Lauf ${found.run} ist schon übergeben`);
      continue;
    }
    built[name] = await buildModel(name, found, { maxHours: MAX_HOURS, stations: list });
    if (DRY) continue;
    // Ein Ziel darf ausfallen, ohne das andere zu blockieren
    if (needMap) await uploadMap(MAP_URL, MAP_TOKEN, name, built[name]).catch(e => { failed++; console.error(`${name}: Karte nicht übergeben: ${e.message}`); });
    if (needCmp && list.length) await postPoints(CMP_URL, CMP_TOKEN, name, built[name]).catch(e => { failed++; console.error(`${name}: Stationswerte nicht übergeben: ${e.message}`); });
  }
  if (Object.keys(built).length) writeLocalIndex(built);
  if (DRY) fs.writeFileSync(path.join(cfg.outDir, 'points.json'), JSON.stringify(Object.fromEntries(Object.entries(built).map(([k, b]) => [k, { run: b.run, stations: b.points }]))));
  console.log(`fertig in ${((Date.now() - t0) / 1e3).toFixed(0)} s`);
  if (failed) process.exit(1);
})().catch(e => { console.error(e.message); process.exit(1); });
