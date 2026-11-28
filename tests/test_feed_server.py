import json
import unittest
from unittest.mock import patch
from feed_server import (
    ADAPTER_CATALOG,
    SAFE_IMAGE_MIMES,
    TokenBucketLimiter,
    clean_source_title,
    distill_html_to_card,
    extract_content_tags,
    is_same_origin_request,
    parse_rss_or_atom,
    query_source_adapters,
    refresh_adapter_audio_url,
    resolve_allowed_static_path,
    validate_public_http_url,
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
        self.assertGreaterEqual(len(ADAPTER_CATALOG), 7)
        with self.assertRaises(ValueError):
            query_source_adapters(["deezer"], "")

        fake_deezer = json.dumps({
            "data": [{
                "id": 991,
                "title": "Rainy Dub Session",
                "duration": 214,
                "preview": "https://cdns-preview.dzcdn.net/stream/rainy.mp3",
                "link": "https://www.deezer.com/track/991",
                "artist": {"name": "Basic Channel"},
                "album": {"title": "BCD", "cover_big": "https://e-cdns-images.dzcdn.net/images/cover/abc/500x500.jpg"},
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
            if "api.deezer.com" in url:
                return fake_deezer, "application/json", url
            if "openlibrary.org" in url:
                return fake_ol, "application/json", url
            raise AssertionError(f"Unexpected URL: {url}")

        with patch("feed_server.fetch_url_bytes", side_effect=fake_fetch):
            res = query_source_adapters(["deezer", "openlibrary", "discogs"], "dub ambient", limit_per_adapter=4)

        self.assertEqual(res["query"], "dub ambient")
        self.assertEqual(len(res["cards"]), 2)
        dz = next(c for c in res["cards"] if c["adapterId"] == "deezer")
        ol = next(c for c in res["cards"] if c["adapterId"] == "openlibrary")
        self.assertTrue(any(b["type"] == "audio" and "/api/proxy/audio?url=" in b["audioUrl"] for b in dz["blocks"]))
        self.assertTrue(any(b["type"] == "image" and "/api/proxy/image?url=" in b["imageUrl"] for b in dz["blocks"]))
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
            "id": 991,
            "preview": "https://cdns-preview.dzcdn.net/stream/fresh-991.mp3?hdnea=exp=999999",
        }).encode("utf-8")
        with patch("feed_server.fetch_url_bytes", return_value=(fake_track, "application/json", "https://api.deezer.com/track/991")):
            ref = refresh_adapter_audio_url("deezer", "991")
        self.assertTrue(ref["ok"])
        self.assertIn("/api/proxy/audio?url=", ref["audioUrl"])
        self.assertIn("fresh-991.mp3", ref["audioUrl"])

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


if __name__ == "__main__":
    unittest.main()
