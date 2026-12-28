# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Niklas Herlyn
"""Regression tests for v247: Topic-First Recipe Tagging, Format/Platform Meta Separation & Balanced Ranking."""

import json
import pathlib
import subprocess
import unittest
from unittest import mock

import feed_server as fs

ROOT = pathlib.Path(__file__).resolve().parent.parent


class RecipeTaggingV247Tests(unittest.TestCase):
    def test_balanced_default_adapters(self):
        self.assertNotEqual(fs.DEFAULT_ADAPTERS, ["audius", "bandcamp", "archive_audio"])
        self.assertIn("arxiv", fs.DEFAULT_ADAPTERS)
        self.assertIn("openlibrary", fs.DEFAULT_ADAPTERS)
        self.assertIn("wikimedia", fs.DEFAULT_ADAPTERS)
        self.assertIn("smallweb", fs.DEFAULT_ADAPTERS)

    def test_extract_content_tags_strips_format_and_platform_boilerplate(self):
        # Even with has_audio=True and noisy existing_tags, format/platform boilerplate must never leak into topics
        tags, _ = fs.extract_content_tags(
            "Rainy Dub Session in Berlin",
            "Electronic dub techno tape loop with analog modular synth.",
            "audius.co",
            existing_tags=["audio", "audius", "bandcamp", "lossless", "Electronic", "public-domain", "paper"],
            has_audio=True,
        )
        for bad in ("audio", "audius", "bandcamp", "lossless", "public-domain", "paper"):
            self.assertNotIn(bad, tags)
        self.assertIn("dub-techno", tags)
        self.assertIn("electronic", tags)

        # ML paper must get "ki", NOT false-positive "architektur" from "transformer architecture"
        ai_tags, _ = fs.extract_content_tags(
            "Attention Is All You Need",
            "We propose a novel transformer architecture and neural network for machine learning.",
            "arxiv.org",
            existing_tags=["ki", "paper", "forschung"],
        )
        self.assertIn("ki", ai_tags)
        self.assertNotIn("architektur", ai_tags)
        self.assertNotIn("paper", ai_tags)
        self.assertNotIn("forschung", ai_tags)
        self.assertNotIn("propose", ai_tags)

        # Real architecture + urbanism + climate/ecology + philosophy work cleanly across DE & EN
        arch_tags, _ = fs.extract_content_tags(
            "Brutalist Concrete Pavilions in Berlin",
            "Postwar architecture, timber frame craft and urban planning for public space.",
            "dezeen.com",
        )
        self.assertIn("architektur", arch_tags)
        self.assertIn("urbanismus", arch_tags)

        clim_tags, _ = fs.extract_content_tags(
            "Permafrost thaw accelerates Arctic methane emissions",
            "Climate science and ecology field report on biodiversity loss.",
            "carbonbrief.org",
        )
        self.assertIn("klima", clim_tags)
        self.assertIn("ökologie", clim_tags)

    def test_adapters_produce_real_topics_instead_of_meta_labels(self):
        # 1. arXiv extracts category + abstract topics and sets format="paper"
        arxiv_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
          <entry>
            <id>http://arxiv.org/abs/2601.12345v1</id>
            <published>2026-01-12T10:00:00Z</published>
            <title>Fault-Tolerant Quantum Error Correction with Qubits</title>
            <summary>Entanglement thresholds for superconducting qubits in quantum physics.</summary>
            <author><name>Ada Lovelace</name></author>
            <arxiv:primary_category term="quant-ph" />
            <category term="quant-ph" />
          </entry>
        </feed>"""
        with mock.patch.object(fs, "fetch_url_bytes", return_value=(arxiv_xml, "application/atom+xml", "https://export.arxiv.org/api/query")):
            ax_cards = fs._adapter_arxiv("quantum", 2, {})
        self.assertEqual(len(ax_cards), 1)
        ax = ax_cards[0]
        self.assertEqual(ax["format"], "paper")
        self.assertIn("quanten", ax["tags"])
        self.assertNotIn("paper", ax["tags"])
        self.assertNotIn("forschung", ax["tags"])

        # 2. OpenLibrary strips Library-of-Congress boilerplate and buch/volltext
        ol_json = json.dumps({
            "docs": [{
                "key": "/works/OL99W",
                "title": "The Death and Life of Great American Cities",
                "author_name": ["Jane Jacobs"],
                "first_publish_year": 1961,
                "public_scan_b": True,
                "ia": ["deathlifeofgreat00jaco"],
                "subject": ["Accessible book", "Protected DAISY", "In library", "Urban planning", "Architecture"],
            }]
        }).encode("utf-8")
        with mock.patch.object(fs, "fetch_url_bytes", return_value=(ol_json, "application/json", "https://openlibrary.org/search.json")):
            ol_cards = fs._adapter_openlibrary("urban", 2, {})
        self.assertEqual(len(ol_cards), 1)
        ol_tags = ol_cards[0]["tags"]
        self.assertIn("architektur", ol_tags)
        self.assertIn("urbanismus", ol_tags)
        for bad in ("buch", "volltext", "accessible-book", "protected-daisy", "in-library"):
            self.assertNotIn(bad, ol_tags)

        # 3. Audius & Bandcamp & Cleveland Art & NASA do not inject format/platform boilerplate
        au_json = json.dumps({
            "data": [{
                "id": "tr77",
                "title": "Deep Space Jazz Sketch",
                "duration": 210,
                "genre": "Jazz",
                "mood": "Peaceful",
                "permalink": "/artist/deep-space-jazz",
                "user": {"name": "Studio Trio"},
                "artwork": {"480x480": "https://cdn.example.org/a.jpg"},
            }]
        }).encode("utf-8")
        with mock.patch.object(fs, "fetch_url_bytes", return_value=(au_json, "application/json", "https://api.audius.co/v1/tracks/search")):
            au_cards = fs._adapter_audius("jazz", 2, {})
        self.assertIn("jazz", au_cards[0]["tags"])
        self.assertNotIn("audio", au_cards[0]["tags"])
        self.assertNotIn("audius", au_cards[0]["tags"])

        cma_json = json.dumps({
            "data": [{
                "id": 9001,
                "title": "Water Lilies Study",
                "type": "Painting",
                "culture": "France",
                "creation_date": "1919",
                "images": {"web": {"url": "https://openaccess-cdn.clevelandart.org/9001.jpg", "width": 800, "height": 600}},
            }]
        }).encode("utf-8")
        with mock.patch.object(fs, "fetch_url_bytes", return_value=(cma_json, "application/json", "https://openaccess-api.clevelandart.org/api/artworks/")):
            cma_cards = fs._adapter_cleveland_art("lilies", 2, {})
        self.assertIn("kunst", cma_cards[0]["tags"])
        self.assertNotIn("public-domain", cma_cards[0]["tags"])
        self.assertNotIn("cc0", cma_cards[0]["tags"])

    def test_frontend_recipe_meta_filtering_bilingual_match_and_defaults(self):
        js = f"""
const fs = require("fs");
const vm = require("vm");
const dataSrc = fs.readFileSync({json.dumps(str(ROOT / "data.js"))}, "utf8");
const appSrc = fs.readFileSync({json.dumps(str(ROOT / "app.js"))}, "utf8");

// 1. Verify data.js defaultSpaces no longer hardcode generic "audio" sliders
const dataCtx = {{ window: {{}} }};
vm.runInNewContext(dataSrc, dataCtx);
const spaces = dataCtx.window.FEED_DATA.defaultSpaces;
for (const sid of ["live-netz", "werkstatt", "archiv-regal", "wohnzimmer"]) {{
  const sp = spaces.find((s) => s.id === sid);
  if (!sp) throw new Error("Missing default space " + sid);
  const allKeys = sp.tagGroups.flatMap((g) => Object.keys(g.tags || {{}}));
  if (allKeys.includes("audio")) throw new Error(sid + " still has generic audio slider: " + JSON.stringify(allKeys));
}}

// 2. Verify app.js constants & helpers via isolated slice extraction
function extractBlock(startMarker, endMarker) {{
  const i = appSrc.indexOf(startMarker);
  const j = appSrc.indexOf(endMarker, i);
  if (i < 0 || j < 0) throw new Error("Marker not found: " + startMarker + " .. " + endMarker);
  return appSrc.slice(i, j);
}}

const metaSlice = extractBlock("const RECIPE_META_TAGS = new Set(", "const DEMO_CARD_IDS =");
const synSlice = extractBlock("const RECIPE_TAG_SYNONYMS = {{", "function findSubForRssCard(");
const rankSlice = extractBlock("const RANKING_CLASS_BIAS = {{", "function classifyCardContent(");

const ctx = {{
  DATA: {{ cards: [] }},
  IS_DEMO_BOOT: false,
  state: {{ lastSpaceAuditBySpace: {{}}, spatialTagsByCard: {{}} }},
  isBuiltInDemoCard: () => false,
}};
vm.runInNewContext(metaSlice + "\\n" + synSlice + "\\n" + rankSlice + `
  this._exports = {{
    RECIPE_META_TAGS, isRecipeMetaTag, canonicalizeTopicTagClient, getKnownTopicTags,
    extractLocalContentTagsJs, hygienizeExternalCardTagsClient, evaluateCardRecipeMatch, RANKING_CLASS_BIAS
  }};
`, ctx);
const ex = ctx._exports;

// A. Meta-tag separation
for (const m of ["audio", "bandcamp", "audius", "lossless", "paper", "forschung", "buch", "volltext", "public-domain", "youtube"]) {{
  if (!ex.isRecipeMetaTag(m)) throw new Error("Expected meta tag: " + m);
}}
for (const t of ["architektur", "kunst", "philosophie", "dub-techno", "ki", "klima"]) {{
  if (ex.isRecipeMetaTag(t)) throw new Error("Topic wrongly classified as meta: " + t);
}}

// B. Cached external arXiv & Audius cards get cleanly upgraded; user cards stay untouched!
const oldArxiv = {{
  id: "ad-ax-1", isLiveAdapter: true, adapterId: "arxiv",
  title: "Quantum Entanglement in Topological Insulators",
  body: "New quantum physics study on condensed matter.",
  tags: ["paper", "forschung"],
}};
const changedAx = ex.hygienizeExternalCardTagsClient(oldArxiv);
if (!changedAx || !oldArxiv.tags.includes("quanten") || oldArxiv.tags.includes("paper") || oldArxiv.tags.includes("forschung")) {{
  throw new Error("arXiv hygiene failed: " + JSON.stringify(oldArxiv.tags));
}}

const oldAudius = {{
  id: "ad-au-1", isLiveAdapter: true, adapterId: "audius",
  title: "Midnight Dub Techno Tape",
  body: "Ambient synth dub techno jam.",
  tags: ["audio", "audius", "dub-techno"],
}};
ex.hygienizeExternalCardTagsClient(oldAudius);
if (oldAudius.tags.includes("audio") || oldAudius.tags.includes("audius") || !oldAudius.tags.includes("dub-techno")) {{
  throw new Error("audius hygiene failed: " + JSON.stringify(oldAudius.tags));
}}

const userNote = {{
  id: "note-1", isUserLocal: true, title: "My audio gear list", body: "Tape recorder", tags: ["audio", "studio"],
}};
const changedUser = ex.hygienizeExternalCardTagsClient(userNote);
if (changedUser || !userNote.tags.includes("audio")) {{
  throw new Error("User note tags were mutated!");
}}

// C. Bilingual Recipe matching (#art matches #kunst, #architecture matches #architektur, #ai matches #ki)
const artCard = {{ id: "c-art", title: "Ausstellung in Berlin", body: "Zeitgenössische Malerei", tags: ["kunst"] }};
const mArt = ex.evaluateCardRecipeMatch(artCard, {{ art: 1.0 }});
if (mArt.posTagSum < 0.8) throw new Error("Expected #art to match #kunst card: " + JSON.stringify(mArt));

const aiCard = {{ id: "c-ai", title: "Neural Transformer Scaling", body: "Machine learning experiments", tags: ["ki"] }};
const mAi = ex.evaluateCardRecipeMatch(aiCard, {{ ai: 1.0 }});
if (mAi.posTagSum < 0.8) throw new Error("Expected #ai to match #ki card: " + JSON.stringify(mAi));

// D. Equal ranking bias for editorial & primary
if (ex.RANKING_CLASS_BIAS.editorial !== ex.RANKING_CLASS_BIAS.primary) {{
  throw new Error("Expected editorial == primary bias: " + JSON.stringify(ex.RANKING_CLASS_BIAS));
}}

// E. Dynamic known topic tags are non-meta and multidisciplinary
const known = ex.getKnownTopicTags(null);
if (known.some((t) => ex.isRecipeMetaTag(t))) throw new Error("Meta tag leaked into known tags: " + JSON.stringify(known));
if (!known.includes("architektur") || !known.includes("philosophie")) throw new Error("Missing starter topics: " + JSON.stringify(known));

console.log("RECIPE_TAGGING_V247_JS_OK");
"""
        proc = subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True)
        self.assertIn("RECIPE_TAGGING_V247_JS_OK", proc.stdout)


if __name__ == "__main__":
    unittest.main()
