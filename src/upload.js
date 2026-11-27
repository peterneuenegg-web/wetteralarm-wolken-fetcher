// Übergabe an die Backends: Kartenbilder an die Wolkenkarte, Stationswerte an den Wolkenabgleich.
// Das Token steht nur im Header und erscheint in keiner Fehlermeldung.
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const { request } = require('./http');

const auth = token => ({ 'X-Ingest-Token': token });
const json = buf => JSON.parse(buf.toString('utf8'));

function call(url, token, action, { method = 'GET', body, headers = {}, timeout } = {}) {
  const u = new URL(url);
  u.searchParams.set('action', action);
  return request(u.href, { method, body, headers: { ...auth(token), ...headers }, timeout }).then(json);
}

const postJson = (url, token, action, data) =>
  call(url, token, action, { method: 'POST', body: JSON.stringify(data), headers: { 'content-type': 'application/json' } });

async function pool(jobs, n) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < jobs.length) await jobs[i++](); }));
}

// Protokoll: begin -> put je Stunde (alle Felder) -> commit; erst commit macht den Lauf sichtbar
async function uploadMap(url, token, name, built) {
  const files = [...Object.keys(cfg.layers), ...Object.keys(cfg.variables)];
  const base = { model: name, run: built.run, hours: built.hours };
  await postJson(url, token, 'begin', base);
  const jobs = Array.from({ length: built.hours }, (_, h) => async () => {
    const form = () => {
      const f = new FormData();
      f.set('model', name);
      f.set('run', built.run);
      f.set('hour', String(h));
      for (const k of files) {
        const buf = fs.readFileSync(path.join(cfg.outDir, built.dir, `${k}_${String(h).padStart(3, '0')}.webp`));
        f.set(k, new Blob([buf], { type: 'image/webp' }), `${k}.webp`);
      }
      return f;
    };
    await call(url, token, 'put', { method: 'POST', body: form, timeout: 120000 });
  });
  await pool(jobs, cfg.uploadConcurrency);
  const res = await postJson(url, token, 'commit', { ...base, bounds: cfg.bounds, layers: Object.keys(cfg.layers), variables: Object.keys(cfg.variables) });
  console.log(`${name}: Karte übergeben (${built.hours} Stunden)`);
  return res;
}

async function postPoints(url, token, name, built) {
  const res = await postJson(url, token, 'ingest', { model: name, run: built.run, stations: built.points });
  console.log(`${name}: Stationswerte übergeben (${built.points.length} Stationen, ${res.rows ?? '?'} Zeilen)`);
  return res;
}

module.exports = { call, uploadMap, postPoints };
