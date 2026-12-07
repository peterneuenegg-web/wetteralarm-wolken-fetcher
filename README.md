# wetteralarm-wolken-fetcher

Externer Worker für die Bewölkung aus MeteoSchweiz **ICON-CH1** und **ICON-CH2**. Er liefert an zwei Projekte:

| Ziel | Was | Projekt |
|---|---|---|
| Wolkenkarte | WebP-Bilder je Stunde + Metadaten | `Wolkenkarte/` (Backend auf `tool.wetteralarm.ch/wolkenkarte/<env>/`) |
| Wolkenabgleich | Bewölkung an den Vergleichsstationen je Vorlaufstunde | `Wolkenabgleich/` (`tool.wetteralarm.ch/wolkenabgleich/<env>/`) |

**Stand (2026-12-07):** läuft auf GitHub, beliefert den Wolkenabgleich (Stage). Wolkenkarte-Backend noch nicht deployed.

## Warum ein eigenes Repo

Infomaniak Shared Hosting kann kein GRIB2 verarbeiten (kein eccodes, `exec()` gesperrt) und bricht Web-Läufe nach rund 120 s ab. Ein Lauf lädt hier rund 590 MB. Muster wie `weitsicht-forecast-fetcher` und `wetteralarm-uv-fetcher`. Öffentliches Repo → Actions gratis; Tokens sind GitHub-Secrets.

## Ablauf

```
stündlich, gestartet vom Infomaniak-Cron des Wolkenabgleichs (cron-runner.php?job=trigger, workflow_dispatch target=stage)
Rückfallebene: GitHub-schedule alle 6 h (:35 UTC), weil schedule best-effort ist (beobachtet: alle 6–8 h)
  1. Stationsliste beim Wolkenabgleich holen          GET  …/api/icon-ingest.php?action=stations
  2. Stand beider Backends lesen                      GET  …?action=status
  3. je Modell neuesten vollständigen Lauf in STAC suchen
     → schon übergeben? dann fertig (Lauf ohne Download, < 1 min)
  4. GRIB laden (CLCT, CLCL, CLCM, CLCH, Control-Member), prüfen, umrechnen
  5. Karte:      begin → put je Stunde (6 WebP) → commit
     Abgleich:   ingest (JSON, alle Stationen und Vorlaufstunden)
```

Fällt ein Backend aus, wird das andere trotzdem beliefert; der nächste Lauf holt das fehlende nach, solange der Lauf noch in STAC liegt (24 h).

Datenformat, Gitter, STAC-Fallen: `Wolkenkarte/docs/DATEN.md`.

## Verzeichnisaufbau

```
src/main.js     Einstieg: Status, Auswahl der Läufe, Übergabe
src/build.js    Lauf laden, prüfen, auf Karte und Stationen umrechnen
src/upload.js   Protokolle der beiden Backends
src/stac.js     Läufe und signierte Links aus STAC
src/grib.js     GRIB2-Leser (Gitter 3.101, Simple Packing)
src/grid.js     Dreiecksgitter → Web-Mercator-Raster bzw. Stationen
src/image.js    WebP (sharp)
src/http.js     HTTPS mit Host-Allowlist, ohne Redirects
src/config.js   Stellschrauben
test/test_grid.js  Georeferenzierung, Gewichtung, WebP (braucht cache/)
.github/workflows/wolken.yml     Lauf (dispatch stündlich vom Infomaniak-Cron, schedule alle 6 h)
.github/workflows/keepalive.yml  hält den Zeitplan aktiv
```

## Umgebung

| Variable | Wirkung |
|---|---|
| `MAP_INGEST_URL` / `MAP_INGEST_TOKEN` | `https://tool.wetteralarm.ch/wolkenkarte/<env>/api/ingest.php`, Token = `INGEST_TOKEN` dort |
| `ABGLEICH_INGEST_URL` / `ABGLEICH_INGEST_TOKEN` | `https://tool.wetteralarm.ch/wolkenabgleich/<env>/api/icon-ingest.php`, Token = `ICON_INGEST_TOKEN` dort |
| `MODELS` | Default `ch1,ch2` |
| `MAX_HOURS` | Default `120` |
| `FORCE` | `true`: auch bereits übergebene Läufe senden |
| `DRY_RUN` | `true`: nur rechnen; schreibt zusätzlich `out/points.json` |
| `STATIONS_FILE` | lokal ohne Abgleich-Backend: JSON `[{id, lat, lon}]` |
| `OUT_DIR`, `CACHE_DIR` | Default `out/`, `cache/` |

Ohne URL wird das jeweilige Ziel übersprungen. Ingest-Hosts müssen HTTPS sein und werden zur Allowlist hinzugefügt.

### GitHub Secrets

`MAP_INGEST_URL_STAGE`, `MAP_INGEST_TOKEN_STAGE`, `ABGLEICH_INGEST_URL_STAGE`, `ABGLEICH_INGEST_TOKEN_STAGE` sowie dieselben mit `_PROD`. Der Zeitplan beliefert nur Stage; Prod per «Run workflow» mit `target=production`.

## Konfiguration (`src/config.js`)

| Wert | Default | Wirkung |
|---|---|---|
| `bounds` | 4,5–12,0 °E, 43,9–49,7 °N | Kartenausschnitt; Stationen müssen darin liegen |
| `models.*.width` / `displayWidth` | CH1 640/960, CH2 320/480 | Raster exakte Werte / Anzeige |
| `weights` | tief 1, mittel 0,85, hoch 0,4 | Sichtbarkeit in «Alle Wolken» (`view`), auch für die Stationswerte |
| `displayQuality` | 90 | WebP-Qualität der Anzeige |
| `levelStep` | 2 | Rundung der exakten Werte in Prozent |
| `lookbackHours` | 18 | Suchfenster für Läufe |
| `concurrency` / `uploadConcurrency` | 2 / 4 | parallele Stunden beim Rechnen / Hochladen |

Stationswerte sind das gewichtete Mittel der drei nächsten Modellzellen (wie die Karte), mitgeliefert wird die Modellhöhe am Ort (`model_height`).

## Lokaler Testlauf

```powershell
cd C:\Users\mje\GitHub\wetteralarm-wolken-fetcher
$env:NODE_OPTIONS = "--use-system-ca"   # Dev-Netz mit TLS-Inspection
npm ci --ignore-scripts
$env:DRY_RUN = "true"; $env:MODELS = "ch1"; $env:MAX_HOURS = "3"
node src/main.js
node test/test_grid.js
# Daten für die Testseite der Wolkenkarte:
$env:OUT_DIR = "..\Wolkenkarte\web\data"; Remove-Item Env:MAX_HOURS; node src/main.js
```

## Sicherheit & Betrieb

- Tokens nur als Header `X-Ingest-Token`, nie in URL oder Log. Fehlermeldungen enthalten keine Query (signierte STAC-Links).
- Actions auf Commit-SHA gepinnt, `permissions: contents: read`; Keepalive braucht `actions: write`.
- Die Gitterkonstanten liegen im Actions-Cache (fester Schlüssel). Ändert MeteoSchweiz das Gitter, lädt jeder Lauf sie neu, bis der Schlüssel in `wolken.yml` hochgezählt wird.
- Abhängigkeit: `sharp` 0.35.5, fix gepinnt mit Lockfile.
- Quelle «MeteoSchweiz» (CC BY 4.0).
