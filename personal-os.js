// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/*
 * Sovereign Personal OS Companion (Feed × Cascade-PM × Daily)
 * - Strictly opt-in & browser-local (zero network traffic until user configures a local/Tailscale URL).
 * - Zero bytes ever touch a public Feed relay: browser connects directly to user's own Cascade-PM / Daily.
 * - Safe DOM construction (textContent only, no inline scripts/handlers, strict script-src 'self' CSP).
 */
(function () {
  "use strict";

  const STORAGE_KEY = "feed_personal_os_v1";
  const POLL_INTERVAL_MS = 5 * 60 * 1000;

  const DEFAULT_CFG = {
    cascadeUrl: "",
    dailyUrl: "",
    observerUrl: "",
    aethelnetIndexUrl: "",
    aethelnetIncludeCode: false,
    showCompass: true,
    calmOnRecovery: true,
    collapsed: false,
    calmOverride: null, // null = follow Daily, true = force calm, false = force off
  };

  let cfg = loadCfg();
  let lastCollapse = null;
  let lastPulse = null;
  let lastAethelStats = null;
  let pollTimer = null;
  let captureOpen = false;
  let captureMsg = "";
  const aethelSearchCache = new Map();
  const AETHEL_CACHE_TTL_MS = 60_000;
  const AETHEL_CACHE_MAX = 36;

  function loadCfg() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_CFG };
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_CFG, ...(parsed && typeof parsed === "object" ? parsed : {}) };
    } catch {
      return { ...DEFAULT_CFG };
    }
  }

  function saveCfg() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch {}
  }

  function sanitizeBaseUrl(raw) {
    const s = String(raw || "").trim().replace(/\/+$/, "");
    if (!s) return "";
    try {
      const u = new URL(s);
      if (u.protocol !== "http:" && u.protocol !== "https:") return "";
      return u.origin + (u.pathname && u.pathname !== "/" ? u.pathname.replace(/\/+$/, "") : "");
    } catch {
      return "";
    }
  }

  async function fetchJson(url, timeoutMs = 3500) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        method: "GET",
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function postJson(url, payload, timeoutMs = 4000) {
    return sendJson(url, "POST", payload, timeoutMs);
  }

  async function patchJson(url, payload, timeoutMs = 4000) {
    return sendJson(url, "PATCH", payload, timeoutMs);
  }

  async function sendJson(url, method, payload, timeoutMs = 4000) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        method,
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload || {}),
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function encodeBase64UrlUtf8(obj) {
    const json = JSON.stringify(obj);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function getObserverBaseUrl(overrideUrl = "") {
    return sanitizeBaseUrl(overrideUrl) || sanitizeBaseUrl(cfg.observerUrl) || "https://aethelburg.network";
  }

  function getAethelnetIndexUrl(overrideUrl = "") {
    return sanitizeBaseUrl(overrideUrl) || sanitizeBaseUrl(cfg.aethelnetIndexUrl);
  }

  function notifyPersonalOsUpdated() {
    try {
      window.dispatchEvent(
        new CustomEvent("feed:personal-os-updated", {
          detail: {
            hasCascade: Boolean(sanitizeBaseUrl(cfg.cascadeUrl)),
            hasDaily: Boolean(sanitizeBaseUrl(cfg.dailyUrl)),
            hasAethelnetIndex: Boolean(getAethelnetIndexUrl()),
            aethelnetIncludeCode: Boolean(cfg.aethelnetIncludeCode),
          },
        })
      );
    } catch {}
  }

  async function fetchAethelnetStats(overrideUrl = "") {
    const base = getAethelnetIndexUrl(overrideUrl);
    if (!base) {
      lastAethelStats = null;
      return null;
    }
    const data = await fetchJson(base + "/stats", 2500);
    if (data && data.ok) {
      lastAethelStats = data;
      return data;
    }
    return null;
  }

  function normalizeAethelnetHit(raw, retrievalMode = "") {
    if (!raw || typeof raw !== "object") return null;
    const file = String(raw.file || "").trim();
    const parts = file.split("/").filter(Boolean);
    const fileName = parts.length ? parts[parts.length - 1] : "";
    const repo = String(raw.repo || raw.domain || "Aethelnet").trim().slice(0, 64);
    const sym = String(raw.symbol || "").trim();
    const fallbackTitle = fileName.replace(/\.(md|txt|py|js|ts|rs|cpp|hpp)$/i, "").replace(/[_-]+/g, " ").trim();
    const title = (sym && sym !== "module" ? sym : fallbackTitle || repo).slice(0, 140);
    const snippet = String(raw.snippet || "").replace(/\r\n?/g, "\n").trim().slice(0, 1400);
    const wikilinks = Array.isArray(raw.wikilinks)
      ? raw.wikilinks.map((w) => String(w || "").trim()).filter(Boolean).slice(0, 8)
      : [];
    const startLine = Math.max(0, Number(raw.start_line || 0));
    const endLine = Math.max(startLine, Number(raw.end_line || startLine));
    const score = Number(raw.score || 0);
    const sem = Number(raw.semantic_similarity || 0);
    const bm25 = Number(raw.bm25_score || 0);
    const domain = String(raw.domain || "knowledge").trim().toLowerCase();
    return {
      id: `${repo}::${file}::${startLine}`,
      title,
      repo,
      file,
      fileName,
      startLine,
      endLine,
      domain,
      snippet,
      wikilinks,
      score: Number.isFinite(score) ? score : 0,
      semanticSimilarity: Number.isFinite(sem) ? sem : 0,
      bm25Score: Number.isFinite(bm25) ? bm25 : 0,
      retrievalMode: String(retrievalMode || ""),
    };
  }

  async function searchAethelnetMemory(query, { topK = 6, domain = null, signal = null, timeoutMs = 2600 } = {}) {
    const base = getAethelnetIndexUrl();
    const q = String(query || "").replace(/\s+/g, " ").trim();
    if (!base) return { ok: false, disabled: true, results: [], retrievalMode: "" };
    if (q.length < 2) return { ok: true, results: [], retrievalMode: "" };

    const effDomain = domain || (cfg.aethelnetIncludeCode ? "all" : "knowledge");
    const effTopK = Math.max(1, Math.min(20, Number(topK || 6)));
    const cacheKey = `${base}|${effDomain}|${effTopK}|${q.toLowerCase()}`;
    const cached = aethelSearchCache.get(cacheKey);
    if (cached && Date.now() - cached.at < AETHEL_CACHE_TTL_MS) {
      return cached.value;
    }

    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const onExtAbort = () => { if (ctrl) ctrl.abort(); };
    if (signal && ctrl) {
      if (signal.aborted) return { ok: false, aborted: true, results: [], retrievalMode: "" };
      signal.addEventListener("abort", onExtAbort, { once: true });
    }
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(base + "/search", {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: q,
          domain: effDomain,
          top_k: Math.min(24, effTopK + 4),
          semantic: true,
          ppr: true,
        }),
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      const rawList = Array.isArray(data && data.results) ? data.results : [];
      const mode = String((data && data.retrieval_mode) || "");
      // Deduplicate mirrored vaults (e.g. legacy LogSeq & Brain archives sharing identical title+snippet)
      const seen = new Set();
      const hits = [];
      for (const item of rawList) {
        const norm = normalizeAethelnetHit(item, mode);
        if (!norm) continue;
        const fp = `${norm.title.toLowerCase()}::${norm.snippet.replace(/\s+/g, " ").slice(0, 96).toLowerCase()}`;
        if (seen.has(fp)) continue;
        seen.add(fp);
        hits.push(norm);
        if (hits.length >= effTopK) break;
      }
      const out = {
        ok: true,
        results: hits,
        retrievalMode: mode,
        elapsedMs: Number((data && data.elapsed_ms) || 0),
        totalCandidates: Number((data && data.total_candidate_matches) || hits.length),
      };
      if (aethelSearchCache.size >= AETHEL_CACHE_MAX) {
        const firstKey = aethelSearchCache.keys().next().value;
        if (firstKey !== undefined) aethelSearchCache.delete(firstKey);
      }
      aethelSearchCache.set(cacheKey, { at: Date.now(), value: out });
      return out;
    } catch (err) {
      const aborted = Boolean((signal && signal.aborted) || (err && err.name === "AbortError"));
      return { ok: false, aborted, error: String((err && err.message) || err || "offline"), results: [], retrievalMode: "" };
    } finally {
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onExtAbort);
    }
  }

  function buildAethelnetHandoffPayload(card) {
    if (!card || typeof card !== "object") return null;
    const blocks = Array.isArray(card.blocks) ? card.blocks : [];
    const textSnippet = [card.body || "", ...blocks.filter((b) => b && b.type === "text").map((b) => b.text || "")]
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 420);
    const rawTags = Array.isArray(card.tags) ? card.tags : [];
    const tags = rawTags.map((t) => String(t || "").trim()).filter(Boolean).slice(0, 8);
    const sourceUrl = String(card.url || card.sourceUrl || card.link || "").trim().slice(0, 320);
    return {
      v: 1,
      from: "substrate-feed",
      title: String(card.title || card.headline || "Untitled Feed Card").trim().slice(0, 160),
      author: String(card.author || card.byline || "").trim().slice(0, 100),
      source: String(card.source || card.adapter || card.domain || "Substrate Feed").trim().slice(0, 80),
      adapter: String(card.adapter || "").trim().slice(0, 40),
      url: sourceUrl,
      summary: textSnippet,
      tags,
      publishedAt: String(card.publishedAt || card.date || "").trim().slice(0, 32),
      cardFormat: String(card.format || card.cardFormat || "").trim().slice(0, 32),
    };
  }

  function sendCardToObserver(card, opts = {}) {
    const payload = buildAethelnetHandoffPayload(card);
    if (!payload) return false;
    const base = getObserverBaseUrl(opts.observerUrl || "");
    const hash = "#ingest_card=" + encodeBase64UrlUtf8(payload);
    const targetUrl = `${base}/${hash}`;
    window.open(targetUrl, "_blank", "noopener,noreferrer");
    return true;
  }

  function resolveCascadeUrl(overrideUrl = "") {
    return sanitizeBaseUrl(overrideUrl) || sanitizeBaseUrl(cfg.cascadeUrl);
  }

  async function fetchCascadeTask(taskId, overrideUrl = "") {
    const cUrl = resolveCascadeUrl(overrideUrl);
    if (!cUrl || !taskId) return null;
    const data = await fetchJson(`${cUrl}/api/tasks/${encodeURIComponent(taskId)}`);
    return data && data.ok && data.task ? data.task : null;
  }

  async function refreshCascadeTask(taskId, overrideUrl = "") {
    const cUrl = resolveCascadeUrl(overrideUrl);
    const task = await fetchCascadeTask(taskId, cUrl);
    if (task && window.FEED_SHEET?.updateCascadeRef) {
      window.FEED_SHEET.updateCascadeRef(taskId, task, { cascadeUrl: cUrl });
    }
    return task;
  }

  async function patchCascadeTask(taskId, patch, overrideUrl = "") {
    const cUrl = resolveCascadeUrl(overrideUrl);
    if (!cUrl || !taskId) throw new Error("Cascade-URL fehlt");
    const res = await patchJson(`${cUrl}/api/tasks/${encodeURIComponent(taskId)}`, patch);
    const updated = res && res.state && Array.isArray(res.state.tasks)
      ? res.state.tasks.find((t) => t && t.id === taskId)
      : null;
    if (updated && window.FEED_SHEET?.updateCascadeRef) {
      window.FEED_SHEET.updateCascadeRef(taskId, updated, { cascadeUrl: cUrl });
    }
    refreshCompanion(false).catch(() => {});
    return res;
  }

  async function openCascadeTaskSheet(taskId, overrideUrl = "") {
    const tid = String(taskId || "").trim();
    if (!tid) return false;
    const cleanOverride = sanitizeBaseUrl(overrideUrl);
    if (cleanOverride && !cfg.cascadeUrl) {
      cfg.cascadeUrl = cleanOverride;
      saveCfg();
      const inpCascade = document.getElementById("pos-cascade-url");
      if (inpCascade && !inpCascade.value) inpCascade.value = cleanOverride;
      schedulePoll();
      refreshCompanion(false).catch(() => {});
    }
    const cUrl = resolveCascadeUrl(cleanOverride);
    let task = null;
    if (cUrl) {
      try {
        task = await fetchCascadeTask(tid, cUrl);
      } catch {}
    }
    if (!task) {
      // Offline fallback: open existing local/synced sheet or minimal placeholder
      const curTgt = lastCollapse && lastCollapse.attention_target && lastCollapse.attention_target.target;
      if (curTgt && curTgt.id === tid) {
        task = { id: tid, title: curTgt.title || tid, effort: curTgt.effort, deadline_label: curTgt.deadline_label, tags: curTgt.tags || [] };
      } else {
        task = { id: tid, title: tid };
      }
    }
    if (typeof window.FEED_OPEN_SHEET_MODE === "function") {
      window.FEED_OPEN_SHEET_MODE();
    }
    if (window.FEED_SHEET && typeof window.FEED_SHEET.openOrCreateCascadeSheet === "function") {
      window.FEED_SHEET.openOrCreateCascadeSheet(task, { cascadeUrl: cUrl });
      return true;
    }
    return false;
  }

  function triggerFeedTagSearch(tag) {
    const q = String(tag || "").trim();
    if (!q) return;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }));
    setTimeout(() => {
      const inp = document.getElementById("qs-input");
      if (!inp) return;
      inp.value = q;
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      inp.focus();
    }, 30);
  }

  function detectActiveModalContext() {
    const bd = document.getElementById("card-modal-backdrop");
    if (!bd || bd.classList.contains("hidden")) return { title: "", url: "" };
    const h = bd.querySelector("h1, h2, .cm-title");
    const a = bd.querySelector("a[href^='http']");
    return {
      title: h ? String(h.textContent || "").trim().slice(0, 110) : "",
      url: a ? String(a.getAttribute("href") || "").trim() : "",
    };
  }

  function applyCalmModulation() {
    const mode = (lastPulse && lastPulse.ok && lastPulse.mode) ? String(lastPulse.mode) : "neutral";
    let shouldCalm = false;
    if (cfg.calmOverride === true) {
      shouldCalm = true;
    } else if (cfg.calmOverride === false) {
      shouldCalm = false;
    } else {
      shouldCalm = Boolean(cfg.calmOnRecovery && mode === "recovery");
    }
    document.body.classList.toggle("pos-calm-recovery", shouldCalm);
    return shouldCalm;
  }

  function setStatusText(msg, isErr) {
    const el = document.getElementById("pos-status-line");
    if (!el) return;
    el.textContent = msg || "";
    el.classList.toggle("pos-err", Boolean(isErr));
  }

  function renderDock() {
    const dock = document.getElementById("pos-compass-dock");
    if (!dock) return;

    const calmActive = applyCalmModulation();
    const hasData = Boolean(
      (lastCollapse && lastCollapse.attention_target && lastCollapse.attention_target.target) ||
      (lastPulse && lastPulse.ok)
    );

    if (!cfg.showCompass || !hasData || (!cfg.cascadeUrl && !cfg.dailyUrl)) {
      dock.classList.add("hidden");
      dock.textContent = "";
      return;
    }

    dock.classList.remove("hidden");
    dock.classList.toggle("is-collapsed", Boolean(cfg.collapsed));
    dock.textContent = "";

    const at = (lastCollapse && lastCollapse.attention_target) || null;
    const tgt = (at && at.target) || null;
    const pulseMode = (lastPulse && lastPulse.ok) ? String(lastPulse.mode || "neutral") : "";
    const pulseLbl = (lastPulse && lastPulse.ok) ? String(lastPulse.mode_label || pulseMode) : "";

    if (cfg.collapsed) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pos-pill-btn";
      btn.title = "Personal OS Kompass aufklappen";

      const dot = document.createElement("span");
      dot.className = "pos-dot " + (pulseMode ? "mode-" + pulseMode : "mode-neutral");
      btn.appendChild(dot);

      const lbl = document.createElement("span");
      lbl.className = "pos-pill-txt";
      const titleShort = tgt ? String(tgt.title || "").slice(0, 34) : "Personal OS";
      lbl.textContent = pulseLbl ? `${titleShort} · ${pulseLbl}` : titleShort;
      btn.appendChild(lbl);

      btn.addEventListener("click", () => {
        cfg.collapsed = false;
        saveCfg();
        renderDock();
      });
      dock.appendChild(btn);
      return;
    }

    // Header row
    const head = document.createElement("div");
    head.className = "pos-head";

    const kicker = document.createElement("span");
    kicker.className = "mono pos-kicker";
    kicker.textContent = "KOMPASS";
    head.appendChild(kicker);

    const headRight = document.createElement("div");
    headRight.className = "pos-head-right";

    if (pulseLbl) {
      const pBadge = document.createElement("span");
      pBadge.className = "mono pos-pulse-badge mode-" + pulseMode;
      pBadge.textContent = "Daily · " + pulseLbl;
      if (lastPulse.mode_hint) pBadge.title = String(lastPulse.mode_hint);
      headRight.appendChild(pBadge);
    }

    const refBtn = document.createElement("button");
    refBtn.type = "button";
    refBtn.className = "pos-icon-btn";
    refBtn.textContent = "↻";
    refBtn.title = "Fokus & Daily-Puls aktualisieren";
    refBtn.addEventListener("click", () => { refreshCompanion(true); });
    headRight.appendChild(refBtn);

    const minBtn = document.createElement("button");
    minBtn.type = "button";
    minBtn.className = "pos-icon-btn";
    minBtn.textContent = "−";
    minBtn.title = "Kompakt einklappen";
    minBtn.addEventListener("click", () => {
      cfg.collapsed = true;
      saveCfg();
      renderDock();
    });
    headRight.appendChild(minBtn);

    head.appendChild(headRight);
    dock.appendChild(head);

    // Focus target body
    if (tgt) {
      const titleLink = document.createElement("a");
      titleLink.className = "pos-title";
      titleLink.textContent = (tgt.lane_icon ? tgt.lane_icon + " " : "") + String(tgt.title || "");
      if (cfg.cascadeUrl) {
        titleLink.href = cfg.cascadeUrl;
        titleLink.target = "_blank";
        titleLink.rel = "noopener noreferrer";
      }
      dock.appendChild(titleLink);

      const metaParts = [];
      if (tgt.container) metaParts.push(String(tgt.container));
      if (tgt.effort) metaParts.push("~" + tgt.effort + "h");
      if (tgt.deadline_label) metaParts.push(String(tgt.deadline_label));
      const waves = at.builds_on_it && at.builds_on_it.load_bearing_count;
      if (waves > 0) metaParts.push("+" + waves + " Folge-Welle");

      if (metaParts.length) {
        const meta = document.createElement("div");
        meta.className = "mono pos-meta";
        meta.textContent = metaParts.join(" · ");
        dock.appendChild(meta);
      }

      const tags = Array.isArray(tgt.tags) ? tgt.tags.slice(0, 4) : [];
      if (tags.length) {
        const tagRow = document.createElement("div");
        tagRow.className = "pos-tags";
        tags.forEach((t) => {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "mono pos-tag pos-tag-btn";
          chip.textContent = "#" + String(t);
          chip.title = "Im Feed nach #" + String(t) + " suchen";
          chip.addEventListener("click", () => { triggerFeedTagSearch(String(t)); });
          tagRow.appendChild(chip);
        });
        dock.appendChild(tagRow);
      }
    } else if (lastPulse && lastPulse.mode_hint) {
      const hint = document.createElement("div");
      hint.className = "pos-meta";
      hint.textContent = String(lastPulse.mode_hint);
      dock.appendChild(hint);
    }

    // Inline quick-capture form (Feed -> Cascade-PM as queued task, zero WIP pressure)
    if (captureOpen && cfg.cascadeUrl) {
      const form = document.createElement("form");
      form.className = "pos-cap-form";

      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "pos-cap-inp";
      inp.placeholder = "Idee / Artikel in Cascade parken…";
      inp.maxLength = 150;
      const ctx = detectActiveModalContext();
      if (ctx.title) inp.value = ctx.title;
      form.appendChild(inp);

      const row = document.createElement("div");
      row.className = "pos-cap-row";

      const selLane = document.createElement("select");
      selLane.className = "pos-cap-sel";
      [
        ["produkte", "Produkte"],
        ["karriere", "Karriere"],
        ["wettbewerbe", "Grants"],
        ["leben", "Leben"],
      ].forEach(([v, l]) => {
        const opt = document.createElement("option");
        opt.value = v;
        opt.textContent = l;
        selLane.appendChild(opt);
      });
      row.appendChild(selLane);

      const selEff = document.createElement("select");
      selEff.className = "pos-cap-sel";
      [["1", "1h"], ["2", "2h"], ["4", "4h"], ["8", "8h"]].forEach(([v, l]) => {
        const opt = document.createElement("option");
        opt.value = v;
        opt.textContent = l;
        if (v === "2") opt.selected = true;
        selEff.appendChild(opt);
      });
      row.appendChild(selEff);

      const subBtn = document.createElement("button");
      subBtn.type = "submit";
      subBtn.className = "btn primary sm";
      subBtn.textContent = "Parken";
      row.appendChild(subBtn);

      form.appendChild(row);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const title = inp.value.trim();
        if (!title) return;
        subBtn.disabled = true;
        subBtn.textContent = "…";
        try {
          const cUrl = sanitizeBaseUrl(cfg.cascadeUrl);
          await postJson(cUrl + "/api/tasks", {
            title,
            lane: selLane.value,
            effort: Number(selEff.value) || 2,
            status: "queued",
            tags: ["feed"],
            notes: ctx.url ? ("Aus Feed: " + ctx.url) : "Aus Substrate Feed geparkt.",
          });
          captureOpen = false;
          captureMsg = "✓ Geparkt: " + title.slice(0, 32);
          renderDock();
          setTimeout(() => { captureMsg = ""; renderDock(); }, 3500);
          refreshCompanion(false);
        } catch (err) {
          subBtn.disabled = false;
          subBtn.textContent = "Parken";
          captureMsg = "Fehler: " + (err && err.message ? err.message : "offline");
          renderDock();
        }
      });
      dock.appendChild(form);
      setTimeout(() => { try { inp.focus(); } catch {} }, 10);
    }

    if (captureMsg) {
      const msgEl = document.createElement("div");
      msgEl.className = "mono pos-meta pos-cap-msg";
      msgEl.textContent = captureMsg;
      dock.appendChild(msgEl);
    }

    // Footer actions: open linked Cascade worksheet directly in quiet Sheet Mode + optional park button + Calm toggle
    const showCalmBtn = pulseMode === "recovery" || cfg.calmOverride !== null;
    if (cfg.cascadeUrl || showCalmBtn) {
      const foot = document.createElement("div");
      foot.className = "pos-foot";

      if (cfg.cascadeUrl && tgt && tgt.id) {
        const wsBtn = document.createElement("button");
        wsBtn.type = "button";
        wsBtn.className = "btn ghost sm pos-ws-btn";
        wsBtn.textContent = "Arbeitsblatt ↗";
        wsBtn.title = "Ruhiges Arbeitsblatt für diesen Cascade-Fokus öffnen";
        wsBtn.addEventListener("click", () => {
          openCascadeTaskSheet(tgt.id, cfg.cascadeUrl);
        });
        foot.appendChild(wsBtn);
      }

      if (cfg.cascadeUrl) {
        const capBtn = document.createElement("button");
        capBtn.type = "button";
        capBtn.className = "btn ghost sm pos-cap-toggle";
        capBtn.textContent = captureOpen ? "Abbrechen" : "+ Todo";
        capBtn.title = "Neues Todo in Cascade parken";
        capBtn.addEventListener("click", () => {
          captureOpen = !captureOpen;
          captureMsg = "";
          renderDock();
        });
        foot.appendChild(capBtn);
      }

      if (showCalmBtn) {
        const calmBtn = document.createElement("button");
        calmBtn.type = "button";
        calmBtn.className = "btn ghost sm pos-calm-btn" + (calmActive ? " active" : "");
        calmBtn.textContent = calmActive ? "Ruhe: An" : "Ruhe: Aus";
        calmBtn.addEventListener("click", () => {
          cfg.calmOverride = !calmActive;
          saveCfg();
          renderDock();
        });
        foot.appendChild(calmBtn);
      }
      dock.appendChild(foot);
    }
  }

  async function refreshCompanion(manual = false) {
    const cUrl = sanitizeBaseUrl(cfg.cascadeUrl);
    const dUrl = sanitizeBaseUrl(cfg.dailyUrl);
    const aUrl = getAethelnetIndexUrl();
    if (!cUrl && !dUrl && !aUrl) {
      lastCollapse = null;
      lastPulse = null;
      lastAethelStats = null;
      renderDock();
      setStatusText("Nicht verbunden (100 % lokal, opt-in).", false);
      return;
    }

    if (manual) setStatusText("Prüfe Verbindung…", false);
    let okAny = false;
    const errs = [];

    if (cUrl) {
      try {
        const data = await fetchJson(cUrl + "/api/collapse");
        lastCollapse = data;
        if (data && data.daily_pulse && data.daily_pulse.ok) {
          lastPulse = data.daily_pulse;
        }
        okAny = true;
      } catch (err) {
        errs.push("Cascade-PM: " + (err && err.message ? err.message : "offline"));
      }
    }

    if (dUrl) {
      try {
        const p = await fetchJson(dUrl + "/api/pulse");
        if (p && p.ok) {
          lastPulse = p;
          okAny = true;
        }
      } catch (err) {
        errs.push("Daily: " + (err && err.message ? err.message : "offline"));
      }
    }

    if (aUrl) {
      try {
        const st = await fetchAethelnetStats(aUrl);
        if (st && st.ok) okAny = true;
      } catch (err) {
        lastAethelStats = null;
        errs.push("Aethelnet-Index: " + (err && err.message ? err.message : "offline"));
      }
    } else {
      lastAethelStats = null;
    }

    renderDock();

    if (okAny) {
      const parts = ["Verbunden"];
      const tgt = lastCollapse && lastCollapse.attention_target && lastCollapse.attention_target.target;
      if (tgt && tgt.title) parts.push("Fokus: " + String(tgt.title).slice(0, 28));
      if (lastPulse && lastPulse.ok) parts.push("Daily: " + (lastPulse.mode_label || lastPulse.mode));
      if (lastAethelStats && lastAethelStats.ok) {
        const chunks = Number(lastAethelStats.total_chunks_in_ram || 0);
        const cov = Math.round(Number(lastAethelStats.semantic_coverage_pct || 0));
        parts.push(`Aethelnet: ${chunks.toLocaleString("de-DE")} Chunks${cov > 0 ? ` (${cov} % sem.)` : ""}`);
      }
      setStatusText(parts.join(" · "), false);
    } else if (manual) {
      setStatusText(errs.join(" | ") || "Nicht erreichbar", true);
    }
  }

  function schedulePoll() {
    if (pollTimer) clearInterval(pollTimer);
    if (!cfg.cascadeUrl && !cfg.dailyUrl && !cfg.aethelnetIndexUrl) return;
    pollTimer = setInterval(() => {
      if (document.visibilityState === "visible") refreshCompanion(false);
    }, POLL_INTERVAL_MS);
  }

  function initUi() {
    const toggleBtn = document.getElementById("btn-pos-toggle");
    const panel = document.getElementById("pos-workbench");
    const inpCascade = document.getElementById("pos-cascade-url");
    const inpDaily = document.getElementById("pos-daily-url");
    const inpObserver = document.getElementById("pos-observer-url");
    const inpAethelIdx = document.getElementById("pos-aethel-index-url");
    const chkCompass = document.getElementById("pos-chk-compass");
    const chkCalm = document.getElementById("pos-chk-calm");
    const chkAethelCode = document.getElementById("pos-chk-aethel-code");
    const btnSave = document.getElementById("btn-pos-save");
    const btnClear = document.getElementById("btn-pos-clear");

    if (!panel || !inpCascade) return;

    inpCascade.value = cfg.cascadeUrl || "";
    if (inpDaily) inpDaily.value = cfg.dailyUrl || "";
    if (inpObserver) inpObserver.value = cfg.observerUrl || "";
    if (inpAethelIdx) inpAethelIdx.value = cfg.aethelnetIndexUrl || "";
    if (chkCompass) chkCompass.checked = Boolean(cfg.showCompass);
    if (chkCalm) chkCalm.checked = Boolean(cfg.calmOnRecovery);
    if (chkAethelCode) chkAethelCode.checked = Boolean(cfg.aethelnetIncludeCode);

    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        const hidden = panel.classList.toggle("hidden");
        toggleBtn.textContent = hidden ? "Verbinden ▸" : "Schließen ▾";
      });
    }

    if (btnSave) {
      btnSave.addEventListener("click", () => {
        cfg.cascadeUrl = sanitizeBaseUrl(inpCascade.value);
        cfg.dailyUrl = inpDaily ? sanitizeBaseUrl(inpDaily.value) : "";
        cfg.observerUrl = inpObserver ? sanitizeBaseUrl(inpObserver.value) : "";
        cfg.aethelnetIndexUrl = inpAethelIdx ? sanitizeBaseUrl(inpAethelIdx.value) : "";
        cfg.aethelnetIncludeCode = chkAethelCode ? Boolean(chkAethelCode.checked) : false;
        cfg.showCompass = chkCompass ? Boolean(chkCompass.checked) : true;
        cfg.calmOnRecovery = chkCalm ? Boolean(chkCalm.checked) : true;
        cfg.calmOverride = null;
        aethelSearchCache.clear();
        inpCascade.value = cfg.cascadeUrl;
        if (inpDaily) inpDaily.value = cfg.dailyUrl;
        if (inpObserver) inpObserver.value = cfg.observerUrl;
        if (inpAethelIdx) inpAethelIdx.value = cfg.aethelnetIndexUrl;
        saveCfg();
        notifyPersonalOsUpdated();
        schedulePoll();
        refreshCompanion(true);
      });
    }

    if (btnClear) {
      btnClear.addEventListener("click", () => {
        cfg = { ...DEFAULT_CFG };
        lastAethelStats = null;
        aethelSearchCache.clear();
        inpCascade.value = "";
        if (inpDaily) inpDaily.value = "";
        if (inpObserver) inpObserver.value = "";
        if (inpAethelIdx) inpAethelIdx.value = "";
        if (chkCompass) chkCompass.checked = true;
        if (chkCalm) chkCalm.checked = true;
        if (chkAethelCode) chkAethelCode.checked = false;
        saveCfg();
        notifyPersonalOsUpdated();
        schedulePoll();
        refreshCompanion(false);
      });
    }

    notifyPersonalOsUpdated();
    if (cfg.cascadeUrl || cfg.dailyUrl || cfg.aethelnetIndexUrl) {
      schedulePoll();
      refreshCompanion(false);
    } else {
      setStatusText("Optional · 0 Requests ohne eigene URL.", false);
    }

    // Handle direct Cascade-PM -> Feed quiet worksheet deep-link (?cascade_task=<id>&cascade_url=<url>)
    try {
      const qp = new URLSearchParams(window.location.search);
      const deepTaskId = (qp.get("cascade_task") || "").trim();
      const deepCascadeUrl = (qp.get("cascade_url") || "").trim();
      if (deepTaskId) {
        let handled = false;
        const launch = () => {
          if (handled) return;
          if (window.FEED_SOCIAL?.isDeviceLocked?.()) return;
          handled = true;
          openCascadeTaskSheet(deepTaskId, deepCascadeUrl).finally(() => {
            try {
              qp.delete("cascade_task");
              qp.delete("cascade_url");
              const qs = qp.toString();
              const cleanPath = window.location.pathname + (qs ? "?" + qs : "") + window.location.hash;
              window.history.replaceState({}, "", cleanPath);
            } catch {}
          });
        };
        if (window.__FEED_BOOT_READY) {
          launch();
        } else {
          window.addEventListener("feed:boot-ready", launch, { once: true });
          setTimeout(launch, 2800);
        }
      }
      // Handle incoming Aethelnet Observer -> Feed Context Dive deep-link (?aethelnet_query=<q>)
      const deepAethelQuery = (qp.get("aethelnet_query") || "").trim();
      if (deepAethelQuery) {
        let qHandled = false;
        const launchSearch = () => {
          if (qHandled) return;
          if (window.FEED_SOCIAL?.isDeviceLocked?.()) return;
          qHandled = true;
          try {
            const searchBtn = document.getElementById("btn-hud-search");
            if (searchBtn) searchBtn.click();
            setTimeout(() => {
              const qsInp = document.getElementById("qs-input");
              if (qsInp) {
                qsInp.value = deepAethelQuery;
                qsInp.dispatchEvent(new Event("input", { bubbles: true }));
                qsInp.focus();
              }
            }, 90);
          } finally {
            try {
              qp.delete("aethelnet_query");
              qp.delete("aethelnet_entity");
              qp.delete("aethelnet_case");
              const qs = qp.toString();
              const cleanPath = window.location.pathname + (qs ? "?" + qs : "") + window.location.hash;
              window.history.replaceState({}, "", cleanPath);
            } catch {}
          }
        };
        if (window.__FEED_BOOT_READY) {
          launchSearch();
        } else {
          window.addEventListener("feed:boot-ready", launchSearch, { once: true });
          setTimeout(launchSearch, 2800);
        }
      }
    } catch {}
  }

  window.FEED_PERSONAL_OS = {
    getCascadeUrl: () => sanitizeBaseUrl(cfg.cascadeUrl),
    getObserverUrl: () => getObserverBaseUrl(),
    getAethelnetIndexUrl: () => getAethelnetIndexUrl(),
    getAethelnetStats: () => lastAethelStats,
    fetchAethelnetStats,
    searchAethelnetMemory,
    fetchCascadeTask,
    refreshCascadeTask,
    patchCascadeTask,
    openCascadeTaskSheet,
    sendCardToObserver,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initUi);
  } else {
    initUi();
  }
})();
