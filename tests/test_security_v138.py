#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Niklas Herlyn
"""Security regression suite for v138 Pre-Launch Hardening Pass."""
from __future__ import annotations

import http.client
import json
import sqlite3
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path

import feed_server as fs


class SecurityV138Tests(unittest.TestCase):
    def _start_server(self, *, public_relay: bool = False, trust_proxy: bool = False, allow_local_test: bool = False):
        tmp = tempfile.TemporaryDirectory()
        store = fs.SocialStore(Path(tmp.name) / "social.sqlite3")
        handler_cls = type(
            "SecTestHandler",
            (fs.FeedRequestHandler,),
            {
                "allow_local_test": allow_local_test,
                "trust_proxy": trust_proxy,
                "public_relay": public_relay,
                "no_access_log": True,
                "social_store": store,
            },
        )
        srv = fs.HardenedFeedHTTPServer(("127.0.0.1", 0), handler_cls)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()

        def cleanup():
            srv.shutdown()
            srv.server_close()
            tmp.cleanup()

        self.addCleanup(cleanup)
        return port, store

    def test_ssrf_blocks_metadata_cgnat_ipv6_mapped_and_creds(self):
        bad_urls = [
            "http://169.254.169.254/latest/meta-data/",
            "http://127.0.0.1:8092/api/health",
            "http://[::1]:8092/",
            "http://[::ffff:127.0.0.1]/",
            "http://[::ffff:169.254.169.254]/latest/meta-data/",
            "http://100.64.0.1/internal",
            "http://10.0.0.5/",
            "http://192.168.1.1/",
            "http://0.0.0.0/",
            "http://[::]/",
            "http://localhost/admin",
            "http://metadata.google.internal/computeMetadata/v1/",
            "http://printer.local/",
            "http://db.internal/",
            "http://user:secret@example.com/",
            "http://example.com/\r\nX-Injected: 1",
            "file:///etc/passwd",
            "gopher://127.0.0.1:6379/_INFO",
        ]
        for u in bad_urls:
            with self.subTest(url=u):
                with self.assertRaises(ValueError):
                    fs.validate_public_http_url(u, allow_local_test=False)

    def test_redirect_ssrf_blocked_before_connecting(self):
        redir = fs._SafePublicRedirectHandler(allow_local_test=False, max_redirects=5)
        orig_req = urllib.request.Request(
            "https://public-origin.example/start",
            headers={"Authorization": "Bearer secret", "Cookie": "a=b"},
        )
        for evil_loc in (
            "http://127.0.0.1:8092/api/local-media/config",
            "http://169.254.169.254/latest/meta-data/",
            "http://[::ffff:127.0.0.1]/",
            "file:///etc/passwd",
            "http://100.64.0.42/",
        ):
            with self.subTest(location=evil_loc):
                with self.assertRaises(ValueError):
                    redir.redirect_request(orig_req, None, 302, "Found", {}, evil_loc)

        # Redirect loop cap (max 5 hops)
        loop_req = urllib.request.Request("https://example.com/a")
        loop_req._feed_redirect_hops = 5
        with self.assertRaises(ValueError):
            redir.redirect_request(loop_req, None, 302, "Found", {}, "https://example.com/b")

        # Cross-origin redirect strips Authorization & Cookie headers
        test_redir = fs._SafePublicRedirectHandler(allow_local_test=True, max_redirects=5)
        hop_req = test_redir.redirect_request(orig_req, None, 302, "Found", {}, "https://other-host.example/next")
        self.assertIsNotNone(hop_req)
        self.assertFalse(hop_req.has_header("Authorization"))
        self.assertFalse(hop_req.has_header("Cookie"))

    def test_cross_site_proxy_hotlink_blocked(self):
        port, _ = self._start_server()
        for path in (
            "/api/proxy/image?url=https://example.com/a.jpg",
            "/api/proxy/audio?url=https://example.com/a.mp3",
            "/api/video/subtitles?url=https://example.com/a.vtt",
        ):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", path, headers={"Sec-Fetch-Site": "cross-site"})
            resp = conn.getresponse()
            resp.read()
            conn.close()
            self.assertEqual(resp.status, 403, f"Expected 403 for cross-site {path}, got {resp.status}")

        # Cross-origin Referer hotlink also blocked
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("GET", "/api/proxy/image?url=https://example.com/a.jpg", headers={"Referer": "https://evil.example/embed"})
        resp = conn.getresponse()
        resp.read()
        conn.close()
        self.assertEqual(resp.status, 403)

        # HEAD /api/proxy/audio enforces same-site + returns media headers with empty body
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("HEAD", "/api/proxy/audio?url=https://example.com/a.mp3", headers={"Sec-Fetch-Site": "cross-site"})
        resp = conn.getresponse()
        resp.read()
        conn.close()
        self.assertEqual(resp.status, 403)

        class _FakeAudioResp:
            status = 200
            headers = {"Content-Type": "audio/mpeg", "Content-Length": "4096"}
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def read(self, n=-1): return b""

        from unittest.mock import patch

        with patch.object(fs, "validate_public_http_url", side_effect=lambda u, **kw: u), \
             patch.object(fs, "safe_urlopen", return_value=_FakeAudioResp()):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("HEAD", "/api/proxy/audio?url=https://example.com/a.mp3")
            resp = conn.getresponse()
            body = resp.read()
            conn.close()
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.getheader("Content-Type"), "audio/mpeg")
            self.assertEqual(resp.getheader("Accept-Ranges"), "bytes")
            self.assertEqual(body, b"")

    def test_public_relay_hard_disables_local_media_even_on_loopback(self):
        port, _ = self._start_server(public_relay=True)

        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("GET", "/api/health")
        resp = conn.getresponse()
        health = json.loads(resp.read().decode("utf-8"))
        conn.close()
        self.assertEqual(resp.status, 200)
        self.assertEqual(health.get("mode"), "public-relay")

        for method, path, body in (
            ("GET", "/api/local-media/config", None),
            ("GET", "/api/local-media/stream?id=test123", None),
            ("POST", "/api/local-media/config", json.dumps({"dirs": ["/tmp"]})),
        ):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            hdrs = {"Content-Type": "application/json"} if body else {}
            conn.request(method, path, body=body, headers=hdrs)
            resp = conn.getresponse()
            resp.read()
            conn.close()
            self.assertEqual(resp.status, 403, f"Expected 403 in public-relay mode for {method} {path}")

    def test_strict_csp_security_headers_and_static_allowlist(self):
        port, _ = self._start_server()
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("GET", "/")
        resp = conn.getresponse()
        resp.read()
        conn.close()
        self.assertEqual(resp.status, 200)
        csp = resp.getheader("Content-Security-Policy") or ""
        self.assertIn("script-src 'self'", csp)
        self.assertIn("object-src 'none'", csp)
        self.assertIn("base-uri 'self'", csp)
        self.assertIn("frame-ancestors 'self'", csp)
        # Ensure script-src directive has ZERO 'unsafe-inline' and ZERO 'unsafe-eval'
        script_part = [p.strip() for p in csp.split(";") if p.strip().startswith("script-src")][0]
        self.assertNotIn("unsafe-inline", script_part)
        self.assertNotIn("unsafe-eval", script_part)
        self.assertEqual(resp.getheader("X-Content-Type-Options"), "nosniff")
        self.assertEqual(resp.getheader("X-Frame-Options"), "SAMEORIGIN")
        self.assertIn("camera=()", resp.getheader("Permissions-Policy") or "")
        self.assertEqual(resp.getheader("Cross-Origin-Opener-Policy"), "same-origin-allow-popups")

        # Static path traversal / sensitive files must 404 on BOTH GET and HEAD
        for method in ("GET", "HEAD"):
            for forbidden_path in ("/.git/HEAD", "/.feed_social.sqlite3", "/feed_server.py", "/../etc/passwd", "/tests/test_feed_server.py"):
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                conn.request(method, forbidden_path)
                r = conn.getresponse()
                r.read()
                conn.close()
                self.assertEqual(r.status, 404, f"Sensitive path should be 404 on {method}: {forbidden_path}")

        # HEAD / must also return strict CSP & masked Server header (no Python version leak)
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("HEAD", "/")
        hr = conn.getresponse()
        hr.read()
        conn.close()
        self.assertEqual(hr.status, 200)
        self.assertIn("script-src 'self'", hr.getheader("Content-Security-Policy") or "")
        self.assertEqual(hr.getheader("Server"), "Feed")

    def test_oversized_json_returns_413(self):
        port, _ = self._start_server()
        big_body = json.dumps({"pad": "x" * 140_000}).encode("utf-8")
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("POST", "/api/social/post", body=big_body, headers={"Content-Type": "application/json"})
        resp = conn.getresponse()
        resp.read()
        conn.close()
        self.assertEqual(resp.status, 413)

    def test_cowatch_blocks_unsafe_urls_and_caps_peers(self):
        cw = fs.CoWatchStore()
        room = cw.create_room({
            "peer": "Host",
            "mediaUrl": "javascript:alert(1)",
            "embedUrl": "data:text/html,<script>alert(1)</script>",
            "posterUrl": "/api/local-media/stream?id=secret",
        })
        self.assertEqual(room["mediaUrl"], "")
        self.assertEqual(room["embedUrl"], "")
        self.assertEqual(room["posterUrl"], "")

        # Syncing unsafe URLs is also blocked; valid https URL is accepted
        snap2 = cw.sync_room(room["roomId"], {
            "peer": "Guest",
            "mediaUrl": "https://archive.org/download/demo/demo.mp4",
            "embedUrl": "javascript:evil()",
        })
        self.assertEqual(snap2["mediaUrl"], "https://archive.org/download/demo/demo.mp4")
        self.assertEqual(snap2["embedUrl"], "")

        # Peer cap prevents unbounded memory growth in one room
        for i in range(90):
            cw.get_room(room["roomId"], peer=f"p{i}")
        self.assertLessEqual(len(cw._rooms[room["roomId"]]["peers"]), 64)

    def test_social_admin_moderation_and_atom_host_sanitization(self):
        port, store = self._start_server()
        # Seed two rows directly into SQLite to verify admin purge precision
        with sqlite3.connect(store.db_path) as conn:
            conn.execute(
                """INSERT INTO social_posts
                (id, kind, target_url, author_name, pub_id, pub_key, burner, title, body_text, body_html,
                 tags_json, created_at, sig, sig_version, name_salt, name_hash, name_visibility, content_visibility,
                 media_visibility, body_html_text, html_full_hash, html_text_hash)
                VALUES ('postbad1','post','','Troll','aaaa1111bbbb2222','pk1',0,'Spam','Spam','','[]',1700000000,'s1',3,'','','all','all','all','','',''),
                       ('postbad2','post','','Troll','aaaa1111bbbb2222','pk1',0,'Spam2','Spam2','','[]',1700000001,'s2',3,'','','all','all','all','','',''),
                       ('postgood','post','','Alice','cccc3333dddd4444','pk2',0,'Good','Good','','[]',1700000002,'s3',3,'','','all','all','all','','','')"""
            )
            conn.commit()
        self.assertEqual(store.admin_delete_post("postbad1"), 1)
        res = store.admin_purge_pub("aaaa1111bbbb2222")
        self.assertEqual(res["posts"], 1)
        with sqlite3.connect(store.db_path) as conn:
            remaining = [r[0] for r in conn.execute("SELECT id FROM social_posts").fetchall()]
        self.assertEqual(remaining, ["postgood"])

        # Host header injection into Atom feed must be rejected/sanitized
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("GET", "/api/social/atom/cccc3333dddd4444.xml", headers={"Host": 'evil.com/x"><script>alert(1)</script>'})
        resp = conn.getresponse()
        xml_txt = resp.read().decode("utf-8")
        conn.close()
        self.assertEqual(resp.status, 200)
        self.assertNotIn("<script>", xml_txt)
        self.assertNotIn("evil.com", xml_txt)
        self.assertIn("http://127.0.0.1:8092/api/social/atom/cccc3333dddd4444.xml", xml_txt)

    def test_v172_social_html_audio_allowlist_and_autoplay_block(self):
        # Safe HTTPS audio with preload=none and safe https play-button attrs pass
        fs.validate_safe_social_html(
            '<div class="sh-clip-audio">'
            '<button type="button" class="sh-clip-play-btn" data-sh-play-audio="k1" '
            'data-sh-audio-url="https://archive.org/download/demo/track.mp3">Play</button>'
            '<audio controls preload="none" src="https://archive.org/download/demo/track.mp3"></audio>'
            '</div>'
        )
        # Autoplay, HTTP audio, javascript audio, and iframe must ALL be rejected
        for bad in (
            '<audio controls autoplay src="https://archive.org/download/demo/track.mp3"></audio>',
            '<audio controls src="http://insecure.example/track.mp3"></audio>',
            '<audio controls src="javascript:alert(1)"></audio>',
            '<button data-sh-audio-url="javascript:alert(1)">x</button>',
            '<iframe src="https://www.youtube-nocookie.com/embed/abc"></iframe>',
        ):
            with self.assertRaises(ValueError):
                fs.validate_safe_social_html(bad)

    def test_v174_vault_delete_requires_signed_auth_and_isolates_owner(self):
        import base64, hashlib, time

        port, store = self._start_server()

        def b64u(raw: bytes) -> str:
            return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

        def make_kp(priv: int):
            pt = fs._p256_mul(priv, (fs.P256_GX, fs.P256_GY))
            assert pt is not None
            pub = b64u(b"\x04" + pt[0].to_bytes(32, "big") + pt[1].to_bytes(32, "big"))
            return priv, pub, fs.p256_pub_id(pub)

        def sign_p256(priv: int, msg: bytes, nonce: int) -> str:
            z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
            pt = fs._p256_mul(nonce, (fs.P256_GX, fs.P256_GY))
            assert pt is not None
            r = pt[0] % fs.P256_N
            s = (pow(nonce, -1, fs.P256_N) * (z + r * priv)) % fs.P256_N
            return b64u(r.to_bytes(32, "big") + s.to_bytes(32, "big"))

        alice = make_kp(0xA11CE174000100020003000400050006)
        bob = make_kp(0xB0B00174000100020003000400050006)
        now = int(time.time())
        win_ts = (now // 300) * 300

        def upload_vault(kp, ct, nonce):
            ct_hash = hashlib.sha256(ct.encode("utf-8")).hexdigest()
            msg = fs.build_social_vault_payload(rev=1, ciphertext_hash=ct_hash, updated_at=now, pub_key=kp[1])
            sig = sign_p256(kp[0], msg, nonce)
            store.upsert_vault({"rev": 1, "ciphertext": ct, "updatedAt": now, "pubKey": kp[1], "sig": sig})

        upload_vault(alice, "FEED_VAULT_V1:ivA:ctA", 0x7101)
        upload_vault(bob, "FEED_VAULT_V1:ivB:ctB", 0x7102)
        self.assertIsNotNone(store.get_vault(alice[2]))
        self.assertIsNotNone(store.get_vault(bob[2]))

        # 1. Unauthenticated DELETE -> 401
        c1 = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c1.request("DELETE", "/api/social/vault")
        r1 = c1.getresponse()
        r1.read()
        c1.close()
        self.assertEqual(r1.status, 401)

        # 2. Valid read-only X-Feed-Auth header MUST NOT work for DELETE (zero cross-endpoint replay!) -> 401
        auth_msg = "\n".join(["feed-social-auth-v1", str(win_ts), alice[1]]).encode("utf-8")
        alice_read_hdr = f"v1.{win_ts}.{alice[1]}.{sign_p256(alice[0], auth_msg, 0x7103)}"
        c2 = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c2.request("DELETE", "/api/social/vault", headers={"X-Feed-Auth": alice_read_hdr, "X-Feed-Vault-Delete": alice_read_hdr})
        r2 = c2.getresponse()
        r2.read()
        c2.close()
        self.assertEqual(r2.status, 401)

        # 2b. Expired (>120s) X-Feed-Vault-Delete -> 401
        old_ts = now - 300
        old_del_msg = fs.build_social_vault_delete_payload(ts=old_ts, pub_key=alice[1])
        old_del_hdr = f"v1.{old_ts}.{alice[1]}.{sign_p256(alice[0], old_del_msg, 0x7104)}"
        c2b = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c2b.request("DELETE", "/api/social/vault", headers={"X-Feed-Vault-Delete": old_del_hdr})
        r2b = c2b.getresponse()
        r2b.read()
        c2b.close()
        self.assertEqual(r2b.status, 401)

        # 3. Valid domain-separated X-Feed-Vault-Delete -> 200, deletes Alice's vault ONLY, leaves Bob untouched!
        del_msg = fs.build_social_vault_delete_payload(ts=now, pub_key=alice[1])
        alice_del_hdr = f"v1.{now}.{alice[1]}.{sign_p256(alice[0], del_msg, 0x7105)}"
        c3 = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c3.request("DELETE", "/api/social/vault", headers={"X-Feed-Vault-Delete": alice_del_hdr})
        r3 = c3.getresponse()
        body3 = json.loads(r3.read().decode("utf-8"))
        c3.close()
        self.assertEqual(r3.status, 200)
        self.assertTrue(body3["ok"])
        self.assertEqual(body3["deleted"], 1)
        self.assertIsNone(store.get_vault(alice[2]))
        self.assertEqual(store.get_vault(bob[2])["ciphertext"], "FEED_VAULT_V1:ivB:ctB")

    def test_v178_shared_room_auth_isolation_and_none_visibility(self):
        """v178: /api/social/room enforces token + owner-only X-Feed-Room-Delete + 409/410; 'none' masks name & media for non-authors."""
        import base64, hashlib, time

        port, store = self._start_server()

        def b64u(raw: bytes) -> str:
            return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

        def make_kp(priv: int):
            pt = fs._p256_mul(priv, (fs.P256_GX, fs.P256_GY))
            assert pt is not None
            pub = b64u(b"\x04" + pt[0].to_bytes(32, "big") + pt[1].to_bytes(32, "big"))
            return priv, pub, fs.p256_pub_id(pub)

        def sign_p256(priv: int, msg: bytes, nonce: int) -> str:
            z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
            pt = fs._p256_mul(nonce, (fs.P256_GX, fs.P256_GY))
            assert pt is not None
            r = pt[0] % fs.P256_N
            s = (pow(nonce, -1, fs.P256_N) * (z + r * priv)) % fs.P256_N
            return b64u(r.to_bytes(32, "big") + s.to_bytes(32, "big"))

        alice = make_kp(0xA11CE178000100020003000400050006)
        bob = make_kp(0xB0B00178000100020003000400050006)
        now = int(time.time())
        room_id = "0123456789abcdef0123456789abcdef"
        good_tok = hashlib.sha256(b"room-secret-good").hexdigest()
        bad_tok = hashlib.sha256(b"room-secret-bad").hexdigest()

        def post_room(kp, rev, ct, tok, nonce, write_policy=None):
            ct_hash = hashlib.sha256(ct.encode("utf-8")).hexdigest()
            msg = fs.build_social_room_payload(room_id=room_id, rev=rev, ciphertext_hash=ct_hash, updated_at=now, pub_key=kp[1])
            sig = sign_p256(kp[0], msg, nonce)
            payload_obj = {"roomId": room_id, "roomToken": tok, "rev": rev, "ciphertext": ct, "updatedAt": now, "pubKey": kp[1], "sig": sig}
            if write_policy:
                payload_obj["writePolicy"] = write_policy
            body = json.dumps(payload_obj).encode("utf-8")
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("POST", "/api/social/room", body=body, headers={"Content-Type": "application/json"})
            resp = conn.getresponse()
            data = json.loads(resp.read().decode("utf-8"))
            conn.close()
            return resp.status, data

        # 1. Alice creates room rev=1 -> 201
        st1, d1 = post_room(alice, 1, "FEED_ROOM_V1:iv1.ct1", good_tok, 0x8101)
        self.assertEqual(st1, 201)
        self.assertEqual(d1["room"]["ownerPubId"], alice[2])

        # 2. GET with wrong room token -> 403; GET with valid token -> 200
        c_bad = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c_bad.request("GET", f"/api/social/room?id={room_id}", headers={"X-Feed-Room-Token": bad_tok})
        r_bad = c_bad.getresponse(); r_bad.read(); c_bad.close()
        self.assertEqual(r_bad.status, 403)

        c_ok = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c_ok.request("GET", f"/api/social/room?id={room_id}", headers={"X-Feed-Room-Token": good_tok})
        r_ok = c_ok.getresponse(); d_ok = json.loads(r_ok.read().decode("utf-8")); c_ok.close()
        self.assertEqual(r_ok.status, 200)
        self.assertEqual(d_ok["room"]["ciphertext"], "FEED_ROOM_V1:iv1.ct1")

        # 3. Bob with wrong token cannot write -> 403; Bob with right token updates rev=2 -> 201; stale rev=2 -> 409 Conflict
        st_b_bad, _ = post_room(bob, 2, "FEED_ROOM_V1:iv2.ct2", bad_tok, 0x8102)
        self.assertEqual(st_b_bad, 403)
        st_b_ok, d_b_ok = post_room(bob, 2, "FEED_ROOM_V1:iv2.ct2", good_tok, 0x8103)
        self.assertEqual(st_b_ok, 201)
        self.assertEqual(d_b_ok["room"]["ownerPubId"], alice[2])
        st_conf, d_conf = post_room(alice, 2, "FEED_ROOM_V1:ivX.ctX", good_tok, 0x8104)
        self.assertEqual(st_conf, 409)
        self.assertTrue(d_conf.get("conflict"))

        # 4. Non-owner Bob CANNOT delete/revoke Alice's room even with valid X-Feed-Room-Delete -> 403
        bob_del_msg = fs.build_social_room_delete_payload(ts=now, room_id=room_id, pub_key=bob[1])
        bob_del_hdr = f"v1.{now}.{bob[1]}.{sign_p256(bob[0], bob_del_msg, 0x8105)}"
        c_bdel = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c_bdel.request("DELETE", f"/api/social/room?id={room_id}", headers={"X-Feed-Room-Delete": bob_del_hdr})
        r_bdel = c_bdel.getresponse(); r_bdel.read(); c_bdel.close()
        self.assertEqual(r_bdel.status, 403)

        # 5. Plain X-Feed-Vault-Delete MUST NOT replay onto DELETE /api/social/room -> 401
        vdel_msg = fs.build_social_vault_delete_payload(ts=now, pub_key=alice[1])
        vdel_hdr = f"v1.{now}.{alice[1]}.{sign_p256(alice[0], vdel_msg, 0x8106)}"
        c_rep = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c_rep.request("DELETE", f"/api/social/room?id={room_id}", headers={"X-Feed-Room-Delete": vdel_hdr})
        r_rep = c_rep.getresponse(); r_rep.read(); c_rep.close()
        self.assertEqual(r_rep.status, 401)

        # 5b. Lightweight sinceRev polling returns tiny unchanged JSON without ciphertext when rev <= sinceRev
        c_same = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c_same.request("GET", f"/api/social/room?id={room_id}&sinceRev=2", headers={"X-Feed-Room-Token": good_tok})
        r_same = c_same.getresponse(); d_same = json.loads(r_same.read().decode("utf-8")); c_same.close()
        self.assertEqual(r_same.status, 200)
        self.assertTrue(d_same.get("unchanged"))
        self.assertEqual(d_same.get("rev"), 2)
        self.assertEqual(d_same.get("writePolicy"), "anyone")
        self.assertNotIn("room", d_same)

        # 5c. v181: Owner Alice switches room to writePolicy='owner' (Nur lesen) -> Bob blocked with 403 readOnly=True even if trying to override!
        st_ro, d_ro = post_room(alice, 3, "FEED_ROOM_V1:iv3.ct3", good_tok, 0x8109, write_policy="owner")
        self.assertEqual(st_ro, 201)
        self.assertEqual(d_ro["room"]["writePolicy"], "owner")
        st_b_ro, d_b_ro = post_room(bob, 4, "FEED_ROOM_V1:iv4.ct4", good_tok, 0x810A, write_policy="anyone")
        self.assertEqual(st_b_ro, 403)
        self.assertTrue(d_b_ro.get("readOnly"))
        # Owner switches back to 'anyone' -> Bob can write again!
        st_open, d_open = post_room(alice, 4, "FEED_ROOM_V1:iv4b.ct4b", good_tok, 0x810B, write_policy="anyone")
        self.assertEqual(st_open, 201)
        self.assertEqual(d_open["room"]["writePolicy"], "anyone")
        st_b_ok2, _ = post_room(bob, 5, "FEED_ROOM_V1:iv5.ct5", good_tok, 0x810C)
        self.assertEqual(st_b_ok2, 201)

        # 6. Owner Alice deletes room with valid X-Feed-Room-Delete -> 200; subsequent GET -> 404 revoked; stale rev>1 POST -> 410 Gone
        adel_msg = fs.build_social_room_delete_payload(ts=now, room_id=room_id, pub_key=alice[1])
        adel_hdr = f"v1.{now}.{alice[1]}.{sign_p256(alice[0], adel_msg, 0x8107)}"
        c_adel = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c_adel.request("DELETE", f"/api/social/room?id={room_id}", headers={"X-Feed-Room-Delete": adel_hdr})
        r_adel = c_adel.getresponse(); d_adel = json.loads(r_adel.read().decode("utf-8")); c_adel.close()
        self.assertEqual(r_adel.status, 200)
        self.assertEqual(d_adel["deleted"], 1)

        c_gone = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c_gone.request("GET", f"/api/social/room?id={room_id}", headers={"X-Feed-Room-Token": good_tok})
        r_gone = c_gone.getresponse(); d_gone = json.loads(r_gone.read().decode("utf-8")); c_gone.close()
        self.assertEqual(r_gone.status, 404)
        self.assertTrue(d_gone.get("revoked"))

        st_410, d_410 = post_room(bob, 3, "FEED_ROOM_V1:iv3.ct3", good_tok, 0x8108)
        self.assertEqual(st_410, 410)
        self.assertTrue(d_410.get("revoked"))

        # 7. Visibility 'none' (Aus) masks name & media for non-authors (even mutual friends!) while author still sees them
        self.assertEqual(fs.normalize_social_vis("none"), "none")
        salt = "salt12345678"
        name_hash = fs.compute_social_name_hash("AliceReal", salt)
        full_html = '<p>Hello</p><img src="data:image/png;base64,iVBORw0KGgo=" alt="x">'
        text_html = "<p>Hello</p>"
        h_full = fs.compute_social_html_hash(full_html)
        h_text = fs.compute_social_html_hash(text_html)
        pmsg = fs.build_social_sign_payload_v3(
            kind="sheet", target_url="", name_hash=name_hash, name_visibility="none", content_visibility="all",
            media_visibility="none", burner=False, title="Anon Photoless", body_text="Hello",
            html_full_hash=h_full, html_text_hash=h_text, created_at=now, pub_key=alice[1],
        )
        psig = sign_p256(alice[0], pmsg, 0x8109)
        store.create_post({
            "kind": "sheet", "targetUrl": "", "authorName": "AliceReal", "nameSalt": salt, "nameHash": name_hash,
            "nameVisibility": "none", "contentVisibility": "all", "mediaVisibility": "none", "burner": False,
            "title": "Anon Photoless", "bodyText": "Hello", "bodyHtml": full_html, "bodyHtmlText": text_html,
            "htmlFullHash": h_full, "htmlTextHash": h_text, "createdAt": now, "pubKey": alice[1], "sig": psig, "sigVersion": 3,
        })
        feed_for_bob = store.list_feed(viewer_pub_id=bob[2])
        self.assertEqual(len(feed_for_bob), 1)
        self.assertTrue(feed_for_bob[0].get("nameMasked"))
        self.assertEqual(feed_for_bob[0].get("authorName"), "")
        self.assertTrue(feed_for_bob[0].get("mediaMasked"))
        self.assertNotIn("<img", feed_for_bob[0].get("bodyHtml", ""))
        feed_for_alice = store.list_feed(viewer_pub_id=alice[2])
        self.assertFalse(feed_for_alice[0].get("nameMasked"))
        self.assertEqual(feed_for_alice[0].get("authorName"), "AliceReal")
        self.assertIn("<img", feed_for_alice[0].get("bodyHtml", ""))


if __name__ == "__main__":
    unittest.main()
