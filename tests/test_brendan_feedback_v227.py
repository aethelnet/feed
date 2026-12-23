import http.client
import json
import pathlib
import subprocess
import tempfile
import threading
import unittest

import feed_server


ROOT = pathlib.Path(__file__).resolve().parent.parent
APP_JS = ROOT / "app.js"
I18N_JS = ROOT / "i18n.js"
INDEX_HTML = ROOT / "index.html"
STYLE_CSS = ROOT / "style.css"
SW_JS = ROOT / "sw.js"


class TestBrendanFeedbackV227(unittest.TestCase):
    def test_js_syntax_and_sw_version(self):
        for js_path in (APP_JS, I18N_JS, SW_JS):
            subprocess.run(["node", "--check", str(js_path)], check=True)
        sw_src = SW_JS.read_text(encoding="utf-8")
        self.assertIn('CACHE_NAME = "feed-shell-v227"', sw_src)
        self.assertIn('url.pathname.startsWith("/s/")', sw_src)

    def test_short_recipe_store_and_http_redirect(self):
        with tempfile.TemporaryDirectory() as td:
            db_path = pathlib.Path(td) / "social.sqlite3"
            store = feed_server.SocialStore(db_path)
            sample_token = "z.vVTratswFH4Vc0bKBnJlO45jC8ooy8IYBEZb6I9gimTJsRbfkO1cKIE9xN5l"
            slug = store.create_short_recipe(sample_token)
            self.assertEqual(len(slug), 10)
            # Content-addressed determinism: same token -> exact same slug
            self.assertEqual(store.create_short_recipe(f"#card-recipe={sample_token}"), slug)
            self.assertEqual(store.get_short_recipe(slug), sample_token)

            handler_cls = type(
                "ShortLinkTestHandler",
                (feed_server.FeedRequestHandler,),
                {"social_store": store, "public_relay": True},
            )
            srv = feed_server.ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                conn.request(
                    "POST",
                    "/api/share/short",
                    body=json.dumps({"token": sample_token}),
                    headers={"Content-Type": "application/json", "Origin": f"http://127.0.0.1:{port}", "Host": f"127.0.0.1:{port}"},
                )
                resp = conn.getresponse()
                data = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(resp.status, 201)
                self.assertTrue(data["ok"])
                self.assertEqual(data["slug"], slug)
                self.assertEqual(data["path"], f"/s/{slug}")

                # JSON lookup for cached SW navigation
                conn.request("GET", f"/api/share/short?slug={slug}")
                r2 = conn.getresponse()
                d2 = json.loads(r2.read().decode("utf-8"))
                self.assertEqual(r2.status, 200)
                self.assertEqual(d2["token"], sample_token)

                # Direct self-referencing 302 redirect /s/<slug> -> /#card-recipe=<token>
                conn.request("GET", f"/s/{slug}")
                r3 = conn.getresponse()
                r3.read()
                self.assertEqual(r3.status, 302)
                self.assertEqual(r3.getheader("Location"), f"/#card-recipe={sample_token}")
                conn.close()
            finally:
                srv.shutdown()
                srv.server_close()

    def test_calm_frontdoor_and_inline_shared_subcards_present(self):
        app_src = APP_JS.read_text(encoding="utf-8")
        html_src = INDEX_HTML.read_text(encoding="utf-8")
        css_src = STYLE_CSS.read_text(encoding="utf-8")

        self.assertIn('id="btn-top-search"', html_src)
        self.assertIn('id="btn-top-more"', html_src)
        self.assertIn("body.is-calm-frontdoor", css_src)
        self.assertIn(".cm-shared-subs", css_src)
        self.assertIn("data-open-shared-sub", app_src)
        self.assertIn("collectionOnly: false", app_src)
        self.assertIn("/api/share/short", app_src)

    def test_i18n_v227_no_sheet_title_leak_in_farsi(self):
        js = f"""
const fs = require("fs");
const src = fs.readFileSync({str(I18N_JS)!r}, "utf8");
const els = new Map();
function mk(id, txt) {{
  const el = {{
    id, textContent: txt, innerHTML: txt, title: "", attrs: {{}},
    classList: {{ toggle() {{}} }},
    firstChild: {{ nodeType: 3, textContent: txt }},
    lastChild: {{ nodeType: 3, textContent: txt }},
    getAttribute(k) {{ return this.attrs[k] || ""; }},
    setAttribute(k, v) {{ this.attrs[k] = v; if (k === "title") this.title = v; }},
    querySelector() {{ return null; }},
    closest() {{ return null; }},
  }};
  els.set("#" + id, el);
  return el;
}}
mk("btn-top-search", "Suche");
mk("btn-top-more", "Mehr");
const sh = mk("btn-mode-sheet", "Blatt");
global.window = {{}};
global.location = {{ search: "?lang=fa", pathname: "/", hash: "" }};
global.localStorage = {{ getItem() {{ return null; }}, setItem() {{}} }};
global.navigator = {{ language: "fa" }};
global.document = {{
  documentElement: {{ lang: "de", dir: "ltr" }},
  body: {{ classList: {{ toggle() {{}} }} }},
  title: "",
  getElementById(id) {{ return els.get("#" + id) || null; }},
  querySelector(sel) {{ return els.get(sel) || null; }},
  querySelectorAll() {{ return []; }},
}};
eval(src);
global.window.FEED_I18N.applyStaticDom();
if (els.get("#btn-top-search").textContent !== "جستجو") throw new Error("FA search wrong: " + els.get("#btn-top-search").textContent);
if (els.get("#btn-top-more").textContent !== "بیشتر") throw new Error("FA more wrong: " + els.get("#btn-top-more").textContent);
if (sh.title.includes("Full-screen Sheet")) throw new Error("FA sheet title leaked English: " + sh.title);
console.log("V227_I18N_OK");
"""
        proc = subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True)
        self.assertIn("V227_I18N_OK", proc.stdout)


if __name__ == "__main__":
    unittest.main()
