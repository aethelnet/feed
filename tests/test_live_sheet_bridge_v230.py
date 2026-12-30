import base64
import http.client
import json
import subprocess
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

import feed_server


ROOT = Path(__file__).resolve().parent.parent


class TestLiveSheetBridgeV230(unittest.TestCase):
    def test_syntax_and_v230_markers(self):
        for fn in ("sheet.js", "app.js", "sw.js", "i18n.js"):
            r = subprocess.run(["node", "--check", str(ROOT / fn)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, f"{fn}: {r.stderr}")
        sh_src = (ROOT / "sheet.js").read_text(encoding="utf-8")
        self.assertIn("openLiveSheetById", sh_src)
        self.assertIn("pullLiveSheetIfNewer", sh_src)
        self.assertIn("scheduleLiveSheetPush", sh_src)
        self.assertIn("btn-sh-live-fork", sh_src)
        app_src = (ROOT / "app.js").read_text(encoding="utf-8")
        self.assertIn('qsParams.get("live-sheet")', app_src)
        self.assertIn("openLiveSheetById", app_src)
        sw_src = (ROOT / "sw.js").read_text(encoding="utf-8")
        self.assertRegex(sw_src, r'CACHE_NAME = "feed-shell-v2[3-9]\d"')
        self.assertIn('url.pathname.startsWith("/l/")', sw_src)

    def test_live_sheet_crud_auth_and_redirect(self):
        with tempfile.TemporaryDirectory() as td:
            db_path = Path(td) / "social.sqlite"
            store = feed_server.SocialStore(db_path)

            class Handler(feed_server.FeedRequestHandler):
                social_store = store
                public_relay = True

            srv = feed_server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                sheet1 = {"v": 1, "t": "Sonntag Dub", "tpl": "editorial", "tags": ["odyssey"], "b": [
                    {"k": "track", "ti": "Wildfires", "au": "Sault", "u": "https://saultglobal.bandcamp.com/track/wildfires"},
                ]}
                tok1 = base64.urlsafe_b64encode(json.dumps(sheet1).encode()).decode().rstrip("=")
                sec_ok = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4"
                sec_bad = "ffffffffffffffffffffffffffffffff"

                # 1. Create live sheet
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/sheet/live",
                    data=json.dumps({"sheet_id": "deadbeef12", "edit_secret": sec_ok, "token": f"#sheet={tok1}", "title": "Sonntag Dub"}).encode(),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    self.assertEqual(resp.status, 201)
                    d1 = json.loads(resp.read().decode())
                self.assertTrue(d1["ok"])
                self.assertEqual(d1["id"], "deadbeef12")
                self.assertEqual(d1["path"], "/l/deadbeef12")
                t1 = d1["updated_at"]

                # 2. GET / HEAD /l/<id> returns 200 OK SSR HTML with full metadata + seo-bridge.js (preserving #edit=!)
                for meth in ("GET", "HEAD"):
                    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                    conn.request(meth, "/l/deadbeef12")
                    r = conn.getresponse()
                    raw_body = r.read().decode("utf-8", errors="replace")
                    self.assertEqual(r.status, 200)
                    if meth == "GET":
                        self.assertIn("Sonntag Dub", raw_body)
                        self.assertIn("Wildfires", raw_body)
                        self.assertIn("/seo-bridge.js", raw_body)
                    conn.close()

                # 3. Wrong edit_secret is rejected with 403
                req_bad = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/sheet/live",
                    data=json.dumps({"sheet_id": "deadbeef12", "edit_secret": sec_bad, "token": tok1, "title": "Hijack"}).encode(),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(req_bad, timeout=5)
                self.assertEqual(ctx.exception.code, 403)

                # 4. Valid update bumps updated_at monotonically and persists new token
                sheet2 = dict(sheet1, t="Sonntag Dub v2")
                tok2 = base64.urlsafe_b64encode(json.dumps(sheet2).encode()).decode().rstrip("=")
                req_upd = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/sheet/live",
                    data=json.dumps({"sheet_id": "deadbeef12", "edit_secret": sec_ok, "token": tok2, "title": "Sonntag Dub v2"}).encode(),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req_upd, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    d2 = json.loads(resp.read().decode())
                self.assertGreater(d2["updated_at"], t1)

                # 5. GET /api/sheet/live?id=... returns latest token without leaking secret
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/sheet/live?id=deadbeef12", timeout=5) as resp:
                    g = json.loads(resp.read().decode())
                self.assertTrue(g["ok"])
                self.assertEqual(g["token"], tok2)
                self.assertEqual(g["title"], "Sonntag Dub v2")
                self.assertNotIn("edit_secret", g)
                self.assertNotIn("edit_secret_hash", g)
            finally:
                srv.shutdown()
                srv.server_close()


if __name__ == "__main__":
    unittest.main()
