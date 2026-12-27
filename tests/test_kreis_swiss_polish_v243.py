import pathlib
import re
import subprocess
import unittest


ROOT = pathlib.Path(__file__).resolve().parent.parent
APP_JS = ROOT / "app.js"
SOCIAL_JS = ROOT / "social.js"
STYLE_CSS = ROOT / "style.css"
INDEX_HTML = ROOT / "index.html"
SW_JS = ROOT / "sw.js"


class TestKreisSwissPolishV243(unittest.TestCase):
    def test_js_syntax(self):
        for fname in ("app.js", "sheet.js", "social.js", "i18n.js", "sw.js"):
            proc = subprocess.run(["node", "--check", str(ROOT / fname)], capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, f"{fname}: {proc.stderr}")

    def test_kreis_0px_swiss_consistency(self):
        css = STYLE_CSS.read_text(encoding="utf-8")
        inv_block = css[css.index(".soc-invite-btn {") : css.index(".soc-friends-card {")]
        tab_block = css[css.index(".soc-dock-tabs {") : css.index(".soc-dock-dot {")]
        panel_block = css[css.index(".soc-dock-panel {") : css.index(".soc-alias-form {")]
        self.assertIn("border-radius: 0 !important;", inv_block)
        self.assertNotIn("999px", inv_block)
        self.assertIn("border-radius: 0;", tab_block)
        self.assertNotIn("999px", tab_block)
        self.assertIn("border-radius: 0;", panel_block)
        self.assertNotIn("border-radius: 8px", panel_block)

    def test_peer_alias_roundtrip_and_vault_wiring(self):
        app_src = APP_JS.read_text(encoding="utf-8")
        soc_src = SOCIAL_JS.read_text(encoding="utf-8")
        self.assertIn("aliases: socialPrefs.aliases || {}", app_src)
        self.assertIn("aliases: { ...(rp.aliases || {}), ...(curP.aliases || {}) }", app_src)
        self.assertIn("data-soc-alias-edit", app_src)
        self.assertNotIn(">Atom XML ↗<", app_src)
        self.assertIn("RSS-Abo-Link ↗", app_src)
        # Runtime test of getPeerAlias / setPeerAlias / resolvePeerDisplayName in social.js
        js = f"""
const fs = require("fs");
const store = new Map();
global.window = {{ location: {{ origin: "http://127.0.0.1:8092", pathname: "/", search: "", hash: "" }}, crypto: require("crypto").webcrypto }};
global.localStorage = {{
  getItem: (k) => store.has(k) ? store.get(k) : null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
}};
global.sessionStorage = global.localStorage;
eval(fs.readFileSync({str(SOCIAL_JS)!r}, "utf8"));
const S = global.window.FEED_SOCIAL;
const pid = "7c79aabb1122";
if (S.getPeerAlias(pid) !== "") throw new Error("Expected empty initial alias");
S.setPeerAlias(pid, "Mina");
if (S.getPeerAlias(pid) !== "Mina") throw new Error("Alias not saved");
if (S.resolvePeerDisplayName(pid, "Feed-7c79") !== "Mina") throw new Error("resolvePeerDisplayName did not prefer alias");
if (S.getPrefs().aliases[pid] !== "Mina") throw new Error("Alias missing from getPrefs()");
S.setPeerAlias(pid, "");
if (S.resolvePeerDisplayName(pid, "Feed-7c79") !== "Feed-7c79") throw new Error("Fallback after clear failed");
console.log("ALIAS_OK");
"""
        proc = subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True)
        self.assertIn("ALIAS_OK", proc.stdout)

    def test_threat_model_language_tabs_and_p384_copy(self):
        html = INDEX_HTML.read_text(encoding="utf-8")
        sec = html[html.index('id="privacy-threat-model"') : html.index('id="device-lock-overlay"')]
        for lang in ("de", "en", "fa", "ar"):
            self.assertIn(f'data-tm-lang="{lang}"', sec)
            self.assertIn(f'data-tm-pane="{lang}"', sec)
        self.assertIn("ECDH P-384", sec)
        self.assertIn("Kreis → Schutz", sec)
        self.assertNotIn("Kreis → Geräteschutz", sec)

    def test_sw_bumped_to_v243(self):
        m = re.search(r"feed-shell-v(\d+)", SW_JS.read_text(encoding="utf-8"))
        self.assertIsNotNone(m)
        self.assertGreaterEqual(int(m.group(1)), 243)


if __name__ == "__main__":
    unittest.main()
