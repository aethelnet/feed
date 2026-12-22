import pathlib
import subprocess
import unittest


ROOT = pathlib.Path(__file__).resolve().parent.parent
I18N_JS = ROOT / "i18n.js"
SHEET_JS = ROOT / "sheet.js"
SW_JS = ROOT / "sw.js"


class TestFeedAlltagstestV225(unittest.TestCase):
    def test_fa_and_en_cold_start_translations(self):
        js = f"""
const fs = require("fs");
const src = fs.readFileSync({str(I18N_JS)!r}, "utf8");

function runWithLang(lang) {{
  const els = new Map();
  function mkEl(id, txt) {{
    const el = {{
      id,
      textContent: txt,
      innerHTML: txt,
      attrs: {{}},
      classList: {{ toggle() {{}} }},
      firstChild: {{ nodeType: 3, textContent: txt }},
      lastChild: {{ nodeType: 3, textContent: txt }},
      getAttribute(k) {{ return this.attrs[k] || ""; }},
      setAttribute(k, v) {{ this.attrs[k] = v; }},
      querySelector(sel) {{ return els.get(sel) || null; }},
      closest() {{ return null; }},
    }};
    els.set("#" + id, el);
    return el;
  }}
  mkEl("src-server-pill", "Prüfe…");
  mkEl("kreis-drawer-meta", "Lokal");
  mkEl("device-lock-title", "Gerät gesperrt");
  mkEl("btn-lock-panic-wipe", "Notfall-Löschung (1 Sek.)");
  mkEl("btn-top-lock", "Sperren");
  mkEl("btn-pos-save", "Speichern");
  const hideDemo = mkEl("hide-demo-span", "");
  els.set("#toggle-hide-demos + span", hideDemo);
  const subSig = mkEl("src-spatial-sig-lbl", "(Opt-in · öffentlich)");
  const shareTag = mkEl("share-tag-span", "Tag-Schärfen teilen ");
  els.set("#toggle-share-spatial-tags + span", shareTag);
  const xmlSum = mkEl("xml-sum", "Offline-XML direkt einfügen");
  els.set("#src-backup-details details > summary", xmlSum);

  global.window = {{}};
  global.location = {{ search: "?lang=" + lang, pathname: "/", hash: "" }};
  global.localStorage = {{ getItem() {{ return null; }}, setItem() {{}} }};
  global.navigator = {{ language: lang }};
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
  return {{
    dir: global.document.documentElement.dir,
    serverPill: els.get("#src-server-pill").textContent,
    kreisMeta: els.get("#kreis-drawer-meta").textContent,
    lockTitle: els.get("#device-lock-title").textContent,
    panicWipe: els.get("#btn-lock-panic-wipe").textContent,
    hideDemo: hideDemo.innerHTML,
    xmlSum: xmlSum.textContent,
    subSig: subSig.textContent,
    allBays: global.window.FEED_I18N.t("Alle Fächer & Sammlungen", "All bays & collections"),
  }};
}}

const en = runWithLang("en");
if (en.dir !== "ltr") throw new Error("EN dir wrong: " + en.dir);
if (en.serverPill !== "Checking…" || en.lockTitle !== "Device locked") throw new Error("EN leak: " + JSON.stringify(en));
if (!en.hideDemo.includes("Hide starter cards") || en.xmlSum !== "Paste offline XML directly") throw new Error("EN static leak: " + JSON.stringify(en));

const fa = runWithLang("fa");
if (fa.dir !== "rtl") throw new Error("FA dir wrong: " + fa.dir);
if (/[äöüÄÖÜß]/.test(JSON.stringify(fa))) throw new Error("FA German leak: " + JSON.stringify(fa));
if (fa.serverPill === "Checking…" || fa.lockTitle === "Device locked" || fa.xmlSum === "Paste offline XML directly") {{
  throw new Error("FA English leak: " + JSON.stringify(fa));
}}
if (fa.allBays !== "همه بخش‌ها و مجموعه‌ها") throw new Error("FA bay label wrong: " + fa.allBays);
console.log("I18N_COLD_START_OK");
"""
        proc = subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True)
        self.assertIn("I18N_COLD_START_OK", proc.stdout)

    def test_sheet_bay_assignment_and_terminology(self):
        src = SHEET_JS.read_text(encoding="utf-8")
        self.assertIn('id="sh-doc-space-sel"', src)
        self.assertIn('e.target.id === "sh-doc-space-sel"', src)
        self.assertIn("Alle Fächer & Sammlungen", src)
        self.assertNotIn("Alle Räume & Sammlungen", src)
        import re
        m = re.search(r"feed-shell-v(\d+)", SW_JS.read_text(encoding="utf-8"))
        self.assertIsNotNone(m)
        self.assertGreaterEqual(int(m.group(1)), 225)


if __name__ == "__main__":
    unittest.main()
