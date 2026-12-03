# Feed — User Guide

A concise handbook for everyday reading, curating, writing, and private sharing in **Feed**.
Everything in Feed is **local-first**: your bays, recipes, notes, reading history, and private keys stay in your browser unless you explicitly choose to publish or sync.

---

## 1. Three Calm Spaces

- **My Desk (*Mein Tisch*):** Your live 2D feed. Combine RSS/Atom subscriptions, distilled web articles, open archive digs, and your own notes on one continuous surface.
- **Archive (*Archiv*):** A strictly private bay with **0 % incoming feed noise** — reserved for your own sheets, notes, and saved picks.
- **Circle (*Kreis*):** Your cryptographic portfolio and friends network (no accounts or passwords).
- **Custom Bays (`Bays`):** Create as many additional **Live Feeds** or **Fixed Collections** as you like from the `Bays` drawer in the top bar.

---

## 2. Navigating the 2D Desk

- **Pan & Zoom:** Drag freely across the desk; zoom with mouse wheel, trackpad pinch, or the `+ / − / ◎` buttons at the bottom right. Press **`C`** to re-center.
- **Flip Any Card (`R`):** Every card has a back side (*Card Recipe*). From the back you can:
  - Steer your local bay algorithm up or down per **Source** or **`#tag`** (`− / 0 / +`).
  - Switch the display style of that single card (`Auto / Image / Audio / Text`).
  - **Save**, **Pin** (with optional pin influence: `Anchor | Soft | Strong`), add to **`+ Bay`**, cite **`To Sheet`**, create an editable **`Branch`**, or lay the card **`Face-down`**.
- **Stacks & Decks:** Zoom out past the desk horizon to see your cards folded into topic stacks. Lift cards off stacks, reorganize sub-decks by their tabs, or share a deck via a serverless `#deck=` link.

---

## 3. Canvas Notes (`+ Note`) & Split Tiles

- Click **`+ Note`** in the bottom bar (or press **`N`**) to place an editable tile right where your camera is looking.
- **Expand & Split:** Use the **`+`** edges on an editable tile to grow it from `1×1` up to `4×4` panes (mixing text, quotes, images, audio, video, or links).
- **Swap & Move:** Use **`⇄`** to swap pane positions, or **Hold-to-Lift** (press and hold ~260 ms) to drag a tile cleanly to another spot on the desk.

---

## 4. Full-Screen Writing in *Sheet* (*Blatt*)

Switch to **`Sheet`** in the top-left bar for focused long-form writing:

- **Left Card Rail:** Search or filter cards from your desk and click **`+ Cite`** to drop a source-tracked quote, image, or audio reference straight into your draft.
- **Blocks:** Combine paragraphs, headings, lists, callouts, 2-column rows, LaTeX math blocks, and EXIF-stripped images.
- **Place on Desk (`→ To „…“`):** Turns your sheet into a live card on your chosen bay — future edits stay synchronized automatically.
- **Export:** Download any sheet as a **single self-contained HTML5 page** (`HTML5 ↓`), **Markdown with citations** (`MD`), or a **HiDPI print PNG** (`Export ↗`).

---

## 5. Sources, Formats & Silent Lightbox

- **Sources (`Sources`):** Paste any RSS/Atom feed URL, web article link, `r/subreddit`, `@user@host`, or a topic keyword to dig across open catalogs (Internet Archive, Wikimedia, arXiv, OpenLibrary, Freesound, etc.).
- **Format Lenses (`Format ▾`):** Filter the current bay cleanly without altering your recipe:
  - **`All formats`** — default mixed editorial desk.
  - **`Photo · Silent Lightbox`** — pure, distraction-free image gallery with adaptive aspect ratios.
  - **`Map · Place & Time`** — offline area-true *Equal Earth* atlas (zero external tile servers). Filter by `All | Friends` and `24h / 7d / 30d / All`, drag & drop EXIF-stripped photos directly onto the globe (or click `+ Note at place`), tag existing cards via `◎ Place` on the flipped card back or in *Sheet* (`City ~10 km` default fuzzing; separate `Off | ↔ Mutual (E2E) | All` visibility when sharing), overlay a local `+ Site map`, or hand off any pin in 1 click to Organic Maps / OsmAnd (`geo:`) or OpenStreetMap.
  - **`Image` / `Audio` / `Video` / `Text` / `Paper` / `Forum`** — single-format focus.
  - Click **`× Show all`** in the top filter pill anytime to return to all cards.

---

## 6. Paper, Grid & Languages (`Paper ▾`)

Everything affecting outer presentation lives in **`Paper ▾`** (top right, shortcut **`V`**):

- **Paper Presets:** `Vanilla` (crisp Swiss white), `Warm` (cotton rag), `Night` (deep warm dark), `Newsprint` (*Zeitung* — serif & paper grain), or open **`Custom Mix`** to tune colors, typography, and media tone yourself.
- **Grid:** Fixed print modules — **`True`** (each card in its natural proportion), **`1:1`** (default square grid), **`4:3`**, or **`3:4`**.
- **Gap:** **`0`** (hairline contact sheet), **`16`**, or **`28`**.
- **Audio cover:** **`1:1`** uncropped album sleeve beside the title, or **`Fill`**.
- **Language:** Instant switch across **`DE / EN / ES / FR / فارسی / 中文 / RU`** (Persian activates full RTL layout automatically).

Active-bay controls stay separated in **`Desk & Filter ▲`** (bottom left): `FEED & PROXIMITY` slider (`Friends → Acquaintances → Topics → World`), `Recipe`, `Pinned`, `Your Tiles`, `Snap | Free`, `Compact`, and `Activity`.

---

## 7. Circle, End-to-End Encryption & Offline Sync

Open **`Circle`** in the top bar:

- **Zero-Account Identity:** Your browser generates a local `ECDSA P-256` signing key and `ECDH P-256` encryption keypair. Export a backup anytime under `Sources → System · Backup`, or save your offline **Recovery Code** under `Circle → Your Devices → Save recovery`.
- **Zero-Knowledge Multi-Device Sync (`PC ↔ Phone`):**
  - Open `Circle → Your Devices → Pair device (QR)` on your primary device and scan with your phone (on HTTPS — never plain-HTTP LAN).
  - Or paste your saved `PAIR:...` Recovery Code into any fresh browser to restore your identity and encrypted vault even without a second active device.
  - **Sign Out:** Choose *Disconnect key only* (stops sync on this device) or *Sign out & wipe local data* (purges all `feed_*` storage, IndexedDB vaults, and reloads cleanly).
  - **Rotate Key:** If a device is lost, click *Rotate key* to generate a brand-new P-256 keypair, re-encrypt your vault, and permanently delete the old ciphertext from the server (old public posts stay under the previous ID, and mutual friends confirm your new profile link once).
- **Per-Post Trust Levels:** When sharing a sheet or card, pick who can read it: `Everyone`, `≤3°`, `≤2°`, `1°`, or **`Friends ↔`**.
- **Strict Fail-Closed E2EE (`Friends ↔`):** Posts shared with mutual friends are encrypted in your browser with **`ECDH P-256 + HKDF-SHA256 + AES-256-GCM`** before leaving your device — the relay only stores ciphertext, and publishing aborts if encryption fails. *(Note: `1°–3°` visibility is relay-gated, not E2EE.)*
- **Live Sheet Updates & Playable Media:** Editing a published sheet automatically updates the signed relay post (~2 s debounce, zero duplicates). Uploaded photos are automatically EXIF-stripped and compressed for both private sync and map pins; HTTPS audio streams and links to Archive.org, YouTube (`youtube-nocookie.com`), SoundCloud, Mixcloud, Vimeo, and PeerTube render with click-to-play controls.
- **Offline & Direct P2P Sync:**
  - **Local Wi-Fi WebRTC:** Mutual friends on the same network connect directly via WebRTC DataChannels (zero external STUN servers).
  - **QR Handshake:** Exchange an invite/answer code across two screens with zero internet.
  - **Courier Bundles (`.feed.json`):** Export and import signed/E2EE bundles over USB drive, AirDrop, or any messenger. Self-uploaded images sync cleanly inside sheets (automatically stripped of EXIF/GPS metadata).

---

## 8. Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `/` or `Ctrl+K` | Quick Search (cards, authors, `#tags`, bays) |
| `N` | New in-place canvas note at camera center |
| `R` | Flip focused card (front / recipe back) |
| `V` | Open or close `Paper` menu |
| `C` | Re-center 2D desk camera |
| `+` / `E` and `−` / `Q` | Zoom in / zoom out (Stacks ↔ Desk ↔ Depth) |
| `Esc` | Close active overlay, popover, or focus mode |
