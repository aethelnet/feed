# Feed — Local-First 2D Desk × Calm Open Web × Cryptographic Circle

[![License: AGPL-3.0-only](https://img.shields.io/badge/License-AGPL--3.0--only-334155?style=flat-square)](LICENSE)

**Live:** [feed.aethelburg.network](https://feed.aethelburg.network/)

Ein ruhiger, local-first 2D-Tisch für RSS/Atom-Feeds, entschlackte Web-Artikel, Audio-/Video-Quellen, Internet-Archive-Funde, eigene Tiling-Kacheln (*In-Place BSP*), den Block-Editor (*Blatt / Sheet*), Stapel & Decks sowie kryptografisch signierte Portfolios & Freundeskreise (`ECDSA P-256`) — **0 Accounts · 0 Cookies · 0 Tracking · 0 Algorithmus-Zwang**.

## Kernideen
- **Drei klare Räume:** **Mein Tisch** (offener Feed aus RSS, offenen Katalogen & eigenen Kacheln) · **Archiv** (rein private Sammlung mit 0 % fremdem Zulauf) · **Kreis / Portfolio** (signierte Beiträge mit individuellem Trust-Level pro Karte `Alle | ≤3° | ≤2° | 1° | ↔`, Grid-Lock & frei gestaltbarem Kartenrücken).
- **2D-Tisch, Stapel & Decks:** Karten frei im 2D-Raum arrangieren, über `R` wenden (Rezept feintunen oder ruhig **verdeckt ablegen**), in **Stapel & Decks** Karten abheben, Sub-Decks am Deck-Tab verschieben und serverlos als `#deck=`-Link teilen.
- **In-Place BSP-Tiling & Blatt (Sheet):** Eigene Kacheln direkt auf dem Tisch teilen (Text, Zitat, Bild, Audio, Video, Link) oder im Vollbild-**Blatt** längere Notizen & Essays schreiben — exportierbar als HiDPI-PNG, Markdown inkl. Quellen oder eigenständige 1-Datei-HTML5-Webseite.
- **100 % lokal, Zero-Dependency & gehärtet:** `feed_server.py` besteht aus reinem Python-Stdlib (0 Framework-Dependencies, optional `PyMuPDF` für Open-Access-PDFs). Strenge Zero-Inline-CSP (`script-src 'self'`), SSRF-/Redirect-Schutz, `--public-relay` und `--no-access-log`. Siehe [`SECURITY_DEPLOY.md`](SECURITY_DEPLOY.md).

## Starten (Lokal)

```bash
python3 feed_server.py --port 8092
# Browser öffnen: http://127.0.0.1:8092/
```

## Produktiv-Deployment (HTTPS / Public Relay)

Siehe [`SECURITY_DEPLOY.md`](SECURITY_DEPLOY.md) für das gehärtete Setup mit `systemd`-Sandbox, Caddy-HTTPS, `--public-relay --trust-proxy --no-access-log` und atomarem SQLite-Backup.

## Tests

```bash
python3 -m unittest discover -s tests -v
```

---

## Lizenz / License (`GNU AGPL-3.0-only`)

**Copyright © 2026 Niklas Herlyn** — Alle Quelldateien dieses Projekts stehen ausdrücklich unter der **GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)**. Der vollständige Lizenztext liegt in [`LICENSE`](LICENSE).

### Was diese Lizenz verbindlich bedeutet (Kurzfassung, verbindlich ist [`LICENSE`](LICENSE))
- **Freie Nutzung, Einsicht & Weitergabe:** Du darfst Feed frei nutzen, studieren, verändern und weitergeben — **ausschließlich** unter Beibehaltung von Copyright-Hinweis und `AGPL-3.0-only`.
- **Strenges Netzwerk-Copyleft (Abschnitt 13):** Jede veränderte Version, die weitergegeben **oder über ein Netzwerk als Web- oder Server-Dienst betrieben wird** (auch kommerzielles SaaS / Hosting), muss ihren vollständigen korrespondierenden Quellcode — **einschließlich aller serverseitigen Änderungen** — allen Nutzern kostenlos und sichtbar unter `AGPL-3.0-only` zugänglich machen.
- **Kein Closed-Source-Fork / kein Umlizenzieren:** Eine Übernahme in proprietäre oder anders lizenzierte Produkte ohne schriftliche Einwilligung des Rechteinhabers ist unzulässig.
- **Gewährleistung:** Die Software wird ohne jegliche Gewährleistung (*"AS IS"*, Abschnitte 15–16 der AGPL-3.0) bereitgestellt.

### English Summary
Licensed exclusively under the **GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)** — Copyright © 2026 Niklas Herlyn. See [`LICENSE`](LICENSE). Any modified version that is distributed **or operated over a network as a web/server service** must provide its complete corresponding source code (including server-side modifications) to all network users under `AGPL-3.0-only` (Section 13). Provided "AS IS" without warranty.
