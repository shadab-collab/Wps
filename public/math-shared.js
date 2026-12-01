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
        return "\\begin{aligned}" + lines.join(" \\\\ ") + "\\end{aligned}";
    }

    return {
        alignAtEquals: alignAtEquals,
        MACROS: MACROS,
        wrapBareDevanagari: wrapBareDevanagari,
        prepareLatex: prepareLatex,
        splitLatexAtCommas: splitLatexAtCommas
    };
});
