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
    showCompass: true,
    calmOnRecovery: true,
    collapsed: false,
    calmOverride: null, // null = follow Daily, true = force calm, false = force off
  };

  let cfg = loadCfg();
  let lastCollapse = null;
  let lastPulse = null;
  let pollTimer = null;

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
          const chip = document.createElement("span");
          chip.className = "mono pos-tag";
          chip.textContent = "#" + String(t);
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

    // Calm recovery toggle bar (only when recovery detected or manually forced)
    if (pulseMode === "recovery" || cfg.calmOverride !== null) {
      const foot = document.createElement("div");
      foot.className = "pos-foot";

      const calmBtn = document.createElement("button");
      calmBtn.type = "button";
      calmBtn.className = "btn ghost sm pos-calm-btn" + (calmActive ? " active" : "");
      calmBtn.textContent = calmActive ? "Ruhe-Linse: An (Aus)" : "Ruhe-Linse: Aus (An)";
      calmBtn.addEventListener("click", () => {
        cfg.calmOverride = !calmActive;
        saveCfg();
        renderDock();
      });
      foot.appendChild(calmBtn);
      dock.appendChild(foot);
    }
  }

  async function refreshCompanion(manual = false) {
    const cUrl = sanitizeBaseUrl(cfg.cascadeUrl);
    const dUrl = sanitizeBaseUrl(cfg.dailyUrl);
    if (!cUrl && !dUrl) {
      lastCollapse = null;
      lastPulse = null;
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

    renderDock();

    if (okAny) {
      const parts = ["Verbunden"];
      const tgt = lastCollapse && lastCollapse.attention_target && lastCollapse.attention_target.target;
      if (tgt && tgt.title) parts.push("Fokus: " + String(tgt.title).slice(0, 28));
      if (lastPulse && lastPulse.ok) parts.push("Daily: " + (lastPulse.mode_label || lastPulse.mode));
      setStatusText(parts.join(" · "), false);
    } else if (manual) {
      setStatusText(errs.join(" | ") || "Nicht erreichbar", true);
    }
  }

  function schedulePoll() {
    if (pollTimer) clearInterval(pollTimer);
    if (!cfg.cascadeUrl && !cfg.dailyUrl) return;
    pollTimer = setInterval(() => {
      if (document.visibilityState === "visible") refreshCompanion(false);
    }, POLL_INTERVAL_MS);
  }

  function initUi() {
    const toggleBtn = document.getElementById("btn-pos-toggle");
    const panel = document.getElementById("pos-workbench");
    const inpCascade = document.getElementById("pos-cascade-url");
    const inpDaily = document.getElementById("pos-daily-url");
    const chkCompass = document.getElementById("pos-chk-compass");
    const chkCalm = document.getElementById("pos-chk-calm");
    const btnSave = document.getElementById("btn-pos-save");
    const btnClear = document.getElementById("btn-pos-clear");

    if (!panel || !inpCascade) return;

    inpCascade.value = cfg.cascadeUrl || "";
    if (inpDaily) inpDaily.value = cfg.dailyUrl || "";
    if (chkCompass) chkCompass.checked = Boolean(cfg.showCompass);
    if (chkCalm) chkCalm.checked = Boolean(cfg.calmOnRecovery);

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
        cfg.showCompass = chkCompass ? Boolean(chkCompass.checked) : true;
        cfg.calmOnRecovery = chkCalm ? Boolean(chkCalm.checked) : true;
        cfg.calmOverride = null;
        inpCascade.value = cfg.cascadeUrl;
        if (inpDaily) inpDaily.value = cfg.dailyUrl;
        saveCfg();
        schedulePoll();
        refreshCompanion(true);
      });
    }

    if (btnClear) {
      btnClear.addEventListener("click", () => {
        cfg = { ...DEFAULT_CFG };
        inpCascade.value = "";
        if (inpDaily) inpDaily.value = "";
        if (chkCompass) chkCompass.checked = true;
        if (chkCalm) chkCalm.checked = true;
        saveCfg();
        schedulePoll();
        refreshCompanion(false);
      });
    }

    if (cfg.cascadeUrl || cfg.dailyUrl) {
      schedulePoll();
      refreshCompanion(false);
    } else {
      setStatusText("Optional · 0 Requests ohne eigene URL.", false);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initUi);
  } else {
    initUi();
  }
})();
