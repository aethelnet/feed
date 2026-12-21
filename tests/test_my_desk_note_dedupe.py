"""Regression tests for My Desk duplicate note/sheet reconciliation in Feed."""
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class TestMyDeskNoteDedupe(unittest.TestCase):
    def test_app_and_sw_syntax(self):
        if not shutil.which("node"):
            self.skipTest("node not installed")
        for fname in ("app.js", "sw.js"):
            proc = subprocess.run(["node", "--check", str(ROOT / fname)], capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, msg=f"{fname} syntax error: {proc.stderr}")

    def test_reconcile_and_render_dedupe_behavioral(self):
        if not shutil.which("node"):
            self.skipTest("node not installed")
        script = r"""
const fs = require("fs");
const src = fs.readFileSync(process.argv[1], "utf8");
function extractFn(name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error("Missing " + name);
  let p = src.indexOf("(", start);
  let pDepth = 0;
  for (; p < src.length; p++) {
    if (src[p] === "(") pDepth++;
    else if (src[p] === ")") {
      pDepth--;
      if (pDepth === 0) break;
    }
  }
  let i = src.indexOf("{", p);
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

const isMarginaliaNoteCard = (c) => !!(c && c.replyTo && !c.sheetDocId && !c.isForgeDoc);
const stripSheetMarkdownForSnippet = (md) => String(md || "").replace(/^#+\s*/gm, "").trim();
const deletedIds = [];
const savedIds = [];
let persistedSpaces = 0;
const ENG = {
  saveLocalCard: async (c) => { savedIds.push(c.id); },
  deleteLocalCard: async (id) => { deletedIds.push(id); },
};
const persistSpacesLocal = () => { persistedSpaces += 1; };
const window = { FEED_SOCIAL: { getIdentity: () => ({ pubId: "pub_niklas" }) } };

const DATA = {
  cards: [
    // Case 1: Local note + its published relay twin (different IDs, linked by relayPostId/socialPostId)
    { id: "sheet-local-1", isUserLocal: true, sheetDocId: "doc_1", relayPostId: "post_abc", title: "Hallo Welt!", body: "Erster Gedanke", updatedAt: 200 },
    { id: "soc-post_abc", isSocialRelayPost: true, socialPostId: "post_abc", socialPubId: "pub_niklas", title: "# Hallo Welt!", body: "Erster Gedanke", geo: { lat: 52.5, lon: 13.4, ts: 250 }, updatedAt: 190 },

    // Case 2: Two local cards from multi-device E2EE sync sharing same sheetDocId
    { id: "sheet-dev-a", isUserLocal: true, sheetDocId: "doc_2", title: "Dismeteo", body: "Notiz A", sheetBodyHtml: "<p>Rich</p>", updatedAt: 300 },
    { id: "sheet-dev-b", isUserLocal: true, sheetDocId: "doc_2", title: "Dismeteo", body: "Notiz A", updatedAt: 100 },

    // Case 3: Own quick note (NO sheetDocId!) + self relay shadow with markdown heading prefix
    { id: "local-quick-1", isUserLocal: true, title: "Pink Siifu", body: "Billy Woods Retrogott", updatedAt: 400 },
    { id: "soc-self-999", isSocialRelayPost: true, socialPostId: "self-999", socialPubId: "pub_niklas", title: "> Pink Siifu", body: "Billy Woods Retrogott", updatedAt: 350 },

    // Case 4: Distinct own note (MUST survive!)
    { id: "local-distinct", isUserLocal: true, title: "Ganz andere Notiz", body: "Bleibt allein", updatedAt: 500 },

    // Case 5: Two distinct friend relay posts (MUST both survive!)
    { id: "soc-friend-1", isSocialRelayPost: true, socialPostId: "f1", socialPubId: "pub_alice", title: "Friend Note", body: "From Alice", updatedAt: 510 },
    { id: "soc-friend-2", isSocialRelayPost: true, socialPostId: "f2", socialPubId: "pub_bob", title: "Friend Note", body: "From Alice", updatedAt: 520 },
  ],
};
const state = {
  spaces: [{ id: "mein-tisch", curatedCardIds: ["sheet-local-1", "soc-post_abc", "sheet-dev-b", "local-distinct"] }],
  pinsBySpace: { "mein-tisch": [{ baseId: "sheet-dev-b", x: 1, y: 2 }] },
};

for (const fn of [
  "normalizeNoteTextFingerprint",
  "isOwnNoteOrSheetCard",
  "noteCardDedupeKeys",
  "scoreCanonicalNoteWinner",
  "mergeDuplicateNoteIntoWinner",
  "dedupeNoteCandidatesForSpace",
  "reconcileDuplicateNoteCards",
]) {
  eval(extractFn(fn));
}

// Verify render-time safety net before mutation
const renderDeduped = dedupeNoteCandidatesForSpace(DATA.cards, new Set(["sheet-dev-b"]), "pub_niklas");
if (renderDeduped.length !== 6) {
  throw new Error("Expected 6 unique candidates from render dedupe, got " + renderDeduped.length);
}

// Verify full lossless reconciliation
const res = reconcileDuplicateNoteCards({ persist: true });
if (res.removedCount !== 3) throw new Error("Expected 3 removed duplicates, got " + res.removedCount);
const ids = DATA.cards.map((c) => c.id);
if (!ids.includes("sheet-local-1") || ids.includes("soc-post_abc")) throw new Error("Case 1 failed: " + ids);
const w1 = DATA.cards.find((c) => c.id === "sheet-local-1");
if (!w1.geo || w1.geo.lat !== 52.5) throw new Error("Case 1 lost geo metadata during merge");
if (ids.filter((x) => x === "sheet-dev-a" || x === "sheet-dev-b").length !== 1) throw new Error("Case 2 failed: " + ids);
if (!ids.includes("local-quick-1") || ids.includes("soc-self-999")) throw new Error("Case 3 failed: " + ids);
if (!ids.includes("local-distinct")) throw new Error("Case 4 wrongly removed distinct note");
if (!ids.includes("soc-friend-1") || !ids.includes("soc-friend-2")) throw new Error("Case 5 wrongly merged other authors' relay posts");

// Verify curatedCardIds and pins were cleanly remapped without duplicates
const cur = state.spaces[0].curatedCardIds;
if (cur.includes("soc-post_abc")) throw new Error("Stale duplicate left in curatedCardIds: " + cur);
if (new Set(cur).size !== cur.length) throw new Error("Duplicate IDs in curatedCardIds: " + cur);
if (deletedIds.length !== 3) throw new Error("Expected 3 IndexedDB deletions, got " + deletedIds.length);
console.log("DEDUPE_BEHAVIOR_OK", JSON.stringify({ remaining: ids.length, removed: res.removedCount, remapped: res.remapped }));
"""
        proc = subprocess.run(["node", "-e", script, str(ROOT / "app.js")], capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, msg=f"Node check failed:\nSTDOUT:{proc.stdout}\nSTDERR:{proc.stderr}")
        self.assertIn("DEDUPE_BEHAVIOR_OK", proc.stdout)


if __name__ == "__main__":
    unittest.main()
