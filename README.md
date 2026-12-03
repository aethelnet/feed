# Feed

**A calm, local-first 2D reading desk, block editor, and end-to-end encrypted social circle.**
Zero accounts. Zero cookies. Zero tracking. Zero build step.

[![License: AGPL-3.0-only](https://img.shields.io/badge/License-AGPL--3.0--only-334155?style=flat-square)](LICENSE)

- **Live Instance:** [feed.aethelburg.network](https://feed.aethelburg.network/) (offline-capable PWA)
- **User Guide:** [`docs/GUIDE.md`](docs/GUIDE.md) (desk navigation, card recipes, *Sheet*, E2EE Circle & shortcuts)
- **Languages:** Deutsch · English · Español · Français · فارسی (RTL) · 中文 · Русский
- **Runtime:** Python 3.10+ standard library only (zero third-party runtime dependencies; optional `PyMuPDF` for Open-Access PDF parsing)

![Feed 2D Desk — Vanilla 1:1 grid with OpenLibrary books and Internet Archive audio](docs/screenshots/desk-vanilla.png)

<details>
<summary>More screenshots — Newsprint Paper &amp; 7 Languages · Full-Screen Sheet Editor</summary>

![Newsprint Paper preset with Paper menu (Grid, Gap, Audio cover & 7 languages)](docs/screenshots/desk-newsprint-paper.png)

![Full-screen Sheet block editor with cited card rail and HTML5/Markdown export](docs/screenshots/sheet-editor.png)

</details>

---

## Welcome — What Is Feed?

Feed replaces algorithmic scroll feeds with a quiet, finite **2D desk** that lives in your browser (`IndexedDB` + `localStorage`). You decide what enters your desk, how it is arranged, and who can read what you write.

### Three Clear Spaces

1. **My Desk (*Mein Tisch*):** A live 2D feed assembled strictly from sources you choose — RSS/Atom feeds, distilled web articles, open cultural archives (Internet Archive, Wikimedia, arXiv, OpenLibrary, Freesound, etc.), audio/video cards, and your own editable 2D canvas tiles (`1×1` up to `4×4` split layouts). Flip any card (`R`) to adjust its local `#tag` / source weights, pin it, branch it, or lay it face-down.
2. **Archive (*Archiv*) & Sheet (*Blatt*):** A 100 % private bay with zero incoming feed noise, paired with a full-screen Markdown + LaTeX block editor (*Sheet*). Cite cards straight from your desk and export as a HiDPI print PNG, Markdown with citations, or a self-contained single-file HTML5 page.
3. **Circle (*Kreis*) & Portfolio:** No email, username, or password — your browser generates a local `ECDSA P-256` + `ECDH P-256` keypair. Share cards and sheets with per-post trust levels (`Everyone | ≤3° | ≤2° | 1° | Friends ↔`). Posts set to **`Friends ↔`** are **strictly fail-closed end-to-end encrypted client-side (`ECDH P-256 + HKDF-SHA256 + AES-256-GCM`)** — if encryption cannot run, publishing aborts rather than degrading to plaintext. Mutual friends can also sync directly over **local Wi-Fi WebRTC DataChannels** (zero external STUN servers), **QR handshakes**, or **offline signed `.feed.json` courier bundles**.
4. **Zero-Knowledge Multi-Device Sync (`PC ↔ Phone`):** Pair your own devices with a 1-scan QR code (`#pair=` scrubbed immediately on boot) or paste an offline **Recovery Code** (`PAIR:...`) into a fresh browser. Bays, sheets, canvas notes, pins, desk placements, map coordinates, and deletion tombstones sync end-to-end encrypted (`HKDF-SHA256 → AES-256-GCM`) — the server only stores opaque ciphertext. Includes **Sign Out & Full Local Wipe** (clears all `localStorage`, `sessionStorage`, and IndexedDB stores + clean reload) and **Two-Phase Atomic Key Rotation** (re-encrypts under a fresh keypair before purging the old server vault with a domain-separated `X-Feed-Vault-Delete` signature).

### Print Craft & Privacy Defaults

- **Paper & Grid Controls (`Paper ▾`):** Switch live between `Vanilla`, `Warm`, `Night`, `Newsprint`, or a custom mix, choose your desk module (`True | 1:1 | 4:3 | 3:4`), gap (`0 | 16 | 28`), audio cover fit (`1:1 | Fill`), and UI language (`DE / EN / ES / FR / فارسی / 中文 / RU`).
- **Offline Equal Earth Map Lens (`Format ▾ → Map · Place & Time`):** Optional zero-clutter Swiss vector atlas (area-true *Equal Earth* coastlines + major lakes, ~27 KB embedded, zero external tile servers or IP leaks) with `All | Friends` circle filter, `24h / 7d / 30d / All` time scrubber, archival photo frames, opt-in fuzzed coordinates (`City ~10 km` default, E2EE for mutual friends), local site-map overlays, and 1-click `geo:` / OpenStreetMap handoff.
- **Playable Media & Automatic EXIF/GPS Stripping:** Every uploaded photo is re-encoded through an in-browser canvas before storage or sharing so camera/location metadata is stripped automatically and photos sync cleanly across devices and map pins. Shared sheets support safe HTTPS `<audio>` streams and privacy-first click-to-play embeds (`youtube-nocookie.com`, Archive.org, SoundCloud, Mixcloud, Vimeo, PeerTube — zero tracking before click).
- **Hardened by Default:** Strict `script-src 'self'` Content-Security-Policy (zero inline scripts, zero external CDNs or web fonts), SSRF/redirect guards, domain-separated vault deletion signatures, and zero client-IP logging in production (`--no-access-log`).

---

## Quick Start & Installation

### Option 1 — Browser / Offline PWA (Fastest)

Open **[feed.aethelburg.network](https://feed.aethelburg.network/)** in any modern desktop or mobile browser and select **Install App / Add to Home Screen**. The Service Worker caches the full shell locally so Feed boots instantaneously offline.

### Option 2 — Run Locally from Source (2 Commands)

Requires only **Python 3.10+** — no `npm`, no `pip install`, no bundler:

```bash
git clone https://github.com/aethelnet/feed.git
cd feed
python3 feed_server.py --port 8092
```

Open **`http://127.0.0.1:8092/`**.

To browse a local music or video folder privately on your own machine (strictly `127.0.0.1`-only, never exposed on public relays):

```bash
python3 feed_server.py --port 8092 --media-dir ~/Music
```

### Option 3 — Install as a CLI Package (`pipx` / `pip`) & Packaging Roadmap

Feed ships standard PEP 621 packaging metadata ([`pyproject.toml`](pyproject.toml)) with zero required runtime dependencies and automatic XDG user data directory support (`~/.local/share/substrate-feed` when installed outside a git checkout):

```bash
pipx install git+https://github.com/aethelnet/feed.git
substrate-feed --version
substrate-feed --port 8092
```

Further native distribution targets (**Flatpak / Flathub** for Linux desktops, PyPI release, Homebrew / Nix) are prepared on top of this layout once the first tagged release stabilizes.

---

## Self-Hosting Your Own Server

Running your own instance takes under five minutes on any small Linux VPS (even a 1-vCPU / 1 GB RAM machine).

**What the server does:**
1. Serves the static frontend files from a strict allowlist.
2. Acts as a stateless server-side fetch proxy for RSS/Atom feeds, web articles, and media thumbnails so your browser's IP address is not leaked to third-party publishers.
3. Optionally stores cryptographically signed public/E2EE Circle posts and friend vouches in a single local SQLite file.

### Minimal 3-Step Public Setup

**1. Clone the repository on your server:**

```bash
git clone https://github.com/aethelnet/feed.git /opt/substrate-feed
```

**2. Run `feed_server.py` bound strictly to localhost behind a reverse proxy:**

```bash
python3 /opt/substrate-feed/feed_server.py \
  --host 127.0.0.1 \
  --port 8092 \
  --public-relay \
  --trust-proxy \
  --no-access-log \
  --social-db /var/lib/substrate-feed/social.sqlite3
```

Key flags:
- `--public-relay` — permanently disables `/api/local-media/*` even on loopback.
- `--trust-proxy` — reads `X-Real-IP` / `X-Forwarded-For` for in-memory rate limiting behind Caddy/Nginx.
- `--no-access-log` — suppresses HTTP access logging completely (zero client IPs written to disk).
- `--outbound-proxy` (or `FEED_PROXY=...`) — optional egress proxy for server-side RSS/web fetches.

**3. Terminate HTTPS with Caddy (`/etc/caddy/Caddyfile`):**

```caddyfile
feed.example.org {
    encode zstd gzip
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        -Server
    }
    reverse_proxy 127.0.0.1:8092 {
        header_up X-Real-IP {remote_host}
        header_up X-Forwarded-Proto {scheme}
    }
}
```

For the full sandboxed **`systemd`** service unit, operator moderation commands (`--admin-delete-post`, `--admin-purge-pub`), security architecture, and daily online SQLite backup recipe, see **[`SECURITY_DEPLOY.md`](SECURITY_DEPLOY.md)**.

---

## Architecture & Development

Feed is deliberately **zero-build** — every file runs directly as checked in, with strict `script-src 'self'` CSP and zero external runtime CDNs.

| File | Responsibility |
| :--- | :--- |
| `feed_server.py` | Zero-dependency Python HTTP server, RSS/web distiller, SSRF-guarded media proxy, signed SQLite social relay & local Wi-Fi signaling |
| `index.html` & `style.css` | Application shell, strict CSP header, Swiss print typography, Paper presets & RTL rules |
| `app.js` | 2D spatial desk engine, BSP in-place tiling, stacks & decks, card recipes & reader |
| `card-engine.js` | IndexedDB card/blob vault, automatic Canvas EXIF/GPS stripping & audio/export helpers |
| `sheet.js` | Full-screen *Sheet* (*Blatt*) Markdown/LaTeX block editor, citations & HTML5/PNG export |
| `map-lens.js` | Offline *Equal Earth* Swiss vector world atlas, photo pinboard, time scrubber & Location Picker |
| `social.js` | Client-side `ECDSA P-256` signing, `ECDH P-256 + AES-256-GCM` E2EE, Web-of-Trust & `.feed.json` offline bundles |
| `p2p.js` & `qr.js` | Local Wi-Fi WebRTC DataChannel sync (zero external STUN) & offline QR handshake |
| `i18n.js` | 7-language UI dictionary (`DE / EN / ES / FR / فارسی / 中文 / RU`) + RTL switching |
| `data.js` & `sw.js` | Starter bay templates & Cache-First offline Service Worker with safe reload updates |
| `tests/test_feed_server.py` & `tests/test_security_v138.py` | 52 backend security, SSRF, CSP, rate-limit, E2EE/vault auth, social relay & proxy unit tests |
| `pyproject.toml` | Standard PEP 621 zero-dependency packaging metadata (`substrate-feed` CLI) |

### Running Tests & Checks

```bash
# Backend security & API unit tests
python3 -m unittest discover -s tests -v

# Frontend syntax checks (optional, requires Node.js)
for f in *.js; do node --check "$f" || exit 1; done
```

### Branch Model

- **`main`** — tracks stable live releases deployed to [feed.aethelburg.network](https://feed.aethelburg.network/).
- **`dev`** — local staging branch for testing new capabilities before promoting them to `main`.

---

## License (`GNU AGPL-3.0-only`)

**Copyright © 2026 Niklas Herlyn** — All source files in this project are licensed exclusively under the **GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)**. See [`LICENSE`](LICENSE) for the full binding legal text.

### Summary (Binding Terms in [`LICENSE`](LICENSE))

- **Free to use, inspect, modify, and share:** You may run, study, modify, and redistribute Feed provided you preserve the copyright notice and the `AGPL-3.0-only` license.
- **Strong network copyleft (Section 13):** Any modified version that is distributed **or operated over a network as a web/server service** (including hosted or commercial instances) must make its complete corresponding source code — **including all server-side modifications** — publicly available to all network users under `AGPL-3.0-only`.
- **No relicensing / closed-source forks:** Incorporating this code into proprietary or differently licensed software requires explicit written permission from the copyright holder.
- **No warranty:** Provided *"AS IS"* without warranty (AGPL-3.0 Sections 15–16).

### Kurzfassung (Deutsch)

Ausschließlich lizenziert unter der **GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)**, Copyright © 2026 Niklas Herlyn (verbindlich ist [`LICENSE`](LICENSE)). Freie Nutzung, Einsicht, Veränderung und Weitergabe sind unter Beibehaltung der Lizenz erlaubt; jede veränderte Version, die weitergegeben **oder über ein Netzwerk betrieben wird** (Abschnitt 13), muss ihren vollständigen korrespondierenden Quellcode einschließlich serverseitiger Änderungen allen Nutzern unter `AGPL-3.0-only` zugänglich machen. Bereitstellung ohne Gewährleistung (*„AS IS“*).
