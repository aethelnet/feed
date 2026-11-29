// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/* Feed — v60 Social Layer: WebCrypto ECDSA P-256 Identity, Disposable Burner ("Wegwerfkamera"), Receiver Filters & Signed Relay */
(function () {
  "use strict";

  const ID_KEY = "feed_social_identity_v1";
  const PREFS_KEY = "feed_social_prefs_v1";

  const T = (de, en) => (window.FEED_I18N ? window.FEED_I18N.t(de, en) : de);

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
    const dig = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(dig))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  function formatShortId(pubId) {
    const clean = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase();
    if (clean.length <= 4) return clean;
    return `${clean.slice(0, 4)}·${clean.slice(4, 8)}`;
  }

  /* ==================== 1. PREFS & PERSISTENCE ==================== */
  function defaultPrefs() {
    return {
      enabled: true,
      relayUrl: "", // "" -> same-origin /api/social/*
      readFilter: "all", // "all" | "named" (hide burners) | "following" (followed + self only)
      following: {}, // { [pubId]: { pubId, name, pubKey, addedAt } }
      muted: {}, // { [pubId]: { pubId, name, mutedAt } }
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
        readFilter: ["all", "named", "following"].includes(parsed?.readFilter) ? parsed.readFilter : "all",
        following: parsed?.following && typeof parsed.following === "object" ? parsed.following : {},
        muted: parsed?.muted && typeof parsed.muted === "object" ? parsed.muted : {},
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
    return next;
  }

  // "Wegwerfkamera": fresh single-use ECDSA P-256 keypair, never stored, cryptographically signed, zero linkability!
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

  function buildSignMessage({ kind, targetUrl, authorName, burner, title, bodyText, bodyHtml, createdAt, pubKey }) {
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
      const msg = buildSignMessage({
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

  /* ==================== 3. DEFENSE-IN-DEPTH CLIENT HTML5 SANITIZER ==================== */
  const ALLOWED_TAGS = new Set([
    "P", "BR", "STRONG", "B", "EM", "I", "U", "S", "CODE", "A", "UL", "OL", "LI",
    "BLOCKQUOTE", "ASIDE", "FIGURE", "FIGCAPTION", "H2", "H3", "H4", "HR", "DIV", "SPAN", "IMG",
    "SUP", "SUB", "BUTTON",
    "MATH", "MROW", "MI", "MN", "MO", "MFRAC", "MSUP", "MSUB", "MSUBSUP", "MSQRT", "MROOT",
    "MOVER", "MUNDER", "MUNDEROVER", "MTABLE", "MTR", "MTD", "MTEXT", "MPADDED", "MSTYLE",
  ]);
  const SAFE_IMG_DATA_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
  const SAFE_GRID_STYLE_RE = /^grid-template-columns\s*:\s*(?:minmax\(0,\s*\d+fr\)\s*){1,4};?$/;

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

  /* ==================== 4. RELAY API & RECEIVER FILTERING ==================== */
  const threadCache = new Map(); // targetUrl -> { fetchedAt, rawPosts }

  async function postToRelay({ kind = "comment", targetUrl = "", title = "", bodyText = "", bodyHtml = "", tags = [], burner = false }) {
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
      privKey = await crypto.subtle.importKey(
        "jwk",
        id.jwkPrivate,
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["sign"]
      );
      signer = { name: id.name, pubKey: id.pubKey, pubId: id.pubId, burner: false };
    }

    const canonTarget = canonicalizeTargetUrl(targetUrl);
    const cleanHtml = bodyHtml ? sanitizeSocialHtml(bodyHtml) : "";
    const cleanText = String(bodyText || "").trim().slice(0, 8000);
    const cleanTitle = String(title || "").trim().slice(0, 180);
    const createdAt = Math.floor(Date.now() / 1000);
    const msg = buildSignMessage({
      kind,
      targetUrl: canonTarget,
      authorName: signer.name,
      burner: !!signer.burner,
      title: cleanTitle,
      bodyText: cleanText,
      bodyHtml: cleanHtml,
      createdAt,
      pubKey: signer.pubKey,
    });
    const sig = await signMessage(privKey, msg);
    // Discard burner private key immediately after signing!
    privKey = null;

    const resp = await fetch(`${base}/api/social/post`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind,
        targetUrl: canonTarget,
        authorName: signer.name,
        burner: !!signer.burner,
        title: cleanTitle,
        bodyText: cleanText,
        bodyHtml: cleanHtml,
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

  async function deleteFromRelay(postId) {
    const base = getRelayBase();
    if (!base) throw new Error("No relay");
    const id = await ensureIdentity();
    const privKey = await crypto.subtle.importKey(
      "jwk",
      id.jwkPrivate,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"]
    );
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

  async function filterAndVerifyPosts(rawPosts) {
    const myId = getIdentitySync()?.pubId || "";
    const visible = [];
    let hiddenBurners = 0;
    let hiddenUnfollowed = 0;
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
      const isSelf = myId && p.pubId === myId;
      const isFollowed = !!prefs.following[p.pubId];
      if (prefs.readFilter === "named" && p.burner) {
        hiddenBurners++;
        continue;
      }
      if (prefs.readFilter === "following" && !isFollowed && !isSelf) {
        if (p.burner) hiddenBurners++;
        else hiddenUnfollowed++;
        continue;
      }
      visible.push({
        ...p,
        verified: true,
        isSelf,
        isFollowed,
        safeHtml: p.bodyHtml ? sanitizeSocialHtml(p.bodyHtml) : "",
      });
    }
    return { posts: visible, totalVerified: visible.length + hiddenBurners + hiddenUnfollowed + hiddenMuted, hiddenBurners, hiddenUnfollowed, hiddenMuted, invalidSigs };
  }

  async function fetchThread(targetUrl, { force = false } = {}) {
    if (!prefs.enabled) return { posts: [], disabled: true, hiddenBurners: 0, hiddenUnfollowed: 0, hiddenMuted: 0 };
    const canon = canonicalizeTargetUrl(targetUrl);
    const base = getRelayBase();
    if (!canon || !base) return { posts: [], hiddenBurners: 0, hiddenUnfollowed: 0, hiddenMuted: 0 };

    const cached = threadCache.get(canon);
    if (!force && cached && Date.now() - cached.fetchedAt < 15000) {
      return await filterAndVerifyPosts(cached.rawPosts);
    }
    const resp = await fetch(`${base}/api/social/thread?url=${encodeURIComponent(canon)}&include_burners=1&limit=60`);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    threadCache.set(canon, { fetchedAt: Date.now(), rawPosts: data.posts || [] });
    return await filterAndVerifyPosts(data.posts || []);
  }

  async function fetchSocialFeed() {
    if (!prefs.enabled) return [];
    const base = getRelayBase();
    if (!base) return [];
    const followIds = Object.keys(prefs.following || {});
    const myId = getIdentitySync()?.pubId;
    const params = new URLSearchParams({ limit: "40" });
    if (prefs.readFilter === "named") params.set("include_burners", "0");
    if (prefs.readFilter === "following") {
      const authors = [...followIds, ...(myId ? [myId] : [])];
      if (!authors.length) return [];
      params.set("authors", authors.join(","));
      params.set("include_burners", "0");
    }
    const resp = await fetch(`${base}/api/social/feed?${params.toString()}`);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) return [];
    const res = await filterAndVerifyPosts(data.posts || []);
    return res.posts;
  }

  /* ==================== 5. FOLLOW / MUTE / SHARE LINKS ==================== */
  function followPerson({ pubId, name, pubKey = "" }) {
    const cleanId = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    if (cleanId.length < 8) return false;
    delete prefs.muted[cleanId];
    prefs.following[cleanId] = {
      pubId: cleanId,
      name: String(name || `User ${cleanId.slice(0, 4)}`).trim().slice(0, 48),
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
    if (!["all", "named", "following"].includes(mode)) return;
    prefs.readFilter = mode;
    savePrefs();
  }

  function setEnabled(flag) {
    prefs.enabled = !!flag;
    savePrefs();
  }

  function setRelayUrl(url) {
    prefs.relayUrl = String(url || "").trim().replace(/\/+$/, "");
    threadCache.clear();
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

  function exportBackupState() {
    return {
      identity: getIdentitySync(),
      prefs: JSON.parse(JSON.stringify(prefs)),
    };
  }

  function importBackupState(data) {
    if (!data || typeof data !== "object") return;
    if (data.identity && data.identity.pubKey && data.identity.pubId && data.identity.jwkPrivate) {
      saveStoredIdentity(data.identity);
    }
    if (data.prefs && typeof data.prefs === "object") {
      prefs = {
        ...defaultPrefs(),
        ...data.prefs,
        readFilter: ["all", "named", "following"].includes(data.prefs.readFilter) ? data.prefs.readFilter : "all",
        following: data.prefs.following && typeof data.prefs.following === "object" ? data.prefs.following : {},
        muted: data.prefs.muted && typeof data.prefs.muted === "object" ? data.prefs.muted : {},
      };
      savePrefs();
      threadCache.clear();
    }
  }

  window.FEED_SOCIAL = {
    ensureIdentity,
    getIdentitySync,
    setDisplayName,
    generateBurnerIdentity,
    formatShortId,
    canonicalizeTargetUrl,
    canonicalTargetForCard,
    sanitizeSocialHtml,
    verifyPostSignature,
    postToRelay,
    deleteFromRelay,
    fetchThread,
    fetchSocialFeed,
    getPrefs: () => ({ ...prefs, following: { ...prefs.following }, muted: { ...prefs.muted } }),
    getRelayBase,
    setReadFilter,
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
    clearCache: () => threadCache.clear(),
  };
})();
