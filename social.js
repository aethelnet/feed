// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/* Feed — v63 Social Layer: WebCrypto ECDSA P-256 Identity, Mutual Friends & Requests, 1st–3rd Degree Web of Trust, Separate Content/Photo/Name Gates (v3 Commitments) & Wegwerf-ID */
(function () {
  "use strict";

  const ID_KEY = "feed_social_identity_v1";
  const PREFS_KEY = "feed_social_prefs_v1";
  const LOCK_KEY = "feed_device_lock_v1";
  const LOCK_PBKDF2_ITERS = 210000;

  // In-RAM only device passphrase-lock state (private keys & contacts never touch plaintext localStorage while enabled!)
  let _lockAesKey = null;
  let _lockSaltB64 = "";
  let _lockPersistChain = Promise.resolve();
  let _ramP2PPosts = null;
  let _ramP2PProfiles = null;
  let _ramP2POutbox = null;

  function hasDevicePassphraseLock() {
    try {
      return Boolean(localStorage.getItem(LOCK_KEY));
    } catch {
      return false;
    }
  }

  function isDeviceLocked() {
    return hasDevicePassphraseLock() && !_lockAesKey;
  }

  async function deriveDeviceLockKey(passphrase, saltBytes, iterations = LOCK_PBKDF2_ITERS) {
    if (!window.crypto?.subtle) {
      throw new Error(T("WebCrypto nicht verfügbar (HTTPS erforderlich)", "WebCrypto unavailable (HTTPS required)"));
    }
    const baseKey = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(String(passphrase || "")),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    return await crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: saltBytes,
        iterations: Math.max(100000, Number(iterations || LOCK_PBKDF2_ITERS)),
        hash: "SHA-256",
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  function purgePlaintextLockedKeys() {
    try {
      for (const k of [ID_KEY, PREFS_KEY, PEER_ENC_KEYS_KEY, PEER_ENC_KEYS_384_KEY, OWN_SEALED_RECIPS_KEY, P2P_POSTS_KEY, P2P_PROFILES_KEY, P2P_OUTBOX_KEY]) {
        localStorage.removeItem(k);
      }
    } catch {}
  }

  function scheduleEncryptedLockPersist() {
    if (!_lockAesKey || !_lockSaltB64 || !window.crypto?.subtle) return Promise.resolve();
    const keyRef = _lockAesKey;
    const saltRef = _lockSaltB64;
    const snapshot = {
      v: 1,
      identity: cachedIdentity || null,
      prefs: { ...prefs },
      peerEncKeys: { ...peerEncKeysCache },
      peerEncKeys384: { ...peerEncKeys384Cache },
      ownSealedRecips: { ...ownSealedRecipsCache },
      p2pPosts: Array.isArray(_ramP2PPosts) ? _ramP2PPosts.slice(0, 300) : [],
      p2pProfiles: _ramP2PProfiles && typeof _ramP2PProfiles === "object" ? { ..._ramP2PProfiles } : {},
      p2pOutbox: Array.isArray(_ramP2POutbox) ? _ramP2POutbox.slice(0, 60) : [],
      savedAt: Date.now(),
    };
    _lockPersistChain = _lockPersistChain
      .catch(() => {})
      .then(async () => {
        if (_lockAesKey !== keyRef) return;
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const pt = encodePaddedE2eeJson(snapshot, 4096, 1_500_000);
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, keyRef, pt));
        const env = {
          v: 1,
          kdf: "PBKDF2-SHA256",
          iter: LOCK_PBKDF2_ITERS,
          salt: saltRef,
          iv: b64uEncode(iv),
          ct: b64uEncode(ct),
        };
        try {
          localStorage.setItem(LOCK_KEY, JSON.stringify(env));
        } catch {}
        purgePlaintextLockedKeys();
      });
    return _lockPersistChain;
  }

  const T = (de, en) => (window.FEED_I18N ? window.FEED_I18N.t(de, en) : de);

  const VALID_FILTERS = new Set(["all", "named", "deg3", "deg2", "deg1", "mutual"]);
  const VALID_VIS = new Set(["all", "deg3", "deg2", "deg1", "mutual", "none"]);

  function normalizeReadFilter(raw) {
    if (raw === "following") return "deg1";
    return VALID_FILTERS.has(raw) ? raw : "all";
  }

  function normalizeVis(raw) {
    return VALID_VIS.has(raw) ? raw : "all";
  }

  function b64uEncode(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const parts = [];
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + CHUNK, bytes.length))));
    }
    return btoa(parts.join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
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
    if (v === "none") return compact ? T("Aus", "Off") : T("Aus (verborgen)", "Off (hidden)");
    if (v === "mutual") return compact ? T("Freunde", "Friends") : T("Freunde (E2EE)", "Friends (E2EE)");
    if (v === "deg1") return compact ? T("1. Grad", "1st deg") : T("1. Grad (direkt · Relay)", "1st deg (direct · relay)");
    if (v === "deg2") return compact ? T("≤ 2. Grad", "≤ 2nd deg") : T("≤ 2. Grad (Freunde v. Freunden · Relay)", "≤ 2nd deg (friends of friends · relay)");
    if (v === "deg3") return compact ? T("≤ 3. Grad", "≤ 3rd deg") : T("≤ 3. Grad (Relay)", "≤ 3rd deg (relay)");
    return compact ? T("Offen", "Public") : T("Offen", "Public");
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
      vaultRelayUrl: "",
      readFilter: "all", // "mutual" | "deg1" | "deg2" | "deg3" | "named" | "all"
      defaultNameVis: "all", // "mutual" | "deg1" | "deg2" | "deg3" | "all"
      defaultContentVis: "all",
      defaultMediaVis: "all",
      following: {}, // Silent local follows: { [pubId]: { pubId, name, pubKey, addedAt } }
      vouches: {}, // Public signed vouches: { [pubId]: { pubId, name, weight: 1|2, updatedAt } }
      aliases: {}, // Private local nicknames for contacts (never sent publicly; synced via encrypted Device Vault): { [pubId]: "Mina" }
      syncPartners: {}, // Blind persistent courier sync partners (NEVER friends, NEVER E2EE recipients!)
      groups: normalizeFriendGroups(null), // Named friend groups / circles: { [groupName]: pubId[] }
      muted: {},
      dismissedRequests: {}, // { [pubId]: dismissedAt }
    };
  }

  function loadPrefs() {
    if (hasDevicePassphraseLock()) return defaultPrefs();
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
        aliases: parsed?.aliases && typeof parsed.aliases === "object" ? parsed.aliases : {},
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
    if (hasDevicePassphraseLock()) {
      if (_lockAesKey) scheduleEncryptedLockPersist();
      return;
    }
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {}
  }

  function sanitizeRelayUrl(raw) {
    const s = String(raw || "").trim().replace(/\/+$/, "");
    if (!s || !/^https?:\/\//i.test(s)) return "";
    try {
      const u = new URL(s);
      if (u.protocol !== "http:" && u.protocol !== "https:") return "";
      return u.origin + (u.pathname && u.pathname !== "/" ? u.pathname.replace(/\/+$/, "") : "");
    } catch {
      return "";
    }
  }

  function getRelayBase() {
    const custom = sanitizeRelayUrl(prefs.relayUrl);
    if (custom) return custom;
    if (window.location && /^https?:$/i.test(window.location.protocol)) {
      return window.location.origin;
    }
    return "";
  }

  function getVaultRelayBase() {
    const customVault = sanitizeRelayUrl(prefs.vaultRelayUrl);
    if (customVault) return customVault;
    // Privacy default: keep private Device Vault on THIS server even if a public Social Relay is configured!
    if (window.location && /^https?:$/i.test(window.location.protocol)) {
      return window.location.origin;
    }
    return getRelayBase();
  }

  function getPublicShareBase() {
    const custom = sanitizeRelayUrl(prefs.relayUrl);
    if (custom) return `${custom}/`;
    if (window.location && /^https?:$/i.test(window.location.protocol)) {
      return `${window.location.origin}${window.location.pathname}`;
    }
    return "https://feed.aethelburg.network/";
  }

  /* ==================== 2. WEBCRYPTO ECDSA P-256 IDENTITY + BURNER ==================== */
  let cachedIdentity = null;
  let cachedAuthToken = null;
  let wotCache = { root: "", nodes: {}, myVouches: [], mutualIds: [], incomingRequests: [], fetchedAt: 0 };

  function loadStoredIdentity() {
    if (hasDevicePassphraseLock()) return cachedIdentity || null;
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
    if (hasDevicePassphraseLock()) {
      if (_lockAesKey) scheduleEncryptedLockPersist();
      return;
    }
    try {
      localStorage.setItem(ID_KEY, JSON.stringify(obj));
    } catch {}
  }

  async function ensureEcdhKeys(idObj) {
    if (
      idObj &&
      idObj.encPubKey &&
      idObj.encJwkPrivate &&
      idObj.encPubKey384 &&
      idObj.encJwkPrivate384
    ) {
      return idObj;
    }
    if (!window.crypto?.subtle) return idObj;
    const next = { ...idObj };
    let changed = false;
    if (!next.encPubKey || !next.encJwkPrivate) {
      const encKp = await crypto.subtle.generateKey(
        { name: "ECDH", namedCurve: "P-256" },
        true,
        ["deriveBits"]
      );
      const encPubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", encKp.publicKey));
      next.encPubKey = b64uEncode(encPubRaw);
      next.encJwkPrivate = await crypto.subtle.exportKey("jwk", encKp.privateKey);
      changed = true;
    }
    if (!next.encPubKey384 || !next.encJwkPrivate384) {
      const encKp384 = await crypto.subtle.generateKey(
        { name: "ECDH", namedCurve: "P-384" },
        true,
        ["deriveBits"]
      );
      const encPubRaw384 = new Uint8Array(await crypto.subtle.exportKey("raw", encKp384.publicKey));
      next.encPubKey384 = b64uEncode(encPubRaw384);
      next.encJwkPrivate384 = await crypto.subtle.exportKey("jwk", encKp384.privateKey);
      changed = true;
    }
    if (changed) saveStoredIdentity(next);
    return next;
  }

  async function ensureIdentity() {
    if (isDeviceLocked()) {
      throw new Error("DEVICE_LOCKED");
    }
    if (
      cachedIdentity &&
      cachedIdentity.encPubKey &&
      cachedIdentity.encJwkPrivate &&
      cachedIdentity.encPubKey384 &&
      cachedIdentity.encJwkPrivate384
    ) {
      return cachedIdentity;
    }
    const stored = loadStoredIdentity();
    if (stored) {
      const upgraded = await ensureEcdhKeys(stored);
      cachedIdentity = upgraded;
      return upgraded;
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
    const idObj = await ensureEcdhKeys({
      name: `Feed-${pubId.slice(0, 4)}`,
      pubKey,
      pubId,
      jwkPrivate,
      createdAt: Date.now(),
    });
    return idObj;
  }

  /* ==================== 2b. CLIENT-SIDE E2E ENCRYPTION (ECDH P-384/P-256 + HKDF-SHA384/256 + AES-256-GCM) ==================== */
  const E2EE_PREFIX = "FEED_E2EE_V1:";
  const PEER_ENC_KEYS_KEY = "feed_e2ee_peer_keys_v1";
  const PEER_ENC_KEYS_384_KEY = "feed_e2ee_peer_keys384_v1";
  const OWN_SEALED_RECIPS_KEY = "feed_e2ee_own_recips_v1";
  const P2P_POSTS_KEY = "feed_p2p_posts_v1";
  const P2P_PROFILES_KEY = "feed_p2p_profiles_v1";
  const P2P_OUTBOX_KEY = "feed_p2p_outbox_v1";

  let peerEncKeysCache = (() => {
    if (hasDevicePassphraseLock()) return {};
    try {
      const raw = JSON.parse(localStorage.getItem(PEER_ENC_KEYS_KEY) || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch {
      return {};
    }
  })();

  let peerEncKeys384Cache = (() => {
    if (hasDevicePassphraseLock()) return {};
    try {
      const raw = JSON.parse(localStorage.getItem(PEER_ENC_KEYS_384_KEY) || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch {
      return {};
    }
  })();

  let ownSealedRecipsCache = (() => {
    if (hasDevicePassphraseLock()) return {};
    try {
      const raw = JSON.parse(localStorage.getItem(OWN_SEALED_RECIPS_KEY) || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch {
      return {};
    }
  })();

  function recordOwnSealedRecipients(ephemAnchor, recipientIds) {
    const key = String(ephemAnchor || "").trim().slice(0, 48);
    const list = Array.from(new Set((recipientIds || []).map((x) => String(x || "").trim()).filter(Boolean)));
    if (!key || !list.length) return;
    ownSealedRecipsCache[key] = list;
    const keys = Object.keys(ownSealedRecipsCache);
    if (keys.length > 400) {
      for (const oldKey of keys.slice(0, keys.length - 400)) {
        delete ownSealedRecipsCache[oldKey];
      }
    }
    if (hasDevicePassphraseLock()) {
      if (_lockAesKey) scheduleEncryptedLockPersist();
    } else {
      try { localStorage.setItem(OWN_SEALED_RECIPS_KEY, JSON.stringify(ownSealedRecipsCache)); } catch {}
    }
  }

  function registerPeerEncKey(pubId, encPubKey) {
    const pid = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    const ek = String(encPubKey || "").trim();
    if (pid.length < 8 || ek.length < 60) return false;
    if (peerEncKeysCache[pid] === ek) return true;
    peerEncKeysCache[pid] = ek;
    if (hasDevicePassphraseLock()) {
      if (_lockAesKey) scheduleEncryptedLockPersist();
    } else {
      try { localStorage.setItem(PEER_ENC_KEYS_KEY, JSON.stringify(peerEncKeysCache)); } catch {}
    }
    return true;
  }

  function registerPeerEncKey384(pubId, encPubKey384) {
    const pid = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    const ek = String(encPubKey384 || "").trim();
    if (pid.length < 8 || ek.length < 120) return false;
    try {
      const raw = b64uDecode(ek);
      if (raw.length !== 97 || raw[0] !== 0x04) return false;
    } catch {
      return false;
    }
    if (peerEncKeys384Cache[pid] === ek) return true;
    peerEncKeys384Cache[pid] = ek;
    if (hasDevicePassphraseLock()) {
      if (_lockAesKey) scheduleEncryptedLockPersist();
    } else {
      try { localStorage.setItem(PEER_ENC_KEYS_384_KEY, JSON.stringify(peerEncKeys384Cache)); } catch {}
    }
    return true;
  }

  function getPeerEncKey(pubId) {
    const pid = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    return peerEncKeysCache[pid] || "";
  }

  function getPeerEncKey384(pubId) {
    const pid = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    return peerEncKeys384Cache[pid] || "";
  }

  function markLocalPeerPaired(pubId, name = "", pubKey = "", encPubKey = "", encPubKey384 = "") {
    const cleanId = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    if (cleanId.length < 8) return false;
    if (encPubKey) registerPeerEncKey(cleanId, encPubKey);
    if (encPubKey384) registerPeerEncKey384(cleanId, encPubKey384);
    if (prefs.syncPartners && prefs.syncPartners[cleanId]) {
      delete prefs.syncPartners[cleanId];
    }
    const prev = prefs.vouches[cleanId] || {};
    prefs.vouches[cleanId] = {
      pubId: cleanId,
      name: String(name || prev.name || prefs.following[cleanId]?.name || formatShortId(cleanId)).trim().slice(0, 48),
      weight: Math.max(1, Number(prev.weight || 2)),
      mutual: true,
      localPaired: true,
      updatedAt: Date.now(),
    };
    if (!prefs.following[cleanId]) {
      prefs.following[cleanId] = {
        pubId: cleanId,
        name: prefs.vouches[cleanId].name,
        pubKey: String(pubKey || ""),
        addedAt: Date.now(),
      };
    } else if (pubKey && !prefs.following[cleanId].pubKey) {
      prefs.following[cleanId].pubKey = String(pubKey);
    }
    savePrefs();
    return true;
  }

  function addSyncPartner({ pubId, name = "", pubKey = "" } = {}) {
    const cleanId = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    if (cleanId.length < 8) return false;
    const myId = getIdentitySync();
    if (myId && myId.pubId === cleanId) return false;
    // If already a mutual friend, keep them in Friends rather than duplicating in Sync-Only
    if (prefs.vouches && prefs.vouches[cleanId]) return false;
    if (!prefs.syncPartners || typeof prefs.syncPartners !== "object") prefs.syncPartners = {};
    const prev = prefs.syncPartners[cleanId] || {};
    prefs.syncPartners[cleanId] = {
      pubId: cleanId,
      name: String(name || prev.name || formatShortId(cleanId)).trim().slice(0, 48),
      pubKey: String(pubKey || prev.pubKey || ""),
      addedAt: prev.addedAt || Date.now(),
      lastSyncedAt: Date.now(),
    };
    savePrefs();
    return true;
  }

  function removeSyncPartner(pubId) {
    const cleanId = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    if (!cleanId || !prefs.syncPartners || !prefs.syncPartners[cleanId]) return false;
    delete prefs.syncPartners[cleanId];
    savePrefs();
    return true;
  }

  function getSyncPartners() {
    const raw = prefs.syncPartners && typeof prefs.syncPartners === "object" ? prefs.syncPartners : {};
    return Object.values(raw)
      .filter((p) => p && p.pubId && !(prefs.vouches && prefs.vouches[p.pubId]))
      .sort((a, b) => Number(b.lastSyncedAt || 0) - Number(a.lastSyncedAt || 0));
  }

  function getMutualEncKeys() {
    const out = {};
    const myId = getIdentitySync();
    if (myId && myId.pubId && myId.encPubKey) out[myId.pubId] = myId.encPubKey;
    const sum = getWotSummarySync();
    for (const pid of sum.mutualSet || []) {
      const ek = getPeerEncKey(pid);
      if (ek) out[pid] = ek;
    }
    for (const [pid, v] of Object.entries(prefs.vouches || {})) {
      if (v && (v.mutual || v.localPaired)) {
        const ek = getPeerEncKey(pid);
        if (ek) out[pid] = ek;
      }
    }
    if (window.FEED_P2P && typeof window.FEED_P2P.getStatus === "function") {
      try {
        for (const p of window.FEED_P2P.getStatus().peers || []) {
          // STRICT SECURITY: NEVER include blind courier or one-time sync peers as E2EE recipients!
          if (p && p.pubId && p.mode === "friend") {
            const ek = getPeerEncKey(p.pubId);
            if (ek) out[p.pubId] = ek;
          }
        }
      } catch {}
    }
    return out;
  }

  async function deriveWrapAesKey(privateEcdhKey, publicEcdhRawBytes, saltBytes, infoStr) {
    const peerPub = await crypto.subtle.importKey(
      "raw",
      publicEcdhRawBytes,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      []
    );
    const sharedBits = await crypto.subtle.deriveBits(
      { name: "ECDH", public: peerPub },
      privateEcdhKey,
      256
    );
    const hkdfBase = await crypto.subtle.importKey("raw", sharedBits, "HKDF", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: saltBytes,
        info: new TextEncoder().encode(infoStr),
      },
      hkdfBase,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function deriveSealedSlotMaterial(
    privateEcdhKey,
    publicEcdhRawBytes,
    saltBytes,
    { curve = "P-256", hash = "SHA-256", versionPrefix = "feed-e2ee-v2" } = {}
  ) {
    const bitLen = curve === "P-384" ? 384 : 256;
    const peerPub = await crypto.subtle.importKey(
      "raw",
      publicEcdhRawBytes,
      { name: "ECDH", namedCurve: curve },
      false,
      []
    );
    const sharedBits = await crypto.subtle.deriveBits(
      { name: "ECDH", public: peerPub },
      privateEcdhKey,
      bitLen
    );
    const hkdfBase = await crypto.subtle.importKey("raw", sharedBits, "HKDF", false, ["deriveKey", "deriveBits"]);
    const wrapKey = await crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash,
        salt: saltBytes,
        info: new TextEncoder().encode(`${versionPrefix}:wrap`),
      },
      hkdfBase,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
    const tagBuf = await crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash,
        salt: saltBytes,
        info: new TextEncoder().encode(`${versionPrefix}:tag`),
      },
      hkdfBase,
      64
    );
    const tagBytes = new Uint8Array(tagBuf);
    return { wrapKey, tagBytes, tag: b64uEncode(tagBytes) };
  }

  function shuffleArrayCrypto(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const r = new Uint32Array(1);
      crypto.getRandomValues(r);
      const j = r[0] % (i + 1);
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function encodePaddedE2eeJson(plainObj, blockBytes = 2048, maxPaddedBytes = 64000) {
    const raw = new TextEncoder().encode(JSON.stringify(plainObj));
    if (!blockBytes || blockBytes < 64 || raw.length >= maxPaddedBytes) return raw;
    const target = Math.min(maxPaddedBytes, Math.ceil((raw.length + 1) / blockBytes) * blockBytes);
    if (target <= raw.length) return raw;
    // Trailing ASCII spaces are 100% valid RFC 8259 JSON (backwards-compatible with every old & new client!)
    const padded = new Uint8Array(target);
    padded.set(raw, 0);
    padded.fill(0x20, raw.length);
    return padded;
  }

  async function encryptEnvelopeV1(plainObj, recipientsMap, { padBlockBytes = 2048, recipientsMap384 = null, preferP384 = true } = {}) {
    if (!window.crypto?.subtle) throw new Error("WebCrypto unavailable");
    const myId = getIdentitySync();
    const rec384Input = recipientsMap384 && typeof recipientsMap384 === "object" ? recipientsMap384 : {};
    const allPids = Array.from(new Set([...Object.keys(recipientsMap || {}), ...Object.keys(rec384Input)])).filter(Boolean);
    const p384Targets = [];
    const p256Targets = [];
    const sealedPids = [];

    for (const pid of allPids) {
      let ek384 = "";
      if (preferP384) {
        const cand384 = String(
          rec384Input[pid] ||
            (myId && myId.pubId === pid ? myId.encPubKey384 : "") ||
            getPeerEncKey384(pid) ||
            ""
        ).trim();
        if (cand384.length >= 120) {
          try {
            const raw384 = b64uDecode(cand384);
            if (raw384.length === 97 && raw384[0] === 0x04) ek384 = cand384;
          } catch {}
        }
      }
      if (ek384) {
        p384Targets.push([pid, ek384]);
        sealedPids.push(pid);
        continue;
      }
      const ek256 = String((recipientsMap && recipientsMap[pid]) || "").trim();
      if (ek256.length >= 60) {
        try {
          const raw256 = b64uDecode(ek256);
          if (raw256.length === 65 && raw256[0] === 0x04) {
            p256Targets.push([pid, ek256]);
            sealedPids.push(pid);
          }
        } catch {}
      }
    }
    if (!p384Targets.length && !p256Targets.length) throw new Error("No E2EE recipients with encPubKey");

    const cekRaw = crypto.getRandomValues(new Uint8Array(32));
    const cekKey = await crypto.subtle.importKey("raw", cekRaw, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const maxPad = padBlockBytes <= 512 ? 4096 : 64000;
    const ptBytes = encodePaddedE2eeJson(plainObj, padBlockBytes, maxPad);
    const ctBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cekKey, ptBytes);

    // v3 Sealed Recipients (ECDH P-384 + HKDF-SHA-384 + AES-256-GCM; seamless P-256 fallback only for non-upgraded peers).
    // Zero pubIds in envelope, ephemeral unlinkable 64-bit per-message slot tags bound as AAD,
    // power-of-2 chaff slot padding (min 4), and CSPRNG Fisher-Yates shuffle!
    const slots = [];
    let ephem384B64 = "";
    let ephem256B64 = "";

    if (p384Targets.length) {
      const ephemKp384 = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-384" }, true, ["deriveBits"]);
      const ephemPubRaw384 = new Uint8Array(await crypto.subtle.exportKey("raw", ephemKp384.publicKey));
      ephem384B64 = b64uEncode(ephemPubRaw384);
      for (const [, peerEnc384B64u] of p384Targets) {
        try {
          const peerPubRaw = b64uDecode(peerEnc384B64u);
          const { wrapKey, tagBytes, tag } = await deriveSealedSlotMaterial(ephemKp384.privateKey, peerPubRaw, iv, {
            curve: "P-384",
            hash: "SHA-384",
            versionPrefix: "feed-e2ee-v3",
          });
          const wiv = crypto.getRandomValues(new Uint8Array(12));
          const wrappedBuf = await crypto.subtle.encrypt(
            { name: "AES-GCM", iv: wiv, additionalData: tagBytes },
            wrapKey,
            cekRaw
          );
          slots.push({ t: tag, wiv: b64uEncode(wiv), w: b64uEncode(wrappedBuf) });
        } catch {}
      }
    }

    if (p256Targets.length) {
      const ephemKp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
      const ephemPubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", ephemKp.publicKey));
      ephem256B64 = b64uEncode(ephemPubRaw);
      for (const [, peerEncB64u] of p256Targets) {
        try {
          const peerPubRaw = b64uDecode(peerEncB64u);
          const { wrapKey, tagBytes, tag } = await deriveSealedSlotMaterial(ephemKp.privateKey, peerPubRaw, iv, {
            curve: "P-256",
            hash: "SHA-256",
            versionPrefix: "feed-e2ee-v2",
          });
          const wiv = crypto.getRandomValues(new Uint8Array(12));
          const wrappedBuf = await crypto.subtle.encrypt(
            { name: "AES-GCM", iv: wiv, additionalData: tagBytes },
            wrapKey,
            cekRaw
          );
          slots.push({ t: tag, wiv: b64uEncode(wiv), w: b64uEncode(wrappedBuf) });
        } catch {}
      }
    }

    if (!slots.length) throw new Error("E2EE key wrap failed for all recipients");

    // Pad with cryptographically indistinguishable chaff slots up to next power-of-2 bucket (min 4)
    let bucket = 4;
    while (bucket < slots.length) bucket *= 2;
    while (slots.length < bucket) {
      slots.push({
        t: b64uEncode(crypto.getRandomValues(new Uint8Array(8))),
        wiv: b64uEncode(crypto.getRandomValues(new Uint8Array(12))),
        w: b64uEncode(crypto.getRandomValues(new Uint8Array(48))),
      });
    }
    shuffleArrayCrypto(slots);

    const anchor = ephem384B64 || ephem256B64;
    if (anchor) recordOwnSealedRecipients(anchor, sealedPids);

    const wireEnv = ephem384B64
      ? {
          v: 3,
          ephem384: ephem384B64,
          ...(ephem256B64 ? { ephem: ephem256B64 } : {}),
          iv: b64uEncode(iv),
          ct: b64uEncode(ctBuf),
          slots,
        }
      : {
          v: 2,
          ephem: ephem256B64,
          iv: b64uEncode(iv),
          ct: b64uEncode(ctBuf),
          slots,
        };

    return E2EE_PREFIX + JSON.stringify(wireEnv);
  }

  function getMutualEncKeysForGroup(friendGroup = "") {
    const myId = getIdentitySync();
    const allRecs = getMutualEncKeys();
    if (myId && myId.pubId && myId.encPubKey && !allRecs[myId.pubId]) {
      allRecs[myId.pubId] = myId.encPubKey;
    }
    const ch = String(friendGroup || "").trim();
    let recipients = allRecs;
    if (ch && prefs.groups && Array.isArray(prefs.groups[ch])) {
      const allowed = new Set([myId?.pubId, ...prefs.groups[ch]].filter(Boolean));
      const narrowed = {};
      for (const [pid, ek] of Object.entries(allRecs)) {
        if (allowed.has(pid)) narrowed[pid] = ek;
      }
      // Strict fail-closed: NEVER fall back to all friends when a named group has 0 mutual members with keys!
      if (myId?.pubId && allRecs[myId.pubId] && !narrowed[myId.pubId]) {
        narrowed[myId.pubId] = allRecs[myId.pubId];
      }
      recipients = narrowed;
    }
    const recIds = Object.keys(recipients);
    const friendCount = recIds.filter((pid) => pid !== myId?.pubId).length;
    return { recipients, recipientCount: recIds.length, friendCount };
  }

  async function encryptObjectForMutuals(plainObj, { channel = "", refreshWot = false } = {}) {
    await ensureIdentity();
    if (refreshWot && prefs.enabled && getRelayBase()) {
      try {
        await Promise.race([
          fetchWotGraph({ force: true }),
          new Promise((r) => setTimeout(r, 3000)),
        ]);
      } catch {}
    }
    const { recipients, recipientCount, friendCount } = getMutualEncKeysForGroup(channel);
    const envelope = await encryptEnvelopeV1(plainObj, recipients);
    return { envelope, recipientCount, friendCount };
  }

  async function decryptObjectEnvelope(envelopeStr) {
    return await decryptEnvelopeV1(envelopeStr);
  }

  async function decryptEnvelopeV1(bodyText) {
    const raw = String(bodyText || "").trim();
    if (!raw.startsWith(E2EE_PREFIX)) return { ok: false, isEnvelope: false };
    try {
      const id = await ensureIdentity();
      if (!id || (!id.encJwkPrivate && !id.encJwkPrivate384)) return { ok: false, isEnvelope: true, locked: true };
      const env = JSON.parse(raw.slice(E2EE_PREFIX.length));
      if (!env || (!env.ephem && !env.ephem384) || !env.iv || !env.ct) {
        return { ok: false, isEnvelope: true, locked: true };
      }
      const iv = b64uDecode(env.iv);
      let cekBuf = null;

      if (env.v === 3 && Array.isArray(env.slots)) {
        // Primary: ECDH P-384 + HKDF-SHA-384 sealed slot
        if (env.ephem384 && id.encJwkPrivate384) {
          try {
            const myPriv384 = await crypto.subtle.importKey(
              "jwk",
              id.encJwkPrivate384,
              { name: "ECDH", namedCurve: "P-384" },
              false,
              ["deriveBits"]
            );
            const ephemPubRaw384 = b64uDecode(env.ephem384);
            const { wrapKey, tagBytes, tag } = await deriveSealedSlotMaterial(myPriv384, ephemPubRaw384, iv, {
              curve: "P-384",
              hash: "SHA-384",
              versionPrefix: "feed-e2ee-v3",
            });
            const match = env.slots.find((s) => s && s.t === tag && s.wiv && s.w);
            if (match) {
              cekBuf = await crypto.subtle.decrypt(
                { name: "AES-GCM", iv: b64uDecode(match.wiv), additionalData: tagBytes },
                wrapKey,
                b64uDecode(match.w)
              );
            }
          } catch {}
        }
        // Seamless fallback for mixed-version envelopes if sender only had our legacy P-256 key
        if (!cekBuf && env.ephem && id.encJwkPrivate) {
          const myPriv = await crypto.subtle.importKey(
            "jwk",
            id.encJwkPrivate,
            { name: "ECDH", namedCurve: "P-256" },
            false,
            ["deriveBits"]
          );
          const ephemPubRaw = b64uDecode(env.ephem);
          const { wrapKey, tagBytes, tag } = await deriveSealedSlotMaterial(myPriv, ephemPubRaw, iv, {
            curve: "P-256",
            hash: "SHA-256",
            versionPrefix: "feed-e2ee-v2",
          });
          const match = env.slots.find((s) => s && s.t === tag && s.wiv && s.w);
          if (match) {
            cekBuf = await crypto.subtle.decrypt(
              { name: "AES-GCM", iv: b64uDecode(match.wiv), additionalData: tagBytes },
              wrapKey,
              b64uDecode(match.w)
            );
          }
        }
        if (!cekBuf) return { ok: false, isEnvelope: true, locked: true };
      } else if (env.v === 2 && env.ephem && Array.isArray(env.slots) && id.encJwkPrivate) {
        const myPriv = await crypto.subtle.importKey(
          "jwk",
          id.encJwkPrivate,
          { name: "ECDH", namedCurve: "P-256" },
          false,
          ["deriveBits"]
        );
        const ephemPubRaw = b64uDecode(env.ephem);
        const { wrapKey, tagBytes, tag } = await deriveSealedSlotMaterial(myPriv, ephemPubRaw, iv, {
          curve: "P-256",
          hash: "SHA-256",
          versionPrefix: "feed-e2ee-v2",
        });
        const match = env.slots.find((s) => s && s.t === tag && s.wiv && s.w);
        if (!match) return { ok: false, isEnvelope: true, locked: true };
        cekBuf = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: b64uDecode(match.wiv), additionalData: tagBytes },
          wrapKey,
          b64uDecode(match.w)
        );
      } else if (env.v === 1 && env.ephem && env.keys && typeof env.keys === "object" && id.encJwkPrivate) {
        // Legacy v1 compatibility for previously exported bundles & existing relay posts
        const entry = env.keys[id.pubId];
        if (!entry || !entry.wiv || !entry.w) {
          return { ok: false, isEnvelope: true, locked: true };
        }
        const myPriv = await crypto.subtle.importKey(
          "jwk",
          id.encJwkPrivate,
          { name: "ECDH", namedCurve: "P-256" },
          false,
          ["deriveBits"]
        );
        const ephemPubRaw = b64uDecode(env.ephem);
        const wrapKey = await deriveWrapAesKey(myPriv, ephemPubRaw, iv, `feed-e2ee-v1:${id.pubId}`);
        cekBuf = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: b64uDecode(entry.wiv) },
          wrapKey,
          b64uDecode(entry.w)
        );
      } else {
        return { ok: false, isEnvelope: true, locked: true };
      }

      const cekKey = await crypto.subtle.importKey("raw", cekBuf, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
      const ptBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, cekKey, b64uDecode(env.ct));
      const payload = JSON.parse(new TextDecoder().decode(ptBuf));
      return { ok: true, isEnvelope: true, payload };
    } catch {
      return { ok: false, isEnvelope: true, locked: true };
    }
  }

  async function maybeDecryptPost(post) {
    if (!post) return post;
    const rawBody = String(post.rawBodyText || post.bodyText || "");
    if (!rawBody.startsWith(E2EE_PREFIX)) {
      // Support E2EE-only location (`geo.enc`) attached to an otherwise public post!
      if (post.geo && typeof post.geo === "object" && typeof post.geo.enc === "string" && post.geo.enc.startsWith(E2EE_PREFIX)) {
        const gdec = await decryptEnvelopeV1(post.geo.enc);
        if (gdec.ok && gdec.payload && gdec.payload.geo && window.FeedMapLens?.normalizeGeo) {
          return { ...post, geo: window.FeedMapLens.normalizeGeo(gdec.payload.geo), geoE2ee: true };
        }
        const stripped = { ...post };
        delete stripped.geo;
        return stripped;
      }
      return post;
    }
    const dec = await decryptEnvelopeV1(rawBody);
    if (dec.ok && dec.payload && typeof dec.payload === "object") {
      const p = dec.payload;
      const safeHtml = p.bodyHtml ? sanitizeSocialHtml(String(p.bodyHtml)) : "";
      return {
        ...post,
        rawTitle: post.rawTitle || post.title || "[E2E]",
        rawBodyText: rawBody,
        title: String(p.title || "").trim().slice(0, 180) || post.title || "",
        bodyText: String(p.bodyText || "").slice(0, 12000),
        bodyHtml: safeHtml,
        safeHtml,
        tags: Array.isArray(p.tags) && p.tags.length ? p.tags.slice(0, 8) : post.tags || [],
        ...(p.geo && window.FeedMapLens?.normalizeGeo ? { geo: window.FeedMapLens.normalizeGeo(p.geo) } : {}),
        ...(p.friendGroup ? { friendGroup: String(p.friendGroup).trim().slice(0, 32) } : {}),
        e2ee: true,
        e2eeDecrypted: true,
      };
    }
    return {
      ...post,
      rawTitle: post.rawTitle || post.title || "[E2E]",
      rawBodyText: rawBody,
      title: T("Verschlüsselte Karte (E2E)", "Encrypted Card (E2E)"),
      bodyText: T(
        "Ende-zu-Ende verschlüsselt (ECDH + AES-256-GCM) für gegenseitige Freunde.",
        "End-to-end encrypted (ECDH + AES-256-GCM) for mutual friends."
      ),
      bodyHtml: "",
      safeHtml: "",
      e2ee: true,
      e2eeDecrypted: false,
    };
  }

  function loadLocalWirePosts() {
    if (hasDevicePassphraseLock()) {
      return Array.isArray(_ramP2PPosts) ? [..._ramP2PPosts] : [];
    }
    try {
      const raw = JSON.parse(localStorage.getItem(P2P_POSTS_KEY) || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  function persistLocalWirePosts(list) {
    const clean = (list || []).slice(0, 300);
    if (hasDevicePassphraseLock()) {
      _ramP2PPosts = clean;
      if (_lockAesKey) scheduleEncryptedLockPersist();
      return;
    }
    try {
      localStorage.setItem(P2P_POSTS_KEY, JSON.stringify(clean));
    } catch {}
  }

  function upsertLocalWirePost(wirePost, { replaceSig = null } = {}) {
    if (!wirePost || !wirePost.sig) return;
    const cur = loadLocalWirePosts();
    // Stale-traveller guard: never let an older courier/bundle copy overwrite a strictly newer signed revision of the same post ID!
    if (!replaceSig && wirePost.id) {
      const existingSameId = cur.find((x) => x && x.id === wirePost.id);
      if (existingSameId && Number(existingSameId.createdAt || 0) > Number(wirePost.createdAt || 0)) {
        return;
      }
    }
    const filtered = cur.filter(
      (x) => x && x.sig !== wirePost.sig && x.id !== wirePost.id && (!replaceSig || x.sig !== replaceSig)
    );
    filtered.unshift(wirePost);
    filtered.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
    persistLocalWirePosts(filtered);
  }

  function cacheVerifiedRelayPost(p) {
    // Store-and-forward courier cache: persist intact verified signed wire posts fetched from relay
    // so an offline peer on local Wi-Fi / QR / bundle can pull them later without internet!
    if (!p || !p.sig || !p.pubKey || p.locked || p.nameMasked || p.mediaStripped) return;
    upsertLocalWirePost({
      id: String(p.id || ""),
      kind: p.kind === "comment" ? "comment" : "sheet",
      targetUrl: String(p.targetUrl || ""),
      authorName: String(p.authorName || ""),
      pubId: String(p.pubId || ""),
      pubKey: String(p.pubKey || ""),
      nameSalt: String(p.nameSalt || ""),
      nameHash: String(p.nameHash || ""),
      nameVisibility: normalizeVis(p.nameVisibility),
      contentVisibility: normalizeVis(p.contentVisibility),
      mediaVisibility: normalizeVis(p.mediaVisibility),
      burner: !!p.burner,
      title: String(p.title || ""),
      bodyText: String(p.bodyText || ""),
      bodyHtml: String(p.bodyHtml || ""),
      bodyHtmlText: String(p.bodyHtmlText || ""),
      htmlFullHash: String(p.htmlFullHash || ""),
      htmlTextHash: String(p.htmlTextHash || ""),
      tags: Array.isArray(p.tags) ? p.tags.slice(0, 8) : [],
      ...(p.geo && typeof p.geo === "object" ? { geo: p.geo } : {}),
      createdAt: Number(p.createdAt || 0),
      sig: String(p.sig),
      sigVersion: Number(p.sigVersion || 3),
      transport: "relay",
    });
  }

  function loadLocalP2PProfiles() {
    if (hasDevicePassphraseLock()) {
      return _ramP2PProfiles && typeof _ramP2PProfiles === "object" ? { ..._ramP2PProfiles } : {};
    }
    try {
      const raw = JSON.parse(localStorage.getItem(P2P_PROFILES_KEY) || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch {
      return {};
    }
  }

  async function verifyProfileSignature(prof) {
    if (!prof || typeof prof !== "object" || !prof.pubKey || !prof.sig || !window.crypto?.subtle) {
      return { ok: false, pubId: "", verifiedV3: false, verifiedV2: false };
    }
    try {
      const pubRaw = b64uDecode(prof.pubKey);
      const sigRaw = b64uDecode(prof.sig);
      if (pubRaw.length !== 65 || pubRaw[0] !== 0x04 || sigRaw.length !== 64) {
        return { ok: false, pubId: "", verifiedV3: false, verifiedV2: false };
      }
      const derivedId = (await sha256Hex(pubRaw)).slice(0, 12);
      const claimedId = String(prof.pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
      if (claimedId && claimedId !== derivedId) {
        return { ok: false, pubId: "", verifiedV3: false, verifiedV2: false };
      }
      const key = await crypto.subtle.importKey(
        "raw",
        pubRaw,
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"]
      );
      const displayName = String(
        prof.signedDisplayName !== undefined ? prof.signedDisplayName : (prof.displayName || "")
      ).replace(/[\r\n]+/g, " ").trim().slice(0, 48);
      const bio = String(prof.bio || "").replace(/\r\n?/g, "\n").trim().slice(0, 240);
      const cb = sanitizeCardBackLocal(prof.cardBack);
      const gridLock = prof.gridLock !== false;
      const showLockedBacks = prof.showLockedBacks !== false;
      const lay = sanitizeLayoutLocal(prof.layout);
      const updatedAt = Math.floor(Number(prof.updatedAt || 0));
      const encPubKey = String(prof.encPubKey || "").trim();
      const encPubKey384 = String(prof.encPubKey384 || "").trim();

      const tryVerify = async (ver, extraParts) => {
        const parts = [
          ver,
          displayName,
          bio,
          canonicalJson(cb),
          gridLock ? "1" : "0",
          showLockedBacks ? "1" : "0",
          canonicalJson(lay),
          String(updatedAt),
          prof.pubKey,
          ...extraParts,
        ];
        return await crypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" },
          key,
          sigRaw,
          new TextEncoder().encode(parts.join("\n"))
        );
      };

      if (encPubKey384) {
        const okV3 = await tryVerify("feed-social-profile-v3", [encPubKey, encPubKey384]);
        return okV3
          ? { ok: true, pubId: derivedId, verifiedV3: true, verifiedV2: !!encPubKey }
          : { ok: false, pubId: "", verifiedV3: false, verifiedV2: false };
      }
      if (encPubKey) {
        const okV2 = await tryVerify("feed-social-profile-v2", [encPubKey]);
        return okV2
          ? { ok: true, pubId: derivedId, verifiedV3: false, verifiedV2: true }
          : { ok: false, pubId: "", verifiedV3: false, verifiedV2: false };
      }
      const okV1 = await tryVerify("feed-social-profile-v1", []);
      return okV1
        ? { ok: true, pubId: derivedId, verifiedV3: false, verifiedV2: false }
        : { ok: false, pubId: "", verifiedV3: false, verifiedV2: false };
    } catch {
      return { ok: false, pubId: "", verifiedV3: false, verifiedV2: false };
    }
  }

  async function ingestP2PProfile(prof, { registerEncKeys = true } = {}) {
    if (!prof || typeof prof !== "object") return null;
    const ver = await verifyProfileSignature(prof);
    if (!ver.ok || !ver.pubId) return null;
    const cleanId = ver.pubId;
    const map = loadLocalP2PProfiles();
    const prev = map[cleanId] || {};
    const incomingTs = Math.floor(Number(prof.updatedAt || 0));
    const prevTs = Math.floor(Number(prev.updatedAt || 0));
    // Anti-rollback: never overwrite a newer verified signed profile with an older replayed profile!
    if (prev.sig && prevTs > 0 && incomingTs > 0 && incomingTs < prevTs) {
      return prev;
    }
    const verifiedEnc256 = ver.verifiedV2 ? String(prof.encPubKey || "") : "";
    const verifiedEnc384 = ver.verifiedV3 ? String(prof.encPubKey384 || "") : "";
    if (registerEncKeys) {
      if (verifiedEnc256) registerPeerEncKey(cleanId, verifiedEnc256);
      if (verifiedEnc384) registerPeerEncKey384(cleanId, verifiedEnc384);
    }
    const signedDisp = prof.signedDisplayName !== undefined
      ? String(prof.signedDisplayName).replace(/[\r\n]+/g, " ").trim().slice(0, 48)
      : String(prof.displayName || "").replace(/[\r\n]+/g, " ").trim().slice(0, 48);
    const next = {
      pubId: cleanId,
      pubKey: String(prof.pubKey || prev.pubKey || ""),
      encPubKey: verifiedEnc256 || prev.encPubKey || "",
      encPubKey384: verifiedEnc384 || prev.encPubKey384 || "",
      displayName: String(prof.displayName || prev.displayName || formatShortId(cleanId)).slice(0, 48),
      signedDisplayName: signedDisp,
      bio: String(prof.bio ?? prev.bio ?? "").slice(0, 240),
      cardBack: sanitizeCardBackLocal(prof.cardBack || prev.cardBack),
      gridLock: prof.gridLock !== undefined ? !!prof.gridLock : prev.gridLock !== false,
      showLockedBacks: prof.showLockedBacks !== undefined ? !!prof.showLockedBacks : prev.showLockedBacks !== false,
      layout: sanitizeLayoutLocal(prof.layout || prev.layout),
      updatedAt: incomingTs || prevTs || Math.floor(Date.now() / 1000),
      sig: String(prof.sig || ""),
    };
    map[cleanId] = next;
    if (hasDevicePassphraseLock()) {
      _ramP2PProfiles = map;
      if (_lockAesKey) scheduleEncryptedLockPersist();
    } else {
      try { localStorage.setItem(P2P_PROFILES_KEY, JSON.stringify(map)); } catch {}
    }
    return next;
  }

  function getLocalP2PProfile(pubId) {
    const cleanId = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    return loadLocalP2PProfiles()[cleanId] || null;
  }

  async function ingestP2PPost(wirePost, { transport = "p2p-local" } = {}) {
    if (!wirePost || !wirePost.pubKey || !wirePost.sig) return null;
    const cleanWire = {
      id: String(wirePost.id || `p2p-${String(wirePost.sig).slice(0, 14)}`),
      kind: wirePost.kind === "comment" ? "comment" : "sheet",
      targetUrl: String(wirePost.targetUrl || ""),
      authorName: String(wirePost.authorName || ""),
      pubId: String(wirePost.pubId || ""),
      pubKey: String(wirePost.pubKey || ""),
      burner: !!wirePost.burner,
      title: String(wirePost.rawTitle || wirePost.title || ""),
      bodyText: String(wirePost.rawBodyText || wirePost.bodyText || ""),
      bodyHtml: String(wirePost.bodyHtml || ""),
      bodyHtmlText: String(wirePost.bodyHtmlText || ""),
      tags: Array.isArray(wirePost.tags) ? wirePost.tags.slice(0, 8) : [],
      ...(wirePost.geo && typeof wirePost.geo === "object" ? { geo: wirePost.geo } : {}),
      createdAt: Number(wirePost.createdAt || 0),
      sig: String(wirePost.sig || ""),
      sigVersion: Number(wirePost.sigVersion || 3),
      nameSalt: String(wirePost.nameSalt || ""),
      nameHash: String(wirePost.nameHash || ""),
      nameVisibility: normalizeVis(wirePost.nameVisibility),
      contentVisibility: normalizeVis(wirePost.contentVisibility),
      mediaVisibility: normalizeVis(wirePost.mediaVisibility),
      htmlFullHash: String(wirePost.htmlFullHash || ""),
      htmlTextHash: String(wirePost.htmlTextHash || ""),
      transport,
    };
    const ok = await verifyPostSignature(cleanWire);
    if (!ok) return null;
    if (!cleanWire.pubId) {
      cleanWire.pubId = (await sha256Hex(b64uDecode(cleanWire.pubKey))).slice(0, 12);
    }
    upsertLocalWirePost(cleanWire);
    const dec = await maybeDecryptPost({
      ...cleanWire,
      verified: true,
      bodyHtml: cleanWire.bodyHtml ? sanitizeSocialHtml(cleanWire.bodyHtml) : "",
    });
    return dec;
  }

  function loadOfflineOutbox() {
    if (hasDevicePassphraseLock()) {
      return Array.isArray(_ramP2POutbox) ? [..._ramP2POutbox] : [];
    }
    try {
      const raw = JSON.parse(localStorage.getItem(P2P_OUTBOX_KEY) || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  function persistOfflineOutbox(list) {
    const clean = (list || []).slice(0, 60);
    if (hasDevicePassphraseLock()) {
      _ramP2POutbox = clean;
      if (_lockAesKey) scheduleEncryptedLockPersist();
      return;
    }
    try {
      localStorage.setItem(P2P_OUTBOX_KEY, JSON.stringify(clean));
    } catch {}
  }

  function getOutboxCount() {
    return loadOfflineOutbox().length;
  }

  async function flushOfflineOutbox() {
    const base = getRelayBase();
    if (!prefs.enabled || !base) return { flushed: 0, remaining: getOutboxCount() };
    const queue = loadOfflineOutbox();
    if (!queue.length) return { flushed: 0, remaining: 0 };
    const id = await ensureIdentity();
    const privKey = await importPrivateJwk(id.jwkPrivate);
    let flushed = 0;
    const remaining = [];
    for (const item of queue) {
      try {
        const body = { ...item.payload };
        const nowS = Math.floor(Date.now() / 1000);
        // Re-sign if queued offline longer than 7 minutes so server ±10m skew check accepts it!
        if (!body.burner && Math.abs(nowS - Number(body.createdAt || 0)) > 420) {
          body.createdAt = nowS;
          const msg = buildSignMessageV3({
            kind: body.kind,
            targetUrl: body.targetUrl,
            nameHash: body.nameHash,
            burner: false,
            nameVisibility: body.nameVisibility,
            contentVisibility: body.contentVisibility,
            mediaVisibility: body.mediaVisibility,
            title: body.title,
            bodyText: body.bodyText,
            htmlFullHash: body.htmlFullHash,
            htmlTextHash: body.htmlTextHash,
            createdAt: body.createdAt,
            pubKey: body.pubKey,
          });
          body.sig = await signMessage(privKey, msg);
        }
        const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 5500) : null;
        const resp = await fetch(`${base}/api/social/post`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: ctrl ? ctrl.signal : undefined,
        });
        if (timer) clearTimeout(timer);
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data.ok && data.post) {
          upsertLocalWirePost({ ...data.post, transport: "relay" }, { replaceSig: item.origSig });
          flushed++;
        } else if (resp.status >= 400 && resp.status < 500) {
          // Permanent validation rejection — drop so it doesn't stall outbox forever
        } else {
          remaining.push(item);
        }
      } catch {
        remaining.push(item);
      }
    }
    persistOfflineOutbox(remaining);
    return { flushed, remaining: remaining.length };
  }

  async function buildSignedLocalProfile(override = {}) {
    const id = await ensureIdentity();
    const prof = saveLocalProfile(override);
    const displayName = String(override.displayName || id.name || "").trim().slice(0, 48);
    const updatedAt = Math.floor(Date.now() / 1000);
    const cb = sanitizeCardBackLocal(prof.cardBack);
    const lay = sanitizeLayoutLocal(prof.layout);
    const encPubKey = String(id.encPubKey || "");
    const encPubKey384 = override.legacyV2 ? "" : String(id.encPubKey384 || "");
    const ver = encPubKey384 ? "feed-social-profile-v3" : (encPubKey ? "feed-social-profile-v2" : "feed-social-profile-v1");
    const parts = [
      ver,
      displayName,
      prof.bio,
      canonicalJson(cb),
      prof.gridLock ? "1" : "0",
      prof.showLockedBacks ? "1" : "0",
      canonicalJson(lay),
      String(updatedAt),
      id.pubKey,
    ];
    if (encPubKey384) {
      parts.push(encPubKey);
      parts.push(encPubKey384);
    } else if (encPubKey) {
      parts.push(encPubKey);
    }
    const privKey = await importPrivateJwk(id.jwkPrivate);
    const sig = await signMessage(privKey, parts.join("\n"));
    return {
      pubId: id.pubId,
      pubKey: id.pubKey,
      encPubKey,
      encPubKey384,
      displayName,
      bio: prof.bio,
      cardBack: cb,
      gridLock: prof.gridLock,
      showLockedBacks: prof.showLockedBacks,
      layout: lay,
      updatedAt,
      sig,
    };
  }

  function isAllowedForOfflineBundle(wp) {
    // Blind-safe: carry strictly public ("all" content, "all"/"none" media & name) posts and client-side E2EE envelopes;
    // NEVER export plaintext relay-gated posts (1st/2nd/3rd deg or mutual-without-E2EE on content, media, or name)!
    if (!wp || typeof wp !== "object") return false;
    if (String(wp.bodyText || "").trim().startsWith(E2EE_PREFIX)) return true;
    const cVis = normalizeVis(wp.contentVisibility);
    const mVis = normalizeVis(wp.mediaVisibility || cVis);
    const nVis = normalizeVis(wp.nameVisibility || "all");
    return cVis === "all" && (mVis === "all" || mVis === "none") && (nVis === "all" || nVis === "none");
  }

  async function exportOfflineBundle({ includePeers = true, blindSafe = true } = {}) {
    const myProf = await buildSignedLocalProfile();
    const allWire = loadLocalWirePosts();
    const scoped = includePeers ? allWire : allWire.filter((p) => p && p.pubId === myProf.pubId);
    const posts = blindSafe ? scoped.filter(isAllowedForOfflineBundle) : scoped;
    const profiles = [myProf];
    if (includePeers) {
      for (const p of Object.values(loadLocalP2PProfiles())) {
        if (p && p.pubId && p.pubId !== myProf.pubId) profiles.push(p);
      }
    }
    return {
      schema: "feed-offline-bundle-v1",
      exportedAt: new Date().toISOString(),
      profiles,
      posts,
    };
  }

  async function importOfflineBundle(bundle) {
    if (!bundle || bundle.schema !== "feed-offline-bundle-v1") {
      throw new Error(T("Ungültiges Offline-Paket (erwartet feed-offline-bundle-v1)", "Invalid offline bundle (expected feed-offline-bundle-v1)"));
    }
    let importedProfiles = 0;
    let importedPosts = 0;
    let rejectedSigs = 0;
    for (const pr of Array.isArray(bundle.profiles) ? bundle.profiles : []) {
      const okProf = await ingestP2PProfile(pr, { registerEncKeys: true });
      if (okProf) importedProfiles++;
      else rejectedSigs++;
    }
    for (const wp of Array.isArray(bundle.posts) ? bundle.posts : []) {
      const ok = await ingestP2PPost(wp, { transport: "offline-bundle" });
      if (ok) importedPosts++;
      else rejectedSigs++;
    }
    return {
      importedProfiles,
      importedPosts,
      rejectedSigs,
      profiles: importedProfiles,
      imported: importedPosts,
    };
  }

  function getIdentitySync() {
    if (isDeviceLocked()) return null;
    if (!cachedIdentity) cachedIdentity = loadStoredIdentity();
    return cachedIdentity;
  }

  async function setDisplayName(rawName) {
    const id = await ensureIdentity();
    const clean = String(rawName || "").trim().slice(0, 48);
    if (!clean) return id;
    const next = { ...id, name: clean };
    saveStoredIdentity(next);
    saveLocalProfile({ displayName: clean, displayNameUpdatedAt: Date.now() });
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
    "AUDIO", "SUP", "SUB", "BUTTON",
    "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD",
    "MATH", "MROW", "MI", "MN", "MO", "MFRAC", "MSUP", "MSUB", "MSUBSUP", "MSQRT", "MROOT",
    "MOVER", "MUNDER", "MUNDEROVER", "MTABLE", "MTR", "MTD", "MTEXT", "MPADDED", "MSTYLE",
  ]);
  const SAFE_IMG_DATA_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
  const SAFE_GRID_STYLE_RE = /^(?:grid-template-columns\s*:\s*(?:minmax\(0,\s*\d+fr\)\s*){1,12}|grid-template-rows\s*:\s*(?:minmax\(min-content,\s*\d+fr\)\s*){1,12});?$/;
  const SAFE_PIN_STYLE_RE = /^left\s*:\s*\d{1,3}(?:\.\d{1,2})?%\s*;\s*top\s*:\s*\d{1,3}(?:\.\d{1,2})?%\s*;?$/;
  const SAFE_IMG_FOCUS_STYLE_RE = /^(?:object-position\s*:\s*\d{1,3}(?:\.\d{1,2})?%\s+\d{1,3}(?:\.\d{1,2})?%\s*;?\s*)?(?:transform\s*:\s*scale\(\d(?:\.\d{1,2})?\)\s*;\s*transform-origin\s*:\s*\d{1,3}(?:\.\d{1,2})?%\s+\d{1,3}(?:\.\d{1,2})?%\s*;?)?$/;
  const SAFE_WF_BAR_STYLE_RE = /^height\s*:\s*\d{1,3}(?:\.\d{1,2})?%\s*;?$/;
  const SAFE_SH_STYLE_DATA_RE = /^[a-z0-9#;=_-]{1,160}$/i;
  const isSafeSocialStyle = (v) => {
    const s = String(v || "").trim();
    return !!s && (SAFE_GRID_STYLE_RE.test(s) || SAFE_PIN_STYLE_RE.test(s) || SAFE_IMG_FOCUS_STYLE_RE.test(s) || SAFE_WF_BAR_STYLE_RE.test(s));
  };
  const SAFE_HTTPS_DATA_ATTRS = new Set(["data-sh-audio-url", "data-sh-audio-embed", "data-sh-audio-source"]);
  const SAFE_TEXT_ATTRS = new Set([
    "class", "id", "alt", "title", "target", "rel", "type",
    "data-jump-origin-id", "data-jump-origin-url",
    "data-sh-play-audio", "data-sh-audio-label", "data-sh-audio-provider", "data-sh-archive-id", "data-sh-audio-dur",
    "data-sh-style", "data-sh-pin-idx", "data-sh-pin-id",
    "display", "mathvariant",
  ]);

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
            if (k.startsWith("on") || k === "srcdoc" || k === "formaction" || k === "autoplay") {
              ch.removeAttribute(attr.name);
            } else if (k === "style") {
              if (!isSafeSocialStyle(v)) ch.removeAttribute(attr.name);
            } else if (k === "data-sh-style") {
              if (!SAFE_SH_STYLE_DATA_RE.test(v)) ch.removeAttribute(attr.name);
            } else if (k === "href") {
              if (!/^https?:\/\//i.test(v) && !v.startsWith("#")) ch.removeAttribute(attr.name);
              else {
                ch.setAttribute("target", "_blank");
                ch.setAttribute("rel", "noopener noreferrer");
              }
            } else if (k === "src") {
              let cleanSrc = v;
              if (tag === "AUDIO") {
                if (/^https:\/\//i.test(cleanSrc)) {
                  ch.setAttribute("src", cleanSrc);
                } else {
                  ch.removeAttribute(attr.name);
                }
              } else {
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
              }
            } else if (tag === "AUDIO" && (k === "controls" || k === "preload")) {
              if (k === "preload") ch.setAttribute("preload", "none");
              else ch.setAttribute("controls", "");
            } else if (SAFE_HTTPS_DATA_ATTRS.has(k)) {
              if (!/^https:\/\//i.test(v)) ch.removeAttribute(attr.name);
            } else if (!SAFE_TEXT_ATTRS.has(k)) {
              ch.removeAttribute(attr.name);
            }
          }
          if (tag === "IMG" && !ch.getAttribute("src")) {
            ch.remove();
            continue;
          }
          if (tag === "AUDIO") {
            if (!ch.getAttribute("src")) {
              ch.remove();
              continue;
            }
            ch.setAttribute("controls", "");
            ch.setAttribute("preload", "none");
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

  async function compressDataImageUrl(dataUrl, maxChars) {
    const raw = String(dataUrl || "").trim();
    const isBlob = /^blob:/i.test(raw);
    if (!raw || (!isBlob && raw.length <= maxChars) || typeof document === "undefined") return raw;
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = raw;
      });
      const w0 = img.naturalWidth || img.width || 1;
      const h0 = img.naturalHeight || img.height || 1;
      let best = isBlob ? "" : raw;
      for (const [maxDim, q] of [
        [960, 0.78],
        [720, 0.68],
        [560, 0.56],
        [420, 0.46],
        [320, 0.38],
        [240, 0.32],
        [180, 0.28],
        [160, 0.22],
      ]) {
        const sc = Math.min(1, maxDim / Math.max(w0, h0));
        const cw = Math.max(1, Math.round(w0 * sc));
        const ch = Math.max(1, Math.round(h0 * sc));
        const c = document.createElement("canvas");
        c.width = cw;
        c.height = ch;
        const ctx = c.getContext("2d");
        if (!ctx) break;
        ctx.drawImage(img, 0, 0, cw, ch);
        const out = c.toDataURL("image/jpeg", q);
        if (!best || out.length < best.length) best = out;
        if (best.length <= maxChars) return best;
      }
      return best;
    } catch {
      return isBlob ? "" : raw;
    }
  }

  async function inlineBlobImagesInHtml(htmlStr, maxTotalChars = 70000) {
    const raw = String(htmlStr || "");
    if (!raw || !raw.includes("blob:") || typeof document === "undefined") return raw;
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(`<div>${raw}</div>`, "text/html");
      const root = doc.body.firstElementChild;
      if (!root) return raw;
      const blobImgs = Array.from(root.querySelectorAll("img")).filter((im) =>
        /^blob:/i.test(String(im.getAttribute("src") || "").trim())
      );
      if (!blobImgs.length) return raw;
      const avail = Math.max(12000, maxTotalChars - Math.min(raw.length, 12000) - 2000);
      const perBudget = Math.max(8000, Math.floor(avail / blobImgs.length));
      for (const im of blobImgs) {
        const src = String(im.getAttribute("src") || "").trim();
        const dataUri = await compressDataImageUrl(src, perBudget);
        if (dataUri && /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(dataUri)) {
          im.setAttribute("src", dataUri);
        } else {
          im.remove();
        }
      }
      return root.innerHTML;
    } catch {
      return raw;
    }
  }

  async function shrinkHtmlDataImagesForRelay(htmlStr, maxTotalChars = 70000) {
    const raw = String(htmlStr || "");
    if (!raw || raw.length <= maxTotalChars || !raw.includes("data:image/")) return raw;
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(`<div>${raw}</div>`, "text/html");
      const root = doc.body.firstElementChild;
      if (!root) return raw;
      const imgs = Array.from(root.querySelectorAll("img")).filter((im) =>
        /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(String(im.getAttribute("src") || ""))
      );
      if (!imgs.length) return raw;
      const textOverhead = raw.length - imgs.reduce((s, im) => s + String(im.getAttribute("src") || "").length, 0);
      const avail = Math.max(8000, maxTotalChars - textOverhead - 2000);
      const perBudget = Math.max(6000, Math.floor(avail / imgs.length));
      for (const im of imgs) {
        const src = String(im.getAttribute("src") || "");
        if (src.length > perBudget) {
          const shrunk = await compressDataImageUrl(src, perBudget);
          if (shrunk && shrunk.length < src.length) im.setAttribute("src", shrunk);
        }
      }
      return root.innerHTML;
    } catch {
      return raw;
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
    geo = null,
    geoVisibility = "mutual",
    friendGroup = "",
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
    const nameVis = signer.burner ? "all" : normalizeVis(nameVisibility || prefs.defaultNameVis);
    const contentVis = signer.burner ? "all" : normalizeVis(contentVisibility || prefs.defaultContentVis);
    const mediaVis = signer.burner ? "all" : normalizeVis(mediaVisibility || prefs.defaultMediaVis);
    const htmlImgBudget = !signer.burner && contentVis === "mutual" ? 56000 : 70000;
    const withInlinedBlobs = bodyHtml ? await inlineBlobImagesInHtml(bodyHtml, htmlImgBudget) : "";
    const rawSanitizedHtml = withInlinedBlobs ? stripLocalMediaUrls(sanitizeSocialHtml(withInlinedBlobs)) : "";
    const origHtml = rawSanitizedHtml ? await shrinkHtmlDataImagesForRelay(rawSanitizedHtml, htmlImgBudget) : "";
    const origText = stripLocalMediaUrls(String(bodyText || "").trim().slice(0, 8000));
    const origTitle = String(title || "").trim().slice(0, 180);
    const origTags = Array.isArray(tags) ? tags.slice(0, 8) : [];
    const normGeoVis = geoVisibility === "off" ? "off" : geoVisibility === "all" ? "all" : "mutual";
    const origGeo = normGeoVis !== "off" && geo && window.FeedMapLens?.normalizeGeo ? window.FeedMapLens.normalizeGeo(geo) : null;
    const createdAt = Math.floor(Date.now() / 1000);

    // Client-side E2E Encryption (ECDH P-256 + HKDF-SHA256 + AES-256-GCM) for Mutual Friends (`mutual`)!
    // v175 STRICT FAIL-CLOSED: NEVER silently downgrade mutual E2EE to plaintext on any error!
    let cleanTitle = origTitle;
    let cleanText = origText;
    let cleanHtml = origHtml;
    let cleanHtmlText = cleanHtml ? stripMediaFromSocialHtml(cleanHtml) : "";
    let cleanTags = origTags;
    let cleanGeo = normGeoVis === "all" ? origGeo : null;
    let e2eeUsed = false;
    let e2eeFriendCount = 0;
    const cleanFriendGroup = !signer.burner && contentVis === "mutual" ? String(friendGroup || "").trim().slice(0, 32) : "";
    if (!signer.burner && (contentVis === "mutual" || (origGeo && normGeoVis === "mutual")) && prefs.enabled && getRelayBase()) {
      try {
        await Promise.race([
          fetchWotGraph({ force: true }),
          new Promise((r) => setTimeout(r, 3000)),
        ]);
      } catch {}
    }
    if (!signer.burner && contentVis === "mutual") {
      const recInfo = getMutualEncKeysForGroup(cleanFriendGroup);
      const recipients = recInfo.recipients;
      e2eeFriendCount = recInfo.friendCount;
      if (Object.keys(recipients).length < 1) {
        throw new Error(
          T(
            "E2E-Verschlüsselung nicht möglich (kein eigener Verschlüsselungs-Schlüssel) — Beitrag wurde NICHT im Klartext gesendet.",
            "E2E encryption unavailable (missing encryption key) — post was NOT sent in plaintext."
          )
        );
      }
      try {
        const encBodyHtml = mediaVis === "none" ? cleanHtmlText : origHtml;
        cleanText = await encryptEnvelopeV1(
          {
            title: origTitle,
            bodyText: origText,
            bodyHtml: encBodyHtml,
            tags: origTags,
            ...(origGeo ? { geo: origGeo } : {}),
            ...(cleanFriendGroup ? { friendGroup: cleanFriendGroup } : {}),
          },
          recipients
        );
        cleanTitle = "[E2E]";
        cleanHtml = "";
        cleanHtmlText = "";
        cleanTags = [];
        cleanGeo = null;
        e2eeUsed = true;
      } catch (encErr) {
        throw new Error(
          T(
            `E2E-Verschlüsselung fehlgeschlagen (${encErr?.message || encErr}) — Beitrag wurde aus Sicherheitsgründen NICHT im Klartext gesendet.`,
            `E2E encryption failed (${encErr?.message || encErr}) — post was NOT sent in plaintext for safety.`
          )
        );
      }
    } else if (!signer.burner && origGeo && normGeoVis === "mutual") {
      // Public/non-mutual content with E2EE-only location for mutual friends (fail-closed: never leak plaintext geo!)
      try {
        const recipients = getMutualEncKeys();
        if (Object.keys(recipients).length >= 1) {
          const encGeo = await encryptEnvelopeV1({ geo: origGeo }, recipients, { padBlockBytes: 256 });
          cleanGeo = { enc: encGeo };
        } else {
          cleanGeo = null;
        }
      } catch {
        cleanGeo = null;
      }
    }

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

    const payloadBody = {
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
      tags: cleanTags,
      ...(cleanGeo ? { geo: cleanGeo } : {}),
      createdAt,
      pubKey: signer.pubKey,
      sig,
    };

    const tempId = `p2p-${(await sha256Hex(sig)).slice(0, 14)}`;
    const localWirePost = {
      ...payloadBody,
      id: tempId,
      pubId: signer.pubId,
      transport: "p2p-local",
    };

    // 1. Immediately store locally & broadcast over active local WebRTC P2P channels (works even with router cable unplugged!)
    upsertLocalWirePost(localWirePost);
    let deliveredPeers = 0;
    if (window.FEED_P2P && typeof window.FEED_P2P.broadcastPost === "function") {
      try {
        deliveredPeers = Number(window.FEED_P2P.broadcastPost(localWirePost) || 0);
      } catch {}
    }

    // 2. Attempt relay publish (short timeout); gracefully queue in offline outbox if unreachable!
    let relayPost = null;
    let offlineQueued = false;
    try {
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 5500) : null;
      const resp = await fetch(`${base}/api/social/post`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadBody),
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.ok && data.post) {
        relayPost = data.post;
        upsertLocalWirePost({ ...relayPost, transport: "relay" }, { replaceSig: sig });
      } else if (resp.status >= 400 && resp.status < 500) {
        const httpErr = new Error(data.error || `HTTP ${resp.status}`);
        httpErr.isHttp4xx = true;
        throw httpErr;
      } else {
        offlineQueued = true;
      }
    } catch (err) {
      // Only re-throw explicit 4xx validation rejections (not network/offline errors)
      if (err && (err.isHttp4xx || /HTTP 4\d\d|darf nicht|Lokale Mediendateien|Ungültig|zu groß/i.test(String(err.message || "")))) {
        throw err;
      }
      offlineQueued = true;
    }

    if (offlineQueued) {
      const q = loadOfflineOutbox();
      q.push({ origSig: sig, queuedAt: Date.now(), payload: payloadBody });
      persistOfflineOutbox(q);
    }

    threadCache.delete(canonTarget);
    const outRaw = relayPost
      ? { ...relayPost, verified: true, deliveredPeers, offlineQueued: false, e2ee: e2eeUsed, e2eeFriendCount, ...(cleanFriendGroup ? { friendGroup: cleanFriendGroup } : {}) }
      : {
          ...localWirePost,
          verified: true,
          deliveredPeers,
          offlineQueued: true,
          transport: deliveredPeers > 0 ? "p2p-local" : "offline-outbox",
          e2ee: e2eeUsed,
          e2eeFriendCount,
          ...(cleanFriendGroup ? { friendGroup: cleanFriendGroup } : {}),
        };
    return await maybeDecryptPost(outRaw);
  }

  async function switchPostAudience(rawPost, nextVis, { friendGroup = "" } = {}) {
    const targetVis = normalizeVis(nextVis) === "all" ? "all" : "mutual";
    const oldPostId = String(rawPost?.id || rawPost?.socialPostId || "").trim();
    if (!oldPostId) throw new Error(T("Beitrags-ID fehlt", "Missing post ID"));
    const dec = await maybeDecryptPost(rawPost);
    if (dec.e2ee && !dec.e2eeDecrypted) {
      throw new Error(T("Verschlüsselter Beitrag konnte lokal nicht entschlüsselt werden.", "Encrypted post could not be decrypted locally."));
    }
    const fresh = await postToRelay({
      kind: String(dec.kind || "sheet"),
      targetUrl: String(dec.targetUrl || ""),
      title: String(dec.title || ""),
      bodyText: String(dec.bodyText || ""),
      bodyHtml: String(dec.bodyHtml || dec.safeHtml || ""),
      tags: Array.isArray(dec.tags) ? dec.tags : [],
      burner: false,
      nameVisibility: targetVis === "mutual" ? "mutual" : "all",
      contentVisibility: targetVis,
      mediaVisibility: targetVis,
      geo: dec.geo || null,
      geoVisibility: dec.geo ? "mutual" : "off",
      friendGroup: targetVis === "mutual" ? String(friendGroup || dec.friendGroup || "") : "",
    });
    if (fresh && fresh.id && fresh.id !== oldPostId) {
      await deleteFromRelay(oldPostId).catch(() => {});
    }
    return { post: fresh, replacedPostId: oldPostId };
  }

  async function findUnsealedOwnE2eePosts() {
    const myId = getIdentitySync();
    if (!myId || !myId.pubId) return [];
    const wire = loadLocalWirePosts();
    const out = [];
    for (const wp of wire) {
      if (!wp || wp.pubId !== myId.pubId || wp.burner) continue;
      const rawBody = String(wp.rawBodyText || wp.bodyText || "").trim();
      if (!rawBody.startsWith(E2EE_PREFIX)) continue;
      let sealedSet = null;
      try {
        const parsed = JSON.parse(rawBody.slice(E2EE_PREFIX.length));
        if (parsed && parsed.keys && typeof parsed.keys === "object") {
          sealedSet = new Set(Object.keys(parsed.keys));
        } else if (parsed && Array.isArray(parsed.slots)) {
          const anchor = String(parsed.ephem384 || parsed.ephem || "").slice(0, 48);
          const localList = anchor && Array.isArray(ownSealedRecipsCache[anchor]) ? ownSealedRecipsCache[anchor] : null;
          if (localList) sealedSet = new Set(localList);
        }
      } catch {
        continue;
      }
      if (!sealedSet) continue;
      const dec = await maybeDecryptPost(wp);
      if (!dec || !dec.e2eeDecrypted) continue;
      const grp = String(dec.friendGroup || "").trim();
      const { recipients } = getMutualEncKeysForGroup(grp);
      const missingIds = Object.keys(recipients).filter((pid) => pid !== myId.pubId && !sealedSet.has(pid));
      if (missingIds.length > 0) {
        out.push({ post: dec, rawPost: wp, friendGroup: grp, missingCount: missingIds.length });
      }
    }
    return out;
  }

  async function resealOwnE2eePosts() {
    await ensureIdentity();
    if (prefs.enabled && getRelayBase()) {
      try {
        await Promise.race([
          fetchWotGraph({ force: true }),
          new Promise((r) => setTimeout(r, 3500)),
        ]);
      } catch {}
    }
    const pending = await findUnsealedOwnE2eePosts();
    const replacements = [];
    let failedCount = 0;
    for (const item of pending) {
      try {
        const oldId = String(item.rawPost.id || "");
        const res = await switchPostAudience(item.rawPost, "mutual", { friendGroup: item.friendGroup || "" });
        if (res && res.post && res.post.id) {
          replacements.push({ oldId, newId: res.post.id, post: res.post });
        }
      } catch {
        failedCount += 1;
      }
    }
    return {
      resealedCount: replacements.length,
      totalFound: pending.length,
      failedCount,
      replacements,
    };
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
    const updatedPost = data.post || {};
    const bodyStr = String(updatedPost.bodyText || rawPost?.bodyText || "").trim();
    const isE2eeBody = bodyStr.startsWith(E2EE_PREFIX);
    // Keep local P2P / offline-bundle wire store strictly synchronized with the new visibility!
    try {
      const curWire = loadLocalWirePosts();
      let foundLocal = false;
      const nextWire = curWire.map((lp) => {
        if (!lp || lp.id !== postId) return lp;
        foundLocal = true;
        return {
          ...lp,
          ...updatedPost,
          contentVisibility: contentVis,
          mediaVisibility: mediaVis,
          nameVisibility: nameVis,
          createdAt: updatedPost.createdAt || createdAt,
          sig: updatedPost.sig || sig,
          transport: lp.transport || "relay",
        };
      });
      if (foundLocal) {
        persistLocalWirePosts(nextWire);
      } else if (updatedPost.id) {
        upsertLocalWirePost({ ...updatedPost, contentVisibility: contentVis, mediaVisibility: mediaVis, nameVisibility: nameVis, transport: "relay" });
      }
    } catch {}
    threadCache.clear();
    return {
      ...updatedPost,
      retroPlaintextWarning: contentVis === "mutual" && !isE2eeBody,
    };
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
    try {
      const kept = loadLocalWirePosts().filter((p) => p && p.id !== postId);
      persistLocalWirePosts(kept);
    } catch {}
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
      if (prefs.syncPartners) delete prefs.syncPartners[cleanId];
      prefs.vouches[cleanId] = { pubId: cleanId, name: cleanName, weight: w, updatedAt: Date.now() };
      if (!prefs.following[cleanId]) {
        prefs.following[cleanId] = { pubId: cleanId, name: cleanName, pubKey: "", addedAt: Date.now() };
      }
    }
    savePrefs();
    threadCache.clear();
    wotCache.fetchedAt = 0;
    if (w > 0) {
      await publishProfile().catch(() => {});
    }
    await fetchWotGraph({ force: true });
    if (w > 0 && window.FEED_P2P?.pollOnce) {
      window.FEED_P2P.pollOnce();
    }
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
        const verifiedEncKeys = {};
        const verifiedEncKeys384 = {};
        const signedProfs = data.signedProfiles && typeof data.signedProfiles === "object" ? data.signedProfiles : null;
        if (signedProfs) {
          // Strict client-side ECDSA verification against seized/compromised relay key substitution!
          for (const [kPid, sp] of Object.entries(signedProfs)) {
            if (!sp || typeof sp !== "object") continue;
            const verifiedProf = await ingestP2PProfile(sp, { registerEncKeys: true });
            if (verifiedProf && verifiedProf.pubId === kPid) {
              if (verifiedProf.encPubKey) verifiedEncKeys[kPid] = verifiedProf.encPubKey;
              if (verifiedProf.encPubKey384) verifiedEncKeys384[kPid] = verifiedProf.encPubKey384;
            }
          }
        }
        wotCache = {
          root: data.root || id.pubId,
          nodes: data.nodes || {},
          myVouches: Array.isArray(data.myVouches) ? data.myVouches : [],
          mutualIds: Array.isArray(data.mutualIds) ? data.mutualIds : [],
          incomingRequests: Array.isArray(data.incomingRequests) ? data.incomingRequests : [],
          encKeys: verifiedEncKeys,
          encKeys384: verifiedEncKeys384,
          fetchedAt: Date.now(),
        };
        const nextVouches = {};
        for (const [pid, prev] of Object.entries(prefs.vouches || {})) {
          if (prev && prev.localPaired) nextVouches[pid] = prev;
        }
        for (const v of wotCache.myVouches) {
          const prevLocal = nextVouches[v.pubId];
          nextVouches[v.pubId] = {
            pubId: v.pubId,
            name: v.name || prevLocal?.name || formatShortId(v.pubId),
            weight: v.weight || 1,
            mutual: !!v.mutual || !!prevLocal?.localPaired,
            ...(prevLocal?.localPaired ? { localPaired: true } : {}),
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
    const myIdentity = getIdentitySync();
    const myId = myIdentity?.pubId || "";
    const isDefaultFeedName = (n) => !n || /^Feed-[a-f0-9]{4}$/i.test(String(n).trim());
    // Build a lookup of each pubId's latest known custom display name so renamed profiles don't show stale "Feed-xxxx" on older posts!
    const latestCustomNameByPub = {};
    const latestCustomTsByPub = {};
    if (myId && myIdentity?.name && !isDefaultFeedName(myIdentity.name)) {
      latestCustomNameByPub[myId] = String(myIdentity.name).trim();
      latestCustomTsByPub[myId] = Number.MAX_SAFE_INTEGER;
    }
    for (const [pid, v] of Object.entries(prefs.vouches || {})) {
      if (v && v.name && !isDefaultFeedName(v.name) && !latestCustomNameByPub[pid]) {
        latestCustomNameByPub[pid] = String(v.name).trim();
      }
    }
    for (const [pid, f] of Object.entries(prefs.following || {})) {
      if (f && f.name && !isDefaultFeedName(f.name) && !latestCustomNameByPub[pid]) {
        latestCustomNameByPub[pid] = String(f.name).trim();
      }
    }
    for (const [pid, nd] of Object.entries((wotCache && wotCache.nodes) || {})) {
      if (nd && nd.name && !isDefaultFeedName(nd.name) && !latestCustomNameByPub[pid]) {
        latestCustomNameByPub[pid] = String(nd.name).trim();
      }
    }
    for (const rp of rawPosts || []) {
      if (!rp || !rp.pubId || rp.burner || rp.nameMasked) continue;
      const nm = String(rp.authorName || "").trim();
      if (isDefaultFeedName(nm)) continue;
      const ts = Number(rp.createdAt || 0);
      if (ts >= (latestCustomTsByPub[rp.pubId] || 0)) {
        latestCustomNameByPub[rp.pubId] = nm;
        latestCustomTsByPub[rp.pubId] = ts;
      }
    }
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

      const localAlias = !p.burner && !p.nameMasked ? getPeerAlias(p.pubId) : "";
      const resolvedAuthor =
        !p.burner && isDefaultFeedName(p.authorName) && latestCustomNameByPub[p.pubId]
          ? latestCustomNameByPub[p.pubId]
          : p.authorName;
      const displayAuthor = p.nameMasked
        ? formatShortId(p.pubId)
        : localAlias || resolvedAuthor || formatShortId(p.pubId);

      const decryptedP = await maybeDecryptPost({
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
      visible.push(decryptedP);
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

  let lastFeedSyncDiag = {
    ok: false,
    enabled: true,
    relayBase: "",
    readFilter: "all",
    rawCount: 0,
    geoRawCount: 0,
    visibleCount: 0,
    hiddenOutside: 0,
    hiddenMuted: 0,
    invalidSigs: 0,
    error: "",
    at: 0,
  };

  function getLastFeedSyncDiag() {
    return { ...lastFeedSyncDiag, enabled: !!prefs.enabled, readFilter: normalizeReadFilter(prefs.readFilter), relayBase: getRelayBase() };
  }

  async function fetchSocialFeed() {
    const base = getRelayBase();
    const rf = normalizeReadFilter(prefs.readFilter);
    if (!prefs.enabled) {
      lastFeedSyncDiag = { ok: false, enabled: false, relayBase: base, readFilter: rf, rawCount: 0, geoRawCount: 0, visibleCount: 0, hiddenOutside: 0, hiddenMuted: 0, invalidSigs: 0, error: "", at: Date.now() };
      return [];
    }
    let relayPosts = [];
    let relayOk = false;
    let fetchError = "";
    if (base) {
      try {
        await fetchWotGraph({ force: false });
        const params = new URLSearchParams({ limit: "50" });
        if (rf !== "all") params.set("include_burners", "0");
        const headers = await getAuthHeaders();
        const resp = await fetchWithTimeout(`${base}/api/social/feed?${params.toString()}`, { headers }, 8000);
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data.ok && Array.isArray(data.posts)) {
          relayOk = true;
          if (typeof data.e2eeTtlDays === "number" && data.e2eeTtlDays >= 0) {
            lastFeedSyncDiag.e2eeTtlDays = data.e2eeTtlDays;
          }
          relayPosts = data.posts;
          for (const rp of relayPosts) {
            if (rp && !rp.burner && (await verifyPostSignature(rp))) {
              cacheVerifiedRelayPost(rp);
            }
          }
          if (relayPosts.length < 50) {
            const liveRelayIds = new Set(relayPosts.map((rp) => rp?.id).filter(Boolean));
            const curWire = loadLocalWirePosts();
            const nextWire = curWire.filter(
              (lp) => !(lp && lp.transport === "relay" && lp.id && !liveRelayIds.has(lp.id))
            );
            if (nextWire.length !== curWire.length) persistLocalWirePosts(nextWire);
          }
        } else {
          fetchError = data.error || `HTTP ${resp.status}`;
        }
      } catch (err) {
        fetchError = String(err?.message || err || "Network error").slice(0, 120);
      }
    } else {
      fetchError = "No relay URL";
    }
    // Merge locally synced P2P / offline posts (deduped by sig/id) so feed works even offline!
    const seen = new Set(relayPosts.map((p) => p?.sig || p?.id).filter(Boolean));
    const merged = [...relayPosts];
    for (const lp of loadLocalWirePosts()) {
      if (!lp || lp.kind !== "sheet") continue;
      const k = lp.sig || lp.id;
      if (k && seen.has(k)) continue;
      if (k) seen.add(k);
      merged.push(lp);
    }
    const res = await filterAndVerifyPosts(merged);
    const geoRawCount = merged.filter((p) => p && p.geo && (typeof p.geo.lat === "number" || typeof p.geo.enc === "string")).length;
    lastFeedSyncDiag = {
      ok: relayOk,
      enabled: true,
      relayBase: base,
      readFilter: rf,
      rawCount: relayPosts.length,
      geoRawCount,
      visibleCount: res.posts.length,
      hiddenOutside: res.hiddenOutside || 0,
      hiddenMuted: res.hiddenMuted || 0,
      invalidSigs: res.invalidSigs || 0,
      e2eeTtlDays: typeof lastFeedSyncDiag.e2eeTtlDays === "number" ? lastFeedSyncDiag.e2eeTtlDays : 14,
      error: fetchError,
      at: Date.now(),
    };
    res.posts._relayOnline = relayOk;
    res.posts._relayCount = relayPosts.length;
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
    prefs.relayUrl = sanitizeRelayUrl(url);
    threadCache.clear();
    wotCache.fetchedAt = 0;
    savePrefs();
  }

  function setVaultRelayUrl(url) {
    prefs.vaultRelayUrl = sanitizeRelayUrl(url);
    savePrefs();
    saveVaultMeta({ lastError: "" });
  }

  function buildFollowLink(identity) {
    if (!identity || !identity.pubId) return "";
    const payload = { pubId: identity.pubId, name: identity.name || "", pubKey: identity.pubKey || "" };
    const encoded = b64uEncode(new TextEncoder().encode(JSON.stringify(payload)));
    const base = getPublicShareBase();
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

  function isDefaultAutoName(n) {
    const s = String(n || "").trim();
    return !s || /^Feed-[a-f0-9]{4}$/i.test(s);
  }

  function getLocalProfile() {
    const idName = String(getIdentitySync()?.name || "").trim().slice(0, 48);
    try {
      const raw = JSON.parse(localStorage.getItem(PROFILE_KEY) || "null");
      if (raw && typeof raw === "object") {
        const def = defaultLocalProfile();
        const storedName = String(raw.displayName || "").trim().slice(0, 48);
        return {
          displayName: (!isDefaultAutoName(storedName) ? storedName : idName || storedName),
          displayNameUpdatedAt: Math.max(0, Number(raw.displayNameUpdatedAt || 0)),
          bio: String(raw.bio || "").slice(0, 240),
          cardBack: sanitizeCardBackLocal(raw.cardBack || def.cardBack),
          gridLock: raw.gridLock !== false,
          showLockedBacks: raw.showLockedBacks !== false,
          layout: sanitizeLayoutLocal(raw.layout || {}),
        };
      }
    } catch {}
    return { ...defaultLocalProfile(), displayName: idName, displayNameUpdatedAt: 0 };
  }

  function saveLocalProfile(patch) {
    const cur = getLocalProfile();
    const next = {
      displayName: patch.displayName !== undefined ? String(patch.displayName || "").trim().slice(0, 48) : cur.displayName,
      displayNameUpdatedAt:
        patch.displayNameUpdatedAt !== undefined
          ? Math.max(0, Number(patch.displayNameUpdatedAt || 0))
          : cur.displayNameUpdatedAt,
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
    const signedProf = await buildSignedLocalProfile(override);
    await ingestP2PProfile(signedProf, { registerEncKeys: true });
    if (window.FEED_P2P && typeof window.FEED_P2P.broadcastProfile === "function") {
      try { window.FEED_P2P.broadcastProfile(signedProf); } catch {}
    }
    const base = getRelayBase();
    if (!base) return signedProf;
    const postProfilePayload = async (profObj) => {
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 5500) : null;
      const resp = await fetch(`${base}/api/social/profile`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: profObj.displayName,
          bio: profObj.bio,
          cardBack: profObj.cardBack,
          gridLock: profObj.gridLock,
          showLockedBacks: profObj.showLockedBacks,
          layout: profObj.layout,
          updatedAt: profObj.updatedAt,
          pubKey: profObj.pubKey,
          encPubKey: profObj.encPubKey,
          ...(profObj.encPubKey384 ? { encPubKey384: profObj.encPubKey384 } : {}),
          sig: profObj.sig,
        }),
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      const data = await resp.json().catch(() => ({}));
      return { resp, data };
    };
    try {
      let { resp, data } = await postProfilePayload(signedProf);
      // Graceful fallback if talking to an older pre-v233 third-party relay that doesn't yet know profile-v3
      if (!resp.ok && resp.status === 400 && signedProf.encPubKey384) {
        const v2Prof = await buildSignedLocalProfile({ ...override, legacyV2: true });
        ({ resp, data } = await postProfilePayload(v2Prof));
      }
      if (resp.ok && data.ok && data.profile) {
        await ingestP2PProfile(data.profile, { registerEncKeys: true });
        return data.profile;
      }
      if (resp.status >= 400 && resp.status < 500) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
    } catch (err) {
      if (err && /HTTP 4\d\d|Invalid/i.test(String(err.message || ""))) throw err;
    }
    return signedProf;
  }

  async function fetchUserSpace(pubId, { limit = 80 } = {}) {
    const cleanId = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    if (cleanId.length < 8) throw new Error("Invalid pubId");
    const myId = getIdentitySync();
    const isSelf = !!(myId && myId.pubId === cleanId);
    const base = getRelayBase();

    let relayProfile = null;
    let viewerPubId = myId?.pubId || null;
    let viewerWot = null;
    let relayPosts = [];
    let lockedCount = 0;
    let relayReachable = false;

    if (base) {
      try {
        const headers = await getAuthHeaders();
        const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 5500) : null;
        const resp = await fetch(`${base}/api/social/space?pubId=${encodeURIComponent(cleanId)}&limit=${limit}`, {
          headers,
          signal: ctrl ? ctrl.signal : undefined,
        });
        if (timer) clearTimeout(timer);
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data.ok) {
          relayReachable = true;
          relayProfile = data.profile || null;
          if (relayProfile) {
            await ingestP2PProfile(relayProfile, { registerEncKeys: true });
            // Self-heal paired devices still carrying default "Feed-xxxx" when the live profile was already renamed!
            if (isSelf && myId && isDefaultAutoName(myId.name) && relayProfile.displayName && !isDefaultAutoName(relayProfile.displayName)) {
              const healedName = String(relayProfile.displayName).trim().slice(0, 48);
              const healedTs = Math.max(Date.now(), Number(relayProfile.updatedAt || 0) * 1000);
              saveStoredIdentity({ ...myId, name: healedName });
              saveLocalProfile({ displayName: healedName, displayNameUpdatedAt: healedTs });
            }
          }
          viewerPubId = data.viewerPubId || viewerPubId;
          viewerWot = data.viewerWot || null;
          relayPosts = Array.isArray(data.posts) ? data.posts : [];
          lockedCount = Number(data.lockedCount || 0);
        }
      } catch {}
    }

    const cachedProf = getLocalP2PProfile(cleanId);
    let profile = relayProfile || cachedProf;
    if (!profile && isSelf) {
      const lp = getLocalProfile();
      profile = {
        pubId: cleanId,
        pubKey: myId.pubKey,
        encPubKey: myId.encPubKey || "",
        encPubKey384: myId.encPubKey384 || "",
        displayName: myId.name || formatShortId(cleanId),
        bio: lp.bio || "",
        cardBack: sanitizeCardBackLocal(lp.cardBack),
        gridLock: lp.gridLock !== false,
        showLockedBacks: lp.showLockedBacks !== false,
        layout: sanitizeLayoutLocal(lp.layout),
        updatedAt: Math.floor(Date.now() / 1000),
      };
    }
    if (!profile) {
      const v = prefs.vouches[cleanId] || prefs.following[cleanId] || null;
      profile = {
        pubId: cleanId,
        pubKey: v?.pubKey || "",
        encPubKey: getPeerEncKey(cleanId) || "",
        encPubKey384: getPeerEncKey384(cleanId) || "",
        displayName: v?.name || formatShortId(cleanId),
        bio: "",
        cardBack: sanitizeCardBackLocal({ monogram: cleanId.slice(0, 2).toUpperCase() }),
        gridLock: true,
        showLockedBacks: true,
        layout: {},
        updatedAt: 0,
      };
    }

    // Merge relay posts + locally synced P2P posts for this author (deduped by sig/id!)
    const seenSigs = new Set();
    const seenIds = new Set();
    const posts = [];
    for (const p of relayPosts) {
      if (p.locked) {
        posts.push(p);
        if (p.id) seenIds.add(p.id);
      } else {
        const verified = await verifyPostSignature(p);
        if (verified) cacheVerifiedRelayPost(p);
        if (p.sig) seenSigs.add(p.sig);
        if (p.id) seenIds.add(p.id);
        const dec = await maybeDecryptPost({
          ...p,
          verified,
          bodyHtml: p.bodyHtml ? sanitizeSocialHtml(p.bodyHtml) : "",
        });
        posts.push(dec);
      }
    }
    const localAuthorPosts = loadLocalWirePosts().filter((lp) => lp && lp.pubId === cleanId && !lp.burner);
    for (const lp of localAuthorPosts) {
      if ((lp.sig && seenSigs.has(lp.sig)) || (lp.id && seenIds.has(lp.id))) continue;
      const verified = await verifyPostSignature(lp);
      if (!verified) continue;
      if (lp.sig) seenSigs.add(lp.sig);
      if (lp.id) seenIds.add(lp.id);
      const dec = await maybeDecryptPost({
        ...lp,
        verified: true,
        bodyHtml: lp.bodyHtml ? sanitizeSocialHtml(lp.bodyHtml) : "",
      });
      posts.push(dec);
    }
    posts.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

    if (!viewerWot && !isSelf && (prefs.vouches[cleanId]?.mutual || (wotCache.mutualIds || []).includes(cleanId))) {
      viewerWot = { degree: 1, score: 1, mutual: true, isMutual: true };
    }
    if (viewerWot && viewerWot.mutual && viewerWot.isMutual === undefined) {
      viewerWot.isMutual = true;
    }

    if (!isSelf) {
      const localAlias = getPeerAlias(cleanId);
      if (localAlias) profile.displayName = localAlias;
    }

    return {
      profile,
      viewerPubId,
      viewerWot,
      posts: posts.slice(0, limit),
      lockedCount,
      offlineMode: !relayReachable,
    };
  }

  function getPeerAlias(pubId) {
    const pid = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    if (!pid || !prefs.aliases || typeof prefs.aliases !== "object") return "";
    return String(prefs.aliases[pid] || "").trim().slice(0, 48);
  }

  function setPeerAlias(pubId, rawAlias) {
    const pid = String(pubId || "").replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 16);
    if (!pid) return "";
    prefs.aliases = prefs.aliases && typeof prefs.aliases === "object" ? prefs.aliases : {};
    const clean = String(rawAlias || "").trim().slice(0, 48);
    if (clean) prefs.aliases[pid] = clean;
    else delete prefs.aliases[pid];
    savePrefs();
    threadCache.clear();
    return clean;
  }

  function resolvePeerDisplayName(pubId, fallbackName = "") {
    return getPeerAlias(pubId) || String(fallbackName || "").trim() || formatShortId(pubId);
  }

  function buildUserSpaceLink(pubIdOrIdentity) {
    const pid = typeof pubIdOrIdentity === "string" ? pubIdOrIdentity : pubIdOrIdentity?.pubId || "";
    if (!pid) return "";
    const base = getPublicShareBase();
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
      const curProf = getLocalProfile();
      const curId = getIdentitySync();
      const remName = String(data.profile.displayName || "").trim().slice(0, 48);
      const remTs = Math.max(0, Number(data.profile.displayNameUpdatedAt || 0));
      const curTs = Math.max(0, Number(curProf.displayNameUpdatedAt || 0));
      const curName = String(curId?.name || curProf.displayName || "").trim();
      const adoptRemName =
        !!remName &&
        ((isDefaultAutoName(curName) && !isDefaultAutoName(remName)) ||
          (!isDefaultAutoName(remName) && remTs > curTs) ||
          (remTs > curTs && remTs > 0));
      const mergedProf = {
        ...data.profile,
        displayName: adoptRemName ? remName : curName || remName,
        displayNameUpdatedAt: adoptRemName ? (remTs || Date.now()) : curTs,
      };
      saveLocalProfile(mergedProf);
      if (adoptRemName && curId && curId.name !== remName) {
        saveStoredIdentity({ ...curId, name: remName });
      }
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
        aliases: data.prefs.aliases && typeof data.prefs.aliases === "object" ? data.prefs.aliases : {},
        syncPartners: data.prefs.syncPartners && typeof data.prefs.syncPartners === "object" ? data.prefs.syncPartners : {},
        groups: normalizeFriendGroups(data.prefs.groups),
        muted: data.prefs.muted && typeof data.prefs.muted === "object" ? data.prefs.muted : {},
        dismissedRequests: data.prefs.dismissedRequests && typeof data.prefs.dismissedRequests === "object" ? data.prefs.dismissedRequests : {},
      };
      savePrefs();
      threadCache.clear();
      wotCache.fetchedAt = 0;
    }
  }

  /* ==================== 8. ZERO-KNOWLEDGE ENCRYPTED MULTI-DEVICE VAULT SYNC & 1-SCAN QR PAIRING ==================== */
  const VAULT_PREFIX = "FEED_VAULT_V1:";
  const VAULT_META_KEY = "feed_device_vault_meta_v1";

  function loadVaultMeta() {
    try {
      const raw = JSON.parse(localStorage.getItem(VAULT_META_KEY) || "{}");
      return {
        enabled: !!raw.enabled,
        rev: Math.max(0, Number(raw.rev || 0)),
        lastSyncAt: Math.max(0, Number(raw.lastSyncAt || 0)),
        recoverySavedAt: Math.max(0, Number(raw.recoverySavedAt || 0)),
        lastError: "",
      };
    } catch {
      return { enabled: false, rev: 0, lastSyncAt: 0, recoverySavedAt: 0, lastError: "" };
    }
  }

  let vaultMeta = loadVaultMeta();
  function saveVaultMeta(patch = {}) {
    vaultMeta = { ...vaultMeta, ...patch };
    try {
      localStorage.setItem(
        VAULT_META_KEY,
        JSON.stringify({
          enabled: !!vaultMeta.enabled,
          rev: vaultMeta.rev || 0,
          lastSyncAt: vaultMeta.lastSyncAt || 0,
          recoverySavedAt: vaultMeta.recoverySavedAt || 0,
        })
      );
    } catch {}
    return { ...vaultMeta };
  }

  function markRecoverySaved() {
    return saveVaultMeta({ recoverySavedAt: Date.now() });
  }

  function getVaultMeta() {
    return { ...vaultMeta };
  }

  function setVaultEnabled(on) {
    return saveVaultMeta({ enabled: !!on, lastError: "" });
  }

  async function deriveVaultAesKey(idObj) {
    const id = idObj || (await ensureIdentity());
    if (!id || !id.jwkPrivate?.d || !window.crypto?.subtle) {
      throw new Error(T("Identitäts-Schlüssel fehlt", "Identity key missing"));
    }
    const ikmBytes = b64uDecode(id.jwkPrivate.d);
    const hkdfKey = await crypto.subtle.importKey("raw", ikmBytes, "HKDF", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: new TextEncoder().encode("feed-device-vault-v1"),
        info: new TextEncoder().encode(String(id.pubId || "")),
      },
      hkdfKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function encryptVaultJson(obj, idObj) {
    const key = await deriveVaultAesKey(idObj);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const pt = encodePaddedE2eeJson(obj, 8192, 1_240_000);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, pt));
    return `${VAULT_PREFIX}${b64uEncode(iv)}:${b64uEncode(ct)}`;
  }

  async function decryptVaultJson(ciphertext, idObj) {
    const raw = String(ciphertext || "").trim();
    if (!raw.startsWith(VAULT_PREFIX)) throw new Error("Ungültiges Vault-Format");
    const rest = raw.slice(VAULT_PREFIX.length);
    const colon = rest.indexOf(":");
    if (colon <= 0) throw new Error("Ungültiger Vault-Header");
    const iv = b64uDecode(rest.slice(0, colon));
    const ct = b64uDecode(rest.slice(colon + 1));
    const key = await deriveVaultAesKey(idObj);
    const ptBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
    return JSON.parse(new TextDecoder().decode(ptBuf));
  }

  function buildUncompressedPointFromXY(xB64u, yB64u, coordBytes = 32) {
    const xb = b64uDecode(xB64u);
    const yb = b64uDecode(yB64u);
    if (xb.length !== coordBytes || yb.length !== coordBytes) throw new Error(`Ungültiger P-${coordBytes === 48 ? 384 : 256} Schlüssel`);
    const out = new Uint8Array(1 + coordBytes * 2);
    out[0] = 0x04;
    out.set(xb, 1);
    out.set(yb, 1 + coordBytes);
    return out;
  }

  async function buildDevicePairLink() {
    const id = await ensureIdentity();
    if (!id.jwkPrivate?.x || !id.jwkPrivate?.y || !id.jwkPrivate?.d || !id.encJwkPrivate?.x || !id.encJwkPrivate?.y || !id.encJwkPrivate?.d) {
      throw new Error(T("Privater Schlüssel unvollständig", "Private key incomplete"));
    }
    const customRelay = sanitizeRelayUrl(prefs.relayUrl);
    const customVault = sanitizeRelayUrl(prefs.vaultRelayUrl);
    const hasE384 = Boolean(id.encJwkPrivate384?.x && id.encJwkPrivate384?.y && id.encJwkPrivate384?.d);
    const payload = {
      v: 1,
      n: String(id.name || `Feed-${id.pubId.slice(0, 4)}`).slice(0, 48),
      s: [id.jwkPrivate.x, id.jwkPrivate.y, id.jwkPrivate.d],
      e: [id.encJwkPrivate.x, id.encJwkPrivate.y, id.encJwkPrivate.d],
      ...(hasE384 ? { e3: [id.encJwkPrivate384.x, id.encJwkPrivate384.y, id.encJwkPrivate384.d] } : {}),
      ...(customRelay ? { r: customRelay } : {}),
      ...(customVault ? { vr: customVault } : {}),
    };
    const encoded = b64uEncode(new TextEncoder().encode(JSON.stringify(payload)));
    const originBase = window.location && /^https?:$/i.test(window.location.protocol)
      ? `${window.location.origin}${window.location.pathname}`
      : "https://feed.aethelburg.network/";
    const url = `${originBase}#pair=${encoded}`;
    const svg = window.FEED_QR && typeof window.FEED_QR.toSvg === "function" ? window.FEED_QR.toSvg(url, 2) : "";
    saveVaultMeta({ enabled: true });
    return { url, code: `PAIR:${encoded}`, svg, pubId: id.pubId, name: id.name };
  }

  async function parseDevicePairInput(rawStr) {
    let s = String(rawStr || "").trim();
    if (!s) throw new Error(T("Kein Kopplungs-Code gefunden", "No pairing code found"));
    const hashIdx = s.indexOf("#pair=");
    if (hashIdx >= 0) s = s.slice(hashIdx + 6);
    else if (s.startsWith("pair=")) s = s.slice(5);
    else if (s.startsWith("PAIR:")) s = s.slice(5);
    s = s.split(/[&\s]/)[0].trim();
    const obj = JSON.parse(new TextDecoder().decode(b64uDecode(s)));
    if (!obj || obj.v !== 1 || !Array.isArray(obj.s) || obj.s.length !== 3 || !Array.isArray(obj.e) || obj.e.length !== 3) {
      throw new Error(T("Ungültiger Kopplungs-Code", "Invalid pairing code"));
    }
    const pubRaw = buildUncompressedPointFromXY(obj.s[0], obj.s[1]);
    const encPubRaw = buildUncompressedPointFromXY(obj.e[0], obj.e[1]);
    if (b64uDecode(obj.s[2]).length !== 32 || b64uDecode(obj.e[2]).length !== 32) {
      throw new Error(T("Ungültige Schlüssellänge", "Invalid key length"));
    }
    let encPubKey384 = "";
    let encJwkPrivate384 = null;
    if (Array.isArray(obj.e3) && obj.e3.length === 3) {
      const encPubRaw384 = buildUncompressedPointFromXY(obj.e3[0], obj.e3[1], 48);
      if (b64uDecode(obj.e3[2]).length !== 48) {
        throw new Error(T("Ungültige P-384 Schlüssellänge", "Invalid P-384 key length"));
      }
      encPubKey384 = b64uEncode(encPubRaw384);
      encJwkPrivate384 = { kty: "EC", crv: "P-384", x: obj.e3[0], y: obj.e3[1], d: obj.e3[2], ext: true, key_ops: ["deriveBits"] };
    }
    const pubId = (await sha256Hex(pubRaw)).slice(0, 12);
    return {
      v: 1,
      name: String(obj.n || `Feed-${pubId.slice(0, 4)}`).trim().slice(0, 48),
      pubId,
      pubKey: b64uEncode(pubRaw),
      encPubKey: b64uEncode(encPubRaw),
      ...(encPubKey384 ? { encPubKey384, encJwkPrivate384 } : {}),
      jwkPrivate: { kty: "EC", crv: "P-256", x: obj.s[0], y: obj.s[1], d: obj.s[2], ext: true, key_ops: ["sign"] },
      encJwkPrivate: { kty: "EC", crv: "P-256", x: obj.e[0], y: obj.e[1], d: obj.e[2], ext: true, key_ops: ["deriveBits"] },
      relayUrl: typeof obj.r === "string" ? sanitizeRelayUrl(obj.r) : "",
      vaultRelayUrl: typeof obj.vr === "string" ? sanitizeRelayUrl(obj.vr) : "",
    };
  }

  async function applyDevicePairInput(rawStr) {
    const parsed = await parseDevicePairInput(rawStr);
    // Validate keys import cleanly in WebCrypto before overwriting local identity!
    await importPrivateJwk(parsed.jwkPrivate);
    await crypto.subtle.importKey("jwk", parsed.encJwkPrivate, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    if (parsed.encJwkPrivate384) {
      await crypto.subtle.importKey("jwk", parsed.encJwkPrivate384, { name: "ECDH", namedCurve: "P-384" }, false, ["deriveBits"]);
    }
    const nextId = {
      name: parsed.name,
      pubKey: parsed.pubKey,
      pubId: parsed.pubId,
      jwkPrivate: parsed.jwkPrivate,
      encPubKey: parsed.encPubKey,
      encJwkPrivate: parsed.encJwkPrivate,
      ...(parsed.encPubKey384 && parsed.encJwkPrivate384
        ? { encPubKey384: parsed.encPubKey384, encJwkPrivate384: parsed.encJwkPrivate384 }
        : {}),
      createdAt: Date.now(),
    };
    saveStoredIdentity(nextId);
    saveLocalProfile({ displayName: parsed.name });
    prefs.enabled = true;
    if (parsed.relayUrl) prefs.relayUrl = parsed.relayUrl;
    if (parsed.vaultRelayUrl) prefs.vaultRelayUrl = parsed.vaultRelayUrl;
    savePrefs();
    saveVaultMeta({ enabled: true, rev: 0, lastError: "" });
    threadCache.clear();
    wotCache.fetchedAt = 0;
    return { pubId: parsed.pubId, name: parsed.name };
  }

  async function fetchWithTimeout(url, opts = {}, timeoutMs = 12000) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      return await fetch(url, ctrl ? { ...opts, signal: ctrl.signal } : opts);
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error(T("Zeitüberschreitung (Netzwerk)", "Network timeout"));
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function pullEncryptedVault() {
    if (!prefs.enabled) return { ok: false, disabled: true };
    const base = getVaultRelayBase();
    if (!base) return { ok: false, error: "No relay" };
    const id = getIdentitySync();
    if (!id) return { ok: false, noIdentity: true };
    const headers = await getAuthHeaders();
    if (!headers["X-Feed-Auth"]) return { ok: false, error: "Auth unavailable" };
    let resp;
    try {
      resp = await fetchWithTimeout(`${base}/api/social/vault`, { headers }, 12000);
    } catch (err) {
      const msg = String(err?.message || err || "Network error");
      saveVaultMeta({ lastError: msg });
      return { ok: false, error: msg };
    }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      const msg = data.error || `HTTP ${resp.status}`;
      saveVaultMeta({ lastError: msg });
      return { ok: false, error: msg };
    }
    if (!data.vault || !data.vault.ciphertext) {
      saveVaultMeta({ lastError: "" });
      return { ok: true, empty: true, rev: 0, data: null };
    }
    const decrypted = await decryptVaultJson(data.vault.ciphertext, id);
    const rev = Number(data.vault.rev || 1);
    saveVaultMeta({ enabled: true, rev: Math.max(vaultMeta.rev || 0, rev), lastSyncAt: Date.now(), lastError: "" });
    return { ok: true, empty: false, rev, updatedAt: Number(data.vault.updatedAt || 0), data: decrypted };
  }

  async function pushEncryptedVault(snapshotObj, { expectedRev = null } = {}) {
    if (!prefs.enabled) return { ok: false, disabled: true };
    const base = getVaultRelayBase();
    if (!base) return { ok: false, error: "No relay" };
    const id = await ensureIdentity();
    const privKey = await importPrivateJwk(id.jwkPrivate);
    const nextRev = Math.max(1, Number(expectedRev !== null ? expectedRev : vaultMeta.rev || 0) + 1);
    const updatedAt = Math.floor(Date.now() / 1000);
    const ciphertext = await encryptVaultJson(snapshotObj, id);
    if (ciphertext.length > 1_750_000) {
      const msg = T("Sync-Vault zu groß (>1,7 MB)", "Sync vault too large (>1.7 MB)");
      saveVaultMeta({ lastError: msg });
      throw new Error(msg);
    }
    const ctHash = await sha256Hex(ciphertext);
    const msg = ["feed-vault-v1", String(nextRev), ctHash, String(updatedAt), id.pubKey].join("\n");
    const sig = await signMessage(privKey, msg);
    let resp;
    try {
      resp = await fetchWithTimeout(
        `${base}/api/social/vault`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rev: nextRev, ciphertext, updatedAt, pubKey: id.pubKey, sig }),
        },
        18000
      );
    } catch (err) {
      const errMsg = String(err?.message || err || "Network error");
      saveVaultMeta({ lastError: errMsg });
      throw new Error(errMsg);
    }
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 409 && data.conflict && data.vault) {
      let remoteData = null;
      try {
        remoteData = await decryptVaultJson(data.vault.ciphertext, id);
      } catch {}
      const rRev = Number(data.vault.rev || nextRev);
      saveVaultMeta({ rev: rRev });
      return { ok: false, conflict: true, remoteRev: rRev, remoteData };
    }
    if (!resp.ok || !data.ok) {
      const errMsg = data.error || `HTTP ${resp.status}`;
      saveVaultMeta({ lastError: errMsg });
      throw new Error(errMsg);
    }
    saveVaultMeta({ enabled: true, rev: nextRev, lastSyncAt: Date.now(), lastError: "" });
    return { ok: true, rev: nextRev, updatedAt };
  }

  async function buildVaultDeleteHeaders(idObj) {
    const id = idObj || getIdentitySync();
    if (!id || !id.jwkPrivate || !window.crypto?.subtle) return {};
    const ts = Math.floor(Date.now() / 1000);
    const privKey = await importPrivateJwk(id.jwkPrivate);
    const msg = ["feed-vault-delete-v1", String(ts), id.pubKey].join("\n");
    const sig = await signMessage(privKey, msg);
    return { "X-Feed-Vault-Delete": `v1.${ts}.${id.pubKey}.${sig}` };
  }

  async function deleteEncryptedVault({ deleteHeadersOverride = null } = {}) {
    const base = getVaultRelayBase();
    if (!base) return { ok: false, error: "No relay" };
    const headers = deleteHeadersOverride || (await buildVaultDeleteHeaders());
    if (!headers || !headers["X-Feed-Vault-Delete"]) return { ok: false, error: "Delete auth unavailable" };
    const resp = await fetch(`${base}/api/social/vault`, { method: "DELETE", headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      return { ok: false, error: data.error || `HTTP ${resp.status}` };
    }
    return { ok: true, deleted: Number(data.deleted || 0) };
  }

  async function buildRecoveryKit() {
    const pair = await buildDevicePairLink();
    const iso = new Date().toISOString().slice(0, 19).replace("T", " ") + " UTC";
    // v175: Export non-clickable PAIR:... code only (never a clickable #pair= URL that could leak into browser history or link previews!)
    const textFile = [
      "============================================================",
      "  FEED — WIEDERHERSTELLUNGS-SCHLÜSSEL / RECOVERY CODE",
      "============================================================",
      `Name:       ${pair.name || ""}`,
      `ID:         ${formatShortId(pair.pubId)} (${pair.pubId})`,
      `Erstellt:   ${iso}`,
      "",
      "WICHTIG / IMPORTANT:",
      "- Diesen Code privat aufbewahren (Passwortmanager / Papier).",
      "- Niemals mit Fremden teilen — wer ihn hat, kann deinen",
      "  verschlüsselten Sync-Vault entschlüsseln und in deinem Namen posten.",
      "",
      "WIEDERHERSTELLEN / RESTORE (auch ohne 2. aktives Gerät):",
      "1. Feed über HTTPS öffnen (z. B. https://feed.aethelburg.network/)",
      "2. Kreis → EIGENE GERÄTE → Recovery-Code unten einfügen → Koppeln",
      "",
      "RECOVERY CODE:",
      pair.code,
      "============================================================",
      "",
    ].join("\n");
    markRecoverySaved();
    return { ...pair, textFile, filename: `feed-recovery-${pair.pubId.slice(0, 8)}.txt` };
  }

  async function enableDevicePassphraseLock(passphrase) {
    const pass = String(passphrase || "");
    if (pass.length < 6) {
      throw new Error(T("Passphrase muss mindestens 6 Zeichen lang sein", "Passphrase must be at least 6 characters"));
    }
    if (!window.crypto?.subtle) {
      throw new Error(T("WebCrypto nicht verfügbar (HTTPS erforderlich)", "WebCrypto unavailable (HTTPS required)"));
    }
    const id = await ensureIdentity();
    // Snapshot existing local P2P stores into RAM BEFORE deleting plaintext keys!
    if (!Array.isArray(_ramP2PPosts)) _ramP2PPosts = loadLocalWirePosts();
    if (!_ramP2PProfiles || typeof _ramP2PProfiles !== "object") _ramP2PProfiles = loadLocalP2PProfiles();
    if (!Array.isArray(_ramP2POutbox)) _ramP2POutbox = loadOfflineOutbox();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const aesKey = await deriveDeviceLockKey(pass, salt, LOCK_PBKDF2_ITERS);
    cachedIdentity = id;
    _lockAesKey = aesKey;
    _lockSaltB64 = b64uEncode(salt);
    await scheduleEncryptedLockPersist();
    return { ok: true, pubId: id.pubId };
  }

  async function unlockDeviceWithPassphrase(passphrase) {
    const pass = String(passphrase || "");
    if (!pass) throw new Error(T("Bitte Passphrase eingeben", "Please enter passphrase"));
    let env = null;
    try {
      env = JSON.parse(localStorage.getItem(LOCK_KEY) || "null");
    } catch {}
    if (!env || !env.salt || !env.iv || !env.ct) {
      throw new Error(T("Kein verschlüsselter Geräteschutz gefunden", "No encrypted device lock found"));
    }
    const salt = b64uDecode(env.salt);
    const iv = b64uDecode(env.iv);
    const ct = b64uDecode(env.ct);
    const aesKey = await deriveDeviceLockKey(pass, salt, env.iter || LOCK_PBKDF2_ITERS);
    let plainBytes;
    try {
      plainBytes = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, ct));
    } catch {
      throw new Error(T("Falsche Passphrase", "Wrong passphrase"));
    }
    const bundle = JSON.parse(new TextDecoder().decode(plainBytes).trim());
    _lockAesKey = aesKey;
    _lockSaltB64 = String(env.salt);
    cachedIdentity = bundle.identity && bundle.identity.pubKey && bundle.identity.jwkPrivate ? bundle.identity : null;
    cachedAuthToken = null;
    prefs = {
      ...defaultPrefs(),
      ...(bundle.prefs && typeof bundle.prefs === "object" ? bundle.prefs : {}),
      readFilter: normalizeReadFilter(bundle.prefs?.readFilter),
      defaultNameVis: normalizeVis(bundle.prefs?.defaultNameVis),
      defaultContentVis: normalizeVis(bundle.prefs?.defaultContentVis),
      defaultMediaVis: normalizeVis(bundle.prefs?.defaultMediaVis),
      following: bundle.prefs?.following && typeof bundle.prefs.following === "object" ? bundle.prefs.following : {},
      vouches: bundle.prefs?.vouches && typeof bundle.prefs.vouches === "object" ? bundle.prefs.vouches : {},
      groups: normalizeFriendGroups(bundle.prefs?.groups),
      muted: bundle.prefs?.muted && typeof bundle.prefs.muted === "object" ? bundle.prefs.muted : {},
      dismissedRequests: bundle.prefs?.dismissedRequests && typeof bundle.prefs.dismissedRequests === "object" ? bundle.prefs.dismissedRequests : {},
    };
    peerEncKeysCache = bundle.peerEncKeys && typeof bundle.peerEncKeys === "object" ? bundle.peerEncKeys : {};
    peerEncKeys384Cache = bundle.peerEncKeys384 && typeof bundle.peerEncKeys384 === "object" ? bundle.peerEncKeys384 : {};
    ownSealedRecipsCache = bundle.ownSealedRecips && typeof bundle.ownSealedRecips === "object" ? bundle.ownSealedRecips : {};
    _ramP2PPosts = Array.isArray(bundle.p2pPosts) ? bundle.p2pPosts : [];
    _ramP2PProfiles = bundle.p2pProfiles && typeof bundle.p2pProfiles === "object" ? bundle.p2pProfiles : {};
    _ramP2POutbox = Array.isArray(bundle.p2pOutbox) ? bundle.p2pOutbox : [];
    purgePlaintextLockedKeys();
    return { ok: true, pubId: cachedIdentity?.pubId || "" };
  }

  function lockDeviceNow() {
    _lockAesKey = null;
    _lockSaltB64 = "";
    cachedIdentity = null;
    cachedAuthToken = null;
    peerEncKeysCache = {};
    peerEncKeys384Cache = {};
    ownSealedRecipsCache = {};
    prefs = defaultPrefs();
    _ramP2PPosts = [];
    _ramP2PProfiles = {};
    _ramP2POutbox = [];
    threadCache.clear();
    wotCache = { root: "", nodes: {}, myVouches: [], mutualIds: [], incomingRequests: [], fetchedAt: 0 };
    return true;
  }

  async function disableDevicePassphraseLock(currentPassphrase) {
    if (!hasDevicePassphraseLock()) return { ok: true };
    // Always verify passphrase cryptographically before downgrading lock to plaintext localStorage!
    await unlockDeviceWithPassphrase(currentPassphrase);
    const idSnap = cachedIdentity;
    const prefsSnap = { ...prefs };
    const peerSnap = { ...peerEncKeysCache };
    const peer384Snap = { ...peerEncKeys384Cache };
    const ownRecipSnap = { ...ownSealedRecipsCache };
    const postsSnap = Array.isArray(_ramP2PPosts) ? _ramP2PPosts.slice(0, 300) : [];
    const profSnap = _ramP2PProfiles && typeof _ramP2PProfiles === "object" ? { ..._ramP2PProfiles } : {};
    const outboxSnap = Array.isArray(_ramP2POutbox) ? _ramP2POutbox.slice(0, 60) : [];
    _lockAesKey = null;
    _lockSaltB64 = "";
    _ramP2PPosts = null;
    _ramP2PProfiles = null;
    _ramP2POutbox = null;
    try { localStorage.removeItem(LOCK_KEY); } catch {}
    if (idSnap) {
      try { localStorage.setItem(ID_KEY, JSON.stringify(idSnap)); } catch {}
    }
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefsSnap)); } catch {}
    try { localStorage.setItem(PEER_ENC_KEYS_KEY, JSON.stringify(peerSnap)); } catch {}
    try { localStorage.setItem(PEER_ENC_KEYS_384_KEY, JSON.stringify(peer384Snap)); } catch {}
    try { localStorage.setItem(OWN_SEALED_RECIPS_KEY, JSON.stringify(ownRecipSnap)); } catch {}
    try { localStorage.setItem(P2P_POSTS_KEY, JSON.stringify(postsSnap)); } catch {}
    try { localStorage.setItem(P2P_PROFILES_KEY, JSON.stringify(profSnap)); } catch {}
    try { localStorage.setItem(P2P_OUTBOX_KEY, JSON.stringify(outboxSnap)); } catch {}
    return { ok: true };
  }

  function wipeAllLocalSocialStorage() {
    _lockAesKey = null;
    _lockSaltB64 = "";
    _ramP2PPosts = null;
    _ramP2PProfiles = null;
    _ramP2POutbox = null;
    cachedIdentity = null;
    cachedAuthToken = null;
    peerEncKeysCache = {};
    peerEncKeys384Cache = {};
    ownSealedRecipsCache = {};
    prefs = defaultPrefs();
    vaultMeta = { enabled: false, rev: 0, lastSyncAt: 0, recoverySavedAt: 0, lastError: "" };
    threadCache.clear();
    wotCache = { root: "", nodes: {}, myVouches: [], mutualIds: [], incomingRequests: [], fetchedAt: 0 };
    try {
      for (const k of [LOCK_KEY, ID_KEY, PREFS_KEY, VAULT_META_KEY, PEER_ENC_KEYS_KEY, PEER_ENC_KEYS_384_KEY, OWN_SEALED_RECIPS_KEY, P2P_POSTS_KEY, P2P_PROFILES_KEY, P2P_OUTBOX_KEY, "feed_social_profile_v1"]) {
        localStorage.removeItem(k);
      }
    } catch {}
  }

  async function disconnectDeviceIdentity() {
    const oldId = getIdentitySync();
    const oldPubId = oldId?.pubId || "";
    cachedIdentity = null;
    cachedAuthToken = null;
    try {
      localStorage.removeItem(ID_KEY);
    } catch {}
    saveVaultMeta({ enabled: false, rev: 0, lastSyncAt: 0, recoverySavedAt: 0, lastError: "" });
    threadCache.clear();
    wotCache.fetchedAt = 0;
    let fresh = null;
    if (window.crypto?.subtle) {
      try {
        fresh = await ensureIdentity();
      } catch {}
    }
    return { ok: true, oldPubId, newPubId: fresh?.pubId || "", newName: fresh?.name || "" };
  }

  async function rotateIdentityAndVault(buildSnapshotFn) {
    if (!window.crypto?.subtle) {
      throw new Error(T("WebCrypto nicht verfügbar (HTTPS erforderlich)", "WebCrypto unavailable (HTTPS required)"));
    }
    if (!prefs.enabled || !getVaultRelayBase()) {
      throw new Error(T("Relay muss für Schlüssel-Rotation aktiv sein", "Relay must be enabled for key rotation"));
    }
    const oldId = await ensureIdentity();
    const oldDeleteHeaders = await buildVaultDeleteHeaders(oldId);
    const oldProfile = getLocalProfile();
    const keepName = String(oldId.name || oldProfile.displayName || "").trim();

    // Generate brand-new ECDSA P-256 + ECDH P-256 keypairs
    const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const pubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
    const jwkPrivate = await crypto.subtle.exportKey("jwk", kp.privateKey);
    const pubKey = b64uEncode(pubRaw);
    const pubId = (await sha256Hex(pubRaw)).slice(0, 12);

    const encKp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const encPubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", encKp.publicKey));
    const encJwkPrivate = await crypto.subtle.exportKey("jwk", encKp.privateKey);

    const encKp384 = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-384" }, true, ["deriveBits"]);
    const encPubRaw384 = new Uint8Array(await crypto.subtle.exportKey("raw", encKp384.publicKey));
    const encJwkPrivate384 = await crypto.subtle.exportKey("jwk", encKp384.privateKey);

    const nextName =
      keepName && !/^Feed-[a-f0-9]{4}$/i.test(keepName) ? keepName : `Feed-${pubId.slice(0, 4)}`;
    const nextId = {
      name: nextName,
      pubKey,
      pubId,
      jwkPrivate,
      encPubKey: b64uEncode(encPubRaw),
      encJwkPrivate,
      encPubKey384: b64uEncode(encPubRaw384),
      encJwkPrivate384,
      createdAt: Date.now(),
    };

    // Two-phase atomic rotation: upload new encrypted vault FIRST; rollback cleanly on any network error!
    saveStoredIdentity(nextId);
    try {
      const snap = typeof buildSnapshotFn === "function" ? buildSnapshotFn() : { schema: "feed-vault-snap-v1", exportedAt: Date.now() };
      await pushEncryptedVault(snap, { expectedRev: 0 });
    } catch (err) {
      saveStoredIdentity(oldId);
      throw err;
    }

    saveLocalProfile({ ...oldProfile, displayName: nextName });
    saveVaultMeta({ enabled: true, rev: 1, lastSyncAt: Date.now(), recoverySavedAt: 0, lastError: "" });
    threadCache.clear();
    wotCache.fetchedAt = 0;

    // Now safely purge old server-side vault ciphertext with domain-separated X-Feed-Vault-Delete signature!
    let oldVaultDeleted = false;
    try {
      const delRes = await deleteEncryptedVault({ deleteHeadersOverride: oldDeleteHeaders });
      oldVaultDeleted = !!(delRes && delRes.ok);
    } catch {}
    // Best-effort publish of new profile/encPubKey
    publishProfile({ displayName: nextName }).catch(() => {});

    return { ok: true, oldPubId: oldId.pubId, newPubId: nextId.pubId, newName: nextId.name, oldVaultDeleted };
  }

  /* ==================== 8. ZERO-KNOWLEDGE E2EE SHARED BAY ROOMS (v178) ==================== */
  const ROOM_PREFIX = "FEED_ROOM_V1:";

  function createRoomCredentials() {
    if (!window.crypto?.getRandomValues) {
      throw new Error(T("WebCrypto nicht verfügbar", "WebCrypto unavailable"));
    }
    const idBytes = crypto.getRandomValues(new Uint8Array(16));
    const roomId = Array.from(idBytes, (b) => b.toString(16).padStart(2, "0")).join("");
    const keyBytes = crypto.getRandomValues(new Uint8Array(32));
    const roomKey = b64uEncode(keyBytes);
    return { roomId, roomKey };
  }

  function parseRoomInvite(raw) {
    let s = String(raw || "").trim();
    const m = s.match(/#room=([a-f0-9]{16,40}):([A-Za-z0-9_-]{32,80})/i);
    if (m) {
      return { roomId: m[1].toLowerCase(), roomKey: m[2] };
    }
    const mBare = s.match(/^([a-f0-9]{16,40}):([A-Za-z0-9_-]{32,80})$/i);
    if (mBare) {
      return { roomId: mBare[1].toLowerCase(), roomKey: mBare[2] };
    }
    return null;
  }

  function buildRoomShareLink(roomId, roomKey) {
    const cleanId = String(roomId || "").replace(/[^a-f0-9]/gi, "").toLowerCase();
    const cleanKey = String(roomKey || "").replace(/[^A-Za-z0-9_-]/g, "");
    return `${getPublicShareBase()}#room=${cleanId}:${cleanKey}`;
  }

  async function deriveRoomToken(roomId, roomKey) {
    const cleanId = String(roomId || "").replace(/[^a-f0-9]/gi, "").toLowerCase();
    return await sha256Hex(`feed-room-write-v1:${cleanId}:${String(roomKey || "")}`);
  }

  async function deriveRoomAesKey(roomId, roomKey) {
    if (!window.crypto?.subtle) {
      throw new Error(T("WebCrypto nicht verfügbar (HTTPS oder localhost erforderlich)", "WebCrypto unavailable (requires HTTPS or localhost)"));
    }
    const cleanId = String(roomId || "").replace(/[^a-f0-9]/gi, "").toLowerCase();
    const keyBytes = b64uDecode(roomKey);
    const ikm = await crypto.subtle.importKey("raw", keyBytes, "HKDF", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: new TextEncoder().encode("feed-room-salt-v1"),
        info: new TextEncoder().encode(`feed-room-v1:${cleanId}`),
      },
      ikm,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function encryptRoomJson(obj, roomId, roomKey) {
    const cleanId = String(roomId || "").replace(/[^a-f0-9]/gi, "").toLowerCase();
    const aesKey = await deriveRoomAesKey(cleanId, roomKey);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const pt = encodePaddedE2eeJson(obj, 4096, 820_000);
    const aad = new TextEncoder().encode(`feed-room-v1:${cleanId}`);
    const ctBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, aesKey, pt);
    return `${ROOM_PREFIX}${b64uEncode(iv)}.${b64uEncode(new Uint8Array(ctBuf))}`;
  }

  async function decryptRoomJson(wire, roomId, roomKey) {
    const raw = String(wire || "").trim();
    if (!raw.startsWith(ROOM_PREFIX)) throw new Error("Unbekanntes Raum-Format");
    const cleanId = String(roomId || "").replace(/[^a-f0-9]/gi, "").toLowerCase();
    const rest = raw.slice(ROOM_PREFIX.length);
    const dot = rest.indexOf(".");
    if (dot < 8) throw new Error("Ungültiger Raum-Ciphertext");
    const iv = b64uDecode(rest.slice(0, dot));
    const ct = b64uDecode(rest.slice(dot + 1));
    const aesKey = await deriveRoomAesKey(cleanId, roomKey);
    const aad = new TextEncoder().encode(`feed-room-v1:${cleanId}`);
    const ptBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad }, aesKey, ct);
    return JSON.parse(new TextDecoder().decode(ptBuf));
  }

  async function pullSharedRoom(roomId, roomKey, { sinceRev = 0 } = {}) {
    if (!prefs.enabled) return { ok: false, disabled: true };
    const base = getRelayBase();
    if (!base) return { ok: false, error: "No relay" };
    const cleanId = String(roomId || "").replace(/[^a-f0-9]/gi, "").toLowerCase();
    const tok = await deriveRoomToken(cleanId, roomKey);
    const revQ = Number(sinceRev) > 0 ? `&sinceRev=${Math.floor(Number(sinceRev))}` : "";
    let resp;
    try {
      resp = await fetchWithTimeout(
        `${base}/api/social/room?id=${encodeURIComponent(cleanId)}${revQ}`,
        { headers: { "X-Feed-Room-Token": tok } },
        12000
      );
    } catch (err) {
      return { ok: false, error: String(err?.message || err || "Network error") };
    }
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 404 || data.revoked) {
      return { ok: false, revoked: true, error: data.error || T("Raum beendet oder Schlüssel rotiert", "Room ended or key rotated") };
    }
    if (resp.ok && data.ok && data.unchanged) {
      return {
        ok: true,
        unchanged: true,
        roomId: cleanId,
        rev: Number(data.rev || sinceRev || 1),
        ownerPubId: data.ownerPubId || "",
        writePolicy: data.writePolicy === "owner" ? "owner" : "anyone",
      };
    }
    if (!resp.ok || !data.ok || !data.room?.ciphertext) {
      return { ok: false, error: data.error || `HTTP ${resp.status}` };
    }
    const decrypted = await decryptRoomJson(data.room.ciphertext, cleanId, roomKey);
    return {
      ok: true,
      roomId: cleanId,
      ownerPubId: data.room.ownerPubId || "",
      rev: Number(data.room.rev || 1),
      updatedAt: Number(data.room.updatedAt || 0),
      lastPubId: data.room.lastPubId || "",
      writePolicy: data.room.writePolicy === "owner" ? "owner" : "anyone",
      data: decrypted,
    };
  }

  async function pushSharedRoom(roomId, roomKey, snapshotObj, { expectedRev = 0, writePolicy = "" } = {}) {
    if (!prefs.enabled) return { ok: false, disabled: true };
    const base = getRelayBase();
    if (!base) return { ok: false, error: "No relay" };
    const cleanId = String(roomId || "").replace(/[^a-f0-9]/gi, "").toLowerCase();
    const id = await ensureIdentity();
    const privKey = await importPrivateJwk(id.jwkPrivate);
    const nextRev = Math.max(1, Number(expectedRev || 0) + 1);
    const updatedAt = Math.floor(Date.now() / 1000);
    const ciphertext = await encryptRoomJson(snapshotObj, cleanId, roomKey);
    if (ciphertext.length > 1_180_000) {
      throw new Error(T("Live-Raum zu groß (>1,1 MB) — bitte große Bilder verkleinern", "Live room too large (>1.1 MB) — please shrink large images"));
    }
    const ctHash = await sha256Hex(ciphertext);
    const msg = ["feed-room-v1", cleanId, String(nextRev), ctHash, String(updatedAt), id.pubKey].join("\n");
    const sig = await signMessage(privKey, msg);
    const roomToken = await deriveRoomToken(cleanId, roomKey);
    const payload = { roomId: cleanId, roomToken, rev: nextRev, ciphertext, updatedAt, pubKey: id.pubKey, sig };
    if (writePolicy === "owner" || writePolicy === "anyone") payload.writePolicy = writePolicy;
    const resp = await fetchWithTimeout(
      `${base}/api/social/room`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      18000
    );
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 410 || data.revoked) {
      return { ok: false, revoked: true, error: data.error || T("Raum wurde rotiert oder beendet", "Room was rotated or ended") };
    }
    if (resp.status === 403 && data.readOnly) {
      return { ok: false, readOnly: true, error: data.error || T("Nur lesen: nur der Ersteller darf diesen Raum ändern", "Read-only: only the room owner can save changes") };
    }
    if (resp.status === 409 && data.conflict && data.room) {
      let remoteData = null;
      try {
        remoteData = await decryptRoomJson(data.room.ciphertext, cleanId, roomKey);
      } catch {}
      return {
        ok: false,
        conflict: true,
        remoteRev: Number(data.room.rev || nextRev),
        ownerPubId: data.room.ownerPubId || "",
        writePolicy: data.room.writePolicy === "owner" ? "owner" : "anyone",
        remoteData,
      };
    }
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    return {
      ok: true,
      roomId: cleanId,
      ownerPubId: data.room?.ownerPubId || id.pubId,
      writePolicy: data.room?.writePolicy === "owner" ? "owner" : "anyone",
      rev: nextRev,
      updatedAt,
    };
  }

  async function buildRoomDeleteHeaders(roomId, idObj = null) {
    const id = idObj || (await ensureIdentity());
    const cleanId = String(roomId || "").replace(/[^a-f0-9]/gi, "").toLowerCase();
    if (!id || !id.jwkPrivate || !cleanId || !window.crypto?.subtle) return {};
    const ts = Math.floor(Date.now() / 1000);
    const privKey = await importPrivateJwk(id.jwkPrivate);
    const msg = ["feed-room-delete-v1", String(ts), cleanId, id.pubKey].join("\n");
    const sig = await signMessage(privKey, msg);
    return { "X-Feed-Room-Delete": `v1.${ts}.${id.pubKey}.${sig}` };
  }

  async function deleteSharedRoom(roomId) {
    const base = getRelayBase();
    if (!base) return { ok: false, error: "No relay" };
    const cleanId = String(roomId || "").replace(/[^a-f0-9]/gi, "").toLowerCase();
    const headers = await buildRoomDeleteHeaders(cleanId);
    if (!headers["X-Feed-Room-Delete"]) return { ok: false, error: "Delete auth unavailable" };
    const resp = await fetchWithTimeout(
      `${base}/api/social/room?id=${encodeURIComponent(cleanId)}`,
      {
        method: "DELETE",
        headers,
      },
      10000
    );
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      return { ok: false, status: resp.status, error: data.error || `HTTP ${resp.status}` };
    }
    return { ok: true, deleted: Number(data.deleted || 0) };
  }

  async function rotateSharedRoom(oldRoomId, snapshotObj, { writePolicy = "anyone" } = {}) {
    // Atomic two-phase rotation: create & upload fresh room FIRST, then revoke old room on relay!
    const nextCreds = createRoomCredentials();
    const pushed = await pushSharedRoom(nextCreds.roomId, nextCreds.roomKey, snapshotObj, { expectedRev: 0, writePolicy });
    if (!pushed || !pushed.ok) {
      throw new Error(pushed?.error || T("Neuer Raum-Key konnte nicht aktiviert werden", "Could not activate new room key"));
    }
    const delRes = oldRoomId ? await deleteSharedRoom(oldRoomId).catch((e) => ({ ok: false, error: String(e?.message || e) })) : { ok: true, deleted: 0 };
    return {
      ok: true,
      roomId: nextCreds.roomId,
      roomKey: nextCreds.roomKey,
      ownerPubId: pushed.ownerPubId,
      writePolicy: pushed.writePolicy || writePolicy,
      rev: pushed.rev,
      shareUrl: buildRoomShareLink(nextCreds.roomId, nextCreds.roomKey),
      oldDeleted: !!delRes.ok,
      oldDeleteError: delRes.ok ? "" : delRes.error || "",
    };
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
      aliases: { ...(prefs.aliases || {}) },
      syncPartners: { ...(prefs.syncPartners || {}) },
      groups: getFriendGroups(),
      muted: { ...prefs.muted },
      dismissedRequests: { ...prefs.dismissedRequests },
    }),
    getRelayBase,
    getVaultRelayBase,
    setReadFilter,
    setDefaultVisibility,
    setEnabled,
    setRelayUrl,
    setVaultRelayUrl,
    followPerson,
    unfollowPerson,
    getPeerAlias,
    setPeerAlias,
    resolvePeerDisplayName,
    mutePerson,
    unmutePerson,
    buildFollowLink,
    parseFollowInput,
    atomFeedUrl,
    exportBackupState,
    importBackupState,
    getAuthHeaders,
    registerPeerEncKey,
    registerPeerEncKey384,
    markLocalPeerPaired,
    addSyncPartner,
    removeSyncPartner,
    getSyncPartners,
    getPeerEncKey,
    getPeerEncKey384,
    getMutualEncKeys,
    getMutualEncKeysForGroup,
    encryptEnvelopeV1,
    decryptEnvelopeV1,
    encryptObjectForMutuals,
    decryptObjectEnvelope,
    switchPostAudience,
    findUnsealedOwnE2eePosts,
    resealOwnE2eePosts,
    maybeDecryptPost,
    ingestP2PPost,
    verifyProfileSignature,
    ingestP2PProfile,
    getLocalWirePosts: loadLocalWirePosts,
    getLocalP2PProfile,
    getLocalP2PProfiles: loadLocalP2PProfiles,
    getOutboxCount,
    flushOfflineOutbox,
    buildSignedLocalProfile,
    exportOfflineBundle,
    importOfflineBundle,
    getLastFeedSyncDiag,
    getVaultMeta,
    setVaultEnabled,
    markRecoverySaved,
    buildRecoveryKit,
    buildDevicePairLink,
    parseDevicePairInput,
    applyDevicePairInput,
    pullEncryptedVault,
    pushEncryptedVault,
    deleteEncryptedVault,
    buildVaultDeleteHeaders,
    wipeAllLocalSocialStorage,
    hasDevicePassphraseLock,
    isDeviceLocked,
    enableDevicePassphraseLock,
    unlockDeviceWithPassphrase,
    lockDeviceNow,
    disableDevicePassphraseLock,
    disconnectDeviceIdentity,
    rotateIdentityAndVault,
    createRoomCredentials,
    parseRoomInvite,
    buildRoomShareLink,
    pullSharedRoom,
    pushSharedRoom,
    deleteSharedRoom,
    rotateSharedRoom,
    clearCache: () => {
      threadCache.clear();
      wotCache.fetchedAt = 0;
    },
  };
})();
