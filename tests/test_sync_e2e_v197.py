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


if __name__ == "__main__":
    unittest.main()
