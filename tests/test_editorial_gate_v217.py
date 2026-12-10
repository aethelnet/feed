import json
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

import feed_server as fs

ROOT = Path(__file__).resolve().parent.parent


class UnifiedEditorialGateV217Tests(unittest.TestCase):
    def test_chaotic_wordpress_rss_cleaned_and_promoted_to_feature(self):
        messy_rss = """<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
          <channel>
            <title>Analog Craft</title>
            <link>https://analogcraft.example.org</link>
            <item>
              <title>Tape Loops &amp;#8217;98 — A Quiet Architecture | Analog Craft</title>
              <link>https://analogcraft.example.org/tape-loops?utm_source=rss&amp;utm_medium=feed&amp;fbclid=XYZ123</link>
              <dc:creator>Elena Meyer</dc:creator>
              <content:encoded><![CDATA[
                <img src="https://stats.wordpress.com/b.gif?host=analogcraft.example.org" width="1" height="1" />
                <img src="https://feeds.feedburner.com/~ff/analogcraft?i=123" />
                <blockquote><p>Magnetic tape forces editorial commitment: every splice is physical and irreversible.</p></blockquote>
                <p>When small-web writers and sound engineers publish without algorithmic feeds, their essays read like enduring reference notes rather than disposable status updates.</p>
                <p>The post Tape Loops appeared first on Analog Craft. Continue reading →</p>
              ]]></content:encoded>
            </item>
          </channel>
        </rss>"""
        parsed = fs.parse_rss_or_atom(messy_rss, "https://analogcraft.example.org/feed.xml")
        self.assertEqual(len(parsed["cards"]), 1)
        c = parsed["cards"][0]
        # Clean title: unescaped apostrophe & redundant `| Analog Craft` suffix removed
        self.assertEqual(c["title"], "Tape Loops ’98 — A Quiet Architecture")
        # Tracking pixels blocked from coverImage & blocks
        self.assertIsNone(c["coverImage"])
        self.assertFalse(any(b.get("type") == "image" for b in c["blocks"]))
        # Native quote block preserved!
        self.assertTrue(any(b.get("type") == "quote" for b in c["blocks"]))
        # Boilerplate scrubbed from body & blocks
        self.assertNotIn("appeared first on", c["body"].lower())
        self.assertNotIn("continue reading", c["body"].lower())
        # Tracking params stripped from primary link
        self.assertEqual(c["outgoingLinks"][0]["url"], "https://analogcraft.example.org/tape-loops")
        self.assertIn("web.archive.org/web/*/", c["outgoingLinks"][0]["archiveFallback"])
        # Rich prose + quote -> editorial feature!
        self.assertEqual(c["editorialTier"], "feature")

    def test_old_web_gold_vs_parked_domain_soft404_and_thin_stub(self):
        # 1. Old-Web Gold (handcrafted 2003 DSP page with real prose)
        gold_html = """<!doctype html><html><head><title>Zero-Delay Feedback Filters (2003)</title></head>
        <body><main><article>
          <h1>Zero-Delay Feedback Filters</h1>
          <p>Classical digital biquad approximations warp near Nyquist when modulated rapidly by audio-rate LFOs in analog synthesizer emulations.</p>
          <p>Using trapezoidal integration (TPT topology) preserves phase accuracy and lets self-oscillation stay musical across the entire pitch range.</p>
        </article></main></body></html>"""
        gold_card = fs.distill_html_to_card(gold_html, "https://dsp2003.example.org/zdf.html")["card"]
        self.assertEqual(gold_card["editorialTier"], "feature")
        self.assertEqual(gold_card["linkHealth"], "live")

        # 2. Parked domain
        parked_html = """<!doctype html><html><head><title>synthclub.org</title></head>
        <body><main><p>This domain is for sale. Buy this domain via Sedo Domain Parking today.</p></main></body></html>"""
        parked_card = fs.distill_html_to_card(parked_html, "https://synthclub.example.org/")["card"]
        self.assertEqual(parked_card["editorialTier"], "broken")
        self.assertEqual(parked_card["linkHealth"], "broken")

        # 3. Soft-404 landing page
        s404_html = """<!doctype html><html><head><title>404 - Page Not Found</title></head>
        <body><main><p>Sorry, the page you requested could not be found or was moved.</p></main></body></html>"""
        s404_card = fs.distill_html_to_card(s404_html, "https://oldsite.example.org/gone")["card"]
        self.assertEqual(s404_card["editorialTier"], "broken")
        self.assertEqual(s404_card["linkHealth"], "broken")

        # 4. Thin stub (not broken, just sparse nav/short fragment)
        thin_card = fs.normalize_editorial_card({
            "id": "stub-1",
            "title": "Synthesizer Notes",
            "body": "Home Links Contact",
            "blocks": [{"type": "text", "text": "Home Links Contact"}],
            "outgoingLinks": [{"url": "https://tiny.example.org/"}],
        })
        self.assertEqual(thin_card["editorialTier"], "thin")

    def test_wiby_drops_dead_404_and_rescues_old_web_gold_via_wayback(self):
        wiby_rows = json.dumps([
            {"URL": "https://dead-parked.example.org/page", "Title": "Dead Synth Page", "Snippet": "Home Contact"},
            {"URL": "https://classic-gold.example.org/manual", "Title": "Classic Modular Manual", "Snippet": "Back to index"},
        ]).encode("utf-8")

        def fake_fetch(url, **kwargs):
            if "wiby.me" in url:
                return (wiby_rows, "application/json", url)
            if "dead-parked.example.org" in url:
                raise urllib.error.HTTPError(url, 404, "Not Found", {}, None)
            if "classic-gold.example.org" in url:
                raise urllib.error.HTTPError(url, 410, "Gone", {}, None)
            raise RuntimeError("unexpected")

        def fake_wayback(url, **kwargs):
            if "classic-gold.example.org" in url:
                return "https://web.archive.org/web/20080512/https://classic-gold.example.org/manual"
            return ""

        with mock.patch.object(fs, "fetch_url_bytes", side_effect=fake_fetch), \
             mock.patch.object(fs, "resolve_wayback_snapshot", side_effect=fake_wayback):
            cards = fs._wiby_search_cards("modular", 4, adapter_id="smallweb")

        # Dead 404 with no Wayback snapshot is dropped; classic gem with Wayback snapshot is rescued as archived!
        self.assertEqual(len(cards), 1)
        c = fs.normalize_editorial_card(cards[0])
        self.assertEqual(c["title"], "Classic Modular Manual")
        self.assertEqual(c["editorialTier"], "archived")
        self.assertEqual(c["linkHealth"], "archived")
        self.assertIn("web.archive.org/web/20080512", c["outgoingLinks"][0]["url"])
        self.assertEqual(c["outgoingLinks"][1]["status"], "dead")

    def test_query_source_adapters_filters_broken_parked_cards(self):
        fake_cards = [
            {
                "id": "ok-1",
                "cid": "cid:ok1",
                "title": "Deep Essay on Modular Typography and Small Web Publishing",
                "author": "indie.example.org",
                "body": "Independent publishing rewards durable typography, calm reading rhythms, and hand-curated blogrolls across decades of web history.",
                "blocks": [
                    {"type": "text", "text": "Independent publishing rewards durable typography, calm reading rhythms, and hand-curated blogrolls across decades of web history."},
                    {"type": "text", "text": "Unlike algorithmic timelines, curated spatial desks let editors trace citations back to primary sources cleanly."},
                ],
                "tags": ["smallweb", "typography"],
                "outgoingLinks": [{"url": "https://indie.example.org/typography"}],
            },
            {
                "id": "bad-1",
                "cid": "cid:bad1",
                "title": "404 Page Not Found — typography",
                "author": "dead.example.org",
                "body": "This domain is for sale. Buy this domain via Sedo.",
                "blocks": [{"type": "text", "text": "This domain is for sale. Buy this domain via Sedo."}],
                "tags": ["typography"],
                "outgoingLinks": [{"url": "https://dead.example.org/typography"}],
            },
        ]
        with mock.patch.dict(fs.ADAPTER_HANDLERS, {"smallweb": lambda q, lim, keys, **kw: list(fake_cards)}):
            res = fs.query_source_adapters(["smallweb"], "typography", limit_per_adapter=4)
        self.assertEqual(len(res["cards"]), 1)
        self.assertEqual(res["cards"][0]["id"], "ok-1")
        self.assertEqual(res["cards"][0]["editorialTier"], "feature")
        self.assertEqual(res["reports"][0].get("filteredBroken"), 1)

    def test_frontend_wires_editorial_tier_prominence(self):
        app_js = (ROOT / "app.js").read_text(encoding="utf-8")
        self.assertIn('card.editorialTier === "broken"', app_js)
        self.assertIn('edTier === "feature"', app_js)
        self.assertIn('edTier === "thin"', app_js)


if __name__ == "__main__":
    unittest.main()
