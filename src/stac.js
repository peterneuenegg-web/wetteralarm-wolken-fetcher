// Läufe und Download-Links über die STAC-API (Fallen siehe docs/DATEN.md §6).
const { request } = require('./http');

const API = 'https://data.geo.admin.ch/api/stac/v1';

// Alle Control-Felder eines Laufs: Map Vorhersagestunde -> signierter Download-Link
async function listRun(collection, variable, runIso) {
  const name = variable.toUpperCase();
  const base = { collections: [collection], 'forecast:variable': name, 'forecast:perturbed': false, 'forecast:reference_datetime': runIso, limit: 100 };
  const found = new Map();
  let body = base;
  for (let page = 0; page < 10; page++) {
    const j = JSON.parse(await request(API + '/search', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    for (const f of j.features) {
      const p = f.properties;
      if (Date.parse(p['forecast:reference_datetime']) !== Date.parse(runIso) || p['forecast:variable'] !== name || p['forecast:perturbed']) continue;
      const m = /^P(\d+)DT(\d+)H00M00S$/.exec(p['forecast:horizon']);
      const asset = Object.values(f.assets).find(a => a.href.includes('-ctrl.grib2'));
      if (!m || !asset) continue;
      const hour = Number(m[1]) * 24 + Number(m[2]);
      // Duplikate kommen vor: das zuletzt erzeugte Item gewinnt
      const prev = found.get(hour);
      if (!prev || prev.created < p.created) found.set(hour, { href: asset.href, created: p.created });
    }
    const next = (j.links || []).find(l => l.rel === 'next');
    if (!next) return found;
    body = { ...base, ...next.body }; // der Cursor allein verliert die Filter
  }
  throw new Error('STAC: zu viele Seiten');
}

// Neuester Lauf, bei dem alle Variablen lückenlos vorliegen
async function latestCompleteRun(model, variables, lookbackHours, now = Date.now()) {
  const every = model.runEvery * 36e5;
  for (let t = Math.floor(now / every) * every; t > now - lookbackHours * 36e5; t -= every) {
    const run = new Date(t).toISOString().replace('.000Z', 'Z');
    const items = {};
    let ok = true;
    for (const v of variables) {
      items[v] = await listRun(model.collection, v, run);
      for (let h = 0; h < model.steps; h++) ok = ok && items[v].has(h);
      if (!ok) break;
    }
    if (!ok) continue;
    let hours = model.steps; // CH1 03 UTC läuft länger als 33 h
    while (variables.every(v => items[v].has(hours))) hours++;
    return { run, hours, items };
  }
  throw new Error('kein vollständiger Lauf für ' + model.collection);
}

async function constants(model) {
  const j = JSON.parse(await request(`${API}/collections/${model.collection}/assets`));
  const a = j.assets.find(x => x.id === model.asset);
  if (!a) throw new Error('Gitterkonstanten fehlen');
  return request(a.href);
}

module.exports = { latestCompleteRun, constants };
