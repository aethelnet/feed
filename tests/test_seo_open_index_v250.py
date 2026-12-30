import base64
import http.client
import json
import sqlite3
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

import feed_server
from seo_engine import SeoIndexStore
from scripts import seo_scout


class TestSeoOpenIndexV250(unittest.TestCase):
    def _start_server(self, db_path: Path):
        store = feed_server.SocialStore(db_path)
        seo = SeoIndexStore(db_path, public_origin="https://feed.aethelburg.network")

        class Handler(feed_server.FeedRequestHandler):
            social_store = store
            seo_store = seo
            public_origin = "https://feed.aethelburg.network"
            public_relay = True
            no_access_log = True

        srv = feed_server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        return srv, port, store, seo

    def _get(self, port: int, path: str, method: str = "GET") -> tuple[int, dict[str, str], str]:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request(method, path)
        resp = conn.getresponse()
        body = resp.read().decode("utf-8", errors="replace")
        hdrs = {k.lower(): v for k, v in resp.getheaders()}
        status = resp.status
        conn.close()
        return status, hdrs, body

    def test_ssr_live_sheet_topics_entries_sitemap_and_blacklist(self):
        with tempfile.TemporaryDirectory() as td:
            db_path = Path(td) / "social.sqlite"
            srv, port, store, seo = self._start_server(db_path)
            try:
                # 1. Seed all 26 core topic hubs + curated anchor entries
                rep = seo_scout.seed_core_hubs(seo, enrich=False)
                self.assertGreaterEqual(rep["topics"], 25)
                self.assertGreaterEqual(rep["anchor_entries"], 10)

                # 2. Publish a public Live Blatt
                sheet = {
                    "v": 1,
                    "t": "Berlin DSP Notes",
                    "tags": ["clap", "linux-audio"],
                    "b": [
                        {"k": "h", "l": 1, "x": "Zero-DRM C++20 Plugins"},
                        {"k": "c", "x": "Lightweight native CLAP plugins running in 250 KB."},
                        {"k": "q", "ti": "Aethel Audio", "au": "Berlin", "u": "https://audio.aethelburg.network", "ex": "Live WASM browser demos."},
                        {"k": "track", "ti": "Dub Loop 01", "au": "Aethel", "u": "https://archive.org/details/example"},
                    ],
                }
                tok = base64.urlsafe_b64encode(json.dumps(sheet).encode()).decode().rstrip("=")
                store.upsert_live_sheet("aabbccdd11", "secret1234567890abcdef", tok, "Berlin DSP Notes")

                # 3. Insert one public post + one PRIVATE/E2EE post directly in SQLite to verify privacy isolation!
                now_ts = int(time.time())
                with sqlite3.connect(str(db_path)) as conn:
                    conn.execute(
                        """INSERT INTO social_posts (id, kind, target_url, author_name, pub_id, pub_key, burner, title, body_text, tags_json, created_at, sig, content_visibility)
                           VALUES (?, 'note', 'https://audio.aethelburg.network', 'Nika', 'pub11111111', 'pk', 0, 'Public Synth Note', 'Testing Karplus string tuning on Linux.', '["dsp"]', ?, 'sig', 'all')""",
                        ("pubpost001", now_ts),
                    )
                    conn.execute(
                        """INSERT INTO social_posts (id, kind, target_url, author_name, pub_id, pub_key, burner, title, body_text, tags_json, created_at, sig, content_visibility)
                           VALUES (?, 'note', '', 'Nika', 'pub11111111', 'pk', 0, 'Secret E2EE', 'FEED_E2EE_V1:ciphertext123', '[]', ?, 'sig', 'all')""",
                        ("secpost002", now_ts),
                    )
                    conn.execute(
                        """INSERT INTO social_posts (id, kind, target_url, author_name, pub_id, pub_key, burner, title, body_text, tags_json, created_at, sig, content_visibility)
                           VALUES (?, 'note', '', 'Nika', 'pub11111111', 'pk', 0, 'Circle Only', 'Friends only private text', '[]', ?, 'sig', 'circle')""",
                        ("cirpost003", now_ts),
                    )

                # 4. /l/<id> returns 200 OK rich SSR HTML with canonical, JSON-LD, OG tags & #edit bridge JS!
                st, hdrs, body = self._get(port, "/l/aabbccdd11")
                self.assertEqual(st, 200)
                self.assertIn("Berlin DSP Notes", body)
                self.assertIn("Zero-DRM C++20 Plugins", body)
                self.assertIn('rel="canonical" href="https://feed.aethelburg.network/l/aabbccdd11"', body)
                self.assertIn('application/ld+json', body)
                self.assertIn('/seo-bridge.js', body)
                self.assertIn("content-security-policy", hdrs)

                # HEAD /l/<id> also returns 200 OK with empty body
                st_h, _, body_h = self._get(port, "/l/aabbccdd11", method="HEAD")
                self.assertEqual(st_h, 200)
                self.assertEqual(body_h, "")

                # 5. Public post /p/pubpost001 -> 200 OK; E2EE & circle-only -> strictly 404 + noindex!
                st_p, _, body_p = self._get(port, "/p/pubpost001")
                self.assertEqual(st_p, 200)
                self.assertIn("Public Synth Note", body_p)
                for priv in ("/p/secpost002", "/p/cirpost003"):
                    st_x, hdrs_x, body_x = self._get(port, priv)
                    self.assertEqual(st_x, 404)
                    self.assertIn("noindex", hdrs_x.get("x-robots-tag", ""))
                    self.assertNotIn("ciphertext123", body_x)
                    self.assertNotIn("Friends only", body_x)

                # 6. /explore, /t/<slug>, /e/<slug>, /robots.txt, /sitemap.xml, /feed.xml, IndexNow key
                st_ex, _, body_ex = self._get(port, "/explore")
                self.assertEqual(st_ex, 200)
                self.assertIn("/l/aabbccdd11", body_ex)
                self.assertIn("/t/free-clap-plugins-linux", body_ex)

                st_t, _, body_t = self._get(port, "/t/free-clap-plugins-linux")
                self.assertEqual(st_t, 200)
                self.assertIn("FAQPage", body_t)
                self.assertIn("/e/aethel-audio-suite-zero-drm-plugins", body_t)

                st_e, _, body_e = self._get(port, "/e/aethel-audio-suite-zero-drm-plugins")
                self.assertEqual(st_e, 200)
                self.assertIn("SoftwareApplication", body_e)

                st_rb, _, body_rb = self._get(port, "/robots.txt")
                self.assertEqual(st_rb, 200)
                self.assertIn("Sitemap: https://feed.aethelburg.network/sitemap.xml", body_rb)
                self.assertIn("Disallow: /?", body_rb)

                st_sm, _, body_sm = self._get(port, "/sitemap.xml")
                self.assertEqual(st_sm, 200)
                self.assertIn("https://feed.aethelburg.network/l/aabbccdd11", body_sm)
                self.assertIn("https://feed.aethelburg.network/t/free-clap-plugins-linux", body_sm)
                self.assertIn("https://feed.aethelburg.network/e/aethel-audio-suite-zero-drm-plugins", body_sm)
                self.assertIn("https://feed.aethelburg.network/p/pubpost001", body_sm)
                self.assertNotIn("secpost002", body_sm)
                self.assertNotIn("cirpost003", body_sm)

                st_af, _, body_af = self._get(port, "/feed.xml")
                self.assertEqual(st_af, 200)
                self.assertIn("<feed xmlns=\"http://www.w3.org/2005/Atom\">", body_af)

                inow_key = seo.get_indexnow_key()
                st_ik, _, body_ik = self._get(port, f"/{inow_key}.txt")
                self.assertEqual(st_ik, 200)
                self.assertEqual(body_ik, inow_key)

                # 7. Editorial Blacklist: block a domain, a keyword & a topic -> vanished from sitemap/explore & noindex!
                seo.add_blacklist("topic", "archive-fashion-brutalism-editorial", "editorial policy")
                seo.add_blacklist("domain", "evil-slop.example", "spam domain")
                seo.add_blacklist("keyword", "Karplus", "test keyword block")
                seo.upsert_entry({
                    "slug": "spam-entry-test",
                    "title": "Blocked Domain Entry",
                    "summary": "From evil-slop.example",
                    "source_url": "https://sub.evil-slop.example/article",
                    "topic_slugs": ["free-clap-plugins-linux"],
                })

                # Topic blocked -> 404 + noindex + Disallow in robots.txt + omitted from sitemap!
                st_bt, hdrs_bt, _ = self._get(port, "/t/archive-fashion-brutalism-editorial")
                self.assertEqual(st_bt, 404)
                self.assertIn("noindex", hdrs_bt.get("x-robots-tag", ""))

                # Domain-blocked entry -> 404 + noindex + omitted from topic page & sitemap!
                st_be, hdrs_be, _ = self._get(port, "/e/spam-entry-test")
                self.assertEqual(st_be, 404)
                self.assertIn("noindex", hdrs_be.get("x-robots-tag", ""))

                # Keyword-blocked post (/p/pubpost001 mentions "Karplus") -> X-Robots-Tag: noindex & omitted from sitemap!
                st_bp, hdrs_bp, body_bp = self._get(port, "/p/pubpost001")
                self.assertEqual(st_bp, 200)
                self.assertIn("noindex", hdrs_bp.get("x-robots-tag", ""))
                self.assertIn('content="noindex, nofollow, noarchive"', body_bp)

                _, _, body_sm2 = self._get(port, "/sitemap.xml")
                self.assertNotIn("archive-fashion-brutalism-editorial", body_sm2)
                self.assertNotIn("spam-entry-test", body_sm2)
                self.assertNotIn("pubpost001", body_sm2)

                _, _, body_rb2 = self._get(port, "/robots.txt")
                self.assertIn("Disallow: /t/archive-fashion-brutalism-editorial", body_rb2)

                # 8. Society/Feminism dossier + privacy-first anonymous hit stats verified!
                st_f, _, body_f = self._get(port, "/t/feminismus-grundlagen-primaertexte-archiv")
                self.assertEqual(st_f, 200)
                self.assertIn("Care-Ökonomie", body_f)
                stats = seo.get_stats(days=30, limit=20)
                self.assertGreaterEqual(stats["human_hits"], 5)
                self.assertGreaterEqual(stats["counts"]["topics"], 29)
            finally:
                srv.shutdown()
                srv.server_close()


if __name__ == "__main__":
    unittest.main()
