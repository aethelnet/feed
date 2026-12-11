import http.client
import json
import os
import threading
import unittest
from unittest.mock import patch

import feed_server


class TestAethelnetBridgeCors(unittest.TestCase):
    def test_is_allowed_bridge_origin_rules(self):
        # Allowed origins
        self.assertEqual(
            feed_server.is_allowed_bridge_origin("https://aethelburg.network"),
            "https://aethelburg.network",
        )
        self.assertEqual(
            feed_server.is_allowed_bridge_origin("https://echo.aethelburg.network"),
            "https://echo.aethelburg.network",
        )
        self.assertEqual(
            feed_server.is_allowed_bridge_origin("http://localhost:5173"),
            "http://localhost:5173",
        )
        self.assertEqual(
            feed_server.is_allowed_bridge_origin("http://127.0.0.1:8092"),
            "http://127.0.0.1:8092",
        )
        self.assertEqual(
            feed_server.is_allowed_bridge_origin("http://silverblue.taila41035.ts.net:8092"),
            "http://silverblue.taila41035.ts.net:8092",
        )

        # Rejected origins (security boundary!)
        self.assertEqual(feed_server.is_allowed_bridge_origin(""), "")
        self.assertEqual(feed_server.is_allowed_bridge_origin("null"), "")
        self.assertEqual(feed_server.is_allowed_bridge_origin("https://evil.example"), "")
        self.assertEqual(feed_server.is_allowed_bridge_origin("https://aethelburg.network.evil.example"), "")
        self.assertEqual(feed_server.is_allowed_bridge_origin("http://aethelburg.network"), "")
        self.assertEqual(feed_server.is_allowed_bridge_origin("javascript:alert(1)"), "")

        # Optional env allowlist
        with patch.dict(os.environ, {"FEED_BRIDGE_ORIGINS": "https://custom.observer.example"}):
            self.assertEqual(
                feed_server.is_allowed_bridge_origin("https://custom.observer.example"),
                "https://custom.observer.example",
            )
            self.assertEqual(feed_server.is_allowed_bridge_origin("https://evil.example"), "")

    def test_live_http_bridge_preflight_and_query_allowlist(self):
        class _Handler(feed_server.FeedRequestHandler):
            allow_local_test = True

            def log_message(self, format, *args):
                pass

        server = feed_server.HardenedFeedHTTPServer(("127.0.0.1", 0), _Handler)
        port = server.server_address[1]
        t = threading.Thread(target=server.serve_forever, daemon=True)
        t.start()
        try:
            # 1. Allowed Origin OPTIONS preflight -> 204 with exact origin echo & Vary: Origin
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("OPTIONS", "/api/adapters/query", headers={"Origin": "https://aethelburg.network"})
            r_opt = conn.getresponse()
            r_opt.read()
            self.assertEqual(r_opt.status, 204)
            self.assertEqual(r_opt.getheader("Access-Control-Allow-Origin"), "https://aethelburg.network")
            self.assertEqual(r_opt.getheader("Vary"), "Origin")
            conn.close()

            # 2. Disallowed Origin OPTIONS preflight -> 405
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("OPTIONS", "/api/adapters/query", headers={"Origin": "https://evil.example"})
            r_bad_opt = conn.getresponse()
            r_bad_opt.read()
            self.assertEqual(r_bad_opt.status, 405)
            conn.close()

            # 3. Allowed Origin GET /api/adapters -> 200 with CORS header
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", "/api/adapters", headers={"Origin": "https://aethelburg.network"})
            r_get = conn.getresponse()
            body_get = json.loads(r_get.read().decode("utf-8"))
            self.assertEqual(r_get.status, 200)
            self.assertTrue(body_get.get("ok"))
            self.assertEqual(r_get.getheader("Access-Control-Allow-Origin"), "https://aethelburg.network")
            conn.close()

            # 4. Disallowed Origin POST /api/adapters/query -> 403 Forbidden
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request(
                "POST",
                "/api/adapters/query",
                body=json.dumps({"adapters": ["smallweb"], "query": "test"}),
                headers={"Content-Type": "application/json", "Origin": "https://evil.example"},
            )
            r_bad_post = conn.getresponse()
            r_bad_post.read()
            self.assertEqual(r_bad_post.status, 403)
            self.assertIsNone(r_bad_post.getheader("Access-Control-Allow-Origin"))
            conn.close()

            # 5. Allowed Origin POST /api/adapters/query -> 200 with mocked adapter result
            with patch.object(
                feed_server,
                "query_source_adapters",
                return_value={"cards": [{"id": "c1", "title": "Opal LP", "adapter": "bandcamp"}], "errors": {}},
            ):
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                conn.request(
                    "POST",
                    "/api/adapters/query",
                    body=json.dumps({"adapters": ["bandcamp"], "query": "Batu Opal", "limit": 2}),
                    headers={"Content-Type": "application/json", "Origin": "https://aethelburg.network"},
                )
                r_ok_post = conn.getresponse()
                data_ok = json.loads(r_ok_post.read().decode("utf-8"))
                self.assertEqual(r_ok_post.status, 200)
                self.assertTrue(data_ok.get("ok"))
                self.assertEqual(len(data_ok.get("cards", [])), 1)
                self.assertEqual(r_ok_post.getheader("Access-Control-Allow-Origin"), "https://aethelburg.network")
                conn.close()
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
