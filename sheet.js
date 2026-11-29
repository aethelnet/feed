// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/* Feed — Blatt (Sheet) Workspace: Sharp 0px Card Database Query + Markdown/LaTeX Block Editor + Offline TeX→MathML */
(function () {
  "use strict";

  const STORAGE_KEY = "feed_sheet_docs_v1";
  const ACTIVE_KEY = "feed_sheet_active_v1";

  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const uid = (p = "blk") => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  function T(de, en) {
    return window.FEED_I18N ? window.FEED_I18N.t(de, en) : de;
  }

  /* ==================== 1. OFFLINE TeX -> NATIVE MathML RENDERER ==================== */
  const TEX_GREEK = {
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε",
    zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ",
    lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", varpi: "ϖ", rho: "ρ",
    varrho: "ϱ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "ϕ",
    varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
    Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
    Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  };

  const TEX_SYMBOLS = {
    infty: "∞", partial: "∂", nabla: "∇", pm: "±", mp: "∓", times: "×", cdot: "·",
    div: "÷", ast: "∗", star: "⋆", circ: "∘", bullet: "•", oplus: "⊕", otimes: "⊗",
    approx: "≈", neq: "≠", ne: "≠", le: "≤", leq: "≤", ge: "≥", geq: "≥",
    ll: "≪", gg: "≫", equiv: "≡", sim: "∼", simeq: "≃", cong: "≅", propto: "∝",
    to: "→", rightarrow: "→", leftarrow: "←", leftrightarrow: "↔", mapsto: "↦",
    Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", implies: "⇒", iff: "⇔",
    in: "∈", notin: "∉", ni: "∋", subset: "⊂", subseteq: "⊆", supset: "⊃", supseteq: "⊇",
    cup: "∪", cap: "∩", setminus: "∖", emptyset: "∅", varnothing: "∅",
    forall: "∀", exists: "∃", neg: "¬", lnot: "¬", land: "∧", lor: "∨",
    dots: "…", ldots: "…", cdots: "⋯", vdots: "⋮", ddots: "⋱",
    hbar: "ℏ", ell: "ℓ", Re: "ℜ", Im: "ℑ", aleph: "ℵ", wp: "℘",
    angle: "∠", perp: "⊥", parallel: "∥", dagger: "†", ddagger: "‡",
    langle: "⟨", rangle: "⟩", lceil: "⌈", rceil: "⌉", lfloor: "⌊", rfloor: "⌋",
    mid: "|", Vert: "‖", backslash: "\\",
    "%": "%", _: "_", "{": "{", "}": "}", "&": "&", "#": "#", "$": "$",
    ",": "\u2009", ";": "\u2004", ":": "\u2005", "!": "", " ": "\u00A0", quad: "\u2001", qquad: "\u2001\u2001",
  };

  const TEX_BIG_OPS = {
    sum: "∑", prod: "∏", coprod: "∐", int: "∫", iint: "∬", iiint: "∭", oint: "∮",
    bigcup: "⋃", bigcap: "⋂", bigoplus: "⨁", bigotimes: "⨂",
  };

  const TEX_FUNCS = new Set([
    "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan",
    "sinh", "cosh", "tanh", "coth", "log", "ln", "exp", "det", "dim", "ker",
    "max", "min", "sup", "inf", "arg", "gcd", "deg", "Pr", "hom", "lim", "limsup", "liminf",
  ]);

  const TEX_ACCENTS = {
    hat: "^", widehat: "^", bar: "¯", overline: "¯", vec: "→", dot: "˙", ddot: "¨", tilde: "~", widetilde: "~",
  };

  const TEX_BB = {
    R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", H: "ℍ", P: "ℙ", E: "𝔼", F: "𝔽",
  };

  function tokenizeTeX(src) {
    const out = [];
    const s = String(src || "");
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (ch === "\\") {
        if (i + 1 < s.length && s[i + 1] === "\\") {
          out.push({ type: "rowsep", val: "\\\\" });
          i += 2;
          continue;
        }
        if (i + 1 < s.length && /[A-Za-z]/.test(s[i + 1])) {
          let j = i + 1;
          while (j < s.length && /[A-Za-z]/.test(s[j])) j++;
          out.push({ type: "cmd", val: s.slice(i + 1, j) });
          i = j;
          continue;
        }
        if (i + 1 < s.length) {
          out.push({ type: "cmd", val: s[i + 1] });
          i += 2;
          continue;
        }
        i++;
        continue;
      }
      if (ch === "{" || ch === "}" || ch === "^" || ch === "_" || ch === "&") {
        out.push({ type: ch, val: ch });
        i++;
        continue;
      }
      if (/[0-9]/.test(ch)) {
        let j = i;
        while (j < s.length && /[0-9.]/.test(s[j])) j++;
        out.push({ type: "num", val: s.slice(i, j) });
        i = j;
        continue;
      }
      if (/[A-Za-z]/.test(ch)) {
        out.push({ type: "ident", val: ch });
        i++;
        continue;
      }
      out.push({ type: "op", val: ch });
      i++;
    }
    return out;
  }

  function texToMathML(tex, displayMode = false) {
    try {
      const tokens = tokenizeTeX(tex);
      let pos = 0;
      const peek = () => tokens[pos] || null;
      const next = () => tokens[pos++] || null;

      function readRawBracedText() {
        const t = peek();
        if (!t) return "";
        if (t.type !== "{") {
          next();
          return t.val || "";
        }
        next(); // '{'
        let depth = 1;
        const parts = [];
        while (pos < tokens.length && depth > 0) {
          const cur = next();
          if (cur.type === "{") { depth++; parts.push("{"); }
          else if (cur.type === "}") { depth--; if (depth > 0) parts.push("}"); }
          else if (cur.type === "cmd") parts.push(TEX_SYMBOLS[cur.val] || TEX_GREEK[cur.val] || cur.val);
          else parts.push(cur.val);
        }
        return parts.join(" ").replace(/\s+([,.;:!?])/g, "$1").trim();
      }

      function readBracketOpt() {
        if (peek() && peek().type === "op" && peek().val === "[") {
          next();
          const nodes = [];
          while (peek() && !(peek().type === "op" && peek().val === "]")) {
            nodes.push(parseItem());
          }
          if (peek() && peek().type === "op" && peek().val === "]") next();
          return `<mrow>${nodes.join("")}</mrow>`;
        }
        return null;
      }

      function parseDelimToken() {
        const t = next();
        if (!t) return "";
        if (t.type === "op" && t.val === ".") return "";
        if (t.type === "cmd") return TEX_SYMBOLS[t.val] ?? t.val;
        return t.val;
      }

      function parseEnv(envName) {
        const rows = [];
        let curRow = [];
        let curCell = [];
        while (pos < tokens.length) {
          const t = peek();
          if (t.type === "cmd" && t.val === "end") {
            next();
            readRawBracedText();
            break;
          }
          if (t.type === "&") {
            next();
            curRow.push(`<mtd>${curCell.join("")}</mtd>`);
            curCell = [];
            continue;
          }
          if (t.type === "rowsep") {
            next();
            curRow.push(`<mtd>${curCell.join("")}</mtd>`);
            rows.push(`<mtr>${curRow.join("")}</mtr>`);
            curRow = [];
            curCell = [];
            continue;
          }
          curCell.push(parseItem());
        }
        if (curCell.length || curRow.length) {
          curRow.push(`<mtd>${curCell.join("")}</mtd>`);
          rows.push(`<mtr>${curRow.join("")}</mtr>`);
        }
        const table = `<mtable>${rows.join("")}</mtable>`;
        if (envName === "pmatrix") return `<mrow><mo>(</mo>${table}<mo>)</mo></mrow>`;
        if (envName === "bmatrix") return `<mrow><mo>[</mo>${table}<mo>]</mo></mrow>`;
        if (envName === "Bmatrix") return `<mrow><mo>{</mo>${table}<mo>}</mo></mrow>`;
        if (envName === "vmatrix") return `<mrow><mo>|</mo>${table}<mo>|</mo></mrow>`;
        if (envName === "Vmatrix") return `<mrow><mo>‖</mo>${table}<mo>‖</mo></mrow>`;
        if (envName === "cases") return `<mrow><mo>{</mo>${table}</mrow>`;
        return table;
      }

      function parseAtom() {
        const t = peek();
        if (!t) return "";
        if (t.type === "{") {
          next();
          const inner = parseSeq(["}"]);
          if (peek() && peek().type === "}") next();
          return `<mrow>${inner}</mrow>`;
        }
        if (t.type === "num") {
          next();
          return `<mn>${esc(t.val)}</mn>`;
        }
        if (t.type === "ident") {
          next();
          return `<mi>${esc(t.val)}</mi>`;
        }
        if (t.type === "op") {
          next();
          return `<mo>${esc(t.val)}</mo>`;
        }
        if (t.type === "rowsep") {
          next();
          return `<mspace linebreak="newline" />`;
        }
        if (t.type === "cmd") {
          next();
          const c = t.val;
          if (c === "frac" || c === "dfrac" || c === "tfrac") {
            const num = parseAtom() || "<mrow></mrow>";
            const den = parseAtom() || "<mrow></mrow>";
            return `<mfrac>${num}${den}</mfrac>`;
          }
          if (c === "sqrt") {
            const idx = readBracketOpt();
            const rad = parseAtom() || "<mrow></mrow>";
            return idx ? `<mroot>${rad}${idx}</mroot>` : `<msqrt>${rad}</msqrt>`;
          }
          if (c === "text" || c === "textrm" || c === "mbox") {
            return `<mtext>${esc(readRawBracedText())}</mtext>`;
          }
          if (c === "mathrm" || c === "operatorname") {
            return `<mi mathvariant="normal">${esc(readRawBracedText())}</mi>`;
          }
          if (c === "mathbf" || c === "boldsymbol" || c === "bm") {
            return `<mi mathvariant="bold">${esc(readRawBracedText())}</mi>`;
          }
          if (c === "mathbb") {
            const raw = readRawBracedText();
            const mapped = raw.split("").map((ch) => TEX_BB[ch] || ch).join("");
            return `<mi mathvariant="normal">${esc(mapped)}</mi>`;
          }
          if (TEX_ACCENTS[c]) {
            const base = parseAtom() || "<mrow></mrow>";
            return `<mover accent="true">${base}<mo>${esc(TEX_ACCENTS[c])}</mo></mover>`;
          }
          if (c === "left") {
            const openD = parseDelimToken();
            const inner = parseSeq(["right"]);
            let closeD = "";
            if (peek() && peek().type === "cmd" && peek().val === "right") {
              next();
              closeD = parseDelimToken();
            }
            return `<mrow>${openD ? `<mo stretchy="true">${esc(openD)}</mo>` : ""}${inner}${closeD ? `<mo stretchy="true">${esc(closeD)}</mo>` : ""}</mrow>`;
          }
          if (c === "begin") {
            const env = readRawBracedText();
            return parseEnv(env);
          }
          if (TEX_BIG_OPS[c]) {
            return `<mo largeop="true" movablelimits="true">${TEX_BIG_OPS[c]}</mo>`;
          }
          if (TEX_FUNCS.has(c)) {
            return `<mi mathvariant="normal">${esc(c)}</mi>`;
          }
          if (TEX_GREEK[c]) {
            const isUpper = /^[A-Z]/.test(c);
            return `<mi${isUpper ? ' mathvariant="normal"' : ""}>${TEX_GREEK[c]}</mi>`;
          }
          if (Object.prototype.hasOwnProperty.call(TEX_SYMBOLS, c)) {
            const sym = TEX_SYMBOLS[c];
            if (!sym) return "";
            return `<mo>${esc(sym)}</mo>`;
          }
          if (c === "limits" || c === "nolimits" || c === "displaystyle" || c === "textstyle") return "";
          return `<mtext>\\${esc(c)}</mtext>`;
        }
        next();
        return "";
      }

      function parseItem() {
        let base = parseAtom();
        if (!base) return "";
        const isUnderOver =
          displayMode &&
          (base.includes('movablelimits="true"') ||
            base === '<mi mathvariant="normal">lim</mi>' ||
            base === '<mi mathvariant="normal">sup</mi>' ||
            base === '<mi mathvariant="normal">inf</mi>' ||
            base === '<mi mathvariant="normal">max</mi>' ||
            base === '<mi mathvariant="normal">min</mi>');
        let sub = null;
        let sup = null;
        while (peek() && (peek().type === "_" || peek().type === "^")) {
          const kind = next().type;
          const arg = parseAtom() || "<mrow></mrow>";
          if (kind === "_") sub = arg;
          else sup = arg;
        }
        if (sub && sup) {
          return isUnderOver ? `<munderover>${base}${sub}${sup}</munderover>` : `<msubsup>${base}${sub}${sup}</msubsup>`;
        }
        if (sub) {
          return isUnderOver ? `<munder>${base}${sub}</munder>` : `<msub>${base}${sub}</msub>`;
        }
        if (sup) {
          return isUnderOver ? `<mover>${base}${sup}</mover>` : `<msup>${base}${sup}</msup>`;
        }
        return base;
      }

      function parseSeq(stopTypes = []) {
        const parts = [];
        while (pos < tokens.length) {
          const t = peek();
          if (stopTypes.includes(t.type)) break;
          if (stopTypes.includes("right") && t.type === "cmd" && t.val === "right") break;
          if (t.type === "cmd" && t.val === "end") break;
          if (t.type === "}" && !stopTypes.includes("}")) { next(); continue; }
          const item = parseItem();
          if (item) parts.push(item);
        }
        return parts.join("");
      }

      const body = parseSeq();
      return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="${displayMode ? "block" : "inline"}">${body}</math>`;
    } catch {
      return `<code>${esc(tex)}</code>`;
    }
  }

  /* ==================== 2. MARKDOWN + INLINE/BLOCK LATEX RENDERER ==================== */
  function renderInlineMd(raw, quoteCount = 0) {
    const mathTokens = [];
    const codeTokens = [];
    let s = String(raw || "");
    // Extract inline code first so `$` inside code stays literal
    s = s.replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = codeTokens.length;
      codeTokens.push(`<code>${esc(code)}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });
    // Extract inline display math $$...$$ and inline $...$
    s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => {
      const idx = mathTokens.length;
      mathTokens.push(`<span class="sh-math-display">${texToMathML(tex.trim(), true)}</span>`);
      return `\u0000MATH${idx}\u0000`;
    });
    s = s.replace(/(?<!\\)\$([^$\n]+?)\$/g, (_, tex) => {
      const idx = mathTokens.length;
      mathTokens.push(`<span class="sh-math-inline">${texToMathML(tex.trim(), false)}</span>`);
      return `\u0000MATH${idx}\u0000`;
    });

    s = esc(s);
    // Links [label](https://...)
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, lbl, url) => {
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${lbl}</a>`;
    });
    // Bold, italic, strikethrough
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,;:!?])/g, "$1<em>$2</em>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    // Interactive citation refs [1]
    if (quoteCount > 0) {
      s = s.replace(/\[(\d+)\]/g, (m, numStr) => {
        const n = Number(numStr);
        if (n >= 1 && n <= quoteCount) {
          return `<sup class="sh-cite-ref" data-sh-jump-cite="${n}" title="${T(`Quelle [${n}]`, `Source [${n}]`)}">[${n}]</sup>`;
        }
        return m;
      });
    }
    s = s.replace(/\u0000MATH(\d+)\u0000/g, (_, i) => mathTokens[Number(i)] || "");
    s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeTokens[Number(i)] || "");
    return s;
  }

  function renderMarkdownWithMath(md, quoteCount = 0) {
    const src = String(md || "").replace(/\r\n/g, "\n");
    if (!src.trim()) return "";
    const lines = src.split("\n");
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }
      // Fenced code block ```
      if (/^```/.test(line.trim())) {
        const lang = line.trim().slice(3).trim();
        const buf = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i].trim())) {
          buf.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        out.push(`<pre class="sh-code"${lang ? ` data-lang="${esc(lang)}"` : ""}><code>${esc(buf.join("\n"))}</code></pre>`);
        continue;
      }
      // Display LaTeX block $$ ... $$
      if (line.trim().startsWith("$$")) {
        let tex = line.trim().slice(2);
        if (tex.endsWith("$$") && tex.length >= 2) {
          tex = tex.slice(0, -2);
          i++;
        } else {
          const buf = [tex];
          i++;
          while (i < lines.length) {
            const cur = lines[i];
            if (cur.trim().endsWith("$$")) {
              buf.push(cur.trim().slice(0, -2));
              i++;
              break;
            }
            buf.push(cur);
            i++;
          }
          tex = buf.join("\n");
        }
        out.push(`<div class="sh-math-block">${texToMathML(tex.trim(), true)}</div>`);
        continue;
      }
      // Headings # .. ####
      const hm = line.match(/^(#{1,4})\s+(.+)$/);
      if (hm) {
        const lvl = hm[1].length;
        out.push(`<h${lvl} class="sh-md-h${lvl}">${renderInlineMd(hm[2].trim(), quoteCount)}</h${lvl}>`);
        i++;
        continue;
      }
      // Horizontal rule
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
        out.push(`<hr class="sh-md-hr" />`);
        i++;
        continue;
      }
      // Blockquote
      if (/^>\s?/.test(line)) {
        const buf = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          buf.push(lines[i].replace(/^>\s?/, ""));
          i++;
        }
        out.push(`<blockquote class="sh-md-quote">${renderInlineMd(buf.join(" "), quoteCount)}</blockquote>`);
        continue;
      }
      // Unordered list
      if (/^\s*[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          items.push(`<li>${renderInlineMd(lines[i].replace(/^\s*[-*]\s+/, ""), quoteCount)}</li>`);
          i++;
        }
        out.push(`<ul class="sh-md-list">${items.join("")}</ul>`);
        continue;
      }
      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${renderInlineMd(lines[i].replace(/^\s*\d+\.\s+/, ""), quoteCount)}</li>`);
          i++;
        }
        out.push(`<ol class="sh-md-list">${items.join("")}</ol>`);
        continue;
      }
      // Paragraph
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,4}\s|```|\$\$|>\s?|\s*[-*]\s+|\s*\d+\.\s+|(-{3,}|\*{3,}|_{3,})$)/.test(lines[i])
      ) {
        pLines.push(lines[i]);
        i++;
      }
      out.push(`<p>${renderInlineMd(pLines.join("<br />"), quoteCount)}</p>`);
    }
    return out.join("\n");
  }

  /* ==================== 3. DOCUMENT STATE & PERSISTENCE ==================== */
  function createBlankSheet(title = "") {
    return {
      id: uid("sheet"),
      kind: "sheet",
      title,
      subtitle: "",
      author: T("Du", "You"),
      tags: [],
      template: "editorial",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      publishedCardId: null,
      blocks: [
        {
          id: uid("blk"),
          type: "markdown",
          text: "",
        },
      ],
    };
  }

  function loadStoredSheets() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      if (Array.isArray(arr) && arr.length) {
        return arr.map((d) => ({
          ...createBlankSheet(),
          ...d,
          kind: "sheet",
          tags: Array.isArray(d.tags) ? d.tags : [],
          blocks: Array.isArray(d.blocks) && d.blocks.length ? d.blocks : [{ id: uid("blk"), type: "markdown", text: "" }],
        }));
      }
    } catch {}
    return [createBlankSheet("")];
  }

  const sheetState = {
    docs: loadStoredSheets(),
    activeId: null,
    viewMode: "write", // "write" | "preview"
    railTab: "cards",  // "cards" | "docs"
    railCollapsed: false,
    mobileRailOpen: false,
    activeBlockId: null,
    // DB query state
    q: "",
    scope: "all", // "all" | "saved" | "pinned" | "own"
    spaceId: "all",
    tagFilter: "",
    // Host bridge from app.js
    bridge: null,
  };
  sheetState.activeId = (() => {
    try {
      const saved = localStorage.getItem(ACTIVE_KEY);
      if (saved && sheetState.docs.some((d) => d.id === saved)) return saved;
    } catch {}
    return sheetState.docs[0].id;
  })();

  function activeDoc() {
    let doc = sheetState.docs.find((d) => d.id === sheetState.activeId);
    if (!doc) {
      if (!sheetState.docs.length) sheetState.docs.push(createBlankSheet(""));
      doc = sheetState.docs[0];
      sheetState.activeId = doc.id;
    }
    return doc;
  }

  function persistSheets() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sheetState.docs));
      localStorage.setItem(ACTIVE_KEY, sheetState.activeId || "");
    } catch {}
  }

  function countWords(doc) {
    let words = 0;
    const add = (s) => {
      const m = String(s || "").trim().match(/\S+/g);
      if (m) words += m.length;
    };
    add(doc.title);
    add(doc.subtitle);
    for (const b of doc.blocks || []) {
      if (b.type === "markdown" || b.type === "heading") add(b.text);
      else if (b.type === "quote") { add(b.excerpt); add(b.note); }
      else if (b.type === "image" || b.type === "math") add(b.caption);
    }
    return words;
  }

  function collectCitations(doc) {
    const quotes = [];
    let num = 0;
    for (const b of doc.blocks || []) {
      if (b.type === "quote") {
        num += 1;
        quotes.push({ num, block: b });
      }
    }
    return quotes;
  }

  function collectOutline(doc) {
    const items = [];
    for (const b of doc.blocks || []) {
      if (b.type === "heading" && (b.text || "").trim()) {
        items.push({ blockId: b.id, level: Number(b.level || 2), text: b.text.trim() });
      } else if (b.type === "markdown" && b.text) {
        for (const ln of b.text.split("\n")) {
          const m = ln.match(/^(#{1,3})\s+(.+)$/);
          if (m) items.push({ blockId: b.id, level: m[1].length, text: m[2].trim() });
        }
      }
    }
    return items;
  }

  /* ==================== 4. DATABASE QUERY OVER FEED CARDS ==================== */
  function queryFeedCards() {
    const br = sheetState.bridge;
    if (!br) return { all: [], filtered: [], topTags: [], counts: { all: 0, saved: 0, pinned: 0, own: 0 } };
    const ctx = br.getContext();
    const allCards = (ctx.cards || []).filter((c) => c && !c.isClearing && !c.isToothGap);
    const savedSet = new Set(Object.keys(ctx.savedByBaseId || {}));
    const pinnedSet = new Set();
    for (const arr of Object.values(ctx.pinsBySpace || {})) {
      for (const p of arr || []) if (p && p.baseId) pinnedSet.add(p.baseId);
    }

    const counts = {
      all: allCards.length,
      saved: allCards.filter((c) => savedSet.has(c.id)).length,
      pinned: allCards.filter((c) => pinnedSet.has(c.id)).length,
      own: allCards.filter((c) => !!c.isUserLocal).length,
    };

    const qLower = sheetState.q.trim().toLowerCase();
    const selSpace = sheetState.spaceId !== "all"
      ? (ctx.spaces || []).find((s) => s.id === sheetState.spaceId) || null
      : null;

    const matchesScopeAndSpace = (c) => {
      if (sheetState.scope === "saved" && !savedSet.has(c.id)) return false;
      if (sheetState.scope === "pinned" && !pinnedSet.has(c.id)) return false;
      if (sheetState.scope === "own" && !c.isUserLocal) return false;
      if (selSpace) {
        const curated = new Set(selSpace.curatedCardIds || []);
        const inCurated = curated.has(c.id);
        const spaceTagKeys = new Set();
        for (const g of selSpace.tagGroups || []) {
          for (const [k, v] of Object.entries(g.tags || {})) {
            if (Number(v) > 0) spaceTagKeys.add(k.toLowerCase());
          }
        }
        const cardTags = (c.tags || []).map((t) => String(t).toLowerCase());
        const matchesSpaceTags = cardTags.some((t) => spaceTagKeys.has(t));
        const inPinnedForSpace = (ctx.pinsBySpace?.[selSpace.id] || []).some((p) => p.baseId === c.id);
        if (selSpace.collectionOnly) {
          if (!inCurated && !inPinnedForSpace) return false;
        } else {
          if (!inCurated && !inPinnedForSpace && !matchesSpaceTags && !(c.spaceId && c.spaceId === selSpace.id)) return false;
        }
      }
      if (qLower) {
        const hay = `${c.title || ""} ${c.author || ""} ${c.cluster || ""} ${c.body || ""} ${(c.tags || []).join(" ")}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    };

    const preTag = allCards.filter(matchesScopeAndSpace);

    // Compute dynamic top tags from pre-tag set
    const tagFreq = new Map();
    for (const c of preTag) {
      for (const rawTg of c.tags || []) {
        const tg = String(rawTg || "").toLowerCase().replace(/^#/, "").trim();
        if (!tg) continue;
        tagFreq.set(tg, (tagFreq.get(tg) || 0) + 1);
      }
    }
    const topTags = Array.from(tagFreq.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 10)
      .map(([tag, n]) => ({ tag, n }));

    const filtered = sheetState.tagFilter
      ? preTag.filter((c) => (c.tags || []).some((t) => String(t).toLowerCase().replace(/^#/, "") === sheetState.tagFilter))
      : preTag;

    // Sort: saved/pinned/own gently prioritized so user's material surfaces first
    filtered.sort((a, b) => {
      const sa = (savedSet.has(a.id) ? 4 : 0) + (pinnedSet.has(a.id) ? 3 : 0) + (a.isUserLocal ? 2 : 0);
      const sb = (savedSet.has(b.id) ? 4 : 0) + (pinnedSet.has(b.id) ? 3 : 0) + (b.isUserLocal ? 2 : 0);
      if (sb !== sa) return sb - sa;
      return String(a.title || "").localeCompare(String(b.title || ""));
    });

    return { all: allCards, filtered, topTags, counts, savedSet, pinnedSet, spaces: ctx.spaces || [] };
  }

  /* ==================== 5. EXPORTS (MARKDOWN, STANDALONE HTML5, FEED CARD) ==================== */
  function buildSheetMarkdown(doc) {
    const lines = [];
    if (doc.title) lines.push(`# ${doc.title.trim()}`);
    if (doc.subtitle) lines.push(`*${doc.subtitle.trim()}*`);
    if (doc.tags && doc.tags.length) lines.push(doc.tags.map((t) => `#${t}`).join(" "));
    if (lines.length) lines.push("");

    let quoteNum = 0;
    const refs = [];
    for (const b of doc.blocks || []) {
      if (b.type === "heading") {
        const hashes = "#".repeat(Math.max(1, Math.min(4, Number(b.level || 2))));
        if ((b.text || "").trim()) lines.push(`${hashes} ${b.text.trim()}`, "");
      } else if (b.type === "markdown") {
        if ((b.text || "").trim()) lines.push(b.text.trim(), "");
      } else if (b.type === "math") {
        if ((b.tex || "").trim()) {
          lines.push("$$", b.tex.trim(), "$$");
          if ((b.caption || "").trim()) lines.push(`*${b.caption.trim()}*`);
          lines.push("");
        }
      } else if (b.type === "quote") {
        quoteNum += 1;
        const body = (b.excerpt || b.title || "").trim().replace(/\n/g, "\n> ");
        lines.push(`> ${body}`);
        lines.push(`> — **${b.author || "Quelle"}**, *${b.title || ""}* [${quoteNum}]`);
        if ((b.note || "").trim()) lines.push("", b.note.trim());
        lines.push("");
        refs.push({ num: quoteNum, ...b });
      } else if (b.type === "image") {
        if ((b.url || "").trim()) {
          lines.push(`![${(b.caption || "").trim()}](${b.url.trim()})`, "");
        }
      } else if (b.type === "divider") {
        lines.push("---", "");
      }
    }

    if (refs.length) {
      lines.push("---", "", `## ${T("Quellen", "References")}`, "");
      for (const r of refs) {
        const linkPart = r.url ? ` — ${r.url}` : "";
        lines.push(`[${r.num}] ${r.author || ""}: ${r.title || ""}${linkPart}`);
      }
      lines.push("");
    }
    return lines.join("\n").trim() + "\n";
  }

  function buildSheetHtml5(doc) {
    const cites = collectCitations(doc);
    const cs = getComputedStyle(document.documentElement);
    const bg = cs.getPropertyValue("--bg").trim() || "#ffffff";
    const surface = cs.getPropertyValue("--surface").trim() || "#ffffff";
    const text = cs.getPropertyValue("--text").trim() || "#111111";
    const muted = cs.getPropertyValue("--muted").trim() || "#666666";
    const border = cs.getPropertyValue("--border").trim() || "#e2e2e2";

    let eqNum = 0;
    let qNum = 0;
    const bodyParts = [];
    for (const b of doc.blocks || []) {
      if (b.type === "heading" && (b.text || "").trim()) {
        const lvl = Math.max(1, Math.min(4, Number(b.level || 2)));
        bodyParts.push(`<h${lvl}>${renderInlineMd(b.text.trim(), cites.length)}</h${lvl}>`);
      } else if (b.type === "markdown" && (b.text || "").trim()) {
        bodyParts.push(renderMarkdownWithMath(b.text, cites.length));
      } else if (b.type === "math" && (b.tex || "").trim()) {
        eqNum += 1;
        bodyParts.push(
          `<figure class="eq"><div class="eq-row"><div class="eq-math">${texToMathML(b.tex.trim(), true)}</div><span class="eq-num">(${eqNum})</span></div>${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ""}</figure>`
        );
      } else if (b.type === "quote") {
        qNum += 1;
        const safeUrl = /^https?:\/\//i.test(b.url || "") ? b.url : "";
        bodyParts.push(
          `<figure class="cite-block" id="cite-${qNum}"><blockquote>${esc(b.excerpt || b.title || "")}</blockquote><figcaption><span class="mono">[${qNum}]</span> ${esc(b.author || "")}${b.title ? ` — <em>${esc(b.title)}</em>` : ""}${safeUrl ? ` · <a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">↗</a>` : ""}</figcaption>${b.note ? `<p class="cite-note">${renderInlineMd(b.note, cites.length)}</p>` : ""}</figure>`
        );
      } else if (b.type === "image" && (b.url || "").trim()) {
        bodyParts.push(
          `<figure class="img-block"><img src="${esc(b.url)}" alt="${esc(b.caption || doc.title || "")}" />${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ""}</figure>`
        );
      } else if (b.type === "divider") {
        bodyParts.push(`<hr />`);
      }
    }

    const bibHtml = cites.length
      ? `<section class="bib"><h2>${T("Quellen", "References")}</h2><ol>${cites
          .map(({ num, block }) => {
            const safeUrl = /^https?:\/\//i.test(block.url || "") ? block.url : "";
            return `<li id="ref-${num}"><span class="mono">[${num}]</span> <strong>${esc(block.author || "")}</strong> — ${esc(block.title || "")}${safeUrl ? ` <a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">${esc(safeUrl)}</a>` : ""}</li>`;
          })
          .join("")}</ol></section>`
      : "";

    const titleTxt = (doc.title || T("Ohne Titel", "Untitled")).trim();
    return `<!doctype html>
<html lang="${window.FEED_I18N ? window.FEED_I18N.getLang() : "de"}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="referrer" content="no-referrer" />
<title>${esc(titleTxt)}</title>
<style>
  @page { size: A4; margin: 22mm 20mm; }
  :root { --bg:${bg}; --surface:${surface}; --text:${text}; --muted:${muted}; --border:${border}; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 400 16px/1.68 system-ui, -apple-system, "Segoe UI", sans-serif; -webkit-font-smoothing: auto; }
  main { max-width: 720px; margin: 0 auto; padding: 56px 24px 88px; background: var(--surface); }
  header { border-bottom: 1px solid var(--border); padding-bottom: 22px; margin-bottom: 32px; }
  h1 { margin: 0 0 8px; font-size: 32px; line-height: 1.15; letter-spacing: -0.025em; }
  .sub { margin: 0 0 12px; color: var(--muted); font-size: 16px; }
  .meta { font: 400 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--muted); display: flex; flex-wrap: wrap; gap: 10px; }
  h2 { font-size: 21px; margin: 34px 0 10px; letter-spacing: -0.015em; }
  h3 { font-size: 17px; margin: 24px 0 8px; }
  p { margin: 0 0 16px; }
  a { color: inherit; text-underline-offset: 3px; }
  hr { border: 0; border-top: 1px solid var(--border); margin: 28px 0; }
  pre { border: 1px solid var(--border); padding: 12px 14px; overflow-x: auto; font: 400 13px/1.5 ui-monospace, monospace; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
  blockquote { margin: 0; padding: 2px 0 2px 14px; border-left: 2px solid var(--text); }
  .cite-block { margin: 22px 0; padding: 14px 16px; border: 1px solid var(--border); border-left: 2px solid var(--text); }
  .cite-block blockquote { border: 0; padding: 0; font-style: italic; }
  .cite-block figcaption { margin-top: 8px; font-size: 12.5px; color: var(--muted); }
  .cite-note { margin: 10px 0 0; padding-top: 8px; border-top: 1px solid var(--border); font-size: 14.5px; }
  .eq { margin: 22px 0; padding: 12px 0; }
  .eq-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .eq-math { flex: 1; text-align: center; font-size: 1.15em; overflow-x: auto; }
  .eq-num { font: 400 12px/1 ui-monospace, monospace; color: var(--muted); }
  .eq figcaption, .img-block figcaption { margin-top: 6px; text-align: center; font-size: 12.5px; color: var(--muted); }
  .img-block { margin: 22px 0; }
  .img-block img { max-width: 100%; height: auto; display: block; border: 1px solid var(--border); }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .bib { margin-top: 44px; padding-top: 20px; border-top: 1px solid var(--border); font-size: 13.5px; }
  .bib ol { list-style: none; padding: 0; margin: 10px 0 0; display: flex; flex-direction: column; gap: 8px; }
  @media print { main { padding: 0; max-width: none; } }
</style>
</head>
<body>
<main>
  <header>
    <h1>${esc(titleTxt)}</h1>
    ${doc.subtitle ? `<p class="sub">${esc(doc.subtitle)}</p>` : ""}
    <div class="meta">
      <span>${esc(doc.author || T("Du", "You"))}</span>
      <span>${new Date(doc.updatedAt || Date.now()).toISOString().slice(0, 10)}</span>
      ${(doc.tags || []).map((t) => `<span>#${esc(t)}</span>`).join("")}
    </div>
  </header>
  ${bodyParts.join("\n  ")}
  ${bibHtml}
</main>
</body>
</html>`;
  }

  /* ==================== 6. MUTATIONS ==================== */
  function touchDoc(doc) {
    doc.updatedAt = Date.now();
    persistSheets();
  }

  function addTagToDoc(doc, rawTag) {
    const clean = String(rawTag || "")
      .toLowerCase()
      .replace(/^#+/, "")
      .replace(/[^a-z0-9äöüß_-]/g, "")
      .trim();
    if (!clean) return false;
    doc.tags = Array.isArray(doc.tags) ? doc.tags : [];
    if (!doc.tags.includes(clean)) {
      doc.tags.push(clean);
      touchDoc(doc);
      return true;
    }
    return false;
  }

  function insertBlockAfter(doc, afterBlockId, newBlock) {
    doc.blocks = Array.isArray(doc.blocks) ? doc.blocks : [];
    const idx = afterBlockId ? doc.blocks.findIndex((b) => b.id === afterBlockId) : -1;
    if (idx >= 0) doc.blocks.splice(idx + 1, 0, newBlock);
    else doc.blocks.push(newBlock);
    sheetState.activeBlockId = newBlock.id;
    touchDoc(doc);
  }

  function citeCardIntoActiveSheet(card) {
    if (!card) return;
    const doc = activeDoc();
    const firstText =
      (card.body || "").trim() ||
      (Array.isArray(card.blocks) && card.blocks.find((b) => b.type === "text" || b.type === "quote")?.text) ||
      card.title ||
      "";
    const safeUrl = card.archiveUrl || card.externalUrl || card.url || "";
    const blk = {
      id: uid("blk"),
      type: "quote",
      cardId: card.id,
      cid: card.cid || "",
      author: card.author || card.cluster || T("Quelle", "Source"),
      cluster: card.cluster || "",
      title: card.title || "",
      url: safeUrl,
      excerpt: String(firstText).slice(0, 420),
      note: "",
    };
    // If active doc only has a single untouched blank markdown block, insert BEFORE or keep it cleanly below
    const onlyEmpty =
      doc.blocks.length === 1 &&
      doc.blocks[0].type === "markdown" &&
      !(doc.blocks[0].text || "").trim();
    if (onlyEmpty) {
      doc.blocks.unshift(blk);
      sheetState.activeBlockId = blk.id;
      touchDoc(doc);
    } else {
      insertBlockAfter(doc, sheetState.activeBlockId, blk);
    }
    // Sharpen document tags automatically from cited card (up to 2 crisp tags)
    let added = 0;
    for (const tg of card.tags || []) {
      if (added >= 2) break;
      if (addTagToDoc(doc, tg)) added++;
    }
    sheetState.viewMode = "write";
    sheetState.mobileRailOpen = false;
    renderSheet();
    scrollBlockIntoView(blk.id);
    if (sheetState.bridge?.toast) {
      const cites = collectCitations(doc);
      const hit = cites.find((c) => c.block.id === blk.id);
      sheetState.bridge.toast(
        T(`Quelle [${hit ? hit.num : cites.length}] ins Blatt übernommen`, `Cited [${hit ? hit.num : cites.length}] into sheet`)
      );
    }
  }

  function scrollBlockIntoView(blockId) {
    requestAnimationFrame(() => {
      const el = document.querySelector(`#sheet-workspace [data-sh-block="${CSS.escape(blockId)}"]`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }

  function autoSizeTextarea(ta) {
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.max(40, ta.scrollHeight)}px`;
  }

  function focusActiveBlockInput(selectEnd = true) {
    if (!sheetState.activeBlockId) return;
    const el = document.querySelector(
      `#sheet-workspace [data-sh-block="${CSS.escape(sheetState.activeBlockId)}"] textarea, #sheet-workspace [data-sh-block="${CSS.escape(sheetState.activeBlockId)}"] input[type="text"], #sheet-workspace [data-sh-block="${CSS.escape(sheetState.activeBlockId)}"] input[type="url"]`
    );
    if (el) {
      if (el.tagName === "TEXTAREA") autoSizeTextarea(el);
      el.focus();
      if (selectEnd && typeof el.setSelectionRange === "function") {
        const len = el.value.length;
        try { el.setSelectionRange(len, len); } catch {}
      }
    }
  }

  /* ==================== 7. RENDERING ==================== */
  function renderLeftRail(doc, cites, queryRes) {
    const citedByCardId = new Map();
    for (const c of cites) {
      if (c.block.cardId && !citedByCardId.has(c.block.cardId)) {
        citedByCardId.set(c.block.cardId, c.num);
      }
    }
    const outline = collectOutline(doc);

    let bodyHtml = "";
    if (sheetState.railTab === "cards") {
      const scopeBtns = [
        ["all", T("Alle", "All"), queryRes.counts.all],
        ["saved", T("Gemerkt", "Saved"), queryRes.counts.saved],
        ["pinned", T("Gepinnt", "Pinned"), queryRes.counts.pinned],
        ["own", T("Eigene", "Mine"), queryRes.counts.own],
      ]
        .map(
          ([k, lbl, n]) =>
            `<button type="button" class="sh-scope-btn ${sheetState.scope === k ? "active" : ""}" data-sh-scope="${k}">${esc(lbl)} <span class="mono">${n}</span></button>`
        )
        .join("");

      const spaceOpts = [
        `<option value="all"${sheetState.spaceId === "all" ? " selected" : ""}>${T("Alle Räume & Sammlungen", "All spaces & collections")}</option>`,
        ...(queryRes.spaces || []).map(
          (sp) =>
            `<option value="${esc(sp.id)}"${sheetState.spaceId === sp.id ? " selected" : ""}>${esc(sp.name)}${sp.collectionOnly ? ` · ${T("Sammlung", "Collection")}` : ""}</option>`
        ),
      ].join("");

      const tagChips = queryRes.topTags.length
        ? `<div class="sh-db-tags">${queryRes.topTags
            .map(
              ({ tag, n }) =>
                `<button type="button" class="sh-db-tag ${sheetState.tagFilter === tag ? "active" : ""}" data-sh-tag-filter="${esc(tag)}">#${esc(tag)} <span>${n}</span></button>`
            )
            .join("")}</div>`
        : "";

      const listHtml = queryRes.filtered.length
        ? queryRes.filtered
            .slice(0, 80)
            .map((c) => {
              const citeNum = citedByCardId.get(c.id);
              const isSaved = queryRes.savedSet?.has(c.id);
              const isPinned = queryRes.pinnedSet?.has(c.id);
              const snippet = String(c.body || "").trim().slice(0, 110);
              return `
              <div class="sh-db-card ${citeNum ? "is-cited" : ""}" data-sh-db-card="${esc(c.id)}">
                <div class="sh-db-card-meta">
                  <span class="sh-db-card-src">${esc(c.author || c.cluster || "")}</span>
                  <span class="sh-db-card-badges mono">
                    ${citeNum ? `<span class="is-in-sheet">[${citeNum}] ${T("im Blatt", "cited")}</span>` : ""}
                    ${isPinned ? `<span>${T("Pin", "Pin")}</span>` : isSaved ? `<span>✓</span>` : ""}
                  </span>
                </div>
                <div class="sh-db-card-title">${esc(c.title || T("Ohne Titel", "Untitled"))}</div>
                ${snippet ? `<div class="sh-db-card-snip">${esc(snippet)}</div>` : ""}
                <div class="sh-db-card-foot">
                  <div class="sh-db-card-tags">${(c.tags || []).slice(0, 3).map((tg) => `<span>#${esc(tg)}</span>`).join("")}</div>
                  <div class="sh-db-card-acts">
                    <button type="button" class="sh-mini-btn is-primary" data-sh-cite-card="${esc(c.id)}" title="${T("Als Quellen-Zitat ins Blatt einfügen", "Insert as anchored citation into sheet")}">${T("+ Zitat", "+ Cite")}</button>
                    <button type="button" class="sh-mini-btn" data-sh-open-card="${esc(c.id)}" title="${T("Karte im Feed ansehen", "View card in Feed")}">↗</button>
                  </div>
                </div>
              </div>`;
            })
            .join("")
        : `<div class="sh-db-empty">${T("Keine passenden Karten für diese Abfrage.", "No cards match this query.")}</div>`;

      bodyHtml = `
        <div class="sh-db-controls">
          <input type="search" id="sh-db-search" class="sh-db-search" value="${esc(sheetState.q)}" placeholder="${T("Karten abfragen (Titel, Autor, #Tag)…", "Query cards (title, author, #tag)…")}" autocomplete="off" />
          <div class="sh-scope-row">${scopeBtns}</div>
          <select id="sh-db-space" class="sh-db-select" aria-label="${T("Raum filtern", "Filter by space")}">${spaceOpts}</select>
          ${tagChips}
        </div>
        <div class="sh-db-list">${listHtml}</div>
        <div class="sh-db-foot mono">
          <span>${queryRes.filtered.length} ${T("Karten", "cards")}</span>
          <span>${cites.length} ${T("im Blatt", "cited")}</span>
        </div>`;
    } else {
      const docsHtml = sheetState.docs
        .slice()
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .map((d) => {
          const isAct = d.id === doc.id;
          const wc = countWords(d);
          const cc = collectCitations(d).length;
          return `
          <div class="sh-doc-row ${isAct ? "active" : ""}" data-sh-open-doc="${esc(d.id)}">
            <div class="sh-doc-row-main">
              <div class="sh-doc-row-title">${esc((d.title || "").trim() || T("Unbenanntes Blatt", "Untitled sheet"))}</div>
              <div class="sh-doc-row-meta mono">${wc} ${T("Wörter", "words")}${cc ? ` · ${cc} ${T("Quellen", "sources")}` : ""}</div>
            </div>
            ${
              sheetState.docs.length > 1
                ? `<button type="button" class="sh-mini-btn is-del" data-sh-del-doc="${esc(d.id)}" title="${T("Blatt löschen", "Delete sheet")}">×</button>`
                : ""
            }
          </div>`;
        })
        .join("");

      const outlineHtml = outline.length
        ? outline
            .map(
              (o) =>
                `<button type="button" class="sh-outline-item lvl-${o.level}" data-sh-jump-block="${esc(o.blockId)}">${esc(o.text)}</button>`
            )
            .join("")
        : `<div class="sh-db-empty">${T("Noch keine Überschriften (# Kapitel).", "No headings yet (# Chapter).")}</div>`;

      const citesHtml = cites.length
        ? `<div class="sh-rail-sec">
             <div class="sh-rail-lbl mono">${T("QUELLEN IM BLATT", "SOURCES IN SHEET")} (${cites.length})</div>
             <div class="sh-outline-list">
               ${cites
                 .map(
                   ({ num, block }) =>
                     `<button type="button" class="sh-outline-item" data-sh-jump-block="${esc(block.id)}"><span class="mono">[${num}]</span> ${esc(block.title || block.author || "")}</button>`
                 )
                 .join("")}
             </div>
           </div>`
        : "";

      bodyHtml = `
        <div class="sh-rail-sec">
          <div class="sh-rail-head-row">
            <span class="sh-rail-lbl mono">${T("BLÄTTER", "SHEETS")} (${sheetState.docs.length})</span>
            <button type="button" class="sh-mini-btn is-primary" id="btn-sh-new-doc">${T("+ Neues Blatt", "+ New sheet")}</button>
          </div>
          <div class="sh-doc-list">${docsHtml}</div>
        </div>
        <div class="sh-rail-sec">
          <div class="sh-rail-lbl mono">${T("GLIEDERUNG", "OUTLINE")}</div>
          <div class="sh-outline-list">${outlineHtml}</div>
        </div>
        ${citesHtml}`;
    }

    return `
      <aside class="sh-rail ${sheetState.railCollapsed ? "is-collapsed" : ""} ${sheetState.mobileRailOpen ? "is-mobile-open" : ""}" aria-label="${T("Karten-Datenbank & Blätter", "Card Database & Sheets")}">
        <div class="sh-rail-tabs" role="tablist">
          <button type="button" class="sh-rail-tab ${sheetState.railTab === "cards" ? "active" : ""}" data-sh-rail-tab="cards" role="tab">${T("Karten", "Cards")}</button>
          <button type="button" class="sh-rail-tab ${sheetState.railTab === "docs" ? "active" : ""}" data-sh-rail-tab="docs" role="tab">${T("Blätter", "Sheets")} <span class="mono">${sheetState.docs.length}</span></button>
          <button type="button" class="sh-rail-close-mob" id="btn-sh-mob-rail-close" title="${T("Schließen", "Close")}">×</button>
        </div>
        <div class="sh-rail-body">${bodyHtml}</div>
      </aside>`;
  }

  function renderBlockHtml(b, idx, total, doc, cites, eqCounter) {
    const isPreview = sheetState.viewMode === "preview";
    const isEditing = !isPreview && sheetState.activeBlockId === b.id;
    const typeBadges = {
      markdown: "¶",
      heading: `H${b.level || 2}`,
      quote: "“",
      math: "∑",
      image: "▣",
      divider: "—",
    };

    const controlsHtml = !isPreview
      ? `<div class="sh-blk-ctrl">
           <span class="sh-blk-kind mono" title="${esc(b.type)}">${typeBadges[b.type] || "¶"}</span>
           <div class="sh-blk-btns">
             ${b.type === "heading" ? [1, 2, 3].map((l) => `<button type="button" class="sh-blk-btn ${Number(b.level || 2) === l ? "active" : ""}" data-sh-hlvl="${l}" data-sh-bid="${esc(b.id)}">H${l}</button>`).join("") : ""}
             <button type="button" class="sh-blk-btn" data-sh-move="-1" data-sh-bid="${esc(b.id)}" ${idx === 0 ? "disabled" : ""} title="${T("Nach oben", "Move up")}">↑</button>
             <button type="button" class="sh-blk-btn" data-sh-move="1" data-sh-bid="${esc(b.id)}" ${idx === total - 1 ? "disabled" : ""} title="${T("Nach unten", "Move down")}">↓</button>
             <button type="button" class="sh-blk-btn" data-sh-add-after="markdown" data-sh-bid="${esc(b.id)}" title="${T("Textblock darunter einfügen", "Insert text block below")}">+</button>
             <button type="button" class="sh-blk-btn is-del" data-sh-del-blk="${esc(b.id)}" title="${T("Block entfernen", "Delete block")}">×</button>
           </div>
         </div>`
      : "";

    let inner = "";
    if (b.type === "heading") {
      const lvl = Math.max(1, Math.min(3, Number(b.level || 2)));
      if (isEditing) {
        inner = `<input type="text" class="sh-heading-inp lvl-${lvl}" data-sh-field="text" data-sh-bid="${esc(b.id)}" value="${esc(b.text || "")}" placeholder="${T("Kapitel- oder Abschnittsüberschrift…", "Chapter or section heading…")}" />`;
      } else {
        const txt = (b.text || "").trim();
        inner = txt
          ? `<h${lvl + 1} class="sh-blk-h lvl-${lvl}">${renderInlineMd(txt, cites.length)}</h${lvl + 1}>`
          : `<div class="sh-blk-placeholder">${T("Überschrift schreiben…", "Write heading…")}</div>`;
      }
    } else if (b.type === "markdown") {
      if (isEditing) {
        inner = `<textarea class="sh-md-ta" data-sh-field="text" data-sh-bid="${esc(b.id)}" rows="3" placeholder="${T("Schreibe frei — Markdown (**fett**, ## Kapitel, Listen) & LaTeX ($E = mc^2$, $$\\int_0^1 x^2\\,dx$$) funktionieren direkt…", "Write freely — Markdown (**bold**, ## Headings, lists) & LaTeX ($E = mc^2$, $$\\int_0^1 x^2\\,dx$$) work directly…")}">${esc(b.text || "")}</textarea>`;
      } else {
        const rendered = renderMarkdownWithMath(b.text || "", cites.length);
        inner = rendered
          ? `<div class="sh-md-rendered">${rendered}</div>`
          : `<div class="sh-blk-placeholder">${T("Klicken zum Schreiben — Markdown & $LaTeX$…", "Click to write — Markdown & $LaTeX$…")}</div>`;
      }
    } else if (b.type === "math") {
      eqCounter.n += 1;
      const num = eqCounter.n;
      const previewMath = (b.tex || "").trim()
        ? `<div class="sh-eq-preview"><div class="sh-eq-math">${texToMathML(b.tex.trim(), true)}</div><span class="sh-eq-num mono">(${num})</span></div>`
        : `<div class="sh-blk-placeholder mono">${T("LaTeX-Formel eingeben, z. B. \\frac{1}{1 - a z^{-1}}", "Enter LaTeX equation, e.g. \\frac{1}{1 - a z^{-1}}")}</div>`;
      if (isEditing) {
        inner = `
          <div class="sh-math-editor">
            <textarea class="sh-math-ta mono" data-sh-field="tex" data-sh-bid="${esc(b.id)}" rows="2" placeholder="H(z) = \\frac{1}{1 - a z^{-1}}">${esc(b.tex || "")}</textarea>
            <input type="text" class="sh-cap-inp" data-sh-field="caption" data-sh-bid="${esc(b.id)}" value="${esc(b.caption || "")}" placeholder="${T("Optionale Formel-Beschreibung…", "Optional equation caption…")}" />
            <div class="sh-math-live" id="sh-math-live-${esc(b.id)}">${previewMath}</div>
          </div>`;
      } else {
        inner = `
          <figure class="sh-eq-figure">
            ${previewMath}
            ${b.caption ? `<figcaption class="sh-fig-cap">${esc(b.caption)}</figcaption>` : ""}
          </figure>`;
      }
    } else if (b.type === "quote") {
      const hit = cites.find((c) => c.block.id === b.id);
      const qNum = hit ? hit.num : 1;
      const safeUrl = /^https?:\/\//i.test(b.url || "") ? b.url : "";
      if (isEditing) {
        inner = `
          <div class="sh-quote-box is-editing">
            <div class="sh-quote-head">
              <span class="mono">[${qNum}] ${esc(b.author || "")}${b.title ? ` — ${esc(b.title)}` : ""}</span>
              ${b.cardId ? `<button type="button" class="sh-mini-btn" data-sh-open-card="${esc(b.cardId)}">${T("Quelle ↗", "Source ↗")}</button>` : ""}
            </div>
            <textarea class="sh-quote-ta" data-sh-field="excerpt" data-sh-bid="${esc(b.id)}" rows="2" placeholder="${T("Zitierte Stelle kürzen oder anpassen…", "Trim or edit quoted passage…")}">${esc(b.excerpt || "")}</textarea>
            <input type="text" class="sh-cap-inp" data-sh-field="note" data-sh-bid="${esc(b.id)}" value="${esc(b.note || "")}" placeholder="${T("Eigene Randnotiz oder Einordnung zu diesem Zitat…", "Your own commentary or note on this source…")}" />
          </div>`;
      } else {
        inner = `
          <figure class="sh-quote-box" data-sh-cite-anchor="${qNum}">
            <blockquote class="sh-quote-text">${esc(b.excerpt || b.title || "")}</blockquote>
            <figcaption class="sh-quote-meta">
              <span><span class="mono">[${qNum}]</span> <strong>${esc(b.author || "")}</strong>${b.title ? ` — ${esc(b.title)}` : ""}</span>
              <span class="sh-quote-links">
                ${b.cardId ? `<button type="button" class="sh-mini-btn" data-sh-open-card="${esc(b.cardId)}" title="${T("Im Feed öffnen", "Open in Feed")}">${T("Karte ↗", "Card ↗")}</button>` : ""}
                ${safeUrl ? `<a class="sh-mini-btn" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">Web ↗</a>` : ""}
              </span>
            </figcaption>
            ${b.note ? `<div class="sh-quote-note">${renderInlineMd(b.note, cites.length)}</div>` : ""}
          </figure>`;
      }
    } else if (b.type === "image") {
      if (isEditing) {
        inner = `
          <div class="sh-img-editor">
            <input type="url" class="sh-cap-inp mono" data-sh-field="url" data-sh-bid="${esc(b.id)}" value="${esc(b.url || "")}" placeholder="${T("Bild-URL einfügen oder Bilddatei hierher ziehen…", "Paste image URL or drop image file here…")}" />
            <input type="text" class="sh-cap-inp" data-sh-field="caption" data-sh-bid="${esc(b.id)}" value="${esc(b.caption || "")}" placeholder="${T("Bildunterschrift / Quelle…", "Caption / credit…")}" />
            ${b.url ? `<img class="sh-img-preview" src="${esc(b.url)}" alt="${esc(b.caption || "")}" />` : ""}
          </div>`;
      } else {
        inner = b.url
          ? `<figure class="sh-img-figure"><img src="${esc(b.url)}" alt="${esc(b.caption || "")}" />${b.caption ? `<figcaption class="sh-fig-cap">${esc(b.caption)}</figcaption>` : ""}</figure>`
          : `<div class="sh-blk-placeholder">${T("Bild-URL einfügen oder Datei reinziehen…", "Add image URL or drop image file…")}</div>`;
      }
    } else if (b.type === "divider") {
      inner = `<hr class="sh-blk-hr" />`;
    }

    return `
      <div class="sh-blk kind-${esc(b.type)} ${isEditing ? "is-editing" : ""}" data-sh-block="${esc(b.id)}">
        ${controlsHtml}
        <div class="sh-blk-body">${inner}</div>
      </div>`;
  }

  function renderSheet() {
    const host = document.getElementById("sheet-workspace");
    if (!host) return;
    const doc = activeDoc();
    const cites = collectCitations(doc);
    const queryRes = queryFeedCards();
    const wc = countWords(doc);
    const isPreview = sheetState.viewMode === "preview";

    const eqCounter = { n: 0 };
    const visibleBlocks = isPreview
      ? (doc.blocks || []).filter((b) => {
          if (b.type === "markdown" || b.type === "heading") return !!(b.text || "").trim();
          if (b.type === "math") return !!(b.tex || "").trim();
          if (b.type === "image") return !!(b.url || "").trim();
          return true;
        })
      : doc.blocks || [];
    const blocksHtml = visibleBlocks
      .map((b, i) => renderBlockHtml(b, i, visibleBlocks.length, doc, cites, eqCounter))
      .join("");

    const tagsHtml = `
      <div class="sh-doc-tags">
        ${(doc.tags || [])
          .map(
            (tg) =>
              `<span class="sh-doc-tag">#${esc(tg)}${!isPreview ? `<button type="button" data-sh-rm-tag="${esc(tg)}" title="${T("Tag entfernen", "Remove tag")}">×</button>` : ""}</span>`
          )
          .join("")}
        ${
          !isPreview
            ? `<input type="text" id="sh-add-tag-inp" class="sh-add-tag-inp mono" placeholder="${T("+ #tag", "+ #tag")}" aria-label="${T("Tag hinzufügen", "Add tag")}" />`
            : ""
        }
      </div>`;

    const addBarHtml = !isPreview
      ? `<div class="sh-add-bar" role="toolbar" aria-label="${T("Block hinzufügen", "Add block")}">
           <button type="button" class="sh-add-btn" data-sh-add-end="markdown">${T("+ Text", "+ Text")}</button>
           <button type="button" class="sh-add-btn" data-sh-add-end="heading">${T("+ Kapitel", "+ Heading")}</button>
           <button type="button" class="sh-add-btn" data-sh-add-end="math">${T("+ Formel (LaTeX)", "+ Math (LaTeX)")}</button>
           <button type="button" class="sh-add-btn" data-sh-add-end="image">${T("+ Bild", "+ Image")}</button>
           <button type="button" class="sh-add-btn" data-sh-add-end="divider">${T("+ Linie", "+ Rule")}</button>
         </div>`
      : "";

    const bibHtml =
      cites.length && isPreview
        ? `<section class="sh-bib">
             <div class="sh-bib-head mono">${T("QUELLEN", "REFERENCES")} (${cites.length})</div>
             <ol class="sh-bib-list">
               ${cites
                 .map(
                   ({ num, block }) =>
                     `<li><span class="mono">[${num}]</span> <strong>${esc(block.author || "")}</strong> — ${esc(block.title || "")}${block.cardId ? ` <button type="button" class="sh-mini-btn" data-sh-open-card="${esc(block.cardId)}">${T("Im Feed ↗", "In Feed ↗")}</button>` : ""}</li>`
                 )
                 .join("")}
             </ol>
           </section>`
        : "";

    host.innerHTML = `
      ${renderLeftRail(doc, cites, queryRes)}
      <section class="sh-main" aria-label="${T("Blatt-Arbeitsfläche", "Sheet writing canvas")}">
        <div class="sh-toolbar">
          <div class="sh-tb-left">
            <button type="button" class="sh-tb-btn" id="btn-sh-toggle-rail" title="${T("Karten-Datenbank ein-/ausblenden", "Toggle card database sidebar")}">${T("Karten", "Cards")}</button>
            <div class="sh-mode-seg" role="tablist">
              <button type="button" class="sh-tb-btn ${!isPreview ? "active" : ""}" data-sh-view="write" role="tab">${T("Schreiben", "Write")}</button>
              <button type="button" class="sh-tb-btn ${isPreview ? "active" : ""}" data-sh-view="preview" role="tab">${T("Satz", "Preview")}</button>
            </div>
            <span class="sh-tb-stats mono">${wc} ${T("Wörter", "words")} · ${cites.length} ${T("Quellen", "sources")}</span>
          </div>
          <div class="sh-tb-right">
            <button type="button" class="sh-tb-btn is-primary" id="btn-sh-to-feed" title="${T("Fertiges Blatt inkl. Quellen-Provenance auf den Feed-Tisch legen", "Publish sheet with source provenance onto your Feed desk")}">${T("→ Auf Feed", "→ To Feed")}</button>
            <button type="button" class="sh-tb-btn" id="btn-sh-export-html" title="${T("Eigenständige 1-Datei-HTML5-Webseite (inkl. nativem MathML & Druck-CSS) laden", "Download standalone 1-file HTML5 page (with native MathML & print CSS)")}">HTML5 ↓</button>
            <button type="button" class="sh-tb-btn" id="btn-sh-export-md" title="${T("Als Markdown (.md) kopieren", "Copy as Markdown (.md)")}">MD</button>
          </div>
        </div>
        <div class="sh-scroll">
          <article class="sh-page ${isPreview ? "is-preview" : ""}">
            <header class="sh-page-head">
              ${
                isPreview
                  ? `<h1 class="sh-doc-title-view">${esc((doc.title || "").trim() || T("Ohne Titel", "Untitled"))}</h1>
                     ${doc.subtitle ? `<p class="sh-doc-sub-view">${esc(doc.subtitle)}</p>` : ""}`
                  : `<input type="text" id="sh-doc-title" class="sh-doc-title-inp" value="${esc(doc.title || "")}" placeholder="${T("Titel des Blatts…", "Sheet title…")}" />
                     <input type="text" id="sh-doc-subtitle" class="sh-doc-sub-inp" value="${esc(doc.subtitle || "")}" placeholder="${T("Untertitel oder Leitgedanke (optional)…", "Subtitle or lead line (optional)…")}" />`
              }
              ${tagsHtml}
            </header>
            <div class="sh-blocks">${blocksHtml}</div>
            ${addBarHtml}
            ${bibHtml}
          </article>
        </div>
      </section>`;

    host.querySelectorAll("textarea").forEach(autoSizeTextarea);
  }

  /* ==================== 8. EVENT WIRING ==================== */
  function bindEvents() {
    const host = document.getElementById("sheet-workspace");
    if (!host || host.dataset.bound === "1") return;
    host.dataset.bound = "1";

    // Input updates without losing focus!
    host.addEventListener("input", (e) => {
      const doc = activeDoc();
      if (e.target.id === "sh-db-search") {
        sheetState.q = e.target.value;
        const pos = e.target.selectionStart;
        renderSheet();
        const inp = document.getElementById("sh-db-search");
        if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch {} }
        return;
      }
      if (e.target.id === "sh-doc-title") {
        doc.title = e.target.value;
        touchDoc(doc);
        const st = host.querySelector(".sh-tb-stats");
        if (st) st.textContent = `${countWords(doc)} ${T("Wörter", "words")} · ${collectCitations(doc).length} ${T("Quellen", "sources")}`;
        return;
      }
      if (e.target.id === "sh-doc-subtitle") {
        doc.subtitle = e.target.value;
        touchDoc(doc);
        return;
      }
      const field = e.target.dataset?.shField;
      const bid = e.target.dataset?.shBid;
      if (field && bid) {
        const blk = (doc.blocks || []).find((b) => b.id === bid);
        if (!blk) return;
        blk[field] = e.target.value;
        touchDoc(doc);
        if (e.target.tagName === "TEXTAREA") autoSizeTextarea(e.target);
        if (blk.type === "math" && field === "tex") {
          const live = document.getElementById(`sh-math-live-${bid}`);
          if (live) {
            live.innerHTML = (blk.tex || "").trim()
              ? `<div class="sh-eq-preview"><div class="sh-eq-math">${texToMathML(blk.tex.trim(), true)}</div></div>`
              : `<div class="sh-blk-placeholder mono">${T("LaTeX-Formel eingeben…", "Enter LaTeX equation…")}</div>`;
          }
        }
        const st = host.querySelector(".sh-tb-stats");
        if (st) st.textContent = `${countWords(doc)} ${T("Wörter", "words")} · ${collectCitations(doc).length} ${T("Quellen", "sources")}`;
      }
    });

    host.addEventListener("change", (e) => {
      if (e.target.id === "sh-db-space") {
        sheetState.spaceId = e.target.value || "all";
        sheetState.tagFilter = "";
        renderSheet();
      }
    });

    host.addEventListener("keydown", (e) => {
      const doc = activeDoc();
      if (e.target.id === "sh-add-tag-inp" && (e.key === "Enter" || e.key === ",")) {
        e.preventDefault();
        if (addTagToDoc(doc, e.target.value)) {
          renderSheet();
          document.getElementById("sh-add-tag-inp")?.focus();
        } else {
          e.target.value = "";
        }
        return;
      }
      if (e.key === "Escape" && sheetState.activeBlockId) {
        e.preventDefault();
        e.stopPropagation();
        sheetState.activeBlockId = null;
        renderSheet();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && e.target.dataset?.shBid) {
        e.preventDefault();
        const nb = { id: uid("blk"), type: "markdown", text: "" };
        insertBlockAfter(doc, e.target.dataset.shBid, nb);
        renderSheet();
        focusActiveBlockInput(true);
        return;
      }
    });

    host.addEventListener("click", (e) => {
      const doc = activeDoc();

      const railTabBtn = e.target.closest("[data-sh-rail-tab]");
      if (railTabBtn) {
        sheetState.railTab = railTabBtn.dataset.shRailTab;
        renderSheet();
        return;
      }

      if (e.target.closest("#btn-sh-toggle-rail")) {
        if (window.innerWidth <= 780) sheetState.mobileRailOpen = !sheetState.mobileRailOpen;
        else sheetState.railCollapsed = !sheetState.railCollapsed;
        renderSheet();
        return;
      }
      if (e.target.closest("#btn-sh-mob-rail-close")) {
        sheetState.mobileRailOpen = false;
        renderSheet();
        return;
      }

      const viewBtn = e.target.closest("[data-sh-view]");
      if (viewBtn) {
        sheetState.viewMode = viewBtn.dataset.shView;
        if (sheetState.viewMode === "preview") sheetState.activeBlockId = null;
        renderSheet();
        return;
      }

      const scopeBtn = e.target.closest("[data-sh-scope]");
      if (scopeBtn) {
        sheetState.scope = scopeBtn.dataset.shScope;
        sheetState.tagFilter = "";
        renderSheet();
        return;
      }

      const tagFilt = e.target.closest("[data-sh-tag-filter]");
      if (tagFilt) {
        const tg = tagFilt.dataset.shTagFilter;
        sheetState.tagFilter = sheetState.tagFilter === tg ? "" : tg;
        renderSheet();
        return;
      }

      const citeBtn = e.target.closest("[data-sh-cite-card]");
      if (citeBtn) {
        const cid = citeBtn.dataset.shCiteCard;
        const card = sheetState.bridge?.getContext()?.cards?.find((c) => c.id === cid);
        if (card) citeCardIntoActiveSheet(card);
        return;
      }

      const openCardBtn = e.target.closest("[data-sh-open-card]");
      if (openCardBtn) {
        const cid = openCardBtn.dataset.shOpenCard;
        if (sheetState.bridge?.openCardInFeed) sheetState.bridge.openCardInFeed(cid);
        return;
      }

      if (e.target.closest("#btn-sh-new-doc")) {
        const nd = createBlankSheet("");
        sheetState.docs.unshift(nd);
        sheetState.activeId = nd.id;
        sheetState.activeBlockId = nd.blocks[0].id;
        sheetState.viewMode = "write";
        persistSheets();
        renderSheet();
        document.getElementById("sh-doc-title")?.focus();
        return;
      }

      const delDocBtn = e.target.closest("[data-sh-del-doc]");
      if (delDocBtn) {
        e.stopPropagation();
        const did = delDocBtn.dataset.shDelDoc;
        if (sheetState.docs.length > 1) {
          sheetState.docs = sheetState.docs.filter((d) => d.id !== did);
          if (sheetState.activeId === did) sheetState.activeId = sheetState.docs[0].id;
          persistSheets();
          renderSheet();
        }
        return;
      }

      const openDocRow = e.target.closest("[data-sh-open-doc]");
      if (openDocRow) {
        sheetState.activeId = openDocRow.dataset.shOpenDoc;
        sheetState.activeBlockId = null;
        sheetState.mobileRailOpen = false;
        persistSheets();
        renderSheet();
        return;
      }

      const jumpBlk = e.target.closest("[data-sh-jump-block]");
      if (jumpBlk) {
        const bid = jumpBlk.dataset.shJumpBlock;
        sheetState.mobileRailOpen = false;
        if (sheetState.viewMode === "write") sheetState.activeBlockId = bid;
        renderSheet();
        scrollBlockIntoView(bid);
        return;
      }

      const jumpCite = e.target.closest("[data-sh-jump-cite]");
      if (jumpCite) {
        const n = jumpCite.dataset.shJumpCite;
        const target = host.querySelector(`[data-sh-cite-anchor="${CSS.escape(n)}"]`);
        if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }

      const rmTag = e.target.closest("[data-sh-rm-tag]");
      if (rmTag) {
        doc.tags = (doc.tags || []).filter((t) => t !== rmTag.dataset.shRmTag);
        touchDoc(doc);
        renderSheet();
        return;
      }

      const hlvlBtn = e.target.closest("[data-sh-hlvl]");
      if (hlvlBtn) {
        const blk = (doc.blocks || []).find((b) => b.id === hlvlBtn.dataset.shBid);
        if (blk) {
          blk.level = Number(hlvlBtn.dataset.shHlvl || 2);
          touchDoc(doc);
          renderSheet();
        }
        return;
      }

      const moveBtn = e.target.closest("[data-sh-move]");
      if (moveBtn) {
        const bid = moveBtn.dataset.shBid;
        const delta = Number(moveBtn.dataset.shMove || 0);
        const idx = doc.blocks.findIndex((b) => b.id === bid);
        const to = idx + delta;
        if (idx >= 0 && to >= 0 && to < doc.blocks.length) {
          const [item] = doc.blocks.splice(idx, 1);
          doc.blocks.splice(to, 0, item);
          touchDoc(doc);
          renderSheet();
        }
        return;
      }

      const delBlkBtn = e.target.closest("[data-sh-del-blk]");
      if (delBlkBtn) {
        const bid = delBlkBtn.dataset.shDelBlk;
        doc.blocks = doc.blocks.filter((b) => b.id !== bid);
        if (!doc.blocks.length) doc.blocks.push({ id: uid("blk"), type: "markdown", text: "" });
        if (sheetState.activeBlockId === bid) sheetState.activeBlockId = null;
        touchDoc(doc);
        renderSheet();
        return;
      }

      const addAfter = e.target.closest("[data-sh-add-after]");
      if (addAfter) {
        const nb = makeBlockByType(addAfter.dataset.shAddAfter);
        insertBlockAfter(doc, addAfter.dataset.shBid, nb);
        renderSheet();
        focusActiveBlockInput(true);
        return;
      }

      const addEnd = e.target.closest("[data-sh-add-end]");
      if (addEnd) {
        const nb = makeBlockByType(addEnd.dataset.shAddEnd);
        doc.blocks.push(nb);
        sheetState.activeBlockId = nb.type === "divider" ? null : nb.id;
        touchDoc(doc);
        renderSheet();
        focusActiveBlockInput(true);
        return;
      }

      if (e.target.closest("#btn-sh-to-feed")) {
        publishSheetToFeed(doc);
        return;
      }

      if (e.target.closest("#btn-sh-export-html")) {
        const html = buildSheetHtml5(doc);
        const slug = (doc.title || "blatt").toLowerCase().replace(/[^a-z0-9äöüß]+/g, "-").replace(/^-|-$/g, "") || "blatt";
        const blob = new Blob([html], { type: "text/html;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${slug}.html`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1500);
        sheetState.bridge?.toast?.(T("Eigenständige HTML5-Seite geladen", "Downloaded standalone HTML5 page"));
        return;
      }

      if (e.target.closest("#btn-sh-export-md")) {
        const md = buildSheetMarkdown(doc);
        navigator.clipboard?.writeText(md).catch(() => {});
        sheetState.bridge?.toast?.(T("Markdown in Zwischenablage kopiert", "Markdown copied to clipboard"));
        return;
      }

      // Click on a rendered block in Write mode -> focus it for instant editing!
      if (sheetState.viewMode === "write") {
        if (e.target.closest("a[href]")) return;
        const blkEl = e.target.closest("[data-sh-block]");
        if (blkEl) {
          const bid = blkEl.dataset.shBlock;
          const blk = doc.blocks.find((b) => b.id === bid);
          if (blk && blk.type !== "divider" && sheetState.activeBlockId !== bid) {
            sheetState.activeBlockId = bid;
            renderSheet();
            focusActiveBlockInput(true);
          }
        } else if (e.target.closest(".sh-scroll") && !e.target.closest(".sh-page-head, .sh-add-bar")) {
          if (sheetState.activeBlockId) {
            sheetState.activeBlockId = null;
            renderSheet();
          }
        }
      }
    });

    // Drop local image file directly onto the sheet canvas
    host.addEventListener("dragover", (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) {
        e.preventDefault();
      }
    });
    host.addEventListener("drop", (e) => {
      const files = e.dataTransfer?.files;
      if (!files || !files.length) return;
      const imgFile = Array.from(files).find((f) => /^image\//i.test(f.type));
      if (!imgFile) return;
      e.preventDefault();
      const reader = new FileReader();
      reader.onload = () => {
        const doc = activeDoc();
        const nb = { id: uid("blk"), type: "image", url: String(reader.result || ""), caption: imgFile.name.replace(/\.[^.]+$/, "") };
        insertBlockAfter(doc, sheetState.activeBlockId, nb);
        renderSheet();
      };
      reader.readAsDataURL(imgFile);
    });
  }

  function makeBlockByType(kind) {
    if (kind === "heading") return { id: uid("blk"), type: "heading", level: 2, text: "" };
    if (kind === "math") return { id: uid("blk"), type: "math", tex: "", caption: "" };
    if (kind === "image") return { id: uid("blk"), type: "image", url: "", caption: "" };
    if (kind === "divider") return { id: uid("blk"), type: "divider" };
    return { id: uid("blk"), type: "markdown", text: "" };
  }

  function publishSheetToFeed(doc) {
    if (!sheetState.bridge?.publishSheetCard) return;
    const cites = collectCitations(doc);
    const title = (doc.title || "").trim() || T("Blatt-Entwurf", "Sheet draft");
    const firstMd = (doc.blocks || []).find((b) => b.type === "markdown" && (b.text || "").trim());
    const bodyExcerpt = (doc.subtitle || "").trim() || (firstMd ? firstMd.text.replace(/[#*`$]/g, "").trim().slice(0, 220) : "");

    const cardBlocks = [];
    for (const b of doc.blocks || []) {
      if (b.type === "heading" && (b.text || "").trim()) {
        cardBlocks.push({ type: "text", text: `**${b.text.trim()}**` });
      } else if (b.type === "markdown" && (b.text || "").trim()) {
        cardBlocks.push({ type: "text", text: b.text.trim() });
      } else if (b.type === "math" && (b.tex || "").trim()) {
        cardBlocks.push({ type: "text", text: `$$${b.tex.trim()}$$${b.caption ? `\n*${b.caption.trim()}*` : ""}` });
      } else if (b.type === "quote") {
        cardBlocks.push({
          type: "quote",
          text: b.excerpt || b.title || "",
          cite: `${b.author || ""}${b.title ? ` · ${b.title}` : ""}`,
        });
        if ((b.note || "").trim()) cardBlocks.push({ type: "text", text: b.note.trim() });
      } else if (b.type === "image" && (b.url || "").trim()) {
        cardBlocks.push({ type: "image", imageUrl: b.url.trim(), caption: b.caption || "" });
      }
    }

    const provenance = cites.map(({ block }) => ({
      originBaseId: block.cardId || "",
      originCid: block.cid || "",
      originAuthor: block.author || "",
      originCluster: block.cluster || "",
      originTitle: block.title || "",
      originUrl: block.url || "",
      sliceMode: "quote",
      sliceText: (block.excerpt || block.title || "").slice(0, 140),
    }));

    const cardId = sheetState.bridge.publishSheetCard({
      existingCardId: doc.publishedCardId || null,
      sheetDocId: doc.id,
      title,
      body: bodyExcerpt,
      tags: [...(doc.tags || [])],
      blocks: cardBlocks,
      provenance,
    });
    if (cardId) {
      doc.publishedCardId = cardId;
      touchDoc(doc);
    }
  }

  /* ==================== 9. PUBLIC API ==================== */
  window.FEED_SHEET = {
    init(bridge) {
      sheetState.bridge = bridge;
      bindEvents();
    },
    render() {
      bindEvents();
      renderSheet();
    },
    openDoc(docId) {
      if (docId && sheetState.docs.some((d) => d.id === docId)) {
        sheetState.activeId = docId;
        persistSheets();
      }
      sheetState.viewMode = "write";
      renderSheet();
    },
    citeCard(card) {
      citeCardIntoActiveSheet(card);
    },
    exportDocs() {
      return sheetState.docs.map((d) => JSON.parse(JSON.stringify(d)));
    },
    importDocs(arr) {
      if (!Array.isArray(arr) || !arr.length) return;
      sheetState.docs = arr.map((d) => ({
        ...createBlankSheet(),
        ...d,
        kind: "sheet",
        blocks: Array.isArray(d.blocks) && d.blocks.length ? d.blocks : [{ id: uid("blk"), type: "markdown", text: "" }],
      }));
      sheetState.activeId = sheetState.docs[0].id;
      persistSheets();
      if (document.body.dataset.appMode === "sheet") renderSheet();
    },
    texToMathML,
    renderMarkdownWithMath,
    buildSheetMarkdown,
    buildSheetHtml5,
  };
})();
