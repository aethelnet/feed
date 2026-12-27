// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/* Feed v1.1 — Local-First P2P WebRTC Sync (Zero external STUN leaks, LAN/WLAN router-unplugged resilience,
 * compact QR/code completely-offline handshake, 1-hop signed post gossip & E2EE key exchange). */
(function () {
  const T = (de, en) => (window.FEED_I18N ? window.FEED_I18N.t(de, en) : de);

  const CLIENT_ID = (() => {
    try {
      const prev = sessionStorage.getItem("feed_p2p_cid_v1");
      if (prev && /^[A-Za-z0-9_-]{6,24}$/.test(prev)) return prev;
      const arr = new Uint8Array(6);
      crypto.getRandomValues(arr);
      const cid = "c_" + Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
      sessionStorage.setItem("feed_p2p_cid_v1", cid);
      return cid;
    } catch {
      return "c_" + Math.random().toString(36).slice(2, 10);
    }
  })();

  // Strictly local ICE (no external STUN servers -> zero third-party IP leak & instant offline gathering!)
  const LOCAL_RTC_CONFIG = { iceServers: [] };

  // peerKey (`pubId::clientId` or `manual::id`) -> PeerEntry
  const peers = new Map();
  const seenSigs = new Set();
  let pollTimer = null;
  let keepaliveTimer = null;
  let running = false;
  let manualPc = null;
  let manualKey = null;

  function b64uEncStr(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function b64uDecStr(b64u) {
    const pad = b64u.length % 4 === 0 ? "" : "=".repeat(4 - (b64u.length % 4));
    const bin = atob(String(b64u).replace(/-/g, "+").replace(/_/g, "/") + pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function emitUpdate(detail) {
    try {
      window.dispatchEvent(new CustomEvent("feed-p2p-update", { detail: detail || {} }));
    } catch {}
  }

  /* ---- Compact DataChannel SDP Minifier (fits complete Offer/Answer + LAN candidates inside ~420-byte QR!) ---- */
  function minifySdp(sdp, type) {
    const lines = String(sdp || "").split(/\r?\n/);
    let ufrag = "";
    let pwd = "";
    let fp = "";
    let setup = type === "offer" ? "actpass" : "active";
    const cands = [];
    for (const ln of lines) {
      if (ln.startsWith("a=ice-ufrag:")) ufrag = ln.slice(12).trim();
      else if (ln.startsWith("a=ice-pwd:")) pwd = ln.slice(10).trim();
      else if (ln.startsWith("a=fingerprint:sha-256 ")) fp = ln.slice(22).trim().replace(/:/g, "").toLowerCase();
      else if (ln.startsWith("a=setup:")) setup = ln.slice(8).trim();
      else if (ln.startsWith("a=candidate:")) {
        // Keep compact host UDP/TCP candidate tuples: [ip, port, proto, tcptype]
        const p = ln.slice(12).trim().split(/\s+/);
        if (p.length >= 8 && p[6] === "typ" && p[7] === "host") {
          const proto = String(p[2] || "udp").toLowerCase();
          const ip = p[4];
          const port = Number(p[5]);
          if (ip && port > 0 && port < 65536 && cands.length < 6) {
            const key = `${ip}:${port}:${proto}`;
            if (!cands.some((c) => `${c[0]}:${c[1]}:${c[2]}` === key)) {
              cands.push([ip, port, proto === "tcp" ? "t" : "u"]);
            }
          }
        }
      }
    }
    if (!ufrag || !pwd || fp.length !== 64) {
      return { raw: sdp, t: type === "offer" ? "o" : "a" };
    }
    return { t: type === "offer" ? "o" : "a", u: ufrag, p: pwd, f: fp, s: setup, c: cands };
  }

  function expandSdp(mini) {
    if (!mini || typeof mini !== "object") throw new Error("Invalid signal object");
    const type = mini.t === "a" ? "answer" : "offer";
    if (mini.raw) return { type, sdp: String(mini.raw) };
    const fpPairs = String(mini.f || "").toUpperCase().match(/.{2}/g);
    if (!mini.u || !mini.p || !fpPairs || fpPairs.length !== 32) {
      throw new Error("Incomplete compact SDP");
    }
    const fpStr = fpPairs.join(":");
    const setup = ["actpass", "active", "passive"].includes(mini.s) ? mini.s : type === "offer" ? "actpass" : "active";
    const lines = [
      "v=0",
      "o=- 42424242 2 IN IP4 127.0.0.1",
      "s=-",
      "t=0 0",
      "a=group:BUNDLE 0",
      "a=msid-semantic: WMS",
      "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
      "c=IN IP4 0.0.0.0",
      `a=ice-ufrag:${mini.u}`,
      `a=ice-pwd:${mini.p}`,
      "a=ice-options:trickle",
      `a=fingerprint:sha-256 ${fpStr}`,
      `a=setup:${setup}`,
      "a=mid:0",
      "a=sctp-port:5000",
      "a=max-message-size:262144",
    ];
    let idx = 1;
    for (const c of Array.isArray(mini.c) ? mini.c : []) {
      const ip = String(c[0] || "").trim();
      const port = Number(c[1] || 0);
      const proto = c[2] === "t" ? "tcp" : "udp";
      if (!ip || !port) continue;
      const prio = 2122260223 - idx * 100;
      const extra = proto === "tcp" ? " tcptype active" : "";
      lines.push(`a=candidate:${idx} 1 ${proto} ${prio} ${ip} ${port} typ host${extra}`);
      idx++;
    }
    return { type, sdp: lines.join("\r\n") + "\r\n" };
  }

  function encodeCompactCode(obj) {
    return "FEED1:" + b64uEncStr(JSON.stringify(obj));
  }

  function extractCompactCode(rawStr) {
    const s = String(rawStr || "").trim();
    const m = s.match(/FEED1:[A-Za-z0-9_-]+/);
    return m ? m[0] : s.replace(/\s+/g, "");
  }

  function decodeCompactCode(rawStr) {
    const clean = extractCompactCode(rawStr);
    if (!clean.startsWith("FEED1:")) throw new Error(T("Kein gültiger FEED1:-Code", "Not a valid FEED1: code"));
    return JSON.parse(b64uDecStr(clean.slice(6)));
  }

  function buildQrLink(code) {
    try {
      const host = String(window.location?.hostname || "").toLowerCase();
      const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
      const origin = window.location?.origin || "https://feed.aethelburg.network";
      const path = window.location?.pathname || "/";
      if (/^https?:\/\//i.test(origin) && !isLoopback) return `${origin}${path}#p2p=${code}`;
    } catch {}
    return `https://feed.aethelburg.network/#p2p=${code}`;
  }

  function normalizePairMode(raw) {
    const s = String(raw || "").trim().toLowerCase();
    if (s === "o" || s === "once") return "once";
    if (s === "c" || s === "courier" || s === "sync") return "courier";
    return "friend";
  }

  function modeToWire(mode) {
    const m = normalizePairMode(mode);
    return m === "once" ? "o" : m === "courier" ? "c" : "f";
  }

  function stricterPairMode(a, b) {
    const rank = { friend: 0, courier: 1, once: 2 };
    const ma = normalizePairMode(a);
    const mb = normalizePairMode(b);
    return rank[mb] > rank[ma] ? mb : ma;
  }

  function isAllowedForBlindSync(wp) {
    // Blind courier / one-time sync ONLY carries strictly public posts (all content, public/no media, public/no name)
    // OR already client-side E2EE envelopes!
    if (!wp || typeof wp !== "object") return false;
    if (String(wp.bodyText || "").trim().startsWith("FEED_E2EE_V1:")) return true;
    const cVis = String(wp.contentVisibility || "all").toLowerCase();
    const mVis = String(wp.mediaVisibility || cVis).toLowerCase();
    const nVis = String(wp.nameVisibility || "all").toLowerCase();
    return cVis === "all" && (mVis === "all" || mVis === "none") && (nVis === "all" || nVis === "none");
  }

  function inspectCompactCode(rawStr) {
    const code = extractCompactCode(rawStr);
    const data = decodeCompactCode(code);
    return {
      kind: data.t === "a" ? "answer" : "offer",
      mode: normalizePairMode(data.m),
      code,
      peerName: data.n || "",
      pubId: data.pid || "",
    };
  }

  const HANDSHAKE_CHANNEL_NAME = "feed-p2p-handshake-v1";
  let handshakeBc = null;
  function ensureHandshakeChannel() {
    if (handshakeBc || typeof BroadcastChannel === "undefined") return handshakeBc;
    try {
      handshakeBc = new BroadcastChannel(HANDSHAKE_CHANNEL_NAME);
      handshakeBc.onmessage = (ev) => {
        const msg = ev?.data;
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "answer" && msg.code && manualPc && manualKey) {
          completeManualAnswer(msg.code)
            .then((res) => {
              try { handshakeBc.postMessage({ type: "answer-ack", ok: true, peer: res.peer }); } catch {}
              emitUpdate({ type: "manual-answer-applied", peer: res.peer });
            })
            .catch(() => {});
        }
      };
    } catch {}
    return handshakeBc;
  }

  function relayAnswerToWaitingTab(answerCode) {
    const code = extractCompactCode(answerCode);
    if (typeof BroadcastChannel === "undefined") return Promise.resolve(false);
    return new Promise((resolve) => {
      let done = false;
      try {
        const bc = new BroadcastChannel(HANDSHAKE_CHANNEL_NAME);
        const tm = setTimeout(() => {
          if (!done) {
            done = true;
            try { bc.close(); } catch {}
            resolve(false);
          }
        }, 1200);
        bc.onmessage = (ev) => {
          if (ev?.data?.type === "answer-ack" && !done) {
            done = true;
            clearTimeout(tm);
            try { bc.close(); } catch {}
            resolve(true);
          }
        };
        bc.postMessage({ type: "answer", code });
      } catch {
        resolve(false);
      }
    });
  }

  function waitIceComplete(pc, maxMs = 2400) {
    if (pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        pc.removeEventListener("icegatheringstatechange", onState);
        clearTimeout(tm);
        resolve();
      };
      const onState = () => {
        if (pc.iceGatheringState === "complete") finish();
      };
      const tm = setTimeout(finish, maxMs);
      pc.addEventListener("icegatheringstatechange", onState);
    });
  }

  /* ---- Peer Entry & DataChannel Framing ---- */
  function safeSend(dc, obj) {
    if (!dc || dc.readyState !== "open") return false;
    try {
      const txt = JSON.stringify(obj);
      if (txt.length > 220000) return false;
      dc.send(txt);
      return true;
    } catch {
      return false;
    }
  }

  async function sendHelloSync(entry) {
    const S = window.FEED_SOCIAL;
    if (!S || !entry || !entry.dc || entry.dc.readyState !== "open") return;
    try {
      const mode = normalizePairMode(entry.mode || "friend");
      const isBlind = mode !== "friend";
      const rawProf = await S.buildSignedLocalProfile();
      // Keep signed profiles intact so peers can cryptographically verify ECDSA signatures before trusting any fields;
      // in blind courier / one-time mode the receiver strictly skips registering encPubKeys (registerEncKeys: false).
      const profile = rawProf;
      const peerProfs = S.getLocalP2PProfiles
        ? Object.values(S.getLocalP2PProfiles()).slice(0, 40)
        : [];
      const allWire = (S.getLocalWirePosts() || []).slice(0, 80);
      const wirePosts = isBlind ? allWire.filter(isAllowedForBlindSync) : allWire;
      const firstBatch = wirePosts.slice(0, 20);
      const ok = safeSend(entry.dc, {
        t: "hello",
        mode,
        profile,
        profiles: peerProfs,
        posts: firstBatch,
      });
      if (!ok) {
        safeSend(entry.dc, { t: "hello", mode, profile, profiles: peerProfs.slice(0, 16), posts: [] });
        for (const wp of wirePosts) {
          safeSend(entry.dc, { t: "post", post: wp });
        }
      } else if (wirePosts.length > firstBatch.length) {
        for (const wp of wirePosts.slice(firstBatch.length)) {
          safeSend(entry.dc, { t: "post", post: wp });
        }
      }
    } catch {}
  }

  async function handleDcMessage(entry, rawData) {
    const S = window.FEED_SOCIAL;
    if (!S) return;
    let msg;
    try {
      msg = JSON.parse(String(rawData || ""));
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;
    if (msg.t === "ping") {
      safeSend(entry.dc, { t: "pong" });
      return;
    }
    if (msg.t === "pong") {
      entry.lastSeenAt = Date.now();
      return;
    }
    if (msg.t === "hello") {
      entry.lastSeenAt = Date.now();
      if (msg.mode) {
        entry.mode = stricterPairMode(entry.mode || "friend", msg.mode);
      }
      const mode = normalizePairMode(entry.mode || "friend");
      if (msg.profile && msg.profile.pubId) {
        // Verify ECDSA signature on intact signed profile; ONLY register ECDH encryption keys when truly pairing as Friends!
        const prof = await S.ingestP2PProfile(msg.profile, { registerEncKeys: mode === "friend" });
        if (prof) {
          entry.pubId = prof.pubId;
          entry.name = prof.displayName || S.formatShortId(prof.pubId);
          if (entry.manual) {
            if (mode === "friend" && typeof S.markLocalPeerPaired === "function") {
              S.markLocalPeerPaired(prof.pubId, prof.displayName, prof.pubKey || "", prof.encPubKey || "", prof.encPubKey384 || "");
            } else if (mode === "courier" && typeof S.addSyncPartner === "function") {
              S.addSyncPartner({ pubId: prof.pubId, name: prof.displayName, pubKey: prof.pubKey || "" });
            }
            // mode === "once": intentionally persist ZERO contact record!
          }
        }
      }
      if (Array.isArray(msg.profiles)) {
        for (const p of msg.profiles.slice(0, 40)) {
          if (p && p.pubId) {
            await S.ingestP2PProfile(p, { registerEncKeys: mode === "friend" });
          }
        }
      }
      let newPosts = 0;
      const syncedAuthors = new Set();
      for (const wp of Array.isArray(msg.posts) ? msg.posts : []) {
        if (!wp || !wp.sig) continue;
        if (seenSigs.has(wp.sig)) continue;
        const ok = await S.ingestP2PPost(wp, { transport: "p2p-local" });
        if (ok) {
          seenSigs.add(wp.sig);
          newPosts++;
          if (ok.pubId) syncedAuthors.add(ok.pubId);
        }
      }
      emitUpdate({
        type: "sync",
        mode,
        peerId: entry.pubId,
        peerName: entry.name,
        newPosts,
        syncedAuthors: Array.from(syncedAuthors),
      });
      return;
    }
    if (msg.t === "profile" && msg.profile) {
      const mode = normalizePairMode(entry.mode || "friend");
      const prof = await S.ingestP2PProfile(msg.profile, { registerEncKeys: mode === "friend" });
      if (prof) {
        entry.pubId = prof.pubId;
        entry.name = prof.displayName || S.formatShortId(prof.pubId);
        emitUpdate({ type: "profile", peerId: prof.pubId, profile: prof });
      }
      return;
    }
    if (msg.t === "post" && msg.post) {
      const sig = String(msg.post.sig || "");
      if (sig && seenSigs.has(sig)) return;
      const post = await S.ingestP2PPost(msg.post, { transport: "p2p-local" });
      if (!post) return;
      if (sig) seenSigs.add(sig);
      // 1-hop store-and-forward gossip to other open peers (blind peers ONLY receive public or E2EE posts!)
      for (const [k, other] of peers.entries()) {
        if (k === entry.key) continue;
        if (other.dc && other.dc.readyState === "open") {
          const otherMode = normalizePairMode(other.mode || "friend");
          if (otherMode !== "friend" && !isAllowedForBlindSync(msg.post)) continue;
          safeSend(other.dc, { t: "post", post: msg.post });
        }
      }
      emitUpdate({ type: "post", peerId: post.pubId, peerName: post.authorName || entry.name, post });
    }
  }

  function attachDataChannel(entry, dc) {
    entry.dc = dc;
    dc.onopen = () => {
      entry.state = "open";
      entry.lastSeenAt = Date.now();
      emitUpdate({ type: "peer-open", peerId: entry.pubId, peerName: entry.name, mode: entry.mode || "friend" });
      sendHelloSync(entry);
    };
    dc.onclose = () => {
      entry.state = "closed";
      peers.delete(entry.key);
      emitUpdate({ type: "peer-closed", peerId: entry.pubId });
    };
    dc.onerror = () => {};
    dc.onmessage = (ev) => {
      handleDcMessage(entry, ev.data);
    };
  }

  function closePeer(key) {
    const ent = peers.get(key);
    if (!ent) return;
    try { ent.dc?.close(); } catch {}
    try { ent.pc?.close(); } catch {}
    peers.delete(key);
    emitUpdate({ type: "peer-closed", peerId: ent.pubId });
  }

  /* ---- Automatic Relay-Assisted Local WebRTC Tunnel (survives router WAN unplug!) ---- */
  async function postSignal(toPubId, toClientId, kind, payload) {
    const S = window.FEED_SOCIAL;
    const base = S?.getRelayBase?.();
    if (!base) return false;
    try {
      const headers = { "Content-Type": "application/json", ...(await S.getAuthHeaders()) };
      const resp = await fetch(`${base}/api/social/signal`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          clientId: CLIENT_ID,
          toPubId,
          toClientId,
          kind,
          payload,
        }),
      });
      return resp.ok;
    } catch {
      return false;
    }
  }

  function getOrCreateAutoPeer(peerPubId, peerClientId, sameAccount = false) {
    const key = `${peerPubId}::${peerClientId}`;
    const existing = peers.get(key);
    if (existing && existing.pc && !["failed", "closed"].includes(existing.pc.connectionState)) {
      return existing;
    }
    if (existing) closePeer(key);
    if (typeof RTCPeerConnection === "undefined") return null;
    const pc = new RTCPeerConnection(LOCAL_RTC_CONFIG);
    const entry = {
      key,
      pubId: peerPubId,
      clientId: peerClientId,
      name: window.FEED_SOCIAL ? window.FEED_SOCIAL.formatShortId(peerPubId) : peerPubId,
      sameAccount: !!sameAccount,
      manual: false,
      mode: "friend",
      pc,
      dc: null,
      state: "connecting",
      createdAt: Date.now(),
      lastSeenAt: Date.now(),
    };
    peers.set(key, entry);

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        postSignal(peerPubId, peerClientId, "ice", ev.candidate.toJSON());
      }
    };
    pc.ondatachannel = (ev) => {
      if (ev.channel) attachDataChannel(entry, ev.channel);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        closePeer(key);
      }
    };
    return entry;
  }

  async function initiateAutoPeer(peerPubId, peerClientId, sameAccount = false) {
    const entry = getOrCreateAutoPeer(peerPubId, peerClientId, sameAccount);
    if (!entry || entry.dc || entry.offering) return;
    entry.offering = true;
    try {
      const dc = entry.pc.createDataChannel("feed-sync-v1", { ordered: true });
      attachDataChannel(entry, dc);
      const offer = await entry.pc.createOffer();
      await entry.pc.setLocalDescription(offer);
      await postSignal(peerPubId, peerClientId, "offer", { type: offer.type, sdp: offer.sdp });
    } catch {
      closePeer(entry.key);
    } finally {
      entry.offering = false;
    }
  }

  async function handleIncomingSignal(sig) {
    if (!sig || !sig.fromPubId || !sig.fromClientId) return;
    const myId = window.FEED_SOCIAL?.getIdentitySync();
    const sameAccount = !!(myId && myId.pubId === sig.fromPubId);
    const entry = getOrCreateAutoPeer(sig.fromPubId, sig.fromClientId, sameAccount);
    if (!entry) return;
    try {
      if (sig.kind === "offer" && sig.payload?.sdp) {
        if (entry.pc.signalingState !== "stable") {
          // Deterministic rollback if glare occurs
          await entry.pc.setLocalDescription({ type: "rollback" }).catch(() => {});
        }
        await entry.pc.setRemoteDescription(new RTCSessionDescription(sig.payload));
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        await postSignal(sig.fromPubId, sig.fromClientId, "answer", { type: answer.type, sdp: answer.sdp });
      } else if (sig.kind === "answer" && sig.payload?.sdp) {
        if (entry.pc.signalingState === "have-local-offer") {
          await entry.pc.setRemoteDescription(new RTCSessionDescription(sig.payload));
        }
      } else if (sig.kind === "ice" && sig.payload) {
        await entry.pc.addIceCandidate(new RTCIceCandidate(sig.payload)).catch(() => {});
      } else if (sig.kind === "bye") {
        closePeer(entry.key);
      }
    } catch {}
  }

  async function pollOnce() {
    const S = window.FEED_SOCIAL;
    if (!S || !S.getPrefs().enabled) return;
    const base = S.getRelayBase();
    const myId = S.getIdentitySync();
    if (!base || !myId) return;
    try {
      const headers = await S.getAuthHeaders();
      if (!headers["X-Feed-Auth"]) return;
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const tm = ctrl ? setTimeout(() => ctrl.abort(), 3500) : null;
      const resp = await fetch(`${base}/api/social/signal?clientId=${encodeURIComponent(CLIENT_ID)}`, {
        headers,
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (tm) clearTimeout(tm);
      if (!resp.ok) return;
      const data = await resp.json().catch(() => ({}));
      if (!data.ok) return;

      for (const sig of Array.isArray(data.signals) ? data.signals : []) {
        await handleIncomingSignal(sig);
      }
      const mySortKey = `${myId.pubId}::${CLIENT_ID}`;
      for (const op of Array.isArray(data.onlinePeers) ? data.onlinePeers : []) {
        if (!op || !op.pubId || !op.clientId) continue;
        const pKey = `${op.pubId}::${op.clientId}`;
        if (pKey === mySortKey) continue;
        const existing = peers.get(pKey);
        if (existing && (existing.state === "open" || Date.now() - existing.createdAt < 18000)) continue;
        // Deterministic initiator avoids offer glare!
        if (mySortKey < pKey) {
          initiateAutoPeer(op.pubId, op.clientId, !!op.sameAccount);
        }
      }
    } catch {
      // Relay unreachable (e.g. router WAN unplugged!) -> stay silent and keep open local WebRTC channels alive!
    }
  }

  /* ---- 100% Offline Manual QR / Code Handshake (zero server ever required!) ---- */
  function resetManualSession() {
    if (manualKey && peers.get(manualKey)?.state !== "open") {
      closePeer(manualKey);
    }
    manualPc = null;
    manualKey = null;
  }

  async function createManualOffer({ mode = "friend" } = {}) {
    if (typeof RTCPeerConnection === "undefined") {
      throw new Error(T("WebRTC in diesem Browser nicht verfügbar", "WebRTC unavailable in this browser"));
    }
    const S = window.FEED_SOCIAL;
    const id = await S.ensureIdentity();
    const cleanMode = normalizePairMode(mode);
    resetManualSession();
    const pc = new RTCPeerConnection(LOCAL_RTC_CONFIG);
    const key = `manual::${Date.now().toString(36)}`;
    const entry = {
      key,
      pubId: "",
      clientId: "manual",
      name: T("Lokales Gerät", "Local device"),
      sameAccount: false,
      manual: true,
      mode: cleanMode,
      pc,
      dc: null,
      state: "connecting",
      createdAt: Date.now(),
      lastSeenAt: Date.now(),
    };
    peers.set(key, entry);
    manualPc = pc;
    manualKey = key;

    const dc = pc.createDataChannel("feed-sync-v1", { ordered: true });
    attachDataChannel(entry, dc);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitIceComplete(pc, 2500);

    const payload = {
      ...minifySdp(pc.localDescription.sdp, "offer"),
      m: modeToWire(cleanMode),
      pid: id.pubId,
      n: String(id.name || "").slice(0, 24),
      ...(cleanMode === "friend" ? { ek: id.encPubKey || "", ...(id.encPubKey384 ? { ek384: id.encPubKey384 } : {}) } : {}),
    };
    const code = encodeCompactCode(payload);
    const qrUrl = buildQrLink(code);
    const svg = window.FEED_QR ? window.FEED_QR.toSvg(qrUrl, 2) : "";
    ensureHandshakeChannel();
    return { code, qrUrl, svg, mode: cleanMode, bytes: qrUrl.length };
  }

  async function acceptManualOffer(offerCode, { mode = null } = {}) {
    if (typeof RTCPeerConnection === "undefined") {
      throw new Error(T("WebRTC in diesem Browser nicht verfügbar", "WebRTC unavailable in this browser"));
    }
    const S = window.FEED_SOCIAL;
    const id = await S.ensureIdentity();
    const data = decodeCompactCode(offerCode);
    if (data.t !== "o") throw new Error(T("Erwartet einen Einladungs-Code (Offer)", "Expected an invite code (Offer)"));
    const offerMode = normalizePairMode(data.m);
    const effectiveMode = mode ? stricterPairMode(offerMode, mode) : offerMode;
    if (effectiveMode === "friend" && data.pid && data.ek) {
      S.registerPeerEncKey(data.pid, data.ek);
    }
    if (effectiveMode === "friend" && data.pid && data.ek384 && typeof S.registerPeerEncKey384 === "function") {
      S.registerPeerEncKey384(data.pid, data.ek384);
    }

    const pc = new RTCPeerConnection(LOCAL_RTC_CONFIG);
    const key = `manual::${data.pid || Date.now().toString(36)}`;
    if (peers.has(key)) closePeer(key);
    const entry = {
      key,
      pubId: data.pid || "",
      clientId: "manual",
      name: data.n || (data.pid ? S.formatShortId(data.pid) : T("Lokales Gerät", "Local device")),
      sameAccount: !!(data.pid && data.pid === id.pubId),
      manual: true,
      mode: effectiveMode,
      pc,
      dc: null,
      state: "connecting",
      createdAt: Date.now(),
      lastSeenAt: Date.now(),
    };
    peers.set(key, entry);
    pc.ondatachannel = (ev) => {
      if (ev.channel) attachDataChannel(entry, ev.channel);
    };

    const remoteDesc = expandSdp(data);
    await pc.setRemoteDescription(new RTCSessionDescription(remoteDesc));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitIceComplete(pc, 2500);

    const payload = {
      ...minifySdp(pc.localDescription.sdp, "answer"),
      m: modeToWire(effectiveMode),
      pid: id.pubId,
      n: String(id.name || "").slice(0, 24),
      ...(effectiveMode === "friend" ? { ek: id.encPubKey || "", ...(id.encPubKey384 ? { ek384: id.encPubKey384 } : {}) } : {}),
    };
    const code = encodeCompactCode(payload);
    const qrUrl = buildQrLink(code);
    const svg = window.FEED_QR ? window.FEED_QR.toSvg(qrUrl, 2) : "";
    return { code, qrUrl, svg, mode: effectiveMode, peer: { pubId: data.pid || "", name: entry.name } };
  }

  async function completeManualAnswer(answerCode) {
    if (!manualPc || !manualKey) {
      throw new Error(T("Bitte zuerst Schritt 1 („Einladen“) erzeugen", "Generate Step 1 (Invite) first"));
    }
    const S = window.FEED_SOCIAL;
    const data = decodeCompactCode(answerCode);
    if (data.t !== "a") throw new Error(T("Erwartet einen Antwort-Code (Answer)", "Expected an Answer code"));
    const entry = peers.get(manualKey);
    const ansMode = normalizePairMode(data.m);
    const effectiveMode = entry ? stricterPairMode(entry.mode || "friend", ansMode) : ansMode;
    if (entry) {
      entry.mode = effectiveMode;
      if (data.pid) {
        entry.pubId = data.pid;
        entry.name = data.n || S.formatShortId(data.pid);
      }
    }
    if (effectiveMode === "friend" && data.pid && data.ek) {
      S.registerPeerEncKey(data.pid, data.ek);
    }
    if (effectiveMode === "friend" && data.pid && data.ek384 && typeof S.registerPeerEncKey384 === "function") {
      S.registerPeerEncKey384(data.pid, data.ek384);
    }
    const remoteDesc = expandSdp(data);
    await manualPc.setRemoteDescription(new RTCSessionDescription(remoteDesc));
    manualPc = null;
    manualKey = null;
    return { ok: true, mode: effectiveMode, peer: { pubId: data.pid || "", name: data.n || "" } };
  }

  /* ---- Public Broadcast & Lifecycle ---- */
  function broadcastPost(wirePost) {
    if (!wirePost || !wirePost.sig) return 0;
    seenSigs.add(wirePost.sig);
    let sent = 0;
    for (const ent of peers.values()) {
      if (ent.dc && ent.dc.readyState === "open") {
        const m = normalizePairMode(ent.mode || "friend");
        if (m !== "friend" && !isAllowedForBlindSync(wirePost)) continue;
        if (safeSend(ent.dc, { t: "post", post: wirePost })) sent++;
      }
    }
    return sent;
  }

  function broadcastProfile(signedProf) {
    if (!signedProf) return 0;
    let sent = 0;
    for (const ent of peers.values()) {
      if (ent.dc && ent.dc.readyState === "open") {
        const m = normalizePairMode(ent.mode || "friend");
        const outProf = m === "friend" ? signedProf : { ...signedProf, encPubKey: "", encPubKey384: "" };
        if (safeSend(ent.dc, { t: "profile", profile: outProf })) sent++;
      }
    }
    return sent;
  }

  function getStatus() {
    const list = [];
    for (const ent of peers.values()) {
      if (ent.dc && ent.dc.readyState === "open") {
        list.push({
          key: ent.key,
          pubId: ent.pubId,
          name: ent.name,
          sameAccount: ent.sameAccount,
          manual: ent.manual,
          mode: normalizePairMode(ent.mode || "friend"),
          state: "open",
        });
      }
    }
    return {
      connectedCount: list.length,
      peers: list,
      clientId: CLIENT_ID,
      outboxCount: window.FEED_SOCIAL?.getOutboxCount ? window.FEED_SOCIAL.getOutboxCount() : 0,
    };
  }

  function start() {
    if (window.FEED_SOCIAL?.isDeviceLocked?.()) return;
    if (running) return;
    running = true;
    pollOnce();
    pollTimer = setInterval(() => {
      if (document.visibilityState === "visible") pollOnce();
    }, 4500);
    keepaliveTimer = setInterval(() => {
      for (const ent of peers.values()) {
        if (ent.dc && ent.dc.readyState === "open") {
          safeSend(ent.dc, { t: "ping" });
        }
      }
    }, 15000);
    window.addEventListener("online", () => {
      window.FEED_SOCIAL?.flushOfflineOutbox?.().then((res) => {
        if (res && res.flushed > 0) emitUpdate({ type: "outbox-flushed", flushed: res.flushed });
      });
      pollOnce();
    });
  }

  function stop() {
    running = false;
    if (pollTimer) clearInterval(pollTimer);
    if (keepaliveTimer) clearInterval(keepaliveTimer);
    pollTimer = null;
    keepaliveTimer = null;
    for (const k of Array.from(peers.keys())) closePeer(k);
  }

  window.FEED_P2P = {
    start,
    stop,
    pollOnce,
    getStatus,
    broadcastPost,
    broadcastProfile,
    createManualOffer,
    acceptManualOffer,
    completeManualAnswer,
    resetManualSession,
    hasPendingOffer: () => Boolean(manualPc && manualKey),
    inspectCompactCode,
    relayAnswerToWaitingTab,
  };
})();
