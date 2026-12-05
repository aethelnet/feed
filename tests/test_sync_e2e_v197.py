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


if __name__ == "__main__":
    unittest.main()
