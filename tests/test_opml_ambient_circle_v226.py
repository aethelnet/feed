import pathlib
import re
import subprocess
import unittest


ROOT = pathlib.Path(__file__).resolve().parent.parent
APP_JS = ROOT / "app.js"
INDEX_HTML = ROOT / "index.html"
SW_JS = ROOT / "sw.js"


def extract_block(src: str, marker: str) -> str:
    start = src.index(marker)
    scan_from = src.index(")", start) if marker.startswith("function ") else start
    open_ch = "{"
    close_ch = "}"
    i = src.index(open_ch, scan_from)
    depth = 0
    for pos in range(i, len(src)):
        ch = src[pos]
        if ch == open_ch:
            depth += 1
        elif ch == close_ch:
            depth -= 1
            if depth == 0:
                end = pos + 1
                if end < len(src) and src[end] == ";":
                    end += 1
                return src[start:end]
    raise RuntimeError(f"Unclosed block for {marker}")


class TestOpmlAndAmbientCircleV226(unittest.TestCase):
    def test_parse_opml_preserves_nested_folders_and_dedupes(self):
        src = APP_JS.read_text(encoding="utf-8")
        parse_fn = extract_block(src, "function parseOpmlFeeds(")
        packs_obj = extract_block(src, "const CURATED_OPML_PACKS =")
        js = f"""
{packs_obj}
{parse_fn}

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <body>
    <outline text="Audio &amp; DSP" title="Audio &amp; DSP">
      <outline type="rss" text="lines" xmlUrl="https://llllllll.co/latest.rss" />
      <outline type="rss" text="CDM" xmlUrl="https://cdm.link/feed/" />
      <outline type="rss" text="Dup" xmlUrl="https://llllllll.co/latest.rss" />
    </outline>
    <outline text="Kultur">
      <outline type="rss" text="Hyperallergic" xmlUrl="https://hyperallergic.com/feed/" />
      <outline type="rss" text="Bad" xmlUrl="javascript:alert(1)" />
    </outline>
  </body>
</opml>`;

const res = parseOpmlFeeds(xml);
if (res.length !== 3) throw new Error("Expected 3 feeds, got " + JSON.stringify(res));
if (res[0].group !== "Audio & DSP" || res[2].group !== "Kultur") throw new Error("Groups lost: " + JSON.stringify(res));
const packKeys = Object.keys(CURATED_OPML_PACKS);
if (packKeys.length < 4) throw new Error("Missing curated packs: " + packKeys);
for (const k of packKeys) {{
  for (const f of CURATED_OPML_PACKS[k].feeds) {{
    if (!/^https:\\/\\//.test(f.url)) throw new Error("Non-HTTPS feed in pack " + k + ": " + f.url);
  }}
}}
console.log("OPML_PACKS_OK");
"""
        proc = subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True)
        self.assertIn("OPML_PACKS_OK", proc.stdout)

    def test_ambient_circle_deg2_and_radar(self):
        src = APP_JS.read_text(encoding="utf-8")
        amb_fn = extract_block(src, "function collectAmbientCircleSnapshot(")
        js = f"""
{amb_fn}

const snap = collectAmbientCircleSnapshot({{
  selfPubId: "pub_me",
  following: {{ pub_friend: {{ name: "Amos" }} }},
  vouches: {{ pub_friend: {{ name: "Amos", mutual: true }} }},
  muted: {{ pub_muted: {{ name: "Troll" }} }},
  wotNodes: {{
    pub_friend: {{ degree: 1, name: "Amos" }},
    pub_d2_a: {{ degree: 2, name: "Mira", via: "pub_friend", weight: 2 }},
    pub_d2_b: {{ degree: 2, name: "Jonas", viaName: "Amos", weight: 1 }},
    pub_muted: {{ degree: 2, name: "Troll", via: "pub_friend", weight: 3 }},
  }},
  cards: [
    {{ id: "c1", isSocialRelayPost: true, socialPubId: "pub_d2_a", socialDegree: 2, url: "https://llllllll.co/t/1", tags: ["dsp", "modular", "rss"] }},
    {{ id: "c2", isSocialRelayPost: true, socialPubId: "pub_friend", socialDegree: 1, url: "https://llllllll.co/t/2", tags: ["dsp", "synth"] }},
    {{ id: "c3", isSocialRelayPost: true, socialPubId: "pub_d2_b", socialDegree: 2, url: "https://hyperallergic.com/a", tags: ["kunst", "dsp"] }},
    {{ id: "c4", isSocialRelayPost: true, socialPubId: "pub_muted", socialDegree: 2, url: "https://spam.example/x", tags: ["spam"] }},
  ],
}});

if (snap.deg2Total !== 2) throw new Error("Expected 2 unfollowed deg2 peers: " + JSON.stringify(snap));
if (snap.deg2Peers[0].name !== "Mira" || snap.deg2Peers[0].via !== "Amos") throw new Error("Bad deg2 order/via: " + JSON.stringify(snap.deg2Peers));
if (snap.sourceMode !== "circle") throw new Error("Expected circle mode");
if (snap.topDomains[0].domain !== "llllllll.co" || snap.topDomains[0].count !== 2) throw new Error("Bad domains: " + JSON.stringify(snap.topDomains));
if (snap.topTags[0].tag !== "dsp" || snap.topTags[0].count !== 3) throw new Error("Bad tags: " + JSON.stringify(snap.topTags));
if (snap.topTags.some((t) => t.tag === "spam" || t.tag === "rss")) throw new Error("Leaked muted/stop tag: " + JSON.stringify(snap.topTags));

// Cold-start fallback to real imported RSS/OPML feeds when circle has 0 posts yet
const cold = collectAmbientCircleSnapshot({{
  selfPubId: "pub_me",
  cards: [
    {{ id: "r1", isRssItem: true, url: "https://cdm.link/post1", tags: ["audio", "linux"] }},
    {{ id: "r2", isRssItem: true, url: "https://cdm.link/post2", tags: ["audio"] }},
    {{ id: "d1", isRssItem: true, isDemo: true, url: "https://demo.invalid/x", tags: ["demo-only"] }},
  ],
}});
if (cold.sourceMode !== "feeds" || cold.topDomains[0].domain !== "cdm.link" || cold.topTags[0].tag !== "audio") {{
  throw new Error("Bad cold-start radar: " + JSON.stringify(cold));
}}
console.log("AMBIENT_CIRCLE_OK");
"""
        proc = subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True)
        self.assertIn("AMBIENT_CIRCLE_OK", proc.stdout)

    def test_html_hooks_and_sw_version(self):
        html = INDEX_HTML.read_text(encoding="utf-8")
        self.assertIn('data-src-opml-pack="audio-dsp"', html)
        self.assertIn('data-src-opml-pack="smallweb-oss"', html)
        self.assertIn('data-src-opml-pack="art-culture"', html)
        self.assertIn('data-src-opml-pack="indie-games"', html)
        m = re.search(r"feed-shell-v(\d+)", SW_JS.read_text(encoding="utf-8"))
        self.assertIsNotNone(m)
        self.assertGreaterEqual(int(m.group(1)), 226)


if __name__ == "__main__":
    unittest.main()
