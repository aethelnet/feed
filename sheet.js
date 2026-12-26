// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/* Feed — Blatt (Sheet) Workspace (v59): Schneidetisch — 12-Col Swiss Tiling + Draggable Splitters + Clip Toggles + Lightbox */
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
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === "\\") {
        if (i + 1 < s.length && s[i + 1] === "\\") { out.push({ type: "rowsep", val: "\\\\" }); i += 2; continue; }
        if (i + 1 < s.length && /[A-Za-z]/.test(s[i + 1])) {
          let j = i + 1;
          while (j < s.length && /[A-Za-z]/.test(s[j])) j++;
          out.push({ type: "cmd", val: s.slice(i + 1, j) });
          i = j;
          continue;
        }
        if (i + 1 < s.length) { out.push({ type: "cmd", val: s[i + 1] }); i += 2; continue; }
        i++; continue;
      }
      if (ch === "{" || ch === "}" || ch === "^" || ch === "_" || ch === "&") { out.push({ type: ch, val: ch }); i++; continue; }
      if (/[0-9]/.test(ch)) {
        let j = i;
        while (j < s.length && /[0-9.]/.test(s[j])) j++;
        out.push({ type: "num", val: s.slice(i, j) });
        i = j;
        continue;
      }
      if (/[A-Za-z]/.test(ch)) { out.push({ type: "ident", val: ch }); i++; continue; }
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
        if (t.type !== "{") { next(); return t.val || ""; }
        next();
        let depth = 1;
        let out = "";
        while (pos < tokens.length && depth > 0) {
          const cur = next();
          if (cur.type === "{") { depth++; out += "{"; }
          else if (cur.type === "}") { depth--; if (depth > 0) out += "}"; }
          else if (cur.type === "cmd") out += TEX_SYMBOLS[cur.val] || TEX_GREEK[cur.val] || cur.val;
          else out += cur.val;
        }
        return out.trim();
      }

      function readBracketOpt() {
        if (peek() && peek().type === "op" && peek().val === "[") {
          next();
          const nodes = [];
          while (peek() && !(peek().type === "op" && peek().val === "]")) nodes.push(parseItem());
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
          if (t.type === "cmd" && t.val === "end") { next(); readRawBracedText(); break; }
          if (t.type === "&") { next(); curRow.push(`<mtd>${curCell.join("")}</mtd>`); curCell = []; continue; }
          if (t.type === "rowsep") {
            next();
            curRow.push(`<mtd>${curCell.join("")}</mtd>`);
            rows.push(`<mtr>${curRow.join("")}</mtr>`);
            curRow = []; curCell = [];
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
        if (t.type === "num") { next(); return `<mn>${esc(t.val)}</mn>`; }
        if (t.type === "ident") { next(); return `<mi>${esc(t.val)}</mi>`; }
        if (t.type === "op") { next(); return `<mo>${esc(t.val)}</mo>`; }
        if (t.type === "rowsep") { next(); return `<mspace linebreak="newline" />`; }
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
          if (c === "text" || c === "textrm" || c === "mbox") return `<mtext>${esc(readRawBracedText())}</mtext>`;
          if (c === "mathrm" || c === "operatorname") return `<mi mathvariant="normal">${esc(readRawBracedText())}</mi>`;
          if (c === "mathbf" || c === "boldsymbol" || c === "bm") return `<mi mathvariant="bold">${esc(readRawBracedText())}</mi>`;
          if (c === "mathbb") {
            const raw = readRawBracedText();
            return `<mi mathvariant="normal">${esc(raw.split("").map((ch) => TEX_BB[ch] || ch).join(""))}</mi>`;
          }
          if (TEX_ACCENTS[c]) {
            const base = parseAtom() || "<mrow></mrow>";
            return `<mover accent="true">${base}<mo>${esc(TEX_ACCENTS[c])}</mo></mover>`;
          }
          if (c === "left") {
            const openD = parseDelimToken();
            const inner = parseSeq(["right"]);
            let closeD = "";
            if (peek() && peek().type === "cmd" && peek().val === "right") { next(); closeD = parseDelimToken(); }
            return `<mrow>${openD ? `<mo stretchy="true">${esc(openD)}</mo>` : ""}${inner}${closeD ? `<mo stretchy="true">${esc(closeD)}</mo>` : ""}</mrow>`;
          }
          if (c === "begin") return parseEnv(readRawBracedText());
          if (TEX_BIG_OPS[c]) return `<mo largeop="true" movablelimits="true">${TEX_BIG_OPS[c]}</mo>`;
          if (TEX_FUNCS.has(c)) return `<mi mathvariant="normal">${esc(c)}</mi>`;
          if (TEX_GREEK[c]) {
            const isUpper = /^[A-Z]/.test(c);
            return `<mi${isUpper ? ' mathvariant="normal"' : ""}>${TEX_GREEK[c]}</mi>`;
          }
          if (Object.prototype.hasOwnProperty.call(TEX_SYMBOLS, c)) {
            const sym = TEX_SYMBOLS[c];
            return sym ? `<mo>${esc(sym)}</mo>` : "";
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
        if (sub && sup) return isUnderOver ? `<munderover>${base}${sub}${sup}</munderover>` : `<msubsup>${base}${sub}${sup}</msubsup>`;
        if (sub) return isUnderOver ? `<munder>${base}${sub}</munder>` : `<msub>${base}${sub}</msub>`;
        if (sup) return isUnderOver ? `<mover>${base}${sup}</mover>` : `<msup>${base}${sup}</msup>`;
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

  /* ==================== 2. STRICT HTML5 ALLOWLIST SANITIZER ==================== */
  const BLOCK_BREAK_TAGS = new Set(["P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "BLOCKQUOTE", "PRE", "TR"]);
  const DROP_CONTENT_TAGS = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "SVG", "NOSCRIPT", "TEMPLATE"]);

  function sanitizeInlineHtml(dirtyHtml) {
    const raw = String(dirtyHtml || "");
    if (!raw.trim()) return "";
    const doc = new DOMParser().parseFromString(`<div>${raw}</div>`, "text/html");
    const root = doc.body.firstElementChild;
    if (!root) return "";

    function walk(node) {
      if (node.nodeType === 3) return esc(node.nodeValue || "");
      if (node.nodeType !== 1) return "";
      const tag = node.tagName.toUpperCase();
      if (DROP_CONTENT_TAGS.has(tag)) return "";
      if (tag === "BR") return "<br />";

      if (tag === "SPAN" && node.dataset && node.dataset.tex) {
        const tex = String(node.dataset.tex || "").trim();
        if (!tex) return "";
        return `<span class="sh-math-inline" contenteditable="false" data-tex="${esc(tex)}">${texToMathML(tex, false)}</span>`;
      }
      if (tag === "MATH") return "";

      const children = Array.from(node.childNodes).map(walk).join("");
      if (tag === "STRONG" || tag === "B") return children ? `<strong>${children}</strong>` : "";
      if (tag === "EM" || tag === "I") return children ? `<em>${children}</em>` : "";
      if (tag === "U") return children ? `<u>${children}</u>` : "";
      if (tag === "S" || tag === "DEL" || tag === "STRIKE") return children ? `<s>${children}</s>` : "";
      if (tag === "CODE") return children ? `<code>${children}</code>` : "";
      if (tag === "SUP") {
        const refNum = node.dataset?.shJumpCite;
        if (refNum && /^\d+$/.test(refNum)) {
          return `<sup class="sh-cite-ref" contenteditable="false" data-sh-jump-cite="${refNum}">[${refNum}]</sup>`;
        }
        return children ? `<sup>${children}</sup>` : "";
      }
      if (tag === "SUB") return children ? `<sub>${children}</sub>` : "";
      if (tag === "A") {
        const href = (node.getAttribute("href") || "").trim();
        if (/^(https?:\/\/|mailto:|#)/i.test(href)) {
          return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${children || esc(href)}</a>`;
        }
        return children;
      }
      if (BLOCK_BREAK_TAGS.has(tag)) {
        const trimmed = children.trim();
        return trimmed ? `${trimmed}<br />` : "";
      }
      return children;
    }

    let out = Array.from(root.childNodes).map(walk).join("");
    out = out.replace(/(?:<br\s*\/?>\s*)+$/i, "").replace(/^(?:<br\s*\/?>\s*)+/i, "");
    return out;
  }

  function htmlToPlainText(html) {
    if (!html) return "";
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
    return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
  }

  function htmlToMarkdown(html) {
    if (!html) return "";
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
    const root = doc.body.firstElementChild;
    if (!root) return "";
    function walk(node) {
      if (node.nodeType === 3) return node.nodeValue || "";
      if (node.nodeType !== 1) return "";
      const tag = node.tagName.toUpperCase();
      if (tag === "BR") return "\n";
      if (tag === "SPAN" && node.dataset && node.dataset.tex) return `$${node.dataset.tex}$`;
      const inner = Array.from(node.childNodes).map(walk).join("");
      if (tag === "STRONG" || tag === "B") return `**${inner}**`;
      if (tag === "EM" || tag === "I") return `*${inner}*`;
      if (tag === "S" || tag === "DEL") return `~~${inner}~~`;
      if (tag === "CODE") return `\`${inner}\``;
      if (tag === "A") {
        const href = node.getAttribute("href") || "";
        return href ? `[${inner}](${href})` : inner;
      }
      return inner;
    }
    return Array.from(root.childNodes).map(walk).join("").trim();
  }

  function legacyMarkdownToCleanHtml(md) {
    let s = String(md || "").trim();
    if (!s) return "";
    const mathTokens = [];
    s = s.replace(/(?<!\\)\$([^$\n]+?)\$/g, (_, tex) => {
      const idx = mathTokens.length;
      mathTokens.push(`<span class="sh-math-inline" contenteditable="false" data-tex="${esc(tex.trim())}">${texToMathML(tex.trim(), false)}</span>`);
      return `\u0000M${idx}\u0000`;
    });
    s = esc(s);
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,;:!?])/g, "$1<em>$2</em>");
    s = s.replace(/`([^`\n]+)`/g, "<code>$1</code>");
    s = s.replace(/\n/g, "<br />");
    s = s.replace(/\u0000M(\d+)\u0000/g, (_, i) => mathTokens[Number(i)] || "");
    return sanitizeInlineHtml(s);
  }

  /* ==================== 3. RECURSIVE BSP TREE HELPERS & DOCUMENT PERSISTENCE ==================== */
  function defaultRowWidths(colCount) {
    const n = Math.max(2, Math.min(12, Number(colCount || 2)));
    if (n === 2) return [6, 6];
    if (n === 3) return [4, 4, 4];
    if (n === 4) return [3, 3, 3, 3];
    return Array.from({ length: n }, () => 4);
  }

  function normalizeRowWidths(rawWidths, colCount, legacyRatio) {
    const n = Math.max(2, Math.min(12, Number(colCount || 2)));
    if (n > 4) {
      if (Array.isArray(rawWidths) && rawWidths.length === n) {
        return rawWidths.map((v) => Math.max(2, Math.min(16, Math.round(Number(v) || 4))));
      }
      return defaultRowWidths(n);
    }
    if (Array.isArray(rawWidths) && rawWidths.length === n) {
      const w = rawWidths.map((v) => Math.max(2, Math.min(10, Math.round(Number(v) || 0))));
      let sum = w.reduce((a, b) => a + b, 0);
      while (sum > 12) {
        let maxIdx = 0;
        for (let i = 1; i < w.length; i++) if (w[i] > w[maxIdx]) maxIdx = i;
        if (w[maxIdx] <= 2) break;
        w[maxIdx] -= 1;
        sum -= 1;
      }
      while (sum < 12) {
        let minIdx = 0;
        for (let i = 1; i < w.length; i++) if (w[i] < w[minIdx]) minIdx = i;
        w[minIdx] += 1;
        sum += 1;
      }
      return w;
    }
    if (n === 2 && Number.isFinite(Number(legacyRatio)) && Number(legacyRatio) > 0 && Number(legacyRatio) < 1) {
      const w0 = Math.max(2, Math.min(10, Math.round(Number(legacyRatio) * 12)));
      return [w0, 12 - w0];
    }
    return defaultRowWidths(n);
  }

  function defaultStackHeights(itemCount) {
    return defaultRowWidths(itemCount);
  }

  function normalizeStackHeights(rawHeights, itemCount) {
    return normalizeRowWidths(rawHeights, itemCount, null);
  }

  function gcd(a, b) {
    let x = Math.abs(a), y = Math.abs(b);
    while (y) { const t = y; y = x % y; x = t; }
    return x || 1;
  }

  function formatRowRatioLabel(widths) {
    const arr = Array.isArray(widths) && widths.length ? widths : [6, 6];
    const g = arr.reduce((acc, v) => gcd(acc, v), arr[0]);
    return arr.map((v) => Math.round(v / g)).join(":");
  }

  function formatPairFraction(wA, wB, sep = " | ") {
    const sum = (Number(wA) || 0) + (Number(wB) || 0);
    const labelOf = (w) => {
      if (sum === 12) {
        if (w === 3) return "1/4";
        if (w === 4) return "1/3";
        if (w === 6) return "1/2";
        if (w === 8) return "2/3";
        if (w === 9) return "3/4";
        return `${w}/12`;
      }
      const g = gcd(w, sum || 1);
      return `${Math.round(w / g)}/${Math.round((sum || 1) / g)}`;
    };
    return `${labelOf(wA)}${sep}${labelOf(wB)}`;
  }

  function buildWriteRowTemplate(widths) {
    const parts = [];
    for (let i = 0; i < widths.length; i++) {
      if (i > 0) parts.push("14px");
      parts.push(`minmax(0,${widths[i]}fr)`);
    }
    return parts.join(" ");
  }

  function buildViewRowTemplate(widths) {
    return widths.map((w) => `minmax(0,${w}fr)`).join(" ");
  }

  function buildWriteStackTemplate(heights) {
    const parts = [];
    for (let i = 0; i < heights.length; i++) {
      if (i > 0) parts.push("14px");
      parts.push(`minmax(min-content,${heights[i]}fr)`);
    }
    return parts.join(" ");
  }

  function buildViewStackTemplate(heights) {
    return heights.map((h) => `minmax(min-content,${h}fr)`).join(" ");
  }

  function makeBlockByType(kind) {
    if (kind === "heading") return { id: uid("blk"), type: "heading", level: 2, html: "" };
    if (kind === "list") return { id: uid("blk"), type: "list", ordered: false, items: [""] };
    if (kind === "callout") return { id: uid("blk"), type: "callout", html: "" };
    if (kind === "table") {
      return {
        id: uid("blk"),
        type: "table",
        headers: [T("Merkmal", "Item"), T("Option A", "Option A"), T("Option B", "Option B")],
        rows: [["", "", ""], ["", "", ""]],
      };
    }
    if (kind === "math") return { id: uid("blk"), type: "math", tex: "", caption: "" };
    if (kind === "image") return { id: uid("blk"), type: "image", url: "", caption: "", frame: "auto", focalX: 50, focalY: 50, zoom: 1, pins: [] };
    if (kind === "divider") return { id: uid("blk"), type: "divider" };
    if (kind === "row") return { id: uid("row"), type: "row", ratio: 0.5, widths: [6, 6], cols: [makeBlockByType("text"), makeBlockByType("text")] };
    if (kind === "colstack") return { id: uid("stk"), type: "colstack", heights: [6, 6], items: [makeBlockByType("text"), makeBlockByType("text")] };
    return { id: uid("blk"), type: "text", html: "" };
  }

  function normalizeSheetTemplate(raw) {
    return ["editorial", "tufte", "zine"].includes(raw) ? raw : "editorial";
  }

  function normalizeTuftePlace(raw) {
    return ["margin", "wide", "main"].includes(raw) ? raw : "";
  }

  function resolveTuftePlace(b) {
    if (!b) return "main";
    const explicit = normalizeTuftePlace(b.tuftePlace);
    if (explicit) return explicit;
    if (b.type === "callout") return "margin";
    if (b.type === "row") return "wide";
    return "main";
  }

  function normalizeImagePins(rawPins) {
    if (!Array.isArray(rawPins)) return [];
    return rawPins
      .filter((p) => p && typeof p === "object")
      .slice(0, 16)
      .map((p) => ({
        id: String(p.id || uid("pin")),
        x: Math.max(2, Math.min(98, Number.isFinite(Number(p.x)) ? Number(p.x) : 50)),
        y: Math.max(2, Math.min(98, Number.isFinite(Number(p.y)) ? Number(p.y) : 50)),
        label: String(p.label || "").slice(0, 180),
      }));
  }

  function normalizeBlock(raw, depth = 0) {
    if (!raw || typeof raw !== "object") return makeBlockByType("text");
    const id = raw.id || uid("blk");
    const tuftePlace = normalizeTuftePlace(raw.tuftePlace);
    const withPlace = (obj) => (tuftePlace ? { ...obj, tuftePlace } : obj);
    if (raw.type === "row" && depth < 8) {
      const rawCols = Array.isArray(raw.cols) && raw.cols.length >= 1
        ? raw.cols.slice(0, 12).map((c) => normalizeBlock(c, depth + 1))
        : [makeBlockByType("text"), makeBlockByType("text")];
      if (rawCols.length === 1) return rawCols[0];
      const widths = normalizeRowWidths(raw.widths, rawCols.length, raw.ratio);
      const ratio = rawCols.length === 2 ? Math.round((widths[0] / (widths[0] + widths[1])) * 100) / 100 : 0.5;
      return withPlace({ id, type: "row", ratio, widths, cols: rawCols });
    }
    if (raw.type === "colstack" && depth < 8) {
      const rawItems = Array.isArray(raw.items) && raw.items.length >= 1
        ? raw.items.slice(0, 12).map((it) => normalizeBlock(it, depth + 1))
        : [makeBlockByType("text"), makeBlockByType("text")];
      if (rawItems.length === 1) return rawItems[0];
      const heights = normalizeStackHeights(raw.heights, rawItems.length);
      return withPlace({ id, type: "colstack", heights, items: rawItems });
    }
    if (raw.type === "markdown") return withPlace({ id, type: "text", html: legacyMarkdownToCleanHtml(raw.text || "") });
    if (raw.type === "heading") {
      return withPlace({
        id, type: "heading",
        level: Math.max(1, Math.min(3, Number(raw.level || 2))),
        html: sanitizeInlineHtml(raw.html != null ? raw.html : esc(raw.text || "")),
      });
    }
    if (raw.type === "list") {
      const items = Array.isArray(raw.items) && raw.items.length ? raw.items.map(sanitizeInlineHtml) : [""];
      return withPlace({ id, type: "list", ordered: !!raw.ordered, items });
    }
    if (raw.type === "callout") return withPlace({ id, type: "callout", html: sanitizeInlineHtml(raw.html || "") });
    if (raw.type === "table") {
      const rawHeaders = Array.isArray(raw.headers) && raw.headers.length ? raw.headers.slice(0, 8) : ["", ""];
      const colCount = Math.max(1, Math.min(8, rawHeaders.length));
      const headers = Array.from({ length: colCount }, (_, i) => String(rawHeaders[i] ?? "").slice(0, 120));
      const rawRows = Array.isArray(raw.rows) && raw.rows.length ? raw.rows.slice(0, 40) : [Array(colCount).fill("")];
      const rows = rawRows.map((r) => {
        const arr = Array.isArray(r) ? r : [];
        return Array.from({ length: colCount }, (_, i) => String(arr[i] ?? "").slice(0, 240));
      });
      return withPlace({ id, type: "table", headers, rows });
    }
    if (raw.type === "quote") {
      const imageUrl = String(raw.imageUrl || "");
      const audioUrl = String(raw.audioUrl || "");
      const audioLabel = String(raw.audioLabel || "");
      const durationSec = Number(raw.durationSec || 0) || 0;
      const hasImg = !!imageUrl;
      const hasAud = !!(audioUrl || audioLabel);
      return withPlace({
        id, type: "quote",
        cardId: raw.cardId || "", cid: raw.cid || "", author: raw.author || "",
        cluster: raw.cluster || "", title: raw.title || "", url: raw.url || "",
        excerpt: raw.excerpt || "",
        contextText: String(raw.contextText || ""),
        accessedAt: String(raw.accessedAt || ""),
        doi: String(raw.doi || ""),
        origTitle: raw.origTitle,
        origExcerpt: raw.origExcerpt,
        origImageUrl: raw.origImageUrl,
        imageUrl,
        audioUrl,
        blobCid: raw.blobCid || null,
        archiveIdentifier: raw.archiveIdentifier || null,
        audioEmbedUrl: raw.audioEmbedUrl || null,
        audioProvider: raw.audioProvider || null,
        adapterId: raw.adapterId || null,
        trackId: raw.trackId || null,
        sourceUrl: String(raw.sourceUrl || ""),
        audioLabel,
        durationSec,
        synthPreset: raw.synthPreset || "tape",
        showImage: raw.showImage !== undefined ? !!raw.showImage : hasImg,
        showTitle: raw.showTitle !== undefined ? !!raw.showTitle : !!(raw.title || ""),
        showText: raw.showText !== undefined ? !!raw.showText : true,
        showAudio: raw.showAudio !== undefined ? !!raw.showAudio : hasAud,
        expandedTrack: !!raw.expandedTrack,
        noteHtml: sanitizeInlineHtml(raw.noteHtml != null ? raw.noteHtml : esc(raw.note || "")),
      });
    }
    if (raw.type === "math") return withPlace({ id, type: "math", tex: String(raw.tex || ""), caption: String(raw.caption || "") });
    if (raw.type === "image") {
      const frame = ["auto", "16:9", "4:3", "1:1", "3:4"].includes(raw.frame) ? raw.frame : "auto";
      const focalX = Math.max(0, Math.min(100, Number.isFinite(Number(raw.focalX)) ? Number(raw.focalX) : 50));
      const focalY = Math.max(0, Math.min(100, Number.isFinite(Number(raw.focalY)) ? Number(raw.focalY) : 50));
      const zoom = Math.max(1, Math.min(2.4, Number.isFinite(Number(raw.zoom)) ? Number(raw.zoom) : 1));
      return withPlace({
        id,
        type: "image",
        url: String(raw.url || ""),
        caption: String(raw.caption || ""),
        overlayText: String(raw.overlayText || ""),
        overlayPos: ["top", "center", "bottom"].includes(raw.overlayPos) ? raw.overlayPos : "bottom",
        frame,
        focalX,
        focalY,
        zoom,
        pins: normalizeImagePins(raw.pins),
      });
    }
    if (raw.type === "divider") return withPlace({ id, type: "divider" });
    return withPlace({ id, type: "text", html: sanitizeInlineHtml(raw.html != null ? raw.html : esc(raw.text || "")) });
  }

  // Recursive BSP walkers & auto-healing invariants (supports arbitrarily nested row + colstack trees!)
  function walkLeafBlocks(nodes, fn, parent = null, idxInParent = -1) {
    for (let i = 0; i < (nodes || []).length; i++) {
      const b = nodes[i];
      if (!b) continue;
      if (b.type === "row" && Array.isArray(b.cols)) {
        for (let ci = 0; ci < b.cols.length; ci++) {
          const child = b.cols[ci];
          if (child && (child.type === "row" || child.type === "colstack")) walkLeafBlocks([child], fn, b, ci);
          else if (child) fn(child, b, ci);
        }
      } else if (b.type === "colstack" && Array.isArray(b.items)) {
        for (let si = 0; si < b.items.length; si++) {
          const child = b.items[si];
          if (child && (child.type === "row" || child.type === "colstack")) walkLeafBlocks([child], fn, b, si);
          else if (child) fn(child, b, si);
        }
      } else {
        fn(b, parent, parent ? idxInParent : -1);
      }
    }
  }

  function findBlockLoc(doc, bid) {
    if (!bid || !doc) return null;
    function searchList(list, parent, parentType, topIdx) {
      for (let i = 0; i < (list || []).length; i++) {
        const b = list[i];
        if (!b) continue;
        const tIdx = parentType === "root" ? i : topIdx;
        if (b.id === bid) {
          return {
            block: b,
            parent,
            parentType,
            list,
            idx: i,
            colIdx: parentType === "row" ? i : -1,
            rowIdx: tIdx,
          };
        }
        if (b.type === "row" && Array.isArray(b.cols)) {
          const hit = searchList(b.cols, b, "row", tIdx);
          if (hit) return hit;
        } else if (b.type === "colstack" && Array.isArray(b.items)) {
          const hit = searchList(b.items, b, "colstack", tIdx);
          if (hit) return hit;
        }
      }
      return null;
    }
    return searchList(doc.blocks || [], null, "root", -1);
  }

  function isDescendantOf(container, targetId) {
    if (!container || !targetId) return false;
    if (container.id === targetId) return true;
    if (container.type === "row" && Array.isArray(container.cols)) {
      return container.cols.some((c) => isDescendantOf(c, targetId));
    }
    if (container.type === "colstack" && Array.isArray(container.items)) {
      return container.items.some((it) => isDescendantOf(it, targetId));
    }
    return false;
  }

  function healNode(node) {
    if (!node) return null;
    if (node.type === "row") {
      const nextCols = [];
      const nextWidths = [];
      const oldW = Array.isArray(node.widths) ? node.widths : [];
      (node.cols || []).forEach((c, idx) => {
        const hc = healNode(c);
        if (!hc) return;
        nextCols.push(hc);
        nextWidths.push(oldW[idx] || 4);
      });
      if (!nextCols.length) return null;
      if (nextCols.length === 1) return nextCols[0];
      node.cols = nextCols;
      node.widths = normalizeRowWidths(nextWidths.length === nextCols.length ? nextWidths : null, nextCols.length, node.ratio);
      node.ratio = nextCols.length === 2 ? Math.round((node.widths[0] / (node.widths[0] + node.widths[1])) * 100) / 100 : 0.5;
      return node;
    }
    if (node.type === "colstack") {
      const nextItems = [];
      const nextHeights = [];
      const oldH = Array.isArray(node.heights) ? node.heights : [];
      (node.items || []).forEach((it, idx) => {
        const hi = healNode(it);
        if (!hi) return;
        if (hi.type === "colstack" && Array.isArray(hi.items)) {
          hi.items.forEach((sub, sIdx) => {
            nextItems.push(sub);
            nextHeights.push((hi.heights && hi.heights[sIdx]) || 4);
          });
        } else {
          nextItems.push(hi);
          nextHeights.push(oldH[idx] || 4);
        }
      });
      if (!nextItems.length) return null;
      if (nextItems.length === 1) return nextItems[0];
      node.items = nextItems;
      node.heights = normalizeStackHeights(nextHeights.length === nextItems.length ? nextHeights : null, nextItems.length);
      return node;
    }
    return node;
  }

  function healTree(doc) {
    const out = [];
    for (const b of doc.blocks || []) {
      const hb = healNode(b);
      if (!hb) continue;
      if (hb.type === "colstack" && Array.isArray(hb.items)) {
        out.push(...hb.items);
      } else {
        out.push(hb);
      }
    }
    if (!out.length) out.push(makeBlockByType("text"));
    doc.blocks = out;
  }

  function nodeHorizontalCols(node) {
    if (!node) return 1;
    if (node.type === "row" && Array.isArray(node.cols)) {
      return node.cols.reduce((sum, c) => sum + nodeHorizontalCols(c), 0);
    }
    if (node.type === "colstack" && Array.isArray(node.items)) {
      return node.items.reduce((mx, it) => Math.max(mx, nodeHorizontalCols(it)), 1);
    }
    return 1;
  }

  function maxHorizontalCols(blocks) {
    let mx = 1;
    for (const b of blocks || []) mx = Math.max(mx, nodeHorizontalCols(b));
    return mx;
  }

  function isBlockEmpty(b) {
    if (!b) return true;
    if (b.type === "row") return (b.cols || []).every(isBlockEmpty);
    if (b.type === "colstack") return (b.items || []).every(isBlockEmpty);
    if (b.type === "text" || b.type === "heading" || b.type === "callout") return !htmlToPlainText(b.html);
    if (b.type === "list") return !(b.items || []).some((it) => !!htmlToPlainText(it));
    if (b.type === "table") {
      const hasH = (b.headers || []).some((h) => !!String(h || "").trim());
      const hasR = (b.rows || []).some((r) => Array.isArray(r) && r.some((c) => !!String(c || "").trim()));
      return !(hasH || hasR);
    }
    if (b.type === "math") return !(b.tex || "").trim();
    if (b.type === "image") return !(b.url || "").trim();
    return false;
  }

  function sheetAutoContrastInk(hex) {
    const m = /^#?([a-f0-9]{6})$/i.exec(String(hex || "").trim());
    if (!m) return "#1a1a1a";
    const n = parseInt(m[1], 16);
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return lum < 0.52 ? "#f2f1ec" : "#1a1a1a";
  }

  function sanitizeSheetBgImage(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    if (/^(https?:\/\/|data:image\/[a-z0-9.+-]+;base64,)/i.test(s) && s.length < 3_500_000) return s;
    return "";
  }

  function normalizeSheetStyle(st) {
    const raw = st && typeof st === "object" ? st : {};
    const font = ["modern", "editorial", "mono"].includes(raw.font) ? raw.font : "modern";
    const density = ["calm", "normal", "compact"].includes(raw.density) ? raw.density : "normal";
    const bg = /^#[a-f0-9]{6}$/i.test(String(raw.bg || "").trim()) ? String(raw.bg).trim() : "";
    const bgImage = sanitizeSheetBgImage(raw.bgImage);
    const rawDim = Number(raw.bgDim);
    const bgDim = Number.isFinite(rawDim) ? Math.max(0, Math.min(80, Math.round(rawDim))) : (bgImage ? 38 : 0);
    const accent = /^#[a-f0-9]{6}$/i.test(String(raw.accent || "").trim()) ? String(raw.accent).trim() : "";
    const explicitInk = /^#[a-f0-9]{6}$/i.test(String(raw.ink || "").trim()) ? String(raw.ink).trim() : "";
    const ink = explicitInk || (bgImage ? "#f5f4ef" : bg ? sheetAutoContrastInk(bg) : "");
    const tileView = raw.tileView === "cover" ? "cover" : "sheet";
    const tileAspect = ["1:1", "4:3", "3:4"].includes(raw.tileAspect) ? raw.tileAspect : "1:1";
    return { font, density, bg, bgImage, bgDim, accent, ink, tileView, tileAspect };
  }

  function isCircleActiveForSheet() {
    const S = window.FEED_SOCIAL;
    if (!S) return false;
    const prefs = S.getPrefs ? S.getPrefs() : null;
    // Allow sharing to Portfolio directly even before the 1st key is generated (postToRelay calls ensureIdentity automatically!)
    return !!(prefs && prefs.enabled);
  }

  function buildSheetPageStyleVars(docStyle) {
    const parts = [];
    const dimAlpha = (Math.max(0, Math.min(80, Number(docStyle.bgDim || 0))) / 100).toFixed(2);
    const effBg = docStyle.bgImage ? (docStyle.bg || "#151517") : docStyle.bg;
    const effInk = docStyle.ink || (effBg ? sheetAutoContrastInk(effBg) : "");
    if (docStyle.bgImage) {
      const safeUrl = docStyle.bgImage.replace(/"/g, "%22").replace(/\)/g, "%29");
      parts.push(`background-color:${effBg};`);
      parts.push(`background-image:linear-gradient(rgba(12,12,15,${dimAlpha}),rgba(12,12,15,${dimAlpha})),url("${safeUrl}");`);
      parts.push(`background-size:cover;background-position:center;`);
      parts.push(`--surface:${effBg};--bg:color-mix(in srgb,${effBg} 92%,${effInk || "#f5f4ef"});--surface-2:color-mix(in srgb,${effBg} 85%,${effInk || "#f5f4ef"});`);
    } else if (docStyle.bg) {
      parts.push(`background:${docStyle.bg};--surface:${docStyle.bg};--bg:color-mix(in srgb,${docStyle.bg} 94%,${effInk || "#ffffff"});--surface-2:color-mix(in srgb,${docStyle.bg} 88%,${effInk || "#ffffff"});`);
    }
    if (docStyle.ink) {
      parts.push(`color:${docStyle.ink};--text:${docStyle.ink};--text-2:color-mix(in srgb,${docStyle.ink} 78%,transparent);--muted:color-mix(in srgb,${docStyle.ink} 66%,transparent);--border:color-mix(in srgb,${docStyle.ink} 22%,transparent);--border-strong:color-mix(in srgb,${docStyle.ink} 38%,transparent);`);
    }
    if (docStyle.accent) {
      parts.push(`--sh-accent:${docStyle.accent};`);
    }
    return parts.join("");
  }

  function renderImageStageHtml(b, imgCls = "", opts = {}) {
    const pos = ["top", "center", "bottom"].includes(b.overlayPos) ? b.overlayPos : "bottom";
    const ovTxt = String(b.overlayText || "").trim();
    const frame = ["16:9", "4:3", "1:1", "3:4"].includes(b.frame) ? b.frame : "auto";
    const frameCls = frame !== "auto" ? ` is-framed is-frame-${frame.replace(":", "-")}` : "";
    const fx = Math.max(0, Math.min(100, Number.isFinite(Number(b.focalX)) ? Number(b.focalX) : 50));
    const fy = Math.max(0, Math.min(100, Number.isFinite(Number(b.focalY)) ? Number(b.focalY) : 50));
    const zoom = Math.max(1, Math.min(2.4, Number.isFinite(Number(b.zoom)) ? Number(b.zoom) : 1));
    const pins = normalizeImagePins(b.pins);
    const imgStyles = [];
    if (frame !== "auto" || fx !== 50 || fy !== 50) imgStyles.push(`object-position:${fx.toFixed(1)}% ${fy.toFixed(1)}%`);
    if (zoom > 1.01) imgStyles.push(`transform:scale(${zoom.toFixed(2)});transform-origin:${fx.toFixed(1)}% ${fy.toFixed(1)}%`);
    const styleAttr = imgStyles.length ? ` style="${imgStyles.join(";")}"` : "";
    const imgTag = `<img ${imgCls ? `class="${imgCls}" ` : ""}src="${esc(b.url)}" alt="${esc(b.caption || ovTxt || "")}"${styleAttr} />`;
    const editable = !!opts.editable;
    const mode = opts.mode || "";
    const modeCls = mode === "pin" ? " is-pin-mode" : mode === "focal" ? " is-focal-mode" : "";
    const pinsHtml = pins
      .map(
        (p, pi) =>
          `<button type="button" class="sh-img-pin${editable ? " is-editable" : ""}" data-sh-pin-id="${esc(p.id)}" data-sh-bid="${esc(b.id || "")}" data-sh-pin-idx="${pi}" style="left:${p.x.toFixed(2)}%;top:${p.y.toFixed(2)}%;" title="${esc(p.label || `Pin ${pi + 1}`)}">${pi + 1}</button>`
      )
      .join("");
    const focalReticle =
      editable && mode === "focal"
        ? `<span class="sh-img-focal-dot" style="left:${fx.toFixed(1)}%;top:${fy.toFixed(1)}%;" aria-hidden="true"></span>`
        : "";
    const ovHtml = editable
      ? `<div class="sh-img-overlay is-pos-${pos} ${ovTxt ? "" : "hidden"}" data-sh-img-ov="${esc(b.id || "")}">${esc(ovTxt)}</div>`
      : ovTxt
        ? `<div class="sh-img-overlay is-pos-${pos}">${esc(ovTxt)}</div>`
        : "";
    if (!editable && !ovTxt && frame === "auto" && zoom <= 1.01 && !pins.length) return imgTag;
    return `<div class="sh-img-stage${frameCls}${modeCls}"${editable && b.id ? ` data-sh-img-stage="${esc(b.id)}"` : ""}>${imgTag}${ovHtml}${focalReticle}${pinsHtml}</div>`;
  }

  function renderImagePinLegendHtml(b) {
    const pins = normalizeImagePins(b.pins);
    if (!pins.length) return "";
    return `<ol class="sh-img-pins-legend" data-sh-pins-legend="${esc(b.id || "")}">${pins
      .map(
        (p, pi) =>
          `<li class="sh-img-pin-item" data-sh-pin-leg="${esc(p.id)}"><span class="sh-img-pin-badge mono">${pi + 1}</span><span>${esc(p.label || T("Anmerkung", "Annotation"))}</span></li>`
      )
      .join("")}</ol>`;
  }

  function renderTableViewHtml(b) {
    const headers = Array.isArray(b.headers) ? b.headers : [];
    const rows = Array.isArray(b.rows) ? b.rows : [];
    if (!headers.length && !rows.length) return "";
    const hasHead = headers.some((h) => !!String(h || "").trim());
    const thead = hasHead
      ? `<thead><tr>${headers.map((h) => `<th>${esc(h || "")}</th>`).join("")}</tr></thead>`
      : "";
    const nonEmptyRows = rows.filter((r) => Array.isArray(r) && r.some((c) => !!String(c || "").trim()));
    const tbody = nonEmptyRows.length
      ? `<tbody>${nonEmptyRows
          .map((r) => `<tr>${headers.map((_, ci) => `<td>${esc((r && r[ci]) || "")}</td>`).join("")}</tr>`)
          .join("")}</tbody>`
      : "";
    if (!thead && !tbody) return "";
    return `<div class="sh-table-wrap"><table class="sh-table">${thead}${tbody}</table></div>`;
  }

  function getActiveFeedSpaceId() {
    try {
      const ctx = sheetState.bridge?.getContext?.();
      return String(ctx?.activeSpaceId || ctx?.spaces?.[0]?.id || "");
    } catch {
      return "";
    }
  }

  function docBelongsToSpace(d, spId) {
    if (!d) return false;
    if (!spId || spId === "all") return true;
    const dSp = String(d.spaceId || "").trim();
    if (dSp) return dSp === spId;
    const homeId = String(sheetState.bridge?.getContext?.()?.spaces?.[0]?.id || "");
    return !homeId || spId === homeId;
  }

  function makeCascadeSheetId(taskId) {
    const slug = String(taskId || "")
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 64);
    return `sheet_cascade_${slug || "task"}`;
  }

  function normalizeCascadeRef(raw) {
    if (!raw || typeof raw !== "object" || !raw.taskId) return null;
    const rawUrl = String(raw.cascadeUrl || "").trim();
    const safeUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl.replace(/\/+$/, "") : "";
    return {
      taskId: String(raw.taskId).trim().slice(0, 80),
      cascadeUrl: safeUrl,
      status: String(raw.status || "queued").trim(),
      effectiveState: String(raw.effectiveState || raw.status || "ready").trim(),
      depth: Math.max(0, Math.min(3, Number(raw.depth || 0))),
      effort: Math.max(1, Number(raw.effort || 2)),
      deadlineLabel: String(raw.deadlineLabel || "").trim(),
      laneName: String(raw.laneName || "").trim(),
      laneIcon: String(raw.laneIcon || "").trim(),
      repo: String(raw.repo || "").trim(),
      syncedAt: Number(raw.syncedAt || Date.now()),
    };
  }

  function createBlankSheet(title = "", folder = "", spaceId = "") {
    const spId = String(spaceId || getActiveFeedSpaceId() || "").trim();
    return {
      id: uid("sheet"),
      kind: "sheet",
      spaceId: spId,
      title,
      subtitle: "",
      folder: String(folder || "").trim().slice(0, 32),
      author: T("Du", "You"),
      tags: [],
      geo: null,
      template: "editorial",
      sheetStyle: { font: "modern", density: "normal", bg: "", bgImage: "", bgDim: 0, accent: "", ink: "", tileView: "sheet", tileAspect: "1:1" },
      boardMode: "auto", // "auto" (calm 740px Bogen -> organically widens per column) | "a4" (794px print reflow)
      replyTo: null, // { baseId, cid, author, title, passage }
      cascadeRef: null, // { taskId, cascadeUrl, status, effectiveState, depth, effort, deadlineLabel, laneName, laneIcon, repo, syncedAt }
      createdAt: Date.now(),
      updatedAt: Date.now(),
      publishedCardId: null,
      blocks: [makeBlockByType("text")],
    };
  }

  function loadStoredSheets() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      if (Array.isArray(arr) && arr.length) {
        return arr.map((d) => {
          const doc = {
            ...createBlankSheet("", "", String(d.spaceId || "")),
            ...d,
            kind: "sheet",
            spaceId: String(d.spaceId || "").trim(),
            folder: String(d.folder || "").trim().slice(0, 32),
            template: normalizeSheetTemplate(d.template),
            sheetStyle: normalizeSheetStyle(d.sheetStyle),
            boardMode: d.boardMode === "a4" ? "a4" : "auto",
            tags: Array.isArray(d.tags) ? d.tags : [],
            cascadeRef: normalizeCascadeRef(d.cascadeRef),
            geo: d.geo && window.FeedMapLens?.normalizeGeo ? window.FeedMapLens.normalizeGeo(d.geo) : d.geo || null,
            blocks: Array.isArray(d.blocks) && d.blocks.length ? d.blocks.map((b) => normalizeBlock(b, 0)) : [makeBlockByType("text")],
          };
          healTree(doc);
          return doc;
        });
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
    activeMathBlockId: null,
    taggingCardId: null, // inline quick tag add on DB rail card
    moveBlkId: null,     // open "→ Blatt" block move/copy popover
    openMenuBlkId: null, // v214: open compact "⋯" micro-popover for a block/pane/row
    openKindBlkId: null, // v214: open compact block-type picker for a block/pane
    addMoreOpen: false,  // v214: calm "+ Mehr" secondary block-type bar toggle
    showGrid: false,     // v214: persistent 12-column Swiss grid overlay toggle
    styleBarOpen: false, // v76: calm editorial Sheet Style bar (Font, Rhythm, Paper Tone, A4, Grid)
    moreMenuOpen: false, // v234: calm "···" secondary export/actions popover
    imgModeByBlock: {},  // v191: { [blockId]: "" | "pin" | "focal" }
    docsSearch: "",      // left-rail Sheets search filter
    docsFolderFilter: "all", // "all" | "__none__" | <folder name>
    docsSpaceScope: "active", // "active" (strict Space isolation) | "all"
    savedRange: null,
    fmtPromptMode: null,
    q: "",
    scope: "all", // "all" | "open" | "saved" | "pinned" | "own"
    mediaFilter: "all", // "all" | "image" | "text" | "audio"
    spaceId: "all",
    tagFilter: "",
    relayBarOpen: false,
    relayBurner: false,
    relayFriendGroup: "",
    relayMediaCustom: false,
    relayNameCustom: false,
    undoByDoc: {},
    redoByDoc: {},
    lastSnapByDoc: {},
    lastStructByDoc: {},
    lastUndoAtByDoc: {},
    _restoringHistory: false,
    bridge: null,
  };
  let dragPayload = null;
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
    ensureDocHistoryBaseline(doc);
    return doc;
  }

  function captureDocSnapshot(doc) {
    if (!doc) return "";
    return JSON.stringify({
      title: doc.title || "",
      subtitle: doc.subtitle || "",
      tags: Array.isArray(doc.tags) ? doc.tags : [],
      folder: doc.folder || "",
      template: normalizeSheetTemplate(doc.template),
      boardMode: doc.boardMode || "auto",
      sheetStyle: doc.sheetStyle || null,
      blocks: Array.isArray(doc.blocks) ? doc.blocks : [],
    });
  }

  function computeDocStructSig(doc) {
    if (!doc) return "";
    const parts = [normalizeSheetTemplate(doc.template), doc.boardMode || "auto", JSON.stringify(doc.sheetStyle || null), (doc.tags || []).join(","), doc.folder || ""];
    const walk = (nodes) => {
      for (const n of Array.isArray(nodes) ? nodes : []) {
        if (!n) continue;
        if (n.type === "row") {
          parts.push(`row:${n.id}:${(n.cols || []).length}`);
          walk(n.cols);
        } else if (n.type === "colstack") {
          parts.push(`stk:${n.id}:${(n.items || []).length}`);
          walk(n.items);
        } else {
          parts.push(`${n.type}:${n.id}:${n.level || ""}:${n.ordered ? 1 : 0}:${n.showAudio ? 1 : 0}${n.showImage ? 1 : 0}${n.showText === false ? 0 : 1}`);
        }
      }
    };
    walk(doc.blocks);
    return parts.join("|");
  }

  function ensureDocHistoryBaseline(doc) {
    if (!doc || !doc.id) return;
    if (!sheetState.lastSnapByDoc[doc.id]) {
      sheetState.lastSnapByDoc[doc.id] = captureDocSnapshot(doc);
      sheetState.lastStructByDoc[doc.id] = computeDocStructSig(doc);
    }
  }

  function syncSheetUndoButtons(doc) {
    if (!doc || !doc.id) return;
    const uBtn = document.getElementById("btn-sh-undo");
    const rBtn = document.getElementById("btn-sh-redo");
    if (uBtn) uBtn.disabled = !(sheetState.undoByDoc[doc.id] && sheetState.undoByDoc[doc.id].length > 0);
    if (rBtn) rBtn.disabled = !(sheetState.redoByDoc[doc.id] && sheetState.redoByDoc[doc.id].length > 0);
  }

  function recordDocHistoryOnTouch(doc) {
    if (sheetState._restoringHistory || !doc || !doc.id) return;
    const nextSnap = captureDocSnapshot(doc);
    const nextStruct = computeDocStructSig(doc);
    const prevSnap = sheetState.lastSnapByDoc[doc.id];
    if (!prevSnap) {
      sheetState.lastSnapByDoc[doc.id] = nextSnap;
      sheetState.lastStructByDoc[doc.id] = nextStruct;
      return;
    }
    if (prevSnap === nextSnap) return;
    const uStack = (sheetState.undoByDoc[doc.id] ||= []);
    const structChanged = sheetState.lastStructByDoc[doc.id] !== nextStruct;
    const now = Date.now();
    const lastAt = Number(sheetState.lastUndoAtByDoc[doc.id] || 0);
    if (structChanged || !uStack.length || now - lastAt > 1200) {
      uStack.push(prevSnap);
      if (uStack.length > 40) uStack.shift();
      sheetState.lastUndoAtByDoc[doc.id] = now;
    }
    sheetState.redoByDoc[doc.id] = [];
    sheetState.lastSnapByDoc[doc.id] = nextSnap;
    sheetState.lastStructByDoc[doc.id] = nextStruct;
    syncSheetUndoButtons(doc);
  }

  function applyDocSnapshot(doc, snapStr) {
    if (!doc || !snapStr) return false;
    let snap = null;
    try {
      snap = JSON.parse(snapStr);
    } catch {
      return false;
    }
    if (!snap || typeof snap !== "object") return false;
    doc.title = String(snap.title || "");
    doc.subtitle = String(snap.subtitle || "");
    doc.tags = Array.isArray(snap.tags) ? snap.tags.slice() : [];
    doc.folder = String(snap.folder || "");
    doc.template = normalizeSheetTemplate(snap.template);
    doc.boardMode = snap.boardMode || "auto";
    doc.sheetStyle = snap.sheetStyle ? JSON.parse(JSON.stringify(snap.sheetStyle)) : null;
    doc.blocks = Array.isArray(snap.blocks) && snap.blocks.length ? snap.blocks.map(normalizeBlock) : [makeBlockByType("text")];
    healTree(doc);
    sheetState._restoringHistory = true;
    try {
      sheetState.lastSnapByDoc[doc.id] = captureDocSnapshot(doc);
      sheetState.lastStructByDoc[doc.id] = computeDocStructSig(doc);
      sheetState.lastUndoAtByDoc[doc.id] = 0;
      touchDoc(doc);
    } finally {
      sheetState._restoringHistory = false;
    }
    renderSheet();
    return true;
  }

  function performSheetUndo() {
    const doc = activeDoc();
    if (!doc || !doc.id) return false;
    const uStack = sheetState.undoByDoc[doc.id] || [];
    if (!uStack.length) {
      toastMsg(T("Nichts zum Rückgängigmachen", "Nothing to undo"));
      return false;
    }
    const curSnap = captureDocSnapshot(doc);
    const prevSnap = uStack.pop();
    const rStack = (sheetState.redoByDoc[doc.id] ||= []);
    rStack.push(curSnap);
    if (rStack.length > 40) rStack.shift();
    applyDocSnapshot(doc, prevSnap);
    toastMsg(T("Blatt rückgängig", "Sheet undone"));
    return true;
  }

  function performSheetRedo() {
    const doc = activeDoc();
    if (!doc || !doc.id) return false;
    const rStack = sheetState.redoByDoc[doc.id] || [];
    if (!rStack.length) {
      toastMsg(T("Nichts zum Wiederherstellen", "Nothing to redo"));
      return false;
    }
    const curSnap = captureDocSnapshot(doc);
    const nextSnap = rStack.pop();
    const uStack = (sheetState.undoByDoc[doc.id] ||= []);
    uStack.push(curSnap);
    if (uStack.length > 40) uStack.shift();
    applyDocSnapshot(doc, nextSnap);
    toastMsg(T("Blatt wiederhergestellt", "Sheet redone"));
    return true;
  }

  let _idbVaultHydrated = false;
  let _lastQuotaWarnAt = 0;

  function persistSheets({ skipVaultPush = false, skipTabBroadcast = false } = {}) {
    let lsOk = false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sheetState.docs));
      localStorage.setItem(ACTIVE_KEY, sheetState.activeId || "");
      lsOk = true;
    } catch {
      lsOk = false;
    }
    if (!skipTabBroadcast && window.FEED_ENGINE && typeof window.FEED_ENGINE.broadcastLocalTabEvent === "function") {
      window.FEED_ENGINE.broadcastLocalTabEvent({ type: "sheets-saved" });
    }
    if (window.FEED_ENGINE && typeof window.FEED_ENGINE.saveSheetVault === "function") {
      window.FEED_ENGINE.saveSheetVault(sheetState.docs, sheetState.activeId).catch(() => {
        if (!lsOk && Date.now() - _lastQuotaWarnAt > 15000) {
          _lastQuotaWarnAt = Date.now();
          sheetState.bridge?.toast?.(
            T("Speicher voll — bitte Blatt als Markdown/Backup sichern.", "Storage full — please export your sheet as Markdown/Backup.")
          );
        }
      });
    } else if (!lsOk && Date.now() - _lastQuotaWarnAt > 15000) {
      _lastQuotaWarnAt = Date.now();
      sheetState.bridge?.toast?.(
        T("Browser-Speicher voll — bitte Blatt als Markdown/Backup sichern.", "Browser storage full — please export your sheet as Markdown/Backup.")
      );
    }
    if (!skipVaultPush) {
      sheetState.bridge?.onSheetsChanged?.();
    }
  }

  async function hydrateSheetsFromVault() {
    if (_idbVaultHydrated || !window.FEED_ENGINE?.loadSheetVault) return;
    _idbVaultHydrated = true;
    try {
      const vault = await window.FEED_ENGINE.loadSheetVault();
      if (!vault || !Array.isArray(vault.docs) || !vault.docs.length) {
        // Seed IndexedDB vault from existing localStorage docs so crash-safe storage is active immediately
        if (sheetState.docs.length) {
          window.FEED_ENGINE.saveSheetVault(sheetState.docs, sheetState.activeId).catch(() => {});
        }
        return;
      }
      const curMax = Math.max(0, ...sheetState.docs.map((d) => Number(d.updatedAt || 0)));
      const idbMax = Math.max(0, ...vault.docs.map((d) => Number(d.updatedAt || 0)));
      const curLooksBlank =
        sheetState.docs.length === 1 &&
        !(sheetState.docs[0].title || "").trim() &&
        sheetState.docs[0].blocks.length === 1 &&
        isBlockEmpty(sheetState.docs[0].blocks[0]);
      if (idbMax > curMax || curLooksBlank || vault.docs.length > sheetState.docs.length) {
        sheetState.docs = vault.docs.map((d) => ({
          ...createBlankSheet(),
          ...d,
          kind: "sheet",
          blocks: Array.isArray(d.blocks) && d.blocks.length ? d.blocks.map(normalizeBlock) : [makeBlockByType("text")],
        }));
        if (vault.activeId && sheetState.docs.some((d) => d.id === vault.activeId)) {
          sheetState.activeId = vault.activeId;
        } else {
          sheetState.activeId = sheetState.docs[0].id;
        }
        if (document.body.dataset.appMode === "sheet") renderSheet();
      }
    } catch {}
  }

  let _autoSyncTimer = null;
  function scheduleLinkedFeedSync(doc) {
    if (!doc || !doc.publishedCardId) return;
    if (_autoSyncTimer) clearTimeout(_autoSyncTimer);
    _autoSyncTimer = setTimeout(() => {
      _autoSyncTimer = null;
      if (doc && doc.publishedCardId) publishSheetToFeed(doc, { silent: true, stayInSheet: true });
    }, 550);
  }

  const _relaySyncTimers = new Map();
  const _relaySyncInFlight = new Set();
  const _relaySyncQueued = new Set();

  async function syncPublishedSheetToRelay(doc, { silent = true } = {}) {
    if (!doc || !doc.portfolioPub || !doc.portfolioPub.postId || !window.FEED_SOCIAL) return;
    const S = window.FEED_SOCIAL;
    if (!S.getPrefs().enabled || !window.crypto?.subtle) return;
    const myId = typeof S.getIdentitySync === "function" ? S.getIdentitySync() : null;
    if (!myId || (doc.portfolioPub.pubId && myId.pubId !== doc.portfolioPub.pubId)) return;
    if (_relaySyncInFlight.has(doc.id)) {
      _relaySyncQueued.add(doc.id);
      return;
    }
    _relaySyncInFlight.add(doc.id);
    const prevPostId = String(doc.portfolioPub.postId || "");
    const rawCVis = doc.portfolioPub.contentVis || "all";
    const cVis = rawCVis === "all" ? "all" : "mutual";
    const mVis = doc.portfolioPub.mediaVis === "none" ? "none" : cVis === "mutual" ? "mutual" : (doc.portfolioPub.mediaVis === "mutual" ? "mutual" : "all");
    const nVis = cVis === "mutual" ? "mutual" : (doc.portfolioPub.nameVis === "none" ? "none" : doc.portfolioPub.nameVis === "mutual" ? "mutual" : "all");
    const gVis = doc.portfolioPub.geoVis || (cVis === "all" && doc.geo ? "all" : "mutual");
    const fGrp = cVis === "mutual" ? String(doc.portfolioPub.friendGroup || "").trim() : "";
    try {
      let targetUrl = "";
      if (doc.replyTo?.baseId) {
        const origCard = sheetState.bridge?.getContext()?.cards?.find((c) => c.id === doc.replyTo.baseId);
        targetUrl = origCard ? S.canonicalTargetForCard(origCard) : `card:${doc.replyTo.baseId}`;
      }
      const title = (doc.title || "").trim() || (doc.replyTo ? `${T("Antwort auf", "Reply to")} ${doc.replyTo.author}` : T("Öffentliches Blatt", "Public Sheet"));
      const bodyHtml = renderSheetBodyHtml(doc, false);
      const bodyText = buildSheetMarkdown(doc).slice(0, 7500);
      const autoTags = deriveQuietSheetTags(doc);
      const posted = await S.postToRelay({
        kind: "sheet",
        targetUrl,
        title,
        bodyText,
        bodyHtml,
        tags: autoTags.slice(0, 8),
        burner: false,
        nameVisibility: nVis,
        contentVisibility: cVis,
        mediaVisibility: mVis,
        geo: gVis === "off" ? null : doc.geo || null,
        geoVisibility: gVis,
        friendGroup: fGrp,
      });
      if (posted && posted.id) {
        if (prevPostId && prevPostId !== posted.id && typeof S.deleteFromRelay === "function") {
          await S.deleteFromRelay(prevPostId).catch(() => {});
        }
        doc.portfolioPub = {
          postId: posted.id,
          pubId: posted.pubId || myId.pubId,
          contentVis: cVis,
          mediaVis: mVis,
          nameVis: nVis,
          geoVis: gVis,
          friendGroup: fGrp,
          e2ee: !!posted.e2ee,
          publishedAt: Math.max(Date.now(), Number(doc.updatedAt || 0)),
        };
        persistSheets();
        sheetState.bridge?.refreshUserSpace?.(posted.pubId || myId.pubId, {
          sheetDocId: doc.id,
          postId: posted.id,
          prevPostId: prevPostId && prevPostId !== posted.id ? prevPostId : "",
          contentVis: cVis,
          friendGroup: fGrp,
        });
        if (!silent) {
          sheetState.bridge?.toast?.(T("Geteiltes Blatt live aktualisiert", "Shared sheet updated live"));
        }
      }
    } catch {
      // Keep previous published post untouched on transient network error
    } finally {
      _relaySyncInFlight.delete(doc.id);
      if (_relaySyncQueued.has(doc.id)) {
        _relaySyncQueued.delete(doc.id);
        const latest = sheetState.docs.find((d) => d && d.id === doc.id);
        if (latest) scheduleLinkedRelaySync(latest);
      }
    }
  }

  function scheduleLinkedRelaySync(doc) {
    if (!doc || !doc.portfolioPub || !doc.portfolioPub.postId) return;
    const prev = _relaySyncTimers.get(doc.id);
    if (prev) clearTimeout(prev);
    _relaySyncTimers.set(
      doc.id,
      setTimeout(() => {
        _relaySyncTimers.delete(doc.id);
        const latest = sheetState.docs.find((d) => d && d.id === doc.id);
        if (latest && latest.portfolioPub && latest.portfolioPub.postId) {
          syncPublishedSheetToRelay(latest, { silent: true });
        }
      }, 2200)
    );
  }

  async function reconcilePendingRelaySheets() {
    if (!window.FEED_SOCIAL || !window.crypto?.subtle) return;
    const S = window.FEED_SOCIAL;
    if (!S.getPrefs().enabled) return;
    const myId = typeof S.getIdentitySync === "function" ? S.getIdentitySync() : null;
    if (!myId || !myId.pubId) return;
    const stale = (sheetState.docs || []).filter(
      (d) =>
        d &&
        d.portfolioPub &&
        d.portfolioPub.postId &&
        (!d.portfolioPub.pubId || d.portfolioPub.pubId === myId.pubId) &&
        Number(d.updatedAt || 0) > Number(d.portfolioPub.publishedAt || 0) + 1500
    );
    for (const d of stale.slice(0, 3)) {
      await syncPublishedSheetToRelay(d, { silent: true }).catch(() => {});
    }
  }

  function touchDoc(doc, { skipFeedSync = false } = {}) {
    recordDocHistoryOnTouch(doc);
    doc.updatedAt = Date.now();
    persistSheets();
    if (!skipFeedSync && doc && doc.publishedCardId) {
      scheduleLinkedFeedSync(doc);
    }
    if (!skipFeedSync && doc && doc.portfolioPub && doc.portfolioPub.postId) {
      scheduleLinkedRelaySync(doc);
    }
    if (!skipFeedSync && doc && doc.liveId && doc.liveSecret) {
      scheduleLiveSheetPush(doc);
    }
  }

  function countWords(doc) {
    let words = 0;
    const add = (s) => {
      const m = String(s || "").trim().match(/\S+/g);
      if (m) words += m.length;
    };
    add(doc.title);
    add(doc.subtitle);
    walkLeafBlocks(doc.blocks, (b) => {
      if (b.type === "text" || b.type === "heading" || b.type === "callout") add(htmlToPlainText(b.html));
      else if (b.type === "list") (b.items || []).forEach((it) => add(htmlToPlainText(it)));
      else if (b.type === "table") {
        (b.headers || []).forEach(add);
        (b.rows || []).forEach((r) => (Array.isArray(r) ? r.forEach(add) : null));
      }
      else if (b.type === "quote") { add(b.excerpt); add(htmlToPlainText(b.noteHtml)); }
      else if (b.type === "image") { add(b.caption); normalizeImagePins(b.pins).forEach((p) => add(p.label)); }
      else if (b.type === "math") add(b.caption);
    });
    return words;
  }

  function collectCitations(doc) {
    const quotes = [];
    let num = 0;
    walkLeafBlocks(doc.blocks, (b) => {
      if (b.type === "quote") {
        num += 1;
        quotes.push({ num, block: b });
      }
    });
    return quotes;
  }

  function allCitedCardIdsAcrossSheets() {
    const used = new Set();
    for (const d of sheetState.docs || []) {
      if (d.replyTo?.baseId) used.add(d.replyTo.baseId);
      walkLeafBlocks(d.blocks, (b) => {
        if (b.type === "quote" && b.cardId) used.add(b.cardId);
      });
    }
    return used;
  }

  function collectOutline(doc) {
    const items = [];
    walkLeafBlocks(doc.blocks, (b) => {
      if (b.type === "heading") {
        const txt = htmlToPlainText(b.html);
        if (txt) items.push({ blockId: b.id, level: Number(b.level || 2), text: txt });
      }
    });
    return items;
  }

  /* ==================== 4. DATABASE QUERY OVER FEED CARDS ==================== */
  function getCardMediaInfo(card) {
    if (!card) return { imageUrl: "", hasImage: false, audioUrl: "", audioLabel: "", durationSec: 0, hasAudio: false, hasText: false, cleanTitle: "", cleanBody: "", originUrl: "", author: "" };
    if (sheetState.bridge?.getCardMedia) {
      return sheetState.bridge.getCardMedia(card);
    }
    let imageUrl = "";
    if (Array.isArray(card.mediaImages) && card.mediaImages[0]) imageUrl = card.mediaImages[0];
    if (!imageUrl && Array.isArray(card.blocks)) {
      const ib = card.blocks.find((b) => b && (b.type === "image" || b.type === "linked-photo") && b.imageUrl);
      if (ib) imageUrl = ib.imageUrl;
    }
    const ab = Array.isArray(card.blocks) ? card.blocks.find((b) => b && b.type === "audio") : null;
    return {
      imageUrl,
      hasImage: !!imageUrl,
      audioUrl: ab?.audioUrl || "",
      audioLabel: ab ? (ab.label || card.title || "Audio") : "",
      durationSec: ab ? Number(ab.durationSec || 30) : 0,
      hasAudio: !!ab,
      hasText: Boolean((card.body || "").trim() || (card.title || "").trim()),
      cleanTitle: card.title || "",
      cleanBody: card.body || "",
      originUrl: card.archiveUrl || card.externalUrl || card.url || "",
      author: card.author || card.cluster || "",
    };
  }

  function queryFeedCards() {
    const br = sheetState.bridge;
    if (!br) return { all: [], filtered: [], topTags: [], counts: { all: 0, open: 0, saved: 0, pinned: 0, own: 0 }, mediaCounts: { all: 0, image: 0, text: 0, audio: 0 }, mediaById: new Map() };
    const ctx = br.getContext();
    const allCards = (ctx.cards || []).filter((c) => c && !c.isClearing && !c.isToothGap);
    const savedMap = ctx.savedByBaseId || {};
    const savedSet = new Set(Object.keys(savedMap));
    const savedAtOf = (c) => {
      const rec = c && savedMap[c.id];
      return rec ? Number(rec.savedAt || (rec.feedExtract && rec.feedExtract.savedAt) || 0) : 0;
    };
    const selSpace = sheetState.spaceId !== "all"
      ? (ctx.spaces || []).find((s) => s.id === sheetState.spaceId) || null
      : null;

    const pinnedSet = new Set();
    if (selSpace) {
      for (const p of (ctx.pinsBySpace && ctx.pinsBySpace[selSpace.id]) || []) {
        if (p && p.baseId) pinnedSet.add(p.baseId);
      }
    } else {
      for (const arr of Object.values(ctx.pinsBySpace || {})) {
        for (const p of arr || []) if (p && p.baseId) pinnedSet.add(p.baseId);
      }
    }
    const citedAnywhere = allCitedCardIdsAcrossSheets();
    const isOpenReview = (c) => (savedSet.has(c.id) || pinnedSet.has(c.id)) && !citedAnywhere.has(c.id);

    const matchesSelectedSpace = (c) => {
      if (!selSpace) return true;
      const curated = new Set(selSpace.curatedCardIds || []);
      const inCurated = curated.has(c.id);
      const inPinnedForSpace = (ctx.pinsBySpace?.[selSpace.id] || []).some((p) => p.baseId === c.id);
      if (selSpace.collectionOnly) {
        return inCurated || inPinnedForSpace;
      }
      // Strict Space isolation: cards explicitly owned by or dug for another Space never leak via tag overlap!
      const dugList = Array.isArray(c.dugForSpaceIds) ? c.dugForSpaceIds : (c.dugForSpaceId ? [c.dugForSpaceId] : []);
      const savedRec = savedMap[c.id];
      const savedInThisSpace = !!(
        savedRec &&
        (savedRec.spaceId === selSpace.id || (!savedRec.spaceId && ctx.spaces?.[0]?.id === selSpace.id))
      );
      const ownedByThisSpace =
        (c.originSpaceId && c.originSpaceId === selSpace.id) ||
        (c.spaceId && c.spaceId === selSpace.id) ||
        savedInThisSpace ||
        dugList.includes(selSpace.id);
      const ownedByOtherSpace =
        !inCurated &&
        !inPinnedForSpace &&
        !savedInThisSpace &&
        ((c.originSpaceId && c.originSpaceId !== selSpace.id) ||
          (c.spaceId && c.spaceId !== selSpace.id) ||
          (dugList.length > 0 && !dugList.includes(selSpace.id)));
      if (ownedByOtherSpace) return false;
      if ((c.isUserLocal || c.isForgeDoc || c.sheetDocId) && !c.originSpaceId && !c.spaceId && !inCurated && !inPinnedForSpace) {
        const homeId = ctx.spaces?.[0]?.id;
        if (homeId && selSpace.id !== homeId) return false;
      }
      const spaceTagKeys = new Set();
      for (const g of selSpace.tagGroups || []) {
        for (const [k, v] of Object.entries(g.tags || {})) {
          if (Number(v) > 0) spaceTagKeys.add(k.toLowerCase());
        }
      }
      const cardTags = (c.tags || []).map((t) => String(t).toLowerCase());
      const matchesSpaceTags = cardTags.some((t) => spaceTagKeys.has(t));
      return inCurated || inPinnedForSpace || ownedByThisSpace || matchesSpaceTags;
    };

    const spaceCards = allCards.filter(matchesSelectedSpace);
    const counts = {
      all: spaceCards.length,
      open: spaceCards.filter(isOpenReview).length,
      saved: spaceCards.filter((c) => savedSet.has(c.id)).length,
      pinned: spaceCards.filter((c) => pinnedSet.has(c.id)).length,
      own: spaceCards.filter((c) => !!c.isUserLocal).length,
    };

    const qLower = sheetState.q.trim().toLowerCase();
    const matchesScopeAndQuery = (c) => {
      if (sheetState.scope === "open" && !isOpenReview(c)) return false;
      if (sheetState.scope === "saved" && !savedSet.has(c.id)) return false;
      if (sheetState.scope === "pinned" && !pinnedSet.has(c.id)) return false;
      if (sheetState.scope === "own" && !c.isUserLocal) return false;
      if (qLower) {
        const hay = `${c.title || ""} ${c.author || ""} ${c.cluster || ""} ${c.body || ""} ${(c.tags || []).join(" ")}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    };

    const preTag = spaceCards.filter(matchesScopeAndQuery);
    const mediaById = new Map();
    for (const c of preTag) mediaById.set(c.id, getCardMediaInfo(c));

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

    const afterTag = sheetState.tagFilter
      ? preTag.filter((c) => (c.tags || []).some((t) => String(t).toLowerCase().replace(/^#/, "") === sheetState.tagFilter))
      : preTag;

    const mediaCounts = {
      all: afterTag.length,
      image: afterTag.filter((c) => mediaById.get(c.id)?.hasImage).length,
      text: afterTag.filter((c) => mediaById.get(c.id)?.hasText).length,
      audio: afterTag.filter((c) => mediaById.get(c.id)?.hasAudio).length,
    };

    const filtered = afterTag.filter((c) => {
      const m = mediaById.get(c.id);
      if (sheetState.mediaFilter === "image") return !!m?.hasImage;
      if (sheetState.mediaFilter === "audio") return !!m?.hasAudio;
      if (sheetState.mediaFilter === "text") return !!m?.hasText;
      return true;
    });

    filtered.sort((a, b) => {
      if (sheetState.scope === "saved") {
        const ds = savedAtOf(b) - savedAtOf(a);
        if (ds !== 0) return ds;
        return String(a.title || "").localeCompare(String(b.title || ""));
      }
      const sa = (savedSet.has(a.id) ? 4 : 0) + (pinnedSet.has(a.id) ? 3 : 0) + (a.isUserLocal ? 2 : 0);
      const sb = (savedSet.has(b.id) ? 4 : 0) + (pinnedSet.has(b.id) ? 3 : 0) + (b.isUserLocal ? 2 : 0);
      if (sb !== sa) return sb - sa;
      const ds = savedAtOf(b) - savedAtOf(a);
      if (ds !== 0) return ds;
      return String(a.title || "").localeCompare(String(b.title || ""));
    });

    return { all: allCards, filtered, topTags, counts, mediaCounts, mediaById, savedSet, pinnedSet, spaces: ctx.spaces || [] };
  }

  function extractCardDoi(card) {
    if (!card) return "";
    if (card.doi) return String(card.doi).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").trim();
    const urls = [
      card.url,
      card.externalUrl,
      card.sourceUrl,
      ...(Array.isArray(card.outgoingLinks) ? card.outgoingLinks.map((l) => l && l.url) : []),
    ];
    for (const u of urls) {
      const m = /doi\.org\/(10\.\d{4,9}\/[^\s#?]+)/i.exec(String(u || ""));
      if (m) return m[1].replace(/[.,;)]+$/, "");
    }
    return "";
  }

  function renderQuoteContextHtml(b) {
    const ctx = String(b.contextText || "").trim();
    const ex = String(b.excerpt || "").trim();
    if (!ctx || ctx.length <= ex.length + 10) return "";
    let bodyHtml = esc(ctx);
    if (ex.length >= 6) {
      const idx = ctx.toLowerCase().indexOf(ex.toLowerCase());
      if (idx >= 0) {
        const before = ctx.slice(0, idx);
        const match = ctx.slice(idx, idx + ex.length);
        const after = ctx.slice(idx + ex.length);
        bodyHtml = `${esc(before)}<mark class="sh-ctx-hit">${esc(match)}</mark>${esc(after)}`;
      }
    }
    return `<details class="sh-quote-ctx"><summary class="mono sm">${T("Kontext im Original", "Original context")} ▾</summary><p class="sh-quote-ctx-body">${bodyHtml}</p></details>`;
  }

  function buildSheetBibtex(doc) {
    const cites = collectCitations(doc);
    if (!cites.length) return "";
    const usedKeys = new Set();
    const entries = [];
    for (const { num, block } of cites) {
      const auth = String(block.author || "Unknown").trim();
      const title = String(block.title || `Source ${num}`).trim();
      const url = /^https?:\/\//i.test(block.url || "") ? block.url.trim() : "";
      const doi = String(block.doi || "").trim();
      const acc = String(block.accessedAt || new Date().toISOString().slice(0, 10)).trim();
      const yrMatch = /\b(19|20)\d{2}\b/.exec(`${acc} ${title} ${block.cluster || ""}`);
      const yr = yrMatch ? yrMatch[0] : new Date().toISOString().slice(0, 4);
      const authSlug = auth.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 12) || "src";
      const titleSlug = title.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 10) || String(num);
      let key = `${authSlug}${yr}${titleSlug}`;
      let suffix = 2;
      while (usedKeys.has(key)) { key = `${authSlug}${yr}${titleSlug}${suffix++}`; }
      usedKeys.add(key);
      const kind = doi || /arxiv\.org|doi\.org/i.test(url) ? "article" : "misc";
      const bibEsc = (s) => String(s || "").replace(/[{}]/g, "");
      const flds = [
        `  author = {${bibEsc(auth)}}`,
        `  title = {${bibEsc(title)}}`,
        `  year = {${yr}}`,
      ];
      if (doi) flds.push(`  doi = {${bibEsc(doi)}}`);
      if (url) flds.push(`  howpublished = {\\url{${url}}}`);
      if (acc) flds.push(`  urldate = {${acc}}`);
      if (url) flds.push(`  note = {Archived: https://web.archive.org/web/*/${url}}`);
      entries.push(`@${kind}{${key},\n${flds.join(",\n")}\n}`);
    }
    return entries.join("\n\n") + "\n";
  }

  /* ==================== 5. SHARED 1:1 HTML5 BODY RENDERER (FEED READER & EXPORT) ==================== */
  function renderLeafExportHtml(b, eqState, qState, forReader = false) {
    if (b.type === "heading") {
      const clean = sanitizeInlineHtml(b.html);
      if (!clean) return "";
      const lvl = Math.max(1, Math.min(3, Number(b.level || 2))) + 1;
      return `<h${lvl} class="sh-rd-h">${clean}</h${lvl}>`;
    }
    if (b.type === "text") {
      const clean = sanitizeInlineHtml(b.html);
      return clean ? `<p>${clean}</p>` : "";
    }
    if (b.type === "callout") {
      const clean = sanitizeInlineHtml(b.html);
      return clean ? `<aside class="callout sh-callout-box">${clean}</aside>` : "";
    }
    if (b.type === "list") {
      const items = (b.items || []).map(sanitizeInlineHtml).filter(Boolean);
      if (!items.length) return "";
      const tag = b.ordered ? "ol" : "ul";
      return `<${tag} class="sh-list-view">${items.map((it) => `<li>${it}</li>`).join("")}</${tag}>`;
    }
    if (b.type === "table") {
      return renderTableViewHtml(b);
    }
    if (b.type === "math" && (b.tex || "").trim()) {
      eqState.n += 1;
      return `<figure class="eq sh-eq-figure"><div class="eq-row sh-eq-preview"><div class="eq-math sh-eq-math">${texToMathML(b.tex.trim(), true)}</div><span class="eq-num sh-eq-num mono">(${eqState.n})</span></div>${b.caption ? `<figcaption class="sh-fig-cap">${esc(b.caption)}</figcaption>` : ""}</figure>`;
    }
    if (b.type === "quote") {
      qState.n += 1;
      const safeUrl = /^https?:\/\//i.test(b.url || "") ? b.url : "";
      const noteClean = sanitizeInlineHtml(b.noteHtml);
      const hasImg = !!(b.showImage && b.imageUrl);
      const hasTitle = !!(b.showTitle && b.title);
      const hasText = !!(b.showText && (b.excerpt || (!hasImg && !hasTitle && b.title)));
      const hasAudio = !!(b.showAudio && (b.audioLabel || b.audioUrl || b.blobCid || b.archiveIdentifier || b.audioEmbedUrl));
      const jumpAttrs =
        forReader && b.cardId
          ? `data-jump-origin-id="${esc(b.cardId)}" data-jump-origin-url="${esc(safeUrl)}" data-jump-origin-title="${esc(b.title || "")}"`
          : "";
      const imgHtml = hasImg
        ? forReader && b.cardId
          ? `<button type="button" class="sh-clip-img-btn" ${jumpAttrs} title="${T("Original-Post öffnen", "Open original post")}"><img class="sh-clip-img" src="${esc(b.imageUrl)}" alt="${esc(b.title || b.author || "")}" /></button>`
          : safeUrl
            ? `<a class="sh-clip-img-link" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer"><img class="sh-clip-img" src="${esc(b.imageUrl)}" alt="${esc(b.title || b.author || "")}" /></a>`
            : `<img class="sh-clip-img" src="${esc(b.imageUrl)}" alt="${esc(b.title || b.author || "")}" />`
        : "";
      const titleHtml = hasTitle
        ? forReader && b.cardId
          ? `<button type="button" class="sh-clip-title-btn" ${jumpAttrs}>${esc(b.title)}</button>`
          : safeUrl
            ? `<div class="sh-clip-title"><a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">${esc(b.title)}</a></div>`
            : `<div class="sh-clip-title">${esc(b.title)}</div>`
        : "";
      const textHtml = hasText
        ? `<blockquote class="sh-quote-text">${esc(b.excerpt || b.title || "")}</blockquote>`
        : "";
      const eng = window.FEED_ENGINE;
      const durTxt = b.durationSec > 0 ? (eng && eng.fmtTime ? eng.fmtTime(b.durationSec) : `${Math.round(b.durationSec)}s`) : "";
      const clipPeaks = Array.isArray(b.peaks) && b.peaks.length
        ? b.peaks.slice(0, 20)
        : eng && eng.syntheticPeaks ? eng.syntheticPeaks((b.cardId || b.id || "") + (b.audioLabel || b.title || ""), 20) : null;
      const clipWaveHtml = clipPeaks && eng && eng.renderWaveformBars
        ? `<div class="sh-clip-wave" aria-hidden="true">${eng.renderWaveformBars(clipPeaks, 1, 0, 1)}</div>`
        : "";
      const pubAudioUrl = /^https:\/\//i.test(b.audioUrl || "") ? b.audioUrl : "";
      const pubEmbedUrl = /^https:\/\//i.test(b.audioEmbedUrl || "") ? b.audioEmbedUrl : "";
      const pubArchId = String(b.archiveIdentifier || "").replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 120);
      const pubProvider = String(b.audioProvider || b.adapterId || "").replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 32);
      const pubPlayAttrs = [
        `data-sh-play-audio="sh-aud-${esc(b.id)}"`,
        `data-sh-audio-label="${esc(b.audioLabel || b.title || "Audio")}"`,
        `data-sh-audio-dur="${esc(String(b.durationSec || 0))}"`,
        pubAudioUrl ? `data-sh-audio-url="${esc(pubAudioUrl)}"` : "",
        pubEmbedUrl ? `data-sh-audio-embed="${esc(pubEmbedUrl)}"` : "",
        pubArchId ? `data-sh-archive-id="${esc(pubArchId)}"` : "",
        pubProvider ? `data-sh-audio-provider="${esc(pubProvider)}"` : "",
        safeUrl ? `data-sh-audio-source="${esc(safeUrl)}"` : "",
      ].filter(Boolean).join(" ");
      const audioHtml = hasAudio
        ? forReader
          ? `<div class="sh-clip-audio"><button type="button" class="sh-clip-play-btn" data-sh-play-audio="sh-aud-${esc(b.id)}" data-sh-audio-card-id="${esc(b.cardId || "")}" data-sh-audio-blob-cid="${esc(b.blobCid || "")}" data-sh-audio-label="${esc(b.audioLabel || b.title || "Audio")}" data-sh-audio-url="${esc(b.audioUrl || "")}" data-sh-audio-embed="${esc(b.audioEmbedUrl || "")}" data-sh-archive-id="${esc(b.archiveIdentifier || "")}" data-sh-audio-provider="${esc(b.audioProvider || b.adapterId || "")}" data-sh-audio-dur="${esc(String(b.durationSec || 0))}">▶</button>${clipWaveHtml}<span class="sh-clip-audio-lbl">${esc(b.audioLabel || b.title || "Audio")}</span>${durTxt ? `<span class="mono sh-clip-audio-dur">${esc(durTxt)}</span>` : ""}<button type="button" class="sh-clip-q-btn" data-sh-queue-audio="sh-aud-${esc(b.id)}" data-sh-audio-card-id="${esc(b.cardId || "")}" data-sh-audio-blob-cid="${esc(b.blobCid || "")}" data-sh-audio-label="${esc(b.audioLabel || b.title || "Audio")}" data-sh-audio-url="${esc(b.audioUrl || "")}" data-sh-archive-id="${esc(b.archiveIdentifier || "")}" title="${T("Nur diesen Track in die Warteschlange legen", "Add just this track to queue")}">+ Q</button></div>`
          : pubAudioUrl
            ? `<div class="sh-clip-audio"><button type="button" class="sh-clip-play-btn" ${pubPlayAttrs}>▶</button>${clipWaveHtml}<audio controls class="sh-export-audio-fallback" preload="none" src="${esc(pubAudioUrl)}"></audio><span class="sh-clip-audio-lbl">${esc(b.audioLabel || b.title || "Audio")}</span>${durTxt ? `<span class="mono sh-clip-audio-dur">${esc(durTxt)}</span>` : ""}</div>`
            : pubEmbedUrl || pubArchId || safeUrl
              ? `<div class="sh-clip-audio"><button type="button" class="sh-clip-play-btn" ${pubPlayAttrs}>▶</button>${clipWaveHtml}<span class="sh-clip-audio-lbl">${esc(b.audioLabel || b.title || "Audio")}</span>${durTxt ? `<span class="mono sh-clip-audio-dur">${esc(durTxt)}</span>` : ""}</div>`
              : `<div class="sh-clip-audio"><span class="mono">♪</span>${clipWaveHtml}<span class="sh-clip-audio-lbl">${esc(b.audioLabel || b.title || "Audio")}</span>${durTxt ? `<span class="mono sh-clip-audio-dur">${esc(durTxt)}</span>` : ""}</div>`
        : "";
      const cardBtn =
        forReader && b.cardId
          ? ` <button type="button" class="sh-mini-btn" ${jumpAttrs}>${T("Karte ↗", "Card ↗")}</button>`
          : "";
      const webLink = safeUrl ? ` · <a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">↗</a>` : "";
      const isCompactTrackExport = Boolean(hasAudio && !hasText && !(b.excerpt || "").trim());
      if (isCompactTrackExport) {
        const provRaw = String(b.audioProvider || b.adapterId || "").trim();
        const provLbl = provRaw && !/^web$/i.test(provRaw) ? provRaw.charAt(0).toUpperCase() + provRaw.slice(1) : "";
        const covHtml = hasImg
          ? `<img class="sh-track-cov" src="${esc(b.imageUrl)}" alt="${esc(b.title || b.author || "")}" />`
          : `<div class="sh-track-cov is-empty mono" aria-hidden="true">♪</div>`;
        const trTitleText = esc(b.title || b.audioLabel || "Track");
        const trTitleHtml =
          forReader && b.cardId
            ? `<button type="button" class="sh-clip-title-btn sh-track-title-view" ${jumpAttrs}>${trTitleText}</button>`
            : safeUrl
              ? `<a class="sh-track-title-view" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">${trTitleText}</a>`
              : `<span class="sh-track-title-view">${trTitleText}</span>`;
        const subParts = [b.author ? esc(b.author) : "", provLbl ? `<span class="sh-track-prov mono">${esc(provLbl)}</span>` : ""].filter(Boolean);
        const trPlayBtn = forReader
          ? `<button type="button" class="sh-clip-play-btn sh-track-play" data-sh-play-audio="sh-aud-${esc(b.id)}" data-sh-audio-card-id="${esc(b.cardId || "")}" data-sh-audio-blob-cid="${esc(b.blobCid || "")}" data-sh-audio-label="${esc(b.audioLabel || b.title || "Audio")}" data-sh-audio-url="${esc(b.audioUrl || "")}" data-sh-audio-source="${esc(safeUrl || b.sourceUrl || "")}" data-sh-audio-embed="${esc(b.audioEmbedUrl || "")}" data-sh-archive-id="${esc(b.archiveIdentifier || "")}" data-sh-audio-provider="${esc(b.audioProvider || b.adapterId || "")}" data-sh-audio-dur="${esc(String(b.durationSec || 0))}">▶</button>`
          : `<button type="button" class="sh-clip-play-btn sh-track-play" ${pubPlayAttrs}>▶</button>`;
        const trQBtn = forReader
          ? `<button type="button" class="sh-clip-q-btn" data-sh-queue-audio="sh-aud-${esc(b.id)}" data-sh-audio-card-id="${esc(b.cardId || "")}" data-sh-audio-blob-cid="${esc(b.blobCid || "")}" data-sh-audio-label="${esc(b.audioLabel || b.title || "Audio")}" data-sh-audio-url="${esc(b.audioUrl || "")}" data-sh-archive-id="${esc(b.archiveIdentifier || "")}" title="${T("Nur diesen Track in die Warteschlange legen", "Add just this track to queue")}">+ Q</button>`
          : "";
        return `<figure class="cite-block sh-track-card is-export" id="cite-${qState.n}"><div class="sh-track-row">${covHtml}<div class="sh-track-main"><div class="sh-track-top"><span class="sh-track-num mono">${String(qState.n).padStart(2, "0")}</span>${trTitleHtml}${subParts.length ? `<span class="sh-track-sub">${subParts.join(" · ")}</span>` : ""}</div><div class="sh-track-ctrl">${trPlayBtn}${clipWaveHtml}${durTxt ? `<span class="mono sh-track-dur">${esc(durTxt)}</span>` : ""}${trQBtn}${safeUrl ? `<a class="sh-track-ext mono" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">↗</a>` : ""}</div></div></div>${noteClean ? `<div class="cite-note sh-quote-note">${noteClean}</div>` : ""}</figure>`;
      }
      const ctxHtml = renderQuoteContextHtml(b);
      return `<figure class="cite-block sh-quote-box ${hasImg && !hasText && !hasTitle ? "is-img-only" : ""}" id="cite-${qState.n}">${imgHtml}${titleHtml}${textHtml}${ctxHtml}${audioHtml}<figcaption class="sh-quote-meta"><span><span class="mono">[${qState.n}]</span> <strong>${esc(b.author || "")}</strong>${!hasTitle && b.title ? ` — <em>${esc(b.title)}</em>` : ""}${b.accessedAt ? ` <span class="mono sm muted">(${esc(b.accessedAt)})</span>` : ""}${webLink}</span>${cardBtn}</figcaption>${noteClean ? `<div class="cite-note sh-quote-note">${noteClean}</div>` : ""}</figure>`;
    }
    if (b.type === "image" && (b.url || "").trim()) {
      return `<figure class="img-block sh-img-figure">${renderImageStageHtml(b)}${renderImagePinLegendHtml(b)}${b.caption ? `<figcaption class="sh-fig-cap">${esc(b.caption)}</figcaption>` : ""}</figure>`;
    }
    if (b.type === "divider") return `<hr class="sh-blk-hr" />`;
    return "";
  }

  function renderNodeExportHtml(node, eqState, qState, forReader = false, tpl = "editorial", isTopLevel = false) {
    if (!node) return "";
    let inner = "";
    if (node.type === "row" && Array.isArray(node.cols) && node.cols.length >= 2) {
      const widths = normalizeRowWidths(node.widths, node.cols.length, node.ratio);
      const renderedCols = node.cols.map((col) => ({
        html: renderNodeExportHtml(col, eqState, qState, forReader, tpl, false),
        isStack: !!(col && col.type === "colstack" && Array.isArray(col.items) && col.items.length >= 2),
      }));
      if (!renderedCols.some((c) => c.html)) return "";
      const rowHasStack = renderedCols.some((c) => c.isStack && c.html);
      inner = `<div class="sh-row-view${rowHasStack ? " has-colstack" : ""}" style="grid-template-columns:${buildViewRowTemplate(widths)};">${renderedCols
        .map((c) => `<div class="sh-col-view${c.isStack && c.html ? " has-colstack" : ""}">${c.html}</div>`)
        .join("")}</div>`;
    } else if (node.type === "colstack" && Array.isArray(node.items) && node.items.length >= 2) {
      const heights = normalizeStackHeights(node.heights, node.items.length);
      const kept = [];
      node.items.forEach((it, si) => {
        const html = renderNodeExportHtml(it, eqState, qState, forReader, tpl, false);
        if (html) kept.push({ html, height: heights[si] || 6 });
      });
      if (!kept.length) return "";
      const stackStyle =
        kept.length >= 2
          ? ` style="grid-template-rows:${buildViewStackTemplate(kept.map((k) => k.height))};"`
          : "";
      inner = `<div class="sh-colstack-view"${stackStyle}>${kept.map((k) => `<div class="sh-stack-slot">${k.html}</div>`).join("")}</div>`;
    } else {
      inner = renderLeafExportHtml(node, eqState, qState, forReader);
    }
    if (!inner) return "";
    if (isTopLevel && tpl === "tufte") {
      const place = resolveTuftePlace(node);
      return `<div class="sh-tufte-item is-tufte-${place}">${inner}</div>`;
    }
    return inner;
  }

  function renderSheetBodyHtml(doc, forReader = false) {
    const eqState = { n: 0 };
    const qState = { n: 0 };
    const tpl = normalizeSheetTemplate(doc.template);
    const st = normalizeSheetStyle(doc.sheetStyle);
    const parts = [];
    if (doc.subtitle) {
      parts.push(`<p class="sh-rd-sub">${esc(doc.subtitle)}</p>`);
    }
    for (const b of doc.blocks || []) {
      const html = renderNodeExportHtml(b, eqState, qState, forReader, tpl, true);
      if (html) parts.push(html);
    }
    const bodyInner = parts.join("\n");
    const hCols = Math.max(1, Math.min(6, maxHorizontalCols(doc.blocks)));
    const stylePairs = [];
    if (tpl !== "editorial") stylePairs.push(`tpl=${tpl}`);
    if (st.font && st.font !== "modern") stylePairs.push(`font=${st.font}`);
    if (st.density && st.density !== "normal") stylePairs.push(`dens=${st.density}`);
    if (st.bg) {
      stylePairs.push(`bg=${st.bg}`);
      stylePairs.push(`ink=${st.ink || sheetAutoContrastInk(st.bg)}`);
    }
    if (st.accent) stylePairs.push(`accent=${st.accent}`);
    if (hCols >= 2) stylePairs.push(`cols=${hCols}`);
    if (st.tileView === "cover") stylePairs.push("tile=cover");
    if (st.tileAspect && st.tileAspect !== "1:1") stylePairs.push(`ar=${st.tileAspect}`);
    const styleToken = stylePairs.join(";");
    if (tpl === "editorial" && !styleToken) return bodyInner;
    return `<div class="sh-tpl-body sh-tpl-${tpl}"${styleToken ? ` data-sh-style="${esc(styleToken)}"` : ""}>${bodyInner}</div>`;
  }

  function buildSheetMarkdown(doc) {
    const lines = [];
    if (doc.title) lines.push(`# ${doc.title.trim()}`);
    if (doc.subtitle) lines.push(`*${doc.subtitle.trim()}*`);
    if (doc.tags && doc.tags.length) lines.push(doc.tags.map((t) => `#${t}`).join(" "));
    if (lines.length) lines.push("");

    let quoteNum = 0;
    const refs = [];
    walkLeafBlocks(doc.blocks, (b) => {
      if (b.type === "heading") {
        const txt = htmlToMarkdown(b.html);
        if (txt) lines.push(`${"#".repeat(Math.max(1, Math.min(4, Number(b.level || 2))))} ${txt}`, "");
      } else if (b.type === "text") {
        const txt = htmlToMarkdown(b.html);
        if (txt) lines.push(txt, "");
      } else if (b.type === "callout") {
        const txt = htmlToMarkdown(b.html);
        if (txt) lines.push(`> ${txt.replace(/\n/g, "\n> ")}`, "");
      } else if (b.type === "list") {
        const nonEmpty = (b.items || []).map(htmlToMarkdown).filter(Boolean);
        if (nonEmpty.length) {
          nonEmpty.forEach((it, idx) => lines.push(b.ordered ? `${idx + 1}. ${it}` : `- ${it}`));
          lines.push("");
        }
      } else if (b.type === "table") {
        const headers = Array.isArray(b.headers) ? b.headers : [];
        const rows = Array.isArray(b.rows) ? b.rows : [];
        const cleanCell = (v) => String(v || "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
        if (headers.length) {
          lines.push(`| ${headers.map(cleanCell).join(" | ")} |`);
          lines.push(`| ${headers.map(() => "---").join(" | ")} |`);
          rows
            .filter((r) => Array.isArray(r) && r.some((c) => !!String(c || "").trim()))
            .forEach((r) => lines.push(`| ${headers.map((_, ci) => cleanCell(r[ci])).join(" | ")} |`));
          lines.push("");
        }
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
        lines.push(`> — **${b.author || "Quelle"}**, *${b.title || ""}*[^${quoteNum}]`);
        const noteMd = htmlToMarkdown(b.noteHtml);
        if (noteMd) lines.push("", noteMd);
        lines.push("");
        refs.push({ num: quoteNum, ...b });
      } else if (b.type === "image") {
        if ((b.url || "").trim()) {
          lines.push(`![${(b.caption || "").trim()}](${b.url.trim()})`);
          const pins = normalizeImagePins(b.pins);
          if (pins.length) {
            pins.forEach((p, pi) => lines.push(`${pi + 1}. ${p.label || T("Anmerkung", "Annotation")}`));
          }
          lines.push("");
        }
      } else if (b.type === "divider") {
        lines.push("---", "");
      }
    });

    if (refs.length) {
      lines.push("---", "", `## ${T("Quellen", "References")}`, "");
      for (const r of refs) {
        const safeU = /^https?:\/\//i.test(r.url || "") ? r.url.trim() : "";
        const acc = r.accessedAt ? ` (${T("Abgerufen", "Accessed")} ${r.accessedAt})` : "";
        const doiPart = r.doi ? ` · DOI: https://doi.org/${r.doi}` : "";
        const linkPart = safeU ? ` — ${safeU}` : "";
        const wbPart = safeU ? ` · Wayback: https://web.archive.org/web/*/${safeU}` : "";
        lines.push(`[^${r.num}]: **${r.author || T("Quelle", "Source")}**: *${r.title || ""}*${acc}${linkPart}${doiPart}${wbPart}`);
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

    const bodyHtml = renderSheetBodyHtml(doc, false);
    const bibHtml = cites.length
      ? `<section class="bib"><h2>${T("Quellen", "References")}</h2><ol>${cites
          .map(({ num, block }) => {
            const safeUrl = /^https?:\/\//i.test(block.url || "") ? block.url : "";
            const acc = block.accessedAt ? ` <span class="mono">(${T("Abgerufen", "Accessed")} ${esc(block.accessedAt)})</span>` : "";
            const doiHtml = block.doi ? ` · <a href="https://doi.org/${encodeURIComponent(block.doi)}" target="_blank" rel="noopener noreferrer">DOI ↗</a>` : "";
            const wbHtml = safeUrl ? ` · <a href="https://web.archive.org/web/*/${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">Wayback ↗</a>` : "";
            return `<li id="ref-${num}"><span class="mono">[${num}]</span> <strong>${esc(block.author || "")}</strong> — ${esc(block.title || "")}${acc}${safeUrl ? ` <a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">${esc(safeUrl)}</a>` : ""}${doiHtml}${wbHtml}</li>`;
          })
          .join("")}</ol></section>`
      : "";

    const titleTxt = (doc.title || T("Ohne Titel", "Untitled")).trim();
    const tpl = normalizeSheetTemplate(doc.template);
    const boardCols = maxHorizontalCols(doc.blocks);
    const mainMaxW =
      tpl === "tufte" && doc.boardMode !== "a4"
        ? `${Math.max(980, boardCols >= 3 ? boardCols * 340 : 980)}px`
        : doc.boardMode !== "a4" && boardCols >= 3
          ? `${Math.max(960, boardCols * 340)}px`
          : "760px";
    const st = normalizeSheetStyle(doc.sheetStyle);
    const exportFont =
      st.font === "editorial"
        ? 'Georgia, "Iowan Old Style", "Times New Roman", serif'
        : st.font === "mono"
        ? 'ui-monospace, SFMono-Regular, Menlo, monospace'
        : 'system-ui, -apple-system, "Segoe UI", sans-serif';
    const exportBg = st.bg || surface;
    const exportInk = st.ink || text;
    const exportAccent = st.accent || exportInk;
    const exportDim = (Math.max(0, Math.min(80, Number(st.bgDim || 0))) / 100).toFixed(2);
    const exportMainBgRule = st.bgImage
      ? `background-color:${st.bg || "#151517"}; background-image:linear-gradient(rgba(12,12,15,${exportDim}),rgba(12,12,15,${exportDim})),url("${st.bgImage.replace(/"/g, "%22").replace(/\)/g, "%29")}"); background-size:cover; background-position:center;`
      : `background: var(--surface);`;
    return `<!doctype html>
<html lang="${window.FEED_I18N ? window.FEED_I18N.getLang() : "de"}" dir="${window.FEED_I18N && window.FEED_I18N.isRtl && window.FEED_I18N.isRtl() ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="referrer" content="no-referrer" />
<title>${esc(titleTxt)}</title>
<style>
  @page { size: A4; margin: 22mm 20mm; }
  :root { --bg:${bg}; --surface:${exportBg}; --text:${exportInk}; --sh-accent:${exportAccent}; --muted:${st.ink ? `color-mix(in srgb,${exportInk} 66%,transparent)` : muted}; --border:${st.ink ? `color-mix(in srgb,${exportInk} 22%,transparent)` : border}; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 400 ${st.density === "calm" ? "17px/1.78" : st.density === "compact" ? "14.5px/1.54" : "16px/1.68"} ${exportFont}; -webkit-font-smoothing: auto; }
  main { max-width: ${mainMaxW}; margin: 0 auto; padding: 56px 24px 88px; ${exportMainBgRule} }
  header { border-bottom: 1px solid var(--border); padding-bottom: 22px; margin-bottom: 32px; }
  h1 { margin: 0 0 8px; font-size: 32px; line-height: 1.15; letter-spacing: -0.025em; color: var(--sh-accent); }
  .sub { margin: 0 0 12px; color: var(--muted); font-size: 16px; }
  .meta { font: 400 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--muted); display: flex; flex-wrap: wrap; gap: 10px; }
  h2 { font-size: 22px; margin: 32px 0 10px; letter-spacing: -0.018em; color: var(--sh-accent); }
  h3 { font-size: 18px; margin: 24px 0 8px; color: var(--sh-accent); }
  h4 { font-size: 15.5px; margin: 20px 0 6px; color: var(--sh-accent); }
  p { margin: 0 0 16px; }
  ul, ol { margin: 0 0 16px; padding-left: 24px; }
  li { margin-bottom: 5px; }
  a { color: inherit; text-underline-offset: 3px; }
  hr { border: 0; border-top: 1px solid var(--border); margin: 28px 0; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; padding: 1px 4px; border: 1px solid var(--border); }
  .sh-row-view { display: grid; gap: 20px; align-items: start; margin: 20px 0; }
  .sh-row-view.has-colstack { align-items: stretch; }
  .sh-col-view { min-width: 0; }
  .sh-col-view.has-colstack { display: flex; flex-direction: column; }
  .sh-col-view > :first-child { margin-top: 0; }
  .sh-col-view > :last-child { margin-bottom: 0; }
  .sh-colstack-view { display: grid; gap: 16px; flex: 1; height: 100%; }
  .sh-stack-slot { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
  .sh-stack-slot > :first-child { margin-top: 0; }
  .sh-stack-slot > :last-child { margin-bottom: 0; }
  .callout { margin: 20px 0; padding: 14px 16px; border: 1px solid var(--border); border-left: 2px solid var(--text); }
  .cite-block { margin: 20px 0; padding: 14px 16px; border: 1px solid var(--border); border-left: 2px solid var(--text); }
  .cite-block.is-img-only { padding: 0; border-left: 1px solid var(--border); }
  .cite-block.is-img-only figcaption { padding: 8px 12px; margin-top: 0; }
  .sh-clip-img { width: 100%; height: auto; display: block; border-bottom: 1px solid var(--border); margin-bottom: 8px; }
  .cite-block.is-img-only .sh-clip-img { margin-bottom: 0; }
  .sh-clip-title { font-weight: 700; font-size: 15px; line-height: 1.3; margin-bottom: 6px; }
  .sh-clip-audio { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid var(--border); margin: 8px 0; font-size: 12.5px; }
  .cite-block blockquote { margin: 0; font-style: italic; }
  .cite-block figcaption { margin-top: 8px; font-size: 12.5px; color: var(--muted); }
  .sh-quote-ctx { margin-top: 8px; padding-top: 6px; border-top: 1px dashed var(--border); font-size: 13px; color: var(--muted); }
  .sh-quote-ctx summary { cursor: pointer; list-style: none; user-select: none; }
  .sh-quote-ctx-body { margin: 6px 0 0; line-height: 1.55; color: var(--text); opacity: 0.86; }
  .sh-ctx-hit { background: color-mix(in srgb, var(--sh-accent, var(--text)) 16%, transparent); color: inherit; padding: 0 2px; font-weight: 600; }
  .cite-note { margin: 10px 0 0; padding-top: 8px; border-top: 1px solid var(--border); font-size: 14.5px; }
  .eq { margin: 20px 0; padding: 10px 0; }
  .eq-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .eq-math { flex: 1; text-align: center; font-size: 1.15em; overflow-x: auto; padding: 6px 0; }
  .eq-num { font: 400 12px/1 ui-monospace, monospace; color: var(--muted); }
  .eq figcaption, .img-block figcaption { margin-top: 6px; text-align: center; font-size: 12.5px; color: var(--muted); }
  .img-block { margin: 20px 0; }
  .img-block img { max-width: 100%; height: auto; display: block; border: 1px solid var(--border); }
  .sh-img-stage { position: relative; display: block; overflow: hidden; }
  .sh-img-stage.is-framed { width: 100%; border: 1px solid var(--border); }
  .sh-img-stage.is-framed img { width: 100%; height: 100%; object-fit: cover; border: 0; }
  .sh-img-stage.is-frame-16-9 { aspect-ratio: 16 / 9; }
  .sh-img-stage.is-frame-4-3 { aspect-ratio: 4 / 3; }
  .sh-img-stage.is-frame-1-1 { aspect-ratio: 1 / 1; }
  .sh-img-stage.is-frame-3-4 { aspect-ratio: 3 / 4; }
  .sh-img-pin { position: absolute; transform: translate(-50%, -50%); width: 22px; height: 22px; border-radius: 50%; border: 1.5px solid #ffffff; background: var(--sh-accent, #111111); color: #ffffff; font: 700 11px/1 ui-monospace, monospace; display: inline-flex; align-items: center; justify-content: center; box-shadow: 0 2px 6px rgba(0,0,0,0.38); padding: 0; cursor: pointer; }
  .sh-img-pins-legend { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 5px; font-size: 13px; }
  .sh-img-pin-item { display: flex; align-items: baseline; gap: 8px; }
  .sh-img-pin-badge { width: 18px; height: 18px; border-radius: 50%; background: var(--sh-accent, var(--text)); color: var(--surface, #ffffff); display: inline-flex; align-items: center; justify-content: center; font-size: 10.5px; font-weight: 700; flex-shrink: 0; }
  .sh-table-wrap { margin: 20px 0; overflow-x: auto; }
  .sh-table { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
  .sh-table th, .sh-table td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
  .sh-table th { border-bottom: 1.5px solid var(--text); font-weight: 600; font-size: 12.5px; letter-spacing: 0.02em; }
  .sh-tpl-body.sh-tpl-tufte { display: grid; grid-template-columns: minmax(0, 1fr) 230px; column-gap: 28px; row-gap: 14px; align-items: start; }
  .sh-tpl-body.sh-tpl-tufte > .sh-tufte-item { min-width: 0; grid-column: 1; }
  .sh-tpl-body.sh-tpl-tufte > .sh-tufte-item.is-tufte-margin { grid-column: 2; font-size: 13px; line-height: 1.55; color: var(--muted); }
  .sh-tpl-body.sh-tpl-tufte > .sh-tufte-item.is-tufte-margin .callout,
  .sh-tpl-body.sh-tpl-tufte > .sh-tufte-item.is-tufte-margin .cite-block { margin: 0; padding: 8px 0 8px 12px; border: 0; border-left: 1.5px solid var(--border); background: transparent; }
  .sh-tpl-body.sh-tpl-tufte > .sh-tufte-item.is-tufte-wide { grid-column: 1 / -1; }
  main.sh-tpl-zine header { border-top: 3px solid var(--sh-accent); border-bottom: 2px solid var(--text); padding: 18px 0 16px; }
  main.sh-tpl-zine h1 { text-transform: uppercase; letter-spacing: 0.02em; font-size: 36px; line-height: 1.06; }
  main.sh-tpl-zine .callout { border: 0; border-top: 2px solid var(--text); border-bottom: 2px solid var(--text); padding: 16px 6px; font-size: 1.08em; font-weight: 500; }
  main.sh-tpl-zine .img-block figcaption { text-align: left; font-family: ui-monospace, monospace; text-transform: uppercase; letter-spacing: 0.04em; font-size: 11px; }
  .sh-img-overlay { position: absolute; left: 0; right: 0; padding: 14px 16px; color: #ffffff; font-weight: 700; font-size: clamp(16px, 2.4vw, 24px); line-height: 1.25; text-shadow: 0 1px 10px rgba(0,0,0,0.68); }
  .sh-img-overlay.is-pos-bottom { bottom: 0; background: linear-gradient(transparent, rgba(0,0,0,0.72)); padding-top: 32px; }
  .sh-img-overlay.is-pos-top { top: 0; background: linear-gradient(rgba(0,0,0,0.72), transparent); padding-bottom: 32px; }
  .sh-img-overlay.is-pos-center { top: 50%; transform: translateY(-50%); text-align: center; background: rgba(0,0,0,0.46); }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .bib { margin-top: 44px; padding-top: 20px; border-top: 1px solid var(--border); font-size: 13.5px; }
  .bib ol { list-style: none; padding: 0; margin: 10px 0 0; display: flex; flex-direction: column; gap: 8px; }
  @media (max-width: 760px) { .sh-tpl-body.sh-tpl-tufte { grid-template-columns: 1fr; } .sh-tpl-body.sh-tpl-tufte > .sh-tufte-item, .sh-tpl-body.sh-tpl-tufte > .sh-tufte-item.is-tufte-margin, .sh-tpl-body.sh-tpl-tufte > .sh-tufte-item.is-tufte-wide { grid-column: 1; } }
  @media (max-width: 640px) { .sh-row-view { grid-template-columns: 1fr !important; } .sh-colstack-view { grid-template-rows: none !important; height: auto; } }
  @media print { main { padding: 0; max-width: none; } }
</style>
</head>
<body>
<main class="sh-tpl-${tpl}">
  <header>
    <h1>${esc(titleTxt)}</h1>
    ${doc.subtitle ? `<p class="sub">${esc(doc.subtitle)}</p>` : ""}
    <div class="meta">
      <span>${esc(doc.author || T("Du", "You"))}</span>
      <span>${new Date(doc.updatedAt || Date.now()).toISOString().slice(0, 10)}</span>
      ${(doc.tags || []).map((t) => `<span>#${esc(t)}</span>`).join("")}
    </div>
  </header>
  ${bodyHtml}
  ${bibHtml}
</main>
</body>
</html>`;
  }

  /* ==================== 6. MUTATIONS (INCL. |-ROW TILING & REPLY/CANVAS BRIDGES) ==================== */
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
    const loc = afterBlockId ? findBlockLoc(doc, afterBlockId) : null;
    if (loc && loc.parentType === "root") {
      doc.blocks.splice(loc.idx + 1, 0, newBlock);
    } else if (loc && loc.parentType === "colstack") {
      loc.list.splice(loc.idx + 1, 0, newBlock);
      loc.parent.heights = defaultStackHeights(loc.list.length);
    } else if (loc && loc.parentType === "row") {
      // Split below inside the same column so editing stays right where the cursor is!
      const stack = { id: uid("stk"), type: "colstack", heights: [6, 6], items: [loc.block, newBlock] };
      loc.list[loc.idx] = stack;
    } else {
      doc.blocks.push(newBlock);
    }
    healTree(doc);
    sheetState.activeBlockId = newBlock.id;
    touchDoc(doc);
  }

  function splitBlockIntoRow(doc, bid) {
    return splitPaneVertical(doc, bid);
  }

  function splitPaneVertical(doc, bid, incomingBlk = null, side = "right") {
    const loc = findBlockLoc(doc, bid);
    if (!loc || loc.block.type === "divider") return null;
    const orig = loc.block;
    const nb = incomingBlk || makeBlockByType("text");
    if (loc.parentType === "row" && loc.parent && loc.parent.cols.length < 12) {
      const insertAt = side === "left" ? loc.idx : loc.idx + 1;
      loc.parent.cols.splice(insertAt, 0, nb);
      const n = loc.parent.cols.length;
      if (n <= 4) {
        loc.parent.widths = defaultRowWidths(n);
      } else {
        const w = Array.isArray(loc.parent.widths) ? loc.parent.widths.slice() : defaultRowWidths(n - 1);
        w.splice(insertAt, 0, 4);
        loc.parent.widths = normalizeRowWidths(w, n, null);
      }
      loc.parent.ratio = n === 2 ? Math.round((loc.parent.widths[0] / (loc.parent.widths[0] + loc.parent.widths[1])) * 100) / 100 : 0.5;
    } else {
      const cols = side === "left" ? [nb, orig] : [orig, nb];
      const row = { id: uid("row"), type: "row", ratio: 0.5, widths: [6, 6], cols };
      loc.list[loc.idx] = row;
    }
    healTree(doc);
    if (doc.boardMode === "a4" && maxHorizontalCols(doc.blocks) >= 2) doc.boardMode = "auto";
    sheetState.activeBlockId = nb.id;
    touchDoc(doc);
    return nb.id;
  }

  function splitPaneHorizontal(doc, bid, incomingBlk = null, side = "bottom") {
    const loc = findBlockLoc(doc, bid);
    if (!loc) return null;
    const orig = loc.block;
    const nb = incomingBlk || makeBlockByType("text");
    if (loc.parentType === "colstack" && loc.parent) {
      const insertAt = side === "top" ? loc.idx : loc.idx + 1;
      loc.parent.items.splice(insertAt, 0, nb);
      loc.parent.heights = defaultStackHeights(loc.parent.items.length);
    } else if (loc.parentType === "row") {
      const items = side === "top" ? [nb, orig] : [orig, nb];
      const stack = { id: uid("stk"), type: "colstack", heights: [6, 6], items };
      loc.list[loc.idx] = stack;
    } else {
      const insertAt = side === "top" ? loc.idx : loc.idx + 1;
      loc.list.splice(insertAt, 0, nb);
    }
    healTree(doc);
    sheetState.activeBlockId = nb.id;
    touchDoc(doc);
    return nb.id;
  }

  function expandBoardEdge(doc, dir, incomingBlk = null) {
    const nb = incomingBlk || makeBlockByType("text");
    doc.blocks = Array.isArray(doc.blocks) ? doc.blocks : [];
    if (dir === "top") {
      doc.blocks.unshift(nb);
    } else if (dir === "bottom") {
      doc.blocks.push(nb);
    } else if (dir === "left" || dir === "right") {
      if (doc.boardMode === "a4") doc.boardMode = "auto";
      if (doc.blocks.length === 1 && doc.blocks[0].type === "row" && doc.blocks[0].cols.length < 12) {
        const rootRow = doc.blocks[0];
        const prevLen = rootRow.cols.length;
        const prevW = normalizeRowWidths(rootRow.widths, prevLen, rootRow.ratio);
        if (dir === "left") {
          rootRow.cols.unshift(nb);
          rootRow.widths = prevLen < 3 ? defaultRowWidths(prevLen + 1) : normalizeRowWidths([4, ...prevW], prevLen + 1, null);
        } else {
          rootRow.cols.push(nb);
          rootRow.widths = prevLen < 3 ? defaultRowWidths(prevLen + 1) : normalizeRowWidths([...prevW, 4], prevLen + 1, null);
        }
        rootRow.ratio = rootRow.cols.length === 2 ? Math.round((rootRow.widths[0] / (rootRow.widths[0] + rootRow.widths[1])) * 100) / 100 : 0.5;
      } else {
        const existing =
          doc.blocks.length === 1
            ? doc.blocks[0]
            : { id: uid("stk"), type: "colstack", heights: defaultStackHeights(doc.blocks.length), items: doc.blocks.slice() };
        const cols = dir === "left" ? [nb, existing] : [existing, nb];
        doc.blocks = [{ id: uid("row"), type: "row", ratio: 0.5, widths: [6, 6], cols }];
      }
    }
    healTree(doc);
    sheetState.activeBlockId = nb.type === "row" ? nb.cols[0].id : nb.id;
    touchDoc(doc);
    return nb.id;
  }

  function addColumnToRow(doc, rowId) {
    const loc = findBlockLoc(doc, rowId);
    const row = loc?.block;
    if (!row || row.type !== "row" || !Array.isArray(row.cols) || row.cols.length >= 12) return null;
    const nb = makeBlockByType("text");
    const prevLen = row.cols.length;
    const prevW = normalizeRowWidths(row.widths, prevLen, row.ratio);
    row.cols.push(nb);
    row.widths = row.cols.length <= 4 ? defaultRowWidths(row.cols.length) : normalizeRowWidths([...prevW, 4], row.cols.length, null);
    row.ratio = row.cols.length === 2 ? Math.round((row.widths[0] / (row.widths[0] + row.widths[1])) * 100) / 100 : 0.5;
    if (maxHorizontalCols(doc.blocks) >= 4) doc.boardMode = "board";
    healTree(doc);
    sheetState.activeBlockId = nb.id;
    touchDoc(doc);
    return nb.id;
  }

  function removeColumnFromRow(doc, rowId, colIdx) {
    const loc = findBlockLoc(doc, rowId);
    const row = loc?.block;
    if (!row || row.type !== "row" || !Array.isArray(row.cols)) return;
    if (colIdx < 0 || colIdx >= row.cols.length) return;
    row.cols.splice(colIdx, 1);
    if (Array.isArray(row.widths) && row.widths.length > colIdx) row.widths.splice(colIdx, 1);
    if (row.cols.length >= 2) {
      row.widths = row.cols.length <= 4 ? defaultRowWidths(row.cols.length) : normalizeRowWidths(row.widths, row.cols.length, null);
      row.ratio = row.cols.length === 2 ? Math.round((row.widths[0] / (row.widths[0] + row.widths[1])) * 100) / 100 : 0.5;
    }
    healTree(doc);
    touchDoc(doc);
  }

  function detachBlockById(doc, bid) {
    const loc = findBlockLoc(doc, bid);
    if (!loc) return null;
    const [detached] = loc.list.splice(loc.idx, 1);
    if (loc.parentType === "row" && loc.parent) {
      if (Array.isArray(loc.parent.widths) && loc.parent.widths.length > loc.idx) loc.parent.widths.splice(loc.idx, 1);
      if (loc.parent.cols.length >= 2 && loc.parent.cols.length <= 4) loc.parent.widths = defaultRowWidths(loc.parent.cols.length);
    } else if (loc.parentType === "colstack" && loc.parent) {
      if (Array.isArray(loc.parent.heights) && loc.parent.heights.length > loc.idx) loc.parent.heights.splice(loc.idx, 1);
      if (loc.parent.items.length >= 2 && loc.parent.items.length <= 4) loc.parent.heights = defaultStackHeights(loc.parent.items.length);
    }
    healTree(doc);
    return detached;
  }

  function deleteNodeById(doc, bid) {
    const detached = detachBlockById(doc, bid);
    if (!detached) return false;
    if (sheetState.activeMathBlockId === bid) sheetState.activeMathBlockId = null;
    if (sheetState.moveBlkId === bid) sheetState.moveBlkId = null;
    touchDoc(doc);
    return true;
  }

  function cloneBlockWithFreshIds(blk) {
    if (!blk || typeof blk !== "object") return makeBlockByType("text");
    const copy = JSON.parse(JSON.stringify(blk));
    const reId = (node) => {
      if (!node || typeof node !== "object") return;
      node.id = uid(node.type === "row" ? "row" : node.type === "colstack" ? "stk" : "blk");
      if (Array.isArray(node.cols)) node.cols.forEach(reId);
      if (Array.isArray(node.items) && node.type === "colstack") node.items.forEach(reId);
    };
    reId(copy);
    return copy;
  }

  function transferBlockToSheet(srcDoc, blockId, targetDocId, { copy = false } = {}) {
    if (!srcDoc || !blockId) return false;
    const loc = findBlockLoc(srcDoc, blockId);
    if (!loc || !loc.block) return false;

    let targetDoc = null;
    let createdNew = false;
    if (targetDocId === "__new__") {
      const seedTitle =
        loc.block.type === "quote" && loc.block.title
          ? String(loc.block.title).slice(0, 60)
          : loc.block.type === "heading"
          ? htmlToPlainText(loc.block.html).slice(0, 60)
          : "";
      targetDoc = createBlankSheet(seedTitle, srcDoc.folder || "");
      sheetState.docs.unshift(targetDoc);
      createdNew = true;
    } else {
      targetDoc = sheetState.docs.find((d) => d.id === targetDocId);
    }
    if (!targetDoc || targetDoc.id === srcDoc.id) return false;

    const cloned = cloneBlockWithFreshIds(loc.block);
    targetDoc.blocks = Array.isArray(targetDoc.blocks) ? targetDoc.blocks : [];
    if (targetDoc.blocks.length === 1 && isBlockEmpty(targetDoc.blocks[0])) {
      targetDoc.blocks[0] = cloned;
    } else {
      targetDoc.blocks.push(cloned);
    }
    healTree(targetDoc);
    targetDoc.updatedAt = Date.now();

    if (!copy) {
      detachBlockById(srcDoc, blockId);
      srcDoc.updatedAt = Date.now();
    }
    sheetState.moveBlkId = null;
    persistSheets();
    renderSheet();
    const targetName = (targetDoc.title || "").trim() || (createdNew ? T("Neues Blatt", "New sheet") : T("Unbenanntes Blatt", "Untitled sheet"));
    sheetState.bridge?.toast?.(
      copy
        ? T(`Block nach „${targetName}“ kopiert`, `Block copied to “${targetName}”`)
        : T(`Block nach „${targetName}“ verschoben`, `Block moved to “${targetName}”`)
    );
    return true;
  }

  function renderMoveToSheetPop(blockId, curDoc) {
    if (sheetState.moveBlkId !== blockId) return "";
    const others = sheetState.docs
      .filter((d) => d.id !== curDoc.id)
      .slice()
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const rowsHtml = others.length
      ? others
          .slice(0, 14)
          .map((d) => {
            const label = (d.title || "").trim() || T("Unbenanntes Blatt", "Untitled sheet");
            const folderTag = d.folder ? `<span class="sh-move-folder mono">${esc(d.folder)}</span>` : "";
            return `<div class="sh-move-row">
              <button type="button" class="sh-move-target" data-sh-send-blk="move::${esc(blockId)}::${esc(d.id)}" title="${T("Block in dieses Blatt verschieben", "Move block to this sheet")}">${folderTag}<span class="sh-move-name">${esc(label)}</span></button>
              <button type="button" class="sh-move-copy mono" data-sh-send-blk="copy::${esc(blockId)}::${esc(d.id)}" title="${T("Kopie in dieses Blatt senden", "Send a copy to this sheet")}">${T("Kopie", "Copy")}</button>
            </div>`;
          })
          .join("")
      : `<div class="sh-move-empty">${T("Noch kein anderes Blatt vorhanden.", "No other sheets yet.")}</div>`;
    return `<div class="sh-move-pop" data-sh-move-pop="${esc(blockId)}" role="menu" aria-label="${T("Block in anderes Blatt senden", "Send block to another sheet")}">
      <div class="sh-move-head mono">${T("IN BLATT SENDEN", "SEND TO SHEET")}</div>
      <div class="sh-move-list">${rowsHtml}</div>
      <div class="sh-move-row is-new">
        <button type="button" class="sh-move-target" data-sh-send-blk="move::${esc(blockId)}::__new__">${T("+ Neues Blatt (verschieben)", "+ New sheet (move)")}</button>
        <button type="button" class="sh-move-copy mono" data-sh-send-blk="copy::${esc(blockId)}::__new__">${T("Kopie", "Copy")}</button>
      </div>
    </div>`;
  }

  function swapPaneWithSibling(doc, bid) {
    const loc = findBlockLoc(doc, bid);
    if (!loc || !loc.list || loc.list.length < 2) return false;
    const nextIdx = (loc.idx + 1) % loc.list.length;
    const tmp = loc.list[loc.idx];
    loc.list[loc.idx] = loc.list[nextIdx];
    loc.list[nextIdx] = tmp;
    if (loc.parentType === "row" && Array.isArray(loc.parent.widths) && loc.parent.widths.length === loc.list.length) {
      const tw = loc.parent.widths[loc.idx];
      loc.parent.widths[loc.idx] = loc.parent.widths[nextIdx];
      loc.parent.widths[nextIdx] = tw;
      loc.parent.ratio = loc.list.length === 2 ? Math.round((loc.parent.widths[0] / (loc.parent.widths[0] + loc.parent.widths[1])) * 100) / 100 : 0.5;
    } else if (loc.parentType === "colstack" && Array.isArray(loc.parent.heights) && loc.parent.heights.length === loc.list.length) {
      const th = loc.parent.heights[loc.idx];
      loc.parent.heights[loc.idx] = loc.parent.heights[nextIdx];
      loc.parent.heights[nextIdx] = th;
    }
    touchDoc(doc);
    return true;
  }

  function movePaneInParent(doc, bid, delta) {
    const step = delta < 0 ? -1 : 1;
    const loc = findBlockLoc(doc, bid);
    if (!loc || !loc.list || loc.list.length < 2) return false;
    const to = loc.idx + step;
    if (to < 0 || to >= loc.list.length) return false;
    const tmp = loc.list[loc.idx];
    loc.list[loc.idx] = loc.list[to];
    loc.list[to] = tmp;
    if (loc.parentType === "row" && Array.isArray(loc.parent.widths) && loc.parent.widths.length === loc.list.length) {
      const tw = loc.parent.widths[loc.idx];
      loc.parent.widths[loc.idx] = loc.parent.widths[to];
      loc.parent.widths[to] = tw;
      loc.parent.ratio = loc.list.length === 2 ? Math.round((loc.parent.widths[0] / (loc.parent.widths[0] + loc.parent.widths[1])) * 100) / 100 : 0.5;
    } else if (loc.parentType === "colstack" && Array.isArray(loc.parent.heights) && loc.parent.heights.length === loc.list.length) {
      const th = loc.parent.heights[loc.idx];
      loc.parent.heights[loc.idx] = loc.parent.heights[to];
      loc.parent.heights[to] = th;
    }
    touchDoc(doc);
    return true;
  }

  function liftPaneOutToRoot(doc, bid) {
    const loc = findBlockLoc(doc, bid);
    if (!loc || loc.parentType === "root") return false;
    const topIdx = Math.max(0, Number(loc.rowIdx || 0));
    const detached = detachBlockById(doc, bid);
    if (!detached) return false;
    const insertAt = Math.min(doc.blocks.length, topIdx + 1);
    doc.blocks.splice(insertAt, 0, detached);
    healTree(doc);
    sheetState.activeBlockId = detached.type === "row" ? detached.cols[0].id : detached.id;
    touchDoc(doc);
    return true;
  }

  function addPaneToColstack(doc, stackId) {
    const stack = findBlockLoc(doc, stackId)?.block;
    if (!stack || stack.type !== "colstack" || !Array.isArray(stack.items) || stack.items.length >= 12) return null;
    const nb = makeBlockByType("text");
    stack.items.push(nb);
    const n = stack.items.length;
    stack.heights = n <= 4 ? defaultStackHeights(n) : normalizeStackHeights([...(stack.heights || []), 4], n);
    sheetState.activeBlockId = nb.id;
    touchDoc(doc);
    return nb.id;
  }

  function rotateColstack(doc, stackId) {
    const stack = findBlockLoc(doc, stackId)?.block;
    if (!stack || stack.type !== "colstack" || !Array.isArray(stack.items) || stack.items.length < 2) return false;
    const h = normalizeStackHeights(stack.heights, stack.items.length);
    if (stack.items.length === 2) {
      stack.items.reverse();
      stack.heights = h.slice().reverse();
    } else {
      stack.items.push(stack.items.shift());
      h.push(h.shift());
      stack.heights = h;
    }
    touchDoc(doc);
    return true;
  }

  function placeBlockAtTarget(doc, incomingBlk, targetBlockId, zone = "bottom", { moveSourceId = null } = {}) {
    if (!incomingBlk) return false;
    if (moveSourceId && moveSourceId === targetBlockId) return false;
    if (moveSourceId && targetBlockId) {
      const srcLoc = findBlockLoc(doc, moveSourceId);
      if (srcLoc && isDescendantOf(srcLoc.block, targetBlockId)) return false;
    }

    let blk = incomingBlk;
    if (moveSourceId) {
      const detached = detachBlockById(doc, moveSourceId);
      if (!detached) return false;
      blk = detached;
    }

    doc.blocks = Array.isArray(doc.blocks) ? doc.blocks : [];
    const loc = targetBlockId ? findBlockLoc(doc, targetBlockId) : null;
    if (!loc) {
      const onlyEmpty = doc.blocks.length === 1 && isBlockEmpty(doc.blocks[0]);
      if (onlyEmpty) doc.blocks[0] = blk;
      else doc.blocks.push(blk);
      healTree(doc);
      sheetState.activeBlockId = blk.type === "row" ? blk.cols[0].id : blk.id;
      touchDoc(doc);
      return true;
    }

    // 4-edge BSP tiling on ANY leaf or container at ANY nesting depth!
    if ((zone === "left" || zone === "right") && blk.type !== "divider" && loc.block.type !== "divider") {
      if (loc.parentType === "row" && loc.parent && loc.parent.cols.length < 12 && blk.type !== "row") {
        const insertAt = zone === "left" ? loc.idx : loc.idx + 1;
        loc.parent.cols.splice(insertAt, 0, blk);
        const n = loc.parent.cols.length;
        loc.parent.widths = n <= 4 ? defaultRowWidths(n) : normalizeRowWidths([...(loc.parent.widths || []), 4], n, null);
        loc.parent.ratio = n === 2 ? Math.round((loc.parent.widths[0] / (loc.parent.widths[0] + loc.parent.widths[1])) * 100) / 100 : 0.5;
      } else {
        const cols = zone === "left" ? [blk, loc.block] : [loc.block, blk];
        loc.list[loc.idx] = { id: uid("row"), type: "row", ratio: 0.5, widths: [6, 6], cols };
      }
      healTree(doc);
      if (maxHorizontalCols(doc.blocks) >= 4) doc.boardMode = "board";
      sheetState.activeBlockId = blk.type === "row" ? blk.cols[0].id : blk.id;
      touchDoc(doc);
      return true;
    }

    // Top / Bottom drop: inside a row column -> splits THAT column into a colstack! Inside colstack or root -> inserts above/below!
    if (loc.parentType === "row" && loc.block.type !== "row") {
      const items = zone === "top" ? [blk, loc.block] : [loc.block, blk];
      loc.list[loc.idx] = { id: uid("stk"), type: "colstack", heights: [6, 6], items };
    } else if (loc.parentType === "colstack" && loc.parent) {
      const insertAt = zone === "top" ? loc.idx : loc.idx + 1;
      loc.parent.items.splice(insertAt, 0, blk);
      loc.parent.heights = defaultStackHeights(loc.parent.items.length);
    } else {
      const targetRowIdx = loc.parentType === "root" ? loc.idx : loc.rowIdx;
      const insertIdx = zone === "top" || zone === "left" ? targetRowIdx : targetRowIdx + 1;
      doc.blocks.splice(insertIdx, 0, blk);
    }
    healTree(doc);
    sheetState.activeBlockId = blk.type === "row" ? blk.cols[0].id : blk.id;
    touchDoc(doc);
    return true;
  }

  function unsplitRow(doc, rowId) {
    const loc = findBlockLoc(doc, rowId);
    const row = loc?.block;
    if (!loc || !row || row.type !== "row" || !Array.isArray(row.cols)) return;
    const leaves = [];
    walkLeafBlocks([row], (leaf) => leaves.push(leaf));
    const kept = leaves.filter((c) => !isBlockEmpty(c));
    const replacement = kept.length ? kept : [leaves[0] || makeBlockByType("text")];
    if (loc.parentType === "root") {
      loc.list.splice(loc.idx, 1, ...replacement);
    } else if (loc.parentType === "colstack") {
      loc.list.splice(loc.idx, 1, ...replacement);
      loc.parent.heights = defaultStackHeights(loc.list.length);
    } else {
      loc.list[loc.idx] = replacement.length === 1 ? replacement[0] : { id: uid("stk"), type: "colstack", heights: defaultStackHeights(replacement.length), items: replacement };
    }
    healTree(doc);
    sheetState.activeBlockId = replacement[0].id;
    touchDoc(doc);
  }

  function convertBlockKind(doc, blockId, targetKind) {
    const loc = findBlockLoc(doc, blockId);
    if (!loc || loc.block.type === "row" || loc.block.type === "colstack") return;
    const cur = loc.block;
    const carryHtml =
      cur.type === "list"
        ? (cur.items || []).filter(Boolean).join("<br />")
        : cur.html || "";
    let nextBlk;
    if (targetKind === "h1" || targetKind === "h2" || targetKind === "h3") {
      nextBlk = { id: cur.id, type: "heading", level: Number(targetKind[1]), html: carryHtml };
    } else if (targetKind === "ul" || targetKind === "ol") {
      const items = cur.type === "list"
        ? cur.items
        : carryHtml ? carryHtml.split(/<br\s*\/?>/i).map((s) => s.trim()).filter(Boolean) : [""];
      nextBlk = { id: cur.id, type: "list", ordered: targetKind === "ol", items: items.length ? items : [""] };
    } else if (targetKind === "callout") {
      nextBlk = { id: cur.id, type: "callout", html: carryHtml };
    } else if (targetKind === "math") {
      nextBlk = { id: cur.id, type: "math", tex: htmlToPlainText(carryHtml), caption: "" };
      sheetState.activeMathBlockId = cur.id;
    } else if (targetKind === "image") {
      nextBlk = { id: cur.id, type: "image", url: "", caption: htmlToPlainText(carryHtml) };
    } else {
      nextBlk = { id: cur.id, type: "text", html: carryHtml };
    }
    loc.list[loc.idx] = nextBlk;
    touchDoc(doc);
  }

  function makeQuoteBlockFromCard(card, preset = "default") {
    const media = getCardMediaInfo(card);
    const firstText =
      (media.cleanBody || card.body || "").trim() ||
      (Array.isArray(card.blocks) && card.blocks.find((b) => b.type === "text" || b.type === "quote")?.text) ||
      media.cleanTitle ||
      card.title ||
      "";
    const safeUrl = media.originUrl || card.archiveUrl || card.externalUrl || card.url || "";
    const hasImg = !!media.imageUrl;
    const hasAud = !!media.hasAudio;
    const titleTxt = media.cleanTitle || card.title || "";
    let showImage = hasImg;
    let showTitle = !!titleTxt;
    let showText = true;
    let showAudio = hasAud;
    if (preset === "image" && hasImg) {
      showImage = true;
      showTitle = false;
      showText = false;
      showAudio = false;
    } else if (preset === "audio" && hasAud) {
      showImage = false;
      showTitle = !!titleTxt;
      showText = false;
      showAudio = true;
    } else if (preset === "text") {
      showImage = false;
      showTitle = !!titleTxt;
      showText = true;
      showAudio = false;
    }
    const excerptStr = String(firstText).slice(0, 420);
    const imgStr = media.imageUrl || "";
    return {
      id: uid("blk"),
      type: "quote",
      cardId: card.id,
      cid: card.cid || "",
      author: media.author || card.author || card.cluster || T("Quelle", "Source"),
      cluster: card.cluster || "",
      title: titleTxt,
      origTitle: titleTxt,
      url: safeUrl,
      excerpt: excerptStr,
      contextText: "",
      accessedAt: new Date().toISOString().slice(0, 10),
      doi: extractCardDoi(card),
      origExcerpt: excerptStr,
      imageUrl: imgStr,
      origImageUrl: imgStr,
      audioUrl: media.audioUrl || "",
      blobCid: media.blobCid || null,
      archiveIdentifier: media.archiveIdentifier || null,
      audioEmbedUrl: media.audioEmbedUrl || null,
      audioProvider: media.audioProvider || null,
      adapterId: media.adapterId || null,
      trackId: media.trackId || null,
      audioLabel: media.audioLabel || "",
      durationSec: media.durationSec || 0,
      showImage,
      showTitle,
      showText,
      showAudio,
      noteHtml: "",
    };
  }

  function citeCardIntoActiveSheet(card, preset = "default") {
    if (!card) return;
    const doc = activeDoc();
    const blk = makeQuoteBlockFromCard(card, preset);
    // If cursor is currently inside an EMPTY nested pane, drop the cited card straight into that pane!
    const activeLoc = sheetState.activeBlockId ? findBlockLoc(doc, sheetState.activeBlockId) : null;
    if (activeLoc && activeLoc.parentType !== "root" && isBlockEmpty(activeLoc.block)) {
      activeLoc.list[activeLoc.idx] = blk;
      sheetState.activeBlockId = blk.id;
      touchDoc(doc);
    } else {
      const onlyEmpty = doc.blocks.length === 1 && isBlockEmpty(doc.blocks[0]);
      if (onlyEmpty) {
        doc.blocks.unshift(blk);
        sheetState.activeBlockId = blk.id;
        touchDoc(doc);
      } else {
        insertBlockAfter(doc, sheetState.activeBlockId, blk);
      }
    }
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
        T(`Ausschnitt [${hit ? hit.num : cites.length}] ins Blatt übernommen`, `Clip [${hit ? hit.num : cites.length}] added to sheet`)
      );
    }
  }

  function findQuoteLocation(cardId, excerptText = "") {
    const cid = String(cardId || "").trim();
    const needle = String(excerptText || "").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 72);
    let fallback = null;
    for (const d of sheetState.docs || []) {
      const cites = collectCitations(d);
      for (const item of cites) {
        const b = item.block;
        if (!b || b.type !== "quote") continue;
        const sameCard = !!(cid && b.cardId === cid);
        const exLow = String(b.excerpt || b.origExcerpt || "").replace(/\s+/g, " ").trim().toLowerCase();
        const sameText = !!(needle && needle.length >= 6 && exLow && (exLow.includes(needle) || needle.includes(exLow.slice(0, 48))));
        if (sameCard && sameText) {
          return { docId: d.id, blockId: b.id, docTitle: String(d.title || "").trim() || T("Ohne Titel", "Untitled") };
        }
        if ((sameCard || sameText) && !fallback) {
          fallback = { docId: d.id, blockId: b.id, docTitle: String(d.title || "").trim() || T("Ohne Titel", "Untitled") };
        }
      }
    }
    return fallback;
  }

  function openSheetAtBlock(docId, blockId = null) {
    if (docId && sheetState.docs.some((d) => d.id === docId)) {
      sheetState.activeId = docId;
      persistSheets();
    }
    if (blockId) sheetState.activeBlockId = blockId;
    sheetState.viewMode = "write";
    renderSheet();
    if (blockId) {
      setTimeout(() => {
        const el = document.querySelector(`#sheet-workspace [data-sh-block="${CSS.escape(blockId)}"]`);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.classList.add("is-jump-pulse");
          setTimeout(() => el.classList.remove("is-jump-pulse"), 1600);
        }
      }, 60);
    }
  }

  function listDocsSummary() {
    const cur = activeDoc();
    const sorted = [...sheetState.docs]
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 12)
      .map((d) => ({
        id: d.id,
        title: String(d.title || "").trim(),
        folder: String(d.folder || "").trim(),
      }));
    return { activeId: cur ? cur.id : null, activeTitle: cur ? String(cur.title || "").trim() : "", docs: sorted };
  }

  function citePassageIntoActiveSheet(card, { excerpt = "", contextText = "", blockIndex = 0, targetDocId = null, audioClip = null } = {}) {
    if (!card) return null;
    const cleanEx = String(excerpt || audioClip?.label || card.title || "").replace(/\s+/g, " ").trim().slice(0, 480);
    if (!cleanEx && !audioClip) return null;
    let doc = activeDoc();
    if (targetDocId === "__new__") {
      const freshTitle = String(card.title || "").trim().slice(0, 48);
      const fresh = createBlankSheet(freshTitle ? `${T("Notizen", "Notes")}: ${freshTitle}` : "");
      sheetState.docs.unshift(fresh);
      sheetState.activeId = fresh.id;
      doc = fresh;
    } else if (targetDocId) {
      const found = sheetState.docs.find((d) => d.id === targetDocId);
      if (found) {
        sheetState.activeId = found.id;
        doc = found;
      }
    }
    const blk = makeQuoteBlockFromCard(card, audioClip ? "audio" : "text");
    blk.excerpt = cleanEx;
    blk.origExcerpt = cleanEx;
    const cleanCtx = String(contextText || "").replace(/\s+/g, " ").trim().slice(0, 800);
    blk.contextText = cleanCtx.length > cleanEx.length + 10 ? cleanCtx : "";
    blk.accessedAt = new Date().toISOString().slice(0, 10);
    blk.doi = extractCardDoi(card);
    blk.blockIndex = Number(blockIndex || 0);
    blk.showImage = false;
    if (audioClip) {
      blk.showAudio = true;
      blk.audioLabel = audioClip.label || blk.audioLabel || card.title || "Audio";
      if (audioClip.audioUrl) blk.audioUrl = audioClip.audioUrl;
      if (audioClip.blobCid) blk.blobCid = audioClip.blobCid;
      if (audioClip.archiveIdentifier) blk.archiveIdentifier = audioClip.archiveIdentifier;
      if (audioClip.audioEmbedUrl) blk.audioEmbedUrl = audioClip.audioEmbedUrl;
      if (audioClip.audioProvider) blk.audioProvider = audioClip.audioProvider;
      if (audioClip.adapterId) blk.adapterId = audioClip.adapterId;
      if (audioClip.trackId) blk.trackId = audioClip.trackId;
      blk.audioStartSec = Number(audioClip.startSec || 0);
      blk.audioEndSec = Number(audioClip.endSec || audioClip.durationSec || 0);
      blk.durationSec = Number(audioClip.durationSec || blk.durationSec || 30);
    } else {
      blk.showAudio = false;
    }
    blk.showTitle = !!(blk.title || "").trim();
    blk.showText = true;

    const onlyEmpty = doc.blocks.length === 1 && isBlockEmpty(doc.blocks[0]);
    if (onlyEmpty) {
      doc.blocks = [blk, makeBlockByType("text")];
    } else {
      doc.blocks.push(blk);
    }
    sheetState.activeBlockId = blk.id;
    let added = 0;
    for (const tg of card.tags || []) {
      if (added >= 2) break;
      if (addTagToDoc(doc, tg)) added++;
    }
    touchDoc(doc);
    if (document.body.dataset.appMode === "sheet") renderSheet();
    const cites = collectCitations(doc);
    const hit = cites.find((c) => c.block.id === blk.id);
    return {
      num: hit ? hit.num : cites.length,
      blockId: blk.id,
      docId: doc.id,
      docTitle: String(doc.title || "").trim() || T("Ohne Titel", "Untitled"),
    };
  }

  function startReplySheetForCard(card) {
    if (!card) return;
    const author = card.author || card.cluster || T("Autor", "Author");
    const firstSnip = String(card.body || card.title || "").trim().slice(0, 160);
    const quoteBlk = makeQuoteBlockFromCard(card);
    const replyText = makeBlockByType("text");
    const nd = {
      ...createBlankSheet(""),
      title: "",
      replyTo: {
        baseId: card.baseId || card.id,
        cid: card.cid || "",
        author,
        title: card.title || "",
        passage: firstSnip,
      },
      tags: [...(card.tags || []).slice(0, 3)],
      blocks: [
        { id: uid("row"), type: "row", ratio: 0.42, widths: [5, 7], cols: [quoteBlk, replyText] },
      ],
    };
    sheetState.docs.unshift(nd);
    sheetState.activeId = nd.id;
    sheetState.activeBlockId = replyText.id;
    sheetState.viewMode = "write";
    sheetState.railTab = "cards";
    sheetState.mobileRailOpen = false;
    persistSheets();
    renderSheet();
    focusBlockEditable(replyText.id, false);
  }

  function openCanvasCardInSheet(card) {
    if (!card) return;
    const myPubId = window.FEED_SOCIAL?.getIdentitySync?.()?.pubId || "";
    const isOwnRelay = Boolean(
      card.isSocialRelayPost &&
      !card.socialBurner &&
      card.socialPostId &&
      card.socialPubId &&
      myPubId &&
      String(card.socialPubId).toLowerCase() === String(myPubId).toLowerCase()
    );
    // 1. If an existing Sheet is linked to this card (or to this own signed Relay post), open it right back!
    const existing = sheetState.docs.find(
      (d) =>
        (card.sheetDocId && d.id === card.sheetDocId) ||
        d.publishedCardId === card.id ||
        (isOwnRelay &&
          ((d.portfolioPub && d.portfolioPub.postId === card.socialPostId) ||
            (d.relayPostId && d.relayPostId === card.socialPostId)))
    );
    if (existing) {
      sheetState.activeId = existing.id;
      sheetState.viewMode = "write";
      persistSheets();
      renderSheet();
      return;
    }
    // 2. Convert canvas BSP/local card panes or blocks cleanly into a linked Sheet!
    const blocks = [];
    const paneToBlock = (p) => {
      if (!p) return makeBlockByType("text");
      if (p.kind === "heading") return { id: uid("blk"), type: "heading", level: 2, html: esc(p.text || "") };
      const resolvedImgUrl =
        p.imageUrl ||
        p.blobUrl ||
        ((p.imageBlobCid || (p.kind === "image" ? p.blobCid : null)) && sheetState.bridge?.getBlobUrl?.(p.imageBlobCid || p.blobCid)) ||
        "";
      if (p.kind === "image" && resolvedImgUrl) {
        return {
          id: uid("blk"),
          type: "image",
          url: resolvedImgUrl,
          caption: p.caption || p.text || p.originTitle || "",
          frame: "auto",
          focalX: 50,
          focalY: 50,
          zoom: 1,
          pins: [],
        };
      }
      const audCid = p.audioBlobCid || (p.kind === "audio" ? p.blobCid : null) || null;
      if (p.kind === "audio" && (p.audioUrl || audCid || p.audioEmbedUrl || p.archiveIdentifier || p.audioLabel || p.sourceUrl)) {
        return {
          id: uid("blk"),
          type: "quote",
          cardId: p.originBaseId || card.id || "",
          cid: p.originCid || card.cid || "",
          author: p.originAuthor || card.author || "",
          title: p.audioLabel || p.originTitle || card.title || "Audio",
          origTitle: p.audioLabel || p.originTitle || card.title || "Audio",
          url: p.originUrl || p.sourceUrl || "",
          excerpt: "",
          origExcerpt: "",
          audioUrl: p.audioUrl || "",
          blobCid: audCid,
          archiveIdentifier: p.archiveIdentifier || null,
          audioEmbedUrl: p.audioEmbedUrl || null,
          audioProvider: p.audioProvider || p.adapterId || null,
          adapterId: p.adapterId || null,
          trackId: p.trackId || null,
          sourceUrl: p.sourceUrl || p.originUrl || "",
          audioLabel: p.audioLabel || p.originTitle || card.title || "Audio",
          durationSec: Number(p.durationSec || 30),
          peaks: Array.isArray(p.peaks) ? p.peaks.slice(0, 24) : null,
          synthPreset: p.synthPreset || "tape",
          showImage: false,
          showTitle: true,
          showText: false,
          showAudio: true,
          noteHtml: "",
        };
      }
      if (p.kind === "link") {
        const lUrl = /^https?:\/\//i.test(p.originUrl || "") ? p.originUrl : "";
        const lTitle = (p.text || p.originTitle || lUrl || T("Link", "Link")).trim();
        return {
          id: uid("blk"),
          type: "quote",
          cardId: p.originBaseId || "",
          cid: p.originCid || "",
          author: p.originAuthor || "",
          title: lTitle,
          origTitle: lTitle,
          url: lUrl,
          excerpt: p.text && p.originTitle && p.text !== p.originTitle ? p.text : "",
          imageUrl: p.originImageUrl || "",
          showImage: !!p.originImageUrl,
          showTitle: true,
          showText: !!(p.text && p.originTitle && p.text !== p.originTitle),
          showAudio: false,
          noteHtml: "",
        };
      }
      if (p.kind === "quote") {
        return {
          id: uid("blk"), type: "quote", cardId: p.originBaseId || "", cid: p.originCid || "",
          author: p.originAuthor || p.cite || T("Zitat", "Quote"), title: p.originTitle || "",
          url: p.originUrl || "", excerpt: p.text || "", noteHtml: "",
        };
      }
      return { id: uid("blk"), type: "text", html: legacyMarkdownToCleanHtml(p.text || "") };
    };
    if (card.layout && card.layout.root) {
      const bspToSheetNode = (n) => {
        if (!n) return makeBlockByType("text");
        if (n.dir && n.a && n.b) {
          const r = Math.max(0.18, Math.min(0.82, Number(n.ratio || 0.5)));
          const wA = Math.max(2, Math.min(10, Math.round(r * 12)));
          const wB = 12 - wA;
          const childA = bspToSheetNode(n.a);
          const childB = bspToSheetNode(n.b);
          if (n.dir === "h") {
            return { id: uid("row"), type: "row", ratio: wA / 12, widths: [wA, wB], cols: [childA, childB] };
          }
          return { id: uid("stk"), type: "colstack", heights: [wA, wB], items: [childA, childB] };
        }
        return paneToBlock(n);
      };
      const converted = bspToSheetNode(card.layout.root);
      if (converted.type === "colstack" && Array.isArray(converted.items)) blocks.push(...converted.items);
      else blocks.push(converted);
    } else if (Array.isArray(card.blocks) && card.blocks.length) {
      for (const b of card.blocks) {
        if (b.type === "audio") {
          blocks.push({
            id: uid("blk"),
            type: "quote",
            cardId: card.id || "",
            cid: card.cid || "",
            author: card.author || "",
            title: b.label || card.title || "Audio",
            origTitle: b.label || card.title || "Audio",
            url: b.sourceUrl || "",
            excerpt: "",
            audioUrl: b.audioUrl || "",
            blobCid: b.blobCid || null,
            adapterId: b.adapterId || null,
            trackId: b.trackId || null,
            sourceUrl: b.sourceUrl || "",
            audioLabel: b.label || card.title || "Audio",
            durationSec: Number(b.durationSec || 30),
            synthPreset: b.synthPreset || "tape",
            showImage: false,
            showTitle: true,
            showText: false,
            showAudio: true,
            noteHtml: "",
          });
        } else if (b.type === "image" && (b.imageUrl || b.url)) blocks.push({ id: uid("blk"), type: "image", url: b.imageUrl || b.url, caption: b.caption || "" });
        else if (b.type === "quote") blocks.push({ id: uid("blk"), type: "quote", author: b.cite || "", title: "", excerpt: b.text || "", noteHtml: "" });
        else if (b.text) blocks.push({ id: uid("blk"), type: "text", html: legacyMarkdownToCleanHtml(b.text) });
      }
    } else if (card.body) {
      blocks.push({ id: uid("blk"), type: "text", html: legacyMarkdownToCleanHtml(card.body) });
    }
    if (card.coverImage && !blocks.some((b) => b && b.type === "image" && b.url === card.coverImage)) {
      blocks.unshift({
        id: uid("blk"),
        type: "image",
        url: card.coverImage,
        caption: "",
        frame: "auto",
        focalX: 50,
        focalY: 50,
        zoom: 1,
        pins: [],
      });
    }
    if (!blocks.length) blocks.push(makeBlockByType("text"));

    const spList = sheetState.bridge?.getContext?.()?.spaces || [];
    const curSpId = getActiveFeedSpaceId();
    const curSp = spList.find((s) => s && s.id === curSpId);
    const localBay =
      curSp && !curSp.isUserSpace
        ? curSp
        : spList.find((s) => s && s.id === "mein-tisch") || spList.find((s) => s && !s.isUserSpace) || null;
    const claimedStyle =
      card.cardStyle && typeof card.cardStyle === "object"
        ? normalizeSheetStyle({
            font: card.cardStyle.font || "modern",
            bg: card.cardStyle.bg || "",
            ink: card.cardStyle.ink || "",
            accent: card.cardStyle.accent || "",
          })
        : null;
    const nd = {
      ...createBlankSheet(card.title || ""),
      ...(localBay ? { spaceId: localBay.id } : {}),
      tags: [...(card.tags || [])],
      ...(card.geo ? { geo: { ...card.geo } } : {}),
      ...(claimedStyle ? { sheetStyle: claimedStyle } : {}),
      publishedCardId: isOwnRelay ? null : card.id,
      ...(isOwnRelay
        ? {
            portfolioPub: {
              postId: card.socialPostId,
              pubId: card.socialPubId,
              contentVis: card.socialContentVis || "all",
              mediaVis: card.socialMediaVis || card.socialContentVis || "all",
              nameVis: card.socialNameVis || (card.socialContentVis === "mutual" ? "mutual" : "all"),
              geoVis: card.geo ? (card.geoE2ee ? "mutual" : "all") : "mutual",
              friendGroup: "",
              e2ee: !!card.socialE2ee,
              publishedAt: Number(card.createdAt || Date.now()),
            },
          }
        : {}),
      blocks,
    };
    sheetState.docs.unshift(nd);
    sheetState.activeId = nd.id;
    sheetState.activeBlockId = blocks[0].id;
    sheetState.viewMode = "write";
    persistSheets();
    renderSheet();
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

  function focusBlockEditable(blockId, toEnd = true) {
    if (!blockId) return;
    requestAnimationFrame(() => {
      const blkEl = document.querySelector(`#sheet-workspace [data-sh-block="${CSS.escape(blockId)}"]`);
      if (!blkEl) return;
      const ed = blkEl.querySelector(".sh-rich-ed, textarea, input[type='url'], input[type='text']");
      if (!ed) return;
      if (ed.tagName === "TEXTAREA") autoSizeTextarea(ed);
      ed.focus();
      if (toEnd) {
        if (ed.isContentEditable) {
          try {
            const range = document.createRange();
            range.selectNodeContents(ed);
            range.collapse(false);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
          } catch {}
        } else if (typeof ed.setSelectionRange === "function") {
          const len = ed.value.length;
          try { ed.setSelectionRange(len, len); } catch {}
        }
      }
    });
  }

  /* ==================== 7. FLOATING 0PX SELECTION FORMAT TOOLBAR ==================== */
  function hideFormatPopover() {
    sheetState.fmtPromptMode = null;
    sheetState.savedRange = null;
    const pop = document.getElementById("sh-fmt-pop");
    if (pop) pop.classList.add("hidden");
  }

  function positionFormatPopover() {
    const pop = document.getElementById("sh-fmt-pop");
    const host = document.getElementById("sheet-workspace");
    if (!pop || !host || sheetState.viewMode === "preview" || sheetState.fmtPromptMode) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) { pop.classList.add("hidden"); return; }
    const range = sel.getRangeAt(0);
    const anc = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
    const richEd = anc && anc.closest ? anc.closest("#sheet-workspace .sh-rich-ed") : null;
    if (!richEd) { pop.classList.add("hidden"); return; }
    const rect = range.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) { pop.classList.add("hidden"); return; }
    sheetState.savedRange = range.cloneRange();
    pop.classList.remove("hidden");
    const pw = pop.offsetWidth || 240;
    const left = Math.max(10, Math.min(window.innerWidth - pw - 10, rect.left + rect.width / 2 - pw / 2));
    const top = Math.max(48, rect.top - 40);
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function syncRichEditableToDoc(ed) {
    if (!ed) return;
    const doc = activeDoc();
    const loc = findBlockLoc(doc, ed.dataset.shBid);
    if (!loc) return;
    const blk = loc.block;
    const clean = sanitizeInlineHtml(ed.innerHTML);
    if (ed.dataset.shListIdx != null) {
      const idx = Number(ed.dataset.shListIdx);
      if (Array.isArray(blk.items)) blk.items[idx] = clean;
    } else if (ed.dataset.shField === "noteHtml") {
      blk.noteHtml = clean;
    } else {
      blk.html = clean;
    }
    touchDoc(doc);
    const st = document.querySelector("#sheet-workspace .sh-tb-stats");
    if (st) st.textContent = `${countWords(doc)} ${T("Wörter", "words")} · ${collectCitations(doc).length} ${T("Quellen", "sources")}`;
  }

  function restoreSavedRange() {
    if (!sheetState.savedRange) return null;
    const sel = window.getSelection();
    if (!sel) return null;
    sel.removeAllRanges();
    sel.addRange(sheetState.savedRange);
    const anc = sheetState.savedRange.commonAncestorContainer;
    const el = anc.nodeType === 1 ? anc : anc.parentElement;
    return el ? el.closest(".sh-rich-ed") : null;
  }

  function wrapSelectionWithTag(tagName, attrs = {}) {
    const ed = restoreSavedRange();
    if (!ed) return;
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (tagName === "strong") document.execCommand("bold", false);
    else if (tagName === "em") document.execCommand("italic", false);
    else if (tagName === "u") document.execCommand("underline", false);
    else if (tagName === "code") {
      const text = range.toString();
      if (!text) return;
      const code = document.createElement("code");
      code.textContent = text;
      range.deleteContents();
      range.insertNode(code);
    } else if (tagName === "a") {
      const href = String(attrs.href || "").trim();
      if (!/^(https?:\/\/|mailto:|#)/i.test(href)) return;
      const text = range.toString() || href;
      const a = document.createElement("a");
      a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = text;
      range.deleteContents();
      range.insertNode(a);
    } else if (tagName === "math") {
      const tex = String(attrs.tex || "").trim();
      if (!tex) return;
      const span = document.createElement("span");
      span.className = "sh-math-inline";
      span.setAttribute("contenteditable", "false");
      span.dataset.tex = tex;
      span.innerHTML = texToMathML(tex, false);
      range.deleteContents();
      range.insertNode(span);
      span.after(document.createTextNode("\u00A0"));
    } else if (tagName === "clear") {
      document.execCommand("removeFormat", false);
      document.execCommand("unlink", false);
    }
    syncRichEditableToDoc(ed);
  }

  /* ==================== 8. RENDERING ==================== */
  function renderLeftRail(doc, cites, queryRes) {
    const citedByCardId = new Map();
    for (const c of cites) {
      if (c.block.cardId && !citedByCardId.has(c.block.cardId)) citedByCardId.set(c.block.cardId, c.num);
    }
    const outline = collectOutline(doc);

    let bodyHtml = "";
    if (sheetState.railTab === "cards") {
      const scopeBtns = [
        ["all", T("Alle", "All"), queryRes.counts.all],
        ["open", T("Unbenutzt", "Unused"), queryRes.counts.open],
        ["saved", T("Gemerkt", "Saved"), queryRes.counts.saved],
        ["pinned", T("Pin", "Pinned"), queryRes.counts.pinned],
        ["own", T("Notizen", "Notes"), queryRes.counts.own],
      ]
        .map(
          ([k, lbl, n]) =>
            `<button type="button" class="sh-scope-btn ${sheetState.scope === k ? "active" : ""}" data-sh-scope="${k}" title="${k === "open" ? T("Gemerkt oder gepinnt, aber noch in keinem Blatt verwendet", "Saved or pinned, not yet cited in any sheet") : esc(lbl)}">${esc(lbl)} <span class="mono">${n}</span></button>`
        )
        .join("");

      const mediaCounts = queryRes.mediaCounts || { all: 0, image: 0, text: 0, audio: 0 };
      const mediaBtns = [
        ["all", T("Alle", "All"), mediaCounts.all],
        ["image", T("Bild", "Image"), mediaCounts.image],
        ["text", T("Text", "Text"), mediaCounts.text],
        ["audio", T("Audio", "Audio"), mediaCounts.audio],
      ]
        .map(
          ([k, lbl, n]) =>
            `<button type="button" class="sh-media-btn ${sheetState.mediaFilter === k ? "active" : ""}" data-sh-media-filter="${k}" title="${k === "image" ? T("Leuchttisch: nur Bilder anzeigen zum Rüberziehen", "Lightbox: show images only for dragging onto sheet") : esc(lbl)}">${esc(lbl)} <span class="mono">${n}</span></button>`
        )
        .join("");

      const spaceOpts = [
        `<option value="all"${sheetState.spaceId === "all" ? " selected" : ""}>${T("Alle Fächer & Sammlungen", "All bays & collections")}</option>`,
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

      let listHtml = "";
      if (!queryRes.filtered.length) {
        listHtml = `<div class="sh-db-empty">${T("Keine passenden Karten für diese Abfrage.", "No cards match this query.")}</div>`;
      } else if (sheetState.mediaFilter === "image") {
        // 2-Column Image Lightbox ("Leuchttisch") — zero text distraction!
        listHtml = `<div class="sh-lightbox-grid">${queryRes.filtered
          .slice(0, 80)
          .map((c) => {
            const media = queryRes.mediaById?.get(c.id) || getCardMediaInfo(c);
            const citeNum = citedByCardId.get(c.id);
            return `
            <div class="sh-lb-tile ${citeNum ? "is-cited" : ""}" draggable="true" data-sh-drag-card="${esc(c.id)}" data-sh-drag-preset="image" data-sh-db-card="${esc(c.id)}" title="${esc((c.title || c.author || "") + " — " + T("Aufs Blatt ziehen oder + klicken", "Drag onto sheet or click +"))}">
              <img class="sh-lb-img" src="${esc(media.imageUrl)}" alt="${esc(c.title || c.author || "")}" loading="lazy" />
              ${citeNum ? `<span class="sh-lb-cite mono">[${citeNum}]</span>` : ""}
              <div class="sh-lb-bar">
                <span class="sh-lb-src">${esc(c.author || c.cluster || "")}</span>
                <span style="display:inline-flex;gap:3px;">
                  <button type="button" class="sh-lb-add" data-sh-cite-card="${esc(c.id)}" data-sh-cite-preset="image" title="${T("Als Bild-Ausschnitt mit Quelle einfügen", "Insert as image clip with source")}">+</button>
                  <button type="button" class="sh-lb-add" data-sh-open-card="${esc(c.id)}" title="${T("Im Feed öffnen", "Open in Feed")}">↗</button>
                </span>
              </div>
            </div>`;
          })
          .join("")}</div>`;
      } else {
        const citePreset = sheetState.mediaFilter === "audio" ? "audio" : sheetState.mediaFilter === "text" ? "text" : "default";
        listHtml = queryRes.filtered
          .slice(0, 80)
          .map((c) => {
            const media = queryRes.mediaById?.get(c.id) || getCardMediaInfo(c);
            const citeNum = citedByCardId.get(c.id);
            const isSaved = queryRes.savedSet?.has(c.id);
            const isPinned = queryRes.pinnedSet?.has(c.id);
            const snippet = String(c.body || "").trim().slice(0, 105);
            const isTagging = sheetState.taggingCardId === c.id;
            const audKey = `sh-rail-aud-${c.id}`;
            const audPlaying = !!sheetState.bridge?.isAudioPlaying?.(audKey);
            const thumbHtml =
              media.hasImage && sheetState.mediaFilter !== "text"
                ? `<img class="sh-db-thumb" src="${esc(media.imageUrl)}" alt="" loading="lazy" />`
                : "";
            const audioBarHtml = media.hasAudio
              ? `<div class="sh-db-audio-row"><button type="button" class="sh-clip-play-btn ${audPlaying ? "is-playing" : ""}" data-sh-play-audio="${esc(audKey)}" data-sh-audio-card-id="${esc(c.id)}" data-sh-audio-label="${esc(media.audioLabel || c.title || "Audio")}" data-sh-audio-url="${esc(media.audioUrl || "")}" data-sh-audio-dur="${esc(String(media.durationSec || 30))}">${audPlaying ? "■" : "▶"}</button><span class="sh-db-audio-lbl">${esc(media.audioLabel || "Audio")}</span>${media.durationSec ? `<span class="mono">${Math.round(media.durationSec)}s</span>` : ""}</div>`
              : "";
            return `
            <div class="sh-db-card ${citeNum ? "is-cited" : ""}" draggable="true" data-sh-drag-card="${esc(c.id)}" data-sh-drag-preset="${citePreset}" data-sh-db-card="${esc(c.id)}">
              <div class="sh-db-card-meta">
                <span class="sh-db-card-src">${esc(c.author || c.cluster || "")}</span>
                <span class="sh-db-card-badges mono">
                  ${citeNum ? `<span class="is-in-sheet">[${citeNum}]</span>` : ""}
                  <button type="button" class="sh-triage-btn ${isPinned ? "is-on" : ""}" data-sh-toggle-pin="${esc(c.id)}" title="${isPinned ? T("Abpinnen", "Unpin") : T("Anpinnen", "Pin")}">Pin</button>
                  <button type="button" class="sh-triage-btn ${isSaved ? "is-on" : ""}" data-sh-toggle-save="${esc(c.id)}" title="${isSaved ? T("Abhaken — aus Gemerkt entfernen (Raum-Gewichte bleiben unverändert)", "Check off — remove from Saved (space weights untouched)") : T("Merken", "Save")}">✓</button>
                  ${!isSaved && !c.isUserLocal ? `<button type="button" class="sh-triage-btn is-del" data-sh-dismiss-card="${esc(c.id)}" title="${T("Ausblenden & im Raum-Profil dämpfen", "Hide & downweight in space profile")}">×</button>` : ""}
                </span>
              </div>
              <div class="sh-db-card-row">
                <div class="sh-db-card-main">
                  <div class="sh-db-card-title">${esc(c.title || T("Ohne Titel", "Untitled"))}</div>
                  ${snippet ? `<div class="sh-db-card-snip">${esc(snippet)}</div>` : ""}
                </div>
                ${thumbHtml}
              </div>
              ${audioBarHtml}
              <div class="sh-db-card-foot">
                <div class="sh-db-card-tags">
                  ${(c.tags || []).slice(0, 3).map((tg) => `<span class="sh-db-card-tag">#${esc(tg)}${c.isUserLocal ? `<button type="button" data-sh-rm-card-tag="${esc(c.id)}::${esc(tg)}" title="${T("Tag entfernen", "Remove tag")}">×</button>` : ""}</span>`).join("")}
                  ${
                    isTagging
                      ? `<input type="text" class="sh-card-tag-inp mono" data-sh-add-card-tag-inp="${esc(c.id)}" placeholder="#tag" />`
                      : `<button type="button" class="sh-tag-plus" data-sh-start-card-tag="${esc(c.id)}" title="${T("Tag zu dieser Karte hinzufügen", "Add tag to this card")}">+</button>`
                  }
                </div>
                <div class="sh-db-card-acts">
                  <button type="button" class="sh-mini-btn is-primary" data-sh-cite-card="${esc(c.id)}" data-sh-cite-preset="${citePreset}" title="${T("Als Ausschnitt ins Blatt (oder einfach rüberziehen zum Kacheln)", "Insert clip into sheet (or drag onto sheet to tile)")}">${sheetState.mediaFilter === "audio" ? T("+ Audio", "+ Audio") : T("+ Zitat", "+ Cite")}</button>
                  <button type="button" class="sh-mini-btn" data-sh-open-card="${esc(c.id)}" title="${T("Karte im Feed ansehen", "View card in Feed")}">↗</button>
                </div>
              </div>
            </div>`;
          })
          .join("");
      }

      bodyHtml = `
        <div class="sh-db-controls">
          <input type="search" id="sh-db-search" class="sh-db-search" value="${esc(sheetState.q)}" placeholder="${T("Karten abfragen (Titel, Autor, #Tag)…", "Query cards (title, author, #tag)…")}" autocomplete="off" />
          <div class="sh-scope-row is-five">${scopeBtns}</div>
          <div class="sh-media-row" role="group" aria-label="${T("Medien-Filter", "Media filter")}">${mediaBtns}</div>
          <select id="sh-db-space" class="sh-db-select" aria-label="${T("Raum filtern", "Filter by space")}">${spaceOpts}</select>
          ${tagChips}
        </div>
        <div class="sh-db-list">${listHtml}</div>
        <div class="sh-db-foot mono">
          <span>${queryRes.filtered.length} ${T("Karten", "cards")} · ${T("Ziehen zum Kacheln", "Drag to tile")}</span>
          <span>${cites.length} ${T("im Blatt", "cited")}</span>
        </div>`;
    } else {
      const curSpId = getActiveFeedSpaceId();
      const scopeActiveOnly = sheetState.docsSpaceScope !== "all" && !!curSpId;
      const scopedDocs = scopeActiveOnly ? sheetState.docs.filter((d) => docBelongsToSpace(d, curSpId)) : sheetState.docs;
      const folderCounts = new Map();
      let noFolderCount = 0;
      for (const d of scopedDocs) {
        const fn = String(d.folder || "").trim();
        if (fn) folderCounts.set(fn, (folderCounts.get(fn) || 0) + 1);
        else noFolderCount++;
      }
      const foldersSorted = Array.from(folderCounts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
      const docsQ = String(sheetState.docsSearch || "").trim().toLowerCase();
      const folderFilter = sheetState.docsFolderFilter || "all";
      const filteredDocs = scopedDocs
        .slice()
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .filter((d) => {
          const fn = String(d.folder || "").trim();
          if (folderFilter === "__none__" && fn) return false;
          if (folderFilter !== "all" && folderFilter !== "__none__" && fn !== folderFilter) return false;
          if (docsQ) {
            const hay = `${d.title || ""} ${d.subtitle || ""} ${fn} ${(d.tags || []).join(" ")}`.toLowerCase();
            if (!hay.includes(docsQ)) return false;
          }
          return true;
        });

      const folderPillsHtml = foldersSorted.length
        ? `<div class="sh-doc-folders">
            <button type="button" class="sh-db-tag ${folderFilter === "all" ? "active" : ""}" data-sh-docs-folder="all">${T("Alle", "All")} <span>${scopedDocs.length}</span></button>
            ${foldersSorted
              .map(
                ([fn, cnt]) =>
                  `<button type="button" class="sh-db-tag ${folderFilter === fn ? "active" : ""}" data-sh-docs-folder="${esc(fn)}">${esc(fn)} <span>${cnt}</span></button>`
              )
              .join("")}
            ${noFolderCount ? `<button type="button" class="sh-db-tag ${folderFilter === "__none__" ? "active" : ""}" data-sh-docs-folder="__none__">${T("Ohne Ordner", "Unfiled")} <span>${noFolderCount}</span></button>` : ""}
          </div>`
        : "";

      const docsHtml = filteredDocs.length
        ? filteredDocs
            .map((d) => {
              const isAct = d.id === doc.id;
              const wc = countWords(d);
              const cc = collectCitations(d).length;
              const fn = String(d.folder || "").trim();
              const dTags = (d.tags || []).slice(0, 2);
              const pubInfo = d.portfolioPub && typeof d.portfolioPub === "object" ? d.portfolioPub : null;
              const statusBadgeHtml = pubInfo
                ? `<span class="sh-doc-status is-pub mono">${pubInfo.e2ee ? T("Portfolio · ↔ E2E", "Portfolio · ↔ E2E") : pubInfo.contentVis === "all" ? T("Portfolio · Alle", "Portfolio · All") : `${T("Portfolio", "Portfolio")} · ${esc(pubInfo.contentVis || "")}`}</span>`
                : d.publishedCardId
                  ? `<span class="sh-doc-status is-local mono">${T("Auf Fach (lokal)", "On bay (local)")}</span>`
                  : `<span class="sh-doc-status mono">${T("Entwurf", "Draft")}</span>`;
              return `
          <div class="sh-doc-row ${isAct ? "active" : ""}" data-sh-open-doc="${esc(d.id)}" ${!isAct ? `data-sh-doc-drop="${esc(d.id)}"` : ""} title="${!isAct ? T("Öffnen — oder einen Block vom aktiven Blatt hierher ziehen", "Open — or drag a block from the active sheet onto here") : ""}">
            <div class="sh-doc-row-main">
              <div class="sh-doc-row-title">${d.replyTo ? "↳ " : ""}${esc((d.title || "").trim() || (d.replyTo ? `${T("Antwort auf", "Reply to")} ${d.replyTo.author}` : T("Unbenanntes Blatt", "Untitled sheet")))}</div>
              <div class="sh-doc-row-meta mono">${statusBadgeHtml} ${fn ? `<span class="sh-doc-folder-pill">${esc(fn)}</span> ` : ""}${wc} ${T("Wörter", "words")}${cc ? ` · ${cc} ${T("Quellen", "sources")}` : ""}${dTags.length ? ` · ${dTags.map((t) => `#${esc(t)}`).join(" ")}` : ""}</div>
            </div>
            ${
              scopedDocs.length > 1 || sheetState.docs.length > 1
                ? `<button type="button" class="sh-mini-btn is-del" data-sh-del-doc="${esc(d.id)}" title="${T("Blatt löschen", "Delete sheet")}">×</button>`
                : ""
            }
          </div>`;
            })
            .join("")
        : `<div class="sh-db-empty">${T("Kein Blatt passt zu dieser Suche.", "No sheets match this filter.")}</div>`;

      const outlineHtml = outline.length
        ? outline
            .map(
              (o) =>
                `<button type="button" class="sh-outline-item lvl-${o.level}" data-sh-jump-block="${esc(o.blockId)}">${esc(o.text)}</button>`
            )
            .join("")
        : `<div class="sh-db-empty">${T("Noch keine Kapitel — klicke unten auf + Kapitel.", "No headings yet — click + Heading below.")}</div>`;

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
            <span class="sh-rail-lbl mono">${T("BLÄTTER", "SHEETS")} (${scopedDocs.length})</span>
            <span style="display:inline-flex;gap:4px;">
              ${sheetState.docs.length > scopedDocs.length || !scopeActiveOnly ? `<button type="button" class="sh-mini-btn" id="btn-sh-toggle-docs-scope" title="${T("Zwischen Blättern dieses Raums und allen Räumen umschalten", "Switch between sheets in this space and all spaces")}">${scopeActiveOnly ? T("Alle Räume", "All spaces") : T("Dieser Raum", "This space")}</button>` : ""}
              <button type="button" class="sh-mini-btn is-primary" id="btn-sh-new-doc">${T("+ Neues Blatt", "+ New sheet")}</button>
            </span>
          </div>
          <input type="search" id="sh-docs-search" class="sh-db-search sh-docs-search" value="${esc(sheetState.docsSearch || "")}" placeholder="${T("Blätter filtern (Titel, Ordner, #Tag)…", "Filter sheets (title, folder, #tag)…")}" autocomplete="off" />
          ${folderPillsHtml}
          <div class="sh-doc-list">${docsHtml}</div>
          ${sheetState.docs.length > 1 ? `<div class="sh-docs-hint mono">${T("Tipp: Block an ⋮⋮ direkt auf ein anderes Blatt ziehen", "Tip: drag any block via ⋮⋮ directly onto another sheet")}</div>` : ""}
        </div>
        <div class="sh-rail-sec">
          <div class="sh-rail-lbl mono">${T("GLIEDERUNG", "OUTLINE")}</div>
          <div class="sh-outline-list">${outlineHtml}</div>
        </div>
        ${citesHtml}`;
    }

    const curSpIdTab = getActiveFeedSpaceId();
    const tabDocCount = sheetState.docsSpaceScope === "all" || !curSpIdTab
      ? sheetState.docs.length
      : sheetState.docs.filter((d) => docBelongsToSpace(d, curSpIdTab)).length;
    return `
      <aside class="sh-rail ${sheetState.railCollapsed ? "is-collapsed" : ""} ${sheetState.mobileRailOpen ? "is-mobile-open" : ""}" aria-label="${T("Karten-Datenbank & Blätter", "Card Database & Sheets")}">
        <div class="sh-rail-tabs" role="tablist">
          <button type="button" class="sh-rail-tab ${sheetState.railTab === "cards" ? "active" : ""}" data-sh-rail-tab="cards" role="tab">${T("Karten", "Cards")}</button>
          <button type="button" class="sh-rail-tab ${sheetState.railTab === "docs" ? "active" : ""}" data-sh-rail-tab="docs" role="tab">${T("Blätter", "Sheets")} <span class="mono">${tabDocCount}</span></button>
          <button type="button" class="sh-rail-close-mob" id="btn-sh-mob-rail-close" title="${T("Schließen", "Close")}">×</button>
        </div>
        <div class="sh-rail-body">${bodyHtml}</div>
      </aside>`;
  }

  function renderLeafInnerHtml(b, cites, eqCounter, isPreview) {
    if (b.type === "heading") {
      const lvl = Math.max(1, Math.min(3, Number(b.level || 2)));
      const clean = sanitizeInlineHtml(b.html);
      return isPreview
        ? `<h${lvl + 1} class="sh-blk-h lvl-${lvl}">${clean}</h${lvl + 1}>`
        : `<div class="sh-rich-ed sh-blk-h lvl-${lvl}" contenteditable="true" spellcheck="true" data-sh-bid="${esc(b.id)}" data-placeholder="${T("Kapitel- oder Abschnittsüberschrift…", "Chapter or section heading…")}">${clean}</div>`;
    }
    if (b.type === "text") {
      const clean = sanitizeInlineHtml(b.html);
      return isPreview
        ? `<div class="sh-rich-view">${clean}</div>`
        : `<div class="sh-rich-ed sh-rich-text" contenteditable="true" spellcheck="true" data-sh-bid="${esc(b.id)}" data-placeholder="${T("Schreibe los — Text markieren für Fett, Kursiv, Link oder Formel…", "Write freely — select text for Bold, Italic, Link, or Formula…")}">${clean}</div>`;
    }
    if (b.type === "callout") {
      const clean = sanitizeInlineHtml(b.html);
      return isPreview
        ? `<aside class="sh-callout-box">${clean}</aside>`
        : `<aside class="sh-callout-box"><div class="sh-rich-ed sh-rich-text" contenteditable="true" spellcheck="true" data-sh-bid="${esc(b.id)}" data-placeholder="${T("Kernaussage, Zusammenfassung oder Hinweis…", "Key takeaway, callout, or note…")}">${clean}</div></aside>`;
    }
    if (b.type === "list") {
      const tag = b.ordered ? "ol" : "ul";
      const items = Array.isArray(b.items) && b.items.length ? b.items : [""];
      if (isPreview) {
        return `<${tag} class="sh-list-view">${items.map(sanitizeInlineHtml).filter(Boolean).map((it) => `<li>${it}</li>`).join("")}</${tag}>`;
      }
      return `<${tag} class="sh-list-ed">${items
        .map(
          (it, liIdx) =>
            `<li><div class="sh-rich-ed sh-list-item-ed" contenteditable="true" spellcheck="true" data-sh-bid="${esc(b.id)}" data-sh-list-idx="${liIdx}" data-placeholder="${T("Listenpunkt…", "List item…")}">${sanitizeInlineHtml(it)}</div></li>`
        )
        .join("")}</${tag}>`;
    }
    if (b.type === "table") {
      if (isPreview) return renderTableViewHtml(b);
      const headers = Array.isArray(b.headers) && b.headers.length ? b.headers : [T("Spalte A", "Col A"), T("Spalte B", "Col B")];
      const rows = Array.isArray(b.rows) && b.rows.length ? b.rows : [headers.map(() => "")];
      return `
        <div class="sh-table-editor" data-sh-tbl-bid="${esc(b.id)}">
          <div class="sh-table-wrap">
            <table class="sh-table is-edit">
              <thead>
                <tr>
                  ${headers
                    .map(
                      (h, ci) =>
                        `<th><div class="sh-tbl-th-in"><input type="text" class="sh-tbl-inp is-head" data-sh-tbl-head="${ci}" data-sh-bid="${esc(b.id)}" value="${esc(h || "")}" placeholder="${T(`Spalte ${ci + 1}`, `Col ${ci + 1}`)}" />${headers.length > 1 ? `<button type="button" class="sh-tbl-del-col" data-sh-tbl-rm-col="${ci}" data-sh-bid="${esc(b.id)}" title="${T("Spalte entfernen", "Remove column")}">×</button>` : ""}</div></th>`
                    )
                    .join("")}
                  <th class="sh-tbl-act-col"></th>
                </tr>
              </thead>
              <tbody>
                ${rows
                  .map(
                    (r, ri) =>
                      `<tr>${headers
                        .map(
                          (_, ci) =>
                            `<td><input type="text" class="sh-tbl-inp" data-sh-tbl-cell="${ri}::${ci}" data-sh-bid="${esc(b.id)}" value="${esc((r && r[ci]) || "")}" placeholder="…" /></td>`
                        )
                        .join("")}<td class="sh-tbl-act-col">${rows.length > 1 ? `<button type="button" class="sh-tbl-del-row" data-sh-tbl-rm-row="${ri}" data-sh-bid="${esc(b.id)}" title="${T("Zeile entfernen", "Remove row")}">×</button>` : ""}</td></tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
          <div class="sh-tbl-foot">
            <button type="button" class="sh-mini-btn mono" data-sh-tbl-add-row="${esc(b.id)}">${T("+ Zeile", "+ Row")}</button>
            ${headers.length < 8 ? `<button type="button" class="sh-mini-btn mono" data-sh-tbl-add-col="${esc(b.id)}">${T("+ Spalte", "+ Column")}</button>` : ""}
          </div>
        </div>`;
    }
    if (b.type === "math") {
      eqCounter.n += 1;
      const num = eqCounter.n;
      const isMathEdit = !isPreview && (sheetState.activeMathBlockId === b.id || !(b.tex || "").trim());
      const previewMath = (b.tex || "").trim()
        ? `<div class="sh-eq-preview"><div class="sh-eq-math">${texToMathML(b.tex.trim(), true)}</div><span class="sh-eq-num mono">(${num})</span></div>`
        : `<div class="sh-blk-placeholder mono">${T("Formel eingeben, z. B. H(z) = \\frac{1}{1 - a z^{-1}}", "Enter formula, e.g. H(z) = \\frac{1}{1 - a z^{-1}}")}</div>`;
      if (isMathEdit) {
        return `
          <div class="sh-math-editor">
            <textarea class="sh-math-ta mono" data-sh-field="tex" data-sh-bid="${esc(b.id)}" rows="2" placeholder="H(z) = \\frac{1}{1 - a z^{-1}}">${esc(b.tex || "")}</textarea>
            <input type="text" class="sh-cap-inp" data-sh-field="caption" data-sh-bid="${esc(b.id)}" value="${esc(b.caption || "")}" placeholder="${T("Optionale Formel-Beschreibung…", "Optional equation caption…")}" />
            <div class="sh-math-live" id="sh-math-live-${esc(b.id)}">${previewMath}</div>
          </div>`;
      }
      return `<figure class="sh-eq-figure" data-sh-edit-math="${esc(b.id)}">${previewMath}${b.caption ? `<figcaption class="sh-fig-cap">${esc(b.caption)}</figcaption>` : ""}</figure>`;
    }
    if (b.type === "quote") {
      const hit = cites.find((c) => c.block.id === b.id);
      const qNum = hit ? hit.num : 1;
      const safeUrl = /^https?:\/\//i.test(b.url || "") ? b.url : "";
      const noteClean = sanitizeInlineHtml(b.noteHtml);
      const hasImgAvail = !!b.imageUrl;
      const hasTitleAvail = !!(b.title || b.origTitle || "").trim();
      const hasAudioAvail = !!(b.audioLabel || b.audioUrl);
      const showImg = !!(b.showImage && (hasImgAvail || sheetState.editingClipImgId === b.id));
      const showTitle = !!b.showTitle;
      const showText = b.showText !== false;
      const showAudio = !!(b.showAudio && hasAudioAvail);
      const isEditingImg = !isPreview && sheetState.editingClipImgId === b.id;
      const origCard = b.cardId ? sheetState.bridge?.getContext()?.cards?.find((x) => x.id === b.cardId) : null;
      const refTitle = b.origTitle !== undefined ? b.origTitle : origCard?.title || b.title || "";
      const refExcerpt = b.origExcerpt !== undefined ? b.origExcerpt : String(origCard?.body || "").slice(0, 420);
      const refImg = b.origImageUrl !== undefined ? b.origImageUrl : getCardMediaInfo(origCard || {}).imageUrl || "";
      const isModified =
        (b.title || "") !== refTitle ||
        (b.excerpt || "") !== refExcerpt ||
        (b.imageUrl || "") !== refImg;
      const audKey = `sh-blk-aud-${b.id}`;
      const audPlaying = !!sheetState.bridge?.isAudioPlaying?.(audKey);
      const durTxt = b.durationSec ? `${Math.round(b.durationSec)}s` : "";
      const isTrackBlock = Boolean(showAudio && !showText && !(b.excerpt || "").trim());
      const isCompactTrack = Boolean(isTrackBlock && !b.expandedTrack);

      if (isCompactTrack) {
        const engAud = window.FEED_ENGINE;
        const shClipPeaks = Array.isArray(b.peaks) && b.peaks.length
          ? b.peaks.slice(0, 16)
          : engAud && engAud.syntheticPeaks
          ? engAud.syntheticPeaks((b.cardId || b.id || "") + (b.audioLabel || b.title || ""), 16)
          : null;
        const shClipWaveHtml = shClipPeaks && engAud && engAud.renderWaveformBars
          ? `<div class="sh-clip-wave sh-track-wave" aria-hidden="true">${engAud.renderWaveformBars(shClipPeaks, 1, 0, 1)}</div>`
          : "";
        const fmtDurTxt = b.durationSec > 0 ? (engAud && engAud.fmtTime ? engAud.fmtTime(b.durationSec) : durTxt) : durTxt;
        const provLbl = b.audioProvider && !/^web$/i.test(b.audioProvider)
          ? String(b.audioProvider).charAt(0).toUpperCase() + String(b.audioProvider).slice(1)
          : "";
        const noteOpen = Boolean(noteClean || sheetState.openTrackNoteId === b.id);
        const covHtml = showImg && b.imageUrl
          ? `<img class="sh-track-cov" data-sh-clip-img="${esc(b.id)}" src="${esc(b.imageUrl)}" alt="${esc(b.title || b.author || "")}" />`
          : `<div class="sh-track-cov is-empty mono" aria-hidden="true">♪</div>`;
        const titleEl = isPreview
          ? `<span class="sh-track-title-view">${esc(b.title || refTitle || b.audioLabel || "Track")}</span>`
          : `<input type="text" class="sh-track-title-inp" data-sh-field="title" data-sh-bid="${esc(b.id)}" value="${esc(b.title || "")}" placeholder="${T("Track-Titel…", "Track title…")}" />`;
        const metaParts = [b.author ? esc(b.author) : "", provLbl ? `<span class="sh-track-prov mono">${esc(provLbl)}</span>` : ""].filter(Boolean);
        return `
          <figure class="sh-track-card ${audPlaying ? "is-playing" : ""}" data-sh-cite-anchor="${qNum}">
            <div class="sh-track-row">
              ${covHtml}
              <div class="sh-track-main">
                <div class="sh-track-top">
                  <span class="sh-track-num mono">${String(qNum).padStart(2, "0")}</span>
                  ${titleEl}
                  ${metaParts.length ? `<span class="sh-track-sub">${metaParts.join(" · ")}</span>` : ""}
                </div>
                <div class="sh-track-ctrl">
                  <button type="button" class="sh-clip-play-btn sh-track-play ${audPlaying ? "is-playing" : ""}" data-sh-play-audio="${esc(audKey)}" data-sh-audio-card-id="${esc(b.cardId || "")}" data-sh-audio-label="${esc(b.audioLabel || b.title || "Audio")}" data-sh-audio-url="${esc(b.audioUrl || "")}" data-sh-audio-source="${esc(safeUrl || b.sourceUrl || "")}" data-sh-audio-embed="${esc(b.audioEmbedUrl || "")}" data-sh-audio-provider="${esc(b.audioProvider || b.adapterId || "")}" data-sh-archive-id="${esc(b.archiveIdentifier || "")}" data-sh-audio-dur="${esc(String(b.durationSec || 0))}" title="${audPlaying ? T("Stopp", "Stop") : T("Abspielen", "Play")}">${audPlaying ? "■" : "▶"}</button>
                  ${shClipWaveHtml}
                  ${fmtDurTxt ? `<span class="mono sh-track-dur">${esc(fmtDurTxt)}</span>` : ""}
                  <span class="sh-track-actions">
                    ${safeUrl ? `<a class="sh-mini-btn" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">Web ↗</a>` : ""}
                    ${!isPreview && !noteOpen ? `<button type="button" class="sh-mini-btn" data-sh-track-note="${esc(b.id)}" title="${T("Notiz zu diesem Track hinzufügen", "Add note for this track")}">${T("+ Notiz", "+ Note")}</button>` : ""}
                    ${!isPreview ? `<button type="button" class="sh-mini-btn" data-sh-track-expand="${esc(b.id)}" title="${T("Als große Karte mit großem Cover anzeigen", "Expand to large cover card")}">⤢</button>` : ""}
                  </span>
                </div>
              </div>
            </div>
            ${
              noteOpen
                ? isPreview
                  ? noteClean ? `<div class="sh-track-note-view">${noteClean}</div>` : ""
                  : `<div class="sh-rich-ed sh-track-note-ed" contenteditable="true" spellcheck="true" data-sh-bid="${esc(b.id)}" data-sh-field="noteHtml" data-placeholder="${T("Kurze Notiz zu diesem Track…", "Short note about this track…")}">${noteClean}</div>`
                : ""
            }
          </figure>`;
      }

      const clipToggleBar = !isPreview
        ? `<div class="sh-clip-bar" role="group" aria-label="${T("Ausschnitt anpassen", "Adjust clip parts")}">
             <span class="sh-clip-lbl mono">${T("Zeigen:", "Show:")}</span>
             <button type="button" class="sh-clip-tog ${showImg ? "active" : ""}" data-sh-clip-toggle="${esc(b.id)}::showImage">${T("Bild", "Image")}</button>
             ${showImg ? `<button type="button" class="sh-clip-tog ${isEditingImg ? "active" : ""}" data-sh-clip-edit-img="${esc(b.id)}" title="${T("Bild-URL bearbeiten oder anderes Bild reinziehen", "Edit image URL or drop another image")}">${T("Bild ✎", "Img ✎")}</button>` : ""}
             <button type="button" class="sh-clip-tog ${showTitle ? "active" : ""}" data-sh-clip-toggle="${esc(b.id)}::showTitle">${T("Titel", "Title")}</button>
             <button type="button" class="sh-clip-tog ${showText ? "active" : ""}" data-sh-clip-toggle="${esc(b.id)}::showText">${T("Text", "Text")}</button>
             ${hasAudioAvail ? `<button type="button" class="sh-clip-tog ${showAudio ? "active" : ""}" data-sh-clip-toggle="${esc(b.id)}::showAudio">${T("Audio", "Audio")}</button>` : ""}
             ${isTrackBlock ? `<button type="button" class="sh-clip-tog" data-sh-track-expand="${esc(b.id)}" title="${T("Wieder als kompakte Track-Zeile anzeigen", "Collapse back to compact track row")}">⤡ ${T("Kompakt", "Compact")}</button>` : ""}
             ${isModified ? `<button type="button" class="sh-clip-tog is-reset" data-sh-clip-reset="${esc(b.id)}" title="${T("Titel, Text & Bild auf Original-Quelle zurücksetzen", "Reset title, text & image back to original source")}">↺ ${T("Original", "Reset")}</button>` : ""}
           </div>`
        : "";

      const imgEditBar = isEditingImg
        ? `<div class="sh-clip-img-ed">
             <input type="url" class="sh-cap-inp mono" data-sh-field="imageUrl" data-sh-bid="${esc(b.id)}" value="${esc(b.imageUrl || "")}" placeholder="${T("Bild-URL einfügen oder Bilddatei auf diesen Clip ziehen…", "Paste image URL or drop an image onto this clip…")}" />
           </div>`
        : "";

      const imgPart = showImg
        ? `${b.imageUrl
            ? b.cardId && isPreview
              ? `<button type="button" class="sh-clip-img-btn" data-sh-open-card="${esc(b.cardId)}" title="${T("Zum Original-Post springen", "Open original post")}"><img class="sh-clip-img" src="${esc(b.imageUrl)}" alt="${esc(b.title || b.author || "")}" /></button>`
              : `<img class="sh-clip-img" data-sh-clip-img="${esc(b.id)}" src="${esc(b.imageUrl)}" alt="${esc(b.title || b.author || "")}" />`
            : ""}${imgEditBar}`
        : "";

      const titlePart = showTitle
        ? isPreview
          ? b.cardId
            ? `<button type="button" class="sh-clip-title-btn" data-sh-open-card="${esc(b.cardId)}">${esc(b.title || refTitle)}</button>`
            : `<div class="sh-clip-title">${esc(b.title || refTitle)}</div>`
          : `<textarea rows="1" class="sh-clip-title sh-clip-title-inp" data-sh-field="title" data-sh-bid="${esc(b.id)}" placeholder="${T("Titel bearbeiten oder kürzen…", "Edit or trim title…")}">${esc(b.title || "")}</textarea>`
        : "";

      const textPart = showText
        ? isPreview
          ? `<blockquote class="sh-quote-text">${esc(b.excerpt || b.title || "")}</blockquote>`
          : `<textarea class="sh-quote-ta" data-sh-field="excerpt" data-sh-bid="${esc(b.id)}" rows="2" placeholder="${T("Auf genau den einen Satz kürzen oder anpassen…", "Trim down to the exact sentence…")}">${esc(b.excerpt || "")}</textarea>`
        : "";

      const engAud = window.FEED_ENGINE;
      const shClipPeaks = showAudio
        ? (Array.isArray(b.peaks) && b.peaks.length
            ? b.peaks.slice(0, 20)
            : engAud && engAud.syntheticPeaks
            ? engAud.syntheticPeaks((b.cardId || b.id || "") + (b.audioLabel || b.title || ""), 20)
            : null)
        : null;
      const shClipWaveHtml = shClipPeaks && engAud && engAud.renderWaveformBars
        ? `<div class="sh-clip-wave" aria-hidden="true">${engAud.renderWaveformBars(shClipPeaks, 1, 0, 1)}</div>`
        : "";
      const fmtDurTxt = b.durationSec > 0 ? (engAud && engAud.fmtTime ? engAud.fmtTime(b.durationSec) : durTxt) : durTxt;
      const audioPart = showAudio
        ? `<div class="sh-clip-audio ${audPlaying ? "is-playing" : ""}">
             <button type="button" class="sh-clip-play-btn ${audPlaying ? "is-playing" : ""}" data-sh-play-audio="${esc(audKey)}" data-sh-audio-card-id="${esc(b.cardId || "")}" data-sh-audio-label="${esc(b.audioLabel || b.title || "Audio")}" data-sh-audio-url="${esc(b.audioUrl || "")}" data-sh-audio-source="${esc(safeUrl || b.sourceUrl || "")}" data-sh-audio-embed="${esc(b.audioEmbedUrl || "")}" data-sh-audio-provider="${esc(b.audioProvider || b.adapterId || "")}" data-sh-archive-id="${esc(b.archiveIdentifier || "")}" data-sh-audio-dur="${esc(String(b.durationSec || 0))}">${audPlaying ? "■" : "▶"}</button>
             ${shClipWaveHtml}
             <span class="sh-clip-audio-lbl" title="${esc(b.audioLabel || b.title || "Audio")}">${esc(b.audioLabel || b.title || "Audio")}</span>
             ${fmtDurTxt ? `<span class="mono sh-clip-audio-dur">${esc(fmtDurTxt)}</span>` : ""}
           </div>`
        : "";

      const ctxPart = renderQuoteContextHtml(b);
      const isImgOnly = showImg && !showTitle && !showText && !showAudio;
      return `
        <figure class="sh-quote-box ${isImgOnly ? "is-img-only" : ""}" data-sh-cite-anchor="${qNum}">
          ${clipToggleBar}
          ${imgPart}
          ${titlePart}
          ${textPart}
          ${ctxPart}
          ${audioPart}
          <figcaption class="sh-quote-meta">
            <span><span class="mono">[${qNum}]</span> <strong>${esc(b.author || "")}</strong>${!showTitle && b.title ? ` — ${esc(b.title)}` : ""}${b.accessedAt ? ` <span class="mono sm muted">(${esc(b.accessedAt)})</span>` : ""}</span>
            <span class="sh-quote-links">
              ${b.cardId ? `<button type="button" class="sh-mini-btn" data-sh-open-card="${esc(b.cardId)}" data-sh-open-url="${esc(safeUrl)}" data-sh-open-title="${esc(b.title || "")}" title="${T("Original-Post im Feed öffnen", "Open original post in Feed")}">${T("Original ↗", "Original ↗")}</button>` : ""}
              ${safeUrl ? `<a class="sh-mini-btn" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">Web ↗</a>` : ""}
              ${safeUrl ? `<a class="sh-mini-btn" href="https://web.archive.org/web/*/${esc(safeUrl)}" target="_blank" rel="noopener noreferrer" title="${T("Archiv-Schnappschuss auf Wayback Machine prüfen/sichern", "Check or archive snapshot on Wayback Machine")}">Wayback ↗</a>` : ""}
            </span>
          </figcaption>
          ${
            isPreview
              ? noteClean ? `<div class="sh-quote-note">${noteClean}</div>` : ""
              : `<div class="sh-rich-ed sh-quote-note-ed" contenteditable="true" spellcheck="true" data-sh-bid="${esc(b.id)}" data-sh-field="noteHtml" data-placeholder="${T("Eigene Randnotiz oder Einordnung…", "Your own note or commentary…")}">${noteClean}</div>`
          }
        </figure>`;
    }
    if (b.type === "image") {
      if (isPreview) {
        return b.url
          ? `<figure class="sh-img-figure">${renderImageStageHtml(b)}${renderImagePinLegendHtml(b)}${b.caption ? `<figcaption class="sh-fig-cap">${esc(b.caption)}</figcaption>` : ""}</figure>`
          : "";
      }
      const pos = ["top", "center", "bottom"].includes(b.overlayPos) ? b.overlayPos : "bottom";
      const frame = ["16:9", "4:3", "1:1", "3:4"].includes(b.frame) ? b.frame : "auto";
      const zoom = Math.max(1, Math.min(2.4, Number.isFinite(Number(b.zoom)) ? Number(b.zoom) : 1));
      const pins = normalizeImagePins(b.pins);
      const imgMode = sheetState.imgModeByBlock?.[b.id] || "";
      const frameChoices = [
        ["auto", T("Auto", "Auto")],
        ["16:9", "16:9"],
        ["4:3", "4:3"],
        ["1:1", "1:1"],
        ["3:4", "3:4"],
      ];
      const frameToolsHtml = b.url
        ? `<div class="sh-img-tools" role="toolbar" aria-label="${T("Bild-Frame & Pins", "Image frame & pins")}">
             <div class="sh-mode-seg" role="group" aria-label="${T("Bildformat", "Aspect frame")}">
               ${frameChoices
                 .map(([fk, fl]) => `<button type="button" class="sh-tb-btn ${frame === fk ? "active" : ""}" data-sh-img-frame="${fk}" data-sh-bid="${esc(b.id)}">${fl}</button>`)
                 .join("")}
             </div>
             <button type="button" class="sh-tb-btn ${imgMode === "focal" ? "active" : ""}" data-sh-img-mode="focal" data-sh-bid="${esc(b.id)}" title="${T("Klicke oder ziehe aufs Bild, um den Fokus-Ausschnitt zu verschieben", "Click or drag on image to adjust focal point")}">◎ ${T("Fokus", "Focus")}</button>
             <button type="button" class="sh-tb-btn ${imgMode === "pin" ? "active" : ""}" data-sh-img-mode="pin" data-sh-bid="${esc(b.id)}" title="${T("Pin-Modus: ins Bild klicken, um nummerierte Markierungen ① ② ③ zu setzen", "Pin mode: click image to drop numbered callout pins")}">+ ${T("Pin", "Pin")}${pins.length ? ` (${pins.length})` : ""}</button>
             ${
               frame !== "auto" || zoom > 1.01
                 ? `<label class="sh-tone-pick mono sh-img-zoom-lbl" title="${T("Bild-Zoom im Frame", "Image zoom inside frame")}">
                      <span>${zoom.toFixed(1)}×</span>
                      <input type="range" class="sh-style-dim-slider" data-sh-img-zoom="${esc(b.id)}" min="1" max="2.2" step="0.05" value="${zoom.toFixed(2)}" aria-label="${T("Bild-Zoom", "Image zoom")}" />
                    </label>`
                 : ""
             }
           </div>
           ${
             imgMode === "pin"
               ? `<div class="sh-img-mode-hint mono">${T("Ins Bild klicken, um einen nummerierten Pin zu setzen · Pins lassen sich frei ziehen", "Click anywhere on image to drop a numbered pin · drag pins to reposition")}</div>`
               : imgMode === "focal"
                 ? `<div class="sh-img-mode-hint mono">${T("Aufs Bild klicken oder ziehen, um den Bildausschnitt zu verschieben", "Click or drag on image to pan focal crop")}</div>`
                 : ""
           }`
        : "";
      const pinsEditHtml = pins.length
        ? `<div class="sh-img-pins-ed">
             ${pins
               .map(
                 (p, pi) =>
                   `<div class="sh-img-pin-ed-row" data-sh-pin-row="${esc(p.id)}">
                      <span class="sh-img-pin-badge mono">${pi + 1}</span>
                      <input type="text" class="sh-cap-inp" data-sh-pin-label="${esc(p.id)}" data-sh-bid="${esc(b.id)}" value="${esc(p.label || "")}" placeholder="${T(`Hinweis zu Pin ${pi + 1}…`, `Note for pin ${pi + 1}…`)}" />
                      <button type="button" class="sh-blk-btn is-del" data-sh-pin-del="${esc(p.id)}" data-sh-bid="${esc(b.id)}" title="${T("Pin entfernen", "Remove pin")}">×</button>
                    </div>`
               )
               .join("")}
           </div>`
        : "";
      return `
        <div class="sh-img-editor">
          ${b.url ? renderImageStageHtml(b, "sh-img-preview", { editable: true, mode: imgMode }) : ""}
          ${frameToolsHtml}
          ${pinsEditHtml}
          <div class="sh-img-url-row">
            <input type="url" class="sh-cap-inp mono" data-sh-field="url" data-sh-bid="${esc(b.id)}" value="${esc(b.url || "")}" placeholder="${T("Bild-URL einfügen oder Bilddatei hierher ziehen…", "Paste image URL or drop image file here…")}" />
            <label class="sh-tb-btn sh-img-file-lbl" title="${T("Bilddatei lokal wählen", "Choose local image file")}">
              <input type="file" accept="image/*" data-sh-img-file="${esc(b.id)}" hidden />
              <span>${T("Datei", "File")}</span>
            </label>
          </div>
          <div class="sh-img-ov-row">
            <input type="text" class="sh-cap-inp" data-sh-field="overlayText" data-sh-bid="${esc(b.id)}" value="${esc(b.overlayText || "")}" placeholder="${T("Text auf Bild (optional, z. B. Titel für Post-Export)…", "Text on image (optional, e.g. headline for post export)…")}" />
            <div class="sh-mode-seg" role="group" aria-label="${T("Textposition auf Bild", "Image text position")}">
              <button type="button" class="sh-tb-btn ${pos === "top" ? "active" : ""}" data-sh-img-pos="top" data-sh-bid="${esc(b.id)}" title="${T("Oben auf dem Bild", "Top of image")}">${T("Oben", "Top")}</button>
              <button type="button" class="sh-tb-btn ${pos === "center" ? "active" : ""}" data-sh-img-pos="center" data-sh-bid="${esc(b.id)}" title="${T("Mittig auf dem Bild", "Center of image")}">${T("Mitte", "Mid")}</button>
              <button type="button" class="sh-tb-btn ${pos === "bottom" ? "active" : ""}" data-sh-img-pos="bottom" data-sh-bid="${esc(b.id)}" title="${T("Unten auf dem Bild", "Bottom of image")}">${T("Unten", "Bot")}</button>
            </div>
          </div>
          <input type="text" class="sh-cap-inp" data-sh-field="caption" data-sh-bid="${esc(b.id)}" value="${esc(b.caption || "")}" placeholder="${T("Bildunterschrift / Quelle…", "Caption / credit…")}" />
        </div>`;
    }
    if (b.type === "divider") return `<hr class="sh-blk-hr" />`;
    return "";
  }

  function blockKindGlyph(blk) {
    if (!blk) return "¶";
    if (blk.type === "heading") return `H${blk.level || 2}`;
    if (blk.type === "list") return blk.ordered ? "1." : "•";
    if (blk.type === "callout") return "▭";
    if (blk.type === "math") return "∑";
    if (blk.type === "image") return "▣";
    if (blk.type === "quote") return "“";
    if (blk.type === "table") return "⊞";
    if (blk.type === "divider") return "—";
    return "¶";
  }

  function nextSwissRowPreset(widths) {
    const n = Array.isArray(widths) ? widths.length : 2;
    const key = widths.join(",");
    const cycle =
      n === 2
        ? ["6,6", "4,8", "8,4", "3,9", "9,3"]
        : n === 3
          ? ["4,4,4", "3,6,3", "6,3,3", "3,3,6"]
          : n === 4
            ? ["3,3,3,3", "4,4,2,2", "2,4,4,2"]
            : null;
    if (!cycle) {
      const base = Math.max(1, Math.floor(12 / Math.max(1, n)));
      const eq = Array.from({ length: n }, () => base);
      eq[0] += Math.max(0, 12 - base * n);
      return eq;
    }
    const idx = cycle.indexOf(key);
    const nextStr = cycle[(idx + 1) % cycle.length];
    return nextStr.split(",").map(Number);
  }

  function nextSwissStackPreset(heights) {
    const n = Array.isArray(heights) ? heights.length : 2;
    const key = heights.join(",");
    const cycle =
      n === 2
        ? ["6,6", "4,8", "8,4"]
        : n === 3
          ? ["4,4,4", "6,3,3", "3,6,3", "3,3,6"]
          : null;
    if (!cycle) return Array.from({ length: n }, () => Math.max(2, Math.round(12 / Math.max(1, n))));
    const idx = cycle.indexOf(key);
    return cycle[(idx + 1) % cycle.length].split(",").map(Number);
  }

  function renderPaneMicroBar(blk, parentId, idxInParent, parentType, doc, siblingCount = 2) {
    const curK = blk.type === "heading" ? `h${blk.level || 2}` : blk.type === "list" ? (blk.ordered ? "ol" : "ul") : blk.type;
    const isConvertible = ["text", "heading", "list", "callout", "math", "image"].includes(blk.type);
    const isKindOpen = sheetState.openKindBlkId === blk.id;
    const isMenuOpen = sheetState.openMenuBlkId === blk.id;
    const isMoveOpen = sheetState.moveBlkId === blk.id;
    const anyPopOpen = isKindOpen || isMenuOpen || isMoveOpen;

    const kindTrigger = isConvertible
      ? `<button type="button" class="sh-blk-btn is-kind-chip ${isKindOpen ? "active" : ""}" data-sh-kind-toggle="${esc(blk.id)}" title="${T("Block-Typ wechseln", "Change block type")}">${esc(blockKindGlyph(blk))}</button>`
      : `<span class="sh-blk-kind mono">${esc(blockKindGlyph(blk))}</span>`;

    const kindPop =
      isConvertible && isKindOpen
        ? `<div class="sh-micro-pop is-kind-pop" data-sh-micro-pop="kind">
             <button type="button" class="sh-pop-chip ${curK === "text" ? "active" : ""}" data-sh-convert="text" data-sh-bid="${esc(blk.id)}">¶ ${T("Text", "Text")}</button>
             <button type="button" class="sh-pop-chip ${curK === "h2" ? "active" : ""}" data-sh-convert="h2" data-sh-bid="${esc(blk.id)}">H ${T("Titel", "Heading")}</button>
             <button type="button" class="sh-pop-chip ${curK === "ul" ? "active" : ""}" data-sh-convert="ul" data-sh-bid="${esc(blk.id)}">• ${T("Liste", "List")}</button>
             <button type="button" class="sh-pop-chip ${curK === "callout" ? "active" : ""}" data-sh-convert="callout" data-sh-bid="${esc(blk.id)}">▭ ${T("Kasten", "Callout")}</button>
             <button type="button" class="sh-pop-chip ${curK === "math" ? "active" : ""}" data-sh-convert="math" data-sh-bid="${esc(blk.id)}">∑ ${T("Formel", "Math")}</button>
             <button type="button" class="sh-pop-chip ${curK === "image" ? "active" : ""}" data-sh-convert="image" data-sh-bid="${esc(blk.id)}">▣ ${T("Bild", "Image")}</button>
           </div>`
        : "";

    const rmAttr =
      parentType === "row"
        ? `data-sh-row-rm-col="${esc(parentId)}::${idxInParent}"`
        : `data-sh-del-blk="${esc(blk.id)}"`;
    const reorderItems =
      parentType === "colstack"
        ? `<button type="button" class="sh-pop-item" data-sh-pane-move="${esc(blk.id)}::-1" ${idxInParent <= 0 ? "disabled" : ""}><span>↑</span><span>${T("Nach oben", "Move up")}</span></button>
           <button type="button" class="sh-pop-item" data-sh-pane-move="${esc(blk.id)}::1" ${idxInParent >= siblingCount - 1 ? "disabled" : ""}><span>↓</span><span>${T("Nach unten", "Move down")}</span></button>`
        : `<button type="button" class="sh-pop-item" data-sh-swap-pane="${esc(blk.id)}"><span>⇄</span><span>${T("Mit Nachbarspalte tauschen", "Swap with sibling")}</span></button>`;

    const menuPop = isMenuOpen
      ? `<div class="sh-micro-pop is-act-pop" data-sh-micro-pop="menu">
           ${reorderItems}
           <button type="button" class="sh-pop-item" data-sh-pane-lift="${esc(blk.id)}"><span>↗</span><span>${T("Auf volle Breite heben", "Lift to full width")}</span></button>
           <button type="button" class="sh-pop-item" data-sh-move-blk-toggle="${esc(blk.id)}"><span>→</span><span>${T("In anderes Blatt…", "Move to sheet…")}</span></button>
           <div class="sh-pop-sep"></div>
           <button type="button" class="sh-pop-item is-del" ${rmAttr}><span>×</span><span>${T("Kachel entfernen", "Close pane")}</span></button>
         </div>`
      : "";

    return `<div class="sh-col-mini ${anyPopOpen ? "is-move-open" : ""}">
         <span class="sh-drag-handle" draggable="true" data-sh-drag-blk="${esc(blk.id)}" title="${T("Ziehen zum Verschieben oder seitlich/vertikal einrasten", "Drag to move or snap beside/above another pane")}">⋮⋮</span>
         ${kindTrigger}
         <div class="sh-col-mini-right">
           ${blk.type !== "divider" ? `<button type="button" class="sh-blk-btn" data-sh-split-v="${esc(blk.id)}" title="${T("Nebeneinander teilen (12-Spalten-Raster)", "Split side-by-side (12-col grid)")}">|</button>` : ""}
           <button type="button" class="sh-blk-btn" data-sh-split-h="${esc(blk.id)}" title="${T("Untereinander teilen", "Split top / bottom")}">—</button>
           <button type="button" class="sh-blk-btn ${isMenuOpen ? "active" : ""}" data-sh-menu-toggle="${esc(blk.id)}" title="${T("Weitere Aktionen", "More actions")}">⋯</button>
         </div>
         ${kindPop}
         ${menuPop}
         ${doc ? renderMoveToSheetPop(blk.id, doc) : ""}
       </div>`;
  }

  function renderNestedNodeHtml(node, parentId, idxInParent, parentType, doc, cites, eqCounter, isPreview, depth = 1, siblingCount = 2) {
    if (!node) return "";
    // Nested horizontal split (row) inside a colstack or column!
    if (node.type === "row" && Array.isArray(node.cols) && node.cols.length >= 2) {
      return renderRowContainerHtml(node, idxInParent, 1, doc, cites, eqCounter, isPreview, depth);
    }
    // Nested vertical stack (colstack) inside a row column!
    if (node.type === "colstack" && Array.isArray(node.items) && node.items.length >= 2) {
      const heights = normalizeStackHeights(node.heights, node.items.length);
      const nItems = node.items.length;
      const ratioChip = heights.join("—");
      const stackCtrl = !isPreview
        ? `<div class="sh-colstack-ctrl">
             <button type="button" class="sh-blk-btn is-ratio-chip" data-sh-stack-cycle="${esc(node.id)}" title="${T("Höhenverhältnis durchschalten (oder Haarlinie ziehen · Doppelklick = 1:1)", "Cycle vertical ratio (or drag hairline · double-click = 1:1)")}">${esc(ratioChip)}</button>
             ${nItems < 12 ? `<button type="button" class="sh-blk-btn" data-sh-stack-add="${esc(node.id)}" title="${T("Weitere Kachel darunter anbauen", "Add pane below")}">+—</button>` : ""}
             <button type="button" class="sh-blk-btn" data-sh-stack-swap="${esc(node.id)}" title="${T("Ebenen drehen", "Rotate panes")}">⇅</button>
           </div>`
        : "";
      const pieces = [];
      node.items.forEach((item, si) => {
        if (!isPreview && si > 0) {
          pieces.push(
            `<div class="sh-row-splitter" data-sh-hsplitter="${esc(node.id)}::${si - 1}" title="${T("Haarlinie ziehen (Doppelklick = 1:1)", "Drag hairline (double-click = 1:1)")}"><span class="sh-hsplitter-line"></span><span class="sh-splitter-tip mono">${esc(formatPairFraction(heights[si - 1], heights[si], " — "))}</span></div>`
          );
        }
        const isContainer = item.type === "row" || item.type === "colstack";
        pieces.push(
          `<div class="sh-stack-pane ${isContainer ? "is-container" : ""}" data-sh-block="${esc(item.id)}" data-sh-stack-parent="${esc(node.id)}" data-sh-stack-idx="${si}">
             ${isContainer ? renderNestedNodeHtml(item, node.id, si, "colstack", doc, cites, eqCounter, isPreview, depth + 1, nItems) : `${!isPreview ? renderPaneMicroBar(item, node.id, si, "colstack", doc, nItems) : ""}${renderLeafInnerHtml(item, cites, eqCounter, isPreview)}`}
           </div>`
        );
      });
      const tpl = isPreview
        ? `style="grid-template-rows:${buildViewStackTemplate(heights)};"`
        : `style="grid-template-rows:${buildWriteStackTemplate(heights)};"`;
      return `${stackCtrl}<div class="sh-colstack-grid ${isPreview ? "is-view" : "is-write"}" data-sh-colstack-grid="${esc(node.id)}" data-sh-block="${esc(node.id)}" ${tpl}>${pieces.join("")}</div>`;
    }
    // Leaf block directly inside a column or stack!
    return `${!isPreview ? renderPaneMicroBar(node, parentId, idxInParent, parentType, doc, siblingCount) : ""}${renderLeafInnerHtml(node, cites, eqCounter, isPreview)}`;
  }

  function renderRowContainerHtml(b, idx, total, doc, cites, eqCounter, isPreview, depth = 0) {
    const widths = normalizeRowWidths(b.widths, b.cols.length, b.ratio);
    const nCols = b.cols.length;
    const curKey = widths.join(",");
    const ratioChip = widths.join("·");
    const isMenuOpen = sheetState.openMenuBlkId === b.id;
    const isMoveOpen = sheetState.moveBlkId === b.id;
    const presets =
      nCols === 2
        ? [
            ["3,9", "3·9"],
            ["4,8", "4·8"],
            ["6,6", "6·6"],
            ["8,4", "8·4"],
            ["9,3", "9·3"],
          ]
        : nCols === 3
          ? [
              ["4,4,4", "4·4·4"],
              ["3,6,3", "3·6·3"],
              ["6,3,3", "6·3·3"],
              ["3,3,6", "3·3·6"],
            ]
          : nCols === 4
            ? [["3,3,3,3", "3·3·3·3"]]
            : [];

    const rowMenuPop = isMenuOpen
      ? `<div class="sh-micro-pop is-act-pop" data-sh-micro-pop="menu">
           ${
             presets.length
               ? `<div class="sh-pop-presets">
                    ${presets.map(([wStr, lbl]) => `<button type="button" class="sh-pop-chip ${curKey === wStr ? "active" : ""}" data-sh-row-widths="${esc(b.id)}::${wStr}">${lbl}</button>`).join("")}
                  </div>
                  <div class="sh-pop-sep"></div>`
               : ""
           }
           <button type="button" class="sh-pop-item" data-sh-row-swap="${esc(b.id)}"><span>⇄</span><span>${T("Spalten drehen", "Swap columns")}</span></button>
           <button type="button" class="sh-pop-item" data-sh-row-unsplit="${esc(b.id)}"><span>≡</span><span>${T("Wieder einspaltig stapeln", "Stack into single column")}</span></button>
           ${
             depth === 0
               ? `<button type="button" class="sh-pop-item" data-sh-move="-1" data-sh-bid="${esc(b.id)}" ${idx === 0 ? "disabled" : ""}><span>↑</span><span>${T("Zeile nach oben", "Move row up")}</span></button>
                  <button type="button" class="sh-pop-item" data-sh-move="1" data-sh-bid="${esc(b.id)}" ${idx === total - 1 ? "disabled" : ""}><span>↓</span><span>${T("Zeile nach unten", "Move row down")}</span></button>
                  <button type="button" class="sh-pop-item" data-sh-add-after="text" data-sh-bid="${esc(b.id)}"><span>+</span><span>${T("Absatz darunter", "Paragraph below")}</span></button>
                  <button type="button" class="sh-pop-item" data-sh-move-blk-toggle="${esc(b.id)}"><span>→</span><span>${T("In anderes Blatt…", "Move to sheet…")}</span></button>`
               : ""
           }
           <div class="sh-pop-sep"></div>
           <button type="button" class="sh-pop-item is-del" data-sh-del-blk="${esc(b.id)}"><span>×</span><span>${T("Zeile entfernen", "Delete row")}</span></button>
         </div>`
      : "";

    const rowCtrl = !isPreview
      ? `<div class="sh-blk-ctrl is-row-ctrl ${depth > 0 ? "is-nested-row-ctrl" : ""} ${isMenuOpen || isMoveOpen ? "is-move-open" : ""}">
           <div class="sh-blk-styles">
             <span class="sh-drag-handle" draggable="true" data-sh-drag-blk="${esc(b.id)}" title="${T("Zeile ziehen", "Drag row")}">⋮⋮</span>
             <button type="button" class="sh-blk-btn is-ratio-chip" data-sh-row-cycle="${esc(b.id)}" title="${T("12-Spalten-Verhältnis durchschalten (oder Haarlinie ziehen · Doppelklick = gleichmäßig)", "Cycle 12-column Swiss ratio (or drag hairline · double-click = equal)")}">${esc(ratioChip)} <span class="sh-ratio-unit">/12</span></button>
           </div>
           <div class="sh-blk-btns">
             ${nCols < 12 ? `<button type="button" class="sh-blk-btn" data-sh-row-add-col="${esc(b.id)}" title="${T("Weitere Spalte rechts anbauen", "Add column to the right")}">+|</button>` : ""}
             <button type="button" class="sh-blk-btn ${isMenuOpen ? "active" : ""}" data-sh-menu-toggle="${esc(b.id)}" title="${T("Zeilen-Optionen & Presets", "Row options & presets")}">⋯</button>
           </div>
           ${rowMenuPop}
           ${depth === 0 ? renderMoveToSheetPop(b.id, doc) : ""}
         </div>`
      : "";

    const gridPieces = [];
    let rowHasColstack = false;
    b.cols.forEach((colNode, ci) => {
      if (!isPreview && ci > 0) {
        gridPieces.push(
          `<div class="sh-col-splitter" data-sh-splitter="${esc(b.id)}::${ci - 1}" title="${T("Haarlinie ziehen zum Einrasten im 12-Spalten-Raster (Doppelklick = gleichmäßig)", "Drag hairline to snap on 12-col grid (double-click = equal)")}"><span class="sh-splitter-line"></span><span class="sh-splitter-tip mono">${widths[ci - 1]} | ${widths[ci]}</span></div>`
        );
      }
      const isColstack = colNode.type === "colstack" && Array.isArray(colNode.items) && colNode.items.length >= 2;
      if (isColstack) rowHasColstack = true;
      const isNestedContainer = colNode.type === "row" || colNode.type === "colstack";
      gridPieces.push(`
          <div class="sh-col ${isNestedContainer ? "is-container" : ""}${isColstack ? " has-colstack" : ""}" data-sh-block="${esc(colNode.id)}" data-sh-col-parent="${esc(b.id)}" data-sh-col-idx="${ci}">
            ${renderNestedNodeHtml(colNode, b.id, ci, "row", doc, cites, eqCounter, isPreview, depth + 1, nCols)}
          </div>`);
    });

    const gridTpl = isPreview ? buildViewRowTemplate(widths) : buildWriteRowTemplate(widths);
    const rowTufteCls = depth === 0 && normalizeSheetTemplate(doc?.template) === "tufte" ? ` is-tufte-${resolveTuftePlace(b)}` : "";
    return `
      <div class="sh-blk kind-row ${depth > 0 ? "is-nested-row" : ""}${rowTufteCls} ${isMenuOpen || isMoveOpen ? "is-move-open" : ""}" data-sh-block="${esc(b.id)}">
        ${rowCtrl}
        <div class="sh-row-grid ${isPreview ? "is-view" : "is-write"}${rowHasColstack ? " has-colstack" : ""}" data-sh-row-grid="${esc(b.id)}" style="grid-template-columns:${gridTpl};">${gridPieces.join("")}</div>
      </div>`;
  }

  function renderBlockHtml(b, idx, total, doc, cites, eqCounter) {
    const isPreview = sheetState.viewMode === "preview";
    const tpl = normalizeSheetTemplate(doc?.template);

    // Recursive BSP Tiled Row (2 to 12 columns, each column can contain leaves, colstacks, or nested rows!)
    if (b.type === "row" && Array.isArray(b.cols) && b.cols.length >= 2) {
      return renderRowContainerHtml(b, idx, total, doc, cites, eqCounter, isPreview, 0);
    }

    const isTextLike = ["text", "heading", "list", "callout"].includes(b.type);
    const curKindKey =
      b.type === "heading" ? `h${b.level || 2}` : b.type === "list" ? (b.ordered ? "ol" : "ul") : b.type;
    const tuftePlace = tpl === "tufte" ? resolveTuftePlace(b) : "main";
    const tufteBtnHtml =
      tpl === "tufte" && b.type !== "divider" && b.type !== "heading"
        ? `<button type="button" class="sh-blk-btn ${tuftePlace !== "main" ? "active" : ""}" data-sh-tufte-place="${esc(b.id)}" title="${T("Tufte-Position umschalten (Hauptspalte / Randspalte / Volle Breite)", "Toggle Tufte placement (main / margin / full width)")}">${tuftePlace === "margin" ? T("↦ Rand", "↦ Margin") : tuftePlace === "wide" ? T("↔ Breit", "↔ Wide") : T("Rand", "Margin")}</button>`
        : "";

    const isKindOpen = sheetState.openKindBlkId === b.id;
    const isMenuOpen = sheetState.openMenuBlkId === b.id;
    const isMoveOpen = sheetState.moveBlkId === b.id;
    const anyPopOpen = isKindOpen || isMenuOpen || isMoveOpen;

    const kindPop =
      isTextLike && isKindOpen
        ? `<div class="sh-micro-pop is-kind-pop" data-sh-micro-pop="kind">
             <button type="button" class="sh-pop-chip ${curKindKey === "text" ? "active" : ""}" data-sh-convert="text" data-sh-bid="${esc(b.id)}">¶ ${T("Text", "Text")}</button>
             <button type="button" class="sh-pop-chip ${curKindKey === "h1" ? "active" : ""}" data-sh-convert="h1" data-sh-bid="${esc(b.id)}">H1</button>
             <button type="button" class="sh-pop-chip ${curKindKey === "h2" ? "active" : ""}" data-sh-convert="h2" data-sh-bid="${esc(b.id)}">H2</button>
             <button type="button" class="sh-pop-chip ${curKindKey === "h3" ? "active" : ""}" data-sh-convert="h3" data-sh-bid="${esc(b.id)}">H3</button>
             <button type="button" class="sh-pop-chip ${curKindKey === "ul" ? "active" : ""}" data-sh-convert="ul" data-sh-bid="${esc(b.id)}">• ${T("Liste", "List")}</button>
             <button type="button" class="sh-pop-chip ${curKindKey === "ol" ? "active" : ""}" data-sh-convert="ol" data-sh-bid="${esc(b.id)}">1. ${T("Num.", "Num.")}</button>
             <button type="button" class="sh-pop-chip ${curKindKey === "callout" ? "active" : ""}" data-sh-convert="callout" data-sh-bid="${esc(b.id)}">▭ ${T("Kasten", "Callout")}</button>
           </div>`
        : "";

    const menuPop = isMenuOpen
      ? `<div class="sh-micro-pop is-act-pop" data-sh-micro-pop="menu">
           <button type="button" class="sh-pop-item" data-sh-move="-1" data-sh-bid="${esc(b.id)}" ${idx === 0 ? "disabled" : ""}><span>↑</span><span>${T("Nach oben", "Move up")}</span></button>
           <button type="button" class="sh-pop-item" data-sh-move="1" data-sh-bid="${esc(b.id)}" ${idx === total - 1 ? "disabled" : ""}><span>↓</span><span>${T("Nach unten", "Move down")}</span></button>
           <button type="button" class="sh-pop-item" data-sh-add-after="text" data-sh-bid="${esc(b.id)}"><span>+</span><span>${T("Absatz darunter", "Paragraph below")}</span></button>
           <button type="button" class="sh-pop-item" data-sh-move-blk-toggle="${esc(b.id)}"><span>→</span><span>${T("In anderes Blatt…", "Move to sheet…")}</span></button>
           <div class="sh-pop-sep"></div>
           <button type="button" class="sh-pop-item is-del" data-sh-del-blk="${esc(b.id)}"><span>×</span><span>${T("Block entfernen", "Delete block")}</span></button>
         </div>`
      : "";

    const styleBar = isTextLike
      ? `<div class="sh-blk-styles">
           <span class="sh-drag-handle" draggable="true" data-sh-drag-blk="${esc(b.id)}" title="${T("Ziehen zum Sortieren — an linken/rechten Rand ziehen für 12-Spalten-Raster", "Drag to reorder — drop on left/right edge to snap into 12-col grid")}">⋮⋮</span>
           <button type="button" class="sh-blk-btn is-kind-chip ${isKindOpen ? "active" : ""}" data-sh-kind-toggle="${esc(b.id)}" title="${T("Block-Stil wechseln (¶ / H1–H3 / Liste / Kasten)", "Switch block style (¶ / H1–H3 / List / Callout)")}">${esc(blockKindGlyph(b))} <span class="sh-chip-caret">▾</span></button>
           ${tufteBtnHtml}
         </div>`
      : `<div class="sh-blk-styles"><span class="sh-drag-handle" draggable="true" data-sh-drag-blk="${esc(b.id)}" title="${T("Ziehen zum Sortieren oder Kacheln", "Drag to reorder or tile")}">⋮⋮</span><span class="sh-blk-kind mono">${esc(blockKindGlyph(b))}</span>${tufteBtnHtml}</div>`;

    const controlsHtml = !isPreview
      ? `<div class="sh-blk-ctrl ${anyPopOpen ? "is-move-open" : ""}">
           ${styleBar}
           <div class="sh-blk-btns">
             ${b.type !== "divider" ? `<button type="button" class="sh-blk-btn" data-sh-split-row="${esc(b.id)}" data-sh-split-v="${esc(b.id)}" title="${T("In 2 Spalten teilen (12-Spalten-Raster)", "Split into 2 columns (12-col grid)")}">|</button>` : ""}
             <button type="button" class="sh-blk-btn" data-sh-split-h="${esc(b.id)}" title="${T("Darunter teilen", "Split below")}">—</button>
             <button type="button" class="sh-blk-btn ${isMenuOpen ? "active" : ""}" data-sh-menu-toggle="${esc(b.id)}" title="${T("Weitere Aktionen", "More actions")}">⋯</button>
           </div>
           ${kindPop}
           ${menuPop}
           ${renderMoveToSheetPop(b.id, doc)}
         </div>`
      : "";

    const tufteCls = tpl === "tufte" ? ` is-tufte-${tuftePlace}` : "";
    return `
      <div class="sh-blk kind-${esc(b.type)}${tufteCls} ${anyPopOpen ? "is-move-open" : ""}" data-sh-block="${esc(b.id)}">
        ${controlsHtml}
        <div class="sh-blk-body">${renderLeafInnerHtml(b, cites, eqCounter, isPreview)}</div>
      </div>`;
  }

  function renderSheet() {
    const host = document.getElementById("sheet-workspace");
    if (!host) return;
    hideFormatPopover();
    const doc = activeDoc();
    const cites = collectCitations(doc);
    const queryRes = queryFeedCards();
    const wc = countWords(doc);
    const isPreview = sheetState.viewMode === "preview";
    const hCols = maxHorizontalCols(doc.blocks);
    const isA4Flow = doc.boardMode === "a4";
    // v69 Unified Adaptive Sheet Canvas: starts calm at 740px Bogen width, breathes to 880px at 2 cols, and grows organically per column (hCols * 340px) without filling ultrawide screens; A4 toggle cleanly reflows even wide boards into 794px!
    const isBoard = !isA4Flow && hCols >= 2;
    const boardMinPx = hCols >= 3 ? hCols * 340 : 880;

    const eqCounter = { n: 0 };
    const visibleBlocks = isPreview ? (doc.blocks || []).filter((b) => !isBlockEmpty(b)) : doc.blocks || [];
    const blocksHtml = visibleBlocks
      .map((b, i) => renderBlockHtml(b, i, visibleBlocks.length, doc, cites, eqCounter))
      .join("");

    const replyBannerHtml = doc.replyTo
      ? `<div class="sh-reply-banner">
           <span>↳ ${T("Antwort auf", "Reply to")} <strong>${esc(doc.replyTo.author || "")}</strong>${doc.replyTo.title ? `: „${esc(doc.replyTo.title)}“` : ""}</span>
           <span style="display:inline-flex;gap:4px;">
             ${doc.replyTo.baseId ? `<button type="button" class="sh-mini-btn" data-sh-open-card="${esc(doc.replyTo.baseId)}">${T("Original ↗", "Original ↗")}</button>` : ""}
             ${!isPreview ? `<button type="button" class="sh-mini-btn" id="btn-sh-clear-reply" title="${T("Verknüpfung lösen (eigenständiges Blatt)", "Unlink reply (standalone sheet)")}">×</button>` : ""}
           </span>
         </div>`
      : "";

    const cascadeBannerHtml = (() => {
      const ref = normalizeCascadeRef(doc.cascadeRef);
      if (!ref) return "";
      const stKey = ref.effectiveState || ref.status || "ready";
      const stLabel =
        stKey === "done"
          ? T("Grün / Erledigt", "Done")
          : stKey === "active"
            ? T("Aktiv", "Active")
            : stKey === "locked"
              ? T("Blockiert", "Locked")
              : T("Bereit", "Ready");
      const metaBits = [
        ref.laneName ? `${ref.laneIcon ? ref.laneIcon + " " : ""}${ref.laneName}` : "",
        `${T("Tiefe", "Depth")} ${ref.depth}/3`,
        ref.effort ? `~${ref.effort}h` : "",
        ref.deadlineLabel ? `${T("Frist", "Due")}: ${ref.deadlineLabel}` : "",
      ].filter(Boolean);
      const cUrl = ref.cascadeUrl || (window.FEED_PERSONAL_OS?.getCascadeUrl?.() || "");
      const safeHref = /^https?:\/\//i.test(cUrl) ? cUrl : "";
      const isDone = stKey === "done" || ref.status === "done";
      const isActive = stKey === "active" || ref.status === "active";
      return `<div class="sh-cascade-banner is-${esc(stKey)}" role="region" aria-label="${T("Cascade-PM Arbeitsblatt", "Cascade-PM worksheet")}">
        <div class="sh-cas-info">
          <span class="mono sh-cas-kicker">CASCADE</span>
          <span class="mono sh-cas-state is-${esc(stKey)}">${esc(stLabel)}</span>
          ${metaBits.length ? `<span class="mono sh-cas-meta">${esc(metaBits.join(" · "))}</span>` : ""}
        </div>
        <div class="sh-cas-actions">
          ${!isDone && !isActive ? `<button type="button" class="sh-mini-btn" data-sh-cascade-act="start" data-sh-cascade-id="${esc(ref.taskId)}">▶ ${T("Aktiv", "Active")}</button>` : ""}
          ${!isDone && ref.depth < 3 ? `<button type="button" class="sh-mini-btn" data-sh-cascade-act="depth" data-sh-cascade-id="${esc(ref.taskId)}" title="${T("Tiefe in Cascade +1 erhöhen", "Increase depth +1 in Cascade")}">+1 ${T("Tiefe", "Depth")}</button>` : ""}
          ${!isDone ? `<button type="button" class="sh-mini-btn is-done-btn" data-sh-cascade-act="done" data-sh-cascade-id="${esc(ref.taskId)}">✓ ${T("Erledigt", "Done")}</button>` : `<button type="button" class="sh-mini-btn" data-sh-cascade-act="reopen" data-sh-cascade-id="${esc(ref.taskId)}">↺ ${T("Öffnen", "Reopen")}</button>`}
          <button type="button" class="sh-mini-btn" data-sh-cascade-act="refresh" data-sh-cascade-id="${esc(ref.taskId)}" title="${T("Status aus Cascade aktualisieren", "Refresh status from Cascade")}">↻</button>
          ${safeHref ? `<a class="sh-mini-btn" href="${esc(safeHref)}" target="_blank" rel="noopener noreferrer">Cascade ↗</a>` : ""}
        </div>
      </div>`;
    })();

    const existingFolders = Array.from(
      new Set(sheetState.docs.map((d) => String(d.folder || "").trim()).filter(Boolean))
    ).sort();
    const folderDatalistHtml = `<datalist id="sh-folder-datalist">${existingFolders.map((fn) => `<option value="${esc(fn)}"></option>`).join("")}</datalist>`;
    const assignableSpaces = (sheetState.bridge?.getContext?.()?.spaces || []).filter((s) => s && !s.isUserSpace);
    const activeDocSpaceId = doc.spaceId || getActiveFeedSpaceId() || (assignableSpaces[0]?.id || "");
    const activeDocSpaceObj = assignableSpaces.find((s) => s.id === activeDocSpaceId) || assignableSpaces[0] || null;
    const spaceAssignHtml = assignableSpaces.length
      ? !isPreview
        ? `<select id="sh-doc-space-sel" class="sh-doc-folder-inp mono" aria-label="${T("Fach dieses Blatts", "Bay for this sheet")}" title="${T("Fach / Sammlung, in dem dieses Blatt abgelegt wird", "Bay / collection where this sheet lives")}">${assignableSpaces
            .map((sp) => `<option value="${esc(sp.id)}"${activeDocSpaceObj && sp.id === activeDocSpaceObj.id ? " selected" : ""}>${esc(T("Fach", "Bay"))}: ${esc(sp.name)}</option>`)
            .join("")}</select>`
        : activeDocSpaceObj
        ? `<span class="sh-doc-folder-pill mono">${esc(T("Fach", "Bay"))}: ${esc(activeDocSpaceObj.name)}</span>`
        : ""
      : "";
    const tagsHtml = `
      <div class="sh-doc-tags">
        ${spaceAssignHtml}
        ${
          !isPreview
            ? `<input type="text" id="sh-doc-folder-inp" class="sh-doc-folder-inp mono" list="sh-folder-datalist" value="${esc(doc.folder || "")}" placeholder="${T("Ordner…", "Folder…")}" aria-label="${T("Blatt-Ordner", "Sheet folder")}" title="${T("Optionaler Ordner zur Gliederung deiner Blätter (z. B. Musik, Recherche)", "Optional folder to organize your sheets")}" />${folderDatalistHtml}`
            : doc.folder
            ? `<span class="sh-doc-folder-pill mono">${esc(doc.folder)}</span>`
            : ""
        }
        ${(doc.tags || [])
          .map(
            (tg) =>
              `<span class="sh-doc-tag">#${esc(tg)}${!isPreview ? `<button type="button" data-sh-rm-tag="${esc(tg)}" title="${T("Tag entfernen", "Remove tag")}">×</button>` : ""}</span>`
          )
          .join("")}
        ${
          !isPreview
            ? `<input type="text" id="sh-add-tag-inp" class="sh-add-tag-inp mono" placeholder="${T("+ #tag", "+ #tag")}" aria-label="${T("Tag hinzufügen", "Add tag")}" />
               <button type="button" id="btn-sh-geo-pick" class="sh-geo-btn mono ${doc.geo ? "is-set" : ""}" title="${T("Optionalen Ort & Unschärfe festlegen (kein Auto-GPS)", "Set optional place & fuzzing (zero auto-GPS)")}">${doc.geo && window.FeedMapLens?.formatGeoSummary ? `◎ ${esc(window.FeedMapLens.formatGeoSummary(doc.geo))}` : T("+ Ort", "+ Place")}</button>`
            : doc.geo && window.FeedMapLens?.formatGeoSummary
            ? `<span class="sh-doc-folder-pill mono">◎ ${esc(window.FeedMapLens.formatGeoSummary(doc.geo))}</span>`
            : ""
        }
      </div>`;

    const isForeignLive = Boolean(doc.liveId && !doc.liveSecret);
    const foreignLiveBarHtml = isForeignLive
      ? `<div class="sh-playlist-bar">
           <span class="mono sm">${T("↻ Live-Abo (fremdes Blatt · aktualisiert sich automatisch)", "↻ Live subscription (external sheet · auto-updates)")}</span>
           <button type="button" class="sh-tb-btn" id="btn-sh-live-refresh">${T("↻ Prüfen", "↻ Check")}</button>
           <button type="button" class="sh-tb-btn is-primary" id="btn-sh-live-fork" title="${T("Eigene bearbeitbare Kopie in deinem Fach anlegen (Original-Abo bleibt erhalten)", "Create your own editable copy in your bay (keeps subscription intact)")}">${T("Eigene Kopie", "Fork copy")}</button>
         </div>`
      : "";
    const sheetTracks = collectSheetPlayableTracks(doc);
    const sheetPlaying = Boolean(sheetTracks.length && sheetState.bridge?.isSheetPlaying?.(doc.id));
    const playlistBarHtml = sheetTracks.length
      ? `<div class="sh-playlist-bar">
           <button type="button" class="sh-tb-btn ${sheetPlaying ? "active" : "is-primary"}" id="btn-sh-play-all" title="${T("Alle Tracks dieses Blatts in der aktuellen Reihenfolge abspielen", "Play all tracks on this sheet in current order")}">${sheetPlaying ? `■ ${T("Stopp", "Stop")}` : `▶ ${T("Blatt abspielen", "Play sheet")} (${sheetTracks.length})`}</button>
           <span class="mono sm muted">${sheetTracks.length} ${sheetTracks.length === 1 ? "Track" : "Tracks"}${!isPreview && !isForeignLive ? ` · ${T("per ⋮⋮ frei sortierbar", "drag ⋮⋮ to reorder")}` : ""}</span>
         </div>`
      : "";

    const addBarHtml = !isPreview
      ? `<div class="sh-add-bar" role="toolbar" aria-label="${T("Block hinzufügen", "Add block")}">
           <button type="button" class="sh-add-btn" data-sh-add-end="text">${T("+ Absatz", "+ Paragraph")}</button>
           <button type="button" class="sh-add-btn ${sheetState.addTrackOpen ? "active" : ""}" id="btn-sh-add-track" title="${T("Musik-Link (Bandcamp, YouTube, SoundCloud, Audius, Archive) als verschiebbaren Track-Block hinzufügen", "Add music link (Bandcamp, YouTube, SoundCloud, Audius, Archive) as draggable track block")}">${T("+ Track", "+ Track")}</button>
           <button type="button" class="sh-add-btn" data-sh-add-end="row" title="${T("Neue 12-Spalten-Zeile (2 Spalten)", "New 12-column row (2 columns)")}">${T("+ 2 Spalten |", "+ 2 Columns |")}</button>
           <button type="button" class="sh-add-btn" data-sh-add-end="image">${T("+ Bild", "+ Image")}</button>
           <button type="button" class="sh-add-btn" data-sh-add-end="callout">${T("+ Kasten", "+ Callout")}</button>
           <button type="button" class="sh-add-btn ${sheetState.addMoreOpen ? "active" : ""}" id="btn-sh-add-more">${sheetState.addMoreOpen ? T("Weniger ▴", "Less ▴") : T("Mehr ▾", "More ▾")}</button>
           ${
             sheetState.addMoreOpen
               ? `<span class="sh-add-more-grp">
                    <button type="button" class="sh-add-btn" data-sh-add-end="heading">${T("+ Kapitel", "+ Heading")}</button>
                    <button type="button" class="sh-add-btn" data-sh-add-end="list">${T("+ Liste", "+ List")}</button>
                    <button type="button" class="sh-add-btn" data-sh-add-end="table">${T("+ Tabelle", "+ Table")}</button>
                    <button type="button" class="sh-add-btn" data-sh-add-end="math">${T("+ Formel", "+ Math")}</button>
                    <button type="button" class="sh-add-btn" data-sh-add-end="divider">${T("+ Linie", "+ Rule")}</button>
                  </span>`
               : ""
           }
         </div>
         ${
           sheetState.addTrackOpen
             ? `<div class="sh-add-track-row" id="sh-add-track-row">
                  <input type="url" id="sh-add-track-url" class="sh-add-track-inp" placeholder="${T("Bandcamp-, YouTube-, SoundCloud-, Audius- oder Archive-Link einfügen …", "Paste Bandcamp, YouTube, SoundCloud, Audius or Archive link …")}" />
                  <input type="text" id="sh-add-track-title" class="sh-add-track-title" placeholder="${T("Titel (optional)", "Title (optional)")}" />
                  <button type="button" class="sh-tb-btn is-primary" id="btn-sh-add-track-submit">${T("Hinzufügen", "Add")}</button>
                  <button type="button" class="sh-tb-btn" id="btn-sh-add-track-cancel" aria-label="${T("Abbrechen", "Cancel")}">×</button>
                </div>`
             : ""
         }`
      : "";

    const bibHtml = cites.length
      ? `<section class="sh-bib">
           <div class="sh-bib-head">
             <span class="mono">${T("QUELLEN", "REFERENCES")} (${cites.length})</span>
             <button type="button" class="sh-mini-btn mono" id="btn-sh-copy-bib" title="${T("Alle zitierten Quellen als BibTeX (.bib) kopieren", "Copy all cited sources as BibTeX (.bib)")}">BibTeX</button>
           </div>
           <ol class="sh-bib-list">
             ${cites
               .map(({ num, block }) => {
                 const safeU = /^https?:\/\//i.test(block.url || "") ? block.url : "";
                 const acc = block.accessedAt ? ` <span class="mono sm muted">(${T("Abgerufen", "Accessed")} ${esc(block.accessedAt)})</span>` : "";
                 return `<li><span class="mono">[${num}]</span> <strong>${esc(block.author || "")}</strong> — ${esc(block.title || "")}${acc}${block.cardId ? ` <button type="button" class="sh-mini-btn" data-sh-open-card="${esc(block.cardId)}">${T("Im Feed ↗", "In Feed ↗")}</button>` : ""}${block.doi ? ` <a class="sh-mini-btn" href="https://doi.org/${encodeURIComponent(block.doi)}" target="_blank" rel="noopener noreferrer">DOI ↗</a>` : ""}${safeU ? ` <a class="sh-mini-btn" href="${esc(safeU)}" target="_blank" rel="noopener noreferrer">Web ↗</a> <a class="sh-mini-btn" href="https://web.archive.org/web/*/${esc(safeU)}" target="_blank" rel="noopener noreferrer">Wayback ↗</a>` : ""}</li>`;
               })
               .join("")}
           </ol>
         </section>`
      : "";

    const fmtPopHtml = `
      <div id="sh-fmt-pop" class="sh-fmt-pop hidden" role="toolbar" aria-label="${T("Textformatierung", "Text formatting")}">
        <div class="sh-fmt-row" id="sh-fmt-main-row">
          <button type="button" class="sh-fmt-btn" data-sh-fmt="strong" title="${T("Fett (Strg+B)", "Bold (Ctrl+B)")}"><strong>B</strong></button>
          <button type="button" class="sh-fmt-btn" data-sh-fmt="em" title="${T("Kursiv (Strg+I)", "Italic (Ctrl+I)")}"><em>I</em></button>
          <button type="button" class="sh-fmt-btn" data-sh-fmt="u" title="${T("Unterstrichen (Strg+U)", "Underline (Ctrl+U)")}"><u>U</u></button>
          <button type="button" class="sh-fmt-btn mono" data-sh-fmt="code" title="Code">&lt;/&gt;</button>
          <span class="sh-fmt-sep"></span>
          <button type="button" class="sh-fmt-btn" data-sh-fmt="link-open" title="${T("Link hinzufügen", "Add link")}">Link</button>
          <button type="button" class="sh-fmt-btn" data-sh-fmt="math-open" title="${T("Inline-Formel einfügen", "Insert inline formula")}">∑</button>
          <span class="sh-fmt-sep"></span>
          <button type="button" class="sh-fmt-btn" data-sh-fmt="clear" title="${T("Formatierung entfernen", "Clear formatting")}">Tx</button>
        </div>
        <div class="sh-fmt-prompt hidden" id="sh-fmt-prompt-row">
          <input type="text" id="sh-fmt-prompt-inp" class="sh-fmt-inp mono" placeholder="https://…" />
          <button type="button" class="sh-fmt-btn is-apply" id="btn-sh-fmt-apply">✓</button>
          <button type="button" class="sh-fmt-btn" id="btn-sh-fmt-cancel">×</button>
        </div>
      </div>`;

    const docStyle = normalizeSheetStyle(doc.sheetStyle);
    const docTpl = normalizeSheetTemplate(doc.template);
    const hasCustomStyle =
      docTpl !== "editorial" ||
      docStyle.font !== "modern" ||
      docStyle.density !== "normal" ||
      docStyle.tileView !== "sheet" ||
      docStyle.tileAspect !== "1:1" ||
      !!docStyle.bg ||
      !!docStyle.bgImage ||
      !!docStyle.accent ||
      !!docStyle.ink;
    const circleActive = isCircleActiveForSheet();
    if (!circleActive && sheetState.relayBarOpen) sheetState.relayBarOpen = false;
    const shStyleTones = [
      { bg: "", ink: "", lbl: T("Standard", "Default") },
      { bg: "#fbf9f5", ink: "#1b1a17", lbl: T("Warm", "Warm") },
      { bg: "#f2f3f0", ink: "#191c1a", lbl: T("Stein", "Stone") },
      { bg: "#17171a", ink: "#f2f1ec", lbl: T("Dunkel", "Dark") },
    ];
    const styleBarHtml = sheetState.styleBarOpen
      ? `<div class="sh-style-bar" id="sh-style-bar" role="region" aria-label="${T("Blatt-Stil", "Sheet style")}">
           <div class="sh-style-grp">
             <span class="mono sm muted">${T("Bogen", "Layout")}</span>
             <div class="sh-mode-seg">
               <button type="button" class="sh-tb-btn ${docTpl === "editorial" ? "active" : ""}" data-sh-tpl="editorial" title="${T("Ruhiger klassischer Schweizer Satz", "Calm classic Swiss editorial sheet")}">Editorial</button>
               <button type="button" class="sh-tb-btn ${docTpl === "tufte" ? "active" : ""}" data-sh-tpl="tufte" title="${T("Tufte-Randspalte: Haupttext links, Kästen & Randnotizen direkt rechts daneben", "Tufte margin column: prose left, callouts & sidenotes directly alongside")}">Tufte</button>
               <button type="button" class="sh-tb-btn ${docTpl === "zine" ? "active" : ""}" data-sh-tpl="zine" title="${T("Zine-Heft: prägnanter Kopfbalken, starke Linien, Magazin-Rhythmus", "Zine booklet: bold masthead, strong rules, magazine rhythm")}">Zine</button>
             </div>
           </div>
           <div class="sh-style-grp">
             <span class="mono sm muted">${T("Format", "Page")}</span>
             <div class="sh-mode-seg">
               <button type="button" class="sh-tb-btn ${isA4Flow ? "active" : ""}" id="btn-sh-a4-toggle" data-sh-board-mode="${isA4Flow ? "auto" : "a4"}" title="${isA4Flow ? T("Zurück zur adaptiven Breite (wächst mit Spalten nach links/rechts)", "Back to adaptive width (grows horizontally with columns)") : T("A4-Umbruch: ordnet auch breite Spalten sauber auf 794px Druckbreite um", "A4 reflow: cleanly rearranges even wide columns into 794px print width")}">${isA4Flow ? "A4 ✓" : `A4${hCols >= 3 ? ` · ${hCols}|` : ""}`}</button>
               ${!isPreview ? `<button type="button" class="sh-tb-btn ${sheetState.showGrid ? "active" : ""}" id="btn-sh-grid-toggle" title="${T("12-Spalten-Schweizer-Raster ein-/ausblenden (Alt+G) — erscheint beim Ziehen automatisch", "Toggle 12-column Swiss grid (Alt+G) — auto-shows while dragging")}">12| ${T("Raster", "Grid")}</button>` : ""}
             </div>
           </div>
           <div class="sh-style-grp">
             <span class="mono sm muted">${T("Schrift", "Font")}</span>
             <div class="sh-mode-seg">
               <button type="button" class="sh-tb-btn ${docStyle.font === "modern" ? "active" : ""}" data-sh-st-font="modern">Grotesk</button>
               <button type="button" class="sh-tb-btn ${docStyle.font === "editorial" ? "active" : ""}" data-sh-st-font="editorial">Serif</button>
               <button type="button" class="sh-tb-btn ${docStyle.font === "mono" ? "active" : ""}" data-sh-st-font="mono">Mono</button>
             </div>
           </div>
           <div class="sh-style-grp">
             <span class="mono sm muted">${T("Satz", "Rhythm")}</span>
             <div class="sh-mode-seg">
               <button type="button" class="sh-tb-btn ${docStyle.density === "calm" ? "active" : ""}" data-sh-st-dens="calm">${T("Ruhig", "Airy")}</button>
               <button type="button" class="sh-tb-btn ${docStyle.density === "normal" ? "active" : ""}" data-sh-st-dens="normal">${T("Normal", "Normal")}</button>
               <button type="button" class="sh-tb-btn ${docStyle.density === "compact" ? "active" : ""}" data-sh-st-dens="compact">${T("Dicht", "Compact")}</button>
             </div>
           </div>
           <div class="sh-style-grp">
             <span class="mono sm muted">${T("Kachel", "Tile")}</span>
             <div class="sh-mode-seg">
               <button type="button" class="sh-tb-btn ${docStyle.tileView !== "cover" ? "active" : ""}" data-sh-st-tile="sheet" title="${T("Miniatur des gesamten Blatt-Layouts direkt auf der Feed-Kachel", "Miniature facsimile of your full sheet layout on the Feed tile")}">${T("Bogen", "Sheet")}</button>
               <button type="button" class="sh-tb-btn ${docStyle.tileView === "cover" ? "active" : ""}" data-sh-st-tile="cover" title="${T("Ruhiges redaktionelles Deckblatt auf dem Tisch — Klick öffnet das volle Blatt", "Calm editorial cover card on the desk — click opens the full sheet")}">${T("Deckblatt", "Cover")}</button>
             </div>
             <div class="sh-mode-seg" role="group" aria-label="${T("Bogen-Proportion", "Sheet proportion")}">
               <button type="button" class="sh-tb-btn ${docStyle.tileAspect === "1:1" ? "active" : ""}" data-sh-st-aspect="1:1" title="${T("Quadratische Kachel auf dem Tisch (1:1)", "Square tile on the desk (1:1)")}">1:1</button>
               <button type="button" class="sh-tb-btn ${docStyle.tileAspect === "4:3" ? "active" : ""}" data-sh-st-aspect="4:3" title="${T("Querformat-Bogen auf dem Tisch (4:3)", "Landscape sheet on the desk (4:3)")}">4:3</button>
               <button type="button" class="sh-tb-btn ${docStyle.tileAspect === "3:4" ? "active" : ""}" data-sh-st-aspect="3:4" title="${T("Hochformat-Buchseite auf dem Tisch (3:4)", "Portrait book-page sheet on the desk (3:4)")}">3:4</button>
             </div>
           </div>
           <div class="sh-style-grp">
             <span class="mono sm muted">${T("Hintergrund", "Background")}</span>
             <div class="sh-style-tones">
               ${shStyleTones
                 .map((tt) => `<button type="button" class="sh-tone-swatch ${!docStyle.bgImage && docStyle.bg.toLowerCase() === tt.bg.toLowerCase() ? "active" : ""}" data-sh-st-bg="${esc(tt.bg)}" data-sh-st-ink="${esc(tt.ink)}" style="background:${tt.bg || "var(--surface)"};" title="${esc(tt.lbl)}"></button>`)
                 .join("")}
               <label class="sh-tone-pick mono" title="${T("Hintergrundfarbe frei wählen", "Pick custom background color")}">
                 <input type="color" id="sh-style-custom-bg" value="${esc(docStyle.bg || "#fbf9f5")}" aria-label="${T("Hintergrundfarbe", "Background color")}" />
                 <span>${T("Farbe", "Color")}</span>
               </label>
               <label class="sh-tone-pick mono ${docStyle.bgImage ? "is-on" : ""}" title="${T("Hintergrundbild wählen (mit Abdunklungs-Overlay)", "Pick background image (with dim overlay)")}">
                 <input type="file" id="sh-style-bg-file" accept="image/*" hidden />
                 <span>${docStyle.bgImage ? T("Bild ✓", "Img ✓") : T("Bild", "Image")}</span>
               </label>
               ${
                 docStyle.bgImage
                   ? `<label class="sh-tone-pick mono" title="${T("Hintergrundbild abdunkeln (0–80 %)", "Dim background image (0–80%)")}">
                        <span>${T("Dimm", "Dim")}</span>
                        <input type="range" id="sh-style-bg-dim" class="sh-style-dim-slider" min="0" max="80" step="5" value="${docStyle.bgDim}" aria-label="${T("Hintergrund-Abdunklung", "Background dim")}" />
                        <span id="sh-style-dim-val">${docStyle.bgDim}%</span>
                      </label>
                      <button type="button" class="sh-tb-btn" id="btn-sh-bg-img-clear" title="${T("Hintergrundbild entfernen", "Remove background image")}">×</button>`
                   : ""
               }
             </div>
           </div>
           <div class="sh-style-grp">
             <span class="mono sm muted">${T("Überschrift", "Heading")}</span>
             <label class="sh-tone-pick mono ${docStyle.accent ? "is-on" : ""}" title="${T("Farbe für Titel & Überschriften", "Color for title & headings")}">
               <input type="color" id="sh-style-accent" value="${esc(docStyle.accent || docStyle.ink || "#1a1a1a")}" aria-label="${T("Überschrift-Farbe", "Heading color")}" />
               <span>${docStyle.accent ? esc(docStyle.accent) : T("Auto", "Auto")}</span>
             </label>
             ${docStyle.accent ? `<button type="button" class="sh-tb-btn" id="btn-sh-accent-clear" title="${T("Überschrift-Farbe zurücksetzen", "Reset heading color")}">×</button>` : ""}
           </div>
           <div class="sh-style-grp">
             <span class="mono sm muted">${T("Text", "Text")}</span>
             <label class="sh-tone-pick mono ${docStyle.ink ? "is-on" : ""}" title="${T("Textfarbe frei wählen", "Pick custom text color")}">
               <input type="color" id="sh-style-ink" value="${esc(docStyle.ink || "#1a1a1a")}" aria-label="${T("Textfarbe", "Text color")}" />
               <span>${docStyle.ink ? esc(docStyle.ink) : T("Auto", "Auto")}</span>
             </label>
             ${docStyle.ink ? `<button type="button" class="sh-tb-btn" id="btn-sh-ink-clear" title="${T("Textfarbe zurücksetzen", "Reset text color")}">×</button>` : ""}
           </div>
           ${hasCustomStyle ? `<button type="button" class="sh-tb-btn" id="btn-sh-style-reset" style="margin-left:auto;">${T("Zurücksetzen", "Reset")}</button>` : ""}
         </div>`
      : "";
    const pageInlineVars = [
      isBoard ? `--sh-board-minw:${boardMinPx}px;` : "",
      buildSheetPageStyleVars(docStyle),
    ].filter(Boolean).join("");

    const canUndoDoc = !!(sheetState.undoByDoc[doc.id] && sheetState.undoByDoc[doc.id].length);
    const canRedoDoc = !!(sheetState.redoByDoc[doc.id] && sheetState.redoByDoc[doc.id].length);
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
            <button type="button" class="sh-tb-btn" id="btn-sh-undo" ${canUndoDoc ? "" : "disabled"} title="${T("Rückgängig (Strg+Z)", "Undo (Ctrl+Z)")}">↶</button>
            <button type="button" class="sh-tb-btn" id="btn-sh-redo" ${canRedoDoc ? "" : "disabled"} title="${T("Wiederherstellen (Strg+Shift+Z / Strg+Y)", "Redo (Ctrl+Shift+Z / Ctrl+Y)")}">↷</button>
            <button type="button" class="sh-tb-btn ${sheetState.styleBarOpen || hasCustomStyle || isA4Flow || sheetState.showGrid ? "active" : ""}" id="btn-sh-style-toggle" title="${T("Bogen-Stil, A4-Umbruch, 12er-Raster, Schrift & Papier-Ton", "Sheet style, A4 reflow, 12-col grid, font & paper tone")}">${T("Stil", "Style")}${docTpl === "tufte" ? " · Tufte" : docTpl === "zine" ? " · Zine" : isA4Flow ? " · A4" : hasCustomStyle || sheetState.showGrid ? " ·" : ""}</button>
            <span class="sh-tb-stats mono">${wc} ${T("Wörter", "words")} · ${cites.length} ${T("Quellen", "sources")}</span>
          </div>
          <div class="sh-tb-right">
            ${(() => {
              const spList = sheetState.bridge?.getContext?.()?.spaces || [];
              const rawSpId = doc.spaceId || getActiveFeedSpaceId();
              let tgtSp = spList.find((s) => s && s.id === rawSpId);
              if (!tgtSp || tgtSp.isUserSpace) {
                tgtSp = spList.find((s) => s && s.id === "mein-tisch") || spList.find((s) => s && !s.isUserSpace) || null;
              }
              const rawName = String(tgtSp && tgtSp.name ? tgtSp.name : T("Fach", "Bay")).trim();
              const bayName = rawName.length > 16 ? `${rawName.slice(0, 15)}…` : rawName;
              const toBayLabel = doc.replyTo
                ? T("→ Lokal antworten", "→ Save Reply")
                : `${T("→ Auf", "→ To")} „${bayName}“`;
              return `<button type="button" class="sh-tb-btn is-primary" id="btn-sh-to-feed" title="${doc.replyTo ? T("Als belegte Antwort-Karte rein lokal in dein aktives Fach legen", "Save locally as illustrated reply card in your active bay") : T(`Blatt rein lokal auf „${bayName}“ ablegen (nicht öffentlich)`, `Save sheet strictly locally onto "${bayName}" (private)`)}">${esc(toBayLabel)}</button>`;
            })()}
            ${
              circleActive && window.FEED_SOCIAL
                ? (() => {
                    const S = window.FEED_SOCIAL;
                    const sprefs = S.getPrefs();
                    const rawCMode = sheetState.relayContentVis || doc.portfolioPub?.contentVis || sprefs.defaultContentVis || "all";
                    const cMode = rawCMode === "private" ? "private" : rawCMode === "all" ? "all" : "mutual";
                    const fGrpLbl = cMode === "mutual" ? String(sheetState.relayFriendGroup || doc.portfolioPub?.friendGroup || "").trim() : "";
                    const shortTarget = sheetState.relayBurner
                      ? T("Wegwerf", "Burner")
                      : cMode === "private"
                        ? T("Privat", "Private")
                        : fGrpLbl
                          ? `${S.formatVisLabel("mutual", true)} · ${fGrpLbl}`
                          : S.formatVisLabel(cMode, true);
                    return `<button type="button" class="sh-tb-btn ${sheetState.relayBarOpen ? "active" : ""}" id="btn-sh-relay-toggle" title="${T("Signiert teilen — Privat, Freunde (E2EE) oder Offen wählen", "Share signed — choose Private, Friends (E2EE) or Public")}">${T("↗ Teilen", "↗ Share")}: ${esc(shortTarget)} ▾</button>`;
                  })()
                : ""
            }
            <button type="button" class="sh-tb-btn ${doc.liveId ? "active" : ""}" id="btn-sh-share-link" title="${doc.liveId ? T("Fester Live-Link (/l/...) kopieren — Änderungen aktualisieren sich automatisch (auch in Odyssey)", "Copy persistent Live link (/l/...) — edits auto-sync (incl. Odyssey)") : T("Lebenden Blatt-Link (/l/...) erzeugen & kopieren — teilbar oder direkt in Odyssey abspielbar", "Create & copy live sheet link (/l/...) — shareable or playable in Odyssey")}">${doc.liveId ? T("Link · live", "Link · live") : T("Link", "Link")}</button>
            <div class="sh-more-wrap">
              <button type="button" class="sh-tb-btn ${sheetState.moreMenuOpen ? "active" : ""}" id="btn-sh-more-toggle" aria-expanded="${sheetState.moreMenuOpen ? "true" : "false"}" title="${T("Export & weitere Aktionen", "Export & more actions")}">···</button>
              ${
                sheetState.moreMenuOpen
                  ? `<div class="sh-more-pop" id="sh-more-pop" role="menu">
                       <button type="button" class="sh-more-item" id="btn-sh-export-html" role="menuitem" title="${T("Eigenständige 1-Datei-HTML5-Webseite laden", "Download standalone 1-file HTML5 page")}"><span>HTML5 ↓</span><span class="mono sm muted">${T("1-Datei-Webseite", "1-file page")}</span></button>
                       <button type="button" class="sh-more-item" id="btn-sh-export-md" role="menuitem" title="${T("Als Markdown (.md) kopieren", "Copy as Markdown (.md)")}"><span>Markdown</span><span class="mono sm muted">${T("Kopieren", "Copy .md")}</span></button>
                       ${circleActive && doc.portfolioPub ? `<button type="button" class="sh-more-item" id="btn-sh-open-portfolio" role="menuitem" title="${T("Dein Portfolio auf dem 2D-Tisch öffnen & anordnen", "Open & arrange your Portfolio on the 2D desk")}"><span>${T("Portfolio ↗", "Portfolio ↗")}</span><span class="mono sm muted">${T("2D-Tisch", "2D desk")}</span></button>` : ""}
                     </div>`
                  : ""
              }
            </div>
          </div>
        </div>
        ${styleBarHtml}
        ${
          circleActive && sheetState.relayBarOpen && window.FEED_SOCIAL
            ? (() => {
                const S = window.FEED_SOCIAL;
                const sprefs = S.getPrefs();
                const myName = S.getIdentitySync()?.name || T("Feste ID", "Fixed ID");
                const rawCVis = sheetState.relayContentVis || doc.portfolioPub?.contentVis || sprefs.defaultContentVis || "all";
                const cVis = rawCVis === "private" ? "private" : rawCVis === "all" ? "all" : "mutual";
                const rawMInit = sheetState.relayMediaVis || doc.portfolioPub?.mediaVis || sprefs.defaultMediaVis || cVis;
                const mVis =
                  rawMInit === "none" || rawMInit === "private"
                    ? "none"
                    : cVis === "mutual"
                      ? "mutual"
                      : rawMInit === "all" || rawMInit === "same"
                        ? "all"
                        : "mutual";
                const rawNInit = sheetState.relayNameVis || doc.portfolioPub?.nameVis || (sheetState.relayNameCustom ? sprefs.defaultNameVis : cVis) || "all";
                const nVis =
                  cVis === "mutual"
                    ? "mutual"
                    : rawNInit === "none" || rawNInit === "private"
                      ? "none"
                      : rawNInit === "all"
                        ? "all"
                        : "mutual";
                const hasGeo = !!(doc.geo && window.FeedMapLens?.normalizeGeo?.(doc.geo));
                const gVis = sheetState.relayGeoVis || doc.portfolioPub?.geoVis || "mutual";
                const isPrivate = !sheetState.relayBurner && cVis === "private";
                const isMutual = !sheetState.relayBurner && cVis === "mutual";
                const recPreview =
                  isMutual && typeof S.getMutualEncKeysForGroup === "function"
                    ? S.getMutualEncKeysForGroup("")
                    : { friendCount: 0 };
                const seg = (attr, cur, items) =>
                  items
                    .map(
                      ([k, lbl, tip]) =>
                        `<button type="button" class="soc-seg-btn ${cur === k ? "active" : ""}" ${attr}="${esc(k)}" title="${esc(tip || lbl)}">${esc(lbl)}</button>`
                    )
                    .join("");
                const contentItems = [
                  ["private", T("Privat", "Private"), T("Bleibt nur auf deinen eigenen Geräten", "Stays on your own devices only")],
                  ["mutual", T("Freunde", "Friends"), T("Verschlüsselt (E2EE) für deine Freunde", "Encrypted (E2EE) for your friends")],
                  ["all", T("Offen", "Public"), T("Öffentlich für alle lesbar", "Public for everyone")],
                ];
                const mediaItems = [
                  [isMutual ? "mutual" : "all", T("An", "On"), T("Fotos mitgeben", "Include photos")],
                  ["none", T("Aus", "Off"), T("Nur Text teilen", "Text only")],
                ];
                const nameItems = [
                  ["all", T("An", "On"), T("Deinen Namen zeigen", "Show your display name")],
                  ["none", T("Aus", "Off"), T("Namen verbergen", "Hide display name")],
                ];
                const geoItems = [
                  ["off", T("Aus", "Off"), T("Ort weglassen", "Omit location")],
                  ["mutual", T("Freunde", "Friends"), T("Ort verschlüsselt nur für Freunde", "Location encrypted for friends")],
                  ...(isMutual ? [] : [["all", T("Offen", "Public"), T("Ort öffentlich mitgeben", "Share location publicly")]]),
                ];
                const effGeoVis = hasGeo ? (isMutual && gVis === "all" ? "mutual" : gVis) : "off";
                const effMedia = mVis === "private" ? "none" : mVis;
                const cpRisk = !isPrivate && window.FEED_ENGINE?.detectCopyrightPublishRisk ? window.FEED_ENGINE.detectCopyrightPublishRisk(doc) : { risky: false };
                const cpWarnHtml = cpRisk.risky
                  ? `<div class="cp-guard-banner" id="sh-cp-guard-banner">
                       <div class="cp-guard-txt">
                         <strong>${T("Urheberrechts-Hinweis:", "Copyright notice:")}</strong>
                         ${T(
                           `Dieses Blatt enthält lokale Medien (${esc((cpRisk.items || []).join(", ") || "Audio/Video")}). Bitte nicht öffentlich teilen — nutze besser nur einen Verweis mit offiziellem Link (z. B. Bandcamp / Discogs), während die Datei lokal bleibt.`,
                           `This sheet includes local media (${esc((cpRisk.items || []).join(", ") || "audio/video")}). Avoid uploading copyrighted files publicly — share a clean reference with an official link (e.g. Bandcamp / Discogs) while keeping the file local.`
                         )}
                       </div>
                       <button type="button" class="sh-tb-btn" id="btn-sh-cp-ref-only">${T("Nur als Verweis (Datei lokal lassen)", "Reference only (keep file local)")}</button>
                     </div>`
                  : "";
                const summaryTxt = sheetState.relayBurner
                  ? T("Öffentlich mit anonymer Wegwerf-ID (ohne Verbindung zu deinem Profil).", "Public with anonymous disposable ID (unlinked to your profile).")
                  : isPrivate
                    ? T("Nur auf deinen Geräten — geht nie ins Netz oder in ein Paket.", "Your devices only — never sent online or into any bundle.")
                    : isMutual
                      ? recPreview.friendCount > 0
                        ? T(
                            `Verschlüsselt (E2EE) für deine ${recPreview.friendCount} Freund${recPreview.friendCount === 1 ? "" : "e"}.`,
                            `Encrypted (E2EE) for your ${recPreview.friendCount} friend${recPreview.friendCount === 1 ? "" : "s"}.`
                          )
                        : T(
                            "Noch keine Freunde verbunden — aktuell nur auf deinen eigenen Geräten lesbar.",
                            "No friends connected yet — currently readable on your own devices only."
                          )
                      : T("Öffentlich für alle lesbar.", "Publicly readable for everyone.");
                const hasCustomOpt = !!sheetState.relayBurner || effMedia === "none" || (!isMutual && nVis === "none");
                const optsHtml = isPrivate
                  ? ""
                  : `<details class="soc-adv-details" style="margin-top:4px;" ${hasCustomOpt ? "open" : ""}>
                       <summary class="mono sm muted" style="cursor:pointer;">${T("Optionen (Wegwerf-ID, Fotos, Name)", "Options (Burner ID, Photos, Name)")}</summary>
                       <div class="sh-share-grid" style="margin-top:6px;">
                         <span class="mono sm muted">${T("Absender", "Sender")}</span>
                         <div class="soc-seg" role="group">
                           <button type="button" class="soc-seg-btn ${!sheetState.relayBurner ? "active" : ""}" data-sh-relay-burner="0">${esc(myName)}</button>
                           <button type="button" class="soc-seg-btn ${sheetState.relayBurner ? "active" : ""}" data-sh-relay-burner="1">${T("Wegwerf-ID", "Burner ID")}</button>
                         </div>
                         ${
                           sheetState.relayBurner
                             ? ""
                             : `<span class="mono sm muted">${T("Fotos", "Photos")}</span>
                                <div class="soc-seg" role="group">${seg("data-sh-mvis", effMedia === "none" ? "none" : (isMutual ? "mutual" : "all"), mediaItems)}</div>
                                ${
                                  isMutual
                                    ? ""
                                    : `<span class="mono sm muted">${T("Name", "Name")}</span>
                                       <div class="soc-seg" role="group">${seg("data-sh-nvis", nVis === "none" ? "none" : "all", nameItems)}</div>`
                                }
                                ${
                                  hasGeo
                                    ? `<span class="mono sm muted">${T("Ort", "Place")}</span>
                                       <div class="soc-seg" role="group">${seg("data-sh-gvis", effGeoVis, geoItems)}</div>`
                                    : ""
                                }`
                         }
                       </div>
                     </details>`;
                return `<div class="sh-relay-bar is-share-pop">
                  <div class="sh-share-head">
                    <span class="mono sm">${doc.replyTo ? `${T("ANTWORT AUF", "REPLY TO")} ${esc(doc.replyTo.author || "")}` : T("WER SIEHT DIESES BLATT?", "WHO SEES THIS SHEET?")}</span>
                    <button type="button" class="sh-tb-btn" id="btn-sh-relay-cancel" title="${T("Schließen", "Close")}">×</button>
                  </div>
                  ${
                    sheetState.relayBurner
                      ? ""
                      : `<div class="sh-share-grid">
                           <span class="mono sm muted">${T("Sichtbarkeit", "Visibility")}</span>
                           <div class="soc-seg" role="group">${seg("data-sh-cvis", cVis, contentItems)}</div>
                         </div>`
                  }
                  ${optsHtml}
                  ${cpWarnHtml}
                  <div class="sh-share-foot">
                    <span class="sh-share-summary sm muted">${esc(summaryTxt)}</span>
                    <div class="sh-share-acts">
                      <button type="button" class="sh-tb-btn" id="btn-sh-open-kreis" title="${T("Freunde & Kontakte verwalten", "Manage friends & contacts")}">${T("Freunde ↗", "Friends ↗")}</button>
                      <button type="button" class="sh-tb-btn is-primary" id="btn-sh-relay-send">${isPrivate ? T("Lokal speichern", "Save locally") : doc.portfolioPub?.postId && !sheetState.relayBurner ? T("Aktualisieren", "Update") : T("Teilen", "Share")}</button>
                    </div>
                  </div>
                </div>`;
              })()
            : ""
        }
        <div class="sh-scroll ${isBoard || docTpl === "tufte" ? "is-board-scroll" : ""}">
          <article class="sh-page sh-tpl-${esc(docTpl)} sh-font-${esc(docStyle.font)} sh-dens-${esc(docStyle.density)} ${isPreview ? "is-preview" : ""} ${isBoard ? "is-board" : ""} ${isA4Flow ? "is-a4-flow" : ""} ${!isPreview && sheetState.showGrid ? "is-grid-on" : ""}" style="${pageInlineVars}">
            ${replyBannerHtml}
            ${cascadeBannerHtml}
            <header class="sh-page-head">
              ${
                isPreview
                  ? `<h1 class="sh-doc-title-view">${esc((doc.title || "").trim() || (doc.replyTo ? `${T("Antwort auf", "Reply to")} ${doc.replyTo.author}` : T("Ohne Titel", "Untitled")))}</h1>
                     ${doc.subtitle ? `<p class="sh-doc-sub-view">${esc(doc.subtitle)}</p>` : ""}`
                  : `<input type="text" id="sh-doc-title" class="sh-doc-title-inp" value="${esc(doc.title || "")}" placeholder="${doc.replyTo ? T(`Titel deiner Antwort auf ${doc.replyTo.author}…`, `Title of your reply to ${doc.replyTo.author}…`) : T("Titel des Blatts…", "Sheet title…")}" />
                     <input type="text" id="sh-doc-subtitle" class="sh-doc-sub-inp" value="${esc(doc.subtitle || "")}" placeholder="${T("Untertitel oder Leitgedanke (optional)…", "Subtitle or lead line (optional)…")}" />`
              }
              ${tagsHtml}
              ${foreignLiveBarHtml}
              ${playlistBarHtml}
            </header>
            ${
              !isPreview
                ? `<div class="sh-board-frame">
                     <button type="button" class="sh-board-edge is-top mono" data-sh-board-edge="top" title="${T("Nach oben erweitern (oder Karte hier ablegen)", "Expand upward (or drop card here)")}">+ ↑</button>
                     <div class="sh-board-mid">
                       <button type="button" class="sh-board-edge is-left mono" data-sh-board-edge="left" title="${T("Spalte links ans Reißbrett anbauen (oder Karte hier ablegen)", "Expand drafting board left (or drop card here)")}"><span>+</span><span>←</span></button>
                       <div class="sh-blocks">
                         <div class="sh-swiss-grid" aria-hidden="true">${Array.from({ length: 12 }, (_, gi) => `<span class="sh-swiss-col"><i>${gi + 1}</i></span>`).join("")}</div>
                         ${blocksHtml}
                       </div>
                       <button type="button" class="sh-board-edge is-right mono" data-sh-board-edge="right" title="${T("Spalte rechts ans Reißbrett anbauen (oder Karte hier ablegen)", "Expand drafting board right (or drop card here)")}"><span>+</span><span>→</span></button>
                     </div>
                     <button type="button" class="sh-board-edge is-bottom mono" data-sh-board-edge="bottom" title="${T("Nach unten erweitern (oder Karte hier ablegen)", "Expand downward (or drop card here)")}">+ ↓</button>
                   </div>`
                : `<div class="sh-blocks">${blocksHtml}</div>`
            }
            ${addBarHtml}
            ${bibHtml}
          </article>
        </div>
        ${fmtPopHtml}
      </section>`;

    host.querySelectorAll("textarea").forEach(autoSizeTextarea);
  }

  /* ==================== 9. EVENT WIRING ==================== */
  function bindEvents() {
    const host = document.getElementById("sheet-workspace");
    if (!host || host.dataset.bound === "1") return;
    host.dataset.bound = "1";

    document.addEventListener("selectionchange", () => {
      if (document.body.dataset.appMode !== "sheet") return;
      positionFormatPopover();
    });
    const checkActiveLiveOnFocus = () => {
      if (document.body.dataset.appMode !== "sheet") return;
      const cur = activeDoc();
      if (cur && cur.liveId) pullLiveSheetIfNewer(cur).catch(() => {});
    };
    window.addEventListener("focus", checkActiveLiveOnFocus);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") checkActiveLiveOnFocus();
    });

    host.addEventListener("paste", (e) => {
      const ed = e.target.closest(".sh-rich-ed");
      if (!ed) return;
      e.preventDefault();
      const rawHtml = e.clipboardData?.getData("text/html") || "";
      const rawText = e.clipboardData?.getData("text/plain") || "";
      const clean = rawHtml ? sanitizeInlineHtml(rawHtml) : esc(rawText).replace(/\r?\n/g, "<br />");
      if (!clean) return;
      const sel = window.getSelection();
      if (sel && sel.rangeCount) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const frag = range.createContextualFragment(clean);
        const last = frag.lastChild;
        range.insertNode(frag);
        if (last) {
          range.setStartAfter(last);
          range.collapse(true);
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }
      syncRichEditableToDoc(ed);
    });

    host.addEventListener("focusin", (e) => {
      const leafEl =
        e.target.closest(".sh-stack-pane:not(.is-container)[data-sh-block]") ||
        e.target.closest(".sh-col:not(.is-container)[data-sh-block]") ||
        e.target.closest("[data-sh-block]");
      if (leafEl) sheetState.activeBlockId = leafEl.dataset.shBlock;
    });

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
      if (e.target.id === "sh-docs-search") {
        sheetState.docsSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderSheet();
        const inp = document.getElementById("sh-docs-search");
        if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch {} }
        return;
      }
      if (e.target.id === "sh-doc-folder-inp") {
        doc.folder = String(e.target.value || "").trim().slice(0, 32);
        touchDoc(doc);
        return;
      }
      if (e.target.id === "sh-style-custom-bg") {
        const hex = String(e.target.value || "").trim();
        if (/^#[a-f0-9]{6}$/i.test(hex)) {
          const cur = normalizeSheetStyle(doc.sheetStyle);
          const ink = cur.ink && !cur.bg ? cur.ink : sheetAutoContrastInk(hex);
          doc.sheetStyle = { ...cur, bg: hex, bgImage: "", bgDim: 0, ink };
          touchDoc(doc);
          const pageEl = host.querySelector(".sh-page");
          if (pageEl) {
            pageEl.style.backgroundImage = "";
            pageEl.style.background = hex;
            pageEl.style.color = ink;
            pageEl.style.setProperty("--text", ink);
            pageEl.style.setProperty("--text-2", `color-mix(in srgb,${ink} 78%,transparent)`);
            pageEl.style.setProperty("--muted", `color-mix(in srgb,${ink} 66%,transparent)`);
            pageEl.style.setProperty("--border", `color-mix(in srgb,${ink} 22%,transparent)`);
            pageEl.style.setProperty("--border-strong", `color-mix(in srgb,${ink} 38%,transparent)`);
            pageEl.style.setProperty("--surface", hex);
            pageEl.style.setProperty("--bg", `color-mix(in srgb,${hex} 94%,${ink})`);
            pageEl.style.setProperty("--surface-2", `color-mix(in srgb,${hex} 88%,${ink})`);
          }
        }
        return;
      }
      if (e.target.id === "sh-style-bg-dim") {
        const dim = Math.max(0, Math.min(80, Math.round(Number(e.target.value || 0))));
        const cur = normalizeSheetStyle(doc.sheetStyle);
        doc.sheetStyle = { ...cur, bgDim: dim };
        touchDoc(doc);
        const valEl = document.getElementById("sh-style-dim-val");
        if (valEl) valEl.textContent = `${dim}%`;
        const pageEl = host.querySelector(".sh-page");
        if (pageEl && cur.bgImage) {
          const a = (dim / 100).toFixed(2);
          const safeUrl = cur.bgImage.replace(/"/g, "%22").replace(/\)/g, "%29");
          pageEl.style.backgroundImage = `linear-gradient(rgba(12,12,15,${a}),rgba(12,12,15,${a})),url("${safeUrl}")`;
        }
        return;
      }
      if (e.target.id === "sh-style-accent") {
        const hex = String(e.target.value || "").trim();
        if (/^#[a-f0-9]{6}$/i.test(hex)) {
          const cur = normalizeSheetStyle(doc.sheetStyle);
          doc.sheetStyle = { ...cur, accent: hex };
          touchDoc(doc);
          const pageEl = host.querySelector(".sh-page");
          if (pageEl) pageEl.style.setProperty("--sh-accent", hex);
        }
        return;
      }
      if (e.target.id === "sh-style-ink") {
        const hex = String(e.target.value || "").trim();
        if (/^#[a-f0-9]{6}$/i.test(hex)) {
          const cur = normalizeSheetStyle(doc.sheetStyle);
          doc.sheetStyle = { ...cur, ink: hex };
          touchDoc(doc);
          const pageEl = host.querySelector(".sh-page");
          if (pageEl) {
            pageEl.style.color = hex;
            pageEl.style.setProperty("--text", hex);
            pageEl.style.setProperty("--text-2", `color-mix(in srgb,${hex} 78%,transparent)`);
            pageEl.style.setProperty("--muted", `color-mix(in srgb,${hex} 66%,transparent)`);
          }
        }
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

      const richEd = e.target.closest(".sh-rich-ed");
      if (richEd) {
        const bid = richEd.dataset.shBid;
        const loc = findBlockLoc(doc, bid);
        const blk = loc?.block;
        if (blk && blk.type === "text" && richEd.dataset.shListIdx == null && !richEd.dataset.shField) {
          const txt = richEd.textContent || "";
          const hm = txt.match(/^(#{1,3})\s$/);
          if (hm) { blk.html = ""; convertBlockKind(doc, bid, `h${hm[1].length}`); renderSheet(); focusBlockEditable(bid, false); return; }
          if (txt === "- " || txt === "• ") { blk.html = ""; convertBlockKind(doc, bid, "ul"); renderSheet(); focusBlockEditable(bid, false); return; }
          if (txt === "1. ") { blk.html = ""; convertBlockKind(doc, bid, "ol"); renderSheet(); focusBlockEditable(bid, false); return; }
        }
        syncRichEditableToDoc(richEd);
        return;
      }

      if (e.target.dataset?.shTblHead != null && e.target.dataset?.shBid) {
        const loc = findBlockLoc(doc, e.target.dataset.shBid);
        const ci = Number(e.target.dataset.shTblHead);
        if (loc && loc.block && loc.block.type === "table" && Number.isInteger(ci) && ci >= 0) {
          loc.block.headers[ci] = String(e.target.value || "").slice(0, 120);
          touchDoc(doc);
          const st = host.querySelector(".sh-tb-stats");
          if (st) st.textContent = `${countWords(doc)} ${T("Wörter", "words")} · ${collectCitations(doc).length} ${T("Quellen", "sources")}`;
        }
        return;
      }
      if (e.target.dataset?.shTblCell && e.target.dataset?.shBid) {
        const loc = findBlockLoc(doc, e.target.dataset.shBid);
        const [riStr, ciStr] = String(e.target.dataset.shTblCell).split("::");
        const ri = Number(riStr);
        const ci = Number(ciStr);
        if (loc && loc.block && loc.block.type === "table" && loc.block.rows[ri] && Number.isInteger(ci)) {
          loc.block.rows[ri][ci] = String(e.target.value || "").slice(0, 240);
          touchDoc(doc);
          const st = host.querySelector(".sh-tb-stats");
          if (st) st.textContent = `${countWords(doc)} ${T("Wörter", "words")} · ${collectCitations(doc).length} ${T("Quellen", "sources")}`;
        }
        return;
      }
      if (e.target.dataset?.shPinLabel && e.target.dataset?.shBid) {
        const loc = findBlockLoc(doc, e.target.dataset.shBid);
        const pinId = e.target.dataset.shPinLabel;
        if (loc && loc.block && loc.block.type === "image") {
          loc.block.pins = normalizeImagePins(loc.block.pins);
          const pin = loc.block.pins.find((p) => p.id === pinId);
          if (pin) {
            pin.label = String(e.target.value || "").slice(0, 180);
            const pinBtn = host.querySelector(`.sh-img-pin[data-sh-pin-id="${CSS.escape(pinId)}"]`);
            if (pinBtn) pinBtn.title = pin.label || "Pin";
            touchDoc(doc);
          }
        }
        return;
      }
      if (e.target.dataset?.shImgZoom) {
        const bid = e.target.dataset.shImgZoom;
        const loc = findBlockLoc(doc, bid);
        if (loc && loc.block && loc.block.type === "image") {
          const z = Math.max(1, Math.min(2.4, Number(e.target.value || 1)));
          loc.block.zoom = Math.round(z * 100) / 100;
          const lblSpan = e.target.closest(".sh-img-zoom-lbl")?.querySelector("span");
          if (lblSpan) lblSpan.textContent = `${loc.block.zoom.toFixed(1)}×`;
          const stageImg = host.querySelector(`[data-sh-img-stage="${CSS.escape(bid)}"] img`);
          if (stageImg) {
            const fx = Number.isFinite(Number(loc.block.focalX)) ? Number(loc.block.focalX) : 50;
            const fy = Number.isFinite(Number(loc.block.focalY)) ? Number(loc.block.focalY) : 50;
            stageImg.style.transformOrigin = `${fx.toFixed(1)}% ${fy.toFixed(1)}%`;
            stageImg.style.transform = loc.block.zoom > 1.01 ? `scale(${loc.block.zoom.toFixed(2)})` : "";
          }
          touchDoc(doc);
        }
        return;
      }

      const field = e.target.dataset?.shField;
      const bid = e.target.dataset?.shBid;
      if (field && bid) {
        const loc = findBlockLoc(doc, bid);
        if (!loc) return;
        const blk = loc.block;
        blk[field] = e.target.value;
        touchDoc(doc);
        if (blk.type === "image" && field === "overlayText") {
          const ovEl = host.querySelector(`[data-sh-img-ov="${CSS.escape(bid)}"]`);
          if (ovEl) {
            const txt = String(blk.overlayText || "").trim();
            ovEl.textContent = txt;
            ovEl.classList.toggle("hidden", !txt);
          }
        }
        if (e.target.tagName === "TEXTAREA") autoSizeTextarea(e.target);
        if (blk.type === "math" && field === "tex") {
          const live = document.getElementById(`sh-math-live-${bid}`);
          if (live) {
            live.innerHTML = (blk.tex || "").trim()
              ? `<div class="sh-eq-preview"><div class="sh-eq-math">${texToMathML(blk.tex.trim(), true)}</div></div>`
              : `<div class="sh-blk-placeholder mono">${T("Formel eingeben…", "Enter formula…")}</div>`;
          }
        }
        if (blk.type === "quote" && field === "imageUrl") {
          const imgEl = host.querySelector(`img[data-sh-clip-img="${CSS.escape(bid)}"]`);
          if (imgEl && blk.imageUrl) imgEl.src = blk.imageUrl;
        }
        const st = host.querySelector(".sh-tb-stats");
        if (st) st.textContent = `${countWords(doc)} ${T("Wörter", "words")} · ${collectCitations(doc).length} ${T("Quellen", "sources")}`;
      }
    });

    async function readSyncSafePhotoDataUrl(file, maxChars = 152000) {
      let dataUrl = "";
      if (window.FEED_ENGINE?.stripImageExifToDataUrl) {
        dataUrl = await window.FEED_ENGINE.stripImageExifToDataUrl(file, { maxDim: 1120, quality: 0.78 });
      } else {
        dataUrl = await new Promise((res) => {
          const r = new FileReader();
          r.onload = () => res(String(r.result || ""));
          r.readAsDataURL(file);
        });
      }
      if (!dataUrl || dataUrl.length <= maxChars || !dataUrl.startsWith("data:image/")) return dataUrl;
      // Progressive EXIF-free JPEG pass so uploaded phone camera photos sync cleanly across devices (< 152 KB)
      try {
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = dataUrl;
        });
        const w0 = img.naturalWidth || img.width || 1;
        const h0 = img.naturalHeight || img.height || 1;
        let best = dataUrl;
        for (const [maxDim, q] of [[960, 0.72], [760, 0.62], [600, 0.52], [480, 0.44]]) {
          const sc = Math.min(1, maxDim / Math.max(w0, h0));
          const cv = document.createElement("canvas");
          cv.width = Math.max(1, Math.round(w0 * sc));
          cv.height = Math.max(1, Math.round(h0 * sc));
          const ctx = cv.getContext("2d");
          if (!ctx) break;
          ctx.drawImage(img, 0, 0, cv.width, cv.height);
          const out = cv.toDataURL("image/jpeg", q);
          if (out.length < best.length) best = out;
          if (best.length <= maxChars) return best;
        }
        return best;
      } catch {
        return dataUrl;
      }
    }

    host.addEventListener("change", (e) => {
      if (e.target.id === "sh-doc-space-sel") {
        const doc = activeDoc();
        const nextSpaceId = String(e.target.value || "").trim();
        if (doc && nextSpaceId) {
          doc.spaceId = nextSpaceId;
          touchDoc(doc);
          renderSheet();
        }
        return;
      }
      if (e.target.id === "sh-style-bg-file") {
        const file = e.target.files?.[0];
        if (!file || !/^image\//i.test(file.type)) return;
        readSyncSafePhotoDataUrl(file, 140000).then((rawUrl) => {
          const doc = activeDoc();
          const cur = normalizeSheetStyle(doc.sheetStyle);
          const dataUrl = sanitizeSheetBgImage(rawUrl);
          if (!dataUrl) return;
          doc.sheetStyle = { ...cur, bgImage: dataUrl, bgDim: cur.bgDim || 38, ink: cur.ink || "#f5f4ef" };
          touchDoc(doc);
          renderSheet();
        }).catch(() => {});
        e.target.value = "";
        return;
      }
      if (e.target.dataset?.shImgFile) {
        const bid = e.target.dataset.shImgFile;
        const file = e.target.files?.[0];
        if (!file || !/^image\//i.test(file.type)) return;
        readSyncSafePhotoDataUrl(file, 152000).then((rawUrl) => {
          const doc = activeDoc();
          const loc = findBlockLoc(doc, bid);
          if (loc && loc.block && loc.block.type === "image") {
            loc.block.url = String(rawUrl || "");
            if (!loc.block.caption) loc.block.caption = file.name.replace(/\.[^.]+$/, "");
            touchDoc(doc);
            renderSheet();
          }
        }).catch(() => {});
        e.target.value = "";
        return;
      }
      if (e.target.id === "sh-style-custom-bg" || e.target.id === "sh-style-accent" || e.target.id === "sh-style-ink") {
        renderSheet();
        return;
      }
      if (e.target.id === "sh-db-space") {
        sheetState.spaceId = e.target.value || "all";
        sheetState.tagFilter = "";
        renderSheet();
      } else if (e.target.id === "sh-doc-folder-inp") {
        const doc = activeDoc();
        doc.folder = String(e.target.value || "").trim().slice(0, 32);
        touchDoc(doc);
        renderSheet();
      }
    });

    host.addEventListener("keydown", (e) => {
      const doc = activeDoc();
      const isAuxInput = !!(e.target && e.target.matches && e.target.matches("#sh-search-inp, #sh-docs-search-inp, #sh-add-tag-inp, #sh-doc-folder-inp, #sh-fmt-prompt-inp, #sh-add-track-url, #sh-add-track-title, [data-sh-add-card-tag-inp]"));
      if (e.target && (e.target.id === "sh-add-track-url" || e.target.id === "sh-add-track-title")) {
        if (e.key === "Enter") {
          e.preventDefault();
          host.querySelector("#btn-sh-add-track-submit")?.click();
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          sheetState.addTrackOpen = false;
          renderSheet();
          return;
        }
      }
      if (!isAuxInput && e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "g") {
        e.preventDefault();
        sheetState.showGrid = !sheetState.showGrid;
        renderSheet();
        return;
      }
      if (e.key === "Escape" && (sheetState.openMenuBlkId || sheetState.openKindBlkId || sheetState.moveBlkId)) {
        e.preventDefault();
        sheetState.openMenuBlkId = null;
        sheetState.openKindBlkId = null;
        sheetState.moveBlkId = null;
        renderSheet();
        return;
      }
      if (!isAuxInput && (e.ctrlKey || e.metaKey) && !e.altKey) {
        const lk = e.key.toLowerCase();
        if (lk === "z") {
          e.preventDefault();
          e.stopPropagation();
          if (e.shiftKey) performSheetRedo();
          else performSheetUndo();
          return;
        }
        if (lk === "y") {
          e.preventDefault();
          e.stopPropagation();
          performSheetRedo();
          return;
        }
      }
      if (e.target.id === "sh-doc-folder-inp" && e.key === "Enter") {
        e.preventDefault();
        doc.folder = String(e.target.value || "").trim().slice(0, 32);
        touchDoc(doc);
        renderSheet();
        return;
      }
      if (e.key === "Escape" && sheetState.moveBlkId) {
        sheetState.moveBlkId = null;
        renderSheet();
        return;
      }
      if (e.target.id === "sh-add-tag-inp" && (e.key === "Enter" || e.key === ",")) {
        e.preventDefault();
        if (addTagToDoc(doc, e.target.value)) {
          renderSheet();
          document.getElementById("sh-add-tag-inp")?.focus();
        } else e.target.value = "";
        return;
      }
      if (e.target.dataset?.shAddCardTagInp) {
        const cid = e.target.dataset.shAddCardTagInp;
        if (e.key === "Enter" || e.key === ",") {
          e.preventDefault();
          const clean = e.target.value.toLowerCase().replace(/^#+/, "").replace(/[^a-z0-9äöüß_-]/g, "").trim();
          sheetState.taggingCardId = null;
          if (clean && sheetState.bridge?.addTagToCard) sheetState.bridge.addTagToCard(cid, clean);
          renderSheet();
        } else if (e.key === "Escape") {
          e.preventDefault();
          sheetState.taggingCardId = null;
          renderSheet();
        }
        return;
      }
      if (e.target.id === "sh-fmt-prompt-inp") {
        if (e.key === "Enter") { e.preventDefault(); applyFormatPrompt(); }
        else if (e.key === "Escape") { e.preventDefault(); hideFormatPopover(); }
        return;
      }
      const richEd = e.target.closest(".sh-rich-ed");
      if (richEd) {
        const bid = richEd.dataset.shBid;
        const loc = findBlockLoc(doc, bid);
        const blk = loc?.block;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") { e.preventDefault(); document.execCommand("bold", false); syncRichEditableToDoc(richEd); return; }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "i") { e.preventDefault(); document.execCommand("italic", false); syncRichEditableToDoc(richEd); return; }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "u") { e.preventDefault(); document.execCommand("underline", false); syncRichEditableToDoc(richEd); return; }
        if (e.key === "Enter" && !e.shiftKey && blk && blk.type === "heading") {
          e.preventDefault();
          const nb = makeBlockByType("text");
          insertBlockAfter(doc, bid, nb);
          renderSheet();
          focusBlockEditable(nb.id, false);
          return;
        }
        if (e.key === "Enter" && !e.shiftKey && blk && blk.type === "list" && richEd.dataset.shListIdx != null) {
          e.preventDefault();
          const liIdx = Number(richEd.dataset.shListIdx);
          syncRichEditableToDoc(richEd);
          if (!htmlToPlainText(blk.items[liIdx]) && blk.items.length > 1) {
            blk.items.splice(liIdx, 1);
            const nb = makeBlockByType("text");
            insertBlockAfter(doc, bid, nb);
            renderSheet();
            focusBlockEditable(nb.id, false);
          } else {
            blk.items.splice(liIdx + 1, 0, "");
            touchDoc(doc);
            renderSheet();
            host.querySelector(`[data-sh-bid="${CSS.escape(bid)}"][data-sh-list-idx="${liIdx + 1}"]`)?.focus();
          }
          return;
        }
        if (e.key === "Backspace" && blk && blk.type === "list" && richEd.dataset.shListIdx != null) {
          const liIdx = Number(richEd.dataset.shListIdx);
          if (!htmlToPlainText(richEd.innerHTML) && blk.items.length > 1) {
            e.preventDefault();
            blk.items.splice(liIdx, 1);
            touchDoc(doc);
            renderSheet();
            host.querySelector(`[data-sh-bid="${CSS.escape(bid)}"][data-sh-list-idx="${Math.max(0, liIdx - 1)}"]`)?.focus();
            return;
          }
        }
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && bid) {
          e.preventDefault();
          const nb = makeBlockByType("text");
          insertBlockAfter(doc, bid, nb);
          renderSheet();
          focusBlockEditable(nb.id, false);
          return;
        }
      }
      const tblInp = e.target.closest(".sh-tbl-inp");
      if (tblInp && e.key === "Enter") {
        e.preventDefault();
        const bid = tblInp.dataset.shBid;
        const loc = findBlockLoc(doc, bid);
        if (loc && loc.block && loc.block.type === "table") {
          const blk = loc.block;
          if (tblInp.dataset.shTblHead != null) {
            const ci = Number(tblInp.dataset.shTblHead);
            host.querySelector(`[data-sh-bid="${CSS.escape(bid)}"][data-sh-tbl-cell="0::${ci}"]`)?.focus();
            return;
          }
          if (tblInp.dataset.shTblCell) {
            const [riStr, ciStr] = tblInp.dataset.shTblCell.split("::");
            const ri = Number(riStr);
            const ci = Number(ciStr);
            if (ri + 1 < blk.rows.length) {
              host.querySelector(`[data-sh-bid="${CSS.escape(bid)}"][data-sh-tbl-cell="${ri + 1}::${ci}"]`)?.focus();
            } else if (blk.rows.length < 40) {
              blk.rows.push(blk.headers.map(() => ""));
              touchDoc(doc);
              renderSheet();
              host.querySelector(`[data-sh-bid="${CSS.escape(bid)}"][data-sh-tbl-cell="${ri + 1}::${ci}"]`)?.focus();
            }
          }
        }
        return;
      }
      if (e.key === "Escape" && sheetState.activeMathBlockId) {
        e.preventDefault();
        e.stopPropagation();
        sheetState.activeMathBlockId = null;
        renderSheet();
      }
    });

    let _imgPinJustDragged = false;
    host.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || sheetState.viewMode !== "write") return;
      const pinBtn = e.target.closest(".sh-img-pin.is-editable");
      if (pinBtn) {
        const bid = pinBtn.dataset.shBid;
        const pinId = pinBtn.dataset.shPinId;
        const stage = pinBtn.closest("[data-sh-img-stage]");
        const doc = activeDoc();
        const loc = findBlockLoc(doc, bid);
        if (!stage || !loc || !loc.block || loc.block.type !== "image") return;
        e.preventDefault();
        e.stopPropagation();
        const rect = stage.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const startX = e.clientX;
        const startY = e.clientY;
        let moved = false;
        loc.block.pins = normalizeImagePins(loc.block.pins);
        const pin = loc.block.pins.find((p) => p.id === pinId);
        if (!pin) return;
        const onMove = (ev) => {
          if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
          moved = true;
          pin.x = Math.max(2, Math.min(98, ((ev.clientX - rect.left) / rect.width) * 100));
          pin.y = Math.max(2, Math.min(98, ((ev.clientY - rect.top) / rect.height) * 100));
          pinBtn.style.left = `${pin.x.toFixed(2)}%`;
          pinBtn.style.top = `${pin.y.toFixed(2)}%`;
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          if (moved) {
            _imgPinJustDragged = true;
            setTimeout(() => { _imgPinJustDragged = false; }, 120);
            touchDoc(doc);
          }
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        return;
      }

      const focalStage = e.target.closest("[data-sh-img-stage].is-focal-mode");
      if (focalStage && !e.target.closest(".sh-img-pin")) {
        const bid = focalStage.dataset.shImgStage;
        const doc = activeDoc();
        const loc = findBlockLoc(doc, bid);
        if (!loc || !loc.block || loc.block.type !== "image") return;
        e.preventDefault();
        const rect = focalStage.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const imgEl = focalStage.querySelector("img");
        const dotEl = focalStage.querySelector(".sh-img-focal-dot");
        const applyFocal = (ev) => {
          const fx = Math.max(0, Math.min(100, ((ev.clientX - rect.left) / rect.width) * 100));
          const fy = Math.max(0, Math.min(100, ((ev.clientY - rect.top) / rect.height) * 100));
          loc.block.focalX = Math.round(fx * 10) / 10;
          loc.block.focalY = Math.round(fy * 10) / 10;
          if (imgEl) {
            imgEl.style.objectPosition = `${loc.block.focalX}% ${loc.block.focalY}%`;
            if (Number(loc.block.zoom || 1) > 1.01) {
              imgEl.style.transformOrigin = `${loc.block.focalX}% ${loc.block.focalY}%`;
            }
          }
          if (dotEl) {
            dotEl.style.left = `${loc.block.focalX}%`;
            dotEl.style.top = `${loc.block.focalY}%`;
          }
        };
        applyFocal(e);
        const onMove = (ev) => applyFocal(ev);
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          touchDoc(doc);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
      }
    });

    host.addEventListener("mousedown", (e) => {
      if (e.target.closest("#sh-fmt-pop button")) e.preventDefault();
    });

    function openFormatPrompt(mode) {
      sheetState.fmtPromptMode = mode;
      const mainRow = document.getElementById("sh-fmt-main-row");
      const prRow = document.getElementById("sh-fmt-prompt-row");
      const inp = document.getElementById("sh-fmt-prompt-inp");
      if (!mainRow || !prRow || !inp) return;
      mainRow.classList.add("hidden");
      prRow.classList.remove("hidden");
      inp.value = mode === "link" ? "https://" : (sheetState.savedRange?.toString().trim() || "");
      inp.placeholder = mode === "link" ? "https://…" : "\\omega_0 = 2\\pi f_c";
      inp.focus();
      inp.select();
    }

    function applyFormatPrompt() {
      const inp = document.getElementById("sh-fmt-prompt-inp");
      const val = (inp?.value || "").trim();
      const mode = sheetState.fmtPromptMode;
      if (val && mode === "link") wrapSelectionWithTag("a", { href: val });
      else if (val && mode === "math") wrapSelectionWithTag("math", { tex: val });
      hideFormatPopover();
    }

    host.addEventListener("click", (e) => {
      const doc = activeDoc();

      const fmtBtn = e.target.closest("[data-sh-fmt]");
      if (fmtBtn) {
        const act = fmtBtn.dataset.shFmt;
        if (act === "link-open") { openFormatPrompt("link"); return; }
        if (act === "math-open") { openFormatPrompt("math"); return; }
        wrapSelectionWithTag(act);
        hideFormatPopover();
        return;
      }
      if (e.target.closest("#btn-sh-fmt-apply")) { applyFormatPrompt(); return; }
      if (e.target.closest("#btn-sh-fmt-cancel")) { hideFormatPopover(); return; }

      const railTabBtn = e.target.closest("[data-sh-rail-tab]");
      if (railTabBtn) { sheetState.railTab = railTabBtn.dataset.shRailTab; renderSheet(); return; }

      if (e.target.closest("#btn-sh-toggle-rail")) {
        if (window.innerWidth <= 780) sheetState.mobileRailOpen = !sheetState.mobileRailOpen;
        else sheetState.railCollapsed = !sheetState.railCollapsed;
        renderSheet();
        return;
      }
      if (e.target.closest("#btn-sh-mob-rail-close")) { sheetState.mobileRailOpen = false; renderSheet(); return; }

      const viewBtn = e.target.closest("[data-sh-view]");
      if (viewBtn) { sheetState.viewMode = viewBtn.dataset.shView; sheetState.activeMathBlockId = null; renderSheet(); return; }

      const boardModeBtn = e.target.closest("[data-sh-board-mode]");
      if (boardModeBtn) {
        doc.boardMode = boardModeBtn.dataset.shBoardMode === "a4" ? "a4" : "auto";
        touchDoc(doc);
        renderSheet();
        return;
      }

      const boardEdgeBtn = e.target.closest("[data-sh-board-edge]");
      if (boardEdgeBtn) {
        const dir = boardEdgeBtn.dataset.shBoardEdge;
        const newId = expandBoardEdge(doc, dir);
        renderSheet();
        if (newId) {
          focusBlockEditable(newId, false);
          scrollBlockIntoView(newId);
        }
        return;
      }

      const scopeBtn = e.target.closest("[data-sh-scope]");
      if (scopeBtn) { sheetState.scope = scopeBtn.dataset.shScope; sheetState.tagFilter = ""; renderSheet(); return; }

      const mediaBtn = e.target.closest("[data-sh-media-filter]");
      if (mediaBtn) { sheetState.mediaFilter = mediaBtn.dataset.shMediaFilter || "all"; renderSheet(); return; }

      const audioPlayBtn = e.target.closest("[data-sh-play-audio]");
      if (audioPlayBtn) {
        e.stopPropagation();
        const key = audioPlayBtn.dataset.shPlayAudio || "";
        const cardId = audioPlayBtn.dataset.shAudioCardId || "";
        const label = audioPlayBtn.dataset.shAudioLabel || "Audio";
        const audioUrl = audioPlayBtn.dataset.shAudioUrl || "";
        const sourceUrl = audioPlayBtn.dataset.shAudioSource || "";
        const audioEmbedUrl = audioPlayBtn.dataset.shAudioEmbed || "";
        const audioProvider = audioPlayBtn.dataset.shAudioProvider || "";
        const archiveIdentifier = audioPlayBtn.dataset.shArchiveId || "";
        const durationSec = Number(audioPlayBtn.dataset.shAudioDur || 0) || 0;
        if (sheetState.bridge?.playAudio) {
          sheetState.bridge.playAudio(
            { key, cardId, label, audioUrl, sourceUrl, audioEmbedUrl, audioProvider, archiveIdentifier, durationSec },
            (playing) => {
              host.querySelectorAll(`[data-sh-play-audio="${CSS.escape(key)}"]`).forEach((b) => {
                b.classList.toggle("is-playing", !!playing);
                b.textContent = playing ? "■" : "▶";
              });
            }
          );
        }
        return;
      }

      const trackExpBtn = e.target.closest("[data-sh-track-expand]");
      if (trackExpBtn) {
        const bid = trackExpBtn.dataset.shTrackExpand;
        const loc = findBlockLoc(doc, bid);
        if (loc && loc.block && loc.block.type === "quote") {
          loc.block.expandedTrack = !loc.block.expandedTrack;
          touchDoc(doc);
          renderSheet();
        }
        return;
      }

      const trackNoteBtn = e.target.closest("[data-sh-track-note]");
      if (trackNoteBtn) {
        const bid = trackNoteBtn.dataset.shTrackNote;
        sheetState.openTrackNoteId = bid;
        renderSheet();
        setTimeout(() => {
          const el = host.querySelector(`.sh-track-note-ed[data-sh-bid="${CSS.escape(bid)}"]`);
          el?.focus();
        }, 20);
        return;
      }

      if (e.target.closest("#btn-sh-play-all")) {
        const tracks = collectSheetPlayableTracks(doc);
        if (!tracks.length) return;
        if (sheetState.bridge?.playSheetTracks) {
          sheetState.bridge.playSheetTracks(
            {
              sheetId: doc.id,
              title: (doc.title || "").trim() || T("Blatt", "Sheet"),
              tracks,
            },
            () => {
              const b = host.querySelector("#btn-sh-play-all");
              if (b) {
                const on = !!sheetState.bridge?.isSheetPlaying?.(doc.id);
                b.classList.toggle("active", on);
                b.classList.toggle("is-primary", !on);
                b.textContent = on ? `■ ${T("Stopp", "Stop")}` : `▶ ${T("Blatt abspielen", "Play sheet")} (${tracks.length})`;
              }
            }
          );
        }
        return;
      }

      const clipEditImg = e.target.closest("[data-sh-clip-edit-img]");
      if (clipEditImg) {
        const bid = clipEditImg.dataset.shClipEditImg;
        sheetState.editingClipImgId = sheetState.editingClipImgId === bid ? null : bid;
        renderSheet();
        if (sheetState.editingClipImgId) {
          host.querySelector(`[data-sh-field="imageUrl"][data-sh-bid="${CSS.escape(bid)}"]`)?.focus();
        }
        return;
      }

      const clipReset = e.target.closest("[data-sh-clip-reset]");
      if (clipReset) {
        const bid = clipReset.dataset.shClipReset;
        const loc = findBlockLoc(doc, bid);
        if (loc && loc.block.type === "quote") {
          const b = loc.block;
          const origCard = b.cardId ? sheetState.bridge?.getContext()?.cards?.find((x) => x.id === b.cardId) : null;
          b.title = b.origTitle !== undefined ? b.origTitle : origCard?.title || b.title || "";
          b.excerpt = b.origExcerpt !== undefined ? b.origExcerpt : String(origCard?.body || "").slice(0, 420);
          b.imageUrl = b.origImageUrl !== undefined ? b.origImageUrl : getCardMediaInfo(origCard || {}).imageUrl || "";
          sheetState.editingClipImgId = null;
          touchDoc(doc);
          renderSheet();
          sheetState.bridge?.toast?.(T("Ausschnitt auf Original-Quelle zurückgesetzt", "Clip reset to original source"));
        }
        return;
      }

      const clipTog = e.target.closest("[data-sh-clip-toggle]");
      if (clipTog) {
        const [bid, prop] = clipTog.dataset.shClipToggle.split("::");
        const loc = findBlockLoc(doc, bid);
        if (loc && loc.block.type === "quote" && ["showImage", "showTitle", "showText", "showAudio"].includes(prop)) {
          loc.block[prop] = !loc.block[prop];
          if (prop === "showImage" && loc.block.showImage && !loc.block.imageUrl) {
            sheetState.editingClipImgId = bid;
          } else if (prop === "showImage" && !loc.block.showImage && sheetState.editingClipImgId === bid) {
            sheetState.editingClipImgId = null;
          }
          touchDoc(doc);
          renderSheet();
        }
        return;
      }

      const tagFilt = e.target.closest("[data-sh-tag-filter]");
      if (tagFilt) {
        const tg = tagFilt.dataset.shTagFilter;
        sheetState.tagFilter = sheetState.tagFilter === tg ? "" : tg;
        renderSheet();
        return;
      }

      // Direct DB triage: Pin / Save / Tag right in the left rail!
      const pinToggle = e.target.closest("[data-sh-toggle-pin]");
      if (pinToggle) {
        sheetState.bridge?.togglePinCard?.(pinToggle.dataset.shTogglePin);
        renderSheet();
        return;
      }
      const saveToggle = e.target.closest("[data-sh-toggle-save]");
      if (saveToggle) {
        sheetState.bridge?.toggleSaveCard?.(saveToggle.dataset.shToggleSave);
        renderSheet();
        return;
      }
      const dismissCardBtn = e.target.closest("[data-sh-dismiss-card]");
      if (dismissCardBtn) {
        sheetState.bridge?.dismissCard?.(dismissCardBtn.dataset.shDismissCard);
        renderSheet();
        return;
      }
      const startTagBtn = e.target.closest("[data-sh-start-card-tag]");
      if (startTagBtn) {
        sheetState.taggingCardId = startTagBtn.dataset.shStartCardTag;
        renderSheet();
        host.querySelector(`[data-sh-add-card-tag-inp="${CSS.escape(sheetState.taggingCardId)}"]`)?.focus();
        return;
      }
      const rmCardTagBtn = e.target.closest("[data-sh-rm-card-tag]");
      if (rmCardTagBtn) {
        const [cid, tg] = rmCardTagBtn.dataset.shRmCardTag.split("::");
        if (cid && tg) sheetState.bridge?.removeTagFromCard?.(cid, tg);
        renderSheet();
        return;
      }

      const citeBtn = e.target.closest("[data-sh-cite-card]");
      if (citeBtn) {
        const card = sheetState.bridge?.getContext()?.cards?.find((c) => c.id === citeBtn.dataset.shCiteCard);
        if (card) citeCardIntoActiveSheet(card, citeBtn.dataset.shCitePreset || "default");
        return;
      }

      const openCardBtn = e.target.closest("[data-sh-open-card]");
      if (openCardBtn) {
        sheetState.bridge?.openCardInFeed?.(openCardBtn.dataset.shOpenCard, {
          url: openCardBtn.dataset.shOpenUrl || "",
          title: openCardBtn.dataset.shOpenTitle || "",
        });
        return;
      }

      if (e.target.closest("#btn-sh-clear-reply")) {
        doc.replyTo = null;
        touchDoc(doc);
        renderSheet();
        return;
      }

      const casBtn = e.target.closest("[data-sh-cascade-act]");
      if (casBtn) {
        const act = casBtn.dataset.shCascadeAct;
        const tid = casBtn.dataset.shCascadeId || doc.cascadeRef?.taskId || "";
        const ref = normalizeCascadeRef(doc.cascadeRef);
        const pos = window.FEED_PERSONAL_OS;
        if (tid && pos) {
          casBtn.disabled = true;
          const run = async () => {
            try {
              if (act === "refresh") {
                const fresh = await pos.refreshCascadeTask(tid, ref?.cascadeUrl || "");
                if (fresh) sheetState.bridge?.toast?.(T("Cascade-Status aktualisiert.", "Cascade status refreshed."));
              } else if (act === "start") {
                await pos.patchCascadeTask(tid, { status: "active" }, ref?.cascadeUrl || "");
                sheetState.bridge?.toast?.(T("In Cascade auf Aktiv gesetzt.", "Marked Active in Cascade."));
              } else if (act === "depth") {
                const nextD = Math.min(3, Number(ref?.depth || 0) + 1);
                await pos.patchCascadeTask(tid, { depth: nextD }, ref?.cascadeUrl || "");
                sheetState.bridge?.toast?.(T(`Cascade-Tiefe auf ${nextD}/3 erhöht.`, `Cascade depth set to ${nextD}/3.`));
              } else if (act === "done") {
                await pos.patchCascadeTask(tid, { status: "done", depth: 3 }, ref?.cascadeUrl || "");
                sheetState.bridge?.toast?.(T("✓ In Cascade als erledigt abgehakt!", "✓ Marked Done in Cascade!"));
              } else if (act === "reopen") {
                await pos.patchCascadeTask(tid, { status: "queued", depth: 1 }, ref?.cascadeUrl || "");
                sheetState.bridge?.toast?.(T("In Cascade wieder geöffnet.", "Reopened in Cascade."));
              }
            } catch (err) {
              sheetState.bridge?.toast?.(T("Cascade-PM gerade nicht erreichbar.", "Cascade-PM unreachable right now."));
            } finally {
              renderSheet();
            }
          };
          run();
        }
        return;
      }

      if (e.target.closest("#btn-sh-toggle-docs-scope")) {
        sheetState.docsSpaceScope = sheetState.docsSpaceScope === "all" ? "active" : "all";
        sheetState.docsFolderFilter = "all";
        renderSheet();
        return;
      }

      if (e.target.closest("#btn-sh-new-doc")) {
        const nd = createBlankSheet("", "", getActiveFeedSpaceId());
        sheetState.docs.unshift(nd);
        sheetState.activeId = nd.id;
        sheetState.activeBlockId = nd.blocks[0].id;
        sheetState.viewMode = "write";
        sheetState.relayBarOpen = false;
        persistSheets();
        renderSheet();
        document.getElementById("sh-doc-title")?.focus();
        return;
      }

      const delDocBtn = e.target.closest("[data-sh-del-doc]");
      if (delDocBtn) {
        e.stopPropagation();
        const did = delDocBtn.dataset.shDelDoc;
        const curSpId = getActiveFeedSpaceId();
        const doomed = sheetState.docs.find((d) => d && d.id === did);
        if (sheetState.docs.length > 1) {
          if (doomed && doomed.portfolioPub && doomed.portfolioPub.postId && window.FEED_SOCIAL?.deleteFromRelay) {
            const oldPid = doomed.portfolioPub.postId;
            const oldPub = doomed.portfolioPub.pubId || "";
            window.FEED_SOCIAL.deleteFromRelay(oldPid).catch(() => {});
            sheetState.bridge?.refreshUserSpace?.(oldPub, { sheetDocId: did, prevPostId: oldPid, revoked: true });
          }
          sheetState.bridge?.onSheetDeleted?.(did);
          sheetState.docs = sheetState.docs.filter((d) => d.id !== did);
          if (sheetState.activeId === did) {
            const sameSp = sheetState.docs.find((d) => docBelongsToSpace(d, curSpId));
            if (sameSp) {
              sheetState.activeId = sameSp.id;
            } else {
              const blank = createBlankSheet("", "", curSpId);
              sheetState.docs.unshift(blank);
              sheetState.activeId = blank.id;
            }
          }
          persistSheets();
          renderSheet();
        }
        return;
      }

      const openDocRow = e.target.closest("[data-sh-open-doc]");
      if (openDocRow) {
        sheetState.activeId = openDocRow.dataset.shOpenDoc;
        sheetState.activeMathBlockId = null;
        sheetState.openMenuBlkId = null;
        sheetState.openKindBlkId = null;
        sheetState.moveBlkId = null;
        sheetState.mobileRailOpen = false;
        sheetState.relayBarOpen = false;
        persistSheets();
        renderSheet();
        return;
      }

      const jumpBlk = e.target.closest("[data-sh-jump-block]");
      if (jumpBlk) { sheetState.mobileRailOpen = false; renderSheet(); scrollBlockIntoView(jumpBlk.dataset.shJumpBlock); return; }

      const jumpCite = e.target.closest("[data-sh-jump-cite]");
      if (jumpCite) {
        host.querySelector(`[data-sh-cite-anchor="${CSS.escape(jumpCite.dataset.shJumpCite)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }

      const rmTag = e.target.closest("[data-sh-rm-tag]");
      if (rmTag) { doc.tags = (doc.tags || []).filter((t) => t !== rmTag.dataset.shRmTag); touchDoc(doc); renderSheet(); return; }

      // Recursive BSP Tiling-WM Controls (| side-by-side, — top/bottom, ⇄ swap, auto-healing ×)!
      const splitVBtn = e.target.closest("[data-sh-split-v], [data-sh-split-row]");
      if (splitVBtn) {
        const bid = splitVBtn.dataset.shSplitV || splitVBtn.dataset.shSplitRow;
        const rightId = splitPaneVertical(doc, bid);
        renderSheet();
        if (rightId) focusBlockEditable(rightId, false);
        return;
      }
      const splitHBtn = e.target.closest("[data-sh-split-h]");
      if (splitHBtn) {
        const belowId = splitPaneHorizontal(doc, splitHBtn.dataset.shSplitH);
        renderSheet();
        if (belowId) focusBlockEditable(belowId, false);
        return;
      }
      const swapPaneBtn = e.target.closest("[data-sh-swap-pane]");
      if (swapPaneBtn) {
        sheetState.openMenuBlkId = null;
        if (swapPaneWithSibling(doc, swapPaneBtn.dataset.shSwapPane)) renderSheet();
        return;
      }
      const paneMoveBtn = e.target.closest("[data-sh-pane-move]");
      if (paneMoveBtn) {
        sheetState.openMenuBlkId = null;
        const [bid, dStr] = String(paneMoveBtn.dataset.shPaneMove || "").split("::");
        if (bid && movePaneInParent(doc, bid, Number(dStr) || 1)) renderSheet();
        return;
      }
      const paneLiftBtn = e.target.closest("[data-sh-pane-lift]");
      if (paneLiftBtn) {
        sheetState.openMenuBlkId = null;
        const bid = paneLiftBtn.dataset.shPaneLift;
        if (bid && liftPaneOutToRoot(doc, bid)) {
          renderSheet();
          scrollBlockIntoView(bid);
          sheetState.bridge?.toast?.(T("Block auf volle Blattbreite gehoben", "Block lifted to full sheet width"));
        }
        return;
      }
      const stackHeightsBtn = e.target.closest("[data-sh-stack-heights]");
      if (stackHeightsBtn) {
        const [sid, hStr] = String(stackHeightsBtn.dataset.shStackHeights || "").split("::");
        const stack = findBlockLoc(doc, sid)?.block;
        if (stack && stack.type === "colstack" && Array.isArray(stack.items)) {
          const parsed = hStr.split(",").map((x) => Number(x));
          stack.heights = normalizeStackHeights(parsed, stack.items.length);
          touchDoc(doc);
          renderSheet();
        }
        return;
      }
      const stackAddBtn = e.target.closest("[data-sh-stack-add]");
      if (stackAddBtn) {
        const newId = addPaneToColstack(doc, stackAddBtn.dataset.shStackAdd);
        renderSheet();
        if (newId) focusBlockEditable(newId, false);
        return;
      }
      const stackSwapBtn = e.target.closest("[data-sh-stack-swap]");
      if (stackSwapBtn) {
        if (rotateColstack(doc, stackSwapBtn.dataset.shStackSwap)) renderSheet();
        return;
      }
      const widthsBtn = e.target.closest("[data-sh-row-widths]");
      if (widthsBtn) {
        sheetState.openMenuBlkId = null;
        const [rid, wStr] = widthsBtn.dataset.shRowWidths.split("::");
        const row = findBlockLoc(doc, rid)?.block;
        if (row && row.type === "row" && Array.isArray(row.cols)) {
          const parsed = wStr.split(",").map((x) => Number(x));
          row.widths = normalizeRowWidths(parsed, row.cols.length, row.ratio);
          row.ratio = row.cols.length === 2 ? Math.round((row.widths[0] / (row.widths[0] + row.widths[1])) * 100) / 100 : 0.5;
          touchDoc(doc);
          renderSheet();
        }
        return;
      }
      const ratioBtn = e.target.closest("[data-sh-row-ratio]");
      if (ratioBtn) {
        const [rid, rStr] = ratioBtn.dataset.shRowRatio.split("::");
        const row = findBlockLoc(doc, rid)?.block;
        if (row && row.type === "row") {
          const rVal = Number(rStr) || 0.5;
          row.widths = normalizeRowWidths(null, row.cols.length, rVal);
          row.ratio = Math.round((row.widths[0] / (row.widths[0] + row.widths[1])) * 100) / 100;
          touchDoc(doc);
          renderSheet();
        }
        return;
      }
      const addColBtn = e.target.closest("[data-sh-row-add-col]");
      if (addColBtn) {
        const newId = addColumnToRow(doc, addColBtn.dataset.shRowAddCol);
        renderSheet();
        if (newId) focusBlockEditable(newId, false);
        return;
      }
      const rmColBtn = e.target.closest("[data-sh-row-rm-col]");
      if (rmColBtn) {
        sheetState.openMenuBlkId = null;
        const [rid, cStr] = rmColBtn.dataset.shRowRmCol.split("::");
        removeColumnFromRow(doc, rid, Number(cStr));
        renderSheet();
        return;
      }
      const kindPopToggle = e.target.closest("[data-sh-kind-toggle]");
      if (kindPopToggle) {
        e.stopPropagation();
        const bid = kindPopToggle.dataset.shKindToggle;
        sheetState.openKindBlkId = sheetState.openKindBlkId === bid ? null : bid;
        sheetState.openMenuBlkId = null;
        sheetState.moveBlkId = null;
        renderSheet();
        return;
      }
      const menuPopToggle = e.target.closest("[data-sh-menu-toggle]");
      if (menuPopToggle) {
        e.stopPropagation();
        const bid = menuPopToggle.dataset.shMenuToggle;
        sheetState.openMenuBlkId = sheetState.openMenuBlkId === bid ? null : bid;
        sheetState.openKindBlkId = null;
        sheetState.moveBlkId = null;
        renderSheet();
        return;
      }
      const rowCycleBtn = e.target.closest("[data-sh-row-cycle]");
      if (rowCycleBtn) {
        const rid = rowCycleBtn.dataset.shRowCycle;
        const row = findBlockLoc(doc, rid)?.block;
        if (row && row.type === "row" && Array.isArray(row.cols)) {
          const cur = normalizeRowWidths(row.widths, row.cols.length, row.ratio);
          row.widths = normalizeRowWidths(nextSwissRowPreset(cur), row.cols.length, row.ratio);
          row.ratio = row.cols.length === 2 ? Math.round((row.widths[0] / (row.widths[0] + row.widths[1])) * 100) / 100 : 0.5;
          touchDoc(doc);
          renderSheet();
        }
        return;
      }
      const stackCycleBtn = e.target.closest("[data-sh-stack-cycle]");
      if (stackCycleBtn) {
        const sid = stackCycleBtn.dataset.shStackCycle;
        const stack = findBlockLoc(doc, sid)?.block;
        if (stack && stack.type === "colstack" && Array.isArray(stack.items)) {
          const cur = normalizeStackHeights(stack.heights, stack.items.length);
          stack.heights = normalizeStackHeights(nextSwissStackPreset(cur), stack.items.length);
          touchDoc(doc);
          renderSheet();
        }
        return;
      }
      if (e.target.closest("#btn-sh-grid-toggle")) {
        sheetState.showGrid = !sheetState.showGrid;
        renderSheet();
        return;
      }
      if (e.target.closest("#btn-sh-add-more")) {
        sheetState.addMoreOpen = !sheetState.addMoreOpen;
        renderSheet();
        return;
      }
      const swapBtn = e.target.closest("[data-sh-row-swap]");
      if (swapBtn) {
        sheetState.openMenuBlkId = null;
        const row = findBlockLoc(doc, swapBtn.dataset.shRowSwap)?.block;
        if (row && row.type === "row" && Array.isArray(row.cols)) {
          const w = normalizeRowWidths(row.widths, row.cols.length, row.ratio);
          if (row.cols.length === 2) {
            row.cols.reverse();
            row.widths = w.slice().reverse();
            row.ratio = Math.round((row.widths[0] / (row.widths[0] + row.widths[1])) * 100) / 100;
          } else {
            row.cols.push(row.cols.shift());
            w.push(w.shift());
            row.widths = w;
          }
          touchDoc(doc);
          renderSheet();
        }
        return;
      }
      const unsplitBtn = e.target.closest("[data-sh-row-unsplit]");
      if (unsplitBtn) { sheetState.openMenuBlkId = null; unsplitRow(doc, unsplitBtn.dataset.shRowUnsplit); renderSheet(); return; }

      const convBtn = e.target.closest("[data-sh-convert]");
      if (convBtn) {
        sheetState.openKindBlkId = null;
        sheetState.openMenuBlkId = null;
        convertBlockKind(doc, convBtn.dataset.shBid, convBtn.dataset.shConvert);
        renderSheet();
        focusBlockEditable(convBtn.dataset.shBid, true);
        return;
      }

      const moveBtn = e.target.closest("[data-sh-move]");
      if (moveBtn) {
        sheetState.openMenuBlkId = null;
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

      const docsFolderBtn = e.target.closest("[data-sh-docs-folder]");
      if (docsFolderBtn) {
        sheetState.docsFolderFilter = docsFolderBtn.dataset.shDocsFolder || "all";
        renderSheet();
        return;
      }

      const movePopToggle = e.target.closest("[data-sh-move-blk-toggle]");
      if (movePopToggle) {
        e.stopPropagation();
        const bid = movePopToggle.dataset.shMoveBlkToggle;
        sheetState.openMenuBlkId = null;
        sheetState.openKindBlkId = null;
        sheetState.moveBlkId = sheetState.moveBlkId === bid ? null : bid;
        renderSheet();
        return;
      }

      const sendBlkBtn = e.target.closest("[data-sh-send-blk]");
      if (sendBlkBtn) {
        e.stopPropagation();
        const [mode, bid, targetId] = String(sendBlkBtn.dataset.shSendBlk || "").split("::");
        if (bid && targetId) {
          transferBlockToSheet(doc, bid, targetId, { copy: mode === "copy" });
        }
        return;
      }

      const delBlkBtn = e.target.closest("[data-sh-del-blk]");
      if (delBlkBtn) {
        sheetState.openMenuBlkId = null;
        sheetState.openKindBlkId = null;
        const bid = delBlkBtn.dataset.shDelBlk;
        deleteNodeById(doc, bid);
        renderSheet();
        return;
      }

      const addAfter = e.target.closest("[data-sh-add-after]");
      if (addAfter) {
        const nb = makeBlockByType(addAfter.dataset.shAddAfter);
        insertBlockAfter(doc, addAfter.dataset.shBid, nb);
        renderSheet();
        focusBlockEditable(nb.id, false);
        return;
      }

      const addEnd = e.target.closest("[data-sh-add-end]");
      if (addEnd) {
        const nb = makeBlockByType(addEnd.dataset.shAddEnd);
        doc.blocks.push(nb);
        sheetState.activeBlockId = nb.type === "row" ? nb.cols[0].id : nb.id;
        if (nb.type === "math") sheetState.activeMathBlockId = nb.id;
        touchDoc(doc);
        renderSheet();
        focusBlockEditable(sheetState.activeBlockId, false);
        return;
      }

      const editMath = e.target.closest("[data-sh-edit-math]");
      if (editMath && sheetState.viewMode === "write") {
        sheetState.activeMathBlockId = editMath.dataset.shEditMath;
        renderSheet();
        focusBlockEditable(sheetState.activeMathBlockId, true);
        return;
      }

      if (e.target.closest("#btn-sh-undo")) { performSheetUndo(); return; }
      if (e.target.closest("#btn-sh-redo")) { performSheetRedo(); return; }
      if (e.target.closest("#btn-sh-to-feed")) { publishSheetToFeed(doc); return; }
      if (e.target.closest("#btn-sh-geo-pick") && window.FeedMapLens?.openGeoPicker) {
        window.FeedMapLens.openGeoPicker({
          cardTitle: doc.title || T("Blatt", "Sheet"),
          initialGeo: doc.geo || null,
          onSave: (geo) => {
            doc.geo = geo;
            touchDoc(doc);
            renderSheet();
          },
          onClear: () => {
            doc.geo = null;
            touchDoc(doc);
            renderSheet();
          },
        });
        return;
      }

      if (e.target.closest("#btn-sh-style-toggle")) {
        sheetState.styleBarOpen = !sheetState.styleBarOpen;
        sheetState.moreMenuOpen = false;
        if (sheetState.styleBarOpen) sheetState.relayBarOpen = false;
        renderSheet();
        return;
      }
      const stTplBtn = e.target.closest("[data-sh-tpl]");
      if (stTplBtn) {
        doc.template = normalizeSheetTemplate(stTplBtn.dataset.shTpl);
        touchDoc(doc);
        renderSheet();
        return;
      }
      const tuftePlaceBtn = e.target.closest("[data-sh-tufte-place]");
      if (tuftePlaceBtn) {
        const loc = findBlockLoc(doc, tuftePlaceBtn.dataset.shTuftePlace);
        if (loc && loc.block) {
          const b = loc.block;
          const cur = resolveTuftePlace(b);
          const allowWide = b.type === "image" || b.type === "table" || b.type === "row";
          const next = allowWide
            ? cur === "main"
              ? "wide"
              : cur === "wide"
                ? "margin"
                : "main"
            : cur === "margin"
              ? "main"
              : "margin";
          b.tuftePlace = next;
          touchDoc(doc);
          renderSheet();
        }
        return;
      }
      const stFontBtn = e.target.closest("[data-sh-st-font]");
      if (stFontBtn) {
        const cur = normalizeSheetStyle(doc.sheetStyle);
        doc.sheetStyle = { ...cur, font: stFontBtn.dataset.shStFont };
        touchDoc(doc);
        renderSheet();
        return;
      }
      const stDensBtn = e.target.closest("[data-sh-st-dens]");
      if (stDensBtn) {
        const cur = normalizeSheetStyle(doc.sheetStyle);
        doc.sheetStyle = { ...cur, density: stDensBtn.dataset.shStDens };
        touchDoc(doc);
        renderSheet();
        return;
      }
      const stTileBtn = e.target.closest("[data-sh-st-tile]");
      if (stTileBtn) {
        const cur = normalizeSheetStyle(doc.sheetStyle);
        doc.sheetStyle = { ...cur, tileView: stTileBtn.dataset.shStTile === "cover" ? "cover" : "sheet" };
        touchDoc(doc);
        renderSheet();
        return;
      }
      const stAspectBtn = e.target.closest("[data-sh-st-aspect]");
      if (stAspectBtn) {
        const ar = ["1:1", "4:3", "3:4"].includes(stAspectBtn.dataset.shStAspect) ? stAspectBtn.dataset.shStAspect : "1:1";
        const cur = normalizeSheetStyle(doc.sheetStyle);
        doc.sheetStyle = { ...cur, tileAspect: ar };
        touchDoc(doc);
        renderSheet();
        return;
      }
      const stBgBtn = e.target.closest("[data-sh-st-bg]");
      if (stBgBtn) {
        const cur = normalizeSheetStyle(doc.sheetStyle);
        const bg = stBgBtn.dataset.shStBg || "";
        const ink = stBgBtn.dataset.shStInk || (bg ? sheetAutoContrastInk(bg) : "");
        doc.sheetStyle = { ...cur, bg, bgImage: "", bgDim: 0, ink };
        touchDoc(doc);
        renderSheet();
        return;
      }
      if (e.target.closest("#btn-sh-bg-img-clear")) {
        const cur = normalizeSheetStyle(doc.sheetStyle);
        doc.sheetStyle = { ...cur, bgImage: "", bgDim: 0, ink: cur.bg ? sheetAutoContrastInk(cur.bg) : "" };
        touchDoc(doc);
        renderSheet();
        return;
      }
      if (e.target.closest("#btn-sh-accent-clear")) {
        const cur = normalizeSheetStyle(doc.sheetStyle);
        doc.sheetStyle = { ...cur, accent: "" };
        touchDoc(doc);
        renderSheet();
        return;
      }
      if (e.target.closest("#btn-sh-ink-clear")) {
        const cur = normalizeSheetStyle(doc.sheetStyle);
        doc.sheetStyle = { ...cur, ink: cur.bg ? sheetAutoContrastInk(cur.bg) : "" };
        touchDoc(doc);
        renderSheet();
        return;
      }
      const imgPosBtn = e.target.closest("[data-sh-img-pos]");
      if (imgPosBtn) {
        const bid = imgPosBtn.dataset.shBid;
        const loc = findBlockLoc(doc, bid);
        if (loc && loc.block && loc.block.type === "image") {
          loc.block.overlayPos = imgPosBtn.dataset.shImgPos || "bottom";
          touchDoc(doc);
          renderSheet();
        }
        return;
      }
      const imgFrameBtn = e.target.closest("[data-sh-img-frame]");
      if (imgFrameBtn) {
        const bid = imgFrameBtn.dataset.shBid;
        const loc = findBlockLoc(doc, bid);
        if (loc && loc.block && loc.block.type === "image") {
          const nextF = imgFrameBtn.dataset.shImgFrame || "auto";
          loc.block.frame = ["auto", "16:9", "4:3", "1:1", "3:4"].includes(nextF) ? nextF : "auto";
          if (loc.block.frame === "auto") loc.block.zoom = 1;
          touchDoc(doc);
          renderSheet();
        }
        return;
      }
      const imgModeBtn = e.target.closest("[data-sh-img-mode]");
      if (imgModeBtn) {
        const bid = imgModeBtn.dataset.shBid;
        const nextMode = imgModeBtn.dataset.shImgMode || "";
        sheetState.imgModeByBlock[bid] = sheetState.imgModeByBlock[bid] === nextMode ? "" : nextMode;
        renderSheet();
        return;
      }
      const pinDelBtn = e.target.closest("[data-sh-pin-del]");
      if (pinDelBtn) {
        const bid = pinDelBtn.dataset.shBid;
        const pinId = pinDelBtn.dataset.shPinDel;
        const loc = findBlockLoc(doc, bid);
        if (loc && loc.block && loc.block.type === "image") {
          loc.block.pins = normalizeImagePins(loc.block.pins).filter((p) => p.id !== pinId);
          touchDoc(doc);
          renderSheet();
        }
        return;
      }
      const imgPinClick = e.target.closest(".sh-img-pin");
      if (imgPinClick) {
        if (_imgPinJustDragged) return;
        e.stopPropagation();
        const pinId = imgPinClick.dataset.shPinId;
        const bid = imgPinClick.dataset.shBid;
        if (sheetState.viewMode === "write") {
          const inp = host.querySelector(`[data-sh-pin-label="${CSS.escape(pinId)}"][data-sh-bid="${CSS.escape(bid)}"]`);
          if (inp) { inp.focus(); inp.select(); }
        } else {
          const fig = imgPinClick.closest("figure") || host;
          fig.querySelectorAll(".sh-img-pin.is-active, .sh-img-pin-item.is-active").forEach((el) => el.classList.remove("is-active"));
          imgPinClick.classList.add("is-active");
          const leg = fig.querySelector(`[data-sh-pin-leg="${CSS.escape(pinId)}"]`);
          if (leg) {
            leg.classList.add("is-active");
            leg.scrollIntoView({ behavior: "smooth", block: "nearest" });
          }
        }
        return;
      }
      const pinStageClick = e.target.closest("[data-sh-img-stage].is-pin-mode");
      if (pinStageClick && sheetState.viewMode === "write" && !e.target.closest(".sh-img-pin")) {
        const bid = pinStageClick.dataset.shImgStage;
        const loc = findBlockLoc(doc, bid);
        if (loc && loc.block && loc.block.type === "image") {
          const rect = pinStageClick.getBoundingClientRect();
          if (rect.width && rect.height) {
            const pins = normalizeImagePins(loc.block.pins);
            if (pins.length >= 16) {
              sheetState.bridge?.toast?.(T("Maximal 16 Pins pro Bild", "Maximum 16 pins per image"));
              return;
            }
            const x = Math.max(2, Math.min(98, ((e.clientX - rect.left) / rect.width) * 100));
            const y = Math.max(2, Math.min(98, ((e.clientY - rect.top) / rect.height) * 100));
            const newPin = { id: uid("pin"), x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, label: "" };
            pins.push(newPin);
            loc.block.pins = pins;
            touchDoc(doc);
            renderSheet();
            host.querySelector(`[data-sh-pin-label="${CSS.escape(newPin.id)}"][data-sh-bid="${CSS.escape(bid)}"]`)?.focus();
          }
        }
        return;
      }
      const tblAddRow = e.target.closest("[data-sh-tbl-add-row]");
      if (tblAddRow) {
        const bid = tblAddRow.dataset.shTblAddRow;
        const loc = findBlockLoc(doc, bid);
        if (loc && loc.block && loc.block.type === "table" && loc.block.rows.length < 40) {
          loc.block.rows.push(loc.block.headers.map(() => ""));
          const ri = loc.block.rows.length - 1;
          touchDoc(doc);
          renderSheet();
          host.querySelector(`[data-sh-bid="${CSS.escape(bid)}"][data-sh-tbl-cell="${ri}::0"]`)?.focus();
        }
        return;
      }
      const tblAddCol = e.target.closest("[data-sh-tbl-add-col]");
      if (tblAddCol) {
        const bid = tblAddCol.dataset.shTblAddCol;
        const loc = findBlockLoc(doc, bid);
        if (loc && loc.block && loc.block.type === "table" && loc.block.headers.length < 8) {
          loc.block.headers.push("");
          loc.block.rows.forEach((r) => r.push(""));
          const ci = loc.block.headers.length - 1;
          touchDoc(doc);
          renderSheet();
          host.querySelector(`[data-sh-bid="${CSS.escape(bid)}"][data-sh-tbl-head="${ci}"]`)?.focus();
        }
        return;
      }
      const tblRmRow = e.target.closest("[data-sh-tbl-rm-row]");
      if (tblRmRow) {
        const bid = tblRmRow.dataset.shBid;
        const ri = Number(tblRmRow.dataset.shTblRmRow);
        const loc = findBlockLoc(doc, bid);
        if (loc && loc.block && loc.block.type === "table" && loc.block.rows.length > 1 && ri >= 0 && ri < loc.block.rows.length) {
          loc.block.rows.splice(ri, 1);
          touchDoc(doc);
          renderSheet();
        }
        return;
      }
      const tblRmCol = e.target.closest("[data-sh-tbl-rm-col]");
      if (tblRmCol) {
        const bid = tblRmCol.dataset.shBid;
        const ci = Number(tblRmCol.dataset.shTblRmCol);
        const loc = findBlockLoc(doc, bid);
        if (loc && loc.block && loc.block.type === "table" && loc.block.headers.length > 1 && ci >= 0 && ci < loc.block.headers.length) {
          loc.block.headers.splice(ci, 1);
          loc.block.rows.forEach((r) => r.splice(ci, 1));
          touchDoc(doc);
          renderSheet();
        }
        return;
      }
      if (e.target.closest("#btn-sh-style-reset")) {
        doc.template = "editorial";
        doc.sheetStyle = { font: "modern", density: "normal", bg: "", bgImage: "", bgDim: 0, accent: "", ink: "", tileView: "sheet", tileAspect: "1:1" };
        touchDoc(doc);
        renderSheet();
        return;
      }

      if (e.target.closest("#btn-sh-relay-toggle")) {
        sheetState.relayBarOpen = !sheetState.relayBarOpen;
        sheetState.moreMenuOpen = false;
        if (sheetState.relayBarOpen) {
          sheetState.styleBarOpen = false;
          const sprefs = window.FEED_SOCIAL?.getPrefs?.() || {};
          const pub = doc.portfolioPub || null;
          const rawInitC = pub?.contentVis || sheetState.relayContentVis || sprefs.defaultContentVis || "all";
          const initC = rawInitC === "private" ? "private" : rawInitC === "all" ? "all" : "mutual";
          const rawInitM = pub?.mediaVis && pub.mediaVis !== "same" ? pub.mediaVis : initC === "private" ? "none" : initC;
          const initM = rawInitM === "none" ? "none" : initC === "mutual" ? "mutual" : rawInitM === "all" ? "all" : "mutual";
          const rawInitN = pub?.nameVis ? pub.nameVis : initC === "private" ? "none" : initC;
          const initN = initC === "mutual" ? "mutual" : rawInitN === "none" ? "none" : rawInitN === "all" ? "all" : "mutual";
          sheetState.relayContentVis = initC;
          sheetState.relayMediaVis = initM;
          sheetState.relayNameVis = initN;
          sheetState.relayFriendGroup = String(pub?.friendGroup || "");
          sheetState.relayMediaCustom = initC === "private" ? false : initM !== initC;
          sheetState.relayNameCustom = initC === "private" ? false : initN !== initC;
          if (pub?.geoVis) sheetState.relayGeoVis = pub.geoVis;
          // Refresh WoT quietly when opening share bar so the live E2EE friend count is always fresh!
          window.FEED_SOCIAL?.fetchWotGraph?.({ force: false })?.then(() => {
            if (sheetState.relayBarOpen) renderSheet();
          }).catch(() => {});
        }
        renderSheet();
        return;
      }
      if (e.target.closest("#btn-sh-relay-cancel")) {
        sheetState.relayBarOpen = false;
        renderSheet();
        return;
      }
      const rbBtn = e.target.closest("[data-sh-relay-burner]");
      if (rbBtn) {
        sheetState.relayBurner = rbBtn.dataset.shRelayBurner === "1";
        renderSheet();
        return;
      }
      const shCVis = e.target.closest("[data-sh-cvis]");
      if (shCVis) {
        const nextC = shCVis.dataset.shCvis === "private" ? "private" : shCVis.dataset.shCvis === "all" ? "all" : "mutual";
        sheetState.relayContentVis = nextC;
        if (nextC === "mutual") {
          sheetState.relayMediaVis = sheetState.relayMediaVis === "none" ? "none" : "mutual";
          sheetState.relayNameVis = "mutual";
        } else if (nextC === "all") {
          if (!sheetState.relayMediaCustom) sheetState.relayMediaVis = "all";
          if (!sheetState.relayNameCustom) sheetState.relayNameVis = "all";
        }
        renderSheet();
        return;
      }
      const shFGrp = e.target.closest("[data-sh-fgrp]");
      if (shFGrp) {
        sheetState.relayFriendGroup = String(shFGrp.dataset.shFgrp || "").trim();
        renderSheet();
        return;
      }
      const shMVis = e.target.closest("[data-sh-mvis]");
      if (shMVis) {
        const nextM = shMVis.dataset.shMvis;
        sheetState.relayMediaVis = nextM;
        sheetState.relayMediaCustom = nextM !== (sheetState.relayContentVis || "all");
        renderSheet();
        return;
      }
      const shNVis = e.target.closest("[data-sh-nvis]");
      if (shNVis) {
        const nextN = shNVis.dataset.shNvis;
        sheetState.relayNameVis = nextN;
        sheetState.relayNameCustom = nextN !== (sheetState.relayContentVis || "all");
        renderSheet();
        return;
      }
      const shGVis = e.target.closest("[data-sh-gvis]");
      if (shGVis) {
        sheetState.relayGeoVis = shGVis.dataset.shGvis;
        renderSheet();
        return;
      }
      if (e.target.closest("#btn-sh-open-kreis")) {
        sheetState.bridge?.openKreisDrawer?.();
        return;
      }
      if (e.target.closest("#btn-sh-open-portfolio")) {
        sheetState.moreMenuOpen = false;
        sheetState.bridge?.openMyPortfolio?.();
        return;
      }
      if (e.target.closest("#btn-sh-cp-ref-only")) {
        walkLeafBlocks(doc.blocks, (b) => {
          const isLoc = String(b.audioUrl || "").includes("/api/local-media/stream") || b.adapterId === "local_media" || b.blobCid;
          if (b.type === "quote" && (b.showAudio || isLoc)) {
            b.showAudio = false;
            b.audioUrl = null;
            b.blobCid = null;
            if (!b.url && !b.sourceUrl) {
              const q = [b.author, b.title || b.audioLabel].filter(Boolean).join(" ").trim();
              if (q) b.url = `https://bandcamp.com/search?q=${encodeURIComponent(q)}`;
            }
          }
        });
        doc.copyrightRefOnly = true;
        touchDoc(doc);
        renderSheet();
        sheetState.bridge?.toast?.(T("Lokale Medien gelöst — Blatt teilt jetzt nur saubere Verweise & Links.", "Local media detached — sheet now shares clean references & links only."));
        return;
      }
      if (e.target.closest("#btn-sh-relay-send") && window.FEED_SOCIAL) {
        const S = window.FEED_SOCIAL;
        const rawC = sheetState.relayContentVis || S.getPrefs().defaultContentVis || "all";
        const cVis = rawC === "private" ? "private" : rawC === "all" ? "all" : "mutual";
        const fGrp = cVis === "mutual" && !sheetState.relayBurner ? String(sheetState.relayFriendGroup || "").trim() : "";
        if (!sheetState.relayBurner && cVis === "private") {
          sheetState.relayBarOpen = false;
          const oldPid = doc.portfolioPub?.postId || "";
          const oldPub = doc.portfolioPub?.pubId || "";
          if (oldPid && typeof S.deleteFromRelay === "function") {
            S.deleteFromRelay(oldPid).catch(() => {});
            delete doc.portfolioPub;
            touchDoc(doc, { skipFeedSync: true });
            sheetState.bridge?.refreshUserSpace?.(oldPub, { sheetDocId: doc.id, prevPostId: oldPid, revoked: true });
          }
          publishSheetToFeed(doc);
          if (oldPid) {
            sheetState.bridge?.toast?.(T("Vom Relay entfernt — Blatt ist jetzt nur noch privat lokal.", "Removed from relay — sheet is now private local only."));
          }
          return;
        }
        const sendBtn = document.getElementById("btn-sh-relay-send");
        if (sendBtn) sendBtn.disabled = true;
        // Cancel any pending auto-sync timer & lock _relaySyncInFlight so manual "Update live" never races background sync!
        const pendingSyncT = _relaySyncTimers.get(doc.id);
        if (pendingSyncT) {
          clearTimeout(pendingSyncT);
          _relaySyncTimers.delete(doc.id);
        }
        _relaySyncInFlight.add(doc.id);
        const prevPostId = !sheetState.relayBurner && doc.portfolioPub?.postId ? String(doc.portfolioPub.postId) : "";
        let targetUrl = "";
        if (doc.replyTo?.baseId) {
          const origCard = sheetState.bridge?.getContext()?.cards?.find((c) => c.id === doc.replyTo.baseId);
          targetUrl = origCard ? S.canonicalTargetForCard(origCard) : `card:${doc.replyTo.baseId}`;
        }
        const title = (doc.title || "").trim() || (doc.replyTo ? `${T("Antwort auf", "Reply to")} ${doc.replyTo.author}` : T("Öffentliches Blatt", "Public Sheet"));
        const bodyHtml = renderSheetBodyHtml(doc, false);
        const bodyText = buildSheetMarkdown(doc).slice(0, 7500);
        const rawMVis = sheetState.relayMediaVis || cVis;
        const mVis = rawMVis === "same" ? cVis : rawMVis === "private" || rawMVis === "none" ? "none" : cVis === "mutual" ? "mutual" : rawMVis === "all" ? "all" : "mutual";
        const rawNVis = sheetState.relayNameVis || cVis;
        const nVis = cVis === "mutual" ? "mutual" : rawNVis === "private" || rawNVis === "none" ? "none" : rawNVis === "all" ? "all" : "mutual";
        const gVis = sheetState.relayGeoVis || "mutual";
        const autoTags = deriveQuietSheetTags(doc);
        S.postToRelay({
          kind: "sheet",
          targetUrl,
          title,
          bodyText,
          bodyHtml,
          tags: autoTags.slice(0, 8),
          burner: !!sheetState.relayBurner,
          nameVisibility: nVis,
          contentVisibility: cVis,
          mediaVisibility: mVis,
          geo: gVis === "off" ? null : doc.geo || null,
          geoVisibility: sheetState.relayBurner ? (gVis === "off" ? "off" : "all") : gVis,
          friendGroup: fGrp,
        })
          .then(async (posted) => {
            sheetState.relayBarOpen = false;
            if (!posted.burner) {
              if (prevPostId && prevPostId !== posted.id && typeof S.deleteFromRelay === "function") {
                await S.deleteFromRelay(prevPostId).catch(() => {});
              }
              doc.portfolioPub = {
                postId: posted.id || "",
                pubId: posted.pubId || "",
                contentVis: cVis,
                mediaVis: mVis,
                nameVis: nVis,
                geoVis: gVis,
                friendGroup: fGrp,
                e2ee: !!posted.e2ee,
                publishedAt: Date.now(),
              };
              touchDoc(doc, { skipFeedSync: true });
              publishSheetToFeed(doc, { silent: true, stayInSheet: true });
              sheetState.bridge?.refreshUserSpace?.(posted.pubId, {
                sheetDocId: doc.id,
                postId: posted.id,
                prevPostId: prevPostId && prevPostId !== posted.id ? prevPostId : "",
                contentVis: cVis,
                friendGroup: fGrp,
              });
            }
            sheetState.bridge?.syncSocialFeed?.();
            try {
              if (typeof BroadcastChannel !== "undefined") {
                const bc = new BroadcastChannel("feed_social_sync_v1");
                bc.postMessage({ type: "relay-post", postId: posted?.id || "", at: Date.now() });
                bc.close();
              }
            } catch {}
            renderSheet();
            const fCnt = Number(posted.e2eeFriendCount || 0);
            const e2eeNote = posted.e2ee
              ? ` · ${T(`E2E ✓ (${fCnt} Freund${fCnt === 1 ? "" : "e"}${fGrp ? ` · ${fGrp}` : ""})`, `E2E ✓ (${fCnt} friend${fCnt === 1 ? "" : "s"}${fGrp ? ` · ${fGrp}` : ""})`)}`
              : "";
            let shareMsg;
            if (posted.burner) {
              shareMsg = T(`Blatt mit Wegwerf-ID (${posted.authorName}) öffentlich am Relay geteilt`, `Sheet published with disposable ID (${posted.authorName})`);
            } else if (posted.offlineQueued && posted.deliveredPeers > 0) {
              shareMsg = T(
                `Ohne Internet direkt lokal zugestellt (${posted.deliveredPeers} Gerät${posted.deliveredPeers === 1 ? "" : "e"})${e2eeNote}`,
                `Delivered directly over local Wi-Fi without internet (${posted.deliveredPeers} device${posted.deliveredPeers === 1 ? "" : "s"})${e2eeNote}`
              );
            } else if (posted.offlineQueued) {
              shareMsg = T(
                `Offline signiert gespeichert${e2eeNote} — wird bei WLAN-/QR-Sync oder Netz automatisch übertragen`,
                `Signed & queued offline${e2eeNote} — will sync via local Wi-Fi/QR or when online`
              );
            } else if (prevPostId) {
              shareMsg = T(
                `Blatt live aktualisiert (${posted.authorName})${e2eeNote} — Änderungen künftig automatisch synchron`,
                `Sheet updated live (${posted.authorName})${e2eeNote} — future edits auto-sync`
              );
            } else {
              shareMsg = T(
                `Signiert als ${posted.authorName} geteilt${e2eeNote} — erscheint im Feed, auf der Karte & im Portfolio`,
                `Shared signed as ${posted.authorName}${e2eeNote} — now live in feed, map & portfolio`
              );
            }
            sheetState.bridge?.toast?.(shareMsg);
          })
          .catch((err) => {
            if (sendBtn) sendBtn.disabled = false;
            sheetState.bridge?.toast?.(T(`Relay-Senden fehlgeschlagen: ${err.message || err}`, `Relay publish failed: ${err.message || err}`));
          })
          .finally(() => {
            _relaySyncInFlight.delete(doc.id);
            if (_relaySyncQueued.has(doc.id)) {
              _relaySyncQueued.delete(doc.id);
              const latest = sheetState.docs.find((d) => d && d.id === doc.id);
              if (latest && latest.portfolioPub?.postId) scheduleLinkedRelaySync(latest);
            }
          });
        return;
      }

      if (e.target.closest("#btn-sh-copy-bib")) {
        const bib = buildSheetBibtex(doc);
        if (bib) {
          navigator.clipboard?.writeText(bib).catch(() => {});
          sheetState.bridge?.toast?.(T("Quellen als BibTeX (.bib) kopiert", "References copied as BibTeX (.bib)"));
        }
        return;
      }
      if (e.target.closest("#btn-sh-add-track")) {
        sheetState.addTrackOpen = !sheetState.addTrackOpen;
        renderSheet();
        if (sheetState.addTrackOpen) {
          setTimeout(() => host.querySelector("#sh-add-track-url")?.focus(), 20);
        }
        return;
      }
      if (e.target.closest("#btn-sh-add-track-cancel")) {
        sheetState.addTrackOpen = false;
        renderSheet();
        return;
      }
      if (e.target.closest("#btn-sh-add-track-submit")) {
        const uInp = host.querySelector("#sh-add-track-url");
        const tInp = host.querySelector("#sh-add-track-title");
        const rawUrl = String(uInp?.value || "").trim();
        const rawTitle = String(tInp?.value || "").trim();
        const blk = makeTrackBlockFromUrl(rawUrl, rawTitle);
        if (!blk) {
          sheetState.bridge?.toast?.(T("Bitte einen gültigen https:// Musik-Link einfügen", "Please paste a valid https:// music link"));
          uInp?.focus();
          return;
        }
        doc.blocks.push(blk);
        sheetState.addTrackOpen = false;
        sheetState.activeBlockId = blk.id;
        touchDoc(doc);
        renderSheet();
        sheetState.bridge?.toast?.(T(`Track „${blk.title || blk.audioLabel}“ hinzugefügt`, `Added track "${blk.title || blk.audioLabel}"`));
        return;
      }

      if (e.target.closest("#btn-sh-live-refresh")) {
        if (doc && doc.liveId) {
          pullLiveSheetIfNewer(doc, { force: true }).then((updated) => {
            sheetState.bridge?.toast?.(
              updated
                ? T("Live-Abo aktualisiert", "Live subscription updated")
                : T("Live-Abo ist bereits auf dem neuesten Stand", "Live subscription is already up to date")
            );
          });
        }
        return;
      }

      if (e.target.closest("#btn-sh-live-fork")) {
        if (doc) {
          const clone = JSON.parse(JSON.stringify(doc));
          clone.id = uid("sheet");
          clone.title = `${String(doc.title || T("Blatt", "Sheet")).trim()} (${T("Kopie", "Copy")})`;
          delete clone.liveId;
          delete clone.liveSecret;
          delete clone.liveUpdatedAt;
          delete clone.importHash;
          delete clone.publishedCardId;
          delete clone.portfolioPub;
          clone.updatedAt = Date.now();
          sheetState.docs.unshift(clone);
          sheetState.activeId = clone.id;
          sheetState.viewMode = "write";
          persistSheets();
          renderSheet();
          sheetState.bridge?.toast?.(T("Eigene bearbeitbare Kopie angelegt — Original-Abo bleibt erhalten", "Created editable copy — original subscription kept"));
        }
        return;
      }

      if (e.target.closest("#btn-sh-more-toggle")) {
        sheetState.moreMenuOpen = !sheetState.moreMenuOpen;
        renderSheet();
        return;
      }

      if (e.target.closest("#btn-sh-share-link")) {
        sheetState.moreMenuOpen = false;
        shareActiveSheetLink(doc);
        return;
      }

      if (e.target.closest("#btn-sh-export-html")) {
        sheetState.moreMenuOpen = false;
        const html = buildSheetHtml5(doc);
        const slug = (doc.title || "blatt").toLowerCase().replace(/[^a-z0-9äöüß]+/g, "-").replace(/^-|-$/g, "") || "blatt";
        const blob = new Blob([html], { type: "text/html;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${slug}.html`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1500);
        sheetState.bridge?.toast?.(T("Eigenständige HTML5-Seite geladen", "Downloaded standalone HTML5 page"));
        renderSheet();
        return;
      }

      if (e.target.closest("#btn-sh-export-md")) {
        sheetState.moreMenuOpen = false;
        const md = buildSheetMarkdown(doc);
        navigator.clipboard?.writeText(md).catch(() => {});
        sheetState.bridge?.toast?.(T("Markdown in Zwischenablage kopiert", "Markdown copied to clipboard"));
        renderSheet();
        return;
      }

      if (sheetState.moreMenuOpen && !e.target.closest("#sh-more-pop") && !e.target.closest("#btn-sh-more-toggle")) {
        sheetState.moreMenuOpen = false;
        renderSheet();
      }

      if (sheetState.moveBlkId && !e.target.closest("[data-sh-move-pop]") && !e.target.closest("[data-sh-move-blk-toggle]")) {
        sheetState.moveBlkId = null;
        renderSheet();
      }
      if (
        (sheetState.openMenuBlkId || sheetState.openKindBlkId) &&
        !e.target.closest("[data-sh-micro-pop]") &&
        !e.target.closest("[data-sh-menu-toggle]") &&
        !e.target.closest("[data-sh-kind-toggle]")
      ) {
        sheetState.openMenuBlkId = null;
        sheetState.openKindBlkId = null;
        renderSheet();
      }
      if (sheetState.activeMathBlockId && !e.target.closest(`[data-sh-block="${CSS.escape(sheetState.activeMathBlockId)}"]`)) {
        sheetState.activeMathBlockId = null;
        renderSheet();
      }
    });

    // Double-click ANY hairline splitter (vertical or horizontal) -> snap cleanly to equal Swiss balance!
    host.addEventListener("dblclick", (e) => {
      const vSp = e.target.closest(".sh-col-splitter[data-sh-splitter]");
      if (vSp) {
        const [rowId] = vSp.dataset.shSplitter.split("::");
        const doc = activeDoc();
        const row = findBlockLoc(doc, rowId)?.block;
        if (row && row.type === "row" && Array.isArray(row.cols) && row.cols.length >= 2) {
          e.preventDefault();
          const n = row.cols.length;
          const base = Math.max(1, Math.floor(12 / n));
          const eq = Array.from({ length: n }, () => base);
          eq[0] += Math.max(0, 12 - base * n);
          row.widths = normalizeRowWidths(eq, n, 0.5);
          row.ratio = 0.5;
          touchDoc(doc);
          renderSheet();
        }
        return;
      }
      const hSp = e.target.closest(".sh-row-splitter[data-sh-hsplitter]");
      if (hSp) {
        const [stackId] = hSp.dataset.shHsplitter.split("::");
        const doc = activeDoc();
        const stack = findBlockLoc(doc, stackId)?.block;
        if (stack && stack.type === "colstack" && Array.isArray(stack.items) && stack.items.length >= 2) {
          e.preventDefault();
          const n = stack.items.length;
          const base = Math.max(2, Math.floor(12 / n));
          const eq = Array.from({ length: n }, () => base);
          eq[0] += Math.max(0, 12 - base * n);
          stack.heights = normalizeStackHeights(eq, n);
          touchDoc(doc);
          renderSheet();
        }
      }
    });

    // Pointer-drag Hairline Splitters on BOTH vertical column seams (|) AND horizontal colstack seams (—) at ANY depth!
    host.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const vSp = e.target.closest(".sh-col-splitter[data-sh-splitter]");
      if (vSp) {
        const [rowId, pairIdxStr] = vSp.dataset.shSplitter.split("::");
        const pairIdx = Number(pairIdxStr);
        const doc = activeDoc();
        const row = findBlockLoc(doc, rowId)?.block;
        if (!row || row.type !== "row" || !Array.isArray(row.cols) || pairIdx < 0 || pairIdx + 1 >= row.cols.length) return;
        const gridEl = host.querySelector(`[data-sh-row-grid="${CSS.escape(rowId)}"]`);
        if (!gridEl) return;
        e.preventDefault();
        try { vSp.setPointerCapture(e.pointerId); } catch {}

        const startX = e.clientX;
        const baseWidths = normalizeRowWidths(row.widths, row.cols.length, row.ratio);
        const totalUnits = baseWidths.reduce((a, b) => a + b, 0) || 12;
        const origA = baseWidths[pairIdx];
        const origB = baseWidths[pairIdx + 1];
        const pairSum = origA + origB;
        const minW = 2;
        const rect = gridEl.getBoundingClientRect();
        const splitterTotal = (row.cols.length - 1) * 14;
        const availW = Math.max(120, rect.width - splitterTotal);
        const unitPx = availW / totalUnits;
        let curWidths = baseWidths.slice();
        let didChange = false;

        vSp.classList.add("is-dragging");
        document.body.classList.add("sh-is-resizing");
        const tipEl = vSp.querySelector(".sh-splitter-tip");

        const onMove = (mv) => {
          const deltaUnits = Math.round((mv.clientX - startX) / unitPx);
          const nextA = Math.max(minW, Math.min(pairSum - minW, origA + deltaUnits));
          const nextB = pairSum - nextA;
          if (curWidths[pairIdx] === nextA && curWidths[pairIdx + 1] === nextB) return;
          didChange = true;
          curWidths[pairIdx] = nextA;
          curWidths[pairIdx + 1] = nextB;
          gridEl.style.gridTemplateColumns = buildWriteRowTemplate(curWidths);
          if (tipEl) tipEl.textContent = `${nextA} | ${nextB}`;
        };

        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          vSp.classList.remove("is-dragging");
          document.body.classList.remove("sh-is-resizing");
          if (didChange) {
            row.widths = curWidths;
            row.ratio = row.cols.length === 2 ? Math.round((curWidths[0] / (curWidths[0] + curWidths[1])) * 100) / 100 : 0.5;
            touchDoc(doc);
            renderSheet();
          }
        };

        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        return;
      }

      const hSp = e.target.closest(".sh-row-splitter[data-sh-hsplitter]");
      if (hSp) {
        const [stackId, pairIdxStr] = hSp.dataset.shHsplitter.split("::");
        const pairIdx = Number(pairIdxStr);
        const doc = activeDoc();
        const stack = findBlockLoc(doc, stackId)?.block;
        if (!stack || stack.type !== "colstack" || !Array.isArray(stack.items) || pairIdx < 0 || pairIdx + 1 >= stack.items.length) return;
        const gridEl = host.querySelector(`[data-sh-colstack-grid="${CSS.escape(stackId)}"]`);
        if (!gridEl) return;
        e.preventDefault();
        try { hSp.setPointerCapture(e.pointerId); } catch {}

        const startY = e.clientY;
        const baseHeights = normalizeStackHeights(stack.heights, stack.items.length);
        const totalUnits = baseHeights.reduce((a, b) => a + b, 0) || 12;
        const origA = baseHeights[pairIdx];
        const origB = baseHeights[pairIdx + 1];
        const pairSum = origA + origB;
        const minH = 2;
        const rect = gridEl.getBoundingClientRect();
        const splitterTotal = (stack.items.length - 1) * 14;
        const availH = Math.max(140, rect.height - splitterTotal);
        const unitPx = availH / totalUnits;
        let curHeights = baseHeights.slice();
        let didChange = false;

        hSp.classList.add("is-dragging");
        document.body.classList.add("sh-is-resizing-v");
        const tipEl = hSp.querySelector(".sh-splitter-tip");

        const onMove = (mv) => {
          const deltaUnits = Math.round((mv.clientY - startY) / unitPx);
          const nextA = Math.max(minH, Math.min(pairSum - minH, origA + deltaUnits));
          const nextB = pairSum - nextA;
          if (curHeights[pairIdx] === nextA && curHeights[pairIdx + 1] === nextB) return;
          didChange = true;
          curHeights[pairIdx] = nextA;
          curHeights[pairIdx + 1] = nextB;
          gridEl.style.gridTemplateRows = buildWriteStackTemplate(curHeights);
          if (tipEl) tipEl.textContent = formatPairFraction(nextA, nextB, " — ");
        };

        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          hSp.classList.remove("is-dragging");
          document.body.classList.remove("sh-is-resizing-v");
          if (didChange) {
            stack.heights = curHeights;
            touchDoc(doc);
            renderSheet();
          }
        };

        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
      }
    });

    // Unified 4-Zone Drag-Drop Tiling (Any nested pane + 4 Outer Reißbrett Board Edges + Cross-Sheet Doc Drop!)
    let activeDropEl = null;
    let activeDropZone = null;
    let activeBoardEdgeEl = null;
    let activeDocDropEl = null;
    function clearDropIndicator() {
      if (activeDropEl) {
        activeDropEl.classList.remove("sh-drop-top", "sh-drop-bottom", "sh-drop-left", "sh-drop-right");
        delete activeDropEl.dataset.shDropHint;
        activeDropEl = null;
        activeDropZone = null;
      }
      if (activeBoardEdgeEl) {
        activeBoardEdgeEl.classList.remove("sh-edge-hot");
        activeBoardEdgeEl = null;
      }
      if (activeDocDropEl) {
        activeDocDropEl.classList.remove("sh-doc-drop-hot");
        activeDocDropEl = null;
      }
    }

    host.addEventListener("dragstart", (e) => {
      const blkHandle = e.target.closest("[data-sh-drag-blk]");
      if (blkHandle) {
        dragPayload = { kind: "block", blockId: blkHandle.dataset.shDragBlk };
        try {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("application/x-feed-sheet-block", dragPayload.blockId);
          e.dataTransfer.setData("text/plain", dragPayload.blockId);
        } catch {}
        host.classList.add("sh-is-dragging");
        blkHandle.closest("[data-sh-block]")?.classList.add("is-dragging-src");
        return;
      }
      const cardEl = e.target.closest("[data-sh-drag-card]");
      if (cardEl) {
        dragPayload = {
          kind: "card",
          cardId: cardEl.dataset.shDragCard,
          preset: cardEl.dataset.shDragPreset || "default",
        };
        try {
          e.dataTransfer.effectAllowed = "copy";
          e.dataTransfer.setData("application/x-feed-card", JSON.stringify(dragPayload));
          e.dataTransfer.setData("text/plain", dragPayload.cardId);
        } catch {}
        host.classList.add("sh-is-dragging");
        cardEl.classList.add("is-dragging-src");
      }
    });

    host.addEventListener("dragend", () => {
      dragPayload = null;
      clearDropIndicator();
      host.classList.remove("sh-is-dragging");
      host.querySelectorAll(".is-dragging-src").forEach((el) => el.classList.remove("is-dragging-src"));
    });

    host.addEventListener("dragover", (e) => {
      const types = Array.from(e.dataTransfer?.types || []);
      const hasFiles = types.includes("Files");
      const hasCardOrBlk =
        !!dragPayload ||
        types.includes("application/x-feed-card") ||
        types.includes("application/x-feed-sheet-block");
      if (!hasFiles && !hasCardOrBlk) return;
      if (sheetState.viewMode === "preview") return;
      e.preventDefault();
      if (hasFiles) return;

      // 0. Drop block onto another Sheet row in the left Blätter list!
      const docDropEl = e.target.closest("[data-sh-doc-drop]");
      if (docDropEl && (dragPayload?.kind === "block" || types.includes("application/x-feed-sheet-block"))) {
        if (activeDocDropEl !== docDropEl) {
          clearDropIndicator();
          activeDocDropEl = docDropEl;
          docDropEl.classList.add("sh-doc-drop-hot");
        }
        return;
      }

      // 1. Check Outer 4 Reißbrett Expansion Edges first!
      const edgeEl = e.target.closest("[data-sh-board-edge]");
      if (edgeEl) {
        if (activeBoardEdgeEl !== edgeEl) {
          clearDropIndicator();
          activeBoardEdgeEl = edgeEl;
          edgeEl.classList.add("sh-edge-hot");
        }
        return;
      }

      // 2. Inner 4-Edge Drop Target on ANY leaf pane (stack-pane, col, or blk)!
      const targetEl =
        e.target.closest(".sh-stack-pane:not(.is-container)[data-sh-block]") ||
        e.target.closest(".sh-col:not(.is-container)[data-sh-block]") ||
        e.target.closest(".sh-blk[data-sh-block]");
      if (!targetEl) {
        clearDropIndicator();
        return;
      }
      const doc = activeDoc();
      const targetId = targetEl.dataset.shBlock;
      if (dragPayload?.kind === "block" && dragPayload.blockId === targetId) {
        clearDropIndicator();
        return;
      }
      const rect = targetEl.getBoundingClientRect();
      const relX = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
      const relY = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
      const loc = findBlockLoc(doc, targetId);
      const allowSide = loc && loc.block.type !== "divider";

      let zone = relY < 0.5 ? "top" : "bottom";
      if (allowSide && relX < 0.26) zone = "left";
      else if (allowSide && relX > 0.74) zone = "right";

      const isInsideCol = loc && (loc.parentType === "row" || loc.parentType === "colstack") && loc.block.type !== "row";
      const isTopRow = loc && loc.parentType === "root" && loc.block.type === "row";
      const dropHint =
        zone === "left"
          ? T("← Spalte links", "← Column left")
          : zone === "right"
            ? T("→ Spalte rechts", "→ Column right")
            : isInsideCol
              ? zone === "top"
                ? T("↑ In Spalte darüber stapeln", "↑ Stack above in column")
                : T("↓ In Spalte darunter stapeln", "↓ Stack below in column")
              : isTopRow
                ? zone === "top"
                  ? T("↑ Ganze Breite über Zeile", "↑ Full width above row")
                  : T("↓ Ganze Breite unter Zeile", "↓ Full width below row")
                : zone === "top"
                  ? T("↑ Darüber einfügen", "↑ Insert above")
                  : T("↓ Darunter einfügen", "↓ Insert below");

      if (activeDropEl !== targetEl || activeDropZone !== zone) {
        clearDropIndicator();
        activeDropEl = targetEl;
        activeDropZone = zone;
        targetEl.classList.add(`sh-drop-${zone}`);
        targetEl.dataset.shDropHint = dropHint;
      }
    });

    host.addEventListener("dragleave", (e) => {
      if (!e.relatedTarget || !host.contains(e.relatedTarget)) clearDropIndicator();
    });

    host.addEventListener("drop", (e) => {
      host.classList.remove("sh-is-dragging");
      const files = e.dataTransfer?.files;
      if (files && files.length) {
        const imgFile = Array.from(files).find((f) => /^image\//i.test(f.type));
        if (!imgFile) return;
        e.preventDefault();
        clearDropIndicator();
        const targetQuoteEl = e.target.closest(".sh-quote-box")?.closest("[data-sh-block]");
        const targetQuoteId = targetQuoteEl?.dataset?.shBlock || null;
        readSyncSafePhotoDataUrl(imgFile, 152000).then((rawUrl) => {
          const doc = activeDoc();
          const dataUrl = String(rawUrl || "");
          if (targetQuoteId) {
            const qLoc = findBlockLoc(doc, targetQuoteId);
            if (qLoc && qLoc.block.type === "quote") {
              qLoc.block.imageUrl = dataUrl;
              qLoc.block.showImage = true;
              touchDoc(doc);
              renderSheet();
              return;
            }
          }
          const nb = { id: uid("blk"), type: "image", url: dataUrl, caption: imgFile.name.replace(/\.[^.]+$/, "") };
          const activeLoc = sheetState.activeBlockId ? findBlockLoc(doc, sheetState.activeBlockId) : null;
          if (activeLoc && activeLoc.parentType !== "root" && isBlockEmpty(activeLoc.block)) {
            activeLoc.list[activeLoc.idx] = nb;
            sheetState.activeBlockId = nb.id;
            touchDoc(doc);
          } else {
            insertBlockAfter(doc, sheetState.activeBlockId, nb);
          }
          renderSheet();
        }).catch(() => {});
        return;
      }

      let payload = dragPayload;
      if (!payload) {
        try {
          const rawCard = e.dataTransfer?.getData("application/x-feed-card");
          if (rawCard) payload = JSON.parse(rawCard);
          else {
            const rawBlk = e.dataTransfer?.getData("application/x-feed-sheet-block");
            if (rawBlk) payload = { kind: "block", blockId: rawBlk };
          }
        } catch {}
      }
      if (!payload) return;
      e.preventDefault();

      const docDropTargetEl = activeDocDropEl || e.target.closest("[data-sh-doc-drop]");
      const dropDocId = docDropTargetEl?.dataset?.shDocDrop || null;
      const dropEdgeEl = activeBoardEdgeEl || e.target.closest("[data-sh-board-edge]");
      const dropEdgeDir = dropEdgeEl?.dataset?.shBoardEdge || null;
      const dropTargetEl =
        activeDropEl ||
        e.target.closest(".sh-stack-pane:not(.is-container)[data-sh-block]") ||
        e.target.closest(".sh-col:not(.is-container)[data-sh-block]") ||
        e.target.closest(".sh-blk[data-sh-block]");
      const dropZone = activeDropZone || "bottom";
      const targetId = dropTargetEl?.dataset?.shBlock || null;
      clearDropIndicator();
      dragPayload = null;

      const doc = activeDoc();
      if (dropDocId && payload.kind === "block" && payload.blockId) {
        transferBlockToSheet(doc, payload.blockId, dropDocId, { copy: !!(e.altKey || e.ctrlKey || e.metaKey) });
        return;
      }
      if (dropEdgeDir) {
        if (payload.kind === "card") {
          const card = sheetState.bridge?.getContext()?.cards?.find((c) => c.id === payload.cardId);
          if (!card) return;
          const blk = makeQuoteBlockFromCard(card, payload.preset || "default");
          expandBoardEdge(doc, dropEdgeDir, blk);
          let added = 0;
          for (const tg of card.tags || []) {
            if (added >= 2) break;
            if (addTagToDoc(doc, tg)) added++;
          }
          sheetState.viewMode = "write";
          sheetState.mobileRailOpen = false;
          renderSheet();
          scrollBlockIntoView(blk.id);
          return;
        }
        if (payload.kind === "block" && payload.blockId) {
          const detached = detachBlockById(doc, payload.blockId);
          if (detached) {
            expandBoardEdge(doc, dropEdgeDir, detached);
            renderSheet();
          }
          return;
        }
      }

      if (payload.kind === "card") {
        const card = sheetState.bridge?.getContext()?.cards?.find((c) => c.id === payload.cardId);
        if (!card) return;
        const blk = makeQuoteBlockFromCard(card, payload.preset || "default");
        const targetLoc = targetId ? findBlockLoc(doc, targetId) : null;
        if (targetLoc && isBlockEmpty(targetLoc.block) && (dropZone === "top" || dropZone === "bottom")) {
          targetLoc.list[targetLoc.idx] = blk;
          sheetState.activeBlockId = blk.id;
          touchDoc(doc);
        } else {
          placeBlockAtTarget(doc, blk, targetId, dropZone);
        }
        let added = 0;
        for (const tg of card.tags || []) {
          if (added >= 2) break;
          if (addTagToDoc(doc, tg)) added++;
        }
        sheetState.viewMode = "write";
        sheetState.mobileRailOpen = false;
        renderSheet();
        scrollBlockIntoView(blk.id);
        return;
      }

      if (payload.kind === "block" && payload.blockId) {
        const srcLoc = findBlockLoc(doc, payload.blockId);
        if (!srcLoc) return;
        if (placeBlockAtTarget(doc, srcLoc.block, targetId, dropZone, { moveSourceId: payload.blockId })) {
          renderSheet();
        }
      }
    });
  }

  const QUIET_TAG_STOPS = new Set([
    "aber", "alle", "als", "also", "auch", "auf", "aus", "bei", "beim", "bis", "dann", "das", "dass", "dein", "deine", "dem", "den", "der", "des", "dich", "die", "dies", "diese",
    "doch", "dort", "durch", "ein", "eine", "einem", "einen", "einer", "eines", "euch", "euer", "für", "ganz", "geht", "gibt", "haben", "halt",
    "hier", "ihre", "immer", "ist", "kann", "kein", "keine", "komme", "mehr", "mein", "meine", "mich", "mit", "nach", "nicht", "noch", "nur",
    "oder", "ohne", "schon", "sehr", "sein", "seine", "sich", "sind", "über", "und", "unter", "viel", "vom", "von", "vor", "wann", "warum", "was",
    "weil", "wenn", "wie", "wird", "wieder", "wir", "zum", "zur", "blatt", "notiz", "entwurf",
    "about", "after", "all", "also", "and", "are", "been", "being", "but", "can", "for", "from", "have", "here", "into", "just", "like", "more", "most", "not", "note", "only", "other",
    "over", "some", "such", "than", "that", "the", "their", "them", "then", "there", "these", "they", "this", "very", "what", "when", "where",
    "which", "while", "with", "would", "you", "your", "sheet", "draft",
  ]);

  function deriveQuietSheetTags(doc) {
    const manual = Array.isArray(doc?.tags) ? doc.tags.map((t) => String(t || "").replace(/^#/, "").trim()).filter(Boolean) : [];
    if (manual.length) return manual.slice(0, 6);
    const out = [];
    const add = (raw) => {
      const k = String(raw || "").toLowerCase().replace(/^#/, "").replace(/[^\p{L}\p{N}_-]+/gu, "").slice(0, 24);
      const minLen = /[\u4e00-\u9fff\u3040-\u30ff]/.test(k) ? 2 : 3;
      if (k.length >= minLen && !QUIET_TAG_STOPS.has(k) && !out.includes(k)) out.push(k);
    };
    const ctxCards = sheetState.bridge?.getContext?.()?.cards || [];
    const cites = collectCitations(doc);
    for (const { block } of cites) {
      const src = ctxCards.find((c) => c && c.id === block.cardId);
      if (src && Array.isArray(src.tags)) {
        for (const tg of src.tags) {
          add(tg);
          if (out.length >= 3) break;
        }
      }
      if (out.length >= 3) break;
    }
    if (out.length < 3) {
      const words = String(doc?.title || "").split(/[\s/·:—–,.;!?()\[\]"'„“]+/);
      for (const w of words) {
        add(w);
        if (out.length >= 3) break;
      }
    }
    return out.length ? out : ["blatt"];
  }

  function publishSheetToFeed(doc, { silent = false, stayInSheet = false } = {}) {
    if (!sheetState.bridge?.publishSheetCard) return;
    const cites = collectCitations(doc);
    const title =
      (doc.title || "").trim() ||
      (doc.replyTo ? `${T("Antwort auf", "Reply to")} ${doc.replyTo.author}` : T("Blatt-Entwurf", "Sheet draft"));

    let firstTxt = (doc.subtitle || "").trim();
    if (!firstTxt) {
      walkLeafBlocks(doc.blocks, (b) => {
        if (!firstTxt && (b.type === "text" || b.type === "callout") && htmlToPlainText(b.html)) {
          firstTxt = htmlToPlainText(b.html).slice(0, 220);
        }
      });
    }

    const cardBlocks = [];
    walkLeafBlocks(doc.blocks, (b) => {
      if (b.type === "heading") {
        const t = htmlToPlainText(b.html);
        if (t) cardBlocks.push({ type: "text", text: `**${t}**` });
      } else if (b.type === "text" || b.type === "callout") {
        const md = htmlToMarkdown(b.html);
        if (md) cardBlocks.push({ type: "text", text: md });
      } else if (b.type === "list") {
        const items = (b.items || []).map(htmlToMarkdown).filter(Boolean);
        if (items.length) cardBlocks.push({ type: "text", text: items.map((it, i) => (b.ordered ? `${i + 1}. ${it}` : `- ${it}`)).join("\n") });
      } else if (b.type === "math" && (b.tex || "").trim()) {
        cardBlocks.push({ type: "text", text: `$$${b.tex.trim()}$$${b.caption ? `\n*${b.caption.trim()}*` : ""}` });
      } else if (b.type === "quote") {
        if (b.showAudio && (b.audioUrl || b.blobCid || b.archiveIdentifier || b.audioEmbedUrl || b.audioLabel || b.sourceUrl)) {
          cardBlocks.push({
            type: "audio",
            audioUrl: b.audioUrl || null,
            blobCid: b.blobCid || null,
            archiveIdentifier: b.archiveIdentifier || null,
            audioEmbedUrl: b.audioEmbedUrl || null,
            audioProvider: b.audioProvider || null,
            adapterId: b.adapterId || null,
            trackId: b.trackId || null,
            sourceUrl: b.sourceUrl || b.url || null,
            originCardId: b.cardId || null,
            label: b.audioLabel || b.title || "Audio",
            title: b.title || b.audioLabel || "Audio",
            artist: b.author || "",
            coverUrl: b.imageUrl || null,
            durationSec: Number(b.durationSec || 30),
            startSec: 0,
            endSec: Number(b.durationSec || 30),
            synthPreset: b.synthPreset || "tape",
          });
        }
        if (b.showImage && b.imageUrl) {
          cardBlocks.push({ type: "image", imageUrl: b.imageUrl, caption: b.title || b.author || "" });
        }
        if (b.showText !== false) {
          cardBlocks.push({
            type: "quote", text: b.excerpt || b.title || "",
            cite: `${b.author || ""}${b.title ? ` · ${b.title}` : ""}`,
          });
        }
        const noteMd = htmlToMarkdown(b.noteHtml);
        if (noteMd) cardBlocks.push({ type: "text", text: noteMd });
      } else if (b.type === "table") {
        const hTxt = (b.headers || []).filter(Boolean).join(" · ");
        if (hTxt) {
          if (!firstTxt) firstTxt = hTxt;
          cardBlocks.push({ type: "text", text: hTxt });
        }
      } else if (b.type === "image" && (b.url || "").trim()) {
        cardBlocks.push({
          type: "image",
          imageUrl: b.url.trim(),
          caption: b.caption || "",
          ...(b.overlayText ? { overlayText: b.overlayText, overlayPos: b.overlayPos || "bottom" } : {}),
        });
      }
    });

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

    const sheetBodyHtml = renderSheetBodyHtml(doc, true);
    const normSt = normalizeSheetStyle(doc.sheetStyle);
    const sheetTpl = normalizeSheetTemplate(doc.template);
    const sheetCols = Math.max(1, Math.min(6, maxHorizontalCols(doc.blocks)));
    const cardStyle =
      normSt.bg ||
      normSt.ink ||
      normSt.accent ||
      normSt.bgImage ||
      normSt.font !== "modern" ||
      sheetTpl !== "editorial" ||
      normSt.density !== "normal" ||
      normSt.tileView !== "sheet" ||
      normSt.tileAspect !== "1:1" ||
      sheetCols >= 2
        ? {
            font: normSt.font || "modern",
            bg: normSt.bg || "",
            ink: normSt.ink || (normSt.bg ? sheetAutoContrastInk(normSt.bg) : ""),
            accent: normSt.accent || "",
            bgImageUrl: normSt.bgImage || "",
            hasExplicitBg: !!normSt.bg,
            hasExplicitAccent: !!normSt.accent,
            sheetTpl,
            sheetDensity: normSt.density || "normal",
            sheetCols,
            sheetTileView: normSt.tileView || "sheet",
            sheetAspect: normSt.tileAspect || "1:1",
            ...(sheetTpl === "zine" ? { border: "zine" } : {}),
          }
        : null;
    const cardId = sheetState.bridge.publishSheetCard({
      existingCardId: doc.publishedCardId || null,
      sheetDocId: doc.id,
      spaceId: doc.spaceId || getActiveFeedSpaceId(),
      title,
      body: firstTxt,
      tags: deriveQuietSheetTags(doc),
      blocks: cardBlocks,
      provenance,
      sheetBodyHtml,
      cardStyle,
      aspectRatio: normSt.tileAspect && normSt.tileAspect !== "1:1" ? normSt.tileAspect : null,
      geo: doc.geo || null,
      relayPostId: doc.portfolioPub?.postId || "",
      contentVis: doc.portfolioPub?.contentVis || "",
      silent,
      stayInSheet,
      replyTo: doc.replyTo
        ? {
            baseId: doc.replyTo.baseId,
            author: doc.replyTo.author,
            passage: doc.replyTo.passage || doc.replyTo.title || "",
            blockIndex: 0,
          }
        : null,
    });
    if (cardId && doc.publishedCardId !== cardId) {
      doc.publishedCardId = cardId;
      touchDoc(doc, { skipFeedSync: true });
    }
  }

  function syncActiveLinkedDocToFeed() {
    if (_autoSyncTimer) {
      clearTimeout(_autoSyncTimer);
      _autoSyncTimer = null;
    }
    const doc = activeDoc();
    if (doc && doc.publishedCardId) {
      publishSheetToFeed(doc, { silent: true, stayInSheet: true });
      return true;
    }
    return false;
  }

  function setActiveSpace(spId) {
    const sid = String(spId || "").trim();
    if (!sid) return;
    sheetState.spaceId = sid;
    sheetState.docsSpaceScope = "active";
    sheetState.docsFolderFilter = "all";
    sheetState.tagFilter = "";
    const cur = sheetState.docs.find((d) => d.id === sheetState.activeId);
    if (!cur || !docBelongsToSpace(cur, sid)) {
      const spDocs = sheetState.docs
        .filter((d) => docBelongsToSpace(d, sid))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      if (spDocs.length) {
        sheetState.activeId = spDocs[0].id;
      } else {
        const fresh = createBlankSheet("", "", sid);
        sheetState.docs.unshift(fresh);
        sheetState.activeId = fresh.id;
      }
      sheetState.activeMathBlockId = null;
      sheetState.relayBarOpen = false;
      persistSheets({ skipVaultPush: true });
    }
    if (document.body.dataset.appMode === "sheet") renderSheet();
  }

  /* ==================== 9B. #sheet= PORTABLE SHEET FORMAT & TRACK BLOCKS ==================== */
  function collectSheetPlayableTracks(doc) {
    const out = [];
    if (!doc || !Array.isArray(doc.blocks)) return out;
    walkLeafBlocks(doc.blocks, (b) => {
      if (!b || b.type !== "quote") return;
      const srcUrl = String(b.url || b.sourceUrl || "").trim();
      const hasAud = Boolean(b.showAudio || b.audioUrl || b.audioEmbedUrl || b.archiveIdentifier || b.audioProvider);
      if (!hasAud) return;
      out.push({
        id: b.id,
        cardId: b.cardId || "",
        title: String(b.title || b.audioLabel || "Track").trim(),
        author: String(b.author || "").trim(),
        label: String(b.audioLabel || (b.author && b.title ? `${b.author} — ${b.title}` : b.title) || "Track").trim(),
        sourceUrl: /^https?:\/\//i.test(srcUrl) ? srcUrl : "",
        audioUrl: String(b.audioUrl || "").trim(),
        audioEmbedUrl: String(b.audioEmbedUrl || "").trim(),
        audioProvider: String(b.audioProvider || b.adapterId || "").trim(),
        archiveIdentifier: String(b.archiveIdentifier || "").trim(),
        imageUrl: String(b.imageUrl || "").trim(),
        durationSec: Math.max(0, Number(b.durationSec || 0) || 0),
      });
    });
    return out;
  }

  function _slugToHumanTitle(raw) {
    const cleaned = decodeURIComponent(String(raw || "").replace(/\+/g, " "))
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) return "";
    return cleaned.replace(/\b([a-zäöü])/g, (m) => m.toUpperCase()).slice(0, 96);
  }

  function makeTrackBlockFromUrl(rawUrl, customTitle = "", extra = {}) {
    const raw = String(rawUrl || "").trim();
    if (!/^https?:\/\//i.test(raw)) return null;
    let u;
    try {
      u = new URL(raw);
    } catch {
      return null;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const host = u.hostname.toLowerCase();
    const segs = u.pathname.split("/").filter(Boolean);
    let provider = String(extra.provider || "").trim().toLowerCase();
    let author = String(extra.author || "").trim();
    let title = String(customTitle || extra.title || "").trim();
    let imageUrl = String(extra.imageUrl || "").trim();
    let archiveIdentifier = String(extra.archiveIdentifier || "").trim() || null;

    if (host.endsWith(".bandcamp.com") || host === "bandcamp.com") {
      provider = provider || "bandcamp";
      const sub = host.endsWith(".bandcamp.com") ? host.slice(0, -".bandcamp.com".length) : "";
      if (!author && sub && sub !== "www" && sub !== "daily") author = _slugToHumanTitle(sub);
      if (!title && segs.length >= 2 && (segs[0] === "track" || segs[0] === "album")) {
        title = _slugToHumanTitle(segs[1]);
      }
    } else if (host === "youtu.be" || host.endsWith("youtube.com")) {
      provider = provider || "youtube";
      let vid = "";
      if (host === "youtu.be") vid = segs[0] || "";
      else if (u.pathname === "/watch") vid = u.searchParams.get("v") || "";
      else if (segs[0] === "shorts" || segs[0] === "embed") vid = segs[1] || "";
      if (vid && /^[A-Za-z0-9_-]{6,20}$/.test(vid) && !imageUrl) {
        imageUrl = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
      }
      if (!author) author = "YouTube";
      if (!title) title = vid ? `YouTube · ${vid}` : "YouTube";
    } else if (host === "soundcloud.com" || host === "www.soundcloud.com" || host === "mixcloud.com" || host === "www.mixcloud.com" || host === "audius.co" || host === "www.audius.co") {
      provider = provider || (host.includes("soundcloud") ? "soundcloud" : host.includes("mixcloud") ? "mixcloud" : "audius");
      if (!author && segs[0]) author = _slugToHumanTitle(segs[0]);
      if (!title && segs[1]) title = _slugToHumanTitle(segs[1]);
    } else if (host === "archive.org" || host === "www.archive.org") {
      provider = provider || "archive";
      if (segs[0] === "details" && segs[1]) {
        archiveIdentifier = archiveIdentifier || segs[1].replace(/[^a-zA-Z0-9._-]/g, "");
        if (!title) title = _slugToHumanTitle(segs[1]);
      }
      if (!author) author = "Internet Archive";
    } else if (host.includes("discogs.com")) {
      provider = provider || "discogs";
      if (!author) author = "Discogs";
    }

    if (!title) title = _slugToHumanTitle(segs[segs.length - 1] || host) || host;
    if (!author) author = provider ? _slugToHumanTitle(provider) : host.replace(/^www\./, "");
    const safeImg = /^https?:\/\//i.test(imageUrl) ? imageUrl : "";
    const durationSec = Math.max(0, Number(extra.durationSec || 0) || 0);
    const label =
      author && title && !title.toLowerCase().includes(author.toLowerCase()) && !/^(youtube|bandcamp|discogs)$/i.test(author)
        ? `${author} — ${title}`
        : title;
    const noteRaw = String(extra.note || "").trim();

    return normalizeBlock({
      id: uid("blk"),
      type: "quote",
      title: title.slice(0, 140),
      author: author.slice(0, 80),
      url: u.href,
      sourceUrl: u.href,
      imageUrl: safeImg,
      audioUrl: /^https?:\/\//i.test(String(extra.audioUrl || "")) ? String(extra.audioUrl) : "",
      audioProvider: provider || "web",
      archiveIdentifier,
      audioLabel: label.slice(0, 140),
      durationSec,
      showImage: !!safeImg,
      showTitle: true,
      showText: false,
      showAudio: true,
      noteHtml: noteRaw ? sanitizeInlineHtml(esc(noteRaw).replace(/\n/g, "<br />")) : "",
    });
  }

  function _stripHtmlToPlain(html) {
    const d = document.createElement("div");
    d.innerHTML = String(html || "");
    return String(d.textContent || "").trim();
  }

  function _encodeSheetNodeForShare(b, depth = 0) {
    if (!b || typeof b !== "object" || depth > 5) return null;
    if (b.type === "row" && Array.isArray(b.cols)) {
      const cols = b.cols.map((c) => _encodeSheetNodeForShare(c, depth + 1)).filter(Boolean);
      if (!cols.length) return null;
      if (cols.length === 1) return cols[0];
      const out = { k: "row", c: cols };
      if (Array.isArray(b.widths) && b.widths.length === cols.length) out.w = b.widths.map((n) => Number(n) || 6);
      return out;
    }
    if (b.type === "colstack" && Array.isArray(b.items)) {
      const items = b.items.map((it) => _encodeSheetNodeForShare(it, depth + 1)).filter(Boolean);
      if (!items.length) return null;
      if (items.length === 1) return items[0];
      return { k: "stk", i: items };
    }
    if (b.type === "quote") {
      const u = String(b.url || b.sourceUrl || "").trim();
      const safeU = /^https?:\/\//i.test(u) ? u : "";
      const img = String(b.imageUrl || "").trim();
      const safeImg = /^https?:\/\//i.test(img) ? img : "";
      const nt = _stripHtmlToPlain(b.noteHtml || "").slice(0, 320);
      const isTrack = Boolean(b.showAudio || b.audioUrl || b.audioEmbedUrl || b.audioProvider || b.archiveIdentifier || /(bandcamp\.com|youtube\.com|youtu\.be|soundcloud\.com|mixcloud\.com|audius\.co|archive\.org)/i.test(safeU));
      if (isTrack && (safeU || b.audioUrl || b.title)) {
        const tr = { k: "track", ti: String(b.title || b.audioLabel || "").trim().slice(0, 140) };
        if (b.author) tr.au = String(b.author).trim().slice(0, 80);
        if (safeU) tr.u = safeU;
        if (safeImg) tr.img = safeImg;
        if (b.audioProvider) tr.pr = String(b.audioProvider).trim().slice(0, 24);
        if (b.durationSec > 0) tr.d = Math.round(Number(b.durationSec));
        if (b.archiveIdentifier) tr.aid = String(b.archiveIdentifier).trim().slice(0, 80);
        if (nt) tr.nt = nt;
        return tr;
      }
      const qObj = { k: "q", ti: String(b.title || "").trim().slice(0, 140) };
      if (b.author) qObj.au = String(b.author).trim().slice(0, 80);
      if (b.excerpt) qObj.ex = String(b.excerpt).trim().slice(0, 420);
      if (safeU) qObj.u = safeU;
      if (safeImg) qObj.img = safeImg;
      if (nt) qObj.nt = nt;
      if (!qObj.ti && !qObj.ex && !qObj.u && !qObj.img) return null;
      return qObj;
    }
    if (b.type === "heading") {
      const x = _stripHtmlToPlain(b.html).slice(0, 180);
      return x ? { k: "h", l: Number(b.level || 2), x } : null;
    }
    if (b.type === "text") {
      const x = _stripHtmlToPlain(b.html).slice(0, 600);
      return x ? { k: "p", x } : null;
    }
    if (b.type === "callout") {
      const x = _stripHtmlToPlain(b.html).slice(0, 500);
      return x ? { k: "c", x } : null;
    }
    if (b.type === "list" && Array.isArray(b.items)) {
      const items = b.items.map((it) => _stripHtmlToPlain(it).slice(0, 200)).filter(Boolean).slice(0, 24);
      return items.length ? { k: "l", o: !!b.ordered, i: items } : null;
    }
    if (b.type === "image") {
      const safeU = /^https?:\/\//i.test(String(b.url || "").trim()) ? String(b.url).trim() : "";
      if (!safeU) return null;
      const out = { k: "img", u: safeU };
      if (b.caption) out.c = String(b.caption).trim().slice(0, 180);
      return out;
    }
    if (b.type === "math") {
      const tex = String(b.tex || "").trim().slice(0, 320);
      return tex ? { k: "m", x: tex } : null;
    }
    if (b.type === "divider") return { k: "hr" };
    return null;
  }

  function _decodeSheetNodeFromShare(node, depth = 0) {
    if (!node || typeof node !== "object" || depth > 5) return null;
    const k = String(node.k || "").toLowerCase();
    if (k === "row" && Array.isArray(node.c)) {
      const cols = node.c.map((c) => _decodeSheetNodeFromShare(c, depth + 1)).filter(Boolean);
      if (!cols.length) return null;
      if (cols.length === 1) return cols[0];
      const w = Array.isArray(node.w) && node.w.length === cols.length ? node.w : cols.map(() => Math.max(2, Math.floor(12 / cols.length)));
      return normalizeBlock({ id: uid("row"), type: "row", widths: w, cols });
    }
    if (k === "stk" && Array.isArray(node.i)) {
      const items = node.i.map((it) => _decodeSheetNodeFromShare(it, depth + 1)).filter(Boolean);
      if (!items.length) return null;
      if (items.length === 1) return items[0];
      return normalizeBlock({ id: uid("stk"), type: "colstack", items });
    }
    if (k === "track") {
      const u = String(node.u || "").trim();
      if (/^https?:\/\//i.test(u)) {
        return makeTrackBlockFromUrl(u, node.ti || "", {
          author: node.au || "",
          imageUrl: node.img || "",
          provider: node.pr || "",
          durationSec: node.d || 0,
          archiveIdentifier: node.aid || "",
          note: node.nt || "",
        });
      }
      const ti = String(node.ti || "").trim();
      if (!ti) return null;
      return normalizeBlock({
        id: uid("blk"),
        type: "quote",
        title: ti.slice(0, 140),
        author: String(node.au || "").trim().slice(0, 80),
        imageUrl: /^https?:\/\//i.test(String(node.img || "")) ? String(node.img) : "",
        audioLabel: ti.slice(0, 140),
        durationSec: Math.max(0, Number(node.d || 0) || 0),
        showImage: /^https?:\/\//i.test(String(node.img || "")),
        showTitle: true,
        showText: false,
        showAudio: true,
        noteHtml: node.nt ? sanitizeInlineHtml(esc(String(node.nt)).replace(/\n/g, "<br />")) : "",
      });
    }
    if (k === "q") {
      const safeU = /^https?:\/\//i.test(String(node.u || "")) ? String(node.u) : "";
      const safeImg = /^https?:\/\//i.test(String(node.img || "")) ? String(node.img) : "";
      return normalizeBlock({
        id: uid("blk"),
        type: "quote",
        title: String(node.ti || "").trim().slice(0, 140),
        author: String(node.au || "").trim().slice(0, 80),
        excerpt: String(node.ex || "").trim().slice(0, 420),
        url: safeU,
        imageUrl: safeImg,
        showImage: !!safeImg,
        showTitle: !!node.ti,
        showText: !!node.ex,
        showAudio: false,
        noteHtml: node.nt ? sanitizeInlineHtml(esc(String(node.nt)).replace(/\n/g, "<br />")) : "",
      });
    }
    if (k === "h") {
      return normalizeBlock({ id: uid("blk"), type: "heading", level: Math.max(1, Math.min(3, Number(node.l || 2))), html: esc(String(node.x || "")) });
    }
    if (k === "p") {
      return normalizeBlock({ id: uid("blk"), type: "text", html: esc(String(node.x || "")).replace(/\n/g, "<br />") });
    }
    if (k === "c") {
      return normalizeBlock({ id: uid("blk"), type: "callout", html: esc(String(node.x || "")).replace(/\n/g, "<br />") });
    }
    if (k === "l" && Array.isArray(node.i)) {
      return normalizeBlock({ id: uid("blk"), type: "list", ordered: !!node.o, items: node.i.map((it) => esc(String(it || ""))) });
    }
    if (k === "img" && /^https?:\/\//i.test(String(node.u || ""))) {
      return normalizeBlock({ id: uid("blk"), type: "image", url: String(node.u), caption: String(node.c || "") });
    }
    if (k === "m" && node.x) {
      return normalizeBlock({ id: uid("blk"), type: "math", tex: String(node.x) });
    }
    if (k === "hr") return normalizeBlock({ id: uid("blk"), type: "divider" });
    return null;
  }

  function encodeSheetShareHash(doc) {
    if (!doc) return "";
    const blocks = (Array.isArray(doc.blocks) ? doc.blocks : [])
      .map((b) => _encodeSheetNodeForShare(b, 0))
      .filter(Boolean)
      .slice(0, 48);
    const normSt = normalizeSheetStyle(doc.sheetStyle);
    const payload = {
      v: 1,
      t: String(doc.title || T("Blatt", "Sheet")).trim().slice(0, 80) || T("Blatt", "Sheet"),
      tpl: normalizeSheetTemplate(doc.template),
      ...(normSt.tileAspect && normSt.tileAspect !== "1:1" ? { ar: normSt.tileAspect } : {}),
      ...(normSt.tileView === "cover" ? { tv: "cover" } : {}),
      tags: Array.isArray(doc.tags) ? doc.tags.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 8) : [],
      b: blocks,
    };
    const json = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `#sheet=${b64}`;
  }

  function decodeSheetShareHash(rawInput) {
    let raw = String(rawInput || "").trim();
    const idx = raw.indexOf("#sheet=");
    if (idx >= 0) raw = raw.slice(idx + "#sheet=".length).trim();
    else if (raw.startsWith("sheet:")) raw = raw.slice("sheet:".length).trim();
    raw = raw.split(/[&\s]/)[0].trim();
    if (!raw || raw.length < 8) return null;
    try {
      const pad = raw.length % 4 === 0 ? "" : "=".repeat(4 - (raw.length % 4));
      const bin = atob(raw.replace(/-/g, "+").replace(/_/g, "/") + pad);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const obj = JSON.parse(new TextDecoder().decode(bytes));
      if (!obj || typeof obj !== "object" || !Array.isArray(obj.b)) return null;
      return { payload: obj, sig: `${raw.slice(0, 40)}:${raw.length}` };
    } catch {
      return null;
    }
  }

  function _applyDecodedSheetStyle(doc, payload) {
    if (!doc || !payload || typeof payload !== "object") return;
    if (["1:1", "4:3", "3:4"].includes(payload.ar) || payload.tv === "cover") {
      doc.sheetStyle = normalizeSheetStyle({
        ...doc.sheetStyle,
        ...(["1:1", "4:3", "3:4"].includes(payload.ar) ? { tileAspect: payload.ar } : {}),
        ...(payload.tv === "cover" ? { tileView: "cover" } : {}),
      });
    }
  }

  function importSharedSheetPayload(rawOrObj) {
    let payload = null;
    let sig = "";
    if (typeof rawOrObj === "string") {
      const dec = decodeSheetShareHash(rawOrObj);
      if (!dec) return null;
      payload = dec.payload;
      sig = dec.sig;
    } else if (rawOrObj && typeof rawOrObj === "object" && Array.isArray(rawOrObj.b)) {
      payload = rawOrObj;
      sig = `${String(rawOrObj.t || "").slice(0, 32)}:${rawOrObj.b.length}`;
    }
    if (!payload) return null;
    if (sig) {
      const existing = sheetState.docs.find((d) => d && d.importHash === sig);
      if (existing) {
        const hasRealContent =
          Array.isArray(existing.blocks) &&
          existing.blocks.some((b) => b && (b.type !== "text" || htmlToPlainText(b.html || "").trim()));
        if (!hasRealContent) {
          const rehydrated = payload.b.map((n) => _decodeSheetNodeFromShare(n, 0)).filter(Boolean);
          if (rehydrated.length) {
            existing.blocks = rehydrated;
            existing.updatedAt = Date.now();
          }
        }
        if (!existing.linkedCardId) {
          existing.spaceId = getActiveFeedSpaceId();
        }
        sheetState.activeId = existing.id;
        sheetState.viewMode = "write";
        persistSheets({ skipVaultPush: true });
        renderSheet();
        return existing;
      }
    }
    const hydrated = payload.b.map((n) => _decodeSheetNodeFromShare(n, 0)).filter(Boolean);
    const title = String(payload.t || T("Geteiltes Blatt", "Shared Sheet")).trim().slice(0, 80);
    const spId = getActiveFeedSpaceId();
    const fresh = createBlankSheet(title, String(payload.folder || "").trim(), spId);
    fresh.template = normalizeSheetTemplate(payload.tpl);
    _applyDecodedSheetStyle(fresh, payload);
    fresh.tags = Array.isArray(payload.tags) ? payload.tags.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 8) : [];
    fresh.blocks = hydrated.length ? hydrated : [makeBlockByType("text")];
    if (sig) fresh.importHash = sig;
    sheetState.docs.unshift(fresh);
    sheetState.activeId = fresh.id;
    sheetState.viewMode = "write";
    sheetState.addTrackOpen = false;
    persistSheets();
    renderSheet();
    return fresh;
  }

  const _livePushTimers = new Map();
  let _lastLivePullAt = 0;

  function _randomHex(byteLen = 16) {
    try {
      if (window.crypto && typeof window.crypto.getRandomValues === "function") {
        const arr = new Uint8Array(byteLen);
        window.crypto.getRandomValues(arr);
        return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
      }
    } catch {}
    let out = "";
    while (out.length < byteLen * 2) out += Math.floor(Math.random() * 16).toString(16);
    return out.slice(0, byteLen * 2);
  }

  async function pushLiveSheetNow(doc) {
    if (!doc || !doc.liveId || !doc.liveSecret) return null;
    if (!/^https?:$/i.test(location.protocol || "")) return null;
    const hash = encodeSheetShareHash(doc);
    if (!hash) return null;
    try {
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 4500) : null;
      const res = await fetch("/api/sheet/live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sheet_id: doc.liveId,
          edit_secret: doc.liveSecret,
          token: hash,
          title: String(doc.title || "").trim().slice(0, 120),
        }),
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (res && res.ok) {
        const data = await res.json().catch(() => null);
        if (data && data.ok) {
          doc.liveId = String(data.id || doc.liveId);
          doc.liveUpdatedAt = Number(data.updated_at || Date.now());
          persistSheets({ skipVaultPush: true });
          return data;
        }
      }
    } catch {}
    return null;
  }

  function scheduleLiveSheetPush(doc) {
    if (!doc || !doc.liveId || !doc.liveSecret) return;
    if (!/^https?:$/i.test(location.protocol || "")) return;
    const prev = _livePushTimers.get(doc.id);
    if (prev) clearTimeout(prev);
    const tid = setTimeout(() => {
      _livePushTimers.delete(doc.id);
      const cur = sheetState.docs.find((d) => d && d.id === doc.id);
      if (cur && cur.liveId && cur.liveSecret) pushLiveSheetNow(cur);
    }, 1400);
    _livePushTimers.set(doc.id, tid);
  }

  async function pullLiveSheetIfNewer(doc, { force = false } = {}) {
    if (!doc || !doc.liveId) return false;
    if (!/^https?:$/i.test(location.protocol || "")) return false;
    if (!force && _livePushTimers.has(doc.id)) return false;
    const now = Date.now();
    if (!force && now - _lastLivePullAt < 2500) return false;
    _lastLivePullAt = now;
    try {
      const res = await fetch(`/api/sheet/live?id=${encodeURIComponent(doc.liveId)}`, { cache: "no-store" });
      if (!res || !res.ok) return false;
      const data = await res.json().catch(() => null);
      if (!data || !data.ok || !data.token) return false;
      const srvTs = Number(data.updated_at || 0);
      if (!force && srvTs <= Number(doc.liveUpdatedAt || 0)) return false;
      const dec = decodeSheetShareHash(`#sheet=${data.token}`);
      if (!dec || !dec.payload) return false;
      const hydrated = dec.payload.b.map((n) => _decodeSheetNodeFromShare(n, 0)).filter(Boolean);
      doc.title = String(dec.payload.t || data.title || doc.title || "").trim().slice(0, 80);
      doc.template = normalizeSheetTemplate(dec.payload.tpl);
      _applyDecodedSheetStyle(doc, dec.payload);
      doc.tags = Array.isArray(dec.payload.tags) ? dec.payload.tags.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 8) : [];
      doc.blocks = hydrated.length ? hydrated : [makeBlockByType("text")];
      doc.liveUpdatedAt = srvTs || Date.now();
      doc.updatedAt = Date.now();
      persistSheets({ skipVaultPush: true });
      if (document.body.dataset.appMode === "sheet" && sheetState.activeId === doc.id) {
        renderSheet();
      }
      return true;
    } catch {
      return false;
    }
  }

  async function openLiveSheetById(rawId, editSecret = "") {
    const sid = String(rawId || "").trim().toLowerCase();
    if (!/^[a-f0-9]{8,24}$/.test(sid)) return null;
    const cleanSec = /^[A-Za-z0-9_-]{16,96}$/.test(String(editSecret || "").trim()) ? String(editSecret).trim() : "";
    try {
      const res = await fetch(`/api/sheet/live?id=${encodeURIComponent(sid)}`, { cache: "no-store" });
      if (!res || !res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data || !data.ok || !data.token) return null;
      const dec = decodeSheetShareHash(`#sheet=${data.token}`);
      if (!dec || !dec.payload) return null;
      const hydrated = dec.payload.b.map((n) => _decodeSheetNodeFromShare(n, 0)).filter(Boolean);
      const srvTs = Number(data.updated_at || Date.now());
      let existing = sheetState.docs.find((d) => d && d.liveId === sid) || null;
      if (existing) {
        if (cleanSec && !existing.liveSecret) existing.liveSecret = cleanSec;
        if (srvTs >= Number(existing.liveUpdatedAt || 0)) {
          existing.title = String(dec.payload.t || data.title || existing.title || "").trim().slice(0, 80);
          existing.template = normalizeSheetTemplate(dec.payload.tpl);
          _applyDecodedSheetStyle(existing, dec.payload);
          existing.tags = Array.isArray(dec.payload.tags) ? dec.payload.tags.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 8) : [];
          existing.blocks = hydrated.length ? hydrated : [makeBlockByType("text")];
          existing.liveUpdatedAt = srvTs;
          existing.updatedAt = Date.now();
        }
        sheetState.activeId = existing.id;
        sheetState.viewMode = existing.liveSecret ? "write" : "preview";
        persistSheets({ skipVaultPush: true });
        renderSheet();
        return existing;
      }
      const title = String(dec.payload.t || data.title || T("Live-Blatt", "Live Sheet")).trim().slice(0, 80);
      const fresh = createBlankSheet(title, "", getActiveFeedSpaceId());
      fresh.template = normalizeSheetTemplate(dec.payload.tpl);
      _applyDecodedSheetStyle(fresh, dec.payload);
      fresh.tags = Array.isArray(dec.payload.tags) ? dec.payload.tags.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 8) : [];
      fresh.blocks = hydrated.length ? hydrated : [makeBlockByType("text")];
      fresh.liveId = sid;
      if (cleanSec) fresh.liveSecret = cleanSec;
      fresh.liveUpdatedAt = srvTs;
      sheetState.docs.unshift(fresh);
      sheetState.activeId = fresh.id;
      sheetState.viewMode = fresh.liveSecret ? "write" : "preview";
      sheetState.addTrackOpen = false;
      persistSheets();
      renderSheet();
      return fresh;
    } catch {
      return null;
    }
  }

  async function shareActiveSheetLink(doc) {
    if (!doc) return;
    const hash = encodeSheetShareHash(doc);
    if (!hash) {
      sheetState.bridge?.toast?.(T("Blatt ist noch leer", "Sheet is still empty"));
      return;
    }
    let shareUrl = `${location.origin}${location.pathname}${hash}`;
    let isLive = false;
    if (/^https?:$/i.test(location.protocol || "")) {
      if (doc.liveId && !doc.liveSecret) {
        // Foreign live subscription: share its persistent upstream /l/<id> link directly
        shareUrl = `${location.origin}/l/${doc.liveId}`;
        isLive = true;
      } else {
        const hadLive = Boolean(doc.liveId && doc.liveSecret);
        if (!doc.liveId) doc.liveId = _randomHex(5);
        if (!doc.liveSecret) doc.liveSecret = _randomHex(16);
        const pushed = await pushLiveSheetNow(doc);
        if (pushed && pushed.ok && pushed.path) {
          shareUrl = `${location.origin}${pushed.path}`;
          isLive = true;
          if (!hadLive) renderSheet();
        } else {
          // Offline / fallback to immutable short link
          if (!hadLive) {
            delete doc.liveId;
            delete doc.liveSecret;
          }
          try {
            const res = await fetch("/api/share/short", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ token: hash }),
            });
            if (res && res.ok) {
              const data = await res.json().catch(() => null);
              if (data && data.ok && data.path) shareUrl = `${location.origin}${data.path}`;
            }
          } catch {}
        }
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      sheetState.bridge?.toast?.(
        isLive
          ? T("Live-Link (/l/…) kopiert — Änderungen aktualisieren sich automatisch (auch in Odyssey)", "Live link (/l/…) copied — edits auto-sync (incl. Odyssey)")
          : T("Blatt-Link kopiert — teilbar oder direkt in Odyssey abspielbar", "Sheet link copied — shareable or playable directly in Odyssey")
      );
    } catch {
      try { history.replaceState(null, "", hash); } catch {}
      sheetState.bridge?.toast?.(T("Blatt-Link in Adresszeile gesetzt", "Sheet link placed in address bar"));
    }
  }

  /* ==================== 10. PUBLIC API ==================== */
  function syncSheetsFromPeerTab() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr) || !arr.length) return false;
      const ae = document.activeElement;
      const isTypingInSheet = !!(
        document.hasFocus() &&
        document.body.dataset.appMode === "sheet" &&
        ae &&
        ae.closest &&
        ae.closest("#sheet-workspace") &&
        (ae.matches("input, textarea") || ae.isContentEditable)
      );
      const localById = new Map(sheetState.docs.map((d) => [d.id, d]));
      const merged = [];
      let changed = false;
      for (const rawDoc of arr) {
        if (!rawDoc || !rawDoc.id) continue;
        const loc = localById.get(rawDoc.id);
        const normDoc = {
          ...createBlankSheet("", "", String(rawDoc.spaceId || "")),
          ...rawDoc,
          kind: "sheet",
          spaceId: String(rawDoc.spaceId || "").trim(),
          folder: String(rawDoc.folder || "").trim().slice(0, 32),
          template: normalizeSheetTemplate(rawDoc.template),
          sheetStyle: normalizeSheetStyle(rawDoc.sheetStyle),
          boardMode: rawDoc.boardMode === "a4" ? "a4" : "auto",
          tags: Array.isArray(rawDoc.tags) ? rawDoc.tags : [],
          cascadeRef: normalizeCascadeRef(rawDoc.cascadeRef),
          blocks: Array.isArray(rawDoc.blocks) && rawDoc.blocks.length ? rawDoc.blocks.map((b) => normalizeBlock(b, 0)) : [makeBlockByType("text")],
        };
        if (!loc) {
          healTree(normDoc);
          merged.push(normDoc);
          changed = true;
        } else if (isTypingInSheet && loc.id === sheetState.activeId) {
          merged.push(loc);
        } else if (Number(normDoc.updatedAt || 0) > Number(loc.updatedAt || 0)) {
          healTree(normDoc);
          merged.push(normDoc);
          changed = true;
        } else {
          merged.push(loc);
        }
      }
      if (merged.length !== sheetState.docs.length) changed = true;
      if (!changed) return false;
      sheetState.docs = merged.length ? merged : [createBlankSheet("", "", getActiveFeedSpaceId())];
      if (!sheetState.docs.some((d) => d && d.id === sheetState.activeId)) {
        sheetState.activeId = sheetState.docs[0].id;
      }
      if (document.body.dataset.appMode === "sheet" && !isTypingInSheet) {
        renderSheet();
      }
      return true;
    } catch {
      return false;
    }
  }

  if (window.FEED_ENGINE && typeof window.FEED_ENGINE.onLocalTabEvent === "function") {
    window.FEED_ENGINE.onLocalTabEvent((msg) => {
      if (msg && msg.type === "sheets-saved") syncSheetsFromPeerTab();
    });
  }
  window.addEventListener("storage", (ev) => {
    if (ev && ev.key === STORAGE_KEY) syncSheetsFromPeerTab();
  });

  window.FEED_SHEET = {
    init(bridge) {
      sheetState.bridge = bridge;
      const curSpId = getActiveFeedSpaceId();
      if (curSpId) sheetState.spaceId = curSpId;
      bindEvents();
      Promise.resolve(hydrateSheetsFromVault())
        .then(() => {
          setTimeout(() => {
            reconcilePendingRelaySheets().catch(() => {});
          }, 1600);
        })
        .catch(() => {});
    },
    render() { bindEvents(); renderSheet(); },
    setActiveSpace,
    openDoc(docId, fallbackCard = null) {
      const hydrateBlocksFromCard = (card) => {
        const out = [];
        for (const b of Array.isArray(card?.blocks) ? card.blocks : []) {
          if (!b || typeof b !== "object") continue;
          if (b.type === "heading" && (b.text || "").trim()) {
            out.push({ id: uid("blk"), type: "heading", level: Number(b.level || 2), html: esc(b.text) });
          } else if (b.type === "image" && (b.imageUrl || b.url)) {
            out.push({ id: uid("blk"), type: "image", url: String(b.imageUrl || b.url), caption: String(b.caption || "") });
          } else if (b.type === "formula" && (b.tex || "").trim()) {
            out.push({ id: uid("blk"), type: "math", tex: String(b.tex), caption: String(b.note || "") });
          } else if (b.type === "quote" && (b.text || "").trim()) {
            out.push({ id: uid("blk"), type: "callout", html: esc(b.text) });
          } else if (b.type === "text" && (b.text || "").trim()) {
            out.push({ id: uid("blk"), type: "text", html: esc(b.text).replace(/\n/g, "<br />") });
          }
        }
        if (!out.length) {
          const fallbackTxt = String(card?.body || "").trim();
          out.push({ id: uid("blk"), type: "text", html: esc(fallbackTxt).replace(/\n/g, "<br />") });
        }
        return out;
      };
      let existing = docId ? sheetState.docs.find((d) => d.id === docId) : null;
      if (!existing && fallbackCard && fallbackCard.id) {
        existing = sheetState.docs.find((d) => d.publishedCardId === fallbackCard.id) || null;
      }
      if (existing) {
        if (fallbackCard && Number(fallbackCard.updatedAt || 0) > Number(existing.updatedAt || 0) + 1500) {
          existing.title = String(fallbackCard.title || existing.title || "");
          existing.tags = Array.isArray(fallbackCard.tags) ? fallbackCard.tags.slice(0, 8) : existing.tags;
          existing.blocks = hydrateBlocksFromCard(fallbackCard);
          existing.publishedCardId = fallbackCard.id;
          existing.updatedAt = Number(fallbackCard.updatedAt || Date.now());
          persistSheets({ skipVaultPush: true });
        }
        sheetState.activeId = existing.id;
      } else if (fallbackCard && fallbackCard.id) {
        const fresh = createBlankSheet(String(fallbackCard.title || ""), "", getActiveFeedSpaceId());
        if (docId) fresh.id = String(docId);
        fresh.publishedCardId = fallbackCard.id;
        fresh.tags = Array.isArray(fallbackCard.tags) ? fallbackCard.tags.slice(0, 8) : [];
        fresh.blocks = hydrateBlocksFromCard(fallbackCard);
        fresh.updatedAt = Number(fallbackCard.updatedAt || Date.now());
        sheetState.docs.unshift(fresh);
        sheetState.activeId = fresh.id;
        persistSheets({ skipVaultPush: true });
      }
      sheetState.viewMode = "write";
      renderSheet();
    },
    syncDocFromCard(card) {
      if (!card || !card.id) return false;
      const docId = card.sheetDocId || "";
      let existing = docId ? sheetState.docs.find((d) => d.id === docId) : null;
      if (!existing) existing = sheetState.docs.find((d) => d.publishedCardId === card.id) || null;
      if (!existing) return false;
      const out = [];
      for (const b of Array.isArray(card.blocks) ? card.blocks : []) {
        if (!b || typeof b !== "object") continue;
        if (b.type === "heading" && (b.text || "").trim()) {
          out.push({ id: uid("blk"), type: "heading", level: Number(b.level || 2), html: esc(b.text) });
        } else if (b.type === "image" && (b.imageUrl || b.url)) {
          out.push({ id: uid("blk"), type: "image", url: String(b.imageUrl || b.url), caption: String(b.caption || "") });
        } else if (b.type === "formula" && (b.tex || "").trim()) {
          out.push({ id: uid("blk"), type: "math", tex: String(b.tex), caption: String(b.note || "") });
        } else if (b.type === "quote" && (b.text || "").trim()) {
          out.push({ id: uid("blk"), type: "callout", html: esc(b.text) });
        } else if (b.type === "text" && (b.text || "").trim()) {
          out.push({ id: uid("blk"), type: "text", html: esc(b.text).replace(/\n/g, "<br />") });
        }
      }
      if (!out.length) {
        out.push({ id: uid("blk"), type: "text", html: esc(String(card.body || "").trim()).replace(/\n/g, "<br />") });
      }
      existing.title = String(card.title || existing.title || "");
      existing.tags = Array.isArray(card.tags) ? card.tags.slice(0, 8) : existing.tags;
      existing.blocks = out;
      existing.publishedCardId = card.id;
      existing.updatedAt = Math.max(Date.now(), Number(card.updatedAt || 0));
      persistSheets({ skipVaultPush: true });
      if (sheetState.activeId === existing.id) renderSheet();
      return true;
    },
    citeCard(card) { citeCardIntoActiveSheet(card); },
    citeCardInNewSheet(card) {
      if (!card) return;
      const curSpId = getActiveFeedSpaceId();
      const fresh = createBlankSheet(card.title || "", "", curSpId);
      if (Array.isArray(card.tags) && card.tags.length) {
        fresh.tags = card.tags.slice(0, 4).map((t) => String(t).replace(/^#/, ""));
      }
      sheetState.docs.unshift(fresh);
      sheetState.activeId = fresh.id;
      sheetState.viewMode = "write";
      sheetState.relayBarOpen = false;
      citeCardIntoActiveSheet(card);
      persistSheets();
      renderSheet();
    },
    openNewBlankSheet() {
      const curSpId = getActiveFeedSpaceId();
      const fresh = createBlankSheet("", "", curSpId);
      sheetState.docs.unshift(fresh);
      sheetState.activeId = fresh.id;
      sheetState.viewMode = "write";
      sheetState.relayBarOpen = false;
      persistSheets();
      renderSheet();
    },
    openOrCreateCascadeSheet(task, { cascadeUrl = "" } = {}) {
      if (!task || !task.id) return null;
      const tid = String(task.id).trim();
      const detId = makeCascadeSheetId(tid);
      const nextRef = normalizeCascadeRef({
        taskId: tid,
        cascadeUrl,
        status: task.status || "queued",
        effectiveState: task.effective_state || task.status || "ready",
        depth: Number(task.depth || 0),
        effort: Number(task.effort || 2),
        deadlineLabel: task.deadline_label || task.deadline || "",
        laneName: task.lane_name || task.lane || "",
        laneIcon: task.lane_icon || "",
        repo: task.repo || "",
        syncedAt: Date.now(),
      });

      let doc = sheetState.docs.find((d) => d && (d.id === detId || (d.cascadeRef && d.cascadeRef.taskId === tid))) || null;
      if (doc) {
        if (nextRef) {
          // Preserve user's sheet content; only refresh live Cascade metadata
          doc.cascadeRef = { ...(normalizeCascadeRef(doc.cascadeRef) || {}), ...nextRef };
        }
      } else {
        const curSpId = getActiveFeedSpaceId();
        doc = createBlankSheet(String(task.title || tid).trim(), "Cascade", curSpId);
        doc.id = detId;
        doc.cascadeRef = nextRef;
        const subParts = [
          nextRef?.laneName ? `${nextRef.laneIcon ? nextRef.laneIcon + " " : ""}${nextRef.laneName}` : "",
          nextRef?.deadlineLabel ? `${T("Frist", "Due")}: ${nextRef.deadlineLabel}` : "",
          nextRef?.repo ? `Repo: ${nextRef.repo}` : "",
        ].filter(Boolean);
        doc.subtitle = subParts.join(" · ");
        if (Array.isArray(task.tags) && task.tags.length) {
          doc.tags = task.tags.slice(0, 4).map((t) => String(t).replace(/^#/, "").trim()).filter(Boolean);
        }
        const blocks = [];
        const notesTxt = String(task.notes || "").trim();
        if (notesTxt) {
          const brief = makeBlockByType("callout");
          brief.html = esc(notesTxt).replace(/\n/g, "<br>");
          blocks.push(brief);
        }
        const h2 = makeBlockByType("heading");
        h2.level = 2;
        h2.html = T("Nächste Schritte &amp; Notizen", "Next steps &amp; notes");
        blocks.push(h2);
        blocks.push(makeBlockByType("list"));
        blocks.push(makeBlockByType("text"));
        doc.blocks = blocks;
        sheetState.docs.unshift(doc);
      }

      sheetState.activeId = doc.id;
      sheetState.viewMode = "write";
      sheetState.relayBarOpen = false;
      sheetState.railCollapsed = true; // Quiet, distraction-free worksheet focus on arrival
      persistSheets();
      renderSheet();
      return doc.id;
    },
    updateCascadeRef(taskId, task, { cascadeUrl = "" } = {}) {
      if (!taskId || !task) return false;
      const tid = String(taskId).trim();
      const detId = makeCascadeSheetId(tid);
      const doc = sheetState.docs.find((d) => d && (d.id === detId || (d.cascadeRef && d.cascadeRef.taskId === tid)));
      if (!doc) return false;
      const prev = normalizeCascadeRef(doc.cascadeRef) || {};
      doc.cascadeRef = normalizeCascadeRef({
        ...prev,
        taskId: tid,
        cascadeUrl: cascadeUrl || prev.cascadeUrl || "",
        status: task.status || prev.status || "queued",
        effectiveState: task.effective_state || task.status || prev.effectiveState || "ready",
        depth: task.depth !== undefined ? Number(task.depth) : prev.depth,
        effort: task.effort !== undefined ? Number(task.effort) : prev.effort,
        deadlineLabel: task.deadline_label !== undefined ? task.deadline_label : prev.deadlineLabel,
        laneName: task.lane_name || prev.laneName || "",
        laneIcon: task.lane_icon || prev.laneIcon || "",
        repo: task.repo !== undefined ? task.repo : prev.repo,
        syncedAt: Date.now(),
      });
      persistSheets();
      if (document.body.dataset.appMode === "sheet" && sheetState.activeId === doc.id) {
        renderSheet();
      }
      return true;
    },
    hasCascadeSheet(taskId) {
      const tid = String(taskId || "").trim();
      if (!tid) return false;
      const detId = makeCascadeSheetId(tid);
      return sheetState.docs.some((d) => d && (d.id === detId || (d.cascadeRef && d.cascadeRef.taskId === tid)));
    },
    citePassage(card, opts) { return citePassageIntoActiveSheet(card, opts); },
    findQuoteLocation,
    openSheetAtBlock,
    listDocsSummary,
    buildSheetBibtex,
    replyToCard(card) { startReplySheetForCard(card); },
    openFromCanvasCard(card) { openCanvasCardInSheet(card); },
    syncActiveLinkedDocToFeed,
    reconcilePendingRelaySheets,
    undo: performSheetUndo,
    redo: performSheetRedo,
    exportDocs() { return sheetState.docs.map((d) => JSON.parse(JSON.stringify(d))); },
    importDocs(arr, { preserveActive = true, allowEmpty = false } = {}) {
      if (!Array.isArray(arr)) return;
      if (!arr.length && !allowEmpty) return;
      const prevActiveId = sheetState.activeId;
      const prevActiveDoc = sheetState.docs.find((d) => d && d.id === prevActiveId) || null;
      const prevActiveUpdatedAt = Number(prevActiveDoc?.updatedAt || 0);
      const nextDocs = arr.length
        ? arr.map((d) => ({
            ...createBlankSheet(),
            ...d,
            kind: "sheet",
            template: normalizeSheetTemplate(d.template),
            cascadeRef: normalizeCascadeRef(d.cascadeRef),
            blocks: Array.isArray(d.blocks) && d.blocks.length ? d.blocks.map(normalizeBlock) : [makeBlockByType("text")],
          }))
        : [createBlankSheet("", "", getActiveFeedSpaceId())];
      sheetState.docs = nextDocs;
      if (preserveActive && prevActiveId && sheetState.docs.some((d) => d.id === prevActiveId)) {
        sheetState.activeId = prevActiveId;
      } else {
        sheetState.activeId = sheetState.docs[0].id;
      }
      persistSheets({ skipVaultPush: true });
      if (document.body.dataset.appMode === "sheet") {
        const ae = document.activeElement;
        const isTypingInSheet = !!(
          ae &&
          ae.closest &&
          ae.closest("#sheet-workspace") &&
          (ae.matches("input, textarea") || ae.isContentEditable)
        );
        const curDoc = sheetState.docs.find((d) => d && d.id === sheetState.activeId) || null;
        const activeDocUnchanged = !!(
          prevActiveId &&
          sheetState.activeId === prevActiveId &&
          curDoc &&
          Number(curDoc.updatedAt || 0) <= prevActiveUpdatedAt
        );
        if (!(isTypingInSheet && activeDocUnchanged)) {
          renderSheet();
        }
      }
    },
    texToMathML,
    sanitizeInlineHtml,
    htmlToMarkdown,
    renderSheetBodyHtml,
    buildSheetMarkdown,
    buildSheetHtml5,
    encodeSheetShareHash,
    decodeSheetShareHash,
    importSharedSheet: importSharedSheetPayload,
    openLiveSheetById,
    pullLiveSheetIfNewer,
    makeTrackBlockFromUrl,
  };
})();
