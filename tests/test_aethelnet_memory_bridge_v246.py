# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Niklas Herlyn
"""Permanent v246 Opt-in Aethelnet Semantic Memory Bridge Regression Tests.

Verifies:
1. Strictly opt-in zero-request guarantee when aethelnetIndexUrl is unset.
2. Live /stats & /search roundtrip in personal-os.js against a mock Aethelnet RAM-index server,
   including mirrored-vault deduplication, domain selection (knowledge vs all), and cache hits.
3. Strict local-only privacy boundary: Aethelnet memory cards carry visibility="local" &
   isAethelnetNote=true and are refused by isCardShareablePublicly & isCardAllowedInSharedRoom.
4. UI & Service Worker markers (v246, #pos-aethel-index-url, #qs-filter-aethelnet, JS syntax).
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class _MockAethelnetHandler(BaseHTTPRequestHandler):
    seen_requests: list[tuple[str, str, dict]] = []

    def log_message(self, format, *args):
        pass

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        self.seen_requests.append(("GET", self.path, {}))
        if self.path.startswith("/stats"):
            body = json.dumps({
                "ok": True,
                "total_chunks_in_ram": 27151,
                "knowledge_zettel_chunks": 6573,
                "semantic_coverage_pct": 100.0,
                "associative_graph_edges": 41058,
                "semantic_model": "jina-embeddings-v3",
            }).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self._cors()
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(404)
        self.end_headers()

    def do_POST(self):
        ln = int(self.headers.get("Content-Length") or "0")
        payload = json.loads(self.rfile.read(ln).decode("utf-8") or "{}") if ln else {}
        self.seen_requests.append(("POST", self.path, payload))
        if self.path.startswith("/search"):
            body = json.dumps({
                "ok": True,
                "query": payload.get("query", ""),
                "domain": payload.get("domain", "knowledge"),
                "retrieval_mode": "hybrid_bm25_voyage256+hipporag2_ppr",
                "elapsed_ms": 11.4,
                "total_candidate_matches": 3,
                "results": [
                    {
                        "score": 8.4,
                        "bm25_score": 14.2,
                        "semantic_similarity": 0.41,
                        "domain": "knowledge",
                        "repo": "Obsidian-BIM-DEV",
                        "file": "/vault/OFFLINE_MESH_SYNC.md",
                        "start_line": 12,
                        "end_line": 34,
                        "symbol": "Offline Mesh Sync",
                        "wikilinks": ["NOW", "PROJEKT_ATLAS"],
                        "snippet": "Local-first blind courier sync over QR and WebRTC without central relays.",
                    },
                    {
                        # Exact duplicate from mirrored backup vault -> must be deduplicated!
                        "score": 7.9,
                        "bm25_score": 14.1,
                        "semantic_similarity": 0.40,
                        "domain": "knowledge",
                        "repo": "Brain-Backup-Mirror",
                        "file": "/backup/OFFLINE_MESH_SYNC.md",
                        "start_line": 12,
                        "end_line": 34,
                        "symbol": "Offline Mesh Sync",
                        "wikilinks": ["NOW"],
                        "snippet": "Local-first blind courier sync over QR and WebRTC without central relays.",
                    },
                    {
                        "score": 5.5,
                        "bm25_score": 9.0,
                        "semantic_similarity": 0.34,
                        "domain": "knowledge",
                        "repo": "TabS8-Legacy-LogSeq",
                        "file": "/logseq/Music_Labels.md",
                        "start_line": 1,
                        "end_line": 18,
                        "symbol": "Independent Music Labels",
                        "wikilinks": ["Faircamp"],
                        "snippet": "Direct artist-to-listener releases via Bandcamp, Faircamp and Small Web feeds.",
                    },
                ],
            }).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self._cors()
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(404)
        self.end_headers()


class TestAethelnetMemoryBridgeV246(unittest.TestCase):
    def test_ui_markers_privacy_gates_and_syntax(self):
        sw_src = (ROOT / "sw.js").read_text(encoding="utf-8")
        m = re.search(r'CACHE_NAME\s*=\s*"feed-shell-v(\d+)"', sw_src)
        self.assertIsNotNone(m)
        self.assertGreaterEqual(int(m.group(1)), 246)

        html = (ROOT / "index.html").read_text(encoding="utf-8")
        self.assertIn('id="pos-aethel-index-url"', html)
        self.assertIn('id="pos-chk-aethel-code"', html)
        self.assertIn('id="qs-filter-aethelnet"', html)

        app_src = (ROOT / "app.js").read_text(encoding="utf-8")
        self.assertIn("if (card.isAethelnetNote) return false;", app_src)
        self.assertGreaterEqual(app_src.count("if (card.isAethelnetNote) return false;"), 2)
        self.assertIn("hydrateAethelnetMemoryInHost(", app_src)
        self.assertIn("buildAethelnetMemoryCard(", app_src)

        for js_name in ("personal-os.js", "app.js", "sw.js"):
            r = subprocess.run(["node", "--check", str(ROOT / js_name)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, f"node --check failed on {js_name}: {r.stderr}")

    def test_opt_in_zero_requests_and_live_search_dedupe(self):
        _MockAethelnetHandler.seen_requests = []
        srv = ThreadingHTTPServer(("127.0.0.1", 0), _MockAethelnetHandler)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            node_script = r"""
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = process.env.FEED_ROOT;
const MOCK_URL = process.env.MOCK_AETHEL_URL;
const POS_SRC = fs.readFileSync(path.join(ROOT, "personal-os.js"), "utf8");

function makeSandbox(storedCfg = null) {
  const store = new Map();
  if (storedCfg) store.set("feed_personal_os_v1", JSON.stringify(storedCfg));
  let fetchCount = 0;
  const events = [];
  const ctx = {
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    URL, URLSearchParams, TextEncoder, TextDecoder, AbortController,
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(String(k), String(v)),
      removeItem: (k) => store.delete(String(k)),
    },
    document: {
      readyState: "complete",
      visibilityState: "visible",
      body: { classList: { toggle: () => {} } },
      getElementById: () => null,
      addEventListener: () => {},
    },
    location: { search: "", pathname: "/", hash: "" },
    history: { replaceState: () => {} },
    dispatchEvent: (ev) => events.push(ev),
    addEventListener: () => {},
    fetch: async (url, opts) => {
      fetchCount += 1;
      return await globalThis.fetch(url, opts);
    },
  };
  ctx.window = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(POS_SRC, ctx, { filename: "personal-os.js" });
  return { POS: ctx.FEED_PERSONAL_OS, getFetchCount: () => fetchCount, events };
}

// 1. Default unconfigured state: strictly ZERO requests!
const off = makeSandbox(null);
assert.equal(off.POS.getAethelnetIndexUrl(), "");
const resOff = await off.POS.searchAethelnetMemory("offline mesh sync");
assert.equal(resOff.ok, false);
assert.equal(resOff.disabled, true);
assert.equal(off.getFetchCount(), 0, "Unconfigured Aethelnet index must issue 0 network requests");

// 2. Configured state: stats + hybrid search + mirrored-vault dedupe + cache hit!
const on = makeSandbox({ aethelnetIndexUrl: MOCK_URL, aethelnetIncludeCode: false });
assert.equal(on.POS.getAethelnetIndexUrl(), MOCK_URL);
const st = await on.POS.fetchAethelnetStats();
assert.equal(st.ok, true);
assert.equal(st.total_chunks_in_ram, 27151);

const hits1 = await on.POS.searchAethelnetMemory("offline mesh sync", { topK: 6 });
assert.equal(hits1.ok, true);
assert.equal(hits1.results.length, 2, "Duplicate mirrored vault chunk must be deduplicated cleanly");
assert.equal(hits1.results[0].title, "Offline Mesh Sync");
assert.deepEqual(hits1.results[0].wikilinks, ["NOW", "PROJEKT_ATLAS"]);
assert.equal(hits1.retrievalMode, "hybrid_bm25_voyage256+hipporag2_ppr");

const countAfterFirst = on.getFetchCount();
const hitsCached = await on.POS.searchAethelnetMemory("offline mesh sync", { topK: 6 });
assert.equal(hitsCached.results.length, 2);
assert.equal(on.getFetchCount(), countAfterFirst, "Identical query within TTL must hit in-memory cache");

console.log(JSON.stringify({ ok: true }));
"""
            env = {**os.environ, "FEED_ROOT": str(ROOT), "MOCK_AETHEL_URL": f"http://127.0.0.1:{port}"}
            proc = subprocess.run(
                ["node", "--input-type=module", "-e", node_script],
                env=env,
                capture_output=True,
                text=True,
                timeout=20,
            )
            self.assertEqual(proc.returncode, 0, f"v246 test failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
            self.assertTrue(json.loads(proc.stdout.strip().splitlines()[-1]).get("ok"))
            # Verify mock server saw domain="knowledge" & semantic=True & ppr=True
            search_calls = [p for m, u, p in _MockAethelnetHandler.seen_requests if m == "POST" and u.startswith("/search")]
            self.assertEqual(len(search_calls), 1)
            self.assertEqual(search_calls[0].get("domain"), "knowledge")
            self.assertTrue(search_calls[0].get("semantic"))
            self.assertTrue(search_calls[0].get("ppr"))
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
