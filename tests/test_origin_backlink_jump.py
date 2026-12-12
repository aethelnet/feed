"""Regression tests for bidirectional quote/provenance origin jumps in Feed."""
import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class TestOriginBacklinkJump(unittest.TestCase):
    def test_reader_handles_ip_open_origin_on_front_side(self):
        app_js = (ROOT / "app.js").read_text(encoding="utf-8")
        # handleReaderClick must handle [data-ip-open-origin] OUTSIDE `if (state.readerShowBack)`
        idx_back = app_js.index("if (state.readerShowBack) {")
        idx_jump = app_js.index('const jumpEl = e.target.closest("[data-jump-target]");', idx_back)
        idx_ip_orig = app_js.index('const ipOriginBtn = e.target.closest("[data-ip-open-origin]");', idx_back)
        # Ensure `if (state.readerShowBack)` closed before `ipOriginBtn`
        between = app_js[idx_back:idx_ip_orig]
        self.assertIn("if (handleInPlaceGridClick(e))", between)
        self.assertLess(idx_ip_orig, idx_jump)
        # Quote card summary must preserve originUrl and originPassage
        idx_sync = app_js.index("function syncBspCardSummary(")
        sync_body = app_js[idx_sync : idx_sync + 5800]
        self.assertIn("originUrl: p.originUrl", sync_body)
        self.assertIn("originPassage: passageTxt", sync_body)

    def test_resolve_card_by_origin_ref_behavioral(self):
        if not shutil.which("node"):
            self.skipTest("node not installed")
        app_js = (ROOT / "app.js").read_text(encoding="utf-8")
        script = r"""
const fs = require("fs");
const src = fs.readFileSync(process.argv[1], "utf8");
function extractFn(name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error("Missing " + name);
  let i = src.indexOf("{", start);
  let depth = 0;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error("Unterminated " + name);
}
const getCardPrimaryExternalUrl = (c) => c.url || c.sourceUrl || "";
const DATA = {
  cards: [
    {
      id: "arxiv-new-id-999",
      cid: "cid:geopolitical-model-v1",
      title: "Geopolitical Model of Investment Project Implementation",
      url: "https://arxiv.org/abs/2501.12345/",
      editions: [{ id: "old-edition-id", cid: "cid:ed-old", url: "https://example.org/paper" }],
    },
    {
      id: "local-quote-1",
      isUserLocal: true,
      title: "They interact with each other through a transport network",
    },
  ],
};
const state = {
  currentTiles: [
    { baseId: "ephem-card-7", cid: "cid:ephem-7", title: "Ephemeral Deep Dig Card" },
  ],
};
eval(extractFn("normalizeOriginLookupUrl"));
eval(extractFn("resolveCardByOriginRef"));

// 1. Direct ID match
if (resolveCardByOriginRef({ baseId: "arxiv-new-id-999" })?.id !== "arxiv-new-id-999") throw new Error("direct id failed");
// 2. Rotated ID, matching CID (the exact asymmetry with getCardPublicBacklinks!)
if (resolveCardByOriginRef({ baseId: "arxiv-old-id-111", cid: "cid:geopolitical-model-v1" })?.id !== "arxiv-new-id-999") throw new Error("cid fallback failed");
// 3. Edition ID match
if (resolveCardByOriginRef({ baseId: "old-edition-id" })?.id !== "arxiv-new-id-999") throw new Error("edition id fallback failed");
// 4. Normalized URL match (http vs https, www, trailing slash)
if (resolveCardByOriginRef({ baseId: "missing", url: "http://www.arxiv.org/abs/2501.12345" })?.id !== "arxiv-new-id-999") throw new Error("url fallback failed");
// 5. Exact normalized title rescue
if (resolveCardByOriginRef({ baseId: "missing", title: "  Geopolitical   Model of Investment Project Implementation " })?.id !== "arxiv-new-id-999") throw new Error("title fallback failed");
// 6. Ephemeral desk tile fallback
if (resolveCardByOriginRef({ baseId: "ephem-card-7" })?.baseId !== "ephem-card-7") throw new Error("tile fallback failed");
console.log(JSON.stringify({ ok: true }));
"""
        res = subprocess.run(
            ["node", "-e", script, str(ROOT / "app.js")],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(res.returncode, 0, msg=res.stderr or res.stdout)
        self.assertEqual(json.loads(res.stdout.strip()), {"ok": True})


if __name__ == "__main__":
    unittest.main()
