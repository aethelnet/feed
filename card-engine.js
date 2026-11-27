/* Feed Card Engine — Local-First IndexedDB Vault (Cards, Media Blobs, Kieselstein Trail,
 * 0-Click Saved Gallery), Safe Rich Formatting, Playable Web-Audio/Stream Waveform Deck,
 * Provenance Privacy Guard & Live Internet Archive (archive.org) Harvester.
 */
(() => {
  "use strict";

  const DB_NAME = "feed_local_vault_v1";
  const DB_VERSION = 4;
  const memCards = new Map();
  const memBlobs = new Map();
  const memTrail = new Map();
  const memSaved = new Map();
  const memDocs = new Map();
  const memPlacements = new Map();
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

  const saveLocalCard = (card) => idbPut("cards", memCards, "id", card);
  const loadLocalCards = () => idbGetAll("cards", memCards, "id");
  const deleteLocalCard = (id) => idbDelete("cards", memCards, id);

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

  async function putBlob(cid, blob, meta = {}) {
    const rec = { cid, blob, type: blob.type || meta.type || "application/octet-stream", name: meta.name || cid };
    memBlobs.set(cid, rec);
    if (blobUrlCache.has(cid)) {
      try { URL.revokeObjectURL(blobUrlCache.get(cid)); } catch {}
    }
    const url = URL.createObjectURL(blob);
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
  function visibilityLabel(vis) {
    if (vis === "public") return "Öffentlich erlaubt";
    if (vis === "e2ee") return "Wohnzimmer (E2EE)";
    return "Lokal (Gerät)";
  }

  function visibilityShort(vis) {
    if (vis === "public") return "Öffentlich";
    if (vis === "e2ee") return "E2EE";
    return "Lokal";
  }

  function checkPublicAllowed(provenance, allCards) {
    const blockedBy = [];
    for (const p of provenance || []) {
      const src = (allCards || []).find((c) => c.id === p.originBaseId);
      const srcVis = p.originVisibility || (src && src.visibility) || (src && src.pool === "freunde" ? "e2ee" : "public");
      if (srcVis === "e2ee" || srcVis === "local") {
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
        const coverUrl = `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`;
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
    const res = await fetch(`https://archive.org/metadata/${encodeURIComponent(identifier)}`);
    if (!res.ok) return null;
    const data = await res.json();
    const meta = (data && data.metadata) || {};
    const files = Array.isArray(data && data.files) ? data.files : [];

    const audioTracks = files
      .filter((f) => f && f.name && /\.(mp3|ogg|flac)$/i.test(f.name) && !/64kb/i.test(f.name))
      .slice(0, 4)
      .map((f) => ({
        name: f.title || f.name.replace(/\.[^.]+$/, ""),
        fileName: f.name,
        durationSec: Math.max(10, Math.round(Number(f.length || 120))),
        audioUrl: `https://archive.org/download/${encodeURIComponent(identifier)}/${f.name.split("/").map(encodeURIComponent).join("/")}`,
      }));

    const readableFiles = files
      .filter((f) => f && f.name && /\.(pdf|epub|txt)$/i.test(f.name))
      .slice(0, 4)
      .map((f) => ({
        format: f.format || f.name.split(".").pop().toUpperCase(),
        fileName: f.name,
        url: `https://archive.org/download/${encodeURIComponent(identifier)}/${f.name.split("/").map(encodeURIComponent).join("/")}`,
      }));

    const out = {
      identifier,
      title: stripHtml(meta.title || identifier),
      publisher: stripHtml(meta.publisher || ""),
      language: Array.isArray(meta.language) ? meta.language.join(", ") : stripHtml(meta.language || ""),
      pages: meta.imagecount || meta.pages || null,
      description: stripHtml(Array.isArray(meta.description) ? meta.description.join(" ") : meta.description || ""),
      subjects: Array.isArray(meta.subject) ? meta.subject.slice(0, 8) : meta.subject ? [meta.subject] : [],
      audioTracks,
      readableFiles,
      readerUrl: `https://archive.org/details/${encodeURIComponent(identifier)}/mode/2up`,
    };
    archiveMetaCache.set(identifier, out);
    return out;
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
    if (!AudioCtx) return { durationSec: 30, peaks: syntheticPeaks(file.name, 44) };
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
      return {
        durationSec: Math.max(1, Math.round(decoded.duration)),
        peaks: peaks.map((v) => Math.max(0.14, Math.round((v / maxP) * 100) / 100)),
      };
    } catch {
      return { durationSec: 45, peaks: syntheticPeaks(file.name, 44) };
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
        const isHead = playRatio >= 0 && Math.abs(pos - playRatio) < 1.2 / arr.length;
        const h = Math.max(18, Math.round(p * 100));
        return `<span class="wf-bar ${inSlice ? "in-slice" : ""} ${isHead ? "is-head" : ""}" style="height:${h}%"></span>`;
      })
      .join("");
  }

  // ==================== PLAYABLE WEB-AUDIO + DIRECT STREAM ENGINE ====================
  let activeAudio = null;

  function stopAudio(notify = true) {
    if (!activeAudio) return;
    const prevKey = activeAudio.key;
    try { activeAudio.stop(); } catch {}
    activeAudio = null;
    if (notify) window.dispatchEvent(new CustomEvent("feed-audio-state", { detail: { key: null, prevKey } }));
  }

  async function togglePlayAudio(key, block) {
    if (activeAudio && activeAudio.key === key) {
      stopAudio(true);
      return false;
    }
    stopAudio(true);

    const startSec = Math.max(0, Number(block.startSec || 0));
    const dur = Math.max(1, Number(block.durationSec || 60));
    const endSec = Math.min(dur, Math.max(startSec + 1, Number(block.endSec || dur)));

    // 1. Direct Audio Stream URL (e.g. Internet Archive public audio track!) or local IndexedDB Blob!
    let streamUrl = block.audioUrl || null;
    if (!streamUrl && block.blobCid) streamUrl = await getBlobUrl(block.blobCid);
    if (!streamUrl && block.archiveIdentifier) {
      try {
        const meta = await fetchArchiveDetails(block.archiveIdentifier);
        if (meta && meta.audioTracks && meta.audioTracks.length) {
          streamUrl = meta.audioTracks[0].audioUrl;
          block.audioUrl = streamUrl;
          block.durationSec = meta.audioTracks[0].durationSec;
        }
      } catch {}
    }

    if (streamUrl) {
      const el = new Audio(streamUrl);
      el.crossOrigin = "anonymous";
      el.currentTime = startSec;
      const onTime = () => {
        if (el.currentTime >= endSec) stopAudio(true);
      };
      el.addEventListener("timeupdate", onTime);
      el.addEventListener("ended", () => stopAudio(true));
      el.play().catch(() => stopAudio(true));
      activeAudio = {
        key,
        stop() {
          el.removeEventListener("timeupdate", onTime);
          el.pause();
        },
      };
      window.dispatchEvent(new CustomEvent("feed-audio-state", { detail: { key } }));
      return true;
    }

    // 2. Built-in calm Web-Audio synthesizer preview for demo audio cards
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    const ctx = new AudioCtx();
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.001, ctx.currentTime);
    master.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.18);
    master.connect(ctx.destination);

    const preset = block.synthPreset || "chords";
    const freqs =
      preset === "zdf"
        ? [110, 220, 329.6]
        : preset === "tape"
        ? [174.6, 220, 261.6, 329.6]
        : [261.6, 329.6, 392.0, 493.9];

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(preset === "zdf" ? 320 : 920, ctx.currentTime);
    if (preset === "zdf") {
      filter.Q.setValueAtTime(7.5, ctx.currentTime);
      filter.frequency.exponentialRampToValueAtTime(2200, ctx.currentTime + 1.8);
      filter.frequency.exponentialRampToValueAtTime(360, ctx.currentTime + 3.6);
    }
    filter.connect(master);

    const oscs = freqs.map((f, i) => {
      const o = ctx.createOscillator();
      o.type = preset === "zdf" ? "sawtooth" : i % 2 === 0 ? "triangle" : "sine";
      o.frequency.setValueAtTime(f * (preset === "tape" ? 0.992 : 1), ctx.currentTime);
      o.connect(filter);
      o.start();
      return o;
    });

    const playMs = Math.min(4200, Math.max(1800, (endSec - startSec) * 140));
    const timer = setTimeout(() => stopAudio(true), playMs);

    activeAudio = {
      key,
      stop() {
        clearTimeout(timer);
        try {
          master.gain.cancelScheduledValues(ctx.currentTime);
          master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.05);
          setTimeout(() => {
            oscs.forEach((o) => { try { o.stop(); } catch {} });
            ctx.close().catch(() => {});
          }, 120);
        } catch {}
      },
    };
    window.dispatchEvent(new CustomEvent("feed-audio-state", { detail: { key } }));
    return true;
  }

  function isAudioPlaying(key) {
    return !!(activeAudio && activeAudio.key === key);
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
    putBlob,
    getBlobUrl,
    getBlobBuffer,
    renderRichText,
    exportForgeMarkdown,
    exportForgeHtml5,
    blobCidToDataUrl,
    visibilityLabel,
    visibilityShort,
    checkPublicAllowed,
    ARCHIVE_PRESETS,
    harvestInternetArchive,
    fetchArchiveDetails,
    syntheticPeaks,
    decodeAudioFileMeta,
    renderWaveformBars,
    togglePlayAudio,
    stopAudio,
    isAudioPlaying,
    renderBuiltInScene,
  };
})();
