// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/* Feed — Geordnetes 2D-Grid × Infinite Pinch-Zoom-In (Z) × Collage-Transklusion & Provenienz
 * Core paradigm ("Infinite Zoom-In statt Infinite Scroll nach unten"):
 *   - Every card snaps cleanly onto an aligned 2D grid (zero messy overlaps).
 *   - Pan freely in ALL 4 directions (mouse drag, 1-finger touch, trackpad horizontal swipe, WASD / Arrows).
 *   - Zoom IN continuously anywhere on the grid (2-finger touch pinch, trackpad pinch, mouse wheel, or double-click):
 *     Crossing the optical threshold seamlessly opens a BRAND-NEW ordered 2D cluster centered on THAT exact card!
 *   - Any card/slice can be collected ("Sammeln") into a Collage Post carrying verifiable blake3 provenance pointers:
 *     Zooming INTO a Collage Card unfolds its entire Provenance Graph (all original sources + exact clipped slices)!
 *   - Every Space IS a shareable recipe (#recipe=...) with grouped #hashtag weights & Fix/Adaptive mode.
 */
(() => {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const DATA = window.FEED_DATA;
  const ENG = window.FEED_ENGINE;
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const fmtW = (n) => {
    const r = Math.round(Number(n || 0) * 100) / 100;
    return `${r >= 0 ? "+" : ""}${r.toFixed(2).replace(/\.?0+$/, (m) => (m === ".00" ? "" : m))}`;
  };

  // Deterministic lightweight blake3-style content identifier for provenance tracking
  function makeCid(input) {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    const str = String(input || "");
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    }
    return `blake3:${h1.toString(16).padStart(8, "0").slice(0, 4)}${h2.toString(16).padStart(8, "0").slice(0, 4)}`;
  }

  const CARD_ASPECTS = {
    "9:16": { dw: 182, dh: 308, mw: 164, mh: 272 },
    "3:4": { dw: 232, dh: 308, mw: 204, mh: 272 },
    "1:1": { dw: 308, dh: 308, mw: 272, mh: 272 },
    "4:3": { dw: 308, dh: 232, mw: 272, mh: 204 },
    "16:9": { dw: 308, dh: 182, mw: 272, mh: 164 },
  };
  const TABLE_MODULES = {
    auto: { dw: 308, dh: 308, mw: 272, mh: 272 },
    "1:1": { dw: 308, dh: 308, mw: 272, mh: 272 },
    "4:3": { dw: 336, dh: 252, mw: 288, mh: 216 },
    "3:4": { dw: 264, dh: 352, mw: 234, mh: 312 },
  };
  let _tableMod = (() => {
    try {
      const v = localStorage.getItem("feed_table_module_v1");
      return TABLE_MODULES[v] ? v : "1:1";
    } catch {
      return "1:1";
    }
  })();
  let _tableGap = (() => {
    try {
      const v = Number(localStorage.getItem("feed_table_gap_v1"));
      return [0, 16, 28].includes(v) ? v : 16;
    } catch {
      return 16;
    }
  })();
  const isMobile = () => window.innerWidth <= 780;
  const getTableModule = () => _tableMod;
  const getTableGap = () => _tableGap;
  const tileW = (modOverride = null) => {
    const m = TABLE_MODULES[modOverride || _tableMod] || TABLE_MODULES["1:1"];
    return isMobile() ? m.mw : m.dw;
  };
  const tileH = (modOverride = null) => {
    const m = TABLE_MODULES[modOverride || _tableMod] || TABLE_MODULES["1:1"];
    return isMobile() ? m.mh : m.dh;
  };
  const cellW = (modOverride = null) => {
    const tw = tileW(modOverride);
    const gap = modOverride ? 16 : _tableGap;
    return gap === 0 ? tw - 1 : tw + gap;
  };
  const cellH = (modOverride = null) => {
    const th = tileH(modOverride);
    const gap = modOverride ? 16 : _tableGap;
    return gap === 0 ? th - 1 : th + gap;
  };
  function cardNativeAspect(card) {
    if (!card) return "1:1";
    if (card.aspectRatio && CARD_ASPECTS[card.aspectRatio]) return card.aspectRatio;
    const tags = (card.tags || []).map((t) => String(t).toLowerCase());
    if (card.format === "video" || tags.some((t) => ["reel", "reels", "clip", "choreo", "short", "vertical"].includes(t))) return "9:16";
    if (tags.some((t) => ["anime", "cinema", "film", "trailer", "widescreen", "stage", "live-vocals"].includes(t))) return "16:9";
    if (card.isArchiveHarvest || card.format === "paper" || tags.some((t) => ["buch", "book", "magazin", "archiv", "poster", "fotografie"].includes(t))) return "3:4";
    const blocks = Array.isArray(card.blocks) ? card.blocks : [];
    const hasImg = card.format === "image" || blocks.some((b) => b.type === "image" || b.type === "linked-photo");
    if (hasImg && (card.isRssItem || card.isWebDistilled)) return "4:3";
    return "1:1";
  }
  function applyTableGeometry() {
    document.documentElement.style.setProperty("--tile-w", `${tileW()}px`);
    document.documentElement.style.setProperty("--tile-h", `${tileH()}px`);
    document.body.classList.toggle("table-contact-sheet", _tableGap === 0);
    document.body.classList.toggle("table-mod-auto", _tableMod === "auto");
  }
  function setTableModule(mod) {
    if (!TABLE_MODULES[mod]) return;
    _tableMod = mod;
    try { localStorage.setItem("feed_table_module_v1", mod); } catch {}
    applyTableGeometry();
  }
  function setTableGap(gap) {
    const g = [0, 16, 28].includes(Number(gap)) ? Number(gap) : 16;
    _tableGap = g;
    try { localStorage.setItem("feed_table_gap_v1", String(g)); } catch {}
    applyTableGeometry();
  }

  function cardGridSpan(card) {
    const l = card && card.layout;
    if (!l) return { sx: 1, sy: 1 };
    return {
      sx: Math.max(1, Math.min(4, Math.round(Number(l.spanX || 1)))),
      sy: Math.max(1, Math.min(4, Math.round(Number(l.spanY || 1)))),
    };
  }
  function tilePixelDims(t, modOverride = null) {
    const sx = Math.max(1, Number((t && t.spanX) || 1));
    const sy = Math.max(1, Number((t && t.spanY) || 1));
    const ar = t && (t.aspectRatio || (t.layout && t.layout.aspectRatio));
    if (sx === 1 && sy === 1 && ar && CARD_ASPECTS[ar]) {
      const a = CARD_ASPECTS[ar];
      return { w: isMobile() ? a.mw : a.dw, h: isMobile() ? a.mh : a.dh };
    }
    return {
      w: tileW(modOverride) + (sx - 1) * cellW(modOverride),
      h: tileH(modOverride) + (sy - 1) * cellH(modOverride),
    };
  }

  const ZOOM_IN_THRESHOLD = 1.54;
  const ZOOM_OUT_THRESHOLD = 0.50; // Safe optical overview cushion (0.55..0.85x) before collapsing into ½× / ¼×!

  // Ordered outward spiral coordinates starting at (0, 0)
  function spiralCoords(count) {
    const out = [{ gx: 0, gy: 0 }];
    let gx = 0, gy = 0, step = 1;
    const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    let d = 0;
    while (out.length < count) {
      for (let rep = 0; rep < 2 && out.length < count; rep++) {
        const [dx, dy] = dirs[d % 4];
        for (let s = 0; s < step && out.length < count; s++) {
          gx += dx;
          gy += dy;
          out.push({ gx, gy });
        }
        d++;
      }
      step++;
    }
    return out;
  }

  const FORMAT_DEFS = [
    { id: "audio", label: "Audio" },
    { id: "image", label: "Bild" },
    { id: "text", label: "Text" },
    { id: "reply", label: "Reaktion" },
    { id: "paper", label: "Paper" },
    { id: "forum", label: "Forum" },
    { id: "archive", label: "Archiv" },
    { id: "collage", label: "Collage" },
    { id: "video", label: "Video/Reel" },
  ];
  const VALID_FMT_IDS = new Set(FORMAT_DEFS.map((f) => f.id));

  // ==================== CONTINUOUS 0–100% SOCIAL ORIGIN SLIDER (0% FREUNDE <-> 100% OFFENE WELT; "ICH/STAPEL" LIVES ON ZOOM-OUT!) ====================
  const SOCIAL_RADIUS_DEFS = [
    { level: 0, pct: 0, short: "Freunde", label: "Freunde", color: "#368470", desc: "0–18 % — Direkte Freunde & am stärksten interagierte Nodes" },
    { level: 1, pct: 33, short: "Bekannte", label: "Bekannte", color: "#4d86a8", desc: "19–50 % — Freunde, Bekannte (2. Grad) & regelmäßig gelesene Quellen" },
    { level: 2, pct: 67, short: "Themen", label: "Themen", color: "#5e56a6", desc: "51–83 % — Dein kuratiertes Themen-Netz, Kanäle & RSS-Feeds" },
    { level: 3, pct: 100, short: "Welt", label: "Welt", color: "#b4783c", desc: "84–100 % — Freie Themen-Welt unabhängig von Kontakten" },
  ];

  // Deterministic social-graph defaults for demo cards that don't explicitly carry socialDegree
  const SECOND_DEGREE_VIA_BY_ID = {
    "wk-zdf-rust": "über Lena",
    "wk-hardware": "über Lena",
    "wk-local-vault": "über Mira",
    "col-kpop-sound-study": "über Jonas",
    "cur-tarek-on-bts": "über Lena",
    "cur-yuna-on-forum2007": "über Jonas",
    "of-calm-essay": "über Mira",
  };
  const GLOBAL_STREAM_IDS = new Set(["of-hype-demo", "kp-drama-demo", "gw-global-stadium-debate", "gw-global-coffee-price"]);
  const DEFAULT_CHANNEL_SUGGESTIONS = ["Werkstatt", "Musik", "Alltag", "Studio", "Familie"];

  function allKnownChannels() {
    const set = new Set(DEFAULT_CHANNEL_SUGGESTIONS);
    for (const c of DATA.cards || []) {
      const ch = String((c && c.channel) || "").trim();
      if (ch) set.add(ch);
    }
    return Array.from(set);
  }

  function cardAuthorForVisibility(vis, channel = "") {
    const ch = String(channel || "").trim();
    if (vis === "e2ee" || vis === "friends") return ch ? `Du · Freunde (${ch})` : "Du · Freunde";
    if (vis === "anon") return ch ? `Anonym · ${ch}` : "Anonym";
    if (vis === "public") return ch ? `Du · ${ch}` : "Du · Öffentlich";
    return "Du · Privat";
  }

  function activeSocialRadiusPct(sp = activeSpace()) {
    if (sp && typeof sp.socialRadiusPct === "number" && !Number.isNaN(sp.socialRadiusPct)) {
      return clamp(Math.round(sp.socialRadiusPct), 0, 100);
    }
    if (sp && typeof sp.socialRadius === "number" && !Number.isNaN(sp.socialRadius)) {
      if (sp.socialRadius <= 3) return [0, 33, 67, 100][clamp(Math.round(sp.socialRadius), 0, 3)];
      return clamp(Math.round(sp.socialRadius), 0, 100);
    }
    return sp && sp.id === "wohnzimmer" ? 0 : 67;
  }

  function activeSocialRadius(sp = activeSpace()) {
    const pct = activeSocialRadiusPct(sp);
    if (pct <= 18) return 0;
    if (pct <= 50) return 1;
    if (pct <= 83) return 2;
    return 3;
  }

  function cardSocialMeta(card) {
    if (!card) return { degree: 3, via: "" };
    if (card.isUserLocal || card.isForgeDoc) {
      return { degree: 0, via: "Du" };
    }
    if (typeof card.socialDegree === "number") {
      // Legacy 0..3 -> shift friend=1, 2nd=2, topic=3, world=4
      const raw = clamp(Math.round(card.socialDegree), 0, 3);
      return { degree: raw + 1, via: card.socialVia || "" };
    }
    if (card.pool === "freunde" || card.visibility === "e2ee" || card.visibility === "friends") {
      return { degree: 1, via: card.channel ? `Freunde · ${card.channel}` : "Freund · 1. Grad" };
    }
    if (SECOND_DEGREE_VIA_BY_ID[card.id]) {
      return { degree: 2, via: SECOND_DEGREE_VIA_BY_ID[card.id] };
    }
    if (GLOBAL_STREAM_IDS.has(card.id)) {
      return { degree: 4, via: "Offene Welt" };
    }
    return { degree: 3, via: "" };
  }

  function cardNodeKey(card) {
    if (!card) return "";
    const raw = card.author || card.cluster || card.source || card.pool || "";
    return cleanCardSourceName(raw).toLowerCase().trim();
  }

  // Real local interaction affinity: tracks which nodes/authors & cards YOU actually saved, cited, replied to, pinned, or read!
  function computeNodeInteractionMap(sp = activeSpace()) {
    const byNode = new Map();
    const byCard = new Map();
    const bumpNode = (key, amt) => {
      if (!key) return;
      byNode.set(key, (byNode.get(key) || 0) + amt);
    };
    const bumpCard = (id, amt) => {
      if (!id) return;
      byCard.set(id, (byCard.get(id) || 0) + amt);
    };
    const pinnedSet = new Set(activePins(sp).map((p) => p.baseId));
    for (const c of DATA.cards || []) {
      if (!c) continue;
      const nk = cardNodeKey(c);
      if (state.savedByBaseId && state.savedByBaseId[c.id]) {
        bumpCard(c.id, 3.0);
        bumpNode(nk, 2.2);
      }
      if (pinnedSet.has(c.id)) {
        bumpCard(c.id, 3.5);
        bumpNode(nk, 2.5);
      }
      const vote = state.votes && state.votes[`${sp.id}::${c.id}`];
      if (vote > 0) {
        bumpCard(c.id, 2.0);
        bumpNode(nk, 1.4);
      }
      const hl = state.highlightsByCard && state.highlightsByCard[c.id];
      if (Array.isArray(hl) && hl.length) {
        bumpCard(c.id, 2.5);
        bumpNode(nk, 1.8);
      }
      if (isCardSeen(c)) {
        bumpCard(c.id, 0.7);
        bumpNode(nk, 0.45);
      }
      // Citations/embeds inside user's own BSP tiles & collages pull the cited author/card strongly closer!
      if ((c.isUserLocal || c.isForgeDoc) && Array.isArray(c.provenance)) {
        for (const pr of c.provenance) {
          if (pr.originBaseId) bumpCard(pr.originBaseId, 3.8);
          if (pr.originAuthor) bumpNode(cleanCardSourceName(pr.originAuthor).toLowerCase().trim(), 2.8);
        }
      }
      if (c.replyTo && c.replyTo.baseId) {
        bumpCard(c.replyTo.baseId, 3.0);
        if (c.replyTo.author) bumpNode(cleanCardSourceName(c.replyTo.author).toLowerCase().trim(), 2.2);
      }
    }
    return {
      byNode,
      byCard,
      cardAffinity(card) {
        if (!card) return 0;
        const cScore = byCard.get(card.id) || 0;
        const nScore = byNode.get(cardNodeKey(card)) || 0;
        return cScore + Math.min(8, nScore * 0.75);
      },
    };
  }

  // Continuous 0..100 concentric social distance from YOU (0 = Du, ~18 = Freunde, ~42 = Bekannte, ~66 = Themen, ~90 = Welt)
  function cardSocialDistance(card, sp = activeSpace(), score = 0, interMap = null) {
    if (!card) return 100;
    if (card.isUserLocal || card.isForgeDoc) return 0; // Always YOUR core (survives down to 0% = Du)
    const meta = cardSocialMeta(card);
    const aff = interMap ? interMap.cardAffinity(card) : 0;
    // Strong interaction pulls familiar/cited/saved nodes right into the Freunde/Bekannte rings (up to -48 pts), never down to 0!
    const affinityPull = Math.min(48, aff * 8.2);
    // Gentle deterministic spread across each ring so cards fade out piece-by-piece as the slider moves!
    const scoreNudge = clamp(-Number(score || 0) * 3.5, -8, 9);
    const hashJitter = (parseInt(makeCid(card.id || card.title).slice(-3), 16) % 13) - 6; // -6..+6
    let base = 66;
    if (meta.degree === 1) base = 18 + Math.round(hashJitter * 0.6); // Freunde: ~14..22
    else if (meta.degree === 2) base = 42 + Math.round(hashJitter * 1.1) + scoreNudge * 0.4; // Bekannte: ~34..50
    else if (meta.degree === 3) {
      const inSpace = (sp.sources || []).includes(card.pool) || card.isRssItem || card.isWebDistilled || card.isWebLinkStub;
      base = (inSpace ? 64 : 84) + hashJitter * 1.4 + scoreNudge; // Themen: ~52..76
    } else {
      base = 90 + Math.round(hashJitter * 1.2) + scoreNudge * 0.5; // Welt: ~80..100
    }
    return clamp(Math.round(base - affinityPull), 4, 100);
  }

  function cardMatchesSocialRadius(card, sp = activeSpace(), tw = null, pinnedIds = null) {
    if (!card) return false;
    if (pinnedIds && pinnedIds.has(card.id)) return true;
    const meta = cardSocialMeta(card);
    if (meta.degree === 0) return true;
    if (card.visibility === "e2ee" && meta.degree > 1) return false;
    return true;
  }

  function renderSocialRadiusBar(sp = activeSpace()) {
    const bar = $("#social-radius-bar");
    if (!bar) return;
    const pct = activeSocialRadiusPct(sp);
    const rad = activeSocialRadius(sp);
    const def = SOCIAL_RADIUS_DEFS[rad] || SOCIAL_RADIUS_DEFS[2];
    bar.dataset.radius = String(rad);
    bar.dataset.pct = String(pct);
    const dot = $("#sr-dot");
    if (dot) dot.style.background = def.color;
    const lbl = $("#sr-label");
    if (lbl) lbl.textContent = `${def.short} · ${pct}%`;
    const slider = $("#social-radius-slider");
    if (slider && Number(slider.value) !== pct) slider.value = String(pct);
    bar.querySelectorAll(".sr-tick").forEach((b) => {
      const targetPct = Number(b.dataset.sr);
      const isActive =
        (targetPct === 0 && pct <= 18) ||
        (targetPct === 33 && pct > 18 && pct <= 50) ||
        (targetPct === 67 && pct > 50 && pct <= 83) ||
        (targetPct === 100 && pct > 83);
      b.classList.toggle("is-active", isActive);
    });
    bar.title = `${def.label} (${pct} %): ${def.desc}`;
  }

  function normalizeFormatFilter(ff) {
    const raw = ff && typeof ff === "object" ? ff : {};
    const inc = Array.isArray(raw.include) ? Array.from(new Set(raw.include.filter((x) => VALID_FMT_IDS.has(x)))) : [];
    const exc = Array.isArray(raw.exclude) ? Array.from(new Set(raw.exclude.filter((x) => VALID_FMT_IDS.has(x) && !inc.includes(x)))) : [];
    return { include: inc, exclude: exc };
  }

  function detectCardFormats(card) {
    if (!card) return ["text"];
    const set = new Set();
    const blocks = Array.isArray(card.blocks) ? card.blocks : [];
    const tags = card.tags || [];
    if (card.format === "audio" || blocks.some((b) => b.type === "audio")) set.add("audio");
    if (
      card.format === "image" ||
      blocks.some((b) => b.type === "image") ||
      Number(card.galleryFrameCount || 0) > 0 ||
      (card.cardStyle && (card.cardStyle.bgImageBlobCid || card.cardStyle.bgImageUrl))
    ) {
      set.add("image");
    }
    if (card.format === "paper" || blocks.some((b) => b.type === "formula")) set.add("paper");
    if (card.format === "forum" || (blocks.some((b) => b.type === "quote") && blocks.some((b) => b.type === "code"))) set.add("forum");
    if (card.isArchiveHarvest) set.add("archive");
    if (card.isCollage || card.isForgeDoc) set.add("collage");
    if (card.replyTo || card.isCuratorReaction) set.add("reply");
    if (card.format === "video" || tags.some((t) => ["video", "reel", "reels", "choreo", "clip"].includes(t))) set.add("video");
    if (!set.size || blocks.some((b) => b.type === "text")) set.add("text");
    return Array.from(set);
  }

  function cardMatchesFormatFilter(card, sp) {
    const ff = normalizeFormatFilter(sp && sp.formatFilter);
    if (!ff.include.length && !ff.exclude.length) return true;
    const fmts = detectCardFormats(card);
    if (ff.include.length && !fmts.some((f) => ff.include.includes(f))) return false;
    if (ff.exclude.length && fmts.some((f) => ff.exclude.includes(f))) return false;
    return true;
  }

  function formatFilterSummary(sp) {
    const ff = normalizeFormatFilter(sp && sp.formatFilter);
    const lbl = (id) => (FORMAT_DEFS.find((f) => f.id === id) || { label: id }).label;
    const parts = [];
    if (ff.include.length) parts.push(`Nur ${ff.include.map(lbl).join(" + ")}`);
    if (ff.exclude.length) parts.push(`Ohne ${ff.exclude.map(lbl).join(", ")}`);
    return parts.join(" · ");
  }

  const allKnownTags = Array.from(new Set(DATA.cards.flatMap((c) => c.tags || []))).sort();
  const DEMO_CARD_IDS = new Set((DATA.cards || []).map((c) => c.id));
  function isBuiltInDemoCard(card) {
    if (!card) return false;
    return DEMO_CARD_IDS.has(card.id) && !card.isUserLocal && !card.isRssItem && !card.isForgeDoc;
  }
  function loadRssSubsLocal() {
    try {
      const raw = localStorage.getItem("feed_rss_subs_v1");
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  function persistRssSubs() {
    try {
      localStorage.setItem("feed_rss_subs_v1", JSON.stringify(state.rssSubs.slice(0, 60)));
    } catch {}
  }
  function loadHideDemosLocal() {
    try {
      return localStorage.getItem("feed_hide_demos_v1") === "1";
    } catch {
      return false;
    }
  }
  function persistHideDemos() {
    try {
      localStorage.setItem("feed_hide_demos_v1", state.hideDemoCards ? "1" : "0");
    } catch {}
  }
  function loadSpatialTagsLocal() {
    try {
      const raw = localStorage.getItem("feed_spatial_tags_v1");
      const obj = raw ? JSON.parse(raw) : {};
      return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
    } catch {
      return {};
    }
  }
  function persistSpatialTags() {
    try {
      localStorage.setItem("feed_spatial_tags_v1", JSON.stringify(state.spatialTagsByCard));
    } catch {}
  }
  function loadShareSpatialGlobalLocal() {
    try {
      return localStorage.getItem("feed_share_spatial_tags_v1") === "1";
    } catch {
      return false;
    }
  }
  function persistShareSpatialGlobal() {
    try {
      localStorage.setItem("feed_share_spatial_tags_v1", state.shareSpatialTagsGlobal ? "1" : "0");
    } catch {}
  }
  function loadGlobalTagSignalsLocal() {
    try {
      const raw = localStorage.getItem("feed_global_tag_signals_v1");
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  function persistGlobalTagSignals() {
    try {
      localStorage.setItem("feed_global_tag_signals_v1", JSON.stringify(state.globalTagSignals.slice(0, 120)));
    } catch {}
  }
  const cloneSpace = (sp) => ({
    ...sp,
    sources: [...(sp.sources || [])],
    tagGroups: (sp.tagGroups || []).map((g) => ({ name: g.name, tags: { ...(g.tags || {}) } })),
  });

  function loadSavedStylesLocal() {
    try {
      const raw = localStorage.getItem("feed_saved_styles_v1");
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  function persistSavedStyles() {
    try {
      localStorage.setItem("feed_saved_styles_v1", JSON.stringify(state.savedStyles.slice(0, 12)));
    } catch {}
  }

  function loadRoomStylesLocal() {
    try {
      const raw = localStorage.getItem("feed_room_styles_v1");
      const obj = raw ? JSON.parse(raw) : {};
      return obj && typeof obj === "object" ? obj : {};
    } catch {
      return {};
    }
  }
  function persistRoomStyles() {
    try {
      const out = {};
      for (const sp of state.spaces) {
        if (sp.roomStyle) out[sp.id] = sp.roomStyle;
      }
      localStorage.setItem("feed_room_styles_v1", JSON.stringify(out));
    } catch {}
  }

  function loadCustomFontsLocal() {
    try {
      const raw = localStorage.getItem("feed_custom_fonts_v1");
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  function persistCustomFonts() {
    try {
      localStorage.setItem("feed_custom_fonts_v1", JSON.stringify(state.customFonts.slice(0, 16)));
    } catch {}
  }

  function defaultStarterPlaylists() {
    return [
      {
        id: "pl-starter-1",
        name: "Sound & Handwerk Tour",
        items: ["ia-byte-magazine-1975-09", "wk-forum-2007", "wk-zdf-rust", "kp-bts-encore"],
      },
    ];
  }
  function loadPlaylistsLocal() {
    try {
      const raw = localStorage.getItem("feed_playlists_v1");
      const arr = raw ? JSON.parse(raw) : null;
      return Array.isArray(arr) && arr.length ? arr : defaultStarterPlaylists();
    } catch {
      return defaultStarterPlaylists();
    }
  }
  function persistPlaylists() {
    try {
      localStorage.setItem("feed_playlists_v1", JSON.stringify(state.playlists.slice(0, 20)));
    } catch {}
  }

  function loadRecipeSnapshotsLocal() {
    try {
      const raw = localStorage.getItem("feed_recipe_snapshots_v1");
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  function persistRecipeSnapshots() {
    try {
      localStorage.setItem("feed_recipe_snapshots_v1", JSON.stringify(state.recipeSnapshots.slice(0, 24)));
    } catch {}
  }

  function loadFeedPresetsLocal() {
    try {
      const raw = localStorage.getItem("feed_presets_v1");
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  function persistFeedPresets() {
    try {
      localStorage.setItem("feed_presets_v1", JSON.stringify(state.feedPresets.slice(0, 24)));
    } catch {}
  }

  function loadFeedBaselineLocal() {
    try {
      const raw = localStorage.getItem("feed_baseline_v1");
      const obj = raw ? JSON.parse(raw) : null;
      return obj && typeof obj === "object" && obj.tags ? obj : null;
    } catch {
      return null;
    }
  }
  function persistFeedBaseline() {
    try {
      if (state.feedBaseline) localStorage.setItem("feed_baseline_v1", JSON.stringify(state.feedBaseline));
      else localStorage.removeItem("feed_baseline_v1");
    } catch {}
  }

  function loadHighlightsLocal() {
    try {
      const raw = localStorage.getItem("feed_highlights_v1");
      const obj = raw ? JSON.parse(raw) : {};
      return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
    } catch {
      return {};
    }
  }
  function persistHighlights() {
    try {
      localStorage.setItem("feed_highlights_v1", JSON.stringify(state.highlightsByCard));
    } catch {}
  }

  function defaultLinkRepairs() {
    return {
      "wk-forum-2007": [
        {
          id: "rep-seed-milo-2026",
          linkId: "lnk-musicdsp-2007",
          by: "Milo",
          newUrl: "https://www.musicdsp.org/en/latest/Filters/24-moog.html",
          note: "Altes Columbia-Archiv ist umgezogen — hier liegt der vollständige 2007er Thread inkl. neuer C++/Rust-Anmerkungen.",
          createdAt: Date.now() - 1000 * 60 * 42,
          accepted: false,
          connected: false,
          incoming: true,
        },
      ],
    };
  }
  function loadLinkRepairsLocal() {
    try {
      const raw = localStorage.getItem("feed_link_repairs_v1");
      const obj = raw ? JSON.parse(raw) : null;
      return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : defaultLinkRepairs();
    } catch {
      return defaultLinkRepairs();
    }
  }
  function persistLinkRepairs() {
    try {
      localStorage.setItem("feed_link_repairs_v1", JSON.stringify(state.linkRepairsByCard));
    } catch {}
  }
  function getCardOutgoingLinks(card) {
    if (!card) return [];
    const base = DATA.cards.find((x) => x.id === (card.baseId || card.id)) || card;
    const list = [];
    if (Array.isArray(base.outgoingLinks)) {
      for (const lnk of base.outgoingLinks) list.push({ ...lnk });
    }
    if (base.archiveUrl && !list.some((x) => x.url === base.archiveUrl)) {
      list.push({
        id: `lnk-arch-${base.id}`,
        label: "Internet Archive · Original-Quelle",
        url: base.archiveUrl,
        status: "ok",
        archiveFallback: base.archiveUrl,
      });
    }
    return list;
  }
  function getLinkRepairsFor(baseId, linkId = null) {
    const arr = (state.linkRepairsByCard && state.linkRepairsByCard[baseId]) || [];
    return linkId ? arr.filter((r) => r.linkId === linkId) : arr;
  }
  function allCareRepairs() {
    const out = [];
    for (const [baseId, list] of Object.entries(state.linkRepairsByCard || {})) {
      const card = DATA.cards.find((c) => c.id === baseId);
      if (!card) continue;
      for (const rep of list || []) {
        out.push({ baseId, card, rep });
      }
    }
    return out.sort((a, b) => (b.rep.createdAt || 0) - (a.rep.createdAt || 0));
  }

  const DEFAULT_DISPLAY_LENS = {
    active: false,
    activeSavedId: null,
    bg: "#f3efe6",
    surface: "#fbf8f1",
    text: "#1c2421",
    accent: "#368470",
    media: "full", // "full" | "soft" | "mono" | "tint"
    font: "auto", // "auto" | "mono" | "serif"
    fx: "none", // "none" | "scanlines" | "grain"
    allowColors: true,
    allowTextures: true,
    allowFonts: true,
  };

  function hexToRgb(hex) {
    const m = /^#([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return [54, 132, 112];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function hexLuminance(hex) {
    const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function hexToHueDeg(hex) {
    const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    if (d < 0.001) return 38;
    let h = 0;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
    return Math.round(h);
  }
  function hslToHex(h, s, l) {
    const sn = s / 100;
    const ln = l / 100;
    const k = (n) => (n + h / 30) % 12;
    const a = sn * Math.min(ln, 1 - ln);
    const f = (n) => Math.round(255 * (ln - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
    return "#" + [f(0), f(8), f(4)].map((x) => x.toString(16).padStart(2, "0")).join("");
  }

  function normalizeDisplayLens(raw) {
    const o = raw && typeof raw === "object" ? raw : {};
    const validHex = (v, fb) => (/^#[0-9a-f]{6}$/i.test(String(v || "")) ? v : fb);
    return {
      active: !!o.active,
      activeSavedId: o.activeSavedId || null,
      bg: validHex(o.bg, DEFAULT_DISPLAY_LENS.bg),
      surface: validHex(o.surface, DEFAULT_DISPLAY_LENS.surface),
      text: validHex(o.text, DEFAULT_DISPLAY_LENS.text),
      accent: validHex(o.accent, DEFAULT_DISPLAY_LENS.accent),
      media: ["full", "soft", "mono", "tint"].includes(o.media) ? o.media : "full",
      font: ["auto", "mono", "serif"].includes(o.font) ? o.font : "auto",
      fx: ["none", "scanlines", "grain"].includes(o.fx) ? o.fx : "none",
      allowColors: o.allowColors !== false,
      allowTextures: o.allowTextures !== false,
      allowFonts: o.allowFonts !== false,
    };
  }
  function loadDisplayLensLocal() {
    try {
      const raw = localStorage.getItem("feed_display_lens_v2");
      return raw ? normalizeDisplayLens(JSON.parse(raw)) : { ...DEFAULT_DISPLAY_LENS };
    } catch {
      return { ...DEFAULT_DISPLAY_LENS };
    }
  }
  function persistDisplayLens() {
    try {
      localStorage.setItem("feed_display_lens_v2", JSON.stringify(state.displayLens));
    } catch {}
  }
  function loadSavedDisplayLensesLocal() {
    try {
      const raw = localStorage.getItem("feed_saved_display_lenses_v1");
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  function persistSavedDisplayLenses() {
    try {
      localStorage.setItem("feed_saved_display_lenses_v1", JSON.stringify(state.savedDisplayLenses.slice(0, 20)));
    } catch {}
  }

  function applyDisplayLensToBody() {
    const dl = normalizeDisplayLens(state.displayLens);
    const body = document.body;
    body.classList.remove("dlens-custom", "dlmedia-soft", "dlmedia-mono", "dlmedia-tint", "dlfont-mono", "dlfont-serif", "dlfx-scanlines", "dlfx-grain");
    if (dl.active) {
      body.classList.add("dlens-custom");
      if (dl.media !== "full") body.classList.add(`dlmedia-${dl.media}`);
      if (dl.font !== "auto") body.classList.add(`dlfont-${dl.font}`);
      if (dl.fx !== "none") body.classList.add(`dlfx-${dl.fx}`);
      body.style.setProperty("--dl-bg", dl.bg);
      body.style.setProperty("--dl-surface", dl.surface);
      body.style.setProperty("--dl-text", dl.text);
      body.style.setProperty("--dl-accent", dl.accent);
      body.style.setProperty("--dl-prim-ink", hexLuminance(dl.accent) > 0.56 ? "#111614" : "#ffffff");
      const hueShift = ((hexToHueDeg(dl.accent) - 38) % 360 + 360) % 360;
      body.style.setProperty("--dl-hue-shift", `${hueShift}deg`);
    } else {
      body.style.removeProperty("--dl-bg");
      body.style.removeProperty("--dl-surface");
      body.style.removeProperty("--dl-text");
      body.style.removeProperty("--dl-accent");
      body.style.removeProperty("--dl-prim-ink");
      body.style.removeProperty("--dl-hue-shift");
    }
    body.classList.toggle("ro-no-colors", !dl.allowColors);
    body.classList.toggle("ro-no-textures", !dl.allowTextures);
    body.classList.toggle("ro-no-fonts", !dl.allowFonts);
  }

  // Bridge: active Ausgabe-Stil automatically seeds the starting style of every new Forge note!
  function forgeStyleFromActiveDisplayLens(fallbackSpaceColor = "#368470") {
    const dl = normalizeDisplayLens(state.displayLens);
    if (!dl.active) {
      return { ...BASE_CLEAN_STYLE, accent: fallbackSpaceColor || "#368470" };
    }
    return {
      ...BASE_CLEAN_STYLE,
      bg: dl.surface,
      ink: dl.text,
      accent: dl.accent,
      font: dl.font === "mono" ? "mono" : dl.font === "serif" ? "editorial" : "modern",
      pattern: dl.fx === "scanlines" ? "crt" : dl.fx === "grain" ? "grain" : "none",
    };
  }

  function loadSpacesLocal(savedRoomStyles) {
    const defaults = DATA.defaultSpaces.map((sp, idx) => {
      const cl = cloneSpace(sp);
      if (savedRoomStyles && savedRoomStyles[cl.id]) cl.roomStyle = { ...savedRoomStyles[cl.id] };
      cl.pinnedHome = idx < 4;
      cl.lastUsedAt = Date.now() - idx * 60000;
      cl.curatedCardIds = Array.isArray(cl.curatedCardIds) ? cl.curatedCardIds : [];
      cl.collectionOnly = !!cl.collectionOnly;
      cl.liveOnly = !!cl.liveOnly;
      return cl;
    });
    try {
      const raw = JSON.parse(localStorage.getItem("feed_spaces_v1") || "null");
      if (!Array.isArray(raw) || !raw.length) return defaults;
      const merged = raw.map((sp, idx) => {
        const cl = cloneSpace(sp);
        if (savedRoomStyles && savedRoomStyles[cl.id]) cl.roomStyle = { ...savedRoomStyles[cl.id] };
        cl.pinnedHome = typeof sp.pinnedHome === "boolean" ? sp.pinnedHome : idx < 4;
        cl.lastUsedAt = Number(sp.lastUsedAt || Date.now() - idx * 60000);
        cl.curatedCardIds = Array.isArray(sp.curatedCardIds) ? sp.curatedCardIds : [];
        cl.collectionOnly = !!sp.collectionOnly;
        cl.liveOnly = !!sp.liveOnly;
        return cl;
      });
      // Automatically surface the live open-web Space for existing users once
      if (!merged.some((s) => s.id === "live-netz")) {
        const liveDef = defaults.find((d) => d.id === "live-netz");
        if (liveDef) merged.unshift({ ...cloneSpace(liveDef), pinnedHome: true, liveOnly: true, lastUsedAt: Date.now() + 1000 });
      }
      return merged;
    } catch {
      return defaults;
    }
  }
  function persistSpacesLocal() {
    try {
      localStorage.setItem("feed_spaces_v1", JSON.stringify(state.spaces));
    } catch {}
  }

  const savedRoomStylesInit = loadRoomStylesLocal();
  const initialPlaylists = loadPlaylistsLocal();
  const state = {
    spaces: loadSpacesLocal(savedRoomStylesInit),
    savedStyles: loadSavedStylesLocal(), // User-owned & cloned styles — ZERO pre-baked app presets!
    recipeSnapshots: loadRecipeSnapshotsLocal(), // Explicitly extracted Feeds / Albums
    feedPresets: loadFeedPresetsLocal(), // User-poured 1-click Feed Presets from Delta comparisons!
    feedBaseline: loadFeedBaselineLocal(), // Personal default baseline config for Delta comparisons
    displayLens: loadDisplayLensLocal(), // Free user-tunable & saveable Ausgabe-Stil (zero hardcoded app skins!)
    savedDisplayLenses: loadSavedDisplayLensesLocal(), // User's own saved output display lenses
    displayLensWorkbenchOpen: false,
    highlightsByCard: loadHighlightsLocal(), // Persisted inline passage clips/highlights per card!
    linkRepairsByCard: loadLinkRepairsLocal(), // Self-healing outgoing link mirrors & warm stewardship entries!
    repairFormLinkId: null, // Active inline link-repair form inside unfolded Reader!
    unfoldedCard: null, // In-board Labyrinth unfolded card: { baseId, uid, card }
    flippedCardId: null, // In-place flipped card back-face (max 1 card at a time, live canvas stays visible!)
    flippedAnchorCoords: null, // { baseId, gx, gy } keeps flipped card pinned under cursor during live tuning
    flippedDirty: false, // True when live tuning happened on back-face so unflip smoothly settles layout
    pulseTargetPassage: null, // { baseId, passage } temporarily pulsed when jumping via Art-Photo / Word-Link!
    boardDragRef: null, // Live cross-card drag payload when dragging a card or selected word onto unfolded Forge!
    modalSelection: null, // Active text selection inside active Reader: { text, blockIndex, cardId }
    modalReplyCustomPassage: null, // Exact selected passage when replying from text selection!
    activePresetId: null,
    drawerTab: "tuning", // "tuning" | "extracts"
    deltaCompare: { extractId: null, baseMode: "baseline", selectedKeys: new Set(), presetName: "" },
    customFonts: loadCustomFontsLocal(), // Locally uploaded .woff2/.ttf/.otf fonts (IndexedDB blobs!)
    loadedFontFamilies: new Set(),
    playlists: initialPlaylists,
    activePlaylistId: initialPlaylists[0].id,
    kioskDrawerOpen: false,
    traceDrawerOpen: false,
    sourcesDrawerOpen: false,
    spacesDrawerOpen: false,
    quickSearchOpen: false,
    quickSearchQuery: "",
    quickSearchIdx: 0,
    focusEditorOpen: false,
    focusStyleOpen: false,
    focusPickerOpen: false,
    focusTargetSpaceId: null,
    cardSpacePickerUid: null,
    localCompanionOnline: false,
    liveBootLoading: false,
    adapterDigLoading: false,
    coreLoop: (() => {
      try {
        const raw = JSON.parse(localStorage.getItem("feed_core_loop_v1") || "null");
        if (raw && typeof raw === "object") {
          return {
            activeAdapters: Array.isArray(raw.activeAdapters) && raw.activeAdapters.length ? raw.activeAdapters : ["deezer", "archive_audio"],
            keys: raw.keys && typeof raw.keys === "object" ? raw.keys : { discogs: "", freesound: "" },
            dismissedBySpace: raw.dismissedBySpace && typeof raw.dismissedBySpace === "object" ? raw.dismissedBySpace : {},
            negSignalsBySpace: raw.negSignalsBySpace && typeof raw.negSignalsBySpace === "object" ? raw.negSignalsBySpace : {},
          };
        }
      } catch {}
      return {
        activeAdapters: ["deezer", "archive_audio"],
        keys: { discogs: "", freesound: "" },
        dismissedBySpace: {},
        negSignalsBySpace: {},
      };
    })(),
    rssSubs: loadRssSubsLocal(),
    hideDemoCards: loadHideDemosLocal(),
    spatialTagsByCard: loadSpatialTagsLocal(), // Local tag-sharpening learned from spatial card neighbors!
    shareSpatialTagsGlobal: loadShareSpatialGlobalLocal(), // Strict opt-in for anonymous public co-location tag signals!
    globalTagSignals: loadGlobalTagSignalsLocal(), // Anonymized (cidA, cidB, tags) queue for public cards only!
    undoStack: [],
    redoStack: [],
    traceTab: "discussions", // "discussions" | "care" | "interacted" | "seen"
    kiosk: {
      active: false,
      paused: false,
      mode: "space", // "space" | "playlist"
      stops: [], // [{ baseId, spaceId }]
      idx: 0,
      secPerStop: 7,
      autoAudio: true,
      stopStartedAt: 0,
      timerId: null,
      activeBaseId: null,
    },
    tagColors: { ...(DATA.defaultTagColors || {}) },
    activeSpaceId: "live-netz",
    floorZ: 0, // +1 = Weitwinkel, 0 = Tisch, -1..-N = deep dive
    dilationLevel: 0, // -2 = ¼× Stapel, -1 = ½× Kern (Eigene & Gepinnt), 0 = 1× Tisch, +1 = 2× Aufgeklappt, +2 = 4× Tief
    dilationFocus: { gx: 0, gy: 0, baseId: null, label: "" }, // Level-0 grid focal point & anchor card
    stackLayer: "pinned", // "own" (Nur Eigene) | "pinned" (+ Gepinnt) | "saved" (+ Gemerkt)
    stackOrder: "layers", // "layers" (Ebenen) | "table" (Tisch) | "custom" (Eigene Folge)
    stackSpread: "deck", // "deck" (Stapel) | "grid" (Raster) | "line" (Linie) | "circle" (Kreis) | "fan" (Fächer)
    stackIndex: 0, // Active top card index in compact Stapel (Anki/Karteikasten flip)
    activeStackCardId: null, // Keeps focused card on top across ¼× <-> ½× <-> 1× zoom transitions
    stackCustomOrderBySpace: (() => {
      try {
        const raw = JSON.parse(localStorage.getItem("feed_stack_order_v1") || "{}");
        return raw && typeof raw === "object" ? raw : {};
      } catch {
        return {};
      }
    })(),
    islandIndexByKey: {}, // Per-island active top card index (Ground-News 1× stacks, ½× Grüppchen, 2-card Duel)
    sublayerDuel: null, // { key, entryBaseId, newBaseId } 2-card duel stack on sub-layer return
    lastIslandSwipe: null, // { key, dir, until } micro paper-slide feedback on Carousel-Flick
    snapEnabled: (() => {
      try {
        return localStorage.getItem("feed_snap_enabled_v1") !== "0";
      } catch {
        return true;
      }
    })(),
    visibleThreadEdges: [], // Exact rendered dashed trail/link edges for directional thread-riding swipes!
    snappySnapUntil: 0, // Fast Tinder-snappy spring lerp window after directional flick-swipe
    sublayerResonance: null, // { cardId, tags, cluster, until } when returning from 2x/4x on a new sub-layer card
    pinAlgoModeBySpace: {}, // per-space pin steering: "anchor" (0 algo bias) | "soft" (gentle) | "strong" (live gravity)
    diveStack: [], // [{ anchorTile, parentCamX, parentCamY, returnFloorZ }]
    originReturn: null, // { spaceId, spaceName, topicCard } when Spatial Surfacing lands you in a new Space/region!
    lastExitBaseId: null, // highlights the exact tile you just surfaced out of!
    presentationMode: (() => {
      try {
        const m = localStorage.getItem("feed_view_mode_v2");
        return m === "light" || m === "foto" ? m : "vanilla";
      } catch {
        return "vanilla";
      }
    })(),
    dailyCalmMode: false,
    shelfOpen: false,
    editingTileId: null, // baseId of the BSP tiled card currently edited in-place directly on the 2D table
    editingPaneId: null, // active leaf pane id inside editingTileId
    inPlaceFocusZoom: false, // soft camera zoom onto editingTileId without leaving the 2D table
    inPlaceStyleOpen: false, // quiet per-tile style/gap/align mini popover (collapsed by default)
    inPlaceBoxDrag: null, // live free-move drag for moving a whole BSP box anywhere on the 2D table
    drawerOpen: false,
    collageDrawerOpen: false,
    galleryDrawerOpen: false,
    galleryTab: "saved", // "saved" | "trail" | "shelf"
    forgeView: "edit", // "edit" | "preview"
    formatBarExpanded: false, // Shows 5 core lenses by default; "···" expands all 9 formats!
    moreMenuOpen: false, // Clean overflow popover for secondary tools!
    inlineForgeOpen: false, // Live Inline-Forge directly inside Kompass-Lichtung (0, 0)!
    pendingForgeSlotCoord: null, // Optional target { spaceId, gx, gy } when triggered from a freed empty slot's '+' button
    inlineForgeCadOpen: false, // Collapsed by default inside (0, 0) too!
    activeToothGapKey: null, // "gx,gy" of an expanded Zahnlücke reply composer on the 2D Grid!
    compositeModeBySpace: {}, // spaceId -> "blend" | "intersect"
    ramMixerOpen: false, // Compact RAM-Mixer / Feed Composites popover!
    toothGapVis: "local",
    modalReplyBlockIdx: null, // Block index inside Reader currently answering a specific passage!
    modalReplyVis: "local",
    forgeCadOpen: false, // Profi-CAD Document & Tile Studio: collapsed by default for calm simple edits!
    openBlockCadIdx: null, // Per-block CAD inspector index: collapsed by default!
    forgeReaderCalm: false, // 1-click reader calm-style override in preview!
    forgeSearch: "",
    forgeDocs: [],
    activeForgeId: null,
    activeForgeSecIdx: 0,
    dragForgeState: null, // { kind: "shelf", baseId } | { kind: "brick", idx }
    archiveDrawerOpen: false,
    collageVisibility: "e2ee", // "local" | "e2ee" | "public"
    collageTray: [], // collected provenance snippets across any Space / floor!
    pinsBySpace: (() => {
      try {
        const raw = JSON.parse(localStorage.getItem("feed_pins_v1") || "null");
        return raw && typeof raw === "object" ? raw : {};
      } catch {
        return {};
      }
    })(), // spaceId -> [{ uid, baseId, cid, author, cluster, color, title, body, artifact, tags }]
    placementsBySpace: {}, // spaceId -> { [baseId]: { gx, gy, neighbors: [...] } }
    openedGapsBySpace: {}, // spaceId -> [{ gx, gy }] explicitly freed slots after sliding a card/row away!
    placingCard: null, // { card } when placing a carefully forged card into an exact gap!
    labyrinthDrag: null, // live pointer drag-push state on 2D grid
    pendingSnap: false, // magnetically settle camera onto nearest card cell after swipe/pan momentum!
    suppressClickUntil: 0, // prevents post-drag click from accidentally opening a card reader!
    seenByCid: {}, // cid -> persistent Kieselstein trail record (IndexedDB)
    savedByBaseId: {}, // baseId -> persistent 0-Click Galerie record (IndexedDB)
    modal: null, // { mode: "read"|"edit", card, draft, isNew }
    blobUrls: {}, // blobCid -> objectURL hydrated from IndexedDB
    adaptiveDelta: {},
    votes: {},
    // Continuous 2D camera + optical zoom lens
    cam: { x: 0, y: 0 },
    target: { x: 0, y: 0 },
    vel: { x: 0, y: 0 },
    zoom: 1,
    targetZoom: 1,
    zoomFocal: null,
    zoomTargetTile: null,
    autoZoom: null,
    zoomLockUntil: 0,
    currentTiles: [],
  };

  let toastTimer = null;
  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2400);
  }

  function activeSpace() {
    return state.spaces.find((s) => s.id === state.activeSpaceId) || state.spaces[0];
  }

  function shortLabel(text, max = 26) {
    const s = String(text || "").trim();
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  }

  // ==================== TAG-COMPOSITION FARBZIRKEL ENGINE ====================
  const FALLBACK_TAG_PALETTE = ["#368470", "#3d6b7d", "#7c5cbf", "#c88b3a", "#c25982", "#4d86a8", "#b45f3c", "#5e56a6", "#6c8c58", "#a66353"];
  function tagColor(tag) {
    const key = String(tag || "").toLowerCase().replace(/^#/, "");
    if (state.tagColors[key]) return state.tagColors[key];
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    return FALLBACK_TAG_PALETTE[h % FALLBACK_TAG_PALETTE.length];
  }

  function buildConicRing(segments, fallbackColor = "#368470") {
    const clean = (segments || []).filter((s) => s && s.weight > 0 && s.color);
    if (!clean.length) return { css: fallbackColor, tooltip: "" };
    const total = clean.reduce((acc, s) => acc + s.weight, 0);
    let cursor = 0;
    const stops = [];
    const parts = [];
    clean.forEach((s) => {
      const pct = (s.weight / total) * 100;
      const start = cursor;
      const end = cursor + pct;
      stops.push(`${s.color} ${start.toFixed(1)}% ${end.toFixed(1)}%`);
      parts.push(`${Math.round(pct)} % ${s.label}`);
      cursor = end;
    });
    return {
      css: `conic-gradient(from -90deg, ${stops.join(", ")})`,
      tooltip: `Farbzirkel: ${parts.join(" · ")}`,
    };
  }

  function buildTileRing(tile, tw) {
    // Collage cards show the exact provenance DNA colors of their sources!
    if (tile.isCollage && tile.provenance && tile.provenance.length) {
      const segs = tile.provenance.map((p) => ({
        color: p.originColor || tagColor(p.originCluster),
        weight: 1,
        label: p.originCluster || p.originAuthor,
      }));
      return buildConicRing(segs, tile.color);
    }
    const tags = (tile.tags || []).slice(0, 5);
    if (!tags.length) return { css: tile.color, tooltip: tile.cluster };
    const segs = tags.map((tg) => {
      const w = Number(tw[tg] || 0);
      return {
        color: tagColor(tg),
        weight: Math.abs(w) > 0.05 ? Math.max(0.3, Math.abs(w)) : 0.22,
        label: `#${tg}`,
      };
    });
    return buildConicRing(segs, tile.color);
  }

  function buildSpaceRing(sp) {
    const tw = flattenedTags(sp);
    const segs = Object.entries(tw)
      .filter(([, w]) => w > 0.05)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([tg, w]) => ({ color: tagColor(tg), weight: w, label: `#${tg}` }));
    return buildConicRing(segs, sp.color);
  }

  // ==================== SHAREABLE RECIPE ENCODE / DECODE ====================
  function encodeRecipe(sp) {
    const usedTags = Array.from(new Set((sp.tagGroups || []).flatMap((g) => Object.keys(g.tags || {}))));
    const tagColors = {};
    for (const tg of usedTags) {
      if (state.tagColors[tg]) tagColors[tg] = state.tagColors[tg];
    }
    const activeRssUrls = (state.rssSubs || [])
      .filter((s) => s && !s.muted && /^https?:\/\//i.test(String(s.url || "")))
      .map((s) => s.url)
      .slice(0, 6);
    const json = JSON.stringify({
      v: 2,
      name: sp.name,
      color: sp.color,
      roomStyle: sp.roomStyle || null,
      mode: sp.mode,
      socialRadius: activeSocialRadiusPct(sp),
      freshness: sp.freshness,
      substancePref: Number(sp.substancePref ?? 0),
      formatFilter: normalizeFormatFilter(sp.formatFilter),
      curators: sp.curators || {},
      sources: sp.sources,
      liveOnly: !!sp.liveOnly,
      activeAdapters: (state.coreLoop && Array.isArray(state.coreLoop.activeAdapters) ? state.coreLoop.activeAdapters : []).slice(0, 6),
      rssUrls: sp.liveOnly ? activeRssUrls : [],
      tagGroups: sp.tagGroups,
      curatedCardIds: Array.isArray(sp.curatedCardIds) ? sp.curatedCardIds.slice(0, 80) : [],
      collectionOnly: !!sp.collectionOnly,
      tagColors,
    });
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    bytes.forEach((b) => (bin += String.fromCharCode(b)));
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function decodeRecipe(raw) {
    let tok = String(raw || "").trim();
    const m = tok.match(/#recipe=([A-Za-z0-9_-]+)/);
    if (m) tok = m[1];
    if (tok.startsWith("{")) return JSON.parse(tok);
    const pad = tok.length % 4 ? "=".repeat(4 - (tok.length % 4)) : "";
    const bin = atob(tok.replace(/-/g, "+").replace(/_/g, "/") + pad);
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function importRecipeObject(obj, suffix = "") {
    if (!obj || typeof obj !== "object" || !obj.name) throw new Error("Ungültiges Rezept");
    const sp = {
      id: `sp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: String(obj.name).slice(0, 42) + suffix,
      color: /^#[0-9a-f]{6}$/i.test(obj.color || "") ? obj.color : "#3d6b7d",
      roomStyle:
        obj.roomStyle && typeof obj.roomStyle === "object"
          ? {
              bg: /^#[0-9a-f]{6}$/i.test(obj.roomStyle.bg || "") ? obj.roomStyle.bg : "",
              pattern: ["none", "grain", "halftone", "grid", "stripes", "crt"].includes(obj.roomStyle.pattern)
                ? obj.roomStyle.pattern
                : "none",
            }
          : null,
      mode: obj.mode === "fixed" ? "fixed" : "adaptive",
      socialRadius: typeof obj.socialRadius === "number" ? (obj.socialRadius <= 3 ? [25, 50, 75, 100][clamp(Math.round(obj.socialRadius), 0, 3)] : clamp(Math.round(obj.socialRadius), 0, 100)) : 75,
      freshness: clamp(Number(obj.freshness ?? 0.5), 0, 1),
      substancePref: clamp(Number(obj.substancePref ?? 0), -1, 1),
      formatFilter: normalizeFormatFilter(obj.formatFilter),
      curators:
        obj.curators && typeof obj.curators === "object"
          ? Object.fromEntries(
              Object.entries(obj.curators).map(([k, v]) => [String(k).slice(0, 32), clamp(Number(v || 0), -1.5, 2.0)])
            )
          : {},
      sources: Array.isArray(obj.sources) && obj.sources.length ? obj.sources.filter((s) => DATA.pools[s]) : ["fanclub"],
      liveOnly: !!obj.liveOnly,
      curatedCardIds: Array.isArray(obj.curatedCardIds) ? obj.curatedCardIds.map((x) => String(x)).slice(0, 80) : [],
      collectionOnly: !!obj.collectionOnly,
      pinnedHome: false,
      lastUsedAt: Date.now(),
      tagGroups: Array.isArray(obj.tagGroups)
        ? obj.tagGroups.map((g) => ({
            name: String(g.name || "Fokus"),
            tags: Object.fromEntries(
              Object.entries(g.tags || {}).map(([k, v]) => [String(k).toLowerCase().replace(/^#/, ""), clamp(Number(v || 0), -1.5, 1.5)])
            ),
          }))
        : [{ name: "Fokus", tags: {} }],
    };
    if (Array.isArray(obj.activeAdapters) && obj.activeAdapters.length) {
      const validIds = new Set(CORE_ADAPTER_DEFS.map((d) => d.id));
      const cleanAdapters = obj.activeAdapters.filter((id) => validIds.has(id));
      if (cleanAdapters.length) {
        state.coreLoop.activeAdapters = cleanAdapters;
        persistCoreLoopState();
      }
    }
    if (Array.isArray(obj.rssUrls) && obj.rssUrls.length && state.localCompanionOnline) {
      const existingUrls = new Set((state.rssSubs || []).map((s) => s.url));
      obj.rssUrls
        .filter((u) => /^https?:\/\//i.test(String(u || "")) && !existingUrls.has(u))
        .slice(0, 5)
        .forEach((u) => { fetchAndStoreRssFeed(u, true, 6).catch(() => {}); });
    }
    if (obj.tagColors && typeof obj.tagColors === "object") {
      for (const [k, v] of Object.entries(obj.tagColors)) {
        if (/^#[0-9a-f]{6}$/i.test(String(v || ""))) {
          state.tagColors[String(k).toLowerCase().replace(/^#/, "")] = v;
        }
      }
    }
    state.spaces.push(sp);
    persistSpacesLocal();
    return sp;
  }

  // ==================== SCORING & ORDERED 2D SURFACE GRID (WITH LIVE PIN ALGO-GRAVITY!) ====================
  function activePins(sp = activeSpace()) {
    return (state.pinsBySpace[sp.id] ||= []);
  }

  function isTilePinned(tile, sp = activeSpace()) {
    return activePins(sp).some((p) => p.uid === tile.uid || p.baseId === tile.baseId);
  }

  const CRAFTED_VECTOR_PRECISION = 2.2;
  const RAW_PIN_PRECISION = 1.0;

  function activeCompositeMode(sp = activeSpace()) {
    return state.compositeModeBySpace[sp.id] || "blend";
  }

  function extractVectorFromPin(pin) {
    if (pin && pin.vector && pin.vector.tags && Object.keys(pin.vector.tags).length) {
      return {
        tags: pin.vector.tags,
        curators: pin.vector.curators || {},
        sources: Array.isArray(pin.vector.sources) ? pin.vector.sources : [],
        substancePref: Number(pin.vector.substancePref ?? 0),
        isCrafted: true,
      };
    }
    const tags = {};
    for (const rawTg of pin?.tags || []) {
      const k = String(rawTg || "").toLowerCase().replace(/^#/, "").trim();
      if (k) tags[k] = 0.55;
    }
    return {
      tags,
      curators: {},
      sources: pin?.pool ? [pin.pool] : [],
      substancePref: 0,
      isCrafted: false,
    };
  }

  function computeRamComposite(sp = activeSpace()) {
    const pins = activePins(sp);
    if (!pins.length) {
      return {
        count: 0,
        craftedCount: 0,
        rawCount: 0,
        guestCount: 0,
        sharpnessPct: 0,
        blendedTags: {},
        blendedCurators: {},
        blendedSources: [],
        blendedSubstancePref: 0,
        pinEntries: [],
      };
    }
    const pinEntries = [];
    let totalEffW = 0;
    let craftedCount = 0;
    let rawCount = 0;
    let guestCount = 0;
    let sharpnessMass = 0;
    const tagAcc = {};
    const tagMass = {};
    const curAcc = {};
    const srcSet = new Set();
    let subAcc = 0;
    let subMass = 0;

    for (const pin of pins) {
      const vec = extractVectorFromPin(pin);
      const isCrafted = pin.kind === "crafted" || vec.isCrafted;
      const precision = Number(pin.precision || (isCrafted ? CRAFTED_VECTOR_PRECISION : RAW_PIN_PRECISION));
      const mixWeight = clamp(Number(pin.mixWeight ?? 1.0), 0.25, 2.0);
      const effWeight = precision * mixWeight;
      totalEffW += effWeight;
      if (isCrafted) {
        craftedCount += 1;
        sharpnessMass += 1.05 * mixWeight;
      } else {
        rawCount += 1;
        sharpnessMass += 0.42 * mixWeight;
      }
      if (pin.isGuest) guestCount += 1;

      for (const [k, rawV] of Object.entries(vec.tags || {})) {
        const v = Number(rawV || 0);
        if (Math.abs(v) < 0.01) continue;
        tagAcc[k] = (tagAcc[k] || 0) + v * effWeight;
        tagMass[k] = (tagMass[k] || 0) + effWeight;
      }
      for (const [ck, cv] of Object.entries(vec.curators || {})) {
        curAcc[ck] = (curAcc[ck] || 0) + Number(cv || 0) * effWeight;
      }
      for (const s of vec.sources || []) srcSet.add(s);
      if (isCrafted) {
        subAcc += Number(vec.substancePref || 0) * effWeight;
        subMass += effWeight;
      }
      pinEntries.push({ pin, vec, isCrafted, precision, mixWeight, effWeight });
    }

    // Precision-weighted blend: crafted cards (2.2x) cleanly dominate fine axes & negative filters over raw RSS tiles (1.0x)
    const blendedTags = {};
    const normDenom = Math.max(1.0, totalEffW * 0.65);
    for (const [k, acc] of Object.entries(tagAcc)) {
      const val = clamp(acc / normDenom, -1.8, 2.4);
      if (Math.abs(val) >= 0.04) blendedTags[k] = Math.round(val * 100) / 100;
    }
    const blendedCurators = {};
    for (const [ck, acc] of Object.entries(curAcc)) {
      const val = clamp(acc / Math.max(1.0, totalEffW), -1.5, 2.0);
      if (Math.abs(val) >= 0.05) blendedCurators[ck] = Math.round(val * 100) / 100;
    }
    // Monotonic moodboard sharpness: grows fast with crafted Feed-Cards, slower with raw RSS tiles
    const sharpnessPct = Math.min(99, Math.round((1 - Math.exp(-sharpnessMass * 0.88)) * 100));
    return {
      count: pins.length,
      craftedCount,
      rawCount,
      guestCount,
      sharpnessPct,
      blendedTags,
      blendedCurators,
      blendedSources: Array.from(srcSet),
      blendedSubstancePref: subMass > 0 ? Math.round((subAcc / subMass) * 100) / 100 : 0,
      pinEntries,
    };
  }

  function flattenedTags(sp) {
    const map = {};
    for (const g of sp.tagGroups || []) {
      for (const [k, v] of Object.entries(g.tags || {})) map[k] = (map[k] || 0) + Number(v || 0);
    }
    if (sp.mode === "adaptive") {
      const ad = state.adaptiveDelta[sp.id] || {};
      for (const [k, v] of Object.entries(ad)) map[k] = (map[k] || 0) + Number(v || 0);
    }
    // Live RAM Composite Vector Gravity: crafted Feed-Cards (2.2x) bring fine +/- weights; raw RSS pins (1.0x) nudge broadly!
    const pins = activePins(sp);
    if (pins.length) {
      const comp = computeRamComposite(sp);
      const isIntersect = activeCompositeMode(sp) === "intersect" && pins.length >= 2;
      // When mixing 2+ crafted cards (or Intersection mode), dampen passive background space noise so the RAM vectors shine!
      const bgScale = isIntersect ? 0.35 : comp.craftedCount >= 2 ? 0.55 : comp.craftedCount >= 1 ? 0.78 : 1.0;
      if (bgScale < 1.0) {
        for (const k of Object.keys(map)) map[k] = Math.round(map[k] * bgScale * 100) / 100;
      }
      for (const [tg, ramW] of Object.entries(comp.blendedTags)) {
        const cur = Number(map[tg] || 0);
        if (ramW > 0) {
          map[tg] = cur < 0 ? Math.max(cur + ramW * 1.9, ramW * 0.85) : clamp(cur + ramW, -1.8, 3.0);
        } else {
          // Negative precision filter carried by a crafted Feed-Card (e.g. #drama -1.5, #hype -1.4)!
          map[tg] = clamp(cur + ramW * 0.9, -2.0, 2.5);
        }
      }
    }
    return map;
  }

  // ==================== SUBSTANCE TRANSPARENCY (FACTUAL VOLUME + QUALITY WITHOUT CORPORATE JURY) ====================
  function fmtSubstancePref(val) {
    const v = Number(val || 0);
    if (v >= 0.2) return `Tief & Belegt (+${Math.round(v * 100)} %)`;
    if (v <= -0.2) return `Leicht & Roh (${Math.round(v * 100)} %)`;
    return "Ausgewogen";
  }

  function computeCardSubstance(card) {
    if (!card || card.isClearing) return { tier: 1, substanceScore: 0, summary: "", isRawNoise: false };
    const blocks = Array.isArray(card.blocks) ? card.blocks : [];
    const imgCount = Math.max(
      Number(card.galleryFrameCount || 0),
      blocks.filter((b) => b.type === "image").length
    );
    const audioCount = blocks.filter((b) => b.type === "audio").length;
    const codeCount = blocks.filter((b) => b.type === "code").length;
    const formulaCount = blocks.filter((b) => b.type === "formula").length;
    const srcCount = Array.isArray(card.provenance) ? card.provenance.length : 0;
    const depthLayers = card.depthFloors ? Object.keys(card.depthFloors).length : 0;
    const brickCount = Number(card.brickCount || blocks.length || 0);
    const tags = card.tags || [];
    const wordCount = String(card.body || "").trim().split(/\s+/).filter(Boolean).length;

    const isNoiseTag = tags.some((t) => ["hype", "hot-take", "drama", "gerüchte"].includes(t));
    const isRawNoise = isNoiseTag && srcCount === 0 && !card.isArchiveHarvest && codeCount === 0 && formulaCount === 0;

    // 1. Archive books & magazines
    if (card.isArchiveHarvest) {
      const yearM = String(card.meta || card.artifact || "").match(/\b(1[89]\d\d|20\d\d)\b/);
      const filesM = String(card.artifact || "").match(/(\d+\s*Dateien)/i);
      const parts = ["Archiv-Werk"];
      if (yearM) parts.push(yearM[1]);
      if (filesM) parts.push(filesM[1]);
      else parts.push("Volltext / Tiefe");
      return { tier: 4, substanceScore: 1.0, summary: parts.join(" · "), isRawNoise: false };
    }

    // 2. Forge dossiers / multi-brick works / sourced collages
    if (card.isForgeDoc || (srcCount >= 2 && (brickCount >= 2 || card.isCollage))) {
      const parts = [card.isForgeDoc ? "Dossier" : "Collage"];
      if (imgCount > 1) parts.push(`${imgCount} Bilder`);
      else if (imgCount === 1) parts.push("1 Bild");
      if (audioCount > 0) parts.push("Audio");
      if (srcCount > 0) parts.push(`${srcCount} Quelle${srcCount === 1 ? "" : "n"}`);
      else if (brickCount >= 3) parts.push(`${brickCount} Bausteine`);
      const tier = srcCount >= 3 || brickCount >= 4 ? 4 : 3;
      return { tier, substanceScore: tier === 4 ? 0.95 : 0.72, summary: parts.join(" · "), isRawNoise: false };
    }

    // 3. Scientific papers with formula / deep research
    if (formulaCount > 0 || (depthLayers >= 2 && (codeCount > 0 || audioCount > 0))) {
      const parts = [formulaCount > 0 ? "Paper" : codeCount > 0 ? "Werkstatt-Tiefe" : "Live-Set"];
      if (formulaCount > 0) parts.push("Formel");
      if (codeCount > 0) parts.push("Code");
      if (audioCount > 0) parts.push("Audio");
      if (depthLayers >= 2) parts.push("Quellen-Tiefe");
      const tier = formulaCount > 0 || depthLayers >= 2 ? 4 : 3;
      return { tier, substanceScore: tier === 4 ? 0.9 : 0.65, summary: parts.join(" · "), isRawNoise: false };
    }

    // 4. Unverified raw web noise (honestly labeled without punishment!)
    if (isRawNoise) {
      return { tier: 1, substanceScore: -0.85, summary: "Web-Fund · ungesichtet · 0 Quellen", isRawNoise: true };
    }

    // 5. Medium sets: photo essay, forum thread, audio clip, code post
    if (imgCount > 0 || audioCount > 0 || codeCount > 0 || srcCount === 1 || depthLayers >= 1) {
      const parts = [];
      if (imgCount > 1) parts.push(`Galerie · ${imgCount} Bilder`);
      else if (imgCount === 1) parts.push("Foto-Notiz");
      if (audioCount > 0) parts.push("Audio-Ausschnitt");
      if (codeCount > 0) parts.push("Thread · Code");
      if (!parts.length) parts.push("Beitrag");
      if (srcCount === 1) parts.push("1 Quelle");
      else if (depthLayers >= 1) parts.push("mit Kontext");
      return { tier: 2, substanceScore: 0.25, summary: parts.join(" · "), isRawNoise: false };
    }

    // 6. Lightweight quick thought / short snippet (welcome & valuable!)
    const sec = Math.max(15, Math.round((wordCount / 3.2) / 5) * 5);
    return { tier: 1, substanceScore: -0.35, summary: `Schnipsel · ~${sec}s`, isRawNoise: false };
  }

  function scoreBaseCard(card, sp, isWeitwinkel) {
    const tw = flattenedTags(sp);
    const radPct = activeSocialRadiusPct(sp);
    const rad = activeSocialRadius(sp);
    const sm = cardSocialMeta(card);
    const pins = activePins(sp);
    const comp = pins.length ? computeRamComposite(sp) : null;
    const isIntersect = !!(comp && pins.length >= 2 && activeCompositeMode(sp) === "intersect");
    const directPin = pins.some((p) => p.baseId === card.id);
    const samePinCluster = !directPin && pins.some((p) => p.cluster && p.cluster === card.cluster);
    const inRamSource = !!(comp && comp.blendedSources.includes(card.pool));
    // Smooth continuous weight softening between 72% (full curated recipe) and 100% (broad open world)
    const worldBlend = radPct > 72 ? (radPct - 72) / 28 : 0;
    const weightScale = isWeitwinkel ? 0.35 : 1.0 - worldBlend * 0.58;
    let tagSum = 0;
    const learnedTags = (state.spatialTagsByCard && state.spatialTagsByCard[card.id]) || null;
    const seenTagSet = new Set();
    for (const tg of card.tags || []) {
      seenTagSet.add(tg);
      const w = Number(tw[tg] || 0);
      if (Math.abs(w) > 0.01) tagSum += w;
    }
    if (learnedTags) {
      for (const [tg, strength] of Object.entries(learnedTags)) {
        const w = Number(tw[tg] || 0);
        if (Math.abs(w) > 0.01) tagSum += w * Number(strength || 0.35) * (seenTagSet.has(tg) ? 0.45 : 0.85);
      }
    }
    // Count per-pin vector hits for Intersection ("Schnittmenge") synergy & live pin badge!
    let ramMatchCount = 0;
    let ramPositiveWeight = 0;
    if (comp && comp.pinEntries.length) {
      const cardTags = card.tags || [];
      for (const pe of comp.pinEntries) {
        let hitScore = 0;
        for (const tg of cardTags) {
          const w = Number(pe.vec.tags[tg] || 0);
          if (w > 0.05) hitScore += w;
        }
        if (pe.pin.cluster && pe.pin.cluster === card.cluster) hitScore += 0.35;
        if (hitScore >= 0.35) {
          ramMatchCount += 1;
          ramPositiveWeight += Math.min(2.2, hitScore) * (pe.isCrafted ? 1.25 : 0.7);
        }
      }
    }
    const isLiveWeb = !!(card.isRssItem || card.isWebDistilled || card.isWebLinkStub);
    const inPool = (sp.sources || []).includes(card.pool) || inRamSource || directPin || isLiveWeb || (comp && ramMatchCount >= 1);
    const recency = Math.exp(-Math.max(0, Number(card.minutesAgo || 60)) / 90);
    const sub = computeCardSubstance(card);
    const baseSubPref = Number(sp.substancePref ?? 0);
    const subPref = comp && comp.craftedCount > 0 ? baseSubPref * 0.45 + comp.blendedSubstancePref * 0.55 : baseSubPref;
    // Cultural Curator Boost (Space + RAM Composite curators!)
    let curatorBoost = 0;
    const curators = { ...(sp.curators || {}) };
    if (comp) {
      for (const [ck, cw] of Object.entries(comp.blendedCurators || {})) {
        curators[ck] = Number(curators[ck] || 0) + Number(cw || 0);
      }
    }
    const authLower = String(card.author || "").toLowerCase();
    for (const [cName, cWeight] of Object.entries(curators)) {
      if (authLower && authLower.includes(String(cName).toLowerCase())) {
        curatorBoost += Number(cWeight || 0) * (card.replyTo || card.isCuratorReaction ? 1.45 : 1.05);
      }
    }
    let score =
      tagSum * weightScale +
      curatorBoost +
      Number(sp.freshness || 0.4) * recency * 0.9 +
      subPref * sub.substanceScore * 0.95 +
      (isLiveWeb ? 0.85 + 0.9 * recency : 0) +
      (inPool ? 0.4 : -0.35);
    if (isIntersect && !directPin) {
      // Strongly reward cards sitting at the intersection of 2+ pinned RAM vectors!
      if (ramMatchCount >= 2) score += 1.35 * (ramMatchCount - 1) + 0.35 * ramPositiveWeight;
      else if (ramMatchCount === 1) score -= 0.45;
      else score -= 1.0;
    } else if (comp && pins.length >= 2 && ramMatchCount >= 2 && !directPin) {
      score += 0.45 * (ramMatchCount - 1);
    }
    if (directPin) score += 2.2;
    else if (samePinCluster) score += 0.55;
    if (rad === 3 && sm.degree === 3) score += 1.05;
    if (rad === 1 && sm.degree === 0) score += 0.55;
    if (card._pinnedTop) score += 2.5;
    if (state.dailyCalmMode && !directPin) score += card.calmFriendly ? 0.35 : -1.5;

    // Format-agnostic multimodal Seed signal matching (Text + Visual Mood + Audio DSP + Skip repulsion)
    let matchReasons = [];
    const seedProf = computeSpaceSeedProfile(sp);
    if (seedProf && (seedProf.seedCount > 0 || Object.keys(seedProf.negTerms || {}).length > 0)) {
      const sigRes = ENG.scoreCandidateAgainstSeed(card, seedProf);
      if (!directPin) score += sigRes.bonus;
      matchReasons = sigRes.reasons || [];
    }
    if (card.isLiveAdapter && card.dugForSpaceId === sp.id) {
      score += 0.95;
    }

    return {
      score: Math.round(score * 100) / 100,
      isHorizonGuest: !inPool,
      directPin,
      substance: sub,
      ramMatchCount,
      ramTotalPins: pins.length,
      reasons: matchReasons,
    };
  }

  // ==================== FORMAT-AGNOSTIC CORE LOOP (SIGNALS, ADAPTERS & PIN/SKIP LEARNING) ====================
  const CORE_ADAPTER_DEFS = [
    { id: "deezer", label: "Deezer 30s", kind: "Audio", needsKey: false },
    { id: "archive_audio", label: "Archive Audio", kind: "Audio", needsKey: false },
    { id: "musicbrainz", label: "MusicBrainz", kind: "Katalog", needsKey: false },
    { id: "discogs", label: "Discogs", kind: "Vinyl", needsKey: true, keyName: "discogs" },
    { id: "freesound", label: "Freesound", kind: "Samples", needsKey: true, keyName: "freesound" },
    { id: "openlibrary", label: "OpenLibrary", kind: "Bücher", needsKey: false },
    { id: "arxiv", label: "arXiv", kind: "Paper", needsKey: false },
  ];

  function persistCoreLoopState() {
    try {
      localStorage.setItem("feed_core_loop_v1", JSON.stringify(state.coreLoop));
    } catch {}
  }

  function persistPinsLocal() {
    try {
      localStorage.setItem("feed_pins_v1", JSON.stringify(state.pinsBySpace || {}));
    } catch {}
  }

  const pendingVisualCards = new Set();
  function ensureCardVisualSignal(card, rerenderOnReady = false) {
    if (!card || (card.signals && card.signals.visual) || pendingVisualCards.has(card.id)) return;
    const blocks = Array.isArray(card.blocks) ? card.blocks : [];
    const imgBlk = blocks.find((b) => b && (b.type === "image" || b.type === "linked-photo"));
    const url = imgBlk ? (imgBlk.imageUrl || (imgBlk.blobCid ? state.blobUrls[imgBlk.blobCid] : null)) : null;
    if (!url || !ENG.analyzeImageVisual) return;
    pendingVisualCards.add(card.id);
    ENG.analyzeImageVisual(url)
      .then((vis) => {
        if (!vis) return;
        card.signals = { ...(card.signals || {}), visual: vis };
        if (!isBuiltInDemoCard(card)) ENG.saveLocalCard(card).catch(() => {});
        if (rerenderOnReady) {
          renderGrid();
          if (state.sourcesDrawerOpen) renderSourcesDrawer();
        }
      })
      .finally(() => pendingVisualCards.delete(card.id));
  }

  function computeSpaceSeedProfile(sp = activeSpace()) {
    if (!sp || !ENG.buildSeedSignalProfile) return null;
    const pins = activePins(sp);
    const seedCards = [];
    for (const p of pins) {
      const card = DATA.cards.find((c) => c.id === p.baseId);
      if (!card) continue;
      ensureCardVisualSignal(card, true);
      seedCards.push({
        card,
        weight: clamp(Number(p.mixWeight ?? 1.0) * (p.precision >= 2 ? 1.4 : 1.0), 0.3, 3.0),
      });
    }
    const baseTags = {};
    for (const g of sp.tagGroups || []) {
      for (const [k, v] of Object.entries(g.tags || {})) baseTags[k] = (baseTags[k] || 0) + Number(v || 0);
    }
    const negDelta = (state.coreLoop.negSignalsBySpace && state.coreLoop.negSignalsBySpace[sp.id]) || null;
    return ENG.buildSeedSignalProfile(seedCards, baseTags, negDelta);
  }

  function dismissCardAndLearn(card, sp = activeSpace()) {
    if (!card || !sp) return;
    const cid = card.baseId || card.id;
    const list = (state.coreLoop.dismissedBySpace[sp.id] ||= []);
    if (!list.includes(cid)) list.push(cid);

    // Unpin if pinned
    const pins = activePins(sp);
    const pIdx = pins.findIndex((p) => p.baseId === cid);
    if (pIdx >= 0) pins.splice(pIdx, 1);

    // Record negative terms delta (excluding terms strongly pinned in active seed)
    const seedProf = computeSpaceSeedProfile(sp);
    const ts = card.signals?.text || (ENG.extractTextSignals ? ENG.extractTextSignals(card) : { terms: [] });
    const negEntry = (state.coreLoop.negSignalsBySpace[sp.id] ||= { terms: {} });
    const candTerms = Array.from(new Set([...(card.tags || []).map((t) => String(t).toLowerCase()), ...(ts.terms || []).slice(0, 4)]));
    let learned = 0;
    for (const term of candTerms) {
      if (!term || term.length < 3 || ["audio", "buch", "paper", "music", "vinyl", "sample"].includes(term)) continue;
      if (seedProf && seedProf.terms && Number(seedProf.terms[term] || 0) >= 1.2) continue;
      negEntry.terms[term] = Math.min(2.0, round2(Number(negEntry.terms[term] || 0) + 0.45));
      learned += 1;
      if (learned >= 4) break;
    }
    persistCoreLoopState();
    if (state.modal && (state.modal.card?.id === cid || state.modal.card?.baseId === cid)) closeCardModal();
    if (state.unfoldedCard && state.unfoldedCard.baseId === cid) state.unfoldedCard = null;
    renderPinRail();
    renderGrid();
    if (state.sourcesDrawerOpen) renderSourcesDrawer();
    toast("Ausgeblendet — Signal im lokalen Space-Profil gelernt");
  }

  async function digWithAdapters({ customQuery = "", adaptersOverride = null } = {}) {
    if (state.adapterDigLoading) return;
    const sp = activeSpace();
    const seedProf = computeSpaceSeedProfile(sp);
    const built = ENG.buildAdapterQueryFromSeed ? ENG.buildAdapterQueryFromSeed(seedProf, []) : { query: "", tags: [], signals: {} };
    const finalQuery = String(customQuery || "").trim() || built.query;
    if (!finalQuery) {
      toast("Pinne erst 1+ Karten oder gib Suchbegriffe in Quellen ein");
      setSourcesDrawerOpen(true);
      $("#src-adapter-query")?.focus();
      return;
    }
    const adapters = Array.isArray(adaptersOverride) && adaptersOverride.length
      ? adaptersOverride
      : (state.coreLoop.activeAdapters && state.coreLoop.activeAdapters.length ? state.coreLoop.activeAdapters : ["deezer", "archive_audio"]);

    state.adapterDigLoading = true;
    const digBtn = $("#btn-src-adapter-dig");
    if (digBtn) { digBtn.disabled = true; digBtn.textContent = "Grabe…"; }
    toast(`Grabe nach „${finalQuery}“ (${adapters.length} Adapter)…`);

    try {
      const res = await fetch("/api/adapters/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adapters,
          query: finalQuery,
          tags: built.tags,
          signals: built.signals,
          limit: 6,
          keys: state.coreLoop.keys || {},
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) throw new Error(payload.error || `HTTP ${res.status}`);

      const existingIds = new Set(DATA.cards.map((c) => c.id));
      const dismissed = new Set((state.coreLoop.dismissedBySpace && state.coreLoop.dismissedBySpace[sp.id]) || []);
      let added = 0;
      const newCards = [];
      for (const raw of payload.cards || []) {
        if (!raw || !raw.id || dismissed.has(raw.id)) continue;
        const enriched = {
          ...raw,
          dugForSpaceId: sp.id,
          dugQuery: finalQuery,
          signals: {
            ...(raw.signals || {}),
            text: (raw.signals && raw.signals.text) || (ENG.extractTextSignals ? ENG.extractTextSignals(raw) : { terms: [], era: null }),
          },
        };
        if (!existingIds.has(enriched.id)) {
          DATA.cards.unshift(enriched);
          existingIds.add(enriched.id);
          added += 1;
          newCards.push(enriched);
          ENG.saveLocalCard(enriched).catch(() => {});
        }
      }
      if (sp.collectionOnly && newCards.length) {
        sp.curatedCardIds = Array.from(new Set([...newCards.map((c) => c.id), ...(sp.curatedCardIds || [])]));
        persistSpacesLocal();
      }
      // Quietly extract visual signals from returned covers to refine multimodal moodboard ranking
      newCards.slice(0, 12).forEach((c) => ensureCardVisualSignal(c, true));

      const okReps = (payload.reports || []).filter((r) => r.ok && r.count > 0).map((r) => `${r.adapter}: ${r.count}`);
      const errReps = (payload.reports || []).filter((r) => !r.ok).map((r) => `${r.adapter} (${r.error})`);
      renderGrid();
      if (state.sourcesDrawerOpen) renderSourcesDrawer();
      if (added > 0) {
        toast(`${added} neue Karten gegraben (${okReps.join(" · ")})`);
      } else if (errReps.length) {
        toast(`Keine neuen Treffer — ${errReps[0]}`);
      } else {
        toast(`Keine neuen Treffer für „${finalQuery}“`);
      }
    } catch (err) {
      toast(`Graben fehlgeschlagen: ${err.message || err}`);
    } finally {
      state.adapterDigLoading = false;
      if (digBtn) { digBtn.disabled = false; digBtn.textContent = "Graben"; }
    }
  }

  // ==================== MAHJONG × DAS VERRÜCKTE LABYRINTH ENGINE ====================
  function spacePlacements(sp = activeSpace()) {
    if (!state.placementsBySpace[sp.id]) state.placementsBySpace[sp.id] = {};
    return state.placementsBySpace[sp.id];
  }

  // ==================== TRUE 1:1 PHYSICAL RAIL-SLIDE (PUSH THE WHOLE CONTIGUOUS ROW/COLUMN) ====================
  function computeRailSlide(sp, originGx, originGy, axis, rawDeltaPx, movingBaseId) {
    const stepPx = axis === "x" ? cellW() : cellH();
    const dir = rawDeltaPx >= 0 ? 1 : -1;
    const ux = axis === "x" ? dir : 0;
    const uy = axis === "y" ? dir : 0;

    const pinnedSet = new Set(activePins(sp).map((p) => p.baseId));
    const occMap = new Map();
    for (const t of state.currentTiles) {
      if (t.isClearing || t.isToothGap) continue;
      const sx = Math.max(1, Number(t.spanX || 1));
      const sy = Math.max(1, Number(t.spanY || 1));
      for (let dx = 0; dx < sx; dx++) {
        for (let dy = 0; dy < sy; dy++) {
          occMap.set(`${t.gx + dx},${t.gy + dy}`, t.baseId);
        }
      }
    }

    const railCards = [{ baseId: movingBaseId, pos: 0, gx: originGx, gy: originGy }];
    const seenRail = new Set([movingBaseId]);
    let obsPos = null;
    let obsKind = null;
    let obsBaseId = null;

    for (let pos = 1; pos <= 28; pos++) {
      const gx = originGx + ux * pos;
      const gy = originGy + uy * pos;
      const occupant = occMap.get(`${gx},${gy}`);
      if (occupant && occupant !== movingBaseId && !seenRail.has(occupant)) {
        const occTile = state.currentTiles.find((t) => t.baseId === occupant);
        const isMulti = occTile && ((occTile.spanX || 1) > 1 || (occTile.spanY || 1) > 1);
        if (pinnedSet.has(occupant) || isMulti) {
          obsPos = pos;
          obsKind = "pinned";
          obsBaseId = occupant;
          break;
        }
        seenRail.add(occupant);
        railCards.push({ baseId: occupant, pos, gx, gy });
      }
    }

    const maxPushCells = obsPos !== null ? Math.max(0, obsPos - railCards.length) : 8;
    const rawCells = Math.abs(rawDeltaPx) / stepPx;
    let visualT = rawCells;
    let blocked = false;
    if (rawCells > maxPushCells) {
      const overshootPx = (rawCells - maxPushCells) * stepPx;
      const rubberPx = Math.tanh(overshootPx / 48) * 18;
      visualT = maxPushCells + rubberPx / stepPx;
      blocked = true;
    }

    // Crisp mechanical detent: >= 36% triggers 1 step, >= 150% triggers 2 steps, etc. (never overshoots on top-grip drags!)
    const commitSteps = rawCells < 0.36 ? 0 : Math.min(maxPushCells, Math.max(1, Math.round(rawCells)));

    let prevNewPos = -Infinity;
    const visualItems = [];
    for (let i = 0; i < railCards.length; i++) {
      const c = railCards[i];
      const newPos = i === 0 ? visualT : Math.max(c.pos, prevNewPos + 1);
      prevNewPos = newPos;
      const deltaCells = newPos - c.pos;
      visualItems.push({
        baseId: c.baseId,
        isLeader: i === 0,
        deltaPxX: ux * deltaCells * stepPx,
        deltaPxY: uy * deltaCells * stepPx,
        moving: deltaCells > 0.002,
      });
    }

    return {
      axis,
      dir,
      ux,
      uy,
      stepPx,
      railCards,
      maxPushCells,
      commitSteps,
      blocked,
      obsKind,
      obsBaseId,
      visualItems,
    };
  }

  function applyRailSlideMove(sp, movingBaseId, originGx, originGy, ux, uy, steps) {
    if (!steps || steps <= 0) return { ok: false, reason: "same" };
    const pinnedSet = new Set(activePins(sp).map((p) => p.baseId));
    const posMap = new Map();
    const occMap = new Map();
    const prevPlace = spacePlacements(sp);

    for (const t of state.currentTiles) {
      if (t.isClearing || t.isToothGap) continue;
      posMap.set(t.baseId, { gx: t.gx, gy: t.gy });
      const sx = Math.max(1, Number(t.spanX || 1));
      const sy = Math.max(1, Number(t.spanY || 1));
      for (let dx = 0; dx < sx; dx++) {
        for (let dy = 0; dy < sy; dy++) {
          occMap.set(`${t.gx + dx},${t.gy + dy}`, t.baseId);
        }
      }
    }

    const railCards = [{ baseId: movingBaseId, pos: 0, gx: originGx, gy: originGy }];
    const seenRail = new Set([movingBaseId]);
    let obsPos = null;
    for (let pos = 1; pos <= 28; pos++) {
      const gx = originGx + ux * pos;
      const gy = originGy + uy * pos;
      const occ = occMap.get(`${gx},${gy}`);
      if (occ && occ !== movingBaseId && !seenRail.has(occ)) {
        const occTile = state.currentTiles.find((t) => t.baseId === occ);
        const isMulti = occTile && ((occTile.spanX || 1) > 1 || (occTile.spanY || 1) > 1);
        if (pinnedSet.has(occ) || isMulti) { obsPos = pos; break; }
        seenRail.add(occ);
        railCards.push({ baseId: occ, pos, gx, gy });
      }
    }
    const maxPushCells = obsPos !== null ? Math.max(0, obsPos - railCards.length) : 8;
    const clampedSteps = Math.min(maxPushCells, Math.round(steps));
    if (clampedSteps <= 0) return { ok: false, reason: "blocked" };

    // Rigid-body integer step push: every contiguous card ahead shifts in lockstep!
    let prevNewPos = -Infinity;
    const shifted = [];
    for (let i = 0; i < railCards.length; i++) {
      const c = railCards[i];
      const newPos = i === 0 ? clampedSteps : Math.max(c.pos, prevNewPos + 1);
      prevNewPos = newPos;
      if (newPos > c.pos) {
        shifted.push({
          baseId: c.baseId,
          oldGx: c.gx,
          oldGy: c.gy,
          newGx: originGx + ux * newPos,
          newGy: originGy + uy * newPos,
        });
      }
    }

    for (const m of shifted) {
      if (occMap.get(`${m.oldGx},${m.oldGy}`) === m.baseId) occMap.delete(`${m.oldGx},${m.oldGy}`);
    }
    for (const m of shifted) {
      posMap.set(m.baseId, { gx: m.newGx, gy: m.newGy });
      occMap.set(`${m.newGx},${m.newGy}`, m.baseId);
    }

    const leaderDest = shifted[0];
    const targetGx = leaderDest.newGx;
    const targetGy = leaderDest.newGy;

    // Semantic Neighbor Learning + Local Tag-Sharpening (+ strictly opt-in anonymous public co-location signal)
    const neighbors = [];
    const neighborCards = [];
    for (const [nx, ny] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nId = occMap.get(`${targetGx + nx},${targetGy + ny}`);
      if (!nId || nId === movingBaseId) continue;
      const nCard = DATA.cards.find((c) => c.id === nId) || state.currentTiles.find((t) => t.baseId === nId);
      if (nCard) {
        neighbors.push(shortLabel(nCard.author || nCard.cluster || nCard.title, 18));
        neighborCards.push(nCard);
      }
    }
    const movingCard = DATA.cards.find((c) => c.id === movingBaseId) || state.currentTiles.find((t) => t.baseId === movingBaseId);
    const sharpenedTags = [];
    if (movingCard && neighborCards.length) {
      const tagFreq = {};
      for (const nc of neighborCards) {
        for (const rawT of nc.tags || []) {
          const tg = String(rawT || "").toLowerCase().replace(/^#/, "").trim();
          if (tg && !["freunde", "welt", "hype", "drama"].includes(tg)) {
            tagFreq[tg] = (tagFreq[tg] || 0) + 1;
          }
        }
      }
      const topNbTags = Object.entries(tagFreq).sort((a, b) => b[1] - a[1]).slice(0, 3);
      if (topNbTags.length) {
        state.spatialTagsByCard[movingBaseId] ||= {};
        for (const [tg, cnt] of topNbTags) {
          const prevW = Number(state.spatialTagsByCard[movingBaseId][tg] || 0);
          state.spatialTagsByCard[movingBaseId][tg] = Math.min(1.0, Math.round((prevW + 0.35 * cnt) * 100) / 100);
          sharpenedTags.push(tg);
        }
        persistSpatialTags();
        const isPublicCard = (c) => c && c.visibility !== "e2ee" && c.visibility !== "local" && c.pool !== "freunde" && !c.isUserLocal;
        if (state.shareSpatialTagsGlobal && isPublicCard(movingCard)) {
          for (const nc of neighborCards) {
            if (!isPublicCard(nc)) continue;
            state.globalTagSignals.unshift({
              cidA: movingCard.cid || makeCid(movingCard.id + movingCard.title),
              cidB: nc.cid || makeCid(nc.id + nc.title),
              inferredTags: sharpenedTags.slice(0, 3),
              at: Date.now(),
            });
          }
          persistGlobalTagSignals();
        }
      }
    }

    const nextPositions = {};
    for (const [id, pos] of posMap.entries()) {
      const prevRec = prevPlace[id];
      nextPositions[id] = {
        gx: pos.gx,
        gy: pos.gy,
        neighbors: id === movingBaseId ? neighbors.slice(0, 3) : (prevRec && prevRec.neighbors) || null,
      };
    }
    state.placementsBySpace[sp.id] = nextPositions;

    // Open quiet empty '+' slots for every vacated cell behind the pushed rail!
    const occupiedKeys = new Set();
    for (const [id, p] of Object.entries(nextPositions)) {
      const cObj = DATA.cards.find((x) => x.id === id);
      const { sx, sy } = cardGridSpan(cObj);
      for (let dx = 0; dx < sx; dx++) {
        for (let dy = 0; dy < sy; dy++) occupiedKeys.add(`${p.gx + dx},${p.gy + dy}`);
      }
    }
    const prevGaps = (state.openedGapsBySpace[sp.id] || []).filter((g) => !occupiedKeys.has(`${g.gx},${g.gy}`));
    for (let s = 0; s < clampedSteps; s++) {
      const vx = originGx + ux * s;
      const vy = originGy + uy * s;
      if (!occupiedKeys.has(`${vx},${vy}`) && !prevGaps.some((g) => g.gx === vx && g.gy === vy)) {
        prevGaps.unshift({ gx: vx, gy: vy });
      }
    }
    state.openedGapsBySpace[sp.id] = prevGaps.slice(0, 12);
    ENG.saveSpacePlacements({ spaceId: sp.id, positions: nextPositions, updatedAt: Date.now() });
    return {
      ok: true,
      steps: clampedSteps,
      pushedCount: Math.max(0, shifted.length - 1),
      neighbors: neighbors.slice(0, 3),
      sharpenedTags,
      freedOrigin: !occupiedKeys.has(`${originGx},${originGy}`),
    };
  }

  function previewPushChain(sp, movingBaseId, targetGx, targetGy, originGx = null, originGy = null) {
    if (targetGx === 0 && targetGy === 0) return { status: "clearing", chain: [], dx: 0, dy: 0 };
    if (originGx !== null && originGy !== null && targetGx === originGx && targetGy === originGy) {
      return { status: "same", chain: [], dx: 0, dy: 0 };
    }
    const pinnedSet = new Set(activePins(sp).map((p) => p.baseId));
    const occMap = new Map();
    for (const t of state.currentTiles) {
      if (t.isClearing || t.isToothGap) continue;
      occMap.set(`${t.gx},${t.gy}`, t.baseId);
    }
    if (originGx !== null && originGy !== null && occMap.get(`${originGx},${originGy}`) === movingBaseId) {
      occMap.delete(`${originGx},${originGy}`);
    }
    const existingTargetId = occMap.get(`${targetGx},${targetGy}`);
    if (!existingTargetId || existingTargetId === movingBaseId) {
      return { status: "empty", chain: [], dx: 0, dy: 0 };
    }
    if (pinnedSet.has(existingTargetId)) {
      return { status: "pinned", blockedBaseId: existingTargetId, chain: [], dx: 0, dy: 0 };
    }
    let dx = 1;
    let dy = 0;
    if (originGx !== null && originGy !== null && (originGx !== targetGx || originGy !== targetGy)) {
      const diffX = targetGx - originGx;
      const diffY = targetGy - originGy;
      if (Math.abs(diffX) >= Math.abs(diffY)) { dx = Math.sign(diffX) || 1; dy = 0; }
      else { dx = 0; dy = Math.sign(diffY) || 1; }
    } else {
      if (Math.abs(targetGx) >= Math.abs(targetGy)) { dx = Math.sign(targetGx) || 1; dy = 0; }
      else { dx = 0; dy = Math.sign(targetGy) || 1; }
    }
    const chain = [];
    let cx = targetGx;
    let cy = targetGy;
    for (let step = 0; step < 36; step++) {
      const isClearingCell = cx === 0 && cy === 0;
      const occupant = occMap.get(`${cx},${cy}`);
      const isLockedPin = occupant && pinnedSet.has(occupant);
      if (!isClearingCell && !isLockedPin) {
        if (occupant && occupant !== movingBaseId) chain.push(occupant);
        else break;
      }
      cx += dx;
      cy += dy;
    }
    return { status: "push", chain, dx, dy, targetBaseId: existingTargetId };
  }

  function applyLabyrinthMove(sp, movingBaseId, targetGx, targetGy, originGx = null, originGy = null) {
    if (originGx !== null && originGy !== null && targetGx === originGx && targetGy === originGy) {
      return { ok: false, reason: "same" };
    }

    const pinnedSet = new Set(activePins(sp).map((p) => p.baseId));
    const posMap = new Map();
    const occMap = new Map();
    const prevPlace = spacePlacements(sp);

    for (const t of state.currentTiles) {
      if (t.isClearing || t.isToothGap) continue;
      posMap.set(t.baseId, { gx: t.gx, gy: t.gy });
      occMap.set(`${t.gx},${t.gy}`, t.baseId);
    }

    const targetKey = `${targetGx},${targetGy}`;
    const existingTargetId = occMap.get(targetKey);
    if (existingTargetId && existingTargetId !== movingBaseId && pinnedSet.has(existingTargetId)) {
      return { ok: false, reason: "pinned", blockedBaseId: existingTargetId };
    }

    // Lift moving card from its old cell if already on the board
    if (posMap.has(movingBaseId)) {
      const oldPos = posMap.get(movingBaseId);
      if (occMap.get(`${oldPos.gx},${oldPos.gy}`) === movingBaseId) {
        occMap.delete(`${oldPos.gx},${oldPos.gy}`);
      }
    }

    let pushedCount = 0;
    if (existingTargetId && existingTargetId !== movingBaseId) {
      // Determine dominant Labyrinth push direction (dx, dy)
      let dx = 1;
      let dy = 0;
      if (originGx !== null && originGy !== null && (originGx !== targetGx || originGy !== targetGy)) {
        const diffX = targetGx - originGx;
        const diffY = targetGy - originGy;
        if (Math.abs(diffX) >= Math.abs(diffY)) {
          dx = Math.sign(diffX) || 1;
          dy = 0;
        } else {
          dx = 0;
          dy = Math.sign(diffY) || 1;
        }
      } else {
        if (Math.abs(targetGx) >= Math.abs(targetGy)) {
          dx = Math.sign(targetGx) || 1;
          dy = 0;
        } else {
          dx = 0;
          dy = Math.sign(targetGy) || 1;
        }
      }

      // Walk along the ray collecting unpinned cards, hopping over (0,0) & Mahjong pinned stones!
      const chain = [];
      const destSlots = [];
      let cx = targetGx;
      let cy = targetGy;
      for (let step = 0; step < 36; step++) {
        const key = `${cx},${cy}`;
        const isClearingCell = cx === 0 && cy === 0;
        const occupant = occMap.get(key);
        const isLockedPin = occupant && pinnedSet.has(occupant);
        if (!isClearingCell && !isLockedPin) {
          if (step > 0) destSlots.push({ gx: cx, gy: cy });
          if (occupant && occupant !== movingBaseId) {
            chain.push(occupant);
          } else {
            break;
          }
        }
        cx += dx;
        cy += dy;
      }

      // Shift each collected unpinned card forward into the next free/unpinned slot along the ray!
      for (const id of chain) {
        const oldP = posMap.get(id);
        if (oldP && occMap.get(`${oldP.gx},${oldP.gy}`) === id) occMap.delete(`${oldP.gx},${oldP.gy}`);
      }
      chain.forEach((id, i) => {
        const dst = destSlots[i] || { gx: targetGx + dx * (i + 1), gy: targetGy + dy * (i + 1) };
        posMap.set(id, dst);
        occMap.set(`${dst.gx},${dst.gy}`, id);
      });
      pushedCount = chain.length;
    }

    posMap.set(movingBaseId, { gx: targetGx, gy: targetGy });
    occMap.set(targetKey, movingBaseId);

    // Semantic Neighbor Learning + Local Tag-Sharpening (+ optional strictly anonymous public co-location signal!)
    const neighbors = [];
    const neighborCards = [];
    for (const [nx, ny] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nId = occMap.get(`${targetGx + nx},${targetGy + ny}`);
      if (!nId || nId === movingBaseId) continue;
      const nCard = DATA.cards.find((c) => c.id === nId) || state.currentTiles.find((t) => t.baseId === nId);
      if (nCard) {
        neighbors.push(shortLabel(nCard.author || nCard.cluster || nCard.title, 18));
        neighborCards.push(nCard);
      }
    }
    const movingCard = DATA.cards.find((c) => c.id === movingBaseId) || state.currentTiles.find((t) => t.baseId === movingBaseId);
    const sharpenedTags = [];
    if (movingCard && neighborCards.length) {
      const tagFreq = {};
      for (const nc of neighborCards) {
        for (const rawT of nc.tags || []) {
          const tg = String(rawT || "").toLowerCase().replace(/^#/, "").trim();
          if (tg && !["freunde", "welt", "hype", "drama"].includes(tg)) {
            tagFreq[tg] = (tagFreq[tg] || 0) + 1;
          }
        }
      }
      const topNbTags = Object.entries(tagFreq)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3);
      if (topNbTags.length) {
        state.spatialTagsByCard[movingBaseId] ||= {};
        for (const [tg, cnt] of topNbTags) {
          const prevW = Number(state.spatialTagsByCard[movingBaseId][tg] || 0);
          state.spatialTagsByCard[movingBaseId][tg] = Math.min(1.0, Math.round((prevW + 0.35 * cnt) * 100) / 100);
          sharpenedTags.push(tg);
        }
        persistSpatialTags();
        // Strict Opt-In Global Co-Location Signal: ONLY between explicitly public cards, zero user identity!
        const isPublicCard = (c) => c && c.visibility !== "e2ee" && c.visibility !== "local" && c.pool !== "freunde" && !c.isUserLocal;
        if (state.shareSpatialTagsGlobal && isPublicCard(movingCard)) {
          for (const nc of neighborCards) {
            if (!isPublicCard(nc)) continue;
            state.globalTagSignals.unshift({
              cidA: movingCard.cid || makeCid(movingCard.id + movingCard.title),
              cidB: nc.cid || makeCid(nc.id + nc.title),
              inferredTags: sharpenedTags.slice(0, 3),
              at: Date.now(),
            });
          }
          persistGlobalTagSignals();
        }
      }
    }

    const nextPositions = {};
    for (const [id, pos] of posMap.entries()) {
      const prevRec = prevPlace[id];
      nextPositions[id] = {
        gx: pos.gx,
        gy: pos.gy,
        neighbors: id === movingBaseId ? neighbors.slice(0, 3) : (prevRec && prevRec.neighbors) || null,
      };
    }
    state.placementsBySpace[sp.id] = nextPositions;
    // Track explicitly freed slots as calm empty breathing space (NO comment-box spam!)
    const occupiedKeys = new Set(Object.values(nextPositions).map((p) => `${p.gx},${p.gy}`));
    const prevGaps = (state.openedGapsBySpace[sp.id] || []).filter((g) => !occupiedKeys.has(`${g.gx},${g.gy}`) && !(g.gx === 0 && g.gy === 0));
    if (originGx !== null && originGy !== null && !(originGx === 0 && originGy === 0) && !occupiedKeys.has(`${originGx},${originGy}`)) {
      if (!prevGaps.some((g) => g.gx === originGx && g.gy === originGy)) {
        prevGaps.unshift({ gx: originGx, gy: originGy });
      }
    }
    state.openedGapsBySpace[sp.id] = prevGaps.slice(0, 12);
    ENG.saveSpacePlacements({ spaceId: sp.id, positions: nextPositions, updatedAt: Date.now() });
    return {
      ok: true,
      pushedCount,
      neighbors: neighbors.slice(0, 3),
      sharpenedTags,
      freedOrigin: originGx !== null && !occupiedKeys.has(`${originGx},${originGy}`),
    };
  }

  function computeFrontierSlots(tiles) {
    const occ = new Map();
    for (const t of tiles) {
      if (!t.isToothGap) occ.set(`${t.gx},${t.gy}`, t);
    }
    const gaps = new Map();
    for (const t of tiles) {
      if (t.isToothGap) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const gx = t.gx + dx;
        const gy = t.gy + dy;
        const key = `${gx},${gy}`;
        if ((gx === 0 && gy === 0) || occ.has(key)) continue;
        if (!gaps.has(key)) gaps.set(key, { gx, gy, neighbors: [] });
        if (!t.isClearing) {
          const lbl = shortLabel(t.author || t.cluster, 16);
          if (!gaps.get(key).neighbors.includes(lbl)) gaps.get(key).neighbors.push(lbl);
        }
      }
    }
    // Sort gaps with 2+ neighbors first ("between two voices"!) then outward
    return Array.from(gaps.values())
      .sort((a, b) => b.neighbors.length - a.neighbors.length || (Math.abs(a.gx) + Math.abs(a.gy)) - (Math.abs(b.gx) + Math.abs(b.gy)))
      .slice(0, 14);
  }

  function isCardFromMutedFeed(card) {
    if (!card || !card.isRssItem) return false;
    return (state.rssSubs || []).some(
      (s) => s && s.muted && ((card.rssFeedUrl && s.url === card.rssFeedUrl) || (s.title && card.cluster === s.title))
    );
  }

  function buildSurfaceTiles(sp, isWeitwinkel) {
    const pins = activePins(sp);
    const pinnedIds = new Set(pins.map((p) => p.baseId));
    const comp = pins.length ? computeRamComposite(sp) : null;
    const radPct = activeSocialRadiusPct(sp);
    const rad = activeSocialRadius(sp);
    const tw = flattenedTags(sp);
    const ramSources = new Set(comp ? comp.blendedSources : []);
    const ramPosTags = new Set(
      comp
        ? Object.entries(comp.blendedTags)
            .filter(([, w]) => w > 0.15)
            .map(([k]) => k)
        : []
    );

    const curatedSet = new Set(Array.isArray(sp.curatedCardIds) ? sp.curatedCardIds : []);
    const dismissedSet = new Set((state.coreLoop && state.coreLoop.dismissedBySpace && state.coreLoop.dismissedBySpace[sp.id]) || []);
    const isCollectionOnly = !!sp.collectionOnly && !isWeitwinkel;
    const interMap = computeNodeInteractionMap(sp);

    const rawCandidates = DATA.cards
      .filter((c) => {
        if (dismissedSet.has(c.id) && !pinnedIds.has(c.id)) return false;
        if (c.isDepthChildOf && !curatedSet.has(c.id) && !pinnedIds.has(c.id)) return false;
        if (isCollectionOnly) {
          return curatedSet.has(c.id) || pinnedIds.has(c.id);
        }
        if (curatedSet.has(c.id)) return true;
        if (c.isLiveAdapter && c.dugForSpaceId === sp.id) return cardMatchesFormatFilter(c, sp);
        if (sp.liveOnly && !isWeitwinkel && isBuiltInDemoCard(c) && !pinnedIds.has(c.id)) return false;
        if (isCardFromMutedFeed(c) && !pinnedIds.has(c.id)) return false;
        if (state.hideDemoCards && isBuiltInDemoCard(c)) return false;
        if (!cardMatchesFormatFilter(c, sp)) return false;
        if (!cardMatchesSocialRadius(c, sp, tw, pinnedIds)) return false;
        const sm = cardSocialMeta(c);
        if (c.isUserLocal || c.isForgeDoc) return true;
        if (c.isRssItem || c.isWebDistilled || c.isWebLinkStub || (c.isUserLocal && c.outgoingLinks && c.outgoingLinks.length)) return true;
        // When pulling toward Freunde/Bekannte (1..62%), bring friends & 2nd-degree acquaintances into the candidate pool so they glide inward!
        if (radPct <= 62 && sm.degree <= 2) return true;
        if (radPct > 87) return true;
        if (isWeitwinkel || (sp.sources || []).includes(c.pool) || pinnedIds.has(c.id)) return true;
        if (!comp) return false;
        if (ramSources.has(c.pool)) return true;
        return (c.tags || []).some((tg) => ramPosTags.has(tg));
      })
      .map((c) => {
        const ev = scoreBaseCard(c, sp, isWeitwinkel);
        if (curatedSet.has(c.id)) {
          ev.score = round2(ev.score + 3.5);
          ev.reasons = [`Gesammelt in ${sp.name}`, ...(ev.reasons || [])];
        }
        // Gentle upper-layer neighbor flip when user returns from 2x/4x on a newly chosen sub-layer card!
        const res = state.sublayerResonance;
        if (res && res.until > Date.now()) {
          if (c.id === res.cardId) {
            ev.score = round2(ev.score + 4.2);
          } else {
            const cTags = new Set((c.tags || []).map((x) => String(x).toLowerCase()));
            let hits = 0;
            for (const rt of res.tags || []) {
              if (cTags.has(String(rt).toLowerCase())) hits++;
            }
            if (res.cluster && String(c.cluster || "").toLowerCase() === String(res.cluster).toLowerCase()) hits += 1.5;
            if (hits > 0) ev.score = round2(ev.score + Math.min(2.6, hits * 1.1));
          }
        }
        const sm = cardSocialMeta(c);
        const dist = cardSocialDistance(c, sp, ev.score, interMap);
        const aff = interMap.cardAffinity(c);
        return { ...c, _eval: ev, _sm: sm, _dist: dist, _aff: aff, _isCuratedInSpace: curatedSet.has(c.id) };
      });

    // Continuous 0..100% Social Origin Filter ("Freunde (0%) -> Bekannte (33%) -> Themen (67%) -> Welt (100%)"):
    // Maps 0% to friends & deeply interacted nodes (dist <= 26), scaling continuously to 100% open world!
    // ("Nur Eigene / Stapel" now lives on its true home: zooming OUT to ½× / ¼×!)
    let poolCards = rawCandidates;
    const distCeiling = Math.round(26 + radPct * 0.74);
    if (!isCollectionOnly && radPct < 100) {
      poolCards = rawCandidates.filter((c) => {
        if (c._dist === 0) return true; // Your own anchor cards always stay anchored
        if (pinnedIds.has(c.id)) return true;
        return c._dist <= distCeiling;
      });
    }

    let ordered = [];
    const proxWeight = clamp((88 - radPct) / 68, 0, 1);
    const pinAlgo = activePinAlgoMode(sp);
    if (pins.length > 0 && pinAlgo === "strong") {
      // Live Pin Gravity ("Stark"): Feed rebuilds directly around pinned anchors + proximity pull
      ordered = [...poolCards].sort((a, b) => {
        const dp = (b._eval.directPin ? 1 : 0) - (a._eval.directPin ? 1 : 0);
        if (dp !== 0) return dp;
        if (proxWeight > 0.25 && a._dist !== b._dist) {
          const ka = a._dist * proxWeight - a._eval.score * 4;
          const kb = b._dist * proxWeight - b._eval.score * 4;
          if (Math.abs(ka - kb) > 0.5) return ka - kb;
        }
        if (b._eval.score !== a._eval.score) return b._eval.score - a._eval.score;
        return (b._eval.ramMatchCount || 0) - (a._eval.ramMatchCount || 0);
      });
    } else if (proxWeight >= 0.22) {
      // Dynamic Proximity Re-Sorting: pulls Du -> Freunde -> Bekannte & heavily interacted nodes straight into inner rings!
      const pinNudge = (c) => (pinAlgo === "soft" ? Number(c._eval.ramMatchCount || 0) * 1.6 : 0);
      const rankKey = (c) => c._dist * proxWeight - (c._eval.score * 5.5 + pinNudge(c)) * (1 - proxWeight * 0.72) - c._aff * 3.2 * proxWeight;
      ordered = [...poolCards].sort((a, b) => rankKey(a) - rankKey(b));
    } else {
      const pinNudge = (c) => (pinAlgo === "soft" ? Number(c._eval.ramMatchCount || 0) * 0.45 : 0);
      const clusterMap = new Map();
      for (const c of poolCards) {
        const key = c.cluster || c.pool;
        if (!clusterMap.has(key)) clusterMap.set(key, []);
        clusterMap.get(key).push(c);
      }
      const orderedClusters = Array.from(clusterMap.entries())
        .map(([name, list]) => {
          list.sort((a, b) => (b._eval.score + b._aff * 0.35 + pinNudge(b)) - (a._eval.score + a._aff * 0.35 + pinNudge(a)));
          return { name, list, topScore: list[0]._eval.score + list[0]._aff * 0.35 + pinNudge(list[0]) };
        })
        .sort((a, b) => b.topScore - a.topScore);

      for (const cl of orderedClusters) for (const card of cl.list) ordered.push(card);
    }

    // Free center (0, 0) — NO fixed Regal card blocking the table!
    // First place saved manual placements (honoring multi-span footprints), then keep (0, 0) as a calm '+' start square if unoccupied!
    const savedMap = spacePlacements(sp);
    const used = new Set();
    const canReserveRect = (gx, gy, sx, sy) => {
      for (let dx = 0; dx < sx; dx++) {
        for (let dy = 0; dy < sy; dy++) {
          if (used.has(`${gx + dx},${gy + dy}`)) return false;
        }
      }
      return true;
    };
    const markRectUsed = (gx, gy, sx, sy) => {
      for (let dx = 0; dx < sx; dx++) {
        for (let dy = 0; dy < sy; dy++) used.add(`${gx + dx},${gy + dy}`);
      }
    };

    const assignedCoords = new Map();
    // Place multi-span & manually placed cards first so their exact footprints win cleanly
    const sortedForPlace = [...ordered].sort((a, b) => {
      const sa = cardGridSpan(a);
      const sb = cardGridSpan(b);
      return (sb.sx * sb.sy) - (sa.sx * sa.sy);
    });
    for (const base of sortedForPlace) {
      if (pins.length > 0 && !pinnedIds.has(base.id) && !Object.keys(savedMap).length) continue;
      const p = savedMap[base.id];
      const { sx, sy } = cardGridSpan(base);
      if (p && typeof p.gx === "number" && typeof p.gy === "number") {
        if (canReserveRect(p.gx, p.gy, sx, sy)) {
          markRectUsed(p.gx, p.gy, sx, sy);
          assignedCoords.set(base.id, { gx: p.gx, gy: p.gy, spanX: sx, spanY: sy, neighbors: p.neighbors || null, manual: !p.nudged });
        }
      }
    }

    // Hold currently flipped card rock-steady at its anchor (gx, gy) while user tunes weights on its back-face!
    if (state.flippedCardId && state.flippedAnchorCoords && state.flippedAnchorCoords.baseId === state.flippedCardId) {
      const flCard = ordered.find((c) => c.id === state.flippedCardId);
      if (flCard && !assignedCoords.has(flCard.id)) {
        const { sx, sy } = cardGridSpan(flCard);
        const fx = Number(state.flippedAnchorCoords.gx);
        const fy = Number(state.flippedAnchorCoords.gy);
        if (Number.isFinite(fx) && Number.isFinite(fy) && canReserveRect(fx, fy, sx, sy)) {
          markRectUsed(fx, fy, sx, sy);
          assignedCoords.set(flCard.id, { gx: fx, gy: fy, spanX: sx, spanY: sy, neighbors: null, manual: false });
        }
      }
    }

    const openedGapCoords = [];
    if (!isWeitwinkel) {
      if (!used.has("0,0")) {
        used.add("0,0");
        openedGapCoords.push({ gx: 0, gy: 0, isOpenedGap: true });
      }
      for (const g of state.openedGapsBySpace[sp.id] || []) {
        const k = `${g.gx},${g.gy}`;
        if (!used.has(k)) {
          used.add(k);
          openedGapCoords.push({ gx: g.gx, gy: g.gy, isOpenedGap: true });
        }
      }
    }
    const toothGapCoords = [...openedGapCoords];

    // 2D Kompass-Torus Placement:
    //   X-Axis: ← Gegenblick (-x, contrasting / open-world / low match) ↔ Vertiefung (+x, recipe / pin / affinity match)
    //   Y-Axis: ↑ Aktuell (-y, live RSS / recent practice) ↔ ↓ Archiv (+y, timeless essays / archive / high-substance)
    const unplacedCards = ordered.filter((c) => !assignedCoords.has(c.id));
    const compassMetricX = (c) =>
      Number((c._eval && c._eval.score) || 0) +
      Number((c._eval && c._eval.ramMatchCount) || 0) * 0.65 +
      Number(c._aff || 0) * 0.45 -
      (c._eval && c._eval.isHorizonGuest ? 1.4 : 0);
    const compassMetricY = (c) => {
      const mins = typeof c.minutesAgo === "number" ? c.minutesAgo : 240;
      let y = 0;
      if (c.isArchiveHarvest) y += 1.25;
      else if (mins <= 30) y -= 1.05;
      else if (mins <= 180) y -= 0.62;
      else if (mins <= 480) y -= 0.12;
      else if (mins <= 1440) y += 0.48;
      else y += 0.95;
      if (c.isRssItem) y -= 0.32;
      if (c.format === "paper" || c.format === "book") y += 0.38;
      const tier = Number((c._eval && c._eval.substance && c._eval.substance.tier) || 1);
      if (tier >= 4 && !c.isRssItem) y += 0.28;
      return y;
    };

    const xSorted = [...unplacedCards].sort((a, b) => compassMetricX(a) - compassMetricX(b));
    const ySorted = [...unplacedCards].sort((a, b) => compassMetricY(a) - compassMetricY(b));
    const xRankMap = new Map(xSorted.map((c, i) => [c.id, xSorted.length > 1 ? (i / (xSorted.length - 1)) * 2 - 1 : 0]));
    const yRankMap = new Map(ySorted.map((c, i) => [c.id, ySorted.length > 1 ? (i / (ySorted.length - 1)) * 2 - 1 : 0]));
    const compassRad = Math.max(2, Math.min(5, Math.ceil(Math.sqrt(Math.max(4, unplacedCards.length)) * 0.62)));

    const findNearestFreeCompassSlot = (prefGx, prefGy, sx, sy) => {
      if (canReserveRect(prefGx, prefGy, sx, sy)) return { gx: prefGx, gy: prefGy };
      for (let r = 1; r <= 18; r++) {
        let best = null;
        let bestDist = Infinity;
        for (let dx = -r; dx <= r; dx++) {
          for (let dy = -r; dy <= r; dy++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const gx = prefGx + dx;
            const gy = prefGy + dy;
            if (!canReserveRect(gx, gy, sx, sy)) continue;
            // Slight bias to preserve the same semantic quadrant & stay compact around (0, 0)
            const d = Math.hypot(dx, dy) + Math.hypot(gx, gy) * 0.08;
            if (d < bestDist) {
              bestDist = d;
              best = { gx, gy };
            }
          }
        }
        if (best) return best;
      }
      return { gx: prefGx + 19, gy: prefGy };
    };

    for (const base of ordered) {
      if (assignedCoords.has(base.id)) continue;
      const { sx, sy } = cardGridSpan(base);
      const nx = xRankMap.get(base.id) ?? 0;
      const ny = yRankMap.get(base.id) ?? 0;
      const prefGx = Math.round(nx * compassRad);
      const prefGy = Math.round(ny * compassRad);
      const c = findNearestFreeCompassSlot(prefGx, prefGy, sx, sy);
      markRectUsed(c.gx, c.gy, sx, sy);
      assignedCoords.set(base.id, { gx: c.gx, gy: c.gy, spanX: sx, spanY: sy, neighbors: null, manual: false });
    }

    const cardTiles = ordered.map((base) => {
      const slot = assignedCoords.get(base.id);
      const compassX = slot.gx >= 1 ? "Vertiefung →" : slot.gx <= -1 ? "← Gegenblick" : "Mitte";
      const compassY = slot.gy <= -1 ? "↑ Aktuell" : slot.gy >= 1 ? "↓ Archiv" : "Mitte";
      const compassParts = [];
      if (slot.gx >= 1) compassParts.push("Rechts · Vertiefung");
      else if (slot.gx <= -1) compassParts.push("Links · Gegenblick");
      if (slot.gy <= -1) compassParts.push("Oben · Aktuell");
      else if (slot.gy >= 1) compassParts.push("Unten · Archiv");
      const compassSummary = slot.manual
        ? `Fester Anker (${slot.gx}, ${slot.gy})`
        : compassParts.length
        ? compassParts.join(" · ")
        : "Zentrum · Ausgewogen";
      return {
        uid: `surf::${base.id}`,
        cid: base.cid || makeCid(base.id + base.title),
        gx: slot.gx,
        gy: slot.gy,
        spanX: slot.spanX || 1,
        spanY: slot.spanY || 1,
        compassX,
        compassY,
        compassSummary,
        spatialNeighbors: slot.neighbors,
        isManualPlaced: slot.manual,
        cluster: base.cluster || base.pool,
        baseId: base.id,
        color: base.color,
        author: base.author,
        initials: base.initials,
        minutesAgo: typeof base.minutesAgo === "number" ? base.minutesAgo : null,
        meta: base.meta,
        badge:
          isWeitwinkel && base._eval.isHorizonGuest
            ? `Weitwinkel · ${base.source}`
            : base.isCompositeCard
            ? `Composite · 2.2×`
            : base.isRssItem
            ? `Live · ${shortLabel(base.cluster || base.author || "RSS", 22)}`
            : base.isWebDistilled
            ? `Web · ${shortLabel(base.cluster || "Artikel", 22)}`
            : base.isUserLocal
            ? `${base.isCollage ? "Collage" : "Lokal"} · ${ENG.visibilityShort(base.visibility)}`
            : base.isCollage
            ? `Collage · ${(base.provenance || []).length} Quellen`
            : base.minutesAgo <= 15 && base._eval.score > 0.2
            ? `Neu · ${base.meta}`
            : base.source,
        badgeCls:
          isWeitwinkel && base._eval.isHorizonGuest
            ? "deep"
            : base.isCompositeCard
            ? "deep"
            : base.visibility === "e2ee"
            ? "e2ee"
            : base.isRssItem || base.isWebDistilled
            ? (base.minutesAgo <= 240 ? "fresh" : "deep")
            : base.isCollage || base.isUserLocal
            ? "deep"
            : base.minutesAgo <= 15 && base._eval.score > 0.2
            ? "fresh"
            : "",
        title: base.title,
        body: base.body,
        artifact: base.artifact,
        format: base.format || null,
        aspectRatio: base.aspectRatio || (base.layout && base.layout.aspectRatio) || null,
        blocks: base.blocks || null,
        mediaImages: Array.isArray(base.mediaImages) ? base.mediaImages : null,
        layout: base.layout || null,
        isUserLocal: !!base.isUserLocal,
        isRssItem: !!base.isRssItem,
        isWebDistilled: !!base.isWebDistilled,
        isWebLinkStub: !!base.isWebLinkStub,
        outgoingLinks: base.outgoingLinks || null,
        isArchiveHarvest: !!base.isArchiveHarvest,
        isCompositeCard: !!base.isCompositeCard,
        feedVector: base.feedVector || null,
        socialDegree: cardSocialMeta(base).degree,
        socialVia: cardSocialMeta(base).via,
        ramMatchCount: Number(base._eval.ramMatchCount || 0),
        ramTotalPins: Number(base._eval.ramTotalPins || 0),
        archiveIdentifier: base.archiveIdentifier || null,
        archiveUrl: base.archiveUrl || null,
        tags: base.tags,
        score: base._eval.score,
        substance: base._eval.substance || computeCardSubstance(base),
        isCollage: !!base.isCollage,
        isForgeDoc: !!base.isForgeDoc,
        forgeDocId: base.forgeDocId || null,
        galleryFrameCount: Number(base.galleryFrameCount || 0),
        galleryPreviewItems: Array.isArray(base.galleryPreviewItems) ? base.galleryPreviewItems : null,
        forkedFrom: base.forkedFrom || null,
        replyTo: base.replyTo || null,
        cardStyle: base.cardStyle || null,
        stripStyleForPublic: !!base.stripStyleForPublic,
        visibility: base.visibility || (base.pool === "freunde" ? "e2ee" : "public"),
        channel: base.channel || "",
        socialDistance: typeof base._dist === "number" ? base._dist : 65,
        isRadiusEdge: radPct > 0 && radPct < 100 && typeof base._dist === "number" && base._dist > 0 && base._dist > radPct - 7,
        provenance: base.provenance || null,
        isMuted: !base._eval.directPin && base._eval.score < -0.15,
        isHorizon: isWeitwinkel && base._eval.isHorizonGuest,
        isDeep: false,
        e2eeOverlay: !!(base.visibility === "e2ee" && (base.isCollage || base.isUserLocal)),
      };
    });
    // Build quiet Zahnlücken placeholder tiles anchored to their immediate neighbor's sharpest passage!
    const byCoord = new Map(cardTiles.map((ct) => [`${ct.gx},${ct.gy}`, ct]));
    const toothGapTiles = toothGapCoords
      .map((gc, gi) => {
        const adj = [[1, 0], [-1, 0], [0, 1], [0, -1]]
          .map(([dx, dy]) => byCoord.get(`${gc.gx + dx},${gc.gy + dy}`))
          .filter(Boolean);
        const anchor = adj[0] || cardTiles[gi] || cardTiles[0] || null;
        if (!anchor && !gc.isOpenedGap) return null;
        const pInfo = anchor ? extractKeyPassage(anchor) : { passage: "", blockIndex: 0 };
        return {
          uid: `tooth::${sp.id}::${gc.gx},${gc.gy}`,
          cid: `tooth:${gc.gx},${gc.gy}`,
          gx: gc.gx,
          gy: gc.gy,
          spanX: 1,
          spanY: 1,
          gapKey: `${gc.gx},${gc.gy}`,
          isToothGap: true,
          isOpenedGap: !!gc.isOpenedGap,
          isClearing: false,
          cluster: (anchor && anchor.cluster) || sp.name,
          baseId: `tooth::${gc.gx},${gc.gy}`,
          color: (anchor && anchor.color) || sp.color,
          title: anchor ? `Antwort zu ${anchor.author}` : "Freies Feld",
          tags: anchor ? [...(anchor.tags || [])] : [],
          anchorCard: anchor,
          passage: pInfo.passage,
          blockIndex: pInfo.blockIndex,
        };
      })
      .filter(Boolean);

    // ==================== V31/V34 HOMEWARD ZOOM-OUT (1x -> ½x INSELN -> ¼x STAPEL & KARTEN LEGEN) ====================
    const rawDilLevel = !isWeitwinkel ? clamp(Number(state.dilationLevel || 0), -2, 2) : 0;

    // Helper: collapse an ordered group of cards [lead, ...tucked] into ONE physical paper Island-Stack tile
    // keeping lead's exact (gx, gy) anchor while showing whichever card the user swiped to the top!
    const buildIslandTileFromGroup = (group, islandKey, islandKind = "story", extraDepth = 0) => {
      if (!group || !group.length) return null;
      if (group.length === 1) return group[0];
      const lead = group[0];
      const rawIdx = Number(state.islandIndexByKey[islandKey] || 0);
      const activeIdx = clamp(Number.isFinite(rawIdx) ? rawIdx : 0, 0, group.length - 1);
      const topCard = group[activeIdx] || lead;
      return {
        ...topCard,
        gx: lead.gx,
        gy: lead.gy,
        spanX: topCard.spanX || lead.spanX || 1,
        spanY: topCard.spanY || lead.spanY || 1,
        isManualPlaced: lead.isManualPlaced || topCard.isManualPlaced,
        islandKey,
        islandKind,
        islandIdx: activeIdx,
        islandLen: group.length,
        islandExtraDepth: Math.max(0, Number(extraDepth || 0)),
        islandCards: group.map((c) => ({
          baseId: c.baseId,
          title: c.title,
          author: c.author,
          cluster: c.cluster,
          cid: c.cid,
        })),
      };
    };

    // ½× INSELN (dilationLevel === -1): Progressive Grüppchen-Faltung!
    // Your own notes/remixes, pinned anchors & saved cards stay at their EXACT spatial coordinates (Muscle Memory),
    // and related unpinned cards tuck cleanly behind their nearest anchor as swipeable mini-stacks!
    if (rawDilLevel === -1) {
      let coreTiles = cardTiles.filter(
        (ct) => ct.isUserLocal || ct.isForgeDoc || pinnedIds.has(ct.baseId) || isCardSaved(ct) || curatedSet.has(ct.baseId)
      );
      if (!coreTiles.length) {
        coreTiles = cardTiles.slice(0, 3);
      }
      const coreIdSet = new Set(coreTiles.map((c) => c.baseId));
      const tuckedPool = cardTiles.filter((ct) => !coreIdSet.has(ct.baseId));
      const groupsByCore = new Map(coreTiles.map((ct) => [ct.baseId, [ct]]));
      const extraByCore = new Map();
      for (const ct of tuckedPool) {
        let bestCore = null;
        let bestScore = -Infinity;
        const cTags = new Set((ct.tags || []).map((x) => String(x).toLowerCase()));
        for (const core of coreTiles) {
          let sc = -Math.hypot(ct.gx - core.gx, ct.gy - core.gy) * 0.45;
          if (core.cluster && ct.cluster && String(core.cluster).toLowerCase() === String(ct.cluster).toLowerCase()) sc += 3.0;
          for (const tg of core.tags || []) {
            if (cTags.has(String(tg).toLowerCase())) sc += 1.4;
          }
          if (sc > bestScore) {
            bestScore = sc;
            bestCore = core;
          }
        }
        if (bestCore) {
          const arr = groupsByCore.get(bestCore.baseId);
          if (arr.length < 4) arr.push(ct);
          else extraByCore.set(bestCore.baseId, (extraByCore.get(bestCore.baseId) || 0) + 1);
        }
      }
      const islandCoreTiles = coreTiles.map((ct) => {
        const grp = groupsByCore.get(ct.baseId) || [ct];
        const key = `half::${sp.id}::${ct.baseId}`;
        const built = grp.length > 1 ? buildIslandTileFromGroup(grp, key, "island", extraByCore.get(ct.baseId) || 0) : ct;
        return { ...built, isHomeCore: true };
      });
      const coreGaps = toothGapTiles.filter((gt) => gt.gx === 0 && gt.gy === 0);
      return [...islandCoreTiles, ...coreGaps];
    }

    // ¼× STAPEL (dilationLevel === -2): Minmaxed Home Deck (Eigene | + Gepinnt | + Gemerkt)
    // + Order (Ebenen w/ Spaced Repetition | Tisch | Eigene Folge persisted)
    // + Spread Geometry ("Karten legen": Stapel | Raster | Linie | Kreis | Fächer)!
    if (rawDilLevel === -2) {
      const layer = ["own", "pinned", "saved"].includes(state.stackLayer) ? state.stackLayer : "pinned";
      const customIds = Array.isArray(state.stackCustomOrderBySpace && state.stackCustomOrderBySpace[sp.id])
        ? state.stackCustomOrderBySpace[sp.id]
        : [];
      const orderMode = ["layers", "table", "custom"].includes(state.stackOrder) ? state.stackOrder : "layers";
      const spread = ["deck", "grid", "line", "circle", "fan"].includes(state.stackSpread) ? state.stackSpread : "deck";

      const tierOf = (ct) => {
        if (ct.isUserLocal || ct.isForgeDoc) return 0;
        if (pinnedIds.has(ct.baseId)) return 1;
        if (isCardSaved(ct) || curatedSet.has(ct.baseId)) return 2;
        return 3;
      };
      const maxTier = layer === "own" ? 0 : layer === "pinned" ? 1 : 2;
      let stackCards = cardTiles.filter((ct) => tierOf(ct) <= maxTier);
      // Also include any user-owned / saved cards in this space that might sit outside current social radius
      const inStackIds = new Set(stackCards.map((c) => c.baseId));
      for (const c of DATA.cards) {
        if (!c || inStackIds.has(c.id) || c.isDepthChildOf || dismissedSet.has(c.id)) continue;
        const tTier = (c.isUserLocal || c.isForgeDoc) ? 0 : pinnedIds.has(c.id) ? 1 : (isCardSaved(c) || curatedSet.has(c.id)) ? 2 : 3;
        if (tTier > maxTier) continue;
        const p = savedMap[c.id];
        const ev = scoreBaseCard(c, sp, false);
        stackCards.push({
          uid: `surf::${c.id}`,
          cid: c.cid || makeCid(c.id + c.title),
          gx: p && typeof p.gx === "number" ? p.gx : 0,
          gy: p && typeof p.gy === "number" ? p.gy : 0,
          spanX: cardGridSpan(c).sx,
          spanY: cardGridSpan(c).sy,
          cluster: c.cluster || c.pool || sp.name,
          baseId: c.id,
          color: c.color || sp.color,
          author: c.author || "Du",
          initials: c.initials || "DU",
          minutesAgo: typeof c.minutesAgo === "number" ? c.minutesAgo : 0,
          meta: c.meta || "",
          title: c.title || "Notiz",
          body: c.body || "",
          artifact: c.artifact || "",
          format: c.format || null,
          aspectRatio: c.aspectRatio || (c.layout && c.layout.aspectRatio) || null,
          blocks: c.blocks || null,
          layout: c.layout || null,
          isUserLocal: !!c.isUserLocal,
          isForgeDoc: !!c.isForgeDoc,
          isCollage: !!c.isCollage,
          forkedFrom: c.forkedFrom || null,
          replyTo: c.replyTo || null,
          cardStyle: c.cardStyle || null,
          visibility: c.visibility || "local",
          channel: c.channel || "",
          provenance: c.provenance || null,
          tags: c.tags || [],
          score: ev.score,
          substance: ev.substance || computeCardSubstance(c),
        });
        inStackIds.add(c.id);
      }

      const lastSeenAt = (ct) => {
        const rec = state.seenByCid[ct.cid] || Object.values(state.seenByCid).find((v) => v && v.baseId === ct.baseId);
        return rec && rec.seenAt ? Number(rec.seenAt) : 0;
      };
      if (orderMode === "custom" && customIds.length) {
        const idxMap = new Map(customIds.map((id, idx) => [id, idx]));
        stackCards.sort((a, b) => {
          const ia = idxMap.has(a.baseId) ? idxMap.get(a.baseId) : 99999;
          const ib = idxMap.has(b.baseId) ? idxMap.get(b.baseId) : 99999;
          if (ia !== ib) return ia - ib;
          return tierOf(a) - tierOf(b);
        });
      } else if (orderMode === "table") {
        stackCards.sort((a, b) => (a.gy - b.gy) || (a.gx - b.gx));
      } else {
        // Layer order (Own -> Pinned -> Saved); within each layer, oldest-unreviewed first (calm Spaced Repetition!)
        stackCards.sort((a, b) => {
          const td = tierOf(a) - tierOf(b);
          if (td !== 0) return td;
          const sa = lastSeenAt(a);
          const sb = lastSeenAt(b);
          if (sa !== sb) return sa - sb;
          return (b.score || 0) - (a.score || 0);
        });
      }

      const n = stackCards.length;
      if (n === 0) {
        const centerGap = toothGapTiles.find((gt) => gt.gx === 0 && gt.gy === 0) || {
          uid: `tooth::${sp.id}::0,0`,
          cid: "tooth:0,0",
          gx: 0,
          gy: 0,
          spanX: 1,
          spanY: 1,
          gapKey: "0,0",
          isToothGap: true,
          isOpenedGap: true,
          isClearing: false,
          cluster: sp.name,
          baseId: "tooth::0,0",
          color: sp.color,
          title: "Freies Feld",
          tags: [],
          anchorCard: null,
          passage: "",
          blockIndex: 0,
        };
        return [centerGap];
      }

      if (state.activeStackCardId) {
        const matchIdx = stackCards.findIndex((c) => c.baseId === state.activeStackCardId);
        if (matchIdx >= 0) state.stackIndex = matchIdx;
        state.activeStackCardId = null;
      }
      state.stackIndex = ((Number(state.stackIndex || 0) % n) + n) % n;
      const twBase = tileW();
      const thBase = tileH();

      return stackCards.map((ct, i) => {
        const dims = tilePixelDims(ct);
        const fitScale = Math.min(1, twBase / Math.max(1, dims.w), thBase / Math.max(1, dims.h));
        let wx = 0;
        let wy = 0;
        let stackRot = 0;
        let stackZ = 10 + i;
        let stackDepth = 0;

        if (spread === "deck") {
          const rel = (i - state.stackIndex + n) % n;
          stackDepth = rel;
          const visOffset = Math.min(rel, 4);
          wx = visOffset * 5;
          wy = visOffset * 5;
          stackRot = rel === 0 ? 0 : (rel % 2 === 0 ? 0.6 : -0.6) * Math.min(rel, 3);
          stackZ = rel === 0 ? 40 : Math.max(2, 30 - rel);
        } else if (spread === "line") {
          const stepX = twBase + 26;
          wx = (i - (n - 1) / 2) * stepX;
          wy = 0;
          stackZ = 10 + i;
        } else if (spread === "circle") {
          if (i === 0) {
            wx = 0;
            wy = 0;
            stackZ = 25;
          } else {
            const ringCount = Math.max(1, n - 1);
            const angle = -Math.PI / 2 + ((i - 1) / ringCount) * Math.PI * 2;
            const radiusX = Math.max(twBase + 78, Math.round(ringCount * 68));
            const radiusY = Math.max(thBase + 62, Math.round(ringCount * 58));
            wx = Math.round(Math.cos(angle) * radiusX);
            wy = Math.round(Math.sin(angle) * radiusY);
            stackZ = 12 + i;
          }
        } else if (spread === "fan") {
          const tNorm = n === 1 ? 0 : (i / (n - 1)) * 2 - 1; // -1 .. +1
          const spanPx = Math.min(420, (n - 1) * 92);
          wx = Math.round(tNorm * spanPx);
          wy = Math.round(tNorm * tNorm * 68 - 14);
          stackRot = tNorm * Math.min(18, Math.max(6, (n - 1) * 3.5));
          stackZ = 10 + i;
        } else {
          // "grid" (Raster)
          const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
          const rows = Math.ceil(n / cols);
          const col = i % cols;
          const row = Math.floor(i / cols);
          wx = Math.round((col - (cols - 1) / 2) * (twBase + 20));
          wy = Math.round((row - (rows - 1) / 2) * (thBase + 20));
          stackZ = 10 + i;
        }

        return {
          ...ct,
          wx,
          wy,
          isStackCard: true,
          stackSpread: spread,
          stackIdx: i,
          stackOrderNum: i + 1,
          stackTotal: n,
          stackDepth,
          stackRot,
          stackScale: fitScale,
          stackZ,
          stackTier: tierOf(ct),
        };
      });
    }

    // Localized Card-Specific Leporello Dilation Zoom (1x -> 2x -> 4x):
    // Fixed Level-0 anchor tiles dilate cleanly to (gx * stride, gy * stride) while keeping physical size 1:1
    // (mathematically 100% overlap-free even for 1x1..4x4 BSP tiles!). Only the tight local neighborhood
    // around the exact focal card unfolds — drawing FIRST from that card's OWN provenance, replies,
    // depthFloors & live-distilled web links, and ONLY falling back to strictly related cards (never random noise!).
    const dilLevel = rawDilLevel > 0 ? rawDilLevel : 0;
    if (dilLevel > 0) {
      const stride = 1 << dilLevel;
      const dilUsed = new Set();
      const markDilRect = (gx, gy, sx, sy) => {
        for (let dx = 0; dx < sx; dx++) {
          for (let dy = 0; dy < sy; dy++) dilUsed.add(`${gx + dx},${gy + dy}`);
        }
      };

      const foc = state.dilationFocus || { gx: 0, gy: 0, baseId: null };
      const focusBaseId = foc.baseId || null;

      const dilatedAnchors = cardTiles.map((ct) => {
        const origGx = ct.gx;
        const origGy = ct.gy;
        const dgx = origGx * stride;
        const dgy = origGy * stride;
        const sx = ct.spanX || 1;
        const sy = ct.spanY || 1;
        markDilRect(dgx, dgy, sx, sy);
        return {
          ...ct,
          gx: dgx,
          gy: dgy,
          origGx,
          origGy,
          isDilationAnchor: true,
          isDilationFocus: !!(focusBaseId && ct.baseId === focusBaseId),
        };
      });
      const dilatedGaps = toothGapTiles.map((gt) => {
        const dgx = gt.gx * stride;
        const dgy = gt.gy * stride;
        dilUsed.add(`${dgx},${dgy}`);
        return { ...gt, gx: dgx, gy: dgy };
      });

      const focusAnchor = (focusBaseId && dilatedAnchors.find((a) => a.baseId === focusBaseId)) || null;
      const focusGx = focusAnchor ? focusAnchor.gx + ((focusAnchor.spanX || 1) - 1) * 0.5 : Number(foc.gx || 0) * stride;
      const focusGy = focusAnchor ? focusAnchor.gy + ((focusAnchor.spanY || 1) - 1) * 0.5 : Number(foc.gy || 0) * stride;
      // Tight local unfolding island around the card you zoomed into (2x = immediate card seams; 4x = one ring deeper!)
      const maxFocusDist = dilLevel === 1 ? 3.3 : 5.6;

      const slotMap = new Map();
      const offerSlot = (sgx, sgy, foldAxis, anchor) => {
        const key = `${sgx},${sgy}`;
        if (dilUsed.has(key)) return;
        const dist = Math.hypot(sgx - focusGx, sgy - focusGy);
        if (dist > maxFocusDist) return;
        let rec = slotMap.get(key);
        if (!rec) {
          rec = { gx: sgx, gy: sgy, foldAxis, dist, anchors: [], touchesFocus: false };
          slotMap.set(key, rec);
        } else if (rec.foldAxis !== foldAxis) {
          rec.foldAxis = "xy";
        }
        if (anchor && !rec.anchors.includes(anchor)) {
          rec.anchors.push(anchor);
          if (anchor.isDilationFocus) rec.touchesFocus = true;
        }
      };

      for (const a of dilatedAnchors) {
        const sx = a.spanX || 1;
        const sy = a.spanY || 1;
        offerSlot(a.gx + sx, a.gy, "x", a);
        offerSlot(a.gx - 1, a.gy, "x", a);
        offerSlot(a.gx, a.gy + sy, "y", a);
        offerSlot(a.gx, a.gy - 1, "y", a);
        if (a.isDilationFocus || dilLevel >= 2) {
          offerSlot(a.gx + sx, a.gy + sy, "xy", a);
          offerSlot(a.gx - 1, a.gy - 1, "xy", a);
          offerSlot(a.gx + sx, a.gy - 1, "xy", a);
          offerSlot(a.gx - 1, a.gy + sy, "xy", a);
        }
        if (dilLevel >= 2 && a.isDilationFocus) {
          offerSlot(a.gx + sx + 1, a.gy, "x", a);
          offerSlot(a.gx - 2, a.gy, "x", a);
          offerSlot(a.gx, a.gy + sy + 1, "y", a);
          offerSlot(a.gx, a.gy - 2, "y", a);
        }
      }

      const candidateSlots = Array.from(slotMap.values()).sort((a, b) => {
        const focA = a.touchesFocus ? -3.0 : 0;
        const focB = b.touchesFocus ? -3.0 : 0;
        const bridgeA = a.anchors.length >= 2 ? -0.9 : 0;
        const bridgeB = b.anchors.length >= 2 ? -0.9 : 0;
        return (a.dist + focA + bridgeA) - (b.dist + focB + bridgeB);
      });

      const STOP_WORDS = new Set([
        "über", "unter", "nicht", "eine", "einen", "einem", "einer", "nach", "mehr", "wird", "sind", "auch", "oder",
        "dass", "sich", "beim", "ohne", "durch", "gegen", "aber", "noch", "schon", "diese", "dieser", "dieses",
        "with", "from", "that", "this", "your", "have", "about", "into", "their", "what", "when", "where", "article", "https", "http",
      ]);
      const extractKeywords = (txt) => {
        const out = new Set();
        for (const w of String(txt || "").toLowerCase().split(/[^a-z0-9äöüß]+/)) {
          if (w.length >= 4 && !STOP_WORDS.has(w)) out.add(w);
        }
        return out;
      };
      const anchorKeywords = (a) => {
        const parts = [a.title || "", a.cluster || "", a.author || ""];
        if (a.layout && a.layout.root) {
          for (const lf of bspCollectLeaves(a.layout.root)) {
            if (lf.text) parts.push(lf.text);
            if (lf.originAuthor) parts.push(lf.originAuthor);
            if (lf.originTitle) parts.push(lf.originTitle);
          }
        }
        return extractKeywords(parts.join(" "));
      };

      const shownBaseIds = new Set(cardTiles.map((ct) => ct.baseId));
      const absorbedIntoAnchors = new Set();
      for (const ct of cardTiles) {
        const b = DATA.cards.find((c) => c.id === ct.baseId);
        if (b && Array.isArray(b._absorbedIds)) {
          for (const aid of b._absorbedIds) absorbedIntoAnchors.add(aid);
        }
        if (b && Array.isArray(b.provenance)) {
          for (const pr of b.provenance) {
            if (pr && pr.sliceMode === "absorbed" && pr.originBaseId) absorbedIntoAnchors.add(pr.originBaseId);
          }
        }
      }
      const usedInterIds = new Set();

      // Ensure a card's own depthFloors / web-link items are materialized as real promotable DATA.cards entries
      const materializeDepthItem = (parentBase, item, depthKey, idx) => {
        if (!item) return null;
        if (item.id && DATA.cards.some((c) => c.id === item.id)) {
          return DATA.cards.find((c) => c.id === item.id);
        }
        const synId = item.id || `depth::${parentBase.id}::${depthKey}::${idx}`;
        const existing = DATA.cards.find((c) => c.id === synId);
        if (existing) return existing;
        const cid = item.cid || makeCid(`${synId}:${item.title || ""}`);
        const obj = {
          id: synId,
          cid,
          pool: item.pool || parentBase.pool || "offen",
          cluster: item.cluster || parentBase.cluster || sp.name,
          minutesAgo: typeof item.minutesAgo === "number" ? item.minutesAgo : 12,
          author: item.author || parentBase.author || "Tiefe",
          initials: item.initials || parentBase.initials || "TI",
          meta: item.badge || `${depthKey} · ${shortLabel(parentBase.cluster || parentBase.author || "", 16)}`,
          source: item.badge || `Tiefe · ${shortLabel(parentBase.title || "", 18)}`,
          color: item.color || parentBase.color || sp.color,
          visibility: item.visibility || parentBase.visibility || "public",
          title: item.title || parentBase.title || "Vertiefung",
          body: item.body || "",
          artifact: item.artifact || "",
          blocks: Array.isArray(item.blocks) ? item.blocks : null,
          tags: Array.isArray(item.tags) && item.tags.length ? item.tags : [...(parentBase.tags || [])],
          archiveUrl: item.archiveUrl || null,
          outgoingLinks: Array.isArray(item.outgoingLinks) ? item.outgoingLinks : null,
          isWebLinkStub: !!item.isWebLinkStub,
          isDepthChildOf: parentBase.id,
          calmFriendly: true,
          depthFloors: item.depthFloors || {},
        };
        DATA.cards.push(obj);
        return obj;
      };

      // Collect card-specific personal depth queue for any anchor tile (provenance -> replies -> own depthFloors -> outgoing links!)
      const collectOwnDepthForAnchor = (anchorTile) => {
        const base = DATA.cards.find((c) => c.id === anchorTile.baseId) || anchorTile;
        if (!base) return [];
        const own = [];
        const seenOwn = new Set();
        const pushOwn = (cardObj, labelTag) => {
          if (!cardObj || !cardObj.id || seenOwn.has(cardObj.id)) return;
          if (shownBaseIds.has(cardObj.id) || usedInterIds.has(cardObj.id) || absorbedIntoAnchors.has(cardObj.id)) return;
          if (dismissedSet.has(cardObj.id)) return;
          seenOwn.add(cardObj.id);
          own.push({ base: cardObj, labelTag });
        };

        // 1. Forked original & provenance sources & BSP embedded origin cards
        if (base.forkedFrom && base.forkedFrom.baseId) {
          const orig = DATA.cards.find((c) => c.id === base.forkedFrom.baseId);
          if (orig) pushOwn(orig, "Original");
        }
        if (Array.isArray(base.provenance)) {
          for (const p of base.provenance) {
            if (p && p.originBaseId) {
              const orig = DATA.cards.find((c) => c.id === p.originBaseId);
              if (orig) pushOwn(orig, "Quelle");
            }
          }
        }
        if (base.layout && base.layout.root) {
          for (const lf of bspCollectLeaves(base.layout.root)) {
            if (lf.originBaseId) {
              const orig = DATA.cards.find((c) => c.id === lf.originBaseId);
              if (orig) {
                pushOwn(orig, "Quelle");
                // Also pull depth of that referenced origin card when zooming into a quote/remix BSP card!
                const origDf = orig.depthFloors && Array.isArray(orig.depthFloors["-1"]) ? orig.depthFloors["-1"] : [];
                origDf.forEach((it, idx) => pushOwn(materializeDepthItem(orig, it, "-1", idx), "Tiefe"));
              }
            }
          }
        }

        // 2. Direct replies / curator reactions anchored specifically to this card
        for (const r of DATA.cards) {
          if (r && r.replyTo && r.replyTo.baseId === base.id) {
            pushOwn(r, "Reaktion");
          }
        }

        // 3. Card's own authored / live-distilled depthFloors (-1 at 2x, plus -2 at 4x)
        const df = base.depthFloors && typeof base.depthFloors === "object" ? base.depthFloors : {};
        const floorKeys = dilLevel >= 2 ? ["-1", "-2"] : ["-1"];
        for (const fk of floorKeys) {
          if (Array.isArray(df[fk])) {
            df[fk].forEach((it, idx) => pushOwn(materializeDepthItem(base, it, fk, idx), it.badge || `Ebene ${fk}`));
          }
        }

        // 4. Live web/RSS card outgoing links (when not yet materialized into depthFloors)
        if (Array.isArray(base.outgoingLinks) && base.outgoingLinks.length) {
          const refs = base.outgoingLinks.filter((l) => l && l.url && /^https?:\/\//i.test(l.url));
          refs.slice(0, 3).forEach((rl, idx) => {
            if (idx === 0 && refs.length > 1 && !rl.isReferencedLink) return;
            let dom = "web";
            try { dom = new URL(rl.url).hostname.replace(/^www\./, ""); } catch {}
            const item = {
              id: `depthlink::${base.id}::${idx}`,
              badge: rl.isReferencedLink ? `Verlinkt · ${dom}` : `Quelle · ${dom}`,
              author: dom,
              initials: dom.slice(0, 2).toUpperCase(),
              title: rl.label || (rl.isReferencedLink ? dom : `Volltext & Kontext: ${shortLabel(base.title || dom, 52)}`),
              body: rl.isReferencedLink
                ? `Verlinkte Referenz direkt aus „${shortLabel(base.title || "", 46)}“.`
                : `Direkte Web-Quelle zu „${shortLabel(base.title || "", 46)}“ — weitere Links werden live aus dem Artikel geladen.`,
              artifact: `${dom} · Referenz`,
              tags: [...(base.tags || [])],
              isWebLinkStub: true,
              outgoingLinks: [rl],
            };
            pushOwn(materializeDepthItem(base, item, "link", idx), item.badge);
          });
        }
        return own;
      };

      const poolExtra = DATA.cards.filter((c) => {
        if (!c || shownBaseIds.has(c.id) || absorbedIntoAnchors.has(c.id)) return false;
        if (c.isDepthChildOf) return false; // Depth children belong strictly to their own parent anchor!
        if (dismissedSet.has(c.id)) return false;
        if (isCardFromMutedFeed(c)) return false;
        if (state.hideDemoCards && isBuiltInDemoCard(c)) return false;
        return true;
      });

      const interstitialTiles = [];
      const maxInterstitial = dilLevel === 1 ? 8 : 18;

      for (const slot of candidateSlots) {
        if (interstitialTiles.length >= maxInterstitial) break;
        if (dilUsed.has(`${slot.gx},${slot.gy}`)) continue;

        // Prioritize the focal card's OWN personal depth items before any bridge search!
        const orderedAnchors = [...slot.anchors].sort((a, b) => (b.isDilationFocus ? 1 : 0) - (a.isDilationFocus ? 1 : 0));
        let chosen = null;
        for (const a of orderedAnchors) {
          const ownList = collectOwnDepthForAnchor(a);
          if (ownList.length) {
            const pick = ownList[0];
            chosen = { base: pick.base, ev: scoreBaseCard(pick.base, sp, true), labelTag: pick.labelTag };
            break;
          }
        }

        // Strict contextual bridge fallback: ONLY pull cards that genuinely share tags, cluster, author, or title keywords!
        if (!chosen) {
          const neighborTags = new Set();
          const neighborClusters = new Set();
          const neighborAuthors = new Set();
          const neighborWords = new Set();
          for (const a of orderedAnchors) {
            if (a.cluster) neighborClusters.add(String(a.cluster).toLowerCase());
            if (a.author) neighborAuthors.add(String(cleanCardSourceName(a.author)).toLowerCase());
            for (const tg of a.tags || []) {
              const tgl = String(tg).toLowerCase();
              if (!["rss", "web", "feed", "news", "offen"].includes(tgl)) neighborTags.add(tgl);
            }
            for (const kw of anchorKeywords(a)) neighborWords.add(kw);
          }

          let bestCard = null;
          let bestAffinity = 0;
          for (const c of poolExtra) {
            if (usedInterIds.has(c.id)) continue;
            let aff = 0;
            const cTags = (c.tags || []).map((t) => String(t).toLowerCase());
            for (const tg of cTags) {
              if (neighborTags.has(tg)) aff += 3.5;
            }
            if (c.cluster && neighborClusters.has(String(c.cluster).toLowerCase())) aff += 3.0;
            if (c.author && neighborAuthors.has(String(cleanCardSourceName(c.author)).toLowerCase())) aff += 2.4;
            const cWords = extractKeywords(`${c.title || ""} ${c.body || ""}`);
            let wordHits = 0;
            for (const w of cWords) {
              if (neighborWords.has(w)) wordHits++;
            }
            aff += Math.min(wordHits, 3) * 2.2;
            if (aff < 2.2) continue; // Strict relevance gate — zero unrelated leftovers!
            const ev = scoreBaseCard(c, sp, true);
            const total = aff + (ev.score || 0) * 0.35;
            if (total > bestAffinity) {
              bestAffinity = total;
              bestCard = { base: c, ev, labelTag: c.cluster || c.source || "Verwandt" };
            }
          }
          if (bestCard) chosen = bestCard;
        }
        if (!chosen) continue;

        const { base, ev, labelTag } = chosen;
        usedInterIds.add(base.id);
        dilUsed.add(`${slot.gx},${slot.gy}`);
        const dist = cardSocialDistance(base, sp, ev.score, interMap);
        interstitialTiles.push({
          uid: `dil::${dilLevel}::${base.id}`,
          cid: base.cid || makeCid(base.id + base.title),
          gx: slot.gx,
          gy: slot.gy,
          spanX: 1,
          spanY: 1,
          spatialNeighbors: null,
          isManualPlaced: false,
          isInterstitial: true,
          dilationDepth: dilLevel,
          foldAxis: slot.foldAxis,
          bridgeFrom: orderedAnchors.slice(0, 2).map((a) => shortLabel(a.title || a.author || "", 24)),
          cluster: base.cluster || base.pool,
          baseId: base.id,
          color: base.color,
          author: base.author,
          initials: base.initials,
          minutesAgo: typeof base.minutesAgo === "number" ? base.minutesAgo : null,
          meta: base.meta,
          badge: `${stride}× · ${shortLabel(labelTag || base.cluster || "Tiefe", 20)}`,
          badgeCls: "deep",
          title: base.title,
          body: base.body,
          artifact: base.artifact,
          format: base.format || null,
          aspectRatio: base.aspectRatio || (base.layout && base.layout.aspectRatio) || null,
          blocks: base.blocks || null,
          layout: base.layout || null,
          isUserLocal: !!base.isUserLocal,
          isRssItem: !!base.isRssItem,
          isWebDistilled: !!base.isWebDistilled,
          isWebLinkStub: !!base.isWebLinkStub,
          outgoingLinks: base.outgoingLinks || null,
          isArchiveHarvest: !!base.isArchiveHarvest,
          isCompositeCard: !!base.isCompositeCard,
          feedVector: base.feedVector || null,
          socialDegree: cardSocialMeta(base).degree,
          socialVia: cardSocialMeta(base).via,
          ramMatchCount: Number(ev.ramMatchCount || 0),
          ramTotalPins: Number(ev.ramTotalPins || 0),
          archiveIdentifier: base.archiveIdentifier || null,
          archiveUrl: base.archiveUrl || null,
          tags: base.tags,
          score: ev.score,
          substance: ev.substance || computeCardSubstance(base),
          isCollage: !!base.isCollage,
          isForgeDoc: !!base.isForgeDoc,
          forgeDocId: base.forgeDocId || null,
          galleryFrameCount: Number(base.galleryFrameCount || 0),
          galleryPreviewItems: Array.isArray(base.galleryPreviewItems) ? base.galleryPreviewItems : null,
          forkedFrom: base.forkedFrom || null,
          replyTo: base.replyTo || null,
          cardStyle: base.cardStyle || null,
          stripStyleForPublic: !!base.stripStyleForPublic,
          visibility: base.visibility || (base.pool === "freunde" ? "e2ee" : "public"),
          channel: base.channel || "",
          socialDistance: typeof dist === "number" ? dist : 65,
          isRadiusEdge: false,
          provenance: base.provenance || null,
          isMuted: false,
          isHorizon: false,
          isDeep: true,
          e2eeOverlay: !!(base.visibility === "e2ee" && (base.isCollage || base.isUserLocal)),
        });
      }

      return [...dilatedAnchors, ...interstitialTiles, ...dilatedGaps];
    }

    // ==================== V34 1x GROUND-NEWS STORY ISLANDS + 2-CARD SUB-LAYER RETURN DUEL ====================
    let surfaceCards = [...cardTiles];

    // 1. If user returned from 2x/4x on a new sub-layer card, keep Entry Anchor + New Card paired as a 1/2 Duel Stack!
    if (state.sublayerDuel && state.sublayerDuel.entryBaseId && state.sublayerDuel.newBaseId) {
      const entryTile = surfaceCards.find((c) => c.baseId === state.sublayerDuel.entryBaseId);
      const newTile = surfaceCards.find((c) => c.baseId === state.sublayerDuel.newBaseId);
      if (entryTile && newTile && entryTile.baseId !== newTile.baseId && state.editingTileId !== entryTile.baseId && state.editingTileId !== newTile.baseId) {
        // Place duel stack cleanly on the entry anchor's slot, with new card at index 0 (1/2) & entry card at index 1 (2/2)
        const duelSeed = [
          { ...newTile, gx: entryTile.gx, gy: entryTile.gy },
          entryTile,
        ];
        const duelTile = buildIslandTileFromGroup(duelSeed, state.sublayerDuel.key, "duel", 0);
        surfaceCards = surfaceCards
          .filter((c) => c.baseId !== entryTile.baseId && c.baseId !== newTile.baseId)
          .concat(duelTile ? [duelTile] : []);
      }
    }

    // 2. Ground-News Story & Cluster Mini-Stacks directly on 1x (never touches own BSP, pinned, manual, flipped, or duel cards!)
    if (!isWeitwinkel && surfaceCards.length >= 9) {
      const isStackableForeign = (ct) =>
        !ct.isUserLocal &&
        !ct.isForgeDoc &&
        !ct.isManualPlaced &&
        !pinnedIds.has(ct.baseId) &&
        !ct.islandKey &&
        state.flippedCardId !== ct.baseId &&
        (!state.unfoldedCard || state.unfoldedCard.baseId !== ct.baseId);

      const STORY_STOP = new Set([
        "über", "unter", "nicht", "eine", "einen", "einem", "einer", "nach", "mehr", "wird", "sind", "auch", "oder",
        "dass", "sich", "beim", "ohne", "durch", "gegen", "aber", "noch", "schon", "diese", "dieser", "dieses",
        "warum", "heute", "immer", "wieder", "macht", "neue", "neuen", "neuer", "neues",
        "with", "from", "that", "this", "your", "have", "about", "into", "their", "what", "when", "where", "there",
      ]);
      const storyWords = (title) => {
        const out = new Set();
        for (const w of String(title || "").toLowerCase().split(/[^a-z0-9äöüß]+/)) {
          if (w.length >= 5 && !STORY_STOP.has(w)) out.add(w);
        }
        return out;
      };

      const consumed = new Set();
      const outCards = [];
      const eligible = surfaceCards.filter(isStackableForeign);
      const wordCache = new Map(eligible.map((c) => [c.baseId, storyWords(c.title)]));

      // Pass A: Exact Ground-News same-story overlap (2+ shared 5+ char words for live RSS/Web news,
      // or 3+ shared words for curated evergreen essays so distinct domain posts stay separate on 1x!)
      const storyGroups = [];
      for (const lead of eligible) {
        if (consumed.has(lead.baseId)) continue;
        const lw = wordCache.get(lead.baseId);
        if (!lw || lw.size < 2) continue;
        const leadIsLive = !!(lead.isRssItem || lead.isWebDistilled);
        const grp = [lead];
        for (const other of eligible) {
          if (other.baseId === lead.baseId || consumed.has(other.baseId)) continue;
          const ow = wordCache.get(other.baseId);
          if (!ow) continue;
          let hits = 0;
          for (const w of lw) if (ow.has(w)) hits++;
          const need = leadIsLive && (other.isRssItem || other.isWebDistilled) ? 2 : 3;
          if (hits >= need) grp.push(other);
        }
        if (grp.length >= 2) {
          grp.forEach((c) => consumed.add(c.baseId));
          storyGroups.push({ key: `story::${sp.id}::${lead.baseId}`, grp });
        }
      }

      // Pass B: Live RSS/Web feed bursts (3+ live items from the same outlet/feed like tagesschau.de or HN)
      // fold cleanly into Ground-News mini-stacks on 1x (never collapsing distinct curated Space essays!)
      const remainingElig = eligible.filter((c) => !consumed.has(c.baseId) && (c.isRssItem || c.isWebDistilled));
      const byCluster = new Map();
      for (const c of remainingElig) {
        const ck = String(c.cluster || c.author || "").trim().toLowerCase();
        if (!ck || ck === String(sp.name || "").trim().toLowerCase()) continue;
        if (!byCluster.has(ck)) byCluster.set(ck, []);
        byCluster.get(ck).push(c);
      }
      let projectedCount = surfaceCards.length - storyGroups.reduce((s, g) => s + (g.grp.length - 1), 0);
      for (const [ck, list] of byCluster.entries()) {
        if (list.length < 3) continue;
        const maxFold = Math.min(4, list.length);
        if (projectedCount - (maxFold - 1) < 7) continue;
        const grp = list.slice(0, maxFold);
        grp.forEach((c) => consumed.add(c.baseId));
        storyGroups.push({ key: `cluster::${sp.id}::${ck}`, grp, extra: Math.max(0, list.length - maxFold) });
        projectedCount -= (grp.length - 1);
      }

      const groupByLead = new Map(storyGroups.map((g) => [g.grp[0].baseId, g]));
      for (const ct of surfaceCards) {
        if (consumed.has(ct.baseId)) {
          const g = groupByLead.get(ct.baseId);
          if (g) {
            const cap = g.grp.slice(0, 5);
            const extra = (g.extra || 0) + Math.max(0, g.grp.length - 5);
            const built = buildIslandTileFromGroup(cap, g.key, "story", extra);
            if (built) outCards.push(built);
          }
          continue;
        }
        outCards.push(ct);
      }
      surfaceCards = outCards;
    }

    return [...surfaceCards, ...toothGapTiles];
  }

  function extractKeyPassage(card, explicitBlockIdx = null) {
    const blocks = Array.isArray(card && card.blocks) ? card.blocks : [];
    const textFromBlock = (b) => {
      if (!b) return "";
      if (b.type === "quote") return b.text || "";
      if (b.type === "formula") return b.tex || b.note || "";
      if (b.type === "audio") return `${b.label || "Audio"} (${ENG.fmtTime(b.startSec)}–${ENG.fmtTime(b.endSec)})`;
      if (b.type === "code") return (b.code || "").split("\n")[0];
      if (b.type === "image") return b.caption || card.title || "";
      return String(b.text || "").replace(/[*`>]/g, "").trim();
    };
    if (explicitBlockIdx !== null && blocks[explicitBlockIdx]) {
      return { passage: shortLabel(textFromBlock(blocks[explicitBlockIdx]) || card.body || card.title, 150), blockIndex: explicitBlockIdx };
    }
    const qIdx = blocks.findIndex((b) => b.type === "quote" && (b.text || "").trim());
    if (qIdx >= 0) return { passage: shortLabel(textFromBlock(blocks[qIdx]), 150), blockIndex: qIdx };
    const fIdx = blocks.findIndex((b) => b.type === "formula");
    if (fIdx >= 0) return { passage: shortLabel(textFromBlock(blocks[fIdx]), 150), blockIndex: fIdx };
    const aIdx = blocks.findIndex((b) => b.type === "audio");
    if (aIdx >= 0) return { passage: shortLabel(textFromBlock(blocks[aIdx]), 150), blockIndex: aIdx };
    if (blocks.length) return { passage: shortLabel(textFromBlock(blocks[0]) || card.body || card.title, 150), blockIndex: 0 };
    return { passage: shortLabel(card.body || card.title || "", 150), blockIndex: 0 };
  }

  async function createPassageReplyPost({ anchorCard, passage, blockIndex = 0, title, text, visibility = "local", targetCoord = null }) {
    const sp = activeSpace();
    const base = DATA.cards.find((c) => c.id === (anchorCard.baseId || anchorCard.id)) || anchorCard;
    const origVis = base.visibility || (base.pool === "freunde" ? "e2ee" : "public");
    const origCid = base.cid || makeCid(base.id + base.title);
    const prov = [
      {
        originBaseId: base.id,
        originCid: origCid,
        originAuthor: base.author,
        originCluster: base.cluster,
        originColor: base.color,
        originTitle: base.title,
        originVisibility: origVis,
        sliceMode: "quote",
        sliceText: `Passage: „${shortLabel(passage, 90)}“`,
      },
    ];
    const guard = ENG.checkPublicAllowed(prov, DATA.cards);
    const vis = visibility === "public" && !guard.allowed ? "e2ee" : visibility;
    const replyBody = String(text || "").trim();
    if (!replyBody) {
      toast("Schreib erst kurz deinen Antwort-Gedanken!");
      return null;
    }
    const replyId = `reply-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`;
    const replyTitle = (title || "").trim() || `Zu ${shortLabel(base.author, 18)}: ${shortLabel(replyBody, 42)}`;
    const cid = makeCid(replyId + replyTitle + replyBody + origCid);
    const card = {
      id: replyId,
      cid,
      pool: base.pool || (sp.sources && sp.sources[0]) || "werkstatt",
      cluster: base.cluster || sp.name,
      minutesAgo: 0,
      author: `Du · ${ENG.visibilityShort(vis)}`,
      initials: "DU",
      meta: `Antwort-Post · ${ENG.visibilityShort(vis)}`,
      source: `Antwort · ${ENG.visibilityShort(vis)}`,
      color: base.color || sp.color,
      isUserLocal: true,
      isCollage: true,
      visibility: vis,
      provenance: prov,
      replyTo: {
        baseId: base.id,
        cid: origCid,
        author: base.author,
        title: base.title,
        passage: shortLabel(passage, 150),
        blockIndex,
      },
      title: replyTitle,
      body: replyBody,
      blocks: [
        { type: "quote", text: shortLabel(passage, 150), cite: `${base.author} · ${shortLabel(base.title, 36)}` },
        { type: "text", text: replyBody },
      ],
      artifact: `${cid} · Antwort auf ${shortLabel(base.author, 16)}`,
      tags: [...(base.tags || [])].slice(0, 4),
      calmFriendly: true,
      depthFloors: {},
    };

    DATA.cards.unshift(card);
    await ENG.saveLocalCard(card);

    // Pin the new reply post right into the clicked Zahnlücke (or an adjacent free slot next to the parent card)!
    let slot = targetCoord;
    if (!slot) {
      const parentTile = state.currentTiles.find((t) => t.baseId === base.id);
      const occReal = new Set(state.currentTiles.filter((t) => !t.isToothGap).map((t) => `${t.gx},${t.gy}`));
      if (parentTile) {
        const adj = [[1, 0], [0, 1], [-1, 0], [0, -1]]
          .map(([dx, dy]) => ({ gx: parentTile.gx + dx, gy: parentTile.gy + dy }))
          .find((p) => !(p.gx === 0 && p.gy === 0) && !occReal.has(`${p.gx},${p.gy}`));
        if (adj) slot = adj;
      }
    }
    if (slot) {
      applyLabyrinthMove(sp, card.id, slot.gx, slot.gy, null, null);
    }
    return card;
  }

  function openPassageReplyInForge(anchorCard, passage, blockIndex = 0) {
    const base = DATA.cards.find((c) => c.id === (anchorCard.baseId || anchorCard.id)) || anchorCard;
    const origVis = base.visibility || (base.pool === "freunde" ? "e2ee" : "public");
    const origCid = base.cid || makeCid(base.id + base.title);
    const nd = {
      id: `forge-reply-${Date.now().toString(36)}`,
      title: `Antwort an ${shortLabel(base.author, 20)}`,
      subtitle: `Zur Passage in „${shortLabel(base.title, 44)}“`,
      tags: [...(base.tags || [])].slice(0, 4),
      visibility: "local",
      style: { ...BASE_CLEAN_STYLE, accent: base.color || "#368470" },
      seeding: true,
      seedCount: 1,
      bricks: [
        {
          type: "quote",
          text: shortLabel(passage, 180),
          originBaseId: base.id,
          originAuthor: base.author,
          originCid: origCid,
          originColor: base.color || "#368470",
          note: `Passage (Block #${blockIndex + 1})`,
        },
        { type: "text", heading: "", text: "" },
      ],
      citations: [
        {
          baseId: base.id,
          cid: origCid,
          author: base.author,
          title: base.title,
          cluster: base.cluster || "Original",
          color: base.color || "#368470",
          url: base.archiveUrl || "",
          note: `Beantwortete Passage (Block #${blockIndex + 1})`,
          visibility: origVis,
        },
      ],
      updatedAt: Date.now(),
    };
    state.forgeDocs.unshift(nd);
    state.activeForgeId = nd.id;
    state.forgeCadOpen = false;
    state.openBlockCadIdx = null;
    state.activeToothGapKey = null;
    persistActiveForgeDoc();
    closeCardModal();
    setGalleryDrawerOpen(true);
    toast(`Antwort-Post zur Passage von „${shortLabel(base.author, 18)}“ in Forge geöffnet!`);
  }

  // ==================== FRACTAL CLUSTER SPAWNER (INCLUDING COLLAGE PROVENANCE UNFOLD!) ====================
  function buildFocusedClusterTiles(anchor, depthZ, sp) {
    const base = DATA.cards.find((c) => c.id === anchor.baseId) || DATA.cards[0];
    const depthN = Math.abs(depthZ);
    const items = [];
    const seenTitles = new Set();

    const pushItem = (obj) => {
      if (!obj || seenTitles.has(obj.title)) return;
      seenTitles.add(obj.title);
      items.push(obj);
    };

    // SPECIAL CASE: Zooming INTO a Collage Post unfolds its full Cryptographic Provenance Graph on the 2D Grid!
    const provList = anchor.provenance && anchor.provenance.length ? anchor.provenance : null;
    if (provList) {
      const isPrivate = anchor.visibility === "e2ee";
      // Center (0, 0): Collage Provenance Hub
      pushItem({
        baseId: anchor.baseId,
        cid: anchor.cid || makeCid(anchor.title),
        cluster: anchor.cluster,
        color: anchor.color,
        author: anchor.author,
        initials: anchor.initials,
        meta: `${anchor.cid || makeCid(anchor.title)} · ${isPrivate ? "E2EE Privat" : "Öffentlich signiert"}`,
        badge: `Provenienz · ${provList.length} Quellen`,
        badgeCls: isPrivate ? "e2ee" : "deep",
        title: anchor.title,
        body: anchor.body,
        artifact: isPrivate
          ? "Einbahnstraße: Privat im Wohnzimmer (0 Backlinks an Fremde)"
          : "Signierter Collage-DAG · Alle Quellen verifiziert",
        tags: anchor.tags || [],
        isDeep: true,
        isAnchorTile: true,
        isCollage: false,
        e2eeOverlay: isPrivate,
        isHorizon: false,
        isMuted: false,
      });

      // Immediately surrounding (0, 0): EVERY cited Original Source Card with exact clipped slice highlighted!
      provList.forEach((p, idx) => {
        const srcCard = DATA.cards.find((c) => c.id === p.originBaseId);
        pushItem({
          baseId: p.originBaseId,
          cid: p.originCid,
          cluster: p.originCluster || (srcCard && srcCard.cluster) || anchor.cluster,
          color: p.originColor || (srcCard && srcCard.color) || "#3d6b7d",
          author: p.originAuthor || (srcCard && srcCard.author) || "Originalquelle",
          initials: srcCard ? srcCard.initials : (p.originAuthor || "QU").slice(0, 2).toUpperCase(),
          meta: `Originalquelle · ${p.originCid}`,
          badge: `Quelle ${idx + 1}/${provList.length}`,
          badgeCls: "deep",
          title: p.originTitle || (srcCard && srcCard.title) || "Original-Karte",
          body: srcCard ? srcCard.body : `Verifizierte Herkunft (${p.originCid}) — weiter reinzoomen für Rohdaten & Unter-Cluster.`,
          artifact: srcCard ? srcCard.artifact : `${p.originAuthor} · ${p.originCid}`,
          quotedSlice: p.sliceText,
          tags: srcCard ? srcCard.tags : anchor.tags || [],
          isDeep: true,
          isProvSource: true,
          e2eeOverlay: false,
          isHorizon: false,
          isMuted: false,
        });
      });

      // E2EE circle note anchored directly on this Collage
      pushItem({
        baseId: anchor.baseId,
        cluster: anchor.cluster,
        color: "#368470",
        author: "Wohnzimmer (E2EE)",
        initials: "E2",
        meta: "Gespräch zur Collage",
        badge: "E2EE · Dein Kreis",
        badgeCls: "e2ee",
        title: `Freundes-Notizen zu „${shortLabel(anchor.title, 34)}“`,
        body: "Kommentare und weitere Schnipsel-Vorschläge aus deinem Kreis — kryptografisch isoliert von öffentlichen Quellen.",
        artifact: "AES-256-GCM · Safety by Cryptography",
        tags: [...new Set([...(anchor.tags || []).slice(0, 2), "freunde"])],
        isDeep: true,
        e2eeOverlay: true,
        isHorizon: false,
        isMuted: false,
      });

      // Outside the Collage's real provenance sources, apply the same honest spatial thinning (Zahnlücken + distant bridges!)
      const provIds = new Set(provList.map((p) => p.originBaseId));
      const anchorTags = new Set(anchor.tags || []);
      const depthLevel = Math.abs(depthZ);
      const bridges = DATA.cards
        .filter((c) => c.id !== anchor.baseId && !provIds.has(c.id) && cardMatchesSocialRadius(c, sp))
        .map((c) => {
          const shared = (c.tags || []).filter((t) => anchorTags.has(t)).length;
          return { c, shared, rank: shared * 1.4 + scoreBaseCard(c, sp, false).score };
        })
        .sort((a, b) => b.rank - a.rank);

      const spiral = spiralCoords(40);
      const usedC = new Set();
      let cursor = 0;
      const takeSlot = (skip = 0) => {
        cursor += skip;
        while (cursor < spiral.length && usedC.has(`${spiral[cursor].gx},${spiral[cursor].gy}`)) cursor++;
        const s = spiral[cursor] || { gx: cursor, gy: 0 };
        cursor++;
        usedC.add(`${s.gx},${s.gy}`);
        return s;
      };

      const outTiles = items.map((it, idx) => {
        const s = takeSlot(0);
        return {
          ...it,
          uid: `prov::${depthZ}::${idx}::${it.baseId}`,
          cid: it.cid || makeCid(it.baseId + it.title),
          gx: s.gx,
          gy: s.gy,
        };
      });

      const gapCount = clamp(1 + Math.max(0, depthLevel - 1) + Math.max(0, 3 - provList.length), 1, 5);
      const pInfo = extractKeyPassage(anchor);
      for (let g = 0; g < gapCount; g++) {
        const s = takeSlot(g > 0 && depthLevel >= 3 ? 1 : 0);
        outTiles.push({
          uid: `provgap::${depthZ}::${s.gx},${s.gy}`,
          cid: `provgap:${depthZ}:${s.gx},${s.gy}`,
          gx: s.gx,
          gy: s.gy,
          gapKey: `${s.gx},${s.gy}`,
          isToothGap: true,
          isClearing: false,
          isDeep: true,
          cluster: cleanCardSourceName(anchor.cluster || anchor.author || ""),
          baseId: `provgap::${depthZ}::${s.gx},${s.gy}`,
          color: anchor.color,
          title: `Notiz zu ${cleanCardSourceName(anchor.cluster || anchor.author || "")}`,
          tags: [...(anchor.tags || [])],
          anchorCard: anchor,
          passage: pInfo.passage,
          blockIndex: pInfo.blockIndex,
        });
      }

      const nearBridges = bridges.filter((b) => b.shared > 0).slice(0, 3);
      const farBridges = bridges.filter((b) => b.shared === 0).slice(0, Math.min(4, 2 + depthLevel));
      nearBridges.forEach(({ c }, idx) => {
        const s = takeSlot(idx === 0 ? 1 : 0);
        outTiles.push({
          baseId: c.id,
          uid: `prov::${depthZ}::n${idx}::${c.id}`,
          cid: c.cid || makeCid(c.id + c.title),
          gx: s.gx,
          gy: s.gy,
          cluster: c.cluster,
          color: c.color,
          author: c.author,
          initials: c.initials,
          meta: `Verwandt · ${c.cluster}`,
          badge: `Nachbar · ${c.cluster}`,
          badgeCls: "",
          title: c.title,
          body: c.body,
          artifact: c.artifact,
          tags: c.tags,
          isDeep: true,
          e2eeOverlay: false,
          isHorizon: true,
          isMuted: false,
        });
      });
      farBridges.forEach(({ c }, idx) => {
        const s = takeSlot(idx === 0 ? 2 : 1);
        const nativeSp = findNativeSpaceForCard(c, sp);
        outTiles.push({
          baseId: c.id,
          uid: `prov::${depthZ}::f${idx}::${c.id}`,
          cid: c.cid || makeCid(c.id + c.title),
          gx: s.gx,
          gy: s.gy,
          cluster: c.cluster,
          color: c.color,
          author: c.author,
          initials: c.initials,
          meta: `Weiter draußen · ${nativeSp.name}`,
          badge: `Fern · ${c.cluster}`,
          badgeCls: "",
          title: c.title,
          body: c.body,
          artifact: c.artifact,
          tags: c.tags,
          isDeep: true,
          e2eeOverlay: false,
          isHorizon: true,
          isDistantDrift: true,
          isMuted: false,
        });
      });
      return outTiles;
    }

    // STANDARD CARD / DEEP TILE CLUSTER SPAWNER WITH HONEST SPATIAL THINNING ("ZAHNLÜCKEN & AUSFRANSEN"):
    // - Zero fake filler cards: only real curated depth items, real provenance/replies, and real unvisited cards!
    // - As direct matches thin out deeper down, more breathing Zahnlücken open near (0,0) and remaining real cards
    //   drift further outward into thematically more distant territory (still always discoverable & diveable!).
    const depthLevel = Math.abs(depthZ);
    const visitedInStack = new Set(
      (state.diveStack || [])
        .slice(0, -1)
        .map((d) => d.anchorTile && d.anchorTile.baseId)
        .filter(Boolean)
    );
    const anchorCardTile = {
      ...base,
      ...anchor,
      baseId: anchor.baseId,
      cid: anchor.cid || makeCid(anchor.title),
      cluster: anchor.cluster,
      color: anchor.color,
      author: anchor.author,
      initials: anchor.initials,
      meta: `Ebene ${depthZ} · In dieser Karte`,
      badge: anchor.badge || base.badge || "Einstieg",
      badgeCls: "deep",
      title: anchor.title,
      body: anchor.body,
      artifact: anchor.artifact || base.artifact || `${anchor.cluster} · Einstiegs-Anker`,
      blocks: anchor.blocks || base.blocks || null,
      archiveIdentifier: anchor.archiveIdentifier || base.archiveIdentifier || null,
      archiveUrl: anchor.archiveUrl || base.archiveUrl || null,
      tags: anchor.tags || base.tags,
      isDeep: true,
      isAnchorTile: true,
      e2eeOverlay: !!anchor.e2eeOverlay,
      isHorizon: false,
      isMuted: false,
    };

    const usedIds = new Set([anchor.baseId]);
    const coreItems = [];
    const nearItems = [];
    const farItems = [];
    const pushUnique = (arr, item) => {
      const k = `${item.baseId}::${item.title}`;
      if (usedIds.has(k)) return;
      usedIds.add(k);
      arr.push(item);
    };

    // 1. Real curated depth items (or live-hydrated archive.org tracks/files) for THIS exact depth
    const curatedAtZ = base.depthFloors && base.depthFloors[String(depthZ)];
    if (curatedAtZ && curatedAtZ.length) {
      for (const item of curatedAtZ) {
        pushUnique(coreItems, {
          baseId: base.id,
          cluster: anchor.cluster,
          color: anchor.color,
          author: item.author,
          initials: item.initials,
          meta: `${anchor.cluster} · Detail`,
          badge: item.badge,
          badgeCls: item.e2eeOverlay ? "e2ee" : "deep",
          title: item.title,
          body: item.body,
          artifact: item.artifact,
          blocks: item.blocks || null,
          archiveUrl: item.archiveUrl || null,
          tags: item.tags || anchor.tags || base.tags,
          isDeep: true,
          e2eeOverlay: !!item.e2eeOverlay,
          isHorizon: false,
          isMuted: false,
        });
      }
    }

    // 2. Real next-floor primary source if explicitly authored on this card (never faked!)
    const nextFloorCurated = base.depthFloors && base.depthFloors[String(depthZ - 1)];
    if (nextFloorCurated && nextFloorCurated.length) {
      const nxt = nextFloorCurated[0];
      pushUnique(coreItems, {
        baseId: base.id,
        cluster: anchor.cluster,
        color: anchor.color,
        author: nxt.author,
        initials: nxt.initials,
        meta: `${anchor.cluster} · Primärquelle`,
        badge: "Quelle",
        badgeCls: "deep",
        title: nxt.title,
        body: nxt.body,
        artifact: nxt.artifact,
        tags: nxt.tags || base.tags,
        isDeep: true,
        e2eeOverlay: !!nxt.e2eeOverlay,
        isHorizon: false,
        isMuted: false,
      });
    }

    // 3. Classify all real unvisited cards in DATA.cards by true semantic proximity to anchor (strictly respecting Social Radius!)
    const anchorTags = new Set(anchor.tags || base.tags || []);
    const deepTw = flattenedTags(sp);
    const seedSalt = String(anchor.baseId || anchor.title || "").length + depthLevel * 7;
    const candidates = DATA.cards
      .filter((c) => (!state.hideDemoCards || !isBuiltInDemoCard(c)) && !isCardFromMutedFeed(c) && c.id !== anchor.baseId && c.id !== base.id && !visitedInStack.has(c.id) && cardMatchesSocialRadius(c, sp, deepTw))
      .map((c, ci) => {
        const shared = (c.tags || []).filter((t) => anchorTags.has(t)).length;
        const sameCl = c.cluster === anchor.cluster;
        const isReplyToAnchor = !!(c.replyTo && c.replyTo.baseId === anchor.baseId);
        const ev = scoreBaseCard(c, sp, false);
        const jitter = (((ci + seedSalt) * 2654435761) >>> 0) / 4294967295 * 0.28;
        return { c, shared, sameCl, isReplyToAnchor, score: ev.score, jitter };
      });

    // Core tier: real replies, same-cluster cards (at shallow depth), or strong tag overlap (>= 2 shared tags)
    const coreCands = candidates
      .filter((x) => x.isReplyToAnchor || x.shared >= 2 || (x.sameCl && depthLevel <= 2))
      .sort((a, b) => (b.isReplyToAnchor ? 3 : 0) - (a.isReplyToAnchor ? 3 : 0) || (b.sameCl ? 1.5 : 0) - (a.sameCl ? 1.5 : 0) || b.shared - a.shared || b.score - a.score);
    // Deeper dives naturally exhaust direct core matches faster so spatial thinning becomes genuinely palpable!
    const coreCap = Math.max(0, 5 - Math.max(0, depthLevel - 1) * 2);
    for (const { c, sameCl, isReplyToAnchor } of coreCands) {
      if (coreItems.length >= coreCap && curatedAtZ && curatedAtZ.length) break;
      if (!curatedAtZ && coreItems.length >= coreCap) break;
      const d = depthLevel === 1 && sameCl && c.depthFloors && c.depthFloors["-1"] && c.depthFloors["-1"][0];
      pushUnique(coreItems, {
        baseId: c.id,
        cid: c.cid || makeCid(c.id + c.title),
        cluster: c.cluster,
        color: c.color,
        author: d ? d.author : c.author,
        initials: d ? d.initials : c.initials,
        meta: isReplyToAnchor ? "Direkte Antwort" : sameCl ? `${c.cluster} · nah` : `Überschneidung · ${c.cluster}`,
        badge: isReplyToAnchor ? "Antwort" : d ? d.badge : sameCl ? `${c.cluster}` : `Nah · ${c.cluster}`,
        badgeCls: d && d.e2eeOverlay ? "e2ee" : "deep",
        title: d ? d.title : c.title,
        body: d ? d.body : c.body,
        artifact: d ? d.artifact : c.artifact,
        tags: c.tags,
        isDeep: true,
        isCollage: !!c.isCollage && !d,
        provenance: !d ? c.provenance || null : null,
        visibility: c.visibility || "public",
        e2eeOverlay: !!(d && d.e2eeOverlay),
        isHorizon: false,
        isMuted: false,
      });
    }

    const pickedBaseIds = new Set([anchor.baseId, base.id, ...coreItems.map((x) => x.baseId)]);

    // Near tier: real cards sharing 1 tag (adjacent thematic bridge)
    const nearCands = candidates
      .filter((x) => !pickedBaseIds.has(x.c.id) && (x.shared === 1 || x.sameCl))
      .sort((a, b) => b.shared - a.shared || (b.score + b.jitter) - (a.score + a.jitter));
    const nearCap = Math.max(1, 4 - Math.max(0, depthLevel - 2));
    for (const { c } of nearCands.slice(0, nearCap)) {
      pickedBaseIds.add(c.id);
      const nativeSp = findNativeSpaceForCard(c, sp);
      const isCross = nativeSp.id !== sp.id;
      pushUnique(nearItems, {
        baseId: c.id,
        cid: c.cid || makeCid(c.id + c.title),
        cluster: c.cluster,
        color: c.color,
        author: c.author,
        initials: c.initials,
        meta: isCross ? `Brücke → ${nativeSp.name}` : `Verwandter Ast · ${c.cluster}`,
        badge: isCross ? `${nativeSp.name} · ${c.cluster}` : `Nachbar · ${c.cluster}`,
        badgeCls: "",
        title: c.title,
        body: c.body,
        artifact: c.artifact,
        tags: c.tags,
        isDeep: true,
        e2eeOverlay: false,
        isHorizon: true,
        isMuted: false,
      });
    }

    // Far tier: real cards thematically further away (0 shared tags / cross-topic horizon drift!)
    const farCands = candidates
      .filter((x) => !pickedBaseIds.has(x.c.id))
      .sort((a, b) => (b.score * 0.4 + b.jitter) - (a.score * 0.4 + a.jitter));
    const farCap = Math.min(5, 2 + depthLevel);
    for (const { c } of farCands.slice(0, farCap)) {
      const nativeSp = findNativeSpaceForCard(c, sp);
      pushUnique(farItems, {
        baseId: c.id,
        cid: c.cid || makeCid(c.id + c.title),
        cluster: c.cluster,
        color: c.color,
        author: c.author,
        initials: c.initials,
        meta: `Weiter draußen · ${nativeSp.name}`,
        badge: `Fern · ${c.cluster}`,
        badgeCls: "",
        title: c.title,
        body: c.body,
        artifact: c.artifact,
        tags: c.tags,
        isDeep: true,
        e2eeOverlay: false,
        isHorizon: true,
        isDistantDrift: true,
        isMuted: false,
      });
    }

    // Spatial Thinning Layout:
    // As direct core items thin out / depth increases, more Zahnlücken open right near (0,0),
    // pushing adjacent bridges into Ring 2 and distant horizon cards further outward into Ring 2–3!
    const sparseFactor = Math.max(0, 3 - coreItems.length) + Math.max(0, depthLevel - 1);
    const spiral = spiralCoords(48);
    const outTiles = [];
    const usedCoords = new Set(["0,0"]);
    let cursor = 1;
    const takeSlot = (skip = 0) => {
      cursor += skip;
      while (cursor < spiral.length && usedCoords.has(`${spiral[cursor].gx},${spiral[cursor].gy}`)) cursor++;
      const slot = spiral[cursor] || { gx: cursor, gy: 0 };
      cursor++;
      usedCoords.add(`${slot.gx},${slot.gy}`);
      return slot;
    };

    // (0, 0) Anchor card
    outTiles.push({
      ...anchorCardTile,
      uid: `deep::${depthZ}::0::${anchorCardTile.baseId}`,
      cid: anchorCardTile.cid || makeCid(anchorCardTile.baseId + anchorCardTile.title),
      gx: 0,
      gy: 0,
    });

    // Core items sit tightly around (0, 0)
    coreItems.forEach((it, idx) => {
      const slot = takeSlot(0);
      outTiles.push({
        ...it,
        uid: `deep::${depthZ}::c${idx}::${it.baseId}`,
        cid: it.cid || makeCid(it.baseId + it.title),
        gx: slot.gx,
        gy: slot.gy,
      });
    });

    // Interactive Zahnlücken open progressively as direct matches thin out!
    const gapCount = clamp(1 + sparseFactor, 1, 6);
    const pInfo = extractKeyPassage(anchorCardTile);
    for (let g = 0; g < gapCount; g++) {
      // Spread inner gaps around Ring 1 / inner Ring 2 so emptiness feels organic & spatial
      const slot = takeSlot(g > 0 && sparseFactor >= 3 ? 1 : 0);
      outTiles.push({
        uid: `deepgap::${depthZ}::${slot.gx},${slot.gy}`,
        cid: `deepgap:${depthZ}:${slot.gx},${slot.gy}`,
        gx: slot.gx,
        gy: slot.gy,
        gapKey: `${slot.gx},${slot.gy}`,
        isToothGap: true,
        isClearing: false,
        isDeep: true,
        cluster: cleanCardSourceName(anchorCardTile.cluster || anchorCardTile.author || ""),
        baseId: `deepgap::${depthZ}::${slot.gx},${slot.gy}`,
        color: anchorCardTile.color,
        title: `Notiz zu ${cleanCardSourceName(anchorCardTile.cluster || anchorCardTile.author || "")}`,
        tags: [...(anchorCardTile.tags || [])],
        anchorCard: anchorCardTile,
        passage: pInfo.passage,
        blockIndex: pInfo.blockIndex,
      });
    }

    // Near bridges sit outside the core + gaps (with subtle spacing when sparse)
    const nearSkip = sparseFactor >= 3 ? 1 : 0;
    nearItems.forEach((it, idx) => {
      const slot = takeSlot(idx === 0 && sparseFactor >= 2 ? 1 : nearSkip);
      outTiles.push({
        ...it,
        uid: `deep::${depthZ}::n${idx}::${it.baseId}`,
        cid: it.cid || makeCid(it.baseId + it.title),
        gx: slot.gx,
        gy: slot.gy,
      });
    });

    // Far horizon cards drift distinctly further outward into outer rings (separated by open space!)
    const farLeadGap = clamp(1 + Math.floor(sparseFactor / 2), 1, 4);
    farItems.forEach((it, idx) => {
      const slot = takeSlot(idx === 0 ? farLeadGap : 1 + (sparseFactor >= 4 ? 1 : 0));
      outTiles.push({
        ...it,
        uid: `deep::${depthZ}::f${idx}::${it.baseId}`,
        cid: it.cid || makeCid(it.baseId + it.title),
        gx: slot.gx,
        gy: slot.gy,
      });
    });

    return outTiles;
  }

  // ==================== KIESELSTEIN-SPUR, 0-CLICK GALERIE & LIVE ARCHIVE HARVESTING ====================
  function isCardSeen(tile) {
    if (!tile || tile.isClearing) return false;
    return !!(state.seenByCid[tile.cid] || Object.values(state.seenByCid).some((v) => v.baseId === tile.baseId));
  }

  function findAlreadySeenRepostSource(tile) {
    if (!tile || !tile.provenance || !tile.provenance.length || isCardSeen(tile)) return null;
    for (const p of tile.provenance) {
      if (state.seenByCid[p.originCid] || Object.values(state.seenByCid).some((v) => v.baseId === p.originBaseId)) {
        return p.originAuthor || p.originCluster || "bekannte Quelle";
      }
    }
    return null;
  }

  function recordVisit(tile) {
    if (!tile || tile.isClearing) return;
    const cid = tile.cid || makeCid((tile.baseId || tile.id) + tile.title);
    const sp = activeSpace();
    const crumbs = [sp.name, ...state.diveStack.map((d) => d.anchorTile.cluster)];
    const prev = state.seenByCid[cid];
    const entry = {
      cid,
      baseId: tile.baseId || tile.id,
      title: tile.title,
      author: tile.author,
      cluster: tile.cluster,
      color: tile.color || sp.color,
      spaceId: sp.id,
      seenAt: Date.now(),
      count: (prev ? prev.count : 0) + 1,
      path: crumbs.join(" › "),
      tags: [...(tile.tags || [])],
      archiveUrl: tile.archiveUrl || null,
    };
    state.seenByCid[cid] = entry;
    ENG.saveTrailEntry(entry);
    if (state.galleryDrawerOpen) renderGalleryDrawer();
  }

  function isCardSaved(tile) {
    if (!tile || tile.isClearing) return false;
    return !!state.savedByBaseId[tile.baseId || tile.id];
  }

  function toggleSaveGallery(tile) {
    if (!tile || tile.isClearing) return;
    const bid = tile.baseId || tile.id;
    if (state.savedByBaseId[bid]) {
      delete state.savedByBaseId[bid];
      ENG.deleteGalleryItem(bid);
      toast("Aus Galerie entfernt");
    } else {
      const sp = activeSpace();
      const albumExtract = buildFeedExtract(sp, tile);
      const rec = {
        baseId: bid,
        cid: tile.cid || makeCid(bid + tile.title),
        title: tile.title,
        author: tile.author,
        cluster: tile.cluster,
        color: tile.color || sp.color,
        spaceId: sp.id,
        savedAt: Date.now(),
        tags: [...(tile.tags || [])],
        artifact: tile.artifact || "",
        archiveUrl: tile.archiveUrl || null,
        feedExtract: albumExtract,
      };
      state.savedByBaseId[bid] = rec;
      ENG.saveGalleryItem(rec);
      toast(`Gemerkt inkl. Feed-Gewichten (Album): „${shortLabel(tile.title, 26)}“`);
    }
    updateGalleryBadge();
    renderGrid();
    if (state.galleryDrawerOpen) renderGalleryDrawer();
    if (state.drawerOpen) renderRecipeDrawer();
  }

  function activeForgeStagedCount() {
    if (!state.forgeDocs || !state.forgeDocs.length) return 0;
    const doc = state.forgeDocs.find((d) => d.id === state.activeForgeId) || state.forgeDocs[0];
    if (!doc || doc.publishedAt || doc.isStarter) return 0;
    const firstTxtIdx = (doc.bricks || []).findIndex((b) => b.type === "text");
    const stagedBricks = (doc.bricks || []).filter((b, i) => i !== firstTxtIdx).length;
    return Math.max(stagedBricks, (doc.citations || []).length);
  }

  function updateGalleryBadge() {
    const pill = $("#gallery-count");
    const n = activeForgeStagedCount();
    if (pill) {
      pill.textContent = String(n);
      pill.classList.toggle("hidden", n === 0);
    }
  }

  function updateMoreMenuDot() {
    const dot = $("#more-menu-dot");
    if (!dot) return;
    const active = !!state.kiosk.active;
    dot.classList.toggle("hidden", !active);
  }

  function closeAllSideDrawers(except = null) {
    if (state.moreMenuOpen) setMoreMenuOpen(false);
    if (except !== "recipe" && state.drawerOpen) { state.drawerOpen = false; $("#recipe-drawer").classList.add("hidden"); }
    if (except !== "gallery" && state.galleryDrawerOpen) { state.galleryDrawerOpen = false; $("#forge-overlay").classList.add("hidden"); }
    if (except !== "archive" && state.archiveDrawerOpen) { state.archiveDrawerOpen = false; $("#archive-drawer").classList.add("hidden"); }
    if (except !== "kiosk" && state.kioskDrawerOpen) { state.kioskDrawerOpen = false; $("#kiosk-drawer").classList.add("hidden"); }
    if (except !== "sources" && state.sourcesDrawerOpen) { state.sourcesDrawerOpen = false; $("#sources-drawer")?.classList.add("hidden"); }
    if (except !== "spaces" && state.spacesDrawerOpen) { state.spacesDrawerOpen = false; $("#spaces-drawer")?.classList.add("hidden"); }
    if (except !== "card-space") closeCardSpacePopover();
    if (except !== "trace" && state.traceDrawerOpen) {
      state.traceDrawerOpen = false;
      const td = $("#trace-drawer");
      if (td) td.classList.add("hidden");
      const tb = $("#btn-trace-drawer");
      if (tb) tb.classList.remove("is-active");
    }
  }

  // ==================== LOCAL CUSTOM FONT UPLOADS (.woff2 / .ttf / .otf via FontFace + IndexedDB) ====================
  const SAFE_FONT_FAM_RE = /^feed-font-[a-z0-9_-]{4,24}$/i;

  async function registerFontBuffer(family, buf) {
    if (!SAFE_FONT_FAM_RE.test(family) || !buf) return false;
    if (state.loadedFontFamilies.has(family)) return true;
    if (typeof FontFace === "undefined" || !document.fonts) return false;
    try {
      const face = new FontFace(family, buf);
      await face.load();
      document.fonts.add(face);
      state.loadedFontFamilies.add(family);
      return true;
    } catch {
      return false;
    }
  }

  async function hydrateCustomFontEntry(entry) {
    if (!entry || !entry.cid || !entry.family) return false;
    if (state.loadedFontFamilies.has(entry.family)) return true;
    const buf = await ENG.getBlobBuffer(entry.cid);
    if (!buf) return false;
    return await registerFontBuffer(entry.family, buf);
  }

  async function uploadCustomFontFile(file) {
    if (!file) return null;
    const buf = await file.arrayBuffer();
    const cid = makeCid("font:" + file.name + file.size + Date.now() + Math.random());
    const safeHash = cid.replace(/[^a-z0-9]/gi, "").slice(-10);
    const family = `feed-font-${safeHash}`;
    const ok = await registerFontBuffer(family, buf);
    if (!ok) {
      toast("Schriftart konnte nicht geladen werden (bitte .woff2, .ttf oder .otf wählen)");
      return null;
    }
    await ENG.putBlob(cid, file, { name: file.name, type: file.type || "font/woff2" });
    const label = shortLabel(file.name.replace(/\.[^.]+$/, ""), 18) || "Eigene Schrift";
    const entry = { cid, family, label };
    state.customFonts = [entry, ...state.customFonts.filter((f) => f.cid !== cid)].slice(0, 16);
    persistCustomFonts();
    return entry;
  }

  // ==================== PLAYLISTS & AUTO-KIOSK TOUR ENGINE ====================
  // ==================== CULTURAL CURATORS & RECIPE-SNAPSHOT DRY/WET BLENDING ====================
  function normalizeCuratorKey(author) {
    return String(author || "")
      .split("·")[0]
      .replace(/\(Collage\)/i, "")
      .trim()
      .slice(0, 28);
  }

  function isFollowingCurator(author, sp = activeSpace()) {
    const key = normalizeCuratorKey(author);
    return !!(key && sp && sp.curators && Object.prototype.hasOwnProperty.call(sp.curators, key));
  }

  function toggleFollowCurator(author, sp = activeSpace()) {
    const key = normalizeCuratorKey(author);
    if (!key) return;
    sp.curators ||= {};
    if (Object.prototype.hasOwnProperty.call(sp.curators, key)) {
      delete sp.curators[key];
      toast(`Curator „${key}“ aus „${sp.name}“ entfernt`);
    } else {
      sp.curators[key] = 1.0;
      toast(`Curator „${key}“ (+1.0) in „${sp.name}“ abonniert — Reaktionen & Posts rücken nach vorn!`);
    }
    renderGrid();
    if (state.drawerOpen) renderRecipeDrawer();
  }

  // ==================== INTERACTIVE CARD BACK-FACE (LIVE ON-CANVAS TARGETING & BSP WORKBENCH) ====================
  function getSpaceTagWeight(sp, tag) {
    if (!sp || !tag) return 0;
    const low = String(tag).toLowerCase();
    for (const g of sp.tagGroups || []) {
      for (const [k, v] of Object.entries(g.tags || {})) {
        if (k === tag || k.toLowerCase() === low) return Number(v || 0);
      }
    }
    const ad = sp.mode === "adaptive" && state.adaptiveDelta[sp.id];
    if (ad && Object.prototype.hasOwnProperty.call(ad, tag)) return Number(ad[tag] || 0);
    return 0;
  }

  function setSpaceTagWeight(sp, tag, targetWeight) {
    if (!sp || !tag) return;
    const w = round2(clamp(Number(targetWeight || 0), -1.5, 2.0));
    const low = String(tag).toLowerCase();
    let found = false;
    for (const g of sp.tagGroups || []) {
      g.tags ||= {};
      for (const k of Object.keys(g.tags)) {
        if (k === tag || k.toLowerCase() === low) {
          if (Math.abs(w) < 0.05) delete g.tags[k];
          else g.tags[k] = w;
          found = true;
        }
      }
    }
    if (!found && Math.abs(w) >= 0.05) {
      if (!Array.isArray(sp.tagGroups) || !sp.tagGroups.length) sp.tagGroups = [{ name: "Fokus", tags: {} }];
      sp.tagGroups[0].tags ||= {};
      sp.tagGroups[0].tags[tag] = w;
    }
    if (state.adaptiveDelta[sp.id]) {
      for (const k of Object.keys(state.adaptiveDelta[sp.id])) {
        if (k === tag || k.toLowerCase() === low) delete state.adaptiveDelta[sp.id][k];
      }
    }
    state.flippedDirty = true;
    persistSpacesLocal();
    if (state.drawerOpen) renderRecipeDrawer();
    renderGrid(null, { animateLabyrinth: true });
    toast(w > 0 ? `#${tag} verstärkt (Vertiefung →)` : w < 0 ? `#${tag} gedämpft (← leiser)` : `#${tag} neutral`);
  }

  function getSpaceCuratorWeight(sp, author) {
    const key = normalizeCuratorKey(author);
    if (!key || !sp || !sp.curators) return 0;
    if (Object.prototype.hasOwnProperty.call(sp.curators, key)) return Number(sp.curators[key] || 0);
    const low = key.toLowerCase();
    for (const [k, v] of Object.entries(sp.curators)) {
      if (k.toLowerCase() === low) return Number(v || 0);
    }
    return 0;
  }

  function setSpaceCuratorWeight(sp, author, targetWeight) {
    const key = normalizeCuratorKey(author);
    if (!key || !sp) return;
    const w = round2(clamp(Number(targetWeight || 0), -1.5, 2.0));
    sp.curators ||= {};
    const low = key.toLowerCase();
    for (const k of Object.keys(sp.curators)) {
      if (k.toLowerCase() === low) delete sp.curators[k];
    }
    if (Math.abs(w) >= 0.05) sp.curators[key] = w;
    state.flippedDirty = true;
    persistSpacesLocal();
    if (state.drawerOpen) renderRecipeDrawer();
    renderGrid(null, { animateLabyrinth: true });
    toast(w > 0 ? `Quelle „${key}“ verstärkt (Vertiefung →)` : w < 0 ? `Quelle „${key}“ gedämpft` : `Quelle „${key}“ neutral`);
  }

  function flipCardOnTable(baseId, forceOpen = null) {
    const shouldClose = forceOpen === false || (!baseId) || (forceOpen === null && state.flippedCardId === baseId);
    if (shouldClose) {
      if (!state.flippedCardId) return;
      const wasDirty = !!state.flippedDirty;
      state.flippedCardId = null;
      state.flippedAnchorCoords = null;
      state.flippedDirty = false;
      renderGrid(null, { animateLabyrinth: wasDirty });
      return;
    }
    if (state.editingTileId) exitInPlaceEdit();
    if (state.unfoldedCard) closeUnfoldedCard(false);
    const tile = state.currentTiles.find((x) => x.baseId === baseId);
    state.flippedCardId = baseId;
    state.flippedDirty = false;
    state.flippedAnchorCoords = tile ? { baseId, gx: tile.gx, gy: tile.gy } : null;
    renderGrid();
    if (tile && Math.hypot(tile.wx - state.target.x, tile.wy - state.target.y) > cellW() * 0.65) {
      state.target.x = tile.wx;
      state.target.y = tile.wy;
      state.vel.x = 0;
      state.vel.y = 0;
      state.snappySnapUntil = Date.now() + 260;
    }
  }

  function renderFeedCardBackHtml(t, sp) {
    const pinned = isTilePinned(t, sp);
    const spacesContainingCount = state.spaces.filter((s) => Array.isArray(s.curatedCardIds) && s.curatedCardIds.includes(t.baseId)).length;
    const srcRaw = t.author || t.cluster || "Quelle";
    const srcKey = normalizeCuratorKey(srcRaw);
    const srcLbl = shortLabel(cleanCardSourceName(srcRaw), 22);
    const srcW = getSpaceCuratorWeight(sp, srcKey);
    const rawTags = Array.isArray(t.tags) ? t.tags : [];
    const filteredTags = rawTags.filter((tg) => {
      const k = String(tg || "").toLowerCase();
      return k && !["rss", "web", "feed", "news"].includes(k);
    });
    const backTags = (filteredTags.length ? filteredTags : rawTags.length ? rawTags : t.cluster ? [t.cluster] : []).slice(0, 3);
    const tagRowsHtml = backTags
      .map((tg) => {
        const w = getSpaceTagWeight(sp, tg);
        return `
          <div class="cb-row">
            <span class="cb-lbl" title="#${esc(tg)} im Raum „${esc(sp.name)}“ direkt gewichten">#${esc(shortLabel(tg, 20))}</span>
            <div class="cb-seg" role="group" aria-label="#${esc(tg)} gewichten">
              <button type="button" class="cb-btn ${w <= -0.25 ? "is-neg" : ""}" data-back-tag="${esc(tg)}" data-back-val="-1.0" title="Weniger #${esc(tg)}">−</button>
              <button type="button" class="cb-btn ${Math.abs(w) < 0.25 ? "is-zero" : ""}" data-back-tag="${esc(tg)}" data-back-val="0" title="Neutral">0</button>
              <button type="button" class="cb-btn ${w >= 0.25 ? "is-pos" : ""}" data-back-tag="${esc(tg)}" data-back-val="1.2" title="Mehr #${esc(tg)} (Vertiefung →)">+</button>
            </div>
          </div>`;
      })
      .join("");
    const extUrl = t.archiveUrl || (typeof t.meta === "string" && /^https?:\/\//i.test(t.meta) ? t.meta : "");
    const scoreTxt = Number.isFinite(t.score) ? `${t.score >= 0 ? "+" : ""}${Number(t.score).toFixed(1)}` : "";
    const cidShort = String(t.cid || makeCid(t.baseId || t.title || "")).replace(/^blake3:/i, "").slice(0, 8);
    return `
      <div class="cb-wrap">
        <div class="cb-head">
          <div class="cb-head-meta">
            <span class="cb-kicker">RÜCKSEITE</span>
            <span class="cb-compass">${esc(t.compassSummary || "Kompass · Mitte")}</span>
          </div>
          <button type="button" class="cb-flip-back" data-flip-card="${esc(t.baseId)}" title="Vorderseite (R / Esc)">↻</button>
        </div>
        <div class="cb-title-mini">${esc(shortLabel(t.title || "", 58))}</div>
        <div class="cb-dials">
          ${
            srcKey
              ? `<div class="cb-row is-src">
                   <span class="cb-lbl" title="Quelle / Autor: ${esc(srcRaw)}">Quelle · ${esc(srcLbl)}</span>
                   <div class="cb-seg" role="group" aria-label="Quelle ${esc(srcLbl)} gewichten">
                     <button type="button" class="cb-btn ${srcW <= -0.25 ? "is-neg" : ""}" data-back-src="${esc(srcKey)}" data-back-val="-1.2" title="Quelle leiser stellen">−</button>
                     <button type="button" class="cb-btn ${Math.abs(srcW) < 0.25 ? "is-zero" : ""}" data-back-src="${esc(srcKey)}" data-back-val="0" title="Neutral">0</button>
                     <button type="button" class="cb-btn ${srcW >= 0.25 ? "is-pos" : ""}" data-back-src="${esc(srcKey)}" data-back-val="1.2" title="Quelle verstärken (Vertiefung →)">+</button>
                   </div>
                 </div>`
              : ""
          }
          ${tagRowsHtml}
        </div>
        <div class="cb-actions">
          <button type="button" class="cb-act ${pinned ? "is-on" : ""}" data-pin-uid="${esc(t.uid)}">${pinned ? "Gepinnt" : "Pinnen"}</button>
          <button type="button" class="cb-act ${spacesContainingCount ? "is-on" : ""}" data-space-pick-uid="${esc(t.uid)}">${spacesContainingCount ? `Raum (${spacesContainingCount})` : "+ Raum"}</button>
          <button type="button" class="cb-act" data-back-remix="${esc(t.baseId)}" title="Als eigene bearbeitbare 2-Zellen-Kachel auf den Tisch legen">⑂ Remix</button>
        </div>
        <div class="cb-foot">
          <span class="mono">${esc(cidShort)}${scoreTxt ? ` · ${esc(scoreTxt)}` : ""}</span>
          ${
            extUrl
              ? `<a class="cb-link" href="${esc(extUrl)}" target="_blank" rel="noopener noreferrer">Original ↗</a>`
              : `<button type="button" class="cb-link" data-open-uid="${esc(t.uid)}">Dokument ↗</button>`
          }
        </div>
      </div>`;
  }

  function renderBspCardBackHtml(t, sp, base, layout, st, sx, sy, cardAr, pinned) {
    const fontKey = ["modern", "editorial", "mono"].includes(st.font) ? st.font : "modern";
    const typoKey = BSP_TYPO_MODES[layout.typo] ? layout.typo : "standard";
    const gapPx = Number(layout.gap ?? 6);
    const rulesKey = ["none", "fine", "strong"].includes(layout.rules) ? layout.rules : "fine";
    const cardVis = ["local", "e2ee", "anon", "public"].includes(base.visibility) ? base.visibility : "local";
    const cardChan = String(base.channel || "");
    const dl = $("#ip-channel-list");
    if (dl) dl.innerHTML = allKnownChannels().map((ch) => `<option value="${esc(ch)}"></option>`).join("");
    const paperTones = [
      { bg: "", ink: "", lbl: "Standard" },
      { bg: "#fbf9f5", ink: "#1b1a17", lbl: "Warm" },
      { bg: "#f2f3f0", ink: "#191c1a", lbl: "Stein" },
      { bg: "#17171a", ink: "#f2f1ec", lbl: "Dunkel" },
    ];
    const toneBtns = paperTones
      .map((tt) => {
        const isOn = String(st.bg || "").toLowerCase() === tt.bg.toLowerCase();
        return `<button type="button" class="fe-pane-tint ${isOn ? "is-on" : ""}" data-back-card-bg="${esc(tt.bg)}" data-back-card-ink="${esc(tt.ink)}" data-ip-card="${esc(t.baseId)}" style="background:${tt.bg || "var(--surface)"};" title="${esc(tt.lbl)}"></button>`;
      })
      .join("");
    return `
      <div class="cb-wrap is-bsp-back">
        <div class="cb-head">
          <div class="cb-head-meta">
            <span class="cb-kicker">RÜCKSEITE · KACHEL</span>
            <span class="cb-compass">${sx}×${sy}${sx === 1 && sy === 1 ? ` · ${esc(cardAr)}` : ""}</span>
          </div>
          <div style="display:flex;gap:4px;align-items:center;">
            <button type="button" class="cb-act" data-ip-artifact="${esc(t.baseId)}" title="Als Artifact drucken oder teilen">↗</button>
            <button type="button" class="cb-flip-back" data-flip-card="${esc(t.baseId)}" title="Vorderseite (R / Esc)">↻</button>
          </div>
        </div>
        <div class="cb-dials">
          <div class="cb-bsp-row">
            <span class="cb-lbl">Schrift</span>
            <div class="cb-seg">
              <button type="button" class="cb-btn ${fontKey === "modern" ? "is-on" : ""}" data-ip-font="modern" data-ip-card="${esc(t.baseId)}">Grotesk</button>
              <button type="button" class="cb-btn ${fontKey === "editorial" ? "is-on" : ""}" data-ip-font="editorial" data-ip-card="${esc(t.baseId)}">Serif</button>
              <button type="button" class="cb-btn ${fontKey === "mono" ? "is-on" : ""}" data-ip-font="mono" data-ip-card="${esc(t.baseId)}">Mono</button>
            </div>
          </div>
          <div class="cb-bsp-row">
            <span class="cb-lbl">Satz</span>
            <div class="cb-seg">
              <button type="button" class="cb-btn ${typoKey === "quiet" ? "is-on" : ""}" data-ip-typo="quiet" data-ip-card="${esc(t.baseId)}">Leise</button>
              <button type="button" class="cb-btn ${typoKey === "standard" ? "is-on" : ""}" data-ip-typo="standard" data-ip-card="${esc(t.baseId)}">Normal</button>
              <button type="button" class="cb-btn ${typoKey === "poster" ? "is-on" : ""}" data-ip-typo="poster" data-ip-card="${esc(t.baseId)}">Plakat</button>
            </div>
          </div>
          <div class="cb-bsp-row">
            <span class="cb-lbl">Fuge · Linie</span>
            <div class="cb-seg">
              ${[0, 6, 12].map((g) => `<button type="button" class="cb-btn mono ${gapPx === g ? "is-on" : ""}" data-ip-gap="${g}" data-ip-card="${esc(t.baseId)}">${g}</button>`).join("")}
              <button type="button" class="cb-btn ${rulesKey === "none" ? "is-on" : ""}" data-ip-rules="none" data-ip-card="${esc(t.baseId)}">Ohne</button>
              <button type="button" class="cb-btn ${rulesKey === "fine" ? "is-on" : ""}" data-ip-rules="fine" data-ip-card="${esc(t.baseId)}">Fein</button>
              <button type="button" class="cb-btn ${rulesKey === "strong" ? "is-on" : ""}" data-ip-rules="strong" data-ip-card="${esc(t.baseId)}">Stark</button>
            </div>
          </div>
          ${
            sx === 1 && sy === 1
              ? `<div class="cb-bsp-row">
                   <span class="cb-lbl">Format</span>
                   <div class="cb-seg">
                     ${["1:1", "4:3", "16:9", "3:4", "9:16"].map((ar) => `<button type="button" class="cb-btn mono ${cardAr === ar ? "is-on" : ""}" data-ip-ar="${ar}" data-ip-card="${esc(t.baseId)}">${ar}</button>`).join("")}
                   </div>
                 </div>`
              : ""
          }
          <div class="cb-bsp-row">
            <span class="cb-lbl">Kreis</span>
            <div class="cb-seg">
              <button type="button" class="cb-btn ${cardVis === "local" ? "is-on" : ""}" data-ip-vis="local" data-ip-card="${esc(t.baseId)}">Privat</button>
              <button type="button" class="cb-btn ${cardVis === "e2ee" ? "is-on" : ""}" data-ip-vis="e2ee" data-ip-card="${esc(t.baseId)}">Freunde</button>
              <button type="button" class="cb-btn ${cardVis === "anon" ? "is-on" : ""}" data-ip-vis="anon" data-ip-card="${esc(t.baseId)}">Anonym</button>
              <button type="button" class="cb-btn ${cardVis === "public" ? "is-on" : ""}" data-ip-vis="public" data-ip-card="${esc(t.baseId)}">Offen</button>
            </div>
          </div>
          ${
            cardVis !== "local"
              ? `<div class="cb-bsp-row">
                   <span class="cb-lbl">Kanal</span>
                   <input type="text" class="ip-chan-inp cb-chan-inp" data-ip-channel="${esc(t.baseId)}" list="ip-channel-list" value="${esc(cardChan)}" placeholder="${cardVis === "e2ee" ? "Alle Freunde" : "Kanal / Rolle…"}" aria-label="Kanal oder Rolle" />
                 </div>`
              : ""
          }
          <div class="cb-bsp-row">
            <span class="cb-lbl">Papier</span>
            <div style="display:flex;gap:5px;align-items:center;">${toneBtns}</div>
          </div>
        </div>
        <div class="cb-foot">
          <button type="button" class="cb-act ${pinned ? "is-on" : ""}" data-pin-uid="${esc(t.uid)}" title="Als 2.2× Blueprint-Anker festpinnen">${pinned ? "Gepinnt · 2.2×" : "Pinnen · 2.2×"}</button>
          <div style="display:flex;gap:6px;align-items:center;">
            <button type="button" class="cb-link is-del" data-ip-del-card="${esc(t.baseId)}">Löschen</button>
            <button type="button" class="cb-link" data-flip-card="${esc(t.baseId)}">Vorderseite ↻</button>
          </div>
        </div>
      </div>`;
  }

  function round2(n) {
    return Math.round(Number(n || 0) * 100) / 100;
  }

  function spaceToConfig(sp) {
    const effTags = {};
    for (const [k, v] of Object.entries(flattenedTags(sp))) {
      const rv = round2(clamp(v, -1.5, 1.5));
      if (Math.abs(rv) >= 0.01) effTags[k] = rv;
    }
    return {
      name: sp.name || "Feed",
      color: sp.color || "#368470",
      mode: sp.mode === "fixed" ? "fixed" : "adaptive",
      freshness: round2(clamp(Number(sp.freshness ?? 0.5), 0, 1)),
      substancePref: round2(clamp(Number(sp.substancePref ?? 0), -1, 1)),
      formatFilter: normalizeFormatFilter(sp.formatFilter),
      curators: Object.fromEntries(
        Object.entries(sp.curators || {}).map(([k, v]) => [k, round2(clamp(v, -1.5, 2.0))])
      ),
      sources: [...(sp.sources || [])],
      tags: effTags,
      roomStyle: sp.roomStyle ? { ...sp.roomStyle } : null,
    };
  }

  function getBaselineConfig(mode = "baseline") {
    if (mode === "active") return spaceToConfig(activeSpace());
    if (state.feedBaseline && state.feedBaseline.tags) return state.feedBaseline;
    const defSp = DATA.defaultSpaces[0];
    const baseTags = {};
    for (const g of defSp.tagGroups || []) {
      for (const [k, v] of Object.entries(g.tags || {})) baseTags[k] = round2(v);
    }
    return {
      isDefault: true,
      name: `Standard (${defSp.name})`,
      color: defSp.color || "#368470",
      mode: defSp.mode || "adaptive",
      freshness: round2(defSp.freshness ?? 0.5),
      substancePref: round2(defSp.substancePref ?? 0),
      formatFilter: normalizeFormatFilter(defSp.formatFilter),
      curators: { ...(defSp.curators || {}) },
      sources: [...(defSp.sources || [])],
      tags: baseTags,
      roomStyle: defSp.roomStyle ? { ...defSp.roomStyle } : null,
    };
  }

  function setActiveSpaceAsBaseline() {
    const sp = activeSpace();
    const cfg = spaceToConfig(sp);
    cfg.name = `Basis (${shortLabel(sp.name, 18)})`;
    cfg.savedAt = Date.now();
    state.feedBaseline = cfg;
    persistFeedBaseline();
    if (state.deltaCompare.extractId && state.deltaCompare.baseMode === "baseline") {
      syncDeltaSelectionDefaults();
    }
    if (state.drawerOpen) renderRecipeDrawer();
    toast(`„${sp.name}“ als deine persönliche Basis-Config gespeichert`);
  }

  function buildFeedExtract(sp = activeSpace(), anchorTile = null, customName = null) {
    const cfg = spaceToConfig(sp);
    const mergedTags = { ...(cfg.tags || {}) };
    if (anchorTile && Array.isArray(anchorTile.tags)) {
      for (const rawTg of anchorTile.tags) {
        const tg = String(rawTg || "").toLowerCase().replace(/^#/, "").trim();
        if (!tg) continue;
        // Include the card's own signature tags so saving a card captures BOTH the whole Feed AND the card's pull!
        if (!Object.prototype.hasOwnProperty.call(mergedTags, tg) || mergedTags[tg] < 0.5) {
          mergedTags[tg] = round2(Math.max(Number(mergedTags[tg] || 0), 0.55));
        }
      }
    }
    const pins = activePins(sp);
    const trailParts = [sp.name, ...state.diveStack.map((d) => d.anchorTile.cluster)];
    if (pins.length) trailParts.push(`${pins.length} Pin${pins.length > 1 ? "s" : ""}`);
    const fmtSum = formatFilterSummary(sp);
    if (fmtSum) trailParts.push(fmtSum);
    const topTagNames = Object.entries(mergedTags)
      .filter(([, w]) => w > 0.2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k]) => `#${k}`);
    const defaultLabel = anchorTile
      ? `Album: ${shortLabel(anchorTile.title, 26)}`
      : `Extrakt: ${shortLabel(sp.name, 18)}${topTagNames.length ? ` (${topTagNames.slice(0, 2).join(" ")})` : ""}`;

    return {
      id: `snap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`,
      name: customName || defaultLabel,
      color: (anchorTile && anchorTile.color) || cfg.color,
      originTrail: trailParts.join(" · "),
      mode: cfg.mode,
      tags: mergedTags,
      curators: cfg.curators,
      freshness: cfg.freshness,
      substancePref: cfg.substancePref,
      formatFilter: cfg.formatFilter,
      sources: cfg.sources,
      roomStyle: cfg.roomStyle,
      anchorCard: anchorTile
        ? {
            baseId: anchorTile.baseId || anchorTile.id,
            title: anchorTile.title,
            author: anchorTile.author,
            cluster: anchorTile.cluster,
            tags: [...(anchorTile.tags || [])],
          }
        : null,
      savedAt: Date.now(),
    };
  }

  function captureRecipeSnapshot(customName = null, anchorTile = null, openCompare = false) {
    const snap = buildFeedExtract(activeSpace(), anchorTile, customName);
    state.recipeSnapshots.unshift(snap);
    state.recipeSnapshots = state.recipeSnapshots.slice(0, 24);
    persistRecipeSnapshots();
    if (openCompare) {
      openDeltaCompare(snap.id, true);
    } else if (state.drawerOpen) {
      renderRecipeDrawer();
    }
    toast(`Feed-Extrakt „${shortLabel(snap.name, 30)}“ gesichert!`);
    return snap;
  }

  function synthesizeFallbackExtractFromSaved(rec) {
    const full = DATA.cards.find((c) => c.id === rec.baseId);
    const sp = state.spaces.find((s) => s.id === rec.spaceId) || activeSpace();
    const baseCfg = spaceToConfig(sp);
    const tags = { ...(baseCfg.tags || {}) };
    for (const tg of rec.tags || (full && full.tags) || []) {
      const k = String(tg || "").toLowerCase().replace(/^#/, "").trim();
      if (k) tags[k] = round2(Math.max(Number(tags[k] || 0), 0.6));
    }
    const sources = [...baseCfg.sources];
    if (full && full.pool && DATA.pools[full.pool] && !sources.includes(full.pool)) sources.push(full.pool);
    return {
      id: `album::${rec.baseId}`,
      kind: "album",
      baseId: rec.baseId,
      name: `Album: ${shortLabel(rec.title, 28)}`,
      color: rec.color || baseCfg.color,
      originTrail: `${sp.name} · ${rec.cluster || "Gemerkt"}`,
      mode: baseCfg.mode,
      tags,
      curators: baseCfg.curators,
      freshness: baseCfg.freshness,
      substancePref: baseCfg.substancePref,
      formatFilter: baseCfg.formatFilter,
      sources,
      roomStyle: baseCfg.roomStyle,
      anchorCard: { baseId: rec.baseId, title: rec.title, author: rec.author, cluster: rec.cluster, tags: rec.tags || [] },
      savedAt: rec.savedAt || Date.now(),
    };
  }

  function listAllExtracts() {
    const out = [];
    const seen = new Set();
    for (const sn of state.recipeSnapshots || []) {
      seen.add(sn.id);
      out.push({ ...sn, kind: sn.anchorCard ? "album" : "extract" });
    }
    for (const rec of Object.values(state.savedByBaseId || {})) {
      const albumId = `album::${rec.baseId}`;
      if (seen.has(albumId)) continue;
      const ex = rec.feedExtract
        ? {
            ...rec.feedExtract,
            id: albumId,
            kind: "album",
            baseId: rec.baseId,
            name: `Album: ${shortLabel(rec.title, 28)}`,
            savedAt: rec.savedAt || rec.feedExtract.savedAt || Date.now(),
          }
        : synthesizeFallbackExtractFromSaved(rec);
      out.push(ex);
    }
    return out.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  }

  function findExtractById(id) {
    return listAllExtracts().find((x) => x.id === id) || null;
  }

  function formatStateOf(ff, fid) {
    const n = normalizeFormatFilter(ff);
    if (n.include.includes(fid)) return "include";
    if (n.exclude.includes(fid)) return "exclude";
    return "neutral";
  }

  function fmtFormatStateLabel(st) {
    return st === "include" ? "Fokus" : st === "exclude" ? "Ausgeblendet" : "Neutral";
  }

  function computeFeedDelta(baseCfg, targetCfg) {
    const items = [];
    const bTags = baseCfg.tags || {};
    const tTags = targetCfg.tags || {};
    const tagKeys = Array.from(new Set([...Object.keys(bTags), ...Object.keys(tTags)]));
    const tagItems = [];
    for (const k of tagKeys) {
      const bv = round2(bTags[k] || 0);
      const tv = round2(tTags[k] || 0);
      const diff = round2(tv - bv);
      if (Math.abs(diff) < 0.05) continue;
      const isNew = Math.abs(bv) < 0.01 && Math.abs(tv) >= 0.05;
      const isRem = Math.abs(tv) < 0.01 && Math.abs(bv) >= 0.05;
      tagItems.push({
        key: `tag:${k}`,
        kind: "tag",
        tag: k,
        label: `#${k}`,
        baseVal: bv,
        targetVal: tv,
        delta: diff,
        isPositive: diff > 0,
        valsText: `${fmtW(bv)} → ${fmtW(tv)}`,
        badgeText: isNew ? `NEU ${fmtW(tv)}` : isRem ? "ENTFERNT" : `Δ ${fmtW(diff)}`,
        badgeCls: diff > 0 ? "is-up" : "is-down",
      });
    }
    tagItems.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    items.push(...tagItems);

    const bSub = round2(baseCfg.substancePref ?? 0);
    const tSub = round2(targetCfg.substancePref ?? 0);
    if (Math.abs(tSub - bSub) >= 0.05) {
      const diff = round2(tSub - bSub);
      items.push({
        key: "meta:substance",
        kind: "substance",
        label: "Substanz-Fokus",
        baseVal: bSub,
        targetVal: tSub,
        delta: diff,
        isPositive: diff > 0,
        valsText: `${fmtSubstancePref(bSub)} → ${fmtSubstancePref(tSub)}`,
        badgeText: `Δ ${fmtW(diff)}`,
        badgeCls: diff > 0 ? "is-up" : "is-down",
      });
    }

    const bFresh = round2(baseCfg.freshness ?? 0.5);
    const tFresh = round2(targetCfg.freshness ?? 0.5);
    if (Math.abs(tFresh - bFresh) >= 0.05) {
      const diffPct = Math.round((tFresh - bFresh) * 100);
      items.push({
        key: "meta:freshness",
        kind: "freshness",
        label: "Live-Aktualität",
        baseVal: bFresh,
        targetVal: tFresh,
        delta: round2(tFresh - bFresh),
        isPositive: diffPct > 0,
        valsText: `${Math.round(bFresh * 100)} % → ${Math.round(tFresh * 100)} %`,
        badgeText: `Δ ${diffPct > 0 ? "+" : ""}${diffPct} %`,
        badgeCls: diffPct > 0 ? "is-up" : "is-down",
      });
    }

    for (const f of FORMAT_DEFS) {
      const bs = formatStateOf(baseCfg.formatFilter, f.id);
      const ts = formatStateOf(targetCfg.formatFilter, f.id);
      if (bs !== ts) {
        items.push({
          key: `fmt:${f.id}`,
          kind: "format",
          formatId: f.id,
          label: `Format: ${f.label}`,
          baseState: bs,
          targetState: ts,
          isPositive: ts === "include",
          valsText: `${fmtFormatStateLabel(bs)} → ${fmtFormatStateLabel(ts)}`,
          badgeText: ts === "include" ? "+ Fokus" : ts === "exclude" ? "− Aus" : "Reset",
          badgeCls: ts === "include" ? "is-up" : ts === "exclude" ? "is-down" : "is-shift",
        });
      }
    }

    const bCur = baseCfg.curators || {};
    const tCur = targetCfg.curators || {};
    for (const ck of Array.from(new Set([...Object.keys(bCur), ...Object.keys(tCur)]))) {
      const bv = round2(bCur[ck] || 0);
      const tv = round2(tCur[ck] || 0);
      if (Math.abs(tv - bv) < 0.05) continue;
      const diff = round2(tv - bv);
      items.push({
        key: `cur:${ck}`,
        kind: "curator",
        curator: ck,
        label: `Curator @${ck}`,
        baseVal: bv,
        targetVal: tv,
        delta: diff,
        isPositive: diff > 0,
        valsText: `${fmtW(bv)} → ${fmtW(tv)}`,
        badgeText: bv === 0 ? `NEU ${fmtW(tv)}` : `Δ ${fmtW(diff)}`,
        badgeCls: diff > 0 ? "is-up" : "is-down",
      });
    }

    const bSrc = new Set(baseCfg.sources || []);
    const tSrc = new Set(targetCfg.sources || []);
    for (const p of Object.values(DATA.pools)) {
      const hasB = bSrc.has(p.id);
      const hasT = tSrc.has(p.id);
      if (hasB !== hasT) {
        items.push({
          key: `src:${p.id}`,
          kind: "source",
          poolId: p.id,
          label: `Pool: ${p.label}`,
          baseOn: hasB,
          targetOn: hasT,
          isPositive: hasT,
          valsText: hasT ? "Aus → Aktiv" : "Aktiv → Aus",
          badgeText: hasT ? "+ Aktiv" : "− Aus",
          badgeCls: hasT ? "is-up" : "is-down",
        });
      }
    }

    const bMode = baseCfg.mode === "fixed" ? "fixed" : "adaptive";
    const tMode = targetCfg.mode === "fixed" ? "fixed" : "adaptive";
    if (bMode !== tMode) {
      items.push({
        key: "meta:mode",
        kind: "mode",
        label: "Feed-Modus",
        baseVal: bMode,
        targetVal: tMode,
        isPositive: true,
        valsText: `${bMode === "fixed" ? "Fix" : "Adaptiv"} → ${tMode === "fixed" ? "Fix" : "Adaptiv"}`,
        badgeText: tMode === "fixed" ? "Fix" : "Adaptiv",
        badgeCls: "is-shift",
      });
    }

    const bRs = baseCfg.roomStyle || { bg: "", pattern: "none" };
    const tRs = targetCfg.roomStyle || { bg: "", pattern: "none" };
    if ((bRs.bg || "") !== (tRs.bg || "") || (bRs.pattern || "none") !== (tRs.pattern || "none")) {
      items.push({
        key: "meta:roomStyle",
        kind: "roomStyle",
        label: "Raum-Atmosphäre",
        baseVal: bRs,
        targetVal: tRs,
        isPositive: true,
        valsText: `${bRs.pattern || "glatt"} → ${tRs.pattern || "glatt"}${tRs.bg ? ` (${tRs.bg})` : ""}`,
        badgeText: "Stil",
        badgeCls: "is-shift",
      });
    }

    return items;
  }

  function synthesizeConfigFromDelta(baseCfg, targetCfg, selectedKeys) {
    const out = {
      name: targetCfg.name || "Neues Preset",
      color: targetCfg.color || baseCfg.color || "#368470",
      mode: baseCfg.mode === "fixed" ? "fixed" : "adaptive",
      freshness: round2(baseCfg.freshness ?? 0.5),
      substancePref: round2(baseCfg.substancePref ?? 0),
      formatFilter: normalizeFormatFilter(baseCfg.formatFilter),
      curators: { ...(baseCfg.curators || {}) },
      sources: [...(baseCfg.sources || [])],
      tags: { ...(baseCfg.tags || {}) },
      roomStyle: baseCfg.roomStyle ? { ...baseCfg.roomStyle } : null,
    };
    const deltas = computeFeedDelta(baseCfg, targetCfg);
    for (const d of deltas) {
      if (!selectedKeys.has(d.key)) continue;
      if (d.kind === "tag") {
        if (Math.abs(d.targetVal) < 0.01) delete out.tags[d.tag];
        else out.tags[d.tag] = d.targetVal;
      } else if (d.kind === "substance") {
        out.substancePref = d.targetVal;
      } else if (d.kind === "freshness") {
        out.freshness = d.targetVal;
      } else if (d.kind === "format") {
        out.formatFilter.include = out.formatFilter.include.filter((x) => x !== d.formatId);
        out.formatFilter.exclude = out.formatFilter.exclude.filter((x) => x !== d.formatId);
        if (d.targetState === "include") out.formatFilter.include.push(d.formatId);
        if (d.targetState === "exclude") out.formatFilter.exclude.push(d.formatId);
      } else if (d.kind === "curator") {
        if (Math.abs(d.targetVal) < 0.01) delete out.curators[d.curator];
        else out.curators[d.curator] = d.targetVal;
      } else if (d.kind === "source") {
        if (d.targetOn && !out.sources.includes(d.poolId)) out.sources.push(d.poolId);
        if (!d.targetOn) out.sources = out.sources.filter((x) => x !== d.poolId);
      } else if (d.kind === "mode") {
        out.mode = d.targetVal;
      } else if (d.kind === "roomStyle") {
        out.roomStyle = d.targetVal ? { ...d.targetVal } : null;
      }
    }
    if (!out.sources.length) out.sources = [...(baseCfg.sources || ["werkstatt"])];
    return out;
  }

  function syncDeltaSelectionDefaults() {
    const ex = findExtractById(state.deltaCompare.extractId);
    if (!ex) return;
    const baseCfg = getBaselineConfig(state.deltaCompare.baseMode);
    const deltas = computeFeedDelta(baseCfg, ex);
    state.deltaCompare.selectedKeys = new Set(deltas.map((d) => d.key));
  }

  function openDeltaCompare(extractId, openDrawer = true) {
    const ex = findExtractById(extractId);
    if (!ex) {
      toast("Kein Feed-Extrakt für diese Karte gefunden");
      return;
    }
    state.drawerTab = "extracts";
    state.deltaCompare.extractId = ex.id;
    const clean = ex.name.replace(/^(Album|Extrakt|Sweetspot):\s*/i, "").trim();
    state.deltaCompare.presetName = shortLabel(clean || "Mein Preset", 26);
    syncDeltaSelectionDefaults();
    if (openDrawer) setDrawerOpen(true);
    else if (state.drawerOpen) renderRecipeDrawer();
  }

  function applyConfigToActiveSpace(cfg, presetId = null, toastLabel = "") {
    if (!cfg) return;
    const sp = activeSpace();
    const cleanTags = {};
    for (const [k, v] of Object.entries(cfg.tags || {})) {
      const rv = round2(clamp(v, -1.5, 1.5));
      if (Math.abs(rv) >= 0.01) cleanTags[k] = rv;
    }
    sp.tagGroups = [{ name: toastLabel ? `Preset: ${shortLabel(toastLabel, 20)}` : "Fokus", tags: cleanTags }];
    sp.freshness = round2(clamp(Number(cfg.freshness ?? 0.5), 0, 1));
    sp.substancePref = round2(clamp(Number(cfg.substancePref ?? 0), -1, 1));
    sp.formatFilter = normalizeFormatFilter(cfg.formatFilter);
    sp.curators = { ...(cfg.curators || {}) };
    sp.mode = cfg.mode === "fixed" ? "fixed" : "adaptive";
    if (Array.isArray(cfg.sources) && cfg.sources.length) sp.sources = [...cfg.sources];
    if (cfg.roomStyle !== undefined) {
      sp.roomStyle = cfg.roomStyle ? { ...cfg.roomStyle } : null;
      persistRoomStyles();
    }
    state.adaptiveDelta[sp.id] = {};
    state.activePresetId = presetId;
    renderGrid();
    if (state.drawerOpen) renderRecipeDrawer();
    toast(toastLabel ? `Preset „${shortLabel(toastLabel, 26)}“ auf „${sp.name}“ angewendet` : `Feed-Stand angewendet`);
  }

  function pourDeltaIntoPreset(applyNow = true) {
    const ex = findExtractById(state.deltaCompare.extractId);
    if (!ex) return;
    const baseCfg = getBaselineConfig(state.deltaCompare.baseMode);
    const synthesized = synthesizeConfigFromDelta(baseCfg, ex, state.deltaCompare.selectedKeys);
    const inp = $("#delta-preset-name");
    const rawName = (inp ? inp.value : state.deltaCompare.presetName || "").trim();
    const presetName = shortLabel(rawName || ex.name.replace(/^(Album|Extrakt|Sweetspot):\s*/i, ""), 30) || "Neues Preset";
    const preset = {
      ...synthesized,
      id: `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`,
      name: presetName,
      createdAt: Date.now(),
    };
    state.feedPresets.unshift(preset);
    state.feedPresets = state.feedPresets.slice(0, 24);
    persistFeedPresets();
    if (applyNow) {
      applyConfigToActiveSpace(preset, preset.id, preset.name);
      toast(`Preset „${preset.name}“ gegossen & aktiviert!`);
    } else {
      if (state.drawerOpen) renderRecipeDrawer();
      toast(`Preset „${preset.name}“ gegossen — oben jederzeit per 1 Klick wählbar`);
    }
    return preset;
  }

  function applyDeltaDirectlyToActiveSpace() {
    const ex = findExtractById(state.deltaCompare.extractId);
    if (!ex) return;
    const baseCfg = getBaselineConfig(state.deltaCompare.baseMode);
    const synthesized = synthesizeConfigFromDelta(baseCfg, ex, state.deltaCompare.selectedKeys);
    applyConfigToActiveSpace(synthesized, null, `Δ ${ex.name.replace(/^(Album|Extrakt|Sweetspot):\s*/i, "")}`);
  }

  function blendSnapshotIntoActiveSpace(snapId, alpha = 0.25) {
    const snap = findExtractById(snapId);
    if (!snap) return;
    const sp = activeSpace();
    const curFlat = flattenedTags(sp);
    const snapTags = snap.tags || {};
    const allKeys = new Set([...Object.keys(curFlat), ...Object.keys(snapTags)]);
    const existingKeys = new Set((sp.tagGroups || []).flatMap((g) => Object.keys(g.tags || {})));

    // Blend existing tags in-place across groups
    for (const g of sp.tagGroups || []) {
      for (const k of Object.keys(g.tags || {})) {
        const curW = Number(g.tags[k] || 0);
        const targetW = Number(snapTags[k] ?? 0);
        g.tags[k] = Math.round(clamp(curW * (1 - alpha) + targetW * alpha, -1.5, 1.5) * 20) / 20;
      }
    }
    // Add newly introduced snapshot tags proportionally in a dedicated blended group!
    const newlyAdded = {};
    for (const k of allKeys) {
      if (!existingKeys.has(k) && Math.abs(Number(snapTags[k] || 0)) > 0.05) {
        const blended = Math.round(clamp(Number(snapTags[k]) * alpha, -1.5, 1.5) * 20) / 20;
        if (Math.abs(blended) >= 0.05) newlyAdded[k] = blended;
      }
    }
    if (Object.keys(newlyAdded).length) {
      const grpName = `Eingemischt (${Math.round(alpha * 100)} %)`;
      let grp = (sp.tagGroups || []).find((g) => g.name === grpName);
      if (!grp) {
        grp = { name: grpName, tags: {} };
        sp.tagGroups.push(grp);
      }
      Object.assign(grp.tags, newlyAdded);
    }

    // Dry/Wet interpolate freshness, substancePref & curators!
    sp.freshness = Math.round(clamp(Number(sp.freshness ?? 0.5) * (1 - alpha) + Number(snap.freshness ?? 0.5) * alpha, 0, 1) * 20) / 20;
    sp.substancePref = Math.round(clamp(Number(sp.substancePref ?? 0) * (1 - alpha) + Number(snap.substancePref ?? 0) * alpha, -1, 1) * 10) / 10;
    sp.curators ||= {};
    for (const [ck, cw] of Object.entries(snap.curators || {})) {
      const curC = Number(sp.curators[ck] || 0);
      sp.curators[ck] = Math.round(clamp(curC * (1 - alpha) + Number(cw) * alpha, -1.5, 2.0) * 20) / 20;
    }
    for (const src of snap.sources || []) {
      if (DATA.pools[src] && !(sp.sources || []).includes(src)) sp.sources.push(src);
    }

    state.activePresetId = null;
    renderGrid();
    if (state.drawerOpen) renderRecipeDrawer();
    toast(`${Math.round(alpha * 100)} % von „${shortLabel(snap.name, 26)}“ in „${sp.name}“ eingemischt!`);
  }

  function spawnSpaceFromConfig(cfg, fallbackName = "Neuer Feed") {
    if (!cfg) return;
    const newSp = {
      id: `sp-${Date.now().toString(36)}`,
      name: shortLabel((cfg.name || fallbackName).replace(/^(Album|Extrakt|Sweetspot):\s*/i, ""), 28),
      color: cfg.color || "#368470",
      roomStyle: cfg.roomStyle ? { ...cfg.roomStyle } : null,
      mode: cfg.mode === "fixed" ? "fixed" : "adaptive",
      freshness: Number(cfg.freshness ?? 0.5),
      substancePref: Number(cfg.substancePref ?? 0),
      formatFilter: normalizeFormatFilter(cfg.formatFilter),
      curators: { ...(cfg.curators || {}) },
      sources: cfg.sources && cfg.sources.length ? [...cfg.sources] : ["werkstatt"],
      tagGroups: [{ name: "Feed-Kern", tags: { ...(cfg.tags || {}) } }],
    };
    state.spaces.push(newSp);
    state.activeSpaceId = newSp.id;
    state.activePresetId = null;
    state.diveStack = [];
    state.floorZ = 0;
    state.target.x = state.cam.x = 0;
    state.target.y = state.cam.y = 0;
    renderGrid("up");
    if (state.drawerOpen) renderRecipeDrawer();
    toast(`Neuer Feed-Tab „${newSp.name}“ erstellt!`);
  }

  function spawnSpaceFromSnapshot(snapId) {
    spawnSpaceFromConfig(findExtractById(snapId));
  }

  function activePlaylist() {
    if (!state.playlists.length) state.playlists = defaultStarterPlaylists();
    return state.playlists.find((p) => p.id === state.activePlaylistId) || state.playlists[0];
  }

  function isCardInActivePlaylist(baseId) {
    const pl = activePlaylist();
    return !!(pl && (pl.items || []).includes(baseId));
  }

  function toggleCardInActivePlaylist(baseId) {
    if (!baseId) return;
    const pl = activePlaylist();
    pl.items ||= [];
    const idx = pl.items.indexOf(baseId);
    const card = DATA.cards.find((c) => c.id === baseId);
    if (idx >= 0) {
      pl.items.splice(idx, 1);
      toast(`Aus Playlist „${pl.name}“ entfernt`);
    } else {
      pl.items.push(baseId);
      toast(`„${shortLabel((card && card.title) || baseId, 26)}“ zu „${pl.name}“ hinzugefügt`);
    }
    persistPlaylists();
    if (state.kioskDrawerOpen) renderKioskDrawer();
  }

  function setKioskDrawerOpen(open) {
    state.kioskDrawerOpen = open;
    if (open) closeAllSideDrawers("kiosk");
    $("#kiosk-drawer").classList.toggle("hidden", !open);
    if (open) renderKioskDrawer();
  }

  function renderKioskDrawer() {
    const sp = activeSpace();
    const visibleCnt = state.currentTiles.filter((t) => !t.isClearing && !t.isToothGap).length;
    const fmt = formatFilterSummary(sp);
    $("#kd-space-summary").textContent = `${sp.name} · ${visibleCnt} Karten${fmt ? ` (${fmt})` : ""}`;

    const pl = activePlaylist();
    state.activePlaylistId = pl.id;
    $("#pl-select").innerHTML = state.playlists
      .map((p) => `<option value="${esc(p.id)}" ${p.id === pl.id ? "selected" : ""}>${esc(shortLabel(p.name, 26))} (${(p.items || []).length})</option>`)
      .join("");
    $("#pl-name-inp").value = pl.name || "";
    $("#pl-item-count").textContent = String((pl.items || []).length);
    $("#btn-pl-delete").disabled = state.playlists.length <= 1;

    const host = $("#pl-items");
    if (!(pl.items || []).length) {
      host.innerHTML = `<div class="cd-empty">Noch keine Stationen — klicke oben auf <strong>+ Karte aus Mitte</strong> oder im Karten-Reader auf <strong>+ Playlist</strong>.</div>`;
      return;
    }
    host.innerHTML = pl.items
      .map((bid, i) => {
        const c = DATA.cards.find((x) => x.id === bid);
        const title = c ? c.title : bid;
        const sub = c ? `${c.author} · ${c.cluster}` : "Lokal";
        const col = c ? c.color : sp.color;
        const isNow = state.kiosk.active && state.kiosk.activeBaseId === bid;
        return `
        <div class="pl-stop-row ${isNow ? "is-now" : ""}" style="--sc:${esc(col)}">
          <span class="mono sm muted">${i + 1}.</span>
          <div class="pl-stop-meta">
            <div class="pl-stop-title">${esc(shortLabel(title, 42))}</div>
            <div class="mono sm muted">${esc(sub)}</div>
          </div>
          <div style="display:flex;gap:3px;flex-shrink:0;">
            <button type="button" class="cm-fmt-btn" data-pl-go="${esc(bid)}" title="Zu dieser Station fliegen">Hin</button>
            <button type="button" class="cm-fmt-btn" data-pl-mv="${i}:-1" ${i === 0 ? "disabled" : ""}>↑</button>
            <button type="button" class="cm-fmt-btn" data-pl-mv="${i}:1" ${i === pl.items.length - 1 ? "disabled" : ""}>↓</button>
            <button type="button" class="ts-del" data-pl-rm="${i}" title="Entfernen">×</button>
          </div>
        </div>`;
      })
      .join("");
  }

  function updateKioskDockUi() {
    const k = state.kiosk;
    const dock = $("#kiosk-dock");
    if (!dock) return;
    dock.classList.toggle("hidden", !k.active);
    const topBtn = $("#btn-kiosk-drawer");
    if (topBtn) topBtn.classList.toggle("primary", k.active);
    updateMoreMenuDot();
    if (!k.active) return;

    const cur = k.stops[k.idx];
    const card = cur ? DATA.cards.find((c) => c.id === cur.baseId) : null;
    const lbl = card ? shortLabel(card.author || card.title, 20) : "Station";
    $("#kd-dot").classList.toggle("paused", k.paused);
    $("#kd-status").textContent = k.paused
      ? `Pausiert (du steuerst) · ${k.idx + 1}/${k.stops.length} · ${lbl}`
      : `Kiosk · ${k.idx + 1}/${k.stops.length} · ${lbl}`;
    $("#btn-kd-playpause").textContent = k.paused ? "Weiter" : "Pause";
    $("#btn-kd-audio").classList.toggle("is-active", k.autoAudio);
    $$("#kd-speed-switch .seg-btn").forEach((b) => b.classList.toggle("active", Number(b.dataset.kdSec) === k.secPerStop));
    if (k.paused) $("#kd-prog-fill").style.width = "0%";
  }

  function highlightKioskActiveTile() {
    const bid = state.kiosk.active ? state.kiosk.activeBaseId : null;
    $$("#grid-tiles .tile").forEach((el) => {
      el.classList.toggle("is-kiosk-active", !!(bid && el.dataset.baseId === bid));
    });
  }

  function gotoKioskStop(index) {
    const k = state.kiosk;
    if (!k.active || !k.stops.length) return;
    k.idx = ((index % k.stops.length) + k.stops.length) % k.stops.length;
    const stop = k.stops[k.idx];
    k.activeBaseId = stop.baseId;
    k.stopStartedAt = Date.now();
    ENG.stopAudio();

    const card = DATA.cards.find((c) => c.id === stop.baseId);
    const spNow = activeSpace();
    if (stop.spaceId && stop.spaceId !== spNow.id && state.spaces.some((s) => s.id === stop.spaceId)) {
      state.activeSpaceId = stop.spaceId;
    } else if (card && !(spNow.sources || []).includes(card.pool)) {
      const targetSp = findNativeSpaceForCard(card, spNow);
      if (targetSp && targetSp.id !== spNow.id) state.activeSpaceId = targetSp.id;
    }
    state.diveStack = [];
    state.floorZ = 0;
    state.inlineForgeOpen = false;
    renderGrid();

    const landed = state.currentTiles.find((t) => t.baseId === stop.baseId);
    if (landed) {
      state.target.x = landed.wx;
      state.target.y = landed.wy;
      state.targetZoom = 1.0;
      state.vel.x = state.vel.y = 0;
      if (k.autoAudio && !k.paused && Array.isArray(landed.blocks)) {
        const audioBlk = landed.blocks.find((b) => b.type === "audio");
        if (audioBlk) ENG.togglePlayAudio(`kiosk::${landed.uid}`, audioBlk);
      }
    }
    highlightKioskActiveTile();
    updateKioskDockUi();
    if (state.kioskDrawerOpen) renderKioskDrawer();
  }

  function scheduleKioskTicker() {
    clearInterval(state.kiosk.timerId);
    state.kiosk.timerId = setInterval(() => {
      const k = state.kiosk;
      if (!k.active || k.paused) return;
      const elapsed = Date.now() - k.stopStartedAt;
      const dur = k.secPerStop * 1000;
      const pct = clamp((elapsed / dur) * 100, 0, 100);
      const fill = $("#kd-prog-fill");
      if (fill) fill.style.width = `${pct.toFixed(1)}%`;
      if (elapsed >= dur) {
        gotoKioskStop(k.idx + 1);
      }
    }, 120);
  }

  function startKiosk(mode = "space") {
    const sp = activeSpace();
    let stops = [];
    if (mode === "playlist") {
      const pl = activePlaylist();
      stops = (pl.items || [])
        .map((bid) => {
          const c = DATA.cards.find((x) => x.id === bid);
          if (!c) return null;
          const nativeSp = findNativeSpaceForCard(c, sp);
          return { baseId: c.id, spaceId: nativeSp.id };
        })
        .filter(Boolean);
    } else {
      stops = state.currentTiles
        .filter((t) => !t.isClearing && !t.isToothGap)
        .map((t) => ({ baseId: t.baseId, spaceId: sp.id }));
    }
    if (!stops.length) {
      toast(mode === "playlist" ? "Diese Playlist hat noch keine Stationen" : "Keine sichtbaren Karten für den Kiosk (Filter prüfen)");
      return;
    }
    setKioskDrawerOpen(false);
    state.kiosk.active = true;
    state.kiosk.paused = false;
    state.kiosk.mode = mode;
    state.kiosk.stops = stops;
    state.kiosk.idx = 0;
    gotoKioskStop(0);
    scheduleKioskTicker();
    toast(mode === "playlist" ? `Playlist „${activePlaylist().name}“ im Kiosk gestartet` : `Kiosk-Modus für „${sp.name}“ gestartet`);
  }

  function pauseKiosk(byUser = false) {
    if (!state.kiosk.active || state.kiosk.paused) return;
    state.kiosk.paused = true;
    ENG.stopAudio();
    updateKioskDockUi();
    if (byUser) toast("Kiosk pausiert — du steuerst das Brett");
  }

  function resumeKiosk() {
    if (!state.kiosk.active) return;
    state.kiosk.paused = false;
    state.kiosk.stopStartedAt = Date.now();
    gotoKioskStop(state.kiosk.idx);
    scheduleKioskTicker();
  }

  function stopKiosk() {
    clearInterval(state.kiosk.timerId);
    state.kiosk.timerId = null;
    state.kiosk.active = false;
    state.kiosk.paused = false;
    state.kiosk.activeBaseId = null;
    ENG.stopAudio();
    highlightKioskActiveTile();
    updateKioskDockUi();
    if (state.kioskDrawerOpen) renderKioskDrawer();
  }

  const BASE_CLEAN_STYLE = {
    bg: "#fbf8f1",
    ink: "#1c2421",
    accent: "#368470",
    pattern: "none",
    border: "clean",
    font: "editorial",
    width: "magazine",
    stamp: "",
    stampTilt: "flat",
    stampAngle: 0,
    tileMode: "card",
    fontSize: 15,
    lineHeight: 1.55,
    tracking: 0,
    pad: 24,
    radius: 14,
    borderWidth: null,
    shadowX: null,
    shadowY: null,
    customCss: "",
    bgImageBlobCid: null,
    bgImageUrl: "",
    bgImageFit: "cover", // "cover" | "repeat" | "contain"
    bgImageDim: 38, // 0..85 % overlay veil (0 = full blazing raw poster/legend!)
    customFontCid: null,
    customFontFamily: "",
    customFontLabel: "",
  };

  function resolveBgImageUrl(st) {
    if (!st) return "";
    if (st.bgImageBlobCid && state.blobUrls[st.bgImageBlobCid]) return state.blobUrls[st.bgImageBlobCid];
    const u = String(st.bgImageUrl || "").trim();
    if (/^(https?:\/\/|blob:)/i.test(u)) return u;
    return "";
  }

  function bgImageCls(st) {
    const u = resolveBgImageUrl(st);
    if (!u) return "";
    const fit = ["cover", "repeat", "contain"].includes(st.bgImageFit) ? st.bgImageFit : "cover";
    return `has-bg-image bgfit-${fit}`;
  }

  function bgImageCssVars(st) {
    const u = resolveBgImageUrl(st);
    if (!u) return "";
    const safeU = u.replace(/'/g, "%27").replace(/"/g, "%22");
    const dim = clamp(Number(st.bgImageDim ?? 38), 0, 85);
    return `--cs-bg-img:url('${safeU}');--cs-bg-dim:${dim}%`;
  }

  async function hydrateBlobCid(cid) {
    if (!cid || state.blobUrls[cid]) return false;
    const url = await ENG.getBlobUrl(cid);
    if (url) {
      state.blobUrls[cid] = url;
      return true;
    }
    return false;
  }

  const SAFE_CSS_PROP_RE = /^(background|background-color|background-image|background-size|background-position|color|border|border-[a-z-]+|outline|outline-[a-z-]+|box-shadow|text-shadow|letter-spacing|word-spacing|text-transform|text-decoration|text-align|font-size|font-weight|font-style|font-family|line-height|writing-mode|clip-path|filter|backdrop-filter|transform|opacity|mix-blend-mode|padding|padding-[a-z-]+|margin|margin-[a-z-]+|gap|border-radius|max-width|aspect-ratio|object-fit)$/;
  const UNSAFE_CSS_VAL_RE = /(url\s*\(|@import|expression\s*\(|javascript:|behavior:|binding:|data:|<|>|\\)/i;

  function sanitizeSafeCss(raw) {
    if (!raw || typeof raw !== "string") return "";
    const out = [];
    for (const part of raw.slice(0, 600).split(";")) {
      const idx = part.indexOf(":");
      if (idx <= 0) continue;
      const prop = part.slice(0, idx).trim().toLowerCase();
      const val = part.slice(idx + 1).trim();
      if (!val || !SAFE_CSS_PROP_RE.test(prop) || UNSAFE_CSS_VAL_RE.test(val)) continue;
      out.push(`${prop}:${val}`);
    }
    return out.join(";");
  }

  function buildSheetInlineStyle(st) {
    const parts = [
      `--cs-bg:${st.bg}`,
      `--cs-ink:${st.ink}`,
      `--cs-accent:${st.accent}`,
      `font-size:${clamp(Number(st.fontSize || 15), 12, 22)}px`,
      `line-height:${clamp(Number(st.lineHeight || 1.55), 1.15, 2.0)}`,
      `letter-spacing:${clamp(Number(st.tracking || 0), -0.04, 0.16)}em`,
      `padding:${clamp(Number(st.pad ?? 24), 10, 44)}px`,
      `border-radius:${clamp(Number(st.radius ?? 14), 0, 28)}px`,
    ];
    if (st.borderWidth !== null && st.borderWidth !== undefined && st.borderWidth !== "") {
      parts.push(`border-width:${clamp(Number(st.borderWidth), 0, 6)}px`);
    }
    if (
      (st.shadowX !== null && st.shadowX !== undefined && Number(st.shadowX) !== 0) ||
      (st.shadowY !== null && st.shadowY !== undefined && Number(st.shadowY) !== 0)
    ) {
      parts.push(`box-shadow:${clamp(Number(st.shadowX || 0), -12, 14)}px ${clamp(Number(st.shadowY || 0), -12, 14)}px 0 ${st.accent}`);
    }
    const bgV = bgImageCssVars(st);
    if (bgV) parts.push(bgV);
    if (st.customFontFamily && SAFE_FONT_FAM_RE.test(st.customFontFamily)) {
      parts.push(`font-family:'${st.customFontFamily}', var(--sans)`);
    }
    const safe = sanitizeSafeCss(st.customCss);
    if (safe) parts.push(safe);
    return parts.join(";");
  }

  function buildTileCustomCssVars(cs) {
    const parts = [
      `--cs-bg:${cs.bg}`,
      `--cs-ink:${cs.ink}`,
      `--cs-accent:${cs.accent}`,
    ];
    if (cs.radius !== null && cs.radius !== undefined && cs.tileMode !== "mosaic") {
      parts.push(`border-radius:${clamp(Number(cs.radius), 0, 28)}px`);
    }
    if (cs.tracking) parts.push(`letter-spacing:${clamp(Number(cs.tracking), -0.04, 0.16)}em`);
    if (cs.customFontFamily && SAFE_FONT_FAM_RE.test(cs.customFontFamily)) {
      parts.push(`font-family:'${cs.customFontFamily}', var(--sans)`);
    }
    const bgV = bgImageCssVars(cs);
    if (bgV) parts.push(bgV);
    const safe = sanitizeSafeCss(cs.customCss);
    if (safe) parts.push(safe);
    return parts.join(";") + ";";
  }

  function buildBlockCadRender(b) {
    const cad = b && b.cad && typeof b.cad === "object" ? b.cad : null;
    if (!cad) return { hasCad: false, cls: "", style: "" };
    const cls = [];
    const parts = [];
    if (cad.bg && /^#[0-9a-f]{6}$/i.test(cad.bg)) {
      cls.push("has-custom-style");
      parts.push(`--cs-bg:${cad.bg}`);
      parts.push(`background-color:${cad.bg}`);
    }
    if (cad.ink && /^#[0-9a-f]{6}$/i.test(cad.ink)) {
      parts.push(`--cs-ink:${cad.ink}`);
      parts.push(`color:${cad.ink}`);
    }
    if (cad.accent && /^#[0-9a-f]{6}$/i.test(cad.accent)) {
      parts.push(`--cs-accent:${cad.accent}`);
    }
    if (cad.pattern && cad.pattern !== "none") cls.push(`pat-${cad.pattern}`);
    if (typeof cad.pad === "number") parts.push(`padding:${clamp(cad.pad, 0, 36)}px`);
    if (typeof cad.radius === "number") parts.push(`border-radius:${clamp(cad.radius, 0, 28)}px`);
    if (typeof cad.borderW === "number") {
      parts.push(`border:${clamp(cad.borderW, 0, 6)}px solid ${cad.accent || "var(--border-strong)"}`);
    }
    if (typeof cad.rotate === "number" && Math.abs(cad.rotate) > 0.05) {
      parts.push(`transform:rotate(${clamp(cad.rotate, -4.5, 4.5)}deg)`);
    }
    if (typeof cad.opacity === "number" && cad.opacity < 100) {
      parts.push(`opacity:${(clamp(cad.opacity, 30, 100) / 100).toFixed(2)}`);
    }
    if (cad.align && ["left", "center", "right"].includes(cad.align)) {
      parts.push(`text-align:${cad.align}`);
    }
    const safe = sanitizeSafeCss(cad.customCss);
    if (safe) parts.push(safe);
    const hasCad = parts.length > 0 || cls.length > 0;
    if (hasCad) cls.push("has-block-cad");
    return { hasCad, cls: cls.join(" "), style: parts.join(";") };
  }

  function hslToHex(h, s, l) {
    s /= 100;
    l /= 100;
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return "#" + [f(0), f(8), f(4)].map((x) => Math.round(255 * x).toString(16).padStart(2, "0")).join("");
  }

  function generateRandomFreeStyle() {
    const dark = Math.random() < 0.5;
    const h = Math.floor(Math.random() * 360);
    const bg = hslToHex(h, dark ? 22 + Math.random() * 24 : 24 + Math.random() * 30, dark ? 9 + Math.random() * 10 : 88 + Math.random() * 8);
    const ink = dark ? hslToHex((h + 25) % 360, 28, 92) : hslToHex((h + 180) % 360, 20, 12);
    const accent = hslToHex((h + 110 + Math.random() * 120) % 360, 62 + Math.random() * 25, dark ? 64 : 44);
    const pats = ["none", "grain", "halftone", "grid", "stripes", "crt"];
    const bdrs = ["clean", "zine", "double", "dashed", "bleed"];
    const fonts = ["editorial", "modern", "mono", "poster"];
    const modes = ["card", "poster", "mosaic"];
    return {
      bg,
      ink,
      accent,
      pattern: pats[Math.floor(Math.random() * pats.length)],
      border: bdrs[Math.floor(Math.random() * bdrs.length)],
      font: fonts[Math.floor(Math.random() * fonts.length)],
      tileMode: modes[Math.floor(Math.random() * modes.length)],
      stampTilt: Math.random() < 0.5 ? "tilt" : "flat",
    };
  }

  function saveStyleToDrawer(label, styleObj) {
    const clean = normalizeCardStyle(styleObj);
    const name = shortLabel(String(label || clean.stamp || `Stil ${state.savedStyles.length + 1}`).trim() || "Mein Stil", 20);
    const id = `st-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`;
    state.savedStyles.unshift({ id, label: name, style: clean });
    state.savedStyles = state.savedStyles.slice(0, 12);
    persistSavedStyles();
  }

  function isDarkHex(hex) {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || "").trim());
    if (!m) return false;
    const [r, g, b] = [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
    return (0.299 * r + 0.587 * g + 0.114 * b) < 132;
  }

  function normalizeCardStyle(st) {
    const raw = st && typeof st === "object" ? st : {};
    const validHex = (v, fb) => (/^#[0-9a-f]{6}$/i.test(String(v || "").trim()) ? String(v).trim() : fb);
    const stampTilt = raw.stampTilt === "tilt" ? "tilt" : "flat";
    const stampAngle =
      typeof raw.stampAngle === "number" ? clamp(raw.stampAngle, -18, 18) : stampTilt === "tilt" ? -4 : 0;
    return {
      bg: validHex(raw.bg, BASE_CLEAN_STYLE.bg),
      ink: validHex(raw.ink, BASE_CLEAN_STYLE.ink),
      accent: validHex(raw.accent, BASE_CLEAN_STYLE.accent),
      pattern: ["none", "grain", "halftone", "grid", "stripes", "crt"].includes(raw.pattern) ? raw.pattern : BASE_CLEAN_STYLE.pattern,
      border: ["clean", "zine", "double", "dashed", "bleed"].includes(raw.border) ? raw.border : BASE_CLEAN_STYLE.border,
      font: ["editorial", "modern", "mono", "poster"].includes(raw.font) ? raw.font : BASE_CLEAN_STYLE.font,
      width: ["focus", "magazine", "wide"].includes(raw.width) ? raw.width : "magazine",
      stamp: typeof raw.stamp === "string" ? raw.stamp.slice(0, 24) : "",
      stampTilt,
      stampAngle,
      tileMode: ["card", "poster", "mosaic"].includes(raw.tileMode) ? raw.tileMode : BASE_CLEAN_STYLE.tileMode,
      fontSize: typeof raw.fontSize === "number" ? clamp(raw.fontSize, 12, 22) : 15,
      lineHeight: typeof raw.lineHeight === "number" ? clamp(raw.lineHeight, 1.15, 2.0) : 1.55,
      tracking: typeof raw.tracking === "number" ? clamp(raw.tracking, -0.04, 0.16) : 0,
      pad: typeof raw.pad === "number" ? clamp(raw.pad, 10, 44) : 24,
      radius: typeof raw.radius === "number" ? clamp(raw.radius, 0, 28) : 14,
      borderWidth: typeof raw.borderWidth === "number" ? clamp(raw.borderWidth, 0, 6) : null,
      shadowX: typeof raw.shadowX === "number" ? clamp(raw.shadowX, -12, 14) : null,
      shadowY: typeof raw.shadowY === "number" ? clamp(raw.shadowY, -12, 14) : null,
      customCss: typeof raw.customCss === "string" ? raw.customCss.slice(0, 600) : "",
      bgImageBlobCid: typeof raw.bgImageBlobCid === "string" && raw.bgImageBlobCid ? raw.bgImageBlobCid : null,
      bgImageUrl: typeof raw.bgImageUrl === "string" ? raw.bgImageUrl.slice(0, 400) : "",
      bgImageFit: ["cover", "repeat", "contain"].includes(raw.bgImageFit) ? raw.bgImageFit : "cover",
      bgImageDim: typeof raw.bgImageDim === "number" ? clamp(raw.bgImageDim, 0, 85) : 38,
      customFontCid: typeof raw.customFontCid === "string" && raw.customFontCid ? raw.customFontCid : null,
      customFontFamily: typeof raw.customFontFamily === "string" && SAFE_FONT_FAM_RE.test(raw.customFontFamily) ? raw.customFontFamily : "",
      customFontLabel: typeof raw.customFontLabel === "string" ? raw.customFontLabel.slice(0, 24) : "",
    };
  }

  function applyRoomStyle(sp) {
    const vp = $("#grid-viewport");
    if (!vp) return;
    vp.classList.remove("has-room-style", "has-room-bg-img", "roomfit-repeat", "pat-none", "pat-grain", "pat-halftone", "pat-grid", "pat-stripes", "pat-crt");
    const rs = sp && sp.roomStyle;
    const roomImg = rs && rs.bgImageBlobCid && state.blobUrls[rs.bgImageBlobCid];
    if (!rs || (!rs.bg && (!rs.pattern || rs.pattern === "none") && !roomImg)) {
      vp.style.removeProperty("--room-bg");
      vp.style.removeProperty("--room-bg-img");
      vp.style.removeProperty("--cs-ink");
      vp.style.removeProperty("--cs-accent");
      return;
    }
    vp.classList.add("has-room-style");
    const isDarkTheme = document.body.classList.contains("dark");
    if (rs.bg && !(isDarkTheme && !isDarkHex(rs.bg))) {
      vp.style.setProperty("--room-bg", rs.bg);
      vp.style.setProperty("--cs-ink", isDarkHex(rs.bg) ? "#f2f0eb" : "#1a1f1d");
    } else {
      vp.style.removeProperty("--room-bg");
      vp.style.removeProperty("--cs-ink");
    }
    vp.style.setProperty("--cs-accent", sp.color || "#368470");
    if (roomImg) {
      vp.classList.add("has-room-bg-img");
      if (rs.bgImageFit === "repeat") vp.classList.add("roomfit-repeat");
      vp.style.setProperty("--room-bg-img", `url("${roomImg.replace(/"/g, "%22")}")`);
    } else {
      vp.style.removeProperty("--room-bg-img");
      if (rs.pattern && rs.pattern !== "none") vp.classList.add(`pat-${rs.pattern}`);
    }
  }

  function defaultStarterForgeDoc() {
    return {
      id: "forge-starter-1",
      title: "Release-Breakdown: Cover-Design, Workflow & Song vom Kollegen",
      subtitle: "Wie wir das Grafikdesign zum neuen Analog-Release gebaut haben — vom ersten Bleistift-Raster bis zum fertigen Cover, direkt mit dem Song im Ohr.",
      tags: ["design", "audio", "handwerk", "dsp"],
      visibility: "local",
      style: {
        bg: "#f5f0e1",
        ink: "#151515",
        accent: "#c84b31",
        pattern: "grain",
        border: "zine",
        font: "editorial",
        width: "magazine",
        stamp: "RISO #04",
        stampTilt: "tilt",
        tileMode: "poster",
      },
      seeding: true,
      seedCount: 1,
      bricks: [
        {
          type: "audio",
          label: "Release-Track vom Kollegen (Tarek · ZDF Analog Master)",
          durationSec: 36,
          startSec: 8,
          endSec: 22,
          synthPreset: "zdf",
          originBaseId: "wk-zdf-rust",
          originAuthor: "Tarek",
          originCid: makeCid("wk-zdf-rustZero-Delay Feedback Filter in 90 Zeilen Rust — ohne Zipper-Noise"),
        },
        {
          type: "gallery",
          layout: "strip", // "strip" | "grid" | "large"
          items: [
            { svgScene: "sketch", caption: "01 Bleistift-Skizze & Proportionen" },
            { svgScene: "grid-typo", caption: "02 Raster-System & Farbfelder" },
            { svgScene: "riso-proof", caption: "03 Risograph-Überdruck Test" },
            { svgScene: "final-cover", caption: "04 Finales Release-Cover (300 dpi)" },
          ],
        },
        {
          type: "quote",
          span: "half",
          text: "Has anyone solved the 1-sample feedback delay in 4-pole ladders without running at 8x oversampling?",
          originBaseId: "wk-forum-2007",
          originAuthor: "mystran · music-dsp (2007)",
          originCid: makeCid("wk-forum-2007Re: Cheap non-linear zero-delay ladder filter (music-dsp Archiv 2007)"),
          originColor: "#967448",
          note: "Markierter Ausschnitt aus dem 2007er Foren-Thread",
        },
        {
          type: "steps",
          span: "half",
          heading: "Prozess & Workflow-Schritte",
          steps: [
            "Gemeinsame Hörsession auf Tareks rohem Analog-Master — Stimmung direkt als Farbzirkel notiert [1].",
            "Geometrisches Raster im 12-Spalten-System aufgebaut und auf 4 Risograph-Farben reduziert.",
            "Alle 4 Prozess-Frames liegen lokal auf unserer Platte (blake3-Chunks) — sobald der Post poppt, seedet der Schwarm automatisch mit.",
          ],
          tools: ["Blender 5.3", "darktable", "Scribus", "Ardour"],
        },
        {
          type: "text",
          heading: "Warum wir es wieder als eigenen Blog bauen",
          text: "Statt 10 Bilder totkomprimiert in einen Werbe-Carousel zu werfen, bleibt hier **jedes Bild verlustfrei**, der Song vom Kollegen [1] läuft direkt mit und jedes Zitat [2] führt per Klick exakt zurück an die markierte Stelle im Original-Post.",
        },
      ],
      citations: [
        {
          baseId: "wk-zdf-rust",
          cid: makeCid("wk-zdf-rustZero-Delay Feedback Filter in 90 Zeilen Rust — ohne Zipper-Noise"),
          author: "Tarek",
          title: "Zero-Delay Feedback Filter in 90 Zeilen Rust — ohne Zipper-Noise",
          cluster: "Audio & DSP",
          color: "#3d6b7d",
          url: "",
          note: "Release-Audio & Sounddesign",
          visibility: "public",
        },
        {
          baseId: "wk-forum-2007",
          cid: makeCid("wk-forum-2007Re: Cheap non-linear zero-delay ladder filter (music-dsp Archiv 2007)"),
          author: "mystran · music-dsp (2007)",
          title: "Re: Cheap non-linear zero-delay ladder filter (music-dsp Archiv 2007)",
          cluster: "Audio & DSP",
          color: "#967448",
          url: "",
          note: "Markiertes Live-Zitat (Thread #4821)",
          visibility: "public",
        },
      ],
      updatedAt: Date.now(),
    };
  }

  function normalizeForgeDoc(doc) {
    if (!doc) return defaultStarterForgeDoc();
    doc.style = normalizeCardStyle(doc.style);
    if (typeof doc.seeding !== "boolean") doc.seeding = true;
    if (typeof doc.seedCount !== "number") doc.seedCount = 1;
    // Migrate legacy sections[] docs seamlessly into canonical bricks[]
    if (!Array.isArray(doc.bricks)) {
      doc.bricks = (doc.sections || [{ heading: "Einleitung", body: "" }]).map((s) => ({
        type: "text",
        heading: s.heading || "",
        text: s.body || "",
      }));
    }
    if (!doc.bricks.length) doc.bricks.push({ type: "text", heading: "", text: "" });
    doc.citations ||= [];
    return doc;
  }

  function ensureForgeDocs() {
    if (!state.forgeDocs.length) {
      const starter = defaultStarterForgeDoc();
      starter.isStarter = true;
      state.forgeDocs = [starter];
    }
    if (!state.activeForgeId || !state.forgeDocs.some((d) => d.id === state.activeForgeId)) {
      state.activeForgeId = state.forgeDocs[0].id;
    }
    const found = state.forgeDocs.find((d) => d.id === state.activeForgeId) || state.forgeDocs[0];
    return normalizeForgeDoc(found);
  }

  // Ensures a clean, unpublished working Forge draft when silently staging passages (prevents eternal Clip Graveyard!)
  function ensureWorkingForgeDraft() {
    const cur = ensureForgeDocs();
    if (!cur.publishedAt && !cur.isStarter) return cur;
    const sp = activeSpace();
    const fresh = normalizeForgeDoc({
      id: `forge-${Date.now().toString(36)}`,
      title: "",
      subtitle: "",
      tags: Object.keys(flattenedTags(sp)).slice(0, 2),
      visibility: "local",
      style: forgeStyleFromActiveDisplayLens(sp.color),
      seeding: true,
      seedCount: 1,
      bricks: [{ type: "text", heading: "", text: "" }],
      citations: [],
      updatedAt: Date.now(),
    });
    state.forgeDocs.unshift(fresh);
    state.activeForgeId = fresh.id;
    ENG.saveForgeDoc(fresh);
    return fresh;
  }

  // ==================== PULL-BASED DISCUSSION & INTERACTION TRACE ("DEINE SPUR") ====================
  function getCardTraceSummary(baseId) {
    const replies = DATA.cards.filter((x) => x.replyTo && x.replyTo.baseId === baseId);
    const myReplies = replies.filter((r) => r.isUserLocal);
    const curDoc = state.forgeDocs.find((d) => d.id === state.activeForgeId);
    const inForgeDraft = !!(
      curDoc &&
      !curDoc.publishedAt &&
      !curDoc.isStarter &&
      ((curDoc.citations || []).some((c) => c.baseId === baseId) ||
        (curDoc.bricks || []).some((b) => b.originBaseId === baseId))
    );
    const isSaved = !!state.savedByBaseId[baseId];
    const isPinned = Object.values(state.pinsBySpace).some((arr) => (arr || []).some((p) => p.baseId === baseId));
    const seenRec = Object.values(state.seenByCid).find((s) => s.baseId === baseId) || null;
    return {
      replies,
      myReplies,
      totalReplies: replies.length,
      otherRepliesCount: replies.length - myReplies.length,
      inForgeDraft,
      isSaved,
      isPinned,
      seenRec,
    };
  }

  function collectTraceThreads() {
    const byAnchor = new Map();
    for (const c of DATA.cards) {
      if (!c.replyTo || !c.replyTo.baseId) continue;
      const aid = c.replyTo.baseId;
      if (!byAnchor.has(aid)) byAnchor.set(aid, []);
      byAnchor.get(aid).push(c);
    }
    const threads = [];
    for (const [aid, replies] of byAnchor.entries()) {
      const anchor = DATA.cards.find((x) => x.id === aid);
      if (!anchor) continue;
      const myReplies = replies.filter((r) => r.isUserLocal);
      const sorted = [...replies].sort((a, b) => (a.minutesAgo || 0) - (b.minutesAgo || 0));
      threads.push({
        anchor,
        replies: sorted,
        myReplies,
        hasUserReply: myReplies.length > 0,
        latest: sorted[0] || null,
      });
    }
    // User's own discussions first, then active discussions on the board!
    return threads.sort((a, b) => Number(b.hasUserReply) - Number(a.hasUserReply) || b.replies.length - a.replies.length);
  }

  function updateTraceBadge() {
    const pill = $("#trace-count");
    if (!pill) return;
    const threads = collectTraceThreads();
    const myDiscCount = threads.filter((t) => t.hasUserReply).length;
    const pendingCare = allCareRepairs().filter((x) => !x.rep.accepted).length;
    const total = (myDiscCount || threads.length) + pendingCare;
    pill.textContent = String(total);
    pill.classList.toggle("hidden", total === 0);
  }

  function setTraceDrawerOpen(open) {
    state.traceDrawerOpen = open;
    if (open) closeAllSideDrawers("trace");
    const td = $("#trace-drawer");
    if (td) td.classList.toggle("hidden", !open);
    const tb = $("#btn-trace-drawer");
    if (tb) tb.classList.toggle("is-active", open);
    if (open) renderTraceDrawer();
  }

  function renderTraceDrawer() {
    const listEl = $("#td-list");
    if (!listEl) return;
    $$("#td-tabs .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.tdTab === state.traceTab));

    const careList = allCareRepairs();
    const openCareCount = careList.filter((x) => x.rep.incoming && !x.rep.accepted).length;
    const carePill = $("#td-care-count");
    if (carePill) {
      carePill.textContent = String(careList.length);
      carePill.classList.toggle("hidden", !careList.length);
    }

    if (state.traceTab === "care") {
      if (!careList.length) {
        listEl.innerHTML = `<div class="cd-empty">Noch keine Link-Pflege — öffne eine Karte mit defektem Quellen-Link und reiche eine <strong>Link-Reparatur</strong> ein.</div>`;
        return;
      }
      listEl.innerHTML = careList
        .map(({ baseId, card, rep }) => {
          const linkObj = getCardOutgoingLinks(card).find((l) => l.id === rep.linkId);
          return `
          <div class="trace-card is-care-card" style="--tc:${esc(card.color || "#368470")}">
            <div class="trace-card-head">
              <span class="trace-card-title">${esc(shortLabel(card.title, 40))}</span>
              <span class="t-trace-chip ${rep.accepted ? "is-friend-deg" : "is-comment"}">${rep.accepted ? "Übernommen ✓" : rep.incoming ? "Neue Pflege" : "Eingereicht"}</span>
            </div>
            <div class="trace-card-meta">${esc(rep.by)} hat einen Link repariert${linkObj ? ` · ${esc(shortLabel(linkObj.label, 30))}` : ""}</div>
            ${rep.note ? `<div class="trace-reply-snip"><strong>${esc(rep.by)}:</strong> ${esc(rep.note)}</div>` : ""}
            <div class="care-url-line">
              <a href="${esc(rep.newUrl)}" target="_blank" rel="noopener noreferrer" class="mono sm" style="color:var(--accent);word-break:break-all;">↗ ${esc(rep.newUrl)}</a>
            </div>
            <div class="trace-card-foot" style="flex-wrap:wrap;gap:5px;">
              ${
                !rep.accepted
                  ? `<button type="button" class="btn primary sm" data-care-accept="${esc(baseId)}::${esc(rep.id)}">Reparatur übernehmen</button>`
                  : `<span class="mono sm" style="color:#2f7d65;">Aktiv als Mirror</span>`
              }
              <button type="button" class="btn sm ${rep.connected ? "ghost" : ""}" data-care-connect="${esc(baseId)}::${esc(rep.id)}">${rep.connected ? `Mit ${esc(rep.by)} verknüpft ✓` : `Bedanken & Austauschen`}</button>
              <button type="button" class="btn ghost sm" data-td-open="${esc(baseId)}">Karte öffnen</button>
            </div>
          </div>`;
        })
        .join("");
      return;
    }

    if (state.traceTab === "discussions") {
      const threads = collectTraceThreads();
      if (!threads.length) {
        listEl.innerHTML = `<div class="cd-empty">Noch keine Diskussionen — öffne eine Karte, markiere eine Stelle und klicke <strong>Antworten</strong>.</div>`;
        return;
      }
      listEl.innerHTML = threads
        .map((th) => {
          const mine = th.myReplies[0];
          const latestOther = th.replies.find((r) => !r.isUserLocal);
          return `
          <div class="trace-card" style="--tc:${esc(th.anchor.color || "#368470")}">
            <div class="trace-card-head">
              <span class="trace-card-title">${esc(shortLabel(th.anchor.title, 40))}</span>
              <span class="t-trace-chip ${th.hasUserReply ? "is-comment" : ""}">${th.hasUserReply ? "Du dabei" : "Thread"} · ${th.replies.length}</span>
            </div>
            <div class="trace-card-meta">${esc(th.anchor.author)} · ${esc(th.anchor.cluster)}</div>
            ${mine ? `<div class="trace-reply-snip"><strong>Du:</strong> ${esc(shortLabel(mine.body, 110))}</div>` : ""}
            ${latestOther ? `<div class="trace-reply-snip"><strong>${esc(shortLabel(latestOther.author, 18))}:</strong> ${esc(shortLabel(latestOther.body, 110))}</div>` : ""}
            <div class="trace-card-foot">
              <span class="mono sm muted">${th.replies.length} Antwort${th.replies.length === 1 ? "" : "en"} im Thread</span>
              <button type="button" class="btn sm" data-td-open="${esc(th.anchor.id)}">Auf Brett zeigen</button>
            </div>
          </div>`;
        })
        .join("");
      return;
    }

    if (state.traceTab === "interacted") {
      const seenIds = new Set();
      const entries = [];
      const addCard = (baseId, badge, cls = "") => {
        const c = DATA.cards.find((x) => x.id === baseId);
        if (!c) return;
        let hit = entries.find((e) => e.card.id === baseId);
        if (!hit) {
          hit = { card: c, badges: [] };
          entries.push(hit);
          seenIds.add(baseId);
        }
        if (!hit.badges.some((b) => b.label === badge)) hit.badges.push({ label: badge, cls });
      };
      const curDoc = state.forgeDocs.find((d) => d.id === state.activeForgeId);
      if (curDoc && !curDoc.publishedAt && !curDoc.isStarter) {
        for (const ct of curDoc.citations || []) addCard(ct.baseId, "In Forge", "is-forge");
        for (const br of curDoc.bricks || []) if (br.originBaseId) addCard(br.originBaseId, "In Forge", "is-forge");
      }
      for (const arr of Object.values(state.pinsBySpace)) {
        for (const p of arr || []) addCard(p.baseId, "Gepinnt", "is-comment");
      }
      for (const rec of Object.values(state.savedByBaseId)) addCard(rec.baseId, "Gemerkt", "");

      if (!entries.length) {
        listEl.innerHTML = `<div class="cd-empty">Noch keine Interaktionen — markiere Text für <strong>In Forge</strong>, pinne Karten oder klicke <strong>Merken</strong>.</div>`;
        return;
      }
      listEl.innerHTML = entries
        .map(
          (en) => `
        <div class="trace-card" style="--tc:${esc(en.card.color || "#368470")}">
          <div class="trace-card-head">
            <span class="trace-card-title">${esc(shortLabel(en.card.title, 42))}</span>
          </div>
          <div class="t-trace-row">
            ${en.badges.map((b) => `<span class="t-trace-chip ${b.cls}">${esc(b.label)}</span>`).join("")}
            <span class="trace-card-meta">${esc(en.card.author)}</span>
          </div>
          <div class="trace-card-foot">
            <span class="mono sm muted">${esc(en.card.cluster)}</span>
            <button type="button" class="btn sm" data-td-open="${esc(en.card.id)}">Auf Brett zeigen</button>
          </div>
        </div>`
        )
        .join("");
      return;
    }

    // "seen" reading trail
    const trail = Object.values(state.seenByCid).sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0));
    if (!trail.length) {
      listEl.innerHTML = `<div class="cd-empty">Noch keine gelesenen Karten — klicke eine Karte auf dem Brett auf, dann wächst deine Spur hier automatisch mit.</div>`;
      return;
    }
    listEl.innerHTML = trail
      .map(
        (t) => `
      <div class="trace-card" style="--tc:${esc(t.color || "#368470")}">
        <div class="trace-card-head">
          <span class="trace-card-title">${esc(shortLabel(t.title, 42))}</span>
          <span class="t-trace-chip">${t.count || 1}× gelesen</span>
        </div>
        <div class="trace-card-meta">${esc(t.author || "")} · ${esc(t.path || t.cluster || "")}</div>
        <div class="trace-card-foot">
          <span class="mono sm muted">${esc(t.cid || "")}</span>
          <button type="button" class="btn sm" data-td-open="${esc(t.baseId)}">Auf Brett zeigen</button>
        </div>
      </div>`
      )
      .join("");
  }

  function persistActiveForgeDoc() {
    const doc = ensureForgeDocs();
    doc.updatedAt = Date.now();
    ENG.saveForgeDoc(doc);
  }

  function setGalleryDrawerOpen(open, tab = null) {
    state.galleryDrawerOpen = open;
    if (tab) state.galleryTab = tab;
    if (open) closeAllSideDrawers("gallery");
    $("#forge-overlay").classList.toggle("hidden", !open);
    if (open) {
      ensureForgeDocs();
      renderGalleryDrawer();
      renderForgeCanvas();
    }
  }

  function setArchiveDrawerOpen(open) {
    state.archiveDrawerOpen = open;
    if (open) closeAllSideDrawers("archive");
    $("#archive-drawer").classList.toggle("hidden", !open);
    if (open) renderArchiveDrawer();
  }

  function flyToSavedOrTrailItem(baseId, spaceId) {
    closeAllSideDrawers();
    const card = DATA.cards.find((c) => c.id === baseId);
    if (card) {
      const targetSp = state.spaces.find((s) => s.id === spaceId && (s.sources || []).includes(card.pool)) || findNativeSpaceForCard(card, activeSpace());
      state.activeSpaceId = targetSp.id;
    } else if (spaceId && state.spaces.some((s) => s.id === spaceId)) {
      state.activeSpaceId = spaceId;
    }
    state.diveStack = [];
    state.floorZ = 0;
    state.lastExitBaseId = baseId;
    renderGrid("up");
    const landed = state.currentTiles.find((t) => t.baseId === baseId);
    state.cam.x = state.target.x = landed ? landed.wx : 0;
    state.cam.y = state.target.y = landed ? landed.wy : 0;
    state.vel.x = state.vel.y = 0;
    updateHudNow();
    if (landed) toast(`Wiedergefunden: „${shortLabel(landed.title, 30)}“`);
  }

  function forgeShelfItems() {
    const q = (state.forgeSearch || "").trim().toLowerCase();
    let list = [];
    if (state.galleryTab === "clips") {
      list = (state.collageTray || []).map((sn, idx) => ({
        baseId: sn.originBaseId,
        cid: sn.originCid || makeCid(sn.originBaseId + sn.sliceText),
        title: sn.sliceText || sn.originTitle,
        author: sn.originAuthor,
        cluster: sn.originCluster,
        color: sn.originColor || "#368470",
        spaceId: "",
        body: sn.originTitle || "",
        tags: sn.tags || [],
        url: "",
        visibility: sn.originVisibility || "public",
        canUnsave: false,
        clipIdx: idx,
        clipSnippet: sn,
        sub: `Clip · ${sn.originAuthor} · ${sn.originCluster}`,
      }));
    } else if (state.galleryTab === "saved") {
      list = Object.values(state.savedByBaseId)
        .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
        .map((s) => {
          const full = DATA.cards.find((c) => c.id === s.baseId);
          return {
            baseId: s.baseId,
            cid: s.cid,
            title: s.title,
            author: s.author,
            cluster: s.cluster,
            color: s.color,
            spaceId: s.spaceId || "",
            body: full ? full.body : s.artifact || "",
            tags: s.tags || (full && full.tags) || [],
            url: s.archiveUrl || (full && full.archiveUrl) || "",
            visibility: (full && full.visibility) || (full && full.pool === "freunde" ? "e2ee" : "public"),
            canUnsave: true,
            sub: `${s.author} · ${s.cluster}`,
          };
        });
    } else if (state.galleryTab === "trail") {
      list = Object.values(state.seenByCid)
        .sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0))
        .map((t) => {
          const full = DATA.cards.find((c) => c.id === t.baseId);
          return {
            baseId: t.baseId,
            cid: t.cid,
            title: t.title,
            author: t.author,
            cluster: t.cluster,
            color: t.color,
            spaceId: t.spaceId || "",
            body: full ? full.body : t.path || "",
            tags: t.tags || (full && full.tags) || [],
            url: t.archiveUrl || (full && full.archiveUrl) || "",
            visibility: (full && full.visibility) || (full && full.pool === "freunde" ? "e2ee" : "public"),
            canUnsave: false,
            sub: `${t.path || t.cluster} · ${t.count}×`,
          };
        });
    } else {
      list = DATA.cards.map((c) => ({
        baseId: c.id,
        cid: c.cid || makeCid(c.id + c.title),
        title: c.title,
        author: c.author,
        cluster: c.cluster,
        color: c.color,
        spaceId: "",
        body: c.body || "",
        tags: c.tags || [],
        url: c.archiveUrl || "",
        visibility: c.visibility || (c.pool === "freunde" ? "e2ee" : "public"),
        canUnsave: false,
        sub: `${c.source || c.cluster} · ${ENG.visibilityShort(c.visibility || (c.pool === "freunde" ? "e2ee" : "public"))}`,
      }));
    }
    if (!q) return list;
    return list.filter((it) =>
      `${it.title} ${it.author} ${it.cluster} ${(it.tags || []).join(" ")}`.toLowerCase().includes(q)
    );
  }

  function renderGalleryDrawer() {
    $$("#gd-tabs .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.gdTab === state.galleryTab));
    const clipsTabBtn = $("#gd-tab-clips");
    if (clipsTabBtn) {
      const cn = (state.collageTray || []).length;
      clipsTabBtn.textContent = cn ? `Clips (${cn})` : "Clips";
    }
    const listEl = $("#gd-list");
    const tw = flattenedTags(activeSpace());
    const doc = ensureForgeDocs();
    const items = forgeShelfItems();
    const nextRef = (doc.citations || []).length + 1;

    $("#gd-sub").textContent =
      state.galleryTab === "clips"
        ? `${items.length} Clips bereit zum Einbauen`
        : state.galleryTab === "saved"
        ? `${items.length} dauerhaft gemerkt (Bibliothek + Feed-Alben)`
        : state.galleryTab === "trail"
        ? `${items.length} Kieselsteine`
        : `${items.length} Funde im Lager`;

    if (!items.length) {
      const msg =
        state.galleryTab === "clips"
          ? "Noch keine Clips auf dem Arbeits-Tablett — klicke auf beliebigen Karten unten auf <strong>+ Clip</strong> oder markiere Text im Reader."
          : state.galleryTab === "saved"
          ? "Noch nichts gemerkt — klicke auf Karten oben rechts auf <strong>Merken</strong> (dauerhafte Bibliothek + Feed-Album) oder wechsle auf <strong>Alle</strong>."
          : state.galleryTab === "trail"
          ? "Deine Kieselstein-Spur füllt sich automatisch beim Lesen &amp; Reinzoomen."
          : "Keine passenden Funde für diesen Filter.";
      listEl.innerHTML = `<div class="cd-empty">${msg}</div>`;
      return;
    }

    const importAllClipsBar =
      state.galleryTab === "clips" && items.length > 0
        ? `<div style="margin-bottom:8px;">
            <button type="button" class="btn primary sm" data-forge-import-all-clips="1" style="width:100%;">${
              items.length === 1 ? "+ Clip in Artikel übernehmen" : `+ Alle ${items.length} Clips in Artikel übernehmen`
            }</button>
          </div>`
        : "";

    listEl.innerHTML =
      importAllClipsBar +
      items
      .map((it) => {
        const ring = buildTileRing(it, tw);
        const existingIdx = (doc.citations || []).findIndex((c) => c.baseId === it.baseId);
        const refNum = existingIdx >= 0 ? existingIdx + 1 : nextRef;
        const isClip = typeof it.clipIdx === "number";
        return `
        <div class="fs-card" draggable="true" data-drag-shelf-id="${esc(it.baseId)}" style="--sc:${esc(it.color)}" title="In den Artikel ziehen oder unten per Klick einfügen">
          <div class="fs-card-top">
            <span class="tdot is-ring" style="--c:${esc(it.color)};--ring:${esc(ring.css)}"></span>
            <div style="min-width:0;flex:1;">
              <div class="fs-card-title">${esc(shortLabel(it.title, 62))}</div>
              <div class="gd-item-meta">${esc(it.sub)} · ${esc(it.cid)}</div>
            </div>
            ${
              isClip
                ? `<button type="button" class="ts-del" data-forge-rm-clip="${it.clipIdx}" title="Clip vom Tablett entfernen">×</button>`
                : it.canUnsave
                ? `<button type="button" class="ts-del" data-gd-unsave="${esc(it.baseId)}" title="Aus Gemerkt entfernen">×</button>`
                : ""
            }
          </div>
          ${it.body ? `<div class="fs-card-snippet">${esc(it.body)}</div>` : ""}
          <div class="fs-card-acts">
            ${
              isClip
                ? `<button type="button" class="cm-fmt-btn" data-forge-drop-clip="${it.clipIdx}" title="Genau diesen Clip inkl. Provenienz-Zitat in den Artikel einfügen">+ In Artikel</button>`
                : `<button type="button" class="cm-fmt-btn" data-forge-drop="${esc(it.baseId)}" title="Als Baustein (Audio / Bild / klickbares Live-Zitat) in den Artikel einfügen">+ Brick</button>`
            }
            <button type="button" class="cm-fmt-btn" data-forge-cite="${esc(it.baseId)}" title="Fußnote [${refNum}] einfügen &amp; unten bei Quellen eintragen">+ [${refNum}]</button>
            ${it.canUnsave ? `<button type="button" class="cm-fmt-btn" data-gd-compare="${esc(it.baseId)}" title="Mitgespeicherte Feed-Gewichte dieses Albums gegen deine Basis vergleichen">Feed Δ</button>` : ""}
            <button type="button" class="cm-fmt-btn" data-gd-fly="${esc(it.baseId)}" data-gd-sp="${esc(it.spaceId)}">Hin</button>
          </div>
        </div>`;
      })
      .join("");
  }

  function resolveShelfOrCardItem(baseId) {
    const all = forgeShelfItems();
    const hit = all.find((x) => x.baseId === baseId);
    const full = DATA.cards.find((x) => x.id === baseId);
    if (!hit && !full) return null;
    const base = hit || {};
    return {
      baseId: (full && full.id) || base.baseId,
      cid: (full && full.cid) || base.cid || makeCid(baseId),
      title: (full && full.title) || base.title || "Quelle",
      author: (full && full.author) || base.author || "Autor",
      cluster: (full && full.cluster) || base.cluster || "Archiv",
      color: (full && full.color) || base.color || "#368470",
      body: (full && full.body) || base.body || "",
      tags: (full && full.tags) || base.tags || [],
      url: (full && full.archiveUrl) || base.url || "",
      coverUrl: (full && full.coverUrl) || null,
      blocks: (full && full.blocks) || null,
      visibility: (full && full.visibility) || base.visibility || (full && full.pool === "freunde" ? "e2ee" : "public"),
    };
  }

  function ensureCitationOnDoc(doc, item, note = "") {
    doc.citations ||= [];
    let idx = doc.citations.findIndex((c) => c.baseId === item.baseId);
    if (idx < 0) {
      doc.citations.push({
        baseId: item.baseId,
        cid: item.cid,
        author: item.author,
        title: item.title,
        cluster: item.cluster,
        color: item.color,
        url: item.url || "",
        note,
        visibility: item.visibility || "public",
      });
      idx = doc.citations.length - 1;
    }
    doc.tags = Array.from(new Set([...(doc.tags || []), ...(item.tags || []).slice(0, 2)])).slice(0, 6);
    return idx + 1;
  }

  function dropCardAsBrickIntoForge(baseId, insertIdx = null) {
    const doc = ensureForgeDocs();
    const item = resolveShelfOrCardItem(baseId);
    if (!item) return;

    const audioBlk = Array.isArray(item.blocks) && item.blocks.find((b) => b.type === "audio");
    const imgBlk = Array.isArray(item.blocks) && item.blocks.find((b) => b.type === "image");
    let newBrick;
    if (audioBlk) {
      newBrick = {
        type: "audio",
        label: audioBlk.label || item.title,
        durationSec: audioBlk.durationSec || 60,
        startSec: audioBlk.startSec || 0,
        endSec: audioBlk.endSec || 30,
        synthPreset: audioBlk.synthPreset || "tape",
        audioUrl: audioBlk.audioUrl || null,
        blobCid: audioBlk.blobCid || null,
        originBaseId: item.baseId,
        originAuthor: item.author,
        originCid: item.cid,
      };
      ensureCitationOnDoc(doc, item, "Eingebettetes Audio");
    } else if (imgBlk || item.coverUrl) {
      newBrick = {
        type: "gallery",
        layout: "strip",
        items: [
          {
            imageUrl: (imgBlk && imgBlk.imageUrl) || item.coverUrl || null,
            blobCid: (imgBlk && imgBlk.blobCid) || null,
            svgScene: (imgBlk && imgBlk.svgScene) || "canal",
            caption: (imgBlk && imgBlk.caption) || item.title,
            originBaseId: item.baseId,
          },
        ],
      };
      ensureCitationOnDoc(doc, item, "Eingebettetes Bild / Cover");
    } else {
      newBrick = {
        type: "quote",
        text: shortLabel(item.body || item.title, 220),
        originBaseId: item.baseId,
        originAuthor: item.author,
        originCid: item.cid,
        originColor: item.color,
        note: `Markiert aus „${shortLabel(item.title, 42)}“`,
      };
      ensureCitationOnDoc(doc, item, "Klickbares Live-Zitat");
    }

    if (insertIdx !== null && insertIdx >= 0 && insertIdx <= doc.bricks.length) {
      doc.bricks.splice(insertIdx, 0, newBrick);
    } else {
      doc.bricks.push(newBrick);
    }
    persistActiveForgeDoc();
    renderGalleryDrawer();
    renderForgeCanvas();
    toast(`Baustein von ${item.author} reingezogen & automatisch als Quelle vermerkt`);
  }

  function citeItemInForge(baseId) {
    const doc = ensureForgeDocs();
    const item = resolveShelfOrCardItem(baseId);
    if (!item) return;
    const refNum = ensureCitationOnDoc(doc, item, "");
    let textBrick = doc.bricks[state.activeForgeSecIdx];
    if (!textBrick || textBrick.type !== "text") {
      textBrick = doc.bricks.find((b) => b.type === "text");
    }
    if (!textBrick) {
      textBrick = { type: "text", heading: "Notizen", text: "" };
      doc.bricks.push(textBrick);
    }
    const sep = textBrick.text && !/\s$/.test(textBrick.text) ? " " : "";
    textBrick.text = `${textBrick.text || ""}${sep}[${refNum}]`;
    persistActiveForgeDoc();
    renderGalleryDrawer();
    renderForgeCanvas();
    toast(`Quelle [${refNum}] (${item.author}) zitiert & unten vermerkt`);
  }

  function renderBrickPreviewHtml(b, bi, doc) {
    if (b.type === "text") {
      return `
        <section id="wiki-sec-${bi}">
          ${b.heading ? `<h2 class="wiki-h2">${esc(b.heading)}</h2>` : ""}
          <div>${ENG.renderRichText(b.text || "")}</div>
        </section>`;
    }
    if (b.type === "audio") {
      const playKey = `forge::${doc.id}::${bi}`;
      const playing = ENG.isAudioPlaying(playKey);
      const dur = Math.max(1, Number(b.durationSec || 60));
      const sSec = clamp(Number(b.startSec || 0), 0, dur - 1);
      const eSec = clamp(Number(b.endSec || dur), sSec + 1, dur);
      const peaks = b.peaks || ENG.syntheticPeaks(doc.id + b.label, 42);
      return `
        <div class="cm-audio-box">
          <div class="cm-audio-top">
            <div>
              <strong style="font-size:13.5px;">${esc(b.label || "Song / Audio")}</strong>
              <div class="mono sm muted">${ENG.fmtTime(sSec)}–${ENG.fmtTime(eSec)}${b.originAuthor ? ` · von ${esc(b.originAuthor)}` : ""}</div>
            </div>
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              <button type="button" class="wf-play-btn ${playing ? "playing" : ""}" data-forge-play="${bi}">${playing ? "Stop" : "Play"}</button>
              ${b.originBaseId ? `<button type="button" class="live-quote-jump" data-gd-fly="${esc(b.originBaseId)}" data-gd-sp="">→ Zum Release-Post</button>` : ""}
            </div>
          </div>
          <div class="cm-audio-bars">${ENG.renderWaveformBars(peaks, dur, sSec, eSec)}</div>
        </div>`;
    }
    if (b.type === "gallery") {
      const cls = b.layout === "grid" ? "brick-gallery-grid" : b.layout === "large" ? "brick-gallery-large" : "brick-gallery-strip";
      const frames = (b.items || [])
        .map((im) => {
          const url = im.imageUrl || (im.blobCid ? state.blobUrls[im.blobCid] : null);
          const vis = url
            ? `<img src="${esc(url)}" alt="${esc(im.caption || "")}" loading="lazy" onerror="this.style.display='none'" />`
            : ENG.renderBuiltInScene(im.svgScene || "sketch");
          return `<figure class="bg-frame" style="margin:0;">${vis}${im.caption ? `<figcaption class="bg-frame-foot"><span>${esc(im.caption)}</span></figcaption>` : ""}</figure>`;
        })
        .join("");
      return `<div class="${cls}">${frames}</div>`;
    }
    if (b.type === "quote") {
      return `
        <blockquote class="live-quote-box" style="--fq-col:${esc(b.originColor || doc.style.accent)}">
          <div style="font-size:14.5px;line-height:1.5;">„${esc(b.text || "")}“</div>
          <div class="mono sm muted">— ${esc(b.originAuthor || "Quelle")}${b.note ? ` · ${esc(b.note)}` : ""}${b.originCid ? ` · ${esc(b.originCid)}` : ""}</div>
          ${b.originBaseId ? `<button type="button" class="live-quote-jump" data-gd-fly="${esc(b.originBaseId)}" data-gd-sp="">→ Zur markierten Stelle im Original-Post</button>` : ""}
        </blockquote>`;
    }
    if (b.type === "steps") {
      return `
        <section id="wiki-sec-${bi}">
          ${b.heading ? `<h2 class="wiki-h2">${esc(b.heading)}</h2>` : ""}
          <ol class="workflow-ol">${(b.steps || []).filter(Boolean).map((st) => `<li>${ENG.renderRichText(st)}</li>`).join("")}</ol>
          ${(b.tools || []).length ? `<div class="tool-chips">${b.tools.map((t) => `<span class="tool-chip">${esc(t)}</span>`).join("")}</div>` : ""}
        </section>`;
    }
    if (b.type === "code") {
      return `<pre class="cm-code"><code>${esc(b.code || "")}</code></pre>`;
    }
    return "";
  }

  function renderForgeCanvas() {
    const doc = ensureForgeDocs();
    const tw = flattenedTags(activeSpace());
    const st = doc.style;

    $("#forge-doc-select").innerHTML = state.forgeDocs
      .map((d) => `<option value="${esc(d.id)}" ${d.id === doc.id ? "selected" : ""}>${esc(shortLabel(d.title || "Unbenannt", 32))}</option>`)
      .join("");
    $$("#forge-view-switch .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.forgeView === state.forgeView));

    const provProxy = (doc.citations || []).map((c) => ({
      originBaseId: c.baseId,
      originAuthor: c.author,
      originVisibility: c.visibility,
    }));
    const guard = ENG.checkPublicAllowed(provProxy, DATA.cards);
    if (!guard.allowed && doc.visibility === "public") doc.visibility = "e2ee";

    const ring = buildTileRing({ tags: doc.tags || [], color: st.accent }, tw);
    const host = $("#forge-canvas");
    const sheetInlineStyle = buildSheetInlineStyle(st);
    const miniInlineStyle = buildTileCustomCssVars(st);
    const bgCls = bgImageCls(st);
    const hasBgImg = !!resolveBgImageUrl(st);
    const sheetCls = `opus-sheet has-custom-style pat-${st.pattern} bdr-${st.border} f-${st.font} w-${st.width} ${bgCls} ${state.forgeView === "preview" && state.forgeReaderCalm ? "reader-calm" : ""}`;
    const miniCls = `forge-tile-mini has-custom-style pat-${st.pattern} bdr-${st.border} f-${st.font} tm-${st.tileMode} ${bgCls}`;

    const savedChipsHtml = state.savedStyles.length
      ? state.savedStyles
          .map(
            (s) => `
          <span class="saved-style-chip" data-apply-saved-style="${esc(s.id)}" title="Deinen gespeicherten Stil anwenden">
            <span class="saved-style-swatch" style="--sw-bg:${esc(s.style.bg)};--sw-acc:${esc(s.style.accent)}"></span>
            <span>${esc(s.label)}</span>
            <button type="button" class="ts-del" data-del-saved-style="${esc(s.id)}" title="Aus Schublade entfernen">×</button>
          </span>`
          )
          .join("")
      : `<span class="mono sm muted">Noch leer — bau frei &amp; klicke <strong>+ Stil merken</strong> oder übernimm einen vom Grid</span>`;

    const docFrames = (doc.bricks || []).reduce((acc, b) => acc + (b.type === "gallery" ? (b.items || []).length : 0), 0);
    const docAudio = (doc.bricks || []).some((b) => b.type === "audio");
    const miniSubSummary = [
      docFrames > 0 ? `${docFrames} Bilder` : null,
      docAudio ? "Audio" : null,
      (doc.citations || []).length ? `${doc.citations.length} Quellen` : `${(doc.bricks || []).length} Baustein${(doc.bricks || []).length === 1 ? "" : "e"}`,
    ]
      .filter(Boolean)
      .join(" · ");

    const cadActiveSummary = [
      st.stamp ? st.stamp : null,
      st.pattern !== "none" ? st.pattern : null,
      st.tileMode !== "card" ? st.tileMode : null,
      st.customCss ? "CSS" : null,
    ]
      .filter(Boolean)
      .join(" · ");

    const quietBarHtml = `
      <div class="forge-quiet-bar">
        <div class="fqb-left">
          <button type="button" class="cad-toggle-btn ${state.forgeCadOpen ? "open" : ""}" id="btn-toggle-doc-cad" title="Design &amp; Profi-CAD für Blatt, Schrift, Hintergrundbild &amp; CSS aufklappen">
            <span class="cad-swatch-dot" style="--sw-bg:${esc(st.bg)};--sw-acc:${esc(st.accent)}"></span>
            <span>Design &amp; CAD ${state.forgeCadOpen ? "▾" : "▸"}</span>
          </button>
          <span class="mono sm muted">${cadActiveSummary ? esc(cadActiveSummary) : "Ruhiger Standard — einfache Edits ohne Werkzeug-Überladung"}</span>
        </div>
        ${
          state.forgeView === "preview"
            ? `<button type="button" class="btn sm ${state.forgeReaderCalm ? "primary" : "ghost"}" id="btn-reader-calm">${state.forgeReaderCalm ? "Mein Ruhe-Stil aktiv" : "Original-Stil"}</button>`
            : ""
        }
      </div>`;

    const cadStudioHtml = state.forgeCadOpen
      ? `
      <div class="forge-style-studio" id="forge-cad-panel">
        <div class="fss-controls">
          <div class="fss-row">
            <span class="fsb-lbl">Farben</span>
            <label class="fss-color-chip" title="Hintergrundfarbe frei wählen"><input type="color" id="opus-bg-inp" value="${esc(st.bg)}" />Bg</label>
            <label class="fss-color-chip" title="Textfarbe frei wählen"><input type="color" id="opus-ink-inp" value="${esc(st.ink)}" />Text</label>
            <label class="fss-color-chip" title="Akzent-, Rahmen- &amp; Stempelfarbe"><input type="color" id="opus-accent-inp" value="${esc(st.accent)}" />Akzent</label>
            <span class="fsb-lbl" style="margin-left:4px;">Stempel</span>
            <input type="text" id="opus-stamp-inp" class="fss-stamp-inp" maxlength="24" value="${esc(st.stamp || "")}" placeholder="z. B. RISO #04…" />
            <label class="fss-color-chip" title="Stempel-Winkel"><span>${st.stampAngle}°</span><input type="range" id="opus-cad-stampAngle" min="-18" max="18" step="1" value="${st.stampAngle}" style="width:54px;height:12px;" /></label>
          </div>
          <div class="fss-row">
            <span class="fsb-lbl">Textur</span>
            <div class="seg-switch" role="group">
              ${[["none", "Glatt"], ["grain", "Korn"], ["halftone", "Halftone"], ["grid", "Grid"], ["stripes", "Streifen"], ["crt", "CRT"]]
                .map(([k, lbl]) => `<button type="button" class="seg-btn ${st.pattern === k ? "active" : ""}" data-opus-pattern="${k}">${lbl}</button>`)
                .join("")}
            </div>
            <span class="fsb-lbl">Rahmen</span>
            <div class="seg-switch" role="group">
              ${[["clean", "Klar"], ["zine", "Zine"], ["double", "Doppel"], ["dashed", "Strich"], ["bleed", "Randlos"]]
                .map(([k, lbl]) => `<button type="button" class="seg-btn ${st.border === k ? "active" : ""}" data-opus-border="${k}">${lbl}</button>`)
                .join("")}
            </div>
          </div>
          <div class="fss-row">
            <span class="fsb-lbl">Schrift</span>
            <div class="seg-switch" role="group">
              ${[["editorial", "Editorial"], ["modern", "Modern"], ["mono", "Mono"], ["poster", "Poster"]]
                .map(([k, lbl]) => `<button type="button" class="seg-btn ${!st.customFontFamily && st.font === k ? "active" : ""}" data-opus-font="${k}">${lbl}</button>`)
                .join("")}
            </div>
            <label class="cm-file-label" style="padding:2px 7px;font-size:10.5px;" title="Eigene lokale Schriftart (.woff2 / .ttf / .otf) in IndexedDB laden">+ Font<input type="file" accept=".woff2,.woff,.ttf,.otf,font/*" id="opus-font-upload" /></label>
            ${state.customFonts
              .map(
                (cf) => `<button type="button" class="custom-font-chip ${st.customFontFamily === cf.family ? "active" : ""}" data-opus-cfont="${esc(cf.cid)}" style="font-family:'${esc(cf.family)}',var(--sans)">${esc(cf.label)}</button>`
              )
              .join("")}
            <span class="fsb-lbl">Breite</span>
            <div class="seg-switch" role="group">
              ${[["focus", "Fokus"], ["magazine", "Magazin"], ["wide", "Breit"]]
                .map(([k, lbl]) => `<button type="button" class="seg-btn ${st.width === k ? "active" : ""}" data-opus-width="${k}">${lbl}</button>`)
                .join("")}
            </div>
            <span class="fsb-lbl">Kachel</span>
            <div class="seg-switch" role="group">
              ${[["card", "Karte"], ["poster", "Poster"], ["mosaic", "Mosaik"]]
                .map(([k, lbl]) => `<button type="button" class="seg-btn ${st.tileMode === k ? "active" : ""}" data-opus-tmode="${k}">${lbl}</button>`)
                .join("")}
            </div>
          </div>
          <div class="fss-row">
            <span class="fsb-lbl">Bild-HG</span>
            <label class="cm-file-label" style="padding:2px 8px;font-size:11px;">${hasBgImg ? "Bild ersetzen" : "+ Hintergrundbild (Platte)"}<input type="file" accept="image/*" id="opus-bgimg-upload" /></label>
            <div class="seg-switch" role="group">
              ${[["cover", "Füllen"], ["repeat", "Kacheln"], ["contain", "Einpassen"]]
                .map(([k, lbl]) => `<button type="button" class="seg-btn ${st.bgImageFit === k ? "active" : ""}" data-opus-bgfit="${k}">${lbl}</button>`)
                .join("")}
            </div>
            <label class="fss-color-chip" title="Abdunkeln (0 % = grelles rohes Poster/Zeichen)"><span>Dim ${st.bgImageDim}%</span><input type="range" id="opus-cad-bgdim" min="0" max="85" step="5" value="${st.bgImageDim}" style="width:54px;height:12px;" /></label>
            ${hasBgImg ? `<button type="button" class="cm-fmt-btn danger-txt" id="btn-opus-bgimg-clear" title="Hintergrundbild entfernen">× Bild</button>` : ""}
          </div>
          <div class="cad-slider-grid">
            <label class="cad-metric"><span class="cad-metric-top"><span>Größe</span><span id="cad-val-fontSize">${st.fontSize}px</span></span><input type="range" data-cad-num="fontSize" min="12" max="22" step="1" value="${st.fontSize}" /></label>
            <label class="cad-metric"><span class="cad-metric-top"><span>Zeile</span><span id="cad-val-lineHeight">${st.lineHeight}</span></span><input type="range" data-cad-num="lineHeight" min="1.15" max="2.0" step="0.05" value="${st.lineHeight}" /></label>
            <label class="cad-metric"><span class="cad-metric-top"><span>Tracking</span><span id="cad-val-tracking">${st.tracking}em</span></span><input type="range" data-cad-num="tracking" min="-0.04" max="0.16" step="0.01" value="${st.tracking}" /></label>
            <label class="cad-metric"><span class="cad-metric-top"><span>Padding</span><span id="cad-val-pad">${st.pad}px</span></span><input type="range" data-cad-num="pad" min="10" max="44" step="2" value="${st.pad}" /></label>
            <label class="cad-metric"><span class="cad-metric-top"><span>Radius</span><span id="cad-val-radius">${st.radius}px</span></span><input type="range" data-cad-num="radius" min="0" max="28" step="2" value="${st.radius}" /></label>
            <label class="cad-metric"><span class="cad-metric-top"><span>Rahmen</span><span id="cad-val-borderWidth">${st.borderWidth ?? "auto"}</span></span><input type="range" data-cad-num="borderWidth" min="0" max="6" step="1" value="${st.borderWidth ?? 1}" /></label>
            <label class="cad-metric"><span class="cad-metric-top"><span>Schatten X</span><span id="cad-val-shadowX">${st.shadowX ?? 0}px</span></span><input type="range" data-cad-num="shadowX" min="-12" max="14" step="1" value="${st.shadowX ?? 0}" /></label>
            <label class="cad-metric"><span class="cad-metric-top"><span>Schatten Y</span><span id="cad-val-shadowY">${st.shadowY ?? 0}px</span></span><input type="range" data-cad-num="shadowY" min="-12" max="14" step="1" value="${st.shadowY ?? 0}" /></label>
          </div>
          <div>
            <div class="rd-row-between" style="margin-bottom:3px;">
              <span class="fsb-lbl">Eigenes CSS (Sandbox · Blatt &amp; Kachel)</span>
              <span class="mono sm muted">clip-path, gradient, writing-mode, text-shadow … (null url/script)</span>
            </div>
            <textarea id="opus-custom-css" class="cad-css-inp" rows="2" placeholder="z. B. clip-path: polygon(0 0, 96% 0, 100% 8%, 100% 100%, 0 100%); text-shadow: 0 0 6px currentColor;">${esc(st.customCss || "")}</textarea>
          </div>
          <div class="fss-row saved-styles-bar">
            <span class="fsb-lbl">Deine Stile</span>
            <button type="button" class="cm-fmt-btn" id="btn-save-style" title="Diesen selbst gestalteten Look lokal in deiner Stil-Schublade ablegen">+ Stil merken</button>
            <button type="button" class="cm-fmt-btn" id="btn-random-style" title="Freie Zufalls-Kombination würfeln">Zufall</button>
            <button type="button" class="cm-fmt-btn" id="btn-reset-style" title="Zurück auf schlichtes ungestyltes Blatt">Basis</button>
            ${savedChipsHtml}
          </div>
        </div>
        <div class="fss-preview-col">
          <span class="fsb-lbl">Eingeklappte Grid-Kachel (Live)</span>
          <div id="forge-tile-mini" class="${miniCls}" style="${esc(miniInlineStyle)}">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;">
              <span class="ftm-meta">Du · ${esc(st.tileMode)}</span>
              ${st.stamp ? `<span class="card-stamp" id="ftm-stamp" style="transform:rotate(${st.stampAngle}deg)">${esc(st.stamp)}</span>` : `<span class="card-stamp hidden" id="ftm-stamp"></span>`}
            </div>
            <div class="ftm-title" id="ftm-title">${esc(doc.title || "Unbenannter Beitrag")}</div>
            <div class="ftm-meta">${esc(miniSubSummary)}</div>
          </div>
        </div>
      </div>`
      : "";

    const styleBarHtml = quietBarHtml + cadStudioHtml;

    const sc = typeof doc.seedCount === "number" ? doc.seedCount : 1;
    const seedLbl = sc === 0 ? "0 Seeds (pausiert)" : sc === 1 ? "1 Seed (deine Platte)" : `${sc} Seeds (aktiv)`;
    const swarmBarHtml = `
      <div class="swarm-bar">
        <span>P2P-Swarm: <strong>${seedLbl}</strong> · blake3-Chunks · ${doc.visibility === "public" ? "öffentlich seedbar" : "nur lokal / E2EE"}</span>
        <button type="button" class="cm-fmt-btn ${doc.seeding ? "saved" : ""}" id="btn-forge-seed" title="Mit-Seeden = das neue Like: hält Bilder &amp; Audio im Schwarm blitzschnell">${doc.seeding ? "Seede mit" : "Mit-Seeden"}</button>
      </div>`;

    const bibHtml = `
      <section class="forge-bib" id="forge-bib">
        <div class="rd-row-between">
          <span class="rd-lbl">Quellen &amp; Credits (${(doc.citations || []).length})</span>
          <span class="mono sm muted">automatisch aus Songs, Bildern &amp; Zitaten</span>
        </div>
        ${
          !(doc.citations || []).length
            ? `<div class="cd-empty">Ziehe links eine beliebige Karte per Drag &amp; Drop herüber — Credits &amp; Quellen sammeln sich hier automatisch.</div>`
            : `<ol class="forge-bib-list">${doc.citations
                .map(
                  (c, idx) => `
              <li class="forge-bib-item" id="forge-ref-${idx + 1}">
                <div style="display:flex;gap:8px;min-width:0;flex:1;">
                  <span class="forge-bib-num">[${idx + 1}]</span>
                  <div style="min-width:0;flex:1;">
                    <div><strong>${esc(c.author)}</strong> — <em>${esc(c.title)}</em></div>
                    <div class="mono sm muted">${esc(c.cid)} · ${esc(c.cluster)}${c.url ? ` · <a href="${esc(c.url)}" target="_blank" rel="noopener" style="color:var(--accent);">Original öffnen</a>` : ""}</div>
                    ${
                      state.forgeView === "edit"
                        ? `<input type="text" class="forge-bib-note" data-bib-note="${idx}" value="${esc(c.note || "")}" placeholder="Rolle / Stelle (z. B. Release-Song, Grafik, S. 19)…" />`
                        : c.note
                        ? `<div class="mono sm" style="margin-top:2px;">${esc(c.note)}</div>`
                        : ""
                    }
                  </div>
                </div>
                <div style="display:flex;gap:4px;flex-shrink:0;">
                  <button type="button" class="cm-fmt-btn" data-gd-fly="${esc(c.baseId)}" data-gd-sp="">Zum Post</button>
                  ${state.forgeView === "edit" ? `<button type="button" class="ts-del" data-rm-bib="${idx}" title="Quelle entfernen">×</button>` : ""}
                </div>
              </li>`
                )
                .join("")}</ol>`
        }
      </section>`;

    if (state.forgeView === "preview") {
      const tocEntries = (doc.bricks || [])
        .map((b, bi) => ({ bi, heading: b.heading }))
        .filter((x) => x.heading);
      const bodyHtml = (doc.bricks || [])
        .map((b, bi) => {
          const bc = buildBlockCadRender(b);
          return `<div class="wiki-brick ${b.span === "half" ? "is-half" : ""} ${bc.cls}" style="${esc(bc.style)}">${renderBrickPreviewHtml(b, bi, doc)}</div>`;
        })
        .join("");

      host.innerHTML = `
        ${styleBarHtml}
        <article class="${sheetCls}" style="${esc(sheetInlineStyle)}">
          <div class="wiki-article" style="max-width:none;">
            <div class="forge-article-head">
              <span class="t-av" style="--ring:${esc(ring.css)}" title="${esc(ring.tooltip)}"><span class="t-av-inner">FG</span></span>
              <div class="mono sm muted" style="flex:1;">${esc(ENG.visibilityLabel(doc.visibility))} · ${(doc.bricks || []).length} Bausteine · ${(doc.citations || []).length} Quellen</div>
              ${st.stamp ? `<span class="card-stamp" style="transform:rotate(${st.stampAngle}deg)">${esc(st.stamp)}</span>` : ""}
            </div>
            <h1 class="wiki-h1">${esc(doc.title || "Unbenannter Beitrag")}</h1>
            ${doc.subtitle ? `<p class="wiki-lead">${esc(doc.subtitle)}</p>` : ""}
            <div class="t-tags">${(doc.tags || []).map((tg) => `<span class="t-tag"><span class="tag-dot" style="--tc:${esc(tagColor(tg))}"></span>#${esc(tg)}</span>`).join("")}</div>
            ${tocEntries.length ? `<nav class="wiki-toc"><span class="wiki-toc-title">Inhalt</span>${tocEntries.map((x, i) => `<a href="#wiki-sec-${x.bi}">${i + 1}. ${esc(x.heading)}</a>`).join("")}<a href="#forge-bib">${tocEntries.length + 1}. Quellen &amp; Credits</a></nav>` : ""}
            <div class="wiki-body-grid">${bodyHtml}</div>
            ${swarmBarHtml}
            ${bibHtml}
          </div>
        </article>`;
      return;
    }

    // WRITE / 7-BRICK DRAG & DROP BUILDER MODE
    const bricksEdHtml = (doc.bricks || [])
      .map((b, bi) => {
        let inner = "";
        if (b.type === "text") {
          inner = `
            <input type="text" class="forge-sec-head-inp" data-brick-field="heading" data-bi="${bi}" value="${esc(b.heading || "")}" placeholder="Abschnitts-Überschrift (optional)…" />
            <textarea class="cm-textarea" rows="3" data-brick-field="text" data-bi="${bi}" placeholder="Text schreiben (**fett**, *kursiv*, \`code\`, [1] für Quelle)…">${esc(b.text || "")}</textarea>`;
        } else if (b.type === "gallery") {
          const lay = b.layout || "strip";
          const cls = lay === "grid" ? "brick-gallery-grid" : lay === "large" ? "brick-gallery-large" : "brick-gallery-strip";
          const frames = (b.items || [])
            .map((im, ii, arr) => {
              const url = im.imageUrl || (im.blobCid ? state.blobUrls[im.blobCid] : null);
              const vis = url
                ? `<img src="${esc(url)}" alt="${esc(im.caption || "")}" onerror="this.style.display='none'" />`
                : ENG.renderBuiltInScene(im.svgScene || "sketch");
              return `
              <div class="bg-frame" draggable="true" data-gal-frame="${bi}:${ii}" title="Ziehen oder ← / → zum Umsortieren">
                ${vis}
                <div class="bg-frame-foot">
                  <input type="text" class="bg-cap-inp" data-gal-cap="${bi}:${ii}" value="${esc(im.caption || "")}" placeholder="Bild-Notiz…" />
                  <span class="bg-frame-acts">
                    <button type="button" class="bg-mv-btn" data-gal-mv="${bi}:${ii}:-1" ${ii === 0 ? "disabled" : ""} title="Nach links">←</button>
                    <button type="button" class="bg-mv-btn" data-gal-mv="${bi}:${ii}:1" ${ii === arr.length - 1 ? "disabled" : ""} title="Nach rechts">→</button>
                    <button type="button" class="ts-del" data-gal-rm="${bi}:${ii}" title="Bild entfernen">×</button>
                  </span>
                </div>
              </div>`;
            })
            .join("");
          inner = `
            <div class="rd-row-between" style="flex-wrap:wrap;gap:6px;">
              <div class="seg-switch" role="group">
                ${[["strip", "Filmstreifen"], ["grid", "Raster"], ["large", "Groß"]]
                  .map(([k, lbl]) => `<button type="button" class="seg-btn ${lay === k ? "active" : ""}" data-gal-lay="${bi}:${k}">${lbl}</button>`)
                  .join("")}
              </div>
              <label class="cm-file-label">+ Bilder von Platte (1–10)<input type="file" accept="image/*" multiple data-gal-upload="${bi}" /></label>
            </div>
            <div class="${cls}">${frames}</div>`;
        } else if (b.type === "audio") {
          const playKey = `forge::${doc.id}::${bi}`;
          const playing = ENG.isAudioPlaying(playKey);
          const peaks = b.peaks || ENG.syntheticPeaks(doc.id + b.label, 36);
          inner = `
            <div class="t-wave-strip">
              <button type="button" class="wf-play-btn ${playing ? "playing" : ""}" data-forge-play="${bi}">${playing ? "Stop" : "Play"}</button>
              <div class="wf-bars">${ENG.renderWaveformBars(peaks, b.durationSec || 60, b.startSec || 0, b.endSec || 30)}</div>
              <span class="wf-slice-lbl">${ENG.fmtTime(b.startSec)}–${ENG.fmtTime(b.endSec)}</span>
            </div>
            <div class="rd-row-between" style="flex-wrap:wrap;gap:6px;">
              <input type="text" class="cm-input" style="flex:1;min-width:160px;" data-brick-field="label" data-bi="${bi}" value="${esc(b.label || "")}" placeholder="Song-Titel / Credits…" />
              <label class="cm-file-label">Lokale Audio-Datei<input type="file" accept="audio/*" data-forge-audio="${bi}" /></label>
              ${b.originBaseId ? `<button type="button" class="live-quote-jump" data-gd-fly="${esc(b.originBaseId)}" data-gd-sp="">→ Release-Post</button>` : ""}
            </div>`;
        } else if (b.type === "quote") {
          inner = `
            <div class="live-quote-box" style="--fq-col:${esc(b.originColor || st.accent)}">
              <textarea class="cm-textarea" rows="2" data-brick-field="text" data-bi="${bi}" placeholder="Markierter Zitat-Ausschnitt…">${esc(b.text || "")}</textarea>
              <div class="rd-row-between" style="flex-wrap:wrap;gap:6px;">
                <span class="mono sm muted">${esc(b.originAuthor || "Eigenes Zitat")}${b.originCid ? ` · ${esc(b.originCid)}` : ""}</span>
                ${b.originBaseId ? `<button type="button" class="live-quote-jump" data-gd-fly="${esc(b.originBaseId)}" data-gd-sp="">→ Zum Original-Post</button>` : ""}
              </div>
            </div>`;
        } else if (b.type === "steps") {
          inner = `
            <input type="text" class="forge-sec-head-inp" data-brick-field="heading" data-bi="${bi}" value="${esc(b.heading || "")}" placeholder="Überschrift (z. B. Prozess &amp; Tools)…" />
            <textarea class="cm-textarea" rows="3" data-brick-steps="${bi}" placeholder="Pro Zeile ein Workflow-Schritt…">${esc((b.steps || []).join("\n"))}</textarea>
            <input type="text" class="cm-input mono" data-brick-tools="${bi}" value="${esc((b.tools || []).join(", "))}" placeholder="Tools (kommagetrennt, z. B. Blender, darktable, Scribus)…" />`;
        } else if (b.type === "code") {
          inner = `
            <textarea class="cm-textarea mono" rows="3" data-brick-field="code" data-bi="${bi}" placeholder="Code oder Formel…">${esc(b.code || "")}</textarea>`;
        }

        const kindLabels = { text: "TEXT", gallery: "BILD-REIHE", audio: "SONG / AUDIO", quote: "LIVE-ZITAT", steps: "PROZESS & TOOLS", code: "CODE / FORMEL" };
        const isHalf = b.span === "half";
        const bc = buildBlockCadRender(b);
        const cadOpen = state.openBlockCadIdx === bi;
        const isMinimal = doc.bricks.length === 1 && !bc.hasCad && !cadOpen && b.type === "text";
        const cad = b.cad || {};
        const blockCadHtml = cadOpen
          ? `
          <div class="brick-cad-panel" data-bcad-panel="${bi}">
            <div class="fss-row">
              <span class="fsb-lbl">Block-CAD</span>
              <label class="fss-color-chip"><input type="color" data-bcad-color="bg" data-bi="${bi}" value="${esc(cad.bg || st.bg)}" />Bg</label>
              <label class="fss-color-chip"><input type="color" data-bcad-color="ink" data-bi="${bi}" value="${esc(cad.ink || st.ink)}" />Text</label>
              <label class="fss-color-chip"><input type="color" data-bcad-color="accent" data-bi="${bi}" value="${esc(cad.accent || st.accent)}" />Akzent</label>
              <div class="seg-switch" role="group">
                ${[["left", "Links"], ["center", "Mitte"], ["right", "Rechts"]]
                  .map(([k, lbl]) => `<button type="button" class="seg-btn ${(cad.align || "left") === k ? "active" : ""}" data-bcad-align="${bi}:${k}">${lbl}</button>`)
                  .join("")}
              </div>
              <button type="button" class="cm-fmt-btn danger-txt" data-bcad-reset="${bi}" style="margin-left:auto;">Reset</button>
            </div>
            <div class="fss-row">
              <span class="fsb-lbl">Textur</span>
              <div class="seg-switch" role="group">
                ${[["none", "Keine"], ["grain", "Korn"], ["halftone", "Halftone"], ["grid", "Grid"], ["stripes", "Streifen"], ["crt", "CRT"]]
                  .map(([k, lbl]) => `<button type="button" class="seg-btn ${(cad.pattern || "none") === k ? "active" : ""}" data-bcad-pat="${bi}:${k}">${lbl}</button>`)
                  .join("")}
              </div>
            </div>
            <div class="cad-slider-grid">
              <label class="cad-metric"><span class="cad-metric-top"><span>Padding</span><span>${cad.pad ?? 10}px</span></span><input type="range" data-bcad-num="pad" data-bi="${bi}" min="0" max="36" step="2" value="${cad.pad ?? 10}" /></label>
              <label class="cad-metric"><span class="cad-metric-top"><span>Radius</span><span>${cad.radius ?? 11}px</span></span><input type="range" data-bcad-num="radius" data-bi="${bi}" min="0" max="28" step="2" value="${cad.radius ?? 11}" /></label>
              <label class="cad-metric"><span class="cad-metric-top"><span>Rahmen</span><span>${cad.borderW ?? 1}px</span></span><input type="range" data-bcad-num="borderW" data-bi="${bi}" min="0" max="6" step="1" value="${cad.borderW ?? 1}" /></label>
              <label class="cad-metric"><span class="cad-metric-top"><span>Neigung</span><span>${cad.rotate ?? 0}°</span></span><input type="range" data-bcad-num="rotate" data-bi="${bi}" min="-4.5" max="4.5" step="0.5" value="${cad.rotate ?? 0}" /></label>
              <label class="cad-metric"><span class="cad-metric-top"><span>Deckkraft</span><span>${cad.opacity ?? 100}%</span></span><input type="range" data-bcad-num="opacity" data-bi="${bi}" min="30" max="100" step="5" value="${cad.opacity ?? 100}" /></label>
            </div>
            <textarea class="cad-css-inp" rows="2" data-bcad-css="${bi}" placeholder="Eigenes Block-CSS (Sandbox, z. B. clip-path: polygon(...); text-transform: uppercase;)">${esc(cad.customCss || "")}</textarea>
          </div>`
          : "";

        return `
          <div class="brick-card ${isHalf ? "is-half" : ""} ${isMinimal ? "is-minimal" : ""}" data-brick-idx="${bi}">
            <div class="cm-ed-head">
              <div style="display:flex;align-items:center;gap:6px;">
                <span class="brick-handle" title="Nur hier greifen zum Umsortieren">⋮⋮</span>
                <span class="mono sm muted">${kindLabels[b.type] || b.type.toUpperCase()}</span>
              </div>
              <div style="display:flex;gap:3px;">
                <button type="button" class="cm-fmt-btn ${cadOpen || bc.hasCad ? "is-active" : ""}" data-brick-cad="${bi}" title="Profi-CAD-Werkzeuge nur für diesen Block aufklappen">CAD</button>
                <button type="button" class="cm-fmt-btn ${isHalf ? "is-active" : ""}" data-brick-span="${bi}" title="Volle Breite (1/1) oder nebeneinander (1/2)">${isHalf ? "1/2" : "1/1"}</button>
                <button type="button" class="cm-fmt-btn" data-brick-mv="-1" data-bi="${bi}" ${bi === 0 ? "disabled" : ""}>↑</button>
                <button type="button" class="cm-fmt-btn" data-brick-mv="1" data-bi="${bi}" ${bi === doc.bricks.length - 1 ? "disabled" : ""}>↓</button>
                ${doc.bricks.length > 1 ? `<button type="button" class="cm-fmt-btn danger-txt" data-brick-del="${bi}">×</button>` : ""}
              </div>
            </div>
            ${blockCadHtml}
            <div class="brick-preview-body ${bc.cls}" style="${esc(bc.style)}">
              ${inner}
            </div>
          </div>`;
      })
      .join("");

    host.innerHTML = `
      ${styleBarHtml}
      <div class="${sheetCls}" style="${esc(sheetInlineStyle)}">
        <div style="display:flex;flex-direction:column;gap:12px;">
          <div class="forge-article-head">
            <span class="t-av" style="--ring:${esc(ring.css)}" title="${esc(ring.tooltip)}"><span class="t-av-inner">FG</span></span>
            <div style="flex:1;min-width:0;">
              <input type="text" id="forge-title-inp" class="forge-title-inp" value="${esc(doc.title || "")}" placeholder="Titel deines Artikels / Fan-Blogs…" />
              <input type="text" id="forge-sub-inp" class="forge-sub-inp" value="${esc(doc.subtitle || "")}" placeholder="Kurze Einleitung / Kontext…" />
            </div>
          </div>

          <div class="cm-grid-2">
            <div class="cm-field">
              <label for="forge-tags-inp">#Tags (Farbzirkel &amp; Space-Zuordnung)</label>
              <input type="text" id="forge-tags-inp" class="cm-input mono" value="${esc((doc.tags || []).map((t) => `#${t}`).join(" "))}" placeholder="#design #audio #handwerk" />
            </div>
            <div class="cm-field">
              <label>Sichtbarkeit</label>
              <div class="seg-switch" id="forge-vis-switch" role="group">
                <button type="button" class="seg-btn ${doc.visibility === "local" ? "active" : ""}" data-forge-vis="local">Lokal</button>
                <button type="button" class="seg-btn ${doc.visibility === "e2ee" ? "active" : ""}" data-forge-vis="e2ee">E2EE</button>
                <button type="button" class="seg-btn ${doc.visibility === "public" ? "active" : ""}" data-forge-vis="public" ${guard.allowed ? "" : "disabled"}>Öffentlich</button>
              </div>
            </div>
          </div>
          ${!guard.allowed ? `<div class="vis-guard-note">Öffentlich gesperrt: Beitrag zitiert private Quelle (${esc(guard.blockedBy.join(", "))}). Erst entfernen, um öffentlich freizugeben.</div>` : ""}

          <div class="brick-list" id="forge-brick-list">${bricksEdHtml}</div>

          <div class="brick-add-bar">
            <span class="mono sm muted" style="margin-right:4px;">+ Baustein (oder links reinziehen):</span>
            <button type="button" class="cm-fmt-btn" data-add-fbrick="gallery">+ Bild-Reihe</button>
            <button type="button" class="cm-fmt-btn" data-add-fbrick="audio">+ Song / Audio</button>
            <button type="button" class="cm-fmt-btn" data-add-fbrick="quote">+ Live-Zitat</button>
            <button type="button" class="cm-fmt-btn" data-add-fbrick="steps">+ Prozess &amp; Tools</button>
            <button type="button" class="cm-fmt-btn" data-add-fbrick="text">+ Text</button>
            <button type="button" class="cm-fmt-btn" data-add-fbrick="code">+ Code / Formel</button>
            ${state.forgeDocs.length > 1 ? `<button type="button" class="cm-fmt-btn danger-txt" id="btn-forge-del-doc" style="margin-left:auto;">Dokument löschen</button>` : ""}
          </div>

          ${swarmBarHtml}
          ${bibHtml}
        </div>
      </div>`;
  }

  function setPlacingCardMode(cardOrNull) {
    state.placingCard = cardOrNull ? { card: cardOrNull } : null;
    document.body.classList.toggle("placing-card", !!state.placingCard);
    const banner = $("#placement-banner");
    if (banner) {
      banner.classList.toggle("hidden", !state.placingCard);
      if (state.placingCard) {
        $("#pb-text").innerHTML = `<strong>Platzieren:</strong> Setze „${esc(shortLabel(cardOrNull.title, 28))}“ in eine freie Lücke (<code>+</code>) oder klicke eine Karte zum Reinschieben`;
      }
    }
  }

  async function commitPlacedForgeCardAt(gx, gy) {
    if (!state.placingCard) return;
    const card = state.placingCard.card;
    const sp = activeSpace();
    if (sp.sources && sp.sources[0]) card.pool = sp.sources[0];
    const res = applyLabyrinthMove(sp, card.id, gx, gy, null, null);
    if (!res.ok) {
      if (res.reason === "pinned") toast("Gepinnte Karte bleibt fest — wähle eine Lücke daneben!");
      return;
    }
    DATA.cards.forEach((c) => { delete c._pinnedTop; });
    const idx = DATA.cards.findIndex((c) => c.id === card.id);
    if (idx >= 0) DATA.cards[idx] = card;
    else DATA.cards.unshift(card);
    await ENG.saveLocalCard(card);
    setPlacingCardMode(null);
    renderGrid();
    const landed = state.currentTiles.find((t) => t.baseId === card.id);
    if (landed) {
      state.cam.x = state.target.x = landed.wx;
      state.cam.y = state.target.y = landed.wy;
    }
    updateHudNow();
    const nbTxt = res.neighbors && res.neighbors.length ? ` · neben ${res.neighbors.join(" & ")}` : "";
    const pushTxt = res.pushedCount ? ` (${res.pushedCount} Karte${res.pushedCount > 1 ? "n" : ""} weitergeschoben)` : "";
    toast(`Karte platziert${nbTxt}${pushTxt}!`);
  }

  function openInBoardForge(focusTitle = false, opts = {}) {
    openFocusEditor(focusTitle, opts);
  }

  function closeInBoardForge(animate = true) {
    if (!state.inlineForgeOpen) return;
    state.inlineForgeOpen = false;
    state.inlineForgeCadOpen = false;
    state.pendingForgeSlotCoord = null;
    if (state.unfoldedCard) {
      state.unfoldedCard.dockSide = null;
    }
    renderGrid(null, { animateLabyrinth: animate });
    if (state.unfoldedCard) {
      const landed = state.currentTiles.find((t) => t.isUnfolded);
      if (landed) {
        state.target.x = landed.wx;
        state.target.y = landed.wy;
        state.targetZoom = 1.0;
        state.vel.x = state.vel.y = 0;
      }
    }
  }

  function addBacklinkToForgeDoc({ card, passage = "", scope = "passage", preferredMode = null, photoBlobCid = null, svgScene = "canvas" }) {
    if (!card) return -1;
    const doc = ensureWorkingForgeDraft();
    const base = DATA.cards.find((x) => x.id === (card.baseId || card.id)) || card;
    const origCid = base.cid || makeCid(base.id + base.title);
    const cleanPassage = String(passage || "").replace(/\s+/g, " ").trim().slice(0, 260);
    const effScope = scope === "post" || !cleanPassage ? "post" : "passage";
    const wordCount = cleanPassage ? cleanPassage.split(/\s+/).filter(Boolean).length : 0;
    const mode = preferredMode || (effScope === "passage" && wordCount > 0 && wordCount <= 3 ? "word" : "quote");

    const item = resolveShelfOrCardItem(base.id) || {
      baseId: base.id,
      cid: origCid,
      title: base.title,
      author: base.author,
      cluster: base.cluster,
      color: base.color || "#368470",
      body: base.body || "",
      tags: base.tags || [],
      url: base.archiveUrl || "",
      visibility: base.visibility || (base.pool === "freunde" ? "e2ee" : "public"),
    };
    const citeNote = effScope === "passage" ? `Stelle: „${shortLabel(cleanPassage, 95)}“` : "Ganzer Post";
    const refNum = ensureCitationOnDoc(doc, item, citeNote);
    const citeObj = (doc.citations || []).find((x) => x.baseId === base.id);
    if (citeObj) {
      if (cleanPassage) citeObj.passage = cleanPassage;
      citeObj.scope = effScope;
    }

    const brick = {
      type: mode === "photo" ? "linked-photo" : "quote",
      displayAs: mode, // "quote" | "word" | "photo" | "source-only"
      linkScope: effScope, // "passage" | "post"
      linkLabel: shortLabel(cleanPassage || base.title, 42),
      text: cleanPassage || base.artifact || shortLabel(base.body, 150) || base.title,
      originBaseId: base.id,
      originAuthor: base.author,
      originTitle: base.title,
      originCid: origCid,
      originColor: base.color || "#368470",
      originPassage: cleanPassage,
      blobCid: photoBlobCid || null,
      imageUrl: null,
      svgScene: svgScene || "canvas",
      caption: "",
      note: `[${refNum}]`,
    };
    doc.bricks ||= [];
    doc.bricks.push(brick);
    persistActiveForgeDoc();
    return doc.bricks.length - 1;
  }

  function buildLinkableTargetsList() {
    const out = [];
    for (const sn of state.collageTray || []) {
      const pTxt = String(sn.sliceText || "").replace(/^[„"]|[“"]$/g, "").trim();
      out.push({
        value: `clip::${sn.snippetId}`,
        label: `Clip: „${shortLabel(pTxt, 32)}“ (${shortLabel(sn.originAuthor, 14)})`,
        baseId: sn.originBaseId,
        passage: pTxt,
        scope: "passage",
      });
    }
    const seen = new Set();
    for (const rec of Object.values(state.savedByBaseId || {})) {
      if (seen.has(rec.baseId)) continue;
      seen.add(rec.baseId);
      out.push({
        value: `card::${rec.baseId}`,
        label: `Gemerkt: ${shortLabel(rec.title, 34)}`,
        baseId: rec.baseId,
        passage: "",
        scope: "post",
      });
    }
    for (const t of state.currentTiles || []) {
      if (t.isClearing || t.isToothGap || !t.baseId || seen.has(t.baseId)) continue;
      seen.add(t.baseId);
      out.push({
        value: `card::${t.baseId}`,
        label: `Brett: ${shortLabel(t.title, 34)}`,
        baseId: t.baseId,
        passage: "",
        scope: "post",
      });
    }
    return out;
  }

  function jumpToLinkedPassage(baseId, passage = "", scope = "passage") {
    if (!baseId) return;
    const card = DATA.cards.find((c) => c.id === baseId);
    if (!card) {
      toast("Verlinkte Ziel-Karte nicht gefunden");
      return;
    }
    state.inlineForgeOpen = false;
    state.inlineForgeCadOpen = false;
    closeAllSideDrawers();
    if (state.modal) closeCardModal();
    const targetSp = findNativeSpaceForCard(card, activeSpace());
    state.activeSpaceId = targetSp.id;
    state.floorZ = 0;
    state.diveStack = [];
    state.unfoldedCard = null;
    const cleanP = String(passage || "").replace(/\s+/g, " ").trim();
    state.pulseTargetPassage = scope === "passage" && cleanP.length >= 2 ? { baseId: card.id, passage: cleanP } : null;
    renderGrid();
    const landed = state.currentTiles.find((t) => t.baseId === card.id);
    if (landed) {
      openCardReader(landed);
      setTimeout(() => {
        const mark = $("#grid-tiles .tile.is-unfolded mark.is-target-pulse");
        if (mark) mark.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 120);
      setTimeout(() => {
        if (state.pulseTargetPassage && state.pulseTargetPassage.baseId === card.id) {
          state.pulseTargetPassage = null;
        }
      }, 3200);
      toast(
        scope === "passage" && cleanP
          ? `Gesprungen zur Stelle „${shortLabel(cleanP, 32)}“ in ${shortLabel(card.author, 18)}`
          : `Gesprungen zu „${shortLabel(card.title, 34)}“`
      );
    } else {
      flyToSavedOrTrailItem(card.id, targetSp.id);
    }
  }

  function effectiveCardStyle(c) {
    if (!c) return null;
    const base = DATA.cards.find((x) => x.id === (c.baseId || c.id));
    const vis = c.visibility || (base && base.visibility) || "public";
    const stripped = !!(c.stripStyleForPublic || (base && base.stripStyleForPublic));
    const rawStyle = c.cardStyle || (base && base.cardStyle) || null;
    if (!rawStyle) return null;
    if (vis === "public" && stripped) return null;
    return normalizeCardStyle(rawStyle);
  }

  async function publishForgeDocToGrid(enterPlaceMode = false) {
    const doc = ensureForgeDocs();
    const sp = activeSpace();
    const provProxy = (doc.citations || []).map((c) => ({
      originBaseId: c.baseId,
      originAuthor: c.author,
      originVisibility: c.visibility,
    }));
    const guard = ENG.checkPublicAllowed(provProxy, DATA.cards);
    const vis = doc.visibility === "public" && !guard.allowed ? "e2ee" : doc.visibility;

    const cardId = doc.publishedCardId || `art-${doc.id}`;
    doc.publishedCardId = cardId;
    doc.publishedAt = Date.now();
    doc.isStarter = false;
    persistActiveForgeDoc();
    updateGalleryBadge();

    const prov = (doc.citations || []).map((c, idx) => ({
      originBaseId: c.baseId,
      originCid: c.cid,
      originAuthor: c.author,
      originCluster: c.cluster,
      originColor: c.color,
      originTitle: c.title,
      originVisibility: c.visibility || "public",
      originPassage: c.passage || "",
      linkScope: c.scope || (c.passage ? "passage" : "post"),
      sliceMode: "quote",
      sliceText: `[${idx + 1}] ${c.note ? `${c.note} — ` : ""}${c.title}`,
    }));

    const blocks = [];
    let galleryFrameCount = 0;
    const galleryPreviewItems = [];
    for (const b of doc.bricks || []) {
      const disp = b.displayAs || (b.type === "linked-photo" ? "photo" : null);
      if (disp === "source-only") continue; // Stays cleanly in collapsible Quellen & Verweise!
      if (disp === "photo" || b.type === "linked-photo") {
        if (galleryPreviewItems.length < 4) {
          galleryPreviewItems.push({ blobCid: b.blobCid || null, imageUrl: b.imageUrl || null, svgScene: b.svgScene || "canvas", caption: b.caption || b.linkLabel || "" });
        }
        galleryFrameCount += 1;
        blocks.push({
          type: "linked-photo",
          blobCid: b.blobCid || null,
          imageUrl: b.imageUrl || null,
          svgScene: b.svgScene || "canvas",
          caption: b.caption || "",
          originBaseId: b.originBaseId || null,
          originAuthor: b.originAuthor || "",
          originTitle: b.originTitle || "",
          originCid: b.originCid || "",
          originPassage: b.originPassage || "",
          linkScope: b.linkScope || (b.originPassage ? "passage" : "post"),
        });
      } else if (disp === "word") {
        blocks.push({
          type: "word-link",
          linkLabel: b.linkLabel || shortLabel(b.text || b.originTitle || "Verweis", 42),
          originBaseId: b.originBaseId || null,
          originAuthor: b.originAuthor || "",
          originTitle: b.originTitle || "",
          originCid: b.originCid || "",
          originPassage: b.originPassage || b.text || "",
          linkScope: b.linkScope || (b.originPassage ? "passage" : "post"),
        });
      } else if (b.type === "audio") blocks.push({ ...b });
      else if (b.type === "image") {
        galleryFrameCount += 1;
        if (galleryPreviewItems.length < 4) {
          galleryPreviewItems.push({ blobCid: b.blobCid || null, imageUrl: b.imageUrl || null, caption: b.caption || "" });
        }
        blocks.push({ ...b });
      } else if (b.type === "gallery" && b.items && b.items[0]) {
        galleryFrameCount += b.items.length;
        for (const im of b.items) {
          if (galleryPreviewItems.length < 4) galleryPreviewItems.push({ ...im });
        }
        blocks.push({
          type: b.originBaseId ? "linked-photo" : "image",
          ...b.items[0],
          originBaseId: b.originBaseId || null,
          originAuthor: b.originAuthor || "",
          originTitle: b.originTitle || "",
          originPassage: b.originPassage || "",
          linkScope: b.linkScope || "post",
        });
      } else if (b.type === "quote") {
        blocks.push({
          type: "quote",
          text: b.text,
          cite: b.originAuthor,
          originBaseId: b.originBaseId || null,
          originTitle: b.originTitle || "",
          originPassage: b.originPassage || b.text || "",
          linkScope: b.linkScope || (b.originPassage ? "passage" : "post"),
        });
      } else if (b.type === "text") blocks.push({ type: "text", text: b.heading ? `**${b.heading}**\n${b.text || ""}` : b.text || "" });
      else if (b.type === "steps") blocks.push({ type: "text", text: `**${b.heading || "Workflow"}**\n${(b.steps || []).map((s, i) => `${i + 1}. ${s}`).join("\n")}` });
      else if (b.type === "code") blocks.push({ type: "code", code: b.code || "" });
    }
    const cid = makeCid(cardId + doc.title + prov.map((p) => p.originCid).join("|"));
    const targetPool = (sp.sources && sp.sources[0]) || "archive";
    const spCfgForCard = spaceToConfig(sp);
    const inheritedVec = doc.feedVector && doc.feedVector.tags && Object.keys(doc.feedVector.tags).length ? doc.feedVector : null;
    const forgeVecTags = inheritedVec ? { ...inheritedVec.tags } : { ...(spCfgForCard.tags || {}) };
    for (const tg of doc.tags || []) {
      const k = String(tg || "").toLowerCase().replace(/^#/, "").trim();
      if (k) forgeVecTags[k] = round2(Math.max(Number(forgeVecTags[k] || 0), 1.05));
    }
    const finalFeedVector = {
      tags: forgeVecTags,
      curators: inheritedVec ? { ...(inheritedVec.curators || {}) } : { ...(spCfgForCard.curators || {}) },
      sources: inheritedVec && Array.isArray(inheritedVec.sources) && inheritedVec.sources.length
        ? [...inheritedVec.sources]
        : [...(spCfgForCard.sources || [targetPool])],
      substancePref: inheritedVec ? Number(inheritedVec.substancePref ?? 0) : (spCfgForCard.substancePref ?? 0),
      precision: CRAFTED_VECTOR_PRECISION,
      mode: inheritedVec ? inheritedVec.mode || "blend" : "blend",
      sharpnessPct: inheritedVec ? Number(inheritedVec.sharpnessPct || 0) : 0,
      fromPins: !!inheritedVec,
      pinCount: inheritedVec ? Number(inheritedVec.pinCount || 0) : 0,
      hasGuest: !!(inheritedVec && inheritedVec.hasGuest),
      label: inheritedVec ? inheritedVec.label || "Forge-Mix (2.2×)" : "Gestaltete Forge-Karte",
    };
    const outgoingLinks = Array.isArray(doc.outgoingLinks) ? doc.outgoingLinks.filter((l) => l && l.url) : [];
    const docAudSig = (blocks.find((b) => b.type === "audio" && b.audioSignals) || {}).audioSignals || null;
    const docVisSig = (doc.bricks || []).find((b) => b && b.visualSignals)?.visualSignals || null;
    const docCardSignals = {
      text: ENG.extractTextSignals ? ENG.extractTextSignals({ title: doc.title, body: doc.subtitle, tags: doc.tags }) : { terms: [], era: null },
      ...(docAudSig ? { audio: docAudSig } : {}),
      ...(docVisSig ? { visual: docVisSig } : {}),
    };
    const card = {
      id: cardId,
      cid,
      pool: targetPool,
      signals: docCardSignals,
      outgoingLinks: outgoingLinks.length ? outgoingLinks : undefined,
      cluster: "Forge-Blog",
      minutesAgo: 0,
      author: inheritedVec && inheritedVec.hasGuest ? `Gemeinsam · ${ENG.visibilityShort(vis)}` : `Du · ${ENG.visibilityShort(vis)}`,
      initials: "FG",
      meta: inheritedVec
        ? `Forge · 2.2× Mix (${inheritedVec.pinCount || prov.length} Pins · ${prov.length} Quellen)`
        : `Forge · ${doc.seedCount ?? 1} Seed · ${prov.length} Quellen`,
      source: inheritedVec ? `Forge · 2.2×` : `Blog · ${prov.length} Quellen`,
      color: vis === "public" && doc.stripStyleForPublic ? "#368470" : doc.style.accent || "#368470",
      cardStyle: { ...normalizeCardStyle(doc.style) },
      stripStyleForPublic: !!doc.stripStyleForPublic,
      publicCardStyle: doc.stripStyleForPublic ? null : { ...normalizeCardStyle(doc.style) },
      forkedFrom: doc.forkedFrom || null,
      isCollage: prov.length > 0,
      isForgeDoc: true,
      forgeDocId: doc.id,
      feedVector: finalFeedVector,
      vectorOwner: inheritedVec && inheritedVec.hasGuest ? "Gemeinsam" : "Du",
      galleryFrameCount,
      galleryPreviewItems,
      brickCount: (doc.bricks || []).length,
      isUserLocal: true,
      visibility: vis,
      provenance: prov.length ? prov : null,
      title: doc.title || "Unbenannter Forge-Beitrag",
      body: doc.subtitle || "In der Forge komponierter Beitrag.",
      blocks,
      layout: doc.layout ? JSON.parse(JSON.stringify(doc.layout)) : null,
      artifact: `${cid} · ${doc.seedCount ?? 1} Seed · ${prov.length} Quellen`,
      tags: doc.tags && doc.tags.length ? doc.tags : ["design"],
      calmFriendly: true,
      _pinnedTop: true,
      depthFloors: {},
    };

    if (enterPlaceMode) {
      setGalleryDrawerOpen(false);
      state.diveStack = [];
      state.floorZ = 0;
      setPlacingCardMode(card);
      renderGrid("up");
      toast("Wähle auf dem Brett eine freie Lücke (+) oder schiebe deine Karte direkt in eine Reihe!");
      return;
    }

    DATA.cards.forEach((c) => { delete c._pinnedTop; });
    const idx = DATA.cards.findIndex((c) => c.id === cardId);
    if (idx >= 0) DATA.cards[idx] = card;
    else DATA.cards.unshift(card);
    await ENG.saveLocalCard(card);

    setPlacingCardMode(null);
    setGalleryDrawerOpen(false);
    state.diveStack = [];
    state.floorZ = 0;
    const targetSlot = state.pendingForgeSlotCoord && state.pendingForgeSlotCoord.spaceId === sp.id ? state.pendingForgeSlotCoord : null;
    state.pendingForgeSlotCoord = null;
    if (targetSlot) {
      pushBoardUndo("Karte in freien Platz eingesetzt");
      renderGrid();
      applyLabyrinthMove(sp, cardId, targetSlot.gx, targetSlot.gy, null, null);
      renderGrid(null, { animateLabyrinth: true });
    } else {
      renderGrid("up");
    }
    const landed = state.currentTiles.find((t) => t.baseId === cardId);
    state.cam.x = state.target.x = landed ? landed.wx : 0;
    state.cam.y = state.target.y = landed ? landed.wy : 0;
    updateHudNow();
    toast(
      targetSlot
        ? `Karte direkt in den freien Platz eingesetzt!`
        : prov.length
        ? `Beitrag ins Grid gepostet — Reinzoomen entfaltet alle ${prov.length} Quellen!`
        : card.layout
        ? `Komposition ins Grid gelegt`
        : `Beitrag ins Grid gelegt`
    );
  }

  function renderArchiveDrawer() {
    $("#ad-presets").innerHTML = ENG.ARCHIVE_PRESETS.map(
      (pr) => `
      <button type="button" class="ad-preset-btn" data-ad-preset="${esc(pr.id)}">
        <span>${esc(pr.label)}</span>
        <span class="mono sm muted">${pr.mediatype === "audio" ? "Audio" : "Bücher"}</span>
      </button>`
    ).join("");
  }

  async function runArchiveHarvest(e) {
    if (e) e.preventDefault();
    const status = $("#ad-status");
    const runBtn = $("#btn-ad-run");
    runBtn.disabled = true;
    status.textContent = "Ernte live von archive.org …";
    try {
      const res = await ENG.harvestInternetArchive({
        query: $("#ad-query").value,
        mediatype: $("#ad-mediatype").value,
        yearFrom: $("#ad-year-from").value,
        yearTo: $("#ad-year-to").value,
        sort: $("#ad-sort").value,
        rows: Number($("#ad-rows").value || 6),
        cluster: $("#ad-cluster").value || "Internet Archive",
        targetPool: "archive",
      });
      let added = 0;
      let known = 0;
      for (const card of res.cards) {
        if (DATA.cards.some((x) => x.id === card.id || x.cid === card.cid)) {
          known++;
          continue;
        }
        DATA.cards.unshift(card);
        await ENG.saveLocalCard(card);
        added++;
      }
      status.textContent = `${added} neue Karten geerntet (${known} schon im Regal · ${res.totalFound.toLocaleString("de-DE")} Treffer auf archive.org).`;
      state.activeSpaceId = "archiv-regal";
      state.diveStack = [];
      state.floorZ = 0;
      state.cam.x = state.target.x = 0;
      state.cam.y = state.target.y = 0;
      renderGrid("up");
      toast(`${added} neue Internet-Archive-Karten dauerhaft lokal geerntet!`);
    } catch (err) {
      status.textContent = `Fehler beim Ernten: ${err.message}`;
      toast(`Archiv-Ernte fehlgeschlagen: ${err.message}`);
    } finally {
      runBtn.disabled = false;
    }
  }

  // Live archive.org/metadata/<id> enrichment when zooming INTO a harvested book/audio card!
  async function hydrateArchiveDepthForCard(card) {
    if (!card || !card.archiveIdentifier) return;
    const base = DATA.cards.find((c) => c.id === (card.baseId || card.id));
    if (!base || base._archiveMetaLoaded) return;
    base._archiveMetaLoaded = true;
    try {
      const meta = await ENG.fetchArchiveDetails(card.archiveIdentifier);
      if (!meta) return;
      const items = [];
      if (meta.audioTracks && meta.audioTracks.length) {
        meta.audioTracks.forEach((tr, i) => {
          items.push({
            badge: `Track ${i + 1} · archive.org`,
            author: base.author,
            initials: base.initials,
            title: tr.name,
            body: `Direkter freier Audio-Stream aus dem Internet Archive (${ENG.fmtTime(tr.durationSec)}) — direkt hier spielbar & schneidbar.`,
            artifact: `${tr.fileName} · ${ENG.fmtTime(tr.durationSec)}`,
            blocks: [
              { type: "audio", label: tr.name, durationSec: tr.durationSec, startSec: 0, endSec: Math.min(tr.durationSec, 30), audioUrl: tr.audioUrl },
            ],
            tags: base.tags,
          });
        });
      }
      if (meta.readableFiles && meta.readableFiles.length) {
        meta.readableFiles.slice(0, 2).forEach((rf) => {
          items.push({
            badge: `Datei · ${rf.format}`,
            author: base.author,
            initials: "IA",
            title: `${meta.title} (${rf.format})`,
            body: `Direkt abrufbare Datei aus archive.org${meta.pages ? ` · ${meta.pages} Seiten` : ""}${meta.publisher ? ` · Verlag: ${meta.publisher}` : ""}.`,
            artifact: rf.fileName,
            archiveUrl: rf.url,
            tags: base.tags,
          });
        });
      }
      if (meta.subjects && meta.subjects.length) {
        items.push({
          badge: "Archiv-Themen",
          author: "Internet Archive",
          initials: "TH",
          title: `Schlagworte & Kontext: ${meta.subjects.slice(0, 4).join(" · ")}`,
          body: meta.description || base.body,
          artifact: `${meta.language || "Archiv"}${meta.pages ? ` · ${meta.pages} S.` : ""}`,
          archiveUrl: meta.readerUrl,
          tags: base.tags,
        });
      }
      if (items.length) {
        base.depthFloors = { ...(base.depthFloors || {}), "-1": items };
        if (state.floorZ < 0 || state.dilationLevel > 0) renderGrid(null, { animateLabyrinth: true, leporello: "unfold" });
      }
    } catch {}
  }

  // LIVE OPEN-WEB DEPTH: Zooming INTO any real RSS or Web card distills the full article on-demand
  // AND populates Ebene -1 with its real outgoing referenced links (each recursively diveable!).
  async function hydrateWebDepthForCard(card) {
    if (!card || !state.localCompanionOnline) return;
    const base = DATA.cards.find((c) => c.id === (card.baseId || card.id)) || card;
    if (!base || base._webDepthLoaded || base.archiveIdentifier) return;
    const isWebCard = !!(base.isRssItem || base.isWebDistilled || base.isWebLinkStub);
    const primaryLink = Array.isArray(base.outgoingLinks) && base.outgoingLinks[0] && base.outgoingLinks[0].url;
    if (!isWebCard || !primaryLink || !/^https?:\/\//i.test(primaryLink)) return;

    base._webDepthLoaded = true;
    try {
      const r = await fetch("/api/web/distill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: primaryLink }),
      });
      const data = await r.json();
      if (!r.ok || !data.ok || !data.card) return;
      const full = data.card;
      // Enrich the anchor card itself with full distilled paragraphs/cover if it was only an RSS excerpt or stub!
      if (Array.isArray(full.blocks) && full.blocks.length > (base.blocks || []).length) {
        base.blocks = full.blocks;
        base.body = full.body || base.body;
      }
      if (full.coverImage && !base.coverImage) base.coverImage = full.coverImage;
      const refLinks = (full.outgoingLinks || []).filter((l) => l && l.isReferencedLink && l.url);
      if (refLinks.length) {
        const existingUrls = new Set((base.outgoingLinks || []).map((l) => l.url));
        for (const rl of refLinks) {
          if (!existingUrls.has(rl.url)) {
            base.outgoingLinks = [...(base.outgoingLinks || []), rl];
            existingUrls.add(rl.url);
          }
        }
        const depthItems = refLinks.slice(0, 6).map((rl) => {
          let dom = "web";
          try { dom = new URL(rl.url).hostname.replace(/^www\./, ""); } catch {}
          const cid = makeCid(rl.url);
          const refId = `webref-${cid.split(":")[1]}`;
          const refCardObj = {
            id: refId,
            baseId: refId,
            cid,
            pool: "offen",
            cluster: dom,
            color: "#3d6b7d",
            author: dom,
            initials: dom.slice(0, 2).toUpperCase(),
            badge: `Verlinkt · ${dom}`,
            title: rl.label || dom,
            body: `Verlinkte Quelle aus „${shortLabel(base.title, 48)}“ — reinzoomen entschlackt diesen Artikel live.`,
            artifact: `${dom} · Live-Web-Link`,
            tags: [...(base.tags || []).slice(0, 2), dom.split(".")[0]].filter(Boolean),
            isWebLinkStub: true,
            outgoingLinks: [rl],
            depthFloors: {},
          };
          if (!DATA.cards.some((c) => c.id === refId)) DATA.cards.push(refCardObj);
          return refCardObj;
        });
        base.depthFloors = { ...(base.depthFloors || {}), "-1": depthItems };
        if (state.floorZ < 0 || state.dilationLevel > 0) renderGrid(null, { animateLabyrinth: true, leporello: "unfold" });
      }
    } catch {}
  }

  function renderTrailSvg() {
    const svg = $("#trail-svg");
    if (!svg) return;
    const edges = [];
    const seenEdgeKeys = new Set();
    const addEdge = (a, b, kind) => {
      if (!a || !b || a.uid === b.uid) return;
      const k = a.uid < b.uid ? `${a.uid}::${b.uid}` : `${b.uid}::${a.uid}`;
      if (seenEdgeKeys.has(k)) return;
      seenEdgeKeys.add(k);
      edges.push({ a, b, kind });
    };

    let depthSpokes = "";
    if (state.floorZ < 0) {
      const cx = 3000;
      const cy = 3000;
      const rHalo = Math.round(Math.min(cellW(), cellH()) * 0.66);
      depthSpokes += `<circle class="depth-halo" cx="${cx}" cy="${cy}" r="${rHalo}"></circle>`;
      const anchorTile = state.currentTiles.find((t) => t.isAnchorTile) || null;
      for (const t of state.currentTiles) {
        if (t.isAnchorTile || t.isClearing || t.isToothGap) continue;
        if (Math.abs(t.gx) <= 1 && Math.abs(t.gy) <= 1) {
          depthSpokes += `<line class="depth-spoke" x1="${cx}" y1="${cy}" x2="${t.wx + 3000}" y2="${t.wy + 3000}"></line>`;
          if (anchorTile) addEdge(anchorTile, t, "spoke");
        }
      }
    }

    // Semantic dashed link lines between visible cards (Remix / Reply / Embedded BSP Provenance)!
    const tileByBaseId = new Map();
    for (const t of state.currentTiles) {
      if (t.isClearing || t.isToothGap) continue;
      tileByBaseId.set(t.baseId, t);
      if (Array.isArray(t.islandCards)) {
        for (const ic of t.islandCards) {
          if (ic && ic.baseId && !tileByBaseId.has(ic.baseId)) tileByBaseId.set(ic.baseId, t);
        }
      }
    }
    let linkLines = "";
    const addSemanticLink = (fromTile, targetBaseId) => {
      if (!fromTile || !targetBaseId) return;
      const toTile = tileByBaseId.get(targetBaseId);
      if (!toTile || toTile.uid === fromTile.uid) return;
      const prevLen = edges.length;
      addEdge(fromTile, toTile, "link");
      if (edges.length > prevLen) {
        linkLines += `<line class="trail-link-path" x1="${fromTile.wx + 3000}" y1="${fromTile.wy + 3000}" x2="${toTile.wx + 3000}" y2="${toTile.wy + 3000}"></line>`;
      }
    };
    for (const t of state.currentTiles) {
      if (t.isClearing || t.isToothGap) continue;
      if (t.forkedFrom && t.forkedFrom.baseId) addSemanticLink(t, t.forkedFrom.baseId);
      if (t.replyTo && t.replyTo.baseId) addSemanticLink(t, t.replyTo.baseId);
      if (Array.isArray(t.provenance)) {
        for (const p of t.provenance) if (p && p.originBaseId) addSemanticLink(t, p.originBaseId);
      }
    }

    const walked = state.currentTiles
      .filter((t) => !t.isClearing && !t.isAnchorTile && !t.isToothGap && isCardSeen(t))
      .map((t) => {
        const rec = state.seenByCid[t.cid] || Object.values(state.seenByCid).find((v) => v.baseId === t.baseId);
        return { tile: t, wx: t.wx + 3000, wy: t.wy + 3000, ts: rec ? rec.seenAt : 0 };
      })
      .sort((a, b) => a.ts - b.ts);
    for (let i = 0; i + 1 < walked.length; i++) {
      addEdge(walked[i].tile, walked[i + 1].tile, "trail");
    }
    state.visibleThreadEdges = edges;

    if (walked.length < 2) {
      const singleDot = walked.length === 1
        ? `<circle class="trail-pebble" cx="${walked[0].wx}" cy="${walked[0].wy}" r="5"></circle>`
        : "";
      svg.innerHTML = depthSpokes + linkLines + singleDot;
      return;
    }
    const d = walked.map((p, i) => `${i === 0 ? "M" : "L"}${p.wx} ${p.wy}`).join(" ");
    const dots = walked.map((p) => `<circle class="trail-pebble" cx="${p.wx}" cy="${p.wy}" r="4.5"></circle>`).join("");
    svg.innerHTML = `${depthSpokes}${linkLines}<path class="trail-path" d="${d}"></path>${dots}`;
  }

  // ==================== PER-SPACE RAM-MIXER / FEED COMPOSITES (2.2x CRAFTED VS 1.0x RAW) ====================
  function encodeCompositeHash(name, vector, owner = "Du") {
    const payload = {
      v: 1,
      n: String(name || "Composite").slice(0, 48),
      o: String(owner || "Gast").slice(0, 24),
      t: vector.tags || {},
      c: vector.curators || {},
      s: vector.sources || [],
      sub: round2(vector.substancePref ?? 0),
    };
    const json = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `#composite=${b64}`;
  }

  function decodeCompositeOrRecipeToken(rawStr) {
    const str = String(rawStr || "").trim();
    if (!str) return null;
    const cm = str.match(/#?composite=([A-Za-z0-9_-]+)/);
    if (cm) {
      try {
        const b64 = cm[1].replace(/-/g, "+").replace(/_/g, "/");
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const obj = JSON.parse(new TextDecoder().decode(bytes));
        if (obj && obj.t && typeof obj.t === "object") {
          return {
            name: String(obj.n || "Freundes-Composite").slice(0, 48),
            owner: String(obj.o || "Gast").slice(0, 24),
            vector: {
              tags: obj.t,
              curators: obj.c || {},
              sources: Array.isArray(obj.s) ? obj.s : [],
              substancePref: Number(obj.sub ?? 0),
              precision: CRAFTED_VECTOR_PRECISION,
            },
          };
        }
      } catch {}
    }
    try {
      const rec = decodeRecipe(str);
      if (rec && (rec.tagGroups || rec.name)) {
        const tags = {};
        for (const g of rec.tagGroups || []) {
          for (const [k, v] of Object.entries(g.tags || {})) tags[k] = round2(v);
        }
        return {
          name: rec.name || "Geteiltes Rezept",
          owner: "Gast",
          color: rec.color,
          vector: {
            tags,
            curators: rec.curators || {},
            sources: rec.sources || [],
            substancePref: Number(rec.substancePref ?? 0),
            precision: CRAFTED_VECTOR_PRECISION,
          },
        };
      }
    } catch {}
    return null;
  }

  function listCraftedVectorCards() {
    const out = [];
    const seen = new Set();
    // 1. Frozen Composite-Cards & published Forge-Cards with compressed vectors
    for (const c of DATA.cards || []) {
      if ((c.isCompositeCard || c.isForgeDoc) && c.feedVector && c.feedVector.tags) {
        const key = `card::${c.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          ramId: key,
          baseId: c.id,
          title: c.title,
          color: c.color || "#368470",
          cluster: c.cluster || "Composite",
          kind: "crafted",
          badge: c.isCompositeCard ? "Composite 2.2×" : "Forge 2.2×",
          vector: c.feedVector,
          owner: c.vectorOwner || "Du",
        });
      }
    }
    // 2. Saved Feed-Extracts / Snapshots
    for (const sn of state.recipeSnapshots || []) {
      const key = `snap::${sn.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        ramId: key,
        baseId: (sn.anchorCard && sn.anchorCard.baseId) || key,
        title: sn.name,
        color: sn.color || "#3d6b7d",
        cluster: sn.originTrail || "Extrakt",
        kind: "crafted",
        badge: "Extrakt 2.2×",
        vector: {
          tags: sn.tags || {},
          curators: sn.curators || {},
          sources: sn.sources || [],
          substancePref: Number(sn.substancePref ?? 0),
          precision: CRAFTED_VECTOR_PRECISION,
        },
        owner: "Du",
      });
    }
    // 3. Crafted Space Recipes (always ready to intersect 2–3 of your interest hubs!)
    for (const sp of state.spaces || []) {
      const key = `space::${sp.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const cfg = spaceToConfig(sp);
      out.push({
        ramId: key,
        baseId: key,
        title: sp.name,
        color: sp.color || "#368470",
        cluster: sp.name,
        kind: "crafted",
        badge: "Feed 2.2×",
        vector: {
          tags: cfg.tags || {},
          curators: cfg.curators || {},
          sources: cfg.sources || [],
          substancePref: Number(cfg.substancePref ?? 0),
          precision: CRAFTED_VECTOR_PRECISION,
        },
        owner: "Du",
      });
    }
    return out;
  }

  function toggleCraftedVectorInRam(item, opts = {}) {
    const sp = activeSpace();
    const pins = activePins(sp);
    const uid = item.ramId || `vec::${item.baseId || makeCid(item.title)}`;
    const idx = pins.findIndex((p) => p.uid === uid || (item.baseId && p.baseId === item.baseId));
    if (idx >= 0) {
      const removed = pins.splice(idx, 1)[0];
      toast(`Aus RAM entfernt: „${shortLabel(removed.title, 26)}“`);
    } else {
      const topTags = Object.entries((item.vector && item.vector.tags) || {})
        .filter(([, w]) => Number(w) > 0.1)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([k]) => k);
      pins.push({
        uid,
        baseId: item.baseId || uid,
        cid: makeCid(uid + item.title),
        author: opts.isGuest ? `Gast: ${item.owner || "Freund"}` : item.owner || "Du",
        cluster: item.cluster || item.title,
        color: item.color || (opts.isGuest ? "#8e5ea2" : "#368470"),
        title: item.title,
        body: `Komprimierter Feed-Vektor (${CRAFTED_VECTOR_PRECISION}× Präzision)`,
        artifact: `${Object.keys((item.vector && item.vector.tags) || {}).length} Gewichte`,
        tags: topTags,
        kind: "crafted",
        precision: CRAFTED_VECTOR_PRECISION,
        mixWeight: 1.0,
        isGuest: !!opts.isGuest,
        owner: item.owner || (opts.isGuest ? "Gast" : "Du"),
        vector: item.vector,
      });
      // Auto-switch to Intersection when user deliberately throws 2+ crafted Feeds into RAM for the first time!
      if (!state.compositeModeBySpace[sp.id] && pins.filter((p) => p.kind === "crafted").length >= 2) {
        state.compositeModeBySpace[sp.id] = "intersect";
      }
      toast(
        opts.isGuest
          ? `Gast-Karte „${shortLabel(item.title, 24)}“ (2.2×) dazugepinnt — Feed baut sich live um!`
          : `Gestaltete Karte „${shortLabel(item.title, 24)}“ (2.2×) gepinnt — Feed baut sich live um!`
      );
    }
    renderPinRail();
    if (state.ramMixerOpen) renderRamMixerPopover();
    renderGrid();
  }

  function setRamMixerOpen(open) {
    state.ramMixerOpen = !!open;
    const pop = $("#ram-mixer-popover");
    if (pop) pop.classList.toggle("hidden", !state.ramMixerOpen);
    const btn = $("#btn-ram-mixer");
    if (btn) btn.classList.toggle("active", state.ramMixerOpen);
    if (state.ramMixerOpen) renderRamMixerPopover();
  }

  function renderRamMixerPopover() {
    const body = $("#rmp-body");
    if (!body) return;
    const sp = activeSpace();
    const pins = activePins(sp);
    const comp = computeRamComposite(sp);
    const mode = activeCompositeMode(sp);
    const craftedPool = listCraftedVectorCards();
    const activePinIds = new Set(pins.flatMap((p) => [p.uid, p.baseId].filter(Boolean)));

    const activeSectionHtml = pins.length
      ? `<div>
          <div class="rmp-sec-lbl">
            <span>Aktive Pins (${pins.length})</span>
            <span class="mono" style="color:var(--accent);">Schärfe ${comp.sharpnessPct} % · ${comp.craftedCount}× 2.2× / ${comp.rawCount}× 1.0×</span>
          </div>
          <div class="rmp-sharp-bar"><div class="rmp-sharp-fill" style="width:${comp.sharpnessPct}%"></div></div>
          ${pins
            .map((p, idx) => {
              const isCrafted = p.kind === "crafted" || !!(p.vector && p.vector.tags);
              const prec = Number(p.precision || (isCrafted ? CRAFTED_VECTOR_PRECISION : RAW_PIN_PRECISION));
              const mw = clamp(Number(p.mixWeight ?? 1.0), 0.25, 2.0);
              const rowCls = p.isGuest ? "is-guest" : isCrafted ? "is-crafted" : "";
              const badgeTxt = p.isGuest
                ? `Gast · ${prec.toFixed(1)}×`
                : isCrafted
                ? `Gestaltet · ${prec.toFixed(1)}×`
                : `Roh-Pin · ${prec.toFixed(1)}×`;
              return `
              <div class="rmp-active-row ${rowCls}">
                <div class="rmp-active-top">
                  <span style="display:flex;align-items:center;gap:6px;min-width:0;">
                    <span class="tdot" style="background:${esc(p.color || "#368470")};flex-shrink:0;"></span>
                    <strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.title)}</strong>
                  </span>
                  <span style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
                    <span class="mono sm muted">${esc(badgeTxt)}</span>
                    <button type="button" class="pr-chip-x" data-rmp-unpin="${idx}" title="Entfernen">×</button>
                  </span>
                </div>
                <div class="rmp-slider-row">
                  <span class="mono sm muted">Gewicht</span>
                  <input type="range" min="0.25" max="2.0" step="0.05" value="${mw.toFixed(2)}" data-rmp-weight="${idx}" />
                  <span class="mono sm" style="min-width:34px;text-align:right;">${mw.toFixed(2)}×</span>
                </div>
              </div>`;
            })
            .join("")}
          <div class="rmp-vec-preview">
            ${Object.entries(comp.blendedTags)
              .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
              .slice(0, 8)
              .map(([k, w]) => `<span class="rmp-vec-tag ${w >= 0 ? "pos" : "neg"}">${w >= 0 ? "+" : ""}${w.toFixed(2)} #${esc(k)}</span>`)
              .join("")}
          </div>
        </div>`
      : `<div class="muted sm" style="font-size:12px;line-height:1.45;">
           Noch nichts gepinnt — pinne Karten direkt auf dem Brett (1.0×) oder wirf unten <strong>eigene Forge-/Feed-Karten</strong> (2.2×) rein. Der Feed baut sich sofort live um deine Pins auf.
         </div>`;

    const poolChipsHtml = craftedPool
      .slice(0, 12)
      .map((it) => {
        const inRam = activePinIds.has(it.ramId) || activePinIds.has(it.baseId);
        return `
        <button type="button" class="rmp-pick-chip ${inRam ? "is-in-ram" : ""}" data-rmp-toggle-crafted="${esc(it.ramId)}" title="${esc(it.badge)} · ${Object.keys((it.vector && it.vector.tags) || {}).length} Gewichte">
          <span class="tdot" style="background:${esc(it.color)}"></span>
          <span>${esc(shortLabel(it.title, 22))}</span>
          <span class="mono sm muted" style="font-size:9.5px;">${inRam ? "✓" : "2.2×"}</span>
        </button>`;
      })
      .join("");

    body.innerHTML = `
      ${activeSectionHtml}
      <div>
        <div class="rmp-sec-lbl">
          <span>Eigene Forge- &amp; Feed-Karten dazupinnen (2.2×)</span>
          <span class="mono sm muted">${pins.length >= 2 ? (mode === "intersect" ? "Schnittmenge aktiv" : "Live-Mix") : "2–3 kombinieren"}</span>
        </div>
        <div class="rmp-pick-grid">${poolChipsHtml}</div>
      </div>
      <div>
        <div class="rmp-sec-lbl">
          <span>Gemeinsam browsen · Freundes-Karte dazupinnen (Gast 2.2×)</span>
        </div>
        <div class="rmp-collab-row">
          <input type="text" id="rmp-guest-name" style="flex:0 0 88px;min-width:74px;" placeholder="Name (opt.)" />
          <input type="text" id="rmp-guest-link" placeholder="#composite=… oder #recipe=… einfügen" />
          <button type="button" class="btn sm" id="btn-rmp-guest-add">Dazupinnen</button>
        </div>
        <div style="margin-top:6px;display:flex;gap:5px;flex-wrap:wrap;">
          <button type="button" class="rmp-pick-chip" data-rmp-demo-guest="lea" title="Beispiel einer gestalteten Freundes-Karte für gemeinsames Browsen">+ Beispiel-Gast: Lea (Analog-Synth &amp; Zines)</button>
          <button type="button" class="rmp-pick-chip" data-rmp-demo-guest="milo" title="Beispiel einer gestalteten Freundes-Karte für gemeinsames Browsen">+ Beispiel-Gast: Milo (Live-Vocals &amp; Fotografie)</button>
        </div>
      </div>
      <div class="rmp-foot-actions">
        <button type="button" class="btn primary sm" id="btn-rmp-to-forge" ${pins.length ? "" : "disabled"} title="Gepinnte Karten + komprimierten 2.2× Mix-Vektor direkt als neue Forge-Karte öffnen">→ Forge (erbt 2.2×)</button>
        <button type="button" class="btn sm" id="btn-rmp-share" ${pins.length ? "" : "disabled"}>Pins teilen</button>
        ${pins.length ? `<button type="button" class="btn ghost sm" id="btn-rmp-clear">Lösen</button>` : ""}
      </div>
    `;
  }

  function activePinAlgoMode(sp = activeSpace()) {
    const m = state.pinAlgoModeBySpace && state.pinAlgoModeBySpace[sp.id];
    return m === "anchor" || m === "strong" ? m : "soft";
  }

  function promoteCardToSurface(cardId) {
    const sp = activeSpace();
    if (!cardId) return;
    sp.curatedCardIds = Array.from(new Set([cardId, ...(sp.curatedCardIds || [])]));
    persistSpacesLocal();
  }

  function bspReplaceLeafWithSplit(node, targetId, dir, newLeaf, ratio = 0.5) {
    if (!node) return null;
    if (node.dir && node.a && node.b) {
      return {
        ...node,
        a: bspReplaceLeafWithSplit(node.a, targetId, dir, newLeaf, ratio),
        b: bspReplaceLeafWithSplit(node.b, targetId, dir, newLeaf, ratio),
      };
    }
    if (node.id === targetId) {
      return {
        id: `sp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        dir,
        ratio,
        a: node,
        b: newLeaf,
      };
    }
    return node;
  }

  function bspAppendPaneToLayout(layout, newLeaf) {
    if (!layout) return 0;
    if (!layout.root) {
      layout.root = newLeaf;
      return 1;
    }
    const geo = [];
    bspCollectGeometry(layout.root, { x: 0, y: 0, w: 1, h: 1 }, geo, []);
    if (!geo.length) {
      layout.root = newLeaf;
      return 1;
    }
    let chosen = geo[0];
    if (geo.length === 2) {
      // Keep Pane 1 (original anchor content) calm on top/left; split Pane 2 harmoniously!
      chosen = geo[1];
    } else if (geo.length >= 3) {
      // Pick the largest-area cell so every harvested item gets balanced Swiss proportions!
      chosen = geo.reduce((best, cur) => (cur.rect.w * cur.rect.h > best.rect.w * best.rect.h ? cur : best), geo[0]);
    }
    const dir = geo.length === 1 ? "v" : geo.length === 2 ? "h" : chosen.rect.w >= chosen.rect.h ? "h" : "v";
    layout.root = bspReplaceLeafWithSplit(layout.root, chosen.leaf.id, dir, newLeaf, 0.5);
    return geo.length + 1;
  }

  // Pull a depth card directly INTO the focal anchor card's Vanilla BSP Baukasten!
  // Automatically upgrades a plain anchor card in-place at its EXACT (gx, gy) spot (zero muscle-memory loss!)
  // and subdivides space cleanly so every harvested gem lives inside the card you zoomed through.
  function absorbDepthCardIntoAnchor(depthCard, explicitAnchorId = null) {
    if (!depthCard) return false;
    const sp = activeSpace();
    const depthBase = DATA.cards.find((c) => c.id === (depthCard.baseId || depthCard.id)) || depthCard;
    const targetAnchorId = explicitAnchorId || (state.dilationFocus && state.dilationFocus.baseId) || null;
    const anchorBase = targetAnchorId && targetAnchorId !== depthBase.id ? DATA.cards.find((c) => c.id === targetAnchorId) : null;
    if (!anchorBase) {
      promoteCardToSurface(depthBase.id);
      renderGrid(null, { animateLabyrinth: true });
      toast(`„${shortLabel(depthBase.title, 26)}“ auf deinen Tisch (1×) geholt`);
      return true;
    }

    pushBoardUndo("Karte aus Tiefe aufgenommen");

    // 1. Preserve anchor's EXACT Level-0 (gx, gy) coordinate before upgrading to BSP so it never shifts!
    const anchorTileNow = state.currentTiles.find((x) => x.baseId === anchorBase.id);
    if (anchorTileNow) {
      const stride = state.dilationLevel > 0 ? (1 << state.dilationLevel) : 1;
      const origGx = typeof anchorTileNow.origGx === "number" ? anchorTileNow.origGx : Math.round(anchorTileNow.gx / stride);
      const origGy = typeof anchorTileNow.origGy === "number" ? anchorTileNow.origGy : Math.round(anchorTileNow.gy / stride);
      const posMap = spacePlacements(sp);
      if (!posMap[anchorBase.id]) {
        posMap[anchorBase.id] = { gx: origGx, gy: origGy };
        ENG.saveSpacePlacements({ spaceId: sp.id, positions: posMap, updatedAt: Date.now() });
      }
    }

    // 2. If anchorBase isn't a BSP Baukasten card yet, upgrade it cleanly in-place!
    if (!isBspTiledCard(anchorBase)) {
      const origAuthor = cleanCardSourceName(anchorBase.author || anchorBase.cluster || "Original");
      const origCid = anchorBase.cid || makeCid((anchorBase.id || "") + (anchorBase.title || ""));
      const aBlks = buildBlocksFallback(anchorBase);
      const aImg = aBlks.find((b) => (b.type === "image" || b.type === "linked-photo") && (b.imageUrl || b.blobCid));
      const aTxt = shortLabel(
        String(anchorBase.title || anchorBase.body || "").trim(),
        130
      );
      const baseLeaf = aImg
        ? {
            id: `p-${Date.now().toString(36)}-aimg`,
            kind: "image",
            imageUrl: aImg.imageUrl || null,
            blobCid: aImg.blobCid || null,
            fit: "cover",
            text: aTxt,
            align: "left",
            valign: "top",
          }
        : {
            id: `p-${Date.now().toString(36)}-abase`,
            kind: "quote",
            text: aTxt,
            originBaseId: anchorBase.id,
            originAuthor: origAuthor,
            originTitle: anchorBase.title || "",
            originCid: origCid,
            align: "left",
            valign: "top",
          };
      if (!anchorBase.isUserLocal && !anchorBase.forkedFrom) {
        anchorBase.forkedFrom = {
          baseId: anchorBase.id,
          cid: origCid,
          author: origAuthor,
          title: anchorBase.title || "",
          color: anchorBase.color || sp.color,
          cluster: anchorBase.cluster || sp.name,
        };
      }
      anchorBase.isUserLocal = true;
      anchorBase.isCollage = true;
      anchorBase.visibility = anchorBase.visibility || "local";
      anchorBase.cardStyle = { bg: "", ink: "", accent: sp.color || "#368470", font: "modern" };
      anchorBase.layout = {
        spanX: 1,
        spanY: 1,
        gap: 6,
        typo: "standard",
        rules: "fine",
        root: baseLeaf,
      };
    }

    // 3. Build a clean BSP pane leaf for the harvested depth card!
    const dAuthor = cleanCardSourceName(depthBase.author || depthBase.cluster || "Tiefe");
    const dCid = depthBase.cid || makeCid((depthBase.id || "") + (depthBase.title || ""));
    const dBlks = buildBlocksFallback(depthBase);
    const dImg = dBlks.find((b) => (b.type === "image" || b.type === "linked-photo") && (b.imageUrl || b.blobCid));
    const dAud = dBlks.find((b) => b.type === "audio");
    const leafId = `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    let newLeaf;
    if (dImg) {
      newLeaf = {
        id: leafId,
        kind: "image",
        imageUrl: dImg.imageUrl || null,
        blobCid: dImg.blobCid || null,
        fit: "cover",
        text: depthBase.title || dImg.caption || "",
        originBaseId: depthBase.id,
        originAuthor: dAuthor,
        originTitle: depthBase.title || "",
        originCid: dCid,
        align: "left",
        valign: "top",
      };
    } else if (dAud) {
      newLeaf = {
        id: leafId,
        kind: "audio",
        audioLabel: dAud.label || depthBase.title || "Audio",
        durationSec: dAud.durationSec || 30,
        peaks: dAud.peaks || ENG.syntheticPeaks(depthBase.id, 26),
        originBaseId: depthBase.id,
        originAuthor: dAuthor,
        originTitle: depthBase.title || "",
        originCid: dCid,
        align: "left",
        valign: "top",
      };
    } else {
      const snippet = shortLabel(
        depthBase.title && depthBase.body && !String(depthBase.body).startsWith(String(depthBase.title).slice(0, 18))
          ? `${depthBase.title} — ${String(depthBase.body).replace(/[*`>]/g, "").trim()}`
          : String(depthBase.title || depthBase.body || "").replace(/[*`>]/g, "").trim(),
        140
      );
      newLeaf = {
        id: leafId,
        kind: "quote",
        text: snippet,
        originBaseId: depthBase.id,
        originAuthor: dAuthor,
        originTitle: depthBase.title || "",
        originCid: dCid,
        align: "left",
        valign: "top",
      };
    }

    const totalPanes = bspAppendPaneToLayout(anchorBase.layout, newLeaf);
    anchorBase._absorbedIds = Array.from(new Set([...(anchorBase._absorbedIds || []), depthBase.id]));
    anchorBase.provenance = [
      ...(Array.isArray(anchorBase.provenance) ? anchorBase.provenance : []),
      {
        originBaseId: depthBase.id,
        originCid: dCid,
        originAuthor: dAuthor,
        originCluster: depthBase.cluster || "",
        originColor: depthBase.color || sp.color,
        originTitle: depthBase.title || "",
        originVisibility: depthBase.visibility || "public",
        sliceMode: "absorbed",
        sliceText: `Aus Tiefe geholt: „${shortLabel(depthBase.title || dAuthor, 44)}“`,
      },
    ];
    promoteCardToSurface(anchorBase.id);
    syncBspCardSummary(anchorBase, true);
    renderGrid(null, { animateLabyrinth: true });
    toast(`In „${shortLabel(anchorBase.title || dAuthor, 22)}“ eingebaut (${totalPanes} Zellen)`);
    return true;
  }

  function togglePinTile(tile) {
    const sp = activeSpace();
    const pins = activePins(sp);
    const idx = pins.findIndex((p) => p.uid === tile.uid || p.baseId === tile.baseId);
    if (idx >= 0) {
      const removed = pins.splice(idx, 1)[0];
      toast(`Abgepinnt: „${shortLabel(removed.title, 28)}“ — Space entspannt zurück aufs Rezept`);
    } else {
      if (tile.isInterstitial || state.dilationLevel > 0) promoteCardToSurface(tile.baseId);
      const fullBase = DATA.cards.find((c) => c.id === tile.baseId);
      const craftedVec = (tile.feedVector || (fullBase && fullBase.feedVector)) || null;
      const isCrafted = !!(craftedVec && craftedVec.tags && Object.keys(craftedVec.tags).length);
      const precision = isCrafted ? CRAFTED_VECTOR_PRECISION : RAW_PIN_PRECISION;
      pins.push({
        uid: tile.uid,
        baseId: tile.baseId,
        cid: tile.cid || makeCid(tile.baseId + tile.title),
        author: tile.author,
        cluster: tile.cluster,
        color: tile.color,
        pool: (fullBase && fullBase.pool) || tile.pool || null,
        title: tile.title,
        body: tile.body,
        artifact: tile.artifact,
        tags: [...(tile.tags || [])],
        kind: isCrafted ? "crafted" : "raw",
        precision,
        mixWeight: 1.0,
        isGuest: false,
        owner: isCrafted ? "Du" : "RSS/Web",
        vector: craftedVec,
      });
      toast(
        isCrafted
          ? `Gestaltete Karte angepinnt (2.2× Vektor-Präzision) — Moodboard schärft sich!`
          : `Roh-Kachel angepinnt (1.0× Signal) — Algo in „${sp.name}“ zieht Richtung ${tile.cluster}`
      );
    }
    renderPinRail();
    if (state.ramMixerOpen) renderRamMixerPopover();
    renderGrid();
  }

  function renderPinRail() {
    persistPinsLocal();
    const sp = activeSpace();
    const pins = activePins(sp);
    const has = pins.length > 0;
    document.body.classList.toggle("has-pins", has);
    const rail = $("#pin-rail");
    if (!rail) return;
    rail.classList.toggle("hidden", !has);

    // Update topbar Mixer badge
    const mixerBadge = $("#ram-mixer-count");
    if (mixerBadge) {
      mixerBadge.textContent = String(pins.length);
      mixerBadge.classList.toggle("hidden", !has);
    }
    if (!has) return;

    const comp = computeRamComposite(sp);
    const sharpEl = $("#pr-sharp");
    if (sharpEl) {
      sharpEl.textContent = `Schärfe ${comp.sharpnessPct} %`;
      sharpEl.classList.remove("hidden");
    }
    const modeSw = $("#pr-mode-switch");
    if (modeSw) {
      modeSw.classList.toggle("hidden", pins.length < 2);
      const curMode = activeCompositeMode(sp);
      modeSw.querySelectorAll("[data-ram-mode]").forEach((b) => {
        b.classList.toggle("active", b.dataset.ramMode === curMode);
      });
    }

    const tw = flattenedTags(sp);
    $("#pr-chips").innerHTML = pins
      .map((p, idx) => {
        const ring = buildTileRing(p, tw);
        const isCrafted = p.kind === "crafted" || !!(p.vector && p.vector.tags);
        const prec = Number(p.precision || (isCrafted ? CRAFTED_VECTOR_PRECISION : RAW_PIN_PRECISION));
        const mw = clamp(Number(p.mixWeight ?? 1.0), 0.25, 2.0);
        const cls = p.isGuest ? "is-guest" : isCrafted ? "is-crafted" : "";
        const precLabel = p.isGuest
          ? `Gast ${prec.toFixed(1)}×`
          : mw !== 1
          ? `${prec.toFixed(1)}×·${mw.toFixed(1)}`
          : `${prec.toFixed(1)}×`;
        return `
      <span class="pr-chip ${cls}">
        <span class="tdot is-ring" style="--c:${esc(p.color)};--ring:${esc(ring.css)}"></span>
        <button type="button" class="pr-chip-go" data-focus-pin="${idx}" title="Zu „${esc(p.title)}“ springen">${esc(shortLabel(p.title, 20))}</button>
        <button type="button" class="pr-prec-btn" data-cycle-pin-weight="${idx}" title="${isCrafted ? "Gestaltete Feed-Karte (2.2× Präzision)" : "Roh-Kachel (1.0×)"} · Klick wechselt Misch-Gewicht (0.5× / 1.0× / 1.5×)">${esc(precLabel)}</button>
        <button type="button" class="pr-chip-x" data-unpin-idx="${idx}" title="Aus RAM lösen">×</button>
      </span>`;
      })
      .join("");
  }

  function focusPinnedCard(pin) {
    if (!pin) return;
    // Jump cleanly to Surface centered on this pinned card (or pan directly to it if already visible!)
    const onScreen = state.currentTiles.find((t) => t.uid === pin.uid || t.baseId === pin.baseId);
    if (onScreen) {
      state.target.x = onScreen.wx;
      state.target.y = onScreen.wy;
      state.vel.x = state.vel.y = 0;
      return;
    }
    state.diveStack = [];
    state.floorZ = 0;
    renderGrid("up");
    const landed = state.currentTiles.find((t) => t.baseId === pin.baseId) || state.currentTiles[0];
    state.cam.x = state.target.x = landed ? landed.wx : 0;
    state.cam.y = state.target.y = landed ? landed.wy : 0;
    state.vel.x = state.vel.y = 0;
    updateHudNow();
  }

  function pinsToCollage() {
    const sp = activeSpace();
    const pins = activePins(sp);
    if (!pins.length) return;
    const comp = computeRamComposite(sp);
    const mode = activeCompositeMode(sp);
    const doc = ensureWorkingForgeDraft();
    let added = 0;
    for (const p of pins) {
      const already = (doc.citations || []).some((c) => c.baseId === p.baseId);
      if (already) continue;
      addBacklinkToForgeDoc({ card: p, scope: "post", preferredMode: "quote" });
      added++;
    }
    // Directly inherit the compressed 2.2x Mix Vector from the active pins — every Forge card IS a reusable composite!
    doc.feedVector = {
      tags: { ...comp.blendedTags },
      curators: { ...comp.blendedCurators },
      sources: comp.blendedSources.length ? [...comp.blendedSources] : [...(sp.sources || [])],
      substancePref: comp.blendedSubstancePref,
      precision: CRAFTED_VECTOR_PRECISION,
      mode,
      sharpnessPct: comp.sharpnessPct,
      pinCount: pins.length,
      hasGuest: comp.guestCount > 0,
      pinNames: pins.map((p) => shortLabel(p.title, 20)),
      label: comp.guestCount > 0 ? "Gemeinsamer Forge-Mix" : "Forge-Mix (2.2×)",
    };
    const topPosTags = Object.entries(comp.blendedTags)
      .filter(([, w]) => w > 0.1)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k]) => k);
    if (topPosTags.length) {
      doc.tags = Array.from(new Set([...(doc.tags || []), ...topPosTags])).slice(0, 7);
    }
    if (!doc.title || !doc.title.trim()) {
      const names = pins.map((p) => shortLabel(p.title, 20)).slice(0, 3);
      doc.title = names.length > 1 ? `Mix: ${names.join(" × ")}` : `Forge: ${names[0]}`;
    }
    persistActiveForgeDoc();
    setRamMixerOpen(false);
    updateGalleryBadge();
    openInBoardForge(false);
    toast(
      added
        ? `${added} Pin(s) + komprimierter 2.2× Mix-Vektor (${comp.sharpnessPct} %) in deine Forge übernommen!`
        : `2.2× Mix-Vektor (${comp.sharpnessPct} %) in deinen Forge-Entwurf aktualisiert!`
    );
  }

  // ==================== UNIFIED CLIP STAGING (DIRECT INTO WORKING FORGE DRAFT!) ====================
  function getActiveWorkingForgeDraft() {
    if (!state.forgeDocs || !state.forgeDocs.length) return null;
    const doc = state.forgeDocs.find((d) => d.id === state.activeForgeId) || state.forgeDocs[0];
    if (!doc || doc.publishedAt || doc.isStarter) return null;
    return doc;
  }

  function isTileCollected(tile) {
    const bid = tile && (tile.baseId || tile.id);
    if (!bid) return false;
    const doc = getActiveWorkingForgeDraft();
    if (!doc) return false;
    return (
      (doc.citations || []).some((c) => c.baseId === bid) ||
      (doc.bricks || []).some((b) => b.originBaseId === bid)
    );
  }

  function toggleCollectTile(tile) {
    const bid = tile && (tile.baseId || tile.id);
    if (!bid) return;
    const existingDraft = getActiveWorkingForgeDraft();
    const alreadyStaged =
      existingDraft &&
      ((existingDraft.citations || []).some((c) => c.baseId === bid) ||
        (existingDraft.bricks || []).some((b) => b.originBaseId === bid));

    if (alreadyStaged && existingDraft) {
      existingDraft.bricks = (existingDraft.bricks || []).filter((b) => b.originBaseId !== bid);
      if (!existingDraft.bricks.some((b) => b.type === "text")) {
        existingDraft.bricks.unshift({ type: "text", heading: "", text: "" });
      }
      existingDraft.citations = (existingDraft.citations || []).filter((c) => c.baseId !== bid);
      persistActiveForgeDoc();
      updateGalleryBadge();
      renderGrid();
      if (state.galleryDrawerOpen) {
        renderGalleryDrawer();
        renderForgeCanvas();
      }
      toast(`Clip entfernt (${activeForgeStagedCount()} im Forge-Entwurf)`);
      return;
    }

    addBacklinkToForgeDoc({ card: tile, scope: "post", preferredMode: "quote" });
    updateGalleryBadge();
    renderGrid();
    if (state.galleryDrawerOpen) {
      renderGalleryDrawer();
      renderForgeCanvas();
    }
    const n = activeForgeStagedCount();
    toast(
      state.inlineForgeOpen || state.galleryDrawerOpen
        ? `Direkt in offene Forge geclippt (${n})!`
        : `Als Clip in Forge-Entwurf gelegt (${n}) — oben auf „Forge“ oder im Brett öffnen`
    );
  }

  function updateCollageBadge() {
    updateGalleryBadge();
    updateMoreMenuDot();
  }

  function setCollageDrawerOpen(open) {
    if (open) openInBoardForge(false);
  }

  function renderCollageDrawer() {}

  async function downloadActiveForgeHtml5() {
    const doc = ensureForgeDocs();
    const cids = new Set();
    if (doc.style && doc.style.bgImageBlobCid) cids.add(doc.style.bgImageBlobCid);
    for (const b of doc.bricks || []) {
      if (b.blobCid) cids.add(b.blobCid);
      for (const im of b.items || []) {
        if (im.blobCid) cids.add(im.blobCid);
      }
    }
    const blobDataUrls = {};
    for (const cid of cids) {
      const dataUrl = await ENG.blobCidToDataUrl(cid);
      if (dataUrl) blobDataUrls[cid] = dataUrl;
    }
    const html = ENG.exportForgeHtml5(doc, blobDataUrls);
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const slug = String(doc.title || "feed-dokument")
      .toLowerCase()
      .replace(/[^a-z0-9äöüß]+/gi, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "feed-dokument";
    const filename = `Feed_${slug}.html`;
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast(`Vanilla-HTML5 exportiert: ${filename} (0 Framework · 0 Tracking)`);
    return { filename, html };
  }

  function updateCollageBadge() {
    const pill = $("#collage-count");
    const n = state.collageTray.length;
    if (pill) {
      pill.textContent = String(n);
      pill.classList.toggle("hidden", n === 0);
    }
    updateMoreMenuDot();
  }

  function setCollageDrawerOpen(open) {
    state.collageDrawerOpen = open;
    if (open) closeAllSideDrawers("collage");
    $("#collage-drawer").classList.toggle("hidden", !open);
    if (open) renderCollageDrawer();
  }

  function renderCollageDrawer() {
    const sp = activeSpace();
    const n = state.collageTray.length;
    $("#cd-snip-count").textContent = String(n);
    $("#cd-target-space").textContent = `Ziel: ${sp.name}`;
    $("#btn-cd-publish").disabled = n === 0;
    const toForgeBtn = $("#btn-cd-to-forge");
    if (toForgeBtn) toForgeBtn.disabled = n === 0;

    // Provenance Privacy Guard: refuse "public" if ANY snippet comes from an E2EE or local-only source!
    const guard = ENG.checkPublicAllowed(state.collageTray, DATA.cards);
    if (!guard.allowed && state.collageVisibility === "public") {
      state.collageVisibility = "e2ee";
    }
    $$("#cd-vis-switch .seg-btn").forEach((b) => {
      const isPub = b.dataset.vis === "public";
      b.disabled = isPub && !guard.allowed;
      b.classList.toggle("active", b.dataset.vis === state.collageVisibility);
    });
    const guardEl = $("#cd-vis-guard");
    if (!guard.allowed) {
      guardEl.textContent = `Öffentlich gesperrt: enthält privaten Schnipsel (${guard.blockedBy.join(", ")}). Erst entfernen, um öffentlich freizugeben.`;
      guardEl.classList.remove("hidden");
    } else {
      guardEl.classList.add("hidden");
    }
    $("#cd-vis-hint").textContent =
      state.collageVisibility === "local"
        ? "Bleibt dauerhaft lokal in deinem Geräte-Vault (IndexedDB) — verlässt dein Gerät nicht."
        : state.collageVisibility === "e2ee"
        ? "Nur für dein Wohnzimmer (AES-256-GCM) — öffentliche Quellen leaken niemals private Backlinks."
        : "Öffentlich erlaubt (Opt-in · signiert) — Original-Autoren erhalten nachvollziehbare Provenienz-Backlinks.";

    const previewHash = n ? makeCid(state.collageTray.map((s) => s.originCid).join("+")) : "keine Schnipsel";
    $("#cd-cid-preview").textContent = n ? previewHash : "Ablage leer";

    if (!n) {
      $("#cd-snippets").innerHTML = `<div class="cd-empty">Klicke auf beliebigen Karten (auch über verschiedene Spaces hinweg) auf <strong>+ Clip</strong>, um Schnipsel mit Provenienz fürs Arbeits-Tablett mitzunehmen — nutzbar als schnelle Collage oder direkt in der <strong>Forge</strong>.</div>`;
      return;
    }

    $("#cd-snippets").innerHTML = state.collageTray
      .map(
        (sn, idx) => `
      <div class="cd-snip-card" style="--sc:${esc(sn.originColor)}">
        <div class="cd-snip-head">
          <div class="cd-snip-meta">
            <strong>${esc(sn.originAuthor)}</strong>
            <span class="muted">· ${esc(sn.originCluster)}</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span class="cd-snip-cid">${esc(sn.originCid)}</span>
            <button type="button" class="ts-del" data-rm-snip="${idx}" title="Schnipsel entfernen">×</button>
          </div>
        </div>
        <div class="cd-snip-modes">
          <button type="button" class="cd-mode-btn ${sn.sliceMode === "artifact" ? "active" : ""}" data-snip-mode="artifact" data-snip-idx="${idx}">Artefakt</button>
          <button type="button" class="cd-mode-btn ${sn.sliceMode === "quote" ? "active" : ""}" data-snip-mode="quote" data-snip-idx="${idx}">Zitat</button>
          <button type="button" class="cd-mode-btn ${sn.sliceMode === "full" ? "active" : ""}" data-snip-mode="full" data-snip-idx="${idx}">Beides</button>
        </div>
        <input type="text" class="cd-snip-input" value="${esc(sn.sliceText)}" data-snip-text="${idx}" aria-label="Ausgeschnittener Text" />
      </div>`
      )
      .join("");
  }

  function publishCollagePost() {
    if (!state.collageTray.length) return;
    const sp = activeSpace();
    const rawTitle = ($("#cd-title").value || "").trim();
    const rawNote = ($("#cd-note").value || "").trim();
    const clusters = Array.from(new Set(state.collageTray.map((s) => s.originCluster)));
    const title = rawTitle || `Collage: ${clusters.slice(0, 2).join(" + ")} (${state.collageTray.length} Schnipsel)`;
    const body =
      rawNote ||
      `Zusammengestellt aus ${state.collageTray.length} verifizierten Quellen — reinzoomen entfaltet den vollständigen Provenienz-Graph.`;
    const tags = Array.from(new Set(state.collageTray.flatMap((s) => s.tags || []))).slice(0, 4);
    const guard = ENG.checkPublicAllowed(state.collageTray, DATA.cards);
    const finalVis = state.collageVisibility === "public" && !guard.allowed ? "e2ee" : state.collageVisibility;
    const isPrivate = finalVis === "e2ee";
    const prov = state.collageTray.map((s) => ({
      originBaseId: s.originBaseId,
      originCid: s.originCid,
      originAuthor: s.originAuthor,
      originCluster: s.originCluster,
      originColor: s.originColor,
      originTitle: s.originTitle,
      originVisibility: s.originVisibility || "public",
      sliceMode: s.sliceMode,
      sliceText: s.sliceText,
    }));
    const newId = `col-${Date.now().toString(36)}`;
    const cid = makeCid(newId + prov.map((p) => p.originCid).join("|"));
    const targetPool = (sp.sources && sp.sources[0]) || "fanclub";

    const newCard = {
      id: newId,
      cid,
      pool: targetPool,
      cluster: clusters[0] || sp.name,
      minutesAgo: 0,
      author: `Du · ${ENG.visibilityShort(finalVis)}`,
      initials: "DU",
      meta: `gerade · ${ENG.visibilityShort(finalVis)}`,
      source: `Collage · ${prov.length} Quellen`,
      color: isPrivate ? "#368470" : sp.color,
      isCollage: true,
      isUserLocal: true,
      visibility: finalVis,
      provenance: prov,
      title,
      body,
      blocks: [{ type: "text", text: body }],
      artifact: `${cid} · ${prov.length} Quellen · ${ENG.visibilityShort(finalVis)}`,
      tags: tags.length ? tags : ["freunde"],
      calmFriendly: true,
      _pinnedTop: true,
      depthFloors: {},
    };
    DATA.cards.forEach((c) => { delete c._pinnedTop; });
    DATA.cards.unshift(newCard);
    ENG.saveLocalCard(newCard);

    // Reset tray & composer, jump to Ebene 0 right onto the newly posted Collage!
    state.collageTray = [];
    $("#cd-title").value = "";
    $("#cd-note").value = "";
    updateCollageBadge();
    setCollageDrawerOpen(false);
    state.floorZ = 0;
    state.diveStack = [];
    state.cam.x = state.target.x = 0;
    state.cam.y = state.target.y = 0;
    state.vel.x = state.vel.y = 0;
    state.zoom = state.targetZoom = 1.0;
    renderGrid("up");
    toast(`Collage gepostet (${cid}) — zoom rein, um alle ${prov.length} Quellen zu entfalten.`);
  }

  // ==================== RENDERING ====================
  function renderSpacePills() {
    // Keep top bar calm forever: only pinned Home Spaces (+ currently active Space if opened from archive/collections!)
    const pinned = state.spaces.filter((sp) => sp.pinnedHome);
    const barSpaces = [...pinned];
    const active = state.spaces.find((sp) => sp.id === state.activeSpaceId);
    if (active && !barSpaces.some((s) => s.id === active.id)) barSpaces.push(active);
    if (!barSpaces.length && state.spaces.length) barSpaces.push(state.spaces[0]);

    $("#space-pills").innerHTML = barSpaces
      .map((sp) => {
        const ring = buildSpaceRing(sp);
        const curCnt = (sp.curatedCardIds || []).length;
        const badge = sp.collectionOnly
          ? `<span class="tbadge">Sammlung${curCnt ? ` · ${curCnt}` : ""}</span>`
          : sp.mode === "fixed"
          ? `<span class="tbadge">Fix</span>`
          : "";
        return `
      <button type="button" class="tpill ${sp.id === state.activeSpaceId ? "active" : ""}" data-select-space="${esc(sp.id)}" title="${esc(ring.tooltip || sp.name)}">
        <span class="tdot is-ring" style="--c:${esc(sp.color)};--ring:${esc(ring.css)}"></span>
        <span>${esc(sp.name)}</span>
        ${badge}
      </button>`;
      })
      .join("");
    const totalEl = $("#spaces-total-count");
    if (totalEl) totalEl.textContent = String(state.spaces.length);
  }

  function selectSpaceById(spId) {
    const sp = state.spaces.find((s) => s.id === spId);
    if (!sp) return;
    sp.lastUsedAt = Date.now();
    persistSpacesLocal();
    state.unfoldedCard = null;
    hideSelectionPopover();
    closeCardSpacePopover();
    state.activeSpaceId = sp.id;
    state.floorZ = 0;
    state.diveStack = [];
    state.originReturn = null;
    updateOriginBanner();
    state.target.x = state.cam.x = 0;
    state.target.y = state.cam.y = 0;
    state.vel.x = state.vel.y = 0;
    state.zoom = state.targetZoom = 1.0;
    renderGrid();
    if (state.drawerOpen) renderRecipeDrawer();
    if (state.spacesDrawerOpen) renderSpacesOverview();
    if (state.collageDrawerOpen) renderCollageDrawer();
  }

  function setSpacesDrawerOpen(open) {
    state.spacesDrawerOpen = !!open;
    if (state.spacesDrawerOpen) closeAllSideDrawers("spaces");
    const el = $("#spaces-drawer");
    if (el) el.classList.toggle("hidden", !state.spacesDrawerOpen);
    if (state.spacesDrawerOpen) renderSpacesOverview();
  }

  function renderSpacesOverview() {
    const body = $("#sp-overview-body");
    if (!body) return;
    const q = String(($("#sp-search-inp") && $("#sp-search-inp").value) || "").trim().toLowerCase();
    const matches = state.spaces.filter((sp) => !q || sp.name.toLowerCase().includes(q));
    const pinnedHome = matches.filter((sp) => sp.pinnedHome).sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
    const others = matches.filter((sp) => !sp.pinnedHome).sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
    const curSp = activeSpace();

    const renderRow = (sp) => {
      const ring = buildSpaceRing(sp);
      const curCnt = (sp.curatedCardIds || []).length;
      const isAct = sp.id === state.activeSpaceId;
      const kindTxt = sp.collectionOnly ? `Sammlung · ${curCnt} Karten` : `Live-Feed · ${sp.mode === "fixed" ? "Fix" : "Adaptiv"}${curCnt ? ` · ${curCnt} gesammelt` : ""}`;
      const isDefault = DATA.defaultSpaces.some((d) => d.id === sp.id);
      return `
        <div class="sp-item ${isAct ? "is-active" : ""}" data-sp-row="${esc(sp.id)}">
          <div class="sp-item-top">
            <span class="tdot is-ring" style="--c:${esc(sp.color)};--ring:${esc(ring.css)}"></span>
            <button type="button" class="sp-item-name" data-sp-open="${esc(sp.id)}" title="Raum öffnen">${esc(sp.name)}</button>
            <span class="sp-item-meta">${esc(kindTxt)}</span>
          </div>
          <div class="sp-item-actions">
            <button type="button" class="sp-mini-btn ${sp.pinnedHome ? "is-pinned" : ""}" data-sp-pin-home="${esc(sp.id)}" title="${sp.pinnedHome ? "Aus Home-Leiste lösen" : "In Home-Leiste anpinnen"}">${sp.pinnedHome ? "★ Home" : "☆ Home"}</button>
            <button type="button" class="sp-mini-btn" data-sp-toggle-kind="${esc(sp.id)}" title="Zwischen fester Sammlung (0% Fremd-Zulauf) und Live-Feed umschalten">${sp.collectionOnly ? "Als Live-Feed" : "Nur Sammlung"}</button>
            <button type="button" class="sp-mini-btn" data-sp-share="${esc(sp.id)}" title="Als Sammlung / Rezept-Link an Freunde teilen">Teilen</button>
            ${!isAct ? `<button type="button" class="sp-mini-btn" data-sp-blend="${esc(sp.id)}" title="Karten &amp; Themen (+35 %) in „${esc(curSp.name)}“ aufnehmen">→ In ${esc(shortLabel(curSp.name, 12))}</button>` : ""}
            ${!isDefault && state.spaces.length > 1 ? `<button type="button" class="sp-mini-btn is-danger" data-sp-del="${esc(sp.id)}" title="Raum entfernen">×</button>` : ""}
          </div>
        </div>`;
    };

    const parts = [];
    if (pinnedHome.length) {
      parts.push(`<div><div class="sp-group-lbl">Home-Leiste (${pinnedHome.length} angepinnt)</div><div class="sp-list">${pinnedHome.map(renderRow).join("")}</div></div>`);
    }
    if (others.length) {
      parts.push(`<div><div class="sp-group-lbl">Weitere Räume &amp; Sammlungen (${others.length} · nach Nutzung)</div><div class="sp-list">${others.map(renderRow).join("")}</div></div>`);
    }
    if (!parts.length) {
      parts.push(`<div class="muted sm">Keine Räume für „${esc(q)}“ gefunden.</div>`);
    }
    body.innerHTML = parts.join("");
  }

  function closeCardSpacePopover() {
    state.cardSpacePickerUid = null;
    const pop = $("#card-space-popover");
    if (pop) pop.classList.add("hidden");
  }

  function toggleCardInSpace(card, sp, absorbTags = false) {
    if (!card || !sp) return false;
    sp.curatedCardIds = Array.isArray(sp.curatedCardIds) ? sp.curatedCardIds : [];
    const idx = sp.curatedCardIds.indexOf(card.id);
    if (idx >= 0) {
      sp.curatedCardIds.splice(idx, 1);
      persistSpacesLocal();
      return false;
    }
    sp.curatedCardIds.unshift(card.id);
    if (absorbTags && !sp.collectionOnly) {
      sp.tagGroups = sp.tagGroups && sp.tagGroups.length ? sp.tagGroups : [{ name: "Fokus", tags: {} }];
      const grp = sp.tagGroups[0];
      for (const rawTg of (card.tags || []).slice(0, 3)) {
        const tg = String(rawTg || "").toLowerCase().replace(/^#/, "").trim();
        if (!tg || ["hype", "drama"].includes(tg)) continue;
        grp.tags[tg] = round2(clamp(Number(grp.tags[tg] || 0) + 0.45, -1.5, 1.5));
      }
      if (card.pool && DATA.pools[card.pool] && !(sp.sources || []).includes(card.pool)) {
        sp.sources = [...(sp.sources || []), card.pool];
      }
    }
    sp.lastUsedAt = Date.now();
    persistSpacesLocal();
    return true;
  }

  function openCardSpacePopover(tileUid, anchorEl) {
    const tile = state.currentTiles.find((t) => t.uid === tileUid);
    if (!tile) return;
    const base = DATA.cards.find((c) => c.id === tile.baseId) || tile;
    state.cardSpacePickerUid = tileUid;
    const pop = $("#card-space-popover");
    if (!pop) return;
    const titleEl = $("#csp-title");
    if (titleEl) titleEl.textContent = `In Raum: ${shortLabel(base.title || tile.title, 22)}`;
    const sortedSpaces = [...state.spaces].sort((a, b) => (b.pinnedHome ? 1 : 0) - (a.pinnedHome ? 1 : 0) || (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
    const listEl = $("#csp-list");
    if (listEl) {
      listEl.innerHTML = sortedSpaces
        .map((sp) => {
          const isIn = Array.isArray(sp.curatedCardIds) && sp.curatedCardIds.includes(base.id);
          const tag = sp.collectionOnly ? "Sammlung" : "Feed";
          return `
            <button type="button" class="csp-row ${isIn ? "is-in" : ""}" data-csp-toggle="${esc(sp.id)}">
              <span class="mono" style="width:14px;">${isIn ? "✓" : "+"}</span>
              <span class="bp-dot" style="background:${esc(sp.color)}"></span>
              <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(sp.name)}</span>
              <span class="mono sm muted">${tag}</span>
            </button>`;
        })
        .join("");
    }
    pop.classList.remove("hidden");
    const r = anchorEl ? anchorEl.getBoundingClientRect() : { left: window.innerWidth / 2 - 134, bottom: window.innerHeight / 2 };
    const left = clamp(Math.round(r.left - 120), 10, Math.max(10, window.innerWidth - 280));
    const top = clamp(Math.round(r.bottom + 8), 58, Math.max(58, window.innerHeight - 320));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function renderElevator() {
    $("#btn-floor-up").disabled = state.floorZ >= 1;
  }

  function renderBreadcrumbs() {
    const sp = activeSpace();
    const parts = [
      `<button type="button" class="crumb-btn ${state.diveStack.length === 0 ? "current" : ""}" data-crumb-depth="0" title="Zur Space-Oberfläche">${esc(sp.name)}</button>`,
    ];
    state.diveStack.forEach((entry, idx) => {
      const isLast = idx === state.diveStack.length - 1;
      const lbl = `${entry.anchorTile.cluster}: ${shortLabel(entry.anchorTile.title, 22)}`;
      parts.push(`<span class="crumb-sep">›</span>`);
      parts.push(
        `<button type="button" class="crumb-btn ${isLast ? "current" : ""}" data-crumb-depth="${idx + 1}" title="${esc(entry.anchorTile.title)}">${esc(lbl)}</button>`
      );
    });
    $("#dive-breadcrumbs").innerHTML = parts.join("");
  }

  function fmtCompactAge(minutesAgo) {
    const m = Number(minutesAgo);
    if (!Number.isFinite(m) || m < 0) return "";
    if (m < 2) return "gerade";
    if (m < 60) return `vor ${Math.round(m)}m`;
    const h = Math.round(m / 60);
    if (h < 48) return `vor ${h}h`;
    const d = Math.round(h / 24);
    if (d < 60) return `vor ${d}T`;
    return "";
  }

  function cleanCardSourceName(raw) {
    return String(raw || "")
      .replace(/\s*[-–—|·]\s*(Die Nachrichten der ARD|Nachrichten|News|Home|RSS|Atom|Feed).*$/i, "")
      .replace(/^https?:\/\/(www\.)?/i, "")
      .replace(/\/.*$/, "")
      .trim();
  }

  function buildCardHeadlineMeta(t) {
    const srcRaw = cleanCardSourceName(t.cluster || t.source || "");
    const authRaw = cleanCardSourceName(t.author || "");
    let label = srcRaw || authRaw || "Quelle";
    if (authRaw && srcRaw && !authRaw.toLowerCase().includes(srcRaw.toLowerCase()) && !srcRaw.toLowerCase().includes(authRaw.toLowerCase())) {
      label = `${shortLabel(srcRaw, 18)} · ${shortLabel(authRaw, 18)}`;
    } else {
      label = shortLabel(srcRaw || authRaw, 26);
    }
    let timePart = "";
    if (t.isArchiveHarvest) {
      const ym = String(t.meta || t.artifact || "").match(/\b(1[89]\d\d|20\d\d)\b/);
      if (ym) timePart = ym[1];
    } else if (t.minutesAgo != null) {
      timePart = fmtCompactAge(t.minutesAgo);
    } else if (t.visibility === "e2ee") {
      timePart = "E2EE";
    }
    return { label, timePart };
  }

  function detectTileDefaultVisual(t) {
    const blocks = Array.isArray(t.blocks) ? t.blocks : [];
    if (t.isCollage && t.provenance && t.provenance.length) return { kind: "collage", blk: null };
    const audioBlk = blocks.find((b) => b.type === "audio");
    if (audioBlk) return { kind: "audio", blk: audioBlk };
    const imgBlk = blocks.find((b) => b.type === "image" || b.type === "linked-photo");
    if (imgBlk && (imgBlk.imageUrl || (imgBlk.blobCid && state.blobUrls[imgBlk.blobCid]) || imgBlk.svgScene)) {
      return { kind: "image", blk: imgBlk };
    }
    return { kind: "text", blk: null };
  }

  function renderTileMidHtml(t, sourceLabel = "") {
    // 1. Collage card: clean provenance snippet stack
    if (t.isCollage && t.provenance && t.provenance.length) {
      const rows = t.provenance
        .slice(0, 2)
        .map(
          (p) => `
        <div class="t-snip-row" style="--sc:${esc(p.originColor || t.color)}">
          <span class="t-snip-text">${esc(shortLabel(p.sliceText, 92))}</span>
          <span class="t-snip-src">← ${esc(shortLabel(p.originAuthor, 24))}</span>
        </div>`
        )
        .join("");
      const more =
        t.provenance.length > 2
          ? `<div class="t-snip-src">+ ${t.provenance.length - 2} weitere Quellen</div>`
          : "";
      return `<div class="t-collage-stack">${rows}${more}</div>`;
    }

    // 2. Unfolded provenance source card: highlight the exact quoted slice!
    if (t.quotedSlice) {
      return `
        <p class="t-body short">${esc(t.body)}</p>
        <div class="t-quoted-bar">„${esc(t.quotedSlice)}“</div>
      `;
    }

    const blocks = Array.isArray(t.blocks) ? t.blocks : [];
    const audioBlk = blocks.find((b) => b.type === "audio");
    if (audioBlk) {
      const playKey = `tile::${t.uid}`;
      const playing = ENG.isAudioPlaying(playKey);
      const peaks = audioBlk.peaks || ENG.syntheticPeaks(t.baseId + audioBlk.label, 30);
      const sliceLbl = `${ENG.fmtTime(audioBlk.startSec)}–${ENG.fmtTime(audioBlk.endSec)}`;
      return `
        <div class="t-wave-strip">
          <button type="button" class="wf-play-btn ${playing ? "playing" : ""}" data-play-tile="${esc(t.uid)}" title="Audio-Ausschnitt abspielen">${playing ? "Stop" : "Play"}</button>
          <div class="wf-bars">${ENG.renderWaveformBars(peaks, audioBlk.durationSec, audioBlk.startSec, audioBlk.endSec)}</div>
          <span class="wf-slice-lbl">${esc(sliceLbl)}</span>
        </div>
        <p class="t-body short">${esc(t.body)}</p>
      `;
    }

    const formulaBlk = blocks.find((b) => b.type === "formula");
    if (formulaBlk) {
      return `
        <div class="t-formula-strip">${esc(formulaBlk.tex)}</div>
        <p class="t-body short">${esc(t.body)}</p>
      `;
    }

    const quoteBlk = blocks.find((b) => b.type === "quote");
    const codeBlk = blocks.find((b) => b.type === "code");
    if (quoteBlk && codeBlk) {
      return `
        <div class="t-forum-strip">
          <div class="t-forum-quote">› ${esc(quoteBlk.text)}</div>
          <pre class="t-code-mini">${esc(codeBlk.code.split("\n")[0])}</pre>
        </div>
      `;
    }

    if (codeBlk) {
      return `
        <pre class="t-code-mini">${esc(codeBlk.code.split("\n")[0])}</pre>
        <p class="t-body short">${esc(t.body)}</p>
      `;
    }

    const bodyStr = String(t.body || "").trim();
    const titleStr = String(t.title || "").trim();
    let host = "";
    const origUrl = Array.isArray(t.outgoingLinks) && t.outgoingLinks[0] && t.outgoingLinks[0].url;
    if (origUrl) {
      try { host = new URL(origUrl).hostname.replace(/^www\./, ""); } catch {}
    }
    const bareBodyHost = bodyStr.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/.*$/, "").toLowerCase();
    const isBareHostOrUrl = !!(bodyStr && !/\s/.test(bodyStr) && /^(https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(bodyStr));
    const srcNorm = String(`${sourceLabel || ""} ${t.author || ""} ${t.cluster || ""}`).toLowerCase();
    const isDupBody =
      !bodyStr ||
      bodyStr.toLowerCase() === titleStr.toLowerCase() ||
      (bodyStr.toLowerCase().startsWith(titleStr.toLowerCase()) && bodyStr.length < titleStr.length + 14) ||
      isBareHostOrUrl ||
      (bareBodyHost && srcNorm.includes(bareBodyHost));
    if (isDupBody) {
      const hostPrefix = host ? host.toLowerCase().slice(0, 12) : "";
      const authorHasHost = /\.[a-z]{2,}$/i.test(String(t.author || "").trim());
      if (!host || authorHasHost || (srcNorm && hostPrefix && srcNorm.includes(hostPrefix))) return "";
      return `<p class="t-body is-editorial-body is-link-host mono">${esc(host)}</p>`;
    }

    return `<p class="t-body is-editorial-body">${esc(bodyStr)}</p>`;
  }

  const CORE_FORMAT_IDS = new Set(["audio", "image", "text", "reply"]);
  function renderFormatBar(sp = activeSpace()) {
    const bar = $("#format-bar");
    if (!bar) return;
    const ff = normalizeFormatFilter(sp.formatFilter);
    const isAll = !ff.include.length && !ff.exclude.length;
    const visibleDefs = FORMAT_DEFS.filter(
      (f) => state.formatBarExpanded || CORE_FORMAT_IDS.has(f.id) || ff.include.includes(f.id) || ff.exclude.includes(f.id)
    );
    const hasMore = visibleDefs.length < FORMAT_DEFS.length;
    bar.innerHTML =
      `<button type="button" class="fmt-chip ${isAll ? "is-only" : ""}" data-fmt-all="1" title="Alle Formate anzeigen">Alle</button>` +
      visibleDefs
        .map((f) => {
          const inc = ff.include.includes(f.id);
          const exc = ff.exclude.includes(f.id);
          const cls = inc ? "is-only" : exc ? "is-excluded" : "";
          return `<button type="button" class="fmt-chip ${cls}" data-fmt-chip="${esc(f.id)}" title="Klick: Nur ${esc(f.label)} · Rechtsklick / Shift: ${esc(f.label)} ausblenden">${exc ? "− " : ""}${esc(f.label)}</button>`;
        })
        .join("") +
      `<button type="button" class="fmt-chip" data-fmt-more="1" title="${hasMore ? "Weitere Formate (Paper, Forum, Archiv, Video/Reel)" : "Kompakt anzeigen"}">${hasMore ? "···" : "‹"}</button>`;
  }

  function unfoldedCardDims() {
    const cw = cellW();
    const ch = cellH();
    const baseW = 324;
    const baseH = 280;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const w = vw < 680 ? Math.min(vw - 24, 366) : Math.min(cw * 2 - 26, vw - 64, 650);
    const h = Math.min(ch * 2 - 22, vh - 156, 586);
    const fw = Math.max(baseW, Math.round(w));
    const fh = Math.max(baseH, Math.round(h));
    return {
      w: fw,
      h: fh,
      pushX: Math.max(0, Math.round((fw - baseW) / 2)),
      pushY: Math.max(0, Math.round((fh - baseH) / 2)),
    };
  }

  function forgeDockLayout(preferredSide = "right") {
    const cw = cellW();
    const ch = cellH();
    const halfTileW = isMobile() ? 140 : 162;
    const halfTileH = isMobile() ? 135 : 140;
    const innerEdgeX = cw - halfTileW;
    const innerEdgeY = ch - halfTileH;
    const clearGap = 18;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const gap = vw < 680 ? 14 : 20;

    if (vw < 980) {
      const w = Math.max(324, Math.round(vw < 680 ? Math.min(vw - 24, 366) : Math.min(cw * 2 - 26, vw - 48, 620)));
      const halfAvailH = Math.max(255, Math.min(Math.round((vh - 156 - gap) / 2), 360));
      const dockWy = Math.round(halfAvailH + gap);
      const bottomEdge = dockWy + halfAvailH / 2;
      return {
        side: "below",
        gap,
        forgeW: w,
        forgeH: halfAvailH,
        cardW: w,
        cardH: halfAvailH,
        dockWx: 0,
        dockWy,
        camX: 0,
        camY: Math.round(dockWy / 2),
        pushLeft: Math.max(0, Math.round(w / 2 + clearGap - innerEdgeX)),
        pushRight: Math.max(0, Math.round(w / 2 + clearGap - innerEdgeX)),
        pushUp: Math.max(0, Math.round(halfAvailH / 2 + clearGap - innerEdgeY)),
        pushDown: Math.max(0, Math.round(bottomEdge + clearGap - innerEdgeY)),
      };
    }

    const side = preferredSide === "left" ? "left" : "right";
    const pairMaxW = Math.min(vw - 56, 1200);
    const eachW = Math.max(360, Math.min(580, Math.round((pairMaxW - gap) / 2)));
    const h = Math.max(320, Math.min(ch * 2 - 22, vh - 156, 586));
    const offsetX = Math.round(eachW + gap);
    const dockWx = side === "left" ? -offsetX : offsetX;
    const outerReach = offsetX + eachW / 2;
    const pushFar = Math.max(0, Math.round(outerReach + clearGap - innerEdgeX));
    const pushNear = Math.max(0, Math.round(eachW / 2 + clearGap - innerEdgeX));
    const pushVert = Math.max(0, Math.round(h / 2 + clearGap - innerEdgeY));
    return {
      side,
      gap,
      forgeW: eachW,
      forgeH: h,
      cardW: eachW,
      cardH: h,
      dockWx,
      dockWy: 0,
      camX: Math.round(dockWx / 2),
      camY: 0,
      pushLeft: side === "left" ? pushFar : pushNear,
      pushRight: side === "right" ? pushFar : pushNear,
      pushUp: pushVert,
      pushDown: pushVert,
    };
  }

  function renderGrid(transitionDir = null, opts = {}) {
    if (state.inPlaceSeamDrag || state.inPlaceBoxDrag || state.inPlaceSwapDrag || state.labyrinthDrag) {
      state._deferredGridRender = true;
      return;
    }
    state._deferredGridRender = false;
    renderSpacePills();
    renderElevator();
    renderBreadcrumbs();
    renderPinRail();
    renderSocialRadiusBar();
    renderFormatBar();
    updateCollageBadge();
    updateGalleryBadge();
    updateTraceBadge();

    const sp = activeSpace();
    if (state._lastRenderedSpaceId && state._lastRenderedSpaceId !== sp.id) {
      state.dilationLevel = 0;
      state.dilationFocus = { gx: 0, gy: 0 };
    }
    state._lastRenderedSpaceId = sp.id;
    applyRoomStyle(sp);
    const tw = flattenedTags(sp);
    let rawTiles;
    if (state.floorZ >= 0) {
      rawTiles = buildSurfaceTiles(sp, state.floorZ > 0);
    } else {
      const topAnchor = state.diveStack[state.diveStack.length - 1];
      rawTiles = buildFocusedClusterTiles(topAnchor.anchorTile, state.floorZ, sp);
    }

    const cw = cellW();
    const ch = cellH();
    const allTiles = rawTiles.map((t) => {
      const sx = Math.max(1, Number(t.spanX || 1));
      const sy = Math.max(1, Number(t.spanY || 1));
      return {
        ...t,
        spanX: sx,
        spanY: sy,
        wx: t.isStackCard && typeof t.wx === "number" ? t.wx : (t.gx + (sx - 1) / 2) * cw,
        wy: t.isStackCard && typeof t.wy === "number" ? t.wy : (t.gy + (sy - 1) / 2) * ch,
        isParted: false,
        isUnfolded: false,
      };
    });

    // In-board Das-Verrückte-Labyrinth unfolding:
    // Supports (A) Center-Forge (0,0) alone, (B) single unfolded card alone, OR
    // (C) Magnetic Forge-Docking: while Forge is open, any unfolded card temporarily docks right next to (or under) the Forge!
    let forgeTile = null;
    let unfoldedTile = null;
    let forgeDims = null;
    let cardDims = null;
    let dockSpec = null;
    const isBoardForgeOpen = !!(state.inlineForgeOpen && state.floorZ === 0);

    if (isBoardForgeOpen) {
      forgeTile = allTiles.find((t) => t.isClearing) || null;
    }
    if (state.unfoldedCard) {
      unfoldedTile = allTiles.find(
        (t) => !t.isClearing && !t.isToothGap && (t.baseId === state.unfoldedCard.baseId || t.uid === state.unfoldedCard.uid)
      ) || null;
      if (!unfoldedTile) {
        state.unfoldedCard = null;
        hideSelectionPopover();
      }
    }

    if (forgeTile && unfoldedTile) {
      // Magnetic Forge-Docking pair!
      const prefSide = state.unfoldedCard.dockSide || (unfoldedTile.gx < 0 ? "left" : "right");
      dockSpec = forgeDockLayout(prefSide);
      state.unfoldedCard.dockSide = dockSpec.side;
      forgeTile.isUnfoldedForge = true;
      unfoldedTile.isUnfolded = true;
      unfoldedTile.isForgeDocked = true;
      unfoldedTile.dockSide = dockSpec.side;
      forgeDims = { w: dockSpec.forgeW, h: dockSpec.forgeH };
      cardDims = { w: dockSpec.cardW, h: dockSpec.cardH };
      unfoldedTile.wx = dockSpec.dockWx;
      unfoldedTile.wy = dockSpec.dockWy;

      for (const t of allTiles) {
        if (t === forgeTile || t === unfoldedTile) continue;
        const sx = t.gx > 0 ? dockSpec.pushRight : t.gx < 0 ? -dockSpec.pushLeft : 0;
        const sy = t.gy > 0 ? dockSpec.pushDown : t.gy < 0 ? -dockSpec.pushUp : 0;
        t.wx += sx;
        t.wy += sy;
        t.isParted = sx !== 0 || sy !== 0;
      }
    } else if (forgeTile) {
      forgeTile.isUnfoldedForge = true;
      const d = unfoldedCardDims();
      forgeDims = d;
      for (const t of allTiles) {
        if (t === forgeTile) continue;
        const sx = t.gx > forgeTile.gx ? d.pushX : t.gx < forgeTile.gx ? -d.pushX : 0;
        const sy = t.gy > forgeTile.gy ? d.pushY : t.gy < forgeTile.gy ? -d.pushY : 0;
        t.wx += sx;
        t.wy += sy;
        t.isParted = sx !== 0 || sy !== 0;
      }
    } else if (unfoldedTile) {
      unfoldedTile.isUnfolded = true;
      const d = unfoldedCardDims();
      cardDims = d;
      for (const t of allTiles) {
        if (t === unfoldedTile) continue;
        const sx = t.gx > unfoldedTile.gx ? d.pushX : t.gx < unfoldedTile.gx ? -d.pushX : 0;
        const sy = t.gy > unfoldedTile.gy ? d.pushY : t.gy < unfoldedTile.gy ? -d.pushY : 0;
        t.wx += sx;
        t.wy += sy;
        t.isParted = sx !== 0 || sy !== 0;
      }
    }
    state.currentTiles = allTiles;
    const topForgeBtn = $("#btn-gallery-drawer");
    if (topForgeBtn) topForgeBtn.classList.toggle("primary", isBoardForgeOpen || state.galleryDrawerOpen);

    // Preserve previous positions for smooth FLIP Labyrinth glide + preserve unfolded card/forge scroll position!
    const tilesHost = $("#grid-tiles");
    const prevBoxes = new Map();
    let prevScrollTop = null;
    let prevForgeScrollTop = null;
    if (tilesHost) {
      const existingUnfolded = tilesHost.querySelector(".tile.is-unfolded");
      if (existingUnfolded && unfoldedTile && existingUnfolded.dataset.baseId === unfoldedTile.baseId) {
        const sc = existingUnfolded.querySelector(".uf-scroll");
        if (sc) prevScrollTop = sc.scrollTop;
      }
      const existingForgeScroll = tilesHost.querySelector(".tile.is-inline-forging .if-scroll");
      if (existingForgeScroll && isBoardForgeOpen) {
        prevForgeScrollTop = existingForgeScroll.scrollTop;
      }
      if (opts && opts.animateLabyrinth) {
        tilesHost.querySelectorAll(".tile[data-base-id]").forEach((el) => {
          prevBoxes.set(el.dataset.baseId, {
            left: el.style.left,
            top: el.style.top,
            width: el.style.width || `${el.offsetWidth}px`,
            height: el.style.height || `${el.offsetHeight}px`,
          });
        });
      }
    }

    const plane = $("#grid-plane");
    plane.classList.remove("floor-transition-down", "floor-transition-up");
    if (transitionDir) {
      void plane.offsetWidth;
      plane.classList.add(transitionDir === "down" ? "floor-transition-down" : "floor-transition-up");
    }

    const spRing = buildSpaceRing(sp);
    const realTiles = allTiles.filter((t) => !t.isClearing && !t.isToothGap);
    const seenCount = realTiles.filter((t) => isCardSeen(t)).length;
    const savedTotal = Object.keys(state.savedByBaseId).length;
    const lastTrail = Object.values(state.seenByCid).sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0))[0];

    const spFmt = normalizeFormatFilter(sp.formatFilter);
    const activeLens = state.floorZ === 0 && spFmt.include.length === 1 ? spFmt.include[0] : null;

    const hasCustomBoard = Object.keys(spacePlacements(sp)).length > 0;
    const tilesHtml = allTiles
      .map((t) => {
        if (t.isClearing) {
          if (state.inlineForgeOpen && state.floorZ === 0) {
            const fdoc = ensureForgeDocs();
            const fst = fdoc.style;
            const fBgCls = bgImageCls(fst);
            const fHasBg = !!resolveBgImageUrl(fst);
            const fVars = buildTileCustomCssVars(fst);
            const firstTxtBrick = (fdoc.bricks || []).find((b) => b.type === "text") || { text: "" };
            const ifCadHtml = state.inlineForgeCadOpen
              ? `
              <div class="if-cad-box">
                <div class="fss-row">
                  <label class="fss-color-chip"><input type="color" id="if-bg-inp" value="${esc(fst.bg)}" />Bg</label>
                  <label class="fss-color-chip"><input type="color" id="if-ink-inp" value="${esc(fst.ink)}" />Text</label>
                  <label class="fss-color-chip"><input type="color" id="if-accent-inp" value="${esc(fst.accent)}" />Akz</label>
                  <input type="text" id="if-stamp-inp" class="fss-stamp-inp" style="width:94px;" maxlength="24" value="${esc(fst.stamp || "")}" placeholder="Stempel…" />
                </div>
                <div class="fss-row">
                  <div class="seg-switch" role="group">
                    ${[["none", "Glatt"], ["grain", "Korn"], ["halftone", "Dots"], ["grid", "Grid"], ["stripes", "Tape"], ["crt", "CRT"]]
                      .map(([k, lbl]) => `<button type="button" class="seg-btn ${fst.pattern === k ? "active" : ""}" data-if-pat="${k}">${lbl}</button>`)
                      .join("")}
                  </div>
                </div>
                <div class="fss-row">
                  <div class="seg-switch" role="group">
                    ${[["card", "Karte"], ["poster", "Poster"], ["mosaic", "Mosaik"]]
                      .map(([k, lbl]) => `<button type="button" class="seg-btn ${fst.tileMode === k ? "active" : ""}" data-if-tmode="${k}">${lbl}</button>`)
                      .join("")}
                  </div>
                  <div class="seg-switch" role="group">
                    ${[["cover", "Füllen"], ["repeat", "Kacheln"], ["contain", "Zeichen"]]
                      .map(([k, lbl]) => `<button type="button" class="seg-btn ${fst.bgImageFit === k ? "active" : ""}" data-if-bgfit="${k}">${lbl}</button>`)
                      .join("")}
                  </div>
                </div>
                <div class="fss-row">
                  <label class="cm-file-label" style="padding:2px 7px;font-size:10.5px;">${fHasBg ? "HG ersetzen" : "+ Hintergrundbild"}<input type="file" accept="image/*" id="if-bgimg-upload" /></label>
                  <label class="cm-file-label" style="padding:2px 7px;font-size:10.5px;" title="Eigene Schriftart (.woff2/.ttf/.otf)">${fst.customFontLabel ? `Font: ${esc(shortLabel(fst.customFontLabel, 10))}` : "+ Font"}<input type="file" accept=".woff2,.woff,.ttf,.otf,font/*" id="if-font-upload" /></label>
                  <label class="fss-color-chip"><span>Dim ${fst.bgImageDim}%</span><input type="range" id="if-bgdim" min="0" max="85" step="5" value="${fst.bgImageDim}" style="width:48px;height:12px;" /></label>
                  ${state.displayLens && state.displayLens.active ? `<button type="button" class="cm-fmt-btn" data-if-act="sync-lens" title="Aktiven Ausgabe-Stil als Grundlage in diese Karte übernehmen">Aus Linse</button>` : ""}
                  ${fHasBg ? `<button type="button" class="cm-fmt-btn danger-txt" data-if-act="clear-bg">×</button>` : ""}
                </div>
              </div>`
              : "";
            const linkTargets = buildLinkableTargetsList();
            const firstTxtIdx = (fdoc.bricks || []).findIndex((b) => b.type === "text");
            const extraBricksHtml = (fdoc.bricks || [])
              .map((b, bi) => {
                if (bi === firstTxtIdx) return "";
                const hasLink = !!b.originBaseId;
                const disp = b.displayAs || (b.type === "linked-photo" || b.type === "image" || b.type === "gallery" ? "photo" : "quote");
                const scope = b.linkScope || (b.originPassage ? "passage" : "post");
                const photoUrl = b.imageUrl || (b.blobCid ? state.blobUrls[b.blobCid] : null);
                const photoVis = photoUrl
                  ? `<img src="${esc(photoUrl)}" alt="${esc(b.caption || b.linkLabel || "Kunstfoto")}" />`
                  : ENG.renderBuiltInScene(b.svgScene || "canvas");

                const morphBar = hasLink
                  ? `<div class="seg-switch" role="group">
                      ${[["quote", "Zitat"], ["word", "Wort-Link"], ["photo", "Foto-Link"], ["source-only", "Nur Quelle"]]
                        .map(([k, lbl]) => `<button type="button" class="seg-btn ${disp === k ? "active" : ""}" data-if-morph="${bi}:${k}">${lbl}</button>`)
                        .join("")}
                    </div>`
                  : `<span class="mono sm muted">${disp === "photo" ? "Kunstfoto / Bild" : "Baustein"}</span>`;

                const scopeBar = hasLink
                  ? `<div class="seg-switch" role="group" title="Wohin der Link springt: exakt zur markierten Stelle oder zum ganzen Post">
                      <button type="button" class="seg-btn ${scope === "passage" ? "active" : ""}" data-if-scope="${bi}:passage" ${b.originPassage ? "" : "disabled"}>Stelle</button>
                      <button type="button" class="seg-btn ${scope === "post" ? "active" : ""}" data-if-scope="${bi}:post">Ganzer Post</button>
                    </div>`
                  : "";

                const linkBindRow = !hasLink && disp === "photo"
                  ? `<div class="if-morph-row">
                      <select class="if-link-select" data-if-link-select="${bi}">
                        <option value="">+ Mit markierter Stelle / Karte verknüpfen…</option>
                        ${linkTargets.map((lt) => `<option value="${esc(lt.value)}">${esc(lt.label)}</option>`).join("")}
                      </select>
                    </div>`
                  : "";

                let bodyHtml = "";
                if (disp === "photo") {
                  bodyHtml = `
                    <div class="if-photo-preview">${photoVis}</div>
                    <div class="if-morph-row">
                      <label class="cm-file-label" style="padding:2px 7px;font-size:10.5px;">${photoUrl ? "Foto ersetzen" : "+ Eigenes Foto"}<input type="file" accept="image/*" data-if-photo-upload="${bi}" /></label>
                      ${!photoUrl ? `<div class="seg-switch" role="group">${[["canvas", "Atelier"], ["brass", "Messing"], ["canal", "Licht"], ["tape", "Tape"]].map(([sc, sl]) => `<button type="button" class="seg-btn ${(b.svgScene || "canvas") === sc ? "active" : ""}" data-if-scene="${bi}:${sc}">${sl}</button>`).join("")}</div>` : ""}
                    </div>
                    <input type="text" class="if-word-inp" style="font-weight:400;font-size:11.5px;" data-if-brick-cap="${bi}" value="${esc(b.caption || "")}" placeholder="Bildtitel / kurze Notiz (Klick aufs Foto springt zur verknüpften Stelle)…" />
                    ${linkBindRow}`;
                } else if (disp === "word") {
                  bodyHtml = `
                    <input type="text" class="if-word-inp" data-if-brick-label="${bi}" value="${esc(b.linkLabel || b.text || "")}" placeholder="Wort oder Begriff (wie Wikipedia-Link)…" />`;
                } else if (disp === "source-only") {
                  bodyHtml = `<div class="muted sm" style="font-size:11px;">Im Karten-Layout ausgeblendet — bleibt sauber unten unter <strong>Quellen &amp; Verweise</strong> aufklappbar.</div>`;
                } else {
                  bodyHtml = `<textarea class="if-text-inp" rows="2" data-if-brick-text="${bi}" placeholder="Zitat / Ausschnitt…">${esc(b.text || "")}</textarea>`;
                }

                const linkMeta = hasLink
                  ? `<div class="if-link-meta">
                      <span>↗ ${scope === "passage" && b.originPassage ? `Stelle: „${esc(shortLabel(b.originPassage, 48))}“` : `Ganzer Post: ${esc(shortLabel(b.originTitle || b.originAuthor, 38))}`}</span>
                      <span>· ${esc(shortLabel(b.originAuthor || "", 18))}</span>
                    </div>`
                  : "";

                return `
                <div class="if-brick-item" data-if-bi="${bi}">
                  <div class="if-brick-top">
                    <div class="if-morph-row">${morphBar}${scopeBar}</div>
                    <button type="button" class="ts-del" data-if-del-brick="${bi}" title="Baustein entfernen">×</button>
                  </div>
                  ${bodyHtml}
                  ${linkMeta}
                </div>`;
              })
              .join("");

            const forgeCitesHtml =
              fdoc.citations && fdoc.citations.length
                ? `<details class="cm-sources-details">
                    <summary>Quellen &amp; Verweise (${fdoc.citations.length})</summary>
                    <div class="cm-sources-list">
                      ${fdoc.citations
                        .map(
                          (ct, ci) => `
                        <div class="cm-src-row" style="--sc:${esc(ct.color || "#368470")}">
                          <div class="cm-src-main">
                            <span class="cm-src-txt">[${ci + 1}] ${esc(ct.passage ? `„${shortLabel(ct.passage, 68)}“` : ct.title)}</span>
                            <span class="cm-src-meta">${esc(ct.author)} · ${ct.scope === "post" ? "Ganzer Post" : "Markierte Stelle"}</span>
                          </div>
                        </div>`
                        )
                        .join("")}
                    </div>
                  </details>`
                : "";

    const inheritedVecStrip =
      fdoc.feedVector && fdoc.feedVector.tags && Object.keys(fdoc.feedVector.tags).length
        ? `<div class="if-vec-strip" title="Diese Forge-Karte trägt den komprimierten 2.2× Mix-Vektor deiner aktiven Pins — beim späteren Pinnen zieht sie sofort mit voller Schärfe">
            <span class="mono sm" style="color:var(--accent);font-weight:700;">2.2× Mix-Vektor geerbt</span>
            <span class="mono sm muted">${fdoc.feedVector.mode === "intersect" ? "Schnittmenge" : "Mix"}${fdoc.feedVector.sharpnessPct ? ` · ${fdoc.feedVector.sharpnessPct} %` : ""}</span>
            <span class="if-vec-tags">${Object.entries(fdoc.feedVector.tags)
              .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
              .slice(0, 4)
              .map(([k, w]) => `<span class="rmp-vec-tag ${w >= 0 ? "pos" : "neg"}">${w >= 0 ? "+" : ""}${Number(w).toFixed(1)} #${esc(k)}</span>`)
              .join("")}</span>
            <button type="button" class="pr-chip-x" data-if-act="clear-vec" title="Geerbten Mix-Vektor entfernen">×</button>
          </div>`
        : "";
            const ufW = forgeDims ? forgeDims.w : 650;
            const ufH = forgeDims ? forgeDims.h : 580;
            return `
            <article class="tile is-clearing-tile is-inline-forging is-unfolded-forge${dockSpec ? ` has-docked-card dock-${dockSpec.side}` : ""} has-custom-style pat-${fst.pattern} bdr-${fst.border} f-${fst.font} tm-${fst.tileMode} ${fBgCls}" style="${esc(fVars)}width:${ufW}px;height:${ufH}px;left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%);" data-uid="${esc(t.uid)}" data-gx="0" data-gy="0" data-cluster="${esc(sp.name)}" data-base-id="${esc(t.baseId)}">
              ${fst.stamp ? `<div class="tile-stamp-wrap" style="top:38px;right:12px;"><span class="card-stamp" id="if-stamp-badge" style="transform:rotate(${fst.stampAngle}deg)">${esc(fst.stamp)}</span></div>` : ""}
              <div class="inline-forge-body">
                <div class="if-head">
                  <span class="mono sm" style="opacity:0.82;"><strong>Forge</strong> · auf dem Brett (${(fdoc.citations || []).length} Quellen)</span>
                  <div style="display:flex;gap:4px;">
                    <button type="button" class="cm-fmt-btn ${state.inlineForgeCadOpen ? "is-active" : ""}" data-if-act="cad" title="Design, Hintergrundbild &amp; Schrift ausklappen">Design ${state.inlineForgeCadOpen ? "▾" : "▸"}</button>
                    <button type="button" class="cm-fmt-btn" data-if-act="fullscreen" title="Große 2-Pane-Werkbank öffnen">⤢ Vollbild</button>
                    <button type="button" class="cm-fmt-btn" data-if-act="close" title="Einklappen (Esc)">×</button>
                  </div>
                </div>
                <div class="if-scroll">
                  <input type="text" id="if-title-inp" class="if-title-inp" style="font-size:17px;" value="${esc(fdoc.title || "")}" placeholder="Titel deiner Karte…" />
                  ${inheritedVecStrip}
                  <input type="url" id="if-source-url-inp" class="if-source-url-inp" value="${esc((fdoc.outgoingLinks && fdoc.outgoingLinks[0] && fdoc.outgoingLinks[0].url) || "")}" placeholder="Externe Quelle / URL (optional — bleibt durch Community reparierbar)" />
                  <textarea id="if-text-inp" class="if-text-inp" rows="3" placeholder="Schreib deinen Gedanken — oder zieh einfach eine Nachbarkarte bzw. ein markiertes Wort vom Brett hier rein…">${esc(firstTxtBrick.text || "")}</textarea>
                  ${ifCadHtml}
                  <div class="if-drop-hint">
                    <span>Nachbarkarte oder <strong>einzelnes markiertes Wort</strong> vom Brett hier reinziehen — inkl. Backlink.</span>
                    <div class="if-add-strip">
                      ${(state.collageTray || []).length ? `<button type="button" class="cm-fmt-btn is-active" data-if-act="import-clips" title="Alle geclippten Stellen vom Arbeits-Tablett direkt in diese Karte übernehmen">+ ${state.collageTray.length} ${state.collageTray.length === 1 ? "Clip" : "Clips"}</button>` : ""}
                      <label class="cm-file-label" style="padding:2px 8px;font-size:11px;">+ Kunstfoto<input type="file" accept="image/*" id="if-add-photo-inp" /></label>
                      <button type="button" class="cm-fmt-btn" data-if-act="add-photo-scene" title="Kunstfoto-Rahmen hinzufügen &amp; direkt mit einer Stelle verknüpfen">+ Foto-Link</button>
                    </div>
                  </div>
                  ${extraBricksHtml ? `<div class="if-bricks-list">${extraBricksHtml}</div>` : ""}
                  ${forgeCitesHtml}
                </div>
                <div class="if-foot" style="flex-direction:column;align-items:stretch;gap:6px;">
                  <div class="rd-row-between" style="flex-wrap:wrap;gap:6px;">
                    <div class="seg-switch" role="group" title="Sichtbarkeit beim Posten">
                      ${[["local", "Lokal"], ["e2ee", "E2EE"], ["public", "Öffentlich"]]
                        .map(([vk, vl]) => `<button type="button" class="seg-btn ${(fdoc.visibility || "local") === vk ? "active" : ""}" data-if-vis="${vk}">${vl}</button>`)
                        .join("")}
                    </div>
                    <button type="button" class="cm-fmt-btn ${fdoc.stripStyleForPublic ? "is-active" : ""}" data-if-act="toggle-strip-style" title="Wenn aktiv, sieht die Öffentlichkeit nur sauberen neutralen Inhalt — dein wilder Stil &amp; private Hintergrundfotos bleiben lokal/E2EE">
                      ${fdoc.stripStyleForPublic ? "Public: Neutral (Stil privat)" : "Public: Mit Stil"}
                    </button>
                  </div>
                  ${fHasBg && fdoc.visibility === "public" ? `<div class="mono sm" style="font-size:10px;opacity:0.82;">${fdoc.stripStyleForPublic ? "Privates Hintergrundfoto &amp; Stil werden für Öffentlichkeit gestrippt." : "Hinweis: Enthält lokales Hintergrundfoto — ggf. auf „Neutral (Stil privat)“ schalten."}</div>` : ""}
                  <div class="rd-row-between" style="gap:5px;">
                    <div style="display:flex;gap:5px;align-items:center;">
                      <label class="cm-file-label" style="padding:2px 7px;font-size:10.5px;" title="Hintergrundbild direkt von deiner Platte auf diese Karte legen">${fHasBg ? "HG aktiv" : "+ Bild-HG"}<input type="file" accept="image/*" id="if-quick-bgimg" /></label>
                      <button type="button" class="cm-fmt-btn" data-if-act="export-html" title="Eigenständige Vanilla-HTML5-Webseite (.html) herunterladen">HTML5 ↓</button>
                    </div>
                    <div style="display:flex;gap:5px;">
                      <button type="button" class="btn sm" data-if-act="place" title="Gezielt in eine freie Lücke auf dem Brett setzen">Auf Brett setzen</button>
                      <button type="button" class="btn primary sm" data-if-act="publish" title="Sofort ins Grid posten">Posten</button>
                    </div>
                  </div>
                </div>
              </div>
            </article>`;
          }
          const pins = activePins(sp);
          const comp = pins.length ? computeRamComposite(sp) : null;
          const forgedCards = DATA.cards.filter((c) => c.isForgeDoc || c.isCompositeCard).slice(0, 3);
          const draftDocs = (state.forgeDocs || []).filter((d) => d && (d.title || "").trim() && !(d.title || "").startsWith("Neue Notiz")).slice(0, 2);
          let blueprintHtml = "";
          if (pins.length) {
            const topTags = comp
              ? Object.entries(comp.blendedTags || {})
                  .filter(([, w]) => Math.abs(Number(w)) >= 0.35)
                  .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
                  .slice(0, 3)
                  .map(([k, w]) => `${w > 0 ? "+" : ""}${Number(w).toFixed(1)} #${k}`)
                  .join(" · ")
              : "";
            const rowsHtml = pins
              .slice(0, 3)
              .map((p) => {
                const prec = p.precision >= 2 ? "2.2×" : "1.0×";
                return `
                  <div class="bp-row">
                    <span class="bp-dot" style="background:${esc(p.color || sp.color)}"></span>
                    <span class="bp-name">${esc(shortLabel(p.title || p.baseId, 26))}</span>
                    <span class="bp-prec mono">${prec}</span>
                    <button type="button" class="bp-rm" data-clearing-unpin="${esc(p.ramId || p.baseId)}" title="Aus Blueprint lösen">×</button>
                  </div>`;
              })
              .join("");
            const moreTxt = pins.length > 3 ? `<div class="bp-more mono">+${pins.length - 3} weitere gepinnt</div>` : "";
            const curMode = activeCompositeMode(sp);
            const modeRow = pins.length >= 2
              ? `<div class="bp-mode-row">
                   <div class="seg-switch" role="group">
                     <button type="button" class="seg-btn ${curMode === "blend" ? "active" : ""}" data-clearing-pin-mode="blend">Mischen</button>
                     <button type="button" class="seg-btn ${curMode === "intersect" ? "active" : ""}" data-clearing-pin-mode="intersect">Schnitt</button>
                   </div>
                   <button type="button" class="cf-link" data-clearing-act="clear-pins" title="Alle Pins lösen">Lösen</button>
                 </div>`
              : `<div class="bp-mode-row"><span class="mono sm muted">Live-Fokus aktiv</span><button type="button" class="cf-link" data-clearing-act="clear-pins" title="Pin lösen">Lösen</button></div>`;
            const seedProf = computeSpaceSeedProfile(sp);
            const seedSigSummary = seedProf && ENG.formatSignalSummary ? ENG.formatSignalSummary(seedProf) : "";
            blueprintHtml = `
              <div class="clearing-blueprint is-active-pins">
                <div class="bp-head">
                  <span class="mono">SEED · ${pins.length} GEPINNT</span>
                  ${comp ? `<span class="mono">${comp.sharpnessPct} % Schärfe</span>` : ""}
                </div>
                <div class="bp-list">${rowsHtml}${moreTxt}</div>
                ${topTags ? `<div class="bp-dna mono">${esc(topTags)}</div>` : ""}
                ${seedSigSummary ? `<div class="bp-sig mono">${esc(seedSigSummary)}</div>` : ""}
                ${modeRow}
                <div class="bp-btn-row">
                  <button type="button" class="btn primary sm" style="flex:1;justify-content:center;" data-clearing-act="dig-seed" title="Mit diesem Seed (Pins + Tags + Bild/Audio-Signale) aus aktiven Quellen-Adaptern graben">Graben</button>
                  <button type="button" class="btn sm" style="flex:1;justify-content:center;" data-clearing-act="pins-to-forge" title="Gepinnte Karten + Mix-Vektor als neue Karte zusammenfügen">→ Karte</button>
                </div>
              </div>`;
          } else if (forgedCards.length || draftDocs.length) {
            const items = [
              ...forgedCards.map((c) => ({
                kind: "card",
                id: c.id,
                title: c.title,
                color: c.color || sp.color,
                badge: c.feedVector && c.feedVector.fromPins ? "2.2× Mix" : "Forge",
              })),
              ...draftDocs
                .filter((d) => !forgedCards.some((c) => c.title === d.title))
                .map((d) => ({
                  kind: "draft",
                  id: d.id,
                  title: d.title,
                  color: (d.style && d.style.accent) || sp.color,
                  badge: "Entwurf",
                })),
            ].slice(0, 3);
            const rowsHtml = items
              .map(
                (it) => `
                  <button type="button" class="bp-row is-clickable" ${it.kind === "card" ? `data-clearing-fly="${esc(it.id)}"` : `data-clearing-open-forge="${esc(it.id)}"`} title="${it.kind === "card" ? "Zur Karte auf dem Brett springen" : "Entwurf in der Forge weiterbearbeiten"}">
                    <span class="bp-dot" style="background:${esc(it.color)}"></span>
                    <span class="bp-name">${esc(shortLabel(it.title, 28))}</span>
                    <span class="bp-prec mono">${esc(it.badge)}</span>
                  </button>`
              )
              .join("");
            blueprintHtml = `
              <div class="clearing-blueprint">
                <div class="bp-head">
                  <span class="mono">BLUEPRINT · FORGE-INDEX</span>
                  <span class="mono">${items.length} Einträge</span>
                </div>
                <div class="bp-list">${rowsHtml}</div>
                <div class="bp-hint">Pinne Karten am Brett, um sie hier zusammenzufügen.</div>
              </div>`;
          } else if (sp.liveOnly && realTiles.length === 0) {
            blueprintHtml = `
              <div class="clearing-blueprint is-empty">
                <div class="bp-head"><span class="mono">LIVE-NETZ</span><span class="mono">${state.liveBootLoading ? "lädt…" : "bereit"}</span></div>
                <div class="bp-empty-msg">${state.liveBootLoading ? "Verbinde offenes Netz — hole echte Beiträge von Tagesschau, Lobste.rs &amp; arXiv…" : "Noch keine Live-Quellen geladen. Klicke unten auf „Quellen“, um Feeds oder Web-Links hinzuzufügen."}</div>
              </div>`;
          } else {
            return `
            <article class="tile is-clearing-tile is-calm-center" style="left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%);" data-uid="${esc(t.uid)}" data-gx="0" data-gy="0" data-cluster="${esc(sp.name)}" data-base-id="${esc(t.baseId)}">
              <div class="clearing-calm-body">
                <div class="clearing-ring is-calm" style="--ring:${esc(spRing.css)}" title="${esc(spRing.tooltip)}">
                  <span class="clearing-ring-inner">${seenCount}</span>
                </div>
                <h3 class="clearing-title is-calm">${esc(sp.name)}</h3>
                <div class="clearing-stats">${seenCount}/${realTiles.length} gesehen · ${savedTotal} gemerkt${formatFilterSummary(sp) ? ` · <strong>${esc(formatFilterSummary(sp))}</strong>` : ""}</div>
                <p class="clearing-calm-note">Pinne Karten zum Mischen oder starte direkt</p>
              </div>
              <div class="clearing-foot-links">
                <button type="button" class="cf-link" data-clearing-act="inline-forge" title="Ruhige Blank-Page-Karte schreiben (Taste N)">+ Neue Karte</button>
                <span aria-hidden="true">·</span>
                <button type="button" class="cf-link" data-clearing-act="search" title="Artikel, Autoren, Tags &amp; Räume durchsuchen (Taste / oder Strg+K)">Suchen</button>
                <span aria-hidden="true">·</span>
                <button type="button" class="cf-link" data-clearing-act="sources" title="Echte RSS/Atom-Feeds, OPML &amp; archive.org">Quellen</button>
                ${formatFilterSummary(sp) ? `<span aria-hidden="true">·</span><button type="button" class="cf-link" data-clearing-act="clear-fmt">Alle Formate</button>` : ""}
                ${hasCustomBoard ? `<span aria-hidden="true">·</span><button type="button" class="cf-link" data-clearing-act="reset-board" title="Verschiebungen zurücksetzen">Reset</button>` : ""}
              </div>
            </article>`;
          }
          return `
          <article class="tile is-clearing-tile is-blueprint-center" style="left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%);" data-uid="${esc(t.uid)}" data-gx="0" data-gy="0" data-cluster="${esc(sp.name)}" data-base-id="${esc(t.baseId)}">
            <div class="clearing-top-row">
              <div class="clearing-ring is-mini" style="--ring:${esc(spRing.css)}" title="${esc(spRing.tooltip)}">
                <span class="clearing-ring-inner">${seenCount}</span>
              </div>
              <div class="clearing-head-txt">
                <h3 class="clearing-title">${esc(sp.name)}</h3>
                <div class="clearing-stats">${seenCount}/${realTiles.length} gesehen · ${savedTotal} gemerkt${formatFilterSummary(sp) ? ` · <strong>${esc(formatFilterSummary(sp))}</strong>` : ""}</div>
              </div>
            </div>
            ${blueprintHtml}
            <div class="clearing-foot-links">
              <button type="button" class="cf-link" data-clearing-act="inline-forge" title="Ruhige Blank-Page-Karte schreiben (Taste N)">+ Neue Karte</button>
              <span aria-hidden="true">·</span>
              <button type="button" class="cf-link" data-clearing-act="search" title="Artikel, Autoren, Tags &amp; Räume durchsuchen (Taste / oder Strg+K)">Suchen</button>
              <span aria-hidden="true">·</span>
              <button type="button" class="cf-link" data-clearing-act="sources" title="Echte RSS/Atom-Feeds, OPML &amp; archive.org">Quellen</button>
              ${formatFilterSummary(sp) ? `<span aria-hidden="true">·</span><button type="button" class="cf-link" data-clearing-act="clear-fmt">Alle Formate</button>` : ""}
              ${hasCustomBoard ? `<span aria-hidden="true">·</span><button type="button" class="cf-link" data-clearing-act="reset-board" title="Verschiebungen zurücksetzen">Reset</button>` : ""}
            </div>
          </article>`;
        }

        if (t.isToothGap) {
          if (state.placingCard) return "";
          const isOpen = state.activeToothGapKey === t.gapKey;
          const origVis = (t.anchorCard && t.anchorCard.visibility) || "public";
          const pubAllowed = origVis !== "e2ee" && origVis !== "local";
          const vis = state.toothGapVis === "public" && !pubAllowed ? "e2ee" : state.toothGapVis;
          if (isOpen) {
            return `
            <article class="tile is-tooth-gap is-open" style="--card-col:${esc(t.color)};left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%);" data-uid="${esc(t.uid)}" data-gx="${t.gx}" data-gy="${t.gy}" data-cluster="${esc(t.cluster)}" data-base-id="${esc(t.baseId)}" data-tooth-key="${esc(t.gapKey)}">
              <div class="tg-composer">
                <div class="tg-kicker">
                  <span>Notiz · zu ${esc(shortLabel(cleanCardSourceName(t.anchorCard.author || t.anchorCard.cluster), 22))}</span>
                  <button type="button" class="ts-del" data-tg-close="1" title="Schließen">×</button>
                </div>
                <div class="tg-quote">„${esc(shortLabel(t.passage, 105))}“</div>
                <input type="text" id="tg-title-inp" class="cm-input" style="font-size:12px;padding:4px 7px;" placeholder="Überschrift (optional)…" />
                <textarea id="tg-body-inp" class="if-text-inp" rows="3" placeholder="Dein Antwort-Post direkt in diese Lücke (wird eine vollwertige Karte)…"></textarea>
                <div class="rd-row-between" style="flex-wrap:wrap;gap:4px;">
                  <div class="seg-switch" role="group">
                    <button type="button" class="seg-btn ${vis === "local" ? "active" : ""}" data-tg-vis="local">Privat</button>
                    <button type="button" class="seg-btn ${vis === "e2ee" ? "active" : ""}" data-tg-vis="e2ee">Freunde</button>
                    <button type="button" class="seg-btn ${vis === "anon" ? "active" : ""}" data-tg-vis="anon" ${pubAllowed ? "" : "disabled"}>Anonym</button>
                    <button type="button" class="seg-btn ${vis === "public" ? "active" : ""}" data-tg-vis="public" ${pubAllowed ? "" : "disabled"}>Öffentlich</button>
                  </div>
                  <div style="display:flex;gap:4px;">
                    <button type="button" class="cm-fmt-btn" data-tg-forge="${esc(t.gapKey)}" title="In der Forge mit Bildern, Audio &amp; CAD ausbauen">In Forge</button>
                    <button type="button" class="btn primary sm" data-tg-submit="${esc(t.gapKey)}">Als Post einsetzen</button>
                  </div>
                </div>
              </div>
            </article>`;
          }
          if (t.isOpenedGap) {
            // Serene, quiet empty drop space — zero comment-box clutter, just one minimal '+' to create a card straight here!
            return `
            <div class="tile is-tooth-gap is-opened-gap is-quiet-empty-slot ${t.isParted ? "is-parted" : ""}" style="left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%);" data-uid="${esc(t.uid)}" data-gx="${t.gx}" data-gy="${t.gy}" data-base-id="${esc(t.baseId)}" data-tooth-key="${esc(t.gapKey)}" title="Freier Platz — Karte hierher schieben oder + drücken">
              <button type="button" class="empty-slot-plus" data-empty-slot-add="${t.gx},${t.gy}" aria-label="Neue Karte in diesen freien Platz einfügen" title="Neue Karte genau hier einsetzen">+</button>
            </div>`;
          }
          return `
          <article class="tile is-tooth-gap ${t.isParted ? "is-parted" : ""}" style="--card-col:${esc(t.color)};left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%);" data-uid="${esc(t.uid)}" data-gx="${t.gx}" data-gy="${t.gy}" data-cluster="${esc(t.cluster)}" data-base-id="${esc(t.baseId)}" data-tooth-key="${esc(t.gapKey)}">
            <div class="tg-kicker">
              <span>Notiz · zu ${esc(shortLabel(cleanCardSourceName(t.anchorCard.author || t.anchorCard.cluster), 22))}</span>
              <span>Antwort = Post</span>
            </div>
            <div class="tg-quote">„${esc(shortLabel(t.passage, 130))}“</div>
            <div class="t-foot" style="border-top:none;padding-top:0;">
              <span class="mono sm muted">Platz für deine Perspektive</span>
              <div class="t-actions">
                <button type="button" class="t-open-btn" data-tg-forge="${esc(t.gapKey)}" title="Antwort direkt in der Forge gestalten">Forge</button>
                <button type="button" class="btn primary sm" data-tg-open="${esc(t.gapKey)}">+ Antworten</button>
              </div>
            </div>
          </article>`;
        }

        if (t.isUnfolded && state.unfoldedCard && cardDims) {
          const base = DATA.cards.find((c) => c.id === t.baseId) || t;
          const prevCard = state.unfoldedCard.card || {};
          const mergedCard = {
            ...base,
            ...t,
            id: base.id || t.baseId,
            blocks: prevCard.id === (base.id || t.baseId) && Array.isArray(prevCard.blocks) ? prevCard.blocks : buildBlocksFallback(t.blocks ? t : base),
            layout: t.layout || base.layout || null,
            isUserLocal: !!(base.isUserLocal || t.isUserLocal),
            visibility: base.visibility || t.visibility || (base.pool === "freunde" ? "e2ee" : "public"),
            provenance: t.provenance || base.provenance || null,
            archiveUrl: t.archiveUrl || base.archiveUrl || null,
          };
          state.unfoldedCard.card = mergedCard;
          state.unfoldedCard.uid = t.uid;
          const cs = effectiveCardStyle(mergedCard);
          const ufStyleCls = cs ? `has-custom-style pat-${cs.pattern} bdr-${cs.border} f-${cs.font} ${bgImageCls(cs)}` : "";
          const ufStyleVars = cs ? buildTileCustomCssVars(cs) : "";
          const dockCls = t.isForgeDocked ? ` is-forge-docked dock-${t.dockSide || "right"}` : "";
          const dockStripHtml = t.isForgeDocked
            ? `<div class="uf-dock-strip">
                <span class="uf-dock-label">${t.dockSide === "below" ? "⇅ Unter Forge angedockt" : t.dockSide === "left" ? "⇄ Links an Forge angedockt" : "⇄ Rechts an Forge angedockt"}</span>
                <div class="uf-dock-actions">
                  <span class="uf-dock-drag" draggable="true" data-drag-card-handle="${esc(t.baseId)}" title="Ganze Karte per Drag &amp; Drop in die offene Forge ziehen">⋮⋮ In Forge ziehen</span>
                  <button type="button" class="cm-fmt-btn" data-dock-cite-card="${esc(t.baseId)}" title="Ganze Karte mit Backlink direkt in die offene Forge übernehmen">→ Zitieren</button>
                </div>
              </div>`
            : "";
          return `
          <article class="tile is-unfolded${dockCls} ${ufStyleCls}" style="--card-col:${esc(t.color)};${esc(ufStyleVars)}width:${cardDims.w}px;height:${cardDims.h}px;left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%);" data-uid="${esc(t.uid)}" data-gx="${t.gx}" data-gy="${t.gy}" data-cluster="${esc(t.cluster)}" data-base-id="${esc(t.baseId)}">
            ${dockStripHtml}
            ${buildReaderInnerHtml(mergedCard, sp, tw, true)}
          </article>`;
        }

        if (isBspTiledCard(t)) {
          return renderInPlaceBspTileHtml(t, sp);
        }

        const vote = state.votes[`${sp.id}::${t.baseId}`] || 0;
        const collected = isTileCollected(t);
        const pinned = isTilePinned(t, sp);
        const saved = isCardSaved(t);
        const seen = isCardSeen(t);
        const repostAuthor = findAlreadySeenRepostSource(t);
        const isLastExit = !t.isAnchorTile && state.lastExitBaseId && state.lastExitBaseId === t.baseId;
        const cs = effectiveCardStyle(t);
        const sub = t.substance || computeCardSubstance(t);
        const stackCls = sub.tier >= 4 ? "is-stack-4" : sub.tier === 3 ? "is-stack-3" : "";
        const cls = [
          "tile",
          stackCls,
          cs ? `has-custom-style pat-${cs.pattern} bdr-${cs.border} f-${cs.font} tm-${cs.tileMode} ${bgImageCls(cs)}` : "",
          t.isDeep ? "is-deep-tile" : "",
          t.isAnchorTile ? "is-anchor-tile" : "",
          t.e2eeOverlay ? "is-e2ee-overlay" : "",
          t.isCollage ? "is-collage-tile" : "",
          t.isProvSource ? "is-prov-source" : "",
          pinned ? "is-pinned" : "",
          seen && !t.isAnchorTile ? "is-seen" : "",
          isLastExit ? "is-last-exit" : "",
          t.isHorizon ? "is-horizon-tile" : "",
          t.isDistantDrift ? "is-distant-drift" : "",
          t.isRadiusEdge ? "is-radius-edge" : "",
          t.isMuted ? "is-muted" : "",
        ]
          .filter(Boolean)
          .join(" ");

        const midHtml = renderTileMidHtml(t);
        const repostHtml = repostAuthor
          ? `<div class="t-repost-bar">Quelle schon gesehen (${esc(repostAuthor)})</div>`
          : "";
        const learnedTagKeys = Object.keys((state.spatialTagsByCard && state.spatialTagsByCard[t.baseId]) || {}).slice(0, 3);
        const labyrinthHtml =
          (t.spatialNeighbors && t.spatialNeighbors.length) || learnedTagKeys.length
            ? `<div class="t-labyrinth-bar">${
                learnedTagKeys.length
                  ? `Geschärft: ${learnedTagKeys.map((k) => `#${esc(k)}`).join(" · ")}`
                  : `Neben: ${esc(t.spatialNeighbors.join(" · "))}`
              }</div>`
            : "";
        const forkHtml = t.forkedFrom
          ? `<div class="t-fork-bar" title="Original bleibt unverändert — Reinzoomen öffnet das Original">Fork von: ${esc(shortLabel(t.forkedFrom.author, 22))} · Original beim Reinzoomen</div>`
          : "";
        const replyHtml = t.replyTo
          ? `<div class="t-reply-bar" title="Antwort-Post verankert an Passage von ${esc(t.replyTo.author)}">Antwort auf ${esc(shortLabel(t.replyTo.author, 16))}: „${esc(shortLabel(t.replyTo.passage, 40))}“</div>`
          : "";
        const gripHtml =
          !t.isDeep && !t.isAnchorTile && state.floorZ === 0 && pinned
            ? `<span class="t-drag-grip is-locked" title="Gepinnt — bleibt beim Schieben fest">FEST</span>`
            : "";
        const stampHtml =
          cs && cs.stamp
            ? `<div class="tile-stamp-wrap"><span class="card-stamp" style="transform:rotate(${cs.stampAngle ?? (cs.stampTilt === "tilt" ? -4 : 0)}deg)">${esc(cs.stamp)}</span></div>`
            : "";

        const ring = buildTileRing(t, tw);
        const csVars = cs ? buildTileCustomCssVars(cs) : "";

        // ==================== FORMAT-LENS MODE (LIVE MEDIUM-FOCUSED LENS ON THE EXACT SAME DOCUMENT!) ====================
        if (activeLens === "audio") {
          const audioBlk = (Array.isArray(t.blocks) && t.blocks.find((b) => b.type === "audio")) || {
            label: t.title,
            durationSec: 60,
            startSec: 0,
            endSec: 30,
            synthPreset: "tape",
          };
          const playKey = `tile::${t.uid}`;
          const playing = ENG.isAudioPlaying(playKey);
          const peaks = audioBlk.peaks || ENG.syntheticPeaks(t.baseId + (audioBlk.label || t.title), 42);
          const sliceLbl = `${ENG.fmtTime(audioBlk.startSec)}–${ENG.fmtTime(audioBlk.endSec)}`;
          return `
          <article class="${cls} lens-audio" style="${csVars}--card-col:${esc(cs ? cs.accent : t.color)};left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%);" data-uid="${esc(t.uid)}" data-gx="${t.gx}" data-gy="${t.gy}" data-cluster="${esc(t.cluster)}" data-base-id="${esc(t.baseId)}" data-lens="audio" data-sub-tier="${sub.tier}">
            <div class="t-top">
              <div class="t-who">
                <span class="t-av" style="--ring:${esc(ring.css)}" title="${esc(ring.tooltip)}"><span class="t-av-inner">${esc(t.initials)}</span></span>
                <div style="min-width:0;">
                  <div class="t-author">${esc(t.author)}</div>
                  <div class="t-meta">${esc(shortLabel(audioBlk.label || t.cluster, 26))}</div>
                </div>
              </div>
              <div class="t-top-right">
                ${gripHtml}
                <button type="button" class="t-open-btn" data-open-uid="${esc(t.uid)}" title="Vollständiges gestaltetes Dokument öffnen">Dokument</button>
              </div>
            </div>
            <div class="lens-wave-deck">
              <div class="lens-wave-bars">${ENG.renderWaveformBars(peaks, audioBlk.durationSec || 60, audioBlk.startSec || 0, audioBlk.endSec || 30)}</div>
              <div class="lens-wave-foot">
                <button type="button" class="wf-play-btn ${playing ? "playing" : ""}" data-play-tile="${esc(t.uid)}">${playing ? "Stop" : "Play"}</button>
                <span class="mono sm">${esc(sliceLbl)}</span>
                <span class="mono sm muted">${esc(t.cluster)}</span>
              </div>
            </div>
            <div class="t-foot">
              <span class="t-coord" style="max-width:165px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.title)}</span>
              <div class="t-actions">
                <button type="button" class="t-act ${saved ? "collected" : ""}" data-save-uid="${esc(t.uid)}">${saved ? "Gemerkt" : "Merken"}</button>
                <button type="button" class="t-act dive" data-dive-uid="${esc(t.uid)}">Rein</button>
              </div>
            </div>
          </article>`;
        }

        if (activeLens === "image") {
          const blocks = Array.isArray(t.blocks) ? t.blocks : [];
          const galFrames = Array.isArray(t.galleryPreviewItems) && t.galleryPreviewItems.length >= 2
            ? t.galleryPreviewItems.slice(0, 4)
            : blocks.filter((b) => b.type === "image").slice(0, 4);
          const renderFrameVis = (im) => {
            const url = im.imageUrl || (im.blobCid ? state.blobUrls[im.blobCid] : null);
            return url
              ? `<img src="${esc(url)}" alt="${esc(im.caption || t.title)}" loading="lazy" onerror="this.style.display='none'" />`
              : ENG.renderBuiltInScene(im.svgScene || "sketch");
          };
          let visualHtml = "";
          if (galFrames.length >= 2) {
            visualHtml = `<div class="lens-contact-grid">${galFrames.map((im) => `<div class="lens-contact-cell">${renderFrameVis(im)}</div>`).join("")}</div>`;
          } else if (galFrames.length === 1) {
            visualHtml = `<div class="lens-full-visual">${renderFrameVis(galFrames[0])}</div>`;
          } else {
            const bgU = cs ? resolveBgImageUrl(cs) : "";
            visualHtml = `<div class="lens-full-visual">${bgU ? `<img src="${esc(bgU)}" alt="${esc(t.title)}" />` : ENG.renderBuiltInScene("final-cover")}</div>`;
          }
          const cntLbl = t.galleryFrameCount > 1 ? `${t.galleryFrameCount} Bilder` : t.isArchiveHarvest ? "Archiv-Cover" : "Bild";
          return `
          <article class="${cls} lens-image" style="${csVars}--card-col:${esc(cs ? cs.accent : t.color)};left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%);" data-uid="${esc(t.uid)}" data-gx="${t.gx}" data-gy="${t.gy}" data-cluster="${esc(t.cluster)}" data-base-id="${esc(t.baseId)}" data-lens="image" data-sub-tier="${sub.tier}">
            ${visualHtml}
            <div class="lens-img-top">
              <span class="lens-img-pill">${esc(cntLbl)} · ${esc(shortLabel(t.author, 18))}</span>
              ${gripHtml}
            </div>
            <div class="lens-img-overlay">
              <h3 class="t-title">${esc(shortLabel(t.title, 54))}</h3>
              <div class="t-foot" style="border-top:none;padding-top:0;">
                <span class="mono sm" style="opacity:0.85;">${esc(t.cluster)}</span>
                <div class="t-actions">
                  <button type="button" class="t-open-btn" data-open-uid="${esc(t.uid)}" title="Ganzes gestaltetes Dokument öffnen">Dokument</button>
                  <button type="button" class="t-act dive" data-dive-uid="${esc(t.uid)}">Rein</button>
                </div>
              </div>
            </div>
          </article>`;
        }

        if (activeLens === "reply") {
          const rep = t.replyTo || null;
          const qTxt = rep ? rep.passage : (Array.isArray(t.blocks) && t.blocks.find((b) => b.type === "quote")?.text) || t.title;
          const origLbl = rep ? `${rep.author} · ${shortLabel(rep.title, 34)}` : t.cluster;
          return `
          <article class="${cls} lens-reading" style="${csVars}--card-col:${esc(cs ? cs.accent : t.color)};left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%);" data-uid="${esc(t.uid)}" data-gx="${t.gx}" data-gy="${t.gy}" data-cluster="${esc(t.cluster)}" data-base-id="${esc(t.baseId)}" data-lens="reply" data-sub-tier="${sub.tier}">
            <div class="t-top">
              <div class="t-who">
                <span class="t-av" style="--ring:${esc(ring.css)}" title="${esc(ring.tooltip)}"><span class="t-av-inner">${esc(t.initials)}</span></span>
                <div style="min-width:0;">
                  <div class="t-author">${esc(t.author)}</div>
                  <div class="t-meta">Reaktion auf ${esc(shortLabel(origLbl, 28))}</div>
                </div>
              </div>
              <div class="t-top-right">
                ${gripHtml}
                <button type="button" class="t-open-btn" data-open-uid="${esc(t.uid)}">Dokument</button>
              </div>
            </div>
            <div class="tg-quote" style="margin:0;">„${esc(shortLabel(qTxt, 110))}“</div>
            <div class="lens-read-body" style="-webkit-line-clamp:3;">${esc(t.body)}</div>
            <div class="t-foot">
              <span class="t-coord">${esc(t.cluster)}</span>
              <div class="t-actions">
                ${rep && rep.baseId ? `<button type="button" class="t-open-btn" data-jump-parent="${esc(rep.baseId)}" title="Direkt zur beantworteten Original-Karte springen">→ Original</button>` : ""}
                <button type="button" class="t-act dive" data-dive-uid="${esc(t.uid)}">Rein</button>
              </div>
            </div>
          </article>`;
        }

        if (activeLens === "paper" || activeLens === "forum" || activeLens === "text") {
          const blocks = Array.isArray(t.blocks) ? t.blocks : [];
          const fBlk = blocks.find((b) => b.type === "formula");
          const qBlk = blocks.find((b) => b.type === "quote");
          const cBlk = blocks.find((b) => b.type === "code");
          const lensBody =
            activeLens === "paper" && fBlk
              ? `<div class="lens-formula-hero">${esc(fBlk.tex)}</div>`
              : activeLens === "forum" && (qBlk || cBlk)
              ? `<div class="t-forum-strip" style="flex:1;justify-content:center;">${qBlk ? `<div class="t-forum-quote">› ${esc(qBlk.text)}</div>` : ""}${cBlk ? `<pre class="t-code-mini">${esc(cBlk.code.split("\n").slice(0, 2).join("\n"))}</pre>` : ""}</div>`
              : `<div class="lens-read-body">${esc(t.body)}</div>`;
          return `
          <article class="${cls} lens-reading" style="${csVars}--card-col:${esc(cs ? cs.accent : t.color)};left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%);" data-uid="${esc(t.uid)}" data-gx="${t.gx}" data-gy="${t.gy}" data-cluster="${esc(t.cluster)}" data-base-id="${esc(t.baseId)}" data-lens="${esc(activeLens)}" data-sub-tier="${sub.tier}">
            <div class="t-top">
              <div class="t-who">
                <span class="t-av" style="--ring:${esc(ring.css)}" title="${esc(ring.tooltip)}"><span class="t-av-inner">${esc(t.initials)}</span></span>
                <div style="min-width:0;">
                  <div class="t-author">${esc(t.author)}</div>
                  <div class="t-meta">${esc(sub.summary || t.meta)}</div>
                </div>
              </div>
              <div class="t-top-right">
                ${gripHtml}
                <button type="button" class="t-open-btn" data-open-uid="${esc(t.uid)}" title="Ganzes gestaltetes Dokument öffnen">Dokument</button>
              </div>
            </div>
            <h3 class="t-title">${esc(t.title)}</h3>
            ${lensBody}
            <div class="t-foot">
              <span class="t-coord">${esc(t.cluster)}</span>
              <div class="t-actions">
                <button type="button" class="t-act ${saved ? "collected" : ""}" data-save-uid="${esc(t.uid)}">${saved ? "Gemerkt" : "Merken"}</button>
                <button type="button" class="t-act dive" data-dive-uid="${esc(t.uid)}">Rein</button>
              </div>
            </div>
          </article>`;
        }

        const subBarsHtml = sub.summary
          ? `<div class="t-substance-row ${sub.tier >= 3 ? "is-rich" : ""} ${sub.isRawNoise ? "is-raw" : ""}" data-sub-tier="${sub.tier}" title="Umfang &amp; Quellen-Substanz dieser Karte">
              <span class="sub-bars" aria-hidden="true">${[1, 2, 3, 4].map((n) => `<i class="${n <= sub.tier ? "on" : ""}"></i>`).join("")}</span>
              <span>${esc(sub.summary)}</span>
            </div>`
          : "";
        const trace = getCardTraceSummary(t.baseId);
        const traceChips = [];
        if (trace.myReplies.length) {
          traceChips.push(
            `<span class="t-trace-chip is-comment">Dein Kommentar${trace.totalReplies > 1 ? ` · ${trace.totalReplies} im Thread` : ""}</span>`
          );
        } else if (trace.totalReplies > 0) {
          traceChips.push(`<span class="t-trace-chip">Diskussion · ${trace.totalReplies}</span>`);
        }
        if (trace.inForgeDraft) {
          traceChips.push(`<span class="t-trace-chip is-forge">In Forge</span>`);
        }
        if (t.isCompositeCard || (t.isForgeDoc && t.feedVector && t.feedVector.fromPins)) {
          traceChips.push(`<span class="t-trace-chip is-composite">Forge · 2.2× Mix-Vektor</span>`);
        }
        const curRad = activeSocialRadius(sp);
        const sMeta = cardSocialMeta(t);
        if (sMeta.degree === 0 && (curRad <= 1 || t.pool === "freunde")) {
          traceChips.push(`<span class="t-trace-chip is-friend-deg">1. Grad · ${esc(sMeta.via || "Freund")}</span>`);
        } else if (sMeta.degree === 1 && sMeta.via && curRad <= 2) {
          traceChips.push(`<span class="t-trace-chip is-second-deg">2. Grad · ${esc(sMeta.via)}</span>`);
        } else if (sMeta.degree === 3 && curRad === 3) {
          traceChips.push(`<span class="t-trace-chip is-world-deg">Offene Welt</span>`);
        }
        if (t.ramTotalPins >= 2 && t.ramMatchCount >= 2) {
          traceChips.push(`<span class="t-trace-chip is-ram-hit">${t.ramMatchCount}/${t.ramTotalPins} Schnitt</span>`);
        }
        if (t.isUserLocal && t.visibility === "public" && t.stripStyleForPublic) {
          traceChips.push(`<span class="t-trace-chip">Public · neutral</span>`);
        }
        const traceHtml = traceChips.length ? `<div class="t-trace-row">${traceChips.join("")}</div>` : "";
        const anchorBannerHtml = t.isAnchorTile
          ? `<div class="anchor-depth-banner"><span>EBENE ${state.floorZ} · IN DIESER KARTE</span><button type="button" class="anchor-exit-pill" data-exit-anchor="1" title="Eine Ebene höher zurückkehren">↑ Raus</button></div>`
          : "";
        const spacesContainingCount = state.spaces.filter((s) => Array.isArray(s.curatedCardIds) && s.curatedCardIds.includes(t.baseId)).length;
        const isBloomDown = transitionDir === "down" && state.floorZ < 0;
        const bloomCls = isBloomDown ? (t.isAnchorTile ? " is-depth-bloom-anchor" : " is-depth-bloom-child") : "";
        const bloomVars = isBloomDown && !t.isAnchorTile
          ? `--bloom-x:${Math.round(-t.wx * 0.52)}px;--bloom-y:${Math.round(-t.wy * 0.52)}px;--bloom-delay:${Math.min(180, (Math.abs(t.gx) + Math.abs(t.gy)) * 32)}ms;`
          : "";
        const visMeta = detectTileDefaultVisual(t);
        const hMeta = buildCardHeadlineMeta(t);
        const compLayout = t.layout && Array.isArray(t.layout.panes) && (t.layout.panes.length > 1 || (t.layout.cols || 1) > 1 || (t.layout.rows || 1) > 1) ? t.layout : null;
        const isHeroImage = !compLayout && visMeta.kind === "image" && visMeta.blk;
        const mediaImgs = [];
        if (isHeroImage) {
          const primaryUrl = visMeta.blk.imageUrl || (visMeta.blk.blobCid ? state.blobUrls[visMeta.blk.blobCid] : null);
          if (primaryUrl) mediaImgs.push(primaryUrl);
          if (Array.isArray(t.mediaImages)) {
            for (const u of t.mediaImages) {
              if (u && !mediaImgs.includes(u)) mediaImgs.push(u);
              if (mediaImgs.length >= 2) break;
            }
          }
          if (mediaImgs.length < 2 && Array.isArray(t.blocks)) {
            for (const b of t.blocks) {
              if (b && (b.type === "image" || b.type === "linked-photo")) {
                const u = b.imageUrl || (b.blobCid ? state.blobUrls[b.blobCid] : null);
                if (u && !mediaImgs.includes(u)) mediaImgs.push(u);
                if (mediaImgs.length >= 2) break;
              }
            }
          }
        }
        let heroMediaHtml = "";
        if (compLayout) {
          heroMediaHtml = `<div class="t-comp-stage-wrap" data-open-uid="${esc(t.uid)}">${renderCompositionStageHtml(compLayout, cs || t.cardStyle, { mode: "mini", cardUid: t.uid })}</div>`;
        } else if (isHeroImage && mediaImgs.length >= 2) {
          heroMediaHtml = `<div class="t-hero-media is-duo" data-open-uid="${esc(t.uid)}">
            <img src="${esc(mediaImgs[0])}" alt="${esc(t.title)}" loading="lazy" onerror="this.style.display='none'" />
            <img src="${esc(mediaImgs[1])}" alt="${esc(t.title)}" loading="lazy" onerror="this.style.display='none'" />
          </div>`;
        } else if (isHeroImage) {
          const imgUrl = mediaImgs[0] || null;
          const visEl = imgUrl
            ? `<img src="${esc(imgUrl)}" alt="${esc(t.title)}" loading="lazy" onerror="this.closest('.t-hero-media')?.classList.add('is-broken');this.closest('.tile')?.classList.add('is-hero-broken')" />`
            : ENG.renderBuiltInScene(visMeta.blk.svgScene || "canal");
          heroMediaHtml = `<div class="t-hero-media" data-open-uid="${esc(t.uid)}">${visEl}</div>`;
        }
        const srcNormForTags = String(`${hMeta.label} ${t.cluster || ""} ${t.author || ""}`).toLowerCase().replace(/[^a-z0-9äöüß]+/g, "");
        const quietTagsHtml = (t.tags || [])
          .filter((tg) => {
            const k = String(tg || "").toLowerCase().replace(/[^a-z0-9äöüß]+/g, "");
            if (!k || ["rss", "web", "feed", "hn", "hackernews", "news"].includes(k)) return false;
            if (k.length >= 4 && srcNormForTags.includes(k)) return false;
            return true;
          })
          .slice(0, 2)
          .map((tg) => `<span class="t-vtag">#${esc(tg)}</span>`)
          .join("");
        const vHeadHtml = `
          <div class="t-vhead">
            <span class="t-vsrc">
              <span class="t-vdot" style="background:${esc(cs ? cs.accent : t.color)}"></span>
              <span class="t-vsrc-lbl">${esc(hMeta.label)}</span>
              ${hMeta.timePart ? `<span class="t-vtime">· ${esc(hMeta.timePart)}</span>` : ""}
            </span>
            <span class="t-vstate">
              ${pinned ? `<span class="t-vpill is-pin">Gepinnt</span>` : seen ? `<span class="t-vpill">Gesehen</span>` : t.visibility === "e2ee" ? `<span class="t-vpill is-e2ee">E2EE</span>` : ""}
            </span>
          </div>`;
        const cleanMidHtml = compLayout || isHeroImage ? "" : renderTileMidHtml(t, hMeta.label);
        const mainBodyHtml = compLayout
          ? ""
          : isHeroImage
          ? `<p class="t-body short is-hero-lead">${esc(t.body)}</p>`
          : cleanMidHtml;
        const isLinkOnly =
          visMeta.kind === "text" &&
          !cleanMidHtml.trim() &&
          !traceHtml &&
          !repostHtml &&
          !replyHtml &&
          !forkHtml &&
          !labyrinthHtml;
        const rawBodyClean = String(t.body || "").trim();
        const isRawUrlBody = /^(article url|https?:\/\/)/i.test(rawBodyClean);
        const hasLeadText = Boolean(
          !compLayout &&
          !isRawUrlBody &&
          rawBodyClean.length >= 24 &&
          (isHeroImage || (!isLinkOnly && !cleanMidHtml.includes("is-link-host")))
        );
        const mediaCls = ` is-v-${visMeta.kind}${isLinkOnly ? " is-v-link-only" : ""}${hasLeadText ? " has-lead" : ""}${isRawUrlBody ? " has-url-noise" : ""}${t.isInterstitial ? ` is-interstitial is-fold-${t.foldAxis || "xy"}` : ""}${t.isDilationAnchor ? " is-dilation-anchor" : ""}${t.isDilationFocus ? " is-dilation-focus" : ""}`;
        let arStyle = "";
        let arCls = "";
        let arKeyResolved = "1:1";
        if (getTableModule() === "auto" || (t.aspectRatio && CARD_ASPECTS[t.aspectRatio])) {
          arKeyResolved = cardNativeAspect(t);
          const ad = CARD_ASPECTS[arKeyResolved];
          if (ad) {
            arStyle = `width:${isMobile() ? ad.mw : ad.dw}px;height:${isMobile() ? ad.mh : ad.dh}px;`;
            arCls = ` ar-${arKeyResolved.replace(":", "x")}`;
          }
        }
        // Deterministic 1x1 Swiss Editorial Layout Variation (fixed per card CID — zero edge-glued monotony!)
        let edCls = "";
        if (!compLayout && !t.isUnfolded) {
          const hInt = parseInt(String(t.cid || makeCid(t.baseId || t.title || "")).slice(-3), 16) || 0;
          if (isHeroImage) {
            if (mediaImgs.length >= 2) {
              edCls = " ed-duo";
            } else {
              const bucket = hInt % 5;
              if (bucket === 0 || bucket === 1) edCls = " ed-framed";
              else if (bucket === 2 || bucket === 3) edCls = " ed-head-top";
              else edCls = arKeyResolved === "16:9" ? " ed-framed" : " ed-split";
            }
          } else if (visMeta.kind === "text" && !t.isInterstitial) {
            edCls = hInt % 2 === 0 ? " ed-text-book" : " ed-text-top";
          }
        }
        const deckStackCls = t.isStackCard
          ? ` is-stack-card is-spread-${t.stackSpread || "deck"}${t.stackSpread === "deck" && t.stackDepth === 0 ? " is-stack-top" : ""}${t.stackSpread === "deck" && t.stackDepth > 0 ? " is-stack-behind" : ""}`
          : "";
        const isIslandStack = !t.isStackCard && Number(t.islandLen || 0) >= 2 && t.islandKey;
        const islandSwipeAnim =
          isIslandStack && state.lastIslandSwipe && state.lastIslandSwipe.key === t.islandKey && state.lastIslandSwipe.until > Date.now()
            ? state.lastIslandSwipe.dir === "next"
              ? " is-swipe-next"
              : " is-swipe-prev"
            : "";
        const islandCls = isIslandStack
          ? ` is-island-stack${t.islandKind === "duel" ? " is-island-duel" : ""}${islandSwipeAnim}`
          : "";
        const islandAttrs = isIslandStack
          ? ` data-island-key="${esc(t.islandKey)}" data-island-idx="${t.islandIdx || 0}" data-island-len="${t.islandLen}"`
          : "";
        const islandPillHtml = isIslandStack
          ? `<button type="button" class="island-pill${t.islandKind === "duel" ? " is-duel" : ""}" data-island-step="${esc(t.islandKey)}" title="Links/Rechts swipen blättert diese Insel — weiter swipen springt zur Nachbar-Insel${t.islandExtraDepth ? ` · +${t.islandExtraDepth} tiefer beim Reinzoomen` : ""}">
               <span class="mono">${(t.islandIdx || 0) + 1}/${t.islandLen}</span>${t.islandKind === "duel" ? " · Wahl" : t.islandExtraDepth > 0 ? ` · +${t.islandExtraDepth}` : " ⇄"}
             </button>`
          : "";
        const stackRot = t.isStackCard && t.stackRot ? ` rotate(${t.stackRot.toFixed(1)}deg)` : "";
        const stackScale = t.isStackCard && t.stackScale && t.stackScale !== 1 ? ` scale(${t.stackScale.toFixed(3)})` : "";
        const stackZ = t.isStackCard && Number.isFinite(t.stackZ) ? `z-index:${t.stackZ};` : "";
        const stackIdxBadge =
          t.isStackCard && t.stackSpread !== "deck" && t.stackOrderNum
            ? `<span class="stack-idx-badge mono">${String(t.stackOrderNum).padStart(2, "0")}</span>`
            : "";
        const isCardFlipped = state.flippedCardId === t.baseId;
        if (isCardFlipped) {
          return `
          <article class="${cls} is-flipped${arCls}${deckStackCls}${islandCls}${t.isParted ? " is-parted" : ""}" style="${arStyle}${stackZ}--card-col:${esc(cs ? cs.accent : t.color)};left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%)${stackRot}${stackScale};" data-uid="${esc(t.uid)}" data-gx="${t.gx}" data-gy="${t.gy}" data-cluster="${esc(t.cluster)}" data-base-id="${esc(t.baseId)}" data-sub-tier="${sub.tier}"${islandAttrs}${t.isStackCard ? ` data-stack-idx="${t.stackIdx}"` : ""}>
            ${renderFeedCardBackHtml(t, sp)}
          </article>`;
        }
        return `
        <article class="${cls}${mediaCls}${arCls}${edCls}${deckStackCls}${islandCls}${bloomCls}${t.isParted ? " is-parted" : ""}${trace.myReplies.length ? " has-user-comment" : ""}" style="${csVars}${bloomVars}${arStyle}${stackZ}--card-col:${esc(cs ? cs.accent : t.color)};left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%)${stackRot}${stackScale};" data-uid="${esc(t.uid)}" data-gx="${t.gx}" data-gy="${t.gy}" data-cluster="${esc(t.cluster)}" data-base-id="${esc(t.baseId)}" data-sub-tier="${sub.tier}"${islandAttrs}${t.isStackCard ? ` data-stack-idx="${t.stackIdx}"` : ""}>
          ${stackIdxBadge}
          ${islandPillHtml}
          ${anchorBannerHtml}
          ${stampHtml}
          ${heroMediaHtml}
          <div class="t-vinner">
            ${vHeadHtml}
            <h3 class="t-title" data-open-uid="${esc(t.uid)}" title="Klicken zum vollständigen Lesen${t.isUserLocal ? " & Bearbeiten" : ""}">${esc(t.title)}</h3>
            ${traceHtml}
            ${repostHtml}
            ${replyHtml}
            ${forkHtml}
            ${labyrinthHtml}
            ${mainBodyHtml}
            <div class="t-foot">
              <div class="t-vtags">${quietTagsHtml}</div>
              <div class="t-actions">
                ${t.isInterstitial ? `<button type="button" class="t-act is-absorb" data-absorb-uid="${esc(t.uid)}" title="Direkt als Zelle in deine Fokus-Karte einbauen (Platz wird geteilt)">↑ Auf Karte</button>` : ""}
                <button type="button" class="t-act t-flip-btn" data-flip-card="${esc(t.baseId)}" title="Karte wenden — Quelle &amp; Themen direkt auf der Rückseite feintunen (Taste R)">↻</button>
                <button type="button" class="t-act ${pinned ? "pinned" : ""}" data-pin-uid="${esc(t.uid)}" title="Anpinnen: fester Anker &amp; Blueprint">${pinned ? "Gepinnt" : "Pinnen"}</button>
                <button type="button" class="t-act ${spacesContainingCount ? "collected" : ""}" data-space-pick-uid="${esc(t.uid)}" title="In einen Raum oder eine Sammlung legen">${spacesContainingCount ? `Raum (${spacesContainingCount})` : "+ Raum"}</button>
                ${t.isAnchorTile ? `<button type="button" class="t-act dive" data-exit-anchor="1" title="Wieder rauszoomen">↑ Raus</button>` : ""}
              </div>
            </div>
          </div>
        </article>`;
      })
      .join("");

    let frontierHtml = "";
    if (state.placingCard && state.floorZ === 0) {
      const gaps = computeFrontierSlots(allTiles);
      frontierHtml = gaps
        .map((g) => {
          const wx = g.gx * cw;
          const wy = g.gy * ch;
          const nb = g.neighbors.length ? `neben ${g.neighbors.slice(0, 3).join(" · ")}` : "Freie Lücke";
          return `
          <button type="button" class="frontier-slot" data-place-gap="${g.gx},${g.gy}" style="left:${wx}px;top:${wy}px;transform:translate(-50%,-50%);">
            <span class="frontier-plus">+</span>
            <span class="frontier-lbl">Hier einsetzen</span>
            <span class="frontier-nb">${esc(nb)}</span>
          </button>`;
        })
        .join("");
    }
    $("#grid-tiles").innerHTML = tilesHtml + frontierHtml;
    if (state.shelfOpen) renderShelfPopover();

    // Apply inline passage highlights & restore scroll inside unfolded in-board card or unfolded Forge!
    if (isBoardForgeOpen && prevForgeScrollTop !== null) {
      const fsc = $("#grid-tiles .tile.is-inline-forging .if-scroll");
      if (fsc) fsc.scrollTop = prevForgeScrollTop;
    }
    if (unfoldedTile && state.unfoldedCard) {
      const ufEl = $("#grid-tiles .tile.is-unfolded");
      if (ufEl) {
        const ufBaseId = state.unfoldedCard.card.baseId || state.unfoldedCard.card.id;
        const ufReplies = DATA.cards.filter((x) => x.replyTo && x.replyTo.baseId === ufBaseId);
        applyReaderHighlights(ufEl, state.unfoldedCard.card, ufReplies);
        if (prevScrollTop !== null) {
          const sc = ufEl.querySelector(".uf-scroll");
          if (sc) sc.scrollTop = prevScrollTop;
        }
      }
    }

    // Smooth FLIP Labyrinth Glide when unfolding or folding a card so neighbors physically slide aside & back!
    if (opts && opts.animateLabyrinth && prevBoxes.size && tilesHost) {
      const gliding = [];
      const unfolding = [];
      tilesHost.querySelectorAll(".tile[data-base-id]").forEach((el) => {
        const prev = prevBoxes.get(el.dataset.baseId);
        if (!prev) {
          if (opts && opts.leporello === "unfold" && el.classList.contains("is-interstitial")) {
            unfolding.push(el);
          }
          return;
        }
        const target = {
          left: el.style.left,
          top: el.style.top,
          width: el.style.width || `${el.offsetWidth}px`,
          height: el.style.height || `${el.offsetHeight}px`,
          clearSizeAfter: !el.style.width,
        };
        if (prev.left === target.left && prev.top === target.top && prev.width === target.width && prev.height === target.height) return;
        el.style.transition = "none";
        el.style.left = prev.left;
        el.style.top = prev.top;
        el.style.width = prev.width;
        el.style.height = prev.height;
        gliding.push({ el, target });
      });
      if (gliding.length || unfolding.length) {
        void tilesHost.offsetWidth;
        for (const el of unfolding) el.classList.add("is-leporello-in");
        for (const { el, target } of gliding) {
          el.classList.add("is-labyrinth-glide");
          el.style.transition = "";
          el.style.left = target.left;
          el.style.top = target.top;
          el.style.width = target.width;
          el.style.height = target.height;
        }
        setTimeout(() => {
          for (const el of unfolding) el.classList.remove("is-leporello-in");
          for (const { el, target } of gliding) {
            el.classList.remove("is-labyrinth-glide");
            if (target.clearSizeAfter && !el.classList.contains("is-unfolded")) {
              el.style.width = "";
              el.style.height = "";
            }
          }
        }, 420);
      }
    }

    document.body.dataset.floorDepth = state.floorZ < 0 ? String(Math.min(3, Math.abs(state.floorZ))) : "0";
    document.body.dataset.dilation = String(state.dilationLevel || 0);
    renderTrailSvg();
    highlightKioskActiveTile();
    renderStackControlBar(allTiles);
    updateHudNow();
  }

  function persistStackOrderLocal() {
    try {
      localStorage.setItem("feed_stack_order_v1", JSON.stringify(state.stackCustomOrderBySpace || {}));
    } catch {}
  }

  function reorderStackCard(mode) {
    const sp = activeSpace();
    const stackTiles = (state.currentTiles || []).filter((t) => t.isStackCard);
    const n = stackTiles.length;
    if (n <= 1) return false;
    const curIdx = ((Number(state.stackIndex || 0) % n) + n) % n;
    const ids = stackTiles.map((t) => t.baseId);
    const [movedId] = ids.splice(curIdx, 1);
    let nextIdx = curIdx;
    if (mode === "top") {
      ids.unshift(movedId);
      nextIdx = 0;
    } else if (mode === "bottom") {
      ids.push(movedId);
      nextIdx = Math.min(curIdx, ids.length - 1);
    } else if (mode === "up") {
      nextIdx = Math.max(0, curIdx - 1);
      ids.splice(nextIdx, 0, movedId);
    } else if (mode === "down") {
      nextIdx = Math.min(ids.length, curIdx + 1);
      ids.splice(nextIdx, 0, movedId);
    } else {
      ids.splice(curIdx, 0, movedId);
    }
    state.stackCustomOrderBySpace ||= {};
    state.stackCustomOrderBySpace[sp.id] = ids;
    state.stackOrder = "custom";
    state.stackIndex = nextIdx;
    state.activeStackCardId = ids[nextIdx] || null;
    persistStackOrderLocal();
    renderGrid(null, { animateLabyrinth: true });
    toast(mode === "top" ? "Karte fest nach ganz vorn im Stapel sortiert" : mode === "bottom" ? "Karte ans Ende des Stapels gelegt" : "Stapel-Reihenfolge gespeichert");
    return true;
  }

  function stepIslandStack(islandKey, delta = 1, wrapAround = false) {
    if (!islandKey) return { wrappedOut: true };
    const tile = state.currentTiles.find((t) => t.islandKey === islandKey && Number(t.islandLen || 0) >= 2);
    if (!tile) return { wrappedOut: true };
    const len = Number(tile.islandLen || 1);
    const curIdx = Number(tile.islandIdx || 0);
    let nextIdx = curIdx + (delta >= 0 ? 1 : -1);
    if (nextIdx < 0 || nextIdx >= len) {
      if (wrapAround) {
        nextIdx = ((nextIdx % len) + len) % len;
      } else {
        return { wrappedOut: true };
      }
    }
    // Mark outgoing sheet quietly as seen ("du hast es gesehen")!
    recordVisit(tile);
    state.islandIndexByKey[islandKey] = nextIdx;
    state.lastIslandSwipe = { key: islandKey, dir: delta >= 0 ? "next" : "prev", until: Date.now() + 260 };

    // On a 2-Card Sub-Layer Return Duel, flipping between new card (0) and entry anchor (1) live-steers upper-layer resonance!
    if (state.sublayerDuel && state.sublayerDuel.key === islandKey) {
      if (nextIdx === 0) {
        const newCard = DATA.cards.find((c) => c.id === state.sublayerDuel.newBaseId);
        if (newCard) {
          state.sublayerResonance = {
            cardId: newCard.id,
            tags: [...(newCard.tags || [])],
            cluster: newCard.cluster || "",
            until: Date.now() + 1000 * 60 * 15,
          };
        }
      } else {
        state.sublayerResonance = null;
      }
    }

    state.target.x = tile.wx;
    state.target.y = tile.wy;
    state.vel.x = 0;
    state.vel.y = 0;
    state.pendingSnap = false;
    state.snappySnapUntil = Date.now() + 220;
    renderGrid(null, { animateLabyrinth: true });
    if (state.sublayerDuel && state.sublayerDuel.key === islandKey) {
      toast(nextIdx === 0 ? "Neue Karte oben (1/2) — Umfeld schwenkt nach" : "Einstiegskarte wieder oben (2/2)");
    } else if (nextIdx === len - 1 && tile.islandExtraDepth > 0) {
      toast(`${len}/${len} · +${tile.islandExtraDepth} tiefer (Reinzoomen für ganzen Feed)`);
    }
    return { wrappedOut: false, nextIdx, len };
  }

  function renderStackControlBar(allTiles = state.currentTiles) {
    const bar = $("#stack-control-bar");
    if (!bar) return;
    if (state.floorZ !== 0 || state.dilationLevel !== -2) {
      bar.classList.add("hidden");
      return;
    }
    const stackTiles = (allTiles || []).filter((t) => t.isStackCard);
    const n = stackTiles.length;
    const curIdx = n ? ((state.stackIndex % n) + n) % n : 0;
    const ly = state.stackLayer || "pinned";
    const or = ["layers", "table", "custom"].includes(state.stackOrder) ? state.stackOrder : "layers";
    const sp = state.stackSpread || "deck";

    const flipHtml =
      sp === "deck" && n > 1
        ? `<span class="scb-sep"></span>
           <div class="scb-group">
             <button type="button" class="scb-btn" data-stack-flip="-1" title="Vorherige Karte im Stapel">←</button>
             <span class="scb-counter mono">${curIdx + 1}/${n}</span>
             <button type="button" class="scb-btn" data-stack-flip="1" title="Nächste Karte im Stapel (Anki-Durchlauf)">→</button>
             <button type="button" class="scb-btn" data-stack-reorder="top" title="Aktuelle Karte fest nach ganz vorn (Platz 1) sortieren">↑ 1.</button>
             <button type="button" class="scb-btn" data-stack-reorder="bottom" title="Aktuelle Karte ans Ende des Stapels legen">↓ Ende</button>
           </div>`
        : `<span class="scb-counter mono" style="margin-left:4px;">${n} ${n === 1 ? "Karte" : "Karten"}</span>`;

    bar.innerHTML = `
      <div class="scb-group" title="Welche Karten-Schichten im Stapel liegen">
        <span class="scb-lbl">Schicht</span>
        <button type="button" class="scb-btn ${ly === "own" ? "is-on" : ""}" data-stack-layer="own">Eigene</button>
        <button type="button" class="scb-btn ${ly === "pinned" ? "is-on" : ""}" data-stack-layer="pinned">+ Gepinnt</button>
        <button type="button" class="scb-btn ${ly === "saved" ? "is-on" : ""}" data-stack-layer="saved">+ Gemerkt</button>
      </div>
      <span class="scb-sep"></span>
      <div class="scb-group" title="Reihenfolge beim Auflegen">
        <span class="scb-lbl">Folge</span>
        <button type="button" class="scb-btn ${or === "layers" ? "is-on" : ""}" data-stack-order="layers" title="Ebenen-basiert: Eigene → Gepinnt → Gemerkt (älteste zuerst)">Ebenen</button>
        <button type="button" class="scb-btn ${or === "table" ? "is-on" : ""}" data-stack-order="table" title="Deine Tisch-Leserichtung (oben links → unten rechts)">Tisch</button>
        <button type="button" class="scb-btn ${or === "custom" ? "is-on" : ""}" data-stack-order="custom" title="Deine manuell umsortierte Stapel-Folge">Eigene</button>
      </div>
      <span class="scb-sep"></span>
      <div class="scb-group" title="Lege-Muster (Karten legen)">
        <span class="scb-lbl">Legen</span>
        <button type="button" class="scb-btn ${sp === "deck" ? "is-on" : ""}" data-stack-spread="deck">Stapel</button>
        <button type="button" class="scb-btn ${sp === "grid" ? "is-on" : ""}" data-stack-spread="grid">Raster</button>
        <button type="button" class="scb-btn ${sp === "line" ? "is-on" : ""}" data-stack-spread="line">Linie</button>
        <button type="button" class="scb-btn ${sp === "circle" ? "is-on" : ""}" data-stack-spread="circle" title="Karte 1 ins Zentrum, alle weiteren im Ring darum">Kreis</button>
        <button type="button" class="scb-btn ${sp === "fan" ? "is-on" : ""}" data-stack-spread="fan" title="Aufgefächerte Skat-Hand">Fächer</button>
      </div>
      ${flipHtml}
      <span class="scb-sep"></span>
      <button type="button" class="scb-btn is-primary" data-stack-share="1" ${n ? "" : "disabled"} title="Diesen Stapel inkl. Lege-Muster als serverlosen #deck=-Link teilen">↗ Teilen</button>
    `;
    bar.classList.remove("hidden");
  }

  function nearestTileToWorld(wx, wy) {
    let nearest = null;
    let bestD = Infinity;
    for (const t of state.currentTiles) {
      const d = Math.hypot(t.wx - wx, t.wy - wy);
      if (d < bestD) {
        bestD = d;
        nearest = t;
      }
    }
    return nearest;
  }

  function nearestDiveableTile(wx, wy) {
    let nearest = null;
    let bestD = Infinity;
    for (const t of state.currentTiles) {
      if (t.isClearing || t.isAnchorTile || t.isToothGap) continue;
      const d = Math.hypot(t.wx - wx, t.wy - wy);
      if (d < bestD) {
        bestD = d;
        nearest = t;
      }
    }
    return nearest;
  }

  function updateHudNow() {
    const sp = activeSpace();
    const spRing = buildSpaceRing(sp);
    const dot = $("#hud-space-dot");
    dot.classList.add("is-ring");
    dot.style.setProperty("--ring", spRing.css);
    dot.style.setProperty("--c", sp.color);
    dot.title = spRing.tooltip || sp.name;

    const horizonBadge = $("#hud-horizon-badge");
    if (horizonBadge) {
      if (state.floorZ === 1) {
        horizonBadge.textContent = "Weitwinkel";
        horizonBadge.classList.remove("hidden");
      } else if (state.floorZ === 0 && state.dilationLevel > 0) {
        const fLbl = state.dilationFocus && state.dilationFocus.label ? ` · ${state.dilationFocus.label}` : " Aufgeklappt";
        horizonBadge.textContent = `${1 << state.dilationLevel}×${fLbl}`;
        horizonBadge.title = "Klicken zum Zusammenklappen (1×)";
        horizonBadge.classList.remove("hidden");
      } else if (state.floorZ === 0 && state.dilationLevel === -1) {
        horizonBadge.textContent = "½× · Kern";
        horizonBadge.title = "Nur eigene, gepinnte & gemerkte Anker — klicken für 1×";
        horizonBadge.classList.remove("hidden");
      } else if (state.floorZ === 0 && state.dilationLevel === -2) {
        const spNames = { deck: "Stapel", grid: "Raster", line: "Linie", circle: "Kreis", fan: "Fächer" };
        horizonBadge.textContent = `¼× · ${spNames[state.stackSpread] || "Stapel"}`;
        horizonBadge.title = "Kompakter Stapel — klicken für 1×";
        horizonBadge.classList.remove("hidden");
      } else {
        horizonBadge.classList.add("hidden");
      }
    }

    const nearest = nearestTileToWorld(state.cam.x, state.cam.y);
    const sectorEl = $("#hud-focus-sector");
    const sectorSep = $("#hud-focus-sep");
    const sectorTxt = nearest && !nearest.isClearing ? String(nearest.cluster || "").trim() : "";
    const showSector = !!(sectorTxt && sectorTxt.toLowerCase() !== String(sp.name || "").trim().toLowerCase());
    if (sectorEl) {
      sectorEl.textContent = showSector ? sectorTxt : "";
      sectorEl.classList.toggle("hidden", !showSector);
    }
    if (sectorSep) sectorSep.classList.toggle("hidden", !showSector);

    const zTargetUid = state.zoom > 1.08 && state.zoomTargetTile ? state.zoomTargetTile.uid : null;
    $$("#grid-tiles .tile").forEach((el) => {
      const isC = nearest && el.dataset.uid === nearest.uid;
      el.classList.toggle("is-center-tile", !!isC);
      el.classList.toggle("is-zoom-target", !!(zTargetUid && el.dataset.uid === zTargetUid));
    });
  }

  function findNativeSpaceForCard(card, currentSp) {
    if (!card) return currentSp;
    if ((currentSp.sources || []).includes(card.pool)) return currentSp;
    const match = state.spaces.find((s) => (s.sources || []).includes(card.pool));
    return match || currentSp;
  }

  // Resolve WHERE Spatial Surfacing ("Hier auftauchen") will break the surface — zero numeric floor labels!
  function resolveSurfacingPlan() {
    if (state.floorZ >= 1) return null;
    if (state.diveStack.length === 0) {
      return { kind: "weitwinkel", label: "Weitwinkel öffnen" };
    }

    const popped = state.diveStack[state.diveStack.length - 1];
    const center = nearestTileToWorld(state.cam.x, state.cam.y);
    const sp = activeSpace();
    const driftedAway =
      center &&
      (center.gx !== 0 || center.gy !== 0) &&
      (center.baseId !== popped.anchorTile.baseId || center.cluster !== popped.anchorTile.cluster);

    if (!driftedAway) {
      if (state.diveStack.length === 1) {
        const anchorBase = DATA.cards.find((c) => c.id === popped.anchorTile.baseId);
        const anchorSpace = findNativeSpaceForCard(anchorBase, sp);
        if (anchorSpace.id !== sp.id) {
          return {
            kind: "surface-here-0",
            targetSpace: anchorSpace,
            crossSpace: true,
            originSpace: sp,
            focusCard: anchorBase || popped.anchorTile,
            cluster: popped.anchorTile.cluster,
            label: `Auftauchen → ${anchorSpace.name}: ${popped.anchorTile.cluster}`,
          };
        }
        return {
          kind: "return-parent-surface",
          space: sp,
          parentCamX: popped.parentCamX || 0,
          parentCamY: popped.parentCamY || 0,
          returnFloorZ: popped.returnFloorZ !== undefined ? popped.returnFloorZ : 0,
          label: `Raus → ${sp.name}`,
        };
      }
      const prevAnchor = state.diveStack[state.diveStack.length - 2].anchorTile;
      return {
        kind: "return-parent-deep",
        parentCamX: popped.parentCamX || 0,
        parentCamY: popped.parentCamY || 0,
        label: `Raus → ${prevAnchor.cluster}`,
      };
    }

    const baseCard = DATA.cards.find((c) => c.id === center.baseId);
    const targetSpace = findNativeSpaceForCard(baseCard, sp);
    const crossSpace = targetSpace.id !== sp.id;

    if (state.diveStack.length === 1) {
      return {
        kind: "surface-here-0",
        targetSpace,
        crossSpace,
        originSpace: sp,
        focusCard: baseCard || center,
        cluster: center.cluster,
        label: crossSpace
          ? `Auftauchen → ${targetSpace.name}: ${center.cluster}`
          : `Auftauchen → ${center.cluster}`,
      };
    }

    return {
      kind: "surface-here-deep",
      targetSpace,
      crossSpace,
      originSpace: sp,
      focusCard: baseCard || center,
      cluster: center.cluster,
      nextFloorZ: state.floorZ + 1,
      label: `Auftauchen → ${center.cluster}`,
    };
  }

  function updateOriginBanner() {
    const wrap = $("#surfaced-origin");
    if (!state.originReturn) {
      wrap.classList.add("hidden");
      return;
    }
    $("#btn-origin-back").textContent = `← ${shortLabel(state.originReturn.spaceName, 16)}`;
    wrap.classList.remove("hidden");
  }

  function updateZoomPortalHud() {
    const hud = $("#zoom-portal-hud");
    const lbl = $("#zp-label");
    const fill = $("#zp-fill");
    const z = state.zoom;

    if (z > 1.07 && state.zoomTargetTile) {
      const t = state.zoomTargetTile;
      const pct = clamp(((z - 1.0) / (ZOOM_IN_THRESHOLD - 1.0)) * 100, 0, 100);
      const actionLabel = t.provenance && t.provenance.length ? "Provenienz" : "Rein";
      lbl.textContent = `${actionLabel} → ${t.cluster}: „${shortLabel(t.title, 34)}“`;
      fill.style.width = `${pct.toFixed(0)}%`;
      hud.classList.remove("hidden");
    } else if (z < 0.93 && state.floorZ < 1) {
      const pct = clamp(((1.0 - z) / (1.0 - ZOOM_OUT_THRESHOLD)) * 100, 0, 100);
      const plan = resolveSurfacingPlan();
      lbl.textContent = plan ? plan.label : "Rauszoomen";
      fill.style.width = `${pct.toFixed(0)}%`;
      hud.classList.remove("hidden");
    } else {
      hud.classList.add("hidden");
    }
  }

  // ==================== FLOOR TRANSITIONS (INFINITE ZOOM-IN & ZOOM-OUT) ====================
  function enterClusterForTile(tile) {
    if (!tile || tile.isClearing || tile.isAnchorTile || tile.isToothGap) {
      const nextReal = nearestDiveableTile(state.cam.x, state.cam.y);
      if (nextReal) tile = nextReal;
      else return;
    }
    recordVisit(tile);
    state.lastExitBaseId = null;
    state.zoomLockUntil = Date.now() + 380;
    state.autoZoom = null;

    if (state.floorZ === 1) {
      const sp = activeSpace();
      const baseCard = DATA.cards.find((c) => c.id === tile.baseId);
      const inCurrentPool = baseCard && (sp.sources || []).includes(baseCard.pool);
      if (inCurrentPool) {
        state.floorZ = 0;
        state.diveStack = [];
        renderGrid("down");
        const match = state.currentTiles.find((t) => t.baseId === tile.baseId) || state.currentTiles[0];
        state.cam.x = state.target.x = match ? match.wx : 0;
        state.cam.y = state.target.y = match ? match.wy : 0;
        state.vel.x = state.vel.y = 0;
        state.zoom = 0.74;
        state.targetZoom = 1.0;
        state.zoomTargetTile = null;
        updateHudNow();
        return;
      }
      state.diveStack = [
        {
          anchorTile: tile,
          parentCamX: tile.wx,
          parentCamY: tile.wy,
          returnFloorZ: 1,
        },
      ];
      state.floorZ = -1;
    } else {
      state.diveStack.push({
        anchorTile: tile,
        parentCamX: tile.wx,
        parentCamY: tile.wy,
        returnFloorZ: state.floorZ,
      });
      state.floorZ = -state.diveStack.length;
    }

    state.cam.x = state.target.x = 0;
    state.cam.y = state.target.y = 0;
    state.vel.x = state.vel.y = 0;
    state.zoom = 0.94;
    state.targetZoom = 1.0;
    state.zoomTargetTile = null;
    renderGrid("down");
    hydrateArchiveDepthForCard(tile);
    hydrateWebDepthForCard(tile);
  }

  function exitFloorUp() {
    if (state.floorZ >= 1) return;
    const plan = resolveSurfacingPlan();
    if (!plan) return;
    state.zoomLockUntil = Date.now() + 380;
    state.autoZoom = null;

    if (plan.kind === "weitwinkel") {
      state.floorZ = 1;
      renderGrid("up");
      state.zoom = 1.34;
      state.targetZoom = 1.0;
      state.zoomTargetTile = null;
      updateHudNow();
      return;
    }

    if (plan.kind === "return-parent-surface" || plan.kind === "return-parent-deep") {
      const popped = state.diveStack.pop();
      state.lastExitBaseId = popped && popped.anchorTile ? popped.anchorTile.baseId : null;
      state.floorZ = plan.kind === "return-parent-surface" ? plan.returnFloorZ : -state.diveStack.length;
      renderGrid("up");
      state.cam.x = state.target.x = plan.parentCamX;
      state.cam.y = state.target.y = plan.parentCamY;
      state.vel.x = state.vel.y = 0;
      state.zoom = 1.38;
      state.targetZoom = 1.0;
      state.zoomTargetTile = null;
      updateHudNow();
      return;
    }

    if (plan.kind === "surface-here-0") {
      // SPATIAL SURFACING: break through to Ebene 0 vertically RIGHT ABOVE the new card/cluster!
      state.diveStack = [];
      state.floorZ = 0;
      if (plan.crossSpace) {
        if (!state.originReturn) {
          state.originReturn = {
            spaceId: plan.originSpace.id,
            spaceName: plan.originSpace.name,
            topicCard: plan.focusCard,
          };
        } else {
          state.originReturn.topicCard = plan.focusCard;
        }
        state.activeSpaceId = plan.targetSpace.id;
      }
      renderGrid("up");
      const targetId = plan.focusCard.id || plan.focusCard.baseId;
      const landed = state.currentTiles.find((t) => t.baseId === targetId) || state.currentTiles[0];
      state.cam.x = state.target.x = landed ? landed.wx : 0;
      state.cam.y = state.target.y = landed ? landed.wy : 0;
      state.vel.x = state.vel.y = 0;
      state.zoom = 1.38;
      state.targetZoom = 1.0;
      state.zoomTargetTile = null;
      updateOriginBanner();
      updateHudNow();
      toast(
        plan.crossSpace
          ? `Aufgetaucht in „${plan.targetSpace.name}“ bei ${plan.cluster}`
          : `Aufgetaucht bei ${plan.cluster}`
      );
      return;
    }

    if (plan.kind === "surface-here-deep") {
      // SPATIAL SURFACING at Z <= -2 -> Z+1: re-anchor the upper deep floor directly above THIS new topic!
      state.diveStack.pop();
      const fc = plan.focusCard;
      const reAnchored = {
        uid: `surf::${fc.id || fc.baseId}`,
        cid: fc.cid || makeCid((fc.id || fc.baseId) + fc.title),
        baseId: fc.id || fc.baseId,
        cluster: fc.cluster || plan.cluster,
        color: fc.color || "#3d6b7d",
        author: fc.author || plan.cluster,
        initials: fc.initials || plan.cluster.slice(0, 2).toUpperCase(),
        title: fc.title,
        body: fc.body,
        artifact: fc.artifact,
        tags: fc.tags || [],
        isCollage: !!fc.isCollage,
        provenance: fc.provenance || null,
        visibility: fc.visibility || "public",
      };
      if (state.diveStack.length > 0) {
        state.diveStack[state.diveStack.length - 1] = {
          ...state.diveStack[state.diveStack.length - 1],
          anchorTile: reAnchored,
        };
      }
      if (plan.crossSpace && !state.originReturn) {
        state.originReturn = {
          spaceId: plan.originSpace.id,
          spaceName: plan.originSpace.name,
          topicCard: fc,
        };
      }
      state.floorZ = -state.diveStack.length;
      renderGrid("up");
      state.cam.x = state.target.x = 0;
      state.cam.y = state.target.y = 0;
      state.vel.x = state.vel.y = 0;
      state.zoom = 1.38;
      state.targetZoom = 1.0;
      state.zoomTargetTile = null;
      updateOriginBanner();
      updateHudNow();
      toast(`Aufgetaucht in „${reAnchored.cluster}“`);
    }
  }

  function jumpToBreadcrumbDepth(depth) {
    if (depth === 0) {
      if (state.floorZ === 0 && state.diveStack.length === 0) return;
      const first = state.diveStack[0];
      state.diveStack = [];
      state.floorZ = 0;
      renderGrid("up");
      state.cam.x = state.target.x = first ? first.parentCamX : 0;
      state.cam.y = state.target.y = first ? first.parentCamY : 0;
      state.zoom = 1.32;
      state.targetZoom = 1.0;
      updateHudNow();
      return;
    }
    if (depth >= state.diveStack.length) return;
    const popped = state.diveStack[depth];
    state.diveStack = state.diveStack.slice(0, depth);
    state.floorZ = -state.diveStack.length;
    renderGrid("up");
    state.cam.x = state.target.x = popped ? popped.parentCamX : 0;
    state.cam.y = state.target.y = popped ? popped.parentCamY : 0;
    state.zoom = 1.32;
    state.targetZoom = 1.0;
    updateHudNow();
  }

  function stepDilationZoom(delta, focusTile = null) {
    if (state.floorZ !== 0) return false;
    const oldLevel = clamp(Number(state.dilationLevel || 0), -2, 2);
    const nextLevel = clamp(oldLevel + delta, -2, 2);
    if (nextLevel === oldLevel) return false;
    if (state.unfoldedCard) {
      state.unfoldedCard = null;
      hideSelectionPopover();
    }
    if (state.editingTileId && nextLevel < 0) {
      exitInPlaceEdit();
    }
    const prevStride = oldLevel > 0 ? (1 << oldLevel) : 1;
    const nextStride = nextLevel > 0 ? (1 << nextLevel) : 1;
    const ratio = nextStride / prevStride;
    const cw = cellW();
    const ch = cellH();
    const targetTile = nextLevel > 0 ? (focusTile || state.zoomTargetTile || nearestDiveableTile(state.cam.x, state.cam.y) || null) : null;
    const fx = targetTile ? targetTile.wx : state.cam.x;
    const fy = targetTile ? targetTile.wy : state.cam.y;
    const focLabel = targetTile
      ? shortLabel(
          targetTile.isUserLocal
            ? (targetTile.title || targetTile.cluster || "Eigene Kachel")
            : cleanCardSourceName(targetTile.author || targetTile.cluster || targetTile.title || ""),
          18
        )
      : "";
    const focusedBefore = nearestTileToWorld(state.cam.x, state.cam.y);
    const leavingStackTop =
      oldLevel === -2
        ? state.currentTiles.find((t) => t.isStackCard && t.stackIdx === state.stackIndex) || focusedBefore
        : null;
    if (nextLevel > 0 && delta > 0) {
      // Only set/update entry focus when zooming DEEPER (1x -> 2x or 2x -> 4x), preserving true entry anchor on 4x -> 2x -> 1x return!
      if (oldLevel <= 0 || !state.dilationFocus || !state.dilationFocus.baseId) {
        state.dilationFocus = {
          gx: Math.round(fx / Math.max(1, cw * prevStride)),
          gy: Math.round(fy / Math.max(1, ch * prevStride)),
          baseId: targetTile ? targetTile.baseId : null,
          label: focLabel,
        };
      }
      state.sublayerDuel = null;
    } else if (nextLevel === -2) {
      // Carry whichever card you were focused on right to the TOP of the ¼× Stapel!
      state.activeStackCardId = focusedBefore && !focusedBefore.isToothGap ? focusedBefore.baseId : null;
      if (!state.activeStackCardId) state.stackIndex = 0;
    }
    let surfacedSubCard = null;
    if (oldLevel > 0 && nextLevel === 0) {
      // Check if user zoomed out while resting on a NEW sub-layer card (different from entry anchor)!
      // Pair Entry Anchor + New Sub-Layer Card as a crisp 1/2 Duel Island-Stack (new card on top) + gentle upper resonance!
      const curCenter = focusedBefore;
      const entryId = state.dilationFocus && state.dilationFocus.baseId;
      if (curCenter && curCenter.baseId && entryId && curCenter.baseId !== entryId && !curCenter.isToothGap) {
        surfacedSubCard = curCenter;
        promoteCardToSurface(curCenter.baseId);
        const duelKey = `duel::${entryId}::${curCenter.baseId}`;
        state.sublayerDuel = { key: duelKey, entryBaseId: entryId, newBaseId: curCenter.baseId };
        state.islandIndexByKey[duelKey] = 0;
        state.sublayerResonance = {
          cardId: curCenter.baseId,
          tags: [...(curCenter.tags || [])],
          cluster: curCenter.cluster || "",
          until: Date.now() + 1000 * 60 * 15,
        };
      }
    }
    state.dilationLevel = nextLevel;
    state.autoZoom = null;
    state.zoomTargetTile = null;
    state.zoomLockUntil = Date.now() + 420;
    if (nextLevel === -2) {
      state.cam.x = state.target.x = 0;
      state.cam.y = state.target.y = 0;
    } else if (oldLevel === -2 && nextLevel === -1) {
      state.cam.x = state.target.x = 0;
      state.cam.y = state.target.y = 0;
    } else {
      state.cam.x = state.target.x = fx * ratio;
      state.cam.y = state.target.y = fy * ratio;
    }
    state.vel.x = state.vel.y = 0;
    state.zoom = state.targetZoom = 1.0;
    renderGrid(null, { animateLabyrinth: true, leporello: delta > 0 ? "unfold" : "fold" });
    if (surfacedSubCard) {
      const landed = state.currentTiles.find(
        (x) =>
          x.baseId === surfacedSubCard.baseId ||
          (state.sublayerDuel && x.islandKey === state.sublayerDuel.key)
      );
      if (landed) {
        state.target.x = landed.wx;
        state.target.y = landed.wy;
        state.snappySnapUntil = Date.now() + 260;
      }
    } else if (leavingStackTop && leavingStackTop.baseId) {
      // Zooming back IN from ¼× Stapel unfolds the table directly centered on the active top stack card!
      const landed = state.currentTiles.find(
        (x) =>
          x.baseId === leavingStackTop.baseId ||
          (Array.isArray(x.islandCards) && x.islandCards.some((ic) => ic.baseId === leavingStackTop.baseId))
      );
      if (landed) {
        state.cam.x = state.target.x = landed.wx;
        state.cam.y = state.target.y = landed.wy;
        state.snappySnapUntil = Date.now() + 260;
      }
    } else if (oldLevel === -1 && nextLevel === 0 && focusedBefore && focusedBefore.baseId) {
      const landed = state.currentTiles.find(
        (x) =>
          x.baseId === focusedBefore.baseId ||
          (Array.isArray(x.islandCards) && x.islandCards.some((ic) => ic.baseId === focusedBefore.baseId))
      );
      if (landed) {
        state.target.x = landed.wx;
        state.target.y = landed.wy;
        state.snappySnapUntil = Date.now() + 240;
      }
    }
    updateHudNow();
    if (delta > 0 && nextLevel > 0 && targetTile) {
      const targetBase = DATA.cards.find((c) => c.id === targetTile.baseId) || targetTile;
      hydrateArchiveDepthForCard(targetBase);
      hydrateWebDepthForCard(targetBase);
      // If zooming into a user's quote/remix BSP card, also live-hydrate its referenced origin article!
      if (targetBase.layout && targetBase.layout.root) {
        for (const lf of bspCollectLeaves(targetBase.layout.root)) {
          if (lf.originBaseId) {
            const orig = DATA.cards.find((c) => c.id === lf.originBaseId);
            if (orig) {
              hydrateArchiveDepthForCard(orig);
              hydrateWebDepthForCard(orig);
            }
          }
        }
      }
      if (targetBase.forkedFrom && targetBase.forkedFrom.baseId) {
        const orig = DATA.cards.find((c) => c.id === targetBase.forkedFrom.baseId);
        if (orig) {
          hydrateArchiveDepthForCard(orig);
          hydrateWebDepthForCard(orig);
        }
      }
    }
    toast(
      surfacedSubCard
        ? `Duell (1/2): „${shortLabel(surfacedSubCard.title, 22)}“ oben — Swipe wechselt zur Einstiegskarte`
        : nextLevel === -2
        ? "Kompakter Stapel (¼×) — deine Karten griffbereit"
        : nextLevel === -1
        ? "Insel-Ansicht (½×) — deine Anker mit zugeklappten Grüppchen"
        : nextLevel === 0
        ? "Offener Tisch (1×)"
        : focLabel
        ? `${nextStride}× aufgeklappt um „${focLabel}“`
        : `Zwischenräume aufgeklappt (${nextStride}×)`
    );
    return true;
  }

  function animateDiveInto(tile) {
    if (state.floorZ === 0 && state.dilationLevel < 2) {
      stepDilationZoom(1, tile || null);
      return;
    }
    if (state.unfoldedCard) {
      state.unfoldedCard = null;
      hideSelectionPopover();
    }
    const candidate = tile && !tile.isClearing && !tile.isAnchorTile && !tile.isToothGap ? tile : null;
    const targetTile = candidate || nearestDiveableTile(state.cam.x, state.cam.y);
    if (!targetTile) return;
    state.zoomTargetTile = targetTile;
    state.target.x = targetTile.wx;
    state.target.y = targetTile.wy;
    state.vel.x = state.vel.y = 0;
    state.autoZoom = { dir: "in", tile: targetTile };
    state.targetZoom = ZOOM_IN_THRESHOLD + 0.12;
  }

  function animateZoomOut() {
    if (state.unfoldedCard) {
      closeUnfoldedCard(true);
      return;
    }
    if (state.floorZ === 0 && state.dilationLevel > -2) {
      stepDilationZoom(-1);
      return;
    }
    if (state.floorZ >= 1) return;
    state.autoZoom = { dir: "out", tile: null };
    state.targetZoom = ZOOM_OUT_THRESHOLD - 0.08;
  }

  // ==================== OPTICAL ZOOM AROUND ANY FOCAL SCREEN POINT ====================
  const viewport = $("#grid-viewport");
  const plane = $("#grid-plane");
  let zoomSpringTimer = null;

  function scheduleZoomSpringBack() {
    clearTimeout(zoomSpringTimer);
    zoomSpringTimer = setTimeout(() => {
      if (activePointers.size < 2 && !state.autoZoom) {
        state.targetZoom = 1.0;
        state.zoomTargetTile = null;
      }
    }, 360);
  }

  function applyOpticalZoomFactor(factor, clientX, clientY, autoSpring = true) {
    if (Date.now() < state.zoomLockUntil) return;
    const rect = viewport.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const vw = rect.width;
    const vh = rect.height;

    const oldZ = state.targetZoom;
    const minZ = state.floorZ >= 1 ? 0.88 : 0.42;
    const newZ = clamp(oldZ * factor, minZ, 1.72);
    if (Math.abs(newZ - oldZ) < 0.0005) return;

    const wx = state.target.x + (sx - vw * 0.5) / oldZ;
    const wy = state.target.y + (sy - vh * 0.5) / oldZ;
    state.target.x = wx - (sx - vw * 0.5) / newZ;
    state.target.y = wy - (sy - vh * 0.5) / newZ;
    state.targetZoom = newZ;
    state.vel.x = state.vel.y = 0;

    if (newZ > 1.03) {
      state.zoomTargetTile = nearestDiveableTile(wx, wy);
    }

    if (autoSpring) scheduleZoomSpringBack();
  }

  // ==================== BOARD UNDO / REDO STACK (CTRL+Z / CTRL+SHIFT+Z) ====================
  function captureBoardSnapshot(label) {
    const sp = activeSpace();
    return {
      label,
      spaceId: sp.id,
      placements: JSON.parse(JSON.stringify(state.placementsBySpace[sp.id] || {})),
      openedGaps: JSON.parse(JSON.stringify(state.openedGapsBySpace[sp.id] || [])),
      spatialTags: JSON.parse(JSON.stringify(state.spatialTagsByCard || {})),
      pins: JSON.parse(JSON.stringify(state.pinsBySpace[sp.id] || [])),
      socialRadiusPct: activeSocialRadiusPct(sp),
    };
  }
  function pushBoardUndo(label) {
    state.undoStack.push(captureBoardSnapshot(label));
    if (state.undoStack.length > 40) state.undoStack.shift();
    state.redoStack = [];
  }
  function applyBoardSnapshot(snap) {
    if (!snap) return;
    const sp = state.spaces.find((s) => s.id === snap.spaceId) || activeSpace();
    state.activeSpaceId = sp.id;
    state.placementsBySpace[sp.id] = JSON.parse(JSON.stringify(snap.placements || {}));
    state.openedGapsBySpace[sp.id] = JSON.parse(JSON.stringify(snap.openedGaps || []));
    state.spatialTagsByCard = JSON.parse(JSON.stringify(snap.spatialTags || {}));
    state.pinsBySpace[sp.id] = JSON.parse(JSON.stringify(snap.pins || []));
    sp.socialRadiusPct = snap.socialRadiusPct;
    sp.socialRadius = snap.socialRadiusPct;
    persistSpatialTags();
    ENG.saveSpacePlacements({ spaceId: sp.id, positions: state.placementsBySpace[sp.id], updatedAt: Date.now() });
    renderPinRail();
    if (state.ramMixerOpen) renderRamMixerPopover();
    renderGrid(null, { animateLabyrinth: true });
  }
  function performBoardUndo() {
    if (!state.undoStack.length) {
      toast("Nichts zum Rückgängigmachen");
      return;
    }
    const prev = state.undoStack.pop();
    state.redoStack.push(captureBoardSnapshot(prev.label));
    applyBoardSnapshot(prev);
    toast(`Rückgängig: ${prev.label}`);
  }
  function performBoardRedo() {
    if (!state.redoStack.length) {
      toast("Nichts zum Wiederherstellen");
      return;
    }
    const next = state.redoStack.pop();
    state.undoStack.push(captureBoardSnapshot(next.label));
    applyBoardSnapshot(next);
    toast(`Wiederhergestellt: ${next.label}`);
  }

  // ==================== MAGNETIC CARD-TO-CARD SNAP & DIRECTIONAL FLICK NAVIGATION ====================
  function snapCameraToNearestCard() {
    if (!state.snapEnabled || state.unfoldedCard || state.inlineForgeOpen || state.labyrinthDrag || !state.currentTiles.length) {
      state.pendingSnap = false;
      return null;
    }
    const nearest = nearestTileToWorld(state.target.x, state.target.y);
    if (!nearest) return null;
    state.target.x = nearest.wx;
    state.target.y = nearest.wy;
    state.vel.x = 0;
    state.vel.y = 0;
    state.pendingSnap = false;
    return nearest;
  }

  function tilesAreConnected(a, b) {
    if (!a || !b || a.baseId === b.baseId) return false;
    if (a.replyTo && a.replyTo.baseId === b.baseId) return true;
    if (b.replyTo && b.replyTo.baseId === a.baseId) return true;
    if (a.forkedFrom && a.forkedFrom.baseId === b.baseId) return true;
    if (b.forkedFrom && b.forkedFrom.baseId === a.baseId) return true;
    if (Array.isArray(a.provenance) && a.provenance.some((p) => p && p.originBaseId === b.baseId)) return true;
    if (Array.isArray(b.provenance) && b.provenance.some((p) => p && p.originBaseId === a.baseId)) return true;
    if (a.cluster && b.cluster && String(a.cluster).toLowerCase() === String(b.cluster).toLowerCase()) return true;
    return false;
  }

  function stepCameraInDirection(dirX, dirY, originX = null, originY = null) {
    if (!state.currentTiles.length) return null;
    if (state.kiosk.active && !state.kiosk.paused) pauseKiosk(true);
    const len = Math.hypot(dirX, dirY);
    if (len < 0.001) return null;
    const ux = dirX / len;
    const uy = dirY / len;
    const refX = typeof originX === "number" ? originX : state.target.x;
    const refY = typeof originY === "number" ? originY : state.target.y;
    const cur = nearestTileToWorld(refX, refY) || state.currentTiles[0];
    const cw = cellW();
    const ch = cellH();
    const cx = cur ? cur.wx : refX;
    const cy = cur ? cur.wy : refY;

    // Priority 1 (v35): Ride visible dashed thread/link lines!
    // If a dashed trail/reference line leaves the current card inside your swipe cone, ride it straight to that connected post (even across multiple grid cells)!
    let threadNext = null;
    let bestThreadScore = Infinity;
    if (cur && Array.isArray(state.visibleThreadEdges) && state.visibleThreadEdges.length) {
      for (const edge of state.visibleThreadEdges) {
        const target =
          edge.a && edge.a.uid === cur.uid
            ? edge.b
            : edge.b && edge.b.uid === cur.uid
            ? edge.a
            : null;
        if (!target || target.uid === cur.uid) continue;
        const dx = target.wx - cx;
        const dy = target.wy - cy;
        const dist = Math.hypot(dx, dy);
        if (dist < 24) continue;
        const along = dx * ux + dy * uy;
        if (along <= 24) continue;
        const cosAngle = along / dist;
        if (cosAngle < 0.50) continue; // Within ±60° of the dashed line direction
        const kindBias = edge.kind === "link" ? -28 : 0;
        const tScore = (1 - cosAngle) * 1000 + dist * 0.04 + kindBias;
        if (tScore < bestThreadScore) {
          bestThreadScore = tScore;
          threadNext = target;
        }
      }
    }
    if (threadNext) {
      state.target.x = threadNext.wx;
      state.target.y = threadNext.wy;
      state.vel.x = 0;
      state.vel.y = 0;
      state.pendingSnap = false;
      state.snappySnapUntil = Date.now() + 260;
      updateHudNow();
      toast(`Spur → „${shortLabel(threadNext.title || threadNext.cluster || "Karte", 26)}“`);
      return threadNext;
    }

    // Priority 2: Tinder-snappy 2D vector snap to nearest grid neighbor along the swipe ray!
    let next = null;
    let bestScore = Infinity;
    for (const t of state.currentTiles) {
      if (cur && t.uid === cur.uid) continue;
      const dx = t.wx - cx;
      const dy = t.wy - cy;
      const dist = Math.hypot(dx, dy);
      if (dist < 24) continue;
      const along = dx * ux + dy * uy;
      if (along <= Math.min(cw, ch) * 0.25) continue;
      const perp = Math.abs(dx * uy - dy * ux);
      const cosAngle = along / dist;
      if (cosAngle < 0.52) continue; // Stay tightly inside directional swipe cone!
      const connBonus = cur && tilesAreConnected(cur, t) ? 0.72 : 1.0;
      const sc = (along + perp * 1.55) * connBonus;
      if (sc < bestScore) {
        bestScore = sc;
        next = t;
      }
    }
    if (!next) {
      // Seamless 4-direction Torus Horizon Wrap on the main 2D table (0..+2 dilation):
      // Swiping past right (Vertiefung) wraps calmly into a counter-perspective on the left (Gegenblick),
      // and top (Aktuell) <-> bottom (Archiv) wraps seamlessly in a continuous Torus loop!
      if (state.floorZ === 0 && state.dilationLevel >= 0 && state.currentTiles.length >= 3) {
        let wrapTile = null;
        let bestWrap = Infinity;
        for (const t of state.currentTiles) {
          if (t.isToothGap || t.isClearing) continue;
          if (cur && t.uid === cur.uid) continue;
          const dx = t.wx - cx;
          const dy = t.wy - cy;
          const along = dx * ux + dy * uy; // Most negative = farthest on the opposite edge!
          const perp = Math.abs(dx * uy - dy * ux);
          if (along >= -Math.min(cw, ch) * 0.45) continue;
          const wScore = along + perp * 1.15;
          if (wScore < bestWrap) {
            bestWrap = wScore;
            wrapTile = t;
          }
        }
        if (wrapTile) {
          state.target.x = wrapTile.wx;
          state.target.y = wrapTile.wy;
          state.vel.x = 0;
          state.vel.y = 0;
          state.pendingSnap = false;
          state.snappySnapUntil = Date.now() + 280;
          const horizMsg =
            Math.abs(ux) >= Math.abs(uy)
              ? ux > 0
                ? "Horizont → Gegenblick (andere Perspektive)"
                : "Horizont → Vertiefung"
              : uy > 0
              ? "Horizont → Aktuell & Praxis"
              : "Horizont → Archiv & Grundsatz";
          toast(horizMsg);
          updateHudNow();
          return wrapTile;
        }
      }
      if (cur) {
        state.target.x = cur.wx;
        state.target.y = cur.wy;
      }
      state.vel.x = 0;
      state.vel.y = 0;
      state.pendingSnap = false;
      state.snappySnapUntil = Date.now() + 240;
      return cur;
    }
    state.target.x = next.wx;
    state.target.y = next.wy;
    state.vel.x = 0;
    state.vel.y = 0;
    state.pendingSnap = false;
    state.snappySnapUntil = Date.now() + 260;
    updateHudNow();
    return next;
  }

  // ==================== 60FPS CAMERA + OPTICAL ZOOM LOOP ====================
  const activePointers = new Map();
  let isPanning = false;
  let downX = 0;
  let downY = 0;
  let lastX = 0;
  let lastY = 0;
  let panStartAt = 0;
  let moved = false;
  let panCapturedPointerId = null;
  let holdLiftTimer = null;
  let holdLiftCandidate = null;
  let downIslandInfo = null;
  let pinchPrevDist = 0;
  let pinchPrevMid = null;
  let wheelPanSnapTimer = null;

  function cancelHoldLift() {
    if (holdLiftTimer) {
      clearTimeout(holdLiftTimer);
      holdLiftTimer = null;
    }
    if (holdLiftCandidate && holdLiftCandidate.tileEl) {
      holdLiftCandidate.tileEl.classList.remove("is-lift-arming");
    }
    holdLiftCandidate = null;
  }

  function startCardSlideDrag(pointerId, tileEl, tileObj, clientX, clientY) {
    try { window.getSelection()?.removeAllRanges(); } catch {}
    tileEl.classList.remove("is-lift-arming");
    moved = true;
    const w = screenToWorld(clientX, clientY);
    state.labyrinthDrag = {
      pointerId,
      baseId: tileObj.baseId,
      originGx: tileObj.gx,
      originGy: tileObj.gy,
      startWx: w.wx,
      startWy: w.wy,
      axis: null,
      ux: 0,
      uy: 0,
      steps: 0,
      blocked: false,
      obsKind: null,
      el: tileEl,
    };
    isPanning = false;
    activePointers.delete(pointerId);
    viewport.classList.remove("is-panning");
    tileEl.classList.add("is-labyrinth-dragging", "is-rail-leader");
    try { viewport.setPointerCapture(pointerId); } catch {}
    updateLabyrinthGhost(w.wx, w.wy);
  }

  function tick() {
    if (!isPanning && activePointers.size === 0) {
      const speed = Math.hypot(state.vel.x, state.vel.y);
      if (speed > 0.55) {
        state.target.x += state.vel.x;
        state.target.y += state.vel.y;
        state.vel.x *= 0.86;
        state.vel.y *= 0.86;
      } else {
        state.vel.x = 0;
        state.vel.y = 0;
        if (state.pendingSnap) snapCameraToNearestCard();
      }
    }

    const prevX = state.cam.x;
    const prevY = state.cam.y;
    const prevZ = state.zoom;
    const lerpSpeed = Date.now() < state.snappySnapUntil ? 0.42 : state.autoZoom ? 0.25 : 0.26;
    state.cam.x += (state.target.x - state.cam.x) * lerpSpeed;
    state.cam.y += (state.target.y - state.cam.y) * lerpSpeed;
    state.zoom += (state.targetZoom - state.zoom) * (state.autoZoom ? 0.26 : 0.28);

    if (Date.now() >= state.zoomLockUntil && !state.inPlaceFocusZoom) {
      if (state.zoom >= ZOOM_IN_THRESHOLD) {
        const diveTile = (state.autoZoom && state.autoZoom.tile) || state.zoomTargetTile || nearestDiveableTile(state.cam.x, state.cam.y);
        if (state.floorZ === 0 && state.dilationLevel < 2) {
          stepDilationZoom(1, diveTile);
        } else {
          enterClusterForTile(diveTile);
        }
      } else if (state.zoom <= ZOOM_OUT_THRESHOLD && state.floorZ < 1) {
        if (state.floorZ === 0 && state.dilationLevel > -2) {
          stepDilationZoom(-1);
        } else if (state.floorZ < 0) {
          exitFloorUp();
        }
      }
    }

    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    const z = state.zoom;
    const tx = vw * 0.5 - state.cam.x * z;
    const ty = vh * 0.5 - state.cam.y * z;
    plane.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${z.toFixed(4)})`;

    const dotStep = Math.max(14, 28 * z);
    viewport.style.backgroundSize = `${dotStep.toFixed(1)}px ${dotStep.toFixed(1)}px`;
    viewport.style.backgroundPosition = `${(tx % dotStep).toFixed(1)}px ${(ty % dotStep).toFixed(1)}px`;

    if (Math.hypot(state.cam.x - prevX, state.cam.y - prevY) > 0.7 || Math.abs(state.zoom - prevZ) > 0.005) {
      updateHudNow();
      updateZoomPortalHud();
    }
    requestAnimationFrame(tick);
  }

  // ==================== POINTER EVENTS: CARD SLIDE-PUSH + SNAPPY CARD SWIPE + 2-FINGER PINCH ====================
  function screenToWorld(clientX, clientY) {
    const rect = viewport.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      wx: state.cam.x + (sx - rect.width * 0.5) / state.zoom,
      wy: state.cam.y + (sy - rect.height * 0.5) / state.zoom,
    };
  }

  function clearPushPreviewStyles() {
    $$("#grid-tiles .tile").forEach((el) => {
      el.classList.remove("is-push-target", "is-pin-locked-hit", "is-push-shifted", "is-rail-sliding", "is-rail-leader");
      el.style.removeProperty("--push-dx");
      el.style.removeProperty("--push-dy");
    });
  }

  function updateLabyrinthGhost(wx, wy) {
    const ld = state.labyrinthDrag;
    if (!ld) return;
    const cw = cellW();
    const ch = cellH();
    const rawDx = wx - ld.startWx;
    const rawDy = wy - ld.startWy;
    const dist = Math.hypot(rawDx, rawDy);
    const ghost = $("#labyrinth-ghost");

    clearPushPreviewStyles();
    if (ld.el) ld.el.classList.add("is-rail-leader");

    // Check if dragging a feed card directly onto an In-Place BSP cell -> live embed target!
    $$("#grid-tiles .ip-pane.is-embed-target").forEach((el) => el.classList.remove("is-embed-target"));
    ld.embedTarget = null;
    if (typeof ld.clientX === "number" && typeof ld.clientY === "number") {
      const hitPane = findBspPaneAtPoint(ld.clientX, ld.clientY, ld.baseId);
      if (hitPane) {
        hitPane.el.classList.add("is-embed-target");
        ld.embedTarget = { cardId: hitPane.cardId, paneId: hitPane.paneId };
        if (ld.el) {
          ld.el.classList.add("is-rail-sliding");
          ld.el.style.setProperty("--push-dx", `${(wx - ld.startWx).toFixed(1)}px`);
          ld.el.style.setProperty("--push-dy", `${(wy - ld.startWy).toFixed(1)}px`);
        }
        ghost.style.left = `${wx}px`;
        ghost.style.top = `${wy - 34}px`;
        ghost.style.transform = "translate(-50%,-50%)";
        ghost.classList.remove("hidden", "is-blocked");
        ghost.classList.add("is-push");
        ghost.textContent = "↳ In diese Zelle einbetten";
        return;
      }
    }

    // Unlock axis near origin so user can seamlessly choose row (X) vs column (Y)
    if (dist < 10) {
      ld.axis = null;
      ld.ux = 0;
      ld.uy = 0;
      ld.steps = 0;
      ld.blocked = false;
      ld.obsKind = null;
      ghost.classList.add("hidden");
      return;
    }
    if (!ld.axis) {
      ld.axis = Math.abs(rawDx) >= Math.abs(rawDy) ? "x" : "y";
    }

    const rawDelta = ld.axis === "x" ? rawDx : rawDy;
    const sp = activeSpace();
    const sim = computeRailSlide(sp, ld.originGx, ld.originGy, ld.axis, rawDelta, ld.baseId);
    ld.ux = sim.ux;
    ld.uy = sim.uy;
    ld.steps = sim.commitSteps;
    ld.blocked = sim.blocked;
    ld.obsKind = sim.obsKind;

    // Move EVERY card in the contiguous pushed train 1:1 with the pointer (zero floating ghost card!)
    let pushedNeighbors = 0;
    for (const item of sim.visualItems) {
      if (!item.moving && !item.isLeader) continue;
      const el = $(`#grid-tiles .tile[data-base-id="${CSS.escape(item.baseId)}"]`);
      if (!el) continue;
      el.classList.add("is-rail-sliding");
      if (!item.isLeader && item.moving) {
        el.classList.add("is-push-shifted");
        pushedNeighbors++;
      }
      el.style.setProperty("--push-dx", `${item.deltaPxX.toFixed(1)}px`);
      el.style.setProperty("--push-dy", `${item.deltaPxY.toFixed(1)}px`);
    }

    if (sim.blocked) {
      const hitEl =
        sim.obsKind === "clearing"
          ? $("#grid-tiles .tile.is-clearing-tile")
          : sim.obsBaseId && $(`#grid-tiles .tile[data-base-id="${CSS.escape(sim.obsBaseId)}"]`);
      if (hitEl) hitEl.classList.add("is-pin-locked-hit");
    }

    // Show a calm slot marker at the origin space opening behind the sliding row/column
    ghost.style.left = `${ld.originGx * cw}px`;
    ghost.style.top = `${ld.originGy * ch}px`;
    ghost.style.transform = "translate(-50%,-50%)";
    ghost.classList.remove("hidden", "is-push", "is-blocked");

    if (sim.blocked && sim.commitSteps === 0) {
      ghost.classList.add("is-blocked");
      ghost.textContent = sim.obsKind === "clearing" ? "Mitte fest" : "Gepinnt fest";
    } else if (sim.commitSteps >= 1) {
      ghost.classList.add("is-push");
      const arrow = sim.ux > 0 ? "→" : sim.ux < 0 ? "←" : sim.uy > 0 ? "↓" : "↑";
      const trainLen = pushedNeighbors + 1;
      ghost.textContent = trainLen > 1 ? `${arrow} Reihe (${trainLen}) · +${sim.commitSteps}` : `${arrow} +${sim.commitSteps} · Platz frei`;
    } else {
      ghost.textContent = ld.axis === "x" ? "← Reihe schieben →" : "↑ Spalte schieben ↓";
    }
  }

  viewport.addEventListener("pointerdown", (e) => {
    cancelHoldLift();
    // 1. In-Place BSP Seam Drag (stepped harmonic denominators 1/8..7/8 right on the 2D table!)
    const ipSeam = e.target.closest("[data-ip-seam]");
    if (ipSeam && e.button === 0) {
      e.preventDefault();
      e.stopPropagation();
      startInPlaceSeamDrag(e, ipSeam);
      return;
    }
    // 2. In-Place Whole-Box Free Workspace Move (drag any 1×1..4×4 tiled box freely where there's space!)
    const ipMove = e.target.closest("[data-ip-move-card]");
    if (ipMove && e.button === 0) {
      e.preventDefault();
      e.stopPropagation();
      startInPlaceBoxMove(e, ipMove.dataset.ipMoveCard);
      return;
    }
    // 3. In-Place BSP Pane Swap Drag (rearrange panes inside the box!)
    const ipSwap = e.target.closest("[data-ip-swap-pane]");
    if (ipSwap && e.button === 0) {
      e.preventDefault();
      e.stopPropagation();
      startInPlacePaneSwap(e, ipSwap.dataset.ipCard, ipSwap.dataset.ipSwapPane);
      return;
    }

    const grip = e.target.closest("[data-drag-tile]");
    if (grip && state.floorZ === 0 && !state.placingCard) {
      if (grip.classList.contains("is-locked")) {
        toast("Gepinnte Karte bleibt fest (erst lösen zum Schieben)");
        return;
      }
      const tileEl = grip.closest(".tile");
      const baseId = grip.dataset.dragTile;
      const tileObj = state.currentTiles.find((t) => t.baseId === baseId);
      if (tileEl && tileObj) {
        e.preventDefault();
        startCardSlideDrag(e.pointerId, tileEl, tileObj, e.clientX, e.clientY);
        return;
      }
    }

    if (e.target.closest("button, input, textarea, select, label, a, .inline-forge-body, .tg-composer, .tile.is-unfolded, .tile.is-inline-forging, .tile.is-in-place-edit")) {
      moved = false;
      return;
    }
    if (state.kiosk.active && !state.kiosk.paused) pauseKiosk(true);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    state.autoZoom = null;

    if (activePointers.size === 1) {
      isPanning = true;
      moved = false;
      panCapturedPointerId = null;
      downX = lastX = e.clientX;
      downY = lastY = e.clientY;
      panStartAt = performance.now();
      const islEl = e.target.closest("#grid-tiles .tile.is-island-stack[data-island-key]");
      downIslandInfo = islEl
        ? {
            key: islEl.dataset.islandKey,
            idx: Number(islEl.dataset.islandIdx || 0),
            len: Number(islEl.dataset.islandLen || 0),
          }
        : null;
      state.vel.x = state.vel.y = 0;
      state.pendingSnap = false;

      // Tactile Hold-to-Lift: holding still (~280ms, 12px tolerance) on any unpinned card lifts it smoothly to slide into rows!
      if (state.floorZ === 0 && !state.placingCard && !state.unfoldedCard && !state.inlineForgeOpen) {
        const tileEl = e.target.closest("#grid-tiles .tile:not(.is-clearing-tile):not(.is-tooth-gap)");
        if (tileEl && tileEl.dataset.baseId) {
          const tileObj = state.currentTiles.find((t) => t.baseId === tileEl.dataset.baseId);
          const pinned = tileObj && isTilePinned(tileObj);
          if (tileObj && !pinned) {
            const pId = e.pointerId;
            tileEl.classList.add("is-lift-arming");
            holdLiftCandidate = { pointerId: pId, tileEl, tileObj, x: e.clientX, y: e.clientY };
            holdLiftTimer = setTimeout(() => {
              if (!moved && isPanning && holdLiftCandidate && holdLiftCandidate.pointerId === pId && activePointers.size === 1) {
                const c = holdLiftCandidate;
                holdLiftTimer = null;
                holdLiftCandidate = null;
                moved = true;
                startCardSlideDrag(c.pointerId, c.tileEl, c.tileObj, c.x, c.y);
              }
            }, 220);
          }
        }
      }
    } else if (activePointers.size === 2) {
      cancelHoldLift();
      isPanning = false;
      moved = true;
      try { viewport.setPointerCapture(e.pointerId); } catch {}
      const pts = Array.from(activePointers.values());
      pinchPrevDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchPrevMid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
      clearTimeout(zoomSpringTimer);
    }
  });

  viewport.addEventListener("pointermove", (e) => {
    if (state.inPlaceSeamDrag && e.pointerId === state.inPlaceSeamDrag.pointerId) {
      moveInPlaceSeamDrag(e);
      return;
    }
    if (state.inPlaceBoxDrag && e.pointerId === state.inPlaceBoxDrag.pointerId) {
      moveInPlaceBoxDrag(e);
      return;
    }
    if (state.inPlaceSwapDrag && e.pointerId === state.inPlaceSwapDrag.pointerId) {
      moveInPlacePaneSwap(e);
      return;
    }
    if (state.labyrinthDrag && e.pointerId === state.labyrinthDrag.pointerId) {
      state.labyrinthDrag.clientX = e.clientX;
      state.labyrinthDrag.clientY = e.clientY;
      const w = screenToWorld(e.clientX, e.clientY);
      updateLabyrinthGhost(w.wx, w.wy);
      return;
    }

    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2) {
      cancelHoldLift();
      const pts = Array.from(activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const mid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
      if (pinchPrevDist > 12 && dist > 12) {
        if (pinchPrevMid) {
          state.target.x -= (mid.x - pinchPrevMid.x) / state.targetZoom;
          state.target.y -= (mid.y - pinchPrevMid.y) / state.targetZoom;
        }
        applyOpticalZoomFactor(dist / pinchPrevDist, mid.x, mid.y, false);
      }
      pinchPrevDist = dist;
      pinchPrevMid = mid;
      return;
    }

    if (!isPanning) return;
    if (!moved) {
      const moveThresh = holdLiftCandidate ? 12 : 6;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) <= moveThresh) return;
      cancelHoldLift();
      moved = true;
      try { window.getSelection()?.removeAllRanges(); } catch {}
      viewport.classList.add("is-panning");
      if (panCapturedPointerId === null) {
        panCapturedPointerId = e.pointerId;
        try { viewport.setPointerCapture(e.pointerId); } catch {}
      }
      lastX = e.clientX;
      lastY = e.clientY;
      return;
    }
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    state.target.x -= dx / state.zoom;
    state.target.y -= dy / state.zoom;
    state.vel.x = (-dx / state.zoom) * 0.45;
    state.vel.y = (-dy / state.zoom) * 0.45;
    lastX = e.clientX;
    lastY = e.clientY;
  });

  const endPointer = (e) => {
    cancelHoldLift();
    if (state.inPlaceSeamDrag && e.pointerId === state.inPlaceSeamDrag.pointerId) {
      endInPlaceSeamDrag(e);
      return;
    }
    if (state.inPlaceBoxDrag && e.pointerId === state.inPlaceBoxDrag.pointerId) {
      endInPlaceBoxDrag(e);
      return;
    }
    if (state.inPlaceSwapDrag && e.pointerId === state.inPlaceSwapDrag.pointerId) {
      endInPlacePaneSwap(e);
      return;
    }
    if (state.labyrinthDrag && e.pointerId === state.labyrinthDrag.pointerId) {
      const ld = state.labyrinthDrag;
      state.labyrinthDrag = null;
      state.suppressClickUntil = Date.now() + 180;
      setTimeout(() => { moved = false; }, 0);
      try { viewport.releasePointerCapture(e.pointerId); } catch {}
      $("#labyrinth-ghost").classList.add("hidden");
      $$("#grid-tiles .ip-pane.is-embed-target").forEach((el) => el.classList.remove("is-embed-target"));
      if (ld.embedTarget) {
        embedFeedCardIntoBspPane(ld.embedTarget.cardId, ld.embedTarget.paneId, ld.baseId);
        renderGrid(null, { animateLabyrinth: true });
        return;
      }
      if (ld.steps >= 1) {
        pushBoardUndo("Reihe geschoben");
        const res = applyRailSlideMove(activeSpace(), ld.baseId, ld.originGx, ld.originGy, ld.ux, ld.uy, ld.steps);
        if (!res.ok) state.undoStack.pop();
        // Render FIRST so FLIP captures the exact live-slid pixel positions and glides smoothly into the snapped grid detent!
        renderGrid(null, { animateLabyrinth: true });
        if (res.ok) {
          const ps = res.pushedCount ? ` · ${res.pushedCount + 1} Karten mitgeschoben` : "";
          const tg = res.sharpenedTags && res.sharpenedTags.length ? ` · geschärft: ${res.sharpenedTags.map((x) => `#${x}`).join(" ")}` : "";
          toast(`Reihe geschoben${ps}${tg}`);
        }
      } else {
        // Spring smoothly back to original slot
        renderGrid(null, { animateLabyrinth: true });
        if (ld.blocked) {
          toast(ld.obsKind === "clearing" ? "Mitte bleibt fest — schiebe entlang einer freien Reihe" : "Gepinnte Karte blockiert diese Reihe");
        }
      }
      return;
    }

    const wasMovedPan = isPanning && moved && activePointers.size === 1;
    const totalDx = e.clientX - downX;
    const totalDy = e.clientY - downY;
    const elapsed = performance.now() - panStartAt;

    activePointers.delete(e.pointerId);
    if (panCapturedPointerId === e.pointerId) {
      panCapturedPointerId = null;
      try { viewport.releasePointerCapture(e.pointerId); } catch {}
    } else {
      try { if (viewport.hasPointerCapture && viewport.hasPointerCapture(e.pointerId)) viewport.releasePointerCapture(e.pointerId); } catch {}
    }
    if (activePointers.size < 2) {
      pinchPrevDist = 0;
      pinchPrevMid = null;
      if (Math.abs(state.targetZoom - 1.0) > 0.01 && !state.autoZoom && !state.inPlaceFocusZoom) {
        scheduleZoomSpringBack();
      }
    }
    if (activePointers.size === 0) {
      isPanning = false;
      viewport.classList.remove("is-panning");
      if (moved) {
        state.suppressClickUntil = Math.max(state.suppressClickUntil || 0, Date.now() + 140);
        setTimeout(() => { moved = false; }, 0);
      } else if (state.editingTileId && !e.target.closest(".tile.is-in-place-edit") && !e.target.closest("#shelf-popover") && !e.target.closest("button")) {
        exitInPlaceEdit();
      }
      const capturedIsland = downIslandInfo;
      downIslandInfo = null;
      if (wasMovedPan && !state.unfoldedCard && !state.inlineForgeOpen && !state.inPlaceFocusZoom) {
        const dist = Math.hypot(totalDx, totalDy);
        const speed = dist / Math.max(16, elapsed); // px/ms
        const isSnappyFlick = (speed >= 0.36 && dist >= 22) || (dist >= 46 && dist < cellW() * 0.85);
        if (isSnappyFlick) {
          const origCamX = state.target.x + totalDx / state.zoom;
          const origCamY = state.target.y + totalDy / state.zoom;
          if (state.dilationLevel === -2 && state.stackSpread === "deck" && Math.abs(totalDx) >= Math.abs(totalDy)) {
            // Tinder-fast swipe right/left in ¼× Stapel flips straight to next/prev card & marks outgoing seen!
            const stackTiles = state.currentTiles.filter((t) => t.isStackCard);
            const n = stackTiles.length;
            if (n > 1) {
              const curCard = stackTiles.find((t) => t.stackIdx === state.stackIndex);
              if (curCard) recordVisit(curCard);
              state.stackIndex = (state.stackIndex + (totalDx < 0 ? 1 : -1) + n) % n;
              state.target.x = 0;
              state.target.y = 0;
              state.vel.x = 0;
              state.vel.y = 0;
              renderGrid(null, { animateLabyrinth: true });
            }
          } else if (capturedIsland && capturedIsland.len >= 2 && Math.abs(totalDx) >= Math.abs(totalDy) * 1.12) {
            // Direct Carousel-Flick on any Island-Stack (Ground-News 1×, ½× Grüppchen, or 1/2 Sub-Layer Duel):
            // Swipes cleanly through the island cards; once past the first/last sheet, seamlessly breaks out to neighbor!
            const res = stepIslandStack(capturedIsland.key, totalDx < 0 ? 1 : -1, false);
            if ((!res || res.wrappedOut) && state.snapEnabled) {
              stepCameraInDirection(-totalDx / dist, -totalDy / dist, origCamX, origCamY);
            }
          } else if (state.snapEnabled) {
            stepCameraInDirection(-totalDx / dist, -totalDy / dist, origCamX, origCamY);
          }
        } else if (state.snapEnabled) {
          // Tiny nudge (< 22px) returns cleanly; long multi-card drag glides and snaps onto nearest card!
          state.pendingSnap = true;
        }
      }
    } else if (activePointers.size === 1) {
      const rem = Array.from(activePointers.values())[0];
      lastX = rem.x;
      lastY = rem.y;
      isPanning = true;
    }
  };
  viewport.addEventListener("pointerup", endPointer);
  viewport.addEventListener("pointercancel", endPointer);
  viewport.addEventListener("dragstart", (e) => {
    if (!state.inlineForgeOpen) e.preventDefault();
  });

  // ==================== WHEEL & TRACKPAD PINCH: INFINITE ZOOM-IN AT CURSOR ====================
  viewport.addEventListener(
    "wheel",
    (e) => {
      if (e.target.closest(".inline-forge-body, .tg-composer, .tile.is-unfolded, .tile.is-inline-forging")) return;
      if (state.kiosk.active && !state.kiosk.paused) pauseKiosk(true);
      e.preventDefault();
      state.autoZoom = null;

      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaX) > 4 && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.2) {
        state.target.x += (e.deltaX * 1.05) / state.zoom;
        state.target.y += (e.deltaY * 1.05) / state.zoom;
        clearTimeout(wheelPanSnapTimer);
        wheelPanSnapTimer = setTimeout(() => {
          if (!isPanning && activePointers.size === 0) snapCameraToNearestCard();
        }, 160);
        return;
      }

      const dy = clamp(e.deltaY, -140, 140);
      const sensitivity = e.ctrlKey || e.metaKey ? 0.0052 : 0.0028;
      const factor = Math.exp(-dy * sensitivity);
      applyOpticalZoomFactor(factor, e.clientX, e.clientY, true);
    },
    { passive: false }
  );

  plane.addEventListener("dblclick", (e) => {
    if (e.target.closest("button, input, textarea, select, label, a, .inline-forge-body, .tg-composer, .tile.is-unfolded, .tile.is-inline-forging")) {
      moved = false;
      return;
    }
    const cardEl = e.target.closest(".tile");
    if (!cardEl) return;
    const tile = state.currentTiles.find((t) => t.uid === cardEl.dataset.uid);
    if (!tile || tile.isClearing) return;
    if (tile.isAnchorTile) animateZoomOut();
    else animateDiveInto(tile);
  });

  // ==================== FEED TUNER, PRESETS & DELTA COMPARATOR DRAWER ====================
  function renderRecipeDrawer() {
    const sp = activeSpace();
    const allExtracts = listAllExtracts();
    const exCntEl = $("#rd-extract-count");
    if (exCntEl) {
      exCntEl.textContent = String(allExtracts.length);
      exCntEl.classList.toggle("hidden", allExtracts.length === 0);
    }

    // 2-Tab state: Tuning vs. Extrakte & Δ
    $$("#rd-view-tabs .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.rdTab === state.drawerTab));
    const paneTuning = $("#rd-pane-tuning");
    const paneExtracts = $("#rd-pane-extracts");
    if (paneTuning) paneTuning.classList.toggle("hidden", state.drawerTab !== "tuning");
    if (paneExtracts) paneExtracts.classList.toggle("hidden", state.drawerTab !== "extracts");

    // 1-Click Preset Bar (Basis + User-Poured Presets!)
    const baseCfg = getBaselineConfig("baseline");
    const presetsEl = $("#rd-presets-bar");
    if (presetsEl) {
      const basePill = `
        <span class="preset-chip is-base ${state.activePresetId === "__baseline__" ? "is-active" : ""}" style="--pc:${esc(baseCfg.color || "#368470")}">
          <button type="button" class="preset-chip-btn" data-apply-preset="__baseline__" title="Deine gespeicherte Basis-Config (${esc(baseCfg.name)}) direkt anwenden">
            <span class="preset-chip-dot"></span><span>${esc(state.feedBaseline ? "Meine Basis" : "Standard-Basis")}</span>
          </button>
        </span>`;
      const presetPills = (state.feedPresets || [])
        .map(
          (pr) => `
          <span class="preset-chip ${state.activePresetId === pr.id ? "is-active" : ""}" style="--pc:${esc(pr.color || "#368470")}">
            <button type="button" class="preset-chip-btn" data-apply-preset="${esc(pr.id)}" title="Preset „${esc(pr.name)}“ mit 1 Klick aktivieren">
              <span class="preset-chip-dot"></span><span>${esc(shortLabel(pr.name, 22))}</span>
            </button>
            <button type="button" class="preset-chip-mini" data-preset-tab="${esc(pr.id)}" title="Dieses Preset als eigenen Feed-Tab oben anheften">+Tab</button>
            <button type="button" class="preset-chip-mini is-del" data-del-preset="${esc(pr.id)}" title="Preset löschen">×</button>
          </span>`
        )
        .join("");
      presetsEl.innerHTML =
        basePill +
        (presetPills ||
          `<span class="muted sm" style="font-size:11px;">Noch keine Presets — vergleiche unter <strong>Extrakte &amp; Δ</strong> und gieße einzelne Werte als Preset.</span>`);
    }

    $("#rd-name").value = sp.name;
    $("#rd-color").value = sp.color;
    $("#rd-color-wrap").style.background = sp.color;
    const dl = normalizeDisplayLens(state.displayLens);
    const lensChipsEl = $("#rd-lens-chips");
    if (lensChipsEl) {
      const origChip = `
        <span class="preset-chip is-base ${!dl.active ? "is-active" : ""}" style="--pc:var(--accent)">
          <button type="button" class="preset-chip-btn" data-apply-dlens="__original__">
            <span class="preset-chip-dot"></span><span>Original</span>
          </button>
        </span>`;
      const customLiveChip =
        dl.active && !dl.activeSavedId
          ? `<span class="preset-chip is-active" style="--pc:${esc(dl.accent)}">
              <button type="button" class="preset-chip-btn" data-apply-dlens="__live__">
                <span class="preset-chip-dot" style="background:${esc(dl.accent)};box-shadow:inset 0 0 0 1px ${esc(dl.text)}"></span><span>Aktiv (ungespeichert)</span>
              </button>
            </span>`
          : "";
      const savedChips = (state.savedDisplayLenses || [])
        .map(
          (sl) => `
          <span class="preset-chip ${dl.active && dl.activeSavedId === sl.id ? "is-active" : ""}" style="--pc:${esc(sl.accent || "#368470")}">
            <button type="button" class="preset-chip-btn" data-apply-dlens="${esc(sl.id)}" title="Ausgabe-Linse „${esc(sl.name)}“ aktivieren (gilt auch als Grundlage neuer Forge-Notizen)">
              <span class="preset-chip-dot" style="background:${esc(sl.accent)};box-shadow:inset 0 0 0 1.5px ${esc(sl.bg)}"></span><span>${esc(shortLabel(sl.name, 20))}</span>
            </button>
            <button type="button" class="preset-chip-mini is-del" data-del-dlens="${esc(sl.id)}" title="Linse löschen">×</button>
          </span>`
        )
        .join("");
      lensChipsEl.innerHTML = origChip + customLiveChip + savedChips;
    }
    const wbEl = $("#rd-dlens-workbench");
    const wbBtn = $("#btn-rd-dlens-edit");
    if (wbEl) wbEl.classList.toggle("hidden", !state.displayLensWorkbenchOpen);
    if (wbBtn) wbBtn.textContent = state.displayLensWorkbenchOpen ? "Anpassen ▾" : "Anpassen ▸";
    if ($("#dl-bg")) $("#dl-bg").value = dl.bg;
    if ($("#dl-surface")) $("#dl-surface").value = dl.surface;
    if ($("#dl-text")) $("#dl-text").value = dl.text;
    if ($("#dl-accent")) $("#dl-accent").value = dl.accent;
    $$("#dl-media-switch .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.dlMedia === dl.media));
    $$("#dl-font-switch .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.dlFont === dl.font));
    $$("#dl-fx-switch .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.dlFx === dl.fx));
    $$("#rd-override-toggles [data-ro]").forEach((cb) => {
      cb.checked = dl[cb.dataset.ro] !== false;
    });
    const rs = sp.roomStyle || { bg: "", pattern: "none" };
    $("#rd-room-bg").value = /^#[0-9a-f]{6}$/i.test(rs.bg || "") ? rs.bg : "#f1ede2";
    $("#rd-room-bg-wrap").style.background = rs.bg || "var(--bg)";
    $$("#rd-room-pat-switch .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.roomPat === (rs.pattern || "none")));
    $$("#rd-room-imgfit-switch .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.roomFit === (rs.bgImageFit || "cover")));
    $("#btn-rd-room-img-clear").classList.toggle("hidden", !rs.bgImageBlobCid);
    $$("#rd-mode-switch .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === sp.mode));
    $("#rd-mode-hint").textContent =
      sp.mode === "fixed"
        ? "Alle mit diesem Link sehen exakt dasselbe Grid & dieselbe Mitte (ideal für Freunde & Fan-Spaces)."
        : "Dein Feed lernt lokal durch Pins & Klicks weiter — deine Basis bleibt unberührt.";
    $("#rd-freshness").value = String(sp.freshness);
    $("#rd-fresh-val").textContent = `${Math.round(sp.freshness * 100)} %`;
    const subVal = Number(sp.substancePref ?? 0);
    $("#rd-substance").value = String(subVal);
    $("#rd-sub-val").textContent = fmtSubstancePref(subVal);

    const ff = normalizeFormatFilter(sp.formatFilter);
    $("#rd-formats").innerHTML = FORMAT_DEFS.map((f) => {
      const isInc = ff.include.includes(f.id);
      const isExc = ff.exclude.includes(f.id);
      return `
        <span class="rd-fmt-pill ${isInc ? "is-inc" : isExc ? "is-exc" : ""}">
          <button type="button" class="rd-fmt-main" data-rd-fmt-inc="${esc(f.id)}" title="Format ein-/abwählen (kombiniert mehrere)">${esc(f.label)}</button>
          <button type="button" class="rd-fmt-ban" data-rd-fmt-exc="${esc(f.id)}" title="${esc(f.label)} gezielt ausblenden">−</button>
        </span>`;
    }).join("");

    $("#rd-sources").innerHTML = Object.values(DATA.pools)
      .map(
        (p) => `
      <button type="button" class="tpill ${sp.sources.includes(p.id) ? "active" : ""}" data-rd-pool="${esc(p.id)}">
        <span class="tdot" style="--c:${esc(p.color)}"></span><span>${esc(p.label)}</span>
      </button>`
      )
      .join("");

    $("#rd-tag-groups").innerHTML = (sp.tagGroups || [])
      .map((g, gi) => {
        const rows = Object.entries(g.tags || {})
          .map(
            ([tg, w]) => {
              const tc = tagColor(tg);
              return `
          <div class="tag-slider-row">
            <label class="tag-color-dot" style="background:${esc(tc)}" title="Farbe für #${esc(tg)} im Farbzirkel">
              <input type="color" value="${esc(tc)}" data-tag-color="${esc(tg)}" />
            </label>
            <span class="ts-name">#${esc(tg)}</span>
            <input type="range" min="-1.5" max="1.5" step="0.05" value="${w}" data-tg-gi="${gi}" data-tg-key="${esc(tg)}" />
            <span class="ts-val ${w >= 0 ? "pos" : "neg"}" id="tsval-${gi}-${esc(tg)}">${fmtW(w)}</span>
            <button type="button" class="ts-del" data-del-tag="${esc(tg)}" data-del-gi="${gi}">×</button>
          </div>`;
            }
          )
          .join("");
        return `
        <div class="tag-group-box">
          <div class="tg-head">
            <span>${esc(g.name)}</span>
            ${sp.tagGroups.length > 1 ? `<button type="button" class="ts-del" data-del-group="${gi}">×</button>` : ""}
          </div>
          ${rows || `<div class="muted sm">Keine #hashtags in dieser Gruppe</div>`}
        </div>`;
      })
      .join("");

    $("#rd-new-tag-group").innerHTML = sp.tagGroups.map((g, gi) => `<option value="${gi}">${esc(g.name)}</option>`).join("");
    const used = new Set(sp.tagGroups.flatMap((g) => Object.keys(g.tags || {})));
    $("#known-tags-list").innerHTML = allKnownTags.map((t) => `<option value="#${esc(t)}"></option>`).join("");
    $("#rd-quick-tags").innerHTML = allKnownTags
      .filter((t) => !used.has(t))
      .slice(0, 8)
      .map((t) => `<button type="button" class="qtag-btn" data-quick-tag="${esc(t)}">+ #${esc(t)}</button>`)
      .join("");

    // Cultural Curators in this Space
    const curEntries = Object.entries(sp.curators || {});
    $("#rd-curators").innerHTML = curEntries.length
      ? curEntries
          .map(
            ([ck, cw]) => `
          <span class="curator-chip">
            <span>@${esc(ck)} ${fmtW(cw)}</span>
            <button type="button" class="ts-del" data-del-curator="${esc(ck)}" title="Curator entfernen">×</button>
          </span>`
          )
          .join("")
      : `<span class="muted sm">Noch keine Curators — öffne eine Karte &amp; klicke <strong>Curator folgen</strong>.</span>`;

    // Delta Comparator Box (when an Extract / Album is selected!)
    const deltaBox = $("#rd-delta-box");
    const cmpEx = state.deltaCompare.extractId ? findExtractById(state.deltaCompare.extractId) : null;
    if (deltaBox) {
      if (!cmpEx) {
        deltaBox.classList.add("hidden");
        deltaBox.innerHTML = "";
      } else {
        deltaBox.classList.remove("hidden");
        const cmpBase = getBaselineConfig(state.deltaCompare.baseMode);
        const deltas = computeFeedDelta(cmpBase, cmpEx);
        const selCount = deltas.filter((d) => state.deltaCompare.selectedKeys.has(d.key)).length;
        const rowsHtml = deltas.length
          ? deltas
              .map((d) => {
                const checked = state.deltaCompare.selectedKeys.has(d.key);
                return `
                <label class="delta-row ${checked ? "" : "is-unchecked"}">
                  <input type="checkbox" data-delta-key="${esc(d.key)}" ${checked ? "checked" : ""} />
                  <span class="delta-row-main">
                    <span class="delta-row-lbl">${esc(d.label)}</span>
                    <span class="delta-row-vals">${esc(d.valsText)}</span>
                  </span>
                  <span class="delta-badge ${d.badgeCls}">${esc(d.badgeText)}</span>
                </label>`;
              })
              .join("")
          : `<div class="muted sm" style="padding:4px 2px;">Identisch zu <strong>${esc(cmpBase.name)}</strong> — keine Unterschiede in den Gewichten.</div>`;

        deltaBox.innerHTML = `
          <div class="delta-head">
            <div style="min-width:0;">
              <div class="delta-title">Δ Vergleich: ${esc(shortLabel(cmpEx.name, 30))}</div>
              <div class="delta-sub">Gegen ${esc(cmpBase.name)} · ${deltas.length} Unterschied${deltas.length === 1 ? "" : "e"} (${selCount} gewählt)</div>
            </div>
            <button type="button" class="ts-del" id="btn-delta-close" title="Vergleich schließen">×</button>
          </div>
          <div class="delta-controls">
            <div class="seg-switch" id="delta-base-switch" role="group">
              <button type="button" class="seg-btn ${state.deltaCompare.baseMode === "baseline" ? "active" : ""}" data-delta-base="baseline">Meine Basis</button>
              <button type="button" class="seg-btn ${state.deltaCompare.baseMode === "active" ? "active" : ""}" data-delta-base="active">Aktiver Feed</button>
            </div>
            <div class="delta-quick-btns">
              <button type="button" class="cm-fmt-btn" data-delta-sel="all">Alle</button>
              <button type="button" class="cm-fmt-btn" data-delta-sel="pos">Nur +</button>
              <button type="button" class="cm-fmt-btn" data-delta-sel="none">Keine</button>
            </div>
          </div>
          <div class="delta-rows">${rowsHtml}</div>
          <div class="delta-pour-box">
            <div class="delta-pour-row">
              <input type="text" id="delta-preset-name" value="${esc(state.deltaCompare.presetName || "")}" placeholder="Name für neues Preset…" />
            </div>
            <div class="delta-pour-acts">
              <button type="button" class="btn primary sm" id="btn-delta-pour" ${selCount === 0 && deltas.length > 0 ? "disabled" : ""}>In neues Preset gießen (${selCount})</button>
              <button type="button" class="btn sm" id="btn-delta-apply" ${selCount === 0 && deltas.length > 0 ? "disabled" : ""}>Direkt anwenden</button>
            </div>
          </div>`;
      }
    }

    // Unified Extracts & Auto-Saved Albums list!
    $("#rd-snapshots").innerHTML = allExtracts.length
      ? allExtracts
          .map((sn) => {
            const topTags = Object.entries(sn.tags || {})
              .filter(([, w]) => w > 0.15)
              .sort((a, b) => b[1] - a[1])
              .slice(0, 4)
              .map(([k, w]) => `#${k} ${fmtW(w)}`)
              .join(" · ");
            const isAlbum = sn.kind === "album";
            const isComparing = state.deltaCompare.extractId === sn.id;
            return `
            <div class="snap-row ${isComparing ? "is-comparing" : ""}" style="--sc:${esc(sn.color || "#368470")}">
              <div class="snap-head">
                <span class="extract-kind-badge ${isAlbum ? "is-album" : ""}">${isAlbum ? "Album" : "Extrakt"}</span>
                <span class="snap-title" style="flex:1;">${esc(sn.name)}</span>
                ${!isAlbum ? `<button type="button" class="ts-del" data-del-snap="${esc(sn.id)}" title="Extrakt löschen">×</button>` : ""}
              </div>
              <div class="snap-meta">${esc(sn.originTrail || "")}${topTags ? ` · ${esc(topTags)}` : ""}</div>
              <div class="snap-acts">
                <button type="button" class="cm-fmt-btn ${isComparing ? "is-active" : ""}" data-compare-snap="${esc(sn.id)}" title="Alle Gewichte gegen deine Basis vergleichen &amp; einzelne Werte als Preset gießen">Δ Vergleichen</button>
                <button type="button" class="cm-fmt-btn" data-blend-snap="${esc(sn.id)}:0.25" title="25 % sanft in den aktiven Feed einmischen">+25 %</button>
                <button type="button" class="cm-fmt-btn" data-blend-snap="${esc(sn.id)}:0.5" title="50 % in den aktiven Feed einmischen">+50 %</button>
                <button type="button" class="cm-fmt-btn" data-spawn-snap="${esc(sn.id)}" title="Als eigenständigen Feed-Tab oben öffnen">Als Tab</button>
              </div>
            </div>`;
          })
          .join("")
      : `<div class="cd-empty">Noch keine Extrakte oder Alben — klicke auf beliebigen Karten auf <strong>Merken</strong> (speichert die Feed-Gewichte automatisch mit) oder oben auf <strong>+ Extrahieren</strong>.</div>`;

    $("#btn-delete-space").disabled = state.spaces.length <= 1;
  }

  function setDrawerOpen(open) {
    state.drawerOpen = open;
    if (open) closeAllSideDrawers("recipe");
    $("#recipe-drawer").classList.toggle("hidden", !open);
    if (open) renderRecipeDrawer();
  }

  async function shareActiveRecipe() {
    const sp = activeSpace();
    const hash = `#recipe=${encodeRecipe(sp)}`;
    const url = `${location.origin}${location.pathname}${hash}`;
    history.replaceState(null, "", hash);
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
        copied = true;
      }
    } catch {}
    if (!copied) {
      try {
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.style.cssText = "position:fixed;opacity:0";
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand("copy");
        ta.remove();
      } catch {}
    }
    toast(copied ? `Rezept-Link für „${sp.name}“ kopiert!` : `Rezept-URL in Adresszeile gesetzt (#recipe=…)`);
  }

  // ==================== EVENT WIRING ====================
  $("#space-pills").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-select-space]");
    if (!btn) return;
    selectSpaceById(btn.dataset.selectSpace);
  });

  $("#btn-spaces-overview")?.addEventListener("click", () => setSpacesDrawerOpen(!state.spacesDrawerOpen));
  $("#btn-sp-close")?.addEventListener("click", () => setSpacesDrawerOpen(false));
  $("#sp-search-inp")?.addEventListener("input", () => renderSpacesOverview());
  $("#sp-quick-create-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const nameInp = $("#sp-new-name-inp");
    const name = String((nameInp && nameInp.value) || "").trim().slice(0, 42);
    if (!name) return;
    const isCol = ($("#sp-new-kind") && $("#sp-new-kind").value) === "collection";
    const palette = ["#368470", "#3d6b7d", "#8e5ea2", "#b4783c", "#4e5d8c", "#c85a44"];
    const sp = {
      id: `sp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name,
      color: palette[state.spaces.length % palette.length],
      mode: isCol ? "fixed" : "adaptive",
      socialRadius: 67,
      freshness: 0.5,
      substancePref: 0,
      sources: isCol ? [] : ["archive", "werkstatt"],
      tagGroups: [{ name: "Fokus", tags: {} }],
      curatedCardIds: [],
      collectionOnly: isCol,
      pinnedHome: false,
      lastUsedAt: Date.now(),
    };
    state.spaces.push(sp);
    persistSpacesLocal();
    nameInp.value = "";
    selectSpaceById(sp.id);
    toast(isCol ? `Sammlung „${name}“ angelegt — lege Karten per „+ Raum“ hinein!` : `Live-Feed „${name}“ angelegt!`);
  });

  $("#sp-overview-body")?.addEventListener("click", (e) => {
    const openBtn = e.target.closest("[data-sp-open]");
    if (openBtn) {
      selectSpaceById(openBtn.dataset.spOpen);
      setSpacesDrawerOpen(false);
      return;
    }
    const pinBtn = e.target.closest("[data-sp-pin-home]");
    if (pinBtn) {
      const sp = state.spaces.find((s) => s.id === pinBtn.dataset.spPinHome);
      if (!sp) return;
      sp.pinnedHome = !sp.pinnedHome;
      persistSpacesLocal();
      renderSpacePills();
      renderSpacesOverview();
      toast(sp.pinnedHome ? `„${sp.name}“ in der Home-Leiste angepinnt` : `„${sp.name}“ aus Home-Leiste gelöst (bleibt unter Räume)`);
      return;
    }
    const kindBtn = e.target.closest("[data-sp-toggle-kind]");
    if (kindBtn) {
      const sp = state.spaces.find((s) => s.id === kindBtn.dataset.spToggleKind);
      if (!sp) return;
      sp.collectionOnly = !sp.collectionOnly;
      if (!sp.collectionOnly && (!sp.sources || !sp.sources.length)) sp.sources = ["archive", "werkstatt"];
      persistSpacesLocal();
      renderSpacePills();
      renderSpacesOverview();
      if (sp.id === state.activeSpaceId) renderGrid();
      toast(sp.collectionOnly ? `„${sp.name}“ zeigt jetzt nur handverlesene Sammlungs-Karten` : `„${sp.name}“ läuft wieder als Live-Feed`);
      return;
    }
    const shareBtn = e.target.closest("[data-sp-share]");
    if (shareBtn) {
      const sp = state.spaces.find((s) => s.id === shareBtn.dataset.spShare);
      if (sp) shareSpaceRecipe(sp);
      return;
    }
    const blendBtn = e.target.closest("[data-sp-blend]");
    if (blendBtn) {
      const src = state.spaces.find((s) => s.id === blendBtn.dataset.spBlend);
      const dst = activeSpace();
      if (!src || !dst || src.id === dst.id) return;
      // Dry/Wet merge (+35% tags + curated cards) into the active Home Space!
      dst.curatedCardIds = Array.from(new Set([...(src.curatedCardIds || []), ...(dst.curatedCardIds || [])]));
      const srcTw = flattenedTags(src);
      dst.tagGroups = dst.tagGroups && dst.tagGroups.length ? dst.tagGroups : [{ name: "Fokus", tags: {} }];
      for (const [k, w] of Object.entries(srcTw)) {
        dst.tagGroups[0].tags[k] = round2(clamp(Number(dst.tagGroups[0].tags[k] || 0) + Number(w) * 0.35, -1.5, 1.5));
      }
      dst.sources = Array.from(new Set([...(dst.sources || []), ...(src.sources || [])]));
      src.pinnedHome = false;
      persistSpacesLocal();
      renderSpacePills();
      renderSpacesOverview();
      renderGrid();
      toast(`„${src.name}“ (+35 % & Karten) in „${dst.name}“ eingemischt!`);
      return;
    }
    const delBtn = e.target.closest("[data-sp-del]");
    if (delBtn && state.spaces.length > 1) {
      const id = delBtn.dataset.spDel;
      state.spaces = state.spaces.filter((s) => s.id !== id);
      if (state.activeSpaceId === id) state.activeSpaceId = state.spaces[0].id;
      persistSpacesLocal();
      renderSpacePills();
      renderSpacesOverview();
      renderGrid();
    }
  });

  $("#btn-csp-close")?.addEventListener("click", closeCardSpacePopover);
  $("#csp-list")?.addEventListener("click", (e) => {
    const row = e.target.closest("[data-csp-toggle]");
    if (!row || !state.cardSpacePickerUid) return;
    const tile = state.currentTiles.find((t) => t.uid === state.cardSpacePickerUid);
    const sp = state.spaces.find((s) => s.id === row.dataset.cspToggle);
    if (!tile || !sp) return;
    const base = DATA.cards.find((c) => c.id === tile.baseId) || tile;
    const absorb = !!($("#csp-absorb-tags") && $("#csp-absorb-tags").checked);
    const added = toggleCardInSpace(base, sp, absorb);
    renderSpacePills();
    if (state.spacesDrawerOpen) renderSpacesOverview();
    renderGrid();
    openCardSpacePopover(state.cardSpacePickerUid, null);
    toast(added ? `In „${sp.name}“ abgelegt${absorb && !sp.collectionOnly ? " (+ Themen)" : ""}` : `Aus „${sp.name}“ entfernt`);
  });
  $("#csp-new-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const inp = $("#csp-new-name");
    const name = String((inp && inp.value) || "").trim().slice(0, 42);
    if (!name || !state.cardSpacePickerUid) return;
    const tile = state.currentTiles.find((t) => t.uid === state.cardSpacePickerUid);
    if (!tile) return;
    const base = DATA.cards.find((c) => c.id === tile.baseId) || tile;
    const palette = ["#368470", "#3d6b7d", "#8e5ea2", "#b4783c", "#4e5d8c", "#c85a44"];
    const sp = {
      id: `sp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name,
      color: base.color || palette[state.spaces.length % palette.length],
      mode: "fixed",
      socialRadius: 67,
      freshness: 0.5,
      substancePref: 0,
      sources: [],
      tagGroups: [{ name: "Fokus", tags: {} }],
      curatedCardIds: [base.id],
      collectionOnly: true,
      pinnedHome: false,
      lastUsedAt: Date.now(),
    };
    state.spaces.push(sp);
    persistSpacesLocal();
    inp.value = "";
    closeCardSpacePopover();
    renderSpacePills();
    renderGrid();
    toast(`Neue Sammlung „${name}“ mit dieser Karte angelegt (unter Räume jederzeit teilbar)!`);
  });

  $("#btn-origin-back").addEventListener("click", () => {
    if (!state.originReturn) return;
    const retId = state.originReturn.spaceId;
    state.originReturn = null;
    updateOriginBanner();
    state.activeSpaceId = retId;
    state.floorZ = 0;
    state.diveStack = [];
    state.target.x = state.cam.x = 0;
    state.target.y = state.cam.y = 0;
    state.zoom = state.targetZoom = 1.0;
    renderGrid("up");
    toast(`Zurück in „${activeSpace().name}“`);
  });

  $("#btn-origin-save").addEventListener("click", () => {
    const card = state.originReturn && state.originReturn.topicCard;
    if (!card) return;
    const tagsObj = {};
    (card.tags || []).slice(0, 4).forEach((t, i) => { tagsObj[t] = i === 0 ? 1.2 : 0.85; });
    const newSp = {
      id: `sp-${Date.now().toString(36)}`,
      name: `Entdeckt: ${shortLabel(card.cluster || card.title, 22)}`,
      color: card.color || "#3d6b7d",
      mode: "adaptive",
      freshness: 0.6,
      sources: [card.pool && DATA.pools[card.pool] ? card.pool : "werkstatt"],
      tagGroups: [{ name: "Entdeckter Kern", tags: tagsObj }],
    };
    state.spaces.push(newSp);
    state.activeSpaceId = newSp.id;
    state.originReturn = null;
    updateOriginBanner();
    state.floorZ = 0;
    state.diveStack = [];
    state.cam.x = state.target.x = 0;
    state.cam.y = state.target.y = 0;
    renderGrid();
    toast(`Neuer Space „${newSp.name}“ gespeichert!`);
  });

  $("#dive-breadcrumbs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-crumb-depth]");
    if (!btn) return;
    jumpToBreadcrumbDepth(Number(btn.dataset.crumbDepth));
  });

  if ($("#btn-collage-drawer")) $("#btn-collage-drawer").addEventListener("click", () => openInBoardForge(false));
  if ($("#btn-cd-close")) $("#btn-cd-close").addEventListener("click", () => setCollageDrawerOpen(false));
  if ($("#btn-cd-clear")) $("#btn-cd-clear").addEventListener("click", () => {
    state.collageTray = [];
    updateCollageBadge();
    renderGrid();
  });
  if ($("#cd-vis-switch")) $("#cd-vis-switch").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-vis]");
    if (!btn) return;
    state.collageVisibility = btn.dataset.vis;
  });
  if ($("#cd-snippets")) $("#cd-snippets").addEventListener("click", () => {});
  if ($("#cd-snippets")) $("#cd-snippets").addEventListener("input", () => {});
  if ($("#btn-cd-publish")) $("#btn-cd-publish").addEventListener("click", publishCollagePost);

  $("#btn-edit-active").addEventListener("click", () => setSourcesDrawerOpen(!state.sourcesDrawerOpen));
  $("#btn-rd-close").addEventListener("click", () => setDrawerOpen(false));
  $("#btn-share-active")?.addEventListener("click", shareActiveRecipe);
  $("#btn-share-recipe").addEventListener("click", shareActiveRecipe);
  $("#btn-export-space-bundle")?.addEventListener("click", () => exportSpaceBundleJson(activeSpace()));
  $("#sp-import-bundle-file")?.addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) importSpaceBundleJson(f);
    e.target.value = "";
  });

  $("#btn-new-space")?.addEventListener("click", () => {
    const sp = {
      id: `sp-${Date.now().toString(36)}`,
      name: "Mein Mix",
      color: "#5c54a4",
      mode: "fixed",
      freshness: 0.7,
      sources: ["fanclub", "werkstatt"],
      tagGroups: [
        { name: "Zentrum (+)", tags: { blackpink: 1.2, audio: 0.8 } },
        { name: "Raus (−)", tags: { drama: -1.5, hype: -1.4 } },
      ],
    };
    state.spaces.push(sp);
    state.activeSpaceId = sp.id;
    state.floorZ = 0;
    state.diveStack = [];
    state.target.x = state.cam.x = 0;
    state.target.y = state.cam.y = 0;
    renderGrid();
    setDrawerOpen(true);
    $("#rd-name").focus();
    $("#rd-name").select();
  });

  $("#btn-import-recipe")?.addEventListener("click", () => {
    const raw = prompt("Geteilten Feed-Rezept-Link (#recipe=...) einfügen:");
    if (!raw || !raw.trim()) return;
    try {
      const sp = importRecipeObject(decodeRecipe(raw));
      state.activeSpaceId = sp.id;
      state.floorZ = 0;
      state.diveStack = [];
      state.target.x = state.cam.x = 0;
      state.target.y = state.cam.y = 0;
      renderGrid();
      toast(`Rezept „${sp.name}“ geladen!`);
    } catch (err) {
      toast(`Ungültiges Rezept: ${err.message}`);
    }
  });

  function setSocialRadius(rawVal, recordUndo = false) {
    const sp = activeSpace();
    const num = Number(rawVal);
    const nextPct = clamp(Math.round(num), 0, 100);
    if (activeSocialRadiusPct(sp) === nextPct) return;
    if (recordUndo) pushBoardUndo("Nähe & Radius");
    sp.socialRadiusPct = nextPct;
    sp.socialRadius = nextPct;
    const def = SOCIAL_RADIUS_DEFS[activeSocialRadius(sp)];
    renderGrid(null, { animateLabyrinth: !!recordUndo });
    if (recordUndo) toast(`${def.label} (${nextPct} %)`);
  }
  $("#social-radius-slider")?.addEventListener("pointerdown", () => pushBoardUndo("Sozialer Radius"));
  $("#social-radius-slider")?.addEventListener("input", (e) => setSocialRadius(e.target.value, false));
  $("#social-radius-bar")?.addEventListener("click", (e) => {
    const tk = e.target.closest("[data-sr]");
    if (tk) {
      setSocialRadius(tk.dataset.sr, true);
      return;
    }
    if (!e.target.closest("input")) {
      $("#social-radius-bar")?.classList.toggle("is-expanded");
    }
  });
  document.addEventListener("pointerdown", (e) => {
    const srBar = $("#social-radius-bar");
    if (srBar && srBar.classList.contains("is-expanded") && !e.target.closest("#social-radius-bar")) {
      srBar.classList.remove("is-expanded");
    }
  });

  $("#btn-floor-up").addEventListener("click", () => animateZoomOut());
  $("#btn-floor-down").addEventListener("click", () => animateDiveInto(nearestDiveableTile(state.cam.x, state.cam.y)));
  $("#btn-grid-center").addEventListener("click", () => {
    state.target.x = 0;
    state.target.y = 0;
    state.vel.x = state.vel.y = 0;
  });

  $("#pr-chips")?.addEventListener("click", (e) => {
    const unpin = e.target.closest("[data-unpin-idx]");
    if (unpin) {
      const pins = activePins();
      const removed = pins.splice(Number(unpin.dataset.unpinIdx), 1)[0];
      renderPinRail();
      if (state.ramMixerOpen) renderRamMixerPopover();
      renderGrid();
      if (removed) toast(`Aus RAM gelöst: „${shortLabel(removed.title, 26)}“`);
      return;
    }
    const cyc = e.target.closest("[data-cycle-pin-weight]");
    if (cyc) {
      const pins = activePins();
      const pin = pins[Number(cyc.dataset.cyclePinWeight)];
      if (pin) {
        const cur = Number(pin.mixWeight ?? 1.0);
        pin.mixWeight = cur >= 1.45 ? 0.5 : cur >= 0.95 ? 1.5 : 1.0;
        renderPinRail();
        if (state.ramMixerOpen) renderRamMixerPopover();
        renderGrid();
        toast(`Gewicht für „${shortLabel(pin.title, 20)}“ → ${pin.mixWeight.toFixed(1)}×`);
      }
      return;
    }
    const go = e.target.closest("[data-focus-pin]");
    if (go) focusPinnedCard(activePins()[Number(go.dataset.focusPin)]);
  });
  $("#pr-mode-switch")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-ram-mode]");
    if (!btn) return;
    const sp = activeSpace();
    state.compositeModeBySpace[sp.id] = btn.dataset.ramMode === "intersect" ? "intersect" : "blend";
    renderPinRail();
    if (state.ramMixerOpen) renderRamMixerPopover();
    renderGrid();
    toast(state.compositeModeBySpace[sp.id] === "intersect" ? "RAM-Modus: Schnittmenge (Fokus auf gemeinsame Treffer)" : "RAM-Modus: Moodboard-Mischung");
  });
  $("#btn-ram-mixer")?.addEventListener("click", () => setRamMixerOpen(!state.ramMixerOpen));
  $("#btn-ram-add")?.addEventListener("click", () => setRamMixerOpen(!state.ramMixerOpen));
  $("#btn-rmp-close")?.addEventListener("click", () => setRamMixerOpen(false));
  $("#rmp-body")?.addEventListener("input", (e) => {
    const rng = e.target.closest("[data-rmp-weight]");
    if (!rng) return;
    const idx = Number(rng.dataset.rmpWeight);
    const pins = activePins();
    if (!pins[idx]) return;
    pins[idx].mixWeight = clamp(Number(rng.value || 1), 0.25, 2.0);
    const valSpan = rng.parentElement && rng.parentElement.querySelector("span:last-child");
    if (valSpan) valSpan.textContent = `${pins[idx].mixWeight.toFixed(2)}×`;
    renderPinRail();
    renderGrid();
  });
  $("#rmp-body")?.addEventListener("click", (e) => {
    const unpin = e.target.closest("[data-rmp-unpin]");
    if (unpin) {
      const pins = activePins();
      pins.splice(Number(unpin.dataset.rmpUnpin), 1);
      renderPinRail();
      renderRamMixerPopover();
      renderGrid();
      return;
    }
    const toggleCrafted = e.target.closest("[data-rmp-toggle-crafted]");
    if (toggleCrafted) {
      const rid = toggleCrafted.dataset.rmpToggleCrafted;
      const item = listCraftedVectorCards().find((x) => x.ramId === rid);
      if (item) toggleCraftedVectorInRam(item);
      return;
    }
    const demoGuest = e.target.closest("[data-rmp-demo-guest]");
    if (demoGuest) {
      const who = demoGuest.dataset.rmpDemoGuest;
      const guestCard =
        who === "milo"
          ? {
              ramId: "guest::milo-live",
              baseId: "guest::milo-live",
              title: "Milo: Live-Vocals & Fotografie",
              owner: "Milo",
              color: "#8e5ea2",
              cluster: "Gast: Milo",
              vector: {
                tags: { "live-vocals": 1.15, fotografie: 1.05, audio: 0.85, handwerk: 0.7, drama: -1.5, hype: -1.3 },
                curators: {},
                sources: ["fanclub", "freunde", "offen"],
                substancePref: 0.35,
                precision: CRAFTED_VECTOR_PRECISION,
              },
            }
          : {
              ramId: "guest::lea-synth",
              baseId: "guest::lea-synth",
              title: "Lea: Analog-Synth & 70s Zines",
              owner: "Lea",
              color: "#b45f3c",
              cluster: "Gast: Lea",
              vector: {
                tags: { synth: 1.2, dsp: 0.95, magazin: 1.0, archiv: 0.85, handwerk: 0.8, hype: -1.4 },
                curators: {},
                sources: ["archive", "werkstatt"],
                substancePref: 0.7,
                precision: CRAFTED_VECTOR_PRECISION,
              },
            };
      toggleCraftedVectorInRam(guestCard, { isGuest: true });
      return;
    }
    if (e.target.closest("#btn-rmp-guest-add")) {
      const raw = ($("#rmp-guest-link") && $("#rmp-guest-link").value) || "";
      const nameOverride = ($("#rmp-guest-name") && $("#rmp-guest-name").value.trim()) || "";
      const parsed = decodeCompositeOrRecipeToken(raw);
      if (!parsed) {
        toast("Bitte einen gültigen #composite=… oder #recipe=… Link einfügen");
        return;
      }
      const owner = nameOverride || parsed.owner || "Gast";
      const gid = `guest::${makeCid(raw).slice(0, 12)}`;
      toggleCraftedVectorInRam(
        {
          ramId: gid,
          baseId: gid,
          title: `${owner}: ${parsed.name}`,
          owner,
          color: parsed.color || "#8e5ea2",
          cluster: `Gast: ${owner}`,
          vector: parsed.vector,
        },
        { isGuest: true }
      );
      if ($("#rmp-guest-link")) $("#rmp-guest-link").value = "";
      return;
    }
    if (e.target.closest("#btn-rmp-to-forge")) {
      pinsToCollage();
      return;
    }
    if (e.target.closest("#btn-rmp-share")) {
      const sp = activeSpace();
      const pins = activePins(sp);
      if (!pins.length) return;
      const comp = computeRamComposite(sp);
      const name = pins.map((p) => shortLabel(p.title, 16)).slice(0, 3).join(" × ");
      const hash = encodeCompositeHash(
        name,
        {
          tags: comp.blendedTags,
          curators: comp.blendedCurators,
          sources: comp.blendedSources,
          substancePref: comp.blendedSubstancePref,
        },
        "Du"
      );
      const url = `${window.location.origin}${window.location.pathname}${hash}`;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).catch(() => {});
      }
      toast(`Pin-Mix-Link kopiert (${hash.slice(0, 28)}…) — einfach bei Freunden dazupinnen!`);
      return;
    }
    if (e.target.closest("#btn-rmp-clear")) {
      state.pinsBySpace[activeSpace().id] = [];
      renderPinRail();
      renderRamMixerPopover();
      renderGrid();
      toast("Alle Pins gelöst — Space zurück auf Grundrezept");
    }
  });
  $("#btn-pins-to-collage")?.addEventListener("click", pinsToCollage);
  $("#btn-pins-snapshot")?.addEventListener("click", () => captureRecipeSnapshot(null, null, true));
  $("#btn-rd-snap").addEventListener("click", () => captureRecipeSnapshot(null, null, true));
  $("#btn-rd-set-baseline").addEventListener("click", setActiveSpaceAsBaseline);
  $("#rd-view-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-rd-tab]");
    if (!b) return;
    state.drawerTab = b.dataset.rdTab === "extracts" ? "extracts" : "tuning";
    renderRecipeDrawer();
  });
  $("#rd-presets-bar").addEventListener("click", (e) => {
    const del = e.target.closest("[data-del-preset]");
    if (del) {
      const id = del.dataset.delPreset;
      state.feedPresets = state.feedPresets.filter((p) => p.id !== id);
      if (state.activePresetId === id) state.activePresetId = null;
      persistFeedPresets();
      renderRecipeDrawer();
      toast("Preset gelöscht");
      return;
    }
    const toTab = e.target.closest("[data-preset-tab]");
    if (toTab) {
      const pr = state.feedPresets.find((p) => p.id === toTab.dataset.presetTab);
      if (pr) spawnSpaceFromConfig(pr, pr.name);
      return;
    }
    const apply = e.target.closest("[data-apply-preset]");
    if (apply) {
      const pid = apply.dataset.applyPreset;
      if (pid === "__baseline__") {
        const base = getBaselineConfig("baseline");
        applyConfigToActiveSpace(base, "__baseline__", base.name);
      } else {
        const pr = state.feedPresets.find((p) => p.id === pid);
        if (pr) applyConfigToActiveSpace(pr, pr.id, pr.name);
      }
    }
  });
  $("#rd-delta-box").addEventListener("input", (e) => {
    if (e.target.id === "delta-preset-name") {
      state.deltaCompare.presetName = e.target.value;
    }
  });
  $("#rd-delta-box").addEventListener("change", (e) => {
    const cb = e.target.closest("[data-delta-key]");
    if (!cb) return;
    const k = cb.dataset.deltaKey;
    if (cb.checked) state.deltaCompare.selectedKeys.add(k);
    else state.deltaCompare.selectedKeys.delete(k);
    renderRecipeDrawer();
  });
  $("#rd-delta-box").addEventListener("click", (e) => {
    if (e.target.closest("#btn-delta-close")) {
      state.deltaCompare.extractId = null;
      renderRecipeDrawer();
      return;
    }
    const baseBtn = e.target.closest("[data-delta-base]");
    if (baseBtn) {
      state.deltaCompare.baseMode = baseBtn.dataset.deltaBase === "active" ? "active" : "baseline";
      syncDeltaSelectionDefaults();
      renderRecipeDrawer();
      return;
    }
    const selBtn = e.target.closest("[data-delta-sel]");
    if (selBtn) {
      const mode = selBtn.dataset.deltaSel;
      const ex = findExtractById(state.deltaCompare.extractId);
      if (!ex) return;
      const deltas = computeFeedDelta(getBaselineConfig(state.deltaCompare.baseMode), ex);
      if (mode === "all") state.deltaCompare.selectedKeys = new Set(deltas.map((d) => d.key));
      else if (mode === "pos") state.deltaCompare.selectedKeys = new Set(deltas.filter((d) => d.isPositive).map((d) => d.key));
      else state.deltaCompare.selectedKeys = new Set();
      renderRecipeDrawer();
      return;
    }
    if (e.target.closest("#btn-delta-pour")) {
      pourDeltaIntoPreset(true);
      return;
    }
    if (e.target.closest("#btn-delta-apply")) {
      applyDeltaDirectlyToActiveSpace();
    }
  });
  $("#rd-curators").addEventListener("click", (e) => {
    const del = e.target.closest("[data-del-curator]");
    if (!del) return;
    const sp = activeSpace();
    if (sp.curators) delete sp.curators[del.dataset.delCurator];
    renderRecipeDrawer();
    renderGrid();
  });
  $("#rd-snapshots").addEventListener("click", (e) => {
    const cmp = e.target.closest("[data-compare-snap]");
    if (cmp) {
      openDeltaCompare(cmp.dataset.compareSnap, false);
      return;
    }
    const bl = e.target.closest("[data-blend-snap]");
    if (bl) {
      const [id, alpha] = bl.dataset.blendSnap.split(":");
      blendSnapshotIntoActiveSpace(id, Number(alpha || 0.25));
      return;
    }
    const spBtn = e.target.closest("[data-spawn-snap]");
    if (spBtn) {
      spawnSpaceFromSnapshot(spBtn.dataset.spawnSnap);
      return;
    }
    const rm = e.target.closest("[data-del-snap]");
    if (rm) {
      const id = rm.dataset.delSnap;
      state.recipeSnapshots = state.recipeSnapshots.filter((s) => s.id !== id);
      if (state.deltaCompare.extractId === id) state.deltaCompare.extractId = null;
      persistRecipeSnapshots();
      renderRecipeDrawer();
    }
  });
  $("#btn-pins-clear")?.addEventListener("click", () => {
    state.pinsBySpace[activeSpace().id] = [];
    renderPinRail();
    if (state.ramMixerOpen) renderRamMixerPopover();
    renderGrid();
    toast("Alle Pins gelöst — Space zurück auf Grundrezept");
  });

  viewport.addEventListener("click", (e) => {
    if (state.cardSpacePickerUid && !e.target.closest("#card-space-popover") && !e.target.closest("[data-space-pick-uid]")) {
      closeCardSpacePopover();
    }
    if (moved || Date.now() < (state.suppressClickUntil || 0)) return;
    if (state.unfoldedCard && !e.target.closest(".tile")) {
      closeUnfoldedCard(true);
    } else if (state.inlineForgeOpen && !e.target.closest(".tile")) {
      closeInBoardForge(true);
    }
  });

  plane.addEventListener("click", async (e) => {
    if (moved || Date.now() < (state.suppressClickUntil || 0)) return;
    if (e.target.closest(".tile.is-unfolded") && state.unfoldedCard) {
      await handleReaderClick(e, state.unfoldedCard.card, "board");
      return;
    }
    const gapBtn = e.target.closest("[data-place-gap]");
    if (gapBtn && state.placingCard) {
      const [gx, gy] = gapBtn.dataset.placeGap.split(",").map(Number);
      commitPlacedForgeCardAt(gx, gy);
      return;
    }
    if (state.placingCard) {
      const tileEl = e.target.closest(".tile:not(.is-clearing-tile)");
      if (tileEl) {
        commitPlacedForgeCardAt(Number(tileEl.dataset.gx), Number(tileEl.dataset.gy));
        return;
      }
    }
    const jumpPar = e.target.closest("[data-jump-parent]");
    if (jumpPar) {
      flyToSavedOrTrailItem(jumpPar.dataset.jumpParent, "");
      return;
    }
    const emptySlotAdd = e.target.closest("[data-empty-slot-add]");
    if (emptySlotAdd) {
      const [gxStr, gyStr] = String(emptySlotAdd.dataset.emptySlotAdd || "").split(",");
      const gx = Number(gxStr);
      const gy = Number(gyStr);
      if (Number.isFinite(gx) && Number.isFinite(gy)) {
        spawnInPlaceTiledCard(gx, gy);
      }
      return;
    }
    const islandStepBtn = e.target.closest("[data-island-step]");
    if (islandStepBtn) {
      e.stopPropagation();
      stepIslandStack(islandStepBtn.dataset.islandStep, 1, true);
      return;
    }
    const flipBtn = e.target.closest("[data-flip-card]");
    if (flipBtn) {
      e.stopPropagation();
      flipCardOnTable(flipBtn.dataset.flipCard);
      return;
    }
    const backTagBtn = e.target.closest("[data-back-tag]");
    if (backTagBtn) {
      e.stopPropagation();
      setSpaceTagWeight(activeSpace(), backTagBtn.dataset.backTag, Number(backTagBtn.dataset.backVal || 0));
      return;
    }
    const backSrcBtn = e.target.closest("[data-back-src]");
    if (backSrcBtn) {
      e.stopPropagation();
      setSpaceCuratorWeight(activeSpace(), backSrcBtn.dataset.backSrc, Number(backSrcBtn.dataset.backVal || 0));
      return;
    }
    const backRemixBtn = e.target.closest("[data-back-remix]");
    if (backRemixBtn) {
      e.stopPropagation();
      const orig = DATA.cards.find((c) => c.id === backRemixBtn.dataset.backRemix);
      if (orig) {
        flipCardOnTable(null, false);
        remixCardOntoTable(orig);
      }
      return;
    }
    const backCardBgBtn = e.target.closest("[data-back-card-bg]");
    if (backCardBgBtn) {
      e.stopPropagation();
      const card = DATA.cards.find((c) => c.id === backCardBgBtn.dataset.ipCard);
      if (card) {
        card.cardStyle = {
          ...normalizeCardStyle(card.cardStyle),
          bg: backCardBgBtn.dataset.backCardBg || "",
          ink: backCardBgBtn.dataset.backCardInk || "",
        };
        syncBspCardSummary(card, true);
        renderGrid();
      }
      return;
    }
    if (handleInPlaceGridClick(e)) return;
    const tgOpen = e.target.closest("[data-tg-open]");
    if (tgOpen) {
      state.activeToothGapKey = tgOpen.dataset.tgOpen;
      renderGrid();
      const ta = $("#tg-body-inp");
      if (ta) ta.focus();
      return;
    }
    if (e.target.closest("[data-tg-close]")) {
      state.activeToothGapKey = null;
      renderGrid();
      return;
    }
    const tgVis = e.target.closest("[data-tg-vis]");
    if (tgVis && !tgVis.disabled) {
      state.toothGapVis = tgVis.dataset.tgVis;
      renderGrid();
      return;
    }
    const tgForge = e.target.closest("[data-tg-forge]");
    if (tgForge) {
      const gap = state.currentTiles.find((t) => t.isToothGap && t.gapKey === tgForge.dataset.tgForge);
      if (gap) openPassageReplyInForge(gap.anchorCard, gap.passage, gap.blockIndex);
      return;
    }
    const tgSub = e.target.closest("[data-tg-submit]");
    if (tgSub) {
      const gap = state.currentTiles.find((t) => t.isToothGap && t.gapKey === tgSub.dataset.tgSubmit);
      if (gap) {
        const title = ($("#tg-title-inp") && $("#tg-title-inp").value) || "";
        const text = ($("#tg-body-inp") && $("#tg-body-inp").value) || "";
        createPassageReplyPost({
          anchorCard: gap.anchorCard,
          passage: gap.passage,
          blockIndex: gap.blockIndex,
          title,
          text,
          visibility: state.toothGapVis,
          targetCoord: { gx: gap.gx, gy: gap.gy },
        }).then((created) => {
          if (!created) return;
          state.activeToothGapKey = null;
          renderGrid();
          toast(`Antwort-Post in die Zahnlücke gesetzt (auch unter der Passage sichtbar)!`);
        });
      }
      return;
    }
    const addForgeBtn = e.target.closest("[data-add-to-forge]");
    if (addForgeBtn) {
      const srcCard = DATA.cards.find((c) => c.id === addForgeBtn.dataset.addToForge);
      if (srcCard) {
        addBacklinkToForgeDoc({ card: srcCard, scope: "post", preferredMode: "quote" });
        renderGrid();
        toast(`„${shortLabel(srcCard.title, 28)}“ als Verweis in deine Forge übernommen`);
      }
      return;
    }
    const ifMorph = e.target.closest("[data-if-morph]");
    if (ifMorph) {
      const [biStr, mode] = ifMorph.dataset.ifMorph.split(":");
      const doc = ensureForgeDocs();
      const b = doc.bricks[Number(biStr)];
      if (b) {
        b.displayAs = mode;
        b.type = mode === "photo" ? "linked-photo" : "quote";
        if (mode === "word" && !b.linkLabel) b.linkLabel = shortLabel(b.originPassage || b.text || b.originTitle || "Begriff", 36);
        persistActiveForgeDoc();
        renderGrid();
      }
      return;
    }
    const ifScope = e.target.closest("[data-if-scope]");
    if (ifScope && !ifScope.disabled) {
      const [biStr, sc] = ifScope.dataset.ifScope.split(":");
      const doc = ensureForgeDocs();
      const b = doc.bricks[Number(biStr)];
      if (b) {
        b.linkScope = sc === "post" ? "post" : "passage";
        const cite = (doc.citations || []).find((x) => x.baseId === b.originBaseId);
        if (cite) cite.scope = b.linkScope;
        persistActiveForgeDoc();
        renderGrid();
      }
      return;
    }
    const ifScene = e.target.closest("[data-if-scene]");
    if (ifScene) {
      const [biStr, sc] = ifScene.dataset.ifScene.split(":");
      const doc = ensureForgeDocs();
      const b = doc.bricks[Number(biStr)];
      if (b) {
        b.svgScene = sc;
        persistActiveForgeDoc();
        renderGrid();
      }
      return;
    }
    const ifDelBrick = e.target.closest("[data-if-del-brick]");
    if (ifDelBrick) {
      const bi = Number(ifDelBrick.dataset.ifDelBrick);
      const doc = ensureForgeDocs();
      if (bi >= 0 && bi < (doc.bricks || []).length) {
        doc.bricks.splice(bi, 1);
        persistActiveForgeDoc();
        renderGrid();
      }
      return;
    }
    const ifVis = e.target.closest("[data-if-vis]");
    if (ifVis) {
      const doc = ensureForgeDocs();
      const nextVis = ifVis.dataset.ifVis;
      const provProxy = (doc.citations || []).map((c) => ({ originBaseId: c.baseId, originAuthor: c.author, originVisibility: c.visibility }));
      const guard = ENG.checkPublicAllowed(provProxy, DATA.cards);
      if (nextVis === "public" && !guard.allowed) {
        toast(`Öffentlich gesperrt: enthält privaten Verweis (${guard.blockedBy.join(", ")})`);
        return;
      }
      doc.visibility = nextVis;
      persistActiveForgeDoc();
      renderGrid();
      return;
    }
    const ifAct = e.target.closest("[data-if-act]");
    if (ifAct) {
      const act = ifAct.dataset.ifAct;
      if (act === "toggle-strip-style") {
        const doc = ensureForgeDocs();
        doc.stripStyleForPublic = !doc.stripStyleForPublic;
        persistActiveForgeDoc();
        renderGrid();
        toast(
          doc.stripStyleForPublic
            ? "Public-Stil gestrippt: Öffentlichkeit sieht neutralen Inhalt, dein Design bleibt lokal/E2EE"
            : "Public-Stil aktiv: dein Karten-Design wird mitveröffentlicht"
        );
      } else if (act === "cad") {
        state.inlineForgeCadOpen = !state.inlineForgeCadOpen;
        renderGrid();
      } else if (act === "fullscreen") {
        state.inlineForgeOpen = false;
        renderGrid();
        setGalleryDrawerOpen(true);
      } else if (act === "clear-vec") {
        const doc = ensureForgeDocs();
        delete doc.feedVector;
        persistActiveForgeDoc();
        renderGrid();
        toast("Geerbter 2.2× Mix-Vektor aus diesem Entwurf entfernt");
      } else if (act === "close") {
        closeInBoardForge(true);
      } else if (act === "import-clips") {
        const n = importAllClipsIntoForge(true);
        if (n > 0) toast(`${n} Clips direkt in die offene Forge übernommen!`);
      } else if (act === "export-html") {
        downloadActiveForgeHtml5();
      } else if (act === "add-photo-scene") {
        const doc = ensureForgeDocs();
        doc.bricks ||= [];
        doc.bricks.push({
          type: "linked-photo",
          displayAs: "photo",
          svgScene: "canvas",
          blobCid: null,
          imageUrl: null,
          caption: "",
          originBaseId: null,
          originPassage: "",
          linkScope: "passage",
        });
        persistActiveForgeDoc();
        renderGrid();
        toast("Kunstfoto-Baustein hinzugefügt — wähle unten eine Stelle oder Karte zum Verknüpfen!");
      } else if (act === "place") {
        state.inlineForgeOpen = false;
        state.inlineForgeCadOpen = false;
        publishForgeDocToGrid(true);
      } else if (act === "publish") {
        state.inlineForgeOpen = false;
        state.inlineForgeCadOpen = false;
        publishForgeDocToGrid(false);
      } else if (act === "sync-lens") {
        const doc = ensureForgeDocs();
        doc.style = { ...doc.style, ...forgeStyleFromActiveDisplayLens(activeSpace().color) };
        persistActiveForgeDoc();
        renderGrid();
        toast("Aktiven Ausgabe-Stil als Karten-Grundlage übernommen — jetzt frei weiter schärfen!");
      } else if (act === "clear-bg") {
        const doc = ensureForgeDocs();
        doc.style.bgImageBlobCid = null;
        doc.style.bgImageUrl = "";
        persistActiveForgeDoc();
        renderGrid();
      }
      return;
    }
    const ifPat = e.target.closest("[data-if-pat]");
    if (ifPat) {
      const doc = ensureForgeDocs();
      doc.style.pattern = ifPat.dataset.ifPat;
      persistActiveForgeDoc();
      renderGrid();
      return;
    }
    const ifTm = e.target.closest("[data-if-tmode]");
    if (ifTm) {
      const doc = ensureForgeDocs();
      doc.style.tileMode = ifTm.dataset.ifTmode;
      persistActiveForgeDoc();
      renderGrid();
      return;
    }
    const ifFit = e.target.closest("[data-if-bgfit]");
    if (ifFit) {
      const doc = ensureForgeDocs();
      doc.style.bgImageFit = ifFit.dataset.ifBgfit;
      persistActiveForgeDoc();
      renderGrid();
      return;
    }
    const clearUnpin = e.target.closest("[data-clearing-unpin]");
    if (clearUnpin) {
      const sp = activeSpace();
      const targetId = clearUnpin.dataset.clearingUnpin;
      state.pinsBySpace[sp.id] = activePins(sp).filter((p) => (p.ramId || p.baseId) !== targetId && p.baseId !== targetId);
      renderPinRail();
      if (state.ramMixerOpen) renderRamMixerPopover();
      renderGrid();
      return;
    }
    const clearFly = e.target.closest("[data-clearing-fly]");
    if (clearFly) {
      flyToSavedOrTrailItem(clearFly.dataset.clearingFly, activeSpace().id);
      return;
    }
    const clearForgeDoc = e.target.closest("[data-clearing-open-forge]");
    if (clearForgeDoc) {
      state.activeForgeId = clearForgeDoc.dataset.clearingOpenForge;
      openInBoardForge(true);
      return;
    }
    const clearPinMode = e.target.closest("[data-clearing-pin-mode]");
    if (clearPinMode) {
      state.compositeModeBySpace[activeSpace().id] = clearPinMode.dataset.clearingPinMode === "intersect" ? "intersect" : "blend";
      renderPinRail();
      renderGrid();
      return;
    }
    const clearAct = e.target.closest("[data-clearing-act]");
    if (clearAct) {
      const act = clearAct.dataset.clearingAct;
      if (act === "inline-forge") {
        openInBoardForge(true);
      } else if (act === "dig-seed") {
        digWithAdapters();
      } else if (act === "pins-to-forge") {
        pinsToCollage();
      } else if (act === "clear-pins") {
        state.pinsBySpace[activeSpace().id] = [];
        renderPinRail();
        renderGrid();
        toast("Pins gelöst");
      } else if (act === "sources") setSourcesDrawerOpen(true);
      else if (act === "search") openQuickSearch();
      else if (act === "gallery") setGalleryDrawerOpen(true, "saved");
      else if (act === "archive") setArchiveDrawerOpen(true);
      else if (act === "kiosk") startKiosk("space");
      else if (act === "clear-fmt") {
        activeSpace().formatFilter = { include: [], exclude: [] };
        renderGrid();
        if (state.drawerOpen) renderRecipeDrawer();
        toast("Alle Formate wieder sichtbar");
      } else if (act === "reset-board") {
        pushBoardUndo("Brett zurückgesetzt");
        const sp = activeSpace();
        delete state.placementsBySpace[sp.id];
        delete state.openedGapsBySpace[sp.id];
        ENG.deleteSpacePlacements(sp.id);
        renderGrid(null, { animateLabyrinth: true });
        toast("Brett auf Space-Rezept zurückgesetzt (Strg+Z macht’s rückgängig)");
      } else if (act === "last") {
        const last = Object.values(state.seenByCid).sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0))[0];
        if (last) flyToSavedOrTrailItem(last.baseId, last.spaceId);
      }
      return;
    }
    const exitAnc = e.target.closest("[data-exit-anchor]");
    if (exitAnc) {
      animateZoomOut();
      return;
    }
    const saveBtn = e.target.closest("[data-save-uid]");
    if (saveBtn) {
      const tile = state.currentTiles.find((t) => t.uid === saveBtn.dataset.saveUid);
      if (tile) toggleSaveGallery(tile);
      return;
    }
    const playBtn = e.target.closest("[data-play-tile]");
    if (playBtn) {
      const tile = state.currentTiles.find((t) => t.uid === playBtn.dataset.playTile);
      const audioBlk = tile && Array.isArray(tile.blocks) && tile.blocks.find((b) => b.type === "audio");
      if (tile && audioBlk) ENG.togglePlayAudio(`tile::${tile.uid}`, audioBlk);
      return;
    }
    const spacePickBtn = e.target.closest("[data-space-pick-uid]");
    if (spacePickBtn) {
      e.stopPropagation();
      const uid = spacePickBtn.dataset.spacePickUid;
      if (state.cardSpacePickerUid === uid) closeCardSpacePopover();
      else openCardSpacePopover(uid, spacePickBtn);
      return;
    }
    const openBtn = e.target.closest("[data-open-uid]");
    if (openBtn) {
      const tile = state.currentTiles.find((t) => t.uid === openBtn.dataset.openUid);
      if (tile) openCardReader(tile);
      return;
    }
    const absorbBtn = e.target.closest("[data-absorb-uid]");
    if (absorbBtn) {
      e.stopPropagation();
      const tile = state.currentTiles.find((t) => t.uid === absorbBtn.dataset.absorbUid);
      if (tile) absorbDepthCardIntoAnchor(tile);
      return;
    }
    const behindStackCard = e.target.closest(".tile.is-stack-behind[data-stack-idx]");
    if (behindStackCard && state.dilationLevel === -2 && state.stackSpread === "deck") {
      state.stackIndex = Number(behindStackCard.dataset.stackIdx || 0);
      renderGrid(null, { animateLabyrinth: true });
      return;
    }
    const pinBtn = e.target.closest("[data-pin-uid]");
    if (pinBtn) {
      const tile = state.currentTiles.find((t) => t.uid === pinBtn.dataset.pinUid);
      if (tile) togglePinTile(tile);
      return;
    }
    const colBtn = e.target.closest("[data-collect-uid]");
    if (colBtn) {
      const tile = state.currentTiles.find((t) => t.uid === colBtn.dataset.collectUid);
      if (tile) toggleCollectTile(tile);
      return;
    }
    const diveBtn = e.target.closest("[data-dive-uid]");
    if (diveBtn) {
      const tile = state.currentTiles.find((t) => t.uid === diveBtn.dataset.diveUid);
      if (tile) animateDiveInto(tile);
      return;
    }
    const tagBtn = e.target.closest("[data-tune-tag]");
    if (tagBtn) {
      const sp = activeSpace();
      const tg = tagBtn.dataset.tuneTag;
      if (!sp.tagGroups.some((g) => Object.prototype.hasOwnProperty.call(g.tags || {}, tg))) {
        if (!sp.tagGroups.length) sp.tagGroups.push({ name: "Fokus", tags: {} });
        sp.tagGroups[0].tags[tg] = 0.7;
      }
      renderGrid();
      setDrawerOpen(true);
      toast(`#${tg} im Rezept „${sp.name}“ bereit zum Tunen`);
      return;
    }
    const voteBtn = e.target.closest("[data-vote]");
    if (voteBtn) {
      const sp = activeSpace();
      if (sp.mode === "fixed") {
        toast(`„${sp.name}“ ist Fix (gemeinsamer Feed) — im Rezept auf Adaptiv schalten oder #tags direkt tunen.`);
        return;
      }
      const bid = voteBtn.dataset.baseId;
      const dir = Number(voteBtn.dataset.vote);
      const card = DATA.cards.find((c) => c.id === bid);
      if (!card) return;
      const key = `${sp.id}::${bid}`;
      const prev = state.votes[key] || 0;
      const next = prev === dir ? 0 : dir;
      state.votes[key] = next;
      const delta = (next - prev) * 0.25;
      const ad = (state.adaptiveDelta[sp.id] ||= {});
      for (const tg of card.tags || []) ad[tg] = clamp((ad[tg] || 0) + delta, -1.5, 1.5);
      renderGrid();
      toast(next === 1 ? "Resonanz (+ lokal gemerkt)" : next === -1 ? "Gedämpft (− lokal gemerkt)" : "Zurückgesetzt");
      return;
    }

    // Whole-card click unfolds the Card Reader (unless clicking a control or dragging/selecting)!
    if (!e.target.closest("button, a, input, textarea, select, label, [data-drag-tile], .inline-forge-body, .tg-composer, .tile.is-flipped")) {
      const cardTileEl = e.target.closest(".tile:not(.is-clearing-tile):not(.is-tooth-gap):not(.is-flipped)[data-uid]");
      if (cardTileEl) {
        const sel = window.getSelection ? window.getSelection() : null;
        if (sel && !sel.isCollapsed && sel.toString().trim().length > 2) return;
        const tile = state.currentTiles.find((t) => t.uid === cardTileEl.dataset.uid);
        if (tile) openCardReader(tile);
      }
    }
  });

  // Recipe Drawer interactions
  $("#rd-name").addEventListener("input", (e) => {
    activeSpace().name = e.target.value || "Space";
    renderGrid();
  });
  $("#rd-color").addEventListener("input", (e) => {
    activeSpace().color = e.target.value;
    $("#rd-color-wrap").style.background = e.target.value;
    renderGrid();
  });
  // Delegated live inputs & local background-image upload inside Inline Center-Forge & Unfolded Cards!
  $("#grid-tiles").addEventListener("input", (e) => {
    if (e.target.closest(".tile.is-unfolded") && state.unfoldedCard) {
      const rStart = e.target.closest("[data-slice-start]");
      const rEnd = e.target.closest("[data-slice-end]");
      if (rStart || rEnd) {
        const bi = Number((rStart || rEnd).dataset.sliceStart ?? (rStart || rEnd).dataset.sliceEnd);
        const b = state.unfoldedCard.card.blocks && state.unfoldedCard.card.blocks[bi];
        if (b) {
          if (rStart) b.startSec = Math.min(Number(rStart.value), Number(b.endSec || b.durationSec) - 1);
          if (rEnd) b.endSec = Math.max(Number(rEnd.value), Number(b.startSec || 0) + 1);
          renderGrid();
        }
        return;
      }
    }
    if (!state.inlineForgeOpen) return;
    const doc = ensureForgeDocs();
    const cardEl = $("#grid-tiles .is-inline-forging");
    if (e.target.id === "if-title-inp") {
      doc.title = e.target.value;
    } else if (e.target.id === "if-source-url-inp") {
      const rawUrl = e.target.value.trim();
      doc.outgoingLinks = rawUrl
        ? [
            {
              id: `lnk-forge-${doc.id}`,
              label: "Externe Primärquelle",
              url: rawUrl,
              status: "ok",
              archiveFallback: `https://web.archive.org/web/*/${rawUrl}`,
            },
          ]
        : [];
    } else if (e.target.id === "if-text-inp") {
      let tb = (doc.bricks || []).find((b) => b.type === "text");
      if (!tb) {
        tb = { type: "text", heading: "", text: "" };
        doc.bricks.unshift(tb);
      }
      tb.text = e.target.value;
    } else if (e.target.id === "if-bg-inp" || e.target.id === "if-ink-inp" || e.target.id === "if-accent-inp") {
      const prop = e.target.id === "if-bg-inp" ? "bg" : e.target.id === "if-ink-inp" ? "ink" : "accent";
      doc.style[prop] = e.target.value;
      if (cardEl) cardEl.style.setProperty(`--cs-${prop}`, e.target.value);
    } else if (e.target.id === "if-stamp-inp") {
      doc.style.stamp = e.target.value.slice(0, 24);
      const sb = $("#if-stamp-badge");
      if (sb) sb.textContent = doc.style.stamp;
      else if (doc.style.stamp) { persistActiveForgeDoc(); renderGrid(); return; }
    } else if (e.target.id === "if-bgdim") {
      doc.style.bgImageDim = clamp(Number(e.target.value || 0), 0, 85);
      const lbl = e.target.previousElementSibling;
      if (lbl) lbl.textContent = `Dim ${doc.style.bgImageDim}%`;
      if (cardEl) cardEl.style.setProperty("--cs-bg-dim", `${doc.style.bgImageDim}%`);
    } else if (e.target.dataset.ifBrickLabel != null) {
      const b = doc.bricks[Number(e.target.dataset.ifBrickLabel)];
      if (b) b.linkLabel = e.target.value;
    } else if (e.target.dataset.ifBrickCap != null) {
      const b = doc.bricks[Number(e.target.dataset.ifBrickCap)];
      if (b) b.caption = e.target.value;
    } else if (e.target.dataset.ifBrickText != null) {
      const b = doc.bricks[Number(e.target.dataset.ifBrickText)];
      if (b) b.text = e.target.value;
    } else {
      return;
    }
    persistActiveForgeDoc();
  });

  $("#grid-tiles").addEventListener("change", async (e) => {
    if (e.target.dataset.ifLinkSelect != null) {
      const bi = Number(e.target.dataset.ifLinkSelect);
      const val = e.target.value;
      if (!val) return;
      const doc = ensureForgeDocs();
      const b = doc.bricks[bi];
      const target = buildLinkableTargetsList().find((t) => t.value === val);
      const srcCard = target ? DATA.cards.find((c) => c.id === target.baseId) : null;
      if (b && target && srcCard) {
        const origCid = srcCard.cid || makeCid(srcCard.id + srcCard.title);
        b.originBaseId = srcCard.id;
        b.originAuthor = srcCard.author;
        b.originTitle = srcCard.title;
        b.originCid = origCid;
        b.originColor = srcCard.color || "#368470";
        b.originPassage = target.passage || "";
        b.linkScope = target.passage ? "passage" : "post";
        b.linkLabel = shortLabel(target.passage || srcCard.title, 42);
        const item = resolveShelfOrCardItem(srcCard.id);
        if (item) {
          ensureCitationOnDoc(doc, item, target.passage ? `Foto-Link → „${shortLabel(target.passage, 80)}“` : "Foto-Link → Ganzer Post");
          const citeObj = (doc.citations || []).find((x) => x.baseId === srcCard.id);
          if (citeObj) {
            if (target.passage) citeObj.passage = target.passage;
            citeObj.scope = b.linkScope;
          }
        }
        persistActiveForgeDoc();
        renderGrid();
        toast(`Kunstfoto verknüpft mit ${target.passage ? `Stelle in „${shortLabel(srcCard.author, 18)}“` : `„${shortLabel(srcCard.title, 26)}“`}`);
      }
      return;
    }
    if (e.target.id === "if-add-photo-inp") {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const doc = ensureForgeDocs();
      const cid = makeCid("art:" + file.name + file.size + Date.now() + Math.random());
      const url = await ENG.putBlob(cid, file, { name: file.name, type: file.type });
      state.blobUrls[cid] = url;
      doc.bricks ||= [];
      doc.bricks.push({
        type: "linked-photo",
        displayAs: "photo",
        blobCid: cid,
        imageUrl: null,
        svgScene: "canvas",
        caption: file.name.replace(/\.[^.]+$/, ""),
        originBaseId: null,
        originPassage: "",
        linkScope: "passage",
      });
      persistActiveForgeDoc();
      renderGrid();
      toast(`Kunstfoto „${shortLabel(file.name, 22)}“ geladen — jetzt mit beliebiger Stelle verknüpfbar!`);
      return;
    }
    if (e.target.dataset.ifPhotoUpload != null) {
      const bi = Number(e.target.dataset.ifPhotoUpload);
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const doc = ensureForgeDocs();
      const b = doc.bricks[bi];
      if (!b) return;
      const cid = makeCid("art:" + file.name + file.size + Date.now() + Math.random());
      const url = await ENG.putBlob(cid, file, { name: file.name, type: file.type });
      state.blobUrls[cid] = url;
      b.blobCid = cid;
      b.imageUrl = null;
      b.displayAs = "photo";
      b.type = "linked-photo";
      if (!b.caption) b.caption = file.name.replace(/\.[^.]+$/, "");
      persistActiveForgeDoc();
      renderGrid();
      toast(`Foto „${shortLabel(file.name, 22)}“ auf den Verweis gelegt!`);
      return;
    }
    if (e.target.id === "if-font-upload") {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const entry = await uploadCustomFontFile(file);
      if (!entry) return;
      const doc = ensureForgeDocs();
      doc.style.customFontCid = entry.cid;
      doc.style.customFontFamily = entry.family;
      doc.style.customFontLabel = entry.label;
      persistActiveForgeDoc();
      renderGrid();
      toast(`Eigene Schrift „${entry.label}“ lokal geladen!`);
      return;
    }
    if (e.target.id !== "if-bgimg-upload" && e.target.id !== "if-quick-bgimg") return;
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const doc = ensureForgeDocs();
    const cid = makeCid("bg:" + file.name + file.size + Date.now() + Math.random());
    const url = await ENG.putBlob(cid, file, { name: file.name, type: file.type });
    state.blobUrls[cid] = url;
    doc.style.bgImageBlobCid = cid;
    persistActiveForgeDoc();
    renderGrid();
    toast(`Hintergrundbild „${shortLabel(file.name, 22)}“ lokal auf Karte gelegt!`);
  });

  // Live Cross-Card Drag & Drop onto the Unfolded In-Board Forge (Whole Card, Selected Single Word, or Image File!)
  $("#grid-tiles").addEventListener("dragstart", (e) => {
    if (!state.inlineForgeOpen) return;
    const rawTarget = e.target && e.target.nodeType === 1 ? e.target : e.target && e.target.parentElement;
    if (!rawTarget) return;
    const handleEl = rawTarget.closest("[data-drag-card-handle]");
    if (handleEl) {
      const baseId = handleEl.dataset.dragCardHandle;
      state.boardDragRef = { kind: "card", baseId };
      try { e.dataTransfer.setData("text/plain", `feed-card:${baseId}`); } catch {}
      return;
    }
    const tileEl = rawTarget.closest(".tile:not(.is-clearing-tile):not(.is-tooth-gap)[data-base-id]");
    if (!tileEl) return;
    const baseId = tileEl.dataset.baseId;
    const sel = window.getSelection ? window.getSelection() : null;
    const selTxt = sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, " ").trim() : "";
    if (selTxt.length >= 2) {
      state.boardDragRef = { kind: "word", baseId, text: selTxt.slice(0, 260) };
      try { e.dataTransfer.setData("text/plain", selTxt); } catch {}
    } else {
      state.boardDragRef = { kind: "card", baseId };
      try { e.dataTransfer.setData("text/plain", `feed-card:${baseId}`); } catch {}
    }
  });
  $("#grid-tiles").addEventListener("dragend", () => {
    state.boardDragRef = null;
    const fEl = $("#grid-tiles .tile.is-inline-forging");
    if (fEl) fEl.classList.remove("is-drop-armed");
  });
  $("#grid-tiles").addEventListener("dragover", (e) => {
    const fEl = e.target.closest(".tile.is-inline-forging");
    if (!fEl) return;
    e.preventDefault();
    fEl.classList.add("is-drop-armed");
  });
  $("#grid-tiles").addEventListener("dragleave", (e) => {
    const fEl = e.target.closest(".tile.is-inline-forging");
    if (fEl && !fEl.contains(e.relatedTarget)) fEl.classList.remove("is-drop-armed");
  });
  $("#grid-tiles").addEventListener("drop", async (e) => {
    const fEl = e.target.closest(".tile.is-inline-forging");
    if (!fEl) return;
    e.preventDefault();
    fEl.classList.remove("is-drop-armed");

    // 1. Dropped image file from disk -> Art Photo brick!
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length && /^image\//i.test(files[0].type)) {
      const file = files[0];
      const doc = ensureForgeDocs();
      const cid = makeCid("art:" + file.name + file.size + Date.now() + Math.random());
      const url = await ENG.putBlob(cid, file, { name: file.name, type: file.type });
      state.blobUrls[cid] = url;
      doc.bricks ||= [];
      doc.bricks.push({
        type: "linked-photo",
        displayAs: "photo",
        blobCid: cid,
        imageUrl: null,
        svgScene: "canvas",
        caption: file.name.replace(/\.[^.]+$/, ""),
        originBaseId: null,
        originPassage: "",
        linkScope: "passage",
      });
      persistActiveForgeDoc();
      renderGrid();
      toast(`Kunstfoto „${shortLabel(file.name, 22)}“ per Drop in deine Forge gelegt!`);
      return;
    }

    // 2. Dropped selected word/passage OR whole neighbor card from the 2D Board!
    const drag = state.boardDragRef;
    state.boardDragRef = null;
    if (drag && drag.baseId) {
      const srcCard = DATA.cards.find((c) => c.id === drag.baseId);
      if (srcCard) {
        if (drag.kind === "word" && drag.text) {
          addBacklinkToForgeDoc({ card: srcCard, passage: drag.text, scope: "passage" });
          renderGrid();
          toast(`Markiertes Wort/Zitat „${shortLabel(drag.text, 28)}“ inkl. Backlink übernommen!`);
        } else {
          addBacklinkToForgeDoc({ card: srcCard, scope: "post", preferredMode: "quote" });
          renderGrid();
          toast(`Karte „${shortLabel(srcCard.title, 28)}“ per Drag & Drop verlinkt!`);
        }
      }
    }
  });

  $("#rd-room-bg").addEventListener("input", (e) => {
    const sp = activeSpace();
    sp.roomStyle = { ...(sp.roomStyle || { pattern: "none" }), bg: e.target.value };
    $("#rd-room-bg-wrap").style.background = e.target.value;
    persistRoomStyles();
    applyRoomStyle(sp);
  });
  $("#rd-room-pat-switch").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-room-pat]");
    if (!btn) return;
    const sp = activeSpace();
    sp.roomStyle = { ...(sp.roomStyle || { bg: "" }), pattern: btn.dataset.roomPat };
    persistRoomStyles();
    renderRecipeDrawer();
    applyRoomStyle(sp);
  });
  $("#rd-room-img-inp").addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const sp = activeSpace();
    const cid = makeCid("roombg:" + file.name + file.size + Date.now() + Math.random());
    const url = await ENG.putBlob(cid, file, { name: file.name, type: file.type });
    state.blobUrls[cid] = url;
    sp.roomStyle = { ...(sp.roomStyle || { bg: "#141414", pattern: "none" }), bgImageBlobCid: cid, bgImageFit: (sp.roomStyle && sp.roomStyle.bgImageFit) || "cover" };
    persistRoomStyles();
    renderRecipeDrawer();
    applyRoomStyle(sp);
    toast(`Raum-Hintergrundbild „${shortLabel(file.name, 22)}“ lokal gespeichert!`);
  });
  $("#rd-room-imgfit-switch").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-room-fit]");
    if (!btn) return;
    const sp = activeSpace();
    sp.roomStyle = { ...(sp.roomStyle || { bg: "", pattern: "none" }), bgImageFit: btn.dataset.roomFit };
    persistRoomStyles();
    renderRecipeDrawer();
    applyRoomStyle(sp);
  });
  $("#btn-rd-room-img-clear").addEventListener("click", () => {
    const sp = activeSpace();
    if (sp.roomStyle) delete sp.roomStyle.bgImageBlobCid;
    persistRoomStyles();
    renderRecipeDrawer();
    applyRoomStyle(sp);
    toast("Raum-Hintergrundbild entfernt");
  });
  $("#btn-rd-room-reset").addEventListener("click", () => {
    const sp = activeSpace();
    sp.roomStyle = null;
    persistRoomStyles();
    renderRecipeDrawer();
    applyRoomStyle(sp);
    toast("Raum-Atmosphäre zurückgesetzt");
  });
  $("#rd-mode-switch").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-mode]");
    if (!btn) return;
    activeSpace().mode = btn.dataset.mode;
    renderRecipeDrawer();
    renderGrid();
  });
  $("#rd-freshness").addEventListener("input", (e) => {
    activeSpace().freshness = Number(e.target.value);
    $("#rd-fresh-val").textContent = `${Math.round(activeSpace().freshness * 100)} %`;
    renderGrid();
  });
  // Clean topbar overflow menu ("⋯") + auto-close on item click or outside click
  function setMoreMenuOpen(open) {
    state.moreMenuOpen = open;
    const menu = $("#more-menu");
    const btn = $("#btn-more-menu");
    if (menu) menu.classList.toggle("hidden", !open);
    if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
  }
  $("#btn-more-menu")?.addEventListener("click", (e) => {
    e.stopPropagation();
    setMoreMenuOpen(!state.moreMenuOpen);
  });
  $("#more-menu")?.addEventListener("click", () => setMoreMenuOpen(false));
  document.addEventListener("click", (e) => {
    if (state.moreMenuOpen && !e.target.closest(".more-menu-wrap")) setMoreMenuOpen(false);
  });
  $("#btn-rd-open-sources")?.addEventListener("click", () => setSourcesDrawerOpen(true));

  // 1-Click Format Filter Bar (optional if present)
  $("#format-bar")?.addEventListener("click", (e) => {
    const sp = activeSpace();
    if (e.target.closest("[data-fmt-more]")) {
      state.formatBarExpanded = !state.formatBarExpanded;
      renderFormatBar(sp);
      return;
    }
    if (e.target.closest("[data-fmt-all]")) {
      sp.formatFilter = { include: [], exclude: [] };
      renderGrid();
      if (state.drawerOpen) renderRecipeDrawer();
      return;
    }
    const chip = e.target.closest("[data-fmt-chip]");
    if (!chip) return;
    const fmt = chip.dataset.fmtChip;
    const ff = normalizeFormatFilter(sp.formatFilter);
    if (e.shiftKey) {
      ff.include = ff.include.filter((x) => x !== fmt);
      ff.exclude = ff.exclude.includes(fmt) ? ff.exclude.filter((x) => x !== fmt) : [...ff.exclude, fmt];
    } else if (ff.include.length === 1 && ff.include[0] === fmt && !ff.exclude.length) {
      ff.include = [];
    } else {
      ff.include = [fmt];
      ff.exclude = ff.exclude.filter((x) => x !== fmt);
    }
    sp.formatFilter = ff;
    state.floorZ = 0;
    state.diveStack = [];
    state.target.x = state.cam.x = 0;
    state.target.y = state.cam.y = 0;
    renderGrid();
    if (state.drawerOpen) renderRecipeDrawer();
    const sum = formatFilterSummary(sp);
    toast(sum ? `Format-Filter: ${sum}` : "Alle Formate sichtbar");
  });
  $("#format-bar")?.addEventListener("contextmenu", (e) => {
    const chip = e.target.closest("[data-fmt-chip]");
    if (!chip) return;
    e.preventDefault();
    const sp = activeSpace();
    const fmt = chip.dataset.fmtChip;
    const ff = normalizeFormatFilter(sp.formatFilter);
    ff.include = ff.include.filter((x) => x !== fmt);
    ff.exclude = ff.exclude.includes(fmt) ? ff.exclude.filter((x) => x !== fmt) : [...ff.exclude, fmt];
    sp.formatFilter = ff;
    renderGrid();
    if (state.drawerOpen) renderRecipeDrawer();
    const sum = formatFilterSummary(sp);
    toast(sum ? `Format-Filter: ${sum}` : "Alle Formate sichtbar");
  });

  $("#rd-formats").addEventListener("click", (e) => {
    const sp = activeSpace();
    const ff = normalizeFormatFilter(sp.formatFilter);
    const incBtn = e.target.closest("[data-rd-fmt-inc]");
    if (incBtn) {
      const fmt = incBtn.dataset.rdFmtInc;
      ff.exclude = ff.exclude.filter((x) => x !== fmt);
      ff.include = ff.include.includes(fmt) ? ff.include.filter((x) => x !== fmt) : [...ff.include, fmt];
      sp.formatFilter = ff;
      renderRecipeDrawer();
      renderGrid();
      return;
    }
    const excBtn = e.target.closest("[data-rd-fmt-exc]");
    if (excBtn) {
      const fmt = excBtn.dataset.rdFmtExc;
      ff.include = ff.include.filter((x) => x !== fmt);
      ff.exclude = ff.exclude.includes(fmt) ? ff.exclude.filter((x) => x !== fmt) : [...ff.exclude, fmt];
      sp.formatFilter = ff;
      renderRecipeDrawer();
      renderGrid();
    }
  });
  $("#btn-rd-fmt-all").addEventListener("click", () => {
    activeSpace().formatFilter = { include: [], exclude: [] };
    renderRecipeDrawer();
    renderGrid();
    toast("Alle Formate aktiv");
  });

  $("#rd-substance").addEventListener("input", (e) => {
    activeSpace().substancePref = Number(e.target.value);
    $("#rd-sub-val").textContent = fmtSubstancePref(activeSpace().substancePref);
    renderGrid();
  });
  $("#rd-sources").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-rd-pool]");
    if (!btn) return;
    const sp = activeSpace();
    const pid = btn.dataset.rdPool;
    if (sp.sources.includes(pid)) {
      if (sp.sources.length > 1) sp.sources = sp.sources.filter((x) => x !== pid);
    } else sp.sources.push(pid);
    renderRecipeDrawer();
    renderGrid();
  });
  $("#rd-tag-groups").addEventListener("input", (e) => {
    const colInp = e.target.closest("[data-tag-color]");
    if (colInp) {
      const key = colInp.dataset.tagColor;
      state.tagColors[key] = colInp.value;
      const wrap = colInp.closest(".tag-color-dot");
      if (wrap) wrap.style.background = colInp.value;
      renderGrid();
      return;
    }
    const inp = e.target.closest("[data-tg-key]");
    if (!inp) return;
    const sp = activeSpace();
    const gi = Number(inp.dataset.tgGi);
    const key = inp.dataset.tgKey;
    const val = Number(inp.value);
    sp.tagGroups[gi].tags[key] = val;
    const lbl = $(`#tsval-${gi}-${CSS.escape(key)}`);
    if (lbl) {
      lbl.textContent = fmtW(val);
      lbl.className = `ts-val ${val >= 0 ? "pos" : "neg"}`;
    }
    renderGrid();
  });
  $("#rd-tag-groups").addEventListener("click", (e) => {
    const sp = activeSpace();
    const dt = e.target.closest("[data-del-tag]");
    if (dt) {
      delete sp.tagGroups[Number(dt.dataset.delGi)].tags[dt.dataset.delTag];
      renderRecipeDrawer();
      renderGrid();
      return;
    }
    const dg = e.target.closest("[data-del-group]");
    if (dg && sp.tagGroups.length > 1) {
      sp.tagGroups.splice(Number(dg.dataset.delGroup), 1);
      renderRecipeDrawer();
      renderGrid();
    }
  });
  $("#btn-add-group").addEventListener("click", () => {
    const name = prompt("Name der neuen #Hashtag-Gruppe:");
    if (!name || !name.trim()) return;
    activeSpace().tagGroups.push({ name: name.trim().slice(0, 28), tags: {} });
    renderRecipeDrawer();
  });
  $("#rd-add-tag-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const sp = activeSpace();
    const raw = $("#rd-new-tag").value.trim().toLowerCase().replace(/^#/, "");
    if (!raw) return;
    const gi = Number($("#rd-new-tag-group").value || 0);
    if (!sp.tagGroups[gi]) sp.tagGroups.push({ name: "Fokus", tags: {} });
    sp.tagGroups[gi].tags[raw] = /raus|0%|kein|drama/i.test(sp.tagGroups[gi].name) ? -1.2 : 0.85;
    $("#rd-new-tag").value = "";
    renderRecipeDrawer();
    renderGrid();
  });
  $("#rd-quick-tags").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-quick-tag]");
    if (!btn) return;
    const sp = activeSpace();
    const tg = btn.dataset.quickTag;
    const gi = Number($("#rd-new-tag-group").value || 0);
    if (!sp.tagGroups[gi]) sp.tagGroups.push({ name: "Fokus", tags: {} });
    sp.tagGroups[gi].tags[tg] = /drama|gerüchte|hype|hot-take/i.test(tg) ? -1.3 : 0.85;
    renderRecipeDrawer();
    renderGrid();
  });
  $("#btn-fork-space").addEventListener("click", () => {
    const copy = cloneSpace(activeSpace());
    copy.id = `sp-${Date.now().toString(36)}`;
    copy.name = `${copy.name} (Remix)`;
    copy.mode = "adaptive";
    state.spaces.push(copy);
    state.activeSpaceId = copy.id;
    state.floorZ = 0;
    state.diveStack = [];
    renderGrid();
    renderRecipeDrawer();
    toast(`Remix „${copy.name}“ erstellt!`);
  });
  $("#btn-delete-space").addEventListener("click", () => {
    if (state.spaces.length <= 1) return;
    const idx = state.spaces.findIndex((s) => s.id === state.activeSpaceId);
    state.spaces.splice(idx, 1);
    state.activeSpaceId = state.spaces[0].id;
    state.floorZ = 0;
    state.diveStack = [];
    setDrawerOpen(false);
    renderGrid();
  });

  function applyViewMode(mode, silent = false) {
    const next = mode === "light" || mode === "foto" ? mode : "vanilla";
    state.presentationMode = next;
    try { localStorage.setItem("feed_view_mode_v2", next); } catch {}
    document.body.classList.remove("view-vanilla-light", "calm-styles", "noise-dimmed");
    document.body.classList.toggle("mode-light", next === "light");
    document.body.classList.toggle("mode-foto", next === "foto");
    $$("#pres-mode-switch [data-pres]").forEach((b) => b.classList.toggle("active", b.dataset.pres === next));
  }
  $("#pres-mode-switch")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pres]");
    if (!btn) return;
    applyViewMode(btn.dataset.pres, false);
  });
  applyViewMode(state.presentationMode, true);

  if ($("#btn-rd-dlens-edit")) {
    $("#btn-rd-dlens-edit").addEventListener("click", () => {
      state.displayLensWorkbenchOpen = !state.displayLensWorkbenchOpen;
      renderRecipeDrawer();
    });
  }
  if ($("#rd-lens-chips")) {
    $("#rd-lens-chips").addEventListener("click", (e) => {
      const del = e.target.closest("[data-del-dlens]");
      if (del) {
        const id = del.dataset.delDlens;
        state.savedDisplayLenses = state.savedDisplayLenses.filter((x) => x.id !== id);
        if (state.displayLens.activeSavedId === id) state.displayLens.activeSavedId = null;
        persistSavedDisplayLenses();
        persistDisplayLens();
        renderRecipeDrawer();
        toast("Ausgabe-Linse gelöscht");
        return;
      }
      const ap = e.target.closest("[data-apply-dlens]");
      if (!ap) return;
      const id = ap.dataset.applyDlens;
      if (id === "__original__") {
        state.displayLens.active = false;
        state.displayLens.activeSavedId = null;
        applyDisplayLensToBody();
        persistDisplayLens();
        renderRecipeDrawer();
        toast("Ausgabe-Stil: Original (volle Community-Stile)");
      } else if (id === "__live__") {
        state.displayLensWorkbenchOpen = true;
        renderRecipeDrawer();
      } else {
        const sl = state.savedDisplayLenses.find((x) => x.id === id);
        if (sl) {
          state.displayLens = normalizeDisplayLens({
            ...state.displayLens,
            ...sl,
            active: true,
            activeSavedId: sl.id,
          });
          applyDisplayLensToBody();
          persistDisplayLens();
          renderRecipeDrawer();
          toast(`Ausgabe-Linse „${sl.name}“ aktiv (auch Grundlage für neue Forge-Notizen)`);
        }
      }
    });
  }
  const updateCustomLensField = (patch) => {
    state.displayLens = normalizeDisplayLens({ ...state.displayLens, ...patch, active: true, activeSavedId: null });
    applyDisplayLensToBody();
    persistDisplayLens();
  };
  for (const [elId, prop] of [["#dl-bg", "bg"], ["#dl-surface", "surface"], ["#dl-text", "text"], ["#dl-accent", "accent"]]) {
    const inp = $(elId);
    if (inp) {
      inp.addEventListener("input", (e) => {
        updateCustomLensField({ [prop]: e.target.value });
      });
    }
  }
  if ($("#dl-media-switch")) {
    $("#dl-media-switch").addEventListener("click", (e) => {
      const b = e.target.closest("[data-dl-media]");
      if (!b) return;
      updateCustomLensField({ media: b.dataset.dlMedia });
      renderRecipeDrawer();
    });
  }
  if ($("#dl-font-switch")) {
    $("#dl-font-switch").addEventListener("click", (e) => {
      const b = e.target.closest("[data-dl-font]");
      if (!b) return;
      updateCustomLensField({ font: b.dataset.dlFont });
      renderRecipeDrawer();
    });
  }
  if ($("#dl-fx-switch")) {
    $("#dl-fx-switch").addEventListener("click", (e) => {
      const b = e.target.closest("[data-dl-fx]");
      if (!b) return;
      updateCustomLensField({ fx: b.dataset.dlFx });
      renderRecipeDrawer();
    });
  }
  if ($("#btn-dl-random")) {
    $("#btn-dl-random").addEventListener("click", () => {
      const isDark = Math.random() < 0.65;
      const h = Math.floor(Math.random() * 360);
      const bg = isDark ? hslToHex(h, 28, 7) : hslToHex(h, 22, 94);
      const surface = isDark ? hslToHex(h, 26, 11) : hslToHex(h, 28, 98);
      const text = isDark ? hslToHex(h, 72, 74) : hslToHex(h, 24, 14);
      const accent = isDark ? hslToHex(h, 88, 66) : hslToHex((h + 18) % 360, 56, 38);
      const media = isDark ? "tint" : Math.random() < 0.5 ? "mono" : "soft";
      const font = isDark ? "mono" : "serif";
      const fx = isDark ? "scanlines" : "grain";
      updateCustomLensField({ bg, surface, text, accent, media, font, fx });
      renderRecipeDrawer();
    });
  }
  if ($("#btn-dl-save")) {
    $("#btn-dl-save").addEventListener("click", () => {
      const inp = $("#dl-save-name");
      const name = shortLabel((inp && inp.value.trim()) || `Linse ${state.savedDisplayLenses.length + 1}`, 26);
      const dl = normalizeDisplayLens(state.displayLens);
      const entry = {
        id: `dlens-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`,
        name,
        bg: dl.bg,
        surface: dl.surface,
        text: dl.text,
        accent: dl.accent,
        media: dl.media,
        font: dl.font,
        fx: dl.fx,
        allowColors: dl.allowColors,
        allowTextures: dl.allowTextures,
        allowFonts: dl.allowFonts,
      };
      state.savedDisplayLenses.unshift(entry);
      state.savedDisplayLenses = state.savedDisplayLenses.slice(0, 20);
      state.displayLens = normalizeDisplayLens({ ...dl, active: true, activeSavedId: entry.id });
      persistSavedDisplayLenses();
      persistDisplayLens();
      applyDisplayLensToBody();
      if (inp) inp.value = "";
      renderRecipeDrawer();
      toast(`Ausgabe-Linse „${name}“ gemerkt!`);
    });
  }
  if ($("#btn-dl-to-room")) {
    $("#btn-dl-to-room").addEventListener("click", () => {
      const sp = activeSpace();
      const dl = normalizeDisplayLens(state.displayLens);
      sp.roomStyle = {
        ...(sp.roomStyle || {}),
        bg: dl.bg,
        pattern: dl.fx === "scanlines" ? "crt" : dl.fx === "grain" ? "grain" : "none",
      };
      persistRoomStyles();
      applyRoomStyle(sp);
      renderRecipeDrawer();
      toast(`Ausgabe-Stil als teilbaren Raum-Stil in „${sp.name}“ übernommen!`);
    });
  }
  if ($("#rd-override-toggles")) {
    $("#rd-override-toggles").addEventListener("change", (e) => {
      const cb = e.target.closest("[data-ro]");
      if (!cb) return;
      state.displayLens[cb.dataset.ro] = !!cb.checked;
      applyDisplayLensToBody();
      persistDisplayLens();
    });
  }
  applyDisplayLensToBody();

  $("#btn-theme").addEventListener("click", () => {
    document.body.classList.toggle("dark");
    localStorage.setItem("feed_theme", document.body.classList.contains("dark") ? "dark" : "light");
    applyRoomStyle(activeSpace());
  });
  if (localStorage.getItem("feed_theme") === "dark") {
    document.body.classList.add("dark");
    applyRoomStyle(activeSpace());
  }

  // ==================== CALM CARD READER & COMPOSABLE BLOCK EDITOR ====================
  function hideSelectionPopover() {
    state.modalSelection = null;
    const pop = $("#sel-popover");
    if (pop) pop.classList.add("hidden");
  }

  function recordCardHighlight(card, text, kind = "clip", blockIndex = 0, replyId = null) {
    if (!card || !text) return;
    const bid = card.baseId || card.id;
    const clean = String(text).replace(/\s+/g, " ").trim().slice(0, 260);
    if (clean.length < 2) return;
    const arr = (state.highlightsByCard[bid] ||= []);
    const exists = arr.find((h) => h.text.toLowerCase() === clean.toLowerCase() && h.kind === kind);
    if (!exists) {
      arr.unshift({ text: clean, kind, blockIndex, replyId, createdAt: Date.now() });
      state.highlightsByCard[bid] = arr.slice(0, 24);
      persistHighlights();
    }
  }

  function applyReaderHighlights(hostEl, card, replies) {
    if (!hostEl || !card) return;
    const bid = card.baseId || card.id;
    const marks = [];
    if (state.pulseTargetPassage && state.pulseTargetPassage.baseId === bid && state.pulseTargetPassage.passage) {
      marks.push({
        text: state.pulseTargetPassage.passage,
        kind: "target-pulse",
        replyId: null,
        blockIndex: null,
        title: "Verlinkte Textstelle",
      });
    }
    for (const r of replies || []) {
      const p = r.replyTo && r.replyTo.passage ? String(r.replyTo.passage).trim() : "";
      if (p.length >= 2) {
        marks.push({
          text: p,
          kind: "reply",
          replyId: r.id,
          blockIndex: r.replyTo.blockIndex,
          title: `Antwort-Post von ${r.author} — klicken zum Springen`,
        });
      }
    }
    for (const h of state.highlightsByCard[bid] || []) {
      if (!h.text || h.text.length < 2) continue;
      if (marks.some((m) => m.text.toLowerCase() === h.text.toLowerCase())) continue;
      marks.push({
        text: h.text,
        kind: h.kind || "clip",
        replyId: h.replyId || null,
        blockIndex: h.blockIndex,
        title: h.kind === "reply" ? "Beantwortete Stelle" : "Geclippte Textstelle",
      });
    }
    if (!marks.length) return;

    for (const m of marks) {
      const needleLower = m.text.toLowerCase();
      const scopeSel =
        typeof m.blockIndex === "number"
          ? `.cm-passage-wrap[data-passage-bi="${m.blockIndex}"] .cm-text, .cm-passage-wrap[data-passage-bi="${m.blockIndex}"] .rq, .cm-passage-wrap[data-passage-bi="${m.blockIndex}"] .cm-code`
          : ".cm-passage-wrap .cm-text, .cm-passage-wrap .rq, .cm-passage-wrap .cm-code, .cm-title";
      const containers = Array.from(hostEl.querySelectorAll(scopeSel));
      let matched = false;
      for (const box of containers) {
        if (matched) break;
        const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, {
          acceptNode(node) {
            if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
            if (node.parentElement && node.parentElement.closest("mark.cm-hl-mark, .rq-cite")) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
          },
        });
        const textNodes = [];
        let n;
        while ((n = walker.nextNode())) textNodes.push(n);
        let fullText = "";
        const segs = [];
        for (const tn of textNodes) {
          const s = fullText.length;
          fullText += tn.nodeValue;
          segs.push({ tn, start: s, end: fullText.length });
        }
        const matchStart = fullText.toLowerCase().indexOf(needleLower);
        if (matchStart < 0) continue;
        const matchEnd = matchStart + m.text.length;
        // Wrap each overlapping text node slice cleanly (works even across <strong>, <em>, <code> boundaries!)
        for (const seg of segs) {
          if (seg.end <= matchStart || seg.start >= matchEnd) continue;
          const localStart = Math.max(0, matchStart - seg.start);
          const localEnd = Math.min(seg.tn.nodeValue.length, matchEnd - seg.start);
          const val = seg.tn.nodeValue;
          const before = val.slice(0, localStart);
          const hit = val.slice(localStart, localEnd);
          const after = val.slice(localEnd);
          const frag = document.createDocumentFragment();
          if (before) frag.appendChild(document.createTextNode(before));
          const markEl = document.createElement("mark");
          markEl.className = `cm-hl-mark ${m.kind === "target-pulse" ? "is-target-pulse" : m.kind === "reply" ? "is-reply" : "is-clip"}`;
          markEl.textContent = hit;
          markEl.title = m.title;
          if (m.replyId) markEl.dataset.hlReplyId = m.replyId;
          frag.appendChild(markEl);
          if (after) frag.appendChild(document.createTextNode(after));
          seg.tn.parentNode.replaceChild(frag, seg.tn);
        }
        matched = true;
      }
    }
  }

  function activeReaderCard() {
    if (state.modal && state.modal.mode === "read" && state.modal.card) return state.modal.card;
    if (state.unfoldedCard && state.unfoldedCard.card) return state.unfoldedCard.card;
    return null;
  }

  function getActiveReaderHost() {
    if (state.modal && state.modal.mode === "read") return $("#card-modal");
    if (state.unfoldedCard) return $("#grid-tiles .tile.is-unfolded");
    return null;
  }

  function refreshActiveReader() {
    if (state.modal && state.modal.mode === "read") renderCardModal();
    if (state.unfoldedCard) renderGrid();
  }

  function inspectReaderSelection() {
    const readerCard = activeReaderCard();
    const hostEl = getActiveReaderHost();
    if (!readerCard || !hostEl) {
      hideSelectionPopover();
      return;
    }
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      hideSelectionPopover();
      return;
    }
    const raw = sel.toString().replace(/\s+/g, " ").trim();
    if (raw.length < 2) {
      hideSelectionPopover();
      return;
    }
    const range = sel.getRangeAt(0);
    const toEl = (node) => (node && node.nodeType === 1 ? node : node && node.parentElement);
    const startEl = toEl(range.startContainer);
    const endEl = toEl(range.endContainer);
    if (!startEl || !endEl || !hostEl.contains(startEl) || !hostEl.contains(endEl)) {
      hideSelectionPopover();
      return;
    }
    const forbidden = ".cm-passage-composer, .cm-reply-post-card, button, input, textarea, .cm-foot, .cm-head, .cm-reader-bar";
    if (startEl.closest(forbidden) || endEl.closest(forbidden)) {
      hideSelectionPopover();
      return;
    }
    const readable = ".cm-text, .rq, .cm-code, .cm-formula, .cm-title";
    if (!startEl.closest(readable) || !endEl.closest(readable)) {
      hideSelectionPopover();
      return;
    }
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width < 2 && rect.height < 2)) {
      hideSelectionPopover();
      return;
    }
    const wrap = startEl.closest("[data-passage-bi]") || endEl.closest("[data-passage-bi]");
    const blockIndex = wrap ? Number(wrap.dataset.passageBi) : 0;
    const text = raw.slice(0, 280);
    const pop = $("#sel-popover");
    if (!pop) return;

    pop.classList.remove("hidden", "is-below");
    const pw = pop.offsetWidth || 236;
    const ph = pop.offsetHeight || 36;
    let top = rect.top - ph - 10;
    let below = false;
    if (top < 12) {
      top = rect.bottom + 10;
      below = true;
    }
    const left = clamp(rect.left + rect.width / 2 - pw / 2, 10, Math.max(10, window.innerWidth - pw - 10));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
    pop.classList.toggle("is-below", below);

    state.modalSelection = {
      text,
      blockIndex,
      cardId: readerCard.baseId || readerCard.id,
    };
  }

  function clipSelectedTextToCollage(card, selText, blockIndex = 0) {
    return sendSelectedTextToForge(card, selText, blockIndex);
  }

  function sendSelectedTextToForge(card, selText, blockIndex = 0) {
    if (!card || !selText) return;
    const clean = String(selText).replace(/\s+/g, " ").trim().slice(0, 260);
    const base = DATA.cards.find((x) => x.id === (card.baseId || card.id)) || card;
    addBacklinkToForgeDoc({ card: base, passage: clean, scope: "passage" });
    recordCardHighlight(base, clean, "clip", blockIndex);
    updateGalleryBadge();
    updateTraceBadge();
    refreshActiveReader();
    if (state.traceDrawerOpen) renderTraceDrawer();
    const n = activeForgeStagedCount();
    toast(`Stelle in Fokus-Entwurf übernommen (${n})`);
  }

  function closeUnfoldedCard(animate = true) {
    if (!state.unfoldedCard) return;
    hideSelectionPopover();
    state.modalReplyBlockIdx = null;
    state.modalReplyCustomPassage = null;
    state.unfoldedCard = null;
    ENG.stopAudio(true);
    renderGrid(null, { animateLabyrinth: animate });
    if (state.inlineForgeOpen && state.floorZ === 0) {
      state.target.x = 0;
      state.target.y = 0;
      state.targetZoom = 1.0;
      state.vel.x = state.vel.y = 0;
    }
  }

  function closeCardModal() {
    hideSelectionPopover();
    state.modalReplyBlockIdx = null;
    state.modalReplyCustomPassage = null;
    state.modal = null;
    ENG.stopAudio(true);
    $("#card-modal-backdrop").classList.add("hidden");
  }

  function buildBlocksFallback(card) {
    if (Array.isArray(card.blocks) && card.blocks.length) return JSON.parse(JSON.stringify(card.blocks));
    const list = [{ type: "text", text: card.body || "" }];
    if (card.artifact) list.push({ type: "quote", text: card.artifact, cite: card.author || card.cluster });
    return list;
  }

  async function hydrateBlobsForBlocks(blocks) {
    let changed = false;
    for (const b of blocks || []) {
      if (b.blobCid && !state.blobUrls[b.blobCid]) {
        const url = await ENG.getBlobUrl(b.blobCid);
        if (url) {
          state.blobUrls[b.blobCid] = url;
          changed = true;
        }
      }
      for (const im of b.items || []) {
        if (im.blobCid && !state.blobUrls[im.blobCid]) {
          const url = await ENG.getBlobUrl(im.blobCid);
          if (url) {
            state.blobUrls[im.blobCid] = url;
            changed = true;
          }
        }
      }
    }
    return changed;
  }

  function openCardReader(tile) {
    hideSelectionPopover();
    const keepForgeOpen = !!(state.inlineForgeOpen && state.floorZ === 0);
    if (!keepForgeOpen) {
      state.inlineForgeOpen = false;
      state.inlineForgeCadOpen = false;
    }
    state.modalReplyBlockIdx = null;
    state.modalReplyCustomPassage = null;
    if (state.modal) {
      state.modal = null;
      $("#card-modal-backdrop").classList.add("hidden");
    }
    recordVisit(tile);
    const base = DATA.cards.find((c) => c.id === tile.baseId) || tile;
    const merged = {
      ...base,
      ...tile,
      id: base.id || tile.baseId,
      blocks: buildBlocksFallback(tile.blocks ? tile : base),
      layout: tile.layout || base.layout || null,
      isUserLocal: !!(base.isUserLocal || tile.isUserLocal),
      visibility: base.visibility || tile.visibility || (base.pool === "freunde" ? "e2ee" : "public"),
      provenance: tile.provenance || base.provenance || null,
      archiveUrl: tile.archiveUrl || base.archiveUrl || null,
    };
    // Unfold IN-PLACE — or, while Forge is open, magnetically dock directly beside (or under) the Forge!
    const dockSide = keepForgeOpen ? (tile.gx < 0 ? "left" : "right") : null;
    state.unfoldedCard = { baseId: merged.id, uid: tile.uid, card: merged, dockSide };
    renderGrid(null, { animateLabyrinth: true });
    if (keepForgeOpen) {
      const dock = forgeDockLayout(state.unfoldedCard.dockSide || "right");
      state.target.x = dock.camX;
      state.target.y = dock.camY;
      state.targetZoom = 1.0;
      state.vel.x = state.vel.y = 0;
    } else {
      const landed = state.currentTiles.find((t) => t.isUnfolded);
      if (landed) {
        state.target.x = landed.wx;
        state.target.y = landed.wy;
        state.targetZoom = 1.0;
        state.vel.x = state.vel.y = 0;
      }
    }
    hydrateBlobsForBlocks([...(merged.blocks || []), ...((merged.layout && merged.layout.panes) || [])]).then((ch) => { if (ch && state.unfoldedCard) renderGrid(); });
  }

  function forkCardToForge(card) {
    if (!card) return;
    const base = DATA.cards.find((c) => c.id === (card.baseId || card.id)) || card;
    const origVis = base.visibility || (base.pool === "freunde" ? "e2ee" : "public");
    const origCid = base.cid || makeCid(base.id + base.title);
    const srcBlocks = buildBlocksFallback(base);
    const bricks = srcBlocks.map((b) => {
      if (b.type === "audio") return { ...b, originBaseId: base.id, originAuthor: base.author, originCid: origCid };
      if (b.type === "image") return { type: "gallery", layout: "strip", items: [{ imageUrl: b.imageUrl || null, blobCid: b.blobCid || null, svgScene: b.svgScene || "sketch", caption: b.caption || base.title }] };
      if (b.type === "quote") return { type: "quote", text: b.text, originBaseId: base.id, originAuthor: b.cite || base.author, originCid: origCid, originColor: base.color };
      if (b.type === "code") return { type: "code", lang: b.lang || "text", code: b.code || "" };
      if (b.type === "formula") return { type: "code", lang: "tex", code: `${b.tex}${b.note ? `\n// ${b.note}` : ""}` };
      return { type: "text", heading: "", text: b.text || "" };
    });
    if (!bricks.length) bricks.push({ type: "text", heading: "", text: base.body || "" });

    const nd = {
      id: `forge-fork-${Date.now().toString(36)}`,
      title: base.title || "Fork",
      subtitle: `Fork von ${base.author} — eigene Ergänzungen, Tags & Perspektive.`,
      tags: [...(base.tags || [])],
      visibility: "local",
      style: base.cardStyle ? normalizeCardStyle(base.cardStyle) : { ...BASE_CLEAN_STYLE, accent: base.color || "#368470" },
      seeding: true,
      seedCount: 1,
      forkedFrom: {
        baseId: base.id,
        cid: origCid,
        author: base.author,
        title: base.title,
        color: base.color || "#368470",
        cluster: base.cluster || "Original",
      },
      bricks,
      citations: [
        {
          baseId: base.id,
          cid: origCid,
          author: base.author,
          title: base.title,
          cluster: base.cluster || "Original",
          color: base.color || "#368470",
          url: base.archiveUrl || "",
          note: "Original-Karte (unveränderte Quelle dieses Forks)",
          visibility: origVis,
        },
      ],
      updatedAt: Date.now(),
    };
    state.forgeDocs.unshift(nd);
    state.activeForgeId = nd.id;
    state.forgeCadOpen = false;
    state.openBlockCadIdx = null;
    persistActiveForgeDoc();
    closeCardModal();
    setGalleryDrawerOpen(true);
    toast(`Fork von „${shortLabel(base.author, 20)}“ in Forge angelegt — Original bleibt unberührt!`);
  }

  function openCardEditor(existingCard = null) {
    hideSelectionPopover();
    state.modalReplyBlockIdx = null;
    state.modalReplyCustomPassage = null;
    const sp = activeSpace();
    const isNew = !existingCard;
    const isFork = !!(existingCard && !existingCard.isUserLocal);
    const baseOrig = existingCard ? DATA.cards.find((c) => c.id === (existingCard.baseId || existingCard.id)) || existingCard : null;
    const origVis = baseOrig ? baseOrig.visibility || (baseOrig.pool === "freunde" ? "e2ee" : "public") : "public";
    const origCid = baseOrig ? baseOrig.cid || makeCid(baseOrig.id + baseOrig.title) : null;
    const forkProv = isFork
      ? [
          ...(existingCard.provenance ? JSON.parse(JSON.stringify(existingCard.provenance)) : []),
          {
            originBaseId: baseOrig.id,
            originCid: origCid,
            originAuthor: baseOrig.author,
            originCluster: baseOrig.cluster,
            originColor: baseOrig.color,
            originTitle: baseOrig.title,
            originVisibility: origVis,
            sliceMode: "fork",
            sliceText: `Fork-Basis: „${shortLabel(baseOrig.title, 48)}“ (${baseOrig.author})`,
          },
        ]
      : existingCard && existingCard.provenance
      ? JSON.parse(JSON.stringify(existingCard.provenance))
      : null;

    const draft = existingCard
      ? {
          id: existingCard.isUserLocal ? existingCard.id : `fork-${Date.now().toString(36)}`,
          cid: existingCard.cid || makeCid(existingCard.title),
          pool: existingCard.pool || (sp.sources && sp.sources[0]) || "werkstatt",
          cluster: existingCard.cluster || sp.name,
          title: existingCard.title || "",
          tagsText: (existingCard.tags || []).map((t) => `#${t}`).join(" "),
          visibility: existingCard.isUserLocal ? existingCard.visibility || "local" : "local",
          color: existingCard.color || sp.color,
          cardStyle: existingCard.cardStyle ? normalizeCardStyle(existingCard.cardStyle) : null,
          stripStyleForPublic: !!existingCard.stripStyleForPublic,
          isCollage: !!existingCard.isCollage || isFork,
          forkedFrom: isFork
            ? { baseId: baseOrig.id, cid: origCid, author: baseOrig.author, title: baseOrig.title, color: baseOrig.color, cluster: baseOrig.cluster }
            : existingCard.forkedFrom || null,
          provenance: forkProv,
          blocks: buildBlocksFallback(existingCard),
          isUserLocal: true,
        }
      : {
          id: `usr-${Date.now().toString(36)}`,
          cid: null,
          pool: (sp.sources && sp.sources[0]) || "werkstatt",
          cluster: sp.name,
          title: "",
          tagsText: Object.keys(flattenedTags(sp)).slice(0, 2).map((t) => `#${t}`).join(" ") || "#notiz",
          visibility: "local", // Always starts strictly local on device!
          color: sp.color,
          cardStyle: null,
          isCollage: false,
          forkedFrom: null,
          provenance: null,
          blocks: [{ type: "text", text: "" }],
          isUserLocal: true,
        };
    state.modal = { mode: "edit", card: existingCard, draft, isNew: isNew || !existingCard.isUserLocal };
    $("#card-modal-backdrop").classList.remove("hidden");
    renderCardModal();
    hydrateBlobsForBlocks(draft.blocks).then((ch) => { if (ch && state.modal) renderCardModal(); });
  }

  function parseTagInput(raw) {
    return Array.from(
      new Set(
        String(raw || "")
          .split(/[\s,;]+/)
          .map((x) => x.trim().toLowerCase().replace(/^#/, ""))
          .filter(Boolean)
      )
    ).slice(0, 6);
  }

  function buildReaderInnerHtml(c, sp, tw, isUnfolded = false) {
    const ring = buildTileRing(c, tw);
    const guard = ENG.checkPublicAllowed(c.provenance, DATA.cards);
    const baseCardId = c.baseId || c.id;
    const cardReplies = DATA.cards.filter((x) => x.replyTo && x.replyTo.baseId === baseCardId);
    const origVisForReply = c.visibility || (c.pool === "freunde" ? "e2ee" : "public");
    const replyPubAllowed = origVisForReply !== "e2ee" && origVisForReply !== "local";
    const curModalVis = state.modalReplyVis === "public" && !replyPubAllowed ? "e2ee" : state.modalReplyVis;

    const blocksHtml = (c.blocks || [])
      .map((b, bi) => {
        let blkInner = "";
        if (b.type === "text") blkInner = `<div class="cm-text">${ENG.renderRichText(b.text)}</div>`;
        else if (b.type === "word-link") {
          const sc = b.linkScope === "post" || !b.originPassage ? "post" : "passage";
          const tip = sc === "passage" && b.originPassage ? `Springt zur Stelle „${shortLabel(b.originPassage, 70)}“ (${b.originAuthor || ""})` : `Springt zum Post „${b.originTitle || b.originAuthor || ""}“`;
          blkInner = `
            <div class="cm-word-link-row">
              <button type="button" class="cm-word-link" data-jump-target="${esc(b.originBaseId || "")}" data-jump-passage="${esc(b.originPassage || "")}" data-jump-scope="${sc}" title="${esc(tip)}">↗ ${esc(b.linkLabel || b.originPassage || "Verweis")}</button>
              ${b.originAuthor ? `<span class="mono sm muted">${esc(b.originAuthor)} · ${sc === "passage" ? "Stelle" : "Post"}</span>` : ""}
            </div>`;
        } else if (b.type === "linked-photo") {
          const url = b.imageUrl || (b.blobCid ? state.blobUrls[b.blobCid] : null);
          const visual = url
            ? `<img src="${esc(url)}" alt="${esc(b.caption || b.originTitle || c.title)}" onerror="this.style.display='none'" />`
            : ENG.renderBuiltInScene(b.svgScene || "canvas");
          const hasTarget = !!b.originBaseId;
          const sc = b.linkScope === "post" || !b.originPassage ? "post" : "passage";
          const jumpAttrs = hasTarget
            ? `data-jump-target="${esc(b.originBaseId)}" data-jump-passage="${esc(b.originPassage || "")}" data-jump-scope="${sc}" title="Klick aufs Bild → springt zu ${sc === "passage" && b.originPassage ? `„${shortLabel(b.originPassage, 60)}“` : b.originTitle || b.originAuthor}"`
            : "";
          blkInner = `
            <figure class="cm-linked-photo" ${jumpAttrs}>
              ${visual}
              ${b.caption || hasTarget ? `<figcaption class="cm-linked-photo-cap"><span>${esc(b.caption || (b.originPassage ? `„${shortLabel(b.originPassage, 56)}“` : b.originTitle || ""))}</span>${hasTarget ? `<span class="cm-portal-badge">↗ ${sc === "passage" ? "Zur Stelle" : "Zum Post"}</span>` : ""}</figcaption>` : ""}
            </figure>`;
        } else if (b.type === "quote") {
          const hasTarget = !!b.originBaseId;
          const sc = b.linkScope === "post" || !b.originPassage ? "post" : "passage";
          blkInner = `<blockquote class="rq">${esc(b.text)}${b.cite ? `<span class="rq-cite">— ${esc(b.cite)}</span>` : ""}${hasTarget ? `<div class="cm-quote-jump-bar"><span class="mono sm muted">${sc === "passage" ? "Markierte Stelle" : "Verlinkter Post"}</span><button type="button" class="cm-fmt-btn" data-jump-target="${esc(b.originBaseId)}" data-jump-passage="${esc(b.originPassage || b.text || "")}" data-jump-scope="${sc}">↗ ${sc === "passage" ? "Zur Stelle" : "Zum Post"}</button></div>` : ""}</blockquote>`;
        } else if (b.type === "code") {
          blkInner = `<pre class="cm-code"><code>${esc(b.code)}</code></pre>`;
        } else if (b.type === "formula") {
          blkInner = `<div class="cm-formula"><div class="cm-formula-tex">${esc(b.tex)}</div>${b.note ? `<div class="cm-formula-note">${esc(b.note)}</div>` : ""}</div>`;
        } else if (b.type === "audio") {
          const playKey = `modal::${c.id}::${bi}`;
          const playing = ENG.isAudioPlaying(playKey);
          const dur = Math.max(1, Number(b.durationSec || 60));
          const sSec = clamp(Number(b.startSec || 0), 0, dur - 1);
          const eSec = clamp(Number(b.endSec || dur), sSec + 1, dur);
          const peaks = b.peaks || ENG.syntheticPeaks(c.id + b.label, 44);
          blkInner = `
            <div class="cm-audio-box" data-audio-bi="${bi}">
              <div class="cm-audio-top">
                <div>
                  <strong style="font-size:13px;">${esc(b.label || "Audio-Spur")}</strong>
                  <div class="mono sm muted">${ENG.fmtTime(sSec)} – ${ENG.fmtTime(eSec)} (Gesamt ${ENG.fmtTime(dur)})</div>
                </div>
                <div style="display:flex;gap:5px;">
                  <button type="button" class="wf-play-btn ${playing ? "playing" : ""}" data-modal-play="${bi}">${playing ? "Stop" : "Play Ausschnitt"}</button>
                  <button type="button" class="btn sm" data-clip-audio="${bi}" title="Exakt diesen Zeit-Ausschnitt als Provenienz-Clip fürs Arbeits-Tablett (Forge &amp; Collage) mitnehmen">+ Audio-Clip</button>
                </div>
              </div>
              <div class="cm-audio-bars" id="cm-wf-${bi}">${ENG.renderWaveformBars(peaks, dur, sSec, eSec)}</div>
              <div class="cm-slice-row">
                <span>Start ${ENG.fmtTime(sSec)}</span>
                <input type="range" min="0" max="${dur - 1}" step="1" value="${sSec}" data-slice-start="${bi}" />
                <span>Ende ${ENG.fmtTime(eSec)}</span>
                <input type="range" min="1" max="${dur}" step="1" value="${eSec}" data-slice-end="${bi}" />
              </div>
            </div>`;
        } else if (b.type === "image") {
          const url = b.imageUrl || (b.blobCid ? state.blobUrls[b.blobCid] : null);
          const visual = url
            ? `<img src="${esc(url)}" alt="${esc(b.caption || c.title)}" onerror="this.style.display='none'" />`
            : ENG.renderBuiltInScene(b.svgScene || "canal");
          blkInner = `<div class="cm-img-box">${visual}${b.caption ? `<div class="cm-img-cap">${esc(b.caption)}</div>` : ""}</div>`;
        }
        if (!blkInner) return "";

        const hereReplies = cardReplies.filter((r) => r.replyTo.blockIndex === bi || (bi === 0 && r.replyTo.blockIndex == null));
        const repliesHtml = hereReplies
          .map(
            (r) => `
          <div class="cm-reply-post-card" data-reply-card-id="${esc(r.id)}">
            <div class="cm-reply-post-head">
              <span><strong>${esc(r.author)}</strong> · Antwort-Post (${esc(ENG.visibilityShort(r.visibility))})</span>
              <button type="button" class="cm-fmt-btn" data-cm-fly-reply="${esc(r.id)}">Auf Brett zeigen</button>
            </div>
            ${r.replyTo && r.replyTo.passage ? `<div class="cm-reply-quote">zu „${esc(shortLabel(r.replyTo.passage, 110))}“</div>` : ""}
            <div class="cm-reply-post-body">${esc(r.body)}</div>
          </div>`
          )
          .join("");

        const isReplyingHere = state.modalReplyBlockIdx === bi;
        const customQuoteHtml =
          isReplyingHere && state.modalReplyCustomPassage
            ? `<div class="cm-sel-quote-preview"><span>Markierte Stelle: „${esc(shortLabel(state.modalReplyCustomPassage, 150))}“</span><button type="button" class="ts-del" data-reply-clear-passage="1" title="Auf ganzen Block zurücksetzen">×</button></div>`
            : "";
        const composerHtml = isReplyingHere
          ? `
          <div class="cm-passage-composer">
            <div class="rd-row-between">
              <span class="mono sm muted">${state.modalReplyCustomPassage ? "Antwort-Post direkt auf deine markierte Textstelle" : "Antwort-Post genau auf diese Passage (erscheint hier &amp; als Post auf dem Brett)"}</span>
              <button type="button" class="ts-del" data-reply-cancel="1">×</button>
            </div>
            ${customQuoteHtml}
            <textarea id="cm-reply-text" class="cm-textarea" rows="2" placeholder="Deine Perspektive, Gegen-Argument oder Ergänzung zu dieser Stelle…"></textarea>
            <div class="rd-row-between" style="flex-wrap:wrap;gap:6px;">
              <div class="seg-switch" role="group">
                <button type="button" class="seg-btn ${curModalVis === "local" ? "active" : ""}" data-mrep-vis="local">Lokal</button>
                <button type="button" class="seg-btn ${curModalVis === "e2ee" ? "active" : ""}" data-mrep-vis="e2ee">E2EE</button>
                <button type="button" class="seg-btn ${curModalVis === "public" ? "active" : ""}" data-mrep-vis="public" ${replyPubAllowed ? "" : "disabled"}>Öffentlich</button>
              </div>
              <div style="display:flex;gap:5px;">
                <button type="button" class="btn sm" data-reply-forge="${bi}">In Forge ausbauen</button>
                <button type="button" class="btn primary sm" data-reply-submit="${bi}">Als Antwort-Post senden</button>
              </div>
            </div>
          </div>`
          : "";

        return `
        <div class="cm-passage-wrap" data-passage-bi="${bi}">
          ${blkInner}
          ${repliesHtml}
          <div class="cm-passage-act-row">
            <button type="button" class="cm-reply-trigger ${isReplyingHere ? "active" : ""}" data-reply-block="${bi}">Notiz${hereReplies.length ? ` (${hereReplies.length})` : ""}</button>
            <button type="button" class="cm-reply-trigger" data-table-block="${bi}" title="Diese Stelle als Zitat direkt auf deinen 2D-Tisch legen">→ Tisch</button>
          </div>
          ${composerHtml}
        </div>`;
      })
      .join("");

    const outLinks = getCardOutgoingLinks(c);
    const baseKey = c.baseId || c.id;
    const outLinksHtml = outLinks.length
      ? `<div class="cm-outlinks">
          <div class="cm-outlinks-head">
            <span class="mono sm" style="font-weight:700;">Externe Quellen (Self-Healing Links)</span>
            <span class="mono sm muted">Original bleibt erhalten · Community-Mirrors möglich</span>
          </div>
          ${outLinks
            .map((lnk) => {
              const repairs = getLinkRepairsFor(baseKey, lnk.id);
              const accepted = repairs.find((r) => r.accepted);
              const pending = repairs.filter((r) => !r.accepted);
              const isFormOpen = state.repairFormLinkId === `${baseKey}::${lnk.id}`;
              const effectiveUrl = accepted ? accepted.newUrl : lnk.url;
              const isBroken = lnk.status === "broken" && !accepted;
              return `
              <div class="cm-outlink-row ${isBroken ? "is-broken" : accepted ? "is-healed" : ""}">
                <div class="cm-outlink-top">
                  <div style="min-width:0;">
                    <div class="cm-outlink-lbl">
                      <span>${esc(lnk.label || "Externe Quelle")}</span>
                      ${
                        accepted
                          ? `<span class="t-trace-chip is-friend-deg">Repariert von ${esc(accepted.by)} ✓</span>`
                          : isBroken
                          ? `<span class="t-trace-chip is-broken-chip">Defekt · ${esc(lnk.brokenReason || "404")}</span>`
                          : `<span class="t-trace-chip">Aktiv</span>`
                      }
                    </div>
                    <a href="${esc(effectiveUrl)}" target="_blank" rel="noopener noreferrer" class="cm-outlink-url mono sm">↗ ${esc(effectiveUrl)}</a>
                    ${accepted ? `<div class="mono sm muted" style="font-size:10px;text-decoration:line-through;opacity:0.7;">Original: ${esc(lnk.url)}</div>` : ""}
                  </div>
                  <div class="cm-outlink-acts">
                    ${lnk.archiveFallback ? `<a href="${esc(lnk.archiveFallback)}" target="_blank" rel="noopener noreferrer" class="cm-fmt-btn" title="Im Internet Archive (Wayback Machine) suchen">Wayback ↗</a>` : ""}
                    <button type="button" class="cm-fmt-btn ${isBroken ? "is-active" : ""}" data-toggle-repair-link="${esc(baseKey)}::${esc(lnk.id)}">${isFormOpen ? "Abbrechen" : isBroken ? "Link reparieren" : "Mirror vorschlagen"}</button>
                  </div>
                </div>
                ${
                  pending.length
                    ? `<div class="cm-repair-list">${pending
                        .map(
                          (rep) => `
                        <div class="cm-repair-item">
                          <div style="min-width:0;">
                            <div class="mono sm"><strong>${esc(rep.by)}</strong> schlägt Ersatz-Link vor: <a href="${esc(rep.newUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent);">↗ ${esc(shortLabel(rep.newUrl, 48))}</a></div>
                            ${rep.note ? `<div class="muted sm" style="font-size:11px;margin-top:2px;">„${esc(rep.note)}“</div>` : ""}
                          </div>
                          <div style="display:flex;gap:4px;flex-shrink:0;">
                            <button type="button" class="btn primary sm" data-accept-repair="${esc(baseKey)}::${esc(rep.id)}">Übernehmen</button>
                            <button type="button" class="btn sm" data-connect-repair="${esc(baseKey)}::${esc(rep.id)}">${rep.connected ? "Verknüpft ✓" : "Austauschen"}</button>
                          </div>
                        </div>`
                        )
                        .join("")}</div>`
                    : ""
                }
                ${
                  isFormOpen
                    ? `<div class="cm-repair-form">
                        <input type="url" id="cm-repair-url-inp" placeholder="Neuer funktionierender Link (https://…)" />
                        <input type="text" id="cm-repair-note-inp" placeholder="Kurze Notiz für den Autor (z. B. umgezogen, neues Update seit 2016…)" />
                        <div style="display:flex;justify-content:flex-end;gap:5px;">
                          <button type="button" class="btn primary sm" data-submit-repair="${esc(baseKey)}::${esc(lnk.id)}">Reparatur einreichen</button>
                        </div>
                      </div>`
                    : ""
                }
              </div>`;
            })
            .join("")}
        </div>`
      : "";

    const provHtml =
      c.provenance && c.provenance.length
        ? `<details class="cm-sources-details">
            <summary>Quellen &amp; Verweise (${c.provenance.length})</summary>
            <div class="cm-sources-list">${c.provenance
              .map((p) => {
                const sc = p.linkScope === "post" || !p.originPassage ? "post" : "passage";
                return `
                <div class="cm-src-row" style="--sc:${esc(p.originColor || c.color)}">
                  <div class="cm-src-main">
                    <span class="cm-src-txt">${esc(p.sliceText || p.originTitle || "Quelle")}</span>
                    <span class="cm-src-meta">← ${esc(p.originAuthor || "")}${p.originCid ? ` · ${esc(p.originCid)}` : ""}</span>
                  </div>
                  ${p.originBaseId ? `<button type="button" class="cm-fmt-btn" data-jump-target="${esc(p.originBaseId)}" data-jump-passage="${esc(p.originPassage || "")}" data-jump-scope="${sc}">↗ ${sc === "passage" ? "Stelle" : "Post"}</button>` : ""}
                </div>`;
              })
              .join("")}</div>
          </details>`
        : "";

    const visBarHtml = c.isUserLocal
      ? `<div class="rd-section">
          <div class="rd-row-between">
            <span class="rd-lbl">Sichtbarkeit (lokal gespeichert)</span>
            <div class="seg-switch" id="cm-read-vis" role="group">
              <button type="button" class="seg-btn ${c.visibility === "local" ? "active" : ""}" data-read-vis="local">Lokal</button>
              <button type="button" class="seg-btn ${c.visibility === "e2ee" ? "active" : ""}" data-read-vis="e2ee">E2EE</button>
              <button type="button" class="seg-btn ${c.visibility === "public" ? "active" : ""}" data-read-vis="public" ${guard.allowed ? "" : "disabled"}>Öffentlich erlaubt</button>
            </div>
          </div>
          ${c.cardStyle ? `
          <div class="rd-row-between" style="margin-top:6px;">
            <span class="rd-lbl">Karten-Stil bei „Öffentlich“</span>
            <div class="seg-switch" role="group">
              <button type="button" class="seg-btn ${!c.stripStyleForPublic ? "active" : ""}" data-read-strip-style="0">Mit Stil</button>
              <button type="button" class="seg-btn ${c.stripStyleForPublic ? "active" : ""}" data-read-strip-style="1">Neutral (Stil privat)</button>
            </div>
          </div>
          ${c.visibility === "public" && c.stripStyleForPublic ? `<div class="muted sm" style="margin-top:4px;font-size:11px;">Öffentlich wird nur neutraler Inhalt gezeigt — dein Design${c.cardStyle.bgImageBlobCid ? " &amp; privates Hintergrundfoto" : ""} bleiben lokal/E2EE.</div>` : ""}` : ""}
          ${!guard.allowed ? `<div class="vis-guard-note">Öffentlich gesperrt: enthält privaten Schnipsel (${esc(guard.blockedBy.join(", "))}).</div>` : ""}
        </div>`
      : "";

    const hasBspLayout = !!(c.layout && c.layout.root);
    const hasLegacyCompLayout = !!(c.layout && Array.isArray(c.layout.panes) && (c.layout.panes.length > 1 || (c.layout.cols || 1) > 1 || (c.layout.rows || 1) > 1));
    const hasCompLayout = hasBspLayout || hasLegacyCompLayout;
    const compStageHtml = hasCompLayout
      ? renderCompositionStageHtml(c.layout, effectiveCardStyle(c) || c.cardStyle, { mode: "read", cardUid: c.id || c.baseId })
      : "";
    const compLeaves = hasBspLayout ? bspCollectLeaves(c.layout.root) : (c.layout && c.layout.panes) || [];
    const hasCompHeading = !!(hasCompLayout && compLeaves.some((p) => p.kind === "heading" && (p.text || "").trim()));
    const bodyContent = `
      ${hasCompHeading ? "" : `<h2 class="cm-title">${esc(c.title)}</h2>`}
      ${compStageHtml}
      ${hasCompLayout ? "" : `<div class="cm-blocks">${blocksHtml}</div>`}
      ${outLinksHtml}
      ${provHtml}
      ${visBarHtml}`;

      const sigSummaryTxt = c.signals && ENG.formatSignalSummary ? ENG.formatSignalSummary(c.signals) : "";
      const cardMatchEval = computeSpaceSeedProfile(sp) && ENG.scoreCandidateAgainstSeed ? ENG.scoreCandidateAgainstSeed(c, computeSpaceSeedProfile(sp)) : null;
      const matchTxt = cardMatchEval && cardMatchEval.reasons && cardMatchEval.reasons.length ? cardMatchEval.reasons.join(" · ") : "";
      const signalBarHtml = sigSummaryTxt || matchTxt
        ? `<div class="cm-signal-bar mono sm">${sigSummaryTxt ? `<span>Signale: ${esc(sigSummaryTxt)}</span>` : ""}${sigSummaryTxt && matchTxt ? `<span>·</span>` : ""}${matchTxt ? `<span>Match: ${esc(matchTxt)}</span>` : ""}</div>`
        : "";
      const shortCid = String(c.cid || makeCid(c.title)).slice(0, 15);
      const effVis = c.visibility || (c.pool === "freunde" ? "e2ee" : c.isUserLocal ? "local" : "public");

      return `
      <div class="cm-head">
        <div class="cm-who">
          <div>
            <div class="t-author">${esc(cleanCardSourceName(c.author || c.cluster || ""))}</div>
            <div class="t-meta">${esc(c.cluster)} · ${esc(shortCid)} · ${esc(ENG.visibilityShort(effVis, c.channel))}</div>
          </div>
        </div>
        <div class="cm-head-acts">
          ${c.isInterstitial ? `<button type="button" class="btn sm" id="btn-cm-promote" title="Direkt als Zelle in deine Fokus-Karte einbauen (Platz wird im Baukasten geteilt)">↑ Auf Karte</button>` : ""}
          <button type="button" class="btn ghost sm ${isCardSaved(c) ? "is-on" : ""}" id="btn-cm-save-gal" title="Dauerhaft merken">${isCardSaved(c) ? "Gemerkt" : "Merken"}</button>
          <button type="button" class="btn ghost sm ${isTilePinned(c, sp) ? "is-on" : ""}" id="btn-cm-pin" title="Auf dem Tisch anpinnen">${isTilePinned(c, sp) ? "Gepinnt" : "Pinnen"}</button>
          ${!c.isUserLocal ? `<button type="button" class="btn ghost sm" id="btn-cm-to-table" title="Kurzes Zitat auf deinen 2D-Tisch legen">→ Tisch</button>` : ""}
          ${!c.isUserLocal ? `<button type="button" class="btn primary sm" id="btn-cm-remix" title="Ganze Karte als eigene bearbeitbare Kachel auf den Tisch forken — Original bleibt unberührt">⑂ Remix</button>` : ""}
          <details class="cm-more-details">
            <summary class="btn ghost sm" title="Weitere Aktionen">⋯</summary>
            <div class="cm-more-pop">
              <button type="button" class="btn ghost sm" id="btn-cm-quick-comment">+ Notiz${cardReplies.length ? ` (${cardReplies.length})` : ""}</button>
              <button type="button" class="btn ghost sm" id="btn-cm-dive">Reinzoomen</button>
              <button type="button" class="btn ghost sm" id="btn-cm-extract-feed">Rezept extrahieren</button>
              ${!c.isUserLocal ? `<button type="button" class="btn ghost sm" id="btn-cm-follow-curator">${isFollowingCurator(c.author, sp) ? "Curator aktiv" : "Curator folgen"}</button>` : ""}
              <button type="button" class="btn ghost sm" id="btn-cm-playlist">${isCardInActivePlaylist(c.baseId || c.id) ? "In Playlist" : "+ Playlist"}</button>
              ${c.isUserLocal ? `<button type="button" class="btn ghost sm" id="btn-cm-edit">Bearbeiten</button>` : ""}
              ${!c.isUserLocal ? `<button type="button" class="btn ghost sm" id="btn-cm-dismiss">Ausblenden</button>` : ""}
            </div>
          </details>
          <button type="button" class="btn ghost icon" id="btn-cm-close" title="${isUnfolded ? "Einklappen (Esc)" : "Schließen (Esc)"}">×</button>
        </div>
      </div>
      ${signalBarHtml}
      ${isUnfolded ? `<div class="uf-scroll">${bodyContent}</div>` : bodyContent}
      <div class="cm-foot">
        <div class="t-tags">${(c.tags || []).map((tg) => `<span class="t-tag">#${esc(tg)}</span>`).join("")}</div>
        <div class="cm-foot-acts">
          ${c.archiveUrl ? `<a class="btn ghost sm" href="${esc(c.archiveUrl)}" target="_blank" rel="noopener">archive.org ↗</a>` : ""}
          <button type="button" class="btn ghost sm" id="btn-cm-quick-comment-foot">+ Notiz${cardReplies.length ? ` (${cardReplies.length})` : ""}</button>
        </div>
      </div>`;
  }

  function renderCardModal() {
    if (!state.modal) return;
    const host = $("#card-modal");
    const sp = activeSpace();
    const tw = flattenedTags(sp);

    if (state.modal.mode === "read") {
      const c = state.modal.card;
      const baseCardId = c.baseId || c.id;
      const cardReplies = DATA.cards.filter((x) => x.replyTo && x.replyTo.baseId === baseCardId);
      host.innerHTML = buildReaderInnerHtml(c, sp, tw, false);
      applyReaderHighlights(host, c, cardReplies);
      return;
    }

    // ==================== EDIT / COMPOSE MODE ====================
    const d = state.modal.draft;
    const tags = parseTagInput(d.tagsText);
    const previewRing = buildTileRing({ tags, color: d.color, isCollage: d.isCollage, provenance: d.provenance }, tw);
    const guard = ENG.checkPublicAllowed(d.provenance, DATA.cards);
    if (!guard.allowed && d.visibility === "public") d.visibility = "e2ee";

    const edBlocksHtml = d.blocks
      .map((b, bi) => {
        const upDis = bi === 0 ? "disabled" : "";
        const dnDis = bi === d.blocks.length - 1 ? "disabled" : "";
        let inner = "";
        if (b.type === "text") {
          inner = `
            <div class="cm-fmt-bar">
              <button type="button" class="cm-fmt-btn" data-fmt="bold" data-bi="${bi}">Fett</button>
              <button type="button" class="cm-fmt-btn" data-fmt="italic" data-bi="${bi}">Kursiv</button>
              <button type="button" class="cm-fmt-btn" data-fmt="code" data-bi="${bi}">Code</button>
              <button type="button" class="cm-fmt-btn" data-fmt="quote" data-bi="${bi}">Zitat</button>
            </div>
            <textarea class="cm-textarea" rows="3" data-ed-field="text" data-bi="${bi}" placeholder="Text schreiben (**fett**, *kursiv*, \`code\`, > Zitat)…">${esc(b.text || "")}</textarea>`;
        } else if (b.type === "quote") {
          inner = `
            <textarea class="cm-textarea" rows="2" data-ed-field="text" data-bi="${bi}" placeholder="Zitat-Ausschnitt…">${esc(b.text || "")}</textarea>
            <input type="text" class="cm-input" data-ed-field="cite" data-bi="${bi}" value="${esc(b.cite || "")}" placeholder="Quelle / Jahr (z. B. music-dsp · 2007)" />`;
        } else if (b.type === "code") {
          inner = `
            <input type="text" class="cm-input" data-ed-field="lang" data-bi="${bi}" value="${esc(b.lang || "rust")}" placeholder="Sprache (rust, c, js…)" />
            <textarea class="cm-textarea mono" rows="3" data-ed-field="code" data-bi="${bi}" placeholder="Code-Ausschnitt…">${esc(b.code || "")}</textarea>`;
        } else if (b.type === "formula") {
          inner = `
            <input type="text" class="cm-input" data-ed-field="tex" data-bi="${bi}" value="${esc(b.tex || "")}" placeholder="Formel (z. B. y[n] = (g·x[n] + s) / (1 + g))" />
            <input type="text" class="cm-input" data-ed-field="note" data-bi="${bi}" value="${esc(b.note || "")}" placeholder="Erläuterung / Paper-Referenz" />`;
        } else if (b.type === "audio") {
          const dur = Math.max(1, Number(b.durationSec || 60));
          const sSec = clamp(Number(b.startSec || 0), 0, dur - 1);
          const eSec = clamp(Number(b.endSec || dur), sSec + 1, dur);
          inner = `
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              <label class="cm-file-label">Lokale Audio-Datei wählen (.wav/.mp3/.ogg)<input type="file" accept="audio/*" data-upload-audio="${bi}" /></label>
              <span class="mono sm muted">${esc(b.label || "Synth-Demo")} (${ENG.fmtTime(sSec)}–${ENG.fmtTime(eSec)})</span>
            </div>
            <div class="cm-slice-row">
              <span>Start ${ENG.fmtTime(sSec)}</span>
              <input type="range" min="0" max="${dur - 1}" step="1" value="${sSec}" data-ed-slice-start="${bi}" />
              <span>Ende ${ENG.fmtTime(eSec)}</span>
              <input type="range" min="1" max="${dur}" step="1" value="${eSec}" data-ed-slice-end="${bi}" />
            </div>`;
        } else if (b.type === "image") {
          const url = b.blobCid ? state.blobUrls[b.blobCid] : null;
          inner = `
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              <label class="cm-file-label">Lokales Bild wählen (PNG/JPG/WebP)<input type="file" accept="image/*" data-upload-image="${bi}" /></label>
              ${url ? `<span class="mono sm muted">Lokal in IndexedDB (${esc(b.blobCid)})</span>` : `<span class="mono sm muted">Vorschau-Szene aktiv</span>`}
            </div>
            <input type="text" class="cm-input" data-ed-field="caption" data-bi="${bi}" value="${esc(b.caption || "")}" placeholder="Bildunterschrift / Kamera-Notiz…" />`;
        }
        return `
          <div class="cm-ed-block">
            <div class="cm-ed-head">
              <span class="mono sm muted">${esc(b.type.toUpperCase())}</span>
              <div style="display:flex;gap:3px;">
                <button type="button" class="cm-fmt-btn" data-move-blk="-1" data-bi="${bi}" ${upDis}>↑</button>
                <button type="button" class="cm-fmt-btn" data-move-blk="1" data-bi="${bi}" ${dnDis}>↓</button>
                <button type="button" class="cm-fmt-btn danger-txt" data-del-blk="${bi}">×</button>
              </div>
            </div>
            ${inner}
          </div>`;
      })
      .join("");

    host.innerHTML = `
      <div class="cm-head">
        <div class="cm-who">
          <span class="t-av" style="--ring:${esc(previewRing.css)}" title="${esc(previewRing.tooltip)}"><span class="t-av-inner">DU</span></span>
          <div>
            <div class="t-author">${state.modal.isNew ? "Neue lokale Karte gestalten" : "Lokale Karte bearbeiten"}</div>
            <div class="t-meta">Wird dauerhaft lokal in IndexedDB gespeichert</div>
          </div>
        </div>
        <button type="button" class="btn ghost icon" id="btn-cm-close">×</button>
      </div>

      <div class="cm-field">
        <label for="cm-ed-title">Titel</label>
        <input type="text" id="cm-ed-title" class="cm-input" value="${esc(d.title)}" placeholder="Überschrift deiner Karte…" />
      </div>

      <div class="cm-grid-2">
        <div class="cm-field">
          <label for="cm-ed-cluster">Cluster / Thema</label>
          <input type="text" id="cm-ed-cluster" class="cm-input" value="${esc(d.cluster)}" placeholder="z. B. Audio & DSP, BTS, Notizen" />
        </div>
        <div class="cm-field">
          <label for="cm-ed-pool">Space-Pool</label>
          <select id="cm-ed-pool" class="cm-select">
            ${Object.values(DATA.pools)
              .map((p) => `<option value="${esc(p.id)}" ${p.id === d.pool ? "selected" : ""}>${esc(p.label)}</option>`)
              .join("")}
          </select>
        </div>
      </div>

      <div class="cm-field">
        <label for="cm-ed-tags">#Hashtags (bestimmen deinen Farbzirkel &amp; das Ranking)</label>
        <input type="text" id="cm-ed-tags" class="cm-input mono" value="${esc(d.tagsText)}" placeholder="#dsp #audio #handwerk" />
      </div>

      <div class="rd-section">
        <div class="rd-row-between">
          <span class="rd-lbl">Sichtbarkeit</span>
          <div class="seg-switch" id="cm-ed-vis" role="group">
            <button type="button" class="seg-btn ${d.visibility === "local" ? "active" : ""}" data-ed-vis="local">Lokal</button>
            <button type="button" class="seg-btn ${d.visibility === "e2ee" ? "active" : ""}" data-ed-vis="e2ee">E2EE</button>
            <button type="button" class="seg-btn ${d.visibility === "public" ? "active" : ""}" data-ed-vis="public" ${guard.allowed ? "" : "disabled"}>Öffentlich erlaubt</button>
          </div>
        </div>
        <div class="muted sm">${
          d.visibility === "local"
            ? "Nur auf deinem Gerät (IndexedDB) — perfekter lokaler Entwurf."
            : d.visibility === "e2ee"
            ? "Nur für dein verschlüsseltes Wohnzimmer (AES-256-GCM)."
            : "Explizit freigegeben: darf öffentlich im Feed / Aethelnet gefunden und zitiert werden."
        }</div>
        ${!guard.allowed ? `<div class="vis-guard-note">Öffentlich gesperrt: enthält privaten Schnipsel (${esc(guard.blockedBy.join(", "))}).</div>` : ""}
      </div>

      <div class="rd-section">
        <div class="rd-row-between">
          <span class="rd-lbl">Inhalts-Blöcke (${d.blocks.length})</span>
          <div class="cm-add-blocks">
            <button type="button" class="cm-fmt-btn" data-add-blk="text">+ Text</button>
            <button type="button" class="cm-fmt-btn" data-add-blk="quote">+ Zitat</button>
            <button type="button" class="cm-fmt-btn" data-add-blk="code">+ Code</button>
            <button type="button" class="cm-fmt-btn" data-add-blk="formula">+ Formel</button>
            <button type="button" class="cm-fmt-btn" data-add-blk="audio">+ Audio</button>
            <button type="button" class="cm-fmt-btn" data-add-blk="image">+ Bild</button>
          </div>
        </div>
        <div class="cm-blocks">${edBlocksHtml}</div>
      </div>

      <div class="cm-foot">
        <div>
          ${!state.modal.isNew ? `<button type="button" class="btn ghost sm danger-txt" id="btn-cm-delete">Lokal löschen</button>` : `<span class="muted sm">100 % lokal gespeichert</span>`}
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn ghost sm" id="btn-cm-cancel">Abbrechen</button>
          <button type="button" class="btn primary sm" id="btn-cm-save">Lokal speichern</button>
        </div>
      </div>`;
  }

  async function saveDraftCard() {
    if (!state.modal || !state.modal.draft) return;
    const d = state.modal.draft;
    const title = (d.title || "").trim() || "Unbenannte Karte";
    const tags = parseTagInput(d.tagsText);
    const guard = ENG.checkPublicAllowed(d.provenance, DATA.cards);
    const vis = d.visibility === "public" && !guard.allowed ? "e2ee" : d.visibility;

    const textBlk = d.blocks.find((b) => b.type === "text" && (b.text || "").trim());
    const quoteBlk = d.blocks.find((b) => b.type === "quote" && (b.text || "").trim());
    const audioBlk = d.blocks.find((b) => b.type === "audio");
    const formulaBlk = d.blocks.find((b) => b.type === "formula");
    const imgBlk = d.blocks.find((b) => b.type === "image");
    const body =
      (textBlk && textBlk.text.replace(/[*`>]/g, "").trim()) ||
      (quoteBlk && quoteBlk.text.trim()) ||
      (formulaBlk && (formulaBlk.note || formulaBlk.tex)) ||
      (imgBlk && imgBlk.caption) ||
      "Lokal gestaltete Karte.";

    const cid = makeCid(d.id + title + JSON.stringify(d.blocks));
    const artifact = audioBlk
      ? `${audioBlk.label || "Audio"} · ${ENG.fmtTime(audioBlk.startSec)}–${ENG.fmtTime(audioBlk.endSec)}`
      : formulaBlk
      ? formulaBlk.tex
      : `${cid} · ${ENG.visibilityShort(vis)}`;

    const saved = {
      id: d.id,
      cid,
      pool: d.pool,
      cluster: (d.cluster || activeSpace().name).trim(),
      minutesAgo: 0,
      author: `Du · ${ENG.visibilityShort(vis)}`,
      initials: "DU",
      meta: d.forkedFrom ? `Fork von ${shortLabel(d.forkedFrom.author, 16)} · ${ENG.visibilityShort(vis)}` : `lokal · ${ENG.visibilityShort(vis)}`,
      source: d.forkedFrom ? `Fork · ${ENG.visibilityShort(vis)}` : `Lokal · ${ENG.visibilityShort(vis)}`,
      color: vis === "e2ee" ? "#368470" : d.color || activeSpace().color,
      cardStyle: d.cardStyle || null,
      stripStyleForPublic: !!d.stripStyleForPublic,
      publicCardStyle: d.stripStyleForPublic ? null : d.cardStyle || null,
      forkedFrom: d.forkedFrom || null,
      isCollage: !!d.isCollage,
      isUserLocal: true,
      visibility: vis,
      provenance: d.provenance || null,
      title,
      body,
      blocks: d.blocks,
      artifact,
      tags: tags.length ? tags : ["notiz"],
      calmFriendly: true,
      _pinnedTop: true,
      depthFloors: {},
    };

    DATA.cards.forEach((c) => { delete c._pinnedTop; });
    const existingIdx = DATA.cards.findIndex((c) => c.id === saved.id);
    if (existingIdx >= 0) DATA.cards[existingIdx] = saved;
    else DATA.cards.unshift(saved);

    await ENG.saveLocalCard(saved);
    closeCardModal();

    // Jump cleanly to the target pool's Space so the newly saved card is immediately visible at (0,0)!
    const curSp = activeSpace();
    if (!(curSp.sources || []).includes(saved.pool)) {
      const targetSp = state.spaces.find((s) => (s.sources || []).includes(saved.pool));
      if (targetSp) state.activeSpaceId = targetSp.id;
    }
    state.floorZ = 0;
    state.diveStack = [];
    state.cam.x = state.target.x = 0;
    state.cam.y = state.target.y = 0;
    renderGrid("up");
    toast(`Karte lokal gespeichert (${ENG.visibilityLabel(vis)})`);
  }

  $("#btn-gallery-drawer")?.addEventListener("click", () => {
    if (state.galleryDrawerOpen) {
      setGalleryDrawerOpen(false);
    } else if (state.inlineForgeOpen && state.floorZ === 0) {
      closeInBoardForge(true);
    } else {
      openInBoardForge(false);
    }
  });
  $("#btn-gd-close").addEventListener("click", () => setGalleryDrawerOpen(false));
  $("#forge-overlay").addEventListener("click", (e) => {
    if (e.target === $("#forge-overlay")) setGalleryDrawerOpen(false);
  });
  $("#forge-search").addEventListener("input", (e) => {
    state.forgeSearch = e.target.value;
    renderGalleryDrawer();
  });
  $("#forge-doc-select").addEventListener("change", (e) => {
    state.activeForgeId = e.target.value;
    state.activeForgeSecIdx = 0;
    renderGalleryDrawer();
    renderForgeCanvas();
  });
  $("#btn-forge-new").addEventListener("click", () => {
    const nd = {
      id: `forge-${Date.now().toString(36)}`,
      title: "",
      subtitle: "",
      tags: [],
      visibility: "local",
      style: forgeStyleFromActiveDisplayLens(activeSpace().color),
      seeding: true,
      seedCount: 1,
      bricks: [{ type: "text", heading: "", text: "" }],
      citations: [],
      updatedAt: Date.now(),
    };
    state.forgeDocs.unshift(nd);
    state.activeForgeId = nd.id;
    state.forgeCadOpen = false;
    state.openBlockCadIdx = null;
    state.activeForgeSecIdx = 0;
    state.forgeView = "edit";
    ENG.saveForgeDoc(nd);
    renderGalleryDrawer();
    renderForgeCanvas();
    toast("Neues Forge-Dokument lokal angelegt");
  });
  $("#forge-view-switch").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-forge-view]");
    if (!btn) return;
    state.forgeView = btn.dataset.forgeView;
    renderForgeCanvas();
  });
  $("#btn-forge-export").addEventListener("click", async () => {
    const md = ENG.exportForgeMarkdown(ensureForgeDocs());
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(md);
        copied = true;
      }
    } catch {}
    if (!copied) {
      try {
        const ta = document.createElement("textarea");
        ta.value = md;
        ta.style.cssText = "position:fixed;opacity:0";
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand("copy");
        ta.remove();
      } catch {}
    }
    toast(copied ? "Markdown inkl. Quellenverzeichnis kopiert!" : "Markdown generiert");
  });
  if ($("#btn-forge-export-html")) {
    $("#btn-forge-export-html").addEventListener("click", () => {
      downloadActiveForgeHtml5();
    });
  }
  $("#btn-forge-place").addEventListener("click", () => publishForgeDocToGrid(true));
  $("#btn-forge-publish").addEventListener("click", () => publishForgeDocToGrid(false));
  $("#btn-pb-auto").addEventListener("click", () => publishForgeDocToGrid(false));
  $("#btn-pb-cancel").addEventListener("click", () => {
    setPlacingCardMode(null);
    renderGrid();
    toast("Platziermodus beendet");
  });

  $("#gd-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-gd-tab]");
    if (!btn) return;
    state.galleryTab = btn.dataset.gdTab;
    renderGalleryDrawer();
  });
  $("#gd-list").addEventListener("click", (e) => {
    if (e.target.closest("[data-forge-import-all-clips]")) {
      const n = importAllClipsIntoForge(true);
      if (n > 0) toast(`${n} Clips in den Artikel übernommen!`);
      return;
    }
    const dropClipBtn = e.target.closest("[data-forge-drop-clip]");
    if (dropClipBtn) {
      const idx = Number(dropClipBtn.dataset.forgeDropClip);
      const sn = (state.collageTray || [])[idx];
      if (sn && importClipSnippetIntoForge(sn)) {
        state.collageTray.splice(idx, 1);
        updateCollageBadge();
        renderGalleryDrawer();
        renderForgeCanvas();
        renderGrid();
        toast("Clip inkl. Provenienz in Artikel eingefügt!");
      }
      return;
    }
    const rmClipBtn = e.target.closest("[data-forge-rm-clip]");
    if (rmClipBtn) {
      state.collageTray.splice(Number(rmClipBtn.dataset.forgeRmClip), 1);
      updateCollageBadge();
      renderGalleryDrawer();
      renderGrid();
      return;
    }
    const dropBtn = e.target.closest("[data-forge-drop]");
    if (dropBtn) {
      dropCardAsBrickIntoForge(dropBtn.dataset.forgeDrop);
      return;
    }
    const cite = e.target.closest("[data-forge-cite]");
    if (cite) {
      citeItemInForge(cite.dataset.forgeCite);
      return;
    }
    const cmpBtn = e.target.closest("[data-gd-compare]");
    if (cmpBtn) {
      const bid = cmpBtn.dataset.gdCompare;
      setGalleryDrawerOpen(false);
      openDeltaCompare(`album::${bid}`, true);
      return;
    }
    const fly = e.target.closest("[data-gd-fly]");
    if (fly) {
      flyToSavedOrTrailItem(fly.dataset.gdFly, fly.dataset.gdSp);
      return;
    }
    const uns = e.target.closest("[data-gd-unsave]");
    if (uns) {
      const bid = uns.dataset.gdUnsave;
      delete state.savedByBaseId[bid];
      ENG.deleteGalleryItem(bid);
      updateGalleryBadge();
      renderGalleryDrawer();
      renderGrid();
    }
  });

  // HTML5 Drag & Drop: drag ANY Fund-Lager card from left OR reorder Bricks on right!
  $("#gd-list").addEventListener("dragstart", (e) => {
    const card = e.target.closest("[data-drag-shelf-id]");
    if (!card) return;
    state.dragForgeState = { kind: "shelf", baseId: card.dataset.dragShelfId };
    try { e.dataTransfer.setData("text/plain", card.dataset.dragShelfId); } catch {}
  });
  $("#gd-list").addEventListener("dragend", () => {
    state.dragForgeState = null;
    $("#forge-canvas").classList.remove("drag-over-canvas");
    $$("#forge-canvas .brick-card").forEach((el) => el.classList.remove("drop-target"));
  });
  // Arm brick drag EXCLUSIVELY when grabbing the ⋮⋮ handle so sliders, inputs & CAD panels NEVER hijack into block drag!
  $("#forge-canvas").addEventListener("pointerdown", (e) => {
    const handle = e.target.closest(".brick-handle");
    $$("#forge-canvas .brick-card").forEach((el) => el.removeAttribute("draggable"));
    if (handle) {
      const bc = handle.closest("[data-brick-idx]");
      if (bc) bc.setAttribute("draggable", "true");
    }
  });
  window.addEventListener("pointerup", () => {
    $$("#forge-canvas .brick-card[draggable]").forEach((el) => el.removeAttribute("draggable"));
  });
  $("#forge-canvas").addEventListener("dragstart", (e) => {
    if (e.target.closest("input, textarea, select, button, label, .brick-cad-panel")) {
      e.preventDefault();
      return;
    }
    const gf = e.target.closest("[data-gal-frame]");
    if (gf) {
      e.stopPropagation();
      const [bi, ii] = gf.dataset.galFrame.split(":").map(Number);
      state.dragForgeState = { kind: "frame", bi, ii };
      gf.classList.add("is-dragging");
      try { e.dataTransfer.setData("text/plain", gf.dataset.galFrame); } catch {}
      return;
    }
    const bc = e.target.closest("[data-brick-idx]");
    if (!bc || bc.getAttribute("draggable") !== "true") {
      e.preventDefault();
      return;
    }
    state.dragForgeState = { kind: "brick", idx: Number(bc.dataset.brickIdx) };
    bc.classList.add("is-dragging");
    try { e.dataTransfer.setData("text/plain", String(bc.dataset.brickIdx)); } catch {}
  });
  $("#forge-canvas").addEventListener("dragend", () => {
    state.dragForgeState = null;
    $("#forge-canvas").classList.remove("drag-over-canvas");
    $$("#forge-canvas .brick-card").forEach((el) => {
      el.classList.remove("is-dragging", "drop-target");
      el.removeAttribute("draggable");
    });
    $$("#forge-canvas .bg-frame").forEach((el) => el.classList.remove("is-dragging", "frame-drop-target"));
  });
  $("#forge-canvas").addEventListener("dragover", (e) => {
    if (!state.dragForgeState) return;
    e.preventDefault();
    if (state.dragForgeState.kind === "frame") {
      const gf = e.target.closest("[data-gal-frame]");
      $$("#forge-canvas .bg-frame").forEach((el) => el.classList.toggle("frame-drop-target", el === gf));
      return;
    }
    $("#forge-canvas").classList.add("drag-over-canvas");
    const bc = e.target.closest("[data-brick-idx]");
    $$("#forge-canvas .brick-card").forEach((el) => el.classList.toggle("drop-target", el === bc));
  });
  $("#forge-canvas").addEventListener("dragleave", (e) => {
    if (e.target === $("#forge-canvas")) $("#forge-canvas").classList.remove("drag-over-canvas");
  });
  $("#forge-canvas").addEventListener("drop", (e) => {
    if (!state.dragForgeState) return;
    e.preventDefault();
    const drag = state.dragForgeState;
    state.dragForgeState = null;
    $("#forge-canvas").classList.remove("drag-over-canvas");
    $$("#forge-canvas .bg-frame").forEach((el) => el.classList.remove("is-dragging", "frame-drop-target"));

    if (drag.kind === "frame") {
      const gf = e.target.closest("[data-gal-frame]");
      if (gf) {
        const [tbi, tii] = gf.dataset.galFrame.split(":").map(Number);
        const doc = ensureForgeDocs();
        if (tbi === drag.bi && tii !== drag.ii && doc.bricks[tbi] && Array.isArray(doc.bricks[tbi].items)) {
          const [moved] = doc.bricks[tbi].items.splice(drag.ii, 1);
          doc.bricks[tbi].items.splice(tii, 0, moved);
          persistActiveForgeDoc();
          renderForgeCanvas();
        }
      }
      return;
    }

    const targetBrick = e.target.closest("[data-brick-idx]");
    const targetIdx = targetBrick ? Number(targetBrick.dataset.brickIdx) : null;

    if (drag.kind === "shelf") {
      dropCardAsBrickIntoForge(drag.baseId, targetIdx);
      return;
    }
    if (drag.kind === "brick" && targetIdx !== null && targetIdx !== drag.idx) {
      const doc = ensureForgeDocs();
      const [movedBrick] = doc.bricks.splice(drag.idx, 1);
      doc.bricks.splice(targetIdx, 0, movedBrick);
      persistActiveForgeDoc();
      renderForgeCanvas();
    }
  });

  $("#forge-canvas").addEventListener("click", async (e) => {
    const doc = ensureForgeDocs();
    const cmpBtn = e.target.closest("[data-gd-compare]");
    if (cmpBtn) {
      const bid = cmpBtn.dataset.gdCompare;
      setGalleryDrawerOpen(false);
      openDeltaCompare(`album::${bid}`, true);
      return;
    }
    const fly = e.target.closest("[data-gd-fly]");
    if (fly) {
      flyToSavedOrTrailItem(fly.dataset.gdFly, fly.dataset.gdSp);
      return;
    }
    const fPlay = e.target.closest("[data-forge-play]");
    if (fPlay) {
      const bi = Number(fPlay.dataset.forgePlay);
      const b = doc.bricks[bi];
      if (b) ENG.togglePlayAudio(`forge::${doc.id}::${bi}`, b);
      return;
    }
    if (e.target.closest("#btn-reader-calm")) {
      state.forgeReaderCalm = !state.forgeReaderCalm;
      renderForgeCanvas();
      return;
    }
    if (e.target.closest("#btn-forge-seed")) {
      doc.seeding = !doc.seeding;
      doc.seedCount = doc.seeding ? Math.max(1, (doc.seedCount || 0) + 1) : Math.max(0, (doc.seedCount || 1) - 1);
      persistActiveForgeDoc();
      renderForgeCanvas();
      toast(doc.seeding ? "Mit-Seeden aktiv — dein Gerät stärkt diesen Schwarm" : "Mit-Seeden pausiert");
      return;
    }
    if (e.target.closest("#btn-toggle-doc-cad")) {
      state.forgeCadOpen = !state.forgeCadOpen;
      renderForgeCanvas();
      return;
    }
    const bCad = e.target.closest("[data-brick-cad]");
    if (bCad) {
      const bi = Number(bCad.dataset.brickCad);
      state.openBlockCadIdx = state.openBlockCadIdx === bi ? null : bi;
      renderForgeCanvas();
      return;
    }
    const bcAlign = e.target.closest("[data-bcad-align]");
    if (bcAlign) {
      const [bi, align] = bcAlign.dataset.bcadAlign.split(":");
      const b = doc.bricks[Number(bi)];
      if (b) {
        b.cad = { ...(b.cad || {}), align };
        persistActiveForgeDoc();
        renderForgeCanvas();
      }
      return;
    }
    const bcPat = e.target.closest("[data-bcad-pat]");
    if (bcPat) {
      const [bi, pattern] = bcPat.dataset.bcadPat.split(":");
      const b = doc.bricks[Number(bi)];
      if (b) {
        b.cad = { ...(b.cad || {}), pattern };
        persistActiveForgeDoc();
        renderForgeCanvas();
      }
      return;
    }
    const bcReset = e.target.closest("[data-bcad-reset]");
    if (bcReset) {
      const b = doc.bricks[Number(bcReset.dataset.bcadReset)];
      if (b) {
        delete b.cad;
        persistActiveForgeDoc();
        renderForgeCanvas();
      }
      return;
    }
    if (e.target.closest("#btn-save-style")) {
      const lbl = doc.style.stamp || shortLabel(doc.title || "Mein Stil", 18);
      saveStyleToDrawer(lbl, doc.style);
      renderForgeCanvas();
      toast(`Stil „${lbl}“ in deiner persönlichen Stil-Schublade gemerkt!`);
      return;
    }
    if (e.target.closest("#btn-random-style")) {
      doc.style = { ...doc.style, ...generateRandomFreeStyle() };
      persistActiveForgeDoc();
      renderForgeCanvas();
      return;
    }
    if (e.target.closest("#btn-reset-style")) {
      doc.style = { ...BASE_CLEAN_STYLE, width: doc.style.width || "magazine" };
      persistActiveForgeDoc();
      renderForgeCanvas();
      return;
    }
    const delSaved = e.target.closest("[data-del-saved-style]");
    if (delSaved) {
      e.stopPropagation();
      state.savedStyles = state.savedStyles.filter((s) => s.id !== delSaved.dataset.delSavedStyle);
      persistSavedStyles();
      renderForgeCanvas();
      return;
    }
    const applySaved = e.target.closest("[data-apply-saved-style]");
    if (applySaved) {
      const hit = state.savedStyles.find((s) => s.id === applySaved.dataset.applySavedStyle);
      if (hit) {
        doc.style = { ...doc.style, ...normalizeCardStyle(hit.style) };
        persistActiveForgeDoc();
        renderForgeCanvas();
      }
      return;
    }
    const oPat = e.target.closest("[data-opus-pattern]");
    if (oPat) { doc.style.pattern = oPat.dataset.opusPattern; persistActiveForgeDoc(); renderForgeCanvas(); return; }
    const oBdr = e.target.closest("[data-opus-border]");
    if (oBdr) { doc.style.border = oBdr.dataset.opusBorder; persistActiveForgeDoc(); renderForgeCanvas(); return; }
    const oFn = e.target.closest("[data-opus-font]");
    if (oFn) {
      doc.style.font = oFn.dataset.opusFont;
      doc.style.customFontCid = null;
      doc.style.customFontFamily = "";
      doc.style.customFontLabel = "";
      persistActiveForgeDoc();
      renderForgeCanvas();
      return;
    }
    const oCf = e.target.closest("[data-opus-cfont]");
    if (oCf) {
      const hit = state.customFonts.find((f) => f.cid === oCf.dataset.opusCfont);
      if (hit) {
        await hydrateCustomFontEntry(hit);
        doc.style.customFontCid = hit.cid;
        doc.style.customFontFamily = hit.family;
        doc.style.customFontLabel = hit.label;
        persistActiveForgeDoc();
        renderForgeCanvas();
      }
      return;
    }
    const oWd = e.target.closest("[data-opus-width]");
    if (oWd) { doc.style.width = oWd.dataset.opusWidth; persistActiveForgeDoc(); renderForgeCanvas(); return; }
    const oTm = e.target.closest("[data-opus-tmode]");
    if (oTm) { doc.style.tileMode = oTm.dataset.opusTmode; persistActiveForgeDoc(); renderForgeCanvas(); return; }
    const oBgFit = e.target.closest("[data-opus-bgfit]");
    if (oBgFit) { doc.style.bgImageFit = oBgFit.dataset.opusBgfit; persistActiveForgeDoc(); renderForgeCanvas(); return; }
    if (e.target.closest("#btn-opus-bgimg-clear")) {
      doc.style.bgImageBlobCid = null;
      doc.style.bgImageUrl = "";
      persistActiveForgeDoc();
      renderForgeCanvas();
      toast("Hintergrundbild entfernt");
      return;
    }
    if (e.target.closest("#btn-stamp-tilt")) {
      doc.style.stampTilt = doc.style.stampTilt === "tilt" ? "flat" : "tilt";
      persistActiveForgeDoc();
      renderForgeCanvas();
      return;
    }

    const fVis = e.target.closest("[data-forge-vis]");
    if (fVis && !fVis.disabled) {
      doc.visibility = fVis.dataset.forgeVis;
      persistActiveForgeDoc();
      renderForgeCanvas();
      return;
    }
    const addB = e.target.closest("[data-add-fbrick]");
    if (addB) {
      const kind = addB.dataset.addFbrick;
      const defaults = {
        text: { type: "text", heading: "", text: "" },
        gallery: { type: "gallery", layout: "strip", items: [{ svgScene: "sketch", caption: "Neues Bild" }] },
        audio: { type: "audio", label: "Eigener Track / Release", durationSec: 90, startSec: 0, endSec: 30, synthPreset: "tape" },
        quote: { type: "quote", text: "", originAuthor: "Eigenes Zitat" },
        steps: { type: "steps", heading: "Workflow-Schritte", steps: ["Schritt 1"], tools: ["Blender", "Scribus"] },
        code: { type: "code", lang: "rust", code: "" },
      };
      doc.bricks.push(defaults[kind] || defaults.text);
      persistActiveForgeDoc();
      renderForgeCanvas();
      return;
    }
    const bSpan = e.target.closest("[data-brick-span]");
    if (bSpan) {
      const bi = Number(bSpan.dataset.brickSpan);
      if (doc.bricks[bi]) {
        doc.bricks[bi].span = doc.bricks[bi].span === "half" ? "full" : "half";
        persistActiveForgeDoc();
        renderForgeCanvas();
      }
      return;
    }
    const bMv = e.target.closest("[data-brick-mv]");
    if (bMv) {
      const bi = Number(bMv.dataset.bi);
      const t = bi + Number(bMv.dataset.brickMv);
      if (t >= 0 && t < doc.bricks.length) {
        [doc.bricks[bi], doc.bricks[t]] = [doc.bricks[t], doc.bricks[bi]];
        persistActiveForgeDoc();
        renderForgeCanvas();
      }
      return;
    }
    const bDel = e.target.closest("[data-brick-del]");
    if (bDel && doc.bricks.length > 1) {
      doc.bricks.splice(Number(bDel.dataset.brickDel), 1);
      persistActiveForgeDoc();
      renderForgeCanvas();
      return;
    }
    const gLay = e.target.closest("[data-gal-lay]");
    if (gLay) {
      const [bi, lay] = gLay.dataset.galLay.split(":");
      if (doc.bricks[Number(bi)]) {
        doc.bricks[Number(bi)].layout = lay;
        persistActiveForgeDoc();
        renderForgeCanvas();
      }
      return;
    }
    const gMv = e.target.closest("[data-gal-mv]");
    if (gMv) {
      const [bi, ii, delta] = gMv.dataset.galMv.split(":").map(Number);
      const arr = doc.bricks[bi] && doc.bricks[bi].items;
      const target = ii + delta;
      if (arr && target >= 0 && target < arr.length) {
        [arr[ii], arr[target]] = [arr[target], arr[ii]];
        persistActiveForgeDoc();
        renderForgeCanvas();
      }
      return;
    }
    const gRm = e.target.closest("[data-gal-rm]");
    if (gRm) {
      const [bi, ii] = gRm.dataset.galRm.split(":").map(Number);
      if (doc.bricks[bi] && doc.bricks[bi].items && doc.bricks[bi].items.length > 1) {
        doc.bricks[bi].items.splice(ii, 1);
        persistActiveForgeDoc();
        renderForgeCanvas();
      }
      return;
    }
    if (e.target.closest("#btn-forge-del-doc") && state.forgeDocs.length > 1) {
      const id = doc.id;
      state.forgeDocs = state.forgeDocs.filter((d) => d.id !== id);
      state.activeForgeId = state.forgeDocs[0].id;
      await ENG.deleteForgeDoc(id);
      renderGalleryDrawer();
      renderForgeCanvas();
      toast("Forge-Dokument gelöscht");
      return;
    }
    const rmBib = e.target.closest("[data-rm-bib]");
    if (rmBib) {
      doc.citations.splice(Number(rmBib.dataset.rmBib), 1);
      persistActiveForgeDoc();
      renderGalleryDrawer();
      renderForgeCanvas();
    }
  });

  $("#forge-canvas").addEventListener("input", (e) => {
    const doc = ensureForgeDocs();
    if (e.target.id === "forge-title-inp") {
      doc.title = e.target.value;
      const opt = $(`#forge-doc-select option[value="${CSS.escape(doc.id)}"]`);
      if (opt) opt.textContent = shortLabel(doc.title || "Unbenannt", 32);
      const miniTitle = $("#ftm-title");
      if (miniTitle) miniTitle.textContent = doc.title || "Unbenannter Beitrag";
    } else if (e.target.id === "forge-sub-inp") {
      doc.subtitle = e.target.value;
    } else if (e.target.id === "opus-bg-inp" || e.target.id === "opus-ink-inp" || e.target.id === "opus-accent-inp") {
      const prop = e.target.id === "opus-bg-inp" ? "bg" : e.target.id === "opus-ink-inp" ? "ink" : "accent";
      doc.style[prop] = e.target.value;
      const cssVar = `--cs-${prop}`;
      const sheet = $("#forge-canvas .opus-sheet");
      const mini = $("#forge-tile-mini");
      if (sheet) sheet.style.setProperty(cssVar, e.target.value);
      if (mini) mini.style.setProperty(cssVar, e.target.value);
    } else if (e.target.id === "opus-stamp-inp") {
      doc.style.stamp = e.target.value.slice(0, 24);
      const stEl = $("#ftm-stamp");
      if (stEl) {
        stEl.textContent = doc.style.stamp;
        stEl.classList.toggle("hidden", !doc.style.stamp);
      }
    } else if (e.target.id === "opus-cad-stampAngle") {
      doc.style.stampAngle = clamp(Number(e.target.value || 0), -18, 18);
      doc.style.stampTilt = Math.abs(doc.style.stampAngle) > 0.5 ? "tilt" : "flat";
      const lbl = e.target.previousElementSibling;
      if (lbl) lbl.textContent = `${doc.style.stampAngle}°`;
      const stEl = $("#ftm-stamp");
      if (stEl) stEl.style.transform = `rotate(${doc.style.stampAngle}deg)`;
    } else if (e.target.id === "opus-cad-bgdim") {
      doc.style.bgImageDim = clamp(Number(e.target.value || 0), 0, 85);
      const lbl = e.target.previousElementSibling;
      if (lbl) lbl.textContent = `Dim ${doc.style.bgImageDim}%`;
      const sheet = $("#forge-canvas .opus-sheet");
      const mini = $("#forge-tile-mini");
      if (sheet) sheet.style.setProperty("--cs-bg-dim", `${doc.style.bgImageDim}%`);
      if (mini) mini.style.setProperty("--cs-bg-dim", `${doc.style.bgImageDim}%`);
    } else if (e.target.dataset.cadNum) {
      const key = e.target.dataset.cadNum;
      doc.style[key] = Number(e.target.value);
      const valEl = $(`#cad-val-${key}`);
      if (valEl) {
        valEl.textContent =
          key === "lineHeight" ? String(doc.style[key]) : key === "tracking" ? `${doc.style[key]}em` : `${doc.style[key]}px`;
      }
      const sheet = $("#forge-canvas .opus-sheet");
      if (sheet) sheet.setAttribute("style", buildSheetInlineStyle(doc.style));
      const mini = $("#forge-tile-mini");
      if (mini) mini.setAttribute("style", buildTileCustomCssVars(doc.style));
    } else if (e.target.id === "opus-custom-css") {
      doc.style.customCss = e.target.value.slice(0, 600);
      const sheet = $("#forge-canvas .opus-sheet");
      if (sheet) sheet.setAttribute("style", buildSheetInlineStyle(doc.style));
      const mini = $("#forge-tile-mini");
      if (mini) mini.setAttribute("style", buildTileCustomCssVars(doc.style));
    } else if (e.target.dataset.bcadColor) {
      const bi = Number(e.target.dataset.bi);
      const b = doc.bricks[bi];
      if (b) {
        b.cad = { ...(b.cad || {}), [e.target.dataset.bcadColor]: e.target.value };
        const bodyEl = $(`#forge-canvas .brick-card[data-brick-idx="${bi}"] .brick-preview-body`);
        if (bodyEl) {
          const bc = buildBlockCadRender(b);
          bodyEl.className = `brick-preview-body ${bc.cls}`;
          bodyEl.setAttribute("style", bc.style);
        }
      }
    } else if (e.target.dataset.bcadNum) {
      const bi = Number(e.target.dataset.bi);
      const b = doc.bricks[bi];
      if (b) {
        b.cad = { ...(b.cad || {}), [e.target.dataset.bcadNum]: Number(e.target.value) };
        const lbl = e.target.previousElementSibling && e.target.previousElementSibling.lastElementChild;
        if (lbl) {
          const k = e.target.dataset.bcadNum;
          lbl.textContent = k === "rotate" ? `${b.cad[k]}°` : k === "opacity" ? `${b.cad[k]}%` : `${b.cad[k]}px`;
        }
        const bodyEl = $(`#forge-canvas .brick-card[data-brick-idx="${bi}"] .brick-preview-body`);
        if (bodyEl) bodyEl.setAttribute("style", buildBlockCadRender(b).style);
      }
    } else if (e.target.dataset.bcadCss !== undefined) {
      const bi = Number(e.target.dataset.bcadCss);
      const b = doc.bricks[bi];
      if (b) {
        b.cad = { ...(b.cad || {}), customCss: e.target.value.slice(0, 600) };
        const bodyEl = $(`#forge-canvas .brick-card[data-brick-idx="${bi}"] .brick-preview-body`);
        if (bodyEl) bodyEl.setAttribute("style", buildBlockCadRender(b).style);
      }
    } else if (e.target.id === "forge-tags-inp") {
      doc.tags = parseTagInput(e.target.value);
      const ring = buildTileRing({ tags: doc.tags, color: doc.style.accent }, flattenedTags(activeSpace()));
      const av = $("#forge-canvas .forge-article-head .t-av");
      if (av) { av.style.setProperty("--ring", ring.css); av.title = ring.tooltip; }
    } else if (e.target.dataset.brickField) {
      const bi = Number(e.target.dataset.bi);
      state.activeForgeSecIdx = bi;
      if (doc.bricks[bi]) doc.bricks[bi][e.target.dataset.brickField] = e.target.value;
    } else if (e.target.dataset.brickSteps !== undefined) {
      const bi = Number(e.target.dataset.brickSteps);
      if (doc.bricks[bi]) doc.bricks[bi].steps = e.target.value.split(/\r?\n/);
    } else if (e.target.dataset.brickTools !== undefined) {
      const bi = Number(e.target.dataset.brickTools);
      if (doc.bricks[bi]) doc.bricks[bi].tools = e.target.value.split(",").map((x) => x.trim()).filter(Boolean);
    } else if (e.target.dataset.galCap) {
      const [bi, ii] = e.target.dataset.galCap.split(":").map(Number);
      if (doc.bricks[bi] && doc.bricks[bi].items && doc.bricks[bi].items[ii]) {
        doc.bricks[bi].items[ii].caption = e.target.value;
      }
    } else if (e.target.dataset.bibNote !== undefined) {
      const bi = Number(e.target.dataset.bibNote);
      if (doc.citations[bi]) doc.citations[bi].note = e.target.value;
    }
    persistActiveForgeDoc();
  });

  $("#forge-canvas").addEventListener("change", async (e) => {
    const doc = ensureForgeDocs();
    if (e.target.id === "opus-font-upload" && e.target.files && e.target.files[0]) {
      const entry = await uploadCustomFontFile(e.target.files[0]);
      if (!entry) return;
      doc.style.customFontCid = entry.cid;
      doc.style.customFontFamily = entry.family;
      doc.style.customFontLabel = entry.label;
      persistActiveForgeDoc();
      renderForgeCanvas();
      toast(`Eigene Schrift „${entry.label}“ lokal in IndexedDB geladen!`);
      return;
    }
    if (e.target.id === "opus-bgimg-upload" && e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      const cid = makeCid("bg:" + file.name + file.size + Date.now() + Math.random());
      const url = await ENG.putBlob(cid, file, { name: file.name, type: file.type });
      state.blobUrls[cid] = url;
      doc.style.bgImageBlobCid = cid;
      persistActiveForgeDoc();
      renderForgeCanvas();
      toast(`Hintergrundbild „${shortLabel(file.name, 22)}“ lokal in IndexedDB hinterlegt!`);
      return;
    }
    const gUp = e.target.closest("[data-gal-upload]");
    if (gUp && gUp.files && gUp.files.length) {
      const bi = Number(gUp.dataset.galUpload);
      const b = doc.bricks[bi];
      if (!b) return;
      b.items ||= [];
      const files = Array.from(gUp.files).slice(0, 10);
      for (const file of files) {
        const cid = makeCid(file.name + file.size + Date.now() + Math.random());
        const url = await ENG.putBlob(cid, file, { name: file.name, type: file.type });
        state.blobUrls[cid] = url;
        b.items.push({ blobCid: cid, caption: file.name.replace(/\.[^.]+$/, "") });
      }
      persistActiveForgeDoc();
      renderForgeCanvas();
      toast(`${files.length} Bild(er) lokal in IndexedDB zur Reihe hinzugefügt`);
      return;
    }
    const aUp = e.target.closest("[data-forge-audio]");
    if (aUp && aUp.files && aUp.files[0]) {
      const file = aUp.files[0];
      const bi = Number(aUp.dataset.forgeAudio);
      const meta = await ENG.decodeAudioFileMeta(file);
      const cid = makeCid(file.name + file.size + Date.now());
      const url = await ENG.putBlob(cid, file, { name: file.name, type: file.type });
      state.blobUrls[cid] = url;
      const b = doc.bricks[bi];
      if (b) {
        b.blobCid = cid;
        b.label = file.name.replace(/\.[^.]+$/, "");
        b.durationSec = meta.durationSec;
        b.peaks = meta.peaks;
        b.startSec = 0;
        b.endSec = Math.min(meta.durationSec, 45);
      }
      persistActiveForgeDoc();
      renderForgeCanvas();
      toast(`Audio „${file.name}“ lokal in IndexedDB hinterlegt`);
    }
  });

  // ==================== KIOSK & PLAYLISTS EVENT WIRING ====================
  $("#btn-kiosk-drawer")?.addEventListener("click", () => setKioskDrawerOpen(!state.kioskDrawerOpen));
  $("#btn-kd-drawer-close").addEventListener("click", () => setKioskDrawerOpen(false));
  $("#btn-kd-run-space").addEventListener("click", () => startKiosk("space"));
  $("#btn-pl-play").addEventListener("click", () => startKiosk("playlist"));
  $("#pl-select").addEventListener("change", (e) => {
    state.activePlaylistId = e.target.value;
    renderKioskDrawer();
  });
  $("#pl-name-inp").addEventListener("input", (e) => {
    const pl = activePlaylist();
    pl.name = e.target.value.slice(0, 40) || "Playlist";
    persistPlaylists();
    const opt = $(`#pl-select option[value="${CSS.escape(pl.id)}"]`);
    if (opt) opt.textContent = `${shortLabel(pl.name, 26)} (${(pl.items || []).length})`;
  });
  $("#btn-pl-new").addEventListener("click", () => {
    const np = { id: `pl-${Date.now().toString(36)}`, name: `Tour ${state.playlists.length + 1}`, items: [] };
    state.playlists.unshift(np);
    state.activePlaylistId = np.id;
    persistPlaylists();
    renderKioskDrawer();
    $("#pl-name-inp").focus();
    $("#pl-name-inp").select();
  });
  $("#btn-pl-delete").addEventListener("click", () => {
    if (state.playlists.length <= 1) return;
    const id = activePlaylist().id;
    state.playlists = state.playlists.filter((p) => p.id !== id);
    state.activePlaylistId = state.playlists[0].id;
    persistPlaylists();
    renderKioskDrawer();
    toast("Playlist gelöscht");
  });
  $("#btn-pl-add-center").addEventListener("click", () => {
    const near = nearestTileToWorld(state.cam.x, state.cam.y);
    const candidate = near && !near.isClearing ? near : state.currentTiles.find((t) => !t.isClearing);
    if (!candidate) {
      toast("Keine Karte in der Mitte gefunden");
      return;
    }
    const pl = activePlaylist();
    if (!(pl.items || []).includes(candidate.baseId)) {
      pl.items.push(candidate.baseId);
      persistPlaylists();
      renderKioskDrawer();
      toast(`„${shortLabel(candidate.title, 24)}“ zu „${pl.name}“ hinzugefügt`);
    } else {
      toast("Diese Karte ist schon in der Playlist");
    }
  });
  $("#pl-items").addEventListener("click", (e) => {
    const pl = activePlaylist();
    const go = e.target.closest("[data-pl-go]");
    if (go) {
      flyToSavedOrTrailItem(go.dataset.plGo, "");
      return;
    }
    const mv = e.target.closest("[data-pl-mv]");
    if (mv) {
      const [i, d] = mv.dataset.plMv.split(":").map(Number);
      const t = i + d;
      if (t >= 0 && t < pl.items.length) {
        [pl.items[i], pl.items[t]] = [pl.items[t], pl.items[i]];
        persistPlaylists();
        renderKioskDrawer();
      }
      return;
    }
    const rm = e.target.closest("[data-pl-rm]");
    if (rm) {
      pl.items.splice(Number(rm.dataset.plRm), 1);
      persistPlaylists();
      renderKioskDrawer();
    }
  });
  $("#btn-kd-prev").addEventListener("click", () => gotoKioskStop(state.kiosk.idx - 1));
  $("#btn-kd-next").addEventListener("click", () => gotoKioskStop(state.kiosk.idx + 1));
  $("#btn-kd-playpause").addEventListener("click", () => (state.kiosk.paused ? resumeKiosk() : pauseKiosk(false)));
  $("#btn-kd-stop").addEventListener("click", stopKiosk);
  $("#btn-kd-audio").addEventListener("click", () => {
    state.kiosk.autoAudio = !state.kiosk.autoAudio;
    if (!state.kiosk.autoAudio) ENG.stopAudio();
    updateKioskDockUi();
  });
  $("#kd-speed-switch").addEventListener("click", (e) => {
    const b = e.target.closest("[data-kd-sec]");
    if (!b) return;
    state.kiosk.secPerStop = Number(b.dataset.kdSec || 7);
    state.kiosk.stopStartedAt = Date.now();
    updateKioskDockUi();
  });

  $("#btn-archive-drawer")?.addEventListener("click", () => setArchiveDrawerOpen(!state.archiveDrawerOpen));
  $("#btn-ad-close").addEventListener("click", () => setArchiveDrawerOpen(false));
  $("#ad-presets").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-ad-preset]");
    if (!btn) return;
    const pr = ENG.ARCHIVE_PRESETS.find((x) => x.id === btn.dataset.adPreset);
    if (!pr) return;
    $("#ad-query").value = pr.query;
    $("#ad-mediatype").value = pr.mediatype;
    $("#ad-year-from").value = pr.yearFrom;
    $("#ad-year-to").value = pr.yearTo;
    $("#ad-cluster").value = pr.cluster;
    runArchiveHarvest();
  });
  $("#ad-form").addEventListener("submit", runArchiveHarvest);

  $("#btn-new-card")?.addEventListener("click", () => openCardEditor(null));
  $("#card-modal-backdrop").addEventListener("click", (e) => {
    if (e.target === $("#card-modal-backdrop")) closeCardModal();
  });

  // Floating Text-Selection Popover inside Reader — works BOTH on the unfolded 2D Board card AND in Modal!
  let selDebounceId = null;
  const scheduleInspectSelection = (delay = 40) => {
    clearTimeout(selDebounceId);
    selDebounceId = setTimeout(inspectReaderSelection, delay);
  };
  for (const el of [$("#card-modal"), $("#grid-tiles")]) {
    if (!el) continue;
    el.addEventListener("mouseup", () => { if (activeReaderCard()) scheduleInspectSelection(15); });
    el.addEventListener("touchend", () => { if (activeReaderCard()) scheduleInspectSelection(80); });
    el.addEventListener("keyup", () => { if (activeReaderCard()) scheduleInspectSelection(30); });
  }
  document.addEventListener("scroll", () => { if (state.modalSelection) hideSelectionPopover(); }, true);
  document.addEventListener("selectionchange", () => {
    if (!activeReaderCard()) return;
    scheduleInspectSelection(90);
  });
  window.addEventListener("resize", hideSelectionPopover);

  function dropQuoteOntoTable(card, passageText = "") {
    if (!card) return;
    const text = shortLabel(String(passageText || card.title || card.body || "").trim(), 220);
    const author = cleanCardSourceName(card.author || card.cluster || "");
    closeCardModal();
    closeUnfoldedCard(false);
    const newCard = spawnInPlaceTiledCardNearCamera();
    if (newCard && newCard.layout && newCard.layout.root) {
      const leaf = bspCollectLeaves(newCard.layout.root)[0];
      if (leaf) {
        leaf.kind = "quote";
        leaf.text = text;
        leaf.originBaseId = card.baseId || card.id;
        leaf.originAuthor = author;
        leaf.originTitle = card.title || "";
        leaf.originCid = card.cid || "";
        syncBspCardSummary(newCard, true);
        renderGrid();
      }
    }
    toast(`Zitat aus „${shortLabel(author || card.title, 24)}“ auf den Tisch gelegt`);
  }

  function remixCardOntoTable(card) {
    if (!card) return;
    const base = DATA.cards.find((x) => x.id === (card.baseId || card.id)) || card;
    const author = cleanCardSourceName(base.author || base.cluster || "Original");
    const origCid = base.cid || makeCid((base.id || "") + (base.title || ""));
    const origVis = base.visibility || (base.pool === "freunde" ? "e2ee" : "public");
    const blks = buildBlocksFallback(base);
    const imgBlk = blks.find((b) => (b.type === "image" || b.type === "linked-photo") && (b.imageUrl || b.blobCid));
    const coreTxt = shortLabel(
      String(base.body || (blks.find((b) => b.type === "text" || b.type === "quote") || {}).text || base.title || "").replace(/[*`>]/g, "").trim(),
      130
    );

    closeCardModal();
    closeUnfoldedCard(false);
    const newCard = spawnInPlaceTiledCardNearCamera();
    if (!newCard || !newCard.layout) return;

    newCard.title = base.title || "Remix";
    newCard.tags = [...(base.tags || [])].slice(0, 6);
    newCard.forkedFrom = {
      baseId: base.id,
      cid: origCid,
      author,
      title: base.title || "",
      color: base.color || "#368470",
      cluster: base.cluster || "Original",
    };
    newCard.provenance = [
      {
        originBaseId: base.id,
        originCid: origCid,
        originAuthor: author,
        originCluster: base.cluster || "",
        originColor: base.color || "#368470",
        originTitle: base.title || "",
        originVisibility: origVis,
        sliceMode: "fork",
        sliceText: `Remix von „${shortLabel(base.title || author, 48)}“ (${author})`,
      },
    ];
    newCard.isCollage = true;
    // Always keep fresh Remixes on clean white paper (never blindly inherit dark foreign cardStyle!)
    newCard.cardStyle = { bg: "", ink: "", accent: activeSpace().color || "#368470", font: "modern" };

    const srcLeafId = `p-${Date.now().toString(36)}-src`;
    const remixLeafId = `p-${Date.now().toString(36)}-rmx`;
    const imgLeafId = `p-${Date.now().toString(36)}-img`;

    const quoteLeaf = {
      id: srcLeafId,
      kind: "quote",
      text: base.title && coreTxt && !coreTxt.startsWith(base.title.slice(0, 24)) ? `${base.title} — ${coreTxt}` : coreTxt || base.title || "",
      originBaseId: base.id,
      originAuthor: author,
      originTitle: base.title || "",
      originCid: origCid,
      align: "left",
      valign: "top",
    };
    const remixLeaf = {
      id: remixLeafId,
      kind: "text",
      text: "",
      align: "left",
      valign: "top",
    };

    if (imgBlk) {
      const imgLeaf = {
        id: imgLeafId,
        kind: "image",
        imageUrl: imgBlk.imageUrl || null,
        blobCid: imgBlk.blobCid || null,
        fit: "cover",
        text: imgBlk.caption || base.title || "",
        align: "left",
        valign: "top",
      };
      newCard.layout.root = {
        id: `sp-${Date.now().toString(36)}-a`,
        dir: "v",
        ratio: 0.5,
        a: {
          id: `sp-${Date.now().toString(36)}-b`,
          dir: "h",
          ratio: 0.44,
          a: imgLeaf,
          b: quoteLeaf,
        },
        b: remixLeaf,
      };
    } else {
      newCard.layout.root = {
        id: `sp-${Date.now().toString(36)}-a`,
        dir: "v",
        ratio: 0.55,
        a: quoteLeaf,
        b: remixLeaf,
      };
    }

    state.editingTileId = newCard.id;
    state.editingPaneId = remixLeafId;
    state.inPlaceStyleOpen = false;
    syncBspCardSummary(newCard, true);
    renderGrid();
    setTimeout(() => {
      const ta = document.querySelector(`[data-ip-ta="${remixLeafId}"]`);
      if (ta) {
        ta.placeholder = "Dein Remix, Einwand oder Weiterdenken…";
        ta.focus();
      }
    }, 35);
    toast(`Remix von „${shortLabel(author, 20)}“ auf dem Tisch — Original bleibt unberührt`);
  }

  const selPopoverEl = $("#sel-popover");
  if (selPopoverEl) {
    selPopoverEl.addEventListener("mousedown", (e) => {
      e.preventDefault();
    });
    selPopoverEl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-sel-act]");
      const card = activeReaderCard();
      if (!btn || !card || !state.modalSelection) return;
      const act = btn.dataset.selAct;
      const selInfo = { ...state.modalSelection };
      try { window.getSelection().removeAllRanges(); } catch {}
      hideSelectionPopover();

      if (act === "table" || act === "embed" || act === "forge") {
        dropQuoteOntoTable(card, selInfo.text);
      } else if (act === "note" || act === "reply") {
        state.modalReplyBlockIdx = Number.isFinite(selInfo.blockIndex) ? selInfo.blockIndex : 0;
        state.modalReplyCustomPassage = selInfo.text;
        refreshActiveReader();
        setTimeout(() => $("#cm-reply-text")?.focus(), 30);
      } else if (act === "clip") {
        clipSelectedTextToCollage(card, selInfo.text, selInfo.blockIndex);
        refreshActiveReader();
      }
    });
  }

  // Unified Reader Click Handler (runs identically inside In-Board Unfolded Card AND Modal!)
  async function handleReaderClick(e, c, hostKind = "board") {
    if (!c) return false;
    const closeSelf = () => (hostKind === "board" ? closeUnfoldedCard(true) : closeCardModal());
    const closeQuiet = () => {
      if (hostKind === "board") closeUnfoldedCard(false);
      else closeCardModal();
    };
    const rerenderSelf = () => (hostKind === "board" ? renderGrid() : renderCardModal());
    const hostEl = hostKind === "board" ? $("#grid-tiles .tile.is-unfolded") : $("#card-modal");

    const toggleRepBtn = e.target.closest("[data-toggle-repair-link]");
    if (toggleRepBtn) {
      const key = toggleRepBtn.dataset.toggleRepairLink;
      state.repairFormLinkId = state.repairFormLinkId === key ? null : key;
      rerenderSelf();
      return true;
    }
    const submitRepBtn = e.target.closest("[data-submit-repair]");
    if (submitRepBtn) {
      const [baseId, linkId] = submitRepBtn.dataset.submitRepair.split("::");
      const urlInp = hostEl ? hostEl.querySelector("#cm-repair-url-inp") : $("#cm-repair-url-inp");
      const noteInp = hostEl ? hostEl.querySelector("#cm-repair-note-inp") : $("#cm-repair-note-inp");
      const newUrl = (urlInp && urlInp.value.trim()) || "";
      const note = (noteInp && noteInp.value.trim()) || "";
      if (!/^https?:\/\//i.test(newUrl)) {
        toast("Bitte eine vollständige URL mit https:// eingeben");
        return true;
      }
      state.linkRepairsByCard[baseId] ||= [];
      state.linkRepairsByCard[baseId].unshift({
        id: `rep-${Date.now().toString(36)}`,
        linkId,
        by: "Du",
        newUrl,
        note: note || "Neuen funktionierenden Quellen-Link eingetragen.",
        createdAt: Date.now(),
        accepted: false,
        connected: false,
        incoming: false,
      });
      persistLinkRepairs();
      state.repairFormLinkId = null;
      updateTraceBadge();
      rerenderSelf();
      if (state.traceDrawerOpen) renderTraceDrawer();
      toast("Link-Reparatur angehängt — Autor erhält ruhigen Pflege-Hinweis in „Deine Spur“!");
      return true;
    }
    const acceptRepBtn = e.target.closest("[data-accept-repair]");
    if (acceptRepBtn) {
      const [baseId, repId] = acceptRepBtn.dataset.acceptRepair.split("::");
      const list = state.linkRepairsByCard[baseId] || [];
      const hit = list.find((r) => r.id === repId);
      if (hit) {
        for (const r of list) if (r.linkId === hit.linkId) r.accepted = false;
        hit.accepted = true;
        persistLinkRepairs();
        updateTraceBadge();
        rerenderSelf();
        if (state.traceDrawerOpen) renderTraceDrawer();
        toast(`Reparatur von ${hit.by} übernommen — Quelle wieder intakt!`);
      }
      return true;
    }
    const connRepBtn = e.target.closest("[data-connect-repair]");
    if (connRepBtn) {
      const [baseId, repId] = connRepBtn.dataset.connectRepair.split("::");
      const list = state.linkRepairsByCard[baseId] || [];
      const hit = list.find((r) => r.id === repId);
      if (hit) {
        hit.connected = true;
        persistLinkRepairs();
        rerenderSelf();
        if (state.traceDrawerOpen) renderTraceDrawer();
        toast(`Austausch mit ${hit.by} an dieser Karte gestartet (beidseitige E2EE-Anknüpfung)!`);
      }
      return true;
    }
    const jumpEl = e.target.closest("[data-jump-target]");
    if (jumpEl && jumpEl.dataset.jumpTarget) {
      jumpToLinkedPassage(jumpEl.dataset.jumpTarget, jumpEl.dataset.jumpPassage || "", jumpEl.dataset.jumpScope || "passage");
      return true;
    }
    if (e.target.closest("#btn-cm-close") || e.target.closest("#btn-cm-cancel")) {
      closeSelf();
      return true;
    }
    if (e.target.closest("#btn-cm-open-forge") && (c.forgeDocId || (c.layout && c.layout.root))) {
      closeQuiet();
      if (c.layout && c.layout.root) {
        enterInPlaceEdit(c.baseId || c.id, null, { focusZoom: true });
      } else if (c.layout && Array.isArray(c.layout.panes)) {
        state.activeForgeId = c.forgeDocId;
        openFocusEditor(false, { editExisting: true });
      } else {
        state.activeForgeId = c.forgeDocId;
        state.forgeView = "preview";
        setGalleryDrawerOpen(true);
      }
      return true;
    }
    const compPlayBtn = e.target.closest("[data-comp-play]");
    if (compPlayBtn) {
      const key = compPlayBtn.dataset.compPlay;
      const paneId = compPlayBtn.dataset.compPaneId;
      const pane = (c.layout && Array.isArray(c.layout.panes) ? c.layout.panes : []).find((p) => p.id === paneId);
      if (pane) {
        const audioUrl = pane.blobCid ? state.blobUrls[pane.blobCid] : null;
        if (ENG.isAudioPlaying(key)) {
          ENG.stopAudio(true);
        } else {
          ENG.playAudioSlice({ key, audioUrl, startSec: 0, endSec: pane.durationSec || 30, synthPreset: "tape" }, () => refreshActiveReader());
        }
        refreshActiveReader();
      }
      return true;
    }
    if (e.target.closest("#btn-cm-clone-style") && c.cardStyle) {
      const srcAuthor = c.author;
      const cloned = normalizeCardStyle(c.cardStyle);
      const doc = ensureForgeDocs();
      doc.style = { ...doc.style, ...cloned };
      saveStyleToDrawer(cloned.stamp || shortLabel(srcAuthor, 18), cloned);
      persistActiveForgeDoc();
      closeQuiet();
      setGalleryDrawerOpen(true);
      toast(`Stil von „${shortLabel(srcAuthor, 22)}“ übernommen & in deiner Stil-Schublade gemerkt!`);
      return true;
    }
    if (e.target.closest("#btn-cm-fork-forge")) {
      state.unfoldedCard = null;
      forkCardToForge(c);
      return true;
    }
    if (e.target.closest("#btn-cm-remix")) {
      remixCardOntoTable(c);
      return true;
    }
    if (e.target.closest("#btn-cm-edit")) {
      if (!c.isUserLocal) {
        remixCardOntoTable(c);
        return true;
      }
      closeQuiet();
      openCardEditor(c);
      return true;
    }
    if (e.target.closest("#btn-cm-open-forge-draft")) {
      openInBoardForge(false, { keepUnfolded: hostKind === "board" && state.floorZ === 0 });
      return true;
    }
    const dockCiteBtn = e.target.closest("[data-dock-cite-card]");
    if (dockCiteBtn) {
      addBacklinkToForgeDoc({ card: c, scope: "post", preferredMode: "quote" });
      renderGrid();
      toast(`Karte „${shortLabel(c.title, 28)}“ direkt in offene Forge zitiert!`);
      return true;
    }
    if (e.target.closest("#btn-cm-open-clips")) {
      closeQuiet();
      setCollageDrawerOpen(true);
      return true;
    }
    if (e.target.closest("#btn-cm-quick-comment")) {
      state.modalReplyCustomPassage = null;
      state.modalReplyBlockIdx = state.modalReplyBlockIdx === 0 ? null : 0;
      rerenderSelf();
      const nh = getActiveReaderHost();
      const ta = nh ? nh.querySelector("#cm-reply-text") : $("#cm-reply-text");
      if (ta) {
        ta.scrollIntoView({ behavior: "smooth", block: "center" });
        ta.focus();
      }
      return true;
    }
    const forgeBlk = e.target.closest("[data-forge-block]");
    if (forgeBlk) {
      const bi = Number(forgeBlk.dataset.forgeBlock);
      const pInfo = extractKeyPassage(c, bi);
      sendSelectedTextToForge(c, pInfo.passage, bi);
      return true;
    }
    const clipBlk = e.target.closest("[data-clip-block]");
    if (clipBlk) {
      const bi = Number(clipBlk.dataset.clipBlock);
      const pInfo = extractKeyPassage(c, bi);
      clipSelectedTextToCollage(c, pInfo.passage, bi);
      rerenderSelf();
      return true;
    }
    const hlReply = e.target.closest("mark[data-hl-reply-id]");
    if (hlReply && hostEl) {
      const targetCard = hostEl.querySelector(`[data-reply-card-id="${CSS.escape(hlReply.dataset.hlReplyId)}"]`);
      if (targetCard) {
        targetCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
        targetCard.classList.add("is-pulse");
        setTimeout(() => targetCard.classList.remove("is-pulse"), 1100);
      }
      return true;
    }
    const repBlk = e.target.closest("[data-reply-block]");
    if (repBlk) {
      const bi = Number(repBlk.dataset.replyBlock);
      state.modalReplyCustomPassage = null;
      state.modalReplyBlockIdx = state.modalReplyBlockIdx === bi ? null : bi;
      rerenderSelf();
      const nh = getActiveReaderHost();
      const ta = nh ? nh.querySelector("#cm-reply-text") : $("#cm-reply-text");
      if (ta) ta.focus();
      return true;
    }
    if (e.target.closest("[data-reply-clear-passage]")) {
      state.modalReplyCustomPassage = null;
      rerenderSelf();
      const nh = getActiveReaderHost();
      const ta = nh ? nh.querySelector("#cm-reply-text") : $("#cm-reply-text");
      if (ta) ta.focus();
      return true;
    }
    if (e.target.closest("[data-reply-cancel]")) {
      state.modalReplyBlockIdx = null;
      state.modalReplyCustomPassage = null;
      rerenderSelf();
      return true;
    }
    const mrepVis = e.target.closest("[data-mrep-vis]");
    if (mrepVis && !mrepVis.disabled) {
      state.modalReplyVis = mrepVis.dataset.mrepVis;
      rerenderSelf();
      return true;
    }
    const repForge = e.target.closest("[data-reply-forge]");
    if (repForge) {
      const bi = Number(repForge.dataset.replyForge);
      const pInfo = extractKeyPassage(c, bi);
      const chosenPassage = state.modalReplyCustomPassage || pInfo.passage;
      state.modalReplyBlockIdx = null;
      state.modalReplyCustomPassage = null;
      state.unfoldedCard = null;
      openPassageReplyInForge(c, chosenPassage, bi);
      return true;
    }
    const repSub = e.target.closest("[data-reply-submit]");
    if (repSub) {
      const bi = Number(repSub.dataset.replySubmit);
      const pInfo = extractKeyPassage(c, bi);
      const chosenPassage = state.modalReplyCustomPassage || pInfo.passage;
      const ta = hostEl ? hostEl.querySelector("#cm-reply-text") : $("#cm-reply-text");
      const txt = (ta && ta.value) || "";
      const created = await createPassageReplyPost({
        anchorCard: c,
        passage: chosenPassage,
        blockIndex: bi,
        title: "",
        text: txt,
        visibility: state.modalReplyVis,
        targetCoord: null,
      });
      if (created) {
        recordCardHighlight(c, chosenPassage, "reply", bi, created.id);
        state.modalReplyBlockIdx = null;
        state.modalReplyCustomPassage = null;
        if (hostKind === "modal") renderCardModal();
        renderGrid();
        toast("Antwort-Post genau auf diese Textstelle verankert & auf dem Brett platziert!");
      }
      return true;
    }
    const flyRep = e.target.closest("[data-cm-fly-reply]");
    if (flyRep) {
      const rid = flyRep.dataset.cmFlyReply;
      closeQuiet();
      flyToSavedOrTrailItem(rid, activeSpace().id);
      return true;
    }
    if (e.target.closest("#btn-cm-promote")) {
      closeQuiet();
      absorbDepthCardIntoAnchor(c);
      return true;
    }
    if (e.target.closest("#btn-cm-to-table")) {
      dropQuoteOntoTable(c, c.title || c.body || "");
      return true;
    }
    const tblBlk = e.target.closest("[data-table-block]");
    if (tblBlk) {
      const bi = Number(tblBlk.dataset.tableBlock);
      const blks = buildBlocksFallback(c);
      const b = blks[bi];
      dropQuoteOntoTable(c, (b && (b.text || b.caption)) || c.title || "");
      return true;
    }
    if (e.target.closest("#btn-cm-quick-comment-foot")) {
      state.modalReplyBlockIdx = state.modalReplyBlockIdx === 0 ? null : 0;
      state.modalReplyCustomPassage = null;
      rerenderSelf();
      setTimeout(() => (hostEl ? hostEl.querySelector("#cm-reply-text") : $("#cm-reply-text"))?.focus(), 30);
      return true;
    }
    if (e.target.closest("#btn-cm-save-gal")) {
      toggleSaveGallery(c);
      if (hostKind === "modal") renderCardModal();
      return true;
    }
    if (e.target.closest("#btn-cm-extract-feed")) {
      const cardRef = c;
      closeQuiet();
      captureRecipeSnapshot(null, cardRef, true);
      return true;
    }
    if (e.target.closest("#btn-cm-playlist")) {
      toggleCardInActivePlaylist(c.baseId || c.id);
      rerenderSelf();
      return true;
    }
    if (e.target.closest("#btn-cm-follow-curator")) {
      toggleFollowCurator(c.author, activeSpace());
      if (hostKind === "modal") renderCardModal();
      return true;
    }
    if (e.target.closest("#btn-cm-pin")) {
      togglePinTile(c);
      if (hostKind === "modal") renderCardModal();
      return true;
    }
    if (e.target.closest("#btn-cm-dismiss")) {
      dismissCardAndLearn(c, activeSpace());
      return true;
    }
    if (e.target.closest("#btn-cm-collect")) {
      toggleCollectTile(c);
      if (hostKind === "modal") renderCardModal();
      return true;
    }
    if (e.target.closest("#btn-cm-dive")) {
      const tile = state.currentTiles.find((t) => t.uid === c.uid || t.baseId === c.id);
      closeQuiet();
      if (tile) animateDiveInto(tile);
      return true;
    }
    const rStrip = e.target.closest("[data-read-strip-style]");
    if (rStrip && c.isUserLocal) {
      const strip = rStrip.dataset.readStripStyle === "1";
      c.stripStyleForPublic = strip;
      c.publicCardStyle = strip ? null : c.cardStyle ? { ...normalizeCardStyle(c.cardStyle) } : null;
      const idx = DATA.cards.findIndex((x) => x.id === c.id);
      if (idx >= 0) {
        DATA.cards[idx].stripStyleForPublic = strip;
        DATA.cards[idx].publicCardStyle = c.publicCardStyle;
        await ENG.saveLocalCard(DATA.cards[idx]);
      }
      if (hostKind === "modal") renderCardModal();
      renderGrid();
      toast(strip ? "Öffentlich: nur neutraler Inhalt (dein Stil bleibt privat)" : "Öffentlich: Karten-Stil wird mitgezeigt");
      return true;
    }
    const rVis = e.target.closest("[data-read-vis]");
    if (rVis && c.isUserLocal) {
      const nextVis = rVis.dataset.readVis;
      const guard = ENG.checkPublicAllowed(c.provenance, DATA.cards);
      if (nextVis === "public" && !guard.allowed) {
        toast("Öffentlich gesperrt: enthält privaten E2EE-Schnipsel");
        return true;
      }
      c.visibility = nextVis;
      c.author = `Du · ${ENG.visibilityShort(nextVis)}`;
      c.meta = `lokal · ${ENG.visibilityShort(nextVis)}`;
      const idx = DATA.cards.findIndex((x) => x.id === c.id);
      if (idx >= 0) {
        DATA.cards[idx].visibility = nextVis;
        DATA.cards[idx].author = c.author;
        DATA.cards[idx].meta = c.meta;
        await ENG.saveLocalCard(DATA.cards[idx]);
      }
      if (hostKind === "modal") renderCardModal();
      renderGrid();
      toast(`Sichtbarkeit geändert: ${ENG.visibilityLabel(nextVis)}`);
      return true;
    }
    const mPlay = e.target.closest("[data-modal-play]");
    if (mPlay) {
      const bi = Number(mPlay.dataset.modalPlay);
      const b = c.blocks[bi];
      if (b) ENG.togglePlayAudio(`modal::${c.id}::${bi}`, b);
      return true;
    }
    const clipAudio = e.target.closest("[data-clip-audio]");
    if (clipAudio) {
      const bi = Number(clipAudio.dataset.clipAudio);
      const b = c.blocks[bi];
      if (b) {
        const doc = ensureWorkingForgeDraft();
        const base = DATA.cards.find((x) => x.id === (c.baseId || c.id)) || c;
        const origCid = base.cid || makeCid(base.id + base.title);
        const sliceTxt = `${b.label || "Audio"} · ${ENG.fmtTime(b.startSec)}–${ENG.fmtTime(b.endSec)}`;
        const item = resolveShelfOrCardItem(base.id) || {
          baseId: base.id,
          cid: origCid,
          title: base.title,
          author: base.author,
          cluster: base.cluster,
          color: base.color || "#368470",
          body: base.body || "",
          tags: base.tags || [],
          url: base.archiveUrl || "",
          visibility: base.visibility || (base.pool === "freunde" ? "e2ee" : "public"),
        };
        ensureCitationOnDoc(doc, item, `Audio-Clip ${ENG.fmtTime(b.startSec)}–${ENG.fmtTime(b.endSec)}`);
        doc.bricks ||= [];
        doc.bricks.push({
          type: "audio",
          label: b.label || base.title || "Audio-Clip",
          startSec: Number(b.startSec || 0),
          endSec: Number(b.endSec || b.durationSec || 60),
          durationSec: Number(b.durationSec || 60),
          peaks: b.peaks || ENG.syntheticPeaks(base.id + sliceTxt, 44),
          blobCid: b.blobCid || null,
          originBaseId: base.id,
          originAuthor: base.author,
          originTitle: base.title,
          originCid: origCid,
          originPassage: sliceTxt,
        });
        persistActiveForgeDoc();
        updateGalleryBadge();
        rerenderSelf();
        toast(`Audio-Clip ${ENG.fmtTime(b.startSec)}–${ENG.fmtTime(b.endSec)} in deinen Forge-Entwurf gelegt!`);
      }
      return true;
    }
    return false;
  }

  $("#card-modal").addEventListener("click", async (e) => {
    if (!state.modal) return;
    if (state.modal.mode === "read") {
      if (await handleReaderClick(e, state.modal.card, "modal")) return;
    }
    const jumpEl = e.target.closest("[data-jump-target]");
    if (jumpEl && jumpEl.dataset.jumpTarget) {
      jumpToLinkedPassage(jumpEl.dataset.jumpTarget, jumpEl.dataset.jumpPassage || "", jumpEl.dataset.jumpScope || "passage");
      return true;
    }
    if (e.target.closest("#btn-cm-close") || e.target.closest("#btn-cm-cancel")) {
      closeCardModal();
      return;
    }
    if (e.target.closest("#btn-cm-save")) {
      await saveDraftCard();
      return;
    }
    if (e.target.closest("#btn-cm-delete")) {
      const id = state.modal.draft && state.modal.draft.id;
      if (id) {
        const idx = DATA.cards.findIndex((c) => c.id === id);
        if (idx >= 0) DATA.cards.splice(idx, 1);
        await ENG.deleteLocalCard(id);
      }
      closeCardModal();
      renderGrid();
      toast("Lokale Karte gelöscht");
      return;
    }

    // Editor visibility switch, block add / reorder / delete & quick formatting!
    const edVis = e.target.closest("[data-ed-vis]");
    if (edVis && state.modal.draft) {
      const nextVis = edVis.dataset.edVis;
      const guard = ENG.checkPublicAllowed(state.modal.draft.provenance, DATA.cards);
      if (nextVis === "public" && !guard.allowed) return;
      state.modal.draft.visibility = nextVis;
      renderCardModal();
      return;
    }
    const addBlk = e.target.closest("[data-add-blk]");
    if (addBlk && state.modal.draft) {
      const kind = addBlk.dataset.addBlk;
      const defaults = {
        text: { type: "text", text: "" },
        quote: { type: "quote", text: "", cite: "" },
        code: { type: "code", lang: "rust", code: "" },
        formula: { type: "formula", tex: "", note: "" },
        audio: { type: "audio", label: "Eigene Audio-Spur", durationSec: 60, startSec: 5, endSec: 25, synthPreset: "tape" },
        image: { type: "image", caption: "", svgScene: "brass" },
      };
      state.modal.draft.blocks.push(defaults[kind] || defaults.text);
      renderCardModal();
      return;
    }
    const delBlk = e.target.closest("[data-del-blk]");
    if (delBlk && state.modal.draft && state.modal.draft.blocks.length > 1) {
      state.modal.draft.blocks.splice(Number(delBlk.dataset.delBlk), 1);
      renderCardModal();
      return;
    }
    const mvBlk = e.target.closest("[data-move-blk]");
    if (mvBlk && state.modal.draft) {
      const bi = Number(mvBlk.dataset.bi);
      const delta = Number(mvBlk.dataset.moveBlk);
      const target = bi + delta;
      const arr = state.modal.draft.blocks;
      if (target >= 0 && target < arr.length) {
        [arr[bi], arr[target]] = [arr[target], arr[bi]];
        renderCardModal();
      }
      return;
    }
    const fmtBtn = e.target.closest("[data-fmt]");
    if (fmtBtn && state.modal.draft) {
      const bi = Number(fmtBtn.dataset.bi);
      const ta = $(`#card-modal textarea[data-ed-field="text"][data-bi="${bi}"]`);
      if (ta) {
        const s = ta.selectionStart || 0;
        const end = ta.selectionEnd || 0;
        const sel = ta.value.slice(s, end) || "Text";
        const kind = fmtBtn.dataset.fmt;
        const wrapped = kind === "bold" ? `**${sel}**` : kind === "italic" ? `*${sel}*` : kind === "code" ? `\`${sel}\`` : `\n> ${sel}`;
        ta.value = ta.value.slice(0, s) + wrapped + ta.value.slice(end);
        state.modal.draft.blocks[bi].text = ta.value;
        ta.focus();
      }
    }
  });

  $("#card-modal").addEventListener("input", (e) => {
    if (!state.modal) return;
    // Reader audio time-slice scrubbers
    const rStart = e.target.closest("[data-slice-start]");
    const rEnd = e.target.closest("[data-slice-end]");
    if ((rStart || rEnd) && state.modal.mode === "read") {
      const bi = Number((rStart || rEnd).dataset.sliceStart ?? (rStart || rEnd).dataset.sliceEnd);
      const b = state.modal.card.blocks[bi];
      if (!b) return;
      if (rStart) b.startSec = Math.min(Number(rStart.value), Number(b.endSec || b.durationSec) - 1);
      if (rEnd) b.endSec = Math.max(Number(rEnd.value), Number(b.startSec || 0) + 1);
      renderCardModal();
      return;
    }

    if (state.modal.mode !== "edit" || !state.modal.draft) return;
    const d = state.modal.draft;
    if (e.target.id === "cm-ed-title") d.title = e.target.value;
    else if (e.target.id === "cm-ed-cluster") d.cluster = e.target.value;
    else if (e.target.id === "cm-ed-pool") d.pool = e.target.value;
    else if (e.target.id === "cm-ed-tags") {
      d.tagsText = e.target.value;
      const ring = buildTileRing({ tags: parseTagInput(d.tagsText), color: d.color }, flattenedTags(activeSpace()));
      const av = $("#card-modal .cm-head .t-av");
      if (av) { av.style.setProperty("--ring", ring.css); av.title = ring.tooltip; }
    } else if (e.target.dataset.edField) {
      const bi = Number(e.target.dataset.bi);
      if (d.blocks[bi]) d.blocks[bi][e.target.dataset.edField] = e.target.value;
    } else if (e.target.dataset.edSliceStart !== undefined) {
      const bi = Number(e.target.dataset.edSliceStart);
      const b = d.blocks[bi];
      if (b) { b.startSec = Math.min(Number(e.target.value), Number(b.endSec || b.durationSec) - 1); renderCardModal(); }
    } else if (e.target.dataset.edSliceEnd !== undefined) {
      const bi = Number(e.target.dataset.edSliceEnd);
      const b = d.blocks[bi];
      if (b) { b.endSec = Math.max(Number(e.target.value), Number(b.startSec || 0) + 1); renderCardModal(); }
    }
  });

  $("#card-modal").addEventListener("change", async (e) => {
    if (!state.modal || !state.modal.draft) return;
    const audInp = e.target.closest("[data-upload-audio]");
    if (audInp && audInp.files && audInp.files[0]) {
      const file = audInp.files[0];
      const bi = Number(audInp.dataset.uploadAudio);
      const meta = await ENG.decodeAudioFileMeta(file);
      const cid = makeCid(file.name + file.size + Date.now());
      const url = await ENG.putBlob(cid, file, { name: file.name, type: file.type });
      state.blobUrls[cid] = url;
      const b = state.modal.draft.blocks[bi];
      if (b) {
        b.blobCid = cid;
        b.label = file.name;
        b.durationSec = meta.durationSec;
        b.peaks = meta.peaks;
        b.startSec = 0;
        b.endSec = Math.min(meta.durationSec, Math.max(5, Math.round(meta.durationSec * 0.5)));
      }
      renderCardModal();
      toast(`Audio „${file.name}“ lokal in IndexedDB abgelegt`);
      return;
    }
    const imgInp = e.target.closest("[data-upload-image]");
    if (imgInp && imgInp.files && imgInp.files[0]) {
      const file = imgInp.files[0];
      const bi = Number(imgInp.dataset.uploadImage);
      const cid = makeCid(file.name + file.size + Date.now());
      const url = await ENG.putBlob(cid, file, { name: file.name, type: file.type });
      state.blobUrls[cid] = url;
      const b = state.modal.draft.blocks[bi];
      if (b) {
        b.blobCid = cid;
        if (!b.caption) b.caption = file.name;
      }
      renderCardModal();
      toast(`Bild „${file.name}“ lokal in IndexedDB abgelegt`);
    }
  });

  window.addEventListener("feed-audio-state", () => {
    renderGrid();
    if (state.modal && state.modal.mode === "read") renderCardModal();
    if (state.galleryDrawerOpen) renderForgeCanvas();
  });

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (state.quickSearchOpen) closeQuickSearch();
      else openQuickSearch();
      return;
    }
    if (e.key === "Escape" && state.quickSearchOpen) {
      closeQuickSearch();
      return;
    }
    if (e.key === "Escape" && state.artifactSheet) {
      closeArtifactSheet();
      return;
    }
    if (e.key === "Escape" && state.shelfOpen) {
      toggleShelfPopover(false);
      return;
    }
    if (e.key === "Escape" && state.inPlaceFocusZoom) {
      toggleInPlaceFocusZoom(false);
      return;
    }
    if (e.key === "Escape" && state.flippedCardId) {
      flipCardOnTable(null, false);
      return;
    }
    if (e.key === "Escape" && state.editingTileId) {
      exitInPlaceEdit();
      return;
    }
    if (e.key === "Escape" && state.focusEditorOpen) {
      closeFocusEditor();
      return;
    }
    if (e.key === "Escape" && state.placingCard) {
      setPlacingCardMode(null);
      renderGrid();
      toast("Platziermodus beendet");
      return;
    }
    if (e.key === "Escape" && state.ramMixerOpen) {
      setRamMixerOpen(false);
      return;
    }
    if (e.key === "Escape" && state.moreMenuOpen) {
      setMoreMenuOpen(false);
      return;
    }
    if (e.key === "Escape" && state.modal) {
      closeCardModal();
      return;
    }
    if (e.key === "Escape" && state.unfoldedCard) {
      closeUnfoldedCard(true);
      return;
    }
    if (e.key === "Escape" && state.inlineForgeOpen) {
      closeInBoardForge(true);
      return;
    }
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      openQuickSearch();
      return;
    }
    if (e.key.toLowerCase() === "n" && !e.ctrlKey && !e.metaKey && !e.altKey && !state.modal && !state.focusEditorOpen && !state.quickSearchOpen) {
      e.preventDefault();
      spawnInPlaceTiledCardNearCamera();
      return;
    }
    if (e.shiftKey && e.key.toLowerCase() === "e" && !e.ctrlKey && !e.metaKey && !e.altKey && !state.modal && !state.quickSearchOpen && state.editingTileId) {
      e.preventDefault();
      const c = DATA.cards.find((x) => x.id === state.editingTileId);
      if (c) openArtifactSheet(c);
      return;
    }
    if (e.key.toLowerCase() === "f" && !e.ctrlKey && !e.metaKey && !e.altKey && !state.modal && !state.focusEditorOpen && !state.quickSearchOpen && state.editingTileId) {
      e.preventDefault();
      toggleInPlaceFocusZoom();
      return;
    }
    if (e.key.toLowerCase() === "r" && !e.ctrlKey && !e.metaKey && !e.altKey && !state.modal && !state.focusEditorOpen && !state.quickSearchOpen && !state.editingTileId) {
      e.preventDefault();
      if (state.flippedCardId) {
        flipCardOnTable(null, false);
      } else {
        const cur = nearestDiveableTile(state.cam.x, state.cam.y) || nearestTileToWorld(state.cam.x, state.cam.y);
        if (cur && cur.baseId && !cur.isToothGap && !cur.isClearing) flipCardOnTable(cur.baseId, true);
      }
      return;
    }
    if (e.key.toLowerCase() === "v" && !e.ctrlKey && !e.metaKey && !e.altKey && !state.modal && !state.focusEditorOpen && !state.quickSearchOpen) {
      e.preventDefault();
      const order = ["vanilla", "light", "foto"];
      const nextMode = order[(order.indexOf(state.presentationMode) + 1) % order.length];
      applyViewMode(nextMode, false);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) performBoardRedo();
      else performBoardUndo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      performBoardRedo();
      return;
    }
    if (e.key === "ArrowRight" || e.key === "d") { e.preventDefault(); stepCameraInDirection(1, 0); }
    else if (e.key === "ArrowLeft" || e.key === "a") { e.preventDefault(); stepCameraInDirection(-1, 0); }
    else if (e.key === "ArrowDown" || e.key === "s") { e.preventDefault(); stepCameraInDirection(0, 1); }
    else if (e.key === "ArrowUp" || e.key === "w") { e.preventDefault(); stepCameraInDirection(0, -1); }
    else if (e.key === "e" || e.key === "Enter" || e.key === "+" || e.key === "=") {
      const cur = nearestTileToWorld(state.cam.x, state.cam.y);
      if (e.key === "Enter" && cur && !cur.isClearing && !cur.isToothGap && !cur.isAnchorTile && !state.unfoldedCard) {
        openCardReader(cur);
      } else {
        animateDiveInto(nearestDiveableTile(state.cam.x, state.cam.y));
      }
    }
    else if (e.key === "q" || e.key === "-" || e.key === "Escape") {
      if (state.galleryDrawerOpen || state.archiveDrawerOpen || state.collageDrawerOpen || state.drawerOpen || state.kioskDrawerOpen || state.traceDrawerOpen || state.sourcesDrawerOpen) closeAllSideDrawers();
      else if (state.ramMixerOpen) setRamMixerOpen(false);
      else if (e.key === "Escape" && state.kiosk.active) stopKiosk();
      else animateZoomOut();
    } else if (e.key.toLowerCase() === "c") {
      state.target.x = 0;
      state.target.y = 0;
      state.pendingSnap = false;
    }
  });

  // Pull-based "Deine Spur" Drawer (Discussions, Interacted & Seen — zero red-dot notifications!)
  // ==================== REAL SOURCES: WEB DISTILLER, RSS/ATOM SUBSCRIPTIONS, DEMO TOGGLE & BACKUP ====================
  const DEFAULT_LIVE_STARTER_FEEDS = [
    "https://www.tagesschau.de/infoservices/alle-meldungen-100~rss2.xml",
    "https://lobste.rs/rss",
    "https://hnrss.org/best?count=8",
  ];

  async function probeLocalCompanion() {
    try {
      const r = await fetch("/api/health", { cache: "no-store" });
      if (r.ok) {
        const j = await r.json();
        state.localCompanionOnline = !!(j && j.ok);
        const alreadyBootstrapped = (() => {
          try { return localStorage.getItem("feed_live_bootstrapped_v1") === "1"; } catch { return false; }
        })();
        // First live boot: automatically subscribe & pull open-web starter feeds so real posts appear immediately!
        if (state.localCompanionOnline && !state._rssAutoRefreshedOnBoot && !state.rssSubs.length && !alreadyBootstrapped) {
          state._rssAutoRefreshedOnBoot = true;
          state.liveBootLoading = true;
          try { localStorage.setItem("feed_live_bootstrapped_v1", "1"); } catch {}
          renderGrid();
          (async () => {
            let total = 0;
            const results = await Promise.allSettled(
              DEFAULT_LIVE_STARTER_FEEDS.map((u) => fetchAndStoreRssFeed(u, true, 8))
            );
            for (const res of results) {
              if (res.status === "fulfilled") total += Number(res.value || 0);
            }
            state.liveBootLoading = false;
            renderSourcesDrawer();
            renderGrid();
          })();
        } else if (state.localCompanionOnline && !state._rssAutoRefreshedOnBoot && state.rssSubs.length) {
          // Quietly auto-refresh stale subscribed RSS feeds (> 15 min old) on boot!
          state._rssAutoRefreshedOnBoot = true;
          const staleCutoff = Date.now() - 15 * 60 * 1000;
          const stale = state.rssSubs.filter((s) => !s.lastFetchedAt || s.lastFetchedAt < staleCutoff).slice(0, 4);
          if (stale.length) {
            (async () => {
              for (const sub of stale) {
                try { await fetchAndStoreRssFeed(sub.url, true, 8); } catch {}
              }
            })();
          }
        }
      } else {
        state.localCompanionOnline = false;
      }
    } catch {
      state.localCompanionOnline = false;
    }
    if (state.sourcesDrawerOpen) renderSourcesDrawer();
  }

  function setSourcesDrawerOpen(open) {
    state.sourcesDrawerOpen = !!open;
    if (state.sourcesDrawerOpen) closeAllSideDrawers("sources");
    const el = $("#sources-drawer");
    if (el) el.classList.toggle("hidden", !state.sourcesDrawerOpen);
    if (state.sourcesDrawerOpen) {
      renderSourcesDrawer();
      probeLocalCompanion();
    }
  }

  function renderSourcesDrawer() {
    const pill = $("#src-server-pill");
    if (pill) {
      pill.textContent = state.localCompanionOnline ? "Lokal-Server aktiv" : "Offline-PWA (XML)";
      pill.classList.toggle("is-online", state.localCompanionOnline);
    }
    const archSum = $("#src-archive-summary");
    if (archSum) {
      const archCount = (DATA.cards || []).filter((c) => c.isArchiveHarvest).length;
      archSum.textContent = `${archCount} Werk${archCount === 1 ? "" : "e"} im Archiv-Regal · archive.org`;
    }
    const seedProf = computeSpaceSeedProfile(activeSpace());
    const builtQ = ENG.buildAdapterQueryFromSeed ? ENG.buildAdapterQueryFromSeed(seedProf, []) : { query: "" };
    const seedSumEl = $("#src-seed-summary");
    if (seedSumEl) {
      const sigTxt = seedProf && ENG.formatSignalSummary ? ENG.formatSignalSummary(seedProf) : "";
      const negCnt = seedProf ? Object.keys(seedProf.negTerms || {}).length : 0;
      if (seedProf && seedProf.seedCount > 0) {
        seedSumEl.textContent = `Seed (${seedProf.seedCount} Pins): ${builtQ.query || "—"}${sigTxt ? ` · ${sigTxt}` : ""}${negCnt ? ` · ${negCnt} Negativ-Signale` : ""}`;
      } else {
        seedSumEl.textContent = builtQ.query
          ? `Space-Rezept: ${builtQ.query} · Pinne Karten (Bilder, Audio, Texte) zum multimodalen Schärfen.`
          : "Pinne Karten (Bilder, Audio, Texte) oder gib Begriffe ein — alle Adapter liefern normale Feed-Karten.";
      }
    }
    const qInp = $("#src-adapter-query");
    if (qInp && !qInp.value && document.activeElement !== qInp && builtQ.query) {
      qInp.placeholder = `Auto aus Seed: „${builtQ.query}“`;
    }
    const chipsEl = $("#src-adapter-chips");
    if (chipsEl) {
      const activeSet = new Set(state.coreLoop.activeAdapters || []);
      chipsEl.innerHTML = CORE_ADAPTER_DEFS.map((ad) => {
        const on = activeSet.has(ad.id);
        const hasKey = !ad.needsKey || !!(state.coreLoop.keys && state.coreLoop.keys[ad.keyName]);
        return `<button type="button" class="src-ad-chip ${on ? "is-active" : ""} ${!hasKey ? "needs-key" : ""}" data-src-adapter="${esc(ad.id)}" title="${esc(ad.label)} (${esc(ad.kind)})${ad.needsKey ? (hasKey ? " · Key gesetzt" : " · optionaler API-Key nötig") : " · ohne Key"}">${esc(ad.label)} <span class="mono">${esc(ad.kind)}</span></button>`;
      }).join("");
    }
    const dgInp = $("#src-key-discogs");
    if (dgInp && document.activeElement !== dgInp) dgInp.value = (state.coreLoop.keys && state.coreLoop.keys.discogs) || "";
    const fsInp = $("#src-key-freesound");
    if (fsInp && document.activeElement !== fsInp) fsInp.value = (state.coreLoop.keys && state.coreLoop.keys.freesound) || "";
    const demoCb = $("#toggle-hide-demos");
    if (demoCb) demoCb.checked = !!state.hideDemoCards;
    const spShareCb = $("#toggle-share-spatial-tags");
    if (spShareCb) spShareCb.checked = !!state.shareSpatialTagsGlobal;
    const spSigLbl = $("#src-spatial-sig-lbl");
    if (spSigLbl) {
      const cnt = (state.globalTagSignals || []).length;
      spSigLbl.textContent = state.shareSpatialTagsGlobal
        ? `(aktiv · ${cnt} anonyme Signale)`
        : "(Opt-in · nur öffentlich)";
    }

    const listEl = $("#src-rss-list");
    if (!listEl) return;
    if (!state.rssSubs.length) {
      listEl.innerHTML = `<div class="cd-empty" style="padding:10px;">Noch keine eigenen Feeds abonniert — füge oben eine URL ein oder importiere eine OPML-Datei.</div>`;
      return;
    }
    listEl.innerHTML = state.rssSubs
      .map((sub, idx) => {
        const liveCnt = (DATA.cards || []).filter(
          (c) => c.isRssItem && ((c.rssFeedUrl && c.rssFeedUrl === sub.url) || (sub.title && c.cluster === sub.title))
        ).length;
        const shownCnt = liveCnt || Number(sub.count || 0);
        let host = sub.url;
        try { host = new URL(sub.url).hostname.replace(/^www\./, ""); } catch {}
        return `
      <div class="src-sub-row ${sub.muted ? "is-muted" : ""}">
        <div style="min-width:0;">
          <div style="font-weight:600;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(sub.title || host)}${sub.muted ? ` <span class="mono sm muted">(pausiert)</span>` : ""}</div>
          <div class="mono sm muted" style="font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(host)}${shownCnt ? ` · ${shownCnt} Karten` : ""}</div>
        </div>
        <div style="display:flex;gap:4px;flex-shrink:0;">
          <button type="button" class="btn ghost sm" data-src-mute-idx="${idx}" title="${sub.muted ? "Feed wieder einblenden" : "Feed vorübergehend pausieren / stummschalten"}">${sub.muted ? "Aktiv" : "Pause"}</button>
          <button type="button" class="btn ghost sm" data-src-refresh-idx="${idx}" title="Diesen Feed aktualisieren">↻</button>
          <button type="button" class="btn ghost sm danger-txt" data-src-del-idx="${idx}" title="Abo &amp; ungespeicherte Feed-Karten entfernen">×</button>
        </div>
      </div>`;
      })
      .join("");
  }

  async function importOpmlFile(file) {
    try {
      const txt = await file.text();
      const doc = new DOMParser().parseFromString(txt, "application/xml");
      if (doc.querySelector("parsererror")) {
        throw new Error("Ungültige OPML/XML-Datei");
      }
      const outlines = Array.from(doc.querySelectorAll("outline[xmlUrl], outline[xmlurl]"));
      const discovered = [];
      const seen = new Set(state.rssSubs.map((s) => s.url));
      for (const el of outlines) {
        const url = (el.getAttribute("xmlUrl") || el.getAttribute("xmlurl") || "").trim();
        if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
        seen.add(url);
        const title = (el.getAttribute("title") || el.getAttribute("text") || url).trim().slice(0, 48);
        discovered.push({ url, title });
      }
      if (!discovered.length) {
        toast("Keine neuen Feed-URLs in dieser OPML-Datei gefunden");
        return;
      }
      for (const f of discovered) {
        state.rssSubs.push({ url: f.url, title: f.title, count: 0, lastFetchedAt: 0 });
      }
      persistRssSubs();
      renderSourcesDrawer();
      toast(`OPML: ${discovered.length} Feed${discovered.length === 1 ? "" : "s"} hinzugefügt — lade erste Quellen…`);
      if (state.localCompanionOnline) {
        let fetched = 0;
        const batch = discovered.slice(0, 6);
        const res = await Promise.allSettled(batch.map((f) => fetchAndStoreRssFeed(f.url, true, 6)));
        for (const r of res) if (r.status === "fulfilled") fetched += Number(r.value || 0);
        renderSourcesDrawer();
        renderGrid();
        toast(`OPML importiert: ${discovered.length} Feeds (${fetched} Karten geladen)`);
      }
    } catch (err) {
      toast(`OPML-Import fehlgeschlagen: ${err.message || err}`);
    }
  }

  async function upsertPersistedCard(card, focusOnGrid = false) {
    if (!card || !card.id) return;
    const sp = activeSpace();
    if (!card.pool) card.pool = (sp.sources && sp.sources[0]) || "offen";
    const idx = DATA.cards.findIndex((c) => c.id === card.id);
    if (idx >= 0) DATA.cards[idx] = card;
    else DATA.cards.unshift(card);
    await ENG.saveLocalCard(card);
    if (focusOnGrid) {
      state.diveStack = [];
      state.floorZ = 0;
      renderGrid("up");
      const landed = state.currentTiles.find((t) => t.baseId === card.id);
      if (landed) {
        state.cam.x = state.target.x = landed.wx;
        state.cam.y = state.target.y = landed.wy;
        state.vel.x = state.vel.y = 0;
      }
    }
  }

  async function distillWebUrl(rawUrl) {
    const url = String(rawUrl || "").trim();
    if (!url) {
      toast("Bitte zuerst eine Web-URL eingeben");
      return;
    }
    const btn = $("#btn-src-distill");
    if (btn) btn.disabled = true;
    try {
      const r = await fetch("/api/web/distill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = await r.json();
      if (!r.ok || !data.ok || !data.card) {
        throw new Error(data.error || `HTTP ${r.status}`);
      }
      await upsertPersistedCard(data.card, true);
      const discEl = $("#src-discovered-rss");
      if (discEl) {
        if (Array.isArray(data.discoveredFeeds) && data.discoveredFeeds.length) {
          const f = data.discoveredFeeds[0];
          discEl.innerHTML = `<div class="src-sub-row" style="border-color:color-mix(in srgb,var(--accent) 45%,var(--border));"><span class="mono sm">RSS auf dieser Seite gefunden: <strong>${esc(shortLabel(f.title || f.url, 32))}</strong></span><button type="button" class="btn sm primary" data-src-quick-sub="${esc(f.url)}">+ Abonnieren</button></div>`;
          discEl.classList.remove("hidden");
        } else {
          discEl.classList.add("hidden");
          discEl.innerHTML = "";
        }
      }
      if ($("#src-web-url")) $("#src-web-url").value = "";
      toast(`Entschlackt & aufs Brett gelegt: „${shortLabel(data.card.title, 34)}“`);
    } catch (err) {
      toast(`Entschlacken fehlgeschlagen: ${err.message || err}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function fetchAndStoreRssFeed(rawUrl, addSub = true, maxItems = 10) {
    const url = String(rawUrl || "").trim();
    if (!url) return 0;
    const r = await fetch("/api/rss/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, maxItems }),
    });
    const data = await r.json();
    if (!r.ok || !data.ok || !Array.isArray(data.cards)) {
      throw new Error(data.error || `HTTP ${r.status}`);
    }
    const feedUrl = data.feedUrl || url;
    const feedTitle = data.feedTitle || feedUrl;
    for (const card of data.cards) {
      await upsertPersistedCard(card, false);
    }
    if (addSub) {
      const existing = state.rssSubs.find((s) => s.url === feedUrl);
      if (existing) {
        existing.title = feedTitle;
        existing.count = data.cards.length;
        existing.lastFetchedAt = Date.now();
      } else {
        state.rssSubs.unshift({
          url: feedUrl,
          title: feedTitle,
          count: data.cards.length,
          lastFetchedAt: Date.now(),
        });
      }
      persistRssSubs();
    }
    renderSourcesDrawer();
    renderGrid();
    return data.cards.length;
  }

  async function importRawRssXmlInBrowser(xmlText) {
    const raw = String(xmlText || "").trim();
    if (!raw) {
      toast("Bitte zuerst RSS- oder Atom-XML einfügen");
      return;
    }
    const doc = new DOMParser().parseFromString(raw, "application/xml");
    if (doc.querySelector("parsererror")) {
      toast("Ungültiges RSS/Atom-XML");
      return;
    }
    const isAtom = doc.documentElement.localName.toLowerCase() === "feed";
    const feedTitle = (doc.querySelector(isAtom ? "feed > title" : "channel > title")?.textContent || "RSS-Import").trim().slice(0, 44);
    const items = Array.from(doc.querySelectorAll(isAtom ? "entry" : "item")).slice(0, 12);
    if (!items.length) {
      toast("Keine Einträge im XML gefunden");
      return;
    }
    let count = 0;
    for (const it of items) {
      const title = (it.querySelector("title")?.textContent || "Ohne Titel").trim().slice(0, 140);
      const link = isAtom
        ? it.querySelector("link[rel='alternate']")?.getAttribute("href") || it.querySelector("link")?.getAttribute("href") || ""
        : (it.querySelector("link")?.textContent || "").trim();
      const rawDesc = (it.querySelector(isAtom ? "content, summary" : "description")?.textContent || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      const cid = makeCid((link || title) + title);
      const cardId = `rss-${cid.split(":")[1]}`;
      await upsertPersistedCard({
        id: cardId,
        cid,
        pool: "offen",
        cluster: feedTitle,
        minutesAgo: 5 + count * 10,
        author: feedTitle,
        initials: feedTitle.slice(0, 2).toUpperCase() || "RS",
        meta: `RSS · ${feedTitle}`,
        source: `RSS · Import`,
        color: "#b4783c",
        visibility: "local",
        isUserLocal: false,
        isRssItem: true,
        title,
        body: (rawDesc || title).slice(0, 240),
        blocks: [{ type: "text", text: (rawDesc || title).slice(0, 900) }],
        artifact: `RSS-XML · ${cid}`,
        tags: ["rss", "web"],
        calmFriendly: true,
        outgoingLinks: link ? [{ id: `lnk-${cardId}`, label: `${feedTitle} · Original`, url: link, status: "ok", archiveFallback: `https://web.archive.org/web/*/${link}` }] : [],
        depthFloors: {},
      });
      count++;
    }
    if ($("#src-xml-inp")) $("#src-xml-inp").value = "";
    renderGrid();
    toast(`${count} echte RSS-Karten lokal importiert!`);
  }

  async function collectBlobsForExport(cards, docs, maxPerBlobBytes = 6_000_000, maxTotalBytes = 24_000_000) {
    const cids = new Set();
    const scanBlocks = (arr) => {
      for (const b of arr || []) {
        if (b && b.blobCid) cids.add(b.blobCid);
        if (b && Array.isArray(b.items)) {
          for (const im of b.items) if (im && im.blobCid) cids.add(im.blobCid);
        }
      }
    };
    for (const c of cards || []) {
      scanBlocks(c.blocks);
      if (c.cardStyle && c.cardStyle.bgImageBlobCid) cids.add(c.cardStyle.bgImageBlobCid);
    }
    for (const d of docs || []) {
      scanBlocks(d.bricks);
      if (d.style && d.style.bgImageBlobCid) cids.add(d.style.bgImageBlobCid);
    }
    const blobs = {};
    let totalBytes = 0;
    for (const cid of cids) {
      try {
        const dataUrl = await ENG.blobCidToDataUrl(cid);
        if (!dataUrl || dataUrl.length > maxPerBlobBytes * 1.4) continue;
        if (totalBytes + dataUrl.length > maxTotalBytes * 1.4) break;
        blobs[cid] = dataUrl;
        totalBytes += dataUrl.length;
      } catch {}
    }
    return blobs;
  }

  async function restoreBlobsFromImport(blobsObj) {
    if (!blobsObj || typeof blobsObj !== "object") return 0;
    let restored = 0;
    for (const [cid, dataUrl] of Object.entries(blobsObj)) {
      if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) continue;
      try {
        const res = await fetch(dataUrl);
        const blob = await res.blob();
        const url = await ENG.putBlob(cid, blob, { type: blob.type });
        state.blobUrls[cid] = url;
        restored += 1;
      } catch {}
    }
    return restored;
  }

  function isCardShareablePublicly(card) {
    if (!card || isBuiltInDemoCard(card)) return false;
    // Public web/RSS/adapter/archive cards are always shareable references; user-authored cards ONLY if visibility === "public"!
    if (card.isUserLocal || card.isForgeDoc) {
      if (card.visibility !== "public") return false;
      const guard = ENG.checkPublicAllowed(card.provenance, DATA.cards);
      return !!(guard && guard.allowed);
    }
    return card.visibility !== "e2ee";
  }

  function sanitizeCardForPublicShare(card) {
    const clone = JSON.parse(JSON.stringify(card));
    if (clone.stripStyleForPublic) {
      clone.cardStyle = null;
      clone.publicCardStyle = null;
    }
    delete clone._eval;
    delete clone._sm;
    delete clone._pinnedTop;
    return clone;
  }

  async function exportSpaceBundleJson(sp = activeSpace()) {
    const pins = activePins(sp);
    const curatedSet = new Set(Array.isArray(sp.curatedCardIds) ? sp.curatedCardIds : []);
    const pinSet = new Set(pins.map((p) => p.baseId));
    const spaceCandidates = DATA.cards.filter((c) => {
      if (isBuiltInDemoCard(c)) return false;
      return curatedSet.has(c.id) || pinSet.has(c.id) || c.dugForSpaceId === sp.id || (sp.liveOnly && (c.isRssItem || c.isWebDistilled || c.isLiveAdapter));
    });
    const shareableCards = [];
    let skippedPrivate = 0;
    for (const c of spaceCandidates) {
      if (isCardShareablePublicly(c)) shareableCards.push(sanitizeCardForPublicShare(c));
      else skippedPrivate += 1;
    }
    const blobs = await collectBlobsForExport(shareableCards, [], 4_000_000, 14_000_000);
    const activeRssUrls = (state.rssSubs || [])
      .filter((s) => s && !s.muted && /^https?:\/\//i.test(String(s.url || "")))
      .map((s) => s.url)
      .slice(0, 8);
    const payload = {
      schema: "feed-space-bundle-v1",
      exportedAt: new Date().toISOString(),
      recipe: decodeRecipe(encodeRecipe(sp)),
      activeAdapters: (state.coreLoop && Array.isArray(state.coreLoop.activeAdapters) ? state.coreLoop.activeAdapters : []),
      rssUrls: sp.liveOnly ? activeRssUrls : [],
      pinnedCardIds: pins.filter((p) => shareableCards.some((c) => c.id === p.baseId)).map((p) => p.baseId),
      cards: shareableCards,
      blobs,
    };
    const slug = String(sp.name || "raum").toLowerCase().replace(/[^a-z0-9äöüß]+/g, "-").replace(/^-|-$/g, "") || "raum";
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${slug}.feed-space.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    const privNote = skippedPrivate ? ` · ${skippedPrivate} private lokal behalten` : "";
    toast(`Raum-Paket „${sp.name}“ exportiert (${shareableCards.length} Karten${privNote})`);
  }

  async function importSpaceBundleJson(file) {
    try {
      const txt = await file.text();
      const obj = JSON.parse(txt);
      if (!obj || typeof obj !== "object") throw new Error("Ungültige Datei");
      if (obj.schema === "feed-local-backup-v1" || obj.schema === "feed-local-backup-v2") {
        await importFullBackupJson(file);
        return;
      }
      if (obj.schema !== "feed-space-bundle-v1" || !obj.recipe) {
        throw new Error("Kein gültiges Feed Raum-Paket (.feed-space.json)");
      }
      await restoreBlobsFromImport(obj.blobs);
      const sp = importRecipeObject(obj.recipe, " (Import)");
      const addedIds = [];
      for (const rawCard of obj.cards || []) {
        if (!rawCard || !rawCard.id) continue;
        const card = { ...rawCard, dugForSpaceId: sp.id };
        await upsertPersistedCard(card, false);
        addedIds.push(card.id);
      }
      if (addedIds.length) {
        sp.curatedCardIds = Array.from(new Set([...addedIds, ...(sp.curatedCardIds || [])]));
        persistSpacesLocal();
      }
      if (Array.isArray(obj.activeAdapters) && obj.activeAdapters.length) {
        state.coreLoop.activeAdapters = obj.activeAdapters.filter((id) => CORE_ADAPTER_DEFS.some((d) => d.id === id));
        persistCoreLoopState();
      }
      selectSpaceById(sp.id);
      setSpacesDrawerOpen(false);
      toast(`Raum „${sp.name}“ importiert (${addedIds.length} Karten)!`);
    } catch (err) {
      toast(`Raum-Import fehlgeschlagen: ${err.message || err}`);
    }
  }

  async function exportFullBackupJson() {
    const persistedCards = DATA.cards.filter((c) => !isBuiltInDemoCard(c));
    const blobs = await collectBlobsForExport(persistedCards, state.forgeDocs || []);
    // NEVER leak user API keys (discogs/freesound) into backup JSON!
    const safeCoreLoop = {
      activeAdapters: state.coreLoop?.activeAdapters || ["deezer", "archive_audio"],
      dismissedBySpace: state.coreLoop?.dismissedBySpace || {},
      negSignalsBySpace: state.coreLoop?.negSignalsBySpace || {},
    };
    const payload = {
      schema: "feed-local-backup-v2",
      exportedAt: new Date().toISOString(),
      spaces: state.spaces,
      rssSubs: state.rssSubs,
      hideDemoCards: state.hideDemoCards,
      spatialTagsByCard: state.spatialTagsByCard,
      shareSpatialTagsGlobal: state.shareSpatialTagsGlobal,
      linkRepairsByCard: state.linkRepairsByCard,
      recipeSnapshots: state.recipeSnapshots,
      feedPresets: state.feedPresets,
      savedStyles: state.savedStyles,
      pinsBySpace: state.pinsBySpace,
      placementsBySpace: state.placementsBySpace,
      coreLoop: safeCoreLoop,
      forgeDocs: state.forgeDocs,
      cards: persistedCards,
      blobs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `feed-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    const blobCnt = Object.keys(blobs).length;
    toast(`Komplett-Backup exportiert (${persistedCards.length} Karten, ${state.rssSubs.length} Feeds${blobCnt ? `, ${blobCnt} Medien` : ""})!`);
  }

  async function importFullBackupJson(file) {
    try {
      const txt = await file.text();
      const obj = JSON.parse(txt);
      if (!obj || !["feed-local-backup-v1", "feed-local-backup-v2"].includes(obj.schema)) {
        throw new Error("Unbekanntes Backup-Format");
      }
      const blobCnt = await restoreBlobsFromImport(obj.blobs);
      if (Array.isArray(obj.spaces) && obj.spaces.length) {
        state.spaces = obj.spaces;
        persistSpacesLocal();
      }
      if (Array.isArray(obj.rssSubs)) {
        state.rssSubs = obj.rssSubs;
        persistRssSubs();
      }
      if (typeof obj.hideDemoCards === "boolean") {
        state.hideDemoCards = obj.hideDemoCards;
        persistHideDemos();
      }
      if (obj.spatialTagsByCard && typeof obj.spatialTagsByCard === "object") {
        state.spatialTagsByCard = { ...state.spatialTagsByCard, ...obj.spatialTagsByCard };
        persistSpatialTags();
      }
      if (typeof obj.shareSpatialTagsGlobal === "boolean") {
        state.shareSpatialTagsGlobal = obj.shareSpatialTagsGlobal;
        persistShareSpatialGlobal();
      }
      if (obj.linkRepairsByCard && typeof obj.linkRepairsByCard === "object") {
        state.linkRepairsByCard = { ...state.linkRepairsByCard, ...obj.linkRepairsByCard };
        persistLinkRepairs();
      }
      if (obj.pinsBySpace && typeof obj.pinsBySpace === "object") {
        state.pinsBySpace = { ...state.pinsBySpace, ...obj.pinsBySpace };
        persistPinsLocal();
      }
      if (obj.placementsBySpace && typeof obj.placementsBySpace === "object") {
        for (const [spId, pos] of Object.entries(obj.placementsBySpace)) {
          state.placementsBySpace[spId] = pos;
          ENG.saveSpacePlacements(spId, pos).catch(() => {});
        }
      }
      if (obj.coreLoop && typeof obj.coreLoop === "object") {
        state.coreLoop = {
          activeAdapters: Array.isArray(obj.coreLoop.activeAdapters) && obj.coreLoop.activeAdapters.length
            ? obj.coreLoop.activeAdapters
            : state.coreLoop.activeAdapters,
          keys: state.coreLoop.keys || { discogs: "", freesound: "" },
          dismissedBySpace: { ...(state.coreLoop.dismissedBySpace || {}), ...(obj.coreLoop.dismissedBySpace || {}) },
          negSignalsBySpace: { ...(state.coreLoop.negSignalsBySpace || {}), ...(obj.coreLoop.negSignalsBySpace || {}) },
        };
        persistCoreLoopState();
      }
      if (Array.isArray(obj.forgeDocs) && obj.forgeDocs.length) {
        state.forgeDocs = obj.forgeDocs;
        for (const d of obj.forgeDocs) await ENG.saveForgeDoc(d);
      }
      if (Array.isArray(obj.cards)) {
        for (const c of obj.cards) await upsertPersistedCard(c, false);
      }
      renderSpacePills();
      renderPinRail();
      renderSourcesDrawer();
      renderGrid();
      toast(`Backup wiederhergestellt (${(obj.cards || []).length} Karten, ${(obj.rssSubs || []).length} Feeds${blobCnt ? `, ${blobCnt} Medien` : ""})!`);
    } catch (err) {
      toast(`Backup-Import fehlgeschlagen: ${err.message || err}`);
    }
  }

  $("#btn-sources-drawer")?.addEventListener("click", () => setSourcesDrawerOpen(!state.sourcesDrawerOpen));
  $("#btn-src-close")?.addEventListener("click", () => setSourcesDrawerOpen(false));
  $("#btn-src-distill")?.addEventListener("click", () => distillWebUrl($("#src-web-url")?.value));
  $("#src-web-url")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); distillWebUrl(e.target.value); }
  });
  $("#btn-src-rss-add")?.addEventListener("click", async () => {
    const inp = $("#src-rss-url");
    const url = (inp && inp.value.trim()) || "";
    if (!url) { toast("Bitte eine Feed- oder Blog-URL eingeben"); return; }
    const btn = $("#btn-src-rss-add");
    if (btn) btn.disabled = true;
    try {
      const n = await fetchAndStoreRssFeed(url, true);
      if (inp) inp.value = "";
      toast(`Feed abonniert — ${n} echte Karten geladen!`);
    } catch (err) {
      toast(`Feed-Abruf fehlgeschlagen: ${err.message || err}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  $("#src-rss-url")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); $("#btn-src-rss-add")?.click(); }
  });
  $("#btn-src-rss-refresh-all")?.addEventListener("click", async () => {
    const activeSubs = state.rssSubs.filter((s) => !s.muted);
    if (!activeSubs.length) { toast("Keine aktiven abonnierten Feeds vorhanden"); return; }
    let total = 0;
    for (const sub of activeSubs) {
      try { total += await fetchAndStoreRssFeed(sub.url, true, 8); } catch {}
    }
    toast(`${activeSubs.length} Feed(s) aktualisiert (${total} Karten)`);
  });
  $("#btn-src-open-archive")?.addEventListener("click", () => setArchiveDrawerOpen(true));
  $("#btn-src-adapter-dig")?.addEventListener("click", () => {
    const q = ($("#src-adapter-query")?.value || "").trim();
    digWithAdapters({ customQuery: q });
  });
  $("#src-adapter-query")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      digWithAdapters({ customQuery: e.target.value.trim() });
    }
  });
  $("#src-key-discogs")?.addEventListener("input", (e) => {
    state.coreLoop.keys.discogs = e.target.value.trim();
    persistCoreLoopState();
    renderSourcesDrawer();
  });
  $("#src-key-freesound")?.addEventListener("input", (e) => {
    state.coreLoop.keys.freesound = e.target.value.trim();
    persistCoreLoopState();
    renderSourcesDrawer();
  });
  $("#src-opml-file")?.addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) importOpmlFile(f);
    e.target.value = "";
  });
  $("#sources-drawer")?.addEventListener("click", async (e) => {
    const adBtn = e.target.closest("[data-src-adapter]");
    if (adBtn) {
      const id = adBtn.dataset.srcAdapter;
      const cur = new Set(state.coreLoop.activeAdapters || []);
      if (cur.has(id)) {
        if (cur.size > 1) cur.delete(id);
      } else {
        cur.add(id);
      }
      state.coreLoop.activeAdapters = Array.from(cur);
      persistCoreLoopState();
      renderSourcesDrawer();
      return;
    }
    const qSub = e.target.closest("[data-src-quick-sub]");
    if (qSub) {
      try {
        const n = await fetchAndStoreRssFeed(qSub.dataset.srcQuickSub, true, 8);
        toast(`Feed abonniert (${n} Karten)!`);
      } catch (err) {
        toast(`Feed-Abruf fehlgeschlagen: ${err.message || err}`);
      }
      return;
    }
    const muteBtn = e.target.closest("[data-src-mute-idx]");
    if (muteBtn) {
      const sub = state.rssSubs[Number(muteBtn.dataset.srcMuteIdx)];
      if (sub) {
        sub.muted = !sub.muted;
        persistRssSubs();
        renderSourcesDrawer();
        renderGrid();
        toast(sub.muted ? `„${shortLabel(sub.title, 24)}“ pausiert` : `„${shortLabel(sub.title, 24)}“ wieder aktiv`);
      }
      return;
    }
    const refBtn = e.target.closest("[data-src-refresh-idx]");
    if (refBtn) {
      const sub = state.rssSubs[Number(refBtn.dataset.srcRefreshIdx)];
      if (sub) {
        try {
          const n = await fetchAndStoreRssFeed(sub.url, true, 8);
          toast(`„${shortLabel(sub.title, 26)}“ aktualisiert (${n} Karten)`);
        } catch (err) {
          toast(`Fehler: ${err.message || err}`);
        }
      }
      return;
    }
    const delBtn = e.target.closest("[data-src-del-idx]");
    if (delBtn) {
      const idx = Number(delBtn.dataset.srcDelIdx);
      const removed = state.rssSubs.splice(idx, 1)[0];
      persistRssSubs();
      if (removed) {
        // Cleanly prune non-pinned/non-saved/non-curated RSS items belonging to this removed feed
        const protectedIds = new Set(Object.keys(state.savedByBaseId || {}));
        for (const sp of state.spaces || []) {
          for (const id of sp.curatedCardIds || []) protectedIds.add(id);
          for (const p of state.pinsBySpace[sp.id] || []) protectedIds.add(p.baseId);
        }
        const toDrop = DATA.cards.filter(
          (c) =>
            c.isRssItem &&
            !protectedIds.has(c.id) &&
            ((c.rssFeedUrl && c.rssFeedUrl === removed.url) || (removed.title && c.cluster === removed.title))
        );
        if (toDrop.length) {
          const dropSet = new Set(toDrop.map((c) => c.id));
          DATA.cards = DATA.cards.filter((c) => !dropSet.has(c.id));
          for (const c of toDrop) ENG.deleteLocalCard(c.id);
        }
      }
      renderSourcesDrawer();
      renderGrid();
      toast(`Abo entfernt: „${shortLabel(removed?.title || "", 26)}“`);
    }
  });
  $("#btn-src-xml-import")?.addEventListener("click", () => importRawRssXmlInBrowser($("#src-xml-inp")?.value));
  $("#toggle-hide-demos")?.addEventListener("change", (e) => {
    state.hideDemoCards = !!e.target.checked;
    persistHideDemos();
    renderGrid();
    toast(state.hideDemoCards ? "Demo-Karten ausgeblendet — nur deine echten Quellen & Karten!" : "Demo-Karten wieder eingeblendet");
  });
  $("#toggle-share-spatial-tags")?.addEventListener("change", (e) => {
    state.shareSpatialTagsGlobal = !!e.target.checked;
    persistShareSpatialGlobal();
    renderSourcesDrawer();
    toast(
      state.shareSpatialTagsGlobal
        ? "Anonyme Nachbarschafts-Tag-Signale für öffentliche Karten aktiviert (E2EE/Lokal bleibt privat)"
        : "Räumliches Tag-Schärfen wieder rein lokal"
    );
  });
  $("#btn-src-backup")?.addEventListener("click", exportFullBackupJson);
  $("#src-restore-file")?.addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) importFullBackupJson(f);
    e.target.value = "";
  });

  // ==================== QUICK-SEARCH PALETTE ('/' or Ctrl+K) ====================
  function buildQuickSearchItems(rawQuery) {
    const q = String(rawQuery || "").trim().toLowerCase();
    const out = [];
    for (const sp of state.spaces || []) {
      const hay = `${sp.name || ""} ${(sp.collectionOnly ? "sammlung" : "feed")} ${sp.liveOnly ? "live netz" : ""}`.toLowerCase();
      if (!q || hay.includes(q)) {
        const score = q ? (sp.name.toLowerCase().startsWith(q) ? 120 : 80) : sp.pinnedHome ? 45 : 20;
        out.push({
          kind: "space",
          id: sp.id,
          title: sp.name,
          sub: sp.collectionOnly
            ? `Sammlung · ${(sp.curatedCardIds || []).length} Karten`
            : sp.liveOnly
            ? "Live-Netz · offenes Web"
            : "Live-Feed",
          color: sp.color || "#368470",
          badge: sp.collectionOnly ? "Sammlung" : "Raum",
          score,
        });
      }
    }
    for (const c of DATA.cards || []) {
      if (state.hideDemoCards && isBuiltInDemoCard(c)) continue;
      if (isCardFromMutedFeed(c)) continue;
      const tagsTxt = (c.tags || []).map((t) => `#${t}`).join(" ");
      const hay = `${c.title || ""} ${c.author || ""} ${c.cluster || ""} ${c.body || ""} ${tagsTxt}`.toLowerCase();
      if (q && !hay.includes(q)) continue;
      let score = c.isRssItem || c.isWebDistilled ? 65 : c.isUserLocal || c.isForgeDoc ? 60 : c.isArchiveHarvest ? 55 : 25;
      if (q) {
        const tl = String(c.title || "").toLowerCase();
        if (tl.startsWith(q)) score += 90;
        else if (tl.includes(q)) score += 55;
        else if (tagsTxt.toLowerCase().includes(q)) score += 35;
        else score += 15;
      }
      out.push({
        kind: "card",
        id: c.id,
        title: c.title || "Ohne Titel",
        sub: `${c.author || c.cluster || ""}${tagsTxt ? ` · ${tagsTxt}` : ""}`,
        color: c.color || "#368470",
        badge: c.isRssItem ? "Live" : c.isWebDistilled ? "Web" : c.isArchiveHarvest ? "Archiv" : c.isUserLocal ? "Eigene" : "Karte",
        score,
      });
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, 18);
  }

  function renderQuickSearch() {
    const listEl = $("#qs-results");
    const cntEl = $("#qs-count");
    if (!listEl) return;
    const items = buildQuickSearchItems(state.quickSearchQuery);
    state._qsItems = items;
    if (state.quickSearchIdx >= items.length) state.quickSearchIdx = Math.max(0, items.length - 1);
    if (cntEl) cntEl.textContent = `${items.length} Treffer`;
    if (!items.length) {
      listEl.innerHTML = `<div class="cd-empty" style="padding:18px;text-align:center;">Keine passenden Karten oder Räume gefunden.</div>`;
      return;
    }
    listEl.innerHTML = items
      .map(
        (it, idx) => `
      <button type="button" class="qs-row ${idx === state.quickSearchIdx ? "is-active" : ""}" data-qs-idx="${idx}" role="option" aria-selected="${idx === state.quickSearchIdx ? "true" : "false"}">
        <span class="qs-dot" style="background:${esc(it.color)}"></span>
        <span class="qs-row-main">
          <span class="qs-row-title">${esc(it.title)}</span>
          <span class="qs-row-sub">${esc(it.sub)}</span>
        </span>
        <span class="qs-row-kind">${esc(it.badge)}</span>
      </button>`
      )
      .join("");
  }

  function openQuickSearch() {
    closeAllSideDrawers();
    state.quickSearchOpen = true;
    state.quickSearchQuery = "";
    state.quickSearchIdx = 0;
    const ov = $("#quick-search-overlay");
    if (ov) ov.classList.remove("hidden");
    const inp = $("#qs-input");
    if (inp) {
      inp.value = "";
      inp.focus();
    }
    renderQuickSearch();
  }

  function closeQuickSearch() {
    state.quickSearchOpen = false;
    $("#quick-search-overlay")?.classList.add("hidden");
  }

  function jumpToSearchResult(item) {
    if (!item) return;
    closeQuickSearch();
    if (item.kind === "space") {
      const sp = state.spaces.find((s) => s.id === item.id);
      if (sp) {
        state.activeSpaceId = sp.id;
        sp.lastUsedAt = Date.now();
        persistSpacesLocal();
        state.diveStack = [];
        state.floorZ = 0;
        state.unfoldedCard = null;
        state.cam.x = state.target.x = 0;
        state.cam.y = state.target.y = 0;
        state.vel.x = state.vel.y = 0;
        renderSpacePills();
        renderGrid("up");
        toast(`Raum: ${sp.name}`);
      }
      return;
    }
    const card = DATA.cards.find((c) => c.id === item.id);
    if (!card) return;
    // Stay in active space if the card already lives there; otherwise jump cleanly to Live-Netz / native space!
    const curSp = activeSpace();
    let targetSp = curSp;
    const isLive = !!(card.isRssItem || card.isWebDistilled || card.isUserLocal || card.isForgeDoc);
    if (curSp.collectionOnly && !(curSp.curatedCardIds || []).includes(card.id)) {
      targetSp = (isLive && state.spaces.find((s) => s.id === "live-netz")) || findNativeSpaceForCard(card, curSp);
    } else if (curSp.liveOnly && isBuiltInDemoCard(card)) {
      targetSp = findNativeSpaceForCard(card, curSp);
    } else if (!isLive && !(curSp.sources || []).includes(card.pool)) {
      targetSp = findNativeSpaceForCard(card, curSp);
    }
    state.activeSpaceId = targetSp.id;
    state.diveStack = [];
    state.floorZ = 0;
    state.unfoldedCard = null;
    state.lastExitBaseId = card.id;
    renderSpacePills();
    renderGrid("up");
    const landed = state.currentTiles.find((t) => t.baseId === card.id);
    if (landed) {
      state.cam.x = state.target.x = landed.wx;
      state.cam.y = state.target.y = landed.wy;
      state.vel.x = state.vel.y = 0;
      updateHudNow();
      toast(`Gefunden: „${shortLabel(card.title, 32)}“`);
    } else {
      toast(`„${shortLabel(card.title, 32)}“ (ggf. durch Radius/Format gefiltert)`);
    }
  }

  $("#qs-input")?.addEventListener("input", (e) => {
    state.quickSearchQuery = e.target.value;
    state.quickSearchIdx = 0;
    renderQuickSearch();
  });
  $("#qs-input")?.addEventListener("keydown", (e) => {
    const items = state._qsItems || [];
    if (e.key === "ArrowDown" && items.length) {
      e.preventDefault();
      state.quickSearchIdx = (state.quickSearchIdx + 1) % items.length;
      renderQuickSearch();
      $("#qs-results .qs-row.is-active")?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "ArrowUp" && items.length) {
      e.preventDefault();
      state.quickSearchIdx = (state.quickSearchIdx - 1 + items.length) % items.length;
      renderQuickSearch();
      $("#qs-results .qs-row.is-active")?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && items.length) {
      e.preventDefault();
      jumpToSearchResult(items[state.quickSearchIdx] || items[0]);
    }
  });
  $("#qs-results")?.addEventListener("click", (e) => {
    const row = e.target.closest("[data-qs-idx]");
    if (!row) return;
    const item = (state._qsItems || [])[Number(row.dataset.qsIdx)];
    if (item) jumpToSearchResult(item);
  });
  $("#quick-search-overlay")?.addEventListener("click", (e) => {
    if (e.target === $("#quick-search-overlay")) closeQuickSearch();
  });

  // ==================== HARMONIC TILING FOCUS CANVAS (SWISS GRID × TILING WM) ====================
  const FE_EPS = 1e-4;
  const feR6 = (v) => Math.round(Number(v || 0) * 1e6) / 1e6;
  const FE_HARMONIC_STOPS = [
    [1 / 8, "1/8", "7/8"],
    [1 / 7, "1/7", "6/7"],
    [1 / 6, "1/6", "5/6"],
    [1 / 5, "1/5", "4/5"],
    [1 / 4, "1/4", "3/4"],
    [1 / 3, "1/3", "2/3"],
    [1 / 2, "1/2", "1/2"],
    [2 / 3, "2/3", "1/3"],
    [3 / 4, "3/4", "1/4"],
    [4 / 5, "4/5", "1/5"],
    [5 / 6, "5/6", "1/6"],
    [6 / 7, "6/7", "1/7"],
    [7 / 8, "7/8", "1/8"],
  ];
  const FE_ASPECT_MAP = { "1:1": [1, 1], "4:3": [4, 3], "3:4": [3, 4], "16:10": [16, 10] };
  const FE_PANE_TINTS = [
    { bg: "", ink: "", label: "Papier" },
    { bg: "#f3ead8", ink: "#241c15", label: "Warm" },
    { bg: "#e4ede7", ink: "#162921", label: "Salbei" },
    { bg: "#1c2220", ink: "#eef2f0", label: "Nacht" },
    { bg: "#202b36", ink: "#edf3f8", label: "Schiefer" },
    { bg: "#3d221c", ink: "#f7ece8", label: "Ton" },
  ];

  function feNextPaneId(layout) {
    let n = (layout && layout.panes ? layout.panes.length : 0) + 1;
    const used = new Set((layout && layout.panes ? layout.panes : []).map((p) => p.id));
    while (used.has(`p${n}`)) n += 1;
    return `p${n}`;
  }

  function formatSquareFrac(v) {
    const clean = feR6(v);
    if (Math.abs(clean - Math.round(clean)) < 0.01) return String(Math.round(clean));
    const whole = Math.floor(clean + FE_EPS);
    const rem = clean - whole;
    let best = null;
    let bestD = 0.03;
    for (const [f, lbl] of FE_HARMONIC_STOPS) {
      const d = Math.abs(rem - f);
      if (d < bestD) { bestD = d; best = lbl; }
    }
    if (best) return whole > 0 ? `${whole} + ${best}` : best;
    return clean.toFixed(2).replace(/\.?0+$/, "");
  }

  function snapHarmonicSplit(rawPos, minPos, maxPos, minCell = 0.12) {
    const span = maxPos - minPos;
    if (span <= minCell * 2) return { pos: feR6((minPos + maxPos) / 2), label: "1/2 · 1/2" };
    const candidates = [];
    for (const [f, aLbl, bLbl] of FE_HARMONIC_STOPS) {
      const p = minPos + f * span;
      if (p >= minPos + minCell - FE_EPS && p <= maxPos - minCell + FE_EPS) {
        candidates.push({ pos: feR6(p), label: `${aLbl} · ${bLbl}`, bonus: f === 0.5 ? 0.012 : 0 });
      }
    }
    // Also include clean integer square gridlines inside (minPos, maxPos) when spanning > 1 square!
    for (let g = Math.ceil(minPos + minCell); g <= Math.floor(maxPos - minCell); g++) {
      if (g > minPos + minCell - FE_EPS && g < maxPos - minCell + FE_EPS) {
        candidates.push({ pos: g, label: `${formatSquareFrac(g - minPos)} · ${formatSquareFrac(maxPos - g)}`, bonus: 0.015 });
      }
    }
    if (!candidates.length) return { pos: feR6(Math.max(minPos + minCell, Math.min(maxPos - minCell, rawPos))), label: "" };
    let best = candidates[0];
    let bestScore = Infinity;
    for (const c of candidates) {
      const d = Math.abs(c.pos - rawPos) / span - c.bonus;
      if (d < bestScore) { bestScore = d; best = c; }
    }
    return best;
  }

  function snapFreeEdgePos(rawPos, minPos, maxPos) {
    const candidates = [];
    for (let g = Math.floor(minPos); g <= Math.ceil(maxPos); g++) {
      if (g >= minPos - FE_EPS && g <= maxPos + FE_EPS) {
        candidates.push({ pos: g, bonus: 0.04 });
      }
      for (const [f] of FE_HARMONIC_STOPS) {
        const p = feR6(g + f);
        if (p >= minPos - FE_EPS && p <= maxPos + FE_EPS) {
          candidates.push({ pos: p, bonus: f === 0.5 ? 0.015 : 0 });
        }
      }
    }
    candidates.push({ pos: feR6(maxPos), bonus: 0.03 });
    candidates.push({ pos: feR6(minPos), bonus: 0.03 });
    let best = candidates[0];
    let bestScore = Infinity;
    for (const c of candidates) {
      const d = Math.abs(c.pos - rawPos) - c.bonus;
      if (d < bestScore) { bestScore = d; best = c; }
    }
    return feR6(Math.max(minPos, Math.min(maxPos, best.pos)));
  }

  function ensureFocusPrimaryTextBrick(doc) {
    doc.bricks ||= [];
    let tb = doc.bricks.find((b) => b && b.type === "text");
    if (!tb) {
      tb = { type: "text", heading: "", text: "" };
      doc.bricks.unshift(tb);
    }
    return tb;
  }

  function ensureDocLayout(doc) {
    if (doc.layout && Array.isArray(doc.layout.panes) && doc.layout.panes.length) {
      doc.layout.cols = Math.max(1, Math.min(6, Math.round(Number(doc.layout.cols || 1))));
      doc.layout.rows = Math.max(1, Math.min(6, Math.round(Number(doc.layout.rows || 1))));
      if (!FE_ASPECT_MAP[doc.layout.tileAspect]) doc.layout.tileAspect = "1:1";
      if (![0, 6, 12].includes(Number(doc.layout.gap))) doc.layout.gap = 6;
      return doc.layout;
    }
    // Build clean 1x1 starting layout (migrating any legacy title/text/image/audio/quote bricks gracefully!)
    const tb = (doc.bricks || []).find((b) => b && b.type === "text");
    const imgB = (doc.bricks || []).find((b) => b && (b.type === "image" || b.type === "linked-photo"));
    const audB = (doc.bricks || []).find((b) => b && b.type === "audio");
    const qB = (doc.bricks || []).find((b) => b && b.type === "quote");
    const panes = [];
    if (imgB && (doc.title || (tb && tb.text))) {
      panes.push({
        id: "p1", x: 0, y: 0, w: 1, h: 1 / 3,
        kind: "heading", text: doc.title || (tb && tb.text) || "",
        align: "left", valign: "center", fit: "cover", bg: "", ink: "",
      });
      panes.push({
        id: "p2", x: 0, y: 1 / 3, w: 1, h: 2 / 3,
        kind: "image", text: imgB.caption || "", blobCid: imgB.blobCid || null, imageUrl: imgB.imageUrl || null,
        visualSignals: imgB.visualSignals || null,
        align: "left", valign: "top", fit: "cover", bg: "", ink: "",
      });
    } else if (audB) {
      panes.push({
        id: "p1", x: 0, y: 0, w: 1, h: 1,
        kind: "audio", text: "", audioLabel: audB.label || doc.title || "Audio",
        blobCid: audB.blobCid || null, durationSec: audB.durationSec || 30, peaks: audB.peaks || null,
        audioSignals: audB.audioSignals || null,
        align: "left", valign: "center", fit: "cover", bg: "", ink: "",
      });
    } else if (qB) {
      panes.push({
        id: "p1", x: 0, y: 0, w: 1, h: 1,
        kind: "quote", text: qB.text || "",
        originBaseId: qB.originBaseId || null, originAuthor: qB.originAuthor || "", originTitle: qB.originTitle || "",
        align: "left", valign: "center", fit: "cover", bg: "", ink: "",
      });
    } else {
      const seedText = [doc.title || "", (tb && tb.text) || ""].filter((s) => s.trim()).join("\n\n");
      panes.push({
        id: "p1", x: 0, y: 0, w: 1, h: 1,
        kind: "text", text: seedText,
        align: "left", valign: "top", fit: "cover", bg: "", ink: "",
      });
    }
    doc.layout = { cols: 1, rows: 1, tileAspect: "1:1", gap: 6, panes };
    return doc.layout;
  }

  function panesOverlap(a, b) {
    return a.x < b.x + b.w - FE_EPS && a.x + a.w > b.x + FE_EPS && a.y < b.y + b.h - FE_EPS && a.y + a.h > b.y + FE_EPS;
  }

  function paneFreeBounds(layout, pane) {
    let minLeft = 0;
    let maxRight = layout.cols;
    let minTop = 0;
    let maxBottom = layout.rows;
    for (const o of layout.panes || []) {
      if (o.id === pane.id) continue;
      // Horizontal neighbors overlapping pane's vertical interval
      if (o.y < pane.y + pane.h - FE_EPS && o.y + o.h > pane.y + FE_EPS) {
        if (o.x >= pane.x + pane.w - FE_EPS) maxRight = Math.min(maxRight, o.x);
        if (o.x + o.w <= pane.x + FE_EPS) minLeft = Math.max(minLeft, o.x + o.w);
      }
      // Vertical neighbors overlapping pane's horizontal interval
      if (o.x < pane.x + pane.w - FE_EPS && o.x + o.w > pane.x + FE_EPS) {
        if (o.y >= pane.y + pane.h - FE_EPS) maxBottom = Math.min(maxBottom, o.y);
        if (o.y + o.h <= pane.y + FE_EPS) minTop = Math.max(minTop, o.y + o.h);
      }
    }
    return { minLeft: feR6(minLeft), maxRight: feR6(maxRight), minTop: feR6(minTop), maxBottom: feR6(maxBottom) };
  }

  function computeLayoutSeams(layout) {
    const panes = layout.panes || [];
    const seams = [];
    // Vertical interior seams (x coordinate shared by leftPanes & rightPanes)
    const vCoords = [];
    for (const p of panes) {
      const xr = feR6(p.x + p.w);
      if (xr > FE_EPS && xr < layout.cols - FE_EPS && !vCoords.some((c) => Math.abs(c - xr) < FE_EPS)) {
        vCoords.push(xr);
      }
    }
    for (const sx of vCoords) {
      const leftP = panes.filter((p) => Math.abs((p.x + p.w) - sx) < FE_EPS);
      const rightP = panes.filter((p) => Math.abs(p.x - sx) < FE_EPS);
      if (!leftP.length || !rightP.length) continue;
      // Build touching components along Y so disjoint seams at the same x move independently
      const touchingLeft = leftP.filter((l) => rightP.some((r) => l.y < r.y + r.h - FE_EPS && l.y + l.h > r.y + FE_EPS));
      const touchingRight = rightP.filter((r) => touchingLeft.some((l) => l.y < r.y + r.h - FE_EPS && l.y + l.h > r.y + FE_EPS));
      if (!touchingLeft.length || !touchingRight.length) continue;
      const yMin = Math.min(...touchingLeft.map((p) => p.y), ...touchingRight.map((p) => p.y));
      const yMax = Math.max(...touchingLeft.map((p) => p.y + p.h), ...touchingRight.map((p) => p.y + p.h));
      const minBound = Math.max(...touchingLeft.map((p) => p.x));
      const maxBound = Math.min(...touchingRight.map((p) => p.x + p.w));
      if (maxBound - minBound < 0.24) continue;
      seams.push({
        id: `v:${sx}:${feR6(yMin)}`,
        axis: "v",
        pos: sx,
        spanStart: feR6(yMin),
        spanEnd: feR6(yMax),
        minBound: feR6(minBound),
        maxBound: feR6(maxBound),
        beforeIds: touchingLeft.map((p) => p.id),
        afterIds: touchingRight.map((p) => p.id),
      });
    }
    // Horizontal interior seams (y coordinate shared by topPanes & bottomPanes)
    const hCoords = [];
    for (const p of panes) {
      const yb = feR6(p.y + p.h);
      if (yb > FE_EPS && yb < layout.rows - FE_EPS && !hCoords.some((c) => Math.abs(c - yb) < FE_EPS)) {
        hCoords.push(yb);
      }
    }
    for (const sy of hCoords) {
      const topP = panes.filter((p) => Math.abs((p.y + p.h) - sy) < FE_EPS);
      const botP = panes.filter((p) => Math.abs(p.y - sy) < FE_EPS);
      if (!topP.length || !botP.length) continue;
      const touchingTop = topP.filter((t) => botP.some((b) => t.x < b.x + b.w - FE_EPS && t.x + t.w > b.x + FE_EPS));
      const touchingBot = botP.filter((b) => touchingTop.some((t) => t.x < b.x + b.w - FE_EPS && t.x + t.w > b.x + FE_EPS));
      if (!touchingTop.length || !touchingBot.length) continue;
      const xMin = Math.min(...touchingTop.map((p) => p.x), ...touchingBot.map((p) => p.x));
      const xMax = Math.max(...touchingTop.map((p) => p.x + p.w), ...touchingBot.map((p) => p.x + p.w));
      const minBound = Math.max(...touchingTop.map((p) => p.y));
      const maxBound = Math.min(...touchingBot.map((p) => p.y + p.h));
      if (maxBound - minBound < 0.24) continue;
      seams.push({
        id: `h:${sy}:${feR6(xMin)}`,
        axis: "h",
        pos: sy,
        spanStart: feR6(xMin),
        spanEnd: feR6(xMax),
        minBound: feR6(minBound),
        maxBound: feR6(maxBound),
        beforeIds: touchingTop.map((p) => p.id),
        afterIds: touchingBot.map((p) => p.id),
      });
    }
    return seams;
  }

  function splitOrClonePane(doc, paneId, dir, cloneMode = false) {
    const layout = ensureDocLayout(doc);
    const pane = layout.panes.find((p) => p.id === paneId) || layout.panes[0];
    if (!pane) return null;
    const isH = dir === "h";
    const newId = feNextPaneId(layout);
    const makeCopy = (x, y, w, h) => {
      if (cloneMode) {
        return {
          ...JSON.parse(JSON.stringify(pane)),
          id: newId,
          x: feR6(x),
          y: feR6(y),
          w: feR6(w),
          h: feR6(h),
        };
      }
      let nextKind = "text";
      if (!isH && pane.kind === "heading") nextKind = "image";
      else if (!isH && pane.kind === "image") nextKind = "caption";
      return {
        id: newId,
        x: feR6(x),
        y: feR6(y),
        w: feR6(w),
        h: feR6(h),
        kind: nextKind,
        text: "",
        align: "left",
        valign: nextKind === "caption" ? "bottom" : "top",
        fit: "cover",
        bg: "",
        ink: "",
        blobCid: null,
        imageUrl: null,
      };
    };

    // Harmonic denominator increment when cloning inside a flush row/column strip (1/2 | 1/2 -> 1/3 | 1/3 | 1/3 -> 1/4)!
    if (cloneMode) {
      const strip = layout.panes
        .filter((p) =>
          isH
            ? Math.abs(p.y - pane.y) < FE_EPS && Math.abs(p.h - pane.h) < FE_EPS
            : Math.abs(p.x - pane.x) < FE_EPS && Math.abs(p.w - pane.w) < FE_EPS
        )
        .sort((a, b) => (isH ? a.x - b.x : a.y - b.y));
      // Check if strip is contiguous
      let contig = strip.length >= 1 && strip.length < 8;
      for (let i = 1; i < strip.length; i++) {
        const prevEnd = isH ? strip[i - 1].x + strip[i - 1].w : strip[i - 1].y + strip[i - 1].h;
        const curStart = isH ? strip[i].x : strip[i].y;
        if (Math.abs(prevEnd - curStart) > FE_EPS) { contig = false; break; }
      }
      if (contig) {
        const totalStart = isH ? strip[0].x : strip[0].y;
        const totalEnd = isH ? strip[strip.length - 1].x + strip[strip.length - 1].w : strip[strip.length - 1].y + strip[strip.length - 1].h;
        const totalSpan = totalEnd - totalStart;
        const nNext = strip.length + 1;
        const unit = feR6(totalSpan / nNext);
        if (unit >= 0.12) {
          const insertIdx = strip.findIndex((p) => p.id === pane.id) + 1;
          const created = makeCopy(pane.x, pane.y, pane.w, pane.h);
          const ordered = [...strip.slice(0, insertIdx), created, ...strip.slice(insertIdx)];
          ordered.forEach((p, idx) => {
            const s = feR6(totalStart + idx * unit);
            const e = idx === ordered.length - 1 ? feR6(totalEnd) : feR6(totalStart + (idx + 1) * unit);
            if (isH) { p.x = s; p.w = feR6(e - s); }
            else { p.y = s; p.h = feR6(e - s); }
          });
          layout.panes.push(created);
          state.activeFocusPaneId = created.id;
          syncLayoutToDocSummary(doc);
          return created;
        }
      }
    }

    // Standard 50/50 split of the selected pane
    const dim = isH ? pane.w : pane.h;
    if (dim < 0.24) {
      toast("Zelle ist bereits auf kleinster Stufe (1/8)");
      return null;
    }
    const half = feR6(dim / 2);
    const rem = feR6(dim - half);
    const created = isH
      ? makeCopy(pane.x + half, pane.y, rem, pane.h)
      : makeCopy(pane.x, pane.y + half, pane.w, rem);
    if (isH) pane.w = half;
    else pane.h = half;
    layout.panes.push(created);
    state.activeFocusPaneId = created.id;
    syncLayoutToDocSummary(doc);
    return created;
  }

  function deleteFocusPane(doc, paneId) {
    const layout = ensureDocLayout(doc);
    if (layout.panes.length <= 1) {
      toast("Mindestens eine Kachel bleibt bestehen");
      return;
    }
    const idx = layout.panes.findIndex((p) => p.id === paneId);
    if (idx < 0) return;
    const [rem] = layout.panes.splice(idx, 1);
    // If single square (1x1) or exact flush sibling exists, let sibling smoothly reclaim space
    const flushLeft = layout.panes.find((p) => Math.abs((p.x + p.w) - rem.x) < FE_EPS && Math.abs(p.y - rem.y) < FE_EPS && Math.abs(p.h - rem.h) < FE_EPS);
    const flushRight = layout.panes.find((p) => Math.abs(p.x - (rem.x + rem.w)) < FE_EPS && Math.abs(p.y - rem.y) < FE_EPS && Math.abs(p.h - rem.h) < FE_EPS);
    const flushTop = layout.panes.find((p) => Math.abs((p.y + p.h) - rem.y) < FE_EPS && Math.abs(p.x - rem.x) < FE_EPS && Math.abs(p.w - rem.w) < FE_EPS);
    const flushBot = layout.panes.find((p) => Math.abs(p.y - (rem.y + rem.h)) < FE_EPS && Math.abs(p.x - rem.x) < FE_EPS && Math.abs(p.w - rem.w) < FE_EPS);
    if (layout.cols === 1 && layout.rows === 1) {
      if (flushLeft) flushLeft.w = feR6(flushLeft.w + rem.w);
      else if (flushRight) { flushRight.x = rem.x; flushRight.w = feR6(flushRight.w + rem.w); }
      else if (flushTop) flushTop.h = feR6(flushTop.h + rem.h);
      else if (flushBot) { flushBot.y = rem.y; flushBot.h = feR6(flushBot.h + rem.h); }
    }
    state.activeFocusPaneId = (layout.panes[Math.max(0, idx - 1)] || layout.panes[0]).id;
    syncLayoutToDocSummary(doc);
  }

  function addPaneAtEmptySlot(doc, col, row) {
    const layout = ensureDocLayout(doc);
    const probe = { id: "__probe__", x: col, y: row, w: 1, h: 1 };
    if (layout.panes.some((p) => panesOverlap(p, probe))) return null;
    const isCornerCaption = (col >= layout.cols - 1 && row >= layout.rows - 1) && layout.panes.some((p) => p.kind === "image");
    const created = {
      id: feNextPaneId(layout),
      x: col,
      y: row,
      w: 1,
      h: 1,
      kind: isCornerCaption ? "caption" : "text",
      text: "",
      align: "left",
      valign: isCornerCaption ? "bottom" : "top",
      fit: "cover",
      bg: "",
      ink: "",
      blobCid: null,
      imageUrl: null,
    };
    layout.panes.push(created);
    state.activeFocusPaneId = created.id;
    syncLayoutToDocSummary(doc);
    return created;
  }

  function adjustFocusGridSize(doc, dCol, dRow) {
    const layout = ensureDocLayout(doc);
    const nextCols = Math.max(1, Math.min(6, layout.cols + dCol));
    const nextRows = Math.max(1, Math.min(6, layout.rows + dRow));
    if (nextCols === layout.cols && nextRows === layout.rows) return;
    if (nextCols < layout.cols) {
      const kept = [];
      for (const p of layout.panes) {
        if (p.x >= nextCols - FE_EPS) continue;
        if (p.x + p.w > nextCols + FE_EPS) p.w = feR6(Math.max(0.125, nextCols - p.x));
        kept.push(p);
      }
      if (!kept.length) return;
      layout.panes = kept;
    }
    if (nextRows < layout.rows) {
      const kept = [];
      for (const p of layout.panes) {
        if (p.y >= nextRows - FE_EPS) continue;
        if (p.y + p.h > nextRows + FE_EPS) p.h = feR6(Math.max(0.125, nextRows - p.y));
        kept.push(p);
      }
      if (!kept.length) return;
      layout.panes = kept;
    }
    layout.cols = nextCols;
    layout.rows = nextRows;
    if (!layout.panes.some((p) => p.id === state.activeFocusPaneId)) {
      state.activeFocusPaneId = layout.panes[0].id;
    }
    syncLayoutToDocSummary(doc);
  }

  function syncLayoutToDocSummary(doc) {
    const layout = ensureDocLayout(doc);
    const panes = [...(layout.panes || [])].sort((a, b) => (a.y - b.y) || (a.x - b.x));
    const headP = panes.find((p) => p.kind === "heading" && (p.text || "").trim());
    const textP = panes.find((p) => (p.kind === "text" || p.kind === "caption" || p.kind === "quote") && (p.text || "").trim());
    const audP = panes.find((p) => p.kind === "audio" && (p.audioLabel || p.blobCid));
    const rawTitle = (headP && headP.text.trim()) || (textP && textP.text.trim().split(/[\n.!?]/)[0].trim()) || (audP && audP.audioLabel) || "";
    doc.title = rawTitle ? shortLabel(rawTitle, 76) : "";
    const proseParts = panes
      .filter((p) => (p.kind === "text" || p.kind === "caption" || p.kind === "quote") && (p.text || "").trim())
      .map((p) => p.text.trim());
    doc.subtitle = (proseParts[0] || doc.title || "").slice(0, 220);

    // Mirror panes into doc.bricks so Search, Signals (Audio DSP + Vision), Backup v2 & Space Sharing stay 100% lossless!
    const nextBricks = [];
    for (const p of panes) {
      if (p.kind === "image" && (p.blobCid || p.imageUrl)) {
        nextBricks.push({
          type: "image",
          blobCid: p.blobCid || null,
          imageUrl: p.imageUrl || null,
          caption: p.text || "",
          visualSignals: p.visualSignals || null,
        });
      } else if (p.kind === "audio" && (p.blobCid || p.audioLabel)) {
        nextBricks.push({
          type: "audio",
          blobCid: p.blobCid || null,
          label: p.audioLabel || "Audio",
          durationSec: p.durationSec || 30,
          peaks: p.peaks || null,
          startSec: 0,
          endSec: p.durationSec || 30,
          audioSignals: p.audioSignals || null,
        });
      } else if (p.kind === "quote" && (p.text || "").trim()) {
        nextBricks.push({
          type: "quote",
          text: p.text.trim(),
          originBaseId: p.originBaseId || null,
          originAuthor: p.originAuthor || "",
          originTitle: p.originTitle || "",
        });
      } else if ((p.text || "").trim()) {
        nextBricks.push({
          type: "text",
          heading: p.kind === "heading" ? p.text.trim() : "",
          text: p.kind === "heading" ? "" : p.text.trim(),
        });
      }
    }
    doc.bricks = nextBricks.length ? nextBricks : [{ type: "text", heading: "", text: "" }];
    persistActiveForgeDoc();
    return doc;
  }

  function renderCompositionStageHtml(layout, style, opts = {}) {
    if (!layout) return "";
    if (layout.root) {
      const st = normalizeCardStyle(style);
      const sx = Math.max(1, Number(layout.spanX || 1));
      const sy = Math.max(1, Number(layout.spanY || 1));
      const dims = tilePixelDims({ spanX: sx, spanY: sy });
      const arNum = (dims.w / dims.h).toFixed(4);
      const isMini = opts.mode === "mini";
      const gapPx = isMini ? Math.round(Number(layout.gap ?? 6) / 2) : Number(layout.gap ?? 6);
      const halfGap = gapPx / 2;
      const fontCls = st.font === "editorial" ? " font-editorial" : st.font === "mono" ? " font-mono" : "";
      const stageCls = isMini ? `t-comp-stage${fontCls}` : `cm-comp-stage${fontCls}`;
      const leaves = [];
      bspCollectGeometry(layout.root, { x: 0, y: 0, w: 1, h: 1 }, leaves, []);
      const panesHtml = leaves
        .map(({ leaf: p, rect }) => {
          const lPct = rect.x * 100;
          const tPct = rect.y * 100;
          const wPct = rect.w * 100;
          const hPct = rect.h * 100;
          const posStyle = gapPx > 0
            ? `left:calc(${lPct.toFixed(4)}% + ${halfGap}px);top:calc(${tPct.toFixed(4)}% + ${halfGap}px);width:calc(${wPct.toFixed(4)}% - ${gapPx}px);height:calc(${hPct.toFixed(4)}% - ${gapPx}px);--comp-pane-r:${isMini ? 4 : 7}px;`
            : `left:${lPct.toFixed(4)}%;top:${tPct.toFixed(4)}%;width:${wPct.toFixed(4)}%;height:${hPct.toFixed(4)}%;--comp-pane-r:0px;`;
          const colStyle = `${p.bg ? `--pane-bg:${esc(p.bg)};` : ""}${p.ink ? `--pane-ink:${esc(p.ink)};` : ""}`;
          return `<div class="comp-pane kind-${esc(p.kind || "text")} align-${esc(p.align || "left")} valign-${esc(p.valign || "top")}" style="${posStyle}${colStyle}"><div class="comp-pane-in">${renderBspLeafReadHtml(p, opts, isMini)}</div></div>`;
        })
        .join("");
      return `<div class="${stageCls}" style="aspect-ratio:${dims.w} / ${dims.h};--comp-ar:${arNum};--comp-bg:${esc(st.bg || "var(--surface)")};--comp-ink:${esc(st.ink || "var(--text)")};--comp-accent:${esc(st.accent || "var(--accent)")};">${panesHtml}</div>`;
    }
    if (!Array.isArray(layout.panes) || !layout.panes.length) return "";
    const st = normalizeCardStyle(style);
    const cols = Math.max(1, Number(layout.cols || 1));
    const rows = Math.max(1, Number(layout.rows || 1));
    const [aw, ah] = FE_ASPECT_MAP[layout.tileAspect] || [1, 1];
    const ratioStr = `${cols * aw} / ${rows * ah}`;
    const arNum = ((cols * aw) / (rows * ah)).toFixed(4);
    const isMini = opts.mode === "mini";
    const gapPx = isMini ? Math.round((Number(layout.gap ?? 6) / 2)) : Number(layout.gap ?? 6);
    const halfGap = gapPx / 2;
    const fontCls = st.font === "editorial" ? " font-editorial" : st.font === "mono" ? " font-mono" : "";
    const stageCls = isMini ? `t-comp-stage${fontCls}` : `cm-comp-stage${fontCls}`;
    const panesHtml = layout.panes
      .map((p) => {
        const lPct = (p.x / cols) * 100;
        const tPct = (p.y / rows) * 100;
        const wPct = (p.w / cols) * 100;
        const hPct = (p.h / rows) * 100;
        const posStyle = gapPx > 0
          ? `left:calc(${lPct.toFixed(4)}% + ${halfGap}px);top:calc(${tPct.toFixed(4)}% + ${halfGap}px);width:calc(${wPct.toFixed(4)}% - ${gapPx}px);height:calc(${hPct.toFixed(4)}% - ${gapPx}px);--comp-pane-r:${isMini ? 4 : 7}px;`
          : `left:${lPct.toFixed(4)}%;top:${tPct.toFixed(4)}%;width:${wPct.toFixed(4)}%;height:${hPct.toFixed(4)}%;--comp-pane-r:0px;`;
        const colStyle = `${p.bg ? `--pane-bg:${esc(p.bg)};` : ""}${p.ink ? `--pane-ink:${esc(p.ink)};` : ""}`;
        let inner = "";
        if (p.kind === "image") {
          const url = p.imageUrl || (p.blobCid ? state.blobUrls[p.blobCid] : null);
          inner = url
            ? `<img class="comp-img" src="${esc(url)}" alt="${esc(p.text || "")}" style="object-fit:${p.fit === "contain" ? "contain" : "cover"}" />`
            : `<div class="muted sm" style="margin:auto;opacity:0.45;">Bild</div>`;
        } else if (p.kind === "audio") {
          const playKey = `comp::${opts.cardUid || "c"}::${p.id}`;
          const playing = ENG.isAudioPlaying(playKey);
          const peaks = p.peaks || ENG.syntheticPeaks((opts.cardUid || "") + (p.audioLabel || p.id), isMini ? 18 : 34);
          inner = isMini
            ? `<div class="t-wave-strip" style="padding:3px 5px;"><div class="wf-bars">${ENG.renderWaveformBars(peaks, p.durationSec || 30, 0, p.durationSec || 30)}</div></div>`
            : `<div class="fe-pane-audio-box">
                 <div class="t-wave-strip">
                   <button type="button" class="wf-play-btn ${playing ? "playing" : ""}" data-comp-play="${esc(playKey)}" data-comp-pane-id="${esc(p.id)}">${playing ? "Stop" : "Play"}</button>
                   <div class="wf-bars">${ENG.renderWaveformBars(peaks, p.durationSec || 30, 0, p.durationSec || 30)}</div>
                   <span class="wf-slice-lbl">${ENG.fmtTime(p.durationSec || 30)}</span>
                 </div>
                 <div class="fe-pane-audio-meta">${esc(p.audioLabel || "Audio")}</div>
               </div>`;
        } else if (p.kind === "heading") {
          inner = `<h3 class="comp-h">${esc(p.text || "")}</h3>`;
        } else if (p.kind === "caption") {
          inner = `<p class="comp-cap">${esc(p.text || "")}</p>`;
        } else if (p.kind === "quote") {
          inner = `<blockquote class="comp-quote">„${esc(p.text || "")}“${p.originAuthor ? `<div class="fe-pane-quote-meta">— ${esc(p.originAuthor)}</div>` : ""}</blockquote>`;
        } else {
          inner = `<p class="comp-txt">${esc(p.text || "")}</p>`;
        }
        return `<div class="comp-pane kind-${esc(p.kind || "text")} align-${esc(p.align || "left")} valign-${esc(p.valign || "top")}" style="${posStyle}${colStyle}"><div class="comp-pane-in">${inner}</div></div>`;
      })
      .join("");
    return `<div class="${stageCls}" style="aspect-ratio:${ratioStr};--comp-ar:${arNum};--comp-bg:${esc(st.bg || "var(--surface)")};--comp-ink:${esc(st.ink || "var(--text)")};--comp-accent:${esc(st.accent || "var(--accent)")};">${panesHtml}</div>`;
  }

  function applyFocusPaperStyle(doc) {
    const paper = $("#fe-paper");
    if (!paper) return;
    const st = normalizeCardStyle(doc && doc.style);
    const layout = ensureDocLayout(doc);
    paper.style.setProperty("--fe-bg", st.bg || "");
    paper.style.setProperty("--fe-ink", st.ink || "");
    paper.style.setProperty("--fe-accent", st.accent || "#368470");
    paper.classList.toggle("font-editorial", st.font === "editorial");
    paper.classList.toggle("font-mono", st.font === "mono");

    // Compute serene responsive canvas dimensions preserving exact (cols * aw) : (rows * ah) proportions!
    const [aw, ah] = FE_ASPECT_MAP[layout.tileAspect] || [1, 1];
    const vw = Math.max(320, (window.innerWidth || 1280) - 96);
    const vh = Math.max(320, (window.innerHeight || 820) - 245);
    const targetUnit = layout.cols === 1 && layout.rows === 1 ? Math.min(460, vw, vh) : Math.min(250, vw / layout.cols, vh / layout.rows);
    const unitW = Math.max(92, targetUnit * (aw >= ah ? 1 : aw / ah));
    const unitH = Math.max(92, unitW * (ah / aw));
    let stageW = Math.round(unitW * layout.cols);
    let stageH = Math.round(unitH * layout.rows);
    if (stageW > vw) {
      const k = vw / stageW;
      stageW = Math.round(stageW * k);
      stageH = Math.round(stageH * k);
    }
    if (stageH > Math.max(vh, 520)) {
      const k = Math.max(vh, 520) / stageH;
      stageW = Math.round(stageW * k);
      stageH = Math.round(stageH * k);
    }
    paper.style.setProperty("--fe-stage-w", `${Math.max(220, stageW)}px`);
    paper.style.setProperty("--fe-stage-h", `${Math.max(200, stageH)}px`);

    const accInp = $("#fe-accent");
    if (accInp && /^#[0-9a-f]{6}$/i.test(st.accent || "")) accInp.value = st.accent;
    $$("#fe-font-switch [data-fe-font]").forEach((b) => b.classList.toggle("active", b.dataset.feFont === (st.font || "modern")));
    $$("#fe-aspect-switch [data-fe-aspect]").forEach((b) => b.classList.toggle("active", b.dataset.feAspect === layout.tileAspect));
    $$("#fe-gap-switch [data-fe-gap]").forEach((b) => b.classList.toggle("active", Number(b.dataset.feGap) === Number(layout.gap ?? 6)));
    $$("#fe-paper-swatches [data-fe-paper]").forEach((b) => b.classList.toggle("is-active", b.dataset.fePaper.toLowerCase() === String(st.bg || "").toLowerCase()));
  }

  function renderFocusPickerList() {
    const listEl = $("#fe-picker-list");
    if (!listEl) return;
    const q = String($("#fe-picker-inp")?.value || "").trim().toLowerCase();
    const candidates = (DATA.cards || [])
      .filter((c) => (!state.hideDemoCards || !isBuiltInDemoCard(c)) && !isCardFromMutedFeed(c))
      .filter((c) => !q || `${c.title || ""} ${c.author || ""} ${c.cluster || ""}`.toLowerCase().includes(q))
      .slice(0, 12);
    if (!candidates.length) {
      listEl.innerHTML = `<div class="muted sm" style="padding:6px;">Keine passenden Karten gefunden.</div>`;
      return;
    }
    listEl.innerHTML = candidates
      .map(
        (c) => `
      <button type="button" class="fe-picker-item" data-fe-embed-card="${esc(c.id)}">
        <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><strong>${esc(shortLabel(c.title, 46))}</strong></span>
        <span class="mono sm muted" style="flex-shrink:0;">${esc(shortLabel(c.author || c.cluster || "", 18))}</span>
      </button>`
      )
      .join("");
  }

  function renderFocusPaneDock(doc, layout, activePane) {
    const dock = $("#fe-pane-dock");
    if (!dock || !activePane) return;
    const kinds = [
      ["heading", "Titel"],
      ["text", "Text"],
      ["image", "Bild"],
      ["audio", "Audio"],
      ["caption", "Caption"],
      ["quote", "Zitat"],
    ];
    const kindBtns = kinds
      .map(([k, lbl]) => `<button type="button" class="fe-dock-btn ${activePane.kind === k ? "is-on" : ""}" data-fe-pane-kind="${k}">${lbl}</button>`)
      .join("");
    const dimTxt = `${formatSquareFrac(activePane.w)}×${formatSquareFrac(activePane.h)}`;
    const tintBtns = FE_PANE_TINTS.map((tt) => {
      const isOn = String(activePane.bg || "").toLowerCase() === tt.bg.toLowerCase();
      const swatchBg = tt.bg || "var(--fe-bg, var(--surface))";
      return `<button type="button" class="fe-pane-tint ${isOn ? "is-on" : ""}" data-fe-pane-tint="${esc(tt.bg)}" data-fe-pane-tink="${esc(tt.ink)}" title="Zellen-Ton: ${esc(tt.label)}" style="background:${swatchBg};"></button>`;
    }).join("");
    const extraMediaBtns =
      activePane.kind === "image"
        ? `<button type="button" class="fe-dock-btn" data-fe-pick-img="${esc(activePane.id)}" title="Bild von Platte laden">Bild…</button>
           <button type="button" class="fe-dock-btn ${activePane.fit === "contain" ? "is-on" : ""}" data-fe-toggle-fit="${esc(activePane.id)}" title="Einpassen statt Zuschneiden">${activePane.fit === "contain" ? "Ganz" : "Füllen"}</button>`
        : activePane.kind === "audio"
        ? `<button type="button" class="fe-dock-btn" data-fe-pick-audio="${esc(activePane.id)}" title="Audio-Datei laden & analysieren">Audio…</button>`
        : `<button type="button" class="fe-dock-btn ${activePane.align === "left" ? "is-on" : ""}" data-fe-align="left" title="Links">⇤</button>
           <button type="button" class="fe-dock-btn ${activePane.align === "center" ? "is-on" : ""}" data-fe-align="center" title="Zentriert">⇔</button>
           <button type="button" class="fe-dock-btn ${activePane.align === "right" ? "is-on" : ""}" data-fe-align="right" title="Rechts">⇥</button>
           <button type="button" class="fe-dock-btn ${activePane.valign === "top" ? "is-on" : ""}" data-fe-valign="top" title="Oben">⤒</button>
           <button type="button" class="fe-dock-btn ${activePane.valign === "center" ? "is-on" : ""}" data-fe-valign="center" title="Mitte">⇕</button>
           <button type="button" class="fe-dock-btn ${activePane.valign === "bottom" ? "is-on" : ""}" data-fe-valign="bottom" title="Unten">⤓</button>`;

    dock.innerHTML = `
      <span class="fe-dock-meta">${layout.cols}×${layout.rows} · ${esc(dimTxt)}</span>
      <span class="fe-dock-sep"></span>
      <div class="fe-dock-group">${kindBtns}</div>
      <span class="fe-dock-sep"></span>
      <div class="fe-dock-group">
        <button type="button" class="fe-dock-btn" data-fe-split="h" title="Zelle horizontal teilen (50/50)">◫ →</button>
        <button type="button" class="fe-dock-btn" data-fe-split="v" title="Zelle vertikal teilen (z. B. oben Titel, unten Bild)">⬓ ↓</button>
        <button type="button" class="fe-dock-btn" data-fe-clone="h" title="Horizontal klonen (1/2 → 1/3 → 1/4)">⧉ →</button>
        <button type="button" class="fe-dock-btn" data-fe-clone="v" title="Vertikal klonen (1/2 → 1/3 → 1/4)">⧉ ↓</button>
      </div>
      <span class="fe-dock-sep"></span>
      <div class="fe-dock-group">${extraMediaBtns}</div>
      <span class="fe-dock-sep"></span>
      <div class="fe-dock-group">${tintBtns}</div>
      ${layout.panes.length > 1 ? `<button type="button" class="fe-dock-btn is-del" data-fe-del-pane="${esc(activePane.id)}" title="Diese Kachel schließen">×</button>` : ""}`;
  }

  function activeFocusForgeDoc() {
    if (state.focusEditingExisting) return ensureForgeDocs();
    return ensureWorkingForgeDraft();
  }

  function renderFocusEditor() {
    const doc = activeFocusForgeDoc();
    const layout = ensureDocLayout(doc);
    if (!state.activeFocusPaneId || !layout.panes.some((p) => p.id === state.activeFocusPaneId)) {
      state.activeFocusPaneId = layout.panes[0].id;
    }
    const activePane = layout.panes.find((p) => p.id === state.activeFocusPaneId) || layout.panes[0];

    const tagsInp = $("#fe-tags");
    if (tagsInp && document.activeElement !== tagsInp) {
      tagsInp.value = (doc.tags || []).map((t) => `#${String(t).replace(/^#/, "")}`).join(", ");
    }
    const existingLink = (doc.outgoingLinks && doc.outgoingLinks[0] && doc.outgoingLinks[0].url) || "";
    const linkRow = $("#fe-link-row");
    if (linkRow) linkRow.classList.toggle("hidden", !(state.focusLinkOpen || existingLink));
    const linkInp = $("#fe-link-url");
    if (linkInp && document.activeElement !== linkInp) linkInp.value = existingLink;
    const visBtn = $("#btn-fe-vis");
    if (visBtn) {
      const v = doc.visibility || "local";
      visBtn.textContent = ENG.visibilityShort(v, doc.channel);
      visBtn.classList.toggle("is-public", v === "public" || v === "anon");
    }

    const hasContent = layout.panes.some((p) => (p.text || "").trim() || p.blobCid || p.imageUrl) || layout.panes.length > 1 || layout.cols > 1 || layout.rows > 1;
    const statusEl = $("#fe-status");
    if (statusEl) {
      statusEl.textContent = `${layout.cols}×${layout.rows} · ${layout.panes.length} ${layout.panes.length === 1 ? "Zelle" : "Zellen"}`;
    }
    $("#btn-fe-new")?.classList.toggle("hidden", !hasContent);
    $("#fe-style-strip")?.classList.toggle("hidden", !state.focusStyleOpen);
    $("#btn-fe-style")?.classList.toggle("is-active", state.focusStyleOpen);
    $("#fe-card-picker")?.classList.toggle("hidden", !state.focusPickerOpen);
    if (state.focusPickerOpen) renderFocusPickerList();
    $("#btn-fe-rem-col")?.classList.toggle("hidden", layout.cols <= 1);
    $("#btn-fe-rem-row")?.classList.toggle("hidden", layout.rows <= 1);

    const spSel = $("#fe-target-space");
    if (spSel) {
      const targetId = state.focusTargetSpaceId && state.spaces.some((s) => s.id === state.focusTargetSpaceId)
        ? state.focusTargetSpaceId
        : activeSpace().id;
      state.focusTargetSpaceId = targetId;
      spSel.innerHTML = (state.spaces || [])
        .map((s) => `<option value="${esc(s.id)}" ${s.id === targetId ? "selected" : ""}>${esc(s.collectionOnly ? `★ ${s.name}` : s.name)}</option>`)
        .join("");
    }

    applyFocusPaperStyle(doc);
    renderFocusPaneDock(doc, layout, activePane);

    const stage = $("#fe-stage");
    if (!stage) return;
    const cols = layout.cols;
    const rows = layout.rows;
    const gapPx = Number(layout.gap ?? 6);
    const halfGap = gapPx / 2;

    // 1. Empty 1x1 architectural grid slots underneath uncovered squares
    let slotsHtml = "";
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const probe = { id: "__slot__", x: c, y: r, w: 1, h: 1 };
        if (layout.panes.some((p) => panesOverlap(p, probe))) continue;
        const lPct = (c / cols) * 100;
        const tPct = (r / rows) * 100;
        const wPct = (1 / cols) * 100;
        const hPct = (1 / rows) * 100;
        const pad = Math.max(3, halfGap);
        slotsHtml += `<button type="button" class="fe-grid-slot" data-fe-add-slot="${c}:${r}" style="left:calc(${lPct.toFixed(4)}% + ${pad}px);top:calc(${tPct.toFixed(4)}% + ${pad}px);width:calc(${wPct.toFixed(4)}% - ${pad * 2}px);height:calc(${hPct.toFixed(4)}% - ${pad * 2}px);" title="Neue Kachel in Zeile ${r + 1}, Spalte ${c + 1} anlegen">
          <span class="fe-grid-slot-plus">+</span>
          <span class="fe-grid-slot-coord">Z${r + 1} · S${c + 1}</span>
        </button>`;
      }
    }

    // 2. Positioned panes + free-edge stretch handles on the selected pane
    const panesHtml = layout.panes
      .map((p) => {
        const isSel = p.id === activePane.id;
        const lPct = (p.x / cols) * 100;
        const tPct = (p.y / rows) * 100;
        const wPct = (p.w / cols) * 100;
        const hPct = (p.h / rows) * 100;
        const posStyle = gapPx > 0
          ? `left:calc(${lPct.toFixed(4)}% + ${halfGap}px);top:calc(${tPct.toFixed(4)}% + ${halfGap}px);width:calc(${wPct.toFixed(4)}% - ${gapPx}px);height:calc(${hPct.toFixed(4)}% - ${gapPx}px);`
          : `left:${lPct.toFixed(4)}%;top:${tPct.toFixed(4)}%;width:${wPct.toFixed(4)}%;height:${hPct.toFixed(4)}%;`;
        const colStyle = `${p.bg ? `--pane-bg:${esc(p.bg)};` : ""}${p.ink ? `--pane-ink:${esc(p.ink)};` : ""}`;

        let bodyHtml = "";
        if (p.kind === "image") {
          const url = p.imageUrl || (p.blobCid ? state.blobUrls[p.blobCid] : null);
          const visSummary = p.visualSignals && ENG.formatSignalSummary ? ENG.formatSignalSummary({ visual: p.visualSignals }) : "";
          bodyHtml = url
            ? `<div class="fe-pane-img-wrap">
                 <img src="${esc(url)}" alt="${esc(p.text || "")}" style="object-fit:${p.fit === "contain" ? "contain" : "cover"}" />
                 <button type="button" class="fe-pane-img-chip" data-fe-pick-img="${esc(p.id)}" title="${esc(visSummary || "Bild tauschen")}">${visSummary ? esc(shortLabel(visSummary, 22)) : "Tauschen"}</button>
               </div>`
            : `<button type="button" class="fe-pane-media-empty" data-fe-pick-img="${esc(p.id)}">
                 <span style="font-size:20px;line-height:1;">+</span>
                 <span>Bild wählen oder reinziehen</span>
               </button>`;
        } else if (p.kind === "audio") {
          const hasAud = Boolean(p.blobCid || p.audioLabel);
          const playKey = `fe::${doc.id}::${p.id}`;
          const playing = ENG.isAudioPlaying(playKey);
          const peaks = p.peaks || ENG.syntheticPeaks(doc.id + p.id, 30);
          const sigSummary = p.audioSignals && ENG.formatSignalSummary ? ENG.formatSignalSummary({ audio: p.audioSignals }) : "";
          bodyHtml = hasAud
            ? `<div class="fe-pane-audio-box">
                 <div class="t-wave-strip">
                   <button type="button" class="wf-play-btn ${playing ? "playing" : ""}" data-fe-play-pane="${esc(p.id)}">${playing ? "Stop" : "Play"}</button>
                   <div class="wf-bars">${ENG.renderWaveformBars(peaks, p.durationSec || 30, 0, p.durationSec || 30)}</div>
                   <span class="wf-slice-lbl">${ENG.fmtTime(p.durationSec || 30)}</span>
                 </div>
                 <div class="fe-pane-audio-meta">${esc(p.audioLabel || "Audio")}${sigSummary ? ` · ${esc(sigSummary)}` : ""}</div>
               </div>`
            : `<button type="button" class="fe-pane-media-empty" data-fe-pick-audio="${esc(p.id)}">
                 <span style="font-size:20px;line-height:1;">♪</span>
                 <span>Audio laden oder reinziehen</span>
               </button>`;
        } else if (p.kind === "quote") {
          bodyHtml = `<div class="fe-pane-quote-bar">
            <textarea class="fe-pane-ta" data-fe-pane-ta="${esc(p.id)}" placeholder="Zitat schreiben oder über „+ Karte“ einbetten…">${esc(p.text || "")}</textarea>
            ${p.originAuthor ? `<div class="fe-pane-quote-meta">— ${esc(p.originAuthor)}</div>` : ""}
          </div>`;
        } else {
          const ph =
            p.kind === "heading"
              ? "Überschrift…"
              : p.kind === "caption"
              ? "Bildunterschrift / Notiz…"
              : "Schreib los — oder zieh ein Bild / Audio direkt in dieses Feld…";
          bodyHtml = `<textarea class="fe-pane-ta" data-fe-pane-ta="${esc(p.id)}" placeholder="${esc(ph)}">${esc(p.text || "")}</textarea>`;
        }

        // Free-edge span handles on the selected pane (for stretching across empty columns/rows or trimming back!)
        let edgeHandlesHtml = "";
        if (isSel && (cols > 1 || rows > 1)) {
          const fb = paneFreeBounds(layout, p);
          if (fb.maxRight > p.x + p.w + FE_EPS || (p.w > 0.26 && fb.maxRight >= p.x + p.w - FE_EPS && !layout.panes.some((o) => o.id !== p.id && Math.abs(o.x - (p.x + p.w)) < FE_EPS && o.y < p.y + p.h - FE_EPS && o.y + o.h > p.y + FE_EPS))) {
            edgeHandlesHtml += `<div class="fe-edge-handle side-right" data-fe-edge="${esc(p.id)}:right" title="Ziehen zum Ausdehnen nach rechts (Doppelklick = voll)"></div>`;
          }
          if (fb.maxBottom > p.y + p.h + FE_EPS || (p.h > 0.26 && fb.maxBottom >= p.y + p.h - FE_EPS && !layout.panes.some((o) => o.id !== p.id && Math.abs(o.y - (p.y + p.h)) < FE_EPS && o.x < p.x + p.w - FE_EPS && o.x + o.w > p.x + FE_EPS))) {
            edgeHandlesHtml += `<div class="fe-edge-handle side-bottom" data-fe-edge="${esc(p.id)}:bottom" title="Ziehen zum Ausdehnen nach unten (Doppelklick = voll)"></div>`;
          }
          if (fb.minLeft < p.x - FE_EPS) {
            edgeHandlesHtml += `<div class="fe-edge-handle side-left" data-fe-edge="${esc(p.id)}:left" title="Nach links ausdehnen"></div>`;
          }
          if (fb.minTop < p.y - FE_EPS) {
            edgeHandlesHtml += `<div class="fe-edge-handle side-top" data-fe-edge="${esc(p.id)}:top" title="Nach oben ausdehnen"></div>`;
          }
        }

        return `<div class="fe-pane kind-${esc(p.kind || "text")} align-${esc(p.align || "left")} valign-${esc(p.valign || "top")}${isSel ? " is-selected" : ""}${gapPx === 0 ? " is-gapless" : ""}" data-fe-pane="${esc(p.id)}" style="${posStyle}${colStyle}">
          <div class="fe-pane-inner">${bodyHtml}</div>
          ${edgeHandlesHtml}
        </div>`;
      })
      .join("");

    // 3. Shared interior tiling seam handles (stepped denominators 1/8 .. 7/8!)
    const seams = computeLayoutSeams(layout);
    state._feSeams = seams;
    const seamsHtml = seams
      .map((sm, idx) => {
        if (sm.axis === "v") {
          const lPct = (sm.pos / cols) * 100;
          const tPct = (sm.spanStart / rows) * 100;
          const hPct = ((sm.spanEnd - sm.spanStart) / rows) * 100;
          return `<div class="fe-seam-handle is-v" data-fe-seam="${idx}" style="left:${lPct.toFixed(4)}%;top:${tPct.toFixed(4)}%;height:${hPct.toFixed(4)}%;" title="Ziehen — rastet sauber auf 1/2, 1/3, 1/4 … 1/8 ein"></div>`;
        }
        const tPct = (sm.pos / rows) * 100;
        const lPct = (sm.spanStart / cols) * 100;
        const wPct = ((sm.spanEnd - sm.spanStart) / cols) * 100;
        return `<div class="fe-seam-handle is-h" data-fe-seam="${idx}" style="top:${tPct.toFixed(4)}%;left:${lPct.toFixed(4)}%;width:${wPct.toFixed(4)}%;" title="Ziehen — rastet sauber auf 1/2, 1/3, 1/4 … 1/8 ein"></div>`;
      })
      .join("");

    stage.innerHTML = slotsHtml + panesHtml + seamsHtml;
  }

  function openFocusEditor(focusTitle = false, opts = {}) {
    state.focusEditingExisting = !!opts.editExisting;
    const doc = activeFocusForgeDoc();
    const layout = ensureDocLayout(doc);
    closeAllSideDrawers();
    if (state.modal) closeCardModal();
    if (!opts.keepUnfolded) state.unfoldedCard = null;
    hideSelectionPopover();
    state.focusEditorOpen = true;
    state.focusPickerOpen = false;
    state.focusTargetSpaceId = activeSpace().id;
    state.activeFocusPaneId = (layout.panes[0] && layout.panes[0].id) || null;
    $("#focus-editor-overlay")?.classList.remove("hidden");
    renderFocusEditor();
    hydrateBlobsForBlocks(layout.panes).then((ch) => {
      if (ch && state.focusEditorOpen) renderFocusEditor();
    });
    if (focusTitle) {
      setTimeout(() => {
        const ta = $("#fe-stage .fe-pane.is-selected .fe-pane-ta");
        if (ta) ta.focus();
      }, 30);
    }
  }

  function closeFocusEditor() {
    if (!state.focusEditorOpen) return;
    state.focusEditorOpen = false;
    state.focusEditingExisting = false;
    state.focusPickerOpen = false;
    ENG.stopAudio(true);
    $("#focus-editor-overlay")?.classList.add("hidden");
    renderGrid();
  }

  function syncFocusFieldsToDoc() {
    const doc = activeFocusForgeDoc();
    if ($("#fe-tags")) {
      const rawTags = $("#fe-tags").value
        .split(/[,;\s]+/)
        .map((s) => s.trim().toLowerCase().replace(/^#/, ""))
        .filter((s) => s.length >= 2 && s.length <= 24);
      doc.tags = Array.from(new Set(rawTags)).slice(0, 8);
    }
    if ($("#fe-link-url")) {
      const rawUrl = $("#fe-link-url").value.trim();
      if (rawUrl) {
        const full = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
        let host = full;
        try { host = new URL(full).hostname.replace(/^www\./, ""); } catch {}
        doc.outgoingLinks = [{
          id: `lnk-${makeCid(full).split(":")[1]}`,
          label: host,
          url: full,
          status: "ok",
          archiveFallback: `https://web.archive.org/web/*/${full}`,
        }];
      } else {
        doc.outgoingLinks = [];
      }
    }
    return syncLayoutToDocSummary(doc);
  }

  async function publishFocusEditorCard() {
    const doc = syncFocusFieldsToDoc();
    const layout = ensureDocLayout(doc);
    const hasAnyContent = layout.panes.some((p) => (p.text || "").trim() || p.blobCid || p.imageUrl);
    if (!hasAnyContent) {
      toast("Füll erst mindestens eine Kachel mit Text, Bild oder Audio");
      $("#fe-stage .fe-pane.is-selected .fe-pane-ta")?.focus();
      return;
    }
    if (!doc.title) {
      const qP = layout.panes.find((p) => p.originTitle);
      doc.title = shortLabel(qP ? `Notiz zu ${qP.originTitle}` : "Komposition", 72);
    }
    const targetSpId = state.focusTargetSpaceId || activeSpace().id;
    const targetSp = state.spaces.find((s) => s.id === targetSpId) || activeSpace();
    if (targetSp.id !== activeSpace().id) {
      state.activeSpaceId = targetSp.id;
      renderSpacePills();
    }
    closeFocusEditor();
    await publishForgeDocToGrid(false);
    const publishedId = doc.publishedCardId;
    if (publishedId) {
      targetSp.curatedCardIds = Array.from(new Set([publishedId, ...(targetSp.curatedCardIds || [])]));
      persistSpacesLocal();
      renderGrid();
      const landed = state.currentTiles.find((t) => t.baseId === publishedId);
      if (landed) {
        state.cam.x = state.target.x = landed.wx;
        state.cam.y = state.target.y = landed.wy;
        updateHudNow();
      }
    }
  }

  async function attachFileToFocusPane(paneId, file) {
    if (!file) return;
    const doc = activeFocusForgeDoc();
    const layout = ensureDocLayout(doc);
    const pane = layout.panes.find((p) => p.id === paneId) || layout.panes[0];
    if (!pane) return;
    const isAudio = String(file.type || "").startsWith("audio/") || /\.(mp3|wav|ogg|flac|m4a|opus)$/i.test(file.name || "");
    const cid = makeCid(file.name + file.size + Date.now());
    if (isAudio) {
      toast(`Analysiere Audio „${shortLabel(file.name, 26)}“…`);
      const meta = await ENG.decodeAudioFileMeta(file);
      const url = await ENG.putBlob(cid, file, { name: file.name, type: file.type });
      state.blobUrls[cid] = url;
      pane.kind = "audio";
      pane.blobCid = cid;
      pane.audioLabel = file.name.replace(/\.[^.]+$/, "");
      pane.durationSec = meta.durationSec;
      pane.peaks = meta.peaks;
      pane.audioSignals = meta.audioSignals || null;
      syncLayoutToDocSummary(doc);
      renderFocusEditor();
      const s = meta.audioSignals && ENG.formatSignalSummary ? ENG.formatSignalSummary({ audio: meta.audioSignals }) : "";
      toast(`Audio in Kachel geladen${s ? ` (${s})` : ""}`);
    } else {
      const url = await ENG.putBlob(cid, file, { name: file.name, type: file.type });
      state.blobUrls[cid] = url;
      const vis = ENG.analyzeImageVisual ? await ENG.analyzeImageVisual(url) : null;
      pane.kind = "image";
      pane.blobCid = cid;
      pane.imageUrl = null;
      pane.text = pane.text || file.name.replace(/\.[^.]+$/, "");
      pane.visualSignals = vis || null;
      syncLayoutToDocSummary(doc);
      renderFocusEditor();
      const s = vis && ENG.formatSignalSummary ? ENG.formatSignalSummary({ visual: vis }) : "";
      toast(`Bild in Kachel geladen${s ? ` (${s})` : ""}`);
    }
  }

  // ---- Focus Mode Event Bindings ----
  $("#btn-fe-close")?.addEventListener("click", closeFocusEditor);
  $("#btn-fe-publish")?.addEventListener("click", publishFocusEditorCard);
  $("#btn-fe-style")?.addEventListener("click", () => {
    state.focusStyleOpen = !state.focusStyleOpen;
    renderFocusEditor();
  });
  $("#btn-fe-pick-card")?.addEventListener("click", () => {
    state.focusPickerOpen = !state.focusPickerOpen;
    renderFocusEditor();
    if (state.focusPickerOpen) $("#fe-picker-inp")?.focus();
  });
  $("#btn-fe-toggle-link")?.addEventListener("click", () => {
    state.focusLinkOpen = !state.focusLinkOpen;
    renderFocusEditor();
    if (state.focusLinkOpen) $("#fe-link-url")?.focus();
  });
  $("#btn-fe-add-col")?.addEventListener("click", () => { adjustFocusGridSize(activeFocusForgeDoc(), 1, 0); renderFocusEditor(); });
  $("#btn-fe-rem-col")?.addEventListener("click", () => { adjustFocusGridSize(activeFocusForgeDoc(), -1, 0); renderFocusEditor(); });
  $("#btn-fe-add-row")?.addEventListener("click", () => { adjustFocusGridSize(activeFocusForgeDoc(), 0, 1); renderFocusEditor(); });
  $("#btn-fe-rem-row")?.addEventListener("click", () => { adjustFocusGridSize(activeFocusForgeDoc(), 0, -1); renderFocusEditor(); });
  $("#fe-link-url")?.addEventListener("input", () => syncFocusFieldsToDoc());
  $("#fe-tags")?.addEventListener("input", () => syncFocusFieldsToDoc());
  $("#btn-fe-vis")?.addEventListener("click", () => {
    const doc = activeFocusForgeDoc();
    const order = ["local", "e2ee", "anon", "public"];
    const idx = order.indexOf(doc.visibility || "local");
    doc.visibility = order[(idx + 1) % order.length];
    persistActiveForgeDoc();
    renderFocusEditor();
  });
  $("#fe-picker-inp")?.addEventListener("input", renderFocusPickerList);
  $("#fe-target-space")?.addEventListener("change", (e) => {
    state.focusTargetSpaceId = e.target.value;
  });
  $("#fe-pane-img-inp")?.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (file) await attachFileToFocusPane(state._fePendingMediaPaneId || state.activeFocusPaneId, file);
  });
  $("#fe-pane-audio-inp")?.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (file) await attachFileToFocusPane(state._fePendingMediaPaneId || state.activeFocusPaneId, file);
  });
  $("#btn-fe-new")?.addEventListener("click", () => {
    state.focusEditingExisting = false;
    const sp = activeSpace();
    const fresh = normalizeForgeDoc({
      id: `forge-${Date.now().toString(36)}`,
      title: "",
      subtitle: "",
      tags: [],
      visibility: "local",
      style: forgeStyleFromActiveDisplayLens(sp.color),
      seeding: true,
      seedCount: 1,
      bricks: [{ type: "text", heading: "", text: "" }],
      layout: {
        cols: 1,
        rows: 1,
        tileAspect: "1:1",
        gap: 6,
        panes: [{ id: "p1", x: 0, y: 0, w: 1, h: 1, kind: "text", text: "", align: "left", valign: "top", fit: "cover", bg: "", ink: "" }],
      },
      citations: [],
      updatedAt: Date.now(),
    });
    state.forgeDocs.unshift(fresh);
    state.activeForgeId = fresh.id;
    state.activeFocusPaneId = "p1";
    ENG.saveForgeDoc(fresh);
    renderFocusEditor();
    $("#fe-stage .fe-pane-ta")?.focus();
    toast("Frisches 1×1-Blatt angelegt");
  });

  // Live typing inside any tiled pane (zero re-render, zero cursor jump!)
  $("#fe-stage")?.addEventListener("input", (e) => {
    const ta = e.target.closest("[data-fe-pane-ta]");
    if (!ta) return;
    const doc = activeFocusForgeDoc();
    const layout = ensureDocLayout(doc);
    const pane = layout.panes.find((p) => p.id === ta.dataset.fePaneTa);
    if (!pane) return;
    pane.text = ta.value;
    syncLayoutToDocSummary(doc);
    $("#btn-fe-new")?.classList.remove("hidden");
  });

  // Drag-and-drop image or audio straight onto any pane!
  $("#fe-stage")?.addEventListener("dragover", (e) => {
    const pEl = e.target.closest("[data-fe-pane]");
    if (!pEl) return;
    e.preventDefault();
    $$("#fe-stage .fe-pane.is-drop-over").forEach((el) => { if (el !== pEl) el.classList.remove("is-drop-over"); });
    pEl.classList.add("is-drop-over");
  });
  $("#fe-stage")?.addEventListener("dragleave", (e) => {
    const pEl = e.target.closest("[data-fe-pane]");
    if (pEl) pEl.classList.remove("is-drop-over");
  });
  $("#fe-stage")?.addEventListener("drop", async (e) => {
    const pEl = e.target.closest("[data-fe-pane]");
    if (!pEl) return;
    e.preventDefault();
    pEl.classList.remove("is-drop-over");
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) await attachFileToFocusPane(pEl.dataset.fePane, file);
  });

  // Double-click free-edge handle -> expand cleanly all the way to next pane or canvas edge!
  $("#fe-stage")?.addEventListener("dblclick", (e) => {
    const eh = e.target.closest("[data-fe-edge]");
    if (!eh) return;
    const [paneId, side] = eh.dataset.feEdge.split(":");
    const doc = activeFocusForgeDoc();
    const layout = ensureDocLayout(doc);
    const pane = layout.panes.find((p) => p.id === paneId);
    if (!pane) return;
    const fb = paneFreeBounds(layout, pane);
    if (side === "right") pane.w = feR6(Math.max(0.125, fb.maxRight - pane.x));
    else if (side === "bottom") pane.h = feR6(Math.max(0.125, fb.maxBottom - pane.y));
    else if (side === "left") { const r = pane.x + pane.w; pane.x = fb.minLeft; pane.w = feR6(r - fb.minLeft); }
    else if (side === "top") { const b = pane.y + pane.h; pane.y = fb.minTop; pane.h = feR6(b - fb.minTop); }
    syncLayoutToDocSummary(doc);
    renderFocusEditor();
  });

  // Pointer-capture drag for BOTH stepped-denominator tiling seams AND free-edge span handles!
  let feDrag = null;
  $("#fe-stage")?.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const stage = $("#fe-stage");
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const doc = activeFocusForgeDoc();
    const layout = ensureDocLayout(doc);

    const seamEl = e.target.closest("[data-fe-seam]");
    if (seamEl) {
      e.preventDefault();
      const sm = (state._feSeams || [])[Number(seamEl.dataset.feSeam)];
      if (!sm) return;
      seamEl.classList.add("is-active");
      feDrag = { mode: "seam", pointerId: e.pointerId, seam: sm, rect, doc, layout, el: seamEl };
      try { stage.setPointerCapture(e.pointerId); } catch {}
      return;
    }

    const edgeEl = e.target.closest("[data-fe-edge]");
    if (edgeEl) {
      e.preventDefault();
      const [paneId, side] = edgeEl.dataset.feEdge.split(":");
      const pane = layout.panes.find((p) => p.id === paneId);
      if (!pane) return;
      const bounds = paneFreeBounds(layout, pane);
      feDrag = { mode: "edge", pointerId: e.pointerId, pane, side, bounds, rect, doc, layout };
      try { stage.setPointerCapture(e.pointerId); } catch {}
    }
  });
  $("#fe-stage")?.addEventListener("pointermove", (e) => {
    if (!feDrag || e.pointerId !== feDrag.pointerId) return;
    const { rect, layout } = feDrag;
    const badge = $("#fe-drag-badge");
    const cols = layout.cols;
    const rows = layout.rows;
    const gapPx = Number(layout.gap ?? 6);
    const halfGap = gapPx / 2;

    const applyPaneStyleDom = (p) => {
      const el = $(`#fe-stage [data-fe-pane="${CSS.escape(p.id)}"]`);
      if (!el) return;
      const lPct = (p.x / cols) * 100;
      const tPct = (p.y / rows) * 100;
      const wPct = (p.w / cols) * 100;
      const hPct = (p.h / rows) * 100;
      if (gapPx > 0) {
        el.style.left = `calc(${lPct.toFixed(4)}% + ${halfGap}px)`;
        el.style.top = `calc(${tPct.toFixed(4)}% + ${halfGap}px)`;
        el.style.width = `calc(${wPct.toFixed(4)}% - ${gapPx}px)`;
        el.style.height = `calc(${hPct.toFixed(4)}% - ${gapPx}px)`;
      } else {
        el.style.left = `${lPct.toFixed(4)}%`;
        el.style.top = `${tPct.toFixed(4)}%`;
        el.style.width = `${wPct.toFixed(4)}%`;
        el.style.height = `${hPct.toFixed(4)}%`;
      }
    };

    if (feDrag.mode === "seam") {
      const sm = feDrag.seam;
      const isV = sm.axis === "v";
      const rawCoord = isV
        ? ((e.clientX - rect.left) / rect.width) * cols
        : ((e.clientY - rect.top) / rect.height) * rows;
      const snapped = snapHarmonicSplit(rawCoord, sm.minBound, sm.maxBound, 0.12);
      const nextPos = snapped.pos;
      if (Math.abs(nextPos - sm.pos) > FE_EPS) {
        for (const id of sm.beforeIds) {
          const p = layout.panes.find((x) => x.id === id);
          if (!p) continue;
          if (isV) p.w = feR6(nextPos - p.x);
          else p.h = feR6(nextPos - p.y);
          applyPaneStyleDom(p);
        }
        for (const id of sm.afterIds) {
          const p = layout.panes.find((x) => x.id === id);
          if (!p) continue;
          if (isV) { const end = p.x + p.w; p.x = nextPos; p.w = feR6(end - nextPos); }
          else { const end = p.y + p.h; p.y = nextPos; p.h = feR6(end - nextPos); }
          applyPaneStyleDom(p);
        }
        sm.pos = nextPos;
        if (feDrag.el) {
          if (isV) feDrag.el.style.left = `${((nextPos / cols) * 100).toFixed(4)}%`;
          else feDrag.el.style.top = `${((nextPos / rows) * 100).toFixed(4)}%`;
        }
      }
      if (badge) {
        badge.textContent = snapped.label || `${formatSquareFrac(nextPos - sm.minBound)} · ${formatSquareFrac(sm.maxBound - nextPos)}`;
        badge.classList.remove("hidden");
        const bx = isV ? (nextPos / cols) * rect.width : ((sm.spanStart + sm.spanEnd) / 2 / cols) * rect.width;
        const by = isV ? ((sm.spanStart + sm.spanEnd) / 2 / rows) * rect.height : (nextPos / rows) * rect.height;
        badge.style.left = `${Math.round(bx)}px`;
        badge.style.top = `${Math.round(by)}px`;
      }
      return;
    }

    if (feDrag.mode === "edge") {
      const { pane, side, bounds } = feDrag;
      if (side === "right") {
        const raw = ((e.clientX - rect.left) / rect.width) * cols;
        const nextR = snapFreeEdgePos(raw, pane.x + 0.125, bounds.maxRight);
        pane.w = feR6(nextR - pane.x);
      } else if (side === "bottom") {
        const raw = ((e.clientY - rect.top) / rect.height) * rows;
        const nextB = snapFreeEdgePos(raw, pane.y + 0.125, bounds.maxBottom);
        pane.h = feR6(nextB - pane.y);
      } else if (side === "left") {
        const raw = ((e.clientX - rect.left) / rect.width) * cols;
        const right = pane.x + pane.w;
        const nextL = snapFreeEdgePos(raw, bounds.minLeft, right - 0.125);
        pane.x = nextL;
        pane.w = feR6(right - nextL);
      } else if (side === "top") {
        const raw = ((e.clientY - rect.top) / rect.height) * rows;
        const bot = pane.y + pane.h;
        const nextT = snapFreeEdgePos(raw, bounds.minTop, bot - 0.125);
        pane.y = nextT;
        pane.h = feR6(bot - nextT);
      }
      applyPaneStyleDom(pane);
      if (badge) {
        badge.textContent = `${formatSquareFrac(pane.w)} × ${formatSquareFrac(pane.h)}`;
        badge.classList.remove("hidden");
        badge.style.left = `${Math.round(((pane.x + pane.w / 2) / cols) * rect.width)}px`;
        badge.style.top = `${Math.round(((pane.y + pane.h / 2) / rows) * rect.height)}px`;
      }
    }
  });
  const endFeDrag = (e) => {
    if (!feDrag || e.pointerId !== feDrag.pointerId) return;
    const finished = feDrag;
    feDrag = null;
    try { $("#fe-stage")?.releasePointerCapture(e.pointerId); } catch {}
    $("#fe-drag-badge")?.classList.add("hidden");
    syncLayoutToDocSummary(finished.doc);
    renderFocusEditor();
  };
  $("#fe-stage")?.addEventListener("pointerup", endFeDrag);
  $("#fe-stage")?.addEventListener("pointercancel", endFeDrag);

  $("#focus-editor-overlay")?.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      publishFocusEditorCard();
    }
  });
  $("#focus-editor-overlay")?.addEventListener("click", (e) => {
    const sw = e.target.closest("[data-fe-paper]");
    if (sw) {
      const doc = activeFocusForgeDoc();
      doc.style = { ...normalizeCardStyle(doc.style), bg: sw.dataset.fePaper, ink: sw.dataset.feInk };
      persistActiveForgeDoc();
      applyFocusPaperStyle(doc);
      return;
    }
    const fBtn = e.target.closest("[data-fe-font]");
    if (fBtn) {
      const doc = activeFocusForgeDoc();
      doc.style = { ...normalizeCardStyle(doc.style), font: fBtn.dataset.feFont };
      persistActiveForgeDoc();
      applyFocusPaperStyle(doc);
      return;
    }
    const aspBtn = e.target.closest("[data-fe-aspect]");
    if (aspBtn) {
      const doc = activeFocusForgeDoc();
      const layout = ensureDocLayout(doc);
      layout.tileAspect = aspBtn.dataset.feAspect;
      persistActiveForgeDoc();
      renderFocusEditor();
      return;
    }
    const gapBtn = e.target.closest("[data-fe-gap]");
    if (gapBtn) {
      const doc = activeFocusForgeDoc();
      const layout = ensureDocLayout(doc);
      layout.gap = Number(gapBtn.dataset.feGap);
      persistActiveForgeDoc();
      renderFocusEditor();
      return;
    }
    const kindBtn = e.target.closest("[data-fe-pane-kind]");
    if (kindBtn) {
      const doc = activeFocusForgeDoc();
      const layout = ensureDocLayout(doc);
      const pane = layout.panes.find((p) => p.id === state.activeFocusPaneId);
      if (pane) {
        pane.kind = kindBtn.dataset.fePaneKind;
        if (pane.kind === "heading") pane.valign = "center";
        if (pane.kind === "caption") pane.valign = "bottom";
        syncLayoutToDocSummary(doc);
        renderFocusEditor();
        if (pane.kind === "image" && !pane.blobCid && !pane.imageUrl) {
          state._fePendingMediaPaneId = pane.id;
        } else if (pane.kind === "audio" && !pane.blobCid) {
          state._fePendingMediaPaneId = pane.id;
        } else {
          $(`#fe-stage [data-fe-pane-ta="${CSS.escape(pane.id)}"]`)?.focus();
        }
      }
      return;
    }
    const splitBtn = e.target.closest("[data-fe-split]");
    if (splitBtn) {
      const doc = activeFocusForgeDoc();
      splitOrClonePane(doc, state.activeFocusPaneId, splitBtn.dataset.feSplit, false);
      renderFocusEditor();
      return;
    }
    const cloneBtn = e.target.closest("[data-fe-clone]");
    if (cloneBtn) {
      const doc = activeFocusForgeDoc();
      splitOrClonePane(doc, state.activeFocusPaneId, cloneBtn.dataset.feClone, true);
      renderFocusEditor();
      return;
    }
    const delPaneBtn = e.target.closest("[data-fe-del-pane]");
    if (delPaneBtn) {
      const doc = activeFocusForgeDoc();
      deleteFocusPane(doc, delPaneBtn.dataset.feDelPane);
      renderFocusEditor();
      return;
    }
    const alignBtn = e.target.closest("[data-fe-align]");
    if (alignBtn) {
      const doc = activeFocusForgeDoc();
      const pane = ensureDocLayout(doc).panes.find((p) => p.id === state.activeFocusPaneId);
      if (pane) { pane.align = alignBtn.dataset.feAlign; persistActiveForgeDoc(); renderFocusEditor(); }
      return;
    }
    const valignBtn = e.target.closest("[data-fe-valign]");
    if (valignBtn) {
      const doc = activeFocusForgeDoc();
      const pane = ensureDocLayout(doc).panes.find((p) => p.id === state.activeFocusPaneId);
      if (pane) { pane.valign = valignBtn.dataset.feValign; persistActiveForgeDoc(); renderFocusEditor(); }
      return;
    }
    const tintBtn = e.target.closest("[data-fe-pane-tint]");
    if (tintBtn) {
      const doc = activeFocusForgeDoc();
      const pane = ensureDocLayout(doc).panes.find((p) => p.id === state.activeFocusPaneId);
      if (pane) { pane.bg = tintBtn.dataset.fePaneTint || ""; pane.ink = tintBtn.dataset.fePaneTink || ""; persistActiveForgeDoc(); renderFocusEditor(); }
      return;
    }
    const fitBtn = e.target.closest("[data-fe-toggle-fit]");
    if (fitBtn) {
      const doc = activeFocusForgeDoc();
      const pane = ensureDocLayout(doc).panes.find((p) => p.id === fitBtn.dataset.feToggleFit);
      if (pane) { pane.fit = pane.fit === "contain" ? "cover" : "contain"; persistActiveForgeDoc(); renderFocusEditor(); }
      return;
    }
    const pickImg = e.target.closest("[data-fe-pick-img]");
    if (pickImg) {
      state._fePendingMediaPaneId = pickImg.dataset.fePickImg;
      $("#fe-pane-img-inp")?.click();
      return;
    }
    const pickAud = e.target.closest("[data-fe-pick-audio]");
    if (pickAud) {
      state._fePendingMediaPaneId = pickAud.dataset.fePickAudio;
      $("#fe-pane-audio-inp")?.click();
      return;
    }
    const playPane = e.target.closest("[data-fe-play-pane]");
    if (playPane) {
      const doc = activeFocusForgeDoc();
      const pane = ensureDocLayout(doc).panes.find((p) => p.id === playPane.dataset.fePlayPane);
      if (pane) {
        const key = `fe::${doc.id}::${pane.id}`;
        if (ENG.isAudioPlaying(key)) ENG.stopAudio(true);
        else ENG.playAudioSlice({ key, audioUrl: pane.blobCid ? state.blobUrls[pane.blobCid] : null, startSec: 0, endSec: pane.durationSec || 30, synthPreset: "tape" }, () => renderFocusEditor());
        renderFocusEditor();
      }
      return;
    }
    const slotBtn = e.target.closest("[data-fe-add-slot]");
    if (slotBtn) {
      const [c, r] = slotBtn.dataset.feAddSlot.split(":").map(Number);
      const doc = activeFocusForgeDoc();
      const created = addPaneAtEmptySlot(doc, c, r);
      if (created) {
        renderFocusEditor();
        $(`#fe-stage [data-fe-pane-ta="${CSS.escape(created.id)}"]`)?.focus();
      }
      return;
    }
    const embBtn = e.target.closest("[data-fe-embed-card]");
    if (embBtn) {
      const card = DATA.cards.find((c) => c.id === embBtn.dataset.feEmbedCard);
      if (card) {
        const doc = activeFocusForgeDoc();
        const layout = ensureDocLayout(doc);
        const pane = layout.panes.find((p) => p.id === state.activeFocusPaneId) || layout.panes[0];
        if (pane) {
          pane.kind = "quote";
          pane.text = shortLabel(card.body || card.title, 180);
          pane.originBaseId = card.id;
          pane.originAuthor = card.author || card.cluster || "";
          pane.originTitle = card.title || "";
        }
        addBacklinkToForgeDoc({ card, passage: shortLabel(card.body || card.title, 180), scope: "post", preferredMode: "quote" });
        syncLayoutToDocSummary(doc);
        state.focusPickerOpen = false;
        renderFocusEditor();
        toast(`Eingebettet: „${shortLabel(card.title, 28)}“`);
      }
      return;
    }
    const paneEl = e.target.closest("[data-fe-pane]");
    if (paneEl) {
      const pid = paneEl.dataset.fePane;
      const changed = pid !== state.activeFocusPaneId;
      if (changed) {
        state.activeFocusPaneId = pid;
        renderFocusEditor();
      }
      if (!e.target.closest("button") && !e.target.closest("[data-fe-edge]")) {
        $(`#fe-stage [data-fe-pane-ta="${CSS.escape(pid)}"]`)?.focus();
      }
    }
  });
  $("#fe-accent")?.addEventListener("input", (e) => {
    const doc = activeFocusForgeDoc();
    doc.style = { ...normalizeCardStyle(doc.style), accent: e.target.value };
    persistActiveForgeDoc();
    applyFocusPaperStyle(doc);
  });
  let _lastGeoMobile = isMobile();
  window.addEventListener("resize", () => {
    const nowMob = isMobile();
    if (nowMob !== _lastGeoMobile) {
      _lastGeoMobile = nowMob;
      applyTableGeometry();
      renderGrid();
    }
    if (state.focusEditorOpen) applyFocusPaperStyle(activeFocusForgeDoc());
  });

  // Register Offline-First Service Worker (PWA) & probe local companion server
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
  probeLocalCompanion();

  if ($("#btn-trace-drawer")) {
    $("#btn-trace-drawer").addEventListener("click", () => {
      toggleShelfPopover(false);
      setTraceDrawerOpen(!state.traceDrawerOpen);
    });
  }
  if ($("#btn-td-close")) {
    $("#btn-td-close").addEventListener("click", () => setTraceDrawerOpen(false));
  }
  if ($("#td-tabs")) {
    $("#td-tabs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-td-tab]");
      if (!b) return;
      state.traceTab = b.dataset.tdTab;
      renderTraceDrawer();
    });
  }
  if ($("#td-list")) {
    $("#td-list").addEventListener("click", (e) => {
      const acc = e.target.closest("[data-care-accept]");
      if (acc) {
        const [baseId, repId] = acc.dataset.careAccept.split("::");
        const list = state.linkRepairsByCard[baseId] || [];
        const hit = list.find((r) => r.id === repId);
        if (hit) {
          for (const r of list) if (r.linkId === hit.linkId) r.accepted = false;
          hit.accepted = true;
          persistLinkRepairs();
          updateTraceBadge();
          renderTraceDrawer();
          renderGrid();
          toast(`Link-Reparatur von ${hit.by} übernommen — Quelle auf der Karte geheilt!`);
        }
        return;
      }
      const con = e.target.closest("[data-care-connect]");
      if (con) {
        const [baseId, repId] = con.dataset.careConnect.split("::");
        const list = state.linkRepairsByCard[baseId] || [];
        const hit = list.find((r) => r.id === repId);
        if (hit) {
          hit.connected = true;
          persistLinkRepairs();
          renderTraceDrawer();
          toast(`Mit ${hit.by} über diese Karte verknüpft — E2EE-Austausch bereit!`);
        }
        return;
      }
      const op = e.target.closest("[data-td-open]");
      if (!op) return;
      const bid = op.dataset.tdOpen;
      setTraceDrawerOpen(false);
      jumpToLinkedPassage(bid, "", "post");
    });
  }

  // Boot: load shared #recipe=... or #composite=... + hydrate persistent local IndexedDB cards, trail & Galerie!
  if (location.hash && location.hash.startsWith("#recipe=")) {
    try {
      const sp = importRecipeObject(decodeRecipe(location.hash), " (Geteilt)");
      state.activeSpaceId = sp.id;
      toast(`Geteiltes Rezept „${sp.name}“ geladen!`);
    } catch {}
  } else if (location.hash && location.hash.startsWith("#composite=")) {
    try {
      const parsed = decodeCompositeOrRecipeToken(location.hash);
      if (parsed) {
        toggleCraftedVectorInRam(
          {
            ramId: `guest::boot-${makeCid(location.hash).slice(0, 8)}`,
            baseId: `guest::boot-${makeCid(location.hash).slice(0, 8)}`,
            title: `${parsed.owner || "Gast"}: ${parsed.name}`,
            owner: parsed.owner || "Gast",
            color: parsed.color || "#8e5ea2",
            cluster: `Gast: ${parsed.owner || "Gast"}`,
            vector: parsed.vector,
          },
          { isGuest: true }
        );
      }
    } catch {}
  }

  // ==================== V19: RÄUMLICHER 2D-TISCH + IN-PLACE BSP TILING + ECK-REGAL ====================
  let _bspSeq = 1;
  function bspGenId(prefix = "p") {
    return `${prefix}${Date.now().toString(36).slice(-4)}${(_bspSeq++).toString(36)}`;
  }

  function bspCreateLeaf(overrides = {}) {
    return {
      id: overrides.id || bspGenId("p"),
      kind: overrides.kind || "text",
      text: overrides.text || "",
      align: overrides.align || "left",
      valign: overrides.valign || (overrides.kind === "heading" ? "center" : overrides.kind === "caption" ? "bottom" : "top"),
      fit: overrides.fit || "cover",
      bg: overrides.bg || "",
      ink: overrides.ink || "",
      blobCid: overrides.blobCid || null,
      imageUrl: overrides.imageUrl || null,
      audioLabel: overrides.audioLabel || "",
      durationSec: overrides.durationSec || 0,
      peaks: overrides.peaks || null,
      audioSignals: overrides.audioSignals || null,
      visualSignals: overrides.visualSignals || null,
      originBaseId: overrides.originBaseId || null,
      originAuthor: overrides.originAuthor || "",
      originTitle: overrides.originTitle || "",
      originCid: overrides.originCid || "",
    };
  }

  function isBspTiledCard(t) {
    return !!(t && !t.isClearing && !t.isToothGap && t.layout && t.layout.root);
  }

  function bspCollectLeaves(node, out = []) {
    if (!node) return out;
    if (node.dir && node.a && node.b) {
      bspCollectLeaves(node.a, out);
      bspCollectLeaves(node.b, out);
    } else {
      out.push(node);
    }
    return out;
  }

  function bspFindLeaf(node, id) {
    if (!node) return null;
    if (node.dir && node.a && node.b) return bspFindLeaf(node.a, id) || bspFindLeaf(node.b, id);
    return node.id === id ? node : null;
  }

  function bspFindSplit(node, id) {
    if (!node || !node.dir) return null;
    if (node.id === id) return node;
    return bspFindSplit(node.a, id) || bspFindSplit(node.b, id);
  }

  function bspSplitLeaf(node, leafId, dir) {
    if (!node) return { root: node, newLeafId: null };
    if (node.dir && node.a && node.b) {
      const ra = bspSplitLeaf(node.a, leafId, dir);
      if (ra.newLeafId) return { root: { ...node, a: ra.root }, newLeafId: ra.newLeafId };
      const rb = bspSplitLeaf(node.b, leafId, dir);
      if (rb.newLeafId) return { root: { ...node, b: rb.root }, newLeafId: rb.newLeafId };
      return { root: node, newLeafId: null };
    }
    if (node.id !== leafId) return { root: node, newLeafId: null };
    const nextKind = dir === "v" && node.kind === "heading" ? "image" : "text";
    const fresh = bspCreateLeaf({ kind: nextKind });
    return {
      root: { id: bspGenId("s"), dir: dir === "v" ? "v" : "h", ratio: 0.5, a: node, b: fresh },
      newLeafId: fresh.id,
    };
  }

  function bspDeleteLeaf(node, leafId) {
    if (!node || !node.dir || !node.a || !node.b) return { root: node, deleted: false, fallbackId: node ? node.id : null };
    if (!node.a.dir && node.a.id === leafId) {
      const first = bspCollectLeaves(node.b)[0];
      return { root: node.b, deleted: true, fallbackId: first ? first.id : null };
    }
    if (!node.b.dir && node.b.id === leafId) {
      const first = bspCollectLeaves(node.a)[0];
      return { root: node.a, deleted: true, fallbackId: first ? first.id : null };
    }
    const ra = bspDeleteLeaf(node.a, leafId);
    if (ra.deleted) return { root: { ...node, a: ra.root }, deleted: true, fallbackId: ra.fallbackId };
    const rb = bspDeleteLeaf(node.b, leafId);
    if (rb.deleted) return { root: { ...node, b: rb.root }, deleted: true, fallbackId: rb.fallbackId };
    return { root: node, deleted: false, fallbackId: null };
  }

  function bspSwapLeaves(root, idA, idB) {
    if (!root || !idA || !idB || idA === idB) return false;
    const a = bspFindLeaf(root, idA);
    const b = bspFindLeaf(root, idB);
    if (!a || !b) return false;
    const keys = [
      "kind", "text", "align", "valign", "fit", "bg", "ink",
      "blobCid", "imageUrl", "audioLabel", "durationSec", "peaks",
      "audioSignals", "visualSignals", "originBaseId", "originAuthor", "originTitle", "originCid",
      "originUrl", "originImageUrl", "originBlobCid",
    ];
    for (const k of keys) {
      const tmp = a[k];
      a[k] = b[k];
      b[k] = tmp;
    }
    return true;
  }

  function bspCollectGeometry(node, rect = { x: 0, y: 0, w: 1, h: 1 }, leaves = [], seams = []) {
    if (!node) return { leaves, seams };
    if (node.dir && node.a && node.b) {
      const r = clamp(Number(node.ratio || 0.5), 0.125, 0.875);
      if (node.dir === "h") {
        const wA = rect.w * r;
        const seamX = rect.x + wA;
        seams.push({ splitId: node.id, axis: "v", ratio: r, rect, pos: seamX, spanStart: rect.y, spanEnd: rect.y + rect.h });
        bspCollectGeometry(node.a, { x: rect.x, y: rect.y, w: wA, h: rect.h }, leaves, seams);
        bspCollectGeometry(node.b, { x: seamX, y: rect.y, w: rect.w - wA, h: rect.h }, leaves, seams);
      } else {
        const hA = rect.h * r;
        const seamY = rect.y + hA;
        seams.push({ splitId: node.id, axis: "h", ratio: r, rect, pos: seamY, spanStart: rect.x, spanEnd: rect.x + rect.w });
        bspCollectGeometry(node.a, { x: rect.x, y: rect.y, w: rect.w, h: hA }, leaves, seams);
        bspCollectGeometry(node.b, { x: rect.x, y: seamY, w: rect.w, h: rect.h - hA }, leaves, seams);
      }
    } else {
      leaves.push({ leaf: node, rect });
    }
    return { leaves, seams };
  }

  function renderBspLeafReadHtml(p, opts = {}, isMini = false) {
    if (p.kind === "image") {
      const url = p.imageUrl || (p.blobCid ? state.blobUrls[p.blobCid] : null);
      const refHtml = !isMini && (p.originBaseId || p.originUrl)
        ? p.originBaseId
          ? `<button type="button" class="comp-img-ref" data-ip-open-origin="${esc(p.originBaseId)}" title="Original-Karte öffnen (${esc(p.originAuthor || p.originTitle || "Quelle")})">${esc(shortLabel(p.originAuthor || "Quelle", 16))} ↗</button>`
          : `<a class="comp-img-ref" href="${esc(p.originUrl)}" target="_blank" rel="noopener noreferrer" title="Original-Quelle öffnen">Quelle ↗</a>`
        : "";
      return url
        ? `<div class="comp-img-wrap"><img class="comp-img" src="${esc(url)}" alt="${esc(p.text || p.originTitle || "")}" style="object-fit:${p.fit === "contain" ? "contain" : "cover"}" />${refHtml}</div>`
        : `<div class="muted sm" style="margin:auto;opacity:0.4;">Bild</div>`;
    }
    if (p.kind === "audio") {
      const playKey = `comp::${opts.cardUid || "c"}::${p.id}`;
      const playing = ENG.isAudioPlaying(playKey);
      const peaks = p.peaks || ENG.syntheticPeaks((opts.cardUid || "") + (p.audioLabel || p.id), isMini ? 18 : 32);
      return `<div class="fe-pane-audio-box">
        <div class="t-wave-strip">
          <button type="button" class="wf-play-btn ${playing ? "playing" : ""}" data-ip-play-pane="${esc(p.id)}" data-ip-card="${esc(opts.cardUid || "")}" data-comp-play="${esc(playKey)}" data-comp-pane-id="${esc(p.id)}">${playing ? "Stop" : "Play"}</button>
          <div class="wf-bars">${ENG.renderWaveformBars(peaks, p.durationSec || 30, 0, p.durationSec || 30)}</div>
          <span class="wf-slice-lbl">${ENG.fmtTime(p.durationSec || 30)}</span>
        </div>
        <div class="fe-pane-audio-meta">${esc(p.audioLabel || "Audio")}</div>
      </div>`;
    }
    if (p.kind === "link") {
      const thumbUrl = p.originImageUrl || p.imageUrl || (p.originBlobCid ? state.blobUrls[p.originBlobCid] : null);
      let hostLbl = p.originAuthor || "";
      if (!hostLbl && p.originUrl) {
        try { hostLbl = new URL(p.originUrl).hostname.replace(/^www\./, ""); } catch {}
      }
      const titleTxt = (p.text || "").trim() || p.originTitle || p.originUrl || "Referenz";
      const portalHtml = p.originBaseId
        ? `<button type="button" class="comp-link-open" data-ip-open-origin="${esc(p.originBaseId)}" title="Verknüpfte Karte öffnen">Öffnen ↗</button>`
        : p.originUrl
        ? `<a class="comp-link-open" href="${esc(p.originUrl)}" target="_blank" rel="noopener noreferrer">Link ↗</a>`
        : "";
      return `<div class="comp-link-card">
        ${thumbUrl && !isMini ? `<img class="comp-link-thumb" src="${esc(thumbUrl)}" alt="" loading="lazy" />` : ""}
        <div class="comp-link-body">
          ${hostLbl ? `<div class="comp-link-host mono">${esc(shortLabel(hostLbl, 24))}</div>` : ""}
          <div class="comp-link-title">${esc(shortLabel(titleTxt, 90))}</div>
          ${portalHtml}
        </div>
      </div>`;
    }
    if (p.kind === "heading") return `<h3 class="comp-h">${esc(p.text || "")}</h3>`;
    if (p.kind === "caption") return `<p class="comp-cap">${esc(p.text || "")}</p>`;
    if (p.kind === "quote") {
      const authorMeta = p.originAuthor
        ? p.originBaseId && !isMini
          ? `<div class="fe-pane-quote-meta"><button type="button" class="comp-quote-link" data-ip-open-origin="${esc(p.originBaseId)}" title="Zur Original-Karte springen">— ${esc(p.originAuthor)} ↗</button></div>`
          : p.originUrl && !isMini
          ? `<div class="fe-pane-quote-meta"><a class="comp-quote-link" href="${esc(p.originUrl)}" target="_blank" rel="noopener noreferrer">— ${esc(p.originAuthor)} ↗</a></div>`
          : `<div class="fe-pane-quote-meta">— ${esc(p.originAuthor)}</div>`
        : "";
      return `<blockquote class="comp-quote">„${esc(p.text || "")}“${authorMeta}</blockquote>`;
    }
    return `<p class="comp-txt">${esc(p.text || "")}</p>`;
  }

  let _bspSaveTimer = null;
  function syncBspCardSummary(card, immediate = false) {
    if (!card || !card.layout || !card.layout.root) return;
    const leaves = bspCollectLeaves(card.layout.root);
    const hLeaf = leaves.find((p) => p.kind === "heading" && (p.text || "").trim());
    const tLeaf = leaves.find((p) => (p.kind === "text" || p.kind === "quote" || p.kind === "caption") && (p.text || "").trim());
    const rawTitle = (hLeaf && hLeaf.text) || (tLeaf && tLeaf.text.split("\n")[0]) || "Kachel";
    card.title = shortLabel(rawTitle.replace(/\s+/g, " ").trim(), 72) || "Kachel";
    card.body = leaves.map((p) => (p.text || "").trim()).filter(Boolean).join("\n").slice(0, 260) || "Kachel-Komposition";
    card.blocks = leaves
      .map((p) => {
        if (p.kind === "image" && (p.blobCid || p.imageUrl)) return { type: "image", blobCid: p.blobCid || null, imageUrl: p.imageUrl || null, caption: p.text || "" };
        if (p.kind === "audio" && (p.blobCid || p.audioLabel)) return { type: "audio", blobCid: p.blobCid || null, label: p.audioLabel || "Audio", durationSec: p.durationSec || 30, peaks: p.peaks || null };
        if (p.kind === "quote" && (p.text || "").trim()) return { type: "quote", text: p.text.trim(), cite: p.originAuthor || "", originBaseId: p.originBaseId || null };
        if ((p.text || "").trim()) return { type: "text", text: p.kind === "heading" ? `**${p.text.trim()}**` : p.text.trim() };
        return null;
      })
      .filter(Boolean);
    const prov = leaves
      .filter((p) => p.originBaseId)
      .map((p, idx) => ({
        originBaseId: p.originBaseId,
        originCid: p.originCid || "",
        originAuthor: p.originAuthor || "",
        originTitle: p.originTitle || "",
        sliceText: `[${idx + 1}] ${p.originTitle || p.text || ""}`,
      }));
    card.provenance = prov.length ? prov : null;
    card.isCollage = prov.length > 0;
    const visLeaf = leaves.find((p) => p.visualSignals);
    const audLeaf = leaves.find((p) => p.audioSignals);
    card.signals = {
      text: ENG.extractTextSignals ? ENG.extractTextSignals({ title: card.title, body: card.body, tags: card.tags || [] }) : { terms: [], era: null },
      ...(visLeaf ? { visual: visLeaf.visualSignals } : {}),
      ...(audLeaf ? { audio: audLeaf.audioSignals } : {}),
    };
    const saveNow = () => { ENG.saveLocalCard(card).catch(() => {}); };
    if (immediate) {
      clearTimeout(_bspSaveTimer);
      saveNow();
    } else {
      clearTimeout(_bspSaveTimer);
      _bspSaveTimer = setTimeout(saveNow, 220);
    }
  }

  const BSP_TYPO_MODES = {
    quiet: { label: "Leise", mult: 0.9, hWeight: 480, bWeight: 400, padX: 18, padY: 14, hLh: 1.12, bLh: 1.54 },
    standard: { label: "Normal", mult: 1.0, hWeight: 650, bWeight: 400, padX: 16, padY: 12, hLh: 1.06, bLh: 1.46 },
    poster: { label: "Plakat", mult: 1.2, hWeight: 780, bWeight: 450, padX: 14, padY: 10, hLh: 1.0, bLh: 1.38 },
  };

  function renderInPlaceBspTileHtml(t, sp) {
    const base = DATA.cards.find((c) => c.id === t.baseId) || t;
    const layout = base.layout;
    const sx = t.spanX || 1;
    const sy = t.spanY || 1;
    const cardAr = base.aspectRatio && CARD_ASPECTS[base.aspectRatio] ? base.aspectRatio : "1:1";
    const dims = tilePixelDims({ spanX: sx, spanY: sy, aspectRatio: sx === 1 && sy === 1 ? base.aspectRatio : null });
    const isEditing = state.editingTileId === t.baseId;
    const leaves = [];
    const seams = [];
    bspCollectGeometry(layout.root, { x: 0, y: 0, w: 1, h: 1 }, leaves, seams);
    if (isEditing && (!state.editingPaneId || !leaves.some((x) => x.leaf.id === state.editingPaneId))) {
      state.editingPaneId = leaves[0] ? leaves[0].leaf.id : null;
    }
    const activeLeaf = isEditing ? (leaves.find((x) => x.leaf.id === state.editingPaneId)?.leaf || leaves[0]?.leaf) : null;
    const st = normalizeCardStyle(base.cardStyle || { bg: "", ink: "", accent: sp.color || "#368470", font: "modern" });
    const gapPx = Number(layout.gap ?? 6);
    const halfGap = gapPx / 2;
    const pinned = isTilePinned(t, sp);
    const fontKey = ["modern", "editorial", "mono"].includes(st.font) ? st.font : "modern";
    const fontCls = fontKey === "editorial" ? " font-editorial" : fontKey === "mono" ? " font-mono" : "";
    const typoKey = BSP_TYPO_MODES[layout.typo] ? layout.typo : "standard";
    const rulesKey = ["none", "fine", "strong"].includes(layout.rules) ? layout.rules : "fine";

    const panesHtml = leaves
      .map(({ leaf: p, rect }) => {
        const isSel = isEditing && activeLeaf && p.id === activeLeaf.id;
        const lPct = rect.x * 100;
        const tPct = rect.y * 100;
        const wPct = rect.w * 100;
        const hPct = rect.h * 100;
        const posStyle = gapPx > 0
          ? `left:calc(${lPct.toFixed(4)}% + ${halfGap}px);top:calc(${tPct.toFixed(4)}% + ${halfGap}px);width:calc(${wPct.toFixed(4)}% - ${gapPx}px);height:calc(${hPct.toFixed(4)}% - ${gapPx}px);`
          : `left:${lPct.toFixed(4)}%;top:${tPct.toFixed(4)}%;width:${wPct.toFixed(4)}%;height:${hPct.toFixed(4)}%;`;
        const scaleStep = clamp(Math.round(Number(p.scaleStep || 0)), -2, 3);
        const scaleMult = Math.pow(1.15, scaleStep);
        const colStyle = `--pane-scale:${scaleMult.toFixed(3)};${p.bg ? `--pane-bg:${esc(p.bg)};` : ""}${p.ink ? `--pane-ink:${esc(p.ink)};` : ""}`;
        let innerHtml = "";
        if (isEditing) {
          if (p.kind === "image") {
            const url = p.imageUrl || (p.blobCid ? state.blobUrls[p.blobCid] : null);
            innerHtml = url
              ? `<div class="fe-pane-img-wrap">
                   <img src="${esc(url)}" alt="${esc(p.text || "")}" style="object-fit:${p.fit === "contain" ? "contain" : "cover"}" />
                   <button type="button" class="fe-pane-img-chip" data-ip-pick-img="${esc(p.id)}" data-ip-card="${esc(t.baseId)}">Tauschen</button>
                 </div>`
              : `<button type="button" class="fe-pane-media-empty" data-ip-pick-img="${esc(p.id)}" data-ip-card="${esc(t.baseId)}">
                   <span style="font-size:18px;line-height:1;">+</span>
                   <span>Bild oder Karte reinziehen</span>
                 </button>`;
          } else if (p.kind === "audio") {
            const hasAud = Boolean(p.blobCid || p.audioLabel);
            const playKey = `comp::${t.baseId}::${p.id}`;
            const playing = ENG.isAudioPlaying(playKey);
            const peaks = p.peaks || ENG.syntheticPeaks(t.baseId + p.id, 26);
            innerHtml = hasAud
              ? `<div class="fe-pane-audio-box">
                   <div class="t-wave-strip">
                     <button type="button" class="wf-play-btn ${playing ? "playing" : ""}" data-ip-play-pane="${esc(p.id)}" data-ip-card="${esc(t.baseId)}">${playing ? "Stop" : "Play"}</button>
                     <div class="wf-bars">${ENG.renderWaveformBars(peaks, p.durationSec || 30, 0, p.durationSec || 30)}</div>
                     <span class="wf-slice-lbl">${ENG.fmtTime(p.durationSec || 30)}</span>
                   </div>
                   <div class="fe-pane-audio-meta">${esc(p.audioLabel || "Audio")}</div>
                 </div>`
              : `<button type="button" class="fe-pane-media-empty" data-ip-pick-audio="${esc(p.id)}" data-ip-card="${esc(t.baseId)}">
                   <span style="font-size:18px;line-height:1;">♪</span>
                   <span>Audio laden</span>
                 </button>`;
          } else if (p.kind === "quote") {
            innerHtml = `<div class="fe-pane-quote-bar">
              <textarea class="fe-pane-ta ip-pane-ta" data-ip-ta="${esc(p.id)}" data-ip-card="${esc(t.baseId)}" placeholder="Zitat — oder Feed-Karte hier reinziehen…">${esc(p.text || "")}</textarea>
              ${p.originAuthor ? `<div class="fe-pane-quote-meta">— ${esc(p.originAuthor)}</div>` : ""}
            </div>`;
          } else if (p.kind === "link") {
            innerHtml = `<div class="fe-pane-link-edit">
              <textarea class="fe-pane-ta ip-pane-ta" data-ip-ta="${esc(p.id)}" data-ip-card="${esc(t.baseId)}" placeholder="Titel oder Referenz-Text…">${esc(p.text || p.originTitle || "")}</textarea>
              <input type="url" class="ip-link-url-inp" data-ip-link-url="${esc(p.id)}" data-ip-card="${esc(t.baseId)}" value="${esc(p.originUrl || "")}" placeholder="https://… oder Karte reinziehen" aria-label="Link-URL" />
            </div>`;
          } else {
            const ph = p.kind === "heading" ? "Überschrift…" : p.kind === "caption" ? "Unterschrift…" : "Tippen, Bild, Link oder Karte reinziehen…";
            innerHtml = `<textarea class="fe-pane-ta ip-pane-ta" data-ip-ta="${esc(p.id)}" data-ip-card="${esc(t.baseId)}" placeholder="${esc(ph)}">${esc(p.text || "")}</textarea>`;
          }
        } else {
          innerHtml = renderBspLeafReadHtml(p, { cardUid: t.baseId }, false);
        }
        const swapGrip = isEditing && leaves.length > 1
          ? `<button type="button" class="ip-swap-grip" data-ip-swap-pane="${esc(p.id)}" data-ip-card="${esc(t.baseId)}" title="Zelle greifen &amp; mit anderer Zelle tauschen">⋮⋮</button>`
          : "";
        const edgeCls = `${rect.x < 0.001 ? " is-edge-l" : ""}${rect.x + rect.w > 0.999 ? " is-edge-r" : ""}${p.bg ? " has-pane-bg" : ""}`;
        return `<div class="ip-pane fe-pane kind-${esc(p.kind || "text")} align-${esc(p.align || "left")} valign-${esc(p.valign || "top")}${isSel ? " is-selected" : ""}${gapPx === 0 ? " is-gapless" : ""}${edgeCls}" data-ip-pane="${esc(p.id)}" data-ip-card="${esc(t.baseId)}" style="${posStyle}${colStyle}">
          <div class="fe-pane-inner">${innerHtml}</div>
          ${swapGrip}
        </div>`;
      })
      .join("");

    const seamsHtml = isEditing
      ? seams
          .map((sm) => {
            if (sm.axis === "v") {
              return `<div class="fe-seam-handle is-v ip-seam" data-ip-seam="${esc(sm.splitId)}" data-ip-card="${esc(t.baseId)}" style="left:${(sm.pos * 100).toFixed(4)}%;top:calc(${(sm.spanStart * 100).toFixed(4)}% + 7px);height:calc(${((sm.spanEnd - sm.spanStart) * 100).toFixed(4)}% - 14px);" title="Ziehen — rastet auf 1/2, 1/3, 1/4 … 1/8"></div>`;
            }
            return `<div class="fe-seam-handle is-h ip-seam" data-ip-seam="${esc(sm.splitId)}" data-ip-card="${esc(t.baseId)}" style="top:${(sm.pos * 100).toFixed(4)}%;left:calc(${(sm.spanStart * 100).toFixed(4)}% + 7px);width:calc(${((sm.spanEnd - sm.spanStart) * 100).toFixed(4)}% - 14px);" title="Ziehen — rastet auf 1/2, 1/3, 1/4 … 1/8"></div>`;
          })
          .join("")
      : "";

    let microBarHtml = "";
    let outerRailsHtml = "";
    let stylePopHtml = "";
    if (isEditing && activeLeaf) {
      const kinds = [["heading", "Titel"], ["text", "Text"], ["image", "Bild"], ["quote", "Zitat"], ["link", "Link"], ["audio", "Audio"]];
      const kindBtns = kinds
        .map(([k, lbl]) => `<button type="button" class="ip-mb-btn ${activeLeaf.kind === k ? "is-on" : ""}" data-ip-kind="${k}" data-ip-card="${esc(t.baseId)}">${lbl}</button>`)
        .join("");
      microBarHtml = `
        <div class="ip-micro-bar" role="toolbar" aria-label="Kachel-Steuerung">
          <button type="button" class="ip-mb-btn ip-move-grip" data-ip-move-card="${esc(t.baseId)}" title="Ganzen Kasten frei auf dem Tisch verschieben">⋮⋮</button>
          <span class="ip-mb-sep"></span>
          <div class="ip-mb-group">${kindBtns}</div>
          <span class="ip-mb-sep"></span>
          <div class="ip-mb-group">
            <button type="button" class="ip-mb-btn is-struct" data-ip-split="h" data-ip-card="${esc(t.baseId)}" title="Fenster vertikal teilen (links | rechts)">|</button>
            <button type="button" class="ip-mb-btn is-struct" data-ip-split="v" data-ip-card="${esc(t.baseId)}" title="Fenster horizontal teilen (oben — unten)">—</button>
            ${leaves.length > 1 ? `<button type="button" class="ip-mb-btn is-del" data-ip-del-pane="${esc(activeLeaf.id)}" data-ip-card="${esc(t.baseId)}" title="Dieses Fenster löschen (Nachbar übernimmt Platz)">×</button>` : ""}
          </div>
          <span class="ip-mb-sep"></span>
          <button type="button" class="ip-mb-btn ${state.inPlaceStyleOpen ? "is-on" : ""}" data-ip-toggle-style="${esc(t.baseId)}" title="Ausrichtung, Fuge &amp; Ton">⋯</button>
          <button type="button" class="ip-mb-btn" data-flip-card="${esc(t.baseId)}" title="Rückseite der Kachel — Schrift, Format, Kreis &amp; Papier (Taste R)">↻</button>
          <button type="button" class="ip-mb-btn" data-ip-artifact="${esc(t.baseId)}" title="Als Artifact rahmen, als Druck-PNG laden oder teilen (Shift+E)">↗</button>
          <button type="button" class="ip-mb-btn ${state.inPlaceFocusZoom ? "is-on" : ""}" data-ip-zoom="${esc(t.baseId)}" title="Kamera weich auf diese Kachel ranzoomen (Taste F)">⊡</button>
          <button type="button" class="ip-mb-btn is-done" data-ip-done="${esc(t.baseId)}" title="Fertig (Esc)">✓</button>
        </div>`;

      if (state.inPlaceStyleOpen) {
        const tints = FE_PANE_TINTS.map((tt) => {
          const isOn = String(activeLeaf.bg || "").toLowerCase() === tt.bg.toLowerCase();
          return `<button type="button" class="fe-pane-tint ${isOn ? "is-on" : ""}" data-ip-tint="${esc(tt.bg)}" data-ip-tink="${esc(tt.ink)}" data-ip-card="${esc(t.baseId)}" style="background:${tt.bg || "var(--surface)"};" title="${esc(tt.label)}"></button>`;
        }).join("");
        const activeStep = clamp(Math.round(Number(activeLeaf.scaleStep || 0)), -2, 3);
        const stepLbl = activeStep === 0 ? "0" : activeStep > 0 ? `+${activeStep}` : String(activeStep);
        const isMediaPane = activeLeaf.kind === "image" || activeLeaf.kind === "audio";
        const cardVis = ["local", "e2ee", "anon", "public"].includes(base.visibility) ? base.visibility : "local";
        const cardChan = String(base.channel || "");
        const dl = $("#ip-channel-list");
        if (dl) dl.innerHTML = allKnownChannels().map((ch) => `<option value="${esc(ch)}"></option>`).join("");
        stylePopHtml = `
          <div class="ip-style-pop">
            <div class="ip-sp-section-lbl mono">ZELLE</div>
            <div class="ip-sp-row">
              ${
                !isMediaPane
                  ? `<span class="ip-sp-lbl">Größe</span>
                     <div class="ip-mb-group">
                       <button type="button" class="ip-mb-btn" data-ip-scale="-1" data-ip-card="${esc(t.baseId)}" title="Eine harmonische Stufe kleiner">A−</button>
                       <button type="button" class="ip-mb-btn mono ${activeStep !== 0 ? "is-on" : ""}" data-ip-scale="0" data-ip-card="${esc(t.baseId)}" title="Auf Standardgröße zurücksetzen">${stepLbl}</button>
                       <button type="button" class="ip-mb-btn" data-ip-scale="1" data-ip-card="${esc(t.baseId)}" title="Eine harmonische Stufe größer">A+</button>
                     </div>`
                  : activeLeaf.kind === "image"
                  ? `<span class="ip-sp-lbl">Bild</span>
                     <button type="button" class="ip-mb-btn" data-ip-fit="${esc(t.baseId)}">${activeLeaf.fit === "contain" ? "Ganz" : "Füllen"}</button>`
                  : `<span class="ip-sp-lbl">Zelle</span>`
              }
              <span class="ip-mb-sep"></span>
              <div class="ip-mb-group">
                <button type="button" class="ip-mb-btn ${activeLeaf.align === "left" ? "is-on" : ""}" data-ip-align="left" data-ip-card="${esc(t.baseId)}" title="Links">⇤</button>
                <button type="button" class="ip-mb-btn ${activeLeaf.align === "center" ? "is-on" : ""}" data-ip-align="center" data-ip-card="${esc(t.baseId)}" title="Mitte">⇔</button>
                <button type="button" class="ip-mb-btn ${activeLeaf.align === "right" ? "is-on" : ""}" data-ip-align="right" data-ip-card="${esc(t.baseId)}" title="Rechts">⇥</button>
                <button type="button" class="ip-mb-btn ${activeLeaf.valign === "top" ? "is-on" : ""}" data-ip-valign="top" data-ip-card="${esc(t.baseId)}" title="Oben">⤒</button>
                <button type="button" class="ip-mb-btn ${activeLeaf.valign === "center" ? "is-on" : ""}" data-ip-valign="center" data-ip-card="${esc(t.baseId)}" title="Mitte">⇕</button>
                <button type="button" class="ip-mb-btn ${activeLeaf.valign === "bottom" ? "is-on" : ""}" data-ip-valign="bottom" data-ip-card="${esc(t.baseId)}" title="Unten">⤓</button>
              </div>
            </div>
            <div class="ip-sp-row">
              <span class="ip-sp-lbl">Ton</span>
              <div class="ip-mb-group" style="gap:4px;">${tints}</div>
              <button type="button" class="ip-mb-btn ${activeLeaf.kind === "caption" ? "is-on" : ""}" style="margin-left:auto;" data-ip-kind="caption" data-ip-card="${esc(t.baseId)}" title="Als leise Bild-/Text-Unterschrift setzen">Cap</button>
            </div>
            <div class="ip-sp-section-lbl mono is-card-sec">KARTE · AUCH AUF RÜCKSEITE ↻</div>
            <div class="ip-sp-row">
              <span class="ip-sp-lbl">Schrift</span>
              <div class="ip-mb-group">
                <button type="button" class="ip-mb-btn ${fontKey === "modern" ? "is-on" : ""}" data-ip-font="modern" data-ip-card="${esc(t.baseId)}">Grotesk</button>
                <button type="button" class="ip-mb-btn ${fontKey === "editorial" ? "is-on" : ""}" data-ip-font="editorial" data-ip-card="${esc(t.baseId)}">Serif</button>
                <button type="button" class="ip-mb-btn ${fontKey === "mono" ? "is-on" : ""}" data-ip-font="mono" data-ip-card="${esc(t.baseId)}">Mono</button>
              </div>
              <span class="ip-mb-sep"></span>
              <span class="ip-sp-lbl">Satz</span>
              <div class="ip-mb-group">
                <button type="button" class="ip-mb-btn ${typoKey === "quiet" ? "is-on" : ""}" data-ip-typo="quiet" data-ip-card="${esc(t.baseId)}" title="Leiser, luftiger editorialer Satz">Leise</button>
                <button type="button" class="ip-mb-btn ${typoKey === "standard" ? "is-on" : ""}" data-ip-typo="standard" data-ip-card="${esc(t.baseId)}" title="Ausgewogenes Schweizer Raster">Normal</button>
                <button type="button" class="ip-mb-btn ${typoKey === "poster" ? "is-on" : ""}" data-ip-typo="poster" data-ip-card="${esc(t.baseId)}" title="Kontraststarker Plakatsatz">Plakat</button>
              </div>
            </div>
            <div class="ip-sp-row">
              <span class="ip-sp-lbl">Fuge</span>
              <div class="ip-mb-group">
                ${[0, 6, 12].map((g) => `<button type="button" class="ip-mb-btn ${gapPx === g ? "is-on" : ""}" data-ip-gap="${g}" data-ip-card="${esc(t.baseId)}">${g}</button>`).join("")}
              </div>
              <span class="ip-mb-sep"></span>
              <span class="ip-sp-lbl">Linien</span>
              <div class="ip-mb-group">
                <button type="button" class="ip-mb-btn ${rulesKey === "none" ? "is-on" : ""}" data-ip-rules="none" data-ip-card="${esc(t.baseId)}" title="Keine Rahmen — reines unsichtbares Raster">Keine</button>
                <button type="button" class="ip-mb-btn ${rulesKey === "fine" ? "is-on" : ""}" data-ip-rules="fine" data-ip-card="${esc(t.baseId)}" title="Feine Haarlinien">Fein</button>
                <button type="button" class="ip-mb-btn ${rulesKey === "strong" ? "is-on" : ""}" data-ip-rules="strong" data-ip-card="${esc(t.baseId)}" title="Klare Architektur-Linien">Stark</button>
              </div>
            </div>
            ${
              sx === 1 && sy === 1
                ? `<div class="ip-sp-row">
                     <span class="ip-sp-lbl">Format</span>
                     <div class="ip-mb-group">
                       ${["1:1", "4:3", "16:9", "3:4", "9:16"].map((ar) => `<button type="button" class="ip-mb-btn mono ${cardAr === ar ? "is-on" : ""}" data-ip-ar="${ar}" data-ip-card="${esc(t.baseId)}" title="Seitenverhältnis dieser Kachel (${ar})">${ar}</button>`).join("")}
                     </div>
                   </div>`
                : ""
            }
            <div class="ip-sp-row">
              <span class="ip-sp-lbl">Kreis</span>
              <div class="ip-mb-group">
                <button type="button" class="ip-mb-btn ${cardVis === "local" ? "is-on" : ""}" data-ip-vis="local" data-ip-card="${esc(t.baseId)}" title="Nur lokal für dich">Privat</button>
                <button type="button" class="ip-mb-btn ${cardVis === "e2ee" ? "is-on" : ""}" data-ip-vis="e2ee" data-ip-card="${esc(t.baseId)}" title="Standard für Freunde (E2EE, optional Kanal/Rolle)">Freunde</button>
                <button type="button" class="ip-mb-btn ${cardVis === "anon" ? "is-on" : ""}" data-ip-vis="anon" data-ip-card="${esc(t.baseId)}" title="Standard öffentlich: anonym ohne persönlichen Namen">Anonym</button>
                <button type="button" class="ip-mb-btn ${cardVis === "public" ? "is-on" : ""}" data-ip-vis="public" data-ip-card="${esc(t.baseId)}" title="Öffentlich mit Name / Rolle">Öffentlich</button>
              </div>
              ${
                cardVis !== "local"
                  ? `<input type="text" class="ip-chan-inp" data-ip-channel="${esc(t.baseId)}" list="ip-channel-list" value="${esc(cardChan)}" placeholder="${cardVis === "e2ee" ? "Alle Freunde" : "Kanal / Rolle…"}" aria-label="Kanal oder Rolle" />`
                  : ""
              }
              <button type="button" class="ip-mb-btn is-del" style="margin-left:auto;" data-ip-del-card="${esc(t.baseId)}" title="Ganze Kachel vom Tisch entfernen">Löschen</button>
            </div>
          </div>`;
      }

      outerRailsHtml = `
        <div class="ip-span-rail is-right">
          ${sx < 4 ? `<button type="button" class="ip-span-btn" data-ip-grow="1,0" data-ip-card="${esc(t.baseId)}" title="Nach rechts über nächste Spalte erweitern (+ Spalte)">+</button>` : ""}
          ${sx > 1 ? `<button type="button" class="ip-span-btn is-minus" data-ip-grow="-1,0" data-ip-card="${esc(t.baseId)}" title="Eine Spalte schmaler">−</button>` : ""}
        </div>
        <div class="ip-span-rail is-bottom">
          ${sy < 4 ? `<button type="button" class="ip-span-btn" data-ip-grow="0,1" data-ip-card="${esc(t.baseId)}" title="Nach unten über nächste Zeile erweitern (+ Zeile)">+</button>` : ""}
          ${sy > 1 ? `<button type="button" class="ip-span-btn is-minus" data-ip-grow="0,-1" data-ip-card="${esc(t.baseId)}" title="Eine Zeile kürzer">−</button>` : ""}
        </div>`;
    }

    const idleHoverActions = !isEditing
      ? `<div class="ip-idle-actions">
           <button type="button" class="ip-idle-flip" data-flip-card="${esc(t.baseId)}" title="Kachel wenden — Rückseite (Schrift, Format, Kreis)">↻</button>
           <button type="button" class="ip-idle-move" data-ip-move-card="${esc(t.baseId)}" title="Kasten frei verschieben">⋮⋮</button>
         </div>`
      : "";

    const bgVar = st.bg ? `--fe-bg:${esc(st.bg)};` : "";
    const inkVar = st.ink ? `--fe-ink:${esc(st.ink)};` : "";
    const accVar = `--fe-accent:${esc(st.accent || sp.color || "#368470")};`;
    const forkInfo = base.forkedFrom || t.forkedFrom || null;
    const remixBarHtml = forkInfo
      ? `<div class="ip-remix-bar">
           <span class="ip-remix-lbl" title="Bearbeitbarer Remix — Original bleibt unverändert">⑂ Remix · ${esc(shortLabel(forkInfo.author || "Original", 24))}</span>
           ${forkInfo.baseId ? `<button type="button" class="ip-remix-origin" data-ip-open-origin="${esc(forkInfo.baseId)}" title="Unverändertes Original öffnen">Original ↗</button>` : ""}
         </div>`
      : "";
    const stackCls = t.isStackCard
      ? ` is-stack-card is-spread-${t.stackSpread || "deck"}${t.stackSpread === "deck" && t.stackDepth === 0 ? " is-stack-top" : ""}${t.stackSpread === "deck" && t.stackDepth > 0 ? " is-stack-behind" : ""}`
      : "";
    const isIslandStack = !t.isStackCard && Number(t.islandLen || 0) >= 2 && t.islandKey;
    const islandSwipeAnim =
      isIslandStack && state.lastIslandSwipe && state.lastIslandSwipe.key === t.islandKey && state.lastIslandSwipe.until > Date.now()
        ? state.lastIslandSwipe.dir === "next"
          ? " is-swipe-next"
          : " is-swipe-prev"
        : "";
    const islandCls = isIslandStack
      ? ` is-island-stack${t.islandKind === "duel" ? " is-island-duel" : ""}${islandSwipeAnim}`
      : "";
    const islandAttrs = isIslandStack
      ? ` data-island-key="${esc(t.islandKey)}" data-island-idx="${t.islandIdx || 0}" data-island-len="${t.islandLen}"`
      : "";
    const islandPillHtml = isIslandStack
      ? `<button type="button" class="island-pill${t.islandKind === "duel" ? " is-duel" : ""}" data-island-step="${esc(t.islandKey)}" title="Links/Rechts swipen blättert diese Insel — weiter swipen springt zur Nachbar-Insel${t.islandExtraDepth ? ` · +${t.islandExtraDepth} tiefer beim Reinzoomen` : ""}">
           <span class="mono">${(t.islandIdx || 0) + 1}/${t.islandLen}</span>${t.islandKind === "duel" ? " · Wahl" : t.islandExtraDepth > 0 ? ` · +${t.islandExtraDepth}` : " ⇄"}
         </button>`
      : "";
    const stackRot = t.isStackCard && t.stackRot ? ` rotate(${t.stackRot.toFixed(1)}deg)` : "";
    const stackScale = t.isStackCard && t.stackScale && t.stackScale !== 1 ? ` scale(${t.stackScale.toFixed(3)})` : "";
    const stackZ = t.isStackCard && Number.isFinite(t.stackZ) ? `z-index:${t.stackZ};` : "";
    const stackIdxBadge =
      t.isStackCard && t.stackSpread !== "deck" && t.stackOrderNum
        ? `<span class="stack-idx-badge mono">${String(t.stackOrderNum).padStart(2, "0")}</span>`
        : "";
    if (state.flippedCardId === t.baseId) {
      return `
        <article class="tile is-bsp-tile is-user-card is-flipped${pinned ? " is-pinned-stone" : ""}${t.isParted ? " is-parted" : ""}${stackCls}${islandCls}${fontCls}" style="${bgVar}${inkVar}${accVar}${stackZ}width:${dims.w}px;height:${dims.h}px;left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%)${stackRot}${stackScale};" data-uid="${esc(t.uid)}" data-gx="${t.gx}" data-gy="${t.gy}" data-span-x="${t.spanX || 1}" data-span-y="${t.spanY || 1}" data-base-id="${esc(t.baseId)}" data-ip-tile="${esc(t.baseId)}"${islandAttrs}${t.isStackCard ? ` data-stack-idx="${t.stackIdx}"` : ""}>
          ${renderBspCardBackHtml(t, sp, base, layout, st, sx, sy, cardAr, pinned)}
        </article>`;
    }
    return `
      <article class="tile is-bsp-tile is-user-card${forkInfo ? " is-remix-tile" : ""} typo-${typoKey} rules-${rulesKey}${isEditing ? " is-in-place-edit" : ""}${pinned ? " is-pinned-stone" : ""}${t.isParted ? " is-parted" : ""}${t.isDilationFocus ? " is-dilation-focus" : ""}${stackCls}${islandCls}${fontCls}" style="${bgVar}${inkVar}${accVar}${stackZ}width:${dims.w}px;height:${dims.h}px;left:${t.wx}px;top:${t.wy}px;transform:translate(-50%,-50%)${stackRot}${stackScale};" data-uid="${esc(t.uid)}" data-gx="${t.gx}" data-gy="${t.gy}" data-span-x="${t.spanX || 1}" data-span-y="${t.spanY || 1}" data-base-id="${esc(t.baseId)}" data-ip-tile="${esc(t.baseId)}"${islandAttrs}${t.isStackCard ? ` data-stack-idx="${t.stackIdx}"` : ""}>
        ${stackIdxBadge}
        ${islandPillHtml}
        ${microBarHtml}
        ${stylePopHtml}
        ${remixBarHtml}
        <div class="ip-stage" data-ip-stage="${esc(t.baseId)}">
          ${panesHtml}
          ${seamsHtml}
          <div class="fe-drag-badge ip-drag-badge hidden" data-ip-badge="${esc(t.baseId)}"></div>
        </div>
        ${outerRailsHtml}
        ${idleHoverActions}
      </article>`;
  }

  function pushCellsOutOfRect(sp, movingBaseId, rx, ry, sx, sy, pushDirX = 1, pushDirY = 0) {
    const pinnedSet = new Set(activePins(sp).map((p) => p.baseId));
    const posMap = new Map();
    const occMap = new Map();
    const spanById = new Map();
    for (const t of state.currentTiles) {
      if (t.isClearing || t.isToothGap) continue;
      posMap.set(t.baseId, { gx: t.gx, gy: t.gy });
      const tsx = Math.max(1, Number(t.spanX || 1));
      const tsy = Math.max(1, Number(t.spanY || 1));
      spanById.set(t.baseId, { sx: tsx, sy: tsy });
      if (t.baseId === movingBaseId) continue;
      for (let dx = 0; dx < tsx; dx++) {
        for (let dy = 0; dy < tsy; dy++) occMap.set(`${t.gx + dx},${t.gy + dy}`, t.baseId);
      }
    }
    const targetCells = new Set();
    const displaced = new Set();
    for (let dx = 0; dx < sx; dx++) {
      for (let dy = 0; dy < sy; dy++) {
        const k = `${rx + dx},${ry + dy}`;
        targetCells.add(k);
        const occ = occMap.get(k);
        if (occ && occ !== movingBaseId) {
          if (pinnedSet.has(occ)) return { ok: false, reason: "pinned" };
          displaced.add(occ);
        }
      }
    }
    // Lift displaced cards out of occMap
    for (const id of displaced) {
      const p = posMap.get(id);
      const spn = spanById.get(id) || { sx: 1, sy: 1 };
      if (!p) continue;
      for (let dx = 0; dx < spn.sx; dx++) {
        for (let dy = 0; dy < spn.sy; dy++) {
          if (occMap.get(`${p.gx + dx},${p.gy + dy}`) === id) occMap.delete(`${p.gx + dx},${p.gy + dy}`);
        }
      }
    }
    // Claim destination rect
    for (const k of targetCells) occMap.set(k, movingBaseId);
    posMap.set(movingBaseId, { gx: rx, gy: ry });

    // Re-seat each displaced card cleanly along pushDir (or nearest free neighbor)
    const dirX = pushDirX || 0;
    const dirY = pushDirY || 0;
    for (const id of displaced) {
      const oldP = posMap.get(id);
      const spn = spanById.get(id) || { sx: 1, sy: 1 };
      let placed = false;
      const tryFit = (cx, cy) => {
        for (let dx = 0; dx < spn.sx; dx++) {
          for (let dy = 0; dy < spn.sy; dy++) {
            if (occMap.has(`${cx + dx},${cy + dy}`)) return false;
          }
        }
        return true;
      };
      if (oldP && (dirX || dirY)) {
        for (let step = 1; step <= 16; step++) {
          const nx = oldP.gx + dirX * step;
          const ny = oldP.gy + dirY * step;
          if (tryFit(nx, ny)) {
            posMap.set(id, { gx: nx, gy: ny });
            for (let dx = 0; dx < spn.sx; dx++) {
              for (let dy = 0; dy < spn.sy; dy++) occMap.set(`${nx + dx},${ny + dy}`, id);
            }
            placed = true;
            break;
          }
        }
      }
      if (!placed) {
        const spCoords = spiralCoords(96);
        for (const sc of spCoords) {
          const nx = (oldP ? oldP.gx : rx) + sc.gx;
          const ny = (oldP ? oldP.gy : ry) + sc.gy;
          if (tryFit(nx, ny)) {
            posMap.set(id, { gx: nx, gy: ny });
            for (let dx = 0; dx < spn.sx; dx++) {
              for (let dy = 0; dy < spn.sy; dy++) occMap.set(`${nx + dx},${ny + dy}`, id);
            }
            break;
          }
        }
      }
    }

    const prevPlace = spacePlacements(sp);
    const nextPositions = {};
    for (const [id, p] of posMap.entries()) {
      const prevRec = prevPlace[id];
      const baseCard = DATA.cards.find((c) => c.id === id);
      const isSticky =
        id === movingBaseId ||
        (prevRec && !prevRec.nudged) ||
        pinnedSet.has(id) ||
        !!(baseCard && (baseCard.isUserLocal || baseCard.isForgeDoc));
      if (isSticky) {
        nextPositions[id] = { gx: p.gx, gy: p.gy, neighbors: (prevRec && prevRec.neighbors) || null };
      } else if (displaced.has(id)) {
        nextPositions[id] = { gx: p.gx, gy: p.gy, neighbors: null, nudged: true };
      }
    }
    state.placementsBySpace[sp.id] = nextPositions;
    state.openedGapsBySpace[sp.id] = (state.openedGapsBySpace[sp.id] || []).filter((g) => !occMap.has(`${g.gx},${g.gy}`));
    ENG.saveSpacePlacements({ spaceId: sp.id, positions: nextPositions, updatedAt: Date.now() });
    return { ok: true, displacedCount: displaced.size };
  }

  function spawnInPlaceTiledCard(gx, gy, opts = {}) {
    const sp = activeSpace();
    state.floorZ = 0;
    state.diveStack = [];
    state.unfoldedCard = null;
    state.shelfOpen = false;
    toggleShelfPopover(false);
    const cardId = `tile-${Date.now().toString(36)}-${(_bspSeq++).toString(36)}`;
    const leaf1 = bspCreateLeaf({ id: "p1", kind: opts.kind || "text", text: opts.text || "" });
    const isFriendsSpace = (sp.sources || []).includes("freunde") || sp.id === "wohnzimmer";
    const defaultVis = opts.visibility || (isFriendsSpace ? "e2ee" : "local");
    const defaultChan = String(opts.channel || "").trim();
    const card = {
      id: cardId,
      cid: makeCid(cardId),
      pool: (sp.sources && sp.sources[0]) || "archive",
      cluster: "Werkbank",
      minutesAgo: 0,
      author: cardAuthorForVisibility(defaultVis, defaultChan),
      initials: defaultVis === "anon" ? "AN" : "DU",
      meta: `Kachel · ${ENG.visibilityShort(defaultVis, defaultChan)}`,
      source: "Kachel",
      color: sp.color || "#368470",
      cardStyle: { ...BASE_CLEAN_STYLE, font: "modern", accent: sp.color || "#368470" },
      isUserLocal: true,
      isForgeDoc: true,
      visibility: defaultVis,
      channel: defaultChan,
      title: "Neue Kachel",
      body: "",
      blocks: [],
      tags: [],
      layout: { version: 2, spanX: 1, spanY: 1, gap: 6, typo: "standard", rules: "fine", root: leaf1 },
      calmFriendly: true,
    };
    DATA.cards.unshift(card);
    sp.curatedCardIds = Array.from(new Set([cardId, ...(sp.curatedCardIds || [])]));
    persistSpacesLocal();
    pushBoardUndo("Neue Kachel angelegt");
    const res = pushCellsOutOfRect(sp, cardId, gx, gy, 1, 1, 1, 0);
    if (!res.ok) {
      // Fallback: place in nearest free spiral cell if target was pinned
      const occupied = new Set(state.currentTiles.filter((t) => !t.isClearing && !t.isToothGap).map((t) => `${t.gx},${t.gy}`));
      const free = spiralCoords(60).find((c) => !occupied.has(`${gx + c.gx},${gy + c.gy}`)) || { gx: 0, gy: 0 };
      pushCellsOutOfRect(sp, cardId, gx + free.gx, gy + free.gy, 1, 1, 1, 0);
    }
    syncBspCardSummary(card, true);
    state.editingTileId = cardId;
    state.editingPaneId = leaf1.id;
    state.inPlaceStyleOpen = false;
    renderGrid(null, { animateLabyrinth: true });
    const landed = state.currentTiles.find((t) => t.baseId === cardId);
    if (landed) {
      state.target.x = landed.wx;
      state.target.y = landed.wy;
      state.vel.x = state.vel.y = 0;
    }
    setTimeout(() => {
      $(`#grid-tiles [data-ip-ta="${CSS.escape(leaf1.id)}"][data-ip-card="${CSS.escape(cardId)}"]`)?.focus();
    }, 30);
    return card;
  }

  function spawnInPlaceTiledCardNearCamera() {
    const cw = cellW();
    const ch = cellH();
    const cx = Math.round(state.cam.x / cw);
    const cy = Math.round(state.cam.y / ch);
    // Prefer an existing opened '+' gap near the camera if one is visible!
    const openGaps = state.currentTiles.filter((t) => t.isToothGap && t.isOpenedGap);
    if (openGaps.length) {
      openGaps.sort((a, b) => Math.hypot(a.gx - cx, a.gy - cy) - Math.hypot(b.gx - cx, b.gy - cy));
      if (Math.hypot(openGaps[0].gx - cx, openGaps[0].gy - cy) <= 2.5) {
        return spawnInPlaceTiledCard(openGaps[0].gx, openGaps[0].gy);
      }
    }
    return spawnInPlaceTiledCard(cx, cy);
  }

  function enterInPlaceEdit(cardId, paneId = null, opts = {}) {
    const card = DATA.cards.find((c) => c.id === cardId);
    if (!card || !card.layout || !card.layout.root) return;
    state.unfoldedCard = null;
    state.editingTileId = cardId;
    const leaves = bspCollectLeaves(card.layout.root);
    state.editingPaneId = paneId && leaves.some((l) => l.id === paneId) ? paneId : (leaves[0] ? leaves[0].id : null);
    state.inPlaceStyleOpen = false;
    renderGrid();
    const tile = state.currentTiles.find((t) => t.baseId === cardId);
    if (tile) {
      state.target.x = tile.wx;
      state.target.y = tile.wy;
      state.vel.x = state.vel.y = 0;
    }
    if (opts.focusZoom) toggleInPlaceFocusZoom(true);
    if (state.editingPaneId && opts.focusInput !== false) {
      setTimeout(() => {
        $(`#grid-tiles [data-ip-ta="${CSS.escape(state.editingPaneId)}"][data-ip-card="${CSS.escape(cardId)}"]`)?.focus();
      }, 20);
    }
  }

  function exitInPlaceEdit() {
    if (!state.editingTileId) return;
    const card = DATA.cards.find((c) => c.id === state.editingTileId);
    if (card) syncBspCardSummary(card, true);
    state.editingTileId = null;
    state.editingPaneId = null;
    state.inPlaceStyleOpen = false;
    if (state.inPlaceFocusZoom) toggleInPlaceFocusZoom(false);
    renderGrid();
  }

  function toggleInPlaceFocusZoom(forceState = null) {
    const next = forceState === null ? !state.inPlaceFocusZoom : !!forceState;
    state.inPlaceFocusZoom = next && !!state.editingTileId;
    document.body.classList.toggle("in-place-zoom", state.inPlaceFocusZoom);
    if (state.inPlaceFocusZoom) {
      const tile = state.currentTiles.find((t) => t.baseId === state.editingTileId);
      if (tile) {
        const dims = tilePixelDims(tile);
        const vw = viewport.clientWidth || window.innerWidth || 1280;
        const vh = viewport.clientHeight || window.innerHeight || 820;
        const fitZ = clamp(Math.min((vw * 0.74) / dims.w, (vh * 0.68) / dims.h), 1.04, 1.85);
        state.target.x = tile.wx;
        state.target.y = tile.wy;
        state.targetZoom = fitZ;
        state.vel.x = state.vel.y = 0;
      }
    } else {
      state.targetZoom = 1.0;
    }
    if (state.editingTileId) renderGrid();
  }

  function growInPlaceCard(card, dSpanX, dSpanY) {
    if (!card || !card.layout) return;
    const sp = activeSpace();
    const tile = state.currentTiles.find((t) => t.baseId === card.id);
    if (!tile) return;
    const oldSx = Math.max(1, Number(card.layout.spanX || 1));
    const oldSy = Math.max(1, Number(card.layout.spanY || 1));
    const nextSx = clamp(oldSx + dSpanX, 1, 4);
    const nextSy = clamp(oldSy + dSpanY, 1, 4);
    if (nextSx === oldSx && nextSy === oldSy) return;
    pushBoardUndo("Kachel-Fläche angepasst");
    const res = pushCellsOutOfRect(sp, card.id, tile.gx, tile.gy, nextSx, nextSy, dSpanX > 0 ? 1 : 0, dSpanY > 0 ? 1 : 0);
    if (!res.ok) {
      state.undoStack.pop();
      toast("Gepinnte Karte blockiert daneben — erst lösen oder Kachel verschieben");
      return;
    }
    card.layout.spanX = nextSx;
    card.layout.spanY = nextSy;
    // Open vacated slots cleanly when shrinking back
    if (nextSx < oldSx || nextSy < oldSy) {
      const gaps = state.openedGapsBySpace[sp.id] || [];
      for (let dx = 0; dx < oldSx; dx++) {
        for (let dy = 0; dy < oldSy; dy++) {
          if (dx >= nextSx || dy >= nextSy) {
            const gx = tile.gx + dx;
            const gy = tile.gy + dy;
            if (!gaps.some((g) => g.gx === gx && g.gy === gy)) gaps.unshift({ gx, gy });
          }
        }
      }
      state.openedGapsBySpace[sp.id] = gaps.slice(0, 12);
    }
    syncBspCardSummary(card, true);
    renderGrid(null, { animateLabyrinth: true });
    const updated = state.currentTiles.find((t) => t.baseId === card.id);
    if (updated) {
      state.target.x = updated.wx;
      state.target.y = updated.wy;
      if (state.inPlaceFocusZoom) toggleInPlaceFocusZoom(true);
    }
  }

  function moveInPlaceCard(card, newGx, newGy) {
    if (!card || !card.layout) return false;
    const sp = activeSpace();
    const tile = state.currentTiles.find((t) => t.baseId === card.id);
    if (!tile) return false;
    if (tile.gx === newGx && tile.gy === newGy) return false;
    const sx = Math.max(1, Number(card.layout.spanX || 1));
    const sy = Math.max(1, Number(card.layout.spanY || 1));
    const dxDir = Math.abs(newGx - tile.gx) >= Math.abs(newGy - tile.gy) ? Math.sign(newGx - tile.gx) || 1 : 0;
    const dyDir = dxDir === 0 ? Math.sign(newGy - tile.gy) || 1 : 0;
    pushBoardUndo("Kachel verschoben");
    const res = pushCellsOutOfRect(sp, card.id, newGx, newGy, sx, sy, dxDir, dyDir);
    if (!res.ok) {
      state.undoStack.pop();
      toast("Dort blockiert eine gepinnte Karte");
      return false;
    }
    // Leave a quiet open '+' slot where the moved box came from!
    const gaps = state.openedGapsBySpace[sp.id] || [];
    const occSet = new Set();
    for (const [id, p] of Object.entries(spacePlacements(sp))) {
      const cObj = DATA.cards.find((x) => x.id === id);
      const spn = cardGridSpan(cObj);
      for (let ox = 0; ox < spn.sx; ox++) {
        for (let oy = 0; oy < spn.sy; oy++) occSet.add(`${p.gx + ox},${p.gy + oy}`);
      }
    }
    if (!occSet.has(`${tile.gx},${tile.gy}`) && !gaps.some((g) => g.gx === tile.gx && g.gy === tile.gy)) {
      gaps.unshift({ gx: tile.gx, gy: tile.gy });
    }
    state.openedGapsBySpace[sp.id] = gaps.filter((g) => !occSet.has(`${g.gx},${g.gy}`)).slice(0, 12);
    renderGrid(null, { animateLabyrinth: true });
    const landed = state.currentTiles.find((t) => t.baseId === card.id);
    if (landed) {
      state.target.x = landed.wx;
      state.target.y = landed.wy;
    }
    return true;
  }

  function deleteInPlaceCard(cardId) {
    const sp = activeSpace();
    const tile = state.currentTiles.find((t) => t.baseId === cardId);
    DATA.cards = DATA.cards.filter((c) => c.id !== cardId);
    for (const s of state.spaces) {
      if (Array.isArray(s.curatedCardIds)) s.curatedCardIds = s.curatedCardIds.filter((id) => id !== cardId);
      if (state.placementsBySpace[s.id]) delete state.placementsBySpace[s.id][cardId];
    }
    if (tile) {
      const gaps = state.openedGapsBySpace[sp.id] || [];
      if (!gaps.some((g) => g.gx === tile.gx && g.gy === tile.gy)) gaps.unshift({ gx: tile.gx, gy: tile.gy });
      state.openedGapsBySpace[sp.id] = gaps.slice(0, 12);
    }
    if (state.editingTileId === cardId) {
      state.editingTileId = null;
      state.editingPaneId = null;
      if (state.inPlaceFocusZoom) toggleInPlaceFocusZoom(false);
    }
    persistSpacesLocal();
    ENG.saveSpacePlacements({ spaceId: sp.id, positions: spacePlacements(sp), updatedAt: Date.now() });
    if (ENG.deleteLocalCard) ENG.deleteLocalCard(cardId).catch(() => {});
    renderGrid(null, { animateLabyrinth: true });
    toast("Kachel entfernt");
  }

  async function attachFileToInPlacePane(cardId, paneId, file) {
    if (!file) return;
    const card = DATA.cards.find((c) => c.id === cardId);
    if (!card || !card.layout || !card.layout.root) return;
    const leaf = bspFindLeaf(card.layout.root, paneId) || bspCollectLeaves(card.layout.root)[0];
    if (!leaf) return;
    const isAudio = String(file.type || "").startsWith("audio/") || /\.(mp3|wav|ogg|flac|m4a|opus)$/i.test(file.name || "");
    const cid = makeCid(file.name + file.size + Date.now());
    if (isAudio) {
      const meta = await ENG.decodeAudioFileMeta(file);
      const url = await ENG.putBlob(cid, file, { name: file.name, type: file.type });
      state.blobUrls[cid] = url;
      leaf.kind = "audio";
      leaf.blobCid = cid;
      leaf.audioLabel = file.name.replace(/\.[^.]+$/, "");
      leaf.durationSec = meta.durationSec;
      leaf.peaks = meta.peaks;
      leaf.audioSignals = meta.audioSignals || null;
      syncBspCardSummary(card, true);
      renderGrid();
      toast(`Audio geladen: ${shortLabel(leaf.audioLabel, 24)}`);
    } else {
      const url = await ENG.putBlob(cid, file, { name: file.name, type: file.type });
      state.blobUrls[cid] = url;
      const vis = ENG.analyzeImageVisual ? await ENG.analyzeImageVisual(url) : null;
      leaf.kind = "image";
      leaf.blobCid = cid;
      leaf.imageUrl = null;
      leaf.text = leaf.text || file.name.replace(/\.[^.]+$/, "");
      leaf.visualSignals = vis || null;
      syncBspCardSummary(card, true);
      renderGrid();
      toast("Bild in Zelle gelegt");
    }
  }

  function findBspPaneAtPoint(clientX, clientY, excludeCardId = null) {
    const els = $$("#grid-tiles .ip-pane[data-ip-card][data-ip-pane]");
    for (const el of els) {
      if (excludeCardId && el.dataset.ipCard === excludeCardId) continue;
      const r = el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return { el, cardId: el.dataset.ipCard, paneId: el.dataset.ipPane };
      }
    }
    return null;
  }

  function extractCardMediaAndRef(srcCard) {
    if (!srcCard) return { kind: "quote", text: "", imageUrl: null, blobCid: null, audio: null, originUrl: "", author: "", title: "" };
    let imageUrl = null;
    let blobCid = null;
    let audio = null;
    let bspTextParts = [];

    // 1. Inspect BSP leaves first (fixes dropping a user's own image/audio BSP tile onto another tile!)
    if (srcCard.layout && srcCard.layout.root) {
      const leaves = bspCollectLeaves(srcCard.layout.root);
      for (const lf of leaves) {
        if (!imageUrl && !blobCid && lf.kind === "image" && (lf.imageUrl || lf.blobCid)) {
          imageUrl = lf.imageUrl || null;
          blobCid = lf.blobCid || null;
        }
        if (!audio && lf.kind === "audio" && (lf.blobCid || lf.audioLabel)) {
          audio = { blobCid: lf.blobCid || null, audioLabel: lf.audioLabel || "Audio", durationSec: lf.durationSec || 30, peaks: lf.peaks || null };
        }
        if ((lf.kind === "heading" || lf.kind === "text" || lf.kind === "quote") && (lf.text || "").trim()) {
          bspTextParts.push(lf.text.trim());
        }
      }
    }

    // 2. Inspect standard blocks & mediaImages
    const vis = detectTileDefaultVisual(srcCard);
    if (!imageUrl && !blobCid && vis && vis.kind === "image" && vis.blk && (vis.blk.imageUrl || vis.blk.blobCid)) {
      imageUrl = vis.blk.imageUrl || null;
      blobCid = vis.blk.blobCid || null;
    }
    if (!imageUrl && Array.isArray(srcCard.mediaImages) && srcCard.mediaImages[0]) {
      imageUrl = srcCard.mediaImages[0];
    }
    if (!audio && Array.isArray(srcCard.blocks)) {
      const ab = srcCard.blocks.find((b) => b && b.type === "audio");
      if (ab) audio = { blobCid: ab.blobCid || null, audioLabel: ab.label || srcCard.title || "Audio", durationSec: ab.durationSec || 30, peaks: ab.peaks || null };
    }

    const rawTitle = String(srcCard.title || "").trim();
    const isPlaceholderTitle = !rawTitle || /^kachel$/i.test(rawTitle) || /^kachel-komposition$/i.test(rawTitle);
    const cleanTitle = !isPlaceholderTitle ? rawTitle : bspTextParts[0] || "";
    const rawBody = String(srcCard.body || "").trim();
    const cleanBody = !/^kachel-komposition$/i.test(rawBody) ? rawBody : bspTextParts.join(" · ");
    const originUrl =
      srcCard.archiveUrl ||
      (typeof srcCard.meta === "string" && /^https?:\/\//i.test(srcCard.meta) ? srcCard.meta : "") ||
      (Array.isArray(srcCard.outgoingLinks) && srcCard.outgoingLinks[0] && srcCard.outgoingLinks[0].url) ||
      "";
    const author = cleanCardSourceName(srcCard.author || srcCard.cluster || "");
    const hasImage = !!(imageUrl || blobCid);
    const isImagePrimary =
      hasImage &&
      (isPlaceholderTitle ||
        (srcCard.layout && srcCard.layout.root && bspTextParts.length === 0) ||
        (!srcCard.isRssItem && !srcCard.isWebDistilled && srcCard.format === "image" && cleanBody.length < 40));
    const isAudioPrimary = !!audio && (!cleanTitle || srcCard.format === "audio");
    return {
      kind: isImagePrimary ? "image" : isAudioPrimary ? "audio" : "quote",
      hasImage,
      imageUrl,
      blobCid,
      audio,
      cleanTitle,
      cleanBody,
      originUrl,
      author,
      title: cleanTitle || author || "Referenz",
    };
  }

  function embedFeedCardIntoBspPane(targetCardId, targetPaneId, feedCardId) {
    const targetCard = DATA.cards.find((c) => c.id === targetCardId);
    const srcCard = DATA.cards.find((c) => c.id === feedCardId);
    if (!targetCard || !targetCard.layout || !targetCard.layout.root || !srcCard) return;
    const leaf = bspFindLeaf(targetCard.layout.root, targetPaneId);
    if (!leaf) return;
    const info = extractCardMediaAndRef(srcCard);

    // Always store rich provenance so user can flip ANY embedded cell between Bild <-> Zitat <-> Link in 1 click!
    leaf.originBaseId = srcCard.id;
    leaf.originAuthor = info.author;
    leaf.originTitle = info.cleanTitle || info.title;
    leaf.originCid = srcCard.cid || "";
    leaf.originUrl = info.originUrl || "";
    if (info.imageUrl) leaf.originImageUrl = info.imageUrl;
    if (info.blobCid) leaf.originBlobCid = info.blobCid;

    if ((leaf.kind === "image" && info.hasImage) || (info.kind === "image" && info.hasImage)) {
      leaf.kind = "image";
      leaf.imageUrl = info.imageUrl || null;
      leaf.blobCid = info.blobCid || null;
      leaf.fit = leaf.fit || "cover";
      leaf.text = info.cleanTitle || "";
      syncBspCardSummary(targetCard, true);
      toast(info.cleanTitle ? `Bild aus „${shortLabel(info.cleanTitle, 24)}“ eingebettet` : "Bild direkt in Zelle eingebettet");
      return;
    }
    if ((leaf.kind === "audio" && info.audio) || (info.kind === "audio" && info.audio)) {
      leaf.kind = "audio";
      leaf.blobCid = info.audio.blobCid;
      leaf.audioLabel = info.audio.audioLabel;
      leaf.durationSec = info.audio.durationSec;
      leaf.peaks = info.audio.peaks;
      syncBspCardSummary(targetCard, true);
      toast(`Audio „${shortLabel(info.audio.audioLabel, 24)}“ in Zelle eingebettet`);
      return;
    }
    if (leaf.kind === "link") {
      leaf.text = shortLabel(info.cleanTitle || info.cleanBody || info.originUrl || "Referenz", 110);
      syncBspCardSummary(targetCard, true);
      toast(`Link-Referenz „${shortLabel(leaf.text, 24)}“ eingebettet`);
      return;
    }
    leaf.kind = "quote";
    leaf.text = shortLabel(info.cleanTitle || info.cleanBody || info.originUrl || "Referenz", 150);
    syncBspCardSummary(targetCard, true);
    toast(`„${shortLabel(leaf.text, 26)}“ als Referenz eingebettet`);
  }

  // ---- In-Place BSP Seam Drag (stepped 1/8 .. 7/8 right on the 2D table) ----
  function startInPlaceSeamDrag(e, seamEl) {
    const cardId = seamEl.dataset.ipCard;
    const splitId = seamEl.dataset.ipSeam;
    const card = DATA.cards.find((c) => c.id === cardId);
    const stageEl = $(`#grid-tiles [data-ip-stage="${CSS.escape(cardId)}"]`);
    if (!card || !card.layout || !card.layout.root || !stageEl) return;
    const splitNode = bspFindSplit(card.layout.root, splitId);
    if (!splitNode) return;
    const seams = [];
    bspCollectGeometry(card.layout.root, { x: 0, y: 0, w: 1, h: 1 }, [], seams);
    const sm = seams.find((s) => s.splitId === splitId);
    if (!sm) return;
    seamEl.classList.add("is-active");
    state.inPlaceSeamDrag = {
      pointerId: e.pointerId,
      card,
      splitNode,
      rect: sm.rect,
      axis: sm.axis,
      stageEl,
      stageRect: stageEl.getBoundingClientRect(),
      seamEl,
    };
    try { viewport.setPointerCapture(e.pointerId); } catch {}
  }

  function moveInPlaceSeamDrag(e) {
    const d = state.inPlaceSeamDrag;
    if (!d) return;
    const sr = d.stageRect;
    const isV = d.axis === "v";
    const norm = isV
      ? (e.clientX - sr.left) / Math.max(1, sr.width)
      : (e.clientY - sr.top) / Math.max(1, sr.height);
    const localRaw = isV
      ? (norm - d.rect.x) / Math.max(0.01, d.rect.w)
      : (norm - d.rect.y) / Math.max(0.01, d.rect.h);
    const snapped = snapHarmonicSplit(localRaw, 0, 1, 0.12);
    const nextRatio = clamp(snapped.pos, 0.125, 0.875);
    if (Math.abs(nextRatio - d.splitNode.ratio) > FE_EPS) {
      d.splitNode.ratio = nextRatio;
      // Live DOM update of all leaves + seams inside this card without losing pointer capture
      const leaves = [];
      const seams = [];
      bspCollectGeometry(d.card.layout.root, { x: 0, y: 0, w: 1, h: 1 }, leaves, seams);
      const gapPx = Number(d.card.layout.gap ?? 6);
      const halfGap = gapPx / 2;
      for (const { leaf, rect } of leaves) {
        const el = d.stageEl.querySelector(`[data-ip-pane="${CSS.escape(leaf.id)}"]`);
        if (!el) continue;
        if (gapPx > 0) {
          el.style.left = `calc(${(rect.x * 100).toFixed(4)}% + ${halfGap}px)`;
          el.style.top = `calc(${(rect.y * 100).toFixed(4)}% + ${halfGap}px)`;
          el.style.width = `calc(${(rect.w * 100).toFixed(4)}% - ${gapPx}px)`;
          el.style.height = `calc(${(rect.h * 100).toFixed(4)}% - ${gapPx}px)`;
        } else {
          el.style.left = `${(rect.x * 100).toFixed(4)}%`;
          el.style.top = `${(rect.y * 100).toFixed(4)}%`;
          el.style.width = `${(rect.w * 100).toFixed(4)}%`;
          el.style.height = `${(rect.h * 100).toFixed(4)}%`;
        }
      }
      for (const s of seams) {
        const sel = d.stageEl.querySelector(`[data-ip-seam="${CSS.escape(s.splitId)}"]`);
        if (!sel) continue;
        if (s.axis === "v") {
          sel.style.left = `${(s.pos * 100).toFixed(4)}%`;
          sel.style.top = `calc(${(s.spanStart * 100).toFixed(4)}% + 7px)`;
          sel.style.height = `calc(${((s.spanEnd - s.spanStart) * 100).toFixed(4)}% - 14px)`;
        } else {
          sel.style.top = `${(s.pos * 100).toFixed(4)}%`;
          sel.style.left = `calc(${(s.spanStart * 100).toFixed(4)}% + 7px)`;
          sel.style.width = `calc(${((s.spanEnd - s.spanStart) * 100).toFixed(4)}% - 14px)`;
        }
      }
    }
    const badge = d.stageEl.querySelector(`[data-ip-badge="${CSS.escape(d.card.id)}"]`);
    if (badge) {
      const nextLbl = snapped.label || `${formatSquareFrac(nextRatio)} · ${formatSquareFrac(1 - nextRatio)}`;
      if (badge.textContent !== nextLbl) {
        badge.classList.remove("is-detent");
        void badge.offsetWidth;
        badge.classList.add("is-detent");
      }
      badge.textContent = nextLbl;
      badge.classList.remove("hidden");
      const bx = isV ? (d.rect.x + d.rect.w * nextRatio) * 100 : (d.rect.x + d.rect.w * 0.5) * 100;
      const by = isV ? (d.rect.y + d.rect.h * 0.5) * 100 : (d.rect.y + d.rect.h * nextRatio) * 100;
      badge.style.left = `${bx.toFixed(2)}%`;
      badge.style.top = `${by.toFixed(2)}%`;
    }
  }

  function endInPlaceSeamDrag(e) {
    const d = state.inPlaceSeamDrag;
    state.inPlaceSeamDrag = null;
    try { viewport.releasePointerCapture(e.pointerId); } catch {}
    if (!d) return;
    d.seamEl?.classList.remove("is-active");
    d.stageEl?.querySelector(`[data-ip-badge="${CSS.escape(d.card.id)}"]`)?.classList.add("hidden");
    syncBspCardSummary(d.card, true);
    renderGrid();
  }

  // ---- In-Place Whole-Box Free Workspace Move (drag any box wherever there's space!) ----
  function startInPlaceBoxMove(e, cardId) {
    const card = DATA.cards.find((c) => c.id === cardId);
    const tile = state.currentTiles.find((t) => t.baseId === cardId);
    const el = $(`#grid-tiles .tile[data-base-id="${CSS.escape(cardId)}"]`);
    if (!card || !tile || !el) return;
    const w = screenToWorld(e.clientX, e.clientY);
    state.inPlaceBoxDrag = {
      pointerId: e.pointerId,
      card,
      originGx: tile.gx,
      originGy: tile.gy,
      spanX: tile.spanX || 1,
      spanY: tile.spanY || 1,
      startWx: w.wx,
      startWy: w.wy,
      targetGx: tile.gx,
      targetGy: tile.gy,
      el,
    };
    el.classList.add("is-box-moving");
    try { viewport.setPointerCapture(e.pointerId); } catch {}
  }

  function moveInPlaceBoxDrag(e) {
    const d = state.inPlaceBoxDrag;
    if (!d) return;
    const w = screenToWorld(e.clientX, e.clientY);
    const dx = w.wx - d.startWx;
    const dy = w.wy - d.startWy;
    d.el.style.setProperty("--push-dx", `${dx.toFixed(1)}px`);
    d.el.style.setProperty("--push-dy", `${dy.toFixed(1)}px`);
    const cw = cellW();
    const ch = cellH();
    d.targetGx = d.originGx + Math.round(dx / cw);
    d.targetGy = d.originGy + Math.round(dy / ch);
    const ghost = $("#labyrinth-ghost");
    if (ghost) {
      const dims = tilePixelDims({ spanX: d.spanX, spanY: d.spanY });
      const gwx = (d.targetGx + (d.spanX - 1) / 2) * cw;
      const gwy = (d.targetGy + (d.spanY - 1) / 2) * ch;
      ghost.style.left = `${gwx}px`;
      ghost.style.top = `${gwy}px`;
      ghost.style.width = `${dims.w}px`;
      ghost.style.height = `${dims.h}px`;
      ghost.style.transform = "translate(-50%,-50%)";
      ghost.classList.remove("hidden", "is-blocked");
      ghost.classList.add("is-push");
      ghost.textContent = d.targetGx === d.originGx && d.targetGy === d.originGy ? "Frei verschieben" : `Hier ablegen (${d.targetGx}, ${d.targetGy})`;
    }
  }

  function endInPlaceBoxDrag(e) {
    const d = state.inPlaceBoxDrag;
    state.inPlaceBoxDrag = null;
    state.suppressClickUntil = Date.now() + 160;
    try { viewport.releasePointerCapture(e.pointerId); } catch {}
    const ghost = $("#labyrinth-ghost");
    if (ghost) {
      ghost.classList.add("hidden");
      ghost.style.width = "";
      ghost.style.height = "";
    }
    if (!d) return;
    d.el.classList.remove("is-box-moving");
    d.el.style.removeProperty("--push-dx");
    d.el.style.removeProperty("--push-dy");
    if (d.targetGx !== d.originGx || d.targetGy !== d.originGy) {
      moveInPlaceCard(d.card, d.targetGx, d.targetGy);
    } else {
      renderGrid();
    }
  }

  // ---- In-Place BSP Pane Swap Drag (rearrange panes inside the box!) ----
  function startInPlacePaneSwap(e, cardId, paneId) {
    const card = DATA.cards.find((c) => c.id === cardId);
    if (!card || !card.layout || !card.layout.root) return;
    state.inPlaceSwapDrag = { pointerId: e.pointerId, card, sourcePaneId: paneId, targetPaneId: null };
    $(`#grid-tiles .ip-pane[data-ip-card="${CSS.escape(cardId)}"][data-ip-pane="${CSS.escape(paneId)}"]`)?.classList.add("is-swap-src");
    try { viewport.setPointerCapture(e.pointerId); } catch {}
  }

  function moveInPlacePaneSwap(e) {
    const d = state.inPlaceSwapDrag;
    if (!d) return;
    $$("#grid-tiles .ip-pane.is-swap-target").forEach((el) => el.classList.remove("is-swap-target"));
    d.targetPaneId = null;
    const hit = findBspPaneAtPoint(e.clientX, e.clientY);
    if (hit && hit.cardId === d.card.id && hit.paneId !== d.sourcePaneId) {
      hit.el.classList.add("is-swap-target");
      d.targetPaneId = hit.paneId;
    }
  }

  function endInPlacePaneSwap(e) {
    const d = state.inPlaceSwapDrag;
    state.inPlaceSwapDrag = null;
    state.suppressClickUntil = Date.now() + 140;
    try { viewport.releasePointerCapture(e.pointerId); } catch {}
    $$("#grid-tiles .ip-pane.is-swap-src, #grid-tiles .ip-pane.is-swap-target").forEach((el) => el.classList.remove("is-swap-src", "is-swap-target"));
    if (d && d.targetPaneId && bspSwapLeaves(d.card.layout.root, d.sourcePaneId, d.targetPaneId)) {
      state.editingPaneId = d.targetPaneId;
      syncBspCardSummary(d.card, true);
      renderGrid();
      toast("Zellen getauscht");
    }
  }

  function handleInPlaceGridClick(e) {
    const origBtn = e.target.closest("[data-ip-open-origin]");
    if (origBtn) {
      const origId = origBtn.dataset.ipOpenOrigin;
      if (state.editingTileId) exitInPlaceEdit();
      const origTile = state.currentTiles.find((x) => x.baseId === origId);
      if (origTile) {
        openCardReader(origTile);
      } else {
        const origCard = DATA.cards.find((x) => x.id === origId);
        if (origCard) {
          promoteCardToSurface(origCard.id);
          const promotedTile = state.currentTiles.find((x) => x.baseId === origId);
          if (promotedTile) openCardReader(promotedTile);
          else flyToSavedOrTrailItem(origId, activeSpace().id);
        } else {
          flyToSavedOrTrailItem(origId, activeSpace().id);
        }
      }
      return true;
    }

    const artBtn = e.target.closest("[data-ip-artifact]");
    if (artBtn) {
      const card = DATA.cards.find((c) => c.id === artBtn.dataset.ipArtifact);
      if (card) openArtifactSheet(card);
      return true;
    }

    const doneBtn = e.target.closest("[data-ip-done]");
    if (doneBtn) { exitInPlaceEdit(); return true; }

    const zoomBtn = e.target.closest("[data-ip-zoom]");
    if (zoomBtn) { toggleInPlaceFocusZoom(); return true; }

    const styleBtn = e.target.closest("[data-ip-toggle-style]");
    if (styleBtn) {
      state.inPlaceStyleOpen = !state.inPlaceStyleOpen;
      renderGrid();
      return true;
    }

    const delCardBtn = e.target.closest("[data-ip-del-card]");
    if (delCardBtn) {
      deleteInPlaceCard(delCardBtn.dataset.ipDelCard);
      return true;
    }

    const growBtn = e.target.closest("[data-ip-grow]");
    if (growBtn) {
      const card = DATA.cards.find((c) => c.id === growBtn.dataset.ipCard);
      const [dx, dy] = growBtn.dataset.ipGrow.split(",").map(Number);
      if (card) growInPlaceCard(card, dx || 0, dy || 0);
      return true;
    }

    const splitBtn = e.target.closest("[data-ip-split]");
    if (splitBtn) {
      const card = DATA.cards.find((c) => c.id === splitBtn.dataset.ipCard);
      if (card && card.layout && card.layout.root && state.editingPaneId) {
        const res = bspSplitLeaf(card.layout.root, state.editingPaneId, splitBtn.dataset.ipSplit);
        if (res.newLeafId) {
          card.layout.root = res.root;
          state.editingPaneId = res.newLeafId;
          syncBspCardSummary(card, true);
          renderGrid();
          setTimeout(() => {
            $(`#grid-tiles [data-ip-ta="${CSS.escape(res.newLeafId)}"][data-ip-card="${CSS.escape(card.id)}"]`)?.focus();
          }, 20);
        }
      }
      return true;
    }

    const delPaneBtn = e.target.closest("[data-ip-del-pane]");
    if (delPaneBtn) {
      const card = DATA.cards.find((c) => c.id === delPaneBtn.dataset.ipCard);
      if (card && card.layout && card.layout.root) {
        const res = bspDeleteLeaf(card.layout.root, delPaneBtn.dataset.ipDelPane);
        if (res.deleted) {
          card.layout.root = res.root;
          state.editingPaneId = res.fallbackId;
          syncBspCardSummary(card, true);
          renderGrid();
        }
      }
      return true;
    }

    const kindBtn = e.target.closest("[data-ip-kind]");
    if (kindBtn) {
      const card = DATA.cards.find((c) => c.id === kindBtn.dataset.ipCard);
      const leaf = card && card.layout && card.layout.root && bspFindLeaf(card.layout.root, state.editingPaneId);
      if (leaf) {
        leaf.kind = kindBtn.dataset.ipKind;
        if (leaf.kind === "heading") leaf.valign = "center";
        else if (leaf.kind === "caption") leaf.valign = "bottom";
        else if (leaf.kind === "image" && !leaf.imageUrl && !leaf.blobCid && (leaf.originImageUrl || leaf.originBlobCid)) {
          leaf.imageUrl = leaf.originImageUrl || null;
          leaf.blobCid = leaf.originBlobCid || null;
          leaf.fit = leaf.fit || "cover";
        } else if ((leaf.kind === "quote" || leaf.kind === "link") && !(leaf.text || "").trim() && leaf.originTitle) {
          leaf.text = leaf.originTitle;
        }
        syncBspCardSummary(card, true);
        renderGrid();
        setTimeout(() => {
          $(`#grid-tiles [data-ip-ta="${CSS.escape(leaf.id)}"][data-ip-card="${CSS.escape(card.id)}"]`)?.focus();
        }, 20);
      }
      return true;
    }

    const gapBtn = e.target.closest("[data-ip-gap]");
    if (gapBtn) {
      const card = DATA.cards.find((c) => c.id === gapBtn.dataset.ipCard);
      if (card && card.layout) {
        card.layout.gap = Number(gapBtn.dataset.ipGap);
        syncBspCardSummary(card, true);
        renderGrid();
      }
      return true;
    }

    const fontBtn = e.target.closest("[data-ip-font]");
    if (fontBtn) {
      const card = DATA.cards.find((c) => c.id === fontBtn.dataset.ipCard);
      if (card) {
        card.cardStyle = { ...normalizeCardStyle(card.cardStyle), font: fontBtn.dataset.ipFont };
        syncBspCardSummary(card, true);
        renderGrid();
      }
      return true;
    }

    const typoBtn = e.target.closest("[data-ip-typo]");
    if (typoBtn) {
      const card = DATA.cards.find((c) => c.id === typoBtn.dataset.ipCard);
      if (card && card.layout && BSP_TYPO_MODES[typoBtn.dataset.ipTypo]) {
        card.layout.typo = typoBtn.dataset.ipTypo;
        syncBspCardSummary(card, true);
        renderGrid();
      }
      return true;
    }

    const arBtn = e.target.closest("[data-ip-ar]");
    if (arBtn) {
      const card = DATA.cards.find((c) => c.id === arBtn.dataset.ipCard);
      if (card && CARD_ASPECTS[arBtn.dataset.ipAr]) {
        card.aspectRatio = arBtn.dataset.ipAr === "1:1" ? null : arBtn.dataset.ipAr;
        if (card.layout) card.layout.aspectRatio = card.aspectRatio;
        syncBspCardSummary(card, true);
        renderGrid();
      }
      return true;
    }

    const rulesBtn = e.target.closest("[data-ip-rules]");
    if (rulesBtn) {
      const card = DATA.cards.find((c) => c.id === rulesBtn.dataset.ipCard);
      if (card && card.layout && ["none", "fine", "strong"].includes(rulesBtn.dataset.ipRules)) {
        card.layout.rules = rulesBtn.dataset.ipRules;
        syncBspCardSummary(card, true);
        renderGrid();
      }
      return true;
    }

    if (e.target.closest("[data-ip-channel], [data-ip-link-url]")) return true;

    const visBtn = e.target.closest("[data-ip-vis]");
    if (visBtn) {
      const card = DATA.cards.find((c) => c.id === visBtn.dataset.ipCard);
      if (card && ["local", "e2ee", "anon", "public"].includes(visBtn.dataset.ipVis)) {
        card.visibility = visBtn.dataset.ipVis;
        if (card.visibility === "local") card.channel = "";
        card.author = cardAuthorForVisibility(card.visibility, card.channel);
        card.meta = `Kachel · ${ENG.visibilityShort(card.visibility, card.channel)}`;
        card.initials = card.visibility === "anon" ? "AN" : "DU";
        syncBspCardSummary(card, true);
        renderGrid();
      }
      return true;
    }

    const scaleBtn = e.target.closest("[data-ip-scale]");
    if (scaleBtn) {
      const card = DATA.cards.find((c) => c.id === scaleBtn.dataset.ipCard);
      const leaf = card && card.layout && card.layout.root && bspFindLeaf(card.layout.root, state.editingPaneId);
      if (leaf) {
        const delta = Number(scaleBtn.dataset.ipScale);
        leaf.scaleStep = delta === 0 ? 0 : clamp(Math.round(Number(leaf.scaleStep || 0)) + delta, -2, 3);
        syncBspCardSummary(card, true);
        renderGrid();
      }
      return true;
    }

    const alignBtn = e.target.closest("[data-ip-align]");
    if (alignBtn) {
      const card = DATA.cards.find((c) => c.id === alignBtn.dataset.ipCard);
      const leaf = card && card.layout && card.layout.root && bspFindLeaf(card.layout.root, state.editingPaneId);
      if (leaf) { leaf.align = alignBtn.dataset.ipAlign; syncBspCardSummary(card, true); renderGrid(); }
      return true;
    }

    const valignBtn = e.target.closest("[data-ip-valign]");
    if (valignBtn) {
      const card = DATA.cards.find((c) => c.id === valignBtn.dataset.ipCard);
      const leaf = card && card.layout && card.layout.root && bspFindLeaf(card.layout.root, state.editingPaneId);
      if (leaf) { leaf.valign = valignBtn.dataset.ipValign; syncBspCardSummary(card, true); renderGrid(); }
      return true;
    }

    const tintBtn = e.target.closest("[data-ip-tint]");
    if (tintBtn) {
      const card = DATA.cards.find((c) => c.id === tintBtn.dataset.ipCard);
      const leaf = card && card.layout && card.layout.root && bspFindLeaf(card.layout.root, state.editingPaneId);
      if (leaf) {
        leaf.bg = tintBtn.dataset.ipTint || "";
        leaf.ink = tintBtn.dataset.ipTink || "";
        syncBspCardSummary(card, true);
        renderGrid();
      }
      return true;
    }

    const fitBtn = e.target.closest("[data-ip-fit]");
    if (fitBtn) {
      const card = DATA.cards.find((c) => c.id === fitBtn.dataset.ipFit);
      const leaf = card && card.layout && card.layout.root && bspFindLeaf(card.layout.root, state.editingPaneId);
      if (leaf) { leaf.fit = leaf.fit === "contain" ? "cover" : "contain"; syncBspCardSummary(card, true); renderGrid(); }
      return true;
    }

    const pickImg = e.target.closest("[data-ip-pick-img]");
    if (pickImg) {
      state._ipPendingMedia = { cardId: pickImg.dataset.ipCard, paneId: pickImg.dataset.ipPickImg };
      $("#ip-pane-img-inp")?.click();
      return true;
    }

    const pickAud = e.target.closest("[data-ip-pick-audio]");
    if (pickAud) {
      state._ipPendingMedia = { cardId: pickAud.dataset.ipCard, paneId: pickAud.dataset.ipPickAudio };
      $("#ip-pane-audio-inp")?.click();
      return true;
    }

    const playPane = e.target.closest("[data-ip-play-pane]");
    if (playPane) {
      const card = DATA.cards.find((c) => c.id === playPane.dataset.ipCard);
      const leaf = card && card.layout && card.layout.root && bspFindLeaf(card.layout.root, playPane.dataset.ipPlayPane);
      if (leaf) {
        const key = `comp::${card.id}::${leaf.id}`;
        if (ENG.isAudioPlaying(key)) ENG.stopAudio(true);
        else ENG.playAudioSlice({ key, audioUrl: leaf.blobCid ? state.blobUrls[leaf.blobCid] : null, startSec: 0, endSec: leaf.durationSec || 30, synthPreset: "tape" }, () => renderGrid());
        renderGrid();
      }
      return true;
    }

    const enterBtn = e.target.closest("[data-ip-enter]");
    if (enterBtn) {
      enterInPlaceEdit(enterBtn.dataset.ipEnter);
      return true;
    }

    const paneEl = e.target.closest(".ip-pane[data-ip-pane]");
    if (paneEl) {
      const cid = paneEl.dataset.ipCard;
      const pid = paneEl.dataset.ipPane;
      if (state.editingTileId !== cid) {
        enterInPlaceEdit(cid, pid);
        return true;
      }
      if (state.editingPaneId !== pid) {
        state.editingPaneId = pid;
        renderGrid();
      }
      if (!e.target.closest("button")) {
        $(`#grid-tiles [data-ip-ta="${CSS.escape(pid)}"][data-ip-card="${CSS.escape(cid)}"]`)?.focus();
      }
      return true;
    }

    const tileEl = e.target.closest("[data-ip-tile]");
    if (tileEl && tileEl.classList.contains("is-flipped")) {
      if (e.target.closest("[data-pin-uid]")) return false;
      return true;
    }
    if (tileEl && !e.target.closest("button")) {
      if (state.editingTileId !== tileEl.dataset.ipTile) {
        enterInPlaceEdit(tileEl.dataset.ipTile);
      }
      return true;
    }
    return false;
  }

  // Live typing + channel/role input + file drag-and-drop directly onto any BSP pane on the 2D table!
  $("#grid-tiles")?.addEventListener("input", (e) => {
    const chInp = e.target.closest("[data-ip-channel]");
    if (chInp) {
      const card = DATA.cards.find((c) => c.id === chInp.dataset.ipChannel);
      if (!card) return;
      card.channel = chInp.value.trim().slice(0, 32);
      card.author = cardAuthorForVisibility(card.visibility || "local", card.channel);
      card.meta = `Kachel · ${ENG.visibilityShort(card.visibility || "local", card.channel)}`;
      syncBspCardSummary(card, false);
      return;
    }
    const linkInp = e.target.closest("[data-ip-link-url]");
    if (linkInp) {
      const card = DATA.cards.find((c) => c.id === linkInp.dataset.ipCard);
      const leaf = card && card.layout && card.layout.root && bspFindLeaf(card.layout.root, linkInp.dataset.ipLinkUrl);
      if (!leaf) return;
      leaf.originUrl = linkInp.value.trim();
      syncBspCardSummary(card, false);
      return;
    }
    const ta = e.target.closest("[data-ip-ta]");
    if (!ta) return;
    const card = DATA.cards.find((c) => c.id === ta.dataset.ipCard);
    const leaf = card && card.layout && card.layout.root && bspFindLeaf(card.layout.root, ta.dataset.ipTa);
    if (!leaf) return;
    leaf.text = ta.value;
    syncBspCardSummary(card, false);
  });
  $("#grid-tiles")?.addEventListener("dragover", (e) => {
    const target = e.target.closest(".ip-pane[data-ip-pane], [data-empty-slot-add]");
    if (!target) return;
    e.preventDefault();
    $$("#grid-tiles .is-drop-over").forEach((el) => { if (el !== target) el.classList.remove("is-drop-over"); });
    target.classList.add("is-drop-over");
  });
  $("#grid-tiles")?.addEventListener("dragleave", (e) => {
    const target = e.target.closest(".ip-pane[data-ip-pane], [data-empty-slot-add]");
    if (target) target.classList.remove("is-drop-over");
  });
  $("#grid-tiles")?.addEventListener("drop", async (e) => {
    const emptyBtn = e.target.closest("[data-empty-slot-add]");
    let paneEl = e.target.closest(".ip-pane[data-ip-pane]");
    if (!paneEl && !emptyBtn) return;
    e.preventDefault();
    $$("#grid-tiles .is-drop-over").forEach((el) => el.classList.remove("is-drop-over"));

    let cardId = paneEl ? paneEl.dataset.ipCard : null;
    let paneId = paneEl ? paneEl.dataset.ipPane : null;

    // Dropping a file, browser image, or URL directly onto an empty '+' slot spawns a fresh BSP card right there!
    if (!paneEl && emptyBtn) {
      const [gxStr, gyStr] = String(emptyBtn.dataset.emptySlotAdd || "").split(",");
      const gx = Number(gxStr);
      const gy = Number(gyStr);
      if (Number.isFinite(gx) && Number.isFinite(gy)) {
        const created = spawnInPlaceTiledCard(gx, gy);
        if (created && created.layout && created.layout.root) {
          cardId = created.id;
          const leaves = bspCollectLeaves(created.layout.root);
          paneId = leaves[0] ? leaves[0].id : null;
        }
      }
    }
    if (!cardId || !paneId) return;

    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) {
      await attachFileToInPlacePane(cardId, paneId, file);
      return;
    }
    // Handle dragged web images (<img src="...">) or dragged links (text/uri-list / text/plain)!
    const htmlStr = (e.dataTransfer && e.dataTransfer.getData("text/html")) || "";
    const uriStr = ((e.dataTransfer && (e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain"))) || "").trim().split(/\r?\n/).find((l) => /^https?:\/\//i.test(l.trim())) || "";
    const imgMatch = htmlStr.match(/<img[^>]+src=["']([^"']+)["']/i);
    const imgUrl = (imgMatch && imgMatch[1]) || (/\.(png|jpe?g|webp|gif|avif)(\?|$)/i.test(uriStr) ? uriStr : "");
    const card = DATA.cards.find((c) => c.id === cardId);
    const leaf = card && card.layout && card.layout.root && bspFindLeaf(card.layout.root, paneId);
    if (!leaf) return;
    if (imgUrl && /^(https?:|data:image\/)/i.test(imgUrl)) {
      leaf.kind = "image";
      leaf.imageUrl = imgUrl;
      leaf.blobCid = null;
      leaf.fit = "cover";
      if (uriStr && /^https?:\/\//i.test(uriStr)) leaf.originUrl = uriStr;
      syncBspCardSummary(card, true);
      renderGrid();
      toast("Bild direkt in Zelle gelegt");
    } else if (uriStr) {
      let host = uriStr;
      try { host = new URL(uriStr).hostname.replace(/^www\./, ""); } catch {}
      leaf.kind = "link";
      leaf.originUrl = uriStr;
      leaf.originAuthor = host;
      leaf.text = leaf.text && !/^kachel$/i.test(leaf.text) ? leaf.text : host;
      syncBspCardSummary(card, true);
      renderGrid();
      toast(`Link-Referenz (${host}) in Zelle gelegt`);
    }
  });
  $("#ip-pane-img-inp")?.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (file && state._ipPendingMedia) await attachFileToInPlacePane(state._ipPendingMedia.cardId, state._ipPendingMedia.paneId, file);
  });
  $("#ip-pane-audio-inp")?.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (file && state._ipPendingMedia) await attachFileToInPlacePane(state._ipPendingMedia.cardId, state._ipPendingMedia.paneId, file);
  });

  // ---- Collapsible Corner Regal / Shelf Popover (bottom-left toggle, replaces old (0,0) center card!) ----
  function renderShelfPopover() {
    const host = $("#shelf-dynamic");
    if (!host) return;
    const sp = activeSpace();
    const realTiles = state.currentTiles.filter((t) => !t.isClearing && !t.isToothGap);
    const seenCount = realTiles.filter((t) => isCardSeen(t)).length;
    const savedTotal = Object.keys(state.savedByBaseId).length;
    const spRing = buildSpaceRing(sp);
    const pins = activePins(sp);
    const comp = pins.length ? computeRamComposite(sp) : null;
    const mode = state.compositeModeBySpace[sp.id] === "intersect" ? "intersect" : "blend";
    const userTiles = realTiles.filter((t) => t.isUserLocal || (t.layout && t.layout.root)).slice(0, 6);
    const hasCustomBoard = Object.keys(spacePlacements(sp)).length > 0;

    let pinsHtml = "";
    if (pins.length) {
      const rows = pins
        .slice(0, 4)
        .map((p) => `<div class="bp-row"><span class="bp-dot" style="background:${esc(p.color || sp.color)}"></span><span class="bp-name">${esc(shortLabel(p.title, 26))}</span><span class="bp-prec mono">×${Number(p.precision || 1).toFixed(1)}</span></div>`)
        .join("");
      const modeRow = pins.length >= 2
        ? `<div class="bp-mode-row">
             <div class="seg-switch" role="group">
               <button type="button" class="seg-btn ${mode === "blend" ? "active" : ""}" data-shelf-pin-mode="blend">Mischen</button>
               <button type="button" class="seg-btn ${mode === "intersect" ? "active" : ""}" data-shelf-pin-mode="intersect">Schnitt</button>
             </div>
             <button type="button" class="cf-link" data-shelf-act="clear-pins">Lösen</button>
           </div>`
        : `<div class="bp-mode-row"><span class="mono sm muted">Live-Pin aktiv</span><button type="button" class="cf-link" data-shelf-act="clear-pins">Lösen</button></div>`;
      const pinAlgo = activePinAlgoMode(sp);
      const algoRow = `
        <div class="shelf-dial-row" style="margin-top:4px;">
          <span class="mono sm muted">Algo</span>
          <div class="seg-switch" role="group" aria-label="Einfluss der Pins auf den Algorithmus">
            <button type="button" class="seg-btn ${pinAlgo === "anchor" ? "active" : ""}" data-shelf-pin-algo="anchor" title="Nur fester Anker auf dem Tisch — 0 % Algo-Einfluss">Anker</button>
            <button type="button" class="seg-btn ${pinAlgo === "soft" ? "active" : ""}" data-shelf-pin-algo="soft" title="Leiser Einfluss auf Empfehlungen &amp; Tiefen">Leise</button>
            <button type="button" class="seg-btn ${pinAlgo === "strong" ? "active" : ""}" data-shelf-pin-algo="strong" title="Zieht ähnliche Karten aktiv nach vorn">Stark</button>
          </div>
        </div>`;
      const topTags = comp ? Object.entries(comp.blendedTags).filter(([, w]) => w > 0.12).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => `#${k}`).join(" ") : "";
      pinsHtml = `
        <div class="shelf-section">
          <div class="bp-head"><span class="mono">BLUEPRINT · ${pins.length} PINS</span></div>
          <div class="bp-list">${rows}</div>
          ${topTags ? `<div class="bp-dna mono">${esc(topTags)}</div>` : ""}
          ${modeRow}
          ${algoRow}
          <div class="bp-btn-row">
            <button type="button" class="btn primary sm" style="flex:1;justify-content:center;" data-shelf-act="bake-pins-recipe" title="Gelernte Tag-Gewichte dieser Pins dauerhaft ins Space-Rezept übernehmen">→ Ins Rezept</button>
            <button type="button" class="btn sm" style="flex:1;justify-content:center;" data-shelf-act="dig-seed">Graben</button>
          </div>
        </div>`;
    }

    const tilesIdxHtml = userTiles.length
      ? `<div class="shelf-section">
           <div class="bp-head"><span class="mono">DEINE KACHELN AM TISCH</span><span class="mono">${userTiles.length}</span></div>
           <div class="bp-list">${userTiles
             .map((ut) => {
               const spanTxt = `${ut.spanX || 1}×${ut.spanY || 1}`;
               return `<button type="button" class="bp-row is-clickable" data-shelf-fly="${esc(ut.baseId)}">
                 <span class="bp-dot" style="background:${esc(ut.color || sp.color)}"></span>
                 <span class="bp-name">${esc(shortLabel(ut.title, 26))}</span>
                 <span class="bp-prec mono">${spanTxt}</span>
               </button>`;
             })
             .join("")}</div>
         </div>`
      : "";

    const curMod = getTableModule();
    const curGap = getTableGap();
    const tableCfgHtml = `
      <div class="shelf-section shelf-table-cfg">
        <div class="bp-head"><span class="mono">TISCH · RASTER</span></div>
        <div class="shelf-dial-row">
          <span class="mono sm muted">Modul</span>
          <div class="seg-switch" role="group" aria-label="Tisch-Modul">
            <button type="button" class="seg-btn ${curMod === "auto" ? "active" : ""}" data-table-mod="auto" title="Museums-Hängung — jede Karte in ihrer echten Ratio (9:16, 16:9, 3:4, 4:3, 1:1) auf fester Mittelachse">Echt</button>
            <button type="button" class="seg-btn ${curMod === "1:1" ? "active" : ""}" data-table-mod="1:1" title="Quadratisches Grundmodul (1:1)">1:1</button>
            <button type="button" class="seg-btn ${curMod === "4:3" ? "active" : ""}" data-table-mod="4:3" title="Breites Querformat (4:3)">4:3</button>
            <button type="button" class="seg-btn ${curMod === "3:4" ? "active" : ""}" data-table-mod="3:4" title="Hohes Buch-/Plakatformat (3:4)">3:4</button>
          </div>
        </div>
        <div class="shelf-dial-row">
          <span class="mono sm muted">Fuge</span>
          <div class="seg-switch" role="group" aria-label="Tisch-Fuge">
            <button type="button" class="seg-btn ${curGap === 0 ? "active" : ""}" data-table-gap="0" title="Kontaktbogen — bündige Haarlinien (0 px)">0</button>
            <button type="button" class="seg-btn ${curGap === 16 ? "active" : ""}" data-table-gap="16" title="Standard-Tischabstand (16 px)">16</button>
            <button type="button" class="seg-btn ${curGap === 28 ? "active" : ""}" data-table-gap="28" title="Großzügiger Galerie-Abstand (28 px)">28</button>
          </div>
        </div>
        <div class="shelf-dial-row">
          <span class="mono sm muted">Snap</span>
          <div class="seg-switch" role="group" aria-label="Karten-Einrasten &amp; Spur-Swipe">
            <button type="button" class="seg-btn ${state.snapEnabled ? "active" : ""}" data-table-snap="on" title="Rastet snappy auf Spur-Linien &amp; Nachbarkarten ein">An</button>
            <button type="button" class="seg-btn ${!state.snapEnabled ? "active" : ""}" data-table-snap="off" title="Freies Gleiten ohne Einrasten (Insel-Stapel bleiben weiter swipebar)">Frei</button>
          </div>
        </div>
      </div>`;

    host.innerHTML = `
      <div class="shelf-head">
        <div class="clearing-ring is-mini" style="--ring:${esc(spRing.css)}">
          <span class="clearing-ring-inner">${seenCount}</span>
        </div>
        <div class="clearing-head-txt">
          <div class="shelf-title">${esc(sp.name)}</div>
          <div class="clearing-stats">${seenCount}/${realTiles.length} gesehen · ${savedTotal} gemerkt</div>
        </div>
        <button type="button" class="btn ghost icon sm" data-shelf-act="close" title="Regal zuklappen">×</button>
      </div>
      ${pinsHtml}
      ${tilesIdxHtml}
      ${tableCfgHtml}
      <div class="shelf-actions">
        <button type="button" class="btn primary sm" data-shelf-act="new-tile" title="Neue Kachel direkt vor dir auf dem Tisch anlegen (Taste N)">+ Neue Kachel</button>
        <button type="button" class="btn ghost sm" data-shelf-act="search" title="Suchen (/)">Suchen</button>
        <button type="button" class="btn ghost sm" data-shelf-act="recipe" title="Feed-Rezept, Tag-Gewichte &amp; Extrakte steuern">Rezept</button>
        ${hasCustomBoard ? `<button type="button" class="btn ghost sm" data-shelf-act="reset-board" title="Verschiebungen zurücksetzen">Reset</button>` : ""}
      </div>`;
  }

  function toggleShelfPopover(force = null) {
    state.shelfOpen = force === null ? !state.shelfOpen : !!force;
    const host = $("#shelf-popover");
    const btn = $("#btn-shelf-toggle");
    if (host) host.classList.toggle("hidden", !state.shelfOpen);
    if (btn) btn.setAttribute("aria-expanded", state.shelfOpen ? "true" : "false");
    if (state.shelfOpen) renderShelfPopover();
  }

  $("#btn-shelf-toggle")?.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleShelfPopover();
  });
  $("#shelf-popover")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const modBtn = e.target.closest("[data-table-mod]");
    if (modBtn) {
      setTableModule(modBtn.dataset.tableMod);
      renderShelfPopover();
      renderGrid(null, { animateLabyrinth: true });
      return;
    }
    const gapBtn = e.target.closest("[data-table-gap]");
    if (gapBtn) {
      setTableGap(Number(gapBtn.dataset.tableGap));
      renderShelfPopover();
      renderGrid(null, { animateLabyrinth: true });
      return;
    }
    const snapBtn = e.target.closest("[data-table-snap]");
    if (snapBtn) {
      state.snapEnabled = snapBtn.dataset.tableSnap !== "off";
      try { localStorage.setItem("feed_snap_enabled_v1", state.snapEnabled ? "1" : "0"); } catch {}
      renderShelfPopover();
      toast(state.snapEnabled ? "Snap an — Swipes folgen Spur-Linien & Karten" : "Snap frei — freies Gleiten auf dem Tisch");
      return;
    }
    const algoBtn = e.target.closest("[data-shelf-pin-algo]");
    if (algoBtn) {
      const m = algoBtn.dataset.shelfPinAlgo;
      if (["anchor", "soft", "strong"].includes(m)) {
        state.pinAlgoModeBySpace[activeSpace().id] = m;
        renderShelfPopover();
        renderGrid(null, { animateLabyrinth: true });
      }
      return;
    }
    const modeBtn = e.target.closest("[data-shelf-pin-mode]");
    if (modeBtn) {
      state.compositeModeBySpace[activeSpace().id] = modeBtn.dataset.shelfPinMode === "intersect" ? "intersect" : "blend";
      renderPinRail();
      renderGrid();
      return;
    }
    const flyBtn = e.target.closest("[data-shelf-fly]");
    if (flyBtn) {
      const targetId = flyBtn.dataset.shelfFly;
      toggleShelfPopover(false);
      const tile = state.currentTiles.find((t) => t.baseId === targetId);
      if (tile) {
        state.target.x = tile.wx;
        state.target.y = tile.wy;
        state.vel.x = state.vel.y = 0;
        if (tile.layout && tile.layout.root) enterInPlaceEdit(tile.baseId);
      }
      return;
    }
    const actBtn = e.target.closest("[data-shelf-act]");
    if (!actBtn) return;
    const act = actBtn.dataset.shelfAct;
    if (act === "close") toggleShelfPopover(false);
    else if (act === "new-tile") { toggleShelfPopover(false); spawnInPlaceTiledCardNearCamera(); }
    else if (act === "search") { toggleShelfPopover(false); openQuickSearch(); }
    else if (act === "recipe") { toggleShelfPopover(false); setDrawerOpen(true); }
    else if (act === "sources") { toggleShelfPopover(false); setSourcesDrawerOpen(true); }
    else if (act === "dig-seed") { toggleShelfPopover(false); digWithAdapters(); }
    else if (act === "bake-pins-recipe") {
      const sp = activeSpace();
      const comp = computeRamComposite(sp);
      if (comp && comp.blendedTags) {
        const topEntries = Object.entries(comp.blendedTags).filter(([, w]) => w > 0.14).sort((a, b) => b[1] - a[1]).slice(0, 6);
        if (topEntries.length) {
          sp.tagGroups = Array.isArray(sp.tagGroups) ? sp.tagGroups : [];
          let grp = sp.tagGroups.find((g) => g.name === "Aus Pins gelernt");
          if (!grp) { grp = { name: "Aus Pins gelernt", tags: {} }; sp.tagGroups.unshift(grp); }
          for (const [tg, w] of topEntries) grp.tags[tg] = round2(Math.min(1.5, Number(grp.tags[tg] || 0) + Math.min(0.6, w * 0.5)));
          persistSpacesLocal();
          renderGrid(null, { animateLabyrinth: true });
          toast(`Pin-Profil (${topEntries.map(([k]) => `#${k}`).slice(0, 3).join(" ")}) ins Rezept übernommen`);
        }
      }
    }
    else if (act === "pins-to-forge") { toggleShelfPopover(false); pinsToCollage(); }
    else if (act === "clear-pins") {
      state.pinsBySpace[activeSpace().id] = [];
      renderPinRail();
      renderGrid();
      toast("Pins gelöst");
    } else if (act === "reset-board") {
      pushBoardUndo("Brett zurückgesetzt");
      const sp = activeSpace();
      delete state.placementsBySpace[sp.id];
      delete state.openedGapsBySpace[sp.id];
      ENG.deleteSpacePlacements(sp.id);
      renderGrid(null, { animateLabyrinth: true });
      toast("Brett zurückgesetzt");
    }
  });
  document.addEventListener("click", (e) => {
    if (state.shelfOpen && !e.target.closest("#shelf-popover") && !e.target.closest("#btn-shelf-toggle")) {
      toggleShelfPopover(false);
    }
  });

  // ==================== V22: QUIET STUDIO ARTIFACT PAYOFF (HiDPI PRINT PNG + CLIPBOARD + #artifact= SHARE) ====================
  const ART_TONES = {
    warm: { bg: "#f6f4ef", stageBg: "#fcfbf9", ink: "#191c1a", muted: "#6c716d", border: "#dcd6ca" },
    paper: { bg: "#ffffff", stageBg: "#ffffff", ink: "#111111", muted: "#666666", border: "#d8d8d8" },
    night: { bg: "#111312", stageBg: "#161918", ink: "#efede8", muted: "#8c918e", border: "#2c312f" },
  };

  function artLoadImage(url) {
    return new Promise((resolve) => {
      if (!url) { resolve(null); return; }
      const img = new Image();
      if (!url.startsWith("blob:") && !url.startsWith("data:")) img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  function artWrapLines(ctx, rawText, maxW) {
    const out = [];
    const paras = String(rawText || "").split(/\r?\n/);
    for (const para of paras) {
      if (!para.trim()) { out.push(""); continue; }
      const words = para.split(/\s+/);
      let line = "";
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (ctx.measureText(test).width <= maxW || !line) {
          line = test;
        } else {
          out.push(line);
          line = word;
        }
      }
      if (line) out.push(line);
    }
    return out;
  }

  function artWrapBalancedLines(ctx, rawText, maxW) {
    const base = artWrapLines(ctx, rawText, maxW);
    if (base.length <= 1 || base.length > 4) return base;
    // Gently balance multi-line display headings to prevent awkward 1-word widows
    let best = base;
    for (let f = 0.92; f >= 0.64; f -= 0.04) {
      const cand = artWrapLines(ctx, rawText, maxW * f);
      if (cand.length === base.length) best = cand;
      else break;
    }
    return best;
  }

  function artStripNodeForShare(node) {
    if (!node) return null;
    if (node.dir && node.a && node.b) {
      return { id: node.id, dir: node.dir, ratio: feR6(node.ratio), a: artStripNodeForShare(node.a), b: artStripNodeForShare(node.b) };
    }
    const clean = { id: node.id, kind: node.kind || "text" };
    if (node.text) clean.text = String(node.text).slice(0, 600);
    if (node.align && node.align !== "left") clean.align = node.align;
    if (node.valign && node.valign !== "top") clean.valign = node.valign;
    if (node.fit && node.fit !== "cover") clean.fit = node.fit;
    if (node.scaleStep && Number(node.scaleStep) !== 0) clean.scaleStep = clamp(Math.round(Number(node.scaleStep)), -2, 3);
    if (node.bg) clean.bg = node.bg;
    if (node.ink) clean.ink = node.ink;
    if (node.imageUrl && /^https?:\/\//i.test(node.imageUrl)) clean.imageUrl = node.imageUrl;
    if (node.audioLabel) { clean.audioLabel = node.audioLabel; clean.durationSec = node.durationSec || 30; }
    if (node.originAuthor) clean.originAuthor = node.originAuthor;
    if (node.originTitle) clean.originTitle = node.originTitle;
    if (node.originCid) clean.originCid = node.originCid;
    return clean;
  }

  $("#hud-horizon-badge")?.addEventListener("click", () => {
    if (state.floorZ === 0 && state.dilationLevel !== 0) {
      stepDilationZoom(-state.dilationLevel);
    }
  });

  function encodeDeckHash(tiles) {
    const sp = activeSpace();
    const list = (tiles || []).filter((t) => t && t.isStackCard).slice(0, 12);
    if (!list.length) return "";
    const payload = {
      v: 1,
      t: shortLabel(sp.name || "Stapel", 40),
      sp: state.stackSpread || "deck",
      ly: state.stackLayer || "pinned",
      or: state.stackOrder || "layers",
      c: list.map((t) => {
        const base = DATA.cards.find((x) => x.id === t.baseId) || t;
        const item = {
          ti: shortLabel(base.title || "Karte", 90),
          bd: shortLabel(String(base.body || "").replace(/[*`>]/g, "").trim(), 220),
          au: base.isUserLocal ? "Anonym" : shortLabel(cleanCardSourceName(base.author || base.cluster || ""), 28),
          tg: (base.tags || []).slice(0, 4),
        };
        if (base.layout && base.layout.root) {
          item.lo = {
            sx: base.layout.spanX || 1,
            sy: base.layout.spanY || 1,
            g: Number(base.layout.gap ?? 6),
            ty: base.layout.typo || "standard",
            ru: base.layout.rules || "fine",
            r: artStripNodeForShare(base.layout.root),
          };
        }
        return item;
      }),
    };
    const json = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `#deck=${b64}`;
  }

  function decodeDeckHash(hashStr) {
    const raw = String(hashStr || "").replace(/^#deck=/, "").trim();
    if (!raw) return null;
    const pad = raw.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((raw.length + 3) % 4);
    const bin = atob(pad);
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    if (!obj || !Array.isArray(obj.c) || !obj.c.length) return null;
    return obj;
  }

  function openSharedDeckFromHash(hashStr) {
    const deck = decodeDeckHash(hashStr);
    if (!deck) return false;
    const sp = activeSpace();
    const importedIds = [];
    deck.c.forEach((it, idx) => {
      const id = `deck-imp-${makeCid(`${deck.t}:${idx}:${it.ti}`).split(":")[1]}`;
      importedIds.push(id);
      if (!DATA.cards.some((c) => c.id === id)) {
        const cardObj = {
          id,
          cid: makeCid(`${id}:${it.ti}`),
          pool: "werkstatt",
          cluster: deck.t || "Geteilter Stapel",
          minutesAgo: 0,
          author: it.au || "Anonym",
          initials: (it.au || "ST").slice(0, 2).toUpperCase(),
          meta: `Stapel · #${idx + 1}`,
          source: deck.t || "Stapel",
          color: sp.color || "#368470",
          visibility: "local",
          isUserLocal: !!it.lo,
          title: it.ti || `Karte ${idx + 1}`,
          body: it.bd || "",
          tags: Array.isArray(it.tg) ? it.tg : [],
          blocks: [{ type: "text", text: it.bd || it.ti || "" }],
          layout: it.lo
            ? { spanX: it.lo.sx || 1, spanY: it.lo.sy || 1, gap: it.lo.g ?? 6, typo: it.lo.ty || "standard", rules: it.lo.ru || "fine", root: it.lo.r }
            : null,
          cardStyle: it.lo ? { bg: "", ink: "", accent: sp.color || "#368470", font: "modern" } : null,
        };
        DATA.cards.unshift(cardObj);
      }
      promoteCardToSurface(id);
    });
    state.stackLayer = "saved";
    state.stackOrder = deck.or === "table" ? "table" : "layers";
    state.stackSpread = ["deck", "grid", "line", "circle", "fan"].includes(deck.sp) ? deck.sp : "circle";
    state.stackIndex = 0;
    state.floorZ = 0;
    state.dilationLevel = -2;
    state.cam.x = state.target.x = 0;
    state.cam.y = state.target.y = 0;
    state.zoom = state.targetZoom = 1.0;
    renderGrid(null, { animateLabyrinth: true });
    const spNames = { deck: "Stapel", grid: "Raster", line: "Linie", circle: "Kreis", fan: "Fächer" };
    toast(`Stapel „${shortLabel(deck.t || "Geteilt", 22)}“ gelegt · ${importedIds.length} Karten (${spNames[state.stackSpread] || "Stapel"})`);
    return true;
  }

  $("#stack-control-bar")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const lyBtn = e.target.closest("[data-stack-layer]");
    if (lyBtn) {
      state.stackLayer = lyBtn.dataset.stackLayer;
      state.stackIndex = 0;
      renderGrid(null, { animateLabyrinth: true });
      return;
    }
    const orBtn = e.target.closest("[data-stack-order]");
    if (orBtn) {
      state.stackOrder = orBtn.dataset.stackOrder;
      state.stackIndex = 0;
      renderGrid(null, { animateLabyrinth: true });
      return;
    }
    const spBtn = e.target.closest("[data-stack-spread]");
    if (spBtn) {
      state.stackSpread = spBtn.dataset.stackSpread;
      state.cam.x = state.target.x = 0;
      state.cam.y = state.target.y = 0;
      renderGrid(null, { animateLabyrinth: true });
      return;
    }
    const reorderBtn = e.target.closest("[data-stack-reorder]");
    if (reorderBtn) {
      reorderStackCard(reorderBtn.dataset.stackReorder);
      return;
    }
    const flipBtn = e.target.closest("[data-stack-flip]");
    if (flipBtn) {
      const n = state.currentTiles.filter((t) => t.isStackCard).length;
      if (n > 0) {
        state.stackIndex = (state.stackIndex + Number(flipBtn.dataset.stackFlip || 1) + n) % n;
        const topCard = state.currentTiles.find((t) => t.isStackCard && t.stackIdx === state.stackIndex);
        if (topCard) recordVisit(topCard);
        renderGrid(null, { animateLabyrinth: true });
      }
      return;
    }
    if (e.target.closest("[data-stack-share]")) {
      const hash = encodeDeckHash(state.currentTiles);
      if (!hash) return;
      const fullUrl = `${location.origin}${location.pathname}${hash}`;
      try { history.replaceState(null, "", hash); } catch {}
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(fullUrl).catch(() => {});
      }
      const spNames = { deck: "Stapel", grid: "Raster", line: "Linie", circle: "Kreis", fan: "Fächer" };
      toast(`Stapel-Link kopiert (${spNames[state.stackSpread] || "Stapel"} · Anonym)`);
      return;
    }
  });

  function encodeArtifactHash(card, shareVisOverride = null) {
    if (!card || !card.layout || !card.layout.root) return "";
    // Default for public sharing is ALWAYS anonymous ("anon") unless explicitly friends ("e2ee") or named ("public")!
    const rawVis = shareVisOverride || (card.visibility === "e2ee" || card.visibility === "public" ? card.visibility : "anon");
    const vis = ["anon", "e2ee", "public"].includes(rawVis) ? rawVis : "anon";
    const ch = String(card.channel || "").trim();
    const payload = {
      v: 1,
      title: card.title || "Artifact",
      cid: card.cid || makeCid(card.id || card.title || "art"),
      vis,
      spanX: Math.max(1, Number(card.layout.spanX || 1)),
      spanY: Math.max(1, Number(card.layout.spanY || 1)),
      gap: Number(card.layout.gap ?? 6),
      font: (card.cardStyle && card.cardStyle.font) || "modern",
      mod: (card.layout && card.layout.aspectMod) || getTableModule(),
      root: artStripNodeForShare(card.layout.root),
    };
    if (ch && vis !== "anon") payload.ch = ch;
    const ar = card.aspectRatio || (card.layout && card.layout.aspectRatio);
    if (ar && CARD_ASPECTS[ar] && ar !== "1:1") payload.ar = ar;
    if (card.layout.typo && card.layout.typo !== "standard") payload.typo = card.layout.typo;
    if (card.layout.rules && card.layout.rules !== "fine") payload.rules = card.layout.rules;
    const json = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `#artifact=${b64}`;
  }

  function decodeArtifactHash(hashStr) {
    const raw = String(hashStr || "").replace(/^#artifact=/, "").trim();
    if (!raw) return null;
    const pad = raw.length % 4 === 0 ? "" : "=".repeat(4 - (raw.length % 4));
    const bin = atob(raw.replace(/-/g, "+").replace(/_/g, "/") + pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    if (!obj || !obj.root) return null;
    const vis = ["anon", "e2ee", "public"].includes(obj.vis) ? obj.vis : "anon";
    const ch = String(obj.ch || "").trim();
    return {
      id: `shared-art-${Date.now().toString(36)}`,
      cid: obj.cid || makeCid(raw.slice(0, 32)),
      title: obj.title || "Geteiltes Artifact",
      visibility: vis,
      channel: ch,
      aspectRatio: obj.ar && CARD_ASPECTS[obj.ar] ? obj.ar : null,
      cardStyle: { ...BASE_CLEAN_STYLE, font: obj.font || "modern" },
      layout: {
        version: 2,
        spanX: clamp(Math.round(Number(obj.spanX || 1)), 1, 4),
        spanY: clamp(Math.round(Number(obj.spanY || 1)), 1, 4),
        gap: [0, 6, 12].includes(Number(obj.gap)) ? Number(obj.gap) : 6,
        typo: BSP_TYPO_MODES[obj.typo] ? obj.typo : "standard",
        rules: ["none", "fine", "strong"].includes(obj.rules) ? obj.rules : "fine",
        aspectMod: TABLE_MODULES[obj.mod] ? obj.mod : null,
        aspectRatio: obj.ar && CARD_ASPECTS[obj.ar] ? obj.ar : null,
        root: obj.root,
      },
    };
  }

  async function renderBspArtifactToCanvas(canvas, card, opts = {}) {
    if (!canvas || !card || !card.layout || !card.layout.root) return null;
    const frame = opts.frame === "bleed" ? "bleed" : "matte";
    const toneKey = ART_TONES[opts.tone] ? opts.tone : "warm";
    const palette = ART_TONES[toneKey];
    const layout = card.layout;
    const sx = Math.max(1, Number(layout.spanX || 1));
    const sy = Math.max(1, Number(layout.spanY || 1));
    const modOverride = layout.aspectMod && TABLE_MODULES[layout.aspectMod] ? layout.aspectMod : null;
    const arOverride = sx === 1 && sy === 1 ? (card.aspectRatio || layout.aspectRatio || null) : null;
    const baseDims = tilePixelDims({ spanX: sx, spanY: sy, aspectRatio: arOverride }, modOverride);
    const innerW = Number(opts.innerWidth || 1680);
    const scale = innerW / baseDims.w;
    const innerH = Math.round(baseDims.h * scale);

    const isMatte = frame === "matte";
    const padX = isMatte ? Math.round(innerW * 0.08) : 0;
    const padTop = isMatte ? Math.round(innerW * 0.08) : 0;
    const padBot = isMatte ? Math.round(innerW * 0.11) : 0;
    const totalW = innerW + padX * 2;
    const totalH = innerH + padTop + padBot;

    canvas.width = totalW;
    canvas.height = totalH;
    const ctx = canvas.getContext("2d");
    const fontFamily =
      card.cardStyle && card.cardStyle.font === "editorial"
        ? 'Georgia, "Times New Roman", serif'
        : card.cardStyle && card.cardStyle.font === "mono"
        ? 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace'
        : '"Inter", "Helvetica Neue", Helvetica, Arial, sans-serif';
    const monoFont = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';
    const typoCfg = BSP_TYPO_MODES[layout.typo] || BSP_TYPO_MODES.standard;
    const rulesKey = ["none", "fine", "strong"].includes(layout.rules) ? layout.rules : "fine";
    const gapPx = Number(layout.gap ?? 6) * scale;
    const halfGap = gapPx / 2;
    const strokeW = Math.max(1, Math.round(scale * (rulesKey === "strong" ? 0.95 : 0.7)));

    // 1. Outer matte sheet + inner stage surface (when gap > 0 on matte, gaps breathe in matte paper tone!)
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, totalW, totalH);
    if (!isMatte || gapPx === 0 || rulesKey === "none") {
      ctx.fillStyle = rulesKey === "none" && isMatte ? palette.bg : palette.stageBg;
      ctx.fillRect(padX, padTop, innerW, innerH);
    }

    // 2. Collect BSP leaves + preload any images
    const leaves = [];
    bspCollectGeometry(layout.root, { x: 0, y: 0, w: 1, h: 1 }, leaves, []);
    let hasLocalBlobs = false;
    const loadedImgs = new Map();
    await Promise.all(
      leaves.map(async ({ leaf }) => {
        if (leaf.blobCid) hasLocalBlobs = true;
        if (leaf.kind === "image") {
          const url = leaf.imageUrl || (leaf.blobCid ? state.blobUrls[leaf.blobCid] : null);
          if (url) loadedImgs.set(leaf.id, await artLoadImage(url));
        }
      })
    );

    // 3. Render every BSP leaf crisply with shared optical column edges & modular scale
    for (const { leaf: p, rect } of leaves) {
      const px = padX + rect.x * innerW + (gapPx > 0 ? halfGap : 0);
      const py = padTop + rect.y * innerH + (gapPx > 0 ? halfGap : 0);
      const pw = Math.max(4, rect.w * innerW - (gapPx > 0 ? gapPx : 0));
      const ph = Math.max(4, rect.h * innerH - (gapPx > 0 ? gapPx : 0));

      const paneBg = p.bg || (rulesKey === "none" && isMatte ? palette.bg : palette.stageBg);
      const paneInk = p.ink || palette.ink;

      ctx.save();
      ctx.beginPath();
      ctx.rect(px, py, pw, ph);
      ctx.clip();

      if (p.bg || (isMatte && gapPx > 0 && rulesKey !== "none")) {
        ctx.fillStyle = paneBg;
        ctx.fillRect(px, py, pw, ph);
      }

      if (p.kind === "image") {
        const img = loadedImgs.get(p.id);
        if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
          const iw = img.naturalWidth;
          const ih = img.naturalHeight;
          const boxAr = pw / ph;
          const imgAr = iw / ih;
          if (p.fit === "contain") {
            let dw = pw, dh = ph, dx = px, dy = py;
            if (imgAr > boxAr) { dh = pw / imgAr; dy = py + (ph - dh) / 2; }
            else { dw = ph * imgAr; dx = px + (pw - dw) / 2; }
            ctx.drawImage(img, dx, dy, dw, dh);
          } else {
            let sx0 = 0, sy0 = 0, sw = iw, sh = ih;
            if (imgAr > boxAr) { sw = ih * boxAr; sx0 = (iw - sw) / 2; }
            else { sh = iw / boxAr; sy0 = (ih - sh) / 2; }
            ctx.drawImage(img, sx0, sy0, sw, sh, px, py, pw, ph);
          }
        }
      } else if (p.kind === "audio") {
        const padIn = Math.round(Math.min(typoCfg.padX * scale, pw * 0.1));
        const peaks = Array.isArray(p.peaks) && p.peaks.length ? p.peaks : ENG.syntheticPeaks((card.id || "") + p.id, 32);
        const barAreaW = pw - padIn * 2;
        const barAreaH = Math.min(ph * 0.38, 42 * scale);
        const barTop = py + (ph - barAreaH) / 2 - 8 * scale;
        const step = barAreaW / peaks.length;
        ctx.fillStyle = paneInk;
        ctx.globalAlpha = 0.78;
        peaks.forEach((v, i) => {
          const bh = Math.max(3 * scale, Number(v || 0.2) * barAreaH);
          ctx.fillRect(px + padIn + i * step, barTop + (barAreaH - bh) / 2, Math.max(1.5, step * 0.6), bh);
        });
        ctx.globalAlpha = 0.72;
        ctx.font = `400 ${Math.round(10.5 * scale)}px ${monoFont}`;
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.fillText(`${p.audioLabel || "Audio"} · ${ENG.fmtTime(p.durationSec || 30)}`, px + padIn, barTop + barAreaH + 10 * scale);
      } else {
        const textVal = String(p.text || "").trim();
        if (textVal || (p.kind === "quote" && p.originAuthor)) {
          // Shared optical padding across panes; flush outer edges in borderless mode ("Linien: Keine")!
          const padH = Math.round(Math.min(typoCfg.padX * scale, pw * 0.1));
          const padV = Math.round(Math.min(typoCfg.padY * scale, ph * 0.18));
          const flushOuter = rulesKey === "none" && !p.bg;
          const padL = flushOuter && rect.x < 0.001 ? 0 : padH;
          const padR = flushOuter && rect.x + rect.w > 0.999 ? 0 : padH;
          const quoteBarOff = p.kind === "quote" ? Math.round(11 * scale) : 0;
          const availW = Math.max(20, pw - padL - padR - quoteBarOff);
          const scaleStep = clamp(Math.round(Number(p.scaleStep || 0)), -2, 3);
          const totalMult = typoCfg.mult * Math.pow(1.15, scaleStep);

          let fs = clamp(Math.min(pw * 0.042, ph * 0.15), 12 * scale, 16.5 * scale) * totalMult;
          let fw = typoCfg.bWeight;
          let lhMult = typoCfg.bLh;
          let fam = fontFamily;
          let alpha = 1;
          if (p.kind === "heading") {
            fs = clamp(Math.min(pw * 0.066, ph * 0.42), 13 * scale, 44 * scale) * totalMult;
            fw = typoCfg.hWeight;
            lhMult = typoCfg.hLh;
          } else if (p.kind === "caption") {
            fs = clamp(Math.min(pw * 0.038, ph * 0.17), 10 * scale, 12.2 * scale) * Math.pow(1.15, scaleStep);
            fw = 400;
            lhMult = 1.38;
            fam = monoFont;
            alpha = 0.76;
          } else if (p.kind === "quote") {
            fs = clamp(Math.min(pw * 0.044, ph * 0.17), 12 * scale, 16 * scale) * totalMult;
            fw = typoCfg.bWeight;
            lhMult = Math.max(1.34, typoCfg.bLh - 0.04);
          }
          fs = Math.round(fs);
          let lh = Math.round(fs * lhMult);
          const displayTxt = p.kind === "quote" && textVal && !/^[„"]/.test(textVal) ? `„${textVal}“` : textVal;
          ctx.font = `${p.kind === "quote" ? "italic " : ""}${fw} ${fs}px ${fam}`;
          let lines = p.kind === "heading" ? artWrapBalancedLines(ctx, displayTxt, availW) : artWrapLines(ctx, displayTxt, availW);
          // Optical anti-clipping guard for display headings: never slice off descenders even at Plakat + A+3
          if (p.kind === "heading" && lines.length > 0) {
            const maxH = Math.max(16 * scale, ph - padV * 2);
            let guard = 0;
            while (lines.length * lh > maxH && fs > 12 * scale && guard < 12) {
              fs = Math.max(Math.round(12 * scale), Math.floor(fs * 0.92));
              lh = Math.round(fs * lhMult);
              ctx.font = `${fw} ${fs}px ${fam}`;
              lines = artWrapBalancedLines(ctx, displayTxt, availW);
              guard++;
            }
          }
          const hasCite = p.kind === "quote" && Boolean(p.originAuthor);
          const citeH = hasCite ? Math.round(14 * scale) : 0;
          const blockH = lines.length * lh + citeH;

          let startY = py + padV;
          if (p.valign === "center") startY = py + Math.max(padV, (ph - blockH) / 2);
          else if (p.valign === "bottom") startY = py + Math.max(padV, ph - padV - blockH);

          const align = p.align || "left";
          const optHang = p.kind === "heading" && align === "left" ? -Math.round(fs * 0.035) : 0;
          const drawX =
            align === "center"
              ? px + padL + quoteBarOff + availW / 2
              : align === "right"
              ? px + pw - padR
              : px + padL + quoteBarOff + optHang;

          if (p.kind === "quote") {
            ctx.fillStyle = paneInk;
            ctx.globalAlpha = 0.35;
            ctx.fillRect(px + padL, startY, Math.max(2, Math.round(2 * scale)), Math.min(ph - padV * 2, Math.max(lh, blockH)));
          }

          ctx.fillStyle = paneInk;
          ctx.globalAlpha = alpha;
          ctx.textAlign = align;
          ctx.textBaseline = "top";
          lines.forEach((ln, idx) => {
            ctx.fillText(ln, drawX, startY + idx * lh);
          });

          if (hasCite) {
            ctx.font = `400 ${Math.round(10 * scale)}px ${monoFont}`;
            ctx.globalAlpha = 0.62;
            ctx.fillText(`— ${p.originAuthor}`, drawX, startY + lines.length * lh + Math.round(4 * scale));
          }
        }
      }

      // Hairline border per rules mode ("none" = pure borderless Swiss grid, "fine" = subtle, "strong" = architectural)
      if (rulesKey !== "none" && leaves.length > 1 && p.kind !== "image") {
        ctx.globalAlpha = rulesKey === "strong" ? 0.68 : 0.55;
        ctx.strokeStyle = rulesKey === "strong" ? palette.ink : palette.border;
        ctx.lineWidth = strokeW;
        ctx.strokeRect(px + strokeW / 2, py + strokeW / 2, pw - strokeW, ph - strokeW);
      }
      ctx.restore();
    }

    // 4. Crisp outer frame (only when gapless & rules != none) + museum Colophon flush with pane edges
    if (isMatte) {
      const flushL = padX + (gapPx > 0 ? halfGap : 0);
      const flushR = padX + innerW - (gapPx > 0 ? halfGap : 0);
      if (gapPx === 0 && rulesKey !== "none") {
        ctx.strokeStyle = rulesKey === "strong" ? palette.ink : palette.border;
        ctx.globalAlpha = rulesKey === "strong" ? 0.72 : 1;
        ctx.lineWidth = strokeW;
        ctx.strokeRect(padX + strokeW / 2, padTop + strokeW / 2, innerW - strokeW, innerH - strokeW);
        ctx.globalAlpha = 1;
      }
      const provCnt = leaves.filter((x) => x.leaf.originAuthor || x.leaf.originBaseId).length;
      const dateStr = new Date().toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
      const leftMeta = `${sx}×${sy} · ${dateStr}${provCnt ? ` · ${provCnt} ${provCnt === 1 ? "Quelle" : "Quellen"}` : ""}`;
      const shareVis = opts.shareVis || (card.visibility === "e2ee" || card.visibility === "public" ? card.visibility : "anon");
      const chTag = String(card.channel || "").trim();
      const visSlug =
        shareVis === "e2ee"
          ? (chTag ? `freunde · ${chTag.toLowerCase()}` : "freunde")
          : shareVis === "public"
          ? (chTag ? chTag.toLowerCase() : "öffentlich")
          : "anonym";
      const rightMeta = `${card.cid || makeCid(card.title || "art")} · ${visSlug} · feed`;
      const metaY = padTop + innerH + Math.round(padBot * 0.46);
      ctx.fillStyle = palette.muted;
      ctx.font = `400 ${Math.round(10.5 * scale)}px ${monoFont}`;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillText(leftMeta, flushL, metaY);
      ctx.textAlign = "right";
      ctx.fillText(rightMeta, flushR, metaY);
    }

    return { width: totalW, height: totalH, hasLocalBlobs, canvas };
  }

  async function refreshArtifactPreview() {
    const sheet = state.artifactSheet;
    if (!sheet || !sheet.card) return;
    const canvas = $("#art-preview-canvas");
    if (!canvas) return;
    $$("#art-frame-switch [data-art-frame]").forEach((b) => b.classList.toggle("active", b.dataset.artFrame === sheet.frame));
    $$("#art-tone-switch [data-art-tone]").forEach((b) => b.classList.toggle("active", b.dataset.artTone === sheet.tone));
    $$("#art-vis-switch [data-art-vis]").forEach((b) => b.classList.toggle("active", b.dataset.artVis === sheet.shareVis));
    const res = await renderBspArtifactToCanvas(canvas, sheet.card, {
      frame: sheet.frame,
      tone: sheet.tone,
      shareVis: sheet.shareVis,
      innerWidth: 1680,
    });
    const sx = Math.max(1, Number((sheet.card.layout && sheet.card.layout.spanX) || 1));
    const sy = Math.max(1, Number((sheet.card.layout && sheet.card.layout.spanY) || 1));
    const metaEl = $("#art-meta");
    if (metaEl && res) {
      const visLbl = ENG.visibilityShort(sheet.shareVis, sheet.card.channel);
      metaEl.textContent = `${sheet.isSharedImport ? "Geteiltes Artifact" : "Artifact"} · ${sx}×${sy} · ${visLbl} · ${res.width}×${res.height} px`;
    }
    const noteEl = $("#art-note");
    if (noteEl) {
      if (res && res.hasLocalBlobs && !sheet.isSharedImport) {
        noteEl.textContent = "PNG enthält alle lokalen Bilder in Druckauflösung · Link teilen überträgt Layout, Texte & Web-Quellen";
        noteEl.classList.remove("hidden");
      } else {
        noteEl.classList.add("hidden");
      }
    }
  }

  function openArtifactSheet(card, opts = {}) {
    if (!card || !card.layout || !card.layout.root) return;
    const defaultTone = document.body.classList.contains("dark")
      ? "night"
      : document.body.classList.contains("mode-light")
      ? "warm"
      : "paper";
    // Default for public sharing is always anonymous ("anon"); friends cards default to "e2ee"!
    const defaultShareVis =
      card.visibility === "e2ee" || card.visibility === "friends"
        ? "e2ee"
        : card.visibility === "public"
        ? "public"
        : "anon";
    state.artifactSheet = {
      card,
      frame: "matte",
      tone: defaultTone,
      shareVis: defaultShareVis,
      isSharedImport: !!opts.isSharedImport,
    };
    $("#art-vis-switch")?.classList.toggle("hidden", !!opts.isSharedImport);
    $("#btn-art-import")?.classList.toggle("hidden", !opts.isSharedImport);
    $("#btn-art-share-link")?.classList.toggle("hidden", !!opts.isSharedImport);
    $("#artifact-overlay")?.classList.remove("hidden");
    refreshArtifactPreview();
  }

  function closeArtifactSheet() {
    if (!state.artifactSheet) return;
    state.artifactSheet = null;
    $("#artifact-overlay")?.classList.add("hidden");
  }

  $("#btn-art-close")?.addEventListener("click", closeArtifactSheet);
  $("#artifact-overlay")?.addEventListener("click", (e) => {
    if (e.target === $("#artifact-overlay")) { closeArtifactSheet(); return; }
    const fBtn = e.target.closest("[data-art-frame]");
    if (fBtn && state.artifactSheet) {
      state.artifactSheet.frame = fBtn.dataset.artFrame;
      refreshArtifactPreview();
      return;
    }
    const tBtn = e.target.closest("[data-art-tone]");
    if (tBtn && state.artifactSheet) {
      state.artifactSheet.tone = tBtn.dataset.artTone;
      refreshArtifactPreview();
      return;
    }
    const vBtn = e.target.closest("[data-art-vis]");
    if (vBtn && state.artifactSheet) {
      state.artifactSheet.shareVis = vBtn.dataset.artVis;
      refreshArtifactPreview();
    }
  });
  $("#btn-art-download")?.addEventListener("click", async () => {
    const canvas = $("#art-preview-canvas");
    if (!canvas || !state.artifactSheet) return;
    await refreshArtifactPreview();
    const slug = String(state.artifactSheet.card.title || "artifact")
      .toLowerCase()
      .replace(/[^a-z0-9äöüß]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36) || "artifact";
    const a = document.createElement("a");
    a.download = `feed-${slug}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
    toast("PNG gespeichert");
  });
  $("#btn-art-copy-png")?.addEventListener("click", async () => {
    const canvas = $("#art-preview-canvas");
    if (!canvas || !state.artifactSheet) return;
    await refreshArtifactPreview();
    try {
      const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
      if (blob && navigator.clipboard && window.ClipboardItem) {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        toast("PNG in Zwischenablage kopiert");
      } else {
        toast("Zwischenablage nicht unterstützt — nutze PNG laden");
      }
    } catch {
      toast("Kopieren blockiert — nutze PNG laden");
    }
  });
  $("#btn-art-share-link")?.addEventListener("click", async () => {
    if (!state.artifactSheet || !state.artifactSheet.card) return;
    const hash = encodeArtifactHash(state.artifactSheet.card, state.artifactSheet.shareVis);
    const fullUrl = `${location.origin}${location.pathname}${hash}`;
    state._lastSharedArtifactUrl = fullUrl;
    try {
      await navigator.clipboard.writeText(fullUrl);
      toast(`Artifact-Link (${ENG.visibilityShort(state.artifactSheet.shareVis, state.artifactSheet.card.channel)}) kopiert`);
    } catch {
      try { history.replaceState(null, "", hash); } catch {}
      toast("Artifact-Link in Adresszeile gesetzt");
    }
  });
  $("#btn-art-import")?.addEventListener("click", () => {
    if (!state.artifactSheet || !state.artifactSheet.card) return;
    const src = state.artifactSheet.card;
    const sp = activeSpace();
    const cw = cellW();
    const ch = cellH();
    const cx = Math.round(state.cam.x / cw);
    const cy = Math.round(state.cam.y / ch);
    const sx = Math.max(1, Number((src.layout && src.layout.spanX) || 1));
    const sy = Math.max(1, Number((src.layout && src.layout.spanY) || 1));
    const cardId = `tile-${Date.now().toString(36)}-${(_bspSeq++).toString(36)}`;
    const impVis = ["local", "e2ee", "anon", "public"].includes(src.visibility) ? src.visibility : "local";
    const impChan = String(src.channel || "").trim();
    const imported = {
      id: cardId,
      cid: src.cid || makeCid(cardId),
      pool: (sp.sources && sp.sources[0]) || "archive",
      cluster: "Werkbank",
      minutesAgo: 0,
      author: cardAuthorForVisibility(impVis, impChan),
      initials: impVis === "anon" ? "AN" : "AR",
      meta: `Artifact · ${sx}×${sy}`,
      source: "Artifact",
      color: sp.color || "#368470",
      cardStyle: { ...normalizeCardStyle(src.cardStyle) },
      isUserLocal: true,
      isForgeDoc: true,
      visibility: impVis,
      channel: impChan,
      title: src.title || "Geteiltes Artifact",
      body: "",
      blocks: [],
      tags: [],
      layout: JSON.parse(JSON.stringify(src.layout)),
      calmFriendly: true,
    };
    DATA.cards.unshift(imported);
    sp.curatedCardIds = Array.from(new Set([cardId, ...(sp.curatedCardIds || [])]));
    persistSpacesLocal();
    pushBoardUndo("Geteiltes Artifact aufgelegt");
    pushCellsOutOfRect(sp, cardId, cx, cy, sx, sy, 1, 0);
    syncBspCardSummary(imported, true);
    closeArtifactSheet();
    try { history.replaceState(null, "", location.pathname); } catch {}
    renderGrid(null, { animateLabyrinth: true });
    const landed = state.currentTiles.find((t) => t.baseId === cardId);
    if (landed) {
      state.target.x = landed.wx;
      state.target.y = landed.wy;
    }
    toast("Artifact auf deinen Tisch gelegt");
  });

  function checkArtifactHashOpen() {
    if (location.hash && location.hash.startsWith("#artifact=")) {
      try {
        const shared = decodeArtifactHash(location.hash);
        if (shared) openArtifactSheet(shared, { isSharedImport: true });
      } catch {}
    } else if (location.hash && location.hash.startsWith("#deck=")) {
      try {
        openSharedDeckFromHash(location.hash);
      } catch {}
    }
  }
  window.addEventListener("hashchange", checkArtifactHashOpen);

  applyTableGeometry();
  renderGrid();
  requestAnimationFrame(tick);
  checkArtifactHashOpen();

  Promise.all([ENG.loadLocalCards(), ENG.loadTrailEntries(), ENG.loadGalleryItems(), ENG.loadForgeDocs(), ENG.loadSpacePlacements()]).then(
    async ([savedCards, trailList, savedList, docsList, placementsList]) => {
      for (const t of trailList || []) state.seenByCid[t.cid] = t;
      for (const s of savedList || []) state.savedByBaseId[s.baseId] = s;
      for (const pl of placementsList || []) {
        if (pl && pl.spaceId && pl.positions) state.placementsBySpace[pl.spaceId] = pl.positions;
      }
      for (const cf of state.customFonts) {
        await hydrateCustomFontEntry(cf);
      }
      if (docsList && docsList.length) {
        state.forgeDocs = docsList.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        state.activeForgeId = state.forgeDocs[0].id;
        for (const d of state.forgeDocs) {
          await hydrateBlobsForBlocks(d.bricks);
          if (d.layout && Array.isArray(d.layout.panes)) await hydrateBlobsForBlocks(d.layout.panes);
          if (d.style && d.style.bgImageBlobCid) await hydrateBlobCid(d.style.bgImageBlobCid);
          if (d.style && d.style.customFontCid && d.style.customFontFamily) {
            await hydrateCustomFontEntry({ cid: d.style.customFontCid, family: d.style.customFontFamily });
          }
        }
      }
      for (const sp of state.spaces) {
        if (sp.roomStyle && sp.roomStyle.bgImageBlobCid) await hydrateBlobCid(sp.roomStyle.bgImageBlobCid);
      }
      for (const c of savedCards || []) {
        if (c.isRssItem) {
          if (c.cluster) c.cluster = cleanCardSourceName(c.cluster);
          if (c.author) c.author = cleanCardSourceName(c.author);
        }
        const idx = DATA.cards.findIndex((x) => x.id === c.id);
        if (idx >= 0) DATA.cards[idx] = c;
        else DATA.cards.unshift(c);
        await hydrateBlobsForBlocks(c.blocks);
        if (c.layout && c.layout.root) await hydrateBlobsForBlocks(bspCollectLeaves(c.layout.root));
        if (c.layout && Array.isArray(c.layout.panes)) await hydrateBlobsForBlocks(c.layout.panes);
        if (c.cardStyle && c.cardStyle.bgImageBlobCid) await hydrateBlobCid(c.cardStyle.bgImageBlobCid);
        if (c.cardStyle && c.cardStyle.customFontCid && c.cardStyle.customFontFamily) {
          await hydrateCustomFontEntry({ cid: c.cardStyle.customFontCid, family: c.cardStyle.customFontFamily });
        }
      }
      renderGrid();
      if (state.galleryDrawerOpen) {
        renderGalleryDrawer();
        renderForgeCanvas();
      }
    }
  );
})();
