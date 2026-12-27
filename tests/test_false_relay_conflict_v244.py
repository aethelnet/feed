import pathlib
import re
import subprocess
import unittest


ROOT = pathlib.Path(__file__).resolve().parent.parent
APP_JS = ROOT / "app.js"
SW_JS = ROOT / "sw.js"


def extract_fn(src: str, marker: str) -> str:
    start = src.index(marker)
    i = src.index("{", src.index(")", start))
    depth = 0
    for pos in range(i, len(src)):
        ch = src[pos]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return src[start : pos + 1]
    raise RuntimeError(f"Unclosed function for {marker}")


class TestFalseRelayConflictV244(unittest.TestCase):
    def test_js_syntax_and_offline_order(self):
        for fname in ("app.js", "sheet.js", "social.js", "i18n.js", "sw.js"):
            proc = subprocess.run(["node", "--check", str(ROOT / fname)], capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, f"{fname}: {proc.stderr}")
        app_src = APP_JS.read_text(encoding="utf-8")
        # Offline bundle buttons now sit cleanly above the folded QR pairing radio
        self.assertLess(app_src.index('id="btn-soc-offline-export"'), app_src.index('id="soc-p2p-qr-details"'))
        m = re.search(r"feed-shell-v(\d+)", SW_JS.read_text(encoding="utf-8"))
        self.assertIsNotNone(m)
        self.assertGreaterEqual(int(m.group(1)), 244)

    def test_runtime_false_conflict_prevention_autoheal_and_true_conflict_preservation(self):
        src = APP_JS.read_text(encoding="utf-8")
        needed = [
            "function normalizeNoteTextFingerprint(",
            "function stripSheetMarkdownForSnippet(",
            "function fnv64Hex(",
            "function sanitizeBlocksForRev(",
            "function sanitizeLayoutForRev(",
            "function extractCardRevPayload(",
            "function revContentHash(",
            "function buildRevMap(",
            "function isRevAncestor(",
            "function pruneCardRevisions(",
            "function ensureCardBaseRevision(",
            "function markCardRevisionsSynced(",
            "function isReadOnlyRelayMirrorCard(",
            "function isSyntheticRelayMirrorConflictRev(",
            "function pruneSyntheticRelayConflicts(",
            "function mergeCardVersions(",
        ]
        helpers = "\n\n".join(extract_fn(src, m) for m in needed)
        script = f"""
const T = (de, en) => de;
const cleanCardSourceName = (s) => String(s || "").replace(/\\s*·\\s*✓$/g, "").trim();
{helpers}

const relayMarkdown = `# Hallo Welt!
#bandcamp #diggaz #riot

> Moor Mother & billy woods
> — **Moor Mother & billy woods**, *BRASS*[^1]

too many people too cold

---

## Quellen

[^1]: **Moor Mother & billy woods**: *BRASS* (Abgerufen 2026-12-02) — https://billywoods.bandcamp.com/album/brass`;

const relayMirror = {{
  id: "soc-8bc3fd7aabc18203",
  isSocialRelayPost: true,
  socialPostId: "8bc3fd7aabc18203",
  socialPubId: "003158a9133a",
  author: "nika · ✓",
  title: "Hallo Welt!",
  body: "Moor Mother & billy woods",
  blocks: [{{ type: "text", text: relayMarkdown }}],
  tags: ["bandcamp", "diggaz"],
  createdAt: 1796814058000,
}};

const vaultSheet = {{
  id: "sheet-card-hw1",
  isUserLocal: true,
  sheetDocId: "sh-hw1",
  relayPostId: "8bc3fd7aabc18203",
  author: "Du · Blatt",
  title: "Hallo Welt!",
  body: "Mille Plateaux",
  blocks: [
    {{ type: "text", text: "Mille Plateaux" }},
    {{ type: "text", text: "too many people too cold" }},
    {{ type: "text", text: "Moor Mother & billy woods" }},
  ],
  tags: ["bandcamp", "diggaz"],
  revId: "r-v7head",
  revDepth: 7,
  revisions: [
    {{ revId: "r-v1root", parents: [], depth: 1, at: 1796810000000, by: "003158a9", byPubId: "003158a9133a", kind: "seed", synced: true, contentHash: "h1", title: "Hallo Welt!", body: "Start", sheetBodyHtml: "", tags: ["bandcamp"], blocks: [{{ type: "text", text: "Start" }}], layout: null }},
    {{ revId: "r-v7head", parents: ["r-v1root"], depth: 7, at: 1796814000000, by: "003158a9", byPubId: "003158a9133a", kind: "edit", synced: true, contentHash: "h7", title: "Hallo Welt!", body: "Mille Plateaux", sheetBodyHtml: "", tags: ["bandcamp", "diggaz"], blocks: [{{ type: "text", text: "Mille Plateaux" }}, {{ type: "text", text: "too many people too cold" }}], layout: null }},
  ],
  conflictHeads: [],
  updatedAt: 1796814000000,
}};

// 1. Prevention: merging Vault sheet onto existing Relay mirror must NEVER create a conflict!
const m1 = mergeCardVersions(relayMirror, vaultSheet);
if (m1.conflictDetected) throw new Error("Case 1 failed: false conflict detected on Relay mirror vs Vault sheet");
if ((m1.card.conflictHeads || []).length !== 0) throw new Error("Case 1 failed: conflictHeads non-empty: " + JSON.stringify(m1.card.conflictHeads));
if (m1.card.id !== "sheet-card-hw1" || !m1.card.isUserLocal) throw new Error("Case 1 failed: canonical sheet card not adopted");

// 2. Auto-heal: existing poisoned Hallo Welt! card with synthetic r0- seed from nika must self-heal cleanly!
const poisoned = JSON.parse(JSON.stringify(vaultSheet));
poisoned.revisions.push({{
  revId: "r0-fake1234",
  parents: [],
  depth: 1,
  at: 1796814060000,
  by: "nika",
  byPubId: "",
  kind: "seed",
  synced: true,
  contentHash: "hfake",
  title: "Hallo Welt!",
  body: "Moor Mother & billy woods",
  sheetBodyHtml: "",
  tags: ["bandcamp"],
  blocks: [{{ type: "text", text: relayMarkdown }}],
  layout: null,
}});
poisoned.conflictHeads = ["r0-fake1234"];
const healed = pruneSyntheticRelayConflicts(poisoned);
if (!healed) throw new Error("Case 2 failed: poisoned Hallo Welt! conflict was not auto-healed");
if (poisoned.conflictHeads.length !== 0) throw new Error("Case 2 failed: conflictHeads still present");
if (poisoned.revisions.some((r) => r.revId === "r0-fake1234")) throw new Error("Case 2 failed: synthetic r0 revision not stripped");

// 3. True concurrent offline edit between 2 devices MUST STILL be detected and NEVER pruned!
const devA = JSON.parse(JSON.stringify(vaultSheet));
devA.revId = "r-devA-v8";
devA.revDepth = 8;
devA.body = "Laptop offline edit";
devA.blocks = [{{ type: "text", text: "Laptop offline edit" }}];
devA.revisions.push({{
  revId: "r-devA-v8",
  parents: ["r-v7head"],
  depth: 8,
  at: 1796815000000,
  by: "nika",
  byPubId: "003158a9133a",
  kind: "edit",
  synced: false,
  contentHash: "hA8",
  title: "Hallo Welt!",
  body: "Laptop offline edit",
  sheetBodyHtml: "",
  tags: ["bandcamp"],
  blocks: [{{ type: "text", text: "Laptop offline edit" }}],
  layout: null,
}});

const devB = JSON.parse(JSON.stringify(vaultSheet));
devB.revId = "r-devB-v8";
devB.revDepth = 8;
devB.body = "Phone offline edit";
devB.blocks = [{{ type: "text", text: "Phone offline edit" }}];
devB.revisions.push({{
  revId: "r-devB-v8",
  parents: ["r-v7head"],
  depth: 8,
  at: 1796815100000,
  by: "nika",
  byPubId: "003158a9133a",
  kind: "edit",
  synced: true,
  contentHash: "hB8",
  title: "Hallo Welt!",
  body: "Phone offline edit",
  sheetBodyHtml: "",
  tags: ["bandcamp"],
  blocks: [{{ type: "text", text: "Phone offline edit" }}],
  layout: null,
}});

const m3 = mergeCardVersions(devA, devB);
if (!m3.conflictDetected || m3.card.conflictHeads.length !== 1) {{
  throw new Error("Case 3 failed: real offline conflict was dropped: " + JSON.stringify(m3));
}}
if (pruneSyntheticRelayConflicts(m3.card)) {{
  throw new Error("Case 3 failed: real offline conflict was falsely pruned");
}}
console.log("FALSE_CONFLICT_TESTS_OK");
"""
        proc = subprocess.run(["node", "--input-type=commonjs"], input=script, capture_output=True, text=True, check=True)
        self.assertIn("FALSE_CONFLICT_TESTS_OK", proc.stdout)


if __name__ == "__main__":
    unittest.main()
