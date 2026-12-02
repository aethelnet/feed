// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/* Feed — v63 Social Layer: WebCrypto ECDSA P-256 Identity, Mutual Friends & Requests, 1st–3rd Degree Web of Trust, Separate Content/Photo/Name Gates (v3 Commitments) & Wegwerf-ID */
(function () {
  "use strict";

  const ID_KEY = "feed_social_identity_v1";
  const PREFS_KEY = "feed_social_prefs_v1";

  const T = (de, en) => (window.FEED_I18N ? window.FEED_I18N.t(de, en) : de);

  const VALID_FILTERS = new Set(["all", "named", "deg3", "deg2", "deg1", "mutual"]);
  const VALID_VIS = new Set(["all", "deg3", "deg2", "deg1", "mutual"]);

  function normalizeReadFilter(raw) {
    if (raw === "following") return "deg1";
    return VALID_FILTERS.has(raw) ? raw : "all";
  }

  function normalizeVis(raw) {
    return VALID_VIS.has(raw) ? raw : "all";
  }

  function b64uEncode(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function b64uDecode(str) {
    const s = String(str || "").trim().replace(/-/g, "+").replace(/_/g, "/");
    const pad = "=".repeat((4 - (s.length % 4)) % 4);
    const bin = atob(s + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function sha256Hex(bytes) {
    const input = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
    const dig = await crypto.subtle.digest("SHA-256", input);
    return Array.from(new Uint8Array(dig))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  function randomSaltHex() {
    const arr = new Uint8Array(16);
    crypto.getRandomValues(arr);
    return Array.from(arr)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  async function computeNameHash(authorName, nameSalt) {
    return await sha256Hex(`${String(authorName || "")}\n${String(nameSalt || "")}`);
  }

  function formatShortId(pubId) {
    const clean = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase();
    if (clean.length <= 4) return clean;
    return `${clean.slice(0, 4)}·${clean.slice(4, 8)}`;
  }

  function formatVisLabel(vis, compact = false) {
    const v = normalizeVis(vis);
    if (v === "mutual") return compact ? T("Freunde ↔", "Mutual ↔") : T("Gegenseitig (Freunde)", "Mutual friends");
    if (v === "deg1") return compact ? T("1. Grad", "1st deg") : T("Nur 1. Grad", "1st deg only");
    if (v === "deg2") return compact ? T("≤ 2. Grad", "≤ 2nd deg") : T("Bis 2. Grad", "Up to 2nd deg");
    if (v === "deg3") return compact ? T("≤ 3. Grad", "≤ 3rd deg") : T("Bis 3. Grad", "Up to 3rd deg");
    return compact ? T("Alle", "All") : T("Alle (öffentlich)", "All (public)");
  }

  /* ==================== 1. PREFS & PERSISTENCE ==================== */
  const DEFAULT_FRIEND_GROUPS = ["Studio", "Musik", "Familie"];

  function normalizeFriendGroups(raw) {
    if (!raw || typeof raw !== "object") {
      return Object.fromEntries(DEFAULT_FRIEND_GROUPS.map((g) => [g, []]));
    }
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      const name = String(k || "").trim().slice(0, 28);
      if (!name) continue;
      out[name] = Array.isArray(v) ? Array.from(new Set(v.map((x) => String(x || "").trim()).filter(Boolean))) : [];
    }
    return out;
  }

  function defaultPrefs() {
    return {
      enabled: true,
      relayUrl: "",
      readFilter: "all", // "mutual" | "deg1" | "deg2" | "deg3" | "named" | "all"
      defaultNameVis: "all", // "mutual" | "deg1" | "deg2" | "deg3" | "all"
      defaultContentVis: "all",
      defaultMediaVis: "all",
      following: {}, // Silent local follows: { [pubId]: { pubId, name, pubKey, addedAt } }
      vouches: {}, // Public signed vouches: { [pubId]: { pubId, name, weight: 1|2, updatedAt } }
      groups: normalizeFriendGroups(null), // Named friend groups / circles: { [groupName]: pubId[] }
      muted: {},
      dismissedRequests: {}, // { [pubId]: dismissedAt }
    };
  }

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return defaultPrefs();
      const parsed = JSON.parse(raw);
      return {
        ...defaultPrefs(),
        ...parsed,
        readFilter: normalizeReadFilter(parsed?.readFilter),
        defaultNameVis: normalizeVis(parsed?.defaultNameVis),
        defaultContentVis: normalizeVis(parsed?.defaultContentVis),
        defaultMediaVis: normalizeVis(parsed?.defaultMediaVis),
        following: parsed?.following && typeof parsed.following === "object" ? parsed.following : {},
        vouches: parsed?.vouches && typeof parsed.vouches === "object" ? parsed.vouches : {},
        groups: normalizeFriendGroups(parsed?.groups),
        muted: parsed?.muted && typeof parsed.muted === "object" ? parsed.muted : {},
        dismissedRequests: parsed?.dismissedRequests && typeof parsed.dismissedRequests === "object" ? parsed.dismissedRequests : {},
      };
    } catch {
      return defaultPrefs();
    }
  }

  let prefs = loadPrefs();
  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {}
  }

  function getRelayBase() {
    const custom = String(prefs.relayUrl || "").trim().replace(/\/+$/, "");
    if (custom && /^https?:\/\//i.test(custom)) return custom;
    if (window.location && /^https?:$/i.test(window.location.protocol)) {
      return window.location.origin;
    }
    return "";
  }

  /* ==================== 2. WEBCRYPTO ECDSA P-256 IDENTITY + BURNER ==================== */
  let cachedIdentity = null;
  let cachedAuthToken = null;
  let wotCache = { root: "", nodes: {}, myVouches: [], mutualIds: [], incomingRequests: [], fetchedAt: 0 };

  function loadStoredIdentity() {
    try {
      const raw = localStorage.getItem(ID_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (obj && obj.pubKey && obj.pubId && obj.jwkPrivate) return obj;
    } catch {}
    return null;
  }

  function saveStoredIdentity(obj) {
    cachedIdentity = obj;
    cachedAuthToken = null;
    try {
      localStorage.setItem(ID_KEY, JSON.stringify(obj));
    } catch {}
  }

  async function ensureIdentity() {
    if (cachedIdentity) return cachedIdentity;
    const stored = loadStoredIdentity();
    if (stored) {
      cachedIdentity = stored;
      return stored;
    }
    if (!window.crypto?.subtle) {
      throw new Error(T("WebCrypto nicht verfügbar (HTTPS oder localhost erforderlich)", "WebCrypto unavailable (requires HTTPS or localhost)"));
    }
    const kp = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"]
    );
    const pubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
    const jwkPrivate = await crypto.subtle.exportKey("jwk", kp.privateKey);
    const pubKey = b64uEncode(pubRaw);
    const pubId = (await sha256Hex(pubRaw)).slice(0, 12);
    const idObj = {
      name: `Feed-${pubId.slice(0, 4)}`,
      pubKey,
      pubId,
      jwkPrivate,
      createdAt: Date.now(),
    };
    saveStoredIdentity(idObj);
    return idObj;
  }

  function getIdentitySync() {
    if (!cachedIdentity) cachedIdentity = loadStoredIdentity();
    return cachedIdentity;
  }

  async function setDisplayName(rawName) {
    const id = await ensureIdentity();
    const clean = String(rawName || "").trim().slice(0, 48);
    if (!clean) return id;
    const next = { ...id, name: clean };
    saveStoredIdentity(next);
    saveLocalProfile({ displayName: clean });
    if (prefs.enabled && getRelayBase()) {
      try {
        await publishProfile({ displayName: clean });
      } catch {}
    }
    return next;
  }

  async function generateBurnerIdentity() {
    if (!window.crypto?.subtle) {
      throw new Error(T("WebCrypto nicht verfügbar", "WebCrypto unavailable"));
    }
    const kp = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"]
    );
    const pubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
    const pubKey = b64uEncode(pubRaw);
    const pubId = (await sha256Hex(pubRaw)).slice(0, 12);
    return {
      name: `${T("Wegwerf", "Burner")} · ${pubId.slice(0, 4)}`,
      pubKey,
      pubId,
      privateKey: kp.privateKey,
      burner: true,
    };
  }

  async function signMessage(privateKey, messageStr) {
    const bytes = new TextEncoder().encode(messageStr);
    const sigBuf = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      bytes
    );
    return b64uEncode(sigBuf);
  }

  async function importPrivateJwk(jwk) {
    return await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"]
    );
  }

  async function getAuthHeaders() {
    const id = getIdentitySync();
    if (!id || !id.jwkPrivate || !window.crypto?.subtle) return {};
    const windowTs = Math.floor(Date.now() / 1000 / 300) * 300;
    if (cachedAuthToken && cachedAuthToken.pubId === id.pubId && cachedAuthToken.windowTs === windowTs) {
      return { "X-Feed-Auth": cachedAuthToken.header };
    }
    try {
      const privKey = await importPrivateJwk(id.jwkPrivate);
      const msg = ["feed-social-auth-v1", String(windowTs), id.pubKey].join("\n");
      const sig = await signMessage(privKey, msg);
      const header = `v1.${windowTs}.${id.pubKey}.${sig}`;
      cachedAuthToken = { pubId: id.pubId, windowTs, header };
      return { "X-Feed-Auth": header };
    } catch {
      return {};
    }
  }

  function canonicalizeTargetUrl(rawUrl) {
    const s = String(rawUrl || "").trim();
    if (!s) return "";
    if (s.startsWith("card:") || s.startsWith("sheet:")) return s.slice(0, 220);
    try {
      const u = new URL(s);
      if (u.protocol !== "http:" && u.protocol !== "https:") return "";
      const host = u.hostname.toLowerCase();
      const path = u.pathname.replace(/\/+$/, "") || "/";
      const kept = [];
      u.searchParams.forEach((v, k) => {
        if (!/^(utm_|fbclid|gclid|mc_|ref)/i.test(k)) kept.push([k, v]);
      });
      kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
      const qStr = kept.length ? "?" + new URLSearchParams(kept).toString() : "";
      const port = u.port && u.port !== "80" && u.port !== "443" ? `:${u.port}` : "";
      return `${u.protocol.toLowerCase()}//${host}${port}${path}${qStr}`.slice(0, 400);
    } catch {
      return "";
    }
  }

  function canonicalTargetForCard(card) {
    if (!card) return "";
    const rawUrl =
      card.archiveUrl ||
      card.externalUrl ||
      card.url ||
      (typeof card.meta === "string" && /^https?:\/\//i.test(card.meta) ? card.meta : "") ||
      (Array.isArray(card.outgoingLinks) && card.outgoingLinks[0]?.url) ||
      "";
    const canon = canonicalizeTargetUrl(rawUrl);
    if (canon) return canon;
    const base = card.baseId || card.id || "";
    return base ? `card:${base}` : "";
  }

  function buildSignMessageV1({ kind, targetUrl, authorName, burner, title, bodyText, bodyHtml, createdAt, pubKey }) {
    return [
      "feed-social-v1",
      kind,
      targetUrl,
      authorName,
      burner ? "1" : "0",
      title,
      bodyText,
      bodyHtml,
      String(Math.floor(createdAt)),
      pubKey,
    ].join("\n");
  }

  function buildSignMessageV2({
    kind,
    targetUrl,
    nameHash,
    burner,
    nameVisibility,
    contentVisibility,
    title,
    bodyText,
    bodyHtml,
    createdAt,
    pubKey,
  }) {
    return [
      "feed-social-v2",
      kind,
      targetUrl,
      nameHash,
      burner ? "1" : "0",
      normalizeVis(nameVisibility),
      normalizeVis(contentVisibility),
      title,
      bodyText,
      bodyHtml,
      String(Math.floor(createdAt)),
      pubKey,
    ].join("\n");
  }

  function buildSignMessageV3({
    kind,
    targetUrl,
    nameHash,
    burner,
    nameVisibility,
    contentVisibility,
    mediaVisibility,
    title,
    bodyText,
    htmlFullHash,
    htmlTextHash,
    createdAt,
    pubKey,
  }) {
    return [
      "feed-social-v3",
      kind,
      targetUrl,
      nameHash,
      burner ? "1" : "0",
      normalizeVis(nameVisibility),
      normalizeVis(contentVisibility),
      normalizeVis(mediaVisibility),
      title,
      bodyText,
      htmlFullHash,
      htmlTextHash,
      String(Math.floor(createdAt)),
      pubKey,
    ].join("\n");
  }

  async function verifyPostSignature(post) {
    if (!post || !post.pubKey || !post.sig || !window.crypto?.subtle) return false;
    try {
      const pubRaw = b64uDecode(post.pubKey);
      const sigRaw = b64uDecode(post.sig);
      if (pubRaw.length !== 65 || pubRaw[0] !== 0x04 || sigRaw.length !== 64) return false;
      const derivedId = (await sha256Hex(pubRaw)).slice(0, 12);
      if (post.pubId && post.pubId !== derivedId) return false;
      const key = await crypto.subtle.importKey(
        "raw",
        pubRaw,
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"]
      );
      const sigVer = Number(post.sigVersion || (post.htmlFullHash ? 3 : post.nameHash ? 2 : 1));
      let msg;
      if (sigVer === 3) {
        if (!post.nameHash || !post.htmlFullHash || !post.htmlTextHash) return false;
        if (!post.nameMasked) {
          if (!post.nameSalt || !post.authorName) return false;
          const expectedNameHash = await computeNameHash(post.authorName, post.nameSalt);
          if (expectedNameHash !== String(post.nameHash).toLowerCase()) return false;
        }
        const actualHtmlHash = await sha256Hex(String(post.bodyHtml || ""));
        const expectedHtmlHash = post.mediaMasked
          ? String(post.htmlTextHash).toLowerCase()
          : String(post.htmlFullHash).toLowerCase();
        if (actualHtmlHash !== expectedHtmlHash) return false;
        msg = buildSignMessageV3({
          kind: post.kind || "comment",
          targetUrl: post.targetUrl || "",
          nameHash: String(post.nameHash).toLowerCase(),
          burner: !!post.burner,
          nameVisibility: normalizeVis(post.nameVisibility),
          contentVisibility: normalizeVis(post.contentVisibility),
          mediaVisibility: normalizeVis(post.mediaVisibility),
          title: post.title || "",
          bodyText: post.bodyText || "",
          htmlFullHash: String(post.htmlFullHash).toLowerCase(),
          htmlTextHash: String(post.htmlTextHash).toLowerCase(),
          createdAt: Number(post.createdAt || 0),
          pubKey: post.pubKey,
        });
      } else if (sigVer === 2) {
        if (!post.nameHash) return false;
        if (!post.nameMasked) {
          if (!post.nameSalt || !post.authorName) return false;
          const expectedHash = await computeNameHash(post.authorName, post.nameSalt);
          if (expectedHash !== String(post.nameHash).toLowerCase()) return false;
        }
        msg = buildSignMessageV2({
          kind: post.kind || "comment",
          targetUrl: post.targetUrl || "",
          nameHash: String(post.nameHash).toLowerCase(),
          burner: !!post.burner,
          nameVisibility: normalizeVis(post.nameVisibility),
          contentVisibility: normalizeVis(post.contentVisibility),
          title: post.title || "",
          bodyText: post.bodyText || "",
          bodyHtml: post.bodyHtml || "",
          createdAt: Number(post.createdAt || 0),
          pubKey: post.pubKey,
        });
      } else {
        msg = buildSignMessageV1({
          kind: post.kind || "comment",
          targetUrl: post.targetUrl || "",
          authorName: post.authorName || "",
          burner: !!post.burner,
          title: post.title || "",
          bodyText: post.bodyText || "",
          bodyHtml: post.bodyHtml || "",
          createdAt: Number(post.createdAt || 0),
          pubKey: post.pubKey,
        });
      }
      return await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        key,
        sigRaw,
        new TextEncoder().encode(msg)
      );
    } catch {
      return false;
    }
  }

  /* ==================== 3. DEFENSE-IN-DEPTH CLIENT HTML5 SANITIZER & MEDIA STRIPPER ==================== */
  const ALLOWED_TAGS = new Set([
    "P", "BR", "STRONG", "B", "EM", "I", "U", "S", "CODE", "A", "UL", "OL", "LI",
    "BLOCKQUOTE", "ASIDE", "FIGURE", "FIGCAPTION", "H2", "H3", "H4", "HR", "DIV", "SPAN", "IMG",
    "SUP", "SUB", "BUTTON",
    "MATH", "MROW", "MI", "MN", "MO", "MFRAC", "MSUP", "MSUB", "MSUBSUP", "MSQRT", "MROOT",
    "MOVER", "MUNDER", "MUNDEROVER", "MTABLE", "MTR", "MTD", "MTEXT", "MPADDED", "MSTYLE",
  ]);
  const SAFE_IMG_DATA_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
  const SAFE_GRID_STYLE_RE = /^grid-template-columns\s*:\s*(?:minmax\(0,\s*\d+fr\)\s*){1,12};?$/;

  function sanitizeSocialHtml(rawHtml) {
    if (!rawHtml) return "";
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(`<div>${rawHtml}</div>`, "text/html");
      const root = doc.body.firstElementChild;
      if (!root) return "";
      const walk = (node) => {
        const children = Array.from(node.childNodes);
        for (const ch of children) {
          if (ch.nodeType === 3) continue;
          if (ch.nodeType !== 1) {
            ch.remove();
            continue;
          }
          const tag = ch.tagName.toUpperCase();
          if (!ALLOWED_TAGS.has(tag)) {
            if (["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "SVG"].includes(tag)) {
              ch.remove();
            } else {
              walk(ch);
              while (ch.firstChild) node.insertBefore(ch.firstChild, ch);
              ch.remove();
            }
            continue;
          }
          for (const attr of Array.from(ch.attributes)) {
            const k = attr.name.toLowerCase();
            const v = (attr.value || "").trim();
            if (k.startsWith("on") || k === "srcdoc" || k === "formaction") {
              ch.removeAttribute(attr.name);
            } else if (k === "style") {
              if (!SAFE_GRID_STYLE_RE.test(v)) ch.removeAttribute(attr.name);
            } else if (k === "href") {
              if (!/^https?:\/\//i.test(v) && !v.startsWith("#")) ch.removeAttribute(attr.name);
              else {
                ch.setAttribute("target", "_blank");
                ch.setAttribute("rel", "noopener noreferrer");
              }
            } else if (k === "src") {
              let cleanSrc = v;
              if (cleanSrc.startsWith("/api/proxy/image?")) {
                try {
                  const u = new URL(cleanSrc, "https://local.invalid");
                  const inner = u.searchParams.get("url") || "";
                  if (/^https?:\/\//i.test(inner)) cleanSrc = inner;
                } catch {}
              }
              if (/^https?:\/\//i.test(cleanSrc) || SAFE_IMG_DATA_RE.test(cleanSrc)) {
                ch.setAttribute("src", cleanSrc);
              } else {
                ch.removeAttribute(attr.name);
              }
            } else if (!["class", "id", "alt", "title", "target", "rel", "type", "data-jump-origin-id", "data-jump-origin-url", "display", "mathvariant"].includes(k)) {
              ch.removeAttribute(attr.name);
            }
          }
          if (tag === "IMG" && !ch.getAttribute("src")) {
            ch.remove();
            continue;
          }
          walk(ch);
        }
      };
      walk(root);
      return root.innerHTML;
    } catch {
      return "";
    }
  }

  // Produces the signed text-only HTML variant (zero <img> tags!) for viewers outside mediaVisibility!
  function stripMediaFromSocialHtml(cleanHtml) {
    if (!cleanHtml) return "";
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(`<div>${cleanHtml}</div>`, "text/html");
      const root = doc.body.firstElementChild;
      if (!root) return "";
      root.querySelectorAll("img").forEach((img) => {
        const parentBtn = img.closest(".sh-clip-img-btn, .sh-clip-img-link");
        const parentFig = img.closest(".sh-img-figure");
        img.remove();
        if (parentBtn && !parentBtn.textContent.trim()) parentBtn.remove();
        if (parentFig && !parentFig.textContent.trim()) parentFig.remove();
      });
      root.querySelectorAll(".is-img-only").forEach((el) => el.classList.remove("is-img-only"));
      return root.innerHTML;
    } catch {
      return "";
    }
  }

  /* ==================== 4. RELAY API, VOUCHES, MUTUAL REQUESTS & WOT FILTERING ==================== */
  const threadCache = new Map();

  async function postToRelay({
    kind = "comment",
    targetUrl = "",
    title = "",
    bodyText = "",
    bodyHtml = "",
    tags = [],
    burner = false,
    nameVisibility = null,
    contentVisibility = null,
    mediaVisibility = null,
  }) {
    if (!prefs.enabled) throw new Error(T("Social ist auf „Nur lokal“ gestellt", "Social is set to local-only"));
    const base = getRelayBase();
    if (!base) throw new Error(T("Kein Social-Relay konfiguriert", "No social relay configured"));

    let signer;
    let privKey;
    if (burner) {
      signer = await generateBurnerIdentity();
      privKey = signer.privateKey;
    } else {
      const id = await ensureIdentity();
      privKey = await importPrivateJwk(id.jwkPrivate);
      signer = { name: id.name, pubKey: id.pubKey, pubId: id.pubId, burner: false };
    }

    const canonTarget = canonicalizeTargetUrl(targetUrl);
    const stripLocalMediaUrls = (s) =>
      String(s || "").replace(/\/api\/local-media\/stream\?id=[a-f0-9]+/gi, "#local-media-omitted");
    const cleanHtml = bodyHtml ? stripLocalMediaUrls(sanitizeSocialHtml(bodyHtml)) : "";
    const cleanHtmlText = cleanHtml ? stripMediaFromSocialHtml(cleanHtml) : "";
    const cleanText = stripLocalMediaUrls(String(bodyText || "").trim().slice(0, 8000));
    const cleanTitle = String(title || "").trim().slice(0, 180);
    const createdAt = Math.floor(Date.now() / 1000);
    const nameVis = signer.burner ? "all" : normalizeVis(nameVisibility || prefs.defaultNameVis);
    const contentVis = signer.burner ? "all" : normalizeVis(contentVisibility || prefs.defaultContentVis);
    const mediaVis = signer.burner ? "all" : normalizeVis(mediaVisibility || prefs.defaultMediaVis);
    const nameSalt = randomSaltHex();
    const nameHash = await computeNameHash(signer.name, nameSalt);
    const htmlFullHash = await sha256Hex(cleanHtml);
    const htmlTextHash = await sha256Hex(cleanHtmlText);

    const msg = buildSignMessageV3({
      kind,
      targetUrl: canonTarget,
      nameHash,
      burner: !!signer.burner,
      nameVisibility: nameVis,
      contentVisibility: contentVis,
      mediaVisibility: mediaVis,
      title: cleanTitle,
      bodyText: cleanText,
      htmlFullHash,
      htmlTextHash,
      createdAt,
      pubKey: signer.pubKey,
    });
    const sig = await signMessage(privKey, msg);
    privKey = null;

    const resp = await fetch(`${base}/api/social/post`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sigVersion: 3,
        kind,
        targetUrl: canonTarget,
        authorName: signer.name,
        nameSalt,
        nameHash,
        nameVisibility: nameVis,
        contentVisibility: contentVis,
        mediaVisibility: mediaVis,
        burner: !!signer.burner,
        title: cleanTitle,
        bodyText: cleanText,
        bodyHtml: cleanHtml,
        bodyHtmlText: cleanHtmlText,
        htmlFullHash,
        htmlTextHash,
        tags: Array.isArray(tags) ? tags.slice(0, 8) : [],
        createdAt,
        pubKey: signer.pubKey,
        sig,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    threadCache.delete(canonTarget);
    return data.post;
  }

  async function updatePostVisibility(rawPost, { contentVisibility, mediaVisibility = null, nameVisibility = null } = {}) {
    if (!prefs.enabled) throw new Error(T("Social ist auf „Nur lokal“ gestellt", "Social is set to local-only"));
    const base = getRelayBase();
    if (!base) throw new Error(T("Kein Social-Relay konfiguriert", "No social relay configured"));
    const postId = String(rawPost?.id || rawPost?.socialPostId || "").trim();
    if (!postId) throw new Error("Beitrags-ID fehlt");
    const id = await ensureIdentity();
    const privKey = await importPrivateJwk(id.jwkPrivate);

    const kind = String(rawPost.kind || "sheet");
    const canonTarget = canonicalizeTargetUrl(rawPost.targetUrl || "");
    const cleanTitle = String(rawPost.title || "").trim().slice(0, 180);
    const cleanText = String(rawPost.bodyText || "").trim().slice(0, 8000);
    const cleanHtml = String(rawPost.bodyHtml || "");
    const cleanHtmlText = cleanHtml ? stripMediaFromSocialHtml(cleanHtml) : "";
    const contentVis = normalizeVis(contentVisibility || rawPost.contentVisibility || "all");
    const mediaVis = normalizeVis(mediaVisibility || contentVis);
    const nameVis = normalizeVis(nameVisibility || rawPost.nameVisibility || prefs.defaultNameVis || "all");
    const createdAt = Math.floor(Date.now() / 1000);
    const nameSalt = randomSaltHex();
    const nameHash = await computeNameHash(id.name, nameSalt);
    const htmlFullHash = await sha256Hex(cleanHtml);
    const htmlTextHash = await sha256Hex(cleanHtmlText);

    const msg = buildSignMessageV3({
      kind,
      targetUrl: canonTarget,
      nameHash,
      burner: false,
      nameVisibility: nameVis,
      contentVisibility: contentVis,
      mediaVisibility: mediaVis,
      title: cleanTitle,
      bodyText: cleanText,
      htmlFullHash,
      htmlTextHash,
      createdAt,
      pubKey: id.pubKey,
    });
    const sig = await signMessage(privKey, msg);

    const resp = await fetch(`${base}/api/social/visibility`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        postId,
        authorName: id.name,
        nameSalt,
        nameHash,
        nameVisibility: nameVis,
        contentVisibility: contentVis,
        mediaVisibility: mediaVis,
        bodyHtmlText: cleanHtmlText,
        htmlFullHash,
        htmlTextHash,
        createdAt,
        pubKey: id.pubKey,
        sig,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    threadCache.clear();
    return data.post;
  }

  async function deleteFromRelay(postId) {
    const base = getRelayBase();
    if (!base) throw new Error("No relay");
    const id = await ensureIdentity();
    const privKey = await importPrivateJwk(id.jwkPrivate);
    const createdAt = Math.floor(Date.now() / 1000);
    const msg = ["feed-social-delete-v1", postId, String(createdAt), id.pubKey].join("\n");
    const sig = await signMessage(privKey, msg);
    const resp = await fetch(`${base}/api/social/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ postId, createdAt, pubKey: id.pubKey, sig }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    threadCache.clear();
    return !!data.deleted;
  }

  async function vouchPerson({ pubId, name = "", weight = 1 }) {
    if (!prefs.enabled) throw new Error(T("Social ist auf „Nur lokal“ gestellt", "Social is set to local-only"));
    const base = getRelayBase();
    if (!base) throw new Error(T("Kein Social-Relay konfiguriert", "No social relay configured"));
    const cleanId = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    if (cleanId.length < 8) throw new Error(T("Ungültige Schlüssel-ID", "Invalid key ID"));
    const w = Number(weight);
    if (![0, 1, 2].includes(w)) throw new Error("Invalid vouch weight");

    const id = await ensureIdentity();
    if (cleanId === id.pubId) throw new Error(T("Du kannst nicht für dich selbst bürgen", "Cannot vouch for yourself"));
    const privKey = await importPrivateJwk(id.jwkPrivate);
    const cleanName = String(name || prefs.following[cleanId]?.name || prefs.vouches[cleanId]?.name || formatShortId(cleanId)).trim().slice(0, 48);
    const createdAt = Math.floor(Date.now() / 1000);
    const msg = ["feed-social-vouch-v1", cleanId, String(w), cleanName, String(createdAt), id.pubKey].join("\n");
    const sig = await signMessage(privKey, msg);

    const resp = await fetch(`${base}/api/social/vouch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetPubId: cleanId,
        weight: w,
        targetName: cleanName,
        createdAt,
        pubKey: id.pubKey,
        sig,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);

    if (w === 0) {
      delete prefs.vouches[cleanId];
    } else {
      delete prefs.muted[cleanId];
      delete prefs.dismissedRequests[cleanId];
      prefs.vouches[cleanId] = { pubId: cleanId, name: cleanName, weight: w, updatedAt: Date.now() };
      if (!prefs.following[cleanId]) {
        prefs.following[cleanId] = { pubId: cleanId, name: cleanName, pubKey: "", addedAt: Date.now() };
      }
    }
    savePrefs();
    threadCache.clear();
    wotCache.fetchedAt = 0;
    await fetchWotGraph({ force: true });
    return data.vouch;
  }

  function dismissIncomingRequest(pubId) {
    const cleanId = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    if (cleanId.length < 8) return false;
    prefs.dismissedRequests[cleanId] = Date.now();
    savePrefs();
    return true;
  }

  async function fetchWotGraph({ force = false } = {}) {
    if (!prefs.enabled) return wotCache;
    const base = getRelayBase();
    const id = getIdentitySync();
    if (!base || !id) return wotCache;
    if (!force && wotCache.root === id.pubId && Date.now() - wotCache.fetchedAt < 20000) {
      return wotCache;
    }
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch(`${base}/api/social/wot?root=${encodeURIComponent(id.pubId)}`, { headers });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.ok) {
        wotCache = {
          root: data.root || id.pubId,
          nodes: data.nodes || {},
          myVouches: Array.isArray(data.myVouches) ? data.myVouches : [],
          mutualIds: Array.isArray(data.mutualIds) ? data.mutualIds : [],
          incomingRequests: Array.isArray(data.incomingRequests) ? data.incomingRequests : [],
          fetchedAt: Date.now(),
        };
        const nextVouches = {};
        for (const v of wotCache.myVouches) {
          nextVouches[v.pubId] = {
            pubId: v.pubId,
            name: v.name || formatShortId(v.pubId),
            weight: v.weight || 1,
            mutual: !!v.mutual,
            updatedAt: Date.now(),
          };
        }
        prefs.vouches = nextVouches;
        savePrefs();
      }
    } catch {}
    return wotCache;
  }

  function getWotSummarySync() {
    const nodes = wotCache.nodes || {};
    let deg1 = 0;
    let deg2 = 0;
    let deg3 = 0;
    for (const info of Object.values(nodes)) {
      if (info?.degree === 1) deg1++;
      else if (info?.degree === 2) deg2++;
      else if (info?.degree === 3) deg3++;
    }
    const mutualSet = new Set(wotCache.mutualIds || []);
    const incomingRequests = (wotCache.incomingRequests || []).filter(
      (req) => !prefs.muted[req.pubId] && !prefs.dismissedRequests[req.pubId] && !prefs.vouches[req.pubId]
    );
    return {
      deg1,
      deg2,
      deg3,
      mutualCount: mutualSet.size,
      mutualSet,
      incomingRequests,
      nodes,
      myVouches: wotCache.myVouches || [],
    };
  }

  async function filterAndVerifyPosts(rawPosts) {
    const myId = getIdentitySync()?.pubId || "";
    const visible = [];
    let hiddenBurners = 0;
    let hiddenOutside = 0;
    let hiddenMuted = 0;
    let invalidSigs = 0;

    for (const p of rawPosts || []) {
      const okSig = await verifyPostSignature(p);
      if (!okSig) {
        invalidSigs++;
        continue;
      }
      if (prefs.muted[p.pubId]) {
        hiddenMuted++;
        continue;
      }
      const isSelf = !!(myId && p.pubId === myId);
      const isSilentFollowed = !!prefs.following[p.pubId];
      const localVouch = prefs.vouches[p.pubId] || null;
      const serverWot = p.wot || (wotCache.nodes && wotCache.nodes[p.pubId]) || null;

      let effectiveDegree = null;
      let wotScore = 0;
      let wotVia = [];
      let wotViaCount = 0;
      let directWeight = localVouch ? Number(localVouch.weight || 1) : 0;
      let isMutual = !!(serverWot?.mutual || localVouch?.mutual || (wotCache.mutualIds || []).includes(p.pubId));

      if (isSelf) {
        effectiveDegree = 0;
        wotScore = 99;
        isMutual = true;
      } else if (serverWot && typeof serverWot.degree === "number") {
        effectiveDegree = serverWot.degree;
        wotScore = Number(serverWot.score || 0);
        wotVia = Array.isArray(serverWot.via) ? serverWot.via : [];
        wotViaCount = Number(serverWot.viaCount || wotVia.length || 0);
        if (serverWot.directWeight) directWeight = Number(serverWot.directWeight);
      } else if (localVouch) {
        effectiveDegree = 1;
        wotScore = localVouch.weight >= 2 ? 2.0 : 1.0;
        directWeight = localVouch.weight;
      } else if (isSilentFollowed) {
        effectiveDegree = 1;
        wotScore = 0.9;
      }

      const rf = normalizeReadFilter(prefs.readFilter);
      if (rf === "named" && p.burner) {
        hiddenBurners++;
        continue;
      }
      if (rf === "mutual") {
        if (p.burner) {
          hiddenBurners++;
          continue;
        }
        if (!isSelf && !isMutual) {
          hiddenOutside++;
          continue;
        }
      }
      if (rf === "deg1" || rf === "deg2" || rf === "deg3") {
        const maxDeg = rf === "deg1" ? 1 : rf === "deg2" ? 2 : 3;
        if (p.burner) {
          hiddenBurners++;
          continue;
        }
        if (effectiveDegree === null || effectiveDegree > maxDeg) {
          hiddenOutside++;
          continue;
        }
      }

      const displayAuthor = p.nameMasked
        ? formatShortId(p.pubId)
        : p.authorName || formatShortId(p.pubId);

      visible.push({
        ...p,
        displayAuthor,
        verified: true,
        isSelf,
        isMutual,
        isFollowed: isSilentFollowed || directWeight > 0,
        isSilentOnly: isSilentFollowed && directWeight === 0,
        directWeight,
        degree: effectiveDegree,
        wotScore,
        wotVia,
        wotViaCount,
        safeHtml: p.bodyHtml ? sanitizeSocialHtml(p.bodyHtml) : "",
      });
    }

    const tierOf = (x) => {
      if (x.burner) return 5;
      if (x.isSelf || x.isMutual || x.degree === 1) return 1;
      if (x.degree === 2) return 2;
      if (x.degree === 3) return 3;
      return 4;
    };
    visible.sort((a, b) => {
      const ta = tierOf(a);
      const tb = tierOf(b);
      if (ta !== tb) return ta - tb;
      if (ta <= 3 && Math.abs((b.wotScore || 0) - (a.wotScore || 0)) >= 0.4) {
        return (b.wotScore || 0) - (a.wotScore || 0);
      }
      return Number(b.createdAt || 0) - Number(a.createdAt || 0);
    });

    return {
      posts: visible,
      totalVerified: visible.length + hiddenBurners + hiddenOutside + hiddenMuted,
      hiddenBurners,
      hiddenUnfollowed: hiddenOutside,
      hiddenOutside,
      hiddenMuted,
      invalidSigs,
    };
  }

  async function fetchThread(targetUrl, { force = false } = {}) {
    if (!prefs.enabled) return { posts: [], disabled: true, hiddenBurners: 0, hiddenOutside: 0, hiddenUnfollowed: 0, hiddenMuted: 0 };
    const canon = canonicalizeTargetUrl(targetUrl);
    const base = getRelayBase();
    if (!canon || !base) return { posts: [], hiddenBurners: 0, hiddenOutside: 0, hiddenUnfollowed: 0, hiddenMuted: 0 };

    const cached = threadCache.get(canon);
    if (!force && cached && Date.now() - cached.fetchedAt < 15000) {
      return await filterAndVerifyPosts(cached.rawPosts);
    }
    const headers = await getAuthHeaders();
    const resp = await fetch(`${base}/api/social/thread?url=${encodeURIComponent(canon)}&include_burners=1&limit=60`, { headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    threadCache.set(canon, { fetchedAt: Date.now(), rawPosts: data.posts || [] });
    return await filterAndVerifyPosts(data.posts || []);
  }

  async function fetchSocialFeed() {
    if (!prefs.enabled) return [];
    const base = getRelayBase();
    if (!base) return [];
    await fetchWotGraph({ force: false });
    const params = new URLSearchParams({ limit: "50" });
    const rf = normalizeReadFilter(prefs.readFilter);
    if (rf !== "all") params.set("include_burners", "0");
    const headers = await getAuthHeaders();
    const resp = await fetch(`${base}/api/social/feed?${params.toString()}`, { headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) return [];
    const res = await filterAndVerifyPosts(data.posts || []);
    return res.posts;
  }

  /* ==================== 5. SILENT FOLLOW / MUTE / SHARE LINKS ==================== */
  function followPerson({ pubId, name, pubKey = "" }) {
    const cleanId = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    if (cleanId.length < 8) return false;
    delete prefs.muted[cleanId];
    prefs.following[cleanId] = {
      pubId: cleanId,
      name: String(name || `Feed-${cleanId.slice(0, 4)}`).trim().slice(0, 48),
      pubKey: String(pubKey || ""),
      addedAt: Date.now(),
    };
    savePrefs();
    return true;
  }

  function unfollowPerson(pubId) {
    if (prefs.following[pubId]) {
      delete prefs.following[pubId];
      savePrefs();
      return true;
    }
    return false;
  }

  function mutePerson({ pubId, name = "" }) {
    const cleanId = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    if (cleanId.length < 8) return false;
    delete prefs.following[cleanId];
    prefs.muted[cleanId] = { pubId: cleanId, name: String(name || cleanId.slice(0, 6)).slice(0, 48), mutedAt: Date.now() };
    savePrefs();
    return true;
  }

  function unmutePerson(pubId) {
    if (prefs.muted[pubId]) {
      delete prefs.muted[pubId];
      savePrefs();
      return true;
    }
    return false;
  }

  function setReadFilter(mode) {
    prefs.readFilter = normalizeReadFilter(mode);
    savePrefs();
  }

  function setDefaultVisibility({ nameVisibility, contentVisibility, mediaVisibility }) {
    if (nameVisibility !== undefined) prefs.defaultNameVis = normalizeVis(nameVisibility);
    if (contentVisibility !== undefined) prefs.defaultContentVis = normalizeVis(contentVisibility);
    if (mediaVisibility !== undefined) prefs.defaultMediaVis = normalizeVis(mediaVisibility);
    savePrefs();
  }

  function setEnabled(flag) {
    prefs.enabled = !!flag;
    savePrefs();
  }

  function setRelayUrl(url) {
    prefs.relayUrl = String(url || "").trim().replace(/\/+$/, "");
    threadCache.clear();
    wotCache.fetchedAt = 0;
    savePrefs();
  }

  function buildFollowLink(identity) {
    if (!identity || !identity.pubId) return "";
    const payload = { pubId: identity.pubId, name: identity.name || "", pubKey: identity.pubKey || "" };
    const encoded = b64uEncode(new TextEncoder().encode(JSON.stringify(payload)));
    const base = window.location ? `${window.location.origin}${window.location.pathname}` : "https://feed.aethelburg.network/";
    return `${base}#follow=${encoded}`;
  }

  function parseFollowInput(rawInput) {
    const s = String(rawInput || "").trim();
    if (!s) return null;
    const m = s.match(/#follow=([A-Za-z0-9_-]+)/);
    if (m) {
      try {
        const obj = JSON.parse(new TextDecoder().decode(b64uDecode(m[1])));
        if (obj && obj.pubId) return { pubId: obj.pubId, name: obj.name || "", pubKey: obj.pubKey || "" };
      } catch {}
    }
    const mu = s.match(/#u=([A-Za-z0-9_-]+)/);
    if (mu) {
      const uid = mu[1].trim().toLowerCase();
      if (/^[a-f0-9]{8,16}$/.test(uid)) {
        return { pubId: uid.slice(0, 12), name: `Feed-${uid.slice(0, 4)}`, pubKey: "" };
      }
    }
    const cleanHex = s.replace(/[·:\s-]/g, "").toLowerCase();
    if (/^[a-f0-9]{8,16}$/.test(cleanHex)) {
      return { pubId: cleanHex.slice(0, 12), name: `Feed-${cleanHex.slice(0, 4)}`, pubKey: "" };
    }
    return null;
  }

  function atomFeedUrl(pubId) {
    const base = getRelayBase();
    if (!base || !pubId) return "";
    return `${base}/api/social/atom/${encodeURIComponent(pubId)}.xml`;
  }

  /* ==================== 5. USER-SPACE PORTFOLIO, GRID-LOCK & CUSTOM CARD BACKS (v67) ==================== */
  const PROFILE_KEY = "feed_social_profile_v1";
  const CARD_BACK_PATTERNS = [
    { id: "grid", de: "Raster", en: "Grid" },
    { id: "dots", de: "Punkte", en: "Dots" },
    { id: "hatch", de: "Schraffur", en: "Hatch" },
    { id: "frame", de: "Rahmen", en: "Frame" },
    { id: "solid", de: "Plan", en: "Solid" },
  ];
  const CARD_BACK_FONTS = [
    { id: "mono", de: "Mono", en: "Mono" },
    { id: "serif", de: "Serif", en: "Serif" },
    { id: "sans", de: "Grotesk", en: "Sans" },
  ];
  const CARD_BACK_TONES = [
    { id: "paper", label: "Papier", bg: "#f5f4f0", ink: "#1a1a1a" },
    { id: "chalk", label: "Weiß", bg: "#ffffff", ink: "#111111" },
    { id: "graphite", label: "Graphit", bg: "#202124", ink: "#f2f0ea" },
    { id: "obsidian", label: "Schwarz", bg: "#111111", ink: "#ffffff" },
    { id: "moss", label: "Wald", bg: "#1e332c", ink: "#e8eee9" },
    { id: "clay", label: "Ton", bg: "#5a3428", ink: "#f5efe8" },
  ];

  function canonicalJson(obj) {
    if (obj === null || typeof obj !== "object") return JSON.stringify(obj);
    if (Array.isArray(obj)) return "[" + obj.map(canonicalJson).join(",") + "]";
    const keys = Object.keys(obj).sort();
    return "{" + keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",") + "}";
  }

  function sanitizeCardBackLocal(raw) {
    const d = raw && typeof raw === "object" ? raw : {};
    const validPats = new Set(["grid", "dots", "hatch", "frame", "solid", "image"]);
    const pat = validPats.has(String(d.pattern || "").toLowerCase()) ? String(d.pattern).toLowerCase() : "grid";
    const validFonts = new Set(["mono", "serif", "sans"]);
    const font = validFonts.has(String(d.font || "").toLowerCase()) ? String(d.font).toLowerCase() : "mono";
    const hexRe = /^#[0-9a-fA-F]{6}$/;
    const bg = hexRe.test(String(d.bg || "")) ? String(d.bg).toLowerCase() : "#f5f4f0";
    const ink = hexRe.test(String(d.ink || "")) ? String(d.ink).toLowerCase() : "#1a1a1a";
    const monogram = String(d.monogram || "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 6);
    const imageUrl = String(d.imageUrl || "").trim();
    const safeImg = /^(https?:\/\/|data:image\/(png|jpeg|webp|gif);base64,)/i.test(imageUrl) && imageUrl.length <= 160000 ? imageUrl : "";
    return { pattern: pat, font, bg, ink, monogram, imageUrl: safeImg };
  }

  function sanitizeLayoutLocal(raw) {
    if (!raw || typeof raw !== "object") return {};
    const out = {};
    for (const [k, v] of Object.entries(raw).slice(0, 120)) {
      const ck = String(k || "").replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 80);
      if (!ck || !v || typeof v !== "object") continue;
      const gx = Math.max(-24, Math.min(24, Math.round(Number(v.gx || 0))));
      const gy = Math.max(-24, Math.min(24, Math.round(Number(v.gy || 0))));
      if (Number.isFinite(gx) && Number.isFinite(gy)) out[ck] = { gx, gy };
    }
    return out;
  }

  function defaultLocalProfile() {
    const id = getIdentitySync();
    return {
      bio: "",
      cardBack: sanitizeCardBackLocal({ pattern: "grid", bg: "#f5f4f0", ink: "#1a1a1a", monogram: (id?.name || "FD").slice(0, 2).toUpperCase() }),
      gridLock: true,
      showLockedBacks: true,
      layout: {},
    };
  }

  function getLocalProfile() {
    try {
      const raw = JSON.parse(localStorage.getItem(PROFILE_KEY) || "null");
      if (raw && typeof raw === "object") {
        const def = defaultLocalProfile();
        return {
          bio: String(raw.bio || "").slice(0, 240),
          cardBack: sanitizeCardBackLocal(raw.cardBack || def.cardBack),
          gridLock: raw.gridLock !== false,
          showLockedBacks: raw.showLockedBacks !== false,
          layout: sanitizeLayoutLocal(raw.layout || {}),
        };
      }
    } catch {}
    return defaultLocalProfile();
  }

  function saveLocalProfile(patch) {
    const cur = getLocalProfile();
    const next = {
      bio: patch.bio !== undefined ? String(patch.bio || "").slice(0, 240) : cur.bio,
      cardBack: patch.cardBack !== undefined ? sanitizeCardBackLocal({ ...cur.cardBack, ...patch.cardBack }) : cur.cardBack,
      gridLock: patch.gridLock !== undefined ? !!patch.gridLock : cur.gridLock,
      showLockedBacks: patch.showLockedBacks !== undefined ? !!patch.showLockedBacks : cur.showLockedBacks,
      layout: patch.layout !== undefined ? sanitizeLayoutLocal(patch.layout) : cur.layout,
    };
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(next)); } catch {}
    return next;
  }

  async function publishProfile(override = {}) {
    const base = getRelayBase();
    if (!base) throw new Error(T("Kein Social-Relay konfiguriert", "No social relay configured"));
    const id = await ensureIdentity();
    const prof = saveLocalProfile(override);
    const displayName = String(override.displayName || id.name || "").trim().slice(0, 48);
    const updatedAt = Math.floor(Date.now() / 1000);
    const cb = sanitizeCardBackLocal(prof.cardBack);
    const lay = sanitizeLayoutLocal(prof.layout);
    const msg = [
      "feed-social-profile-v1",
      displayName,
      prof.bio,
      canonicalJson(cb),
      prof.gridLock ? "1" : "0",
      prof.showLockedBacks ? "1" : "0",
      canonicalJson(lay),
      String(updatedAt),
      id.pubKey,
    ].join("\n");
    const privKey = await importPrivateJwk(id.jwkPrivate);
    const sig = await signMessage(privKey, msg);
    const resp = await fetch(`${base}/api/social/profile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        displayName,
        bio: prof.bio,
        cardBack: cb,
        gridLock: prof.gridLock,
        showLockedBacks: prof.showLockedBacks,
        layout: lay,
        updatedAt,
        pubKey: id.pubKey,
        sig,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    return data.profile;
  }

  async function fetchUserSpace(pubId, { limit = 80 } = {}) {
    const base = getRelayBase();
    if (!base) throw new Error(T("Kein Social-Relay konfiguriert", "No social relay configured"));
    const cleanId = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    if (cleanId.length < 8) throw new Error("Invalid pubId");
    const headers = await getAuthHeaders();
    const resp = await fetch(`${base}/api/social/space?pubId=${encodeURIComponent(cleanId)}&limit=${limit}`, { headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    const posts = [];
    for (const p of data.posts || []) {
      if (p.locked) {
        posts.push(p);
      } else {
        const verified = await verifyPostSignature(p);
        posts.push({ ...p, verified, bodyHtml: p.bodyHtml ? sanitizeSocialHtml(p.bodyHtml) : "" });
      }
    }
    return {
      profile: data.profile,
      viewerPubId: data.viewerPubId || null,
      viewerWot: data.viewerWot || null,
      posts,
      lockedCount: Number(data.lockedCount || 0),
    };
  }

  function buildUserSpaceLink(pubIdOrIdentity) {
    const pid = typeof pubIdOrIdentity === "string" ? pubIdOrIdentity : pubIdOrIdentity?.pubId || "";
    if (!pid) return "";
    const base = window.location ? `${window.location.origin}${window.location.pathname}` : "https://feed.aethelburg.network/";
    return `${base}#u=${encodeURIComponent(pid)}`;
  }

  function renderCardBackHtml(cardBack, { badgeText = "", subtitle = "", countText = "" } = {}) {
    const cb = sanitizeCardBackLocal(cardBack);
    const escLocal = (s) =>
      String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    const styleVars = `--cb-bg:${cb.bg};--cb-ink:${cb.ink};`;
    const imgStyle = cb.pattern === "image" && cb.imageUrl ? `background-image:url('${cb.imageUrl.replace(/'/g, "%27")}');background-size:cover;background-position:center;` : "";
    return `
      <div class="card-back-face is-pat-${escLocal(cb.pattern)} is-font-${escLocal(cb.font || "mono")}" style="${styleVars}${imgStyle}">
        <div class="card-back-inner">
          ${badgeText ? `<span class="card-back-badge mono">${escLocal(badgeText)}</span>` : ""}
          ${cb.monogram ? `<div class="card-back-mono">${escLocal(cb.monogram)}</div>` : `<div class="card-back-mark" aria-hidden="true"></div>`}
          ${subtitle ? `<div class="card-back-sub">${escLocal(subtitle)}</div>` : ""}
          ${countText ? `<div class="card-back-cnt mono">${escLocal(countText)}</div>` : ""}
        </div>
      </div>`;
  }

  function exportBackupState() {
    return {
      identity: getIdentitySync(),
      prefs: JSON.parse(JSON.stringify(prefs)),
      profile: getLocalProfile(),
    };
  }

  function getFriendGroups() {
    prefs.groups = normalizeFriendGroups(prefs.groups);
    return Object.fromEntries(Object.entries(prefs.groups).map(([k, v]) => [k, [...v]]));
  }

  function createFriendGroup(rawName) {
    const name = String(rawName || "").trim().slice(0, 28);
    if (!name) return false;
    prefs.groups = normalizeFriendGroups(prefs.groups);
    if (!prefs.groups[name]) {
      prefs.groups[name] = [];
      savePrefs();
      return true;
    }
    return false;
  }

  function deleteFriendGroup(rawName) {
    const name = String(rawName || "").trim();
    if (!name || !prefs.groups || !(name in prefs.groups)) return false;
    delete prefs.groups[name];
    savePrefs();
    return true;
  }

  function togglePeerInGroup(pubId, rawName) {
    const pid = String(pubId || "").trim();
    const name = String(rawName || "").trim().slice(0, 28);
    if (!pid || !name) return false;
    prefs.groups = normalizeFriendGroups(prefs.groups);
    const list = prefs.groups[name] || (prefs.groups[name] = []);
    const idx = list.indexOf(pid);
    if (idx >= 0) {
      list.splice(idx, 1);
      savePrefs();
      return false;
    }
    list.push(pid);
    savePrefs();
    return true;
  }

  function getGroupsForPeer(pubId) {
    const pid = String(pubId || "").trim();
    if (!pid) return [];
    const groups = normalizeFriendGroups(prefs.groups);
    return Object.entries(groups)
      .filter(([, members]) => members.includes(pid))
      .map(([name]) => name);
  }

  function importBackupState(data) {
    if (!data || typeof data !== "object") return;
    if (data.identity && data.identity.pubKey && data.identity.pubId && data.identity.jwkPrivate) {
      saveStoredIdentity(data.identity);
    }
    if (data.profile && typeof data.profile === "object") {
      saveLocalProfile(data.profile);
    }
    if (data.prefs && typeof data.prefs === "object") {
      prefs = {
        ...defaultPrefs(),
        ...data.prefs,
        readFilter: normalizeReadFilter(data.prefs.readFilter),
        defaultNameVis: normalizeVis(data.prefs.defaultNameVis),
        defaultContentVis: normalizeVis(data.prefs.defaultContentVis),
        defaultMediaVis: normalizeVis(data.prefs.defaultMediaVis),
        following: data.prefs.following && typeof data.prefs.following === "object" ? data.prefs.following : {},
        vouches: data.prefs.vouches && typeof data.prefs.vouches === "object" ? data.prefs.vouches : {},
        groups: normalizeFriendGroups(data.prefs.groups),
        muted: data.prefs.muted && typeof data.prefs.muted === "object" ? data.prefs.muted : {},
        dismissedRequests: data.prefs.dismissedRequests && typeof data.prefs.dismissedRequests === "object" ? data.prefs.dismissedRequests : {},
      };
      savePrefs();
      threadCache.clear();
      wotCache.fetchedAt = 0;
    }
  }

  window.FEED_SOCIAL = {
    CARD_BACK_PATTERNS,
    CARD_BACK_FONTS,
    CARD_BACK_TONES,
    ensureIdentity,
    getIdentitySync,
    setDisplayName,
    generateBurnerIdentity,
    formatShortId,
    formatVisLabel,
    canonicalizeTargetUrl,
    canonicalTargetForCard,
    sanitizeSocialHtml,
    stripMediaFromSocialHtml,
    verifyPostSignature,
    postToRelay,
    updatePostVisibility,
    deleteFromRelay,
    vouchPerson,
    dismissIncomingRequest,
    fetchWotGraph,
    getWotSummarySync,
    fetchThread,
    fetchSocialFeed,
    getLocalProfile,
    saveLocalProfile,
    publishProfile,
    fetchUserSpace,
    buildUserSpaceLink,
    renderCardBackHtml,
    getFriendGroups,
    createFriendGroup,
    deleteFriendGroup,
    togglePeerInGroup,
    getGroupsForPeer,
    getPrefs: () => ({
      ...prefs,
      following: { ...prefs.following },
      vouches: { ...prefs.vouches },
      groups: getFriendGroups(),
      muted: { ...prefs.muted },
      dismissedRequests: { ...prefs.dismissedRequests },
    }),
    getRelayBase,
    setReadFilter,
    setDefaultVisibility,
    setEnabled,
    setRelayUrl,
    followPerson,
    unfollowPerson,
    mutePerson,
    unmutePerson,
    buildFollowLink,
    parseFollowInput,
    atomFeedUrl,
    exportBackupState,
    importBackupState,
    clearCache: () => {
      threadCache.clear();
      wotCache.fetchedAt = 0;
    },
  };
})();
