// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/* Feed — Blatt (Sheet) Workspace (v58): WYSIWYG HTML5-Allowlist + |-Column Row Tiling + Feed<->Blatt Replies + Direct DB Triage */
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

  /* ==================== 3. BLOCK TREE HELPERS & DOCUMENT PERSISTENCE ==================== */
  function makeBlockByType(kind) {
    if (kind === "heading") return { id: uid("blk"), type: "heading", level: 2, html: "" };
    if (kind === "list") return { id: uid("blk"), type: "list", ordered: false, items: [""] };
    if (kind === "callout") return { id: uid("blk"), type: "callout", html: "" };
    if (kind === "math") return { id: uid("blk"), type: "math", tex: "", caption: "" };
    if (kind === "image") return { id: uid("blk"), type: "image", url: "", caption: "" };
    if (kind === "divider") return { id: uid("blk"), type: "divider" };
    if (kind === "row") return { id: uid("row"), type: "row", ratio: 0.5, cols: [makeBlockByType("text"), makeBlockByType("text")] };
    return { id: uid("blk"), type: "text", html: "" };
  }

  function normalizeBlock(raw) {
    if (!raw || typeof raw !== "object") return makeBlockByType("text");
    const id = raw.id || uid("blk");
    if (raw.type === "row") {
      const cols = Array.isArray(raw.cols) && raw.cols.length >= 2
        ? [normalizeBlock(raw.cols[0]), normalizeBlock(raw.cols[1])]
        : [makeBlockByType("text"), makeBlockByType("text")];
      const ratio = Number(raw.ratio);
      return { id, type: "row", ratio: ratio >= 0.3 && ratio <= 0.7 ? ratio : 0.5, cols };
    }
    if (raw.type === "markdown") return { id, type: "text", html: legacyMarkdownToCleanHtml(raw.text || "") };
    if (raw.type === "heading") {
      return {
        id, type: "heading",
        level: Math.max(1, Math.min(3, Number(raw.level || 2))),
        html: sanitizeInlineHtml(raw.html != null ? raw.html : esc(raw.text || "")),
      };
    }
    if (raw.type === "list") {
      const items = Array.isArray(raw.items) && raw.items.length ? raw.items.map(sanitizeInlineHtml) : [""];
      return { id, type: "list", ordered: !!raw.ordered, items };
    }
    if (raw.type === "callout") return { id, type: "callout", html: sanitizeInlineHtml(raw.html || "") };
    if (raw.type === "quote") {
      return {
        id, type: "quote",
        cardId: raw.cardId || "", cid: raw.cid || "", author: raw.author || "",
        cluster: raw.cluster || "", title: raw.title || "", url: raw.url || "",
        excerpt: raw.excerpt || "",
        noteHtml: sanitizeInlineHtml(raw.noteHtml != null ? raw.noteHtml : esc(raw.note || "")),
      };
    }
    if (raw.type === "math") return { id, type: "math", tex: String(raw.tex || ""), caption: String(raw.caption || "") };
    if (raw.type === "image") return { id, type: "image", url: String(raw.url || ""), caption: String(raw.caption || "") };
    if (raw.type === "divider") return { id, type: "divider" };
    return { id, type: "text", html: sanitizeInlineHtml(raw.html != null ? raw.html : esc(raw.text || "")) };
  }

  // Recursive helpers so both top-level blocks and blocks inside 2-column rows work seamlessly!
  function walkLeafBlocks(blocks, fn) {
    for (const b of blocks || []) {
      if (b.type === "row" && Array.isArray(b.cols)) {
        for (let ci = 0; ci < b.cols.length; ci++) fn(b.cols[ci], b, ci);
      } else {
        fn(b, null, -1);
      }
    }
  }

  function findBlockLoc(doc, bid) {
    const arr = doc.blocks || [];
    for (let i = 0; i < arr.length; i++) {
      const b = arr[i];
      if (b.id === bid) return { block: b, parent: null, idx: i };
      if (b.type === "row" && Array.isArray(b.cols)) {
        for (let ci = 0; ci < b.cols.length; ci++) {
          if (b.cols[ci].id === bid) return { block: b.cols[ci], parent: b, colIdx: ci, rowIdx: i };
        }
      }
    }
    return null;
  }

  function isBlockEmpty(b) {
    if (!b) return true;
    if (b.type === "row") return (b.cols || []).every(isBlockEmpty);
    if (b.type === "text" || b.type === "heading" || b.type === "callout") return !htmlToPlainText(b.html);
    if (b.type === "list") return !(b.items || []).some((it) => !!htmlToPlainText(it));
    if (b.type === "math") return !(b.tex || "").trim();
    if (b.type === "image") return !(b.url || "").trim();
    return false;
  }

  function createBlankSheet(title = "") {
    return {
      id: uid("sheet"),
      kind: "sheet",
      title,
      subtitle: "",
      author: T("Du", "You"),
      tags: [],
      template: "editorial",
      replyTo: null, // { baseId, cid, author, title, passage }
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
        return arr.map((d) => ({
          ...createBlankSheet(),
          ...d,
          kind: "sheet",
          tags: Array.isArray(d.tags) ? d.tags : [],
          blocks: Array.isArray(d.blocks) && d.blocks.length ? d.blocks.map(normalizeBlock) : [makeBlockByType("text")],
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
    activeMathBlockId: null,
    taggingCardId: null, // inline quick tag add on DB rail card
    savedRange: null,
    fmtPromptMode: null,
    q: "",
    scope: "all", // "all" | "open" | "saved" | "pinned" | "own"
    spaceId: "all",
    tagFilter: "",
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

  function touchDoc(doc) {
    doc.updatedAt = Date.now();
    persistSheets();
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
      else if (b.type === "quote") { add(b.excerpt); add(htmlToPlainText(b.noteHtml)); }
      else if (b.type === "image" || b.type === "math") add(b.caption);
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
  function queryFeedCards() {
    const br = sheetState.bridge;
    if (!br) return { all: [], filtered: [], topTags: [], counts: { all: 0, open: 0, saved: 0, pinned: 0, own: 0 } };
    const ctx = br.getContext();
    const allCards = (ctx.cards || []).filter((c) => c && !c.isClearing && !c.isToothGap);
    const savedSet = new Set(Object.keys(ctx.savedByBaseId || {}));
    const pinnedSet = new Set();
    for (const arr of Object.values(ctx.pinsBySpace || {})) {
      for (const p of arr || []) if (p && p.baseId) pinnedSet.add(p.baseId);
    }
    const citedAnywhere = allCitedCardIdsAcrossSheets();
    const isOpenReview = (c) => (savedSet.has(c.id) || pinnedSet.has(c.id)) && !citedAnywhere.has(c.id);

    const counts = {
      all: allCards.length,
      open: allCards.filter(isOpenReview).length,
      saved: allCards.filter((c) => savedSet.has(c.id)).length,
      pinned: allCards.filter((c) => pinnedSet.has(c.id)).length,
      own: allCards.filter((c) => !!c.isUserLocal).length,
    };

    const qLower = sheetState.q.trim().toLowerCase();
    const selSpace = sheetState.spaceId !== "all"
      ? (ctx.spaces || []).find((s) => s.id === sheetState.spaceId) || null
      : null;

    const matchesScopeAndSpace = (c) => {
      if (sheetState.scope === "open" && !isOpenReview(c)) return false;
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

    filtered.sort((a, b) => {
      const sa = (savedSet.has(a.id) ? 4 : 0) + (pinnedSet.has(a.id) ? 3 : 0) + (a.isUserLocal ? 2 : 0);
      const sb = (savedSet.has(b.id) ? 4 : 0) + (pinnedSet.has(b.id) ? 3 : 0) + (b.isUserLocal ? 2 : 0);
      if (sb !== sa) return sb - sa;
      return String(a.title || "").localeCompare(String(b.title || ""));
    });

    return { all: allCards, filtered, topTags, counts, savedSet, pinnedSet, spaces: ctx.spaces || [] };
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
    if (b.type === "math" && (b.tex || "").trim()) {
      eqState.n += 1;
      return `<figure class="eq sh-eq-figure"><div class="eq-row sh-eq-preview"><div class="eq-math sh-eq-math">${texToMathML(b.tex.trim(), true)}</div><span class="eq-num sh-eq-num mono">(${eqState.n})</span></div>${b.caption ? `<figcaption class="sh-fig-cap">${esc(b.caption)}</figcaption>` : ""}</figure>`;
    }
    if (b.type === "quote") {
      qState.n += 1;
      const safeUrl = /^https?:\/\//i.test(b.url || "") ? b.url : "";
      const noteClean = sanitizeInlineHtml(b.noteHtml);
      const cardBtn =
        forReader && b.cardId
          ? ` <button type="button" class="sh-mini-btn" data-jump-origin-id="${esc(b.cardId)}" data-jump-origin-url="${esc(safeUrl)}">${T("Karte ↗", "Card ↗")}</button>`
          : "";
      const webLink = safeUrl ? ` · <a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">↗</a>` : "";
      return `<figure class="cite-block sh-quote-box" id="cite-${qState.n}"><blockquote class="sh-quote-text">${esc(b.excerpt || b.title || "")}</blockquote><figcaption class="sh-quote-meta"><span><span class="mono">[${qState.n}]</span> <strong>${esc(b.author || "")}</strong>${b.title ? ` — <em>${esc(b.title)}</em>` : ""}${webLink}</span>${cardBtn}</figcaption>${noteClean ? `<div class="cite-note sh-quote-note">${noteClean}</div>` : ""}</figure>`;
    }
    if (b.type === "image" && (b.url || "").trim()) {
      return `<figure class="img-block sh-img-figure"><img src="${esc(b.url)}" alt="${esc(b.caption || "")}" />${b.caption ? `<figcaption class="sh-fig-cap">${esc(b.caption)}</figcaption>` : ""}</figure>`;
    }
    if (b.type === "divider") return `<hr class="sh-blk-hr" />`;
    return "";
  }

  function renderSheetBodyHtml(doc, forReader = false) {
    const eqState = { n: 0 };
    const qState = { n: 0 };
    const parts = [];
    if (doc.subtitle && forReader) {
      parts.push(`<p class="sh-rd-sub">${esc(doc.subtitle)}</p>`);
    }
    for (const b of doc.blocks || []) {
      if (b.type === "row" && Array.isArray(b.cols)) {
        const ratio = Number(b.ratio || 0.5);
        const c0 = renderLeafExportHtml(b.cols[0], eqState, qState, forReader);
        const c1 = renderLeafExportHtml(b.cols[1], eqState, qState, forReader);
        if (c0 || c1) {
          parts.push(
            `<div class="sh-row-view" style="grid-template-columns:minmax(0,${ratio}fr) minmax(0,${1 - ratio}fr);"><div class="sh-col-view">${c0}</div><div class="sh-col-view">${c1}</div></div>`
          );
        }
      } else {
        const html = renderLeafExportHtml(b, eqState, qState, forReader);
        if (html) parts.push(html);
      }
    }
    return parts.join("\n");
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
        const noteMd = htmlToMarkdown(b.noteHtml);
        if (noteMd) lines.push("", noteMd);
        lines.push("");
        refs.push({ num: quoteNum, ...b });
      } else if (b.type === "image") {
        if ((b.url || "").trim()) lines.push(`![${(b.caption || "").trim()}](${b.url.trim()})`, "");
      } else if (b.type === "divider") {
        lines.push("---", "");
      }
    });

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

    const bodyHtml = renderSheetBodyHtml(doc, false);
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
  main { max-width: 760px; margin: 0 auto; padding: 56px 24px 88px; background: var(--surface); }
  header { border-bottom: 1px solid var(--border); padding-bottom: 22px; margin-bottom: 32px; }
  h1 { margin: 0 0 8px; font-size: 32px; line-height: 1.15; letter-spacing: -0.025em; }
  .sub { margin: 0 0 12px; color: var(--muted); font-size: 16px; }
  .meta { font: 400 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--muted); display: flex; flex-wrap: wrap; gap: 10px; }
  h2 { font-size: 22px; margin: 32px 0 10px; letter-spacing: -0.018em; }
  h3 { font-size: 18px; margin: 24px 0 8px; }
  h4 { font-size: 15.5px; margin: 20px 0 6px; }
  p { margin: 0 0 16px; }
  ul, ol { margin: 0 0 16px; padding-left: 24px; }
  li { margin-bottom: 5px; }
  a { color: inherit; text-underline-offset: 3px; }
  hr { border: 0; border-top: 1px solid var(--border); margin: 28px 0; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; padding: 1px 4px; border: 1px solid var(--border); }
  .sh-row-view { display: grid; gap: 20px; align-items: start; margin: 20px 0; }
  .sh-col-view > :first-child { margin-top: 0; }
  .sh-col-view > :last-child { margin-bottom: 0; }
  .callout { margin: 20px 0; padding: 14px 16px; border: 1px solid var(--border); border-left: 2px solid var(--text); }
  .cite-block { margin: 20px 0; padding: 14px 16px; border: 1px solid var(--border); border-left: 2px solid var(--text); }
  .cite-block blockquote { margin: 0; font-style: italic; }
  .cite-block figcaption { margin-top: 8px; font-size: 12.5px; color: var(--muted); }
  .cite-note { margin: 10px 0 0; padding-top: 8px; border-top: 1px solid var(--border); font-size: 14.5px; }
  .eq { margin: 20px 0; padding: 10px 0; }
  .eq-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .eq-math { flex: 1; text-align: center; font-size: 1.15em; overflow-x: auto; padding: 6px 0; }
  .eq-num { font: 400 12px/1 ui-monospace, monospace; color: var(--muted); }
  .eq figcaption, .img-block figcaption { margin-top: 6px; text-align: center; font-size: 12.5px; color: var(--muted); }
  .img-block { margin: 20px 0; }
  .img-block img { max-width: 100%; height: auto; display: block; border: 1px solid var(--border); }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .bib { margin-top: 44px; padding-top: 20px; border-top: 1px solid var(--border); font-size: 13.5px; }
  .bib ol { list-style: none; padding: 0; margin: 10px 0 0; display: flex; flex-direction: column; gap: 8px; }
  @media (max-width: 640px) { .sh-row-view { grid-template-columns: 1fr !important; } }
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
    if (loc && !loc.parent) doc.blocks.splice(loc.idx + 1, 0, newBlock);
    else if (loc && loc.parent) doc.blocks.splice(loc.rowIdx + 1, 0, newBlock);
    else doc.blocks.push(newBlock);
    sheetState.activeBlockId = newBlock.id;
    touchDoc(doc);
  }

  function splitBlockIntoRow(doc, bid) {
    const idx = (doc.blocks || []).findIndex((b) => b.id === bid);
    if (idx < 0) return null;
    const orig = doc.blocks[idx];
    if (orig.type === "row" || orig.type === "divider") return null;
    const right = makeBlockByType("text");
    const row = { id: uid("row"), type: "row", ratio: 0.5, cols: [orig, right] };
    doc.blocks[idx] = row;
    sheetState.activeBlockId = right.id;
    touchDoc(doc);
    return right.id;
  }

  function unsplitRow(doc, rowId) {
    const idx = (doc.blocks || []).findIndex((b) => b.id === rowId);
    if (idx < 0) return;
    const row = doc.blocks[idx];
    if (row.type !== "row" || !Array.isArray(row.cols)) return;
    const kept = row.cols.filter((c) => !isBlockEmpty(c));
    const replacement = kept.length ? kept : [row.cols[0] || makeBlockByType("text")];
    doc.blocks.splice(idx, 1, ...replacement);
    sheetState.activeBlockId = replacement[0].id;
    touchDoc(doc);
  }

  function convertBlockKind(doc, blockId, targetKind) {
    const loc = findBlockLoc(doc, blockId);
    if (!loc) return;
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
    if (loc.parent) loc.parent.cols[loc.colIdx] = nextBlk;
    else doc.blocks[loc.idx] = nextBlk;
    touchDoc(doc);
  }

  function makeQuoteBlockFromCard(card) {
    const firstText =
      (card.body || "").trim() ||
      (Array.isArray(card.blocks) && card.blocks.find((b) => b.type === "text" || b.type === "quote")?.text) ||
      card.title ||
      "";
    const safeUrl = card.archiveUrl || card.externalUrl || card.url || "";
    return {
      id: uid("blk"),
      type: "quote",
      cardId: card.id,
      cid: card.cid || "",
      author: card.author || card.cluster || T("Quelle", "Source"),
      cluster: card.cluster || "",
      title: card.title || "",
      url: safeUrl,
      excerpt: String(firstText).slice(0, 420),
      noteHtml: "",
    };
  }

  function citeCardIntoActiveSheet(card) {
    if (!card) return;
    const doc = activeDoc();
    const blk = makeQuoteBlockFromCard(card);
    // If cursor is currently inside an EMPTY column of a 2-column row, drop the cited card straight into that column!
    const activeLoc = sheetState.activeBlockId ? findBlockLoc(doc, sheetState.activeBlockId) : null;
    if (activeLoc && activeLoc.parent && isBlockEmpty(activeLoc.block)) {
      activeLoc.parent.cols[activeLoc.colIdx] = blk;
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
        T(`Quelle [${hit ? hit.num : cites.length}] ins Blatt übernommen`, `Cited [${hit ? hit.num : cites.length}] into sheet`)
      );
    }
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
        { id: uid("row"), type: "row", ratio: 0.45, cols: [quoteBlk, replyText] },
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
    // 1. If an existing Sheet is linked to this card, open it right back!
    const existing = sheetState.docs.find(
      (d) => (card.sheetDocId && d.id === card.sheetDocId) || d.publishedCardId === card.id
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
      if (p.kind === "image" && (p.imageUrl || p.blobUrl)) return { id: uid("blk"), type: "image", url: p.imageUrl || p.blobUrl, caption: p.caption || p.text || "" };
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
      const root = card.layout.root;
      if (root.type === "split" && root.dir === "h" && root.a?.type === "leaf" && root.b?.type === "leaf") {
        blocks.push({ id: uid("row"), type: "row", ratio: root.ratio || 0.5, cols: [paneToBlock(root.a), paneToBlock(root.b)] });
      } else {
        const collect = (n) => (n?.type === "leaf" ? [n] : n ? [...collect(n.a), ...collect(n.b)] : []);
        for (const lf of collect(root)) blocks.push(paneToBlock(lf));
      }
    } else if (Array.isArray(card.blocks) && card.blocks.length) {
      for (const b of card.blocks) {
        if (b.type === "image" && b.imageUrl) blocks.push({ id: uid("blk"), type: "image", url: b.imageUrl, caption: b.caption || "" });
        else if (b.type === "quote") blocks.push({ id: uid("blk"), type: "quote", author: b.cite || "", title: "", excerpt: b.text || "", noteHtml: "" });
        else if (b.text) blocks.push({ id: uid("blk"), type: "text", html: legacyMarkdownToCleanHtml(b.text) });
      }
    } else if (card.body) {
      blocks.push({ id: uid("blk"), type: "text", html: legacyMarkdownToCleanHtml(card.body) });
    }
    if (!blocks.length) blocks.push(makeBlockByType("text"));

    const nd = {
      ...createBlankSheet(card.title || ""),
      tags: [...(card.tags || [])],
      publishedCardId: card.id,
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
        ["open", T("Offen", "Open"), queryRes.counts.open],
        ["saved", T("Gemerkt", "Saved"), queryRes.counts.saved],
        ["pinned", T("Pin", "Pinned"), queryRes.counts.pinned],
        ["own", T("Notizen", "Notes"), queryRes.counts.own],
      ]
        .map(
          ([k, lbl, n]) =>
            `<button type="button" class="sh-scope-btn ${sheetState.scope === k ? "active" : ""}" data-sh-scope="${k}" title="${k === "open" ? T("Gemerkt oder gepinnt, aber noch in keinem Blatt verwendet", "Saved or pinned, not yet used in any sheet") : esc(lbl)}">${esc(lbl)} <span class="mono">${n}</span></button>`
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
              const isTagging = sheetState.taggingCardId === c.id;
              return `
              <div class="sh-db-card ${citeNum ? "is-cited" : ""}" data-sh-db-card="${esc(c.id)}">
                <div class="sh-db-card-meta">
                  <span class="sh-db-card-src">${esc(c.author || c.cluster || "")}</span>
                  <span class="sh-db-card-badges mono">
                    ${citeNum ? `<span class="is-in-sheet">[${citeNum}]</span>` : ""}
                    <button type="button" class="sh-triage-btn ${isPinned ? "is-on" : ""}" data-sh-toggle-pin="${esc(c.id)}" title="${isPinned ? T("Abpinnen", "Unpin") : T("Anpinnen", "Pin")}">Pin</button>
                    <button type="button" class="sh-triage-btn ${isSaved ? "is-on" : ""}" data-sh-toggle-save="${esc(c.id)}" title="${isSaved ? T("Aus Gemerkt entfernen", "Remove from Saved") : T("Merken", "Save")}">✓</button>
                  </span>
                </div>
                <div class="sh-db-card-title">${esc(c.title || T("Ohne Titel", "Untitled"))}</div>
                ${snippet ? `<div class="sh-db-card-snip">${esc(snippet)}</div>` : ""}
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
                    <button type="button" class="sh-mini-btn is-primary" data-sh-cite-card="${esc(c.id)}" title="${T("Als Quellen-Zitat ins Blatt (oder aktive Spalte) einfügen", "Insert as citation into sheet (or active column)")}">${T("+ Zitat", "+ Cite")}</button>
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
          <div class="sh-scope-row is-five">${scopeBtns}</div>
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
              <div class="sh-doc-row-title">${d.replyTo ? "↳ " : ""}${esc((d.title || "").trim() || (d.replyTo ? `${T("Antwort auf", "Reply to")} ${d.replyTo.author}` : T("Unbenanntes Blatt", "Untitled sheet")))}</div>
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
      return `
        <figure class="sh-quote-box" data-sh-cite-anchor="${qNum}">
          ${
            isPreview
              ? `<blockquote class="sh-quote-text">${esc(b.excerpt || b.title || "")}</blockquote>`
              : `<textarea class="sh-quote-ta" data-sh-field="excerpt" data-sh-bid="${esc(b.id)}" rows="2" placeholder="${T("Zitierte Stelle kürzen oder anpassen…", "Trim or edit quoted passage…")}">${esc(b.excerpt || "")}</textarea>`
          }
          <figcaption class="sh-quote-meta">
            <span><span class="mono">[${qNum}]</span> <strong>${esc(b.author || "")}</strong>${b.title ? ` — ${esc(b.title)}` : ""}</span>
            <span class="sh-quote-links">
              ${b.cardId ? `<button type="button" class="sh-mini-btn" data-sh-open-card="${esc(b.cardId)}" title="${T("Im Feed öffnen", "Open in Feed")}">${T("Karte ↗", "Card ↗")}</button>` : ""}
              ${safeUrl ? `<a class="sh-mini-btn" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">Web ↗</a>` : ""}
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
          ? `<figure class="sh-img-figure"><img src="${esc(b.url)}" alt="${esc(b.caption || "")}" />${b.caption ? `<figcaption class="sh-fig-cap">${esc(b.caption)}</figcaption>` : ""}</figure>`
          : "";
      }
      return `
        <div class="sh-img-editor">
          ${b.url ? `<img class="sh-img-preview" src="${esc(b.url)}" alt="${esc(b.caption || "")}" />` : ""}
          <input type="url" class="sh-cap-inp mono" data-sh-field="url" data-sh-bid="${esc(b.id)}" value="${esc(b.url || "")}" placeholder="${T("Bild-URL einfügen oder Bilddatei hierher ziehen…", "Paste image URL or drop image file here…")}" />
          <input type="text" class="sh-cap-inp" data-sh-field="caption" data-sh-bid="${esc(b.id)}" value="${esc(b.caption || "")}" placeholder="${T("Bildunterschrift / Quelle…", "Caption / credit…")}" />
        </div>`;
    }
    if (b.type === "divider") return `<hr class="sh-blk-hr" />`;
    return "";
  }

  function renderBlockHtml(b, idx, total, doc, cites, eqCounter) {
    const isPreview = sheetState.viewMode === "preview";

    // 2-Column Tiled Row Block (| split!)
    if (b.type === "row" && Array.isArray(b.cols)) {
      const ratio = Number(b.ratio || 0.5);
      const rowCtrl = !isPreview
        ? `<div class="sh-blk-ctrl">
             <div class="sh-blk-styles">
               <span class="sh-blk-kind mono" style="padding:0 4px;">|</span>
               <button type="button" class="sh-blk-btn ${Math.abs(ratio - 0.5) < 0.04 ? "active" : ""}" data-sh-row-ratio="${esc(b.id)}::0.5" title="1:1">1:1</button>
               <button type="button" class="sh-blk-btn ${Math.abs(ratio - 0.4) < 0.04 ? "active" : ""}" data-sh-row-ratio="${esc(b.id)}::0.4" title="2:3">2:3</button>
               <button type="button" class="sh-blk-btn ${Math.abs(ratio - 0.6) < 0.04 ? "active" : ""}" data-sh-row-ratio="${esc(b.id)}::0.6" title="3:2">3:2</button>
               <button type="button" class="sh-blk-btn" data-sh-row-swap="${esc(b.id)}" title="${T("Spalten tauschen", "Swap columns")}">⇄</button>
               <button type="button" class="sh-blk-btn" data-sh-row-unsplit="${esc(b.id)}" title="${T("Wieder einspaltig stapeln", "Unsplit back to stacked blocks")}">${T("Einzeln", "Stack")}</button>
             </div>
             <div class="sh-blk-btns">
               <button type="button" class="sh-blk-btn" data-sh-move="-1" data-sh-bid="${esc(b.id)}" ${idx === 0 ? "disabled" : ""} title="${T("Nach oben", "Move up")}">↑</button>
               <button type="button" class="sh-blk-btn" data-sh-move="1" data-sh-bid="${esc(b.id)}" ${idx === total - 1 ? "disabled" : ""} title="${T("Nach unten", "Move down")}">↓</button>
               <button type="button" class="sh-blk-btn" data-sh-add-after="text" data-sh-bid="${esc(b.id)}" title="${T("Absatz darunter einfügen", "Insert paragraph below")}">+</button>
               <button type="button" class="sh-blk-btn is-del" data-sh-del-blk="${esc(b.id)}" title="${T("Zeile entfernen", "Delete row")}">×</button>
             </div>
           </div>`
        : "";

      const colsHtml = b.cols
        .map((colBlk, ci) => {
          const curK = colBlk.type === "heading" ? `h${colBlk.level || 2}` : colBlk.type === "list" ? (colBlk.ordered ? "ol" : "ul") : colBlk.type;
          const colMiniBar = !isPreview
            ? `<div class="sh-col-mini">
                 <button type="button" class="sh-blk-btn ${curK === "text" ? "active" : ""}" data-sh-convert="text" data-sh-bid="${esc(colBlk.id)}" title="${T("Text", "Text")}">¶</button>
                 <button type="button" class="sh-blk-btn ${curK === "h2" ? "active" : ""}" data-sh-convert="h2" data-sh-bid="${esc(colBlk.id)}">H</button>
                 <button type="button" class="sh-blk-btn ${curK === "ul" ? "active" : ""}" data-sh-convert="ul" data-sh-bid="${esc(colBlk.id)}">•</button>
                 <button type="button" class="sh-blk-btn ${curK === "callout" ? "active" : ""}" data-sh-convert="callout" data-sh-bid="${esc(colBlk.id)}">▭</button>
                 <button type="button" class="sh-blk-btn ${curK === "math" ? "active" : ""}" data-sh-convert="math" data-sh-bid="${esc(colBlk.id)}">∑</button>
                 <button type="button" class="sh-blk-btn ${curK === "image" ? "active" : ""}" data-sh-convert="image" data-sh-bid="${esc(colBlk.id)}">▣</button>
               </div>`
            : "";
          return `
            <div class="sh-col" data-sh-block="${esc(colBlk.id)}" data-sh-col-parent="${esc(b.id)}" data-sh-col-idx="${ci}">
              ${colMiniBar}
              ${renderLeafInnerHtml(colBlk, cites, eqCounter, isPreview)}
            </div>`;
        })
        .join("");

      return `
        <div class="sh-blk kind-row" data-sh-block="${esc(b.id)}">
          ${rowCtrl}
          <div class="sh-row-grid" style="grid-template-columns:minmax(0,${ratio}fr) minmax(0,${1 - ratio}fr);">${colsHtml}</div>
        </div>`;
    }

    const isTextLike = ["text", "heading", "list", "callout"].includes(b.type);
    const curKindKey =
      b.type === "heading" ? `h${b.level || 2}` : b.type === "list" ? (b.ordered ? "ol" : "ul") : b.type;

    const styleBar = isTextLike
      ? `<div class="sh-blk-styles">
           <button type="button" class="sh-blk-btn ${curKindKey === "text" ? "active" : ""}" data-sh-convert="text" data-sh-bid="${esc(b.id)}" title="${T("Fließtext", "Paragraph")}">¶</button>
           <button type="button" class="sh-blk-btn ${curKindKey === "h1" ? "active" : ""}" data-sh-convert="h1" data-sh-bid="${esc(b.id)}">H1</button>
           <button type="button" class="sh-blk-btn ${curKindKey === "h2" ? "active" : ""}" data-sh-convert="h2" data-sh-bid="${esc(b.id)}">H2</button>
           <button type="button" class="sh-blk-btn ${curKindKey === "h3" ? "active" : ""}" data-sh-convert="h3" data-sh-bid="${esc(b.id)}">H3</button>
           <button type="button" class="sh-blk-btn ${curKindKey === "ul" ? "active" : ""}" data-sh-convert="ul" data-sh-bid="${esc(b.id)}" title="${T("Aufzählung", "Bullet list")}">•</button>
           <button type="button" class="sh-blk-btn ${curKindKey === "ol" ? "active" : ""}" data-sh-convert="ol" data-sh-bid="${esc(b.id)}" title="${T("Nummerierte Liste", "Numbered list")}">1.</button>
           <button type="button" class="sh-blk-btn ${curKindKey === "callout" ? "active" : ""}" data-sh-convert="callout" data-sh-bid="${esc(b.id)}" title="${T("Hervorgehobener Kasten", "Callout box")}">▭</button>
         </div>`
      : `<span class="sh-blk-kind mono">${b.type === "math" ? "∑" : b.type === "quote" ? "“" : b.type === "image" ? "▣" : "—"}</span>`;

    const controlsHtml = !isPreview
      ? `<div class="sh-blk-ctrl">
           ${styleBar}
           <div class="sh-blk-btns">
             ${b.type !== "divider" ? `<button type="button" class="sh-blk-btn" data-sh-split-row="${esc(b.id)}" title="${T("In 2 Spalten teilen (links | rechts)", "Split into 2 columns (left | right)")}">|</button>` : ""}
             <button type="button" class="sh-blk-btn" data-sh-move="-1" data-sh-bid="${esc(b.id)}" ${idx === 0 ? "disabled" : ""} title="${T("Nach oben", "Move up")}">↑</button>
             <button type="button" class="sh-blk-btn" data-sh-move="1" data-sh-bid="${esc(b.id)}" ${idx === total - 1 ? "disabled" : ""} title="${T("Nach unten", "Move down")}">↓</button>
             <button type="button" class="sh-blk-btn" data-sh-add-after="text" data-sh-bid="${esc(b.id)}" title="${T("Absatz darunter einfügen", "Insert paragraph below")}">+</button>
             <button type="button" class="sh-blk-btn is-del" data-sh-del-blk="${esc(b.id)}" title="${T("Block entfernen", "Delete block")}">×</button>
           </div>
         </div>`
      : "";

    return `
      <div class="sh-blk kind-${esc(b.type)}" data-sh-block="${esc(b.id)}">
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
           <button type="button" class="sh-add-btn" data-sh-add-end="text">${T("+ Absatz", "+ Paragraph")}</button>
           <button type="button" class="sh-add-btn" data-sh-add-end="heading">${T("+ Kapitel", "+ Heading")}</button>
           <button type="button" class="sh-add-btn" data-sh-add-end="list">${T("+ Liste", "+ List")}</button>
           <button type="button" class="sh-add-btn" data-sh-add-end="callout">${T("+ Kasten", "+ Callout")}</button>
           <button type="button" class="sh-add-btn" data-sh-add-end="row">${T("+ 2 Spalten |", "+ 2 Columns |")}</button>
           <button type="button" class="sh-add-btn" data-sh-add-end="math">${T("+ Formel", "+ Math")}</button>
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
            <button type="button" class="sh-tb-btn is-primary" id="btn-sh-to-feed" title="${doc.replyTo ? T("Als belegte Antwort-Karte direkt an den Ausgangs-Post im Feed hängen", "Publish as illustrated reply card anchored to original post") : T("Fertiges Blatt inkl. 1:1 Layout & Quellen auf den Feed-Tisch legen", "Publish sheet with 1:1 layout & sources onto Feed desk")}">${doc.replyTo ? T("→ Antwort in Feed", "→ Post Reply") : T("→ Auf Feed", "→ To Feed")}</button>
            <button type="button" class="sh-tb-btn" id="btn-sh-export-html" title="${T("Eigenständige 1-Datei-HTML5-Webseite laden", "Download standalone 1-file HTML5 page")}">HTML5 ↓</button>
            <button type="button" class="sh-tb-btn" id="btn-sh-export-md" title="${T("Als Markdown (.md) kopieren", "Copy as Markdown (.md)")}">MD</button>
          </div>
        </div>
        <div class="sh-scroll">
          <article class="sh-page ${isPreview ? "is-preview" : ""}">
            ${replyBannerHtml}
            <header class="sh-page-head">
              ${
                isPreview
                  ? `<h1 class="sh-doc-title-view">${esc((doc.title || "").trim() || (doc.replyTo ? `${T("Antwort auf", "Reply to")} ${doc.replyTo.author}` : T("Ohne Titel", "Untitled")))}</h1>
                     ${doc.subtitle ? `<p class="sh-doc-sub-view">${esc(doc.subtitle)}</p>` : ""}`
                  : `<input type="text" id="sh-doc-title" class="sh-doc-title-inp" value="${esc(doc.title || "")}" placeholder="${doc.replyTo ? T(`Titel deiner Antwort auf ${doc.replyTo.author}…`, `Title of your reply to ${doc.replyTo.author}…`) : T("Titel des Blatts…", "Sheet title…")}" />
                     <input type="text" id="sh-doc-subtitle" class="sh-doc-sub-inp" value="${esc(doc.subtitle || "")}" placeholder="${T("Untertitel oder Leitgedanke (optional)…", "Subtitle or lead line (optional)…")}" />`
              }
              ${tagsHtml}
            </header>
            <div class="sh-blocks">${blocksHtml}</div>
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
      const colEl = e.target.closest("[data-sh-col-parent][data-sh-block]");
      if (colEl) {
        sheetState.activeBlockId = colEl.dataset.shBlock;
        return;
      }
      const blkEl = e.target.closest("[data-sh-block]");
      if (blkEl) sheetState.activeBlockId = blkEl.dataset.shBlock;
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

      const field = e.target.dataset?.shField;
      const bid = e.target.dataset?.shBid;
      if (field && bid) {
        const loc = findBlockLoc(doc, bid);
        if (!loc) return;
        const blk = loc.block;
        blk[field] = e.target.value;
        touchDoc(doc);
        if (e.target.tagName === "TEXTAREA") autoSizeTextarea(e.target);
        if (blk.type === "math" && field === "tex") {
          const live = document.getElementById(`sh-math-live-${bid}`);
          if (live) {
            live.innerHTML = (blk.tex || "").trim()
              ? `<div class="sh-eq-preview"><div class="sh-eq-math">${texToMathML(blk.tex.trim(), true)}</div></div>`
              : `<div class="sh-blk-placeholder mono">${T("Formel eingeben…", "Enter formula…")}</div>`;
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
      if (e.key === "Escape" && sheetState.activeMathBlockId) {
        e.preventDefault();
        e.stopPropagation();
        sheetState.activeMathBlockId = null;
        renderSheet();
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

      const scopeBtn = e.target.closest("[data-sh-scope]");
      if (scopeBtn) { sheetState.scope = scopeBtn.dataset.shScope; sheetState.tagFilter = ""; renderSheet(); return; }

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
        if (card) citeCardIntoActiveSheet(card);
        return;
      }

      const openCardBtn = e.target.closest("[data-sh-open-card]");
      if (openCardBtn) { sheetState.bridge?.openCardInFeed?.(openCardBtn.dataset.shOpenCard); return; }

      if (e.target.closest("#btn-sh-clear-reply")) {
        doc.replyTo = null;
        touchDoc(doc);
        renderSheet();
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
        sheetState.activeMathBlockId = null;
        sheetState.mobileRailOpen = false;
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

      // |-Column Row Tiling controls!
      const splitBtn = e.target.closest("[data-sh-split-row]");
      if (splitBtn) {
        const rightId = splitBlockIntoRow(doc, splitBtn.dataset.shSplitRow);
        renderSheet();
        if (rightId) focusBlockEditable(rightId, false);
        return;
      }
      const ratioBtn = e.target.closest("[data-sh-row-ratio]");
      if (ratioBtn) {
        const [rid, rStr] = ratioBtn.dataset.shRowRatio.split("::");
        const row = doc.blocks.find((b) => b.id === rid);
        if (row && row.type === "row") { row.ratio = Number(rStr) || 0.5; touchDoc(doc); renderSheet(); }
        return;
      }
      const swapBtn = e.target.closest("[data-sh-row-swap]");
      if (swapBtn) {
        const row = doc.blocks.find((b) => b.id === swapBtn.dataset.shRowSwap);
        if (row && row.type === "row" && Array.isArray(row.cols)) { row.cols.reverse(); touchDoc(doc); renderSheet(); }
        return;
      }
      const unsplitBtn = e.target.closest("[data-sh-row-unsplit]");
      if (unsplitBtn) { unsplitRow(doc, unsplitBtn.dataset.shRowUnsplit); renderSheet(); return; }

      const convBtn = e.target.closest("[data-sh-convert]");
      if (convBtn) {
        convertBlockKind(doc, convBtn.dataset.shBid, convBtn.dataset.shConvert);
        renderSheet();
        focusBlockEditable(convBtn.dataset.shBid, true);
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
        if (!doc.blocks.length) doc.blocks.push(makeBlockByType("text"));
        if (sheetState.activeMathBlockId === bid) sheetState.activeMathBlockId = null;
        touchDoc(doc);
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

      if (e.target.closest("#btn-sh-to-feed")) { publishSheetToFeed(doc); return; }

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

      if (sheetState.activeMathBlockId && !e.target.closest(`[data-sh-block="${CSS.escape(sheetState.activeMathBlockId)}"]`)) {
        sheetState.activeMathBlockId = null;
        renderSheet();
      }
    });

    host.addEventListener("dragover", (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) e.preventDefault();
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
        const activeLoc = sheetState.activeBlockId ? findBlockLoc(doc, sheetState.activeBlockId) : null;
        if (activeLoc && activeLoc.parent && isBlockEmpty(activeLoc.block)) {
          activeLoc.parent.cols[activeLoc.colIdx] = nb;
          sheetState.activeBlockId = nb.id;
          touchDoc(doc);
        } else {
          insertBlockAfter(doc, sheetState.activeBlockId, nb);
        }
        renderSheet();
      };
      reader.readAsDataURL(imgFile);
    });
  }

  function publishSheetToFeed(doc) {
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
        cardBlocks.push({
          type: "quote", text: b.excerpt || b.title || "",
          cite: `${b.author || ""}${b.title ? ` · ${b.title}` : ""}`,
        });
        const noteMd = htmlToMarkdown(b.noteHtml);
        if (noteMd) cardBlocks.push({ type: "text", text: noteMd });
      } else if (b.type === "image" && (b.url || "").trim()) {
        cardBlocks.push({ type: "image", imageUrl: b.url.trim(), caption: b.caption || "" });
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
    const cardId = sheetState.bridge.publishSheetCard({
      existingCardId: doc.publishedCardId || null,
      sheetDocId: doc.id,
      title,
      body: firstTxt,
      tags: [...(doc.tags || [])],
      blocks: cardBlocks,
      provenance,
      sheetBodyHtml,
      replyTo: doc.replyTo
        ? {
            baseId: doc.replyTo.baseId,
            author: doc.replyTo.author,
            passage: doc.replyTo.passage || doc.replyTo.title || "",
            blockIndex: 0,
          }
        : null,
    });
    if (cardId) {
      doc.publishedCardId = cardId;
      touchDoc(doc);
    }
  }

  /* ==================== 10. PUBLIC API ==================== */
  window.FEED_SHEET = {
    init(bridge) { sheetState.bridge = bridge; bindEvents(); },
    render() { bindEvents(); renderSheet(); },
    openDoc(docId) {
      if (docId && sheetState.docs.some((d) => d.id === docId)) {
        sheetState.activeId = docId;
        persistSheets();
      }
      sheetState.viewMode = "write";
      renderSheet();
    },
    citeCard(card) { citeCardIntoActiveSheet(card); },
    replyToCard(card) { startReplySheetForCard(card); },
    openFromCanvasCard(card) { openCanvasCardInSheet(card); },
    exportDocs() { return sheetState.docs.map((d) => JSON.parse(JSON.stringify(d))); },
    importDocs(arr) {
      if (!Array.isArray(arr) || !arr.length) return;
      sheetState.docs = arr.map((d) => ({
        ...createBlankSheet(),
        ...d,
        kind: "sheet",
        blocks: Array.isArray(d.blocks) && d.blocks.length ? d.blocks.map(normalizeBlock) : [makeBlockByType("text")],
      }));
      sheetState.activeId = sheetState.docs[0].id;
      persistSheets();
      if (document.body.dataset.appMode === "sheet") renderSheet();
    },
    texToMathML,
    sanitizeInlineHtml,
    htmlToMarkdown,
    renderSheetBodyHtml,
    buildSheetMarkdown,
    buildSheetHtml5,
  };
})();
