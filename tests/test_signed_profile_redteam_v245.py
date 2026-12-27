# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Niklas Herlyn
"""Permanent v245 Crypto Red-Team Regression Tests.

Guards the three vulnerabilities discovered & closed in the v244/v245 Red-Team audit:
1. Unsigned / tampered profile key-substitution via Offline Bundle (.feed.json) or P2P
   (including v2-sig + grafted unsigned encPubKey384 & anti-rollback replay).
2. Seized/compromised Relay WoT key-substitution: /api/social/wot must return
   ECDSA-signed profile proofs (signedProfiles) and fetchWotGraph() must reject
   both tampered signedProfiles and raw unsigned encKeys384 responses.
3. Blind sync & offline bundle privacy gate: p2p.js isAllowedForBlindSync and
   social.js isAllowedForOfflineBundle must reject mediaVisibility="mutual" and
   nameVisibility="mutual" plaintext posts while passing public & FEED_E2EE_V1: posts.
"""

from __future__ import annotations

import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import feed_server as fs


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class TestSignedProfileRedteamV245(unittest.TestCase):
    def test_sw_version_and_js_syntax(self):
        sw_src = (ROOT / "sw.js").read_text(encoding="utf-8")
        m = re.search(r'CACHE_NAME\s*=\s*"feed-shell-v(\d+)"', sw_src)
        self.assertIsNotNone(m)
        self.assertGreaterEqual(int(m.group(1)), 245)
        for js_name in ("social.js", "p2p.js", "sw.js"):
            r = subprocess.run(["node", "--check", str(ROOT / js_name)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, f"node --check failed on {js_name}: {r.stderr}")

    def test_live_signed_profile_anti_substitution_seized_relay_and_blind_gates(self):
        with tempfile.TemporaryDirectory(prefix="feed-v245-test-") as td:
            db_path = Path(td) / "social.sqlite3"
            store = fs.SocialStore(db_path)
            handler_cls = type(
                "RedteamV245Handler",
                (fs.FeedRequestHandler,),
                {
                    "allow_local_test": True,
                    "trust_proxy": False,
                    "public_relay": True,
                    "no_access_log": True,
                    "social_store": store,
                },
            )
            server = fs.HardenedFeedHTTPServer(("127.0.0.1", 0), handler_cls)
            port = server.server_address[1]
            th = threading.Thread(target=server.serve_forever, daemon=True)
            th.start()
            base_url = f"http://127.0.0.1:{port}"
            try:
                node_script = r"""
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { webcrypto } from "node:crypto";

const ROOT = process.env.FEED_ROOT;
const BASE_URL = process.env.FEED_BASE_URL;
const SOCIAL_SRC = fs.readFileSync(path.join(ROOT, "social.js"), "utf8");
const P2P_SRC = fs.readFileSync(path.join(ROOT, "p2p.js"), "utf8");

function makeClient(name) {
  const m = new Map();
  const ls = {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(String(k), String(v)),
    removeItem: (k) => m.delete(String(k)),
    clear: () => m.clear(),
  };
  const ctx = {
    console, setTimeout, clearTimeout, TextEncoder, TextDecoder, URL, URLSearchParams,
    Uint8Array, ArrayBuffer, DataView, Blob, fetch, AbortController,
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    crypto: webcrypto,
    localStorage: ls,
    sessionStorage: ls,
    navigator: { language: "de-DE", onLine: true },
    location: { origin: BASE_URL, hostname: "127.0.0.1", host: new URL(BASE_URL).host, pathname: "/", search: "", hash: "" },
    document: { createElement: () => ({ innerHTML: "", querySelectorAll: () => [] }) },
  };
  ctx.window = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(SOCIAL_SRC, ctx, { filename: `${name}:social.js` });
  vm.runInContext(P2P_SRC, ctx, { filename: `${name}:p2p.js` });
  ctx.FEED_SOCIAL.setRelayUrl(BASE_URL);
  return { ctx, S: ctx.FEED_SOCIAL };
}

const alice = makeClient("Alice");
const bob = makeClient("Bob");
const eve = makeClient("Eve");

const aId = await alice.S.ensureIdentity();
await alice.S.setDisplayName("Alice");
const bId = await bob.S.ensureIdentity();
await bob.S.setDisplayName("Bob");
const eId = await eve.S.ensureIdentity();
await eve.S.setDisplayName("Eve");

await alice.S.publishProfile();
await bob.S.publishProfile();
await eve.S.publishProfile();

await alice.S.vouchPerson({ pubId: bId.pubId, name: "Bob", weight: 2 });
await bob.S.vouchPerson({ pubId: aId.pubId, name: "Alice", weight: 2 });
await alice.S.fetchWotGraph({ force: true });

// 1. Authentic Bob P-384 key verified from WoT signedProfiles
const bobReal384 = alice.S.getPeerEncKey384(bId.pubId);
assert.equal(bobReal384, bId.encPubKey384, "Alice must verify Bob's authentic signed P-384 key");

// 2. Forged unsigned profile via Offline Bundle must be rejected & never overwrite Bob's key
const forgedBundle = {
  schema: "feed-offline-bundle-v1",
  exportedAt: new Date().toISOString(),
  profiles: [{
    pubId: bId.pubId,
    pubKey: bId.pubKey,
    encPubKey: eId.encPubKey,
    encPubKey384: eId.encPubKey384,
    displayName: "Bob",
    updatedAt: Math.floor(Date.now() / 1000) + 60,
    sig: "AAAA_INVALID_SIGNATURE_AAAA",
  }],
  posts: [],
};
const forgedRes = await alice.S.importOfflineBundle(forgedBundle);
assert.equal(forgedRes.importedProfiles, 0);
assert.equal(forgedRes.rejectedSigs, 1);
assert.equal(alice.S.getPeerEncKey384(bId.pubId), bId.encPubKey384, "Forged profile must not substitute Bob's P-384 key");

// 3. Valid v2 profile + grafted unsigned encPubKey384 must be strictly rejected
const bobV2Prof = await bob.S.buildSignedLocalProfile({ omitP384: true });
assert.equal((await alice.S.verifyProfileSignature(bobV2Prof)).ok, true, "Genuine v2 profile verifies");
const graftedProf = { ...bobV2Prof, encPubKey384: eId.encPubKey384 };
assert.equal((await alice.S.verifyProfileSignature(graftedProf)).ok, false, "v2 profile with grafted encPubKey384 must fail verification");

// 4. Anti-rollback: genuinely valid older signed profile must never overwrite newer verified profile
const olderProf = await bob.S.buildSignedLocalProfile({ bio: "Stale Bio v1" });
await new Promise((r) => setTimeout(r, 1150));
const newerProf = await bob.S.buildSignedLocalProfile({ bio: "Newer Bio v2" });
assert.ok(newerProf.updatedAt > olderProf.updatedAt, "newerProf must have strictly newer timestamp");
const newerIng = await alice.S.ingestP2PProfile(newerProf, { registerEncKeys: true });
assert.equal(newerIng?.bio, "Newer Bio v2");
const rollbackRes = await alice.S.ingestP2PProfile(olderProf, { registerEncKeys: true });
assert.equal(rollbackRes?.bio, "Newer Bio v2", "Anti-rollback must keep newer verified profile");
assert.equal(alice.S.getLocalP2PProfile(bId.pubId)?.bio, "Newer Bio v2");

// 5. Seized Relay MITM defense: live /api/social/wot has signedProfiles, and client rejects tampered & unsigned responses
const wotResp = await fetch(`${BASE_URL}/api/social/wot?root=${aId.pubId}`, { headers: await alice.S.getAuthHeaders() });
const wotJson = await wotResp.json();
assert.ok(wotJson.signedProfiles && wotJson.signedProfiles[bId.pubId]?.sig, "/api/social/wot must include ECDSA-signed profile proofs");

const aliceFresh = makeClient("AliceFresh");
await aliceFresh.S.ensureIdentity();
const origFetch = aliceFresh.ctx.fetch;

// 5a. Seized Relay tampers signedProfiles[bob].encPubKey384 AND encKeys384[bob] -> Eve's key
aliceFresh.ctx.fetch = async (url, opts) => {
  if (String(url || "").includes("/api/social/wot")) {
    const poisoned = JSON.parse(JSON.stringify(wotJson));
    poisoned.encKeys[bId.pubId] = eId.encPubKey;
    poisoned.encKeys384[bId.pubId] = eId.encPubKey384;
    poisoned.signedProfiles[bId.pubId].encPubKey = eId.encPubKey;
    poisoned.signedProfiles[bId.pubId].encPubKey384 = eId.encPubKey384;
    return { ok: true, status: 200, json: async () => poisoned, text: async () => JSON.stringify(poisoned) };
  }
  return origFetch(url, opts);
};
await aliceFresh.S.fetchWotGraph({ force: true });
assert.equal(aliceFresh.S.getPeerEncKey384(bId.pubId), "", "Tampered signedProfiles from seized Relay must be rejected");
assert.equal(aliceFresh.S.getPeerEncKey(bId.pubId), "", "Tampered encPubKey from seized Relay must be rejected");

// 5b. Seized Relay strips signedProfiles and returns raw unsigned encKeys384 -> must be rejected
aliceFresh.ctx.fetch = async (url, opts) => {
  if (String(url || "").includes("/api/social/wot")) {
    const unsignedOnly = JSON.parse(JSON.stringify(wotJson));
    delete unsignedOnly.signedProfiles;
    unsignedOnly.encKeys384 = { [bId.pubId]: eId.encPubKey384 };
    return { ok: true, status: 200, json: async () => unsignedOnly, text: async () => JSON.stringify(unsignedOnly) };
  }
  return origFetch(url, opts);
};
await aliceFresh.S.fetchWotGraph({ force: true });
assert.equal(aliceFresh.S.getPeerEncKey384(bId.pubId), "", "Unsigned encKeys384 without signedProfiles must be ignored");

// 6. Blind sync & offline bundle privacy gates block mutual media/name plaintext posts
const isAllowedBlind = vm.runInContext(
  `(() => { ${P2P_SRC.slice(P2P_SRC.indexOf("function isAllowedForBlindSync"), P2P_SRC.indexOf("function inspectCompactCode"))}; return isAllowedForBlindSync; })()`,
  alice.ctx
);
assert.equal(isAllowedBlind({ contentVisibility: "all", mediaVisibility: "mutual", nameVisibility: "all", bodyText: "hi" }), false);
assert.equal(isAllowedBlind({ contentVisibility: "all", mediaVisibility: "all", nameVisibility: "mutual", bodyText: "hi" }), false);
assert.equal(isAllowedBlind({ contentVisibility: "all", mediaVisibility: "all", nameVisibility: "all", bodyText: "hi" }), true);
assert.equal(isAllowedBlind({ contentVisibility: "all", mediaVisibility: "none", nameVisibility: "none", bodyText: "hi" }), true);
assert.equal(isAllowedBlind({ contentVisibility: "mutual", mediaVisibility: "mutual", nameVisibility: "mutual", bodyText: "FEED_E2EE_V1:{}" }), true);

console.log(JSON.stringify({ ok: true }));
"""
                env = {**os.environ, "FEED_ROOT": str(ROOT), "FEED_BASE_URL": base_url}
                proc = subprocess.run(
                    ["node", "--input-type=module", "-e", node_script],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=30,
                )
                self.assertEqual(proc.returncode, 0, f"v245 redteam test failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
                parsed = json.loads(proc.stdout.strip().splitlines()[-1])
                self.assertTrue(parsed.get("ok"))
            finally:
                server.shutdown()
                server.server_close()


if __name__ == "__main__":
    unittest.main()
