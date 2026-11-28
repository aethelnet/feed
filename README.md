# Feed — Local-First 2D-Tisch × Infinite Zoom × Open Web

[![License: AGPL-3.0-only](https://img.shields.io/badge/License-AGPL--3.0--only-334155?style=flat-square)](LICENSE)

Ein ruhiger, lokaler 2D-Tisch für echte RSS/Atom-Feeds, entschlackte Web-Artikel, Internet-Archive-Funde, eigene Tiling-Kacheln (*In-Place BSP*) und kuratierte Karten-Decks — ohne Paywalls, ohne Werbe-Algorithmus und ohne Plattform-Käfig.

## Kernideen
- **2D-Tisch × Leporello-Zoom & Ariadnefaden**: Nachbarschaften in 4 Richtungen erkunden, per Mausrad / Pinch / `+` stufenlos in Quellen und Provenienz reinzoomen (`2×`, `4×`, Tiefe `↓N`) und über den vertikalen **Ariadnefaden** (oder Taste `H`) mit 1 Klick samt Fund zurück nach Hause tauchen.
- **In-Place BSP-Tiling & Verrücktes Labyrinth**: Per `+` oder `N` entsteht direkt auf dem Tisch eine teilbare Kachel (Text, Zitat, Bild, Audio, Link; asymmetrische Splits, harmonische Nähte, 1×1 bis 4×4). Fremde Karten lassen sich per 5-Zonen-Drag direkt an eine Kante tilen, in eine Zelle einbetten oder aufeinander stapeln; Schieben verschiebt ganze Reihen wie beim Verrückten Labyrinth.
- **Abheben & fertige Decks (`¼×` Frontpage)**: Auf `1×`, `½×` und `¼×` lässt sich aus jedem Stapel das oberste Blatt sauber abheben (`↗` oder Halten & Ziehen), einzeln vertiefen oder zu eigenständigen fertigen Decks (`Deck 1`, `Deck 2`, …) bündeln — jederzeit mit `Strg+Z` rückgängig machbar und serverlos als `#deck=`-Link teilbar.
- **Artifact-Export & offenes Web**: Jede eigene Kachel exportiert als HiDPI-PNG, **Markdown inkl. Quellen**, eigenständige **1-Datei-HTML5-Webseite** (0 Framework, 0 Tracking) oder serverloser `#artifact=`-Link. Jede externe Quelle bleibt auf Vorderseite, Rückseite (`R`) und im Reader direkt klickbar (`↗`).
- **Papier & Foto-Leuchttisch**: `Papier` (`Vanilla`, `Warm`, `Nacht`, `Zeitung` + eigener Mischer, Taste `V`) und der unabhängige `Foto`-Leuchttisch trennen Inhalt und Erscheinung sauber.
- **100 % lokal & portabel**: `feed_server.py` (100 % Python-Stdlib, 0 Dependencies) entschlackt Web-Links und lädt echte RSS/Atom-Feeds lokal auf `127.0.0.1`. Die App läuft offline als PWA (IndexedDB + Service Worker) inkl. vollständigem JSON-Backup (`Backup ↓ / ↑` für Karten, Räume, Stapel, Decks, Papiere, Feeds & Medien — ohne API-Keys).

## Tastenkürzel
- `WASD` / Pfeile: über den Tisch gleiten · `C`: auf Mitte zentrieren
- `+` / `−` (`E` / `Q`): rein- und rauszoomen · `H`: mit Fund zurück auf `1×`
- `N`: neue Tiling-Kachel · `F`: Fokus-Zoom im Editor · `R`: Karte umdrehen (Rückseite)
- `/`: Schnellsuche · `V`: Papier wechseln · `Strg+Z` / `Strg+Shift+Z`: Rückgängig / Wiederherstellen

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
