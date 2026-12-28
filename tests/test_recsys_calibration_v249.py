# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Niklas Herlyn
"""Regression tests for v249: Steck (2018) Calibrated Reranking & Discriminative Context Radar."""

import json
import pathlib
import subprocess
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent


class RecSysCalibrationV249Tests(unittest.TestCase):
    def test_steck_calibration_and_radar_entropy_invariants(self):
        js = f"""
const fs = require("fs");
const vm = require("vm");
const appSrc = fs.readFileSync({json.dumps(str(ROOT / "app.js"))}, "utf8");

function extractBlock(startMarker, endMarker) {{
  const i = appSrc.indexOf(startMarker);
  const j = appSrc.indexOf(endMarker, i);
  if (i < 0 || j < 0) throw new Error("Marker not found: " + startMarker + " .. " + endMarker);
  return appSrc.slice(i, j);
}}

const metaSlice = extractBlock("const RECIPE_META_TAGS = new Set(", "const DEMO_CARD_IDS =");
const interleaveSlice = extractBlock("// v249: Steck (2018)", "// ==================== V81B:");
const radarSlice = extractBlock("const computeRadarRankScore = (totalHits, w, isBanned) => {{", "const allEntries =");

const ctx = {{
  DATA: {{ cards: [] }},
  IS_DEMO_BOOT: false,
  state: {{ lastSpaceAuditBySpace: {{}}, spatialTagsByCard: {{}} }},
  isBuiltInDemoCard: () => false,
  clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
  denom: 20,
}};
vm.runInNewContext(metaSlice + "\\n" + interleaveSlice + "\\n" + radarSlice + `
  this._exports = {{ interleaveRankedDeck, computeRadarRankScore }};
`, ctx);
const {{ interleaveRankedDeck, computeRadarRankScore }} = ctx._exports;

// 1. Steck 2018: 30 dominant Architektur cards + 4 underrepresented Mykologie cards (50/50 recipe)
const deck = [];
deck.push({{ id: "pin-1", tags: ["architektur"], cluster: "PinnedSrc", _eval: {{ score: 1.0, directPin: true, contentClass: "editorial" }} }});
for (let i = 0; i < 30; i++) {{
  deck.push({{
    id: "arch-" + i,
    tags: ["architektur"],
    cluster: "ArchSrc" + (i % 6),
    _eval: {{ score: 3.4 - i * 0.015, contentClass: "editorial", matchedTags: [{{ tag: "architektur", w: 0.85 }}] }},
  }});
}}
for (let i = 0; i < 4; i++) {{
  deck.push({{
    id: "myko-" + i,
    tags: ["mykologie"],
    cluster: "MykoSrc" + i,
    _eval: {{ score: 2.65 - i * 0.04, contentClass: "editorial", matchedTags: [{{ tag: "mykologie", w: 0.85 }}] }},
  }});
}}
deck.push({{ id: "cat-1", tags: ["mykologie"], cluster: "MusicBrainz", _eval: {{ score: 2.9, contentClass: "catalog" }} }});

const res = interleaveRankedDeck(deck, new Set(["pin-1"]), {{ architektur: 0.85, mykologie: 0.85 }});

// Invariant A: Exact permutation (zero dropped, zero duplicated)
if (res.length !== deck.length) throw new Error("Length mismatch: " + res.length + " vs " + deck.length);
if (new Set(res.map((c) => c.id)).size !== deck.length) throw new Error("Duplicate card in output");

// Invariant B: Anchors stay strictly first; catalog stubs stay strictly last
if (res[0].id !== "pin-1") throw new Error("Pin moved from anchor slot: " + res[0].id);
if (res[res.length - 1].id !== "cat-1") throw new Error("Catalog stub moved off tail: " + res[res.length - 1].id);

// Invariant C: Underrepresented topic surfaces right into inner ring (top 6 non-anchor cards!)
const top6Ids = res.slice(1, 7).map((c) => c.id);
const mykoInTop6 = top6Ids.filter((id) => id.startsWith("myko-")).length;
if (mykoInTop6 < 2) throw new Error("Steck calibration failed to pull Mykologie into inner ring: " + JSON.stringify(top6Ids));

// Invariant D: Garbage quality guard — low-score (-1.5) card must NOT jump ahead of +3.4 cards!
const deckBad = [];
for (let i = 0; i < 12; i++) {{
  deckBad.push({{
    id: "arch-" + i, tags: ["architektur"], cluster: "Src" + i,
    _eval: {{ score: 3.4 - i * 0.05, contentClass: "editorial" }},
  }});
}}
deckBad.push({{
  id: "bad-myko", tags: ["mykologie"], cluster: "SpamSrc",
  _eval: {{ score: -1.5, contentClass: "discourse" }},
}});
const resBad = interleaveRankedDeck(deckBad, new Set(), {{ architektur: 0.85, mykologie: 0.85 }});
const badIdx = resBad.findIndex((c) => c.id === "bad-myko");
if (badIdx < 8) throw new Error("Low-quality card jumped too high: index " + badIdx);

// Invariant E: Single-topic recipe produces exact same result as no recipe weights
const resOne = interleaveRankedDeck(deck, new Set(["pin-1"]), {{ architektur: 0.85 }});
const resNone = interleaveRankedDeck(deck, new Set(["pin-1"]), null);
if (resOne.map((c) => c.id).join(",") !== resNone.map((c) => c.id).join(",")) {{
  throw new Error("Single-topic calibration altered uncalibrated baseline!");
}}

// Invariant F: Discriminative Radar Entropy (20-card desk)
const sUbiquitous = computeRadarRankScore(20, 0, false); // 100% of cards (doesn't separate!)
const sHalf = computeRadarRankScore(10, 0, false);       // 50% of cards (ideal separator!)
const sThird = computeRadarRankScore(6, 0, false);       // 30% of cards (strong separator!)
const sSingle = computeRadarRankScore(1, 0, false);      // 5% singleton noise
const sBanned = computeRadarRankScore(2, -1.35, true);   // actively excluded by user
if (!(sHalf > sThird && sThird > sUbiquitous && sUbiquitous > sSingle)) {{
  throw new Error("Bad radar separation ranking: " + JSON.stringify({{ sHalf, sThird, sUbiquitous, sSingle }}));
}}
if (!(sBanned > sUbiquitous)) {{
  throw new Error("Active/banned recipe tag lost priority: " + JSON.stringify({{ sBanned, sUbiquitous }}));
}}

console.log("RECSYS_CALIBRATION_V249_OK", JSON.stringify({{ top6Ids, sHalf: +sHalf.toFixed(2), sThird: +sThird.toFixed(2), sUbiquitous: +sUbiquitous.toFixed(2), sSingle: +sSingle.toFixed(2) }}));
"""
        proc = subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True)
        self.assertIn("RECSYS_CALIBRATION_V249_OK", proc.stdout)


if __name__ == "__main__":
    unittest.main()
