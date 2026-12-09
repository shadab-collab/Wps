/* ======================================================
   SHARED MATH HELPERS — math-shared.js
   Loaded in the browser (before editor-core.js) AND required by the
   Node backend, so a formula is prepared, split and rendered in exactly
   the same way on screen and in the exported PDF / image.
   ====================================================== */
(function (root, factory) {
    if (typeof module === "object" && module.exports) module.exports = factory();
    else root.WPSMath = factory();
})(typeof self !== "undefined" ? self : this, function () {
    "use strict";

    // AI chat exports write "\mum" for micrometre; not a real command.
    var MACROS = { "\\mum": "\\mu m" };

    // Wraps every bare (not already inside \text{...}) run of Devanagari
    // with \text{...}. KaTeX's math fonts have no Devanagari glyphs.
    function wrapBareDevanagari(str) {
        var kept = [];
        var out = str.replace(/\\text\{[^}]*\}/g, function (m) {
            kept.push(m);
            return "\u0003" + (kept.length - 1) + "\u0004";
        });
        out = out.replace(/[\u0900-\u097F]+(?:[ \u0900-\u097F]*[\u0900-\u097F])?/g, function (m) {
            return "\\text{" + m + "}";
        });
        return out.replace(/\u0003(\d+)\u0004/g, function (m, idx) { return kept[Number(idx)]; });
    }

    // What actually gets handed to KaTeX for a given stored source.
    function prepareLatex(source) {
        // \frac renders small in KaTeX's text style; \dfrac gives the larger
        // "display style" used in textbooks.
        var s = source.replace(/\\frac(?![a-zA-Z])/g, "\\dfrac");
        if (/[\u0900-\u097F]/.test(s)) s = wrapBareDevanagari(s);
        return s;
    }

    // KaTeX never breaks a formula by itself. A long one (e.g. a set of
    // many tuples) is cut at its top-level commas so the pieces can wrap.
    function splitLatexAtCommas(latex) {
        if (/\\left|\\right|\\begin|\\end|\\\\/.test(latex)) return null; // pairs that must stay in one piece
        var chunks = [];
        var start = 0, brace = 0, paren = 0;
        for (var i = 0; i < latex.length; i++) {
            var c = latex[i];
            if (c === "\\") { i++; continue; }              // skip escaped char (\{ \} \, ...)
            if (c === "{") brace++;
            else if (c === "}") brace = Math.max(0, brace - 1);
            else if (c === "(" || c === "[") paren++;
            else if (c === ")" || c === "]") paren = Math.max(0, paren - 1);
            else if (c === "," && brace === 0 && paren === 0) {
                chunks.push(latex.slice(start, i + 1));
                start = i + 1;
            }
        }
        chunks.push(latex.slice(start));
        var cleaned = chunks.map(function (c) { return c.trim(); }).filter(Boolean);
        return cleaned.length > 1 ? cleaned : null;
    }

    // Indices of the characters in `latex` for which test(char, index, latex)
    // is true, counting only those OUTSIDE any {...}, (...) or [...] group
    // (so \frac{a=b}{c}, \text{...}, \left( ... \right) are never cut).
    function topLevelIndices(latex, test) {
        var idx = [], brace = 0, paren = 0;
        for (var i = 0; i < latex.length; i++) {
            var c = latex[i];
            if (c === "\\") { i++; continue; }
            if (c === "{") brace++;
            else if (c === "}") brace = Math.max(0, brace - 1);
            else if (c === "(" || c === "[") paren++;
            else if (c === ")" || c === "]") paren = Math.max(0, paren - 1);
            else if (brace === 0 && paren === 0 && test(c, i, latex)) idx.push(i);
        }
        return idx;
    }

    function isRelationEquals(c, i, s) {
        if (c !== "=") return false;
        var prev = s[i - 1], next = s[i + 1];
        return !(prev && "<>!:=".indexOf(prev) !== -1) && next !== "=";
    }

    var OPERATOR_COMMAND_END = /\\(?:times|cdot|pm|mp|div|le|ge|leq|geq|neq|to|rightarrow|Rightarrow|approx|sim|cup|cap|left|ldots|cdots)\s*$/;
    function isBinaryPlusMinus(c, i, s) {
        if (c !== "+" && c !== "-") return false;
        var before = s.slice(0, i).replace(/\s+$/, "");
        if (!before) return false;
        var p = before[before.length - 1];
        if (!/[A-Za-z0-9})\]'!.]/.test(p)) return false;   // after an operand only
        return !OPERATOR_COMMAND_END.test(before);
    }

    // A long equation chain, written the way it is set out in a proof:
    //     lhs = first
    //         = second
    //         = third
    // (the "=" signs line up under each other). level 2 additionally cuts
    // each right-hand side at its top-level + / - when the chain alone is
    // still too wide. Returns null when there is nothing to cut.
    function alignAtEquals(latex, level) {
        if (/\\begin|\\\\|&/.test(latex)) return null;      // already multi-line / aligned
        var eq = topLevelIndices(latex, isRelationEquals);
        if (!eq.length) return null;
        // "v_x = v_0 + a t,  x = x_0 + ..." : a comma between two separate
        // equations — cutting at every "=" would tear them apart
        var lastPos = latex.replace(/\s+$/, "").length - 1;
        if (topLevelIndices(latex, function (c, i) { return c === "," && i < lastPos; }).length) return null;
        if (eq.length === 1 && level < 2) return null;
        var lhs = latex.slice(0, eq[0]).trim();
        var lines = [], total = 0;
        eq.forEach(function (pos, k) {
            var end = k + 1 < eq.length ? eq[k + 1] : latex.length;
            var chunk = latex.slice(pos + 1, end).trim();
            var cuts = level >= 2 ? topLevelIndices(chunk, isBinaryPlusMinus) : [];
            var pieces = [], start = 0;
            cuts.forEach(function (ci) { pieces.push(chunk.slice(start, ci).trim()); start = ci; });
            pieces.push(chunk.slice(start).trim());
            lines.push((k === 0 ? lhs + " &= " : "&= ") + pieces[0]);
            for (var j = 1; j < pieces.length; j++) lines.push("&\\quad{}" + pieces[j]);
            total += pieces.length;
        });
        if (lines.length < 2) return null;
        return "\\begin{aligned}" + lines.join(" \\\\[0.9em] ") + "\\end{aligned}";
    }

    /* ------------------------------------------------
       SEVERAL EQUATIONS GLUED INTO ONE FORMULA
       Pasted notes (and documents saved earlier) often hold, in ONE
       formula, what was several lines in the source:
           x = (v_0\cos\theta_0)t t = \frac{x}{v_0\cos\theta_0}
       Each new equation starts with its own variable right after the
       previous one ends, with nothing joining them. This cuts such a
       formula back into separate equations (see layoutDisplay).
    ------------------------------------------------ */
    var GREEK = "alpha|beta|gamma|delta|Delta|epsilon|eta|theta|Theta|kappa|lambda|mu|nu|pi|rho|sigma|tau|phi|varphi|omega|Omega";
    var SCRIPT = "(?:\\s*_\\s*(?:\\{[^{}]*\\}|[A-Za-z0-9]))?(?:\\s*\\^\\s*(?:\\{[^{}]*\\}|[A-Za-z0-9]))?";
    var BASE = "(?:\\\\(?:vec|bar|hat|dot|overline)\\s*(?:\\{[^{}]+\\}|[A-Za-z])|\\\\(?:" + GREEK + ")(?![A-Za-z])|[A-Z]{2,3}(?![A-Za-z])|[A-Za-z])";
    // a variable that can start an equation: t, t_m, T_f, R^2, \vec{r}, a_c, SN, \Delta t, \tan\alpha
    var SIMPLE_LHS = new RegExp("^(?:\\\\Delta\\s*)?(?:\\\\(?:sin|cos|tan|cot|sec|csc|ln|log)\\s*)?" + BASE + SCRIPT + "$");
    // a plain product such as m, v_0, 2\pi\nu — never the end of a finished equation on its own
    var MONOMIAL = new RegExp("^[0-9.]*\\s*(?:" + BASE + SCRIPT + "\\s*){1,3}$");
    var MONOMIAL_SHORT = new RegExp("^[0-9.]*\\s*(?:" + BASE + SCRIPT + "\\s*){1,2}$");
    var ENDS_WITH_FUNCTION = /\\(?:sin|cos|tan|cot|sec|csc|ln|log|lim|exp)\s*$/;
    var LONE_FRACTION = /^\\(?:d?frac)\s*\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}\s*\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}$/;

    function isGlueBoundary(X, Y) {
        if (!X || !Y) return false;
        if (!/[A-Za-z0-9})\]'.]$/.test(X) || OPERATOR_COMMAND_END.test(X) || ENDS_WITH_FUNCTION.test(X)) return false;
        if (!SIMPLE_LHS.test(Y)) return false;
        if (MONOMIAL.test(X)) return Y.indexOf("_") !== -1 && !MONOMIAL_SHORT.test(X);   // 2\pi\nu R | a_c = ...  is cut; m | a = ... is not
        if (topLevelIndices(X, isBinaryPlusMinus).length) return true;          // ... - g t_m | t_m = ...
        if (/\\(?:times|cdot|div|sin|cos|tan|cot|sec|csc|ln|log)(?![A-Za-z])/.test(X)) return true;
        if (/[)\]]\s*[A-Za-z0-9]+(?:\s*[_^]\s*(?:\{[^{}]*\}|[A-Za-z0-9]))*$/.test(X)) return true;   // (v_0\cos\theta_0)t | t = ...
        if (LONE_FRACTION.test(X) && /\\(?:vec|bar)|_/.test(Y)) return true;    // \frac{d\vec r}{dt} | \vec v = ...
        return false;
    }

    // position inside `seg` (the text between two "=") where a new equation starts, or -1
    function findGlueCut(rawSeg) {
        var lead = rawSeg.length - rawSeg.replace(/^\s+/, "").length;
        var seg = rawSeg.trim();
        var ws = topLevelIndices(seg, function (c) { return c === " " || c === "\n" || c === "\t"; });
        for (var k = ws.length - 1; k >= 0; k--) {
            var w = ws[k];
            var X = seg.slice(0, w).replace(/\s+$/, "");
            var rest = seg.slice(w);
            var Y = rest.replace(/^\s+/, "");
            if (isGlueBoundary(X, Y)) return lead + w + (rest.length - Y.length);
        }
        return -1;
    }

    function splitGlued(latex) {
        var eq = topLevelIndices(latex, isRelationEquals);
        if (eq.length < 2) return [latex];
        var out = [], start = 0;
        for (var k = 1; k < eq.length; k++) {
            var segStart = eq[k - 1] + 1;
            var cut = findGlueCut(latex.slice(segStart, eq[k]));
            if (cut >= 0) {
                out.push(latex.slice(start, segStart + cut).trim());
                start = segStart + cut;
            }
        }
        out.push(latex.slice(start).trim());
        return out.filter(Boolean);
    }

    function trimSpacing(s) {
        return s.replace(/^(?:\s|\\(?:quad|qquad|;|,|:|!))+/, "").replace(/(?:\s|\\(?:quad|qquad|;|,|:|!))+$/, "").trim();
    }

    // "v_x = ..., x = ..." : a list of equations separated by top-level commas
    function splitCommaEquations(latex) {
        var commas = topLevelIndices(latex, function (c) { return c === ","; });
        if (!commas.length) return [latex];
        var pieces = [], start = 0;
        commas.forEach(function (ci) { pieces.push(latex.slice(start, ci)); start = ci + 1; });
        pieces.push(latex.slice(start));
        pieces = pieces.map(trimSpacing).filter(Boolean);
        var withEq = pieces.filter(function (p) { return topLevelIndices(p, isRelationEquals).length > 0; }).length;
        return withEq >= 2 && withEq === pieces.length ? pieces : [latex];
    }

    function splitEquationList(latex) {
        var out = [];
        splitCommaEquations(latex).forEach(function (p) {
            splitGlued(p).forEach(function (e) { out.push(e); });
        });
        return out;
    }

    // The way a display formula is laid out:
    //  - every separate equation on its own line (left edge),
    //  - an equation with several "=" set out line by line, "=" under "=",
    //  - level 2 (only when still too wide) also cuts at + / -.
    // Returns `latex` itself, unchanged, when there is nothing to lay out.
    function layoutDisplay(latex, level) {
        var src = String(latex == null ? "" : latex).trim();
        if (!src || /\\begin|\\\\|&/.test(src)) return latex;
        var eqs = splitEquationList(src);
        var parts = eqs.map(function (e) { return alignAtEquals(e, level || 1) || e; });
        if (parts.length === 1) return parts[0] === src ? latex : parts[0];
        return "\\begin{array}{l}" + parts.join(" \\\\[1.3em] ") + "\\end{array}";
    }

    // KaTeX lets a long formula wrap AFTER an operator, so "=" or an arrow
    // is left at the end of the previous line. Move each top-level relation /
    // binary operator (=, \to, \rightarrow, +, ...) to the START of the next
    // base, so a wrapped line begins with the operator. The space before the
    // operator stays on the previous line, so an unwrapped formula looks the
    // same as before. (Plain DOM only; it is also run inside the PDF page.)
    function breakBeforeOperators(root) {
        var htmls = root.querySelectorAll(".katex-html");
        for (var h = 0; h < htmls.length; h++) {
            var bases = [];
            for (var c = htmls[h].firstElementChild; c; c = c.nextElementSibling) {
                if (c.classList.contains("base")) bases.push(c);
            }
            for (var j = bases.length - 2; j >= 0; j--) {
                var op = bases[j].lastElementChild;
                if (op && (op.classList.contains("mrel") || op.classList.contains("mbin"))) {
                    bases[j + 1].insertBefore(op, bases[j + 1].firstChild);
                    if (!bases[j].firstElementChild && bases[j].parentNode) bases[j].parentNode.removeChild(bases[j]);
                }
            }
        }
    }

    /* ------------------------------------------------
       LISTS OF ITEMS ON ONE LINE  (answer keys etc.)
           1. \frac{9}{5} (1\frac{4}{5}) | 2. \frac{4}{7} | 3. \frac{7}{9} ...
       Rendered as ONE formula such a line can never wrap and runs out of
       the column. It is cut at the separators "|" and then at the spaces
       between items, each piece an inline formula, so the line wraps
       like ordinary text (the way Gemini shows it).
    ------------------------------------------------ */
    // pieces of `latex` between standalone "|" separators, or null
    function splitAtPipes(latex) {
        var idx = topLevelIndices(latex, function (c, i, s) {
            return c === "|" && (i === 0 || /\s/.test(s[i - 1])) && (i === s.length - 1 || /\s/.test(s[i + 1]));
        });
        if (!idx.length) return null;
        var segs = [], start = 0;
        idx.forEach(function (i) { segs.push(latex.slice(start, i)); start = i + 1; });
        segs.push(latex.slice(start));
        segs = segs.map(function (s) { return s.trim(); }).filter(Boolean);
        return segs.length >= 2 ? segs : null;
    }

    var OP_EDGE_START = /^(?:[+\-=*\/<>]|\\(?:times|cdot|div|pm|mp|le|ge|leq|geq|neq|to|rightarrow|Rightarrow|approx|sim)(?![A-Za-z]))/;
    var OP_EDGE_END = /(?:[+\-=*\/<>,]|\\(?:times|cdot|div|pm|mp|le|ge|leq|geq|neq|to|rightarrow|Rightarrow|approx|sim))$/;

    // pieces of `latex` between top-level spaces; a piece next to an
    // operator stays joined with it ("a + b" is never torn apart). null if
    // there is only one piece.
    function splitTokens(latex) {
        var ws = topLevelIndices(latex, function (c) { return /\s/.test(c); });
        var raw = [], start = 0;
        ws.forEach(function (i) { raw.push(latex.slice(start, i)); start = i + 1; });
        raw.push(latex.slice(start));
        raw = raw.map(function (t) { return t.trim(); }).filter(Boolean);
        var out = [];
        raw.forEach(function (t) {
            var prev = out[out.length - 1];
            if (prev !== undefined && (OP_EDGE_END.test(prev) || OP_EDGE_START.test(t))) out[out.length - 1] = prev + " " + t;
            else out.push(t);
        });
        return out.length > 1 ? out : null;
    }

    return {
        splitAtPipes: splitAtPipes,
        splitTokens: splitTokens,
        breakBeforeOperators: breakBeforeOperators,
        layoutDisplay: layoutDisplay,
        splitEquationList: splitEquationList,
        alignAtEquals: alignAtEquals,
        MACROS: MACROS,
        wrapBareDevanagari: wrapBareDevanagari,
        prepareLatex: prepareLatex,
        splitLatexAtCommas: splitLatexAtCommas
    };
});
