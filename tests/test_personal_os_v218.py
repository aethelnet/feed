"""Tests for v218 Sovereign Personal OS Companion (Feed x Cascade-PM x Daily)."""
import re
import shutil
import subprocess
import unittest
from pathlib import Path

import feed_server

ROOT = Path(__file__).resolve().parent.parent


class TestPersonalOSCompanion(unittest.TestCase):
    def test_static_allowlist_and_sw_cache(self):
        self.assertEqual(feed_server.ALLOWED_STATIC_FILES.get("/personal-os.js"), "personal-os.js")
        resolved = feed_server.resolve_allowed_static_path("/personal-os.js")
        self.assertIsNotNone(resolved)
        self.assertTrue(resolved.is_file())

        sw_src = (ROOT / "sw.js").read_text(encoding="utf-8")
        self.assertIn("./personal-os.js", sw_src)

    def test_index_hooks_and_csp_safety(self):
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        self.assertIn('id="pos-compass-dock"', html)
        self.assertIn('id="pos-cascade-url"', html)
        self.assertIn('<script src="personal-os.js"></script>', html)
        # Strict CSP guard: no inline onclick/oninput/etc. in our added markup
        self.assertIsNone(re.search(r'id="pos-[^"]*"[^>]*\bon\w+\s*=', html))

    def test_personal_os_js_safe_dom_and_syntax(self):
        js = (ROOT / "personal-os.js").read_text(encoding="utf-8")
        self.assertNotIn("innerHTML", js)
        self.assertNotIn("eval(", js)
        self.assertIn("/api/collapse", js)
        self.assertIn("/api/pulse", js)
        self.assertIn("/api/tasks", js)
        self.assertIn("pos-calm-recovery", js)
        self.assertIn("triggerFeedTagSearch", js)

        if shutil.which("node"):
            for fname in ("personal-os.js", "sheet.js", "social.js", "app.js"):
                res = subprocess.run(
                    ["node", "--check", str(ROOT / fname)],
                    capture_output=True,
                    text=True,
                )
                self.assertEqual(res.returncode, 0, msg=f"{fname}: {res.stderr}")

    def test_cascade_worksheet_bridge_hooks(self):
        sheet_js = (ROOT / "sheet.js").read_text(encoding="utf-8")
        pos_js = (ROOT / "personal-os.js").read_text(encoding="utf-8")
        app_js = (ROOT / "app.js").read_text(encoding="utf-8")
        css = (ROOT / "style.css").read_text(encoding="utf-8")

        self.assertIn("function makeCascadeSheetId(", sheet_js)
        self.assertIn("openOrCreateCascadeSheet(", sheet_js)
        self.assertIn("updateCascadeRef(", sheet_js)
        self.assertIn("sh-cascade-banner", sheet_js)
        self.assertIn("openCascadeTaskSheet", pos_js)
        self.assertIn("patchCascadeTask", pos_js)
        self.assertIn("cascade_task", pos_js)
        self.assertIn("FEED_OPEN_SHEET_MODE", app_js)
        self.assertIn("feed:boot-ready", app_js)
        self.assertIn('body[data-app-mode="sheet"] .pos-compass-dock', css)

    def test_vault_vs_social_relay_separation(self):
        social_js = (ROOT / "social.js").read_text(encoding="utf-8")
        app_js = (ROOT / "app.js").read_text(encoding="utf-8")

        self.assertIn("function getVaultRelayBase()", social_js)
        self.assertIn("function setVaultRelayUrl(", social_js)
        self.assertIn("function getPublicShareBase()", social_js)

        for fn_name in ("pullEncryptedVault", "pushEncryptedVault", "deleteEncryptedVault"):
            m = re.search(rf"async function {fn_name}\b[\s\S]{{0,240}}", social_js)
            self.assertIsNotNone(m, msg=f"Missing {fn_name}")
            self.assertIn("getVaultRelayBase()", m.group(0), msg=f"{fn_name} must use getVaultRelayBase()")

        self.assertIn('id="inp-soc-vault-relay"', app_js)
        self.assertIn('id="btn-soc-save-vault-relay"', app_js)
        self.assertIn("S.getVaultRelayBase", app_js)


if __name__ == "__main__":
    unittest.main()
