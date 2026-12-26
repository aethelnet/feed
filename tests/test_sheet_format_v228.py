import http.client
import json
import os
import subprocess
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path

import feed_server


ROOT = Path(__file__).resolve().parent.parent


class TestSheetFormatV228(unittest.TestCase):
    def test_js_syntax_and_sheet_exports(self):
        for fn in ("sheet.js", "app.js", "sw.js", "i18n.js"):
            r = subprocess.run(["node", "--check", str(ROOT / fn)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, f"{fn}: {r.stderr}")
        sh_src = (ROOT / "sheet.js").read_text(encoding="utf-8")
        self.assertIn("encodeSheetShareHash", sh_src)
        self.assertIn("decodeSheetShareHash", sh_src)
        self.assertIn("importSharedSheet: importSharedSheetPayload", sh_src)
        self.assertIn("makeTrackBlockFromUrl", sh_src)
        self.assertIn('id="btn-sh-share-link"', sh_src)
        self.assertIn('id="btn-sh-add-track"', sh_src)
        self.assertIn('id="btn-sh-play-all"', sh_src)
        self.assertIn("sh-track-card", sh_src)
        self.assertIn("collectSheetPlayableTracks", sh_src)
        app_src = (ROOT / "app.js").read_text(encoding="utf-8")
        self.assertIn('location.hash.startsWith("#sheet=")', app_src)
        self.assertIn("openSharedSheetFromHash", app_src)
        self.assertIn("playSheetTracks:", app_src)
        sw_src = (ROOT / "sw.js").read_text(encoding="utf-8")
        self.assertRegex(sw_src, r'CACHE_NAME = "feed-shell-v2[3-9]\d"')

    def test_short_link_supports_sheet_and_card_recipe(self):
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
                sheet_tok = "#sheet=eyJ2IjoxLCJ0IjoiVGVzdCBCbGF0dCIsImIiOlt7ImsiOiJ0cmFjayIsInRpIjoiV2lsZGZpcmVzIiwidSI6Imh0dHBzOi8vc2F1bHRnbG9iYWwuYmFuZGNhbXAuY29tL3RyYWNrL3dpbGRmaXJlcyJ9XX0"
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/share/short",
                    data=json.dumps({"token": sheet_tok}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    self.assertEqual(resp.status, 201)
                    body = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(body["ok"])
                slug = body["slug"]

                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/share/short?slug={slug}", timeout=5) as resp:
                    info = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(info["ok"])
                self.assertTrue(info["token"].startswith("sheet:"))

                for meth in ("GET", "HEAD"):
                    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                    conn.request(meth, f"/s/{slug}")
                    r = conn.getresponse()
                    self.assertEqual(r.status, 302)
                    self.assertEqual(r.getheader("Location"), f"/{sheet_tok}")
                    conn.close()

                # Existing #card-recipe= short links stay 100% compatible
                rec_tok = "#card-recipe=v2_BackCompatToken_1234567890"
                req2 = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/share/short",
                    data=json.dumps({"token": rec_tok}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req2, timeout=5) as resp2:
                    body2 = json.loads(resp2.read().decode("utf-8"))
                conn2 = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                conn2.request("GET", body2["path"])
                r2 = conn2.getresponse()
                self.assertEqual(r2.status, 302)
                self.assertEqual(r2.getheader("Location"), f"/{rec_tok}")
                conn2.close()
            finally:
                srv.shutdown()
                srv.server_close()


if __name__ == "__main__":
    unittest.main()
