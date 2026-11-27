// Zentrale Stellschrauben des Workers.
const path = require('path');

const ROOT = path.join(__dirname, '..');

module.exports = {
  // Kartenausschnitt (Schweiz mit Umland, hochkant genug für Handys), liegt vollständig im Modellgebiet
  bounds: { west: 4.5, south: 43.9, east: 12.0, north: 49.7 },
  // CLCL/CLCM/CLCH haben dieselbe Nummer, unterscheidbar nur über die Flächen [Typ, Wert in Pa]
  variables: {
    clct: { category: 6, number: 1, surfaces: [[1, 0], [255, null]] },
    clcl: { category: 6, number: 22, surfaces: [[100, 80000], [1, 0]] },
    clcm: { category: 6, number: 22, surfaces: [[100, 40000], [100, 80000]] },
    clch: { category: 6, number: 22, surfaces: [[100, 0], [100, 40000]] },
  },
  // wählbare Ebenen -> Quellfeld; view = gewichtete Darstellung aller Wolken
  layers: { view: 'view', low: 'clcl' },
  weights: { clcl: 1, clcm: 0.85, clch: 0.4 }, // Sichtbarkeit je Stockwerk in view
  // width = exakte Werte, displayWidth = Anzeige (1,5-fach bildet das Modellgitter praktisch verlustfrei ab)
  models: {
    ch1: { collection: 'ch.meteoschweiz.ogd-forecasting-icon-ch1', asset: 'horizontal_constants_icon-ch1-eps.grib2', runEvery: 3, steps: 34, width: 640, displayWidth: 960 },
    ch2: { collection: 'ch.meteoschweiz.ogd-forecasting-icon-ch2', asset: 'horizontal_constants_icon-ch2-eps.grib2', runEvery: 6, steps: 121, width: 320, displayWidth: 480 },
  },
  lookbackHours: 18, // so weit zurück wird ein vollständiger Lauf gesucht
  levelStep: 2,      // exakte Werte auf 2 % runden (kleinere Dateien)
  displayQuality: 90, // WebP-Qualität der Ebenen; bei 80 sind Abweichungen sichtbar
  concurrency: 2,    // Stunden parallel, je Stunde alle Variablen gleichzeitig
  uploadConcurrency: 4,
  cacheDir: process.env.CACHE_DIR || path.join(ROOT, 'cache'),
  outDir: process.env.OUT_DIR || path.join(ROOT, 'out'),
};
