const express = require("express");
const router = express.Router();
const { renderFormulas, documentShell, exclusive } = require("./render-html");
const { withPage, loadHtml } = require("./browser-pool");
const { embeddedFontCss } = require("./fonts");

// The exported PDF reuses the editor's own style.css, so margins, columns,
// fonts and page numbers match the on-screen A4 layout exactly.
router.post("/", async (req, res) => {
    const { html, cssVars } = req.body || {};
    if (!html) {
        return res.status(400).json({ error: "कोई content नहीं मिला" });
    }

    // If the phone gives up and disconnects, stop the work instead of
    // keeping the (single) export slot busy for nothing.
    let aborted = false;
    let currentPage = null;
    res.on("close", () => {
        if (!res.writableFinished) {
            aborted = true;
            if (currentPage) currentPage.close().catch(() => {});
        }
    });

    try {
        const pdfBuffer = await exclusive(async () => {
            if (aborted) throw new Error("client disconnected");
            const fullHtml = documentShell(
                '<div class="editor-container" id="pages-container">' + renderFormulas(html) + "</div>",
                cssVars,
                await embeddedFontCss(cssVars)
            );
            return withPage(async (page) => {
                currentPage = page;
                page.setDefaultTimeout(180000);
                await page.emulateMediaType("print");
                await loadHtml(page, fullHtml, 180000);
                await page.evaluate("document.fonts.ready");
                return page.pdf({ format: "A4", printBackground: true, timeout: 180000 });
            });
        });

        res.set({
            "Content-Type": "application/pdf",
            "Content-Disposition": 'attachment; filename="document.pdf"'
        });
        res.send(pdfBuffer);
    } catch (err) {
        if (aborted) return;
        console.error("PDF export error:", err);
        res.status(500).json({ error: "PDF बनाने में समस्या हुई", detail: String((err && err.message) || err) });
    }
});

module.exports = router;
