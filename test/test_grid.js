// Prüft Georeferenzierung und WebP-Kodierung offline (braucht cache/ aus worker/build.js).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const cfg = require('../src/config');
const grib = require('../src/grib');
const grid = require('../src/grid');
const { encodeValues, encodeDisplay } = require('../src/image');

// Geländehöhe an bekannten Orten: Versatz oder Spiegelung fiele sofort auf
const PLACES = [['Bern', 46.948, 7.447, 450, 650], ['Genfersee', 46.45, 6.6, 350, 400], ['Aletsch', 46.5, 8.03, 2300, 3600], ['Bodensee', 47.62, 9.4, 380, 420], ['Magadinoebene', 46.16, 8.9, 190, 450], ['Mailand', 45.46, 9.19, 90, 160]];

for (const [name, model] of Object.entries(cfg.models)) {
  const file = fs.readdirSync(cfg.cacheDir).find(f => f.startsWith(name + '-constants-'));
  let lat, lon, hsurf;
  for (const m of grib.messages(fs.readFileSync(path.join(cfg.cacheDir, file)))) {
    if (m.discipline !== 0) continue;
    if (m.category === 191 && m.number === 1) lat = grib.values(m);
    if (m.category === 191 && m.number === 2) lon = grib.values(m);
    if (m.category === 3 && m.number === 6) hsurf ??= grib.values(m);
  }
  const map = grid.buildMapping(lat, lon, cfg.bounds, model.width);
  const h = grid.resample(map, hsurf), b = cfg.bounds;
  const at = (la, lo) => h[Math.floor((grid.mercY(b.north) - grid.mercY(la)) / (grid.mercY(b.north) - grid.mercY(b.south)) * map.height) * map.width + Math.floor((lo - b.west) / (b.east - b.west) * map.width)];
  // Stationswerte über denselben Weg wie die Karte
  const pts = grid.resample(grid.pointMapping(lat, lon, cfg.bounds, PLACES.map(([, la, lo]) => ({ lat: la, lon: lo }))), hsurf);
  PLACES.forEach(([p, la, lo, min, max], i) => {
    const v = at(la, lo);
    console.log(name, p, v.toFixed(0), 'm, Punkt', pts[i].toFixed(0), 'm');
    assert(v >= min && v <= max, `${name} ${p}: ${v}`);
    assert(pts[i] >= min && pts[i] <= max, `${name} ${p} Punkt: ${pts[i]}`);
  });
}

// Gewichtung: tief voll, hoch schwach, nie über der Gesamtbewölkung
const vis = (clct, clcl, clcm, clch) => Math.round(grid.visible({ clct: [clct], clcl: [clcl], clcm: [clcm], clch: [clch] }, cfg.weights)[0]);
assert.deepStrictEqual([vis(0, 0, 0, 0), vis(100, 100, 0, 0), vis(100, 0, 0, 100), vis(50, 50, 50, 0)], [0, 100, 40, 50]);
console.log('Gewichtung ok');

// WebP zurücklesen: Werte exakt, Anzeige nur ungefähr
(async () => {
  const W = 64, H = 40, vals = Float32Array.from({ length: W * H }, (_, i) => 50 + 60 * Math.sin(i % W / 9) * Math.cos(i / W / 7));
  const read = async buf => {
    const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
    return Array.from({ length: W * H }, (_, i) => data[i * info.channels]);
  };
  const want = Array.from(vals, v => Math.min(100, Math.max(0, Math.round(v / 2) * 2)));
  assert.deepStrictEqual(await read(await encodeValues(vals, W, H, 2)), want);
  const shown = await read(await encodeDisplay(vals, W, H, cfg.displayQuality));
  const mean = shown.reduce((a, v, i) => a + Math.abs(v - Math.min(100, Math.max(0, vals[i]))), 0) / vals.length;
  assert(mean < 2, 'Anzeige weicht zu stark ab: ' + mean);
  console.log('WebP ok');
})();
