const express = require("express");
const router = express.Router();
const Font = require("../models/Font");

const MAX_FONT_BYTES = 12 * 1024 * 1024;

// Tells the real type of a font from its first bytes (a phone may send the
// file as "application/octet-stream").
function sniff(buf) {
    const tag = buf.slice(0, 4).toString("latin1");
    if (tag === "wOF2") return { mime: "font/woff2", format: "woff2" };
    if (tag === "wOFF") return { mime: "font/woff", format: "woff" };
    if (tag === "OTTO") return { mime: "font/otf", format: "opentype" };
    if (tag === "\u0000\u0001\u0000\u0000" || tag === "true" || tag === "ttcf") return { mime: "font/ttf", format: "truetype" };
    return null;
}

// List (without the file data) — the editor adds each one to its font list.
router.get("/", async (req, res) => {
    try {
        const fonts = await Font.find({}, "family label createdAt").sort({ createdAt: 1 });
        res.json(fonts.map((f) => ({ family: f.family, label: f.label })));
    } catch (e) {
        res.status(500).json({ error: "फॉन्ट सूची लाने में समस्या" });
    }
});

// The font file itself. Never changes for a given name, so the browser may
// keep it for a year.
router.get("/file/:family", async (req, res) => {
    try {
        const f = await Font.findOne({ family: req.params.family });
        if (!f) return res.status(404).end();
        res.set({
            "Content-Type": f.mime || "font/ttf",
            "Cache-Control": "public, max-age=31536000, immutable"
        });
        res.send(f.data);
    } catch (e) {
        res.status(500).end();
    }
});

// Upload: the raw font file is the request body; the name comes in the URL
// (?family=...&label=...). Sending the same family again replaces it.
router.post("/", express.raw({ type: () => true, limit: MAX_FONT_BYTES }), async (req, res) => {
    try {
        const family = String(req.query.family || "").trim();
        const label = String(req.query.label || "फॉन्ट").trim().slice(0, 80);
        if (!/^[A-Za-z0-9_-]{3,80}$/.test(family)) return res.status(400).json({ error: "फॉन्ट का नाम सही नहीं" });
        const data = req.body;
        if (!Buffer.isBuffer(data) || data.length < 100) return res.status(400).json({ error: "फॉन्ट फाइल खाली है" });
        const kind = sniff(data);
        if (!kind) return res.status(400).json({ error: "यह फॉन्ट फाइल (.ttf/.otf/.woff/.woff2) नहीं लगती" });

        await Font.findOneAndUpdate(
            { family: family },
            { family: family, label: label, mime: kind.mime, data: data },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        res.status(201).json({ family: family, label: label });
    } catch (e) {
        res.status(500).json({ error: "फॉन्ट सेव करने में समस्या" });
    }
});

// For the PDF/Image export: the page is built offline, so a font the
// document uses has to travel inside it. Looks at --doc-font-family in the
// css variables the editor sent and, if that is an uploaded font, returns
// an @font-face with the file inlined plus the rule that applies it.
async function embeddedFontCss(cssVars) {
    try {
        const m = /--doc-font-family\s*:\s*"?(Uploaded-[A-Za-z0-9_-]+)"?/.exec(cssVars || "");
        if (!m) return "";
        const f = await Font.findOne({ family: m[1] });
        if (!f) return "";
        const kind = sniff(f.data) || { mime: f.mime, format: "truetype" };
        return (
            '@font-face{font-family:"' + f.family + '";src:url("data:' + kind.mime + ";base64," + f.data.toString("base64") +
            '") format("' + kind.format + '");}\n' +
            "body, .page { font-family: \"" + f.family + "\", 'Noto Sans', 'Noto Sans Devanagari', sans-serif !important; }\n"
        );
    } catch (e) {
        return "";
    }
}

module.exports = router;
module.exports.embeddedFontCss = embeddedFontCss;
