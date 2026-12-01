// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/* Feed Bilingual Engine (DE / EN) — zero dependencies, auto-detects ?lang=en|de or browser locale. */
(function () {
  "use strict";

  const STORAGE_KEY = "feed_lang_v1";

  function detectInitialLang() {
    try {
      const qs = new URLSearchParams(location.search || "");
      const q = (qs.get("lang") || "").trim().toLowerCase();
      if (q === "en" || q === "de") {
        localStorage.setItem(STORAGE_KEY, q);
        return q;
      }
      const saved = (localStorage.getItem(STORAGE_KEY) || "").trim().toLowerCase();
      if (saved === "en" || saved === "de") return saved;
    } catch {}
    const nav = String(navigator.language || navigator.userLanguage || "de").toLowerCase();
    return nav.startsWith("de") ? "de" : "en";
  }

  let currentLang = detectInitialLang();
  const isEn = () => currentLang === "en";

  function t(de, en) {
    return currentLang === "en" ? en : de;
  }

  // Exact static HTML element translations (DE originals are preserved on first run for instant DE <-> EN toggle!)
  const STATIC_TEXT = {
    "#mine-btn-lbl": "Mine",
    "#kreis-btn-lbl": "Circle",
    "#kreis-drawer-title": "Circle",
    "#btn-src-open-kreis": "Circle →",
    "#src-kreis-hint": "Friends, requests & identity",
    "#btn-hud-search .hud-search-lbl": "Search",
    "#btn-src-fresh-start": "Fresh Start",
    "#btn-src-load-demos": "Load Demo Bays",
    "#btn-edit-active": "Sources",
    "#btn-foto-toggle": "Photo",
    "#paper-toggle-lbl": "Paper",
    "#paper-popover .shelf-head-slim .mono": "PAPER",
    '#paper-builtin-grid [data-paper-preset="dark"] span:last-child': "Night",
    '#paper-builtin-grid [data-paper-preset="zeitung"] span:last-child': "Newsprint",
    "#paper-saved-sec .bp-head .mono": "CUSTOM PAPERS",
    ".paper-builder-sec .rd-row-between .mono": "CUSTOM MIX",
    "#btn-rd-dlens-edit": "Mix ▸",
    "#btn-dl-random": "Random",
    '#dl-media-switch [data-dl-media="full"]': "Full",
    '#dl-media-switch [data-dl-media="soft"]': "Soft",
    '#dl-media-switch [data-dl-media="mono"]': "B/W",
    '#dl-media-switch [data-dl-media="tint"]': "Tint",
    '#dl-fx-switch [data-dl-fx="none"]': "Flat",
    '#dl-fx-switch [data-dl-fx="grain"]': "Grain",
    '#rd-override-toggles [data-ro="allowColors"] + span': "Colors",
    '#rd-override-toggles [data-ro="allowTextures"] + span': "Patterns",
    '#rd-override-toggles [data-ro="allowFonts"] + span': "Fonts",
    "#btn-dl-save": "+ Save",
    "#btn-pb-auto": "Place now",
    "#btn-pb-cancel": "Cancel",
    ".shelf-feed-sec .bp-head .mono:first-child": "FEED & PROXIMITY",
    '#social-radius-bar [data-sr="0"]': "Friends",
    '#social-radius-bar [data-sr="33"]': "Acquaintances",
    '#social-radius-bar [data-sr="67"]': "Topics",
    '#social-radius-bar [data-sr="100"]': "World",
    "#btn-trace-drawer span:first-child": "Activity",
    "#btn-origin-back": "← Return",
    "#btn-origin-save": "+ Save Bay",
    "#shelf-toggle-lbl": "Desk & Filter",
    ".hud-hint": "Drag · / Search · N Tile · R Flip · V Paper",
    "#trace-drawer .rd-lbl": "Activity",
    '#td-tabs [data-td-tab="discussions"]': "Discussions",
    '#td-tabs [data-td-tab="interacted"]': "Interacted",
    '#td-tabs [data-td-tab="seen"]': "Read",
    "#btn-src-tab-sources": "Sources",
    "#btn-src-open-recipe": "Recipe",
    "#btn-src-rss-refresh-all": "Refresh ↻",
    "#btn-src-omni-go": "Dig",
    "#btn-src-omni-sub": "+ Sub",
    "#src-backup-details > summary": "System · Backup, Demo & Import",
    "#btn-src-wipe-local": "Wipe data",
    "#btn-src-xml-import": "Import XML",
    "#btn-src-privacy": "Privacy & Imprint",
    "#src-local-media-lbl": "Local Media Library (FLAC / MP3 / WAV / MP4 · strictly local)",
    "#btn-src-local-media-save": "Link folder",
    "#src-adapters-details details > summary": "API keys (Discogs, YouTube, Freesound · local)",
    "#csp-title": "Add to Bay / Collection",
    ".csp-opt-row span": "Absorb topics into recipe",
    "#spaces-drawer .rd-head .rd-lbl": "Bays",
    '#sp-new-kind option[value="collection"]': "Collection",
    '#sp-new-kind option[value="feed"]': "Live Feed",
    "#sp-quick-create-form button[type='submit']": "+ Create",
    "#btn-rd-open-sources": "Sources",
    "#btn-rd-tab-recipe": "Recipe",
    "#btn-export-space-bundle": "Bundle ↓",
    "#btn-share-recipe": "Share",
    "#rd-digs-lbl": "Digs · Searched Terms",
    "#rd-digs-hint": "multi-word stays intact",
    "#btn-rd-add-dig": "Dig",
    '#rd-pin-steer-sec [data-rd-pin-algo="anchor"]': "Off",
    '#rd-pin-steer-sec [data-rd-pin-algo="soft"]': "Soft",
    '#rd-pin-steer-sec [data-rd-pin-algo="strong"]': "Strong",
    "#btn-add-group": "+ Group",
    "#btn-rd-fmt-all": "All",
    '#rd-mode-switch [data-mode="fixed"]': "Fixed (shared)",
    '#rd-mode-switch [data-mode="adaptive"]': "Adaptive",
    "#rd-advanced-details > summary": "Fine-tuning · Substance & Mode",
    "#btn-fork-space": "Duplicate",
    "#btn-delete-space": "Delete Bay",
    '#sel-popover [data-sel-act="table"]': "→ To Desk",
    '#sel-popover [data-sel-act="note"]': "Note",
    '#art-frame-switch [data-art-frame="matte"]': "Matte",
    '#art-frame-switch [data-art-frame="bleed"]': "Full Bleed",
    '#art-tone-switch [data-art-tone="warm"]': "Warm",
    '#art-tone-switch [data-art-tone="paper"]': "White",
    '#art-tone-switch [data-art-tone="night"]': "Night",
    '#art-vis-switch [data-art-vis="anon"]': "Anonymous",
    '#art-vis-switch [data-art-vis="e2ee"]': "Friends",
    '#art-vis-switch [data-art-vis="public"]': "With Name",
    "#btn-art-import": "Add to my desk",
    "#btn-art-download": "Download PNG",
    "#btn-art-copy-png": "Copy PNG",
    "#btn-art-share-link": "Share Link",
  };

  const STATIC_PLACEHOLDERS = {
    "#dl-save-name": "Name for this paper…",
    "#src-omni-inp": "Keyword, URL, r/subreddit, @user@host, or feed…",
    "#src-local-media-dir": "~/Music or local folder path…",
    "#src-xml-inp": "Paste <rss>… or <feed>… XML",
    "#csp-new-name": "+ New collection…",
    "#sp-search-inp": "Filter bays…",
    "#sp-new-name-inp": "New bay or collection…",
    "#rd-name": "Bay name…",
    "#rd-new-dig": "Dig a topic or full name (e.g. Slavoj Žižek)…",
    "#rd-new-tag": "#topic or full phrase (e.g. #dub-techno, Slavoj Žižek)…",
    "#qs-input": "Search articles, authors, #tags, or bays…",
  };

  const STATIC_TITLES = {
    "#btn-mine-toggle": "Mine only — hide incoming feed and show only your own, pinned & saved cards (key M)",
    "#btn-spaces-overview": "Manage all bays & collections",
    "#btn-edit-active": "Manage RSS/Atom feeds, web links & archive sources",
    "#btn-foto-toggle": "Silent Light-Table — hide text, uncropped images on any paper",
    "#btn-paper-toggle": "Paper presets, Night mode & custom paper builder (key V)",
    "#btn-floor-down": "Zoom in: Stacks → Desk → Depth (wheel up / pinch out / E)",
    "#btn-floor-up": "Zoom out: Depth → Desk → Stacks & Decks (wheel down / pinch in / Q)",
    "#btn-grid-center": "Center on origin (key C)",
    "#btn-shelf-toggle": "Desk grid, proximity, pins, recipe & trail",
    "#btn-hud-search": "Quick search (/)",
  };

  const savedDeText = new Map();
  const savedDePh = new Map();
  const savedDeTitle = new Map();

  function applyStaticDom() {
    document.documentElement.lang = currentLang;
    document.title = t(
      "Feed — Geordnetes 2D-Grid × Unendliche Stockwerke",
      "Feed — Ordered 2D Grid × Infinite Layers"
    );
    const en = isEn();

    for (const [sel, enVal] of Object.entries(STATIC_TEXT)) {
      const el = document.querySelector(sel);
      if (!el) continue;
      if (!savedDeText.has(sel)) savedDeText.set(sel, el.textContent);
      el.textContent = en ? enVal : savedDeText.get(sel);
    }
    for (const [sel, enVal] of Object.entries(STATIC_PLACEHOLDERS)) {
      const el = document.querySelector(sel);
      if (!el) continue;
      if (!savedDePh.has(sel)) savedDePh.set(sel, el.getAttribute("placeholder") || "");
      el.setAttribute("placeholder", en ? enVal : savedDePh.get(sel));
    }
    for (const [sel, enVal] of Object.entries(STATIC_TITLES)) {
      const el = document.querySelector(sel);
      if (!el) continue;
      if (!savedDeTitle.has(sel)) savedDeTitle.set(sel, el.getAttribute("title") || "");
      el.setAttribute("title", en ? enVal : savedDeTitle.get(sel));
    }

    // Topbar Fächer / Bays button label prefix while keeping live count span intact
    const spBtn = document.getElementById("btn-spaces-overview");
    if (spBtn && spBtn.firstChild && spBtn.firstChild.nodeType === 3) {
      spBtn.firstChild.textContent = en ? "Bays (" : "Fächer (";
    }
    // Shelf search link preserving <kbd>/</kbd>
    const shSearch = document.getElementById("btn-shelf-search");
    if (shSearch && shSearch.firstChild && shSearch.firstChild.nodeType === 3) {
      shSearch.firstChild.textContent = en ? "Search " : "Suchen ";
    }
    // Quick-Search footer hint
    const qsFootSpan = document.querySelector(".qs-foot span:first-child");
    if (qsFootSpan) qsFootSpan.textContent = en ? "↑↓ select · Enter jump" : "↑↓ wählen · Enter springen";

    // v72 Unified Sources Drawer labels
    const hideDemoSpan = document.querySelector("#toggle-hide-demos + span");
    if (hideDemoSpan) hideDemoSpan.innerHTML = en ? 'Hide starter cards <span class="muted sm">(your sources only)</span>' : 'Demo-Karten ausblenden <span class="muted sm">(nur eigene Quellen)</span>';
    const shareTagSpan = document.querySelector("#toggle-share-spatial-tags + span");
    if (shareTagSpan) {
      const subEl = shareTagSpan.querySelector("#src-spatial-sig-lbl");
      if (shareTagSpan.firstChild && shareTagSpan.firstChild.nodeType === 3) {
        shareTagSpan.firstChild.textContent = en ? "Share tag sharpening " : "Tag-Schärfen teilen ";
      }
      if (subEl && !subEl.textContent.includes("aktiv") && !subEl.textContent.includes("active")) {
        subEl.textContent = en ? "(Opt-in · public)" : "(Opt-in · öffentlich)";
      }
    }
    const xmlSum = document.querySelector("#src-backup-details details > summary");
    if (xmlSum) xmlSum.textContent = en ? "Paste offline XML directly" : "Offline-XML direkt einfügen";

    // v115 Recipe Tab static headings (360° Audit -> Pins -> Digs -> Topics -> Freshness; rest inside Fine-tuning)
    const rdHeads = document.querySelectorAll("#rd-pane-tuning > .rd-section .rd-lbl");
    const enRd = ["360° Algo Audit", "Pins steer feed", "Digs · Searched Terms", "Topics (#Tags)", "Freshness"];
    const deRd = ["360° Algo-Bilanz", "Pins beeinflussen Feed", "Digs · Gesuchte Begriffe", "Themen (#Tags)", "Aktualität"];
    rdHeads.forEach((el, i) => {
      if (enRd[i]) el.textContent = en ? enRd[i] : deRd[i];
    });
    const radarLbl = document.querySelector("#rd-radar-lbl");
    if (radarLbl) radarLbl.textContent = en ? "Context Radar · on this desk" : "Kontext-Radar · dieser Tisch";
    const radarHint = document.querySelector("#rd-radar-hint");
    if (radarHint) radarHint.textContent = en ? "+ boost · − hide" : "+ mehr · − raus";
    const advHeads = document.querySelectorAll("#rd-advanced-details > .rd-section .rd-lbl");
    const enAdv = ["Substance", "Feed Mode", "People & Profiles"];
    const deAdv = ["Substanz", "Feed-Modus", "Leute & Profile"];
    advHeads.forEach((el, i) => {
      if (enAdv[i]) el.textContent = en ? enAdv[i] : deAdv[i];
    });
    const advSum = document.querySelector("#rd-advanced-details > summary");
    if (advSum) {
      advSum.textContent = en ? "Fine-tuning · Substance & Mode" : "Feinjustierung · Substanz & Modus";
    }
    const freshLabels = document.querySelectorAll("#rd-freshness + .rd-row-between span");
    const enFresh = ["Timeless", "Fresh"];
    const deFresh = ["Zeitlos", "Frisch"];
    freshLabels.forEach((el, i) => {
      if (enFresh[i]) el.textContent = en ? enFresh[i] : deFresh[i];
    });
    const subLabels = document.querySelectorAll("#rd-substance + .rd-row-between span");
    const enSub = ["Light", "Balanced", "Deep"];
    const deSub = ["Leicht", "Ausgewogen", "Tief"];
    subLabels.forEach((el, i) => {
      if (enSub[i]) el.textContent = en ? enSub[i] : deSub[i];
    });
    const starterSum = document.querySelector("#src-starter-feeds")?.closest("details")?.querySelector("summary");
    if (starterSum) starterSum.textContent = en ? "Examples · open feeds" : "Beispiele · offene Feeds";
    const spBundleLbl = document.querySelector('#spaces-drawer label[title*="Paket"], #spaces-drawer label:has(#sp-import-bundle-file)');
    if (spBundleLbl && spBundleLbl.firstChild && spBundleLbl.firstChild.nodeType === 3) {
      spBundleLbl.firstChild.textContent = en ? "Bundle ↑" : "Paket ↑";
    }

    // Paper builder dial labels
    const dialLabels = document.querySelectorAll("#rd-dlens-workbench .shelf-dial-row > .mono");
    const enDials = ["Type", "Media", "Texture"];
    const deDials = ["Schrift", "Medien", "Textur"];
    dialLabels.forEach((el, i) => {
      if (enDials[i]) el.textContent = en ? enDials[i] : deDials[i];
    });
    const colorChips = document.querySelectorAll("#rd-dlens-workbench .fss-color-chip");
    const enCols = ["Base", "Card", "Ink", "Accent"];
    const deCols = ["Grund", "Karte", "Tinte", "Akzent"];
    colorChips.forEach((lbl, i) => {
      const last = lbl.lastChild;
      if (last && last.nodeType === 3 && enCols[i]) last.textContent = en ? enCols[i] : deCols[i];
    });

    // Update DE/EN toggle pills active state
    document.querySelectorAll("[data-set-lang]").forEach((btn) => {
      const on = btn.dataset.setLang === currentLang;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });

    // Update legal footer badge & Blatt mode tab
    const legBadge = document.querySelector(".src-legal-foot .mono");
    if (legBadge) legBadge.textContent = en ? "AGPL-3.0 · Local" : "AGPL-3.0 · Lokal";
    const sheetBtn = document.getElementById("btn-mode-sheet");
    if (sheetBtn) {
      sheetBtn.textContent = en ? "Sheet" : "Blatt";
      sheetBtn.title = en
        ? "Full-screen Sheet (Markdown & LaTeX block editor + card database)"
        : "Vollbild-Blatt (Block-Editor mit Markdown, LaTeX & Karten-Datenbank)";
    }
  }

  // Idiomatic English translations for built-in spaces & curated starter cards
  const EN_SPACES = {
    "live-netz": { name: "Live Web", groups: { "Offenes Netz": "Open Web", Rausfiltern: "Filter Out" } },
    "fashion-editorial": { name: "Fashion · 032c", groups: { "Atelier & Print": "Atelier & Print", "Runway & Form": "Runway & Form", "0% Hype": "0% Hype" } },
    "anime-cyber": { name: "Anime · 90s Cyber", groups: { "Nihei & Megastruktur": "Nihei & Megastructure", "Sakuga & Sound": "Sakuga & Sound", "0% Drama": "0% Drama" } },
    "kpop-live": { name: "K-Pop Live (0% Drama)", groups: { "Mein Kern": "Core", Nachbarn: "Neighbors", "0% Drama": "0% Drama" } },
    werkstatt: { name: "Workshop", groups: { "Audio & DSP": "Audio & DSP", "Local-First & UI": "Local-First & UI", Rausfiltern: "Filter Out" } },
    "archiv-regal": { name: "Archive Shelf", groups: { "Bücher & Quellen": "Books & Sources", "Audio & Technik": "Audio & Craft", Rausfiltern: "Filter Out" } },
    wohnzimmer: { name: "Living Room (E2EE)", groups: { "Enge Freunde": "Close Friends" } },
  };

  const EN_CARDS = {
    "ia-byte-magazine-1975-09": {
      cluster: "Computer Archive",
      source: "Archive · Magazine (1975)",
      body: "The very first issue of BYTE from the Internet Archive: homebrew computers, schematics, and honest craft long before app stores.",
      artifact: "archive.org · 1975 · 22 Files (PDF / Full Text)",
    },
    "ia-whole-earth-1969": {
      cluster: "Cybernetics & Systems",
      source: "Archive · Book (1969)",
      body: "The grandfather of curated tool catalogs: book recommendations, cybernetics, craft, and direct references instead of algorithmic ad-feeds.",
    },
    "fa-032c-berlin": {
      meta: "18m ago · Print Note",
      title: "032c Berlin — Brutalist Tailoring, Heavy Newsprint & Culture Dossiers",
      body: "Why 032c works between St. Agnes concrete, Swiss grid typography, and ready-to-wear: zero glossy ad-speak, sharp type, and real references.",
      artifact: "032c · Print & Space · Berlin",
    },
    "fa-balenciaga-couture": {
      meta: "42m ago · Runway",
      title: "Balenciaga Couture — Sculpted Shoulders, Trompe-l'œil & Architectural Volume",
      body: "From Cristóbal Balenciaga's 1957 sack silhouettes to Demna's extreme proportions: fabric treated like cast concrete and bodywork, never decoration.",
    },
    "fa-demna-silhouette": {
      meta: "2h ago · Pattern Study",
      source: "Fashion · Archive",
      title: "From Margiela 1997 to Balenciaga: Anatomy of the Exaggerated Shoulder Line",
      body: "Hidden internal padding, shifted sleeve pitch, and heavy felted wool — how pattern construction lets a coat stand like architecture.",
      artifact: "Pattern Archive · 1997–2025",
    },
    "fa-dazed-visual": {
      meta: "3h ago · Essay",
      title: "Dazed, AnOther & 032c: Why Direct Flash and Matte Paper Age More Honestly",
      body: "Tip for this space: under Sources you can subscribe to Dazed & AnOther live RSS in 1 click and bind them straight to Fashion · 032c.",
      artifact: "Editorial · Live RSS Ready",
    },
    "fa-rick-brutalism": {
      meta: "4h ago · Object Study",
      title: "Monochrome Brutalism: Form, Sole Architecture & Material Weight Over Logos",
      body: "Black horsehide, raw crepe soles, washed heavy cotton — a quiet aesthetic built on silhouette and wear instead of seasonal hype.",
      artifact: "Material Study · Monochrome",
    },
    "fa-miyake-pleats": {
      meta: "5h ago · 1993",
      source: "Fashion · Textile",
      title: "Issey Miyake Pleats Please (1993): Thermal Folding as Industrial Craft",
      body: "Cut oversized first, then heat-pressed into permanent pleats — one single material principle that stays weightless, architectural, and timeless.",
      artifact: "Textile Archive · 1993",
    },
    "an-nihei-blame": {
      meta: "15m ago · Manga Study",
      title: "Tsutomu Nihei — BLAME!: Endless Megastructure, Concrete Silence & Zero-Dialogue Pacing",
      body: "Killy walks across hundreds of pages of kilometer-high shafts without speaking a word. Nihei's architectural training turns every spread into dense black ink space.",
    },
    "an-lain-wired": {
      meta: "38m ago · 1998",
      title: "Serial Experiments Lain (1998) — Powerline Hum, CRT Flicker & Net Identity",
      body: "No other 90s anime captures the quiet 60Hz hum of neighborhood transformers, stark daylight shadows, and the fading membrane between bedroom and Wired.",
    },
    "an-gits-1995": {
      meta: "1h ago · 1995",
      title: "Ghost in the Shell (1995) — Kenji Kawai's Choirs & Rain-Soaked Kowloon Interludes",
      body: "The three-minute boat sequence without a single line of dialogue: hand-painted cel backgrounds, wet asphalt reflections, and stark choral percussion.",
    },
    "an-texhnolyze": {
      meta: "2h ago · 2003",
      title: "Texhnolyze (2003) & Ergo Proxy — 12 Minutes Without Dialogue in Late-Cel Cyber-Noir",
      body: "Opening episode: eleven full minutes of shadow, dust, and mechanical noise — uncompromising atmosphere instead of exposition dumps.",
    },
    "an-nihei-biomega": {
      meta: "3h ago · Manga Craft",
      title: "Tsutomu Nihei — Biomega & ABARA: Kinetic Ink Speedlines & Brutalist Infrastructure",
      body: "Heavy motorcycles across fractured concrete bridges, raw crosshatching, and biomechanical silhouettes — ink as raw kinetic force instead of sterile vectors.",
    },
    "an-angels-egg": {
      meta: "4h ago · 1985",
      title: "Angel's Egg (1985) & Akira (1988) — Hand-Painted Cel Lighting & True 24fps Sakuga",
      body: "From Yoshitaka Amano's gothic watercolor skies to Akira's hand-drawn tail-light trails: why analog cel photography carries an irreplaceable physical weight.",
    },
    "kp-bts-encore": {
      meta: "3m ago",
      source: "Public · Stage",
      title: "BTS UNPLUGGED Encore — Raw Microphone Without Backing Track (Seoul)",
      body: "Just dropped: 4-part live vocal harmonies completely unedited. Zero autotune — surfaced straight to center by your recipe.",
    },
    "kp-bts-choreo": {
      meta: "48m ago",
      title: "BTS Practice Room: Polyrhythm Shift in the Bridge (0.75×)",
      body: "Beat-by-beat footwork locked to the snare — clean practice-room camera with zero frantic TV cuts.",
    },
    "kp-bts-studio": {
      meta: "2h ago",
      title: "BTS Backstage Log: Analog Juno-106 Pad for the New B-Side",
      body: "Short 90-second look straight from the late-night studio synth rack with zero PR polish.",
    },
    "kp-bp-liveband": {
      meta: "22m ago",
      title: "Blackpink Live-Band Arrangement: Rock Outro with Real Drums",
      body: "The touring band hits the finale twice as hard as the studio cut — crystal-clear soundboard recording.",
    },
    "kp-bp-choreo": {
      meta: "3h ago",
      title: "Blackpink Lighting & Camera Choreo: Why the Cut Feels So Precise",
      body: "Timecode-locked camera rigs synced to eighth-note drops — a masterclass in live stage direction.",
    },
    "kp-nj-unplugged": {
      meta: "2h ago",
      title: "NewJeans Acoustic Session: Rhodes Piano + Quiet 2-Step Drums",
      body: "Intimate 15-minute session built around warm Fender Rhodes chords instead of stadium loudness.",
    },
    "kp-drama-demo": {
      cluster: "Drama (filtered)",
      title: "SCANDAL?! Smiled 0.4 Seconds Too Late — Fanwar Escalates!!",
      body: "Demo for negative weights: pushed to the far edge and filtered out via #drama -1.5 — never in your center.",
    },
    "col-kpop-sound-study": {
      title: "Why BTS Sounds So Warm Live: 3 Clips Stitched Together",
    },
    "cur-tarek-on-bts": {
      title: "Tarek on BTS Encore: Why the Raw Mic Doesn't Clip at 02:14",
      body: "Listen closely to the transients at 02:14: there's a gentle optical compressor ahead of the converter — keeping all four voices three-dimensional.",
    },
    "wk-arxiv-tpt": {
      title: "Topology-Preserving Transform (TPT) for Analog Filters Without 1-Sample Delay",
      body: "Clean trapezoidal integration for virtual-analog ladder filters — stable under rapid cutoff modulation.",
    },
    "wk-zdf-rust": {
      title: "Zero-Delay Feedback Filter in 90 Lines of Rust — Zero Zipper Noise",
      body: "Lock-free parameter smoothing + TPT state-variable filter with clean unit tests.",
    },
    "wk-hardware": {
      title: "Heavy Brass Encoders + E-Ink Instead of Yet Another Touchscreen",
      body: "Tactile detents you can operate blind — why physical tools age better than glossy slabs of glass.",
    },
    "wk-local-vault": {
      title: "HKDF Subkeys Over a Blind Drop-Box for Local-First Sync",
      body: "Deterministic local encryption with zero server-side knowledge of your notes or spaces.",
    },
    "wk-spatial-grid": {
      title: "Ordered 2D Grid × Infinite Layers Instead of a 1D Endless Slot Machine",
      body: "Spatial memory lets you place ideas beside each other instead of drowning them in chronological scroll.",
    },
    "lnk-nadia-medium": {
      title: "Software Like a Good Bicycle Instead of a Casino",
      body: "Tools should leave you clearer than when you arrived — calm, repairable, and owned by the person using them.",
    },
    "fr-mira-walk": {
      title: "Fog Over the Canal — 35mm Walk Before 7 AM",
      body: "Quiet rolls of HP5 before the city wakes up.",
    },
    "fr-jonas-bread": {
      title: "78% Hydration Sourdough Without the Pancake Effect",
      body: "Two gentle coil folds and a cold retard make all the difference.",
    },
    "fr-lena-loop": {
      title: "12-Minute Tape Loop from an Old Upright Piano & Rain",
      body: "Recorded onto a half-speed cassette deck with the window cracked open.",
    },
    "fr-mira-pattern": {
      title: "Christopher Alexander (1977): Why Spaces Need Thresholds",
      body: "Rooms feel calm when transitions between public and private are legible.",
    },
  };

  const deSpaceSnap = new Map();
  const deCardSnap = new Map();

  function localizeData(DATA, spaces) {
    const en = isEn();
    if (DATA && Array.isArray(DATA.cards)) {
      for (const c of DATA.cards) {
        if (!c || !c.id || !EN_CARDS[c.id]) continue;
        if (!deCardSnap.has(c.id)) {
          deCardSnap.set(c.id, {
            title: c.title,
            body: c.body,
            meta: c.meta,
            source: c.source,
            artifact: c.artifact,
            cluster: c.cluster,
          });
        }
        const src = en ? { ...deCardSnap.get(c.id), ...EN_CARDS[c.id] } : deCardSnap.get(c.id);
        Object.assign(c, src);
      }
    }
    const lists = [DATA && DATA.defaultSpaces, spaces].filter(Array.isArray);
    for (const arr of lists) {
      for (const sp of arr) {
        if (!sp || !sp.id || !EN_SPACES[sp.id]) continue;
        if (!deSpaceSnap.has(sp.id)) {
          deSpaceSnap.set(sp.id, {
            name: sp.name,
            groups: (sp.tagGroups || []).map((g) => g.name),
          });
        }
        const orig = deSpaceSnap.get(sp.id);
        const enDef = EN_SPACES[sp.id];
        if (en) {
          if (sp.name === orig.name) sp.name = enDef.name;
          for (const g of sp.tagGroups || []) {
            if (enDef.groups && enDef.groups[g.name]) g.name = enDef.groups[g.name];
          }
        } else {
          if (sp.name === enDef.name) sp.name = orig.name;
          (sp.tagGroups || []).forEach((g, idx) => {
            if (orig.groups[idx] && enDef.groups && enDef.groups[orig.groups[idx]] === g.name) {
              g.name = orig.groups[idx];
            }
          });
        }
      }
    }
  }

  function setLang(next, onChanged) {
    const clean = next === "en" ? "en" : "de";
    currentLang = clean;
    try { localStorage.setItem(STORAGE_KEY, clean); } catch {}
    applyStaticDom();
    if (typeof onChanged === "function") onChanged(clean);
  }

  window.FEED_I18N = {
    getLang: () => currentLang,
    isEn,
    t,
    setLang,
    applyStaticDom,
    localizeData,
  };
})();
