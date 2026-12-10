import json
import unittest
from pathlib import Path
from unittest import mock

import feed_server as fs

ROOT = Path(__file__).resolve().parent.parent


class SmallWebAndCascadeStackTests(unittest.TestCase):
    def test_smallweb_adapters_registered(self):
        catalog_ids = {item["id"] for item in fs.ADAPTER_CATALOG}
        for aid in ("smallweb", "marginalia", "discourse", "lemmy"):
            self.assertIn(aid, catalog_ids)
            self.assertIn(aid, fs.ADAPTER_HANDLERS)

    def test_smart_feed_shorthands_for_lemmy_and_discourse(self):
        u1, fb1 = fs.resolve_smart_feed_url("!synthesizers@lemmy.world")
        self.assertEqual(u1, "https://lemmy.world/feeds/c/synthesizers.xml?sort=Active")
        self.assertEqual(fb1, "")

        u2, fb2 = fs.resolve_smart_feed_url("https://lemmy.world/c/linux")
        self.assertEqual(u2, "https://lemmy.world/c/linux")
        self.assertEqual(fb2, "https://lemmy.world/feeds/c/linux.xml?sort=Active")

        u3, fb3 = fs.resolve_smart_feed_url("https://llllllll.co")
        self.assertEqual(fb3, "https://llllllll.co/latest.rss")

        u4, fb4 = fs.resolve_smart_feed_url("https://llllllll.co/c/synthesis/15")
        self.assertEqual(fb4, "https://llllllll.co/c/synthesis/15.rss")

    def test_extract_site_override(self):
        host, q = fs._extract_site_override("site:community.monome.org norns tape")
        self.assertEqual(host, "community.monome.org")
        self.assertEqual(q, "norns tape")

        host2, q2 = fs._extract_site_override("granular synth")
        self.assertEqual(host2, "")
        self.assertEqual(q2, "granular synth")

    def test_distill_discovers_blogroll_opml_and_rss_hops(self):
        sample_html = """<!doctype html>
        <html>
          <head>
            <title>Analog Tape Notes</title>
            <link rel="alternate" type="application/rss+xml" title="Tape Notes RSS" href="/feed.xml" />
          </head>
          <body>
            <nav>
              <a href="/blogroll">My Blogroll</a>
              <a href="/friends.opml">Friends OPML</a>
            </nav>
            <main>
              <article>
                <h1>Analog Tape Notes</h1>
                <p>Building quiet independent software and tactile instruments outside algorithmic feeds.</p>
                <a href="https://example.org/essay">Referenced Essay</a>
              </article>
            </main>
          </body>
        </html>"""
        res = fs.distill_html_to_card(sample_html, "https://indie.example.org/notes")
        card = res["card"]
        hops = card.get("smallWebHops") or []
        hop_kinds = {h.get("hopKind") for h in hops}
        self.assertIn("blogroll", hop_kinds)
        self.assertIn("opml", hop_kinds)
        self.assertIn("rss", hop_kinds)
        out_urls = {lnk.get("url") for lnk in card.get("outgoingLinks") or []}
        self.assertIn("https://indie.example.org/blogroll", out_urls)
        self.assertIn("https://indie.example.org/friends.opml", out_urls)
        self.assertIn("https://indie.example.org/feed.xml", out_urls)

    def test_marginalia_api_and_wiby_fallback(self):
        mg_payload = json.dumps({
            "results": [
                {
                    "url": "https://handmade.example.org/synth",
                    "title": "DIY Polyphonic Synth in C",
                    "description": "Zero-allocation filter topology and handwritten notes.",
                }
            ]
        }).encode("utf-8")
        with mock.patch.object(fs, "fetch_url_bytes", return_value=(mg_payload, "application/json", "https://api2.marginalia-search.com/search")):
            cards = fs._adapter_marginalia("synth", 4, {"marginalia": "testkey"})
        self.assertEqual(len(cards), 1)
        self.assertEqual(cards[0]["adapterId"], "marginalia")
        self.assertEqual(cards[0]["title"], "DIY Polyphonic Synth in C")

        # Fallback when Marginalia API raises (e.g., public daily quota exceeded)
        wiby_payload = json.dumps([
            {"URL": "https://retro.example.org/dsp", "Title": "Classic DSP Archive", "Snippet": "Simple handwritten DSP page."}
        ]).encode("utf-8")

        def fake_fetch(url, **kwargs):
            if "marginalia-search.com" in url:
                raise RuntimeError("HTTP 429 Daily Limit Exceeded")
            if "wiby.me" in url:
                return (wiby_payload, "application/json", url)
            raise RuntimeError("offline")

        with mock.patch.object(fs, "fetch_url_bytes", side_effect=fake_fetch):
            fb_cards = fs._adapter_marginalia("dsp", 3, {})
        self.assertGreaterEqual(len(fb_cards), 1)
        self.assertEqual(fb_cards[0]["title"], "Classic DSP Archive")

    def test_discourse_and_lemmy_adapters_parse_payloads(self):
        dc_payload = json.dumps({
            "topics": [{"id": 42, "title": "Norns Tape Loops", "slug": "norns-tape-loops", "tags": ["norns", "tape"]}],
            "posts": [{"id": 99, "topic_id": 42, "username": "monome_fan", "post_number": 1, "blurb": "Softcut buffer tricks", "created_at": "2026-12-09T12:00:00Z"}],
        }).encode("utf-8")
        with mock.patch.object(fs, "fetch_url_bytes", return_value=(dc_payload, "application/json", "https://llllllll.co/search.json")):
            dc_cards = fs._adapter_discourse("site:llllllll.co tape", 4, {})
        self.assertEqual(len(dc_cards), 1)
        self.assertEqual(dc_cards[0]["format"], "forum")
        self.assertIn("https://llllllll.co/t/norns-tape-loops/42", dc_cards[0]["outgoingLinks"][0]["url"])

        lm_payload = json.dumps({
            "posts": [{
                "post": {
                    "id": 7,
                    "name": "Open Source Linux Audio Stack",
                    "url": "https://audio.example.org/pipewire",
                    "ap_id": "https://lemmy.world/post/7",
                    "body": "PipeWire + CLAP notes",
                    "published": "2026-12-09T14:00:00Z",
                    "nsfw": False,
                    "removed": False,
                    "deleted": False,
                },
                "community": {"name": "linuxaudio"},
                "creator": {"name": "niklas"},
                "counts": {"score": 42, "comments": 9},
            }]
        }).encode("utf-8")
        with mock.patch.object(fs, "fetch_url_bytes", return_value=(lm_payload, "application/json", "https://lemmy.world/api/v3/search")):
            lm_cards = fs._adapter_lemmy("pipewire", 4, {})
        self.assertEqual(len(lm_cards), 1)
        self.assertEqual(lm_cards[0]["cluster"], "!linuxaudio")
        self.assertEqual(len(lm_cards[0]["outgoingLinks"]), 2)

    def test_frontend_registers_smallweb_adapters_and_cascade_stack_order(self):
        app_js = (ROOT / "app.js").read_text(encoding="utf-8")
        for aid in ('id: "smallweb"', 'id: "marginalia"', 'id: "discourse"', 'id: "lemmy"'):
            self.assertIn(aid, app_js)
        self.assertIn('data-stack-order="cascade"', app_js)
        self.assertIn('else if (orderMode === "cascade")', app_js)

    def test_editorial_trim_nav_detection_and_markdown_blocks_v216(self):
        # Never cut mid-word; prefer clean sentence boundary
        trimmed = fs._trim_editorial("First clean sentence here. Second longer sentence that would otherwise get chopped abruptly.", 52)
        self.assertTrue(trimmed.endswith(".") or trimmed.endswith("…"))
        self.assertNotIn("abruptl", trimmed)

        # Nav boilerplate detection
        self.assertTrue(fs._looks_like_nav_snippet("Deutsch English Kontakt Contact"))
        self.assertTrue(fs._looks_like_nav_snippet("Back to the HT220 Frequency Synthesizer"))
        self.assertFalse(fs._looks_like_nav_snippet("An independent essay exploring zero-allocation DSP filters and analog tape loops in C++."))

        # Markdown quote + link + shortcode editorialization
        md = "> Miku uses Yamaha Vocaloid :heart_eyes: from [Wikipedia](https://en.wikipedia.org/wiki/Hatsune_Miku)\n\nClean commentary paragraph."
        lead, blocks, links, _ = fs._editorialize_markdown_to_blocks(md)
        self.assertNotIn(":heart_eyes:", lead)
        self.assertNotIn("https://", lead)
        self.assertEqual(blocks[0]["type"], "quote")
        self.assertEqual(blocks[1]["type"], "text")
        self.assertTrue(any("wikipedia.org" in u for u, _ in links))

        # Auto-tag noise filter drops fragments like x-72x and filler words
        tags, _ = fs.extract_content_tags("Why PQC 34x-72x breaks MTUs", "You might have noticed this real problem on the website.", "example.org")
        self.assertNotIn("x-72x", tags)
        self.assertNotIn("noticed", tags)

    def test_lemmy_youtube_embed_and_discourse_topic_enrichment_v216(self):
        lm_payload = json.dumps({
            "posts": [{
                "post": {
                    "id": 88,
                    "name": "Original synth sketches",
                    "url": "https://youtu.be/3S_UI9Ru7Z0",
                    "ap_id": "https://lemmy.zip/post/88",
                    "body": "> Classic FM sketches before chiptune conversion.\n\nGreat find for composers.",
                    "published": "2026-12-09T14:00:00Z",
                    "nsfw": False,
                    "removed": False,
                    "deleted": False,
                },
                "community": {"name": "games"},
                "creator": {"name": "gray"},
                "counts": {"score": 19, "comments": 4},
            }]
        }).encode("utf-8")
        with mock.patch.object(fs, "fetch_url_bytes", return_value=(lm_payload, "application/json", "https://lemmy.world/api/v3/search")):
            cards = fs._adapter_lemmy("synth", 2, {})
        self.assertEqual(len(cards), 1)
        self.assertEqual(cards[0]["format"], "video")
        self.assertEqual(cards[0]["blocks"][0]["type"], "video")
        self.assertIn("youtube-nocookie.com/embed/3S_UI9Ru7Z0", cards[0]["blocks"][0]["embedUrl"])
        self.assertTrue(any(b["type"] == "quote" for b in cards[0]["blocks"]))

        dc_topic = json.dumps({
            "title": "Grainfields Granular Synth",
            "posts_count": 19,
            "like_count": 31,
            "post_stream": {
                "posts": [{
                    "cooked": "<blockquote><p>Turn a 128 grid into an 8-voice granular engine.</p></blockquote><p>Each row controls a separate grain stream with live pitch shifting :heart_eyes:.</p>"
                }]
            }
        }).encode("utf-8")
        with mock.patch.object(fs, "fetch_url_bytes", return_value=(dc_topic, "application/json", "https://llllllll.co/t/5164.json")):
            enr = fs._enrich_discourse_topic("llllllll.co", 5164)
        self.assertIsNotNone(enr)
        self.assertEqual(enr["replies"], 18)
        self.assertTrue(any(b["type"] == "quote" for b in enr["blocks"]))
        self.assertFalse(any(":heart_eyes:" in str(b.get("text", "")) for b in enr["blocks"]))


if __name__ == "__main__":
    unittest.main()
