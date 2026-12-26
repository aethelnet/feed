import pathlib
import re
import subprocess
import unittest


ROOT = pathlib.Path(__file__).resolve().parent.parent
APP_JS = ROOT / "app.js"
SHEET_JS = ROOT / "sheet.js"
SW_JS = ROOT / "sw.js"


class TestPairingOwnRelayAndBayMoveV242(unittest.TestCase):
    def test_js_syntax(self):
        for fname in ("app.js", "sheet.js", "i18n.js", "social.js", "sw.js"):
            proc = subprocess.run(["node", "--check", str(ROOT / fname)], capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, f"{fname} syntax error: {proc.stderr}")

    def test_own_relay_sheet_editable_not_foreign(self):
        app_src = APP_JS.read_text(encoding="utf-8")
        sheet_src = SHEET_JS.read_text(encoding="utf-8")
        self.assertIn("function isOwnSocialRelayCard(c)", app_src)
        self.assertIn("const isOwnRelay = !c.isUserLocal && isOwnSocialRelayCard(c);", app_src)
        self.assertIn('T("Im Blatt bearbeiten", "Edit in Sheet")', app_src)
        self.assertIn("!isOwnCard ? `<button type=\"button\" class=\"btn primary sm\" id=\"btn-cm-remix\"", app_src)
        self.assertIn("portfolioPub.postId === card.socialPostId", sheet_src)
        self.assertIn("publishedCardId: isOwnRelay ? null : card.id", sheet_src)

    def test_pairing_unlocks_calm_frontdoor_immediately(self):
        app_src = APP_JS.read_text(encoding="utf-8")
        self.assertIn("function unlockCalmFrontDoor()", app_src)
        idx = app_src.index("const applied = await S.applyDevicePairInput(raw);")
        snippet = app_src[idx : idx + 420]
        self.assertIn("unlockCalmFrontDoor();", snippet)
        self.assertIn("renderSpacePills();", snippet)

    def test_bay_move_in_reader_and_vault_sync(self):
        app_src = APP_JS.read_text(encoding="utf-8")
        self.assertIn('id="btn-cm-pick-space"', app_src)
        self.assertIn("function resolveCardSpacePickerBase()", app_src)
        idx = app_src.index("function toggleCardInSpace(card, sp, absorbTags = false)")
        end = app_src.index("function openCardSpacePopover(", idx)
        fn_body = app_src[idx:end]
        self.assertNotIn("skipVaultPush: true", fn_body)
        self.assertIn("persistSpacesLocal();", fn_body)

    def test_sw_version_bumped(self):
        app_src = APP_JS.read_text(encoding="utf-8")
        idx = app_src.index("function setAppMode(")
        self.assertIn("renderUserSpaceBar();", app_src[idx : idx + 420])
        m = re.search(r"feed-shell-v(\d+)", SW_JS.read_text(encoding="utf-8"))
        self.assertIsNotNone(m)
        self.assertGreaterEqual(int(m.group(1)), 242)


if __name__ == "__main__":
    unittest.main()
