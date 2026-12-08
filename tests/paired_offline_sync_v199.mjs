#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
// End-to-End Regression Test (v199): Paired Device Vault + Live Room (#room=) Offline Sync & Auto-Heal
// Slices and executes the REAL sync functions directly from app.js + social.js against a live feed_server.py!

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { webcrypto } from "node:crypto";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SOCIAL_SRC = fs.readFileSync(path.join(ROOT, "social.js"), "utf8");
const APP_SRC = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");

const argRelayIdx = process.argv.indexOf("--relay-url");
const RELAY_URL = argRelayIdx >= 0 ? String(process.argv[argRelayIdx + 1] || "").trim() : "";
assert.ok(RELAY_URL, "Must pass --relay-url http://127.0.0.1:<port>");

function sliceBetween(src, startMarker, endMarker, includeEnd = true) {
  const sIdx = src.indexOf(startMarker);
  assert.ok(sIdx >= 0, `Could not find start marker in app.js: ${startMarker}`);
  const eIdx = src.indexOf(endMarker, sIdx);
  assert.ok(eIdx >= 0, `Could not find end marker in app.js: ${endMarker}`);
  return src.slice(sIdx, includeEnd ? eIdx + endMarker.length : eIdx);
}

// Extract the EXACT shipped sync blocks from app.js (zero mocked merge logic!)
const VAULT_BLOCK = sliceBetween(
  APP_SRC,
  '  const VAULT_TOMBSTONE_KEY = "feed_vault_tombstones_v1";',
  "  let _lastSocialFeedSyncAt = 0;",
  false
);
const REV_BLOCK = sliceBetween(
  APP_SRC,
  "  function sanitizeBlocksForRev(",
  "  function formatRevTime(",
  false
);
const ROOM_HELPER_BLOCK = sliceBetween(
  APP_SRC,
  "  function isRoomReadOnlyForMe(",
  "  function countSpaceExportCards(",
  false
);
const ROOM_SYNC_BLOCK = sliceBetween(
  APP_SRC,
  "  const _roomPushTimers = new Map();",
  "  async function setSharedRoomWritePolicy(",
  false
);

function makeStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); },
  };
}

function createDevice(name, { online = true } = {}) {
  let isOnline = !!online;
  const storage = makeStorage();
  const savedIdbCards = new Map();
  const sheetDocs = [];
  const toasts = [];

  const mockFetch = async (url, opts) => {
    if (!isOnline) throw new Error("OFFLINE_BLOCKED");
    return await globalThis.fetch(url, opts);
  };

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    AbortController,
    Uint8Array,
    ArrayBuffer,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Promise,
    Error,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    crypto: webcrypto,
    fetch: mockFetch,
    localStorage: storage,
    navigator: { onLine: true },
    location: { origin: RELAY_URL, pathname: "/", protocol: "http:", host: new URL(RELAY_URL).host },
    document: { hidden: false, visibilityState: "visible" },
    window: null,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(SOCIAL_SRC, sandbox, { filename: `social.js#${name}` });
  const S = sandbox.window.FEED_SOCIAL;
  S.setRelayUrl(RELAY_URL);
  S.setEnabled(true);

  // Wire minimal app.js host runtime around the REAL sliced app.js sync engine!
  sandbox.__DATA = { cards: [] };
  sandbox.__STATE = {
    spaces: [
      {
        id: "bay-proj",
        name: "Projekt-Raum",
        color: "#368470",
        pinnedHome: true,
        curatedCardIds: [],
        lastUsedAt: 1000,
      },
    ],
    activeSpaceId: "bay-proj",
    pinsBySpace: {},
    placementsBySpace: {},
    rssSubs: [],
    savedByBaseId: {},
    appMode: "feed",
    spacesDrawerOpen: false,
    kreisDrawerOpen: false,
    unfoldedCard: null,
    modal: null,
    coreLoop: { activeAdapters: [] },
  };
  sandbox.__TOASTS = toasts;
  sandbox.__IDB_CARDS = savedIdbCards;
  sandbox.__SHEET_DOCS = sheetDocs;

  const harnessPreamble = `
    const DATA = __DATA;
    const state = __STATE;
    const SPACES_STORAGE_KEY = "feed_spaces_v1";
    const CARD_GEO_KEY = "feed_card_geo_v1";
    const _cardGeoOverrides = {};
    const T = (de, en) => de;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const toast = (m) => __TOASTS.push(m);
    const fnv64Hex = (s) => {
      let h1 = 0x811c9dc5 >>> 0, h2 = 0x9e3779b1 >>> 0;
      const str = String(s || "");
      for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
      }
      return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
    };
    const makeCid = (s) => "cid-" + fnv64Hex(s).slice(0, 10);
    const cleanCardSourceName = (s) => String(s || "").trim();
    const isBuiltInDemoCard = (c) => !!c?.isStarterGuide;
    const isCardRestrictedByDegree = (c) => {
      if (!c) return true;
      if (c.visibility === "e2ee" || c.visibility === "friends") return true;
      if (c.socialE2ee) return true;
      if (c.socialContentVis && c.socialContentVis !== "all") return true;
      if (c.socialMediaVis && c.socialMediaVis !== "all") return true;
      return false;
    };
    const isCardShareablePublicly = (c) => {
      if (!c || isBuiltInDemoCard(c) || isCardRestrictedByDegree(c) || c.visibility === "local") return false;
      return !!(c.roomShared || c.visibility === "public" || c.visibility === "anon" || (!c.isUserLocal && !c.isForgeDoc));
    };
    const isCardAllowedInSharedRoom = (c) => {
      if (!c || isBuiltInDemoCard(c) || isCardRestrictedByDegree(c)) return false;
      if (c.roomShared) return true;
      if ((c.isUserLocal || c.isForgeDoc) && c.visibility === "local") return false;
      return isCardShareablePublicly(c);
    };
    const activeSpace = () => state.spaces.find((s) => s.id === state.activeSpaceId) || state.spaces[0];
    const activePins = (sp) => (sp && state.pinsBySpace[sp.id]) || [];
    const spacePlacements = (sp) => {
      if (!sp) return {};
      return (state.placementsBySpace[sp.id] ||= {});
    };
    const encodeRecipe = (sp) => JSON.stringify({ name: sp.name || "Raum" });
    const decodeRecipe = (raw) => JSON.parse(raw);
    const getLocalRevActor = () => {
      const id = window.FEED_SOCIAL?.getIdentitySync?.();
      return { by: id?.name || "${name}", byPubId: id?.pubId || "${name}" };
    };
    const ENG = {
      saveLocalCard: async (c) => { __IDB_CARDS.set(c.id, JSON.parse(JSON.stringify(c))); },
      deleteLocalCard: async (id) => { __IDB_CARDS.delete(id); },
      saveSpacePlacements: async () => {},
      saveGalleryItem: async () => {},
    };
    window.FEED_SHEET = {
      exportDocs: () => __SHEET_DOCS.map((d) => JSON.parse(JSON.stringify(d))),
      importDocs: (arr) => {
        __SHEET_DOCS.length = 0;
        for (const d of arr || []) __SHEET_DOCS.push(JSON.parse(JSON.stringify(d)));
      },
      syncDocFromCard: () => {},
    };
    const persistSpacesLocal = ({ skipVaultPush = false } = {}) => {
      localStorage.setItem(SPACES_STORAGE_KEY, JSON.stringify(state.spaces));
      if (!skipVaultPush && typeof scheduleDeviceVaultPush === "function") scheduleDeviceVaultPush();
    };
    const persistPinsLocal = () => {};
    const persistRssSubs = () => {};
    const renderSpacePills = () => {};
    const renderSpacesOverview = () => {};
    const renderPinRail = () => {};
    const renderGrid = () => {};
    const refreshMapLensIfOpen = () => {};
    const renderSocialSourcesSection = () => {};
    const updateGalleryBadge = () => {};
  `;

  const exportsTail = `
    window.__SYNC_API = {
      getLocalIdbHydrated: () => _localIdbHydrated,
      setLocalIdbHydrated: (v) => { _localIdbHydrated = !!v; },
      resetRoomResyncTracker: () => { _roomFullResyncedIds.clear(); _roomAutoHealAt.clear(); _vaultAutoHealAt = 0; _vaultLastPullAt = 0; },
      isDeviceVaultDirty,
      markDeviceVaultDirty,
      loadVaultDirtyState,
      saveVaultDirtyState,
      recordDeletedSpaceTombstone,
      buildDeviceVaultSnapshot,
      mergeDeviceVaultSnapshot,
      syncDeviceVault,
      scheduleDeviceVaultPush,
      flushDirtyDeviceVault,
      captureCardRevision,
      mergeCardVersions,
      markCardRevisionsSynced,
      ensureCardBaseRevision,
      buildSharedRoomSnapshot,
      retractCardFromSharedRooms,
      notifyRoomsForCard,
      mergeSharedRoomSnapshot,
      syncSharedRoom,
      scheduleSharedRoomPush,
      utf8ByteLength,
      clearTimers: () => {
        clearTimeout(_vaultPushTimer);
        for (const t of _roomPushTimers.values()) clearTimeout(t);
        _roomPushTimers.clear();
      },
    };
  `;

  vm.runInContext(
    [harnessPreamble, VAULT_BLOCK, REV_BLOCK, ROOM_HELPER_BLOCK, ROOM_SYNC_BLOCK, exportsTail].join("\n;\n"),
    sandbox,
    { filename: `app-sync-slice.js#${name}` }
  );

  return {
    name,
    S,
    API: sandbox.window.__SYNC_API,
    DATA: sandbox.__DATA,
    state: sandbox.__STATE,
    storage,
    setOnline(v) { isOnline = !!v; },
    getSpace() { return sandbox.__STATE.spaces[0]; },
    cleanup() { sandbox.window.__SYNC_API.clearTimers(); },
  };
}

async function run() {
  const laptop = createDevice("laptop", { online: true });
  const phone = createDevice("phone", { online: true });

  try {
    // ========== TEST 1: Boot IndexedDB Hydration Gate ==========
    await laptop.S.ensureIdentity();
    await laptop.S.setDisplayName("Niklas-Laptop");
    const pair = await laptop.S.buildDevicePairLink();
    await phone.S.applyDevicePairInput(pair.code);
    assert.equal(laptop.S.getIdentitySync().pubId, phone.S.getIdentitySync().pubId, "Laptop & Phone share identical identity");

    // Before _localIdbHydrated === true, syncDeviceVault & syncSharedRoom MUST refuse to run!
    assert.equal(laptop.API.getLocalIdbHydrated(), false);
    const blockedVault = await laptop.API.syncDeviceVault({ push: true, pull: true, silent: true });
    assert.equal(blockedVault, null, "syncDeviceVault blocks before IDB hydration finishes");

    laptop.API.setLocalIdbHydrated(true);
    phone.API.setLocalIdbHydrated(true);
    console.log("PASS 1/6: Boot IDB hydration gate prevents empty/stale boot sync race");

    // ========== TEST 2: Paired Device Vault + Live Room Offline Auto-Push (Exact Niklas Bug!) ==========
    // Laptop creates a card & starts a Live Room (#room=)
    const baseCard = {
      id: "card-qa-1",
      title: "Dorf-Plan",
      body: "Start-Text vom Laptop",
      tags: ["qa"],
      blocks: [{ type: "text", text: "Start-Text vom Laptop" }],
      isUserLocal: true,
      roomShared: true,
      originSpaceId: "bay-proj",
      spaceId: "bay-proj",
      createdAt: Date.now() - 10_000,
      updatedAt: Date.now() - 10_000,
    };
    laptop.API.captureCardRevision(baseCard, { kind: "seed", forceNew: true });
    laptop.DATA.cards.push(baseCard);
    const lapSp = laptop.getSpace();
    lapSp.curatedCardIds.push(baseCard.id);

    // Start Live Room on Laptop
    const creds = laptop.S.createRoomCredentials();
    const roomSnap1 = laptop.API.buildSharedRoomSnapshot(lapSp);
    const roomPush1 = await laptop.S.pushSharedRoom(creds.roomId, creds.roomKey, roomSnap1, { expectedRev: 0, writePolicy: "anyone" });
    assert.equal(roomPush1.ok, true);
    lapSp.sharedRoom = {
      roomId: creds.roomId,
      roomKey: creds.roomKey,
      ownerPubId: roomPush1.ownerPubId,
      writePolicy: "anyone",
      rev: 1,
      revoked: false,
      lastSyncAt: Date.now(),
      dirty: false,
      dirtySeq: 0,
      lastError: "",
    };

    // Laptop pushes Device Vault rev 1 -> verify sharedRoom strips device-local dirty/rev/lastSyncAt!
    const lapVaultSnap1 = laptop.API.buildDeviceVaultSnapshot();
    assert.equal(lapVaultSnap1.spaces[0].sharedRoom.roomId, creds.roomId);
    assert.equal(lapVaultSnap1.spaces[0].sharedRoom.dirty, undefined, "Vault snapshot must strip device-local sharedRoom.dirty");
    assert.equal(lapVaultSnap1.spaces[0].sharedRoom.rev, undefined, "Vault snapshot must strip device-local sharedRoom.rev");
    assert.equal(lapVaultSnap1.spaces[0].sharedRoom.lastSyncAt, undefined, "Vault snapshot must strip device-local sharedRoom.lastSyncAt");

    const lapVaultPush1 = await laptop.API.syncDeviceVault({ push: true, pull: true, silent: true });
    assert.equal(lapVaultPush1.ok, true);
    assert.equal(laptop.DATA.cards[0].revisions.every((r) => r.synced), true, "Vault push marks local card revisions synced");

    // Phone pulls Vault rev 1 + Live Room rev 1 (now both devices are 100% in sync!)
    const phoneSync1 = await phone.API.syncDeviceVault({ push: false, pull: true, silent: true });
    assert.equal(phoneSync1.ok, true);
    const phSp = phone.getSpace();
    assert.equal(phSp.sharedRoom.roomId, creds.roomId, "Phone discovered Live Room from paired Device Vault");
    assert.equal(phSp.sharedRoom.rev, 0, "Newly discovered room starts at rev 0 so Phone pulls full room");
    const phoneRoomPull1 = await phone.API.syncSharedRoom(phSp, { push: false, pull: true, silent: true });
    assert.equal(phoneRoomPull1.ok, true);
    assert.equal(phSp.sharedRoom.rev, 1);
    assert.equal(phone.DATA.cards.find((c) => c.id === "card-qa-1").body, "Start-Text vom Laptop");

    // NOW: Phone enters Flugmodus (OFFLINE) and edits the card!
    phone.setOnline(false);
    const phCard = phone.DATA.cards.find((c) => c.id === "card-qa-1");
    phCard.body = "Offline-Edit vom Handy!";
    phCard.blocks = [{ type: "text", text: "Offline-Edit vom Handy!" }];
    phCard.updatedAt = Date.now() + 500;
    phone.API.captureCardRevision(phCard, { kind: "edit", forceNew: true });
    phone.API.scheduleDeviceVaultPush();
    phone.API.notifyRoomsForCard(phCard, phSp);
    phone.API.clearTimers(); // simulate immediate offline failure instead of waiting 2.2s

    assert.equal(phone.API.isDeviceVaultDirty(), true, "Phone Vault marked persistently dirty offline");
    assert.equal(phSp.sharedRoom.dirty, true, "Phone Live Room marked persistently dirty offline");

    // Failed push while offline MUST NOT clear dirty flags!
    const offVaultRes = await phone.API.syncDeviceVault({ push: true, pull: true, silent: true });
    assert.equal(offVaultRes.ok, false);
    assert.equal(phone.API.isDeviceVaultDirty(), true, "Vault dirty survives offline push failure");
    const offRoomRes = await phone.API.syncSharedRoom(phSp, { push: true, pull: true, silent: true });
    assert.equal(offRoomRes.ok, false);
    assert.equal(phSp.sharedRoom.dirty, true, "Room dirty survives offline push failure");

    // Meanwhile Laptop pushes a newer Vault snapshot (with newer lastUsedAt & clean room!)
    lapSp.lastUsedAt = Date.now() + 2000;
    const lapVaultPush2 = await laptop.API.syncDeviceVault({ push: true, pull: true, silent: true });
    assert.equal(lapVaultPush2.ok, true);

    // Phone turns Flugmodus OFF (back ONLINE)!
    phone.setOnline(true);
    // Simulate Laptop's Vault pull arriving FIRST on Phone (this wiped sp.sharedRoom.dirty in v198!)
    const rawVaultPull = await phone.S.pullEncryptedVault();
    assert.equal(rawVaultPull.ok, true);
    const mVault = await phone.API.mergeDeviceVaultSnapshot(rawVaultPull.data);
    assert.equal(mVault.localAhead, true, "mergeDeviceVaultSnapshot detects Phone is causally ahead of Vault");
    assert.equal(phSp.sharedRoom.dirty, true, "CRITICAL v199 FIX: Vault merge MUST NOT wipe sp.sharedRoom.dirty!");
    assert.equal(phSp.sharedRoom.rev, 1, "CRITICAL v199 FIX: Vault merge MUST NOT poison sp.sharedRoom.rev!");

    // Now Phone auto-flushes both dirty Room and dirty Vault on reconnect!
    const phRoomReconnect = await phone.API.syncSharedRoom(phSp, { push: phSp.sharedRoom.dirty, pull: true, silent: true });
    assert.equal(phRoomReconnect.ok, true);
    assert.equal(phSp.sharedRoom.dirty, false, "Room dirty cleared after successful push");
    assert.equal(phSp.sharedRoom.rev, 2);

    const phVaultReconnect = await phone.API.syncDeviceVault({ push: phone.API.isDeviceVaultDirty(), pull: true, silent: true });
    assert.equal(phVaultReconnect.ok, true);
    assert.equal(phone.API.isDeviceVaultDirty(), false, "Vault dirty cleared after successful push");

    // Laptop pulls Live Room -> Phone's offline edit arrives on Laptop!
    const lapRoomPull2 = await laptop.API.syncSharedRoom(lapSp, { push: false, pull: true, silent: true });
    assert.equal(lapRoomPull2.ok, true);
    assert.equal(lapSp.sharedRoom.rev, 2);
    assert.equal(laptop.DATA.cards.find((c) => c.id === "card-qa-1").body, "Offline-Edit vom Handy!");
    console.log("PASS 2/6: Phone offline edit in #room= survives Vault pull & auto-pushes to Laptop");

    // ========== TEST 3: Reverse Direction (Laptop -> Phone) Stays 100% In Sync ==========
    const lapCard = laptop.DATA.cards.find((c) => c.id === "card-qa-1");
    lapCard.body = "Antwort vom Laptop nach Reconnect";
    lapCard.blocks = [{ type: "text", text: "Antwort vom Laptop nach Reconnect" }];
    lapCard.updatedAt = Date.now() + 3000;
    laptop.API.captureCardRevision(lapCard, { kind: "edit", forceNew: true });
    laptop.API.notifyRoomsForCard(lapCard, lapSp);
    laptop.API.scheduleDeviceVaultPush();
    laptop.API.clearTimers();

    const lapPush3 = await laptop.API.syncSharedRoom(lapSp, { push: true, pull: true, silent: true });
    assert.equal(lapPush3.ok, true);
    assert.equal(lapSp.sharedRoom.rev, 3);
    const lapVault3 = await laptop.API.syncDeviceVault({ push: true, pull: true, silent: true });
    assert.equal(lapVault3.ok, true);

    const phRoomPull3 = await phone.API.syncSharedRoom(phSp, { push: false, pull: true, silent: true });
    assert.equal(phRoomPull3.ok, true);
    assert.equal(phSp.sharedRoom.rev, 3);
    assert.equal(phone.DATA.cards.find((c) => c.id === "card-qa-1").body, "Antwort vom Laptop nach Reconnect");
    console.log("PASS 3/6: Bidirectional sync (Laptop -> Phone) works cleanly after offline cycle");

    // ========== TEST 4: v198 -> v199 Auto-Heal on Reload (Wiped dirty & Poisoned rev Self-Heal!) ==========
    // Simulate a pre-v199 desynced Phone: local edit exists, but dirty=false AND sharedRoom.rev=99 (poisoned!)
    const phCard4 = phone.DATA.cards.find((c) => c.id === "card-qa-1");
    phCard4.body = "Pre-v199 Gestrandeter Edit";
    phCard4.blocks = [{ type: "text", text: "Pre-v199 Gestrandeter Edit" }];
    phCard4.updatedAt = Date.now() + 5000;
    phone.API.captureCardRevision(phCard4, { kind: "edit", forceNew: true });
    phSp.sharedRoom.dirty = false;
    phSp.sharedRoom.rev = 99; // poisoned rev!
    phone.API.saveVaultDirtyState({ dirty: false, seq: 99, updatedAt: Date.now() });
    phone.API.resetRoomResyncTracker(); // simulates fresh page reload to v199!

    // Boot pull-only syncs MUST self-heal both Vault & Live Room automatically!
    const healVault = await phone.API.syncDeviceVault({ push: false, pull: true, silent: true });
    assert.equal(healVault.ok, true);
    const healRoom = await phone.API.syncSharedRoom(phSp, { push: false, pull: true, silent: true });
    assert.equal(healRoom.ok, true);

    // Laptop pulls and receives the previously-stranded edit!
    const lapPull4 = await laptop.API.syncSharedRoom(lapSp, { push: false, pull: true, silent: true });
    assert.equal(lapPull4.ok, true);
    assert.equal(laptop.DATA.cards.find((c) => c.id === "card-qa-1").body, "Pre-v199 Gestrandeter Edit");

    // Verify zero ping-pong: a subsequent pull on Laptop & Phone must NOT bump server rev!
    const revBeforeStable = lapSp.sharedRoom.rev;
    laptop.API.resetRoomResyncTracker();
    phone.API.resetRoomResyncTracker();
    await laptop.API.syncSharedRoom(lapSp, { push: false, pull: true, silent: true });
    await phone.API.syncSharedRoom(phSp, { push: false, pull: true, silent: true });
    assert.equal(lapSp.sharedRoom.rev, revBeforeStable, "Zero ping-pong after convergence");
    assert.equal(phSp.sharedRoom.rev, revBeforeStable, "Phone converged to exact same room rev");
    console.log("PASS 4/6: Pre-v199 desynced devices auto-heal on reload with zero ping-pong");

    // ========== TEST 5: Concurrent Offline Conflict (Both Edit Same Card Offline -> Preserves Both!) ==========
    laptop.setOnline(false);
    phone.setOnline(false);

    const lc5 = laptop.DATA.cards.find((c) => c.id === "card-qa-1");
    lc5.body = "Laptop Offline Branch A";
    lc5.blocks = [{ type: "text", text: "Laptop Offline Branch A" }];
    lc5.updatedAt = Date.now() + 8000;
    laptop.API.captureCardRevision(lc5, { kind: "edit", forceNew: true });
    laptop.API.notifyRoomsForCard(lc5, lapSp);
    laptop.API.clearTimers();

    const pc5 = phone.DATA.cards.find((c) => c.id === "card-qa-1");
    pc5.body = "Phone Offline Branch B";
    pc5.blocks = [{ type: "text", text: "Phone Offline Branch B" }];
    pc5.updatedAt = Date.now() + 9000;
    phone.API.captureCardRevision(pc5, { kind: "edit", forceNew: true });
    phone.API.notifyRoomsForCard(pc5, phSp);
    phone.API.clearTimers();

    laptop.setOnline(true);
    phone.setOnline(true);
    await laptop.API.syncSharedRoom(lapSp, { push: true, pull: true, silent: true });
    await phone.API.syncSharedRoom(phSp, { push: true, pull: true, silent: true });
    await laptop.API.syncSharedRoom(lapSp, { push: false, pull: true, silent: true });

    const lapMerged = laptop.DATA.cards.find((c) => c.id === "card-qa-1");
    const phMerged = phone.DATA.cards.find((c) => c.id === "card-qa-1");
    assert.equal(lapMerged.revId, phMerged.revId, "Both devices converge to exact same winning head revId");
    assert.equal(lapMerged.conflictHeads.length, 1, "Laptop preserves rival conflict head");
    assert.equal(phMerged.conflictHeads.length, 1, "Phone preserves rival conflict head");
    assert.ok(lapMerged.revisions.some((r) => r.body === "Laptop Offline Branch A"));
    assert.ok(lapMerged.revisions.some((r) => r.body === "Phone Offline Branch B"));
    console.log("PASS 5/6: Concurrent offline edits converge deterministically with zero data loss");

    // ========== TEST 6: Vault Size Bomb Protection (>1.75 MB Raw Data Auto-Compacts & Pushes Cleanly!) ==========
    const hugeImg = "data:image/png;base64," + "A".repeat(380_000);
    const bloatedCard = {
      id: "card-bloated-1",
      title: "Großes Blatt mit Verlauf",
      body: "Aktueller Text",
      sheetBodyHtml: `<p>Aktuell</p><img src="${hugeImg}" />`,
      coverImage: hugeImg,
      blocks: [{ type: "image", imageUrl: hugeImg }, { type: "text", text: "Aktueller Text" }],
      tags: ["big"],
      isUserLocal: true,
      roomShared: true,
      originSpaceId: "bay-proj",
      spaceId: "bay-proj",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      revisions: [],
    };
    const bigHtml = "<p>" + "äöüß ".repeat(8000) + "</p>";
    for (let i = 1; i <= 35; i++) {
      bloatedCard.revisions.push({
        revId: `rb-${i}`,
        parents: i === 1 ? [] : [`rb-${i - 1}`],
        depth: i,
        at: Date.now() + i,
        by: "Niklas",
        byPubId: laptop.S.getIdentitySync().pubId,
        kind: i === 1 ? "seed" : "edit",
        synced: false,
        contentHash: `h${i}`,
        title: bloatedCard.title,
        body: `Rev ${i}`,
        sheetBodyHtml: bigHtml,
        blocks: [{ type: "text", text: `Rev ${i}` }],
        tags: ["big"],
      });
    }
    bloatedCard.revId = "rb-35";
    bloatedCard.revDepth = 35;
    laptop.DATA.cards.push(bloatedCard);
    lapSp.curatedCardIds.push(bloatedCard.id);

    const compactVault = laptop.API.buildDeviceVaultSnapshot();
    const vaultJsonBytes = laptop.API.utf8ByteLength(JSON.stringify(compactVault));
    assert.ok(vaultJsonBytes < 1_220_000, `Vault snapshot compacted under UTF-8 budget (got ${vaultJsonBytes} bytes)`);
    const bigVaultPush = await laptop.API.syncDeviceVault({ push: true, pull: true, silent: true });
    assert.equal(bigVaultPush.ok, true, "Bloated Vault pushes cleanly to real feed_server.py without hitting 1.75 MB cap");

    const bigRoomPush = await laptop.API.syncSharedRoom(lapSp, { push: true, pull: true, silent: true });
    assert.equal(bigRoomPush.ok, true, "Bloated Live Room pushes cleanly to real feed_server.py without hitting 1.18 MB cap");
    console.log("PASS 6/6: Vault & Live Room UTF-8 byte budget auto-compacts huge revisions/images safely");

    // ========== TEST 7 (v202): Deleted Bay Tombstone Prevents Zombie Resurrection Across Paired Devices ==========
    laptop.state.spaces.push({
      id: "musik-zone",
      name: "Musik Zone",
      color: "#8e5ea2",
      pinnedHome: true,
      curatedCardIds: [],
      lastUsedAt: Date.now() - 5000,
    });
    await laptop.API.syncDeviceVault({ push: true, pull: true, silent: true });
    phone.API.resetRoomResyncTracker();
    await phone.API.syncDeviceVault({ push: false, pull: true, silent: true });
    assert.ok(phone.state.spaces.some((s) => s.id === "musik-zone"), "Phone synced Musik Zone before deletion");

    // Laptop deletes Musik Zone + records space tombstone
    laptop.state.spaces = laptop.state.spaces.filter((s) => s.id !== "musik-zone");
    laptop.API.recordDeletedSpaceTombstone("musik-zone");
    await laptop.API.syncDeviceVault({ push: true, pull: true, silent: true });

    // Phone pulls Vault -> Musik Zone deleted on Phone too & NOT resurrected on Laptop!
    phone.API.resetRoomResyncTracker();
    await phone.API.syncDeviceVault({ push: false, pull: true, silent: true });
    assert.ok(!phone.state.spaces.some((s) => s.id === "musik-zone"), "Space tombstone deletes bay on paired Phone");
    await phone.API.syncDeviceVault({ push: true, pull: true, silent: true });
    laptop.API.resetRoomResyncTracker();
    await laptop.API.syncDeviceVault({ push: false, pull: true, silent: true });
    assert.ok(!laptop.state.spaces.some((s) => s.id === "musik-zone"), "Deleted bay NEVER resurrects as zombie");
    console.log("PASS 7/7: Deleted bay tombstone propagates cleanly with zero zombie resurrection");

    // ========== TEST 8 (v209): Live Room blocks deg1/friends cards & respects retroactive Private downgrade ==========
    const deg1Card = {
      id: "soc-deg1-oswald",
      title: "Oswald Wirth (1st deg)",
      body: "1st deg only",
      visibility: "friends",
      socialContentVis: "deg1",
      socialMediaVis: "deg1",
      dugForSpaceId: lapSp.id,
      dugForSpaceIds: [lapSp.id],
      updatedAt: Date.now(),
    };
    const retroCard = {
      id: "note-retro-priv",
      title: "Shared note turned private",
      body: "Initially open in room",
      isUserLocal: true,
      visibility: "public",
      roomShared: true,
      dugForSpaceId: lapSp.id,
      dugForSpaceIds: [lapSp.id],
      updatedAt: Date.now(),
    };
    laptop.API.ensureCardBaseRevision(retroCard);
    laptop.DATA.cards.unshift(deg1Card, retroCard);
    lapSp.curatedCardIds.unshift(deg1Card.id, retroCard.id);
    laptop.API.notifyRoomsForCard(deg1Card, lapSp);
    laptop.API.notifyRoomsForCard(retroCard, lapSp);
    const snapBefore = laptop.API.buildSharedRoomSnapshot(lapSp);
    assert.ok(!snapBefore.cards.some((c) => c.id === deg1Card.id), "deg1/friends card MUST NOT enter Live Room snapshot");
    assert.ok(snapBefore.cards.some((c) => c.id === retroCard.id), "public note enters Live Room snapshot");
    await laptop.API.syncSharedRoom(lapSp, { push: true, pull: true, silent: true });
    await phone.API.syncSharedRoom(phSp, { push: false, pull: true, silent: true });
    assert.ok(!phone.DATA.cards.some((c) => c.id === deg1Card.id), "Phone NEVER receives deg1 card via Live Room");
    assert.ok(phone.DATA.cards.some((c) => c.id === retroCard.id), "Phone receives initially-public note");

    // Retroactively downgrade retroCard from public -> local (Private) on Laptop!
    retroCard.visibility = "local";
    laptop.API.captureCardRevision(retroCard, { kind: "edit", forceNew: true });
    laptop.API.retractCardFromSharedRooms(retroCard);
    await laptop.API.syncSharedRoom(lapSp, { push: true, pull: true, silent: true });
    await phone.API.syncSharedRoom(phSp, { push: false, pull: true, silent: true });
    assert.ok(!phone.DATA.cards.some((c) => c.id === retroCard.id), "Phone immediately removes retroactively-privatized note from Live Room");
    assert.ok(laptop.DATA.cards.some((c) => c.id === retroCard.id), "Laptop author KEEPS their privatized note locally");
    console.log("PASS 8/8: Live Room strictly blocks deg1/friends cards & retracts retroactively privatized notes cleanly");
  } finally {
    laptop.cleanup();
    phone.cleanup();
  }
}

run().catch((err) => {
  console.error("PAIRED OFFLINE SYNC v199 FAILURE:", err);
  process.exit(1);
});
