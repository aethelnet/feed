# Feed — Local-First 2D Grid × Infinite Zoom × Open Web

[![License: AGPL-3.0-only](https://img.shields.io/badge/License-AGPL--3.0--only-334155?style=flat-square)](LICENSE)

Ein ruhiger, lokaler 2D-Browser für echte RSS/Atom-Feeds, entschlackte Web-Links, Internet-Archive-Funde, eigene gestaltbare HTML5-Karten (*Forge*) und kleine Freundeskreise — ohne Paywalls, ohne Werbe-Algorithmus und ohne Plattform-Käfig.

## Kernideen
- **Geordnetes 2D-Grid × Infinite Zoom (`Z`)**: Nachbarschaften frei in 4 Richtungen erkunden, beliebig tief in Quellen/Provenienz reinzoomen, mit ehrlichem räumlichem Ausdünnen (**Zahnlücken & Ausfransen**) statt künstlicher Füllkarten.
- **Orthogonaler Sozialer Radius (`0–3`)**: Ein Zug blendet die ganze Außenwelt aus — von **`Nur Freunde`** *(1. Grad · E2EE)* über **`2. Grad`** *(Über Freunde × gemeinsame Interessen)* und **`Themen-Netz`** bis **`Offene Welt`**.
- **Aktive Pins (`2.2×` gestaltet vs. `1.0×` roh) → Forge**: Der Feed baut sich jederzeit live um gepinnte Karten auf; **`→ Forge`** übernimmt Quellen samt komprimiertem `2.2×`-Mix-Vektor in eine normale, wiederverwendbare Forge-Karte (inkl. eigenständigem **`HTML5 ↓`**-Export).
- **Self-Healing Links & Pflege**: Externe Quellen tragen Original-URL + Wayback-Fallback + nicht-destruktive Community-Link-Reparaturen mit ruhigem Pull-Eingang unter **`Deine Spur → Pflege`**.
- **Echte Quellen ohne CORS-Frust**: `feed_server.py` (100 % Python-Stdlib, 0 Dependencies) entschlackt Web-Artikel und liest echte RSS/Atom-Feeds direkt auf `127.0.0.1`, während die App auch komplett offline als installierbare PWA (IndexedDB + Service Worker + JSON-Backup) läuft.

## Starten

```bash
python3 feed_server.py --port 8092
# Browser öffnen: http://127.0.0.1:8092/
```

## Tests

```bash
python3 -m unittest discover -s tests -v
```

## Lizenz

**GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)** — Copyright © 2026 Niklas Herlyn. Siehe [`LICENSE`](LICENSE).

Jede veränderte Version, die weitergegeben **oder über ein Netzwerk als Web-/Server-Dienst betrieben wird**, muss ihren vollständigen korrespondierenden Quellcode (einschließlich serverseitiger Änderungen) den Nutzern ebenfalls unter `AGPL-3.0-only` offenlegen (Abschnitt 13).
