// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/* Feed Card Engine — Local-First IndexedDB Vault (Cards, Media Blobs, Kieselstein Trail,
 * 0-Click Saved Gallery), Safe Rich Formatting, Playable Web-Audio/Stream Waveform Deck,
 * Provenance Privacy Guard & Live Internet Archive (archive.org) Harvester.
 */
(() => {
  "use strict";

  const DB_NAME = "feed_local_vault_v1";
  const DB_VERSION = 5;
  const memCards = new Map();
  const memBlobs = new Map();
  const memTrail = new Map();
  const memSaved = new Map();
  const memDocs = new Map();
  const memPlacements = new Map();
  const memSheets = new Map();
  const blobUrlCache = new Map();
  const archiveMetaCache = new Map();

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.round(Number(sec || 0)));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function stripHtml(raw) {
    return String(raw || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/\s+/g, " ")
      .trim();
  }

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

  // ==================== INDEXEDDB LOCAL VAULT ====================
  let dbPromise = null;
  function openDB() {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === "undefined") {
      dbPromise = Promise.resolve(null);
      return dbPromise;
    }
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("cards")) db.createObjectStore("cards", { keyPath: "id" });
          if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs", { keyPath: "cid" });
          if (!db.objectStoreNames.contains("trail")) db.createObjectStore("trail", { keyPath: "cid" });
          if (!db.objectStoreNames.contains("saved")) db.createObjectStore("saved", { keyPath: "baseId" });
          if (!db.objectStoreNames.contains("articles")) db.createObjectStore("articles", { keyPath: "id" });
          if (!db.objectStoreNames.contains("placements")) db.createObjectStore("placements", { keyPath: "spaceId" });
          if (!db.objectStoreNames.contains("sheets")) db.createObjectStore("sheets", { keyPath: "id" });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function idbPut(storeName, memMap, keyField, obj) {
    const clean = JSON.parse(JSON.stringify(obj));
    memMap.set(clean[keyField], clean);
    const db = await openDB();
    if (!db) return clean;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).put(clean);
        tx.oncomplete = () => resolve(clean);
        tx.onerror = () => resolve(clean);
      } catch {
        resolve(clean);
      }
    });
  }

  async function idbGetAll(storeName, memMap, keyField) {
    const db = await openDB();
    if (!db) return Array.from(memMap.values());
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => {
          const list = Array.isArray(req.result) ? req.result : [];
          list.forEach((c) => memMap.set(c[keyField], c));
          resolve(list);
        };
        req.onerror = () => resolve(Array.from(memMap.values()));
      } catch {
        resolve(Array.from(memMap.values()));
      }
    });
  }

  async function idbDelete(storeName, memMap, key) {
    memMap.delete(key);
    const db = await openDB();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  const TAB_ID = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  let _localTabBc = null;
  const _localTabListeners = new Set();

  function _ensureLocalTabChannel() {
    if (_localTabBc || typeof BroadcastChannel === "undefined") return _localTabBc;
    try {
      _localTabBc = new BroadcastChannel("feed_local_tab_sync_v1");
      _localTabBc.addEventListener("message", (ev) => {
        const msg = ev && ev.data;
        if (!msg || typeof msg !== "object" || msg.tabId === TAB_ID) return;
        _localTabListeners.forEach((fn) => {
          try { fn(msg); } catch (err) { console.warn("[feed-tab-sync]", err); }
        });
      });
    } catch {
      _localTabBc = null;
    }
    return _localTabBc;
  }

  function broadcastLocalTabEvent(msg) {
    if (!msg || typeof msg !== "object") return false;
    const ch = _ensureLocalTabChannel();
    if (!ch) return false;
    try {
      ch.postMessage({ ...msg, tabId: TAB_ID, at: msg.at || Date.now() });
      return true;
    } catch {
      return false;
    }
  }

  function onLocalTabEvent(fn) {
    if (typeof fn !== "function") return () => {};
    _ensureLocalTabChannel();
    _localTabListeners.add(fn);
    return () => _localTabListeners.delete(fn);
  }

  function _cloneCardForTabBus(card) {
    try {
      return JSON.parse(JSON.stringify(card));
    } catch {
      return null;
    }
  }

  const saveLocalCard = (card, opts = null) =>
    idbPut("cards", memCards, "id", card).then((res) => {
      if (card && card.id && !(opts && opts.silentTabSync)) {
        const payload = _cloneCardForTabBus(card);
        if (payload) broadcastLocalTabEvent({ type: "card-saved", id: card.id, card: payload });
      }
      return res;
    });
  const loadLocalCards = () => idbGetAll("cards", memCards, "id");
  const deleteLocalCard = (id, opts = null) =>
    idbDelete("cards", memCards, id).then((res) => {
      if (id && !(opts && opts.silentTabSync)) {
        broadcastLocalTabEvent({ type: "card-deleted", id: String(id) });
      }
      return res;
    });

  const saveTrailEntry = (entry) => idbPut("trail", memTrail, "cid", entry);
  const loadTrailEntries = () => idbGetAll("trail", memTrail, "cid");

  const saveGalleryItem = (item) => idbPut("saved", memSaved, "baseId", item);
  const loadGalleryItems = () => idbGetAll("saved", memSaved, "baseId");
  const deleteGalleryItem = (baseId) => idbDelete("saved", memSaved, baseId);

  const saveForgeDoc = (doc) => idbPut("articles", memDocs, "id", doc);
  const loadForgeDocs = () => idbGetAll("articles", memDocs, "id");
  const deleteForgeDoc = (id) => idbDelete("articles", memDocs, id);
  const saveSpacePlacements = (rec) => idbPut("placements", memPlacements, "spaceId", rec);
  const loadSpacePlacements = () => idbGetAll("placements", memPlacements, "spaceId");
  const deleteSpacePlacements = (spaceId) => idbDelete("placements", memPlacements, spaceId);
  const saveSheetVault = (docs, activeId = "") =>
    idbPut("sheets", memSheets, "id", {
      id: "vault",
      docs: Array.isArray(docs) ? docs : [],
      activeId: String(activeId || ""),
      savedAt: Date.now(),
    });
  const loadSheetVault = async () => {
    const rows = await idbGetAll("sheets", memSheets, "id");
    return rows.find((r) => r && r.id === "vault") || null;
  };

  async function wipeAllLocalVaults() {
    for (const url of blobUrlCache.values()) {
      try { URL.revokeObjectURL(url); } catch {}
    }
    blobUrlCache.clear();
    memCards.clear();
    memBlobs.clear();
    memTrail.clear();
    memSaved.clear();
    memDocs.clear();
    memPlacements.clear();
    memSheets.clear();
    try {
      const db = await openDB();
      if (db) {
        const stores = ["cards", "blobs", "trail", "saved", "articles", "placements", "sheets"].filter((s) =>
          db.objectStoreNames.contains(s)
        );
        if (stores.length) {
          await new Promise((resolve) => {
            try {
              const tx = db.transaction(stores, "readwrite");
              for (const s of stores) tx.objectStore(s).clear();
              tx.oncomplete = () => resolve();
              tx.onerror = () => resolve();
              tx.onabort = () => resolve();
            } catch {
              resolve();
            }
          });
        }
        try { db.close(); } catch {}
      }
    } catch {}
    dbPromise = null;
    if (typeof indexedDB !== "undefined") {
      await new Promise((resolve) => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };
        setTimeout(finish, 900);
        try {
          const req = indexedDB.deleteDatabase(DB_NAME);
          req.onsuccess = finish;
          req.onerror = finish;
          req.onblocked = finish;
        } catch {
          finish();
        }
      });
    }
  }

  // ==================== CLIENT-SIDE EXIF / GPS / CAMERA METADATA STRIPPER (V126) ====================
  async function stripImageExifToBlob(blob, { maxDim = 3200, quality = 0.92 } = {}) {
    if (!blob || typeof document === "undefined") return blob;
    const rawType = String(blob.type || "").toLowerCase();
    if (!rawType.startsWith("image/") || rawType === "image/svg+xml" || rawType === "image/gif") {
      return blob;
    }
    let srcObj = null;
    let objUrl = null;
    try {
      let w = 0;
      let h = 0;
      if (typeof createImageBitmap === "function") {
        srcObj = await createImageBitmap(blob);
        w = srcObj.width || 0;
        h = srcObj.height || 0;
      } else {
        objUrl = URL.createObjectURL(blob);
        srcObj = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = objUrl;
        });
        w = srcObj.naturalWidth || srcObj.width || 0;
        h = srcObj.naturalHeight || srcObj.height || 0;
      }
      if (!w || !h) return blob;
      const scale = Math.max(w, h) > maxDim ? maxDim / Math.max(w, h) : 1;
      const cw = Math.max(1, Math.round(w * scale));
      const ch = Math.max(1, Math.round(h * scale));
      const cv = document.createElement("canvas");
      cv.width = cw;
      cv.height = ch;
      const ctx = cv.getContext("2d");
      if (!ctx) return blob;
      ctx.drawImage(srcObj, 0, 0, cw, ch);
      const outMime = rawType === "image/png" ? "image/png" : rawType === "image/webp" ? "image/webp" : "image/jpeg";
      const cleanBlob = await new Promise((resolve) => cv.toBlob((b) => resolve(b || null), outMime, quality));
      return cleanBlob || blob;
    } catch {
      return blob;
    } finally {
      if (srcObj && typeof srcObj.close === "function") {
        try { srcObj.close(); } catch {}
      }
      if (objUrl) {
        try { URL.revokeObjectURL(objUrl); } catch {}
      }
    }
  }

  async function stripImageExifToDataUrl(file, opts = {}) {
    const clean = await stripImageExifToBlob(file, opts);
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("read failed"));
      reader.readAsDataURL(clean);
    });
  }

  async function putBlob(cid, blob, meta = {}) {
    const rawType = String((blob && blob.type) || meta.type || "").toLowerCase();
    const safeBlob = rawType.startsWith("image/") ? await stripImageExifToBlob(blob) : blob;
    const rec = { cid, blob: safeBlob, type: (safeBlob && safeBlob.type) || meta.type || "application/octet-stream", name: meta.name || cid };
    memBlobs.set(cid, rec);
    if (blobUrlCache.has(cid)) {
      try { URL.revokeObjectURL(blobUrlCache.get(cid)); } catch {}
    }
    const url = URL.createObjectURL(safeBlob);
    blobUrlCache.set(cid, url);
    const db = await openDB();
    if (!db) return url;
    return new Promise((resolve) => {
      const tx = db.transaction("blobs", "readwrite");
      tx.objectStore("blobs").put(rec);
      tx.oncomplete = () => resolve(url);
      tx.onerror = () => resolve(url);
    });
  }

  async function getBlobRecord(cid) {
    if (memBlobs.has(cid)) return memBlobs.get(cid);
    const db = await openDB();
    if (!db) return null;
    return new Promise((resolve) => {
      const tx = db.transaction("blobs", "readonly");
      const req = tx.objectStore("blobs").get(cid);
      req.onsuccess = () => {
        if (req.result) memBlobs.set(cid, req.result);
        resolve(req.result || null);
      };
      req.onerror = () => resolve(null);
    });
  }

  async function getBlobUrl(cid) {
    if (!cid) return null;
    if (blobUrlCache.has(cid)) return blobUrlCache.get(cid);
    const rec = await getBlobRecord(cid);
    if (!rec || !rec.blob) return null;
    const url = URL.createObjectURL(rec.blob);
    blobUrlCache.set(cid, url);
    return url;
  }

  async function getBlobBuffer(cid) {
    if (!cid) return null;
    const rec = await getBlobRecord(cid);
    if (!rec || !rec.blob) return null;
    return await rec.blob.arrayBuffer();
  }

  // ==================== SAFE MINI-MARKDOWN + WIKIPEDIA CITATION [N] FORMATTER ====================
  function renderRichText(raw) {
    const lines = String(raw || "").split(/\r?\n/);
    const out = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const isQuote = trimmed.startsWith("> ");
      const content = isQuote ? trimmed.slice(2) : trimmed;
      const formatted = esc(content)
        .split(/(`[^`]+`)/g)
        .map((part) => {
          if (part.startsWith("`") && part.endsWith("`")) {
            return `<code class="ic">${part.slice(1, -1)}</code>`;
          }
          return part
            .replace(
              /\[([^\]\n]{2,100})\]\((https?:\/\/[^\s)<>"]+)\)/g,
              '<button type="button" class="rp-inapp-link" data-distill-open-url="$2" data-distill-open-lbl="$1" title="Direkt in Feed öffnen ($2)">$1</button>'
            )
            .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
            .replace(/\*([^*]+)\*/g, "<em>$1</em>")
            .replace(/\[(\d+)\]/g, '<sup class="fn-sup"><a href="#forge-ref-$1" data-jump-ref="$1">[$1]</a></sup>');
        })
        .join("");
      if (isQuote) out.push(`<blockquote class="rq">${formatted}</blockquote>`);
      else out.push(`<p class="rp">${formatted}</p>`);
    }
    return out.join("");
  }

  function exportForgeMarkdown(doc) {
    const lines = [];
    lines.push(`# ${doc.title || "Unbenanntes Dokument"}`);
    if (doc.subtitle) lines.push("", `> ${doc.subtitle}`);
    if (doc.tags && doc.tags.length) lines.push("", doc.tags.map((t) => `#${t}`).join(" "));
    if (Array.isArray(doc.bricks) && doc.bricks.length) {
      for (const b of doc.bricks) {
        if (b.type === "text") {
          if (b.heading) lines.push("", `## ${b.heading}`);
          if (b.text) lines.push("", b.text.trim());
        } else if (b.type === "gallery") {
          lines.push("", `### Bild-Reihe (${(b.items || []).length} Bilder · ${b.layout || "strip"})`);
          (b.items || []).forEach((im, i) => lines.push(`- Bild ${i + 1}: ${im.caption || "Ohne Titel"}`));
        } else if (b.type === "audio") {
          lines.push("", `> Audio: **${b.label || "Track"}** (${fmtTime(b.startSec)}–${fmtTime(b.endSec)})${b.originAuthor ? ` — ${b.originAuthor}` : ""}`);
        } else if (b.type === "quote") {
          lines.push("", `> ${b.text || ""}`, `> — ${b.originAuthor || "Quelle"}${b.originCid ? ` (\`${b.originCid}\`)` : ""}`);
        } else if (b.type === "steps") {
          if (b.heading) lines.push("", `## ${b.heading}`);
          (b.steps || []).forEach((st, i) => lines.push(`${i + 1}. ${st}`));
          if (b.tools && b.tools.length) lines.push("", `Tools: ${b.tools.join(" · ")}`);
        } else if (b.type === "code") {
          lines.push("", "```" + (b.lang || ""), b.code || "", "```");
        }
      }
    } else {
      for (const sec of doc.sections || []) {
        if (sec.heading) lines.push("", `## ${sec.heading}`);
        if (sec.body) lines.push("", sec.body.trim());
      }
    }
    if (doc.citations && doc.citations.length) {
      lines.push("", "## Quellen & Credits", "");
      doc.citations.forEach((c, idx) => {
        const ref = `${idx + 1}. **${c.author || "Quelle"}** — *${c.title}* (\`${c.cid}\`)`;
        const extra = [c.note, c.url].filter(Boolean).join(" · ");
        lines.push(extra ? `${ref} — ${extra}` : ref);
      });
    }
    return lines.join("\n") + "\n";
  }

  async function blobCidToDataUrl(cid) {
    if (!cid) return null;
    try {
      const url = await getBlobUrl(cid);
      if (!url) return null;
      const resp = await fetch(url);
      const blob = await resp.blob();
      return await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  }

  function exportForgeHtml5(doc, blobDataUrls = {}) {
    const title = doc.title || "Unbenanntes Dokument";
    const st = doc.style || {};
    const bg = st.bg || "#f7f5f0";
    const surface = st.surface || "#ffffff";
    const text = st.text || "#1c2421";
    const accent = st.accent || "#368470";
    const radius = Number.isFinite(Number(st.radius)) ? Math.max(0, Math.min(28, Number(st.radius))) : 10;
    const borderKind = st.border || "solid";
    const fontKind = st.font || "sans";
    const pattern = st.pattern || "none";
    const bgImg = st.bgImageUrl || (st.bgImageBlobCid && blobDataUrls[st.bgImageBlobCid]) || "";
    const bgFit = st.bgImageFit || "cover";
    const bgDim = Number.isFinite(Number(st.bgImageDim)) ? Math.max(0, Math.min(0.85, Number(st.bgImageDim))) : 0.25;
    const stamp = (st.stamp || "").trim();
    const stampAngle = Number.isFinite(Number(st.stampAngle)) ? Number(st.stampAngle) : -6;
    const customCss = String(st.customCss || "").replace(/<\/style/gi, "");

    const fontStack =
      fontKind === "serif"
        ? "Georgia, 'Iowan Old Style', 'Times New Roman', serif"
        : fontKind === "mono"
        ? "ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace"
        : fontKind === "poster"
        ? "Impact, 'Arial Black', system-ui, sans-serif"
        : "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

    const borderCss =
      borderKind === "none"
        ? "none"
        : borderKind === "dashed"
        ? `1.5px dashed color-mix(in srgb, ${accent} 55%, ${text})`
        : borderKind === "double"
        ? `3px double color-mix(in srgb, ${accent} 55%, ${text})`
        : `1px solid color-mix(in srgb, ${text} 16%, transparent)`;

    const patternCss =
      pattern === "grid"
        ? `background-image: linear-gradient(to right, color-mix(in srgb, ${text} 7%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in srgb, ${text} 7%, transparent) 1px, transparent 1px); background-size: 24px 24px;`
        : pattern === "halftone"
        ? `background-image: radial-gradient(color-mix(in srgb, ${text} 12%, transparent) 1px, transparent 1px); background-size: 12px 12px;`
        : pattern === "stripes"
        ? `background-image: repeating-linear-gradient(-45deg, transparent, transparent 10px, color-mix(in srgb, ${accent} 7%, transparent) 10px, color-mix(in srgb, ${accent} 7%, transparent) 20px);`
        : pattern === "crt"
        ? `background-image: repeating-linear-gradient(0deg, transparent, transparent 2px, color-mix(in srgb, ${text} 6%, transparent) 2px, color-mix(in srgb, ${text} 6%, transparent) 4px);`
        : pattern === "grain"
        ? `background-image: radial-gradient(color-mix(in srgb, ${text} 6%, transparent) 0.7px, transparent 0.7px); background-size: 7px 7px;`
        : "";

    const bgImageCss = bgImg
      ? `background-image: linear-gradient(rgba(0,0,0,${bgDim}), rgba(0,0,0,${bgDim})), url("${bgImg.replace(/"/g, "%22")}"); background-size: ${bgFit === "repeat" ? "260px auto" : bgFit === "contain" ? "contain" : "cover"}; background-repeat: ${bgFit === "repeat" ? "repeat" : "no-repeat"}; background-position: center; background-attachment: fixed;`
      : "";

    const resolveVisual = (b) => {
      const url = b.imageUrl || (b.blobCid && blobDataUrls[b.blobCid]) || "";
      if (url) return `<img src="${esc(url)}" alt="${esc(b.caption || b.originTitle || title)}" loading="lazy" />`;
      return renderBuiltInScene(b.svgScene || "canvas");
    };

    const bricksHtml = (doc.bricks || [])
      .map((b) => {
        const wCls = b.width === "half" ? "brick is-half" : "brick";
        const rot = Number(b.rotate || 0);
        const rotStyle = rot ? ` style="transform:rotate(${rot}deg)"` : "";

        if (b.type === "text") {
          const head = b.heading ? `<h2>${esc(b.heading)}</h2>` : "";
          const body = b.text ? `<div class="prose">${renderRichText(b.text)}</div>` : "";
          if (!head && !body) return "";
          return `<section class="${wCls}"${rotStyle}>${head}${body}</section>`;
        }
        if (b.type === "gallery") {
          const items = (b.items || [])
            .map(
              (im) => `<figure class="gal-item">${resolveVisual(im)}${im.caption ? `<figcaption>${esc(im.caption)}</figcaption>` : ""}</figure>`
            )
            .join("");
          return `<section class="${wCls} gal-${esc(b.layout || "strip")}"${rotStyle}>${items}</section>`;
        }
        if (b.type === "linked-photo" || b.type === "image") {
          const srcMeta = b.originAuthor || b.originCid
            ? `<div class="cite-meta">${esc(b.originAuthor || "")}${b.originCid ? ` · <code>${esc(b.originCid)}</code>` : ""}</div>`
            : "";
          return `<figure class="${wCls} media-fig"${rotStyle}>${resolveVisual(b)}${
            b.caption || srcMeta ? `<figcaption>${b.caption ? `<span>${esc(b.caption)}</span>` : ""}${srcMeta}</figcaption>` : ""
          }</figure>`;
        }
        if (b.type === "quote" || b.type === "word-link") {
          const cidAttr = b.originCid ? ` data-origin-cid="${esc(b.originCid)}"` : "";
          const quoteTxt = b.displayAs === "word" ? (b.linkLabel || b.originPassage || b.text || "") : (b.text || b.originPassage || "");
          return `<blockquote class="${wCls} quote-brick"${cidAttr}${rotStyle}><p>${esc(quoteTxt)}</p><footer>— ${esc(
            b.originAuthor || "Quelle"
          )}${b.originTitle ? `, <em>${esc(b.originTitle)}</em>` : ""}${b.originCid ? ` · <code>${esc(b.originCid)}</code>` : ""}</footer></blockquote>`;
        }
        if (b.type === "audio") {
          const dur = Math.max(1, Number(b.durationSec || 60));
          const sSec = Math.max(0, Number(b.startSec || 0));
          const eSec = Math.min(dur, Math.max(sSec + 1, Number(b.endSec || dur)));
          const peaks = b.peaks || syntheticPeaks((doc.id || "") + (b.label || "audio"), 40);
          const barsSvg = peaks
            .map((p, i) => {
              const tPos = (i / Math.max(1, peaks.length - 1)) * dur;
              const inSlice = tPos >= sSec && tPos <= eSec;
              const bh = Math.max(4, Math.round(Number(p || 0.3) * 34));
              return `<rect x="${i * 6}" y="${38 - bh}" width="4" height="${bh}" rx="1.5" fill="${inSlice ? accent : "currentColor"}" opacity="${inSlice ? "0.92" : "0.24"}" />`;
            })
            .join("");
          return `<figure class="${wCls} audio-brick"${rotStyle}>
            <div class="audio-head"><strong>${esc(b.label || "Audio-Spur")}</strong><span class="mono">${fmtTime(sSec)} – ${fmtTime(eSec)} / ${fmtTime(dur)}</span></div>
            <svg viewBox="0 0 ${peaks.length * 6} 40" class="audio-wf" role="img" aria-label="Waveform">${barsSvg}</svg>
            ${b.originAuthor ? `<figcaption>${esc(b.originAuthor)}${b.originCid ? ` · <code>${esc(b.originCid)}</code>` : ""}</figcaption>` : ""}
          </figure>`;
        }
        if (b.type === "steps") {
          const head = b.heading ? `<h2>${esc(b.heading)}</h2>` : "";
          const lis = (b.steps || []).map((stTxt) => `<li>${esc(stTxt)}</li>`).join("");
          const tools = (b.tools || []).length
            ? `<div class="tools-row">${b.tools.map((tl) => `<span class="tool-chip">${esc(tl)}</span>`).join("")}</div>`
            : "";
          return `<section class="${wCls} steps-brick"${rotStyle}>${head}<ol>${lis}</ol>${tools}</section>`;
        }
        if (b.type === "code") {
          return `<section class="${wCls} code-brick"${rotStyle}><pre><code>${esc(b.code || "")}</code></pre></section>`;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n      ");

    const tagsHtml = (doc.tags || []).length
      ? `<div class="tags">${doc.tags.map((tg) => `<span class="tag">#${esc(tg)}</span>`).join("")}</div>`
      : "";

    const forkHtml = doc.forkedFrom
      ? `<div class="fork-line">Fork / Remix von <strong>${esc(doc.forkedFrom.author || "")}</strong> — <em>${esc(doc.forkedFrom.title || "")}</em> <code>${esc(doc.forkedFrom.cid || "")}</code></div>`
      : "";

    const citesHtml = (doc.citations || []).length
      ? `<footer class="bib">
        <h2>Quellen &amp; Provenienz (${doc.citations.length})</h2>
        <ol>${doc.citations
          .map((c) => {
            const safeUrl = c.url && /^https?:\/\//i.test(c.url) ? ` · <a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(c.url)}</a>` : "";
            return `<li><strong>${esc(c.author || "Quelle")}</strong> — <em>${esc(c.title || "")}</em>${c.note ? ` · ${esc(c.note)}` : ""}${safeUrl}${
              c.cid ? ` <code class="cid">${esc(c.cid)}</code>` : ""
            }</li>`;
          })
          .join("")}</ol>
      </footer>`
      : "";

    const dateIso = new Date(doc.updatedAt || Date.now()).toISOString().slice(0, 10);

    return `<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="generator" content="Feed Forge — Vanilla HTML5 Static Export (Zero Framework, Zero Tracking)" />
  <title>${esc(title)}</title>
  <style>
    :root {
      --bg: ${bg};
      --surface: ${surface};
      --text: ${text};
      --accent: ${accent};
      --radius: ${radius}px;
      --font: ${fontStack};
      --mono: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
    }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      background-color: var(--bg);
      color: var(--text);
      font-family: var(--font);
      line-height: 1.65;
      padding: clamp(16px, 4vw, 48px) 16px 64px;
      ${patternCss}
      ${bgImageCss}
    }
    .page-controls {
      max-width: 820px;
      margin: 0 auto 14px;
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      font-family: var(--mono);
      font-size: 11.5px;
    }
    .calm-toggle {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 999px;
      background: color-mix(in srgb, var(--surface) 88%, transparent);
      border: 1px solid color-mix(in srgb, var(--text) 18%, transparent);
      color: var(--text);
      cursor: pointer;
      user-select: none;
    }
    article.sheet {
      position: relative;
      max-width: 820px;
      margin: 0 auto;
      background: var(--surface);
      border: ${borderCss};
      border-radius: var(--radius);
      padding: clamp(22px, 4vw, 44px);
      box-shadow: 0 18px 48px rgba(15, 22, 20, 0.10);
    }
    header.doc-head {
      border-bottom: 1px solid color-mix(in srgb, var(--text) 14%, transparent);
      padding-bottom: 18px;
      margin-bottom: 24px;
    }
    .doc-kicker {
      font-family: var(--mono);
      font-size: 11px;
      opacity: 0.68;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      margin-bottom: 8px;
    }
    h1 {
      margin: 0 0 8px;
      font-size: clamp(24px, 4vw, 36px);
      line-height: 1.18;
      letter-spacing: -0.015em;
    }
    .subtitle {
      margin: 0 0 12px;
      font-size: 16px;
      opacity: 0.82;
    }
    .stamp {
      position: absolute;
      top: 22px;
      right: 24px;
      font-family: var(--mono);
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      padding: 4px 10px;
      border: 2px solid var(--accent);
      color: var(--accent);
      transform: rotate(${stampAngle}deg);
    }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
    .tag {
      font-family: var(--mono);
      font-size: 11.5px;
      padding: 2px 8px;
      border-radius: 999px;
      background: color-mix(in srgb, var(--accent) 12%, transparent);
      color: var(--accent);
    }
    .fork-line {
      margin-top: 10px;
      font-size: 12px;
      opacity: 0.8;
    }
    .bricks-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 20px;
      align-items: start;
    }
    .brick { grid-column: span 2; margin: 0; }
    .brick.is-half { grid-column: span 1; }
    @media (max-width: 680px) {
      .brick.is-half { grid-column: span 2; }
    }
    .brick h2 { margin: 0 0 8px; font-size: 20px; line-height: 1.3; }
    .prose p { margin: 0 0 12px; }
    .prose p:last-child { margin-bottom: 0; }
    .prose code, code { font-family: var(--mono); font-size: 0.88em; padding: 1px 5px; border-radius: 4px; background: color-mix(in srgb, var(--text) 8%, transparent); }
    blockquote.quote-brick {
      padding: 14px 18px;
      border-left: 3.5px solid var(--accent);
      background: color-mix(in srgb, var(--accent) 6%, transparent);
      border-radius: 0 var(--radius) var(--radius) 0;
    }
    blockquote.quote-brick p { margin: 0 0 8px; font-size: 15.5px; }
    blockquote.quote-brick footer { font-size: 12px; opacity: 0.76; }
    .media-fig img, .media-fig svg, .gal-item img, .gal-item svg {
      display: block;
      width: 100%;
      height: auto;
      border-radius: calc(var(--radius) * 0.7);
      border: 1px solid color-mix(in srgb, var(--text) 12%, transparent);
    }
    figcaption { font-size: 12.5px; opacity: 0.78; margin-top: 6px; }
    .cite-meta { font-family: var(--mono); font-size: 11px; margin-top: 2px; }
    .gal-strip, .gal-grid { display: grid; gap: 12px; }
    .gal-grid { grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); }
    .gal-strip { grid-auto-flow: column; grid-auto-columns: minmax(220px, 1fr); overflow-x: auto; padding-bottom: 4px; }
    .gal-item { margin: 0; }
    .audio-brick {
      padding: 14px 16px;
      border: 1px solid color-mix(in srgb, var(--text) 14%, transparent);
      border-radius: var(--radius);
    }
    .audio-head { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; margin-bottom: 8px; }
    .audio-wf { width: 100%; height: 42px; display: block; color: var(--text); }
    .steps-brick ol { padding-left: 20px; margin: 0; }
    .steps-brick li { margin-bottom: 6px; }
    .tools-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
    .tool-chip { font-family: var(--mono); font-size: 11px; padding: 2px 8px; border-radius: 4px; border: 1px solid color-mix(in srgb, var(--text) 20%, transparent); }
    .code-brick pre {
      margin: 0;
      padding: 14px 16px;
      overflow-x: auto;
      border-radius: var(--radius);
      background: color-mix(in srgb, var(--text) 6%, transparent);
      font-family: var(--mono);
      font-size: 13px;
      line-height: 1.5;
    }
    .code-brick pre code { background: none; padding: 0; }
    footer.bib {
      margin-top: 32px;
      padding-top: 18px;
      border-top: 1px solid color-mix(in srgb, var(--text) 16%, transparent);
      font-size: 13px;
    }
    footer.bib h2 { font-size: 14px; font-family: var(--mono); text-transform: uppercase; letter-spacing: 0.05em; opacity: 0.72; margin: 0 0 10px; }
    footer.bib ol { padding-left: 20px; margin: 0; }
    footer.bib li { margin-bottom: 6px; }
    footer.bib a { color: var(--accent); }
    .colophon {
      max-width: 820px;
      margin: 18px auto 0;
      text-align: center;
      font-family: var(--mono);
      font-size: 11px;
      opacity: 0.62;
    }
    /* Zero-JS Reader Calm Mode Override */
    body:has(#calm-mode:checked) {
      background: #f7f6f2 !important;
      background-image: none !important;
      color: #1c1b19 !important;
      font-family: Georgia, serif !important;
    }
    body:has(#calm-mode:checked) article.sheet {
      background: #ffffff !important;
      border: 1px solid #d8d5cd !important;
      border-radius: 4px !important;
      box-shadow: none !important;
    }
    body:has(#calm-mode:checked) .brick { transform: none !important; }
    body:has(#calm-mode:checked) .stamp { display: none; }
    @media print {
      .page-controls { display: none; }
      body { background: #fff !important; background-image: none !important; padding: 0; }
      article.sheet { box-shadow: none; border: none; max-width: 100%; padding: 0; }
    }
    ${customCss}
  </style>
</head>
<body>
  <div class="page-controls">
    <label class="calm-toggle"><input type="checkbox" id="calm-mode" /> Ruhe-Ansicht (0 JS)</label>
  </div>
  <article class="sheet">
    ${stamp ? `<div class="stamp">${esc(stamp)}</div>` : ""}
    <header class="doc-head">
      <div class="doc-kicker">Feed Forge · Statisches HTML5-Dokument · ${dateIso}</div>
      <h1>${esc(title)}</h1>
      ${doc.subtitle ? `<p class="subtitle">${esc(doc.subtitle)}</p>` : ""}
      ${tagsHtml}
      ${forkHtml}
    </header>
    <div class="bricks-grid">
      ${bricksHtml}
    </div>
    ${citesHtml}
  </article>
  <div class="colophon">Exportiert als eigenständiges Vanilla-HTML5 (0 Frameworks · 0 Tracker · 0 externe Fonts)</div>
</body>
</html>`;
  }

  // ==================== PROVENANCE PRIVACY GUARD ====================
  function _isEn() {
    return !!(typeof window !== "undefined" && window.FEED_I18N && window.FEED_I18N.isEn());
  }
  function visibilityLabel(vis, channel = "") {
    const ch = String(channel || "").trim();
    if (_isEn()) {
      if (vis === "public") return ch ? `Public · ${ch}` : "Public (with name)";
      if (vis === "anon") return ch ? `Anonymous · ${ch}` : "Anonymous (public)";
      if (vis === "e2ee" || vis === "friends") return ch ? `Friends · ${ch}` : "Friends (E2EE)";
      return "Private (only you)";
    }
    if (vis === "public") return ch ? `Öffentlich · ${ch}` : "Öffentlich (mit Name)";
    if (vis === "anon") return ch ? `Anonym · ${ch}` : "Anonym (öffentlich)";
    if (vis === "e2ee" || vis === "friends") return ch ? `Freunde · ${ch}` : "Freunde (E2EE)";
    return "Privat (nur du)";
  }

  function visibilityShort(vis, channel = "") {
    const ch = String(channel || "").trim();
    if (_isEn()) {
      if (vis === "public") return ch ? `Public · ${ch}` : "Public";
      if (vis === "anon") return ch ? `Anonymous · ${ch}` : "Anonymous";
      if (vis === "e2ee" || vis === "friends") return ch ? `Friends · ${ch}` : "Friends";
      return "Private";
    }
    if (vis === "public") return ch ? `Öffentlich · ${ch}` : "Öffentlich";
    if (vis === "anon") return ch ? `Anonym · ${ch}` : "Anonym";
    if (vis === "e2ee" || vis === "friends") return ch ? `Freunde · ${ch}` : "Freunde";
    return "Privat";
  }

  function checkPublicAllowed(provenance, allCards) {
    const blockedBy = [];
    for (const p of provenance || []) {
      const src = (allCards || []).find((c) => c.id === p.originBaseId);
      const srcVis = p.originVisibility || (src && src.visibility) || (src && src.pool === "freunde" ? "e2ee" : "public");
      if (srcVis === "e2ee" || srcVis === "friends" || srcVis === "local") {
        blockedBy.push(`${p.originAuthor || "Privat"} (${visibilityShort(srcVis)})`);
      }
    }
    return {
      allowed: blockedBy.length === 0,
      blockedBy: Array.from(new Set(blockedBy)),
    };
  }

  // ==================== LIVE INTERNET ARCHIVE (ARCHIVE.ORG) HARVESTER ====================
  const ARCHIVE_PRESETS = [
    {
      id: "synth-manuals",
      label: "Synthesizer & Audio-Handbücher (1970–1999)",
      query: "(synthesizer OR moog OR modular OR \"electronic music\")",
      mediatype: "texts",
      yearFrom: "1970",
      yearTo: "1999",
      cluster: "Synth & Handbücher",
    },
    {
      id: "cybernetics",
      label: "Kybernetik, Systemtheorie & Whole Earth",
      query: "(cybernetics OR \"systems theory\" OR \"whole earth catalog\")",
      mediatype: "texts",
      yearFrom: "1948",
      yearTo: "1995",
      cluster: "Kybernetik & Systeme",
    },
    {
      id: "architecture",
      label: "Architektur, Raum & Pattern Language",
      query: "(architecture AND (\"pattern language\" OR bauhaus OR \"urban space\"))",
      mediatype: "texts",
      yearFrom: "1950",
      yearTo: "2005",
      cluster: "Architektur & Raum",
    },
    {
      id: "byte-magazines",
      label: "Alte Computer- & DSP-Magazine (1975–2002)",
      query: "(\"byte magazine\" OR \"computer music journal\" OR \"digital signal processing\")",
      mediatype: "texts",
      yearFrom: "1975",
      yearTo: "2002",
      cluster: "Computer-Archiv",
    },
    {
      id: "tape-audio",
      label: "Historisches Tape- & Elektronik-Audio",
      query: "(\"electronic music\" OR \"tape music\" OR \"analog synthesizer\")",
      mediatype: "audio",
      yearFrom: "1960",
      yearTo: "2005",
      cluster: "Archiv-Audio",
    },
  ];

  function normalizeArchiveSubjects(rawSubj, mediatype) {
    const arr = Array.isArray(rawSubj) ? rawSubj : rawSubj ? String(rawSubj).split(/[;,]/) : [];
    const tags = new Set(["archiv", mediatype === "audio" ? "audio" : "buch"]);
    for (const s of arr) {
      const clean = String(s || "")
        .toLowerCase()
        .replace(/[^a-z0-9äöüß\s-]/g, "")
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .join("-");
      if (clean.length >= 3 && clean.length <= 22) tags.add(clean);
      if (tags.size >= 5) break;
    }
    return Array.from(tags);
  }

  async function harvestInternetArchive({ query, mediatype = "texts", yearFrom = "", yearTo = "", sort = "downloads desc", rows = 8, cluster = "Internet Archive", targetPool = "archive" }) {
    const qParts = [];
    const cleanQ = String(query || "").trim() || "cybernetics";
    qParts.push(`(${cleanQ})`);
    if (mediatype && mediatype !== "all") qParts.push(`mediatype:${mediatype}`);
    const yf = String(yearFrom || "").trim();
    const yt = String(yearTo || "").trim();
    if (yf || yt) qParts.push(`year:[${yf || "1900"} TO ${yt || "2026"}]`);

    const params = new URLSearchParams();
    params.set("q", qParts.join(" AND "));
    ["identifier", "title", "creator", "year", "subject", "description", "mediatype", "downloads"].forEach((f) =>
      params.append("fl[]", f)
    );
    if (sort) params.append("sort[]", sort);
    params.set("rows", String(Math.min(18, Math.max(3, Number(rows || 8)))));
    params.set("output", "json");

    const url = `https://archive.org/advancedsearch.php?${params.toString()}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Internet Archive HTTP ${res.status}`);
    const data = await res.json();
    const docs = (data && data.response && data.response.docs) || [];
    const totalFound = (data && data.response && data.response.numFound) || docs.length;

    const cards = docs
      .filter((d) => d && d.identifier && d.title)
      .map((d) => {
        const id = `ia-${d.identifier}`;
        const cid = makeCid(`archive.org:${d.identifier}`);
        const creatorRaw = Array.isArray(d.creator) ? d.creator[0] : d.creator;
        const author = stripHtml(creatorRaw || "Internet Archive").slice(0, 42) || "Internet Archive";
        const year = d.year ? String(d.year).slice(0, 4) : "Archiv";
        const mt = d.mediatype || mediatype || "texts";
        const rawDesc = Array.isArray(d.description) ? d.description.join(" ") : d.description || "";
        const desc = stripHtml(rawDesc).slice(0, 420) || `Direkt aus dem Internet Archive (${year}) geerntet — frei zugänglich und ohne Werbe-Wrapper.`;
        const rawCoverUrl = `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`;
        const coverUrl = (typeof location !== "undefined" && /^https?:/i.test(location.protocol))
          ? `/api/proxy/image?url=${encodeURIComponent(rawCoverUrl)}`
          : rawCoverUrl;
        const archiveUrl = `https://archive.org/details/${encodeURIComponent(d.identifier)}`;
        const tags = normalizeArchiveSubjects(d.subject, mt);
        const dl = d.downloads ? `${Number(d.downloads).toLocaleString("de-DE")} Abrufe` : "Freies Archiv";
        const initials = author
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0])
          .join("")
          .toUpperCase() || "IA";

        const blocks = [];
        if (mt === "audio") {
          blocks.push({
            type: "audio",
            label: `${stripHtml(d.title).slice(0, 38)} (${year})`,
            durationSec: 180,
            startSec: 12,
            endSec: 46,
            synthPreset: "tape",
            archiveIdentifier: d.identifier,
          });
        } else {
          blocks.push({
            type: "image",
            imageUrl: coverUrl,
            caption: `${year} · ${mt === "texts" ? "Buch / Text" : mt} · ${dl}`,
          });
        }
        blocks.push({ type: "text", text: desc });
        blocks.push({
          type: "quote",
          text: `Internet Archive ID: ${d.identifier} (${year}) · ${dl}`,
          cite: archiveUrl,
        });

        return {
          id,
          cid,
          pool: targetPool,
          cluster: cluster || (mt === "audio" ? "Archiv-Audio" : "Archiv-Bücher"),
          minutesAgo: 2,
          author,
          initials,
          meta: `${year} · archive.org`,
          source: mt === "audio" ? `Archiv · Audio (${year})` : `Archiv · Buch (${year})`,
          color: mt === "audio" ? "#3d6b7d" : "#4e5d8c",
          visibility: "public",
          isArchiveHarvest: true,
          archiveIdentifier: d.identifier,
          archiveUrl,
          coverUrl,
          format: mt === "audio" ? "audio" : "image",
          title: stripHtml(d.title).slice(0, 110),
          body: desc,
          artifact: `archive.org · ${year} · ${dl}`,
          blocks,
          tags,
          calmFriendly: true,
          depthFloors: {},
        };
      });

    return { cards, totalFound, query: qParts.join(" AND ") };
  }

  async function fetchArchiveDetails(identifier) {
    if (!identifier) return null;
    if (archiveMetaCache.has(identifier)) return archiveMetaCache.get(identifier);
    // Privacy-first: resolve Internet Archive metadata & proxied audio tracks strictly via our server (zero direct browser contact with archive.org!)
    const res = await fetch(`/api/adapters/archive-meta?id=${encodeURIComponent(identifier)}`);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !data.ok) return null;
    const out = {
      identifier,
      title: data.title || identifier,
      publisher: data.publisher || "",
      language: data.language || "",
      pages: data.pages || null,
      description: data.description || "",
      subjects: Array.isArray(data.subjects) ? data.subjects : [],
      audioTracks: Array.isArray(data.audioTracks) ? data.audioTracks : [],
      readableFiles: Array.isArray(data.readableFiles) ? data.readableFiles : [],
      readerUrl: `https://archive.org/details/${encodeURIComponent(identifier)}/mode/2up`,
    };
    archiveMetaCache.set(identifier, out);
    return out;
  }

  // ==================== FORMAT-AGNOSTIC MULTIMODAL SIGNAL EXTRACTOR (AUDIO DSP · VISION · TEXT) ====================
  const STOPWORDS = new Set([
    "der", "die", "das", "ein", "eine", "einer", "eines", "und", "oder", "aber", "mit", "von", "für", "auf", "aus",
    "bei", "nach", "über", "unter", "durch", "nicht", "auch", "noch", "nur", "schon", "sehr", "mehr", "wie", "was",
    "wer", "wir", "ihr", "sie", "ich", "man", "als", "zum", "zur", "dem", "den", "des", "ist", "sind", "war", "hat",
    "haben", "wird", "kann", "hier", "dort", "dann", "wenn", "weil", "dass", "diese", "dieser", "dieses", "vom", "im",
    "am", "an", "in", "zu", "um", "es", "so", "da", "ab", "ob", "bis", "vor", "the", "and", "for", "with", "from",
    "that", "this", "into", "over", "under", "about", "after", "before", "between", "through", "without", "your",
    "our", "their", "they", "them", "have", "has", "had", "was", "were", "are", "been", "being", "will", "would",
    "could", "should", "not", "but", "all", "any", "can", "out", "new", "one", "two", "how", "why", "who", "what",
    "when", "where", "which", "more", "most", "some", "such", "than", "then", "too", "very", "just", "its", "http",
    "https", "www", "com", "org", "net", "de", "html", "rss", "web", "feed", "vor",
  ]);

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function extractTextSignals(card) {
    const rawParts = [
      card?.title || "",
      card?.body || "",
      card?.cluster || "",
      card?.author || "",
      ...(Array.isArray(card?.tags) ? card.tags : []),
    ];
    const joined = rawParts.join(" ");
    const freq = new Map();
    const tokens = joined
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/[^a-z0-9äöüß+#-]+/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3 && w.length <= 28 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
    for (const w of tokens) {
      const clean = w.replace(/^#+/, "");
      if (clean.length < 3 || STOPWORDS.has(clean)) continue;
      freq.set(clean, (freq.get(clean) || 0) + 1);
    }
    for (const tg of Array.isArray(card?.tags) ? card.tags : []) {
      const clean = String(tg || "").toLowerCase().replace(/^#+/, "").trim();
      if (clean.length >= 2 && !STOPWORDS.has(clean)) {
        freq.set(clean, (freq.get(clean) || 0) + 2.5);
      }
    }
    const terms = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([w]) => w);
    const yearMatch = joined.match(/\b(18[89]\d|19\d\d|20[0-2]\d)\b/);
    return {
      terms,
      era: yearMatch ? Number(yearMatch[1]) : null,
    };
  }

  function analyzeAudioBuffer(decoded) {
    try {
      const ch = decoded.getChannelData(0);
      const sr = decoded.sampleRate || 44100;
      const len = Math.min(ch.length, Math.floor(sr * 45));
      if (len < 1024) {
        return { bpm: null, bpmConfidence: 0, warmth: 0.5, brightness: 0.5, energy: 0.4, dynamics: 0.4, durSec: Math.round(decoded.duration || 1) };
      }

      // 1-pole lowpass (420 Hz) + 1-pole highpass (2200 Hz) + ZCR for real spectral warmth vs brightness
      const lpA = 1 - Math.exp((-2 * Math.PI * 420) / sr);
      const hpA = Math.exp((-2 * Math.PI * 2200) / sr);
      let lp = 0;
      let hp = 0;
      let prevX = 0;
      let lowSq = 0;
      let hiSq = 0;
      let zc = 0;

      const stride = Math.max(1, Math.floor(len / 90000));
      let sampleCount = 0;
      for (let i = 0; i < len; i += stride) {
        const x = ch[i];
        lp += lpA * (x - lp);
        hp = hpA * (hp + x - prevX);
        if ((x >= 0 && prevX < 0) || (x < 0 && prevX >= 0)) zc += 1;
        prevX = x;
        lowSq += lp * lp;
        hiSq += hp * hp;
        sampleCount += 1;
      }
      const lowRms = Math.sqrt(lowSq / Math.max(1, sampleCount));
      const hiRms = Math.sqrt(hiSq / Math.max(1, sampleCount));
      const zcr = zc / Math.max(1, sampleCount);
      const brightness = clamp01((hiRms / Math.max(1e-6, lowRms + hiRms)) * 1.15 + clamp01(zcr / 0.22) * 0.22);
      const warmth = clamp01(1 - brightness);

      // Short-time energy envelope + onset flux autocorrelation for BPM
      const hop = 1024;
      const numFrames = Math.floor(len / hop);
      const rmsArr = new Float32Array(numFrames);
      const flux = new Float32Array(numFrames);
      let rmsSum = 0;
      for (let f = 0; f < numFrames; f++) {
        let sq = 0;
        const start = f * hop;
        for (let k = 0; k < hop; k += 4) {
          const v = ch[start + k];
          sq += v * v;
        }
        const r = Math.sqrt(sq / (hop / 4));
        rmsArr[f] = r;
        rmsSum += r;
        flux[f] = f > 0 ? Math.max(0, r - rmsArr[f - 1]) : 0;
      }
      const sortedRms = Array.from(rmsArr).sort((a, b) => a - b);
      const p20 = sortedRms[Math.floor(sortedRms.length * 0.2)] || 0;
      const p90 = sortedRms[Math.floor(sortedRms.length * 0.9)] || 0.01;
      const meanRms = rmsSum / Math.max(1, numFrames);
      const energy = clamp01(meanRms * 3.6);
      const dynamics = clamp01((p90 - p20) / Math.max(0.015, p90));

      // BPM estimation (66..172 BPM)
      const hopSec = hop / sr;
      const minLag = Math.max(4, Math.floor(60 / (172 * hopSec)));
      const maxLag = Math.min(Math.floor(numFrames / 2), Math.ceil(60 / (66 * hopSec)));
      let bestLag = -1;
      let bestScore = 0;
      let zeroLag = 0;
      for (let i = 0; i < numFrames; i++) zeroLag += flux[i] * flux[i];

      if (zeroLag > 1e-6 && maxLag > minLag + 2) {
        for (let lag = minLag; lag <= maxLag; lag++) {
          let corr = 0;
          const lim = numFrames - lag;
          for (let i = 0; i < lim; i++) corr += flux[i] * flux[i + lag];
          const norm = corr / zeroLag;
          const candBpm = 60 / (lag * hopSec);
          // Mild perceptual prior around 88..136 BPM to avoid octave ambiguity
          const prior = 1 - Math.min(0.28, Math.abs(Math.log2(candBpm / 110)) * 0.35);
          const weighted = norm * prior;
          if (weighted > bestScore) {
            bestScore = weighted;
            bestLag = lag;
          }
        }
      }
      const bpmConfidence = Math.round(clamp01(bestScore * 2.4) * 100) / 100;
      let bpm = bestLag > 0 && bpmConfidence >= 0.14 ? Math.round(60 / (bestLag * hopSec)) : null;
      if (bpm && bpm < 68) bpm *= 2;
      if (bpm && bpm > 176) bpm = Math.round(bpm / 2);

      return {
        bpm,
        bpmConfidence,
        warmth: Math.round(warmth * 100) / 100,
        brightness: Math.round(brightness * 100) / 100,
        energy: Math.round(energy * 100) / 100,
        dynamics: Math.round(dynamics * 100) / 100,
        durSec: Math.max(1, Math.round(decoded.duration || 1)),
      };
    } catch {
      return null;
    }
  }

  const visualSignalCache = new Map();
  function analyzeImageVisual(imgUrl) {
    const u = String(imgUrl || "").trim();
    if (!u) return Promise.resolve(null);
    if (visualSignalCache.has(u)) return Promise.resolve(visualSignalCache.get(u));
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      const done = (val) => {
        if (val) visualSignalCache.set(u, val);
        resolve(val);
      };
      const timer = setTimeout(() => done(null), 4500);
      img.onload = () => {
        clearTimeout(timer);
        try {
          const sz = 24;
          const cvs = document.createElement("canvas");
          cvs.width = sz;
          cvs.height = sz;
          const ctx = cvs.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, sz, sz);
          const data = ctx.getImageData(0, 0, sz, sz).data;
          const n = sz * sz;
          let rAcc = 0, gAcc = 0, bAcc = 0, lumaAcc = 0, satAcc = 0;
          const lumas = new Float32Array(n);
          for (let i = 0; i < n; i++) {
            const r = data[i * 4] / 255;
            const g = data[i * 4 + 1] / 255;
            const b = data[i * 4 + 2] / 255;
            rAcc += r; gAcc += g; bAcc += b;
            const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            lumas[i] = l;
            lumaAcc += l;
            const mx = Math.max(r, g, b);
            const mn = Math.min(r, g, b);
            satAcc += mx > 0.001 ? (mx - mn) / mx : 0;
          }
          const luma = lumaAcc / n;
          let varAcc = 0;
          for (let i = 0; i < n; i++) {
            const d = lumas[i] - luma;
            varAcc += d * d;
          }
          const contrast = clamp01(Math.sqrt(varAcc / n) * 3.1);
          const meanR = rAcc / n;
          const meanG = gAcc / n;
          const meanB = bAcc / n;
          const warmth = Math.max(-1, Math.min(1, (meanR - meanB) * 1.45));
          const toHex = (c) => Math.round(clamp01(c) * 255).toString(16).padStart(2, "0");
          done({
            luma: Math.round(luma * 100) / 100,
            warmth: Math.round(warmth * 100) / 100,
            saturation: Math.round((satAcc / n) * 100) / 100,
            contrast: Math.round(contrast * 100) / 100,
            hex: `#${toHex(meanR)}${toHex(meanG)}${toHex(meanB)}`,
          });
        } catch {
          done(null);
        }
      };
      img.onerror = () => {
        clearTimeout(timer);
        done(null);
      };
      img.src = u;
    });
  }

  function formatSignalSummary(sig) {
    if (!sig) return "";
    const parts = [];
    if (sig.audio) {
      const a = sig.audio;
      if (a.bpm) parts.push(`${a.bpm} BPM`);
      if (typeof a.warmth === "number") parts.push(a.warmth >= 0.6 ? "warm" : a.warmth <= 0.38 ? "hell" : "ausgewogen");
      if (typeof a.energy === "number") parts.push(a.energy >= 0.62 ? "treibend" : a.energy <= 0.32 ? "ruhig" : "mittel");
    }
    if (sig.visual) {
      const v = sig.visual;
      parts.push(v.luma <= 0.36 ? "dunkel" : v.luma >= 0.68 ? "hell" : "gedämpft");
      if (Math.abs(v.warmth || 0) >= 0.14) parts.push(v.warmth > 0 ? "warme Palette" : "kühle Palette");
    }
    if (sig.text && sig.text.era) parts.push(String(sig.text.era));
    return parts.slice(0, 4).join(" · ");
  }

  function buildSeedSignalProfile(seedCards, recipeTags = {}, negDelta = null) {
    const termsW = new Map();
    const addTerm = (k, w) => {
      const clean = String(k || "").toLowerCase().replace(/^#+/, "").trim();
      if (!clean || clean.length < 2 || STOPWORDS.has(clean)) return;
      termsW.set(clean, (termsW.get(clean) || 0) + w);
    };

    for (const [k, v] of Object.entries(recipeTags || {})) {
      const n = Number(v || 0);
      if (Math.abs(n) >= 0.15) addTerm(k, n * 1.45);
    }

    let audW = 0, bpmSin = 0, bpmAcc = 0, bpmW = 0, aWarm = 0, aEnergy = 0;
    let visW = 0, vLuma = 0, vWarm = 0, vSat = 0, vCon = 0;
    let eraAcc = 0, eraW = 0;

    for (const item of seedCards || []) {
      const c = item?.card || item;
      const w = Number(item?.weight || 1.0);
      if (!c) continue;
      const ts = c.signals?.text || extractTextSignals(c);
      for (const tg of c.tags || []) addTerm(tg, 1.15 * w);
      for (let i = 0; i < Math.min(6, (ts.terms || []).length); i++) {
        addTerm(ts.terms[i], (0.65 - i * 0.07) * w);
      }
      if (ts.era) {
        eraAcc += ts.era * w;
        eraW += w;
      }
      const a = c.signals?.audio || (Array.isArray(c.blocks) && c.blocks.find((b) => b.type === "audio")?.audioSignals) || null;
      if (a) {
        if (a.bpm) {
          bpmAcc += a.bpm * w;
          bpmW += w;
          bpmSin += 1;
        }
        if (typeof a.warmth === "number") aWarm += a.warmth * w;
        if (typeof a.energy === "number") aEnergy += a.energy * w;
        audW += w;
      }
      const v = c.signals?.visual || null;
      if (v) {
        vLuma += (v.luma ?? 0.5) * w;
        vWarm += (v.warmth ?? 0) * w;
        vSat += (v.saturation ?? 0.3) * w;
        vCon += (v.contrast ?? 0.4) * w;
        visW += w;
      }
    }

    // Apply negative Skip ("Weg") learning deltas cleanly!
    const negTerms = {};
    if (negDelta && negDelta.terms) {
      for (const [k, v] of Object.entries(negDelta.terms)) {
        const val = Number(v || 0);
        if (val > 0) {
          negTerms[k] = val;
          if (termsW.has(k)) termsW.set(k, termsW.get(k) - val * 0.9);
        }
      }
    }

    const visual = visW > 0
      ? {
          luma: Math.round((vLuma / visW) * 100) / 100,
          warmth: Math.round((vWarm / visW) * 100) / 100,
          saturation: Math.round((vSat / visW) * 100) / 100,
          contrast: Math.round((vCon / visW) * 100) / 100,
        }
      : null;

    const audio = audW > 0
      ? {
          bpm: bpmW > 0 ? Math.round(bpmAcc / bpmW) : null,
          warmth: Math.round((aWarm / audW) * 100) / 100,
          energy: Math.round((aEnergy / audW) * 100) / 100,
        }
      : null;

    // Cross-modal descriptors (never override explicit user tags, only enrich when helpful)
    const crossDescriptors = [];
    if (audio) {
      if (audio.bpm && audio.bpm <= 96 && audio.warmth >= 0.56) crossDescriptors.push("downtempo", "dub", "ambient");
      else if (audio.bpm && audio.bpm >= 122 && audio.energy >= 0.58) crossDescriptors.push("electronic", "groove");
      else if (audio.warmth >= 0.65) crossDescriptors.push("analog", "warm");
      else if (audio.energy <= 0.34) crossDescriptors.push("ambient", "minimal");
    }
    if (visual) {
      if (visual.luma <= 0.36) crossDescriptors.push("nocturnal", "dark");
      else if (visual.luma >= 0.72) crossDescriptors.push("minimal", "airy");
      if (visual.warmth >= 0.16) crossDescriptors.push("warm", "analog");
      else if (visual.warmth <= -0.14) crossDescriptors.push("cool", "atmospheric");
    }

    const posTerms = Array.from(termsW.entries())
      .filter(([, w]) => w > 0.18)
      .sort((a, b) => b[1] - a[1]);

    return {
      terms: Object.fromEntries(posTerms.slice(0, 20)),
      topTerms: posTerms.slice(0, 6).map(([k]) => k),
      negTerms,
      audio,
      visual,
      era: eraW > 0 ? Math.round(eraAcc / eraW) : null,
      crossDescriptors: Array.from(new Set(crossDescriptors)).filter((d) => !negTerms[d]).slice(0, 4),
      seedCount: (seedCards || []).length,
    };
  }

  function scoreCandidateAgainstSeed(card, seedProfile) {
    if (!card || !seedProfile) return { bonus: 0, reasons: [] };
    const ts = card.signals?.text || extractTextSignals(card);
    const reasons = [];
    let bonus = 0;

    // 1. Semantic terms overlap + negative skip repulsion
    const cardTermSet = new Set([
      ...(ts.terms || []),
      ...(card.tags || []).map((t) => String(t).toLowerCase().replace(/^#+/, "")),
    ]);
    let posHits = [];
    let negPenalty = 0;
    for (const term of cardTermSet) {
      const pw = Number(seedProfile.terms?.[term] || 0);
      if (pw > 0.2) {
        bonus += Math.min(0.65, pw * 0.24);
        if (posHits.length < 2) posHits.push(`#${term}`);
      }
      const nw = Number(seedProfile.negTerms?.[term] || 0);
      if (nw > 0) negPenalty += Math.min(0.9, nw * 0.55);
    }
    if (posHits.length) reasons.push(posHits.join(" "));
    bonus -= negPenalty;

    // 2. Audio-to-Audio matching (BPM incl. half/double-time + warmth + energy)
    const cAud = card.signals?.audio || (Array.isArray(card.blocks) && card.blocks.find((b) => b.type === "audio")?.audioSignals) || null;
    if (cAud && seedProfile.audio) {
      const sAud = seedProfile.audio;
      if (cAud.bpm && sAud.bpm) {
        const d1 = Math.abs(cAud.bpm - sAud.bpm);
        const d2 = Math.abs(cAud.bpm * 2 - sAud.bpm);
        const d3 = Math.abs(cAud.bpm / 2 - sAud.bpm);
        const bestDiff = Math.min(d1, d2, d3);
        const bpmSim = clamp01(1 - bestDiff / 28);
        bonus += (bpmSim - 0.35) * 1.15;
        if (bpmSim >= 0.72) reasons.push(`${cAud.bpm} BPM ≈ Seed (${sAud.bpm})`);
      }
      if (typeof cAud.warmth === "number" && typeof sAud.warmth === "number") {
        const wSim = clamp01(1 - Math.abs(cAud.warmth - sAud.warmth) * 1.8);
        bonus += (wSim - 0.4) * 0.75;
        if (wSim >= 0.75) reasons.push(cAud.warmth >= 0.58 ? "warmes Spektrum" : "klare Höhen");
      }
      if (typeof cAud.energy === "number" && typeof sAud.energy === "number") {
        const eSim = clamp01(1 - Math.abs(cAud.energy - sAud.energy) * 1.7);
        bonus += (eSim - 0.4) * 0.55;
      }
    }

    // 3. Visual-to-Visual matching (Moodboard luminance, warmth, saturation, contrast)
    const cVis = card.signals?.visual || null;
    if (cVis && seedProfile.visual) {
      const sVis = seedProfile.visual;
      const dist =
        Math.abs((cVis.luma ?? 0.5) - (sVis.luma ?? 0.5)) * 1.3 +
        Math.abs((cVis.warmth ?? 0) - (sVis.warmth ?? 0)) * 0.7 +
        Math.abs((cVis.saturation ?? 0.3) - (sVis.saturation ?? 0.3)) * 0.6;
      const visSim = clamp01(1 - dist * 0.85);
      bonus += (visSim - 0.45) * 0.9;
      if (visSim >= 0.72) {
        reasons.push(cVis.luma <= 0.38 ? "dunkle Bildstimmung" : cVis.warmth >= 0.14 ? "warme Bildstimmung" : "passende Optik");
      }
    }

    // 4. Cross-modal bridge (e.g. dark moodboard images matching warm/nocturnal audio or era!)
    if (cAud && !seedProfile.audio && seedProfile.visual) {
      const targetWarmth = clamp01(0.5 + (0.45 - seedProfile.visual.luma) * 0.55 + seedProfile.visual.warmth * 0.25);
      const bridgeSim = clamp01(1 - Math.abs((cAud.warmth ?? 0.5) - targetWarmth) * 1.8);
      bonus += (bridgeSim - 0.4) * 0.55;
      if (bridgeSim >= 0.74) reasons.push("stimmige Klangfarbe zum Moodboard");
    }
    if (ts.era && seedProfile.era) {
      const eraDiff = Math.abs(ts.era - seedProfile.era);
      if (eraDiff <= 12) {
        bonus += 0.32;
        reasons.push(`Ära ${ts.era}`);
      }
    }

    return {
      bonus: Math.round(bonus * 100) / 100,
      reasons: reasons.slice(0, 3),
    };
  }

  function buildAdapterQueryFromSeed(seedProfile, extraTags = []) {
    const picked = [];
    const seen = new Set();
    const push = (w) => {
      const k = String(w || "").toLowerCase().replace(/^#+/, "").trim();
      if (!k || k.length < 2 || STOPWORDS.has(k) || seen.has(k) || seedProfile?.negTerms?.[k]) return;
      seen.add(k);
      picked.push(k);
    };
    for (const t of extraTags || []) push(t);
    for (const t of seedProfile?.topTerms || []) {
      if (picked.length >= 3) break;
      push(t);
    }
    if (picked.length < 3) {
      for (const d of seedProfile?.crossDescriptors || []) {
        if (picked.length >= 3) break;
        push(d);
      }
    }
    return {
      query: picked.slice(0, 3).join(" "),
      tags: picked.slice(0, 5),
      signals: {
        audio: seedProfile?.audio || null,
        visual: seedProfile?.visual || null,
        era: seedProfile?.era || null,
      },
    };
  }

  // ==================== DETERMINISTIC WAVEFORM PEAKS + REAL FILE DECODER ====================
  function syntheticPeaks(seed, count = 44) {
    let h = 2166136261;
    const str = String(seed || "wave");
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619) >>> 0;
    const peaks = [];
    for (let i = 0; i < count; i++) {
      h = Math.imul(h ^ (i + 17), 1664525) + 1013904223;
      const n = ((h >>> 0) % 1000) / 1000;
      const env = 0.25 + 0.75 * Math.sin(((i + 1) / (count + 1)) * Math.PI);
      peaks.push(Math.round((0.18 + n * 0.78 * env) * 100) / 100);
    }
    return peaks;
  }

  async function decodeAudioFileMeta(file) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return { durationSec: 30, peaks: syntheticPeaks(file.name, 44), audioSignals: null };
    const ctx = new AudioCtx();
    try {
      const buf = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(buf);
      const ch = decoded.getChannelData(0);
      const count = 44;
      const step = Math.max(1, Math.floor(ch.length / count));
      const peaks = [];
      let maxP = 0.01;
      for (let i = 0; i < count; i++) {
        let sum = 0;
        const start = i * step;
        const end = Math.min(ch.length, start + step);
        for (let j = start; j < end; j += Math.max(1, Math.floor((end - start) / 48))) {
          sum += Math.abs(ch[j]);
        }
        const avg = sum / Math.max(1, Math.min(48, end - start));
        peaks.push(avg);
        if (avg > maxP) maxP = avg;
      }
      const audioSignals = analyzeAudioBuffer(decoded);
      return {
        durationSec: Math.max(1, Math.round(decoded.duration)),
        peaks: peaks.map((v) => Math.max(0.14, Math.round((v / maxP) * 100) / 100)),
        audioSignals,
      };
    } catch {
      return { durationSec: 45, peaks: syntheticPeaks(file.name, 44), audioSignals: null };
    } finally {
      try { await ctx.close(); } catch {}
    }
  }

  function renderWaveformBars(peaks, durationSec, startSec, endSec, playRatio = -1) {
    const dur = Math.max(1, Number(durationSec || 60));
    const sR = Math.max(0, Math.min(1, Number(startSec || 0) / dur));
    const eR = Math.max(sR + 0.02, Math.min(1, Number(endSec || dur) / dur));
    return (peaks || syntheticPeaks("default", 36))
      .map((p, idx, arr) => {
        const pos = idx / arr.length;
        const inSlice = pos >= sR && pos <= eR;
        const isPlayed = playRatio >= 0 && pos <= playRatio;
        const isHead = playRatio >= 0 && Math.abs(pos - playRatio) < 1.2 / arr.length;
        const h = Math.max(18, Math.round(p * 100));
        return `<span class="wf-bar ${inSlice ? "in-slice" : ""}${isPlayed ? " is-played" : ""}${isHead ? " is-head" : ""}" style="height:${h}%"></span>`;
      })
      .join("");
  }

  // ==================== PLAYABLE WEB-AUDIO + DIRECT STREAM ENGINE (v68: ANTI-ZOMBIE, SCRUB, PAUSE, LOOP, PROGRESS, MEDIA SESSION) ====================
  let activeAudio = null;
  let audioLoopEnabled = false;
  let playGeneration = 0; // Monotonic token — guarantees stale async fetches/retries can NEVER spawn zombie audio!
  const liveAudioElements = new Set();
  const liveAudioContexts = new Set();
  let audioVolume = 1.0;
  let audioMuted = false;
  let audioPlaybackRate = 1.0;

  function applyAudioMixToActive() {
    if (!activeAudio) return;
    if (typeof activeAudio.applyMix === "function") {
      try { activeAudio.applyMix(audioVolume, audioMuted, audioPlaybackRate); } catch {}
    }
    emitAudioProgress();
  }

  function setAudioVolume(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return audioVolume;
    audioVolume = Math.max(0, Math.min(1, n));
    if (audioVolume > 0 && audioMuted) audioMuted = false;
    applyAudioMixToActive();
    return audioVolume;
  }

  function getAudioVolume() {
    return audioVolume;
  }

  function setAudioMuted(flag) {
    audioMuted = !!flag;
    applyAudioMixToActive();
    return audioMuted;
  }

  function getAudioMuted() {
    return audioMuted;
  }

  function setAudioPlaybackRate(rate) {
    const n = Number(rate);
    if (!Number.isFinite(n)) return audioPlaybackRate;
    audioPlaybackRate = Math.max(0.5, Math.min(2.5, n));
    applyAudioMixToActive();
    return audioPlaybackRate;
  }

  function getAudioPlaybackRate() {
    return audioPlaybackRate;
  }

  function silenceAllTrackedAudio(includeDomMedia = false) {
    for (const el of Array.from(liveAudioElements)) {
      liveAudioElements.delete(el);
      try {
        el.pause();
        el.removeAttribute("src");
        el.load();
      } catch {}
    }
    for (const ctx of Array.from(liveAudioContexts)) {
      liveAudioContexts.delete(ctx);
      try {
        if (ctx.state !== "closed") ctx.close().catch(() => {});
      } catch {}
    }
    if (includeDomMedia && typeof document !== "undefined") {
      try {
        document.querySelectorAll("audio, video").forEach((m) => {
          try { m.pause(); } catch {}
        });
      } catch {}
    }
  }

  function emitAudioProgress() {
    if (!activeAudio) return;
    const st = getAudioState();
    window.dispatchEvent(new CustomEvent("feed-audio-progress", { detail: st }));
  }

  function updateMediaSession({ title = "", artist = "", artwork = "", onPrev = null, onNext = null, onSeekBy = null, onSeekTo = null } = {}) {
    try {
      if (!("mediaSession" in navigator)) return;
      if (typeof MediaMetadata !== "undefined") {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: String(title || "Feed Audio"),
          artist: String(artist || "Feed"),
          artwork: artwork ? [{ src: String(artwork), sizes: "512x512", type: "image/jpeg" }] : [],
        });
      }
      navigator.mediaSession.playbackState = activeAudio ? (activeAudio.isPaused() ? "paused" : "playing") : "none";
      const safeSet = (act, fn) => {
        try { navigator.mediaSession.setActionHandler(act, fn); } catch {}
      };
      safeSet("play", () => { if (activeAudio && activeAudio.isPaused()) togglePauseAudio(); });
      safeSet("pause", () => { if (activeAudio && !activeAudio.isPaused()) togglePauseAudio(); });
      safeSet("stop", () => { stopAudio(true, false, false); });
      safeSet("previoustrack", typeof onPrev === "function" ? onPrev : null);
      safeSet("nexttrack", typeof onNext === "function" ? onNext : null);
      safeSet("seekbackward", (d) => {
        const step = Number(d?.seekOffset || 10);
        if (typeof onSeekBy === "function") onSeekBy(-step);
        else seekAudioBy(-step);
      });
      safeSet("seekforward", (d) => {
        const step = Number(d?.seekOffset || 10);
        if (typeof onSeekBy === "function") onSeekBy(step);
        else seekAudioBy(step);
      });
      safeSet("seekto", (d) => {
        if (typeof d?.seekTime === "number") {
          if (typeof onSeekTo === "function") onSeekTo(d.seekTime);
          else seekAudio(d.seekTime);
        }
      });
    } catch {}
  }

  function stopAudio(notify = true, endedNaturally = false, switching = false) {
    // Always bump generation FIRST so any in-flight async fetch/retry immediately self-aborts!
    if (!switching) playGeneration += 1;
    const hadActive = !!activeAudio;
    const prevKey = activeAudio ? activeAudio.key : null;
    const prevCb = activeAudio ? activeAudio.onStateChange : null;
    const prevStop = activeAudio ? activeAudio.stop : null;
    const lastState = hadActive ? getAudioState() : null;
    activeAudio = null;
    try { if (prevStop) prevStop(); } catch {}
    silenceAllTrackedAudio(!switching);
    try {
      if ("mediaSession" in navigator && !switching) navigator.mediaSession.playbackState = "none";
    } catch {}
    if (typeof prevCb === "function") {
      try { prevCb({ playing: false, key: prevKey, endedNaturally: !!endedNaturally, switching: !!switching }); } catch {}
    }
    if (hadActive && notify) {
      window.dispatchEvent(
        new CustomEvent("feed-audio-state", {
          detail: { key: null, prevKey, endedNaturally: !!endedNaturally, switching: !!switching, lastState },
        })
      );
    }
  }

  function unwrapProxyAudioUrl(rawUrl) {
    const s = String(rawUrl || "").trim();
    if (!s.startsWith("/api/proxy/audio?")) return "";
    try {
      const u = new URL(s, window.location?.origin || "https://feed.aethelburg.network");
      const inner = String(u.searchParams.get("url") || "").trim();
      return /^https:\/\//i.test(inner) ? inner : "";
    } catch {
      return "";
    }
  }

  function buildBandcampRefreshUrl(blk) {
    const qs = new URLSearchParams({ adapter: "bandcamp" });
    if (blk && blk.sourceUrl) qs.set("url", String(blk.sourceUrl));
    if (blk && blk.bandcampBandId) qs.set("bandId", String(blk.bandcampBandId));
    if (blk && blk.bandcampTralbumId) qs.set("tralbumId", String(blk.bandcampTralbumId));
    if (blk && blk.bandcampTralbumType) qs.set("tralbumType", String(blk.bandcampTralbumType));
    return `/api/adapters/audio-refresh?${qs.toString()}`;
  }

  // 44-byte 1-sample silent PCM WAV for synchronous iOS Safari / Mobile Chrome audio gesture unlock before async stream refresh
  const SILENT_WAV_DATA_URI = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

  async function togglePlayAudio(key, block, onStateChange = null) {
    if (activeAudio && activeAudio.key === key && !(block && block.forceRestart)) {
      stopAudio(true, false, false);
      return false;
    }
    const myGen = ++playGeneration;
    stopAudio(true, false, true);

    const blk = block || {};
    const startSec = Math.max(0, Number(blk.startSec || 0));
    let rawDur = Number(blk.durationSec || 0);
    let hasKnownDur = rawDur > 0;
    let dur = hasKnownDur ? rawDur : 60;
    const rawEnd = Number(blk.endSec || 0);
    let endSec = hasKnownDur ? Math.min(dur, Math.max(startSec + 1, rawEnd > 0 ? rawEnd : dur)) : Number.POSITIVE_INFINITY;
    const resumeSecRaw = Number(blk.resumeSec);

    // 1. Direct Audio Stream URL (Bandcamp, Audius, Internet Archive, Radio, Podcast, local IndexedDB Blob!)
    let streamUrl = blk.audioUrl || null;
    // Create & gesture-unlock the Audio element SYNCHRONOUSLY inside the user tap so iOS Safari & Android Chrome
    // never reject play() with NotAllowedError after an async IndexedDB/refresh/archive-meta fetch!
    const preEl = new Audio();
    preEl.setAttribute("playsinline", "");
    preEl.setAttribute("webkit-playsinline", "");
    liveAudioElements.add(preEl);
    if (!streamUrl) {
      try {
        preEl.src = SILENT_WAV_DATA_URI;
        preEl.muted = true;
        const pUnlock = preEl.play();
        if (pUnlock && typeof pUnlock.then === "function") {
          pUnlock.then(() => { if (preEl.src === SILENT_WAV_DATA_URI) { try { preEl.pause(); } catch {} } }).catch(() => {});
        }
      } catch {}
    }

    if (!streamUrl && blk.blobCid) {
      streamUrl = await getBlobUrl(blk.blobCid);
      if (myGen !== playGeneration) { liveAudioElements.delete(preEl); return false; }
    }
    if (!streamUrl && blk.adapterId === "audius" && (blk.trackId || blk.sourceUrl)) {
      try {
        const qp = new URLSearchParams({ adapter: "audius" });
        if (blk.trackId) qp.set("id", String(blk.trackId));
        if (blk.sourceUrl) qp.set("url", String(blk.sourceUrl));
        const r = await fetch(`/api/adapters/audio-refresh?${qp.toString()}`);
        if (myGen !== playGeneration) { liveAudioElements.delete(preEl); return false; }
        const j = await r.json();
        if (myGen !== playGeneration) { liveAudioElements.delete(preEl); return false; }
        if (r.ok && j && j.ok && j.audioUrl) {
          streamUrl = j.audioUrl;
          blk.audioUrl = streamUrl;
          if (j.trackId) blk.trackId = String(j.trackId);
          const pickedDur = Number(j.durationSec || 0);
          if (pickedDur > 0) {
            blk.durationSec = pickedDur;
            rawDur = blk.durationSec;
            hasKnownDur = rawDur > 0;
            dur = hasKnownDur ? rawDur : 60;
            endSec = hasKnownDur ? Math.min(dur, Math.max(startSec + 1, rawEnd > 0 ? rawEnd : dur)) : Number.POSITIVE_INFINITY;
          }
        }
      } catch {}
      if (myGen !== playGeneration) { liveAudioElements.delete(preEl); return false; }
    }
    if (!streamUrl && blk.adapterId === "bandcamp" && (blk.sourceUrl || (blk.bandcampBandId && blk.bandcampTralbumId))) {
      try {
        const r = await fetch(buildBandcampRefreshUrl(blk));
        if (myGen !== playGeneration) { liveAudioElements.delete(preEl); return false; }
        const j = await r.json();
        if (myGen !== playGeneration) { liveAudioElements.delete(preEl); return false; }
        if (r.ok && j && j.ok && (j.audioUrl || j.directAudioUrl)) {
          // Privacy-first: ALWAYS store proxied audioUrl; NEVER silently flip bypassProxy without explicit user consent!
          let pickedTrack = null;
          if (Array.isArray(j.tracks) && j.tracks.length) {
            blk.albumTracks = j.tracks;
            if (Number.isInteger(blk.bandcampTrackIdx) && j.tracks[blk.bandcampTrackIdx]) {
              pickedTrack = j.tracks[blk.bandcampTrackIdx];
            } else if (blk.label) {
              const lowLbl = String(blk.label).trim().toLowerCase();
              pickedTrack = j.tracks.find((tr) => tr && String(tr.title || "").trim().toLowerCase() === lowLbl) || null;
            }
          }
          streamUrl = (pickedTrack && (pickedTrack.audioUrl || pickedTrack.directAudioUrl)) || j.audioUrl || j.directAudioUrl;
          blk.audioUrl = streamUrl;
          const pickedDur = Number((pickedTrack && pickedTrack.durationSec) || j.durationSec || 0);
          if (pickedDur > 0) {
            blk.durationSec = pickedDur;
            rawDur = blk.durationSec;
            hasKnownDur = rawDur > 0;
            dur = hasKnownDur ? rawDur : 60;
            endSec = hasKnownDur ? Math.min(dur, Math.max(startSec + 1, rawEnd > 0 ? rawEnd : dur)) : Number.POSITIVE_INFINITY;
          }
          if (pickedTrack && pickedTrack.title) blk.resolvedTrackLabel = String(pickedTrack.title);
          else if (j.label) blk.resolvedTrackLabel = String(j.label);
          if (Array.isArray(j.tags) && j.tags.length) blk.resolvedTags = j.tags.slice(0, 8);
        } else if (j && (j.streamDisabled || j.reason === "streaming_disabled")) {
          blk.audioRefreshReason = "streaming_disabled";
          blk.audioRefreshError = String(j.error || "");
        }
      } catch {}
      if (myGen !== playGeneration) { liveAudioElements.delete(preEl); return false; }
    }
    if (!streamUrl && blk.archiveIdentifier) {
      try {
        const meta = await fetchArchiveDetails(blk.archiveIdentifier);
        if (myGen !== playGeneration) { liveAudioElements.delete(preEl); return false; }
        if (meta && meta.audioTracks && meta.audioTracks.length) {
          streamUrl = meta.audioTracks[0].audioUrl;
          blk.audioUrl = streamUrl;
          blk.durationSec = meta.audioTracks[0].durationSec;
          rawDur = Number(blk.durationSec || 0);
          hasKnownDur = rawDur > 0;
          dur = hasKnownDur ? rawDur : 60;
          endSec = hasKnownDur ? Math.min(dur, Math.max(startSec + 1, rawEnd > 0 ? rawEnd : dur)) : Number.POSITIVE_INFINITY;
        }
      } catch {}
      if (myGen !== playGeneration) { liveAudioElements.delete(preEl); return false; }
    }

    const initialSec =
      Number.isFinite(resumeSecRaw) && resumeSecRaw > startSec + 1 && (!Number.isFinite(endSec) || resumeSecRaw < endSec - 1.5)
        ? resumeSecRaw
        : startSec;

    if (myGen !== playGeneration) { liveAudioElements.delete(preEl); return false; }

    if (streamUrl) {
      const isExplicitDirect = blk.bypassProxy === true;
      const rawDirectFromProxy = unwrapProxyAudioUrl(streamUrl);
      const isLive = !!blk.isLiveStream || String(streamUrl).includes("live=1");
      let effectiveUrl = streamUrl;
      let usingProxy = Boolean(rawDirectFromProxy);
      // Hard Privacy-First Invariant: ANY external http(s) stream goes via /api/proxy/audio UNLESS user explicitly opted into Direct (IP visible)!
      if (!isExplicitDirect && /^https?:\/\//i.test(effectiveUrl) && !effectiveUrl.includes("/api/proxy/audio")) {
        effectiveUrl = `/api/proxy/audio?url=${encodeURIComponent(effectiveUrl)}${isLive ? "&live=1" : ""}`;
        usingProxy = true;
      } else if (isExplicitDirect && rawDirectFromProxy) {
        effectiveUrl = rawDirectFromProxy;
        usingProxy = false;
      }
      let rawDirectForOptIn = rawDirectFromProxy || (/^https?:\/\//i.test(streamUrl) ? streamUrl : "");
      const isHttpsMixedDirect = Boolean(
        typeof window !== "undefined" &&
        window.location &&
        window.location.protocol === "https:" &&
        /^http:\/\//i.test(rawDirectForOptIn || effectiveUrl || "")
      );
      if (!usingProxy && isHttpsMixedDirect) {
        liveAudioElements.delete(preEl);
        window.dispatchEvent(
          new CustomEvent("feed-audio-direct-failed", {
            detail: {
              key,
              directUrl: rawDirectForOptIn || effectiveUrl,
              provider: blk.audioProvider || blk.adapterId || "",
              errCode: 4,
              reason: "mixed-content",
            },
          })
        );
        return false;
      }
      let canBypassProxy = Boolean(rawDirectForOptIn) && !isHttpsMixedDirect;
      const el = preEl;
      if (effectiveUrl.startsWith("/") || effectiveUrl.startsWith("blob:")) el.crossOrigin = "anonymous";
      else el.removeAttribute("crossorigin");
      el.preload = isLive ? "none" : "metadata";
      el.volume = audioVolume;
      el.muted = audioMuted;
      el.src = effectiveUrl;
      if (!isLive) {
        try { el.playbackRate = audioPlaybackRate; } catch {}
      }
      let dynEnd = isLive ? Number.POSITIVE_INFINITY : endSec;
      let dynDur = isLive ? Number.POSITIVE_INFINITY : dur;
      let paused = false;
      let stopped = false;
      let retriedRefresh = false;
      let healingInFlight = false;

      const isStale = () => stopped || myGen !== playGeneration;

      const onLoadedMeta = () => {
        if (isStale()) return;
        if (!isLive && Number.isFinite(el.duration) && el.duration > 1) {
          dynDur = el.duration;
          const rounded = Math.round(el.duration);
          if (!blk.durationSec || blk.durationSec <= 0) blk.durationSec = rounded;
          if (!blk.endSec || blk.endSec <= 0 || !Number.isFinite(dynEnd) || Math.abs(blk.endSec - dur) < 1) {
            dynEnd = el.duration;
            if (!blk.endSec || blk.endSec <= 0) blk.endSec = rounded;
          }
        }
        if (!isLive && initialSec > 0 && initialSec < dynEnd - 0.5) {
          try { el.currentTime = initialSec; } catch {}
        }
        emitAudioProgress();
      };

      const emitAudioFailureEvent = () => {
        const errCode = Number((el && el.error && el.error.code) || 0);
        const prov = blk.audioProvider || blk.adapterId || "";
        if (usingProxy) {
          if ((canBypassProxy && rawDirectForOptIn) || blk.audioEmbedUrl) {
            window.dispatchEvent(
              new CustomEvent("feed-audio-proxy-failed", {
                detail: {
                  key,
                  directUrl: canBypassProxy ? rawDirectForOptIn : "",
                  embedUrl: blk.audioEmbedUrl || "",
                  provider: prov,
                  errCode,
                },
              })
            );
          } else {
            window.dispatchEvent(
              new CustomEvent("feed-audio-direct-failed", {
                detail: {
                  key,
                  directUrl: rawDirectForOptIn,
                  provider: prov,
                  errCode,
                  reason: isHttpsMixedDirect ? "proxy-http-unreachable" : "proxy-unreachable",
                },
              })
            );
          }
        } else {
          window.dispatchEvent(
            new CustomEvent("feed-audio-direct-failed", {
              detail: {
                key,
                directUrl: rawDirectForOptIn || effectiveUrl,
                provider: prov,
                errCode,
                reason: isHttpsMixedDirect ? "mixed-content" : errCode === 4 ? "unsupported-or-blocked" : "unreachable",
              },
            })
          );
        }
      };

      const trySelfHealAudio = async () => {
        if (isStale() || healingInFlight) return;
        if (retriedRefresh) {
          emitAudioFailureEvent();
          if (!isStale()) stopAudio(true, false);
          return;
        }
        retriedRefresh = true;
        healingInFlight = true;
        if (blk.adapterId === "audius" && (blk.trackId || blk.sourceUrl)) {
          try {
            const qp = new URLSearchParams({ adapter: "audius" });
            if (blk.trackId) qp.set("id", String(blk.trackId));
            if (blk.sourceUrl) qp.set("url", String(blk.sourceUrl));
            const r = await fetch(`/api/adapters/audio-refresh?${qp.toString()}`);
            if (isStale()) return;
            const j = await r.json();
            if (isStale()) return;
            if (r.ok && j && j.ok && j.audioUrl) {
              blk.audioUrl = j.audioUrl;
              el.src = j.audioUrl;
              if (!isLive && initialSec > 0) {
                try { el.currentTime = initialSec; } catch {}
              }
              healingInFlight = false;
              el.play().catch(() => { if (!isStale()) stopAudio(true, false); });
              return;
            }
          } catch {}
          if (isStale()) return;
        }
        if (blk.adapterId === "bandcamp" && (blk.sourceUrl || (blk.bandcampBandId && blk.bandcampTralbumId))) {
          try {
            const r = await fetch(buildBandcampRefreshUrl(blk));
            if (isStale()) return;
            const j = await r.json();
            if (isStale()) return;
            if (r.ok && j && j.ok && (j.audioUrl || j.directAudioUrl)) {
              // Match the exact track inside a multi-track Bandcamp album so refreshing Track N never resets to Track 1!
              let pickedTrack = null;
              if (Array.isArray(j.tracks) && j.tracks.length) {
                if (Number.isInteger(blk.bandcampTrackIdx) && j.tracks[blk.bandcampTrackIdx]) {
                  pickedTrack = j.tracks[blk.bandcampTrackIdx];
                } else if (blk.label) {
                  const lowLbl = String(blk.label).trim().toLowerCase();
                  pickedTrack = j.tracks.find((tr) => tr && String(tr.title || "").trim().toLowerCase() === lowLbl) || null;
                }
              }
              const freshDirect = String((pickedTrack && pickedTrack.directAudioUrl) || j.directAudioUrl || "");
              const freshProxy = String((pickedTrack && pickedTrack.audioUrl) || j.audioUrl || "");
              // Privacy-first: ONLY use directAudioUrl if user explicitly opted into bypassProxy === true!
              if (freshDirect && /^https?:\/\//i.test(freshDirect)) {
                rawDirectForOptIn = freshDirect;
                canBypassProxy = Boolean(rawDirectForOptIn) && !isHttpsMixedDirect;
              }
              const useDirect = Boolean(blk.bypassProxy === true && freshDirect);
              const nextSrc = useDirect ? freshDirect : (freshProxy || `/api/proxy/audio?url=${encodeURIComponent(freshDirect)}`);
              blk.audioUrl = freshProxy || nextSrc;
              usingProxy = !useDirect && nextSrc.startsWith("/api/proxy/audio?");
              if (activeAudio && activeAudio.key === key) {
                activeAudio.usingProxy = usingProxy;
                activeAudio.canBypassProxy = canBypassProxy;
                activeAudio.directUrl = rawDirectForOptIn || activeAudio.directUrl;
              }
              if (usingProxy) el.crossOrigin = "anonymous";
              else el.removeAttribute("crossorigin");
              el.src = nextSrc;
              if (!isLive && initialSec > 0) {
                try { el.currentTime = initialSec; } catch {}
              }
              healingInFlight = false;
              el.play().catch(() => {
                if (isStale()) return;
                if (usingProxy && (freshDirect || blk.audioEmbedUrl)) {
                  window.dispatchEvent(
                    new CustomEvent("feed-audio-proxy-failed", {
                      detail: {
                        key,
                        directUrl: freshDirect || rawDirectForOptIn,
                        embedUrl: blk.audioEmbedUrl || "",
                        provider: "bandcamp",
                      },
                    })
                  );
                } else {
                  emitAudioFailureEvent();
                }
                stopAudio(true, false);
              });
              return;
            } else if (j && (j.streamDisabled || j.reason === "streaming_disabled")) {
              blk.audioRefreshReason = "streaming_disabled";
              blk.audioRefreshError = String(j.error || "");
            }
          } catch {}
          if (isStale()) return;
        }
        healingInFlight = false;
        emitAudioFailureEvent();
        if (!isStale()) stopAudio(true, false);
      };

      const onTime = () => {
        if (isStale()) return;
        if (!isLive && Number.isFinite(dynEnd) && el.currentTime >= dynEnd) {
          if (audioLoopEnabled) {
            el.currentTime = startSec;
            el.play().catch(() => {});
          } else {
            stopAudio(true, true);
            return;
          }
        }
        emitAudioProgress();
      };
      const onEnded = () => {
        if (isStale()) return;
        if (!isLive && audioLoopEnabled) {
          el.currentTime = startSec;
          el.play().catch(() => {});
          emitAudioProgress();
        } else {
          stopAudio(true, true);
        }
      };
      const onErr = () => {
        if (!isStale()) trySelfHealAudio();
      };

      el.addEventListener("loadedmetadata", onLoadedMeta);
      el.addEventListener("timeupdate", onTime);
      el.addEventListener("ended", onEnded);
      el.addEventListener("error", onErr);
      if (!isLive && initialSec > 0) {
        try { el.currentTime = initialSec; } catch {}
      }
      el.play().catch((err) => {
        if (isStale()) return;
        if (err && err.name === "NotAllowedError") {
          paused = true;
          emitAudioProgress();
          return;
        }
        trySelfHealAudio();
      });

      const progTimer = setInterval(() => {
        if (isStale()) { clearInterval(progTimer); return; }
        if (activeAudio && activeAudio.key === key && !paused) emitAudioProgress();
      }, 260);

      activeAudio = {
        key,
        isSynth: false,
        isLive,
        usingProxy,
        canBypassProxy,
        directUrl: rawDirectFromProxy || (effectiveUrl.startsWith("https://") ? effectiveUrl : ""),
        onStateChange,
        isPaused: () => paused,
        applyMix(vol, muted, rate) {
          try {
            el.volume = Math.max(0, Math.min(1, vol));
            el.muted = !!muted;
            if (!isLive) el.playbackRate = Math.max(0.5, Math.min(2.5, rate));
          } catch {}
        },
        getTime: () => (isLive ? Math.max(0, Number(el.currentTime || 0)) : Math.max(startSec, Math.min(dynEnd, Number(el.currentTime || startSec)))),
        getBounds: () => ({ startSec, endSec: isLive ? 0 : dynEnd, duration: isLive ? 0 : dynDur }),
        getProgress: () => (isLive ? 1 : clamp01((Number(el.currentTime || startSec) - startSec) / Math.max(1, dynEnd - startSec))),
        seek(sec) {
          if (isStale() || isLive) return;
          const target = Math.max(startSec, Math.min(dynEnd - 0.1, Number(sec || 0)));
          try { el.currentTime = target; } catch {}
          emitAudioProgress();
        },
        togglePause() {
          if (isStale()) return false;
          if (paused) {
            paused = false;
            el.play().catch(() => {});
          } else {
            paused = true;
            el.pause();
          }
          try {
            if ("mediaSession" in navigator) navigator.mediaSession.playbackState = paused ? "paused" : "playing";
          } catch {}
          emitAudioProgress();
          return !paused;
        },
        stop() {
          stopped = true;
          clearInterval(progTimer);
          el.removeEventListener("loadedmetadata", onLoadedMeta);
          el.removeEventListener("timeupdate", onTime);
          el.removeEventListener("ended", onEnded);
          el.removeEventListener("error", onErr);
          liveAudioElements.delete(el);
          try {
            el.pause();
            el.removeAttribute("src");
            el.load();
          } catch {}
        },
      };
      if (typeof onStateChange === "function") {
        try { onStateChange({ playing: true, key }); } catch {}
      }
      window.dispatchEvent(new CustomEvent("feed-audio-state", { detail: { key, endedNaturally: false } }));
      emitAudioProgress();
      return true;
    }

    // 2. No playable stream available — never play synthetic placeholder tones!
    liveAudioElements.delete(preEl);
    try { preEl.pause(); preEl.removeAttribute("src"); } catch {}
    if (typeof onStateChange === "function") {
      try { onStateChange({ playing: false, key, unavailable: true }); } catch {}
    }
    window.dispatchEvent(
      new CustomEvent("feed-audio-unavailable", {
        detail: {
          key,
          reason: blk.audioRefreshReason || "",
          error: blk.audioRefreshError || "",
        },
      })
    );
    return false;
  }

  function togglePauseAudio() {
    if (!activeAudio || typeof activeAudio.togglePause !== "function") return false;
    return activeAudio.togglePause();
  }

  function seekAudio(sec) {
    if (!activeAudio || typeof activeAudio.seek !== "function") return false;
    activeAudio.seek(sec);
    return true;
  }

  function seekAudioRatio(ratio) {
    if (!activeAudio || typeof activeAudio.getBounds !== "function") return false;
    const b = activeAudio.getBounds();
    const target = b.startSec + clamp01(ratio) * Math.max(1, b.endSec - b.startSec);
    return seekAudio(target);
  }

  function seekAudioBy(deltaSec) {
    if (!activeAudio || typeof activeAudio.getTime !== "function") return false;
    return seekAudio(activeAudio.getTime() + Number(deltaSec || 0));
  }

  function setAudioLoop(flag) {
    audioLoopEnabled = !!flag;
    emitAudioProgress();
    return audioLoopEnabled;
  }

  function getAudioLoop() {
    return audioLoopEnabled;
  }

  function getAudioState() {
    if (!activeAudio) {
      return { playing: false, paused: false, key: null, currentTime: 0, duration: 0, startSec: 0, endSec: 0, progress: 0, loop: audioLoopEnabled, volume: audioVolume, muted: audioMuted, playbackRate: audioPlaybackRate, isSynth: false, isLive: false, usingProxy: false, canBypassProxy: false, directUrl: "" };
    }
    const b = activeAudio.getBounds ? activeAudio.getBounds() : { startSec: 0, endSec: 60, duration: 60 };
    return {
      playing: true,
      paused: activeAudio.isPaused ? activeAudio.isPaused() : false,
      key: activeAudio.key,
      currentTime: activeAudio.getTime ? activeAudio.getTime() : b.startSec,
      duration: b.duration,
      startSec: b.startSec,
      endSec: b.endSec,
      progress: activeAudio.getProgress ? activeAudio.getProgress() : 0,
      loop: audioLoopEnabled,
      volume: audioVolume,
      muted: audioMuted,
      playbackRate: audioPlaybackRate,
      isSynth: !!activeAudio.isSynth,
      isLive: !!activeAudio.isLive,
      usingProxy: !!activeAudio.usingProxy,
      canBypassProxy: !!activeAudio.canBypassProxy,
      directUrl: activeAudio.directUrl || "",
    };
  }

  // ==================== v73: PRE-PUBLISH COPYRIGHT GUARD (SHARED CARD + SHEET HELPER) ====================
  function detectCopyrightPublishRisk(target) {
    if (!target || typeof target !== "object") return { risky: false, reasons: [], items: [], query: "", hasLocalFile: false };
    const reasons = [];
    const items = [];
    let hasLocalFile = false;
    let hasLocalBlobMedia = false;

    const inspectBlock = (b) => {
      if (!b || typeof b !== "object") return;
      if (Array.isArray(b.columns)) { b.columns.forEach(inspectBlock); return; }
      if (Array.isArray(b.blocks)) { b.blocks.forEach(inspectBlock); return; }
      const aUrl = String(b.audioUrl || "");
      const vUrl = String(b.videoUrl || "");
      const isLocalPath = aUrl.includes("/api/local-media/stream") || vUrl.includes("/api/local-media/stream") || b.adapterId === "local_media" || !!b.isLocalMediaFile;
      if (isLocalPath) {
        hasLocalFile = true;
        items.push(String(b.label || b.audioLabel || b.title || target.title || "Lokale Datei").slice(0, 72));
      } else if ((b.type === "audio" || b.type === "video" || (b.type === "quote" && b.showAudio)) && b.blobCid) {
        hasLocalBlobMedia = true;
        items.push(String(b.label || b.audioLabel || b.title || target.title || "Lokales Audio/Video").slice(0, 72));
      }
    };

    if (target.isLocalMediaFile || target.adapterId === "local_media") {
      hasLocalFile = true;
      items.push(String(target.localFileName || `${target.author || ""} — ${target.title || ""}`).replace(/^ — /, "").slice(0, 72));
    }
    if (Array.isArray(target.blocks)) target.blocks.forEach(inspectBlock);
    if (target.layout && target.layout.root) {
      const walk = (n) => {
        if (!n) return;
        if (n.dir && n.a && n.b) { walk(n.a); walk(n.b); return; }
        inspectBlock({
          type: n.kind === "audio" ? "audio" : n.kind === "video" ? "video" : "text",
          audioUrl: n.audioUrl,
          videoUrl: n.videoUrl,
          blobCid: n.blobCid,
          adapterId: n.adapterId,
          label: n.audioLabel || n.originTitle || n.text,
        });
      };
      walk(target.layout.root);
    }

    if (hasLocalFile) reasons.push("local_media");
    if (hasLocalBlobMedia) reasons.push("local_blob_media");

    const rawAuth = String(target.author || "").replace(/^Du · .*$/i, "").trim();
    const rawTitle = String(target.title || "").trim();
    const qParts = [rawAuth, rawTitle].filter((s) => s && !/^(lokal|unbekannt|karte|blatt|entwurf|local)$/i.test(s));
    const query = qParts.join(" - ").replace(/\s+/g, " ").trim().slice(0, 100);
    return {
      risky: reasons.length > 0 && !target.copyrightRefOnly,
      hasLocalFile,
      hasLocalBlobMedia,
      reasons,
      items: Array.from(new Set(items)).slice(0, 4),
      query,
    };
  }

  function buildCopyrightSafeRefLinks(target) {
    const risk = detectCopyrightPublishRisk(target);
    const q = risk.query || String(target?.title || "").trim();
    const links = [];
    const existing = Array.isArray(target?.outgoingLinks) ? target.outgoingLinks : [];
    for (const l of existing) {
      if (l && /^https?:\/\//i.test(String(l.url || ""))) {
        links.push({ label: l.label || "Offizielle Quelle", url: l.url });
      }
    }
    if (q) {
      const enc = encodeURIComponent(q);
      if (!links.some((l) => l.url.includes("bandcamp.com"))) {
        links.push({ label: `Bandcamp · ${q.slice(0, 38)}`, url: `https://bandcamp.com/search?q=${enc}` });
      }
      if (!links.some((l) => l.url.includes("discogs.com"))) {
        links.push({ label: `Discogs · ${q.slice(0, 38)}`, url: `https://www.discogs.com/search/?q=${enc}` });
      }
    }
    return links.slice(0, 4);
  }

  // Unified slice playback helper used by Sheet clips, Reader sheets & BSP audio panes!
  function playAudioSlice(opts = {}, onStateChange = null) {
    const key = String(opts.key || `slice::${Date.now()}`);
    const hasRealSource = !!(opts.audioUrl || opts.sourceUrl || opts.blobCid || opts.archiveIdentifier);
    const fallbackDur = hasRealSource ? 0 : 30;
    return togglePlayAudio(
      key,
      {
        audioUrl: opts.audioUrl || null,
        sourceUrl: opts.sourceUrl || null,
        blobCid: opts.blobCid || null,
        archiveIdentifier: opts.archiveIdentifier || null,
        adapterId: opts.adapterId || null,
        trackId: opts.trackId || null,
        isLiveStream: !!opts.isLiveStream,
        startSec: Number(opts.startSec || 0),
        endSec: Number(opts.endSec || opts.durationSec || fallbackDur),
        durationSec: Number(opts.durationSec || opts.endSec || fallbackDur),
        resumeSec: opts.resumeSec,
        synthPreset: opts.synthPreset || "tape",
        previewMs: opts.previewMs,
      },
      onStateChange
    );
  }

  function isAudioPlaying(key) {
    return !!(activeAudio && (key ? activeAudio.key === key : true));
  }

  function getActiveAudioKey() {
    return activeAudio ? activeAudio.key : null;
  }

  function renderBuiltInScene(scene) {
    if (scene === "canal") {
      return `<svg viewBox="0 0 320 92" class="scene-svg" aria-hidden="true">
        <defs><linearGradient id="g-fog" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#c9d5cf"/><stop offset="58%" stop-color="#e5e2d8"/><stop offset="100%" stop-color="#8da199"/></linearGradient></defs>
        <rect width="320" height="92" fill="url(#g-fog)"/>
        <path d="M0 54 Q85 48 165 53 T320 50 L320 92 L0 92 Z" fill="#6f877f" opacity="0.52"/>
        <circle cx="242" cy="24" r="11" fill="#f7f0db" opacity="0.88"/>
        <line x1="0" y1="56" x2="320" y2="56" stroke="#36544b" stroke-opacity="0.28" stroke-width="1"/>
        <path d="M58 56 L66 36 L74 56 M108 56 L114 41 L120 56" stroke="#455d55" stroke-width="1.4" fill="none" opacity="0.55"/>
      </svg>`;
    }
    if (scene === "sketch") {
      return `<svg viewBox="0 0 240 150" class="scene-svg" aria-hidden="true"><rect width="240" height="150" fill="#f2ede2"/><path d="M24 120 Q80 28 140 80 T218 42" fill="none" stroke="#485651" stroke-width="2" stroke-dasharray="4 3"/><circle cx="120" cy="75" r="36" fill="none" stroke="#8e5ea2" stroke-width="2"/><line x1="20" y1="75" x2="220" y2="75" stroke="#c8c1b3" stroke-width="1"/></svg>`;
    }
    if (scene === "grid-typo") {
      return `<svg viewBox="0 0 240 150" class="scene-svg" aria-hidden="true"><rect width="240" height="150" fill="#ebe6da"/><g stroke="#b8b0a0" stroke-width="0.8"><line x1="40" y1="0" x2="40" y2="150"/><line x1="120" y1="0" x2="120" y2="150"/><line x1="200" y1="0" x2="200" y2="150"/><line x1="0" y1="50" x2="240" y2="50"/><line x1="0" y1="100" x2="240" y2="100"/></g><rect x="40" y="34" width="80" height="46" fill="#368470" opacity="0.82"/><rect x="128" y="58" width="72" height="42" fill="#c88b3a" opacity="0.78"/></svg>`;
    }
    if (scene === "riso-proof") {
      return `<svg viewBox="0 0 240 150" class="scene-svg" aria-hidden="true"><rect width="240" height="150" fill="#1d2322"/><circle cx="98" cy="76" r="42" fill="#c25982" opacity="0.78"/><circle cx="142" cy="76" r="42" fill="#49a48d" opacity="0.72"/><rect x="52" y="114" width="136" height="8" rx="4" fill="#e9eeec" opacity="0.65"/></svg>`;
    }
    if (scene === "final-cover") {
      return `<svg viewBox="0 0 240 150" class="scene-svg" aria-hidden="true"><rect width="240" height="150" fill="#171b1a"/><circle cx="120" cy="68" r="44" fill="none" stroke="#c88b3a" stroke-width="10" stroke-dasharray="90 25 60 15"/><circle cx="120" cy="68" r="24" fill="#368470" opacity="0.9"/><rect x="70" y="124" width="100" height="6" rx="3" fill="#e9eeec" opacity="0.82"/></svg>`;
    }
    return `<svg viewBox="0 0 320 92" class="scene-svg" aria-hidden="true">
      <rect width="320" height="92" fill="#e6e1d6"/>
      <circle cx="70" cy="46" r="21" fill="none" stroke="#8a7446" stroke-width="3"/>
      <line x1="70" y1="46" x2="82" y2="32" stroke="#8a7446" stroke-width="2.5" stroke-linecap="round"/>
      <circle cx="136" cy="46" r="21" fill="none" stroke="#8a7446" stroke-width="3"/>
      <line x1="136" y1="46" x2="122" y2="35" stroke="#8a7446" stroke-width="2.5" stroke-linecap="round"/>
      <rect x="184" y="22" width="110" height="48" rx="6" fill="#f4f1ea" stroke="#b8b0a0"/>
      <path d="M194 56 Q216 26 244 48 T284 36" fill="none" stroke="#3d6b7d" stroke-width="2"/>
    </svg>`;
  }

  window.FEED_ENGINE = {
    esc,
    fmtTime,
    stripHtml,
    makeCid,
    saveLocalCard,
    loadLocalCards,
    deleteLocalCard,
    TAB_ID,
    broadcastLocalTabEvent,
    onLocalTabEvent,
    saveTrailEntry,
    loadTrailEntries,
    saveGalleryItem,
    loadGalleryItems,
    deleteGalleryItem,
    saveForgeDoc,
    loadForgeDocs,
    deleteForgeDoc,
    saveSpacePlacements,
    loadSpacePlacements,
    deleteSpacePlacements,
    saveSheetVault,
    loadSheetVault,
    wipeAllLocalVaults,
    putBlob,
    stripImageExifToBlob,
    stripImageExifToDataUrl,
    getBlobUrl,
    getBlobBuffer,
    renderRichText,
    exportForgeMarkdown,
    exportForgeHtml5,
    blobCidToDataUrl,
    visibilityLabel,
    visibilityShort,
    checkPublicAllowed,
    detectCopyrightPublishRisk,
    buildCopyrightSafeRefLinks,
    ARCHIVE_PRESETS,
    harvestInternetArchive,
    fetchArchiveDetails,
    syntheticPeaks,
    decodeAudioFileMeta,
    analyzeAudioBuffer,
    analyzeImageVisual,
    extractTextSignals,
    formatSignalSummary,
    buildSeedSignalProfile,
    scoreCandidateAgainstSeed,
    buildAdapterQueryFromSeed,
    renderWaveformBars,
    togglePlayAudio,
    playAudioSlice,
    stopAudio,
    togglePauseAudio,
    seekAudio,
    seekAudioRatio,
    seekAudioBy,
    setAudioLoop,
    getAudioLoop,
    setAudioVolume,
    getAudioVolume,
    setAudioMuted,
    getAudioMuted,
    setAudioPlaybackRate,
    getAudioPlaybackRate,
    getAudioState,
    updateMediaSession,
    isAudioPlaying,
    getActiveAudioKey,
    renderBuiltInScene,
  };
})();
