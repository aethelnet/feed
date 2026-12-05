#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Niklas Herlyn
"""End-to-End Sync Regression Suite (v197): Friends P2P, Blind Courier, Offline Bundles & E2EE Live Rooms."""
from __future__ import annotations

import shutil
import sqlite3
import subprocess
import tempfile
import threading
import time
import unittest
from pathlib import Path

import feed_server as fs

ROOT = Path(__file__).resolve().parent.parent


class SyncE2EV197Tests(unittest.TestCase):
    def test_friends_courier_offline_bundle_and_live_room_e2e(self) -> None:
        if not shutil.which("node"):
            self.skipTest("node binary required for browser crypto/p2p harness")

        tmp = tempfile.TemporaryDirectory()
        db_path = Path(tmp.name) / "social.sqlite3"
        store = fs.SocialStore(db_path)
        handler_cls = type(
            "SyncE2EHandler",
            (fs.FeedRequestHandler,),
            {
                "allow_local_test": True,
                "trust_proxy": False,
                "public_relay": True,
                "no_access_log": True,
                "social_store": store,
            },
        )
        srv = fs.HardenedFeedHTTPServer(("127.0.0.1", 0), handler_cls)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            res = subprocess.run(
                [
                    "node",
                    str(ROOT / "tests" / "sync_e2e_harness.mjs"),
                    "--relay-url",
                    f"http://127.0.0.1:{port}",
                ],
                cwd=str(ROOT),
                capture_output=True,
                text=True,
                timeout=30,
                check=False,
            )
            self.assertEqual(
                res.returncode,
                0,
                f"Sync E2E harness failed:\nSTDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}",
            )
            self.assertIn("PASS 1/4", res.stdout)
            self.assertIn("PASS 2/4", res.stdout)
            self.assertIn("PASS 3/4", res.stdout)
            self.assertIn("PASS 4/4", res.stdout)
            self.assertIn("PASS 5/5", res.stdout)
            self.assertIn("PASS 6/6", res.stdout)

            # Verify PRAGMA secure_delete=ON on SocialStore connections (v201 forensic wipe)
            with store._connect() as sconn:
                sec_del = sconn.execute("PRAGMA secure_delete").fetchone()[0]
            self.assertEqual(int(sec_del), 1, "SQLite secure_delete must be ON")

            # Zero-knowledge relay verification: room SQLite table must hold ONLY ciphertext (never plaintext!)
            conn = sqlite3.connect(db_path)
            try:
                rows = conn.execute("SELECT ciphertext, rev FROM social_rooms").fetchall()
            finally:
                conn.close()
            self.assertEqual(len(rows), 1)
            ct, rev = rows[0]
            self.assertEqual(rev, 3)
            self.assertNotIn("Alice-Edit-Secret-XYZ", str(ct))
            self.assertNotIn("Bob-Offline-Edit", str(ct))
            self.assertNotIn("Projekt-Tisch", str(ct))
        finally:
            srv.shutdown()
            srv.server_close()
            tmp.cleanup()

    def test_paired_vault_and_live_room_offline_desync_v199(self) -> None:
        if not shutil.which("node"):
            self.skipTest("node binary required for browser crypto/sync harness")

        tmp = tempfile.TemporaryDirectory()
        db_path = Path(tmp.name) / "social_v199.sqlite3"
        store = fs.SocialStore(db_path)
        handler_cls = type(
            "SyncV199Handler",
            (fs.FeedRequestHandler,),
            {
                "allow_local_test": True,
                "trust_proxy": False,
                "public_relay": True,
                "no_access_log": True,
                "social_store": store,
            },
        )
        srv = fs.HardenedFeedHTTPServer(("127.0.0.1", 0), handler_cls)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            res = subprocess.run(
                [
                    "node",
                    str(ROOT / "tests" / "paired_offline_sync_v199.mjs"),
                    "--relay-url",
                    f"http://127.0.0.1:{port}",
                ],
                cwd=str(ROOT),
                capture_output=True,
                text=True,
                timeout=35,
                check=False,
            )
            self.assertEqual(
                res.returncode,
                0,
                f"Paired offline sync v199 harness failed:\nSTDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}",
            )
            for idx in range(1, 7):
                self.assertIn(f"PASS {idx}/6", res.stdout)
            self.assertIn("PASS 7/7", res.stdout)

            # Verify zero plaintext leaks in BOTH social_vaults and social_rooms!
            conn = sqlite3.connect(db_path)
            try:
                vault_rows = conn.execute("SELECT ciphertext, rev FROM social_vaults").fetchall()
                room_rows = conn.execute("SELECT ciphertext, rev FROM social_rooms").fetchall()
            finally:
                conn.close()
            self.assertEqual(len(vault_rows), 1)
            self.assertEqual(len(room_rows), 1)
            for ct, _rev in vault_rows + room_rows:
                self.assertNotIn("Offline-Edit vom Handy", str(ct))
                self.assertNotIn("Pre-v199 Gestrandeter Edit", str(ct))
                self.assertNotIn("Phone Offline Branch B", str(ct))
        finally:
            srv.shutdown()
            srv.server_close()
            tmp.cleanup()

    def test_sheet_layout_social_html_validator_v202(self) -> None:
        # Allowed rich sheet layout: Tufte/Zine style token, tables, image pins & focal crop
        safe_html = (
            '<div class="sh-tpl-body sh-tpl-zine" data-sh-style="tpl=zine;font=editorial;bg=#1b1a18;ink=#f2f1ec;accent=#c47a4a">'
            '<div class="sh-row-view" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr);">'
            '<div><table><thead><tr><th>Spalte</th></tr></thead><tbody><tr><td>Wert</td></tr></tbody></table></div>'
            '<div class="sh-img-stage">'
            '<img src="https://example.com/a.jpg" style="object-position:50.0% 35.0%;transform:scale(1.40);transform-origin:50.0% 35.0%" />'
            '<button type="button" class="sh-img-pin" data-sh-pin-idx="0" style="left:42.50%;top:18.25%;">1</button>'
            '</div></div></div>'
        )
        fs.validate_safe_social_html(safe_html)

        # Must still reject arbitrary CSS / url() / javascript: payloads!
        for bad in (
            '<div style="background:url(https://evil.test/x.png)">x</div>',
            '<button style="left:10%;color:red">1</button>',
            '<img src="https://example.com/a.jpg" style="object-position:50% 50%;behavior:url(x)" />',
            '<div data-sh-style="bg=url(javascript:alert(1))">x</div>',
        ):
            with self.assertRaises(ValueError, msg=f"Expected rejection for {bad}"):
                fs.validate_safe_social_html(bad)

    def test_sheet_tile_snippet_and_style_v203(self) -> None:
        # Execute real stripSheetMarkdownForSnippet & extractSheetStyleFromSocialHtml from app.js in Node
        js_code = r"""
const fs = require("fs");
const src = fs.readFileSync("app.js", "utf8");
function extractFn(name) {
  const idx = src.indexOf("function " + name + "(");
  if (idx < 0) throw new Error("Missing " + name);
  let depth = 0, started = false, end = idx;
  for (let i = idx; i < src.length; i++) {
    if (src[i] === "{") { depth++; started = true; }
    else if (src[i] === "}") { depth--; if (started && depth === 0) { end = i + 1; break; } }
  }
  return src.slice(idx, end);
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const SAFE_FONT_FAM_RE = /^[A-Za-z0-9 _-]{1,40}$/;
const BASE_CLEAN_STYLE = { bg: "#ffffff", ink: "#111111", accent: "#222222", pattern: "none", border: "clean", font: "modern", tileMode: "card" };
eval(extractFn("isDarkHex"));
eval(extractFn("normalizeCardStyle"));
eval(extractFn("stripSheetMarkdownForSnippet"));
eval(extractFn("extractSheetStyleFromSocialHtml"));

const rawMd = `# Test
#tag1 #tag2

Test
Check

![img1](data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA)
![img2](blob:https://feed.aethelburg.network/abc-123)
> **YUNGMORPHEUS**[^1]

---

## References
[^1]: **Du · Privat**`;
const clean = stripSheetMarkdownForSnippet(rawMd, "Test");
if (clean.includes("data:image/") || clean.includes("blob:") || clean.includes("## References") || clean.includes("[^1]") || clean.startsWith("# Test")) {
  throw new Error("Markdown leaked into snippet: " + clean);
}
if (!clean.includes("Check") || !clean.includes("YUNGMORPHEUS")) {
  throw new Error("Real content stripped unexpectedly: " + clean);
}

const stFontOnly = extractSheetStyleFromSocialHtml('<div class="sh-tpl-body sh-tpl-tufte" data-sh-style="tpl=tufte;font=editorial">x</div>');
if (!stFontOnly || stFontOnly.hasExplicitBg !== false || stFontOnly.sheetTpl !== "tufte" || stFontOnly.font !== "editorial") {
  throw new Error("Font-only style misparsed: " + JSON.stringify(stFontOnly));
}
const stFull = extractSheetStyleFromSocialHtml('<div class="sh-tpl-body sh-tpl-zine" data-sh-style="tpl=zine;font=mono;dens=compact;bg=#f5efe2;ink=#1a1815;accent=#b84a27">x</div>');
if (!stFull || stFull.hasExplicitBg !== true || stFull.hasExplicitAccent !== true || stFull.bg !== "#f5efe2" || stFull.accent !== "#b84a27" || stFull.sheetTpl !== "zine" || stFull.sheetDensity !== "compact") {
  throw new Error("Full style misparsed: " + JSON.stringify(stFull));
}
console.log("V203_SNIPPET_STYLE_OK:", clean);
"""
        res = subprocess.run(["node", "-e", js_code], cwd=ROOT, capture_output=True, text=True, check=True)
        self.assertIn("V203_SNIPPET_STYLE_OK", res.stdout)

    def test_relay_e2ee_auto_ttl_v204(self) -> None:
        tmp = tempfile.TemporaryDirectory(prefix="feed-ttl-v204-")
        try:
            db_path = Path(tmp.name) / "social.sqlite3"
            store = fs.SocialStore(db_path, e2ee_ttl_days=14, room_ttl_days=90, vault_ttl_days=180)
            now = int(time.time())
            # Insert a public post (expires_at=0), an E2EE post with 14d TTL, a legacy E2EE post >14d old, and rooms/vaults
            with store._connect() as conn:
                conn.execute(
                    "INSERT INTO social_posts (id, kind, author_name, pub_id, pub_key, title, body_text, created_at, sig, expires_at) "
                    "VALUES ('pub1', 'sheet', 'Alice', 'aaaaaaaaaaaa', 'pk', 'Public Zine', 'hello', ?, 's1', 0)",
                    (now - 60 * 86400,),
                )
                conn.execute(
                    "INSERT INTO social_posts (id, kind, author_name, pub_id, pub_key, title, body_text, created_at, sig, expires_at) "
                    "VALUES ('e2ee_exp', 'sheet', 'Alice', 'aaaaaaaaaaaa', 'pk', '', 'FEED_E2EE_V1:abc', ?, 's2', ?)",
                    (now - 20 * 86400, now - 6 * 86400),
                )
                conn.execute(
                    "INSERT INTO social_posts (id, kind, author_name, pub_id, pub_key, title, body_text, created_at, sig, expires_at) "
                    "VALUES ('e2ee_leg', 'sheet', 'Alice', 'aaaaaaaaaaaa', 'pk', '', 'FEED_E2EE_V1:old', ?, 's3', 0)",
                    (now - 15 * 86400,),
                )
                conn.execute(
                    "INSERT INTO social_posts (id, kind, author_name, pub_id, pub_key, title, body_text, created_at, sig, expires_at) "
                    "VALUES ('e2ee_fresh', 'sheet', 'Alice', 'aaaaaaaaaaaa', 'pk', '', 'FEED_E2EE_V1:new', ?, 's4', ?)",
                    (now - 86400, now + 13 * 86400),
                )
                conn.execute(
                    "INSERT INTO social_rooms (room_id, owner_pub_id, owner_pub_key, token_hash, rev, ciphertext, updated_at) "
                    "VALUES ('room_old', 'aaaaaaaaaaaa', 'pk', 'th', 1, 'ct', ?)",
                    (now - 95 * 86400,),
                )
                conn.execute(
                    "INSERT INTO social_rooms (room_id, owner_pub_id, owner_pub_key, token_hash, rev, ciphertext, updated_at) "
                    "VALUES ('room_ok', 'aaaaaaaaaaaa', 'pk', 'th', 1, 'ct', ?)",
                    (now - 10 * 86400,),
                )
                conn.execute(
                    "INSERT INTO social_vaults (pub_id, pub_key, rev, ciphertext, updated_at, sig) "
                    "VALUES ('bbbbbbbbbbbb', 'pk', 1, 'ct', ?, 's')",
                    (now - 200 * 86400,),
                )
                conn.execute(
                    "INSERT INTO social_vaults (pub_id, pub_key, rev, ciphertext, updated_at, sig) "
                    "VALUES ('cccccccccccc', 'pk', 1, 'ct', ?, 's')",
                    (now - 5 * 86400,),
                )
            purged = store.purge_expired(now_ts=now)
            self.assertEqual(purged["posts"], 2)
            self.assertEqual(purged["rooms"], 1)
            self.assertEqual(purged["vaults"], 1)
            with store._connect() as conn:
                post_ids = {r["id"] for r in conn.execute("SELECT id FROM social_posts").fetchall()}
                room_ids = {r["room_id"] for r in conn.execute("SELECT room_id FROM social_rooms").fetchall()}
                vault_ids = {r["pub_id"] for r in conn.execute("SELECT pub_id FROM social_vaults").fetchall()}
            self.assertEqual(post_ids, {"pub1", "e2ee_fresh"})
            self.assertEqual(room_ids, {"room_ok"})
            self.assertEqual(vault_ids, {"cccccccccccc"})
        finally:
            tmp.cleanup()

    def test_device_passphrase_lock_v204(self) -> None:
        js_code = r"""
const fs = require("fs");
const { webcrypto } = require("crypto");
const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  get length() { return store.size; },
  key: (i) => Array.from(store.keys())[i] || null,
};
global.window = {
  crypto: webcrypto,
  location: { protocol: "https:", origin: "https://feed.aethelburg.network" },
};
if (!global.crypto) global.crypto = webcrypto;
global.atob = (b) => Buffer.from(b, "base64").toString("binary");
global.btoa = (s) => Buffer.from(s, "binary").toString("base64");

eval(fs.readFileSync("social.js", "utf8"));
const S = global.window.FEED_SOCIAL;

(async () => {
  const id0 = await S.ensureIdentity();
  S.followPerson({ pubId: "1234567890ab", name: "Secret Contact Name" });
  if (!store.get("feed_social_identity_v1")?.includes("jwkPrivate")) {
    throw new Error("Expected plaintext key before enabling lock");
  }
  await S.enableDevicePassphraseLock("teh-test-pass-2026");
  if (!S.hasDevicePassphraseLock() || S.isDeviceLocked()) {
    throw new Error("Expected lock active and unlocked right after enabling");
  }
  // Zero plaintext private keys or contact names allowed in localStorage!
  const allStorageText = Array.from(store.entries()).map(([k, v]) => k + ":" + v).join("\n");
  if (allStorageText.includes("jwkPrivate") || allStorageText.includes("encJwkPrivate") || allStorageText.includes("Secret Contact Name")) {
    throw new Error("Plaintext secret leaked to localStorage!");
  }
  // Lock device -> RAM cleared, ensureIdentity refuses overwrite!
  S.lockDeviceNow();
  if (!S.isDeviceLocked() || S.getIdentitySync() !== null) {
    throw new Error("Expected device locked & identity cleared from RAM");
  }
  let blockedOverwrite = false;
  try { await S.ensureIdentity(); } catch (e) { blockedOverwrite = String(e.message) === "DEVICE_LOCKED"; }
  if (!blockedOverwrite) throw new Error("ensureIdentity must refuse overwrite while locked");
  // Wrong passphrase must fail
  let wrongFailed = false;
  try { await S.unlockDeviceWithPassphrase("wrong-pass"); } catch { wrongFailed = true; }
  if (!wrongFailed || !S.isDeviceLocked()) throw new Error("Wrong passphrase must fail and stay locked");
  // Correct passphrase decrypts identical pubId & contacts
  const uRes = await S.unlockDeviceWithPassphrase("teh-test-pass-2026");
  if (!uRes.ok || uRes.pubId !== id0.pubId || S.isDeviceLocked()) {
    throw new Error("Unlock returned wrong pubId or remained locked");
  }
  const prefsAfter = S.getPrefs();
  if (prefsAfter.following["1234567890ab"]?.name !== "Secret Contact Name") {
    throw new Error("Encrypted contact not restored on unlock");
  }
  // Disabling lock with wrong passphrase must fail
  let disWrongFailed = false;
  try { await S.disableDevicePassphraseLock("nope"); } catch { disWrongFailed = true; }
  if (!disWrongFailed || !S.hasDevicePassphraseLock()) throw new Error("Disable lock must verify passphrase");
  // Disabling lock with right passphrase cleanly removes lock
  await S.disableDevicePassphraseLock("teh-test-pass-2026");
  if (S.hasDevicePassphraseLock() || !store.get("feed_social_identity_v1")?.includes(id0.pubId)) {
    throw new Error("Disable lock failed to restore identity");
  }
  console.log("V204_DEVICE_LOCK_OK:", id0.pubId);
})().catch((e) => { console.error(e); process.exit(1); });
"""
        res = subprocess.run(["node", "-e", js_code], cwd=ROOT, capture_output=True, text=True, check=True)
        self.assertIn("V204_DEVICE_LOCK_OK", res.stdout)


if __name__ == "__main__":
    unittest.main()
