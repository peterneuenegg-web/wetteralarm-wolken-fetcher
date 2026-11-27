// Umrechnung ICON-Dreiecksgitter -> Web-Mercator-Raster bzw. Stationen (3 nächste Zellen, Gewicht 1/Abstand²).
const RAD = Math.PI / 180;
const mercY = lat => Math.log(Math.tan(Math.PI / 4 + lat * RAD / 2)) / RAD;
const latOf = y => (2 * Math.atan(Math.exp(y * RAD)) - Math.PI / 2) / RAD;

function raster(bounds, width) {
  const y0 = mercY(bounds.north), y1 = mercY(bounds.south);
  const height = Math.round(width * (y0 - y1) / (bounds.east - bounds.west));
  return {
    width, height,
    lon: c => bounds.west + (c + 0.5) / width * (bounds.east - bounds.west),
    lat: r => latOf(y0 - (r + 0.5) / height * (y0 - y1)),
  };
}

// Suchstruktur über die Zellmittelpunkte; nearest3() schreibt Indizes und Gewichte an Position k
function cellIndex(lat, lon, bounds, maxDistDeg = 0.05) {
  const B = 0.05, M = 0.2; // Suchraster und Rand in Grad
  const kx = Math.cos((bounds.north + bounds.south) / 2 * RAD);
  const cols = Math.ceil((bounds.east - bounds.west + 2 * M) / B);
  const rows = Math.ceil((bounds.north - bounds.south + 2 * M) / B);
  const bins = Array.from({ length: cols * rows }, () => []);
  for (let i = 0; i < lat.length; i++) {
    const c = Math.floor((lon[i] - bounds.west + M) / B), r = Math.floor((lat[i] - bounds.south + M) / B);
    if (c >= 0 && c < cols && r >= 0 && r < rows) bins[r * cols + c].push(i);
  }
  return function nearest3(la, lo, idx, w, k) {
    const br = Math.floor((la - bounds.south + M) / B), bc = Math.floor((lo - bounds.west + M) / B);
    if (br < 1 || bc < 1 || br >= rows - 1 || bc >= cols - 1) throw new Error('Punkt ausserhalb des Kartenausschnitts');
    let i0 = 0, i1 = 0, i2 = 0, d0 = Infinity, d1 = Infinity, d2 = Infinity;
    for (let y = br - 1; y <= br + 1; y++) for (let x = bc - 1; x <= bc + 1; x++) {
      for (const i of bins[y * cols + x]) {
        const dx = (lon[i] - lo) * kx, dy = lat[i] - la, d = dx * dx + dy * dy;
        if (d < d0) { d2 = d1; i2 = i1; d1 = d0; i1 = i0; d0 = d; i0 = i; }
        else if (d < d1) { d2 = d1; i2 = i1; d1 = d; i1 = i; }
        else if (d < d2) { d2 = d; i2 = i; }
      }
    }
    if (!(d2 < maxDistDeg * maxDistDeg)) throw new Error('Punkt ausserhalb des Modellgitters');
    const e = 1e-9, a = 1 / (d0 + e), b = 1 / (d1 + e), g = 1 / (d2 + e), s = a + b + g;
    idx[k] = i0; idx[k + 1] = i1; idx[k + 2] = i2;
    w[k] = a / s; w[k + 1] = b / s; w[k + 2] = g / s;
  };
}

function buildMapping(lat, lon, bounds, width) {
  const ras = raster(bounds, width), nearest3 = cellIndex(lat, lon, bounds);
  const n = ras.width * ras.height, idx = new Uint32Array(3 * n), w = new Float32Array(3 * n);
  for (let r = 0; r < ras.height; r++) {
    const la = ras.lat(r);
    for (let c = 0; c < ras.width; c++) nearest3(la, ras.lon(c), idx, w, 3 * (r * ras.width + c));
  }
  return { width: ras.width, height: ras.height, idx, w };
}

// points: [{ lat, lon }]; Ergebnis passt zu resample() mit Breite = Anzahl Punkte
function pointMapping(lat, lon, bounds, points) {
  const nearest3 = cellIndex(lat, lon, bounds);
  const idx = new Uint32Array(3 * points.length), w = new Float32Array(3 * points.length);
  points.forEach((p, i) => nearest3(p.lat, p.lon, idx, w, 3 * i));
  return { width: points.length, height: 1, idx, w };
}

function resample(map, vals) {
  const { idx, w } = map, out = new Float32Array(map.width * map.height);
  for (let p = 0, k = 0; p < out.length; p++, k += 3) out[p] = vals[idx[k]] * w[k] + vals[idx[k + 1]] * w[k + 1] + vals[idx[k + 2]] * w[k + 2];
  return out;
}

// Sichtbare Deckung aus den Stockwerken (zufällige Überlappung), nie mehr als die Gesamtbewölkung
function visible(fields, weights) {
  return fields.clct.map((total, i) => {
    let clear = 1;
    for (const [v, w] of Object.entries(weights)) clear *= 1 - w * fields[v][i] / 100;
    return Math.min(total, 100 * (1 - clear));
  });
}

module.exports = { raster, buildMapping, pointMapping, resample, visible, mercY };
