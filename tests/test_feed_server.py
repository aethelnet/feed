import unittest
from feed_server import (
    distill_html_to_card,
    parse_rss_or_atom,
    validate_public_http_url,
)


SAMPLE_HTML = """<!DOCTYPE html>
<html>
<head>
  <title>Ignored Fallback Title</title>
  <meta property="og:title" content="Warum das offene Web wieder menschlich wird" />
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
      <p>Gute Werkzeuge wollen nicht deine maximale Bildschirmzeit, sondern dass du klarer herauskommst als du hineingingst.</p>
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
        self.assertEqual(card["outgoingLinks"][0]["url"], "https://example.org/blog/open-web")
        self.assertIn("web.archive.org", card["outgoingLinks"][0]["archiveFallback"])
        self.assertEqual(res["discoveredFeeds"][0]["url"], "https://example.org/feed.xml")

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


if __name__ == "__main__":
    unittest.main()
