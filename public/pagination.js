/* ======================================================
   PAGINATION ENGINE — pagination.js
   Page/column creation, overflow detection, repagination,
   Save-as-PDF. This is the file most likely to be rewritten when
   the column-splitting approach changes (browser CSS columns ->
   JS-managed column boxes) — everything editor-core.js needs is
   kept behind window.WPSEditor so this file can be replaced on
   its own.
   ====================================================== */

(function () {
    "use strict";

    window.WPSEditor = window.WPSEditor || {};

    /* ------------------------------------------------
       STATE
    ------------------------------------------------ */
    let isRepaginating = false;
    // A Map, not a WeakMap: scheduleRepagination() uses the plain string
    // key "repaginate", and a WeakMap only accepts objects as keys — it threw
    // "Invalid value used as weak map key", so repagination never got
    // scheduled after inserting/resizing an image or closing a raw-edit box.
    const debounceTimers = new Map();
    const RENDER_DELAY = 600;      // ms pause before auto-rendering math
    const REPAGINATE_DELAY = 200;  // ms pause before repagination

    /* ------------------------------------------------
       UTIL
    ------------------------------------------------ */
    function debounce(map, key, fn, delay) {
        if (map.has(key)) clearTimeout(map.get(key));
        map.set(key, setTimeout(function () {
            map.delete(key);
            fn();
        }, delay));
    }

    function closestPage(node) {
        let n = node && node.nodeType === 3 ? node.parentElement : node;
        while (n && (!n.classList || !n.classList.contains("page"))) n = n.parentElement;
        return n;
    }

    function allPages() {
        return Array.from(document.querySelectorAll(".page"));
    }

    /* ==================================================
       7. AUTO PAGINATION
       column-count:3 + fixed page height + overflow:hidden means
       overflow shows up as extra "virtual" columns off to the
       right — i.e. scrollWidth > clientWidth, not scrollHeight.
    ================================================== */
    function isOverflowing(page) {
        return page.scrollWidth > page.clientWidth + 1;
    }

    function createPageWrapper(index) {
        const wrapper = document.createElement("div");
        wrapper.className = "page-wrapper";
        wrapper.id = "page-wrapper-" + index;

        const info = document.createElement("div");
        info.className = "page-header-info no-print";
        info.textContent = "PAGE " + index;

        const page = document.createElement("div");
        page.id = "page-" + index;
        page.className = "page";
        page.contentEditable = "true";
        page.spellcheck = false;
        page.setAttribute("autocomplete", "off");
        page.setAttribute("autocorrect", "off");
        page.setAttribute("autocapitalize", "off");

        const pageNumber = document.createElement("div");
        pageNumber.className = "page-number";
        pageNumber.textContent = String(index);

        wrapper.appendChild(info);
        wrapper.appendChild(page);
        wrapper.appendChild(pageNumber);
        attachPageListeners(page);
        return wrapper;
    }

    function getOrCreateNextPage(currentPage) {
        const wrapper = currentPage.closest(".page-wrapper");
        let nextWrapper = wrapper.nextElementSibling;
        if (!nextWrapper) {
            const index = document.querySelectorAll(".page-wrapper").length + 1;
            nextWrapper = createPageWrapper(index);
            wrapper.after(nextWrapper);
        }
        return nextWrapper.querySelector(".page");
    }

    // A list that's the ONLY thing overflowing a page shouldn't have to
    // move in its entirety — moving its trailing items onto the next
    // page (instead of the whole element) keeps this page filled and
    // avoids the classic "half the page is blank" look for anything
    // longer than one page's worth of items.
    function isSplittableList(el) {
        return !!el && (el.tagName === "UL" || el.tagName === "OL");
    }

    // Only ever merge into a list on the next page that WE created as
    // the continuation of this same split — never into some unrelated
    // list that just happens to start the next page, which would wrongly
    // splice two separate lists (and their numbering) into one.
    function isSplitContinuation(el) {
        return !!el && el.dataset && el.dataset.splitContinuation === "true";
    }

    // A table's first row is always the header (built with <th> cells
    // — see tableRowsToHtml in editor-core.js). Splitting a table must
    // keep that header on this page AND copy it onto the continuation
    // table on the next page, or the next page's rows lose their column
    // labels entirely.
    function tableHeaderRow(table) {
        const first = table.firstElementChild;
        return first && first.querySelector("th") ? first : null;
    }

    function moveOverflowForward(page) {
        // A page mid-edit in plain-text mode is never treated as
        // overflowing (see isOverflowing below) — this extra check is
        // just a safety net in case that function is ever called on
        // one directly from somewhere else.
        if (page.classList.contains("plain-text-mode")) return;
        let guard = 0;
        while (isOverflowing(page) && page.children.length > 0 && guard < 500) {
            const lastChild = page.lastElementChild;
            if (!lastChild) break;
            const nextPage = getOrCreateNextPage(page);
            // A page in plain-text mode (see togglePlainTextMode in
            // editor-extras.js) is a flat text view the user is
            // actively editing — never splice rendered HTML into it
            // mid-edit. Leave this page overflowing rather than push
            // content onto it; it resolves itself once the user turns
            // plain-text mode off for that page.
            if (nextPage.classList.contains("plain-text-mode")) break;

            if (isSplittableList(lastChild) && lastChild.children.length > 1) {
                let nextList = nextPage.firstElementChild;
                if (!nextList || nextList.tagName !== lastChild.tagName || !isSplitContinuation(nextList)) {
                    nextList = document.createElement(lastChild.tagName);
                    nextList.dataset.splitContinuation = "true";
                    nextPage.insertBefore(nextList, nextPage.firstChild);
                }
                // Move items from the end of this list to the front of
                // the next page's list, one at a time, stopping the
                // moment this page fits — far better than shoving the
                // WHOLE list over and leaving this page half-blank.
                while (isOverflowing(page) && lastChild.children.length > 1) {
                    nextList.insertBefore(lastChild.lastElementChild, nextList.firstChild);
                }
                if (lastChild.tagName === "OL" || nextList.tagName === "OL") {
                    const firstStart = parseInt(lastChild.getAttribute("start") || "1", 10);
                    nextList.setAttribute("start", String(firstStart + lastChild.children.length));
                }
                if (!lastChild.children.length) lastChild.remove();
                guard += 1;
                continue;
            }

            // Same idea as the list case above, but for a <table>: keep
            // the header row + at least one data row on THIS page, move
            // only the trailing data rows to a continuation table on the
            // next page (with its own copy of the header so the moved
            // rows still make sense on their own).
            if (lastChild.tagName === "TABLE") {
                const headerRow = tableHeaderRow(lastChild);
                const minRows = headerRow ? 2 : 1;
                if (lastChild.children.length > minRows) {
                    let nextTable = nextPage.firstElementChild;
                    if (!nextTable || nextTable.tagName !== "TABLE" || !isSplitContinuation(nextTable)) {
                        nextTable = document.createElement("table");
                        nextTable.dataset.splitContinuation = "true";
                        if (headerRow) nextTable.appendChild(headerRow.cloneNode(true));
                        nextPage.insertBefore(nextTable, nextPage.firstChild);
                    }
                    while (isOverflowing(page) && lastChild.children.length > minRows) {
                        const dataAnchor = headerRow ? nextTable.children[1] || null : nextTable.firstChild;
                        nextTable.insertBefore(lastChild.lastElementChild, dataAnchor);
                    }
                    if (lastChild.children.length <= minRows && headerRow && lastChild.children.length === 1) {
                        lastChild.remove(); // only the header was left with no data rows — nothing left to show
                    }
                    guard += 1;
                    continue;
                }
            }

            // A list reduced to its last single item (or one that never
            // needed splitting) still shouldn't fork into a second,
            // separately-numbered list if the next page already starts
            // with a matching one — merge it in instead.
            if (isSplittableList(lastChild)) {
                const target = nextPage.firstElementChild;
                if (target && target.tagName === lastChild.tagName && isSplitContinuation(target)) {
                    const firstStart = parseInt(lastChild.getAttribute("start") || "1", 10);
                    while (lastChild.lastElementChild) target.insertBefore(lastChild.lastElementChild, target.firstChild);
                    if (lastChild.tagName === "OL" || target.tagName === "OL") target.setAttribute("start", String(firstStart));
                    lastChild.remove();
                    guard += 1;
                    continue;
                }
            }

            // Same merge idea for a table left with just its header +
            // one data row: fold it into an existing continuation table
            // on the next page rather than starting a second one.
            if (lastChild.tagName === "TABLE") {
                const target = nextPage.firstElementChild;
                if (target && target.tagName === "TABLE" && isSplitContinuation(target)) {
                    const headerRow = tableHeaderRow(lastChild);
                    const rowsToMove = Array.from(lastChild.children).filter((r) => r !== headerRow);
                    const dataAnchor = tableHeaderRow(target) ? target.children[1] || null : target.firstChild;
                    for (let k = rowsToMove.length - 1; k >= 0; k--) target.insertBefore(rowsToMove[k], dataAnchor);
                    lastChild.remove();
                    guard += 1;
                    continue;
                }
            }

            // A paste (especially one dropped mid-page, e.g. into a
            // blank line made with Enter) can end up wrapping many new
            // paragraphs inside one generic container instead of
            // leaving them as direct siblings of the page. Without this,
            // that whole container — everything pasted, all at once —
            // would move to the next page the moment ANY of it
            // overflowed, even with plenty of visible room left here.
            // Split it exactly like a list: move its trailing children
            // out one at a time until this page actually fits.
            // data-no-split (e.g. the chapter box) opts out — those
            // divs are one atomic unit by design and must never be torn
            // apart across a page boundary.
            if (
                lastChild.tagName !== "P" &&
                !/^H[1-6]$/.test(lastChild.tagName) &&
                lastChild.dataset.noSplit !== "true" &&
                lastChild.children.length > 1
            ) {
                let nextContainer = nextPage.firstElementChild;
                if (!nextContainer || nextContainer.tagName !== lastChild.tagName || !isSplitContinuation(nextContainer)) {
                    nextContainer = document.createElement(lastChild.tagName);
                    nextContainer.dataset.splitContinuation = "true";
                    nextPage.insertBefore(nextContainer, nextPage.firstChild);
                }
                while (isOverflowing(page) && lastChild.children.length > 1) {
                    nextContainer.insertBefore(lastChild.lastElementChild, nextContainer.firstChild);
                }
                if (!lastChild.children.length) lastChild.remove();
                guard += 1;
                continue;
            }
            if (lastChild.children.length <= 1) {
                const target = nextPage.firstElementChild;
                if (
                    target &&
                    target.tagName === lastChild.tagName &&
                    isSplitContinuation(target) &&
                    lastChild.tagName !== "P" &&
                    !/^H[1-6]$/.test(lastChild.tagName)
                ) {
                    while (lastChild.lastElementChild) target.insertBefore(lastChild.lastElementChild, target.firstChild);
                    lastChild.remove();
                    guard += 1;
                    continue;
                }
            }

            if (page.children.length <= 1) break; // nothing left that can move without fully emptying the page
            nextPage.insertBefore(lastChild, nextPage.firstChild);
            guard += 1;
        }
    }

    function pullBackFromNext(page) {
        // Never pull content INTO a page that's in plain-text mode —
        // with column-count:1 and auto height it would never look
        // "full" to isOverflowing, so without this guard it could keep
        // draining every later page into this one flat text view.
        if (page.classList.contains("plain-text-mode")) return;
        const wrapper = page.closest(".page-wrapper");
        const nextWrapper = wrapper.nextElementSibling;
        if (!nextWrapper) return;
        const nextPage = nextWrapper.querySelector(".page");
        // Never pull content out of a page that's currently in
        // plain-text mode (see togglePlainTextMode in editor-extras.js)
        // — its content is a flat text view mid-edit, not the rendered
        // HTML this function expects to move piece by piece.
        if (nextPage && nextPage.classList.contains("plain-text-mode")) return;
        let guard = 0;

        while (nextPage && nextPage.firstElementChild && guard < 500) {
            const candidate = nextPage.firstElementChild;
            const target = page.lastElementChild;

            // A split-continuation list at the top of the next page can
            // give back its items one at a time to a matching list at
            // the end of this page, instead of only ever moving in
            // whole-element chunks — otherwise a list that was split
            // stays needlessly split even once earlier edits free up
            // room for more of it here.
            if (isSplitContinuation(candidate) && isSplittableList(candidate) && target && target.tagName === candidate.tagName) {
                let movedAny = false;
                while (candidate.firstElementChild) {
                    target.appendChild(candidate.firstElementChild);
                    movedAny = true;
                    if (isOverflowing(page)) {
                        candidate.insertBefore(target.lastElementChild, candidate.firstChild); // doesn't fit — put back
                        movedAny = false;
                        break;
                    }
                }
                if (target.tagName === "OL" && candidate.children.length) {
                    const targetStart = parseInt(target.getAttribute("start") || "1", 10);
                    candidate.setAttribute("start", String(targetStart + target.children.length));
                }
                if (!candidate.children.length) candidate.remove();
                if (movedAny || !candidate.isConnected) { guard += 1; continue; }
                break;
            }

            // Same idea for a split-continuation table: give back its
            // trailing... actually leading (post-header) data rows one
            // at a time to a matching table at the end of this page,
            // skipping the candidate's own copied header row (that
            // header isn't real content to pull back — it only exists
            // so the continuation table on its own page has labels).
            if (isSplitContinuation(candidate) && candidate.tagName === "TABLE" && target && target.tagName === "TABLE") {
                const candidateHeader = tableHeaderRow(candidate);
                let movedAny = false;
                while (true) {
                    const nextRow = Array.from(candidate.children).find((r) => r !== candidateHeader);
                    if (!nextRow) break;
                    target.appendChild(nextRow);
                    movedAny = true;
                    if (isOverflowing(page)) {
                        const dataAnchor = candidateHeader ? candidate.children[1] || null : candidate.firstChild;
                        candidate.insertBefore(target.lastElementChild, dataAnchor); // doesn't fit — put back
                        movedAny = false;
                        break;
                    }
                }
                const remainingData = candidateHeader ? candidate.children.length - 1 : candidate.children.length;
                if (remainingData <= 0) candidate.remove();
                if (movedAny || !candidate.isConnected) { guard += 1; continue; }
                break;
            }

            // Same idea for a generic split-continuation container (see
            // the matching case in moveOverflowForward): give its
            // children back one at a time to a matching container at
            // the end of this page.
            if (
                isSplitContinuation(candidate) &&
                candidate.tagName !== "P" &&
                !/^H[1-6]$/.test(candidate.tagName) &&
                !isSplittableList(candidate) &&
                candidate.tagName !== "TABLE" &&
                target &&
                target.tagName === candidate.tagName
            ) {
                let movedAny = false;
                while (candidate.firstElementChild) {
                    target.appendChild(candidate.firstElementChild);
                    movedAny = true;
                    if (isOverflowing(page)) {
                        candidate.insertBefore(target.lastElementChild, candidate.firstChild); // doesn't fit — put back
                        movedAny = false;
                        break;
                    }
                }
                if (!candidate.children.length) candidate.remove();
                if (movedAny || !candidate.isConnected) { guard += 1; continue; }
                break;
            }

            page.appendChild(candidate);
            if (isOverflowing(page)) {
                nextPage.insertBefore(candidate, nextPage.firstChild); // doesn't fit — put back
                break;
            }
            guard += 1;
        }
    }

    function removeEmptyTrailingPages() {
        const wrappers = Array.from(document.querySelectorAll(".page-wrapper"));
        for (let i = wrappers.length - 1; i > 0; i--) {
            const page = wrappers[i].querySelector(".page");
            if (page && page.children.length === 0) {
                wrappers[i].remove();
            } else {
                break;
            }
        }
        renumberPages();
    }

    function renumberPages() {
        const wrappers = Array.from(document.querySelectorAll(".page-wrapper"));
        wrappers.forEach((wrapper, idx) => {
            const n = idx + 1;
            wrapper.id = "page-wrapper-" + n;
            const info = wrapper.querySelector(".page-header-info");
            if (info) info.textContent = "PAGE " + n;
            const page = wrapper.querySelector(".page");
            if (page) page.id = "page-" + n;
            let pageNumber = wrapper.querySelector(".page-number");
            if (!pageNumber) {
                pageNumber = document.createElement("div");
                pageNumber.className = "page-number";
                wrapper.appendChild(pageNumber);
            }
            pageNumber.textContent = String(n);
        });
    }

    // Large pastes can create many pages; doing all of their overflow
    // checks in one synchronous loop forces dozens of expensive layout
    // recalculations back-to-back and can block the browser long enough
    // to look frozen. Processing a few pages per animation frame keeps
    // the UI responsive and lets pages appear progressively instead.
    const PAGES_PER_FRAME = 3;
    const MAX_TOTAL_ITERATIONS = 4000; // hard safety cap — never spin forever
    let repaginateQueue = [];
    let repaginateFrame = null;
    let pendingRepaginateCallbacks = [];

    function repaginateAll(onDone) {
        if (onDone) pendingRepaginateCallbacks.push(onDone);
        if (isRepaginating) return;
        isRepaginating = true;

        const sel = window.getSelection();
        const hadRange = sel && sel.rangeCount > 0;
        const savedRange = hadRange ? sel.getRangeAt(0).cloneRange() : null;

        repaginateQueue = allPages();
        let idx = 0;
        let totalIterations = 0;
        let finished = false;

        // Safety net: if repagination ever gets stuck for any reason
        // (an edge case with a large document, an unexpected loop,
        // etc.), this guarantees we still reach finish() within a
        // bounded time — so print/PDF/save can never silently hang
        // forever, which is exactly what large (100+ page) documents
        // need to stay reliable.
        const watchdog = setTimeout(() => {
            if (!finished) {
                if (repaginateFrame) {
                    cancelAnimationFrame(repaginateFrame);
                    repaginateFrame = null;
                }
                finish();
            }
        }, 8000);

        function finish() {
            if (finished) return;
            finished = true;
            clearTimeout(watchdog);
            removeEmptyTrailingPages();
            if (savedRange) {
                try {
                    if (document.contains(savedRange.startContainer)) {
                        const sel2 = window.getSelection();
                        sel2.removeAllRanges();
                        sel2.addRange(savedRange);
                        const page = closestPage(savedRange.startContainer);
                        if (page) page.focus({ preventScroll: true });
                    }
                } catch (e) { /* not fatal */ }
            }
            isRepaginating = false;
            const callbacks = pendingRepaginateCallbacks;
            pendingRepaginateCallbacks = [];
            callbacks.forEach((cb) => cb());
        }

        // If anything inside a single page's overflow/pull-back logic
        // throws, we still MUST reach finish() and reset isRepaginating —
        // otherwise every future paste/edit would silently stop
        // repaginating at all (looking exactly like a permanent freeze).
        function processBatch() {
            try {
                let doneInBatch = 0;
                while (idx < repaginateQueue.length && doneInBatch < PAGES_PER_FRAME) {
                    if (totalIterations++ > MAX_TOTAL_ITERATIONS) {
                        repaginateFrame = null;
                        finish();
                        return;
                    }
                    const page = repaginateQueue[idx];
                    if (page.isConnected) {
                        if (isOverflowing(page)) {
                            moveOverflowForward(page);
                        } else {
                            pullBackFromNext(page);
                        }
                    }
                    repaginateQueue = allPages(); // more pages may have been created mid-loop
                    idx++;
                    doneInBatch++;
                }
            } catch (e) {
                repaginateFrame = null;
                finish();
                return;
            }
            if (idx < repaginateQueue.length) {
                repaginateFrame = requestAnimationFrame(processBatch);
            } else {
                repaginateFrame = null;
                finish();
            }
        }

        processBatch();
    }

    function scheduleRepagination() {
        debounce(debounceTimers, "repaginate", () => repaginateAll(), REPAGINATE_DELAY);
    }

    function scheduleForPage(page) {
        debounce(debounceTimers, page, () => {
            // Repaginate FIRST, before the Markdown auto-normalize pass
            // (attachMarkdownBlocksInPage, inside renderMathInPage) gets
            // a chance to rebuild a freshly-pasted list/table — letting
            // pagination's own list/table SPLITTING logic run first,
            // against the original pasted element, avoids any chance of
            // the rebuild racing with (and undoing) an in-progress
            // split. Once pages have settled, normalize every page that
            // currently exists — not just this one — so a brand-new
            // continuation page created by the split above (e.g. the
            // rest of a long numbered list that spilled onto it) gets
            // its own double-tap raw-edit wiring right away too,
            // instead of only whenever the user happens to interact
            // with that page later.
            repaginateAll(() => {
                allPages().forEach((p) => window.WPSEditor.renderMathInPage(p));
                if (window.WPSEditor.disarmPasteRender) window.WPSEditor.disarmPasteRender();
            });
        }, RENDER_DELAY);
    }

    /* ==================================================
       8. SAVE AS PDF (direct download via backend)
    ================================================== */
    function getCurrentCssVars() {
        const vars = [
            "--font-size", "--line-height", "--top-margin", "--bottom-margin",
            "--inside-margin", "--outside-margin", "--gutter-margin", "--column-gap",
            "--doc-font-family"
        ];
        const style = getComputedStyle(document.documentElement);
        return vars.map((v) => v + ":" + style.getPropertyValue(v).trim() + ";").join("");
    }

    // The HTML sent to the backend. A rendered KaTeX formula is thousands of
    // <span>s (plus a hidden MathML copy) — 25 formula-heavy pages easily
    // grew past the server's request limit, which made the direct PDF fail
    // and silently drop into the (very slow) browser print dialog. So every
    // formula is sent as an EMPTY marker carrying only its LaTeX source and
    // the server renders it (routes/render-html.js). Editor-only UI (panels,
    // carets, selection outlines) is left out too.
    // Written straight from the live DOM — nothing is cloned. (Cloning a whole
    // document first copied hundreds of thousands of KaTeX nodes, which is what
    // froze the phone on long documents.) A formula is written as a marker
    // without ever looking inside it.
    const VOID_TAGS = { br: 1, img: 1, hr: 1, wbr: 1, input: 1, col: 1, source: 1, meta: 1, link: 1 };
    const SKIP_IN_EXPORT = ".no-print, .page-select-box, .fake-caret, .img-resize-handle";
    function escText(str) { return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
    function escAttr(str) { return escText(str).replace(/"/g, "&quot;"); }

    function exportNode(node, out) {
        if (node.nodeType === 3) { out.push(escText(node.nodeValue)); return; }
        if (node.nodeType !== 1) return;
        if (node.matches(SKIP_IN_EXPORT)) return;

        if (node.classList.contains("latex-formula")) {
            let marker = '<span class="latex-formula" data-latex="' + escAttr(node.getAttribute("data-latex") || "") + '"';
            if (node.getAttribute("data-display") === "1") marker += ' data-display="1"';
            if (node.getAttribute("data-wrapped")) marker += ' data-wrapped="' + escAttr(node.getAttribute("data-wrapped")) + '"';
            if (node.getAttribute("data-eqwrap")) marker += ' data-eqwrap="' + escAttr(node.getAttribute("data-eqwrap")) + '"';
            out.push(marker + "></span>");
            return;
        }

        const tag = node.localName;
        const isPage = node.classList.contains("page");
        let attrs = "";
        for (let i = 0; i < node.attributes.length; i++) {
            const at = node.attributes[i];
            if (isPage && (at.name === "contenteditable" || at.name === "spellcheck")) continue;
            let val = at.value;
            if (at.name === "class" && val.indexOf("img-selected") !== -1) {
                val = val.replace(/\bimg-selected\b/g, "").replace(/\s+/g, " ").trim();
            }
            attrs += " " + at.name + '="' + escAttr(val) + '"';
        }
        out.push("<" + tag + attrs + ">");
        if (VOID_TAGS[tag]) return;
        for (let c = node.firstChild; c; c = c.nextSibling) exportNode(c, out);
        out.push("</" + tag + ">");
    }

    function buildExportHtml(root) {
        const out = [];
        for (let c = root.firstChild; c; c = c.nextSibling) exportNode(c, out);
        return out.join("");
    }

    // A small floating status line so a long export never looks frozen.
    function showExportStatus(text, tone) {
        let el = document.getElementById("export-status");
        if (!text) { if (el) el.remove(); return; }
        if (!el) {
            el = document.createElement("div");
            el.id = "export-status";
            el.className = "no-print";
            document.body.appendChild(el);
        }
        el.textContent = text;
        el.setAttribute("data-tone", tone || "info");
    }

    let exporting = false;

    window.saveAsPDF = function () {
        if (exporting) return;
        repaginateAll(() => {
            const container = document.getElementById("pages-container");
            const pageCount = container.querySelectorAll(".page").length;
            const cssVars = getCurrentCssVars();
            const body = JSON.stringify({ html: buildExportHtml(container), cssVars });

            exporting = true;
            const startedAt = Date.now();
            const tick = () => showExportStatus("⏳ PDF बन रही है… " + pageCount + " पेज · " + Math.round((Date.now() - startedAt) / 1000) + " सेकंड बीते (कृपया रुकें)");
            tick();
            const ticker = setInterval(tick, 1000);
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 300000);

            fetch("/api/export-pdf", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: body,
                signal: ctrl.signal
            })
                .then(async (res) => {
                    if (!res.ok) {
                        let detail = "";
                        try { const j = await res.json(); detail = j.detail || j.error || ""; } catch (e) { detail = "server code " + res.status; }
                        throw new Error(detail || "export failed");
                    }
                    return res.blob();
                })
                .then((blob) => {
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = "document.pdf";
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 60000);
                    showExportStatus("✅ PDF तैयार — download शुरू हो गया", "ok");
                    setTimeout(() => showExportStatus(null), 4000);
                })
                .catch((err) => {
                    showExportStatus(null);
                    const why = err && err.name === "AbortError" ? "बहुत देर लग गई" : (err && err.message) || "अज्ञात कारण";
                    // Never fall into the browser print dialog silently — it
                    // has to redraw every heavy page and looks stuck. Say
                    // what happened and let the person choose.
                    if (confirm("सीधा PDF नहीं बन पाई (" + why + ").\n\nब्राउज़र के Print से बनाएँ? (भारी math वाले पेजों में यह धीमा हो सकता है)")) {
                        window.print();
                    }
                })
                .finally(() => {
                    clearTimeout(timer);
                    clearInterval(ticker);
                    exporting = false;
                });
        });
    };

    // Always-available fallback if the direct download ever misbehaves
    // on a particular device/browser.
    window.saveAsPDFViaPrint = function () {
        repaginateAll(() => window.print());
    };

    /* ==================================================
       9. EVENT WIRING
    ================================================== */
    function attachPageListeners(page) {
        page.addEventListener("input", () => {
            scheduleForPage(page);
        });
        page.addEventListener("paste", (e) => window.WPSEditor.handlePaste(e));
        page.addEventListener("focus", () => window.WPSEditor.rememberActivePage());
        page.addEventListener("click", () => window.WPSEditor.rememberActivePage());
        page.addEventListener("keyup", () => window.WPSEditor.rememberActivePage());
    }

    function init() {
        document.execCommand("defaultParagraphSeparator", false, "p");
        window.WPSEditor.initCore();
        allPages().forEach((page) => {
            attachPageListeners(page);
        });
        renumberPages();
        repaginateAll();
    }

    Object.assign(window.WPSEditor, {
        scheduleRepagination: scheduleRepagination,
        scheduleForPage: scheduleForPage,
        repaginateAll: repaginateAll,
        attachPageListeners: attachPageListeners,
        createPageWrapper: createPageWrapper,
        renumberPages: renumberPages,
        getCurrentCssVars: getCurrentCssVars,
        buildExportHtml: buildExportHtml,
        showExportStatus: showExportStatus
    });

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
