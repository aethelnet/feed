# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Niklas Herlyn
import base64
import hashlib
import json
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from feed_server import (
    ADAPTER_CATALOG,
    P256_GX,
    P256_GY,
    P256_N,
    SAFE_IMAGE_MIMES,
    SocialStore,
    TokenBucketLimiter,
    _p256_mul,
    build_social_auth_payload,
    build_social_delete_payload,
    build_social_profile_payload,
    build_social_sign_payload,
    build_social_sign_payload_v2,
    build_social_sign_payload_v3,
    build_social_vouch_payload,
    clean_source_title,
    compute_social_html_hash,
    compute_social_name_hash,
    distill_html_to_card,
    extract_content_tags,
    is_same_origin_request,
    p256_pub_id,
    parse_rss_or_atom,
    query_source_adapters,
    refresh_adapter_audio_url,
    resolve_allowed_static_path,
    sanitize_card_back,
    sanitize_space_layout,
    validate_public_http_url,
    validate_safe_social_html,
    verify_p256_signature,
    verify_viewer_auth_header,
)


SAMPLE_HTML = """<!DOCTYPE html>
<html>
<head>
  <title>Ignored Fallback Title</title>
  <meta property="og:title" content="Warum das offene Web wieder menschlich wird" />
  <meta property="og:image" content="https://example.org/img/open-web-cover.jpg" />
  <meta name="author" content="Nadia" />
  <meta name="keywords" content="open-web, rss, design" />
  <link rel="alternate" type="application/rss+xml" title="Nadias Blog RSS" href="/feed.xml" />
</head>
<body>
  <nav><p>Startseite Impressum Cookie-Einstellungen</p></nav>
  <div class="cookie-banner"><p>Wir nutzen 492 Werbepartner!</p></div>
  <script>alert("xss")</script>
  <main>
    <article>
      <h1>Warum das offene Web wieder menschlich wird</h1>
      <p>Gute Werkzeuge wollen nicht deine maximale Bildschirmzeit, sondern dass du klarer herauskommst als du hineingingst — siehe auch <a href="https://indieweb.org/POSSE">IndieWeb POSSE Prinzip</a>.</p>
      <blockquote>Kleine persönliche Webseiten mit echten Links überleben jede Plattform-Welle.</blockquote>
      <pre>const feed = distill(url); // clean local-first</pre>
    </article>
  </main>
  <footer><p>Copyright Newsletter Popup</p></footer>
</body>
</html>"""

SAMPLE_RSS = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Indie Werkstatt</title>
  <item>
    <title>Zero-Delay Filter im Browser</title>
    <link>https://example.org/zdf</link>
    <description>&lt;p&gt;Ein kurzer Praxistest zu &lt;b&gt;trapezoidal&lt;/b&gt; Integratoren ohne Oversampling.&lt;/p&gt;</description>
    <category>DSP</category>
    <category>Audio</category>
  </item>
</channel></rss>"""

SAMPLE_ATOM = """<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Archiv-Notizen</title>
  <entry>
    <title>Whole Earth 1969 Scan-Notizen</title>
    <link rel="alternate" href="https://example.org/whole-earth" />
    <author><name>Mira</name></author>
    <summary>Typografie und Raster-Systeme aus den späten 60ern, sauber archiviert.</summary>
    <category term="archiv" />
  </entry>
</feed>"""


class TestFeedServer(unittest.TestCase):
    def test_distill_strips_chrome_and_discovers_rss(self):
        res = distill_html_to_card(SAMPLE_HTML, "https://example.org/blog/open-web")
        card = res["card"]
        self.assertEqual(card["title"], "Warum das offene Web wieder menschlich wird")
        self.assertEqual(card["author"], "Nadia")
        all_txt = " ".join(b.get("text", "") + b.get("code", "") for b in card["blocks"])
        self.assertNotIn("Werbepartner", all_txt)
        self.assertNotIn("alert(", all_txt)
        self.assertNotIn("Newsletter", all_txt)
        self.assertIn("Bildschirmzeit", all_txt)
        self.assertTrue(any(b["type"] == "quote" for b in card["blocks"]))
        self.assertTrue(any(b["type"] == "code" for b in card["blocks"]))
        self.assertTrue(any(b["type"] == "image" and "/api/proxy/image?url=" in b["imageUrl"] for b in card["blocks"]))
        self.assertIn("/api/proxy/image?url=", card["coverImage"])
        self.assertEqual(card["outgoingLinks"][0]["url"], "https://example.org/blog/open-web")
        self.assertTrue(any(l["url"] == "https://indieweb.org/POSSE" and l.get("isReferencedLink") for l in card["outgoingLinks"]))
        self.assertIn("web.archive.org", card["outgoingLinks"][0]["archiveFallback"])
        self.assertEqual(res["discoveredFeeds"][0]["url"], "https://example.org/feed.xml")

    def test_youtube_atom_and_podcast_enclosure(self):
        yt_atom = """<?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
          <title>DSP Lab Channel</title>
          <entry>
            <yt:videoId>dQw4w9WgXcQ</yt:videoId>
            <title>Analog Filter Modeling Deep Dive</title>
            <link rel="alternate" href="https://www.youtube.com/watch?v=dQw4w9WgXcQ" />
            <author><name>DSP Lab</name></author>
          </entry>
        </feed>"""
        parsed = parse_rss_or_atom(yt_atom, "https://www.youtube.com/feeds/videos.xml?channel_id=123")
        c = parsed["cards"][0]
        self.assertIn("i.ytimg.com%2Fvi%2FdQw4w9WgXcQ", c["coverImage"])
        self.assertIn("youtube", c["tags"])

        pod_rss = """<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Audio Podcast</title><item>
          <title>Episode 12: Tape Saturation</title>
          <link>https://example.org/ep12</link>
          <enclosure url="https://example.org/ep12.mp3" type="audio/mpeg" length="12345" />
        </item></channel></rss>"""
        pr = parse_rss_or_atom(pod_rss, "https://example.org/podcast.xml")
        pc = pr["cards"][0]
        self.assertEqual(pc["format"], "audio")
        self.assertTrue(any(b["type"] == "audio" and b["audioUrl"] == "https://example.org/ep12.mp3" for b in pc["blocks"]))

    def test_parse_rss_and_atom(self):
        r = parse_rss_or_atom(SAMPLE_RSS, "https://example.org/rss.xml")
        self.assertEqual(r["feedTitle"], "Indie Werkstatt")
        self.assertEqual(len(r["cards"]), 1)
        self.assertEqual(r["cards"][0]["title"], "Zero-Delay Filter im Browser")
        self.assertIn("dsp", r["cards"][0]["tags"])
        self.assertEqual(r["cards"][0]["outgoingLinks"][0]["url"], "https://example.org/zdf")

        a = parse_rss_or_atom(SAMPLE_ATOM, "https://example.org/atom.xml")
        self.assertEqual(a["feedTitle"], "Archiv-Notizen")
        self.assertEqual(a["cards"][0]["author"], "Mira")
        self.assertIn("archiv", a["cards"][0]["tags"])

        # Multi-image extraction (filters trackers/icons, keeps up to 3 real images in mediaImages)
        multi_rss = """<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Photo Journal</title><item>
          <title>Two Frames in One Essay</title>
          <link>https://example.org/essay</link>
          <enclosure url="https://example.org/img1.jpg" type="image/jpeg" length="1234" />
          <description><![CDATA[<p>Lead text here for testing.</p><img src="https://example.org/pixel-1x1.gif" /><img src="https://example.org/img2.jpg" /><img src="https://example.org/img3.jpg" />]]></description>
        </item></channel></rss>"""
        mr = parse_rss_or_atom(multi_rss, "https://example.org/photo.xml")
        mc = mr["cards"][0]
        self.assertEqual(len(mc["mediaImages"]), 3)
        self.assertTrue(all("pixel-1x1" not in u for u in mc["mediaImages"]))

    def test_ssrf_guard_blocks_loopback_and_private_ips(self):
        for bad in [
            "http://127.0.0.1:8090/",
            "http://localhost/secret",
            "http://169.254.169.254/latest/meta-data/",
            "http://10.0.0.1/admin",
            "file:///etc/passwd",
        ]:
            with self.assertRaises(ValueError, msg=f"Should block {bad}"):
                validate_public_http_url(bad)

    def test_adapters_dispatch_format_agnostic_cards_and_key_guards(self):
        self.assertGreaterEqual(len(ADAPTER_CATALOG), 20)
        self.assertNotIn("deezer", [a["id"] for a in ADAPTER_CATALOG])
        with self.assertRaises(ValueError):
            query_source_adapters(["audius"], "")

        fake_audius = json.dumps({
            "data": [{
                "id": "track991",
                "title": "Rainy Dub Session",
                "duration": 214,
                "is_streamable": True,
                "genre": "Electronic",
                "permalink": "/basicchannel/rainy-dub-session",
                "user": {"name": "Basic Channel", "handle": "basicchannel"},
                "artwork": {"480x480": "https://cdn.example.org/images/cover/abc/480x480.jpg"},
            }]
        }).encode("utf-8")
        fake_ol = json.dumps({
            "docs": [{
                "key": "/works/OL123W",
                "title": "Ocean of Sound",
                "author_name": ["David Toop"],
                "first_publish_year": 1995,
                "cover_i": 4242,
                "subject": ["Ambient music", "Dub"],
            }]
        }).encode("utf-8")

        def fake_fetch(url, **kwargs):
            if "api.audius.co" in url:
                return fake_audius, "application/json", url
            if "openlibrary.org" in url:
                return fake_ol, "application/json", url
            raise AssertionError(f"Unexpected URL: {url}")

        with patch("feed_server.fetch_url_bytes", side_effect=fake_fetch):
            res = query_source_adapters(["audius", "openlibrary", "discogs"], "dub ambient", limit_per_adapter=4)

        self.assertEqual(res["query"], "dub ambient")
        self.assertEqual(len(res["cards"]), 2)
        au = next(c for c in res["cards"] if c["adapterId"] == "audius")
        ol = next(c for c in res["cards"] if c["adapterId"] == "openlibrary")
        self.assertTrue(any(b["type"] == "audio" and "/api/proxy/audio?url=" in b["audioUrl"] and b["durationSec"] == 214 for b in au["blocks"]))
        self.assertTrue(any(b["type"] == "image" and "/api/proxy/image?url=" in b["imageUrl"] for b in au["blocks"]))
        self.assertEqual(ol["signals"]["text"]["era"], 1995)
        self.assertTrue(any(b["type"] == "image" for b in ol["blocks"]))
        # Discogs without token reports a graceful error without breaking other adapters
        dg_rep = next(r for r in res["reports"] if r["adapter"] == "discogs")
        self.assertFalse(dg_rep["ok"])
        self.assertIn("Token", dg_rep["error"])

    def test_source_title_normalization_and_self_healing_audio_refresh(self):
        self.assertEqual(clean_source_title("tagesschau.de - Die Nachrichten der ARD", "tagesschau.de"), "tagesschau.de")
        self.assertEqual(clean_source_title("Lobste.rs | RSS Feed", "lobste.rs"), "Lobste.rs")

        fake_track = json.dumps({
            "data": {"id": "tr991", "duration": 248}
        }).encode("utf-8")
        with patch("feed_server.fetch_url_bytes", return_value=(fake_track, "application/json", "https://api.audius.co/v1/tracks/tr991")):
            ref = refresh_adapter_audio_url("audius", "tr991")
        self.assertTrue(ref["ok"])
        self.assertEqual(ref["durationSec"], 248)
        self.assertIn("/api/proxy/audio?url=", ref["audioUrl"])
        self.assertIn("tr991", ref["audioUrl"])

    def test_local_content_tagging_and_drama_signals(self):
        # 1. Category-less K-Pop live session gets kpop + live-vocals + bts without drama
        kpop_live_rss = """<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Music Desk</title><item>
          <title>BTS Jungkook Unplugged Live Vocals Session in Seoul</title>
          <link>https://example.org/bts-live</link>
          <description>Acoustic live band encore with raw mic vocal harmonies.</description>
        </item><item>
          <title>Netizens slam idol over unconfirmed dating rumors and backlash</title>
          <link>https://example.org/gossip</link>
          <description>Alleged leaked controversy sparks feud online.</description>
        </item><item>
          <title>Ölförderung vor Falklandinseln: Seegerichtshof weist Antrag Argentiniens ab</title>
          <link>https://www.tagesschau.de/ausland/falkland</link>
          <description>Seit Jahrzehnten beanspruchen Briten und Argentinier die Inseln.</description>
        </item></channel></rss>"""
        parsed = parse_rss_or_atom(kpop_live_rss, "https://example.org/feed.xml")
        live_c, drama_c, news_c = parsed["cards"]
        self.assertIn("kpop", live_c["tags"])
        self.assertIn("live-vocals", live_c["tags"])
        self.assertIn("bts", live_c["tags"])
        self.assertNotIn("drama", live_c["tags"])
        self.assertIn("drama", drama_c["tags"])
        self.assertIn("gerüchte", drama_c["tags"])
        # Category-less news gets actual topic tokens, not just ["rss", "tagesschau"]
        self.assertTrue(any(t in news_c["tags"] for t in ("falklandinseln", "ölförderung", "seegerichtshof")))
        self.assertNotIn("kpop", news_c["tags"])
        self.assertTrue(live_c.get("signals", {}).get("text", {}).get("terms"))

    def test_public_hosting_security_and_gdpr_guards(self):
        # 1. Static asset allowlist blocks source code, .git, tests & traversal
        self.assertIsNotNone(resolve_allowed_static_path("/"))
        self.assertIsNotNone(resolve_allowed_static_path("/index.html"))
        self.assertIsNotNone(resolve_allowed_static_path("/app.js"))
        for secret in ("/feed_server.py", "/.git/HEAD", "/tests/test_feed_server.py", "/README.md", "/../etc/passwd"):
            self.assertIsNone(resolve_allowed_static_path(secret), f"Must not expose {secret}")

        # 2. Image proxy blocks SVG XSS on same origin while allowing raster images
        self.assertNotIn("image/svg+xml", SAFE_IMAGE_MIMES)
        self.assertIn("image/png", SAFE_IMAGE_MIMES)
        self.assertIn("image/webp", SAFE_IMAGE_MIMES)

        # 3. Same-origin guard rejects cross-site POST abuse
        self.assertTrue(is_same_origin_request("", "feed.aethelburg.network"))
        self.assertTrue(is_same_origin_request("https://feed.aethelburg.network", "feed.aethelburg.network"))
        self.assertFalse(is_same_origin_request("https://evil.example", "feed.aethelburg.network"))

        # 4. Token bucket rate limiter throttles bursts cleanly
        lim = TokenBucketLimiter(rate_per_sec=0.01, capacity=2.0)
        self.assertTrue(lim.allow("203.0.113.10"))
        self.assertTrue(lim.allow("203.0.113.10"))
        self.assertFalse(lim.allow("203.0.113.10"))

    def test_v60_social_relay_ecdsa_burners_xss_atom_and_signed_delete(self):
        def b64u(raw: bytes) -> str:
            return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

        def make_keypair(priv: int) -> tuple[int, str]:
            pt = _p256_mul(priv, (P256_GX, P256_GY))
            assert pt is not None
            raw = b"\x04" + pt[0].to_bytes(32, "big") + pt[1].to_bytes(32, "big")
            return priv, b64u(raw)

        def sign_msg(priv: int, msg: bytes, nonce: int) -> str:
            z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
            pt = _p256_mul(nonce, (P256_GX, P256_GY))
            assert pt is not None
            r = pt[0] % P256_N
            s = (pow(nonce, -1, P256_N) * (z + r * priv)) % P256_N
            return b64u(r.to_bytes(32, "big") + s.to_bytes(32, "big"))

        # Static allowlist serves social.js
        self.assertIsNotNone(resolve_allowed_static_path("/social.js"))

        # HTML5 sanitizer allows safe Sheet 12-col grid HTML, rejects scripts/events/SVG data URI
        validate_safe_social_html(
            '<div class="sh-row-view" style="grid-template-columns:minmax(0,4fr) minmax(0,8fr);"><div class="sh-col-view"><p>Hallo <strong>Welt</strong></p></div></div>'
        )
        for bad_html in (
            '<script>alert(1)</script>',
            '<img src="https://example.org/a.png" onerror="alert(1)" />',
            '<a href="javascript:alert(1)">x</a>',
            '<img src="data:image/svg+xml,<svg onload=alert(1)>" />',
            '<div style="background:url(javascript:alert(1))">x</div>',
        ):
            with self.assertRaises(ValueError, msg=f"Must reject {bad_html}"):
                validate_safe_social_html(bad_html)

        priv_a, pub_a = make_keypair(0x123456789ABCDEF0123456789ABCDEF)
        priv_b, pub_b = make_keypair(0xFEDCBA9876543210FEDCBA987654321)
        now = int(time.time())
        target = "https://example.org/open-web?utm_source=noise"

        # Verify pure-Python P-256 signature + tamper rejection
        msg_ok = build_social_sign_payload(
            kind="comment",
            target_url="https://example.org/open-web",
            author_name="Niklas",
            burner=False,
            title="",
            body_text="Signierter Kommentar",
            body_html="",
            created_at=now,
            pub_key=pub_a,
        )
        sig_ok = sign_msg(priv_a, msg_ok, 0xCAFEBABE123456789)
        self.assertTrue(verify_p256_signature(pub_a, sig_ok, msg_ok))
        self.assertFalse(verify_p256_signature(pub_a, sig_ok, msg_ok + b"!"))

        with tempfile.TemporaryDirectory() as td:
            store = SocialStore(Path(td) / "social.sqlite3")

            # 1. Persistent signed comment
            p1 = store.create_post({
                "kind": "comment",
                "targetUrl": target,
                "authorName": "Niklas",
                "burner": False,
                "title": "",
                "bodyText": "Signierter Kommentar",
                "bodyHtml": "",
                "tags": ["open-web"],
                "createdAt": now,
                "pubKey": pub_a,
                "sig": sig_ok,
            })
            self.assertEqual(p1["pubId"], p256_pub_id(pub_a))
            self.assertEqual(p1["targetUrl"], "https://example.org/open-web")
            self.assertFalse(p1["burner"])

            # 2. Disposable Wegwerf-ID burner comment with separate keypair
            msg_b = build_social_sign_payload(
                kind="comment",
                target_url="https://example.org/open-web",
                author_name="Wegwerf · 9999",
                burner=True,
                title="",
                body_text="Anonymer Hinweis",
                body_html="",
                created_at=now + 1,
                pub_key=pub_b,
            )
            sig_b = sign_msg(priv_b, msg_b, 0xBEEF123456789ABC)
            p2 = store.create_post({
                "kind": "comment",
                "targetUrl": "https://example.org/open-web",
                "authorName": "Wegwerf · 9999",
                "burner": True,
                "title": "",
                "bodyText": "Anonymer Hinweis",
                "bodyHtml": "",
                "tags": [],
                "createdAt": now + 1,
                "pubKey": pub_b,
                "sig": sig_b,
            })
            self.assertTrue(p2["burner"])

            # 3. Thread query with vs without burners
            all_posts = store.list_thread("https://example.org/open-web", include_burners=True)
            named_posts = store.list_thread("https://example.org/open-web", include_burners=False)
            self.assertEqual(len(all_posts), 2)
            self.assertEqual(len(named_posts), 1)
            self.assertEqual(named_posts[0]["id"], p1["id"])

            # 4. Atom 1.0 XML feed for persistent author excludes burners
            atom_xml = store.build_atom_xml(p1["pubId"], "https://feed.example")
            self.assertIn("<feed xmlns=\"http://www.w3.org/2005/Atom\">", atom_xml)
            self.assertIn("Signierter Kommentar", atom_xml)
            self.assertNotIn("Anonymer Hinweis", atom_xml)

            # 5. Wrong-key deletion rejected, owner signed deletion succeeds
            del_msg_wrong = build_social_delete_payload(post_id=p1["id"], created_at=now + 2, pub_key=pub_b)
            del_sig_wrong = sign_msg(priv_b, del_msg_wrong, 0x1122334455667788)
            self.assertFalse(store.delete_post({
                "postId": p1["id"],
                "createdAt": now + 2,
                "pubKey": pub_b,
                "sig": del_sig_wrong,
            }))

            del_msg_ok = build_social_delete_payload(post_id=p1["id"], created_at=now + 3, pub_key=pub_a)
            del_sig_ok = sign_msg(priv_a, del_msg_ok, 0x8877665544332211)
            self.assertTrue(store.delete_post({
                "postId": p1["id"],
                "createdAt": now + 3,
                "pubKey": pub_a,
                "sig": del_sig_ok,
            }))
            self.assertEqual(len(store.list_thread("https://example.org/open-web", include_burners=False)), 0)

    def test_v61_wot_sybil_immunity_name_and_content_degree_gates(self):
        def b64u(raw: bytes) -> str:
            return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

        def make_keypair(priv: int) -> tuple[int, str, str]:
            pt = _p256_mul(priv, (P256_GX, P256_GY))
            assert pt is not None
            raw = b"\x04" + pt[0].to_bytes(32, "big") + pt[1].to_bytes(32, "big")
            pub = b64u(raw)
            return priv, pub, p256_pub_id(pub)

        def sign_msg(priv: int, msg: bytes, nonce: int) -> str:
            z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
            pt = _p256_mul(nonce, (P256_GX, P256_GY))
            assert pt is not None
            r = pt[0] % P256_N
            s = (pow(nonce, -1, P256_N) * (z + r * priv)) % P256_N
            return b64u(r.to_bytes(32, "big") + s.to_bytes(32, "big"))

        alice = make_keypair(0x1010101010101010101010101010101)
        bob = make_keypair(0x2020202020202020202020202020202)
        clara = make_keypair(0x3030303030303030303030303030303)
        dana = make_keypair(0x4040404040404040404040404040404)
        sybil = make_keypair(0x5050505050505050505050505050505)
        now = int(time.time())

        def do_vouch(store, src, dst_id, dst_name, weight, nonce):
            msg = build_social_vouch_payload(
                target_pub_id=dst_id, weight=weight, target_name=dst_name, created_at=now, pub_key=src[1]
            )
            return store.upsert_vouch({
                "targetPubId": dst_id,
                "weight": weight,
                "targetName": dst_name,
                "createdAt": now,
                "pubKey": src[1],
                "sig": sign_msg(src[0], msg, nonce),
            })

        def do_post_v2(store, author, author_name, salt, target, text, name_vis, content_vis, nonce, offset=0):
            nh = compute_social_name_hash(author_name, salt)
            msg = build_social_sign_payload_v2(
                kind="comment",
                target_url=target,
                name_hash=nh,
                burner=False,
                name_visibility=name_vis,
                content_visibility=content_vis,
                title="",
                body_text=text,
                body_html="",
                created_at=now + offset,
                pub_key=author[1],
            )
            return store.create_post({
                "sigVersion": 2,
                "kind": "comment",
                "targetUrl": target,
                "authorName": author_name,
                "nameSalt": salt,
                "nameHash": nh,
                "nameVisibility": name_vis,
                "contentVisibility": content_vis,
                "burner": False,
                "title": "",
                "bodyText": text,
                "bodyHtml": "",
                "createdAt": now + offset,
                "pubKey": author[1],
                "sig": sign_msg(author[0], msg, nonce),
            })

        # Verify X-Feed-Auth header validation + tamper rejection
        win_ts = (now // 300) * 300
        auth_sig = sign_msg(dana[0], build_social_auth_payload(window_ts=win_ts, pub_key=dana[1]), 0x7777771)
        self.assertEqual(verify_viewer_auth_header(f"v1.{win_ts}.{dana[1]}.{auth_sig}"), dana[2])
        self.assertIsNone(verify_viewer_auth_header(f"v1.{win_ts}.{dana[1]}.AAAA"))

        with tempfile.TemporaryDirectory() as td:
            store = SocialStore(Path(td) / "wot.sqlite3")
            # Directed chain: Alice -> Bob (2x) -> Clara (1x) -> Dana (1x)
            do_vouch(store, alice, bob[2], "Bob", 2, 0xA001)
            do_vouch(store, bob, clara[2], "Clara", 1, 0xA002)
            do_vouch(store, clara, dana[2], "Dana", 1, 0xA003)
            # Attacker Sybil vouches for Alice & Bob — must NOT gain any degree from Alice!
            do_vouch(store, sybil, alice[2], "Alice", 2, 0xA004)
            do_vouch(store, sybil, bob[2], "Bob", 2, 0xA005)

            wot_a = store.compute_wot(alice[2])
            self.assertEqual(wot_a["nodes"][bob[2]]["degree"], 1)
            self.assertEqual(wot_a["nodes"][clara[2]]["degree"], 2)
            self.assertEqual(wot_a["nodes"][clara[2]]["via"][0]["name"], "Bob")
            self.assertEqual(wot_a["nodes"][dana[2]]["degree"], 3)
            self.assertEqual(wot_a["nodes"][dana[2]]["via"][0]["name"], "Bob")
            self.assertNotIn(sybil[2], wot_a["nodes"])

            target = "https://example.org/circle-post"
            # Post 1: Public content, NAME gated to <= 3rd degree
            do_post_v2(store, alice, "Alice Real", "salt1234567890aa", target, "Public note, guarded name", "deg3", "all", 0xB001, 1)
            # Post 2: CONTENT + NAME gated to <= 2nd degree
            do_post_v2(store, alice, "Alice Real", "salt1234567890bb", target, "Inner circle <=2nd only", "deg2", "deg2", 0xB002, 2)

            # Clara (2nd deg from Alice) sees BOTH posts with real name + valid salt
            t_clara = store.list_thread(target, viewer_pub_id=clara[2])
            self.assertEqual(len(t_clara), 2)
            self.assertTrue(all(p["authorName"] == "Alice Real" and not p["nameMasked"] for p in t_clara))

            # Dana (3rd deg from Alice) sees ONLY Post 1 (Post 2 hidden!) with Alice's real name revealed
            t_dana = store.list_thread(target, viewer_pub_id=dana[2])
            self.assertEqual(len(t_dana), 1)
            self.assertEqual(t_dana[0]["bodyText"], "Public note, guarded name")
            self.assertEqual(t_dana[0]["authorName"], "Alice Real")
            self.assertFalse(t_dana[0]["nameMasked"])

            # Sybil (outside graph) & anonymous (None) see ONLY Post 1 with NAME MASKED & signature STILL valid!
            for viewer in (sybil[2], None):
                t_out = store.list_thread(target, viewer_pub_id=viewer)
                self.assertEqual(len(t_out), 1)
                p = t_out[0]
                self.assertEqual(p["authorName"], "")
                self.assertEqual(p["nameSalt"], "")
                self.assertTrue(p["nameMasked"])
                # P-256 v2 signature stays 100% verifiable using nameHash even while name is masked!
                msg_check = build_social_sign_payload_v2(
                    kind=p["kind"], target_url=p["targetUrl"], name_hash=p["nameHash"], burner=p["burner"],
                    name_visibility=p["nameVisibility"], content_visibility=p["contentVisibility"],
                    title=p["title"], body_text=p["bodyText"], body_html=p["bodyHtml"],
                    created_at=p["createdAt"], pub_key=p["pubKey"],
                )
                self.assertTrue(verify_p256_signature(p["pubKey"], p["sig"], msg_check))

            # Public Atom XML must NEVER leak Alice's gated name OR 2nd-degree gated content!
            atom = store.build_atom_xml(alice[2], "https://feed.example")
            self.assertIn("Public note, guarded name", atom)
            self.assertNotIn("Inner circle", atom)
            self.assertNotIn("Alice Real", atom)

            # Revoking Bob cuts the entire downstream chain (Clara & Dana immediately lose access!)
            do_vouch(store, alice, bob[2], "Bob", 0, 0xA009)
            t_dana_after = store.list_thread(target, viewer_pub_id=dana[2])
            self.assertEqual(len(t_dana_after), 1)
            self.assertTrue(t_dana_after[0]["nameMasked"])
            self.assertEqual(t_dana_after[0]["authorName"], "")
            t_clara_after = store.list_thread(target, viewer_pub_id=clara[2])
            self.assertEqual(len(t_clara_after), 1)
            self.assertTrue(t_clara_after[0]["nameMasked"])

    def test_v63_mutual_requests_and_media_photo_gate(self):
        def b64u(raw: bytes) -> str:
            return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

        def make_keypair(priv: int) -> tuple[int, str, str]:
            pt = _p256_mul(priv, (P256_GX, P256_GY))
            assert pt is not None
            raw = b"\x04" + pt[0].to_bytes(32, "big") + pt[1].to_bytes(32, "big")
            pub = b64u(raw)
            return priv, pub, p256_pub_id(pub)

        def sign_msg(priv: int, msg: bytes, nonce: int) -> str:
            z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
            pt = _p256_mul(nonce, (P256_GX, P256_GY))
            assert pt is not None
            r = pt[0] % P256_N
            s = (pow(nonce, -1, P256_N) * (z + r * priv)) % P256_N
            return b64u(r.to_bytes(32, "big") + s.to_bytes(32, "big"))

        alice = make_keypair(0x6010101010101010101010101010101)
        bob = make_keypair(0x7020202020202020202020202020202)
        clara = make_keypair(0x8030303030303030303030303030303)
        dana = make_keypair(0x9040404040404040404040404040404)
        now = int(time.time())

        def do_vouch(store, src, dst_id, dst_name, weight, nonce):
            msg = build_social_vouch_payload(
                target_pub_id=dst_id, weight=weight, target_name=dst_name, created_at=now, pub_key=src[1]
            )
            return store.upsert_vouch({
                "targetPubId": dst_id, "weight": weight, "targetName": dst_name,
                "createdAt": now, "pubKey": src[1], "sig": sign_msg(src[0], msg, nonce),
            })

        with tempfile.TemporaryDirectory() as td:
            store = SocialStore(Path(td) / "v63.sqlite3")
            # Bob vouches for Alice first -> shows up in Alice's incomingRequests!
            do_vouch(store, bob, alice[2], "Alice", 2, 0xC001)
            wot_before = store.compute_wot(alice[2])
            self.assertEqual([r["pubId"] for r in wot_before["incomingRequests"]], [bob[2]])
            self.assertEqual(wot_before["mutualIds"], [])

            # Alice accepts Bob -> Bob leaves incomingRequests & becomes mutual!
            do_vouch(store, alice, bob[2], "Bob", 2, 0xC002)
            do_vouch(store, bob, clara[2], "Clara", 1, 0xC003)
            do_vouch(store, clara, dana[2], "Dana", 1, 0xC004)
            wot_after = store.compute_wot(alice[2])
            self.assertEqual(wot_after["incomingRequests"], [])
            self.assertIn(bob[2], wot_after["mutualIds"])
            self.assertTrue(wot_after["nodes"][bob[2]]["mutual"])

            # Alice publishes v3 Sheet: Content <=3rd deg, Photos <=2nd deg, Name = mutual only!
            target = "https://example.org/photo-essay"
            html_full = '<p>Field note text.</p><figure class="sh-img-figure"><img src="https://example.org/private-photo.jpg" alt="Studio" /></figure>'
            html_text = '<p>Field note text.</p>'
            salt = "abcdef0123456789abcdef0123456789"
            nh = compute_social_name_hash("Alice Studio", salt)
            hf = compute_social_html_hash(html_full)
            ht = compute_social_html_hash(html_text)
            msg_v3 = build_social_sign_payload_v3(
                kind="sheet", target_url=target, name_hash=nh, burner=False,
                name_visibility="mutual", content_visibility="deg3", media_visibility="deg2",
                title="Studio Notes", body_text="Field note text.",
                html_full_hash=hf, html_text_hash=ht, created_at=now + 1, pub_key=alice[1],
            )
            store.create_post({
                "sigVersion": 3, "kind": "sheet", "targetUrl": target, "authorName": "Alice Studio",
                "nameSalt": salt, "nameHash": nh, "nameVisibility": "mutual", "contentVisibility": "deg3",
                "mediaVisibility": "deg2", "burner": False, "title": "Studio Notes",
                "bodyText": "Field note text.", "bodyHtml": html_full, "bodyHtmlText": html_text,
                "htmlFullHash": hf, "htmlTextHash": ht, "createdAt": now + 1,
                "pubKey": alice[1], "sig": sign_msg(alice[0], msg_v3, 0xD001),
            })

            # 1. Bob (mutual friend) gets FULL photo HTML + real name!
            p_bob = store.list_thread(target, viewer_pub_id=bob[2])[0]
            self.assertEqual(p_bob["authorName"], "Alice Studio")
            self.assertFalse(p_bob["nameMasked"])
            self.assertFalse(p_bob["mediaMasked"])
            self.assertIn("private-photo.jpg", p_bob["bodyHtml"])

            # 2. Clara (2nd deg, NOT mutual) gets FULL photo HTML, but NAME MASKED!
            p_clara = store.list_thread(target, viewer_pub_id=clara[2])[0]
            self.assertEqual(p_clara["authorName"], "")
            self.assertTrue(p_clara["nameMasked"])
            self.assertFalse(p_clara["mediaMasked"])
            self.assertIn("private-photo.jpg", p_clara["bodyHtml"])

            # 3. Dana (3rd deg) gets TEXT ONLY (photo stripped!) + NAME MASKED, with v3 P-256 sig & htmlTextHash 100% valid!
            p_dana = store.list_thread(target, viewer_pub_id=dana[2])[0]
            self.assertEqual(p_dana["authorName"], "")
            self.assertTrue(p_dana["nameMasked"])
            self.assertTrue(p_dana["mediaMasked"])
            self.assertNotIn("<img", p_dana["bodyHtml"])
            self.assertEqual(p_dana["bodyHtml"], html_text)
            self.assertEqual(compute_social_html_hash(p_dana["bodyHtml"]), p_dana["htmlTextHash"])

            # 4. Anonymous / outsider gets NOTHING (content gated <=3rd deg)!
            self.assertEqual(store.list_thread(target, viewer_pub_id=None), [])

    def test_v67_user_space_profile_gridlock_and_locked_card_backs(self):
        def b64u(raw: bytes) -> str:
            return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

        def make_keypair(priv: int) -> tuple[int, str, str]:
            pt = _p256_mul(priv, (P256_GX, P256_GY))
            assert pt is not None
            raw = b"\x04" + pt[0].to_bytes(32, "big") + pt[1].to_bytes(32, "big")
            pub = b64u(raw)
            return priv, pub, p256_pub_id(pub)

        def sign_msg(priv: int, msg: bytes, nonce: int) -> str:
            z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
            pt = _p256_mul(nonce, (P256_GX, P256_GY))
            assert pt is not None
            r = pt[0] % P256_N
            s = (pow(nonce, -1, P256_N) * (z + r * priv)) % P256_N
            return b64u(r.to_bytes(32, "big") + s.to_bytes(32, "big"))

        niklas = make_keypair(0x55551111222233334444555566667777)
        friend = make_keypair(0x66661111222233334444555566667777)
        stranger = make_keypair(0x77771111222233334444555566667777)
        now = int(time.time())

        def do_vouch(store, src, dst_id, dst_name, weight, nonce):
            msg = build_social_vouch_payload(
                target_pub_id=dst_id, weight=weight, target_name=dst_name, created_at=now, pub_key=src[1]
            )
            return store.upsert_vouch({
                "targetPubId": dst_id, "weight": weight, "targetName": dst_name,
                "createdAt": now, "pubKey": src[1], "sig": sign_msg(src[0], msg, nonce),
            })

        def post_sheet(store, author, title, body, content_vis, nonce, offset=0):
            salt = "11223344556677881122334455667788"
            nh = compute_social_name_hash("Niklas", salt)
            html = f"<p>{body}</p>"
            hh = compute_social_html_hash(html)
            msg = build_social_sign_payload_v3(
                kind="sheet", target_url="", name_hash=nh, burner=False,
                name_visibility="all", content_visibility=content_vis, media_visibility=content_vis,
                title=title, body_text=body, html_full_hash=hh, html_text_hash=hh,
                created_at=now + offset, pub_key=author[1],
            )
            return store.create_post({
                "sigVersion": 3, "kind": "sheet", "targetUrl": "", "authorName": "Niklas",
                "nameSalt": salt, "nameHash": nh, "nameVisibility": "all", "contentVisibility": content_vis,
                "mediaVisibility": content_vis, "burner": False, "title": title, "bodyText": body,
                "bodyHtml": html, "bodyHtmlText": html, "htmlFullHash": hh, "htmlTextHash": hh,
                "createdAt": now + offset, "pubKey": author[1], "sig": sign_msg(author[0], msg, nonce),
            })

        with tempfile.TemporaryDirectory() as td:
            store = SocialStore(Path(td) / "social_v67.sqlite3")
            do_vouch(store, niklas, friend[2], "Friend", 2, 0xE001)
            do_vouch(store, friend, niklas[2], "Niklas", 2, 0xE002)

            p_pub = post_sheet(store, niklas, "Public Portfolio", "Open dub techno archive.", "all", 0xE003, 1)
            p_mut = post_sheet(store, niklas, "Mutual Only Secret", "Private studio stems only for close friends.", "mutual", 0xE004, 2)

            cb = sanitize_card_back({"pattern": "hatch", "font": "serif", "bg": "#1a1a1a", "ink": "#f5f4f0", "monogram": "NH"})
            self.assertEqual(cb["font"], "serif")
            self.assertEqual(sanitize_card_back({"font": "bogus"})["font"], "mono")
            lay = sanitize_space_layout({p_pub["id"]: {"gx": 1, "gy": 0}, p_mut["id"]: {"gx": -1, "gy": 1}})
            pmsg = build_social_profile_payload(
                display_name="Niklas", bio="Raster-Noton & calm tools", card_back=cb,
                grid_lock=True, show_locked_backs=True, layout=lay, updated_at=now + 3, pub_key=niklas[1],
            )
            prof = store.upsert_profile({
                "displayName": "Niklas", "bio": "Raster-Noton & calm tools", "cardBack": cb,
                "gridLock": True, "showLockedBacks": True, "layout": lay,
                "updatedAt": now + 3, "pubKey": niklas[1], "sig": sign_msg(niklas[0], pmsg, 0xE005),
            })
            self.assertEqual(prof["cardBack"]["pattern"], "hatch")
            self.assertEqual(prof["layout"][p_mut["id"]], {"gx": -1, "gy": 1})

            # 1. Stranger sees public card OPEN at (1,0) + mutual card as ZERO-LEAK LOCKED CARD BACK at (-1,1)!
            sp_stranger = store.get_user_space(niklas[2], viewer_pub_id=stranger[2])
            self.assertEqual(sp_stranger["lockedCount"], 1)
            self.assertEqual(len(sp_stranger["posts"]), 2)
            open_p = [x for x in sp_stranger["posts"] if not x["locked"]][0]
            lock_p = [x for x in sp_stranger["posts"] if x["locked"]][0]
            self.assertEqual(open_p["title"], "Public Portfolio")
            self.assertEqual((open_p["gx"], open_p["gy"]), (1, 0))
            self.assertEqual((lock_p["gx"], lock_p["gy"]), (-1, 1))
            self.assertEqual(lock_p["requiredVisibility"], "mutual")
            self.assertNotIn("title", lock_p)
            self.assertNotIn("bodyText", lock_p)
            self.assertNotIn("Private studio stems", json.dumps(lock_p))

            # 2. Mutual friend sees BOTH cards OPEN at their exact Grid-Lock coordinates!
            sp_friend = store.get_user_space(niklas[2], viewer_pub_id=friend[2])
            self.assertEqual(sp_friend["lockedCount"], 0)
            titles = {x["title"] for x in sp_friend["posts"] if not x["locked"]}
            self.assertEqual(titles, {"Public Portfolio", "Mutual Only Secret"})

            # 3. When Niklas turns showLockedBacks=False, stranger sees ONLY the public card (locked card 100% hidden)!
            pmsg2 = build_social_profile_payload(
                display_name="Niklas", bio="Raster-Noton & calm tools", card_back=cb,
                grid_lock=True, show_locked_backs=False, layout=lay, updated_at=now + 4, pub_key=niklas[1],
            )
            store.upsert_profile({
                "displayName": "Niklas", "bio": "Raster-Noton & calm tools", "cardBack": cb,
                "gridLock": True, "showLockedBacks": False, "layout": lay,
                "updatedAt": now + 4, "pubKey": niklas[1], "sig": sign_msg(niklas[0], pmsg2, 0xE006),
            })
            sp_stranger2 = store.get_user_space(niklas[2], viewer_pub_id=stranger[2])
            self.assertEqual(sp_stranger2["lockedCount"], 0)
            self.assertEqual(len(sp_stranger2["posts"]), 1)

    def test_v68_media_distillers_and_music_adapters(self):
        # 1. Bandcamp HTML distillation: authentic <a class="tag"> tags + data-tralbum mp3-128 stream!
        tralbum = json.dumps({
            "artist": "Alva Noto",
            "current": {"title": "Xerrox Vol. 2"},
            "trackinfo": [
                {"title": "Xerrox Phaser Acat 1", "duration": 214.4, "file": {"mp3-128": "https://t4.bcbits.com/stream/abc/mp3-128/1"}}
            ],
        }).replace('"', "&quot;")
        bc_html = f"""
        <html><head>
          <meta property="og:title" content="Xerrox Vol. 2, by Alva Noto" />
          <meta property="og:image" content="https://f4.bcbits.com/img/a12345_10.jpg" />
        </head><body>
          <div data-tralbum="{tralbum}"></div>
          <a class="tag" href="/tag/glitch">glitch</a>
          <a class="tag" href="/tag/minimal-electronic">minimal electronic</a>
          <a class="tag" href="/tag/raster-noton">raster-noton</a>
        </body></html>
        """
        bc_res = distill_html_to_card(bc_html, "https://noton.bandcamp.com/album/xerrox-vol-2")
        bc_card = bc_res["card"]
        self.assertEqual(bc_card["format"], "audio")
        self.assertEqual(bc_card["author"], "Alva Noto")
        self.assertEqual(bc_card["title"], "Xerrox Vol. 2")
        self.assertIn("glitch", bc_card["tags"])
        self.assertIn("raster-noton", bc_card["tags"])
        bc_audio = next((b for b in bc_card["blocks"] if b["type"] == "audio"), None)
        self.assertIsNotNone(bc_audio)
        self.assertEqual(bc_audio["adapterId"], "bandcamp")
        self.assertIn("/api/proxy/audio?url=", bc_audio["audioUrl"])

        # 2. Nina Protocol HTML (__NEXT_DATA__) distillation: audio stream + cover + tags!
        nina_next = json.dumps({
            "props": {
                "pageProps": {
                    "release": {
                        "metadata": {
                            "name": "Dub Study 04",
                            "image": "https://arweave.net/cover-nina.jpg",
                            "animation_url": "https://arweave.net/audio-nina.mp3",
                            "properties": {
                                "artist": "Klangwerk",
                                "title": "Dub Study 04",
                                "tags": ["dub-techno", "tape-loops"],
                            },
                        }
                    }
                }
            }
        })
        nina_html = f'<html><head><title>Nina</title></head><body><script id="__NEXT_DATA__" type="application/json">{nina_next}</script></body></html>'
        nina_card = distill_html_to_card(nina_html, "https://www.ninaprotocol.com/releases/dub-study-04")["card"]
        self.assertEqual(nina_card["format"], "audio")
        self.assertEqual(nina_card["author"], "Klangwerk")
        self.assertIn("dub-techno", nina_card["tags"])
        self.assertIn("nina-protocol", nina_card["tags"])
        self.assertTrue(any(b["type"] == "audio" and "/api/proxy/audio?url=" in (b.get("audioUrl") or "") for b in nina_card["blocks"]))

        # 3. YouTube watch URL + YouTube Atom <yt:videoId> -> privacy-enhanced youtube-nocookie video block!
        yt_html = '<html><head><meta property="og:title" content="Frank Bretschneider Live Set" /><meta name="keywords" content="modular, glitch, berlin" /></head><body></body></html>'
        yt_card = distill_html_to_card(yt_html, "https://www.youtube.com/watch?v=dQw4w9WgXcQ")["card"]
        self.assertEqual(yt_card["format"], "video")
        yt_vid_blk = next((b for b in yt_card["blocks"] if b["type"] == "video"), None)
        self.assertIsNotNone(yt_vid_blk)
        self.assertEqual(yt_vid_blk["provider"], "youtube")
        self.assertEqual(yt_vid_blk["videoId"], "dQw4w9WgXcQ")
        self.assertIn("youtube-nocookie.com/embed/dQw4w9WgXcQ", yt_vid_blk["embedUrl"])

        # 4. Discogs release HTML -> vinyl/style/year tags + canLookupAudio flag!
        dg_ld = json.dumps({
            "@type": "MusicRelease",
            "name": "Kippschwingung",
            "byArtist": {"name": "Frank Bretschneider"},
            "recordLabel": {"name": "Raster-Noton"},
            "datePublished": "2012",
            "genre": ["Electronic", "Minimal"],
        })
        dg_html = f'<html><head><script type="application/ld+json">{dg_ld}</script></head><body><a href="/style/Glitch">Glitch</a></body></html>'
        dg_card = distill_html_to_card(dg_html, "https://www.discogs.com/release/3649123")["card"]
        self.assertTrue(dg_card["canLookupAudio"])
        self.assertIn("vinyl", dg_card["tags"])
        self.assertIn("glitch", dg_card["tags"])
        self.assertEqual(dg_card["signals"]["text"]["era"], 2012)

        # 5. Adapter registry includes bandcamp, nina, youtube; youtube key guard reports clean error without key
        res = query_source_adapters(["youtube"], "dub techno", keys={})
        self.assertEqual(res["reports"][0]["adapter"], "youtube")
        self.assertFalse(res["reports"][0]["ok"])
        self.assertIn("API-Key", res["reports"][0]["error"])

    def test_v71_photo_gallery_and_video_adapters_and_distillers(self):
        from feed_server import (
            ADAPTER_CATALOG,
            ADAPTER_HANDLERS,
            extract_vimeo_video_id,
            extract_dailymotion_video_id,
        )

        # 1. Zero-key visual & video adapters are registered cleanly (dead/blocked nina & dailymotion removed from catalog)
        cat_ids = {a["id"]: a for a in ADAPTER_CATALOG}
        for aid, mod in (
            ("arena", "image"),
            ("wikimedia", "image"),
            ("artic", "image"),
            ("openverse", "image"),
            ("archive_video", "video"),
            ("peertube", "video"),
        ):
            self.assertIn(aid, cat_ids)
            self.assertIn(aid, ADAPTER_HANDLERS)
            self.assertEqual(cat_ids[aid]["modality"], mod)
            self.assertFalse(cat_ids[aid]["requiresKey"])
        self.assertNotIn("dailymotion", cat_ids)
        self.assertNotIn("nina", cat_ids)

        # 2. Vimeo & Dailymotion & YouTube Shorts video distillation + honest aspect ratios
        self.assertEqual(extract_vimeo_video_id("https://vimeo.com/76979871"), "76979871")
        self.assertEqual(extract_dailymotion_video_id("https://www.dailymotion.com/video/x9j1vyy"), "x9j1vyy")

        vm_card = distill_html_to_card(
            '<html><head><meta property="og:title" content="Architectural Study" /><meta property="og:image" content="https://i.vimeocdn.com/video/123.jpg" /></head><body></body></html>',
            "https://vimeo.com/76979871",
        )["card"]
        self.assertEqual(vm_card["format"], "video")
        vm_blk = next((b for b in vm_card["blocks"] if b["type"] == "video"), None)
        self.assertIsNotNone(vm_blk)
        self.assertEqual(vm_blk["provider"], "vimeo")
        self.assertIn("player.vimeo.com/video/76979871?dnt=1", vm_blk["embedUrl"])

        dm_card = distill_html_to_card(
            '<html><head><meta property="og:title" content="Concrete Monograph" /></head><body></body></html>',
            "https://www.dailymotion.com/video/x9j1vyy",
        )["card"]
        self.assertEqual(dm_card["format"], "video")
        self.assertEqual(dm_card["blocks"][0]["provider"], "dailymotion")

        short_card = distill_html_to_card(
            '<html><head><meta property="og:title" content="Vertical Study" /></head><body></body></html>',
            "https://www.youtube.com/shorts/dQw4w9WgXcQ",
        )["card"]
        self.assertAlmostEqual(short_card["aspectRatio"], 0.5625, places=3)

        # 3. Multi-image HTML page distills into a true gallery block (not discarding secondary images!)
        gal_html = """
        <html><head><title>Bauhaus Photo Essay</title></head><body>
          <article>
            <img src="https://example.org/p1.jpg" />
            <img src="https://example.org/p2.jpg" />
            <img src="https://example.org/p3.jpg" />
            <p>Three crisp architectural frames from Dessau workshop archives.</p>
          </article>
        </body></html>
        """
        gal_card = distill_html_to_card(gal_html, "https://example.org/bauhaus-essay")["card"]
        self.assertEqual(gal_card["format"], "image")
        gal_blk = next((b for b in gal_card["blocks"] if b["type"] == "gallery"), None)
        self.assertIsNotNone(gal_blk)
        self.assertEqual(len(gal_blk["items"]), 3)

        # 4. RSS with video enclosure + multi-image gallery
        rss_vid = """<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Open Film Feed</title>
          <item>
            <title>16mm Industrial Documentary</title>
            <link>https://example.org/film-1</link>
            <description>Archival 16mm scan in clean MP4.</description>
            <enclosure url="https://example.org/scan.mp4" type="video/mp4" length="900000" />
          </item>
        </channel></rss>"""
        parsed_vid = parse_rss_or_atom(rss_vid, "https://example.org/rss.xml")
        self.assertEqual(parsed_vid["cards"][0]["format"], "video")
        self.assertEqual(parsed_vid["cards"][0]["blocks"][0]["provider"], "native")
        self.assertEqual(parsed_vid["cards"][0]["blocks"][0]["videoUrl"], "https://example.org/scan.mp4")

        # 5. Progressive audio-match query normalization (strips dup artist, parens, LP/Vinyl/year noise)
        from feed_server import _build_audio_match_queries
        c1 = _build_audio_match_queries("Pink Siifu Pink Siifu - GUMBO'! (2021, Vinyl, LP, Album)")
        self.assertEqual(c1[0], "Pink Siifu GUMBO'!")
        self.assertIn("Pink Siifu", c1)
        c2 = _build_audio_match_queries("Pink Siifu - Ensley (2018)")
        self.assertEqual(c2[0], "Pink Siifu Ensley")

    def test_v73_dedupe_local_media_copyright_and_new_sources(self):
        import threading
        import time
        import urllib.error
        import urllib.request
        from http.server import ThreadingHTTPServer
        from feed_server import (
            FeedRequestHandler,
            LocalMediaLibrary,
            SocialStore,
            check_copyright_reference,
            extract_mixcloud_key,
            extract_twitch_target,
            is_soundcloud_url,
        )

        # 1. Cross-source deduplication merges Discogs/MusicBrainz metadata + Audius full track into 1 enriched playable card
        fake_mb = json.dumps({
            "releases": [{
                "id": "mb-1",
                "title": "GUMBO'! (2021, Vinyl, LP)",
                "date": "2021-08-03",
                "artist-credit": [{"name": "Pink Siifu"}],
                "label-info": [{"label": {"name": "Dynamite Hill"}}],
            }]
        }).encode("utf-8")
        fake_au = json.dumps({
            "data": [{
                "id": "au-gumbo",
                "title": "GUMBO'!",
                "duration": 195,
                "is_streamable": True,
                "genre": "Hip-Hop",
                "permalink": "/pinksiifu/gumbo",
                "user": {"name": "Pink Siifu"},
                "artwork": {"480x480": "https://cdn.example.org/gumbo.jpg"},
            }]
        }).encode("utf-8")
        fake_rb = json.dumps([{
            "stationuuid": "rb-nts-1",
            "name": "NTS Radio 1",
            "url_resolved": "http://stream-relay-geo.ntslive.net/stream",
            "codec": "MP3",
            "bitrate": 128,
            "country": "UK",
            "homepage": "https://www.nts.live/",
            "tags": "electronic,ambient",
        }]).encode("utf-8")
        fake_cma = json.dumps({
            "data": [{
                "id": 135382,
                "title": "The Red Kerchief",
                "creators": [{"description": "Claude Monet (French, 1840–1926)"}],
                "creation_date": "c. 1868–73",
                "technique": "oil on fabric",
                "type": "Painting",
                "url": "https://clevelandart.org/art/1958.39",
                "images": {"web": {"url": "https://openaccess-cdn.clevelandart.org/1958.39/1958.39_web.jpg", "width": 723, "height": 900}},
            }]
        }).encode("utf-8")
        fake_nasa = json.dumps({
            "collection": {"items": [{
                "data": [{"nasa_id": "as11-42-6179", "title": "Apollo 11 Moon", "center": "JSC", "date_created": "1969-07-19", "description": "Solar corona."}],
                "links": [{"href": "https://images-assets.nasa.gov/image/as11-42-6179/as11-42-6179~medium.jpg"}],
            }]}
        }).encode("utf-8")
        fake_mc = json.dumps({
            "data": [{
                "key": "/NTSRadio/test-mix/",
                "name": "NTS Ambient Show",
                "url": "https://www.mixcloud.com/NTSRadio/test-mix/",
                "audio_length": 7200,
                "user": {"name": "NTS Radio"},
                "pictures": {"large": "https://thumbnailer.mixcloud.com/test.jpg"},
                "tags": [{"name": "Ambient"}],
            }]
        }).encode("utf-8")

        def fake_fetch(url, **kwargs):
            if "musicbrainz.org/ws/2/release" in url:
                return fake_mb, "application/json", url
            if "api.audius.co" in url:
                return fake_au, "application/json", url
            if "radio-browser.info" in url:
                return fake_rb, "application/json", url
            if "clevelandart.org" in url:
                return fake_cma, "application/json", url
            if "images-api.nasa.gov" in url:
                return fake_nasa, "application/json", url
            if "api.mixcloud.com" in url:
                return fake_mc, "application/json", url
            raise AssertionError(f"Unexpected URL: {url}")

        with patch("feed_server.fetch_url_bytes", side_effect=fake_fetch):
            res_dedupe = query_source_adapters(["musicbrainz", "audius"], "Pink Siifu GUMBO", limit_per_adapter=2)
            self.assertEqual(len(res_dedupe["cards"]), 1)
            self.assertEqual(res_dedupe["deduped"], 1)
            merged = res_dedupe["cards"][0]
            self.assertTrue(any(b["type"] == "audio" and b.get("adapterId") == "audius" for b in merged["blocks"]))
            self.assertEqual(len(merged["outgoingLinks"]), 2)
            self.assertEqual(merged["mergedSources"], ["MusicBrainz", "Audius"])

            res_new = query_source_adapters(["radio_browser", "mixcloud", "cleveland_art", "nasa"], "ambient", limit_per_adapter=2)
            aids = {c["adapterId"] for c in res_new["cards"]}
            self.assertEqual(aids, {"radio_browser", "mixcloud", "cleveland_art", "nasa"})
            rb_c = next(c for c in res_new["cards"] if c["adapterId"] == "radio_browser")
            self.assertTrue(rb_c["isLiveStream"])
            self.assertIn("&live=1", rb_c["blocks"][0]["audioUrl"])

        # 2. Twitch / Mixcloud / SoundCloud URL extractors
        self.assertEqual(extract_twitch_target("https://www.twitch.tv/ntsradio"), ("channel", "ntsradio"))
        self.assertEqual(extract_twitch_target("https://twitch.tv/videos/123456789"), ("video", "123456789"))
        self.assertEqual(extract_mixcloud_key("https://www.mixcloud.com/NTSRadio/bonobo-show/"), "/NTSRadio/bonobo-show/")
        self.assertTrue(is_soundcloud_url("https://soundcloud.com/nts-latest/set-1"))

        # 3. Safe Loopback-Only LocalMediaLibrary + Range streaming + X-Forwarded-For 403 block
        with tempfile.TemporaryDirectory() as td:
            mp3_path = Path(td) / "01 - Pink Siifu - Ensley.mp3"
            def _frame(fid, text):
                p = b"\x03" + text.encode("utf-8")
                return fid.encode("latin-1") + len(p).to_bytes(4, "big") + b"\x00\x00" + p
            id3_body = _frame("TPE1", "Pink Siifu") + _frame("TIT2", "Ensley")
            sz = len(id3_body)
            sync = bytes([(sz >> 21) & 0x7F, (sz >> 14) & 0x7F, (sz >> 7) & 0x7F, sz & 0x7F])
            mp3_bytes = b"ID3\x03\x00\x00" + sync + id3_body + b"\xff\xfb\x90\x00" + (b"A" * 128)
            mp3_path.write_bytes(mp3_bytes)
            lib = LocalMediaLibrary(config_path=Path(td) / "cfg.json", initial_dirs=[td])
            found = lib.search("Pink Siifu", limit=3)
            self.assertEqual(len(found), 1)
            self.assertEqual(found[0]["author"], "Pink Siifu")
            self.assertEqual(found[0]["title"], "Ensley")
            self.assertTrue(found[0]["isLocalMediaFile"])
            self.assertEqual(found[0]["visibility"], "local")
            token = found[0]["blocks"][0]["trackId"]
            self.assertIsNone(lib.resolve_item("../../etc/passwd"))

            # Start ephemeral server bound with this local media lib to verify 206 Range + X-Forwarded-For 403 block
            bound_cls = type("TestLocalMediaHandler", (FeedRequestHandler,), {"allow_local_test": True, "local_media_lib": lib})
            srv = ThreadingHTTPServer(("127.0.0.1", 0), bound_cls)
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                req_ok = urllib.request.Request(f"http://127.0.0.1:{port}/api/local-media/stream?id={token}", headers={"Range": "bytes=0-15"})
                with urllib.request.urlopen(req_ok, timeout=4) as r:
                    self.assertEqual(r.status, 206)
                    self.assertEqual(r.read(), mp3_bytes[:16])
                req_fwd = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/local-media/stream?id={token}",
                    headers={"X-Forwarded-For": "203.0.113.5"},
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx_err:
                    urllib.request.urlopen(req_fwd, timeout=4)
                self.assertEqual(ctx_err.exception.code, 403)
            finally:
                srv.shutdown()
                srv.server_close()

        # 4. Copyright reference helper + Social Relay hard block on local media URLs
        fake_mb_rec = json.dumps({
            "recordings": [{"id": "rec-42", "score": 95, "title": "Ensley", "artist-credit": [{"name": "Pink Siifu"}]}]
        }).encode("utf-8")
        with patch("feed_server.fetch_url_bytes", return_value=(fake_mb_rec, "application/json", "https://musicbrainz.org/ws/2/recording/")):
            cp = check_copyright_reference("Pink Siifu - Ensley")
        self.assertTrue(cp["matched"])
        self.assertIn("MusicBrainz", cp["suggestedLinks"][0]["label"])
        with tempfile.TemporaryDirectory() as td:
            st = SocialStore(Path(td) / "soc.sqlite3")
            with self.assertRaises(ValueError):
                st.create_post({
                    "kind": "comment",
                    "targetUrl": "https://example.org/post",
                    "authorName": "Niklas",
                    "bodyText": "Check /api/local-media/stream?id=0123456789abcdef",
                    "pubKey": "x",
                    "sig": "y",
                    "createdAt": int(time.time()),
                })

    def test_v74_tag_quality_control_and_exact_audio_durations(self):
        import struct
        from feed_server import (
            _canonicalize_auto_tag,
            _parse_duration_str,
            _read_local_audio_duration,
            extract_content_tags,
            parse_rss_or_atom,
        )

        # 1. Automated tag quality control: canonicalizes variants & never splits #hip + #hop
        self.assertEqual(_canonicalize_auto_tag("hiphop"), "hip-hop")
        self.assertEqual(_canonicalize_auto_tag("Hip Hop"), "hip-hop")
        self.assertEqual(_canonicalize_auto_tag("lofi"), "lo-fi")
        self.assertEqual(_canonicalize_auto_tag("dnb"), "drum-and-bass")
        self.assertEqual(_canonicalize_auto_tag("hip"), "")
        self.assertEqual(_canonicalize_auto_tag("hop"), "")
        tags, _ = extract_content_tags("Underground Hip Hop Tape", "Lo-Fi beats & HipHop vinyl session", "example.org", existing_tags=["hiphop", "hip", "hop", "lo fi"])
        self.assertIn("hip-hop", tags)
        self.assertIn("lo-fi", tags)
        self.assertNotIn("hip", tags)
        self.assertNotIn("hop", tags)
        self.assertEqual(tags.count("hip-hop"), 1)

        # 2. Honest duration parser for RSS podcasts & local FLAC / WAV files (zero fake 3:00/4:00!)
        self.assertEqual(_parse_duration_str("1:04:22"), 3862)
        self.assertEqual(_parse_duration_str("04:15"), 255)
        self.assertEqual(_parse_duration_str("185"), 185)
        self.assertEqual(_parse_duration_str(""), 0)

        rss_pod = """<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>Radio</title>
          <item>
            <title>Deep Tape Episode</title>
            <link>https://example.org/ep1</link>
            <itunes:duration>42:18</itunes:duration>
            <enclosure url="https://example.org/ep1.mp3" type="audio/mpeg" length="5000000" />
          </item>
          <item>
            <title>No Duration Episode</title>
            <link>https://example.org/ep2</link>
            <enclosure url="https://example.org/ep2.mp3" type="audio/mpeg" length="1000000" />
          </item>
        </channel></rss>"""
        parsed = parse_rss_or_atom(rss_pod, "https://example.org/rss.xml")
        self.assertEqual(parsed["cards"][0]["blocks"][0]["durationSec"], 2538)
        self.assertEqual(parsed["cards"][1]["blocks"][0]["durationSec"], 0)

        # 3. Exact pure-Python WAV & FLAC STREAMINFO duration parsing
        with tempfile.TemporaryDirectory() as td:
            # 10-second 44100 Hz 16-bit stereo WAV header (byte_rate = 176400, data = 1764000)
            wav_p = Path(td) / "test.wav"
            fmt_chunk = struct.pack("<4sIHHIIHH", b"fmt ", 16, 1, 2, 44100, 176400, 4, 16)
            data_chunk = struct.pack("<4sI", b"data", 1764000) + b"\x00" * 32
            wav_bytes = b"RIFF" + struct.pack("<I", 4 + len(fmt_chunk) + len(data_chunk)) + b"WAVE" + fmt_chunk + data_chunk
            wav_p.write_bytes(wav_bytes)
            self.assertEqual(_read_local_audio_duration(wav_p, len(wav_bytes)), 10)

            # 123-second 44100 Hz FLAC STREAMINFO header (total_samples = 123 * 44100 = 5424300)
            flac_p = Path(td) / "test.flac"
            sr = 44100
            total_samples = 123 * sr
            val64 = (sr << 44) | (1 << 41) | (15 << 36) | total_samples
            si = b"\x00" * 10 + val64.to_bytes(8, "big") + b"\x00" * 16
            flac_bytes = b"fLaC" + bytes([0x80]) + (34).to_bytes(3, "big") + si
            flac_p.write_bytes(flac_bytes)
            self.assertEqual(_read_local_audio_duration(flac_p, len(flac_bytes)), 123)

    def test_v75_multi_edition_dedupe(self):
        from feed_server import _card_dedupe_keys, _merge_duplicate_cards, _card_source_key

        discogs_card = {
            "id": "dg-1",
            "adapterId": "discogs",
            "cluster": "Discogs",
            "title": "Pink Siifu — Oatmeal",
            "author": "Pink Siifu",
            "format": "audio",
            "meta": "Discogs · 2018",
            "body": "Vinyl pressing",
            "tags": ["hip-hop"],
            "blocks": [{"type": "text", "text": "Discogs release"}],
            "outgoingLinks": [{"id": "l1", "label": "Discogs", "url": "https://www.discogs.com/release/12345"}],
        }
        bandcamp_card = {
            "id": "bc-1",
            "adapterId": "bandcamp",
            "cluster": "Bandcamp",
            "title": "Oatmeal",
            "author": "Pink Siifu",
            "format": "audio",
            "meta": "Bandcamp",
            "body": "Full stream on Bandcamp",
            "coverImage": "https://f4.bcbits.com/img/a123_10.jpg",
            "tags": ["bandcamp", "experimental"],
            "blocks": [
                {"type": "audio", "label": "Oatmeal", "audioUrl": "https://t4.bcbits.com/stream/oatmeal.mp3", "adapterId": "bandcamp", "durationSec": 142},
            ],
            "outgoingLinks": [{"id": "l2", "label": "Bandcamp", "url": "https://pinksiifu.bandcamp.com/track/oatmeal"}],
        }
        audius_card = {
            "id": "au-1",
            "adapterId": "audius",
            "cluster": "Audius",
            "title": "Pink Siifu - Oatmeal",
            "author": "Audius",
            "format": "audio",
            "meta": "Audius",
            "tags": ["audius"],
            "blocks": [
                {"type": "audio", "label": "Oatmeal", "audioUrl": "https://discovery.audius.co/v1/tracks/99/stream", "adapterId": "audius", "durationSec": 142},
            ],
            "outgoingLinks": [{"id": "l3", "label": "Audius", "url": "https://audius.co/pinksiifu/oatmeal"}],
        }
        self.assertEqual(_card_source_key(bandcamp_card), "bandcamp")
        self.assertTrue(set(_card_dedupe_keys(discogs_card)) & set(_card_dedupe_keys(bandcamp_card)))
        self.assertTrue(set(_card_dedupe_keys(discogs_card)) & set(_card_dedupe_keys(audius_card)))

        merged = _merge_duplicate_cards(dict(discogs_card), bandcamp_card)
        merged = _merge_duplicate_cards(merged, audius_card)
        ed_keys = [e["sourceKey"] for e in merged.get("editions", [])]
        self.assertEqual(ed_keys, ["discogs", "bandcamp", "audius"])
        self.assertEqual(merged.get("activeEditionKey"), "bandcamp")
        bc_ed = next(e for e in merged["editions"] if e["sourceKey"] == "bandcamp")
        self.assertEqual(len(bc_ed["audioBlocks"]), 1)
        self.assertEqual(bc_ed["coverImage"], "https://f4.bcbits.com/img/a123_10.jpg")
        self.assertEqual(len(merged.get("outgoingLinks", [])), 3)

    def test_v77_srt_to_vtt_and_cowatch_rooms(self):
        from feed_server import _srt_to_vtt, CoWatchStore

        # 1. SRT -> WebVTT conversion + script tag sanitization
        srt_sample = "1\r\n00:00:01,250 --> 00:00:04,500\r\nHello <i>World</i><script>alert(1)</script>\r\n\r\n2\r\n00:00:05,000 --> 00:00:08,100\r\nSecond cue\r\n"
        vtt = _srt_to_vtt(srt_sample)
        self.assertTrue(vtt.startswith("WEBVTT\n\n"))
        self.assertIn("00:00:01.250 --> 00:00:04.500", vtt)
        self.assertIn("Hello <i>World</i>", vtt)
        self.assertNotIn("<script", vtt)
        self.assertNotIn("alert(1)", vtt)

        # 2. CoWatchStore: create room (blocks local-media loopback URLs!), sync playback, add timestamped note, peer count & leave
        store = CoWatchStore()
        room = store.create_room({
            "peer": "Niklas",
            "mode": "video",
            "cardTitle": "Archive Documentary 1974",
            "mediaUrl": "/api/local-media/stream?id=secret",
            "playing": False,
            "positionSec": 12.5,
        })
        rid = room["roomId"]
        self.assertTrue(rid.startswith("cw-"))
        self.assertEqual(room["mediaUrl"], "")  # Local media strictly blocked from shared Co-Watch rooms!
        self.assertEqual(room["peerCount"], 1)

        # Second peer joins + host syncs playback & drops a timestamped note
        snap2 = store.get_room(rid, peer="Mina")
        self.assertEqual(snap2["peerCount"], 2)
        synced = store.sync_room(rid, {
            "peer": "Niklas",
            "playing": True,
            "positionSec": 45.0,
            "audioOnly": True,
            "note": "Gute Bassline ab hier",
            "atSec": 45,
        })
        self.assertTrue(synced["playing"])
        self.assertTrue(synced["audioOnly"])
        self.assertGreaterEqual(synced["positionSec"], 45.0)
        self.assertEqual(len(synced["notes"]), 1)
        self.assertEqual(synced["notes"][0]["text"], "Gute Bassline ab hier")
        self.assertEqual(synced["notes"][0]["atSec"], 45)

        self.assertTrue(store.leave_room(rid, peer="Mina"))
        snap3 = store.get_room(rid)
        self.assertEqual(snap3["peerCount"], 1)

    def test_v79_smart_feed_url_resolution(self):
        from feed_server import resolve_smart_feed_url, extract_youtube_channel_feed_from_html

        # 1. Reddit shorthand & full URL -> /.rss
        self.assertEqual(resolve_smart_feed_url("r/synthesizers")[0], "https://www.reddit.com/r/synthesizers/.rss")
        self.assertEqual(resolve_smart_feed_url("https://www.reddit.com/r/modular/")[0], "https://www.reddit.com/r/modular/.rss")

        # 2. Mastodon / Fediverse handle & profile URL -> .rss
        self.assertEqual(resolve_smart_feed_url("@gargron@mastodon.social")[0], "https://mastodon.social/@gargron.rss")
        self.assertEqual(resolve_smart_feed_url("https://chaos.social/@niklas")[0], "https://chaos.social/@niklas.rss")

        # 3. YouTube channel ID -> official zero-key Atom feed
        self.assertEqual(
            resolve_smart_feed_url("https://www.youtube.com/channel/UC1234567890abcdef")[0],
            "https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890abcdef",
        )
        # YouTube @handle HTML externalId extraction -> official zero-key Atom feed
        yt_html = '<html><script>var ytInitialData={"metadata":{"channelMetadataRenderer":{"externalId":"UC_XyZ9876543210"}}};</script></html>'
        self.assertEqual(
            extract_youtube_channel_feed_from_html(yt_html),
            "https://www.youtube.com/feeds/videos.xml?channel_id=UC_XyZ9876543210",
        )

        # 4. GitHub repo -> releases.atom fallback
        u_gh, fb_gh = resolve_smart_feed_url("https://github.com/aethelnet/aethelnet-node")
        self.assertEqual(u_gh, "https://github.com/aethelnet/aethelnet-node")
        self.assertEqual(fb_gh, "https://github.com/aethelnet/aethelnet-node/releases.atom")

    def test_v80c_match_audio_discogs_and_youtube(self):
        from unittest import mock
        import feed_server as fs

        # 1. Token-overlap guard rejects unrelated audio hits and accepts genuine matches
        self.assertTrue(fs._query_tokens_overlap("Burial Untrue", "Burial - Untrue (Full Album)"))
        self.assertFalse(fs._query_tokens_overlap("Burial Untrue", "Lo-Fi Beats Study Mix"))

        # 2. Discogs release with empty videos falls back cleanly to master_id videos and returns multi-track videoBlock
        def fake_fetch(url, **kwargs):
            if "/releases/999001" in url:
                return json.dumps({"id": 999001, "master_id": 11772, "videos": []}).encode("utf-8"), "application/json", url
            if "/masters/11772" in url:
                self.assertIn("Discogs token=dg_test_tok", (kwargs.get("extra_headers") or {}).get("Authorization", ""))
                return json.dumps({
                    "id": 11772,
                    "videos": [
                        {"uri": "https://www.youtube.com/watch?v=RLuep5Iwf0U", "title": "Untitled", "duration": 40, "embed": True},
                        {"uri": "https://www.youtube.com/watch?v=PzYrr7K1dvU", "title": "Archangel", "duration": 241, "embed": True},
                    ],
                }).encode("utf-8"), "application/json", url
            raise AssertionError(f"Unexpected URL: {url}")

        with mock.patch.object(fs, "_adapter_local_media", return_value=[]), \
             mock.patch.object(fs, "fetch_url_bytes", side_effect=fake_fetch):
            res = fs.match_audio_for_query(
                "Burial - Untrue",
                source_url="https://www.discogs.com/release/999001-Burial-Untrue",
                keys={"discogs": "dg_test_tok"},
            )
            self.assertTrue(res["ok"])
            self.assertEqual(res["adapter"], "discogs")
            self.assertEqual(res["trackCount"], 2)
            vb = res["videoBlock"]
            self.assertEqual(vb["provider"], "youtube")
            # Prefers full-length track (>=45s) as primary track
            self.assertEqual(vb["videoId"], "PzYrr7K1dvU")
            self.assertEqual(len(vb["tracks"]), 2)

        # 3. Non-Discogs card falls back cleanly to YouTube Data API v3 when keys.youtube is supplied
        fake_yt_cards = [{
            "title": "The The - Uncertain Smile",
            "author": "The The",
            "coverImage": "/api/proxy/image?url=x",
            "blocks": [{"type": "video", "provider": "youtube", "videoId": "5bErFXjUGvQ", "embedUrl": "https://www.youtube-nocookie.com/embed/5bErFXjUGvQ?rel=0", "label": "Uncertain Smile"}],
        }]
        with mock.patch.object(fs, "_adapter_local_media", return_value=[]), \
             mock.patch.object(fs, "_adapter_audius", return_value=[]), \
             mock.patch.object(fs, "_adapter_youtube", return_value=fake_yt_cards) as m_yt:
            res_yt = fs.match_audio_for_query(
                "The The - Uncertain Smile",
                source_url="https://musicbrainz.org/release/abc",
                keys={"youtube": "yt_test_key"},
            )
            self.assertTrue(res_yt["ok"])
            self.assertEqual(res_yt["adapter"], "youtube")
            self.assertEqual(res_yt["videoBlock"]["videoId"], "5bErFXjUGvQ")
            self.assertTrue(m_yt.called)


class ContextPortalAndGraphDiveTests(unittest.TestCase):
    def setUp(self):
        import feed_server as _fs
        from unittest import mock as _mock
        self.fs = _fs
        self.mock = _mock

    def test_parse_context_spec_deterministic_negations_and_short_portal(self):
        fs = self.fs
        spec = fs.parse_context_spec(
            "Pink Siifu, Billy Woods, poetry — kein trap, ohne autotune",
        )
        self.assertFalse(spec["isLongForm"])
        self.assertIn("Pink Siifu", spec["anchors"])
        self.assertIn("Billy Woods", spec["anchors"])
        self.assertIn("poetry", spec["includeTags"])
        self.assertIn("trap", spec["excludeTags"])
        self.assertIn("autotune", spec["excludeTags"])
        # Negated tokens must NEVER leak back into anchors or includeTags
        self.assertNotIn("trap", [a.lower() for a in spec["anchors"]])
        self.assertNotIn("autotune", [a.lower() for a in spec["anchors"]])
        self.assertNotIn("trap", spec["includeTags"])
        self.assertNotIn("autotune", spec["includeTags"])

        # Shorthand -# / ! negations must NOT break hyphenated terms like lo-fi / hip-hop
        spec2 = fs.parse_context_spec(
            "Pink Siifu + Alva Noto #lo-fi #hip-hop -#trap !auto-tune",
        )
        self.assertIn("Pink Siifu", spec2["anchors"])
        self.assertIn("Alva Noto", spec2["anchors"])
        self.assertIn("lo-fi", spec2["includeTags"])
        self.assertIn("hip-hop", spec2["includeTags"])
        self.assertIn("trap", spec2["excludeTags"])
        self.assertIn("autotune", spec2["excludeTags"])
        self.assertNotIn("fi", spec2["excludeTags"])
        self.assertNotIn("hop", spec2["excludeTags"])

    def test_parse_context_spec_long_form_guardrail_caps_tags(self):
        fs = self.fs
        long_essay = (
            "Gestern Abend lief ein langer französischer Radiomix mit warmem Bandrauschen "
            "und zwischendurch redeten die Moderatoren ruhig über unabhängige Plattenläden, "
            "kulturelle Archive, alte Kassetten, Poesieabende in Paris und langsame Hörgewohnheiten. "
            "Genau dieses Tempo fehlt modernen Feeds völlig, weil alles auf kurze Klicks getrimmt ist. "
            "Hier geht es um geduldiges Zuhören statt Hektik #poetry -#trap"
        )
        spec = fs.parse_context_spec(long_essay, title="Pink Siifu & Radio")
        self.assertTrue(spec["isLongForm"])
        self.assertLessEqual(len(spec["anchors"]), fs.CTX_MAX_ANCHORS)
        self.assertLessEqual(len(spec["includeTags"]), fs.CTX_MAX_INCLUDE)
        self.assertEqual(spec["includeTags"], ["poetry"])
        self.assertEqual(spec["excludeTags"], ["trap"])

    def test_exclude_tag_word_boundary_precision(self):
        fs = self.fs
        self.assertTrue(fs._card_hits_exclude_tags({"title": "Hard Trap Beat 2026", "tags": []}, ["trap"]))
        self.assertTrue(fs._card_hits_exclude_tags({"title": "Vocal Auto-Tune Session", "tags": []}, ["autotune"]))
        self.assertFalse(fs._card_hits_exclude_tags({"title": "Bootstrap CSS & Leather Strap", "tags": ["design"]}, ["trap"]))

    def test_context_dive_silent_graph_bridges_and_hard_exclusion(self):
        fs = self.fs
        mock = self.mock
        def fake_mb(anchor, allow_local_test=False):
            al = anchor.lower()
            if "pink siifu" in al:
                return {
                    "artist": "Pink Siifu",
                    "tags": ["experimental", "abstract-hip-hop", "spoken-word", "jazz-rap", "noise"],
                    "collaborators": ["Turich Benjy", "Ahwlee"],
                    "labels": ["Dynamite Hill"],
                }
            if "billy woods" in al:
                return {
                    "artist": "Billy Woods",
                    "tags": ["abstract-hip-hop", "experimental", "underground-hip-hop", "poetry"],
                    "collaborators": ["ELUCID"],
                    "labels": ["Backwoodz Studioz"],
                }
            return {"artist": anchor, "tags": [], "collaborators": [], "labels": []}

        def mk(cid, aid, title, author, body, tags, playable=True):
            blocks = [{"type": "audio", "audioUrl": f"https://example.com/{cid}.mp3", "label": title}] if playable else [{"type": "text", "text": body}]
            return {
                "id": cid,
                "adapterId": aid,
                "cluster": aid,
                "title": title,
                "author": author,
                "body": body,
                "tags": tags,
                "blocks": blocks,
            }

        fake_handlers = {
            "bandcamp": lambda q, lim, keys, allow_local_test=False: (
                [mk("bc-collab", "bandcamp", "Turich Benjy - Black Sand", "Turich Benjy", "Spoken word & jazz tape", ["spoken-word", "jazz"])]
                if "turich" in q.lower()
                else [
                    mk("bc-trap", "bandcamp", "Pink Siifu Type Trap Beat", "BeatMaker", "Hard trap autotune", ["trap", "autotune"]),
                    mk("bc-bigrube", "bandcamp", "Pink Siifu ft. Big Rube - Poetry Tape", "Pink Siifu", "Spoken poetry interlude", ["poetry", "hip-hop"]),
                ]
            ),
            "audius": lambda q, lim, keys, allow_local_test=False: [
                mk("au-woods", "audius", "Billy Woods - Spoken Shadows", "Billy Woods", "Abstract poetry bars", ["poetry", "abstract-hip-hop"]),
            ],
            "mixcloud": lambda q, lim, keys, allow_local_test=False: [
                mk("mx-both", "mixcloud", "Paris Late Radio: Pink Siifu & Billy Woods Special", "Radio Nova", "60 min French radio mix with poetry", ["radio-mix", "poetry"]),
            ],
            "arena": lambda q, lim, keys, allow_local_test=False: [
                mk("ar-board", "arena", "Spoken Word & Experimental Hip-Hop", "Curator", "Pink Siifu & Billy Woods references", ["poetry", "experimental"], playable=False),
            ],
            "openlibrary": lambda q, lim, keys, allow_local_test=False: [
                mk("ol-poem", "openlibrary", "Black Poetry & Jazz Rhythms", "Amiri Baraka", "Selected poetry & spoken essays", ["poetry", "books"], playable=False),
            ],
            "archive_audio": lambda q, lim, keys, allow_local_test=False: [
                mk("ia-rec", "archive_audio", "Spoken Poetry Reading 1974", "Archive", "Live poetry tape", ["poetry", "spoken-word"]),
            ],
        }

        with mock.patch.object(fs, "_fetch_musicbrainz_graph_neighbors", side_effect=fake_mb), \
             mock.patch.dict(fs.ADAPTER_HANDLERS, fake_handlers, clear=False):
            res = fs.context_dive_for_card(
                body="Pink Siifu, Billy Woods, #poetry -#trap -#autotune",
                depth=1,
                limit=10,
            )

        self.assertTrue(res["ok"])
        # Hard exclusion: bc-trap MUST be deterministically dropped!
        ids = [c["id"] for c in res["cards"]]
        self.assertNotIn("bc-trap", ids)
        self.assertGreaterEqual(res["filteredOutCount"], 1)
        # Inferred ghost tags must be <= 3 and prefer intersection tags!
        inf = res["spec"]["inferredTags"]
        self.assertLessEqual(len(inf), fs.CTX_MAX_INFERRED)
        self.assertIn("abstract-hip-hop", inf)
        self.assertNotIn("trap", inf)
        # Dual-anchor intersection (mx-both), 1-hop collab (bc-collab), and cross-medium poetry leap (ol-poem) present!
        self.assertIn("mx-both", ids)
        self.assertIn("bc-collab", ids)
        self.assertIn("ol-poem", ids)
        # Every card carries an honest bridgeReason!
        for c in res["cards"]:
            self.assertTrue(bool(c.get("bridgeReason")))

    def test_v82a_highres_srcset_gallery_and_embedded_iframe_distiller(self):
        fs = self.fs
        html_doc = """
        <html><head>
          <title>Studio Behance Portfolio — Concrete &amp; Sound</title>
          <meta property="og:site_name" content="Studio Archive" />
        </head><body>
          <nav>Cookie Banner Menu</nav>
          <article>
            <h1>Concrete &amp; Sound</h1>
            <p>A long emotional backstory about studio coffee and late nights in Lyon before the exhibition opened.</p>
            <iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ"></iframe>
            <figure>
              <img src="/thumb_small.jpg" srcset="/img1_400.jpg 400w, /img1_1600.jpg 1600w" alt="Sculpture I" />
            </figure>
            <picture>
              <source srcset="/img2_800.webp 800w, /img2_2400.webp 2400w" type="image/webp" />
              <img src="/img2_fallback.jpg" alt="Sculpture II" />
            </picture>
            <img data-original="/img3_full.png" alt="Exhibition Hall" />
          </article>
        </body></html>
        """
        res = fs.distill_html_to_card(html_doc, "https://example.org/projects/concrete-sound")
        card = res["card"]
        blocks = card["blocks"]
        # 1. Extracted embedded YouTube iframe directly into ad-free nocookie video block
        vids = [b for b in blocks if b.get("type") == "video"]
        self.assertEqual(len(vids), 1)
        self.assertEqual(vids[0]["videoId"], "dQw4w9WgXcQ")
        self.assertIn("youtube-nocookie.com/embed/dQw4w9WgXcQ", vids[0]["embedUrl"])
        # 2. Picked highest-res srcset candidates & preserved alt captions inside gallery
        gals = [b for b in blocks if b.get("type") == "gallery"]
        self.assertEqual(len(gals), 1)
        img_urls = [it["imageUrl"] for it in gals[0]["items"]]
        self.assertTrue(any("img1_1600.jpg" in u for u in img_urls), img_urls)
        self.assertTrue(any("img2_2400.webp" in u for u in img_urls), img_urls)
        self.assertTrue(any("img3_full.png" in u for u in img_urls), img_urls)
        self.assertTrue(any(it.get("caption") == "Sculpture I" for it in gals[0]["items"]))

        # 3. Direct Mixcloud URL distills cleanly to playable Mixcloud widget block
        mc = fs.distill_html_to_card(
            "<html><head><title>Radio Nova — Pink Siifu Special</title></head><body></body></html>",
            "https://www.mixcloud.com/radionova/pink-siifu-special/",
        )["card"]
        mc_vids = [b for b in mc["blocks"] if b.get("provider") == "mixcloud"]
        self.assertEqual(len(mc_vids), 1)
        self.assertIn("player-widget.mixcloud.com", mc_vids[0]["embedUrl"])

    def test_v82c_relevance_filter_and_editorial_context_dive(self):
        fs = self.fs
        # 1. Relevance filter rejects off-topic PeerTube hits ("Rihanna - Cake" for "Spritpreisbremse")
        self.assertFalse(fs._query_matches_text("Spritpreisbremse", "Rihanna - Birthday Cake Official Video"))
        self.assertTrue(fs._query_matches_text("Spritpreisbremse", "Comeback der Margendeckel auf #Sprit dringend notwendig"))
        self.assertTrue(fs._query_matches_text("Mietpreisbremse", "Mietpreisbremse: Was bringt das jetzt?"))

        # 2. Diving into a Tagesschau news article stays editorial (never fires Bandcamp/Mixcloud/Audius!)
        called_adapters: list[str] = []
        orig_handlers = dict(fs.ADAPTER_HANDLERS)
        try:
            def _spy(name):
                def _fn(query, limit, keys, *, allow_local_test=False):
                    called_adapters.append(name)
                    return [{
                        "id": f"{name}-1",
                        "title": f"{name} Hintergrund: {query}",
                        "body": "Analyse",
                        "tags": [name],
                        "adapterId": name,
                    }]
                return _fn
            for k in list(fs.ADAPTER_HANDLERS.keys()):
                fs.ADAPTER_HANDLERS[k] = _spy(k)
            res = fs.context_dive_for_card(
                title="Debatte über Spritpreisbremse im Bundestag",
                body="Kurzer RSS-Teasertext zur Energiepolitik.",
                author="tagesschau.de",
                card_format="text",
                card_source="https://www.tagesschau.de/wirtschaft/spritpreisbremse-101.html",
                tags=["news", "wirtschaft"],
                depth=1,
                limit=8,
            )
        finally:
            fs.ADAPTER_HANDLERS.clear()
            fs.ADAPTER_HANDLERS.update(orig_handlers)

        self.assertEqual(res["spec"].get("domainMode"), "editorial")
        self.assertNotIn("bandcamp", called_adapters)
        self.assertNotIn("mixcloud", called_adapters)
        self.assertNotIn("audius", called_adapters)
        self.assertTrue(any(a in called_adapters for a in ("openlibrary", "arxiv", "peertube")))

    def test_v82f_inline_prose_links_preserved_and_xss_stripped(self):
        fs = self.fs
        html_doc = """
        <html><head><title>Inline Link Test</title></head><body><article>
          <p>Die neue <a href="/studie/energie-2026.html">Energie-Studie 2026</a> zeigt spannende Effekte,
             waehrend <a href="javascript:alert(1)">boeser Klick</a> und
             <a href="https://twitter.com/intent/tweet?text=hi">Tweet</a> sicher entschaerft werden.</p>
        </article></body></html>
        """
        card = fs.distill_html_to_card(html_doc, "https://example.org/news/artikel")["card"]
        txt_blocks = [b["text"] for b in card["blocks"] if b.get("type") == "text"]
        joined = " ".join(txt_blocks)
        self.assertIn("[Energie-Studie 2026](https://example.org/studie/energie-2026.html)", joined)
        self.assertNotIn("javascript:", joined)
        self.assertNotIn("twitter.com/intent", joined)

    def test_v84_media_formats_pass_mp4_audio_main_images_bandcamp_json_and_arxiv_fallback(self):
        fs = self.fs
        # 1. ArticleDistiller extracts ARD/Tagesschau progressive MP4 + JSON-LD AudioObject + scopes images to <article>!
        html_doc = """
        <html><head>
          <title>Tagesschau Video &amp; Audio Report</title>
          <script type="application/ld+json">
            {"@type": "AudioObject", "contentUrl": "https://cdn.example.org/audio/dlf-beitrag.mp3"}
          </script>
        </head><body>
          <aside class="related-stories"><img src="https://cdn.example.org/teaser-junk.jpg" alt="Teaser" /></aside>
          <article>
            <img src="https://cdn.example.org/main-photo.jpg" alt="Hauptbild" />
            <div data-config='{"url":"https://tagesschau-progressive.ard-mcdn.de/video/2026/TV-test.webxl.h264.mp4"}'></div>
            <p>Ausfuehrlicher Bericht direkt aus dem Hauptartikel mit Video und Audio-Spur.</p>
          </article>
          <div class="footer-teasers"><img src="https://cdn.example.org/sidebar-unrelated.jpg" alt="Sidebar" /></div>
        </body></html>
        """
        card = fs.distill_html_to_card(html_doc, "https://www.tagesschau.de/inland/test-100.html")["card"]
        vids = [b for b in card["blocks"] if b.get("type") == "video"]
        auds = [b for b in card["blocks"] if b.get("type") == "audio"]
        imgs = [b.get("imageUrl", "") for b in card["blocks"] if b.get("type") == "image"]
        self.assertEqual(len(vids), 1)
        self.assertIn("TV-test.webxl.h264.mp4", vids[0]["videoUrl"])
        self.assertEqual(len(auds), 1)
        self.assertIn("dlf-beitrag.mp3", auds[0]["audioUrl"])
        # Only main-photo is kept — related/sidebar thumbnails are excluded!
        self.assertEqual(len(imgs), 1)
        self.assertIn("main-photo.jpg", imgs[0])

        # 2. Bandcamp fuzzysearch JSON handles Bandcamp's doubled-origin URL bug & builds crisp art cover
        fake_bc_json = json.dumps({
            "results": [{
                "type": "a",
                "name": "NEGRO",
                "band_name": "Pink Siifu",
                "url": "https://ronee.bandcamp.comhttps://ronee.bandcamp.com/album/negro",
                "art_id": 1062361932,
                "tag_names": ["experimental", "hip-hop"],
                "location": "Los Angeles",
            }]
        }).encode("utf-8")
        orig_fetch = fs.fetch_url_bytes
        try:
            def _mock_fetch(url, *args, **kwargs):
                if "bandcamp.com/api/fuzzysearch" in url:
                    return fake_bc_json, "application/json", url
                if "export.arxiv.org" in url:
                    raise TimeoutError("simulated arxiv timeout")
                if "api.crossref.org" in url:
                    cr_json = json.dumps({"message": {"items": [{
                        "title": ["Liquid Time-Constant Networks"],
                        "URL": "https://doi.org/10.1000/ltc",
                        "author": [{"given": "Ramin", "family": "Hasani"}],
                        "issued": {"date-parts": [[2021]]},
                    }]}}).encode("utf-8")
                    return cr_json, "application/json", url
                return orig_fetch(url, *args, **kwargs)
            fs.fetch_url_bytes = _mock_fetch
            bc_cards = fs._adapter_bandcamp("pink siifu", 2, {}, allow_local_test=True)
            self.assertEqual(len(bc_cards), 1)
            self.assertEqual(bc_cards[0]["outgoingLinks"][0]["url"], "https://ronee.bandcamp.com/album/negro")
            self.assertIn("a1062361932_10.jpg", bc_cards[0]["coverImage"])

            ax_cards = fs._adapter_arxiv("liquid neural", 2, {}, allow_local_test=True)
            self.assertEqual(len(ax_cards), 1)
            self.assertIn("Liquid Time-Constant Networks", ax_cards[0]["title"])
        finally:
            fs.fetch_url_bytes = orig_fetch

    def test_v95_epistemic_classifier_tiers_and_primary_evidence(self):
        fs = self.fs
        # 1. Peer-reviewed DOI / Nature source
        e_peer = fs.classify_epistemic_source(
            url="https://www.nature.com/articles/s41586-024-07123-x",
            title="Global demographic projections",
            body="See https://doi.org/10.1038/s41586-024-07123-x for dataset.",
        )
        self.assertEqual(e_peer["tier"], "peer_reviewed")
        self.assertEqual(e_peer["labelDe"], "Peer-Reviewed")
        self.assertIn("10.1038/s41586-024-07123-x", e_peer["dois"])
        self.assertGreaterEqual(e_peer["primaryEvidenceCount"], 1)

        # 2. arXiv preprint
        e_pre = fs.classify_epistemic_source(
            url="https://arxiv.org/abs/2402.12345v2",
            title="Sparse Attention Models",
        )
        self.assertEqual(e_pre["tier"], "preprint")
        self.assertIn("2402.12345v2", e_pre["arxivIds"])

        # 3. Primary statistical data agency (UN / OWID)
        e_data = fs.classify_epistemic_source(
            url="https://population.un.org/wpp/Download/Standard/Population/",
            title="World Population Prospects 2024",
        )
        self.assertEqual(e_data["tier"], "primary_data")

        # 4. Press article linking 1 peer-reviewed DOI primary source
        e_press = fs.classify_epistemic_source(
            url="https://www.tagesschau.de/wissen/demografie-100.html",
            title="Bevölkerungsentwicklung laut neuer Analyse",
            body="Die zugrundeliegende [Lancet-Studie](https://doi.org/10.1016/S0140-6736(20)30677-2) zeigt langfristige Trends.",
        )
        self.assertEqual(e_press["tier"], "press")
        self.assertEqual(e_press["linkedPrimaryCount"], 1)
        self.assertEqual(e_press["primaryEvidenceLinks"][0]["tier"], "peer_reviewed")

        # 5. Unverified opinion blog with 0 primary links + framing-stripped OpenAlex query
        e_blog = fs.classify_epistemic_source(
            url="https://random-take.substack.com/p/global-white-population",
            title="Global White Population to Plummet to a Single Digit",
            body="Hot take with zero citations.",
        )
        self.assertEqual(e_blog["tier"], "opinion_blog")
        self.assertEqual(e_blog["linkedPrimaryCount"], 0)
        self.assertEqual(e_blog["primaryEvidenceCount"], 0)

        q = fs._build_factual_verify_query(
            title="Global White Population to Plummet to a Single Digit",
            body="",
            tags=["demography"],
        )
        q_low = q.lower()
        self.assertIn("global", q_low)
        self.assertIn("population", q_low)
        self.assertIn("demograph", q_low)
        self.assertIn("projections", q_low)
        self.assertNotIn("plummet", q_low)
        self.assertNotIn("single", q_low)
        self.assertNotIn("digit", q_low)

    def test_v95_verify_claim_openalex_retraction_citations_and_endpoint(self):
        import threading
        import urllib.request
        from http.server import ThreadingHTTPServer

        fs = self.fs
        fake_exact = json.dumps({
            "id": "https://openalex.org/W1111111111",
            "doi": "https://doi.org/10.1000/retracted-demo",
            "title": "Flawed Demographic Extrapolation Study",
            "publication_year": 2019,
            "cited_by_count": 88,
            "referenced_works_count": 14,
            "is_retracted": True,
            "type": "article",
            "primary_location": {"source": {"display_name": "Journal of Demo Tests"}},
            "open_access": {"is_oa": True, "oa_url": "https://example.org/flawed.pdf"},
            "authorships": [{"author": {"display_name": "A. Researcher"}}],
            "abstract_inverted_index": {"A": [0], "retracted": [1], "claim": [2]},
        }).encode("utf-8")

        fake_search = json.dumps({
            "results": [
                {
                    "id": "https://openalex.org/W2222222222",
                    "doi": "https://doi.org/10.1016/S0140-6736(20)30677-2",
                    "title": "Fertility, mortality, migration, and population scenarios for 195 countries",
                    "publication_year": 2020,
                    "cited_by_count": 1420,
                    "referenced_works_count": 62,
                    "is_retracted": False,
                    "type": "article",
                    "primary_location": {"source": {"display_name": "The Lancet"}},
                    "open_access": {"is_oa": True, "oa_url": "https://www.thelancet.com/article/demo"},
                    "authorships": [{"author": {"display_name": "Stein Emil Vollset"}}],
                    "abstract_inverted_index": {"Global": [0], "fertility": [1], "scenarios": [2], "for": [3], "2100.": [4]},
                },
                {
                    "id": "https://openalex.org/W3333333333",
                    "doi": "https://doi.org/10.1000/bad-retracted",
                    "title": "Should Be Filtered Because Retracted",
                    "publication_year": 2021,
                    "cited_by_count": 500,
                    "is_retracted": True,
                    "type": "article",
                },
            ]
        }).encode("utf-8")

        orig_fetch = fs.fetch_url_bytes
        with fs._VERIFY_CACHE_LOCK:
            fs._VERIFY_CACHE.clear()
        try:
            def _mock_fetch(url, *args, **kwargs):
                if "api.openalex.org/works/https%3A%2F%2Fdoi.org%2F10.1000%2Fretracted-demo" in url:
                    return fake_exact, "application/json", url
                if "api.openalex.org/works?search=" in url:
                    return fake_search, "application/json", url
                return orig_fetch(url, *args, **kwargs)

            fs.fetch_url_bytes = _mock_fetch

            res = fs.verify_claim_via_openalex(
                title="Global Population Projections Study",
                body="Based on https://doi.org/10.1000/retracted-demo",
                url="https://example-blog.org/post-1",
                allow_local_test=True,
            )
            self.assertTrue(res["ok"])
            self.assertIsNotNone(res["exactWork"])
            self.assertTrue(res["exactWork"]["isRetracted"])
            self.assertEqual(res["exactWork"]["citedByCount"], 88)
            self.assertEqual(res["exactWork"]["abstract"], "A retracted claim")
            # Retracted work W3333333333 must be filtered out of relatedWorks!
            self.assertEqual(len(res["relatedWorks"]), 1)
            self.assertEqual(res["relatedWorks"][0]["venue"], "The Lancet")
            self.assertEqual(res["relatedWorks"][0]["citedByCount"], 1420)
            self.assertEqual(res["relatedWorks"][0]["abstract"], "Global fertility scenarios for 2100.")

            # Verify live HTTP POST /api/verify/claim route
            srv = ThreadingHTTPServer(("127.0.0.1", 0), fs.FeedRequestHandler)
            port = srv.server_address[1]
            th = threading.Thread(target=srv.serve_forever, daemon=True)
            th.start()
            try:
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/verify/claim",
                    data=json.dumps({
                        "title": "Global Population Projections Study",
                        "body": "Based on https://doi.org/10.1000/retracted-demo",
                        "url": "https://example-blog.org/post-1",
                    }).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    payload = json.loads(resp.read().decode("utf-8"))
                    self.assertTrue(payload["ok"])
                    self.assertTrue(payload["exactWork"]["isRetracted"])
                    self.assertEqual(payload["relatedWorks"][0]["venue"], "The Lancet")
            finally:
                srv.shutdown()
                srv.server_close()
        finally:
            fs.fetch_url_bytes = orig_fetch
            with fs._VERIFY_CACHE_LOCK:
                fs._VERIFY_CACHE.clear()

    def test_v96_image_proxy_resilience_and_wayback_deadlink_fallback(self):
        import threading
        import urllib.error
        import urllib.request
        from http.server import ThreadingHTTPServer

        fs = self.fs
        png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
        self.assertEqual(fs._sniff_image_mime(png_bytes), "image/png")
        self.assertEqual(fs._sniff_image_mime(b"\xff\xd8\xff\xe0" + b"\x00" * 20), "image/jpeg")

        orig_fetch = fs.fetch_url_bytes
        calls: list[dict] = []
        with fs._IMAGE_PROXY_CACHE_LOCK:
            fs._IMAGE_PROXY_CACHE.clear()
        try:
            def _mock_fetch(url, *args, **kwargs):
                hdrs = kwargs.get("extra_headers") or {}
                calls.append({"url": url, "headers": dict(hdrs), "timeout": kwargs.get("timeout")})
                if "hotlink.example.org/photo.jpg" in url:
                    if not hdrs.get("Referer"):
                        raise urllib.error.HTTPError(url, 403, "Forbidden", {}, None)
                    # Return octet-stream with PNG magic bytes to verify BOTH 403 Referer retry AND magic-byte sniffing!
                    return png_bytes, "application/octet-stream", url
                if "archive.org/wayback/available" in url:
                    wb = json.dumps({
                        "archived_snapshots": {
                            "closest": {
                                "available": True,
                                "url": "http://web.archive.org/web/20250101000000/https://dead-site.example.org/post",
                                "status": "200",
                            }
                        }
                    }).encode("utf-8")
                    return wb, "application/json", url
                if "web.archive.org/web/20250101000000" in url:
                    archived_html = b"<html><head><title>Archived Road of a Morning</title></head><body><article><p>Preserved essay text from Wayback Machine.</p></article></body></html>"
                    return archived_html, "text/html; charset=utf-8", url
                if "dead-site.example.org/post" in url:
                    raise TimeoutError("timed out")
                return orig_fetch(url, *args, **kwargs)

            fs.fetch_url_bytes = _mock_fetch

            # 1. Image proxy resilience: 403 Referer retry + magic-byte MIME detection + short timeout!
            img_data, img_mime = fs.fetch_image_bytes_resilient("https://hotlink.example.org/photo.jpg", allow_local_test=True)
            self.assertEqual(img_mime, "image/png")
            self.assertEqual(img_data, png_bytes)
            self.assertEqual(len(calls), 2)
            self.assertEqual(calls[0]["timeout"], fs.IMAGE_FETCH_TIMEOUT)
            self.assertIn("https://hotlink.example.org/", calls[1]["headers"].get("Referer", ""))

            # 2. HTTP /api/web/distill dead-link fallback JSON + useWayback snapshot loading
            srv = ThreadingHTTPServer(("127.0.0.1", 0), fs.FeedRequestHandler)
            port = srv.server_address[1]
            th = threading.Thread(target=srv.serve_forever, daemon=True)
            th.start()
            try:
                req_dead = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/web/distill",
                    data=json.dumps({"url": "https://dead-site.example.org/post"}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(req_dead, timeout=5)
                self.assertEqual(ctx.exception.code, 502)
                dead_pl = json.loads(ctx.exception.read().decode("utf-8"))
                self.assertTrue(dead_pl["deadLink"])
                self.assertIn("web.archive.org/web/*/", dead_pl["waybackUrl"])

                req_wb = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/web/distill",
                    data=json.dumps({"url": "https://dead-site.example.org/post", "useWayback": True}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req_wb, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    wb_pl = json.loads(resp.read().decode("utf-8"))
                    self.assertTrue(wb_pl["ok"])
                    self.assertTrue(wb_pl["fromWayback"])
                    self.assertIn("Archived Road of a Morning", wb_pl["card"]["title"])
                    self.assertIn("Wayback ·", wb_pl["card"]["meta"])
            finally:
                srv.shutdown()
                srv.server_close()
        finally:
            fs.fetch_url_bytes = orig_fetch
            with fs._IMAGE_PROXY_CACHE_LOCK:
                fs._IMAGE_PROXY_CACHE.clear()

    def test_v98_subset_browser_catalog_and_safe_get_search(self):
        fs = self.fs
        catalog_html = """
        <html><head><title>Raster-Noton Label Archive</title></head><body>
          <form action="/search" method="get">
            <input type="hidden" name="cat" value="music" />
            <input type="search" name="q" placeholder="Search releases" />
          </form>
          <form action="/login" method="post">
            <input type="text" name="user" />
          </form>
          <main>
            <img src="https://noton.bandcamp.com/tiny-icon.png" width="32" height="32" alt="Tiny" />
            <ul class="music-grid">
              <li><a href="/album/xerrox-1"><img src="https://f4.bcbits.com/img/a101_10.jpg" /><p>Xerrox Vol. 1</p><span>Alva Noto</span></a></li>
              <li><a href="/album/xerrox-2"><img src="https://f4.bcbits.com/img/a102_10.jpg" /><p>Xerrox Vol. 2</p><span>Alva Noto</span></a></li>
              <li><a href="/album/kippschwingung"><img src="https://f4.bcbits.com/img/a103_10.jpg" /><p>Kippschwingung</p><span>Frank Bretschneider</span></a></li>
              <li><a href="/album/un-known"><img src="https://f4.bcbits.com/img/a104_10.jpg" /><p>Un-Known</p><span>Byetone</span></a></li>
              <li><a href="/album/unitxt"><img src="https://f4.bcbits.com/img/a105_10.jpg" /><p>Unitxt</p><span>Alva Noto</span></a></li>
            </ul>
            <a rel="next" href="/music?page=2">Next</a>
          </main>
        </body></html>
        """
        res = fs.distill_html_to_card(catalog_html, "https://noton.bandcamp.com/music")
        card = res["card"]
        self.assertTrue(card["isCatalogPage"])
        self.assertEqual(len(card["catalogItems"]), 5)
        self.assertEqual(card["catalogItems"][0]["title"], "Xerrox Vol. 1")
        self.assertEqual(card["catalogItems"][0]["subtitle"], "Alva Noto")
        self.assertEqual(card["catalogItems"][0]["url"], "https://noton.bandcamp.com/album/xerrox-1")
        self.assertEqual(card["catalogNextUrl"], "https://noton.bandcamp.com/music?page=2")
        self.assertIsNotNone(card["catalogSearch"])
        self.assertEqual(card["catalogSearch"]["actionUrl"], "https://noton.bandcamp.com/search")
        self.assertEqual(card["catalogSearch"]["paramName"], "q")
        self.assertEqual(card["catalogSearch"]["hiddenParams"], {"cat": "music"})
        # Tiny 32x32 icon must NOT pollute mediaImages!
        self.assertFalse(any("tiny-icon" in (m.get("imageUrl") or "") for m in card["mediaImages"]))

    def test_v115_block_d_waveform_cover_filter_lossless_and_readable_book_chapters(self):
        import feed_server as fs
        from unittest import mock

        # 1. Archive Audio: skip spectrogram/waveform-only PNG thumbnails, keep real JPEG covers, tag FLAC lossless
        fake_ia_payload = json.dumps({
            "response": {
                "docs": [
                    {
                        "identifier": "waveform-only-item",
                        "title": "Tape Drone",
                        "creator": "Mono",
                        "format": ["VBR MP3", "PNG", "Spectrogram"],
                    },
                    {
                        "identifier": "lossless-cover-item",
                        "title": "Live Studio Session",
                        "creator": "Ensemble",
                        "format": ["24bit Flac", "JPEG", "JPEG Thumb", "Spectrogram"],
                    },
                ]
            }
        }).encode("utf-8")
        with mock.patch.object(fs, "fetch_url_bytes", return_value=(fake_ia_payload, "application/json", "https://archive.org/advancedsearch.php")):
            cards = fs._adapter_archive_audio("ambient", 4, {})
        self.assertEqual(len(cards), 2)
        c_wave, c_flac = cards[0], cards[1]
        self.assertEqual(c_wave["format"], "audio")
        self.assertNotIn("coverImage", c_wave)
        self.assertFalse(any(b.get("type") == "image" for b in c_wave["blocks"]))
        self.assertEqual(c_flac["format"], "audio")
        self.assertEqual(c_flac.get("audioQuality"), "lossless")
        self.assertIn("lossless", c_flac["tags"])
        self.assertIn("/api/proxy/image?url=", c_flac.get("coverImage", ""))

        # 2. Readable book chapter chunker detects chapters as **Heading** blocks for Reader-TOC
        sample_book = (
            "CHAPTER I\n\n"
            "Als Gregor Samsa eines Morgens aus unruhigen Träumen erwachte, fand er sich verwandelt.\n\n"
            "CHAPTER II\n\n"
            "Erst in der Abenddämmerung erwachte Gregor aus seinem schweren schlafähnlichen Ohnmachtszustand.\n\n"
            "CHAPTER III\n\n"
            "Die schwere Verwundung Gregors, an der er über einen Monat litt, schien selbst den Vater zu erinnern.\n"
        )
        blocks, next_off, total = fs._parse_book_chunk_to_blocks(sample_book, offset=0)
        headings = [b["text"] for b in blocks if b["text"].startswith("**") and b["text"].endswith("**")]
        self.assertEqual(headings, ["**CHAPTER I**", "**CHAPTER II**", "**CHAPTER III**"])
        self.assertEqual(next_off, total)

    def test_v117_strict_entity_query_and_context_anchor_ranking(self):
        """Multi-word entity queries like 'billy woods' must reject single-token random hits and boost context-matching hits."""
        import feed_server as fs
        from unittest import mock
        fake_cards = [
            {
                "id": "rand-woods",
                "title": "Deep Woods in Autumn",
                "author": "Nature Photo",
                "body": "Trees and forest paths.",
                "tags": ["photo", "nature"],
                "blocks": [],
            },
            {
                "id": "rand-billy",
                "title": "Billy Piano Ballad",
                "author": "Billy Random",
                "body": "Pop rock piano ballad.",
                "tags": ["pop"],
                "blocks": [],
            },
            {
                "id": "bw-generic",
                "title": "Woods and Billy documentary",
                "author": "Archive",
                "body": "Unrelated film.",
                "tags": ["film"],
                "blocks": [],
            },
            {
                "id": "bw-segal",
                "title": "Maps",
                "author": "billy woods & Kenny Segal",
                "body": "Abstract hip-hop album produced by Kenny Segal.",
                "tags": ["hip-hop", "rap", "abstract"],
                "blocks": [],
            },
        ]
        with mock.patch.dict(fs.ADAPTER_HANDLERS, {"audius": lambda q, lim, keys, allow_local_test=False: list(fake_cards)}):
            res = fs.query_source_adapters(["audius"], "billy woods", tags=["hip-hop", "abstract"], limit_per_adapter=6)
        ids = [c["id"] for c in res["cards"]]
        self.assertNotIn("rand-woods", ids)
        self.assertNotIn("rand-billy", ids)
        self.assertEqual(ids[0], "bw-segal")
        self.assertEqual(len(ids), 2)

    def test_v120_pdf_fulltext_parser_headings_and_doi(self):
        """Open-Access PDF distiller must de-hyphenate prose, detect section headings for Reader-TOC, and extract DOI."""
        import feed_server as fs
        from unittest import mock

        sample_pdf_txt = (
            "Local-First Information Spaces for Journalists\n\n"
            "Abstract\n"
            "We examine how selective quo-\ntation with preserved context improves verification (DOI: 10.1145/3544548.3581234).\n\n"
            "1. Introduction\n"
            "Modern feeds detach claims from primary literature and erase provenance.\n\n"
            "2. Methods\n"
            "We evaluate open-access PDF distillation and context-preserving citations.\n\n"
            "Conclusion\n"
            "Primary-source resolution works reliably on open standards.\n"
        )
        with mock.patch.object(fs, "extract_pdf_text", return_value=sample_pdf_txt):
            res = fs.distill_pdf_bytes_to_card(b"%PDF-1.4 mock", "https://example.org/papers/local-first.pdf")
        card = res["card"]
        self.assertEqual(card["format"], "paper")
        self.assertEqual(card["title"], "Local-First Information Spaces for Journalists")
        self.assertEqual(card["doi"], "10.1145/3544548.3581234")
        headings = [b["text"] for b in card["blocks"] if b["text"].startswith("**") and b["text"].endswith("**")]
        self.assertEqual(headings, ["**Abstract**", "**1. Introduction**", "**2. Methods**", "**Conclusion**"])
        full_body = " ".join(b["text"] for b in card["blocks"])
        self.assertIn("quotation with preserved context", full_body)
        self.assertTrue(any("doi.org/10.1145/3544548.3581234" in l["url"] for l in card["outgoingLinks"]))

    def test_v127_wikipedia_ui_icon_image_filter(self):
        """Distiller must drop Wikipedia UI icons/flags/padlocks/amboxes while preserving real Wikimedia high-res photos & diagrams."""
        import feed_server as fs

        junk_urls = [
            "https://upload.wikimedia.org/wikipedia/commons/thumb/b/b4/Ambox_important.svg/40px-Ambox_important.svg.png",
            "https://upload.wikimedia.org/wikipedia/commons/thumb/4/4a/Commons-logo.svg/30px-Commons-logo.svg.png",
            "https://upload.wikimedia.org/wikipedia/commons/thumb/b/ba/Flag_of_Germany.svg/20px-Flag_of_Germany.svg.png",
            "https://upload.wikimedia.org/wikipedia/commons/thumb/1/1b/Semi-protection-shackle.svg/20px-Semi-protection-shackle.svg.png",
            "https://de.wikipedia.org/static/images/icons/wikipedia.png",
            "https://upload.wikimedia.org/wikipedia/commons/8/8a/Loudspeaker.svg",
            "https://upload.wikimedia.org/wikipedia/commons/thumb/f/f8/Question_book-new.svg/50px-Question_book-new.svg.png",
        ]
        for u in junk_urls:
            self.assertTrue(fs._is_ui_icon_or_junk_image(u), f"Expected junk icon to be rejected: {u}")
        self.assertTrue(fs._is_ui_icon_or_junk_image("https://example.org/pic.jpg", "noviewer"))

        good_urls = [
            "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Johannes_Gutenberg_press.jpg/800px-Johannes_Gutenberg_press.jpg",
            "https://upload.wikimedia.org/wikipedia/commons/thumb/1/12/Transformer_architecture.svg/640px-Transformer_architecture.svg.png",
            "https://example.org/media/editorial-photo-1200.jpg",
        ]
        for u in good_urls:
            self.assertFalse(fs._is_ui_icon_or_junk_image(u), f"Expected real image to be preserved: {u}")

    def test_v129_youtube_oembed_distill_title(self):
        """POST /api/web/distill on a YouTube URL must parse the real video title & channel via oEmbed with nocookie embed."""
        import threading
        import urllib.request
        from http.server import ThreadingHTTPServer
        from unittest import mock

        fs = self.fs
        fake_oembed = json.dumps({
            "title": "Dieter Rams — Less, but Better (1976 Archive Lecture)",
            "author_name": "Vitsoe Design Archive",
            "thumbnail_url": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
            "width": 480,
            "height": 270,
        }).encode("utf-8")

        def _fake_fetch(url, *args, **kwargs):
            if "youtube.com/oembed" in url:
                return fake_oembed, "application/json", url
            raise AssertionError(f"Unexpected network call: {url}")

        srv = ThreadingHTTPServer(("127.0.0.1", 0), fs.FeedRequestHandler)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            with mock.patch.object(fs, "fetch_url_bytes", side_effect=_fake_fetch):
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/web/distill",
                    data=json.dumps({"url": "https://youtu.be/dQw4w9WgXcQ"}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
            self.assertTrue(data.get("ok"))
            card = data["card"]
            self.assertEqual(card["title"], "Dieter Rams — Less, but Better (1976 Archive Lecture)")
            self.assertEqual(card["author"], "Vitsoe Design Archive")
            self.assertEqual(card["blocks"][0]["provider"], "youtube")
            self.assertEqual(card["blocks"][0]["embedUrl"], "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0")
            self.assertNotIn("autoLoadEmbed", card["blocks"][0])
        finally:
            srv.shutdown()
            srv.server_close()

    def test_v134_peertube_native_mp4_resolution(self):
        """PeerTube adapter & helper must resolve progressive MP4 stream URLs so PeerTube plays natively in HTML5 <video>."""
        from unittest import mock

        fs = self.fs
        fake_pt_meta = json.dumps({
            "uuid": "abcd1234-ef56-7890-abcd-1234567890ab",
            "files": [
                {"resolution": {"id": 1080}, "fileUrl": "https://video.example.org/static/webseed/v-1080.mp4"},
                {"resolution": {"id": 720}, "fileUrl": "https://video.example.org/static/webseed/v-720.mp4"},
                {"resolution": {"id": 240}, "fileUrl": "https://video.example.org/static/webseed/v-240.mp4"},
            ],
        }).encode("utf-8")

        def _fake_fetch(url, *args, **kwargs):
            if "/api/v1/videos/abcd1234-ef56-7890-abcd-1234567890ab" in url:
                return fake_pt_meta, "application/json", url
            raise AssertionError(f"Unexpected URL: {url}")

        with mock.patch.object(fs, "fetch_url_bytes", side_effect=_fake_fetch):
            mp4 = fs._resolve_peertube_mp4_url(
                "https://video.example.org/videos/embed/abcd1234-ef56-7890-abcd-1234567890ab",
                allow_local_test=True,
            )
        self.assertEqual(mp4, "https://video.example.org/static/webseed/v-720.mp4")

    def test_v145_e2ee_profile_v2_and_p2p_signal_hub(self):
        """v1.1: P-256 encPubKey profile v2, 64KB E2EE envelope cap, and RAM-only mutual-gated WebRTC signaling hub."""
        import tempfile
        import threading
        import urllib.error
        import urllib.request
        from http.server import ThreadingHTTPServer

        fs = self.fs

        def b64u(raw: bytes) -> str:
            return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

        def make_kp(priv: int) -> tuple[int, str, str]:
            pt = _p256_mul(priv, (P256_GX, P256_GY))
            assert pt is not None
            raw = b"\x04" + pt[0].to_bytes(32, "big") + pt[1].to_bytes(32, "big")
            pub = b64u(raw)
            return priv, pub, p256_pub_id(pub)

        def sign_msg(priv: int, msg: bytes, nonce: int) -> str:
            z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
            pt = _p256_mul(nonce, (P256_GX, P256_GY))
            assert pt is not None
            r = pt[0] % P256_N
            s = (pow(nonce, -1, P256_N) * (z + r * priv)) % P256_N
            return b64u(r.to_bytes(32, "big") + s.to_bytes(32, "big"))

        def make_auth_header(kp, nonce: int) -> str:
            ts = int(time.time())
            msg = fs.build_social_auth_payload(window_ts=ts, pub_key=kp[1])
            sig = sign_msg(kp[0], msg, nonce)
            return f"v1.{ts}.{kp[1]}.{sig}"

        alice = make_kp(0x1111AAAA2222BBBB3333CCCC4444DDDD)
        alice_enc = make_kp(0x2222AAAA3333BBBB4444CCCC5555DDDD)
        bob = make_kp(0x5555AAAA6666BBBB7777CCCC8888DDDD)
        bob_enc = make_kp(0x6666AAAA7777BBBB8888CCCC9999DDDD)
        eve = make_kp(0x9999AAAA1111BBBB2222CCCC3333DDDD)
        now = int(time.time())

        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = Path(tmpdir) / "social_v145.sqlite3"
            store = fs.SocialStore(db_path)

            # 1. Valid profile v2 with on-curve P-256 encPubKey succeeds
            cb = fs.sanitize_card_back({"pattern": "linen", "bg": "#ece6d8", "ink": "#181816", "monogram": "AL"})
            msg_p = fs.build_social_profile_payload(
                display_name="Alice",
                bio="Studio",
                card_back=cb,
                grid_lock=True,
                show_locked_backs=True,
                layout={},
                updated_at=now,
                pub_key=alice[1],
                enc_pub_key=alice_enc[1],
            )
            prof_a = store.upsert_profile({
                "displayName": "Alice",
                "bio": "Studio",
                "cardBack": cb,
                "gridLock": True,
                "showLockedBacks": True,
                "layout": {},
                "updatedAt": now,
                "pubKey": alice[1],
                "encPubKey": alice_enc[1],
                "sig": sign_msg(alice[0], msg_p, 0x10101),
            })
            self.assertEqual(prof_a["encPubKey"], alice_enc[1])

            # 2. Malformed / off-curve encPubKey must be rejected
            bad_enc = b64u(b"\x04" + (b"\x00" * 31 + b"\x01") + (b"\x00" * 31 + b"\x02"))
            msg_bad = fs.build_social_profile_payload(
                display_name="Bob",
                bio="",
                card_back=cb,
                grid_lock=True,
                show_locked_backs=True,
                layout={},
                updated_at=now,
                pub_key=bob[1],
                enc_pub_key=bad_enc,
            )
            with self.assertRaises(ValueError):
                store.upsert_profile({
                    "displayName": "Bob",
                    "bio": "",
                    "cardBack": cb,
                    "gridLock": True,
                    "showLockedBacks": True,
                    "layout": {},
                    "updatedAt": now,
                    "pubKey": bob[1],
                    "encPubKey": bad_enc,
                    "sig": sign_msg(bob[0], msg_bad, 0x10102),
                })

            # Save valid Bob profile with encPubKey
            msg_pb = fs.build_social_profile_payload(
                display_name="Bob",
                bio="",
                card_back=cb,
                grid_lock=True,
                show_locked_backs=True,
                layout={},
                updated_at=now,
                pub_key=bob[1],
                enc_pub_key=bob_enc[1],
            )
            store.upsert_profile({
                "displayName": "Bob",
                "bio": "",
                "cardBack": cb,
                "gridLock": True,
                "showLockedBacks": True,
                "layout": {},
                "updatedAt": now,
                "pubKey": bob[1],
                "encPubKey": bob_enc[1],
                "sig": sign_msg(bob[0], msg_pb, 0x10103),
            })

            # 3. Mutual vouch between Alice and Bob populates encKeys in compute_wot & is_mutual_pair
            for src, dst_id, dst_name, nonce in [
                (alice, bob[2], "Bob", 0x10104),
                (bob, alice[2], "Alice", 0x10105),
            ]:
                vm = build_social_vouch_payload(
                    target_pub_id=dst_id, weight=2, target_name=dst_name, created_at=now, pub_key=src[1]
                )
                store.upsert_vouch({
                    "targetPubId": dst_id, "weight": 2, "targetName": dst_name,
                    "createdAt": now, "pubKey": src[1], "sig": sign_msg(src[0], vm, nonce),
                })
            self.assertTrue(store.is_mutual_pair(alice[2], bob[2]))
            self.assertFalse(store.is_mutual_pair(alice[2], eve[2]))
            wot_a = store.compute_wot(alice[2])
            self.assertEqual(wot_a["encKeys"].get(bob[2]), bob_enc[1])

            # 4. E2EE envelope bodyText (> 8KB, < 64KB) accepted cleanly when prefixed with FEED_E2EE_V1:
            big_e2ee = "FEED_E2EE_V1:" + ("A" * 14000)
            salt = "abcdef0123456789abcdef0123456789"
            nh = compute_social_name_hash("Alice", salt)
            hh = compute_social_html_hash("")
            pm = build_social_sign_payload_v3(
                kind="sheet", target_url="", name_hash=nh, burner=False,
                name_visibility="all", content_visibility="mutual", media_visibility="mutual",
                title="[E2E]", body_text=big_e2ee, html_full_hash=hh, html_text_hash=hh,
                created_at=now, pub_key=alice[1],
            )
            e2e_post = store.create_post({
                "sigVersion": 3, "kind": "sheet", "targetUrl": "", "authorName": "Alice",
                "nameSalt": salt, "nameHash": nh, "nameVisibility": "all",
                "contentVisibility": "mutual", "mediaVisibility": "mutual",
                "burner": False, "title": "[E2E]", "bodyText": big_e2ee,
                "bodyHtml": "", "bodyHtmlText": "", "htmlFullHash": hh, "htmlTextHash": hh,
                "createdAt": now, "pubKey": alice[1], "sig": sign_msg(alice[0], pm, 0x10106),
            })
            self.assertEqual(len(e2e_post["bodyText"]), len(big_e2ee))

            # 5. Live HTTP test for /api/social/signal (401 unauth, 403 stranger, 200 mutual & same-account)
            class _H(fs.FeedRequestHandler):
                social_store = store
                p2p_signal_hub = fs.P2PSignalHub()
                public_relay = True
                no_access_log = True

            srv = ThreadingHTTPServer(("127.0.0.1", 0), _H)
            port = srv.server_address[1]
            th = threading.Thread(target=srv.serve_forever, daemon=True)
            th.start()
            try:
                base = f"http://127.0.0.1:{port}"
                # Unauthenticated GET -> 401
                with self.assertRaises(urllib.error.HTTPError) as ctx401:
                    urllib.request.urlopen(f"{base}/api/social/signal?clientId=c_test1", timeout=5)
                self.assertEqual(ctx401.exception.code, 401)

                # Eve (stranger) POST to Alice -> 403
                req_eve = urllib.request.Request(
                    f"{base}/api/social/signal",
                    data=json.dumps({
                        "clientId": "c_eve01", "toPubId": alice[2], "toClientId": "c_alice1",
                        "kind": "offer", "payload": {"type": "offer", "sdp": "v=0"},
                    }).encode("utf-8"),
                    headers={"Content-Type": "application/json", "X-Feed-Auth": make_auth_header(eve, 0x10107)},
                    method="POST",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx403:
                    urllib.request.urlopen(req_eve, timeout=5)
                self.assertEqual(ctx403.exception.code, 403)

                # Alice & Bob poll presence -> Bob sees Alice online; Alice sends offer -> Bob receives it!
                req_ga = urllib.request.Request(
                    f"{base}/api/social/signal?clientId=c_alice1",
                    headers={"X-Feed-Auth": make_auth_header(alice, 0x10108)},
                )
                with urllib.request.urlopen(req_ga, timeout=5) as r:
                    self.assertTrue(json.loads(r.read().decode("utf-8"))["ok"])

                req_send = urllib.request.Request(
                    f"{base}/api/social/signal",
                    data=json.dumps({
                        "clientId": "c_alice1", "toPubId": bob[2], "toClientId": "c_bob1",
                        "kind": "offer", "payload": {"type": "offer", "sdp": "v=0\r\n"},
                    }).encode("utf-8"),
                    headers={"Content-Type": "application/json", "X-Feed-Auth": make_auth_header(alice, 0x10109)},
                    method="POST",
                )
                with urllib.request.urlopen(req_send, timeout=5) as r:
                    self.assertTrue(json.loads(r.read().decode("utf-8"))["ok"])

                req_gb = urllib.request.Request(
                    f"{base}/api/social/signal?clientId=c_bob1",
                    headers={"X-Feed-Auth": make_auth_header(bob, 0x1010A)},
                )
                with urllib.request.urlopen(req_gb, timeout=5) as r:
                    db = json.loads(r.read().decode("utf-8"))
                self.assertTrue(db["ok"])
                self.assertEqual(len(db["signals"]), 1)
                self.assertEqual(db["signals"][0]["fromPubId"], alice[2])
                self.assertEqual(db["signals"][0]["kind"], "offer")
                self.assertTrue(any(p["pubId"] == alice[2] for p in db["onlinePeers"]))

                # Static serving allowlist includes qr.js and p2p.js
                for asset in ("/qr.js", "/p2p.js"):
                    with urllib.request.urlopen(f"{base}{asset}", timeout=5) as r:
                        self.assertEqual(r.status, 200)
                        self.assertGreater(len(r.read()), 500)
            finally:
                srv.shutdown()
                srv.server_close()

    def test_v150_bandcamp_tralbum_json_and_archive_and_query(self):
        fs = self.fs
        seen_urls = []
        fake_tralbum = json.dumps({
            "title": "Backyard Boogie",
            "tags": [{"norm_name": "hip-hop"}, {"norm_name": "beats"}],
            "tracks": [
                {"title": "Intrance", "duration": 64.7, "streaming_url": {"mp3-128": "https://bandcamp.com/stream_redirect?enc=mp3-128&track_id=1"}},
                {"title": "The Prototype", "duration": 142.2, "streaming_url": {"mp3-128": "https://bandcamp.com/stream_redirect?enc=mp3-128&track_id=2"}},
            ],
        }).encode("utf-8")
        fake_ia = json.dumps({
            "response": {
                "docs": [{
                    "identifier": "flysiifus-deluxe",
                    "title": "FlySiifu's (Deluxe Edition)",
                    "creator": "Fly Anakin & Pink Siifu",
                    "year": "2021",
                    "format": ["VBR MP3", "JPEG"],
                }]
            }
        }).encode("utf-8")
        orig_fetch = fs.fetch_url_bytes
        try:
            def _mock_fetch(url, *args, **kwargs):
                seen_urls.append(url)
                if "bandcamp.com/api/mobile/24/tralbum_details" in url:
                    return fake_tralbum, "application/json", url
                if "archive.org/advancedsearch.php" in url:
                    return fake_ia, "application/json", url
                return orig_fetch(url, *args, **kwargs)
            fs.fetch_url_bytes = _mock_fetch

            res = fs.refresh_adapter_audio_url(
                "bandcamp",
                source_url="https://flyanakin.bandcamp.com/album/backyard-boogie",
                band_id="853129642",
                tralbum_id="3430539136",
                tralbum_type="a",
            )
            self.assertTrue(res["ok"])
            # v183 Privacy-First: Bandcamp NEVER silently bypasses proxy without explicit user consent!
            self.assertFalse(res.get("preferDirect"))
            self.assertTrue(res["audioUrl"].startswith("/api/proxy/audio?url="))
            self.assertEqual(res["label"], "Intrance")
            self.assertEqual(res["durationSec"], 65)
            self.assertEqual(len(res["tracks"]), 2)
            self.assertTrue(res["directAudioUrl"].startswith("https://bandcamp.com/stream_redirect"))

            cards = fs._adapter_archive_audio("fly anakin", 3, {})
            self.assertEqual(len(cards), 1)
            self.assertEqual(cards[0]["title"], "FlySiifu's (Deluxe Edition)")
            ia_urls = [u for u in seen_urls if "archive.org/advancedsearch.php" in u]
            self.assertTrue(ia_urls)
            self.assertIn("fly+AND+anakin", ia_urls[0])
            self.assertNotIn("downloads+desc", ia_urls[0])
        finally:
            fs.fetch_url_bytes = orig_fetch

    def test_v183_zero_leak_media_privacy_order_and_proxy(self):
        """v183: match_audio_for_query prioritizes proxy-safe Audius over external YouTube embeds & never sets preferDirect."""
        import feed_server as fs
        orig_local = fs._adapter_local_media
        orig_audius = fs._adapter_audius
        orig_discogs = fs._fetch_discogs_release_videos
        called = []
        try:
            fs._adapter_local_media = lambda *a, **kw: []
            def _mock_audius(q, limit, keys, **kw):
                called.append("audius")
                return [{
                    "title": "Dub Echoes",
                    "author": "Rhythm & Sound",
                    "blocks": [{"type": "audio", "audioUrl": "/api/proxy/audio?url=https%3A%2F%2Fapi.audius.co%2Fv1%2Ftracks%2F123%2Fstream"}],
                }]
            def _mock_discogs(*a, **kw):
                called.append("discogs_yt")
                return [{"videoId": "abc12345678", "label": "Dub Echoes", "durationSec": 200, "embedUrl": "https://www.youtube-nocookie.com/embed/abc12345678?rel=0"}]
            fs._adapter_audius = _mock_audius
            fs._fetch_discogs_release_videos = _mock_discogs

            res = fs.match_audio_for_query("Rhythm & Sound - Dub Echoes", source_url="https://www.discogs.com/release/999")
            self.assertTrue(res["ok"])
            self.assertEqual(res["adapter"], "audius")
            self.assertEqual(called, ["audius"])
            self.assertTrue(res["audioBlock"]["audioUrl"].startswith("/api/proxy/audio?url="))
        finally:
            fs._adapter_local_media = orig_local
            fs._adapter_audius = orig_audius
            fs._fetch_discogs_release_videos = orig_discogs

    def test_v188_archive_meta_prefers_mp3_over_ogg_flac_and_skips_private(self):
        """v188: /api/adapters/archive-meta skips private files and prioritizes mobile-safe MP3/M4A over OGG/FLAC."""
        import feed_server as fs
        import http.client
        import threading
        from unittest.mock import patch

        fake_meta = json.dumps({
            "metadata": {"title": "Live Dub Session"},
            "files": [
                {"name": "01-locked.mp3", "private": "true", "length": "180"},
                {"name": "02-session.ogg", "title": "Session 2", "length": "200"},
                {"name": "02-session.flac", "title": "Session 2", "length": "200"},
                {"name": "02-session.mp3", "title": "Session 2", "length": "200"},
                {"name": "03-only-ogg.ogg", "title": "Only Ogg", "length": "140"},
            ],
        }).encode("utf-8")

        class _H(fs.FeedRequestHandler):
            allow_local_test = True

        httpd = fs.ThreadingHTTPServer(("127.0.0.1", 0), _H)
        port = httpd.server_address[1]
        th = threading.Thread(target=httpd.serve_forever, daemon=True)
        th.start()
        try:
            with patch.object(fs, "fetch_url_bytes", return_value=(fake_meta, "application/json", "https://archive.org/metadata/test-id")):
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                conn.request("GET", "/api/adapters/archive-meta?id=test-id")
                resp = conn.getresponse()
                body = json.loads(resp.read().decode("utf-8"))
                conn.close()
                self.assertEqual(resp.status, 200)
                self.assertTrue(body["ok"])
                names = [t["fileName"] for t in body["audioTracks"]]
                self.assertNotIn("01-locked.mp3", names)
                self.assertEqual(names[0], "02-session.mp3")
                self.assertEqual(names[1], "03-only-ogg.ogg")
                self.assertEqual(len(names), 2)
                self.assertTrue(body["audioTracks"][0]["audioUrl"].startswith("/api/proxy/audio?url="))
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_v163_public_and_e2ee_geo_relay_roundtrip(self):
        def b64u(raw: bytes) -> str:
            return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

        def make_keypair(priv: int) -> tuple[int, str, str]:
            pt = _p256_mul(priv, (P256_GX, P256_GY))
            assert pt is not None
            raw = b"\x04" + pt[0].to_bytes(32, "big") + pt[1].to_bytes(32, "big")
            pub = b64u(raw)
            return priv, pub, p256_pub_id(pub)

        def sign_msg(priv: int, msg: bytes, nonce: int) -> str:
            z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
            pt = _p256_mul(nonce, (P256_GX, P256_GY))
            assert pt is not None
            r = pt[0] % P256_N
            s = (pow(nonce, -1, P256_N) * (z + r * priv)) % P256_N
            return b64u(r.to_bytes(32, "big") + s.to_bytes(32, "big"))

        alice = make_keypair(0xA11CE163000100020003000400050006)
        now = int(time.time())

        def post_with_geo(store, title, geo_obj, nonce, offset=0):
            salt = "aabbccddeeff00112233445566778899"
            nh = compute_social_name_hash("Alice Map", salt)
            html = f"<p>{title}</p>"
            hh = compute_social_html_hash(html)
            msg = build_social_sign_payload_v3(
                kind="sheet", target_url="", name_hash=nh, burner=False,
                name_visibility="all", content_visibility="all", media_visibility="all",
                title=title, body_text=title, html_full_hash=hh, html_text_hash=hh,
                created_at=now + offset, pub_key=alice[1],
            )
            payload = {
                "sigVersion": 3, "kind": "sheet", "targetUrl": "", "authorName": "Alice Map",
                "nameSalt": salt, "nameHash": nh, "nameVisibility": "all", "contentVisibility": "all",
                "mediaVisibility": "all", "burner": False, "title": title, "bodyText": title,
                "bodyHtml": html, "bodyHtmlText": html, "htmlFullHash": hh, "htmlTextHash": hh,
                "createdAt": now + offset, "pubKey": alice[1], "sig": sign_msg(alice[0], msg, nonce),
            }
            if geo_obj is not None:
                payload["geo"] = geo_obj
            return store.create_post(payload)

        with tempfile.TemporaryDirectory() as td:
            store = SocialStore(Path(td) / "v163_geo.sqlite3")
            # 1. Public quantized geo round-trip
            p_pub = post_with_geo(
                store,
                "Berlin Archive",
                {"lat": 52.520008, "lon": 13.404954, "precision": "city", "label": "Berlin", "ts": now * 1000},
                0xF101,
                1,
            )
            self.assertEqual(p_pub["geo"]["lat"], 52.52)
            self.assertEqual(p_pub["geo"]["lon"], 13.405)
            self.assertEqual(p_pub["geo"]["label"], "Berlin")

            # 2. E2EE geo envelope (`FEED_E2EE_V1:`) round-trip
            e2ee_blob = "FEED_E2EE_V1:{\"v\":1,\"iv\":\"abc\",\"ephem\":\"def\",\"ct\":\"ghi\",\"keys\":{}}"
            p_e2e = post_with_geo(store, "Friends Place", {"enc": e2ee_blob}, 0xF102, 2)
            self.assertEqual(p_e2e["geo"], {"enc": e2ee_blob})

            # 3. Bogus / invalid prefix or out-of-range coordinates safely stripped
            p_bad = post_with_geo(store, "Bad Geo", {"enc": "BOGUS:123"}, 0xF103, 3)
            self.assertNotIn("geo", p_bad)

            # 4. Anonymous stranger fetching list_feed receives public geo + opaque E2EE envelope intact
            feed = store.list_feed(viewer_pub_id=None)
            by_title = {p["title"]: p for p in feed}
            self.assertEqual(by_title["Berlin Archive"]["geo"]["label"], "Berlin")
            self.assertEqual(by_title["Friends Place"]["geo"], {"enc": e2ee_blob})
            self.assertNotIn("geo", by_title["Bad Geo"])

    def test_v167_encrypted_device_vault_auth_sig_and_conflict(self):
        from feed_server import VaultConflictError, build_social_vault_payload

        def b64u(raw: bytes) -> str:
            return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

        def make_keypair(priv: int) -> tuple[int, str, str]:
            pt = _p256_mul(priv, (P256_GX, P256_GY))
            assert pt is not None
            raw = b"\x04" + pt[0].to_bytes(32, "big") + pt[1].to_bytes(32, "big")
            pub = b64u(raw)
            return priv, pub, p256_pub_id(pub)

        def sign_msg(priv: int, msg: bytes, nonce: int) -> str:
            z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
            pt = _p256_mul(nonce, (P256_GX, P256_GY))
            assert pt is not None
            r = pt[0] % P256_N
            s = (pow(nonce, -1, P256_N) * (z + r * priv)) % P256_N
            return b64u(r.to_bytes(32, "big") + s.to_bytes(32, "big"))

        alice = make_keypair(0xA11CE167000100020003000400050006)
        bob = make_keypair(0xB0B00167000100020003000400050006)
        now = int(time.time())

        def make_vault_req(kp, rev, ct, nonce, ts=now):
            ct_h = hashlib.sha256(ct.encode("utf-8")).hexdigest()
            msg = build_social_vault_payload(rev=rev, ciphertext_hash=ct_h, updated_at=ts, pub_key=kp[1])
            return {"rev": rev, "ciphertext": ct, "updatedAt": ts, "pubKey": kp[1], "sig": sign_msg(kp[0], msg, nonce)}

        with tempfile.TemporaryDirectory() as td:
            store = SocialStore(Path(td) / "v167_vault.sqlite3")
            ct1 = "FEED_VAULT_V1:aXZfMTIzNDU2Nzg5MA:Y2lwaGVydGV4dF9vbmU"
            ct2 = "FEED_VAULT_V1:aXZfOTg3NjU0MzIxMA:Y2lwaGVydGV4dF90d28"

            # 1. Valid signed vault upsert -> stored & readable ONLY by owner pub_id
            r1 = store.upsert_vault(make_vault_req(alice, 1, ct1, 0x9101))
            self.assertEqual(r1["pubId"], alice[2])
            self.assertEqual(r1["rev"], 1)
            self.assertEqual(store.get_vault(alice[2])["ciphertext"], ct1)
            self.assertIsNone(store.get_vault(bob[2]))

            # 2. Forged signature rejected with PermissionError
            bad_req = make_vault_req(alice, 2, ct2, 0x9102)
            bad_req["ciphertext"] = "FEED_VAULT_V1:aXZfOTg3NjU0MzIxMA:dGFtcGVyZWQ"
            with self.assertRaises(PermissionError):
                store.upsert_vault(bad_req)

            # 3. Non-encrypted plaintext prefix rejected with ValueError
            with self.assertRaises(ValueError):
                store.upsert_vault(make_vault_req(alice, 2, '{"plaintext":true}', 0x9103))

            # 4. Stale revision triggers VaultConflictError returning remote vault for clean CRDT merge
            with self.assertRaises(VaultConflictError) as ctx:
                store.upsert_vault(make_vault_req(alice, 1, ct2, 0x9104))
            self.assertEqual(ctx.exception.remote["rev"], 1)
            self.assertEqual(ctx.exception.remote["ciphertext"], ct1)

            # 5. Advancing to rev=2 succeeds cleanly
            r2 = store.upsert_vault(make_vault_req(alice, 2, ct2, 0x9105))
            self.assertEqual(r2["rev"], 2)
            self.assertEqual(store.get_vault(alice[2])["ciphertext"], ct2)

    def test_v190_long_wikipedia_fulltext_toc_and_book_ocr_noise(self):
        """Long Wikipedia articles must keep full text & nested h2/h3 TOC headings (not truncate at 10 blocks) while stripping Vector chrome & footnotes."""
        import feed_server as fs

        sections_html = []
        for idx in range(1, 9):
            sections_html.append(
                f'<div class="mw-heading mw-heading2"><h2 id="S{idx}">Abschnitt {idx}</h2>'
                f'<span class="mw-editsection">[Bearbeiten | Quelltext bearbeiten]</span></div>'
                f'<p>Ausführlicher Absatz eins zu Abschnitt {idx} über Architektur, Geschichte und Technik dieses Themas.</p>'
                f'<div class="mw-heading mw-heading3"><h3 id="U{idx}">Unterabschnitt {idx}.1</h3></div>'
                f'<p>Vertiefender Absatz zwei zu Unterabschnitt {idx}.1 mit genügend Inhalt für die Volltext-Prüfung.</p>'
            )
        wiki_html = f"""<!doctype html><html lang="de"><head>
        <title>Synthesizer – Wikipedia</title>
        <meta property="og:title" content="Synthesizer – Wikipedia" />
        <meta property="og:image" content="https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Minimoog.jpg/800px-Minimoog.jpg" />
        </head><body>
        <main id="content">
          <div id="p-lang-btn" class="vector-dropdown mw-portlet"><ul><li>Srpskohrvatski / српскохрватски</li></ul></div>
          <div class="vector-page-toolbar"><ul><li>Lesen Bearbeiten Versionsgeschichte</li></ul></div>
          <h1 id="firstHeading" class="firstHeading">Synthesizer</h1>
          <div id="mw-content-text"><div class="mw-parser-output">
            <table class="infobox"><tr><td><img src="https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Minimoog.jpg/800px-Minimoog.jpg" width="400" height="300" alt="Minimoog" /></td></tr></table>
            <p>Ein Synthesizer ist ein elektronisches Musikinstrument, das Klänge auf elektronischem Weg erzeugt.</p>
            <p>Ein zweiter Einleitungsabsatz mit weiterem Kontext zur Geschichte und Bedeutung in der Musik.</p>
            {"".join(sections_html)}
            <div class="mw-heading mw-heading2"><h2 id="Einzelnachweise">Einzelnachweise</h2></div>
            <div class="mw-references-wrap"><ol class="references">
              <li>↑ Fußnote eins die nicht den Volltext zumüllen soll.</li>
              <li>↑ Fußnote zwei mit noch mehr Referenz-Rauschen.</li>
            </ol></div>
            <div class="navbox-container"><p>Navigationsleiste sollte niemals im Text erscheinen.</p></div>
            <div id="catlinks" class="catlinks"><p>Kategorie: Elektronisches Musikinstrument</p></div>
          </div></div>
        </main></body></html>"""

        res = fs.distill_html_to_card(wiki_html, "https://de.wikipedia.org/wiki/Synthesizer")
        card = res["card"]
        self.assertGreaterEqual(card.get("distillVersion", 0), 2)
        text_blocks = [b for b in card["blocks"] if b.get("type") == "text"]
        # Must NOT be capped at 10 blocks — all 8 sections + 8 subsections + 18 paragraphs must survive!
        self.assertGreaterEqual(len(text_blocks), 30)
        headings = [(b.get("headingLevel"), b["text"]) for b in text_blocks if b["text"].startswith("**") and b["text"].endswith("**")]
        # Duplicate leading H1 "Synthesizer" and empty "Einzelnachweise" must both be stripped
        h_texts = [h[1] for h in headings]
        self.assertNotIn("**Synthesizer**", h_texts)
        self.assertNotIn("**Einzelnachweise**", h_texts)
        self.assertIn((2, "**Abschnitt 1**"), headings)
        self.assertIn((3, "**Unterabschnitt 1.1**"), headings)
        self.assertIn((2, "**Abschnitt 8**"), headings)
        self.assertIn((3, "**Unterabschnitt 8.1**"), headings)
        joined = " ".join(b["text"] for b in text_blocks)
        self.assertNotIn("Srpskohrvatski", joined)
        self.assertNotIn("Fußnote eins", joined)
        self.assertNotIn("Navigationsleiste", joined)
        self.assertNotIn("Kategorie:", joined)
        self.assertIn("Unterabschnitt 8.1", joined)
        self.assertTrue(card.get("coverImage") and "/api/proxy/image?url=" in card["coverImage"])

        # Book OCR garbage lines must NOT pollute Reader-TOC while real chapter headings remain intact
        noisy_book = (
            "\\ GIVEN\n\n"
            "Y : ^-M\n\n"
            "CHAPTER I\n\n"
            "It was on a dreary night of November that I beheld the accomplishment of my toils.\n\n"
            "KAPITEL 2\n\n"
            "Der Morgen brach kühl über dem See an und die Stadt lag noch still im Nebel.\n"
        )
        book_blocks, _, _ = fs._parse_book_chunk_to_blocks(noisy_book, offset=0)
        book_heads = [b["text"] for b in book_blocks if b["text"].startswith("**") and b["text"].endswith("**")]
        self.assertEqual(book_heads, ["**CHAPTER I**", "**KAPITEL 2**"])

    def test_v205_bandcamp_stream_disabled_and_direct_playback_contract(self):
        """v205: Bandcamp stream-disabled releases return structured streamDisabled instead of false proxy error; direct audio & 120px embed height are wired cleanly."""
        import html
        fs = self.fs
        seen_urls = []
        fake_disabled_tralbum = json.dumps({
            "title": "BLACK SCHEMATA",
            "is_purchasable": True,
            "tracks": [
                {"title": "BudaSection", "duration": 87.2, "is_streamable": False, "streaming_url": None},
                {"title": "Peace&Love", "duration": 94.0, "is_streamable": False, "streaming_url": None},
            ],
        }).encode("utf-8")
        fake_disabled_html = (
            '<html><body><script data-tralbum="'
            + html.escape(json.dumps({
                "artist": "YUNGMORPHEUS",
                "current": {"title": "BLACK SCHEMATA"},
                "trackinfo": [
                    {"title": "BudaSection", "duration": 87.2, "file": None, "streaming": None},
                ],
            }), quote=True)
            + '"></script></body></html>'
        ).encode("utf-8")
        orig_fetch = fs.fetch_url_bytes
        try:
            def _mock_fetch(url, *args, **kwargs):
                seen_urls.append(url)
                if "bandcamp.com/api/mobile/24/tralbum_details" in url:
                    return fake_disabled_tralbum, "application/json", url
                if "yungmorpheus.bandcamp.com/album/black-schemata" in url:
                    return fake_disabled_html, "text/html; charset=utf-8", url
                if "bandcamp.com/api/fuzzysearch/2/app_autocomplete" in url:
                    return b'{"results": []}', "application/json", url
                return orig_fetch(url, *args, **kwargs)
            fs.fetch_url_bytes = _mock_fetch

            # 1. With band_id + tralbum_id: resolves streamDisabled in 1 JSON call (zero wasted HTML scrape!)
            res = fs.refresh_adapter_audio_url(
                "bandcamp",
                source_url="https://yungmorpheus.bandcamp.com/album/black-schemata",
                band_id="2160706534",
                tralbum_id="2844317623",
                tralbum_type="a",
            )
            self.assertFalse(res["ok"])
            self.assertTrue(res.get("streamDisabled"))
            self.assertEqual(res.get("reason"), "streaming_disabled")
            self.assertEqual(res.get("trackCount"), 2)
            self.assertEqual(len(seen_urls), 1)

            # 2. Pasted Bandcamp URL without IDs: HTML data-tralbum also detects streamDisabled cleanly
            seen_urls.clear()
            res_html = fs.refresh_adapter_audio_url(
                "bandcamp",
                source_url="https://yungmorpheus.bandcamp.com/album/black-schemata",
            )
            self.assertFalse(res_html["ok"])
            self.assertTrue(res_html.get("streamDisabled"))
            self.assertEqual(res_html.get("reason"), "streaming_disabled")
            self.assertEqual(res_html.get("trackCount"), 1)
        finally:
            fs.fetch_url_bytes = orig_fetch

        # 3. Frontend contracts: direct HTML5 playback preferred when directUrl exists, 120px Bandcamp embed height, honest stream-disabled flow
        root = Path(__file__).resolve().parent.parent
        app_js = (root / "app.js").read_text(encoding="utf-8")
        style_css = (root / "style.css").read_text(encoding="utf-8")
        ce_js = (root / "card-engine.js").read_text(encoding="utf-8")
        self.assertIn("const useEmbed = Boolean(!dUrl && embUrl && isSafeVideoEmbedUrl(embUrl));", app_js)
        self.assertIn('reason: "stream-disabled"', app_js)
        self.assertIn("is-tall-audio-embed", app_js)
        self.assertIn(".md-stage.is-audio-embed.is-tall-audio-embed iframe", style_css)
        self.assertIn(".media-dock .md-stage.is-audio-embed.is-tall-audio-embed iframe", style_css)
        self.assertIn('blk.audioRefreshReason = "streaming_disabled"', ce_js)
        # 4. Inline uploaded images in public Sheet/Note cards & BSP layouts must open Gallery Lightbox
        self.assertIn("function findCardGalleryFrameIndex(", app_js)
        self.assertIn('typeof base.sheetBodyHtml === "string" && base.sheetBodyHtml.includes("<img")', app_js)
        self.assertIn(".cm-sheet-body img, .cm-comp-stage img.comp-img", app_js)
        self.assertIn("sh-img-gal-bar", app_js)
        self.assertIn(".cm-sheet-body .sh-img-figure img", style_css)


if __name__ == "__main__":
    unittest.main()
