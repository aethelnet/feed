// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/* End-to-End Sync Verification Harness (v197)
 * Runs the ACTUAL social.js + p2p.js inside 3 isolated browser sandboxes (Alice, Bob, Courier)
 * with real WebCrypto ECDSA P-256 + ECDH P-256 + AES-256-GCM:
 *   1. Offline Friends P2P QR handshake + E2EE post + public geo post (zero internet)
 *   2. Blind Courier store-and-forward (Alice -> Courier -> Bob): Courier cannot decrypt E2EE,
 *      never gets encPubKey or friend status, never carries non-E2EE deg1 posts, yet Bob decrypts!
 *   3. Zero-Radio Offline Bundle (.feed.json): blind-safe filtering, count fields & tamper rejection
 *   4. Shared Live Room (#room=) E2EE sync + concurrent offline conflict (409 -> merge -> rev 3)
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const relayArgIdx = process.argv.indexOf("--relay-url");
const RELAY_URL = relayArgIdx >= 0 ? String(process.argv[relayArgIdx + 1] || "").replace(/\/+$/, "") : "";

const socialSrc = fs.readFileSync(path.join(ROOT, "social.js"), "utf8");
const p2pSrc = fs.readFileSync(path.join(ROOT, "p2p.js"), "utf8");

// In-memory WebRTC peer bridge keyed by SDP ice-ufrag so real FEED1: Offer/Answer codes wire real DataChannels!
const rtcBus = new Map(); // ufrag -> { pc, dc, peerRef }

function makeMockRtcClasses(label) {
  let seq = 1;
  class MockDataChannel {
    constructor(name) {
      this.label = name;
      this.readyState = "connecting";
      this.onopen = null;
      this.onclose = null;
      this.onerror = null;
      this.onmessage = null;
      this._peer = null;
    }
    send(data) {
      if (this.readyState !== "open" || !this._peer || this._peer.readyState !== "open") return;
      const peer = this._peer;
      queueMicrotask(() => {
        if (peer.readyState === "open" && typeof peer.onmessage === "function") {
          peer.onmessage({ data: String(data) });
        }
      });
    }
    close() {
      if (this.readyState === "closed") return;
      this.readyState = "closed";
      if (typeof this.onclose === "function") this.onclose();
      if (this._peer && this._peer.readyState !== "closed") {
        const p = this._peer;
        this._peer = null;
        p.close();
      }
    }
  }

  class MockRTCSessionDescription {
    constructor(init) {
      this.type = init.type;
      this.sdp = init.sdp;
    }
  }

  class MockRTCPeerConnection {
    constructor() {
      this.iceGatheringState = "complete";
      this.connectionState = "new";
      this.signalingState = "stable";
      this.localDescription = null;
      this.remoteDescription = null;
      this.ondatachannel = null;
      this.onicecandidate = null;
      this.onconnectionstatechange = null;
      this._localUfrag = `${label}${seq++}ufrag`;
      this._localDc = null;
      this._remoteUfrag = "";
    }
    addEventListener() {}
    removeEventListener() {}
    createDataChannel(name) {
      this._localDc = new MockDataChannel(name);
      return this._localDc;
    }
    async createOffer() {
      const fp = Array.from({ length: 32 }, (_, i) => ((i + 17) & 255).toString(16).padStart(2, "0")).join(":").toUpperCase();
      return {
        type: "offer",
        sdp: [
          "v=0",
          `a=ice-ufrag:${this._localUfrag}`,
          "a=ice-pwd:mockpassword12345678901234",
          `a=fingerprint:sha-256 ${fp}`,
          "a=setup:actpass",
          "a=candidate:1 1 udp 2122260223 192.168.1.42 54321 typ host",
        ].join("\r\n"),
      };
    }
    async createAnswer() {
      const fp = Array.from({ length: 32 }, (_, i) => ((i + 33) & 255).toString(16).padStart(2, "0")).join(":").toUpperCase();
      return {
        type: "answer",
        sdp: [
          "v=0",
          `a=ice-ufrag:${this._localUfrag}`,
          "a=ice-pwd:mockpassword98765432109876",
          `a=fingerprint:sha-256 ${fp}`,
          "a=setup:active",
          "a=candidate:1 1 udp 2122260223 192.168.1.43 54322 typ host",
        ].join("\r\n"),
      };
    }
    async setLocalDescription(desc) {
      this.localDescription = desc;
      rtcBus.set(this._localUfrag, this);
    }
    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
      const m = String(desc.sdp || "").match(/a=ice-ufrag:([^\r\n]+)/);
      this._remoteUfrag = m ? m[1].trim() : "";
      if (desc.type === "answer" && this._remoteUfrag) {
        const answerer = rtcBus.get(this._remoteUfrag);
        if (answerer && this._localDc) {
          const remoteDc = new MockDataChannel(this._localDc.label);
          this._localDc._peer = remoteDc;
          remoteDc._peer = this._localDc;
          this.connectionState = "connected";
          answerer.connectionState = "connected";
          if (typeof answerer.ondatachannel === "function") {
            answerer.ondatachannel({ channel: remoteDc });
          }
          queueMicrotask(() => {
            this._localDc.readyState = "open";
            remoteDc.readyState = "open";
            if (typeof this._localDc.onopen === "function") this._localDc.onopen();
            if (typeof remoteDc.onopen === "function") remoteDc.onopen();
          });
        }
      }
    }
    close() {
      this.connectionState = "closed";
      if (this._localDc) this._localDc.close();
      rtcBus.delete(this._localUfrag);
    }
  }
  return { MockRTCPeerConnection, MockRTCSessionDescription };
}

function createPeerSandbox(name, { online = false, relayUrl = "" } = {}) {
  const lsStore = new Map();
  const ssStore = new Map();
  const listeners = new Map();
  let isOnline = online;

  const { MockRTCPeerConnection, MockRTCSessionDescription } = makeMockRtcClasses(name);

  const windowObj = {
    location: {
      origin: relayUrl || "https://feed.aethelburg.network",
      hostname: relayUrl ? "127.0.0.1" : "feed.aethelburg.network",
      pathname: "/",
      search: "",
      hash: "",
    },
    crypto: globalThis.crypto,
    FeedMapLens: {
      normalizeGeo(g) {
        if (!g || typeof g !== "object") return null;
        if (typeof g.lat === "number" && typeof g.lon === "number") {
          return { lat: g.lat, lon: g.lon, label: String(g.label || ""), precision: g.precision || "point" };
        }
        return null;
      },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      for (const fn of listeners.get(ev.type) || []) fn(ev);
      return true;
    },
  };

  const sandbox = {
    console,
    Math,
    Date,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Set,
    Map,
    RegExp,
    Error,
    Uint8Array,
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    AbortController,
    CustomEvent,
    btoa: globalThis.btoa,
    atob: globalThis.atob,
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    RTCPeerConnection: MockRTCPeerConnection,
    RTCSessionDescription: MockRTCSessionDescription,
    RTCIceCandidate: function (x) { return x; },
    localStorage: {
      getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
      setItem: (k, v) => { lsStore.set(k, String(v)); },
      removeItem: (k) => { lsStore.delete(k); },
    },
    sessionStorage: {
      getItem: (k) => (ssStore.has(k) ? ssStore.get(k) : null),
      setItem: (k, v) => { ssStore.set(k, String(v)); },
      removeItem: (k) => { ssStore.delete(k); },
    },
    document: { visibilityState: "visible" },
    window: windowObj,
    location: windowObj.location,
    fetch: async (url, opts) => {
      if (!isOnline) throw new Error("OFFLINE_BLOCKED");
      return await globalThis.fetch(url, opts);
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(socialSrc, sandbox);
  vm.runInContext(p2pSrc, sandbox);

  const S = sandbox.window.FEED_SOCIAL;
  const P = sandbox.window.FEED_P2P;
  S.setEnabled(true);
  if (relayUrl) S.setRelayUrl(relayUrl);

  return {
    name,
    S,
    P,
    setOnline(flag) { isOnline = !!flag; },
    getLocalWirePosts() { return S.getLocalWirePosts(); },
    storage: sandbox.localStorage,
    closeAll() { P.stop(); },
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function pairOfflineQr(peerA, peerB, modeA, modeB = null) {
  const offer = await peerA.P.createManualOffer({ mode: modeA });
  assert.ok(offer.code.startsWith("FEED1:"), "Offer must be compact FEED1: code");
  const answer = await peerB.P.acceptManualOffer(offer.code, { mode: modeB });
  assert.ok(answer.code.startsWith("FEED1:"), "Answer must be compact FEED1: code");
  await peerA.P.completeManualAnswer(answer.code);
  await wait(120);
}

async function runAll() {
  // Create 3 completely isolated offline peers (fetch throws OFFLINE_BLOCKED!)
  const alice = createPeerSandbox("alice", { online: false, relayUrl: RELAY_URL });
  const bob = createPeerSandbox("bob", { online: false, relayUrl: RELAY_URL });
  const courier = createPeerSandbox("courier", { online: false, relayUrl: RELAY_URL });

  const aliceId = await alice.S.ensureIdentity();
  await alice.S.setDisplayName("Alice");
  const bobId = await bob.S.ensureIdentity();
  await bob.S.setDisplayName("Bob");
  const courierId = await courier.S.ensureIdentity();
  await courier.S.setDisplayName("Courier");

  // ========== TEST 1: Offline Friends QR Pairing + E2EE + Public Geo Sync ==========
  await pairOfflineQr(alice, bob, "friend", "friend");
  assert.equal(alice.P.getStatus().connectedCount, 1, "Alice connected to Bob");
  assert.equal(bob.P.getStatus().connectedCount, 1, "Bob connected to Alice");
  assert.ok(alice.S.getPrefs().vouches[bobId.pubId]?.mutual, "Alice paired Bob as mutual friend");
  assert.ok(bob.S.getPrefs().vouches[aliceId.pubId]?.mutual, "Bob paired Alice as mutual friend");

  const p1 = await alice.S.postToRelay({
    kind: "sheet",
    title: "Secret Friend Note",
    bodyText: "Geheimtext nur für Bob!",
    contentVisibility: "mutual",
    tags: ["secret"],
    geo: { lat: 50.11, lon: 8.68, label: "Frankfurt", precision: "city" },
    geoVisibility: "mutual",
  });
  assert.equal(p1.offlineQueued, true, "Queued in offline outbox while offline");
  assert.equal(p1.deliveredPeers, 1, "Delivered immediately over local WebRTC P2P");
  assert.equal(p1.e2ee, true, "Encrypted with E2EE");

  const pPubGeo = await alice.S.postToRelay({
    kind: "sheet",
    title: "Public Spot",
    bodyText: "Treffpunkt am Park",
    contentVisibility: "all",
    tags: ["spot"],
    geo: { lat: 52.52, lon: 13.405, label: "Berlin", precision: "city" },
    geoVisibility: "all",
  });
  assert.equal(pPubGeo.deliveredPeers, 1, "Public geo post broadcast to Bob");

  await wait(120);
  const bobFeed1 = await bob.S.fetchSocialFeed();
  const bobSecret = bobFeed1.find((p) => p.title === "Secret Friend Note");
  assert.ok(bobSecret, "Bob received and decrypted Alice's E2EE post offline");
  assert.equal(bobSecret.e2eeDecrypted, true);
  assert.equal(bobSecret.bodyText, "Geheimtext nur für Bob!");
  assert.equal(bobSecret.geo?.label, "Frankfurt", "E2EE geo survived offline P2P");

  const bobSpot = bobFeed1.find((p) => p.title === "Public Spot");
  assert.ok(bobSpot, "Bob received Alice's public geo post offline");
  assert.equal(bobSpot.geo?.label, "Berlin", "Public geo pin preserved by ingestP2PPost (v197 fix!)");

  // Disconnect Alice <-> Bob completely!
  alice.closeAll();
  bob.closeAll();
  await wait(40);
  assert.equal(alice.P.getStatus().connectedCount, 0);
  assert.equal(bob.P.getStatus().connectedCount, 0);
  console.log("PASS 1/4: Offline Friends QR P2P + E2EE + Geo sync");

  // ========== TEST 2: Blind Courier Store-and-Forward (Alice -> Courier -> Bob) ==========
  // Alice writes a brand-new E2EE post for Bob while disconnected from Bob, PLUS a non-E2EE deg1 post!
  await alice.S.postToRelay({
    kind: "sheet",
    title: "Courier Secret 42",
    bodyText: "Geheim über Kurier 42",
    contentVisibility: "mutual",
    tags: ["courier-test"],
  });
  await alice.S.postToRelay({
    kind: "sheet",
    title: "Deg1 Plaintext Restricted",
    bodyText: "Darf nicht an blinden Kurier!",
    contentVisibility: "deg1",
    tags: ["restricted"],
  });

  // Step 2a: Alice pairs with Courier in blind "courier" mode
  await pairOfflineQr(alice, courier, "courier", "courier");
  assert.equal(alice.S.getPrefs().vouches[courierId.pubId], undefined, "Courier must NEVER become a friend!");
  assert.ok(alice.S.getSyncPartners().some((p) => p.pubId === courierId.pubId), "Courier stored in blind syncPartners");

  // Verify Courier's local feed & wire cache
  const courierWire = courier.getLocalWirePosts();
  assert.ok(
    courierWire.some((w) => String(w.bodyText || "").startsWith("FEED_E2EE_V1:")),
    "Courier carries intact signed E2EE ciphertext envelope"
  );
  assert.ok(
    !courierWire.some((w) => w.title === "Deg1 Plaintext Restricted"),
    "Blind courier NEVER receives non-E2EE deg1 restricted posts!"
  );
  const courierFeed = await courier.S.fetchSocialFeed();
  assert.ok(
    !courierFeed.some((p) => String(p.bodyText || "").includes("Geheim über Kurier 42")),
    "Courier MUST NOT be able to decrypt Alice's E2EE message!"
  );
  assert.ok(
    courierFeed.some((p) => p.title === "Public Spot" && p.geo?.label === "Berlin"),
    "Courier receives public geo post cleanly"
  );

  // Disconnect Alice <-> Courier, then connect Courier <-> Bob (still 100% offline!)
  alice.closeAll();
  courier.closeAll();
  await wait(40);

  await pairOfflineQr(courier, bob, "courier", "courier");
  const bobFeed2 = await bob.S.fetchSocialFeed();
  const viaCourier = bobFeed2.find((p) => p.title === "Courier Secret 42");
  assert.ok(viaCourier, "Bob received Alice's post via blind Courier!");
  assert.equal(viaCourier.e2eeDecrypted, true, "Bob decrypted Alice's E2EE post carried by blind Courier!");
  assert.equal(viaCourier.bodyText, "Geheim über Kurier 42");
  courier.closeAll();
  bob.closeAll();
  console.log("PASS 2/4: Blind Courier Store-and-Forward (Alice -> Courier -> Bob, zero leak)");

  // ========== TEST 3: Zero-Radio Offline Bundle (.feed.json) + Blind Filter + Tamper Reject ==========
  const aliceBundle = await alice.S.exportOfflineBundle();
  assert.equal(aliceBundle.schema, "feed-offline-bundle-v1");
  assert.ok(
    !aliceBundle.posts.some((p) => p.title === "Deg1 Plaintext Restricted"),
    "exportOfflineBundle blindSafe strips non-E2EE deg1 restricted posts (v197 fix!)"
  );
  assert.ok(
    aliceBundle.posts.some((p) => String(p.bodyText || "").startsWith("FEED_E2EE_V1:")),
    "exportOfflineBundle still carries E2EE envelopes"
  );

  const bobFresh = createPeerSandbox("bob2", { online: false, relayUrl: RELAY_URL });
  await bobFresh.S.ensureIdentity();
  const impRes = await bobFresh.S.importOfflineBundle(aliceBundle);
  assert.equal(impRes.rejectedSigs, 0);
  assert.ok(impRes.importedPosts >= 3, "Imported signed posts");
  assert.equal(impRes.imported, impRes.importedPosts, "Compat field .imported populated (v197 fix!)");
  assert.equal(impRes.profiles, impRes.importedProfiles, "Compat field .profiles populated (v197 fix!)");

  // Tamper with 1 character of a signed post -> ECDSA verification must reject it!
  const tampered = JSON.parse(JSON.stringify(aliceBundle));
  const pubIdx = tampered.posts.findIndex((p) => p.title === "Public Spot");
  assert.ok(pubIdx >= 0);
  tampered.posts[pubIdx].bodyText += "!";
  const tamperRes = await bobFresh.S.importOfflineBundle(tampered);
  assert.equal(tamperRes.rejectedSigs, 1, "Tampered post rejected by ECDSA signature check");
  console.log("PASS 3/4: Zero-Radio Offline Bundle (.feed.json) + blindSafe + tamper rejection");

  // ========== TEST 4: Shared Live Room (#room=) E2EE Sync + Offline Conflict (409 -> Merge) ==========
  if (RELAY_URL) {
    alice.setOnline(true);
    bob.setOnline(true);

    const creds = alice.S.createRoomCredentials();
    const inviteUrl = alice.S.buildRoomShareLink(creds.roomId, creds.roomKey);
    const parsedInv = bob.S.parseRoomInvite(inviteUrl);
    assert.equal(parsedInv.roomId, creds.roomId, "#room= roomId round-trips cleanly");
    assert.equal(parsedInv.roomKey, creds.roomKey, "#room= roomKey round-trips cleanly");

    // Alice pushes rev 1 (E2EE AES-256-GCM)
    const snap1 = {
      schema: "feed-shared-room-v1",
      syncId: creds.roomId,
      updatedAt: Date.now(),
      recipe: { name: "Projekt-Tisch" },
      cards: [{ id: "card-1", title: "Start-Notiz", body: "Basis-Stand", revId: "r1", revDepth: 1 }],
      placements: { "card-1": { gx: 0, gy: 0, updatedAt: Date.now() } },
    };
    const push1 = await alice.S.pushSharedRoom(creds.roomId, creds.roomKey, snap1, { expectedRev: 0, writePolicy: "anyone" });
    assert.equal(push1.ok, true);
    assert.equal(push1.rev, 1);

    // Bob pulls rev 1 and decrypts cleanly
    const pull1 = await bob.S.pullSharedRoom(creds.roomId, creds.roomKey);
    assert.equal(pull1.ok, true);
    assert.equal(pull1.rev, 1);
    assert.equal(pull1.data.cards[0].body, "Basis-Stand");

    // Lightweight sinceRev=1 check returns unchanged: true
    const unchanged = await bob.S.pullSharedRoom(creds.roomId, creds.roomKey, { sinceRev: 1 });
    assert.equal(unchanged.ok, true);
    assert.equal(unchanged.unchanged, true);

    // Concurrent offline edits: Alice pushes rev 2, Bob tries stale expectedRev: 1 -> 409 conflict with remoteData!
    const snap2Alice = {
      ...snap1,
      updatedAt: Date.now() + 100,
      cards: [{ id: "card-1", title: "Start-Notiz", body: "Alice-Edit-Secret-XYZ", revId: "r2a", revDepth: 2 }],
    };
    const push2 = await alice.S.pushSharedRoom(creds.roomId, creds.roomKey, snap2Alice, { expectedRev: 1 });
    assert.equal(push2.ok, true);
    assert.equal(push2.rev, 2);

    const snap2BobStale = {
      ...snap1,
      updatedAt: Date.now() + 200,
      cards: [{ id: "card-1", title: "Start-Notiz", body: "Bob-Offline-Edit", revId: "r2b", revDepth: 2 }],
    };
    const conflictRes = await bob.S.pushSharedRoom(creds.roomId, creds.roomKey, snap2BobStale, { expectedRev: 1 });
    assert.equal(conflictRes.ok, false);
    assert.equal(conflictRes.conflict, true, "Stale offline edit triggers clean 409 conflict");
    assert.equal(conflictRes.remoteRev, 2);
    assert.equal(conflictRes.remoteData.cards[0].body, "Alice-Edit-Secret-XYZ");

    // Bob merges both versions (preserving rival history) and pushes rev 3
    const snap3Merged = {
      ...conflictRes.remoteData,
      updatedAt: Date.now() + 300,
      cards: [
        {
          id: "card-1",
          title: "Start-Notiz",
          body: "Bob-Offline-Edit",
          revId: "r2b",
          revDepth: 2,
          conflictHeads: ["r2a"],
          revisions: [
            { revId: "r2a", body: "Alice-Edit-Secret-XYZ" },
            { revId: "r2b", body: "Bob-Offline-Edit" },
          ],
        },
      ],
    };
    const push3 = await bob.S.pushSharedRoom(creds.roomId, creds.roomKey, snap3Merged, { expectedRev: conflictRes.remoteRev });
    assert.equal(push3.ok, true);
    assert.equal(push3.rev, 3);

    // Alice pulls rev 3 and sees BOTH edits preserved!
    const pull3 = await alice.S.pullSharedRoom(creds.roomId, creds.roomKey, { sinceRev: 2 });
    assert.equal(pull3.ok, true);
    assert.equal(pull3.rev, 3);
    assert.deepEqual(Array.from(pull3.data.cards[0].conflictHeads), ["r2a"]);
    assert.equal(pull3.data.cards[0].revisions.length, 2);

    console.log("PASS 4/4: Shared Live Room (#room=) E2EE sync + concurrent offline conflict merge");
  }

  // =========================================================================
  // SCENARIO 5: STALE TRAVELLER PROTECTION (older wire post NEVER overwrites newer!)
  // =========================================================================
  {
    const villageA = createPeerSandbox("villageA", { online: false, relayUrl: RELAY_URL });
    const villageB = createPeerSandbox("villageB", { online: false, relayUrl: RELAY_URL });
    await villageA.S.ensureIdentity();
    await villageB.S.ensureIdentity();

    await villageA.S.postToRelay({
      kind: "sheet",
      title: "Ältere Nachricht (Tag 1)",
      bodyText: "Alter Stand vom Brunnen",
      tags: ["dorf"],
      contentVisibility: "all",
    });
    const oldWire = villageA.getLocalWirePosts()[0];
    assert.ok(oldWire && oldWire.sig, "Old wire post signed");

    // Dorf B already holds a strictly newer revision of the exact same post ID
    const bPostsBefore = JSON.parse(villageB.storage.getItem("feed_p2p_posts_v1") || "[]");
    bPostsBefore.push({ ...oldWire, title: "Neuerer Stand lokal", createdAt: Number(oldWire.createdAt) + 5000 });
    villageB.storage.setItem("feed_p2p_posts_v1", JSON.stringify(bPostsBefore));

    // A stale traveller delivers oldWire 3 days later -> MUST NOT overwrite newer local copy!
    await villageB.S.ingestP2PPost(oldWire, { transport: "bundle-file" });
    const kept = villageB.getLocalWirePosts().find((p) => p.id === oldWire.id);
    assert.equal(kept.title, "Neuerer Stand lokal", "Stale traveller packet must NEVER overwrite newer local post with same id");
    console.log("PASS 5/5: Stale traveller post blocked from overwriting newer post");
  }

  // =========================================================================
  // SCENARIO 6 (v201): E2EE SIZE-BUCKETING PADDING (Traffic-Analysis Resistance)
  // =========================================================================
  {
    const idA = await alice.S.ensureIdentity();
    const recips = { [idA.pubId]: idA.encPubKey };
    const envShort = await alice.S.encryptEnvelopeV1({ title: "A", bodyText: "ok" }, recips);
    const envMedium = await alice.S.encryptEnvelopeV1(
      { title: "Longer Secret Title", bodyText: "This is a much longer confidential note with details about tomorrow." },
      recips
    );
    const ctShort = JSON.parse(envShort.slice("FEED_E2EE_V1:".length)).ct;
    const ctMedium = JSON.parse(envMedium.slice("FEED_E2EE_V1:".length)).ct;
    assert.equal(ctShort.length, ctMedium.length, "E2EE envelope ciphertexts in same 2 KB bucket must have identical byte length");
    const decShort = await alice.S.decryptEnvelopeV1(envShort);
    const decMedium = await alice.S.decryptEnvelopeV1(envMedium);
    assert.equal(decShort.ok, true);
    assert.equal(decMedium.ok, true);
    assert.equal(decShort.payload.bodyText, "ok");
    assert.equal(decMedium.payload.title, "Longer Secret Title");
    console.log("PASS 6/6: E2EE block-size padding hides message length & decrypts cleanly");
  }
}

runAll().catch((err) => {
  console.error("SYNC E2E FAILURE:", err);
  process.exit(1);
});
