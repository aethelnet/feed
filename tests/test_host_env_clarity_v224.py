import pathlib
import subprocess
import unittest


ROOT = pathlib.Path(__file__).resolve().parent.parent
APP_JS = ROOT / "app.js"
SW_JS = ROOT / "sw.js"


class TestHostEnvClarityV224(unittest.TestCase):
    def test_describe_host_env_classification(self):
        src = APP_JS.read_text(encoding="utf-8")
        start = src.index("function describeFeedHostEnv(")
        # Brace-match function body
        i = src.index("{", start)
        depth = 0
        end = i
        for pos in range(i, len(src)):
            ch = src[pos]
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    end = pos + 1
                    break
        fn_src = src[start:end]
        js = f"""
{fn_src}
const cases = [
  ["localhost:8092", "local", true, "Lokal · aktiv"],
  ["127.0.0.1:8092", "local", true, "Lokal · aktiv"],
  ["silverblue.taila41035.ts.net:8093", "lan", true, "Heimnetz · silverblue"],
  ["192.168.178.162:8092", "lan", true, "Heimnetz · 192.168.178.162"],
  ["100.91.39.23:8093", "lan", true, "Heimnetz · 100.91.39.23"],
  ["feed.aethelburg.network", "internet", false, "Live · feed.aethelburg.network"],
];
for (const [host, expKind, expLocal, expPill] of cases) {{
  const r = describeFeedHostEnv(host);
  if (r.kind !== expKind || r.isLocalOrLan !== expLocal || r.pillDe !== expPill) {{
    throw new Error(`Mismatch for ${{host}}: got ${{JSON.stringify(r)}}`);
  }}
}}
console.log("HOST_ENV_OK");
"""
        proc = subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True)
        self.assertIn("HOST_ENV_OK", proc.stdout)

    def test_kreis_clarity_and_advanced_fold(self):
        src = APP_JS.read_text(encoding="utf-8")
        self.assertIn('id="soc-env-clarity-line"', src)
        self.assertIn('id="soc-vault-adv-details"', src)
        self.assertNotIn('? T("Lokal aktiv", "Local active") : "Offline"', src)
        import re
        m = re.search(r'feed-shell-v(\d+)', SW_JS.read_text(encoding="utf-8"))
        self.assertIsNotNone(m)
        self.assertGreaterEqual(int(m.group(1)), 224)


if __name__ == "__main__":
    unittest.main()
