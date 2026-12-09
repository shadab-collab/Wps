/* ======================================================
   DOCUMENT TOOLS — document-tools.js
   तीन अलग, independent features — सब किसी भी मौजूदा file की
   logic को नहीं छूते:

   1) "📄 कॉपी बनाएं" — वर्तमान में खुले हुए SAVED दस्तावेज़ की एक
      बिलकुल same-to-same नई कॉपी बनाता है (नया backend route
      /api/documents/:id/duplicate इस्तेमाल करके)। ओरिजिनल दस्तावेज़
      को कभी नहीं छेड़ता — गलती से delete होने पर यही कॉपी बचाव है।
      currentDocId कहीं और maintain नहीं करना पड़ा — मौजूदा
      #doc-select dropdown से ही पढ़ लेते हैं (storage.js उसे पहले
      से sync रखता है), इसलिए storage.js में कोई बदलाव नहीं करना पड़ा।

   2) फॉन्ट सिलेक्टर — तीन तरीक़ों से फॉन्ट जोड़े जा सकते हैं:
        a) Google Fonts / system फॉन्ट → नीचे FONT_OPTIONS में लाइन जोड़ें
        b) GitHub में डाली गई फॉन्ट फाइल (public/fonts/ फ़ोल्डर में) →
           नीचे CUSTOM_FONT_FILES में लाइन जोड़ें
        c) सीधे फ़ोन/कंप्यूटर से "➕ फॉन्ट अपलोड" बटन से — कुछ भी
           edit करने की ज़रूरत नहीं, फाइल चुनते ही dropdown में आ
           जाता है और अगली बार भी (उसी ब्राउज़र में) याद रहता है
   ====================================================== */

(function () {
    "use strict";

    /* ------------------------------------------------
       2a. Google Fonts / पहले से system में मौजूद फॉन्ट

       नया फॉन्ट भविष्य में जोड़ना हो तो नीचे बस एक नई लाइन डालें:
         { label: "जो नाम दिखाना है", family: "CSS font-family value", googleFont: "Google Fonts के लिए family= पैरामीटर (वैकल्पिक)" }

       - अगर फॉन्ट पहले से आपके सिस्टम/browser में install है, तो
         googleFont मत दीजिए, बस family में उसका नाम लिख दें।
       - अगर Google Fonts से लाना है, तो googleFont में वही param डालें
         जो fonts.google.com किसी फॉन्ट के embed-link में देता है
         (जैसे "Kalam:wght@400;700") — पहली बार select करते ही यह
         खुद-ब-खुद load हो जाएगा।
    ------------------------------------------------ */
    const FONT_OPTIONS = [
        { label: "डिफ़ॉल्ट (Segoe UI)", family: '"Segoe UI", Arial, sans-serif' },
        { label: "हस्तलिखित (Handwritten)", family: '"Kalam", cursive', googleFont: "Kalam:wght@400;700" },
        { label: "क्लासिक (Tiro Devanagari Hindi)", family: '"Tiro Devanagari Hindi", serif', googleFont: "Tiro+Devanagari+Hindi" }
        // 👉 यहाँ नई लाइन जोड़ें — बस इतना ही काफ़ी है, बाकी सब अपने आप हो जाएगा
    ];

    /* ------------------------------------------------
       2b. GitHub में डाली गई फॉन्ट फाइलें (public/fonts/ फ़ोल्डर)

       Steps:
         1) डाउनलोड की हुई फॉन्ट फाइल (.ttf/.otf/.woff/.woff2) को
            public/fonts/ फ़ोल्डर में डाल दें (GitHub पर उसी फ़ोल्डर
            में upload कर दें)।
         2) नीचे यहाँ एक लाइन जोड़ें:
              { label: "जो नाम दिखाना है", family: "कोई भी unique नाम", file: "fonts/आपकी-फाइल.woff2" }
         3) Save करके redeploy/refresh करें — फॉन्ट dropdown में आ जाएगा।

       यह तरीक़ा स्थायी (permanent) है — सबके लिए हमेशा उपलब्ध रहेगा,
       चाहे उन्होंने कुछ भी upload न किया हो।
    ------------------------------------------------ */
    const CUSTOM_FONT_FILES = [
        // उदाहरण (असल इस्तेमाल के लिए अनकमेंट करें और फाइल public/fonts/ में डालें):
        // { label: "मेरा फॉन्ट", family: "MeraFont", file: "fonts/MeraFont.woff2" }
    ];

    // dropdown में दिखने वाली पूरी combined लिस्ट — यही असल source of truth है,
    // FONT_OPTIONS/CUSTOM_FONT_FILES से शुरू होकर runtime में अपलोड किए फॉन्ट भी
    // इसी में जुड़ते हैं
    let ALL_FONTS = FONT_OPTIONS.slice();

    function loadGoogleFontIfNeeded(googleFontParam) {
        if (!googleFontParam) return; // पहले से system में मौजूद फॉन्ट — कुछ load नहीं करना
        const linkId = "doc-tools-gfont-" + googleFontParam.replace(/[^a-zA-Z0-9]/g, "-");
        if (document.getElementById(linkId)) return; // पहले ही load हो चुका
        const link = document.createElement("link");
        link.id = linkId;
        link.rel = "stylesheet";
        link.href = "https://fonts.googleapis.com/css2?family=" + googleFontParam + "&display=swap";
        document.head.appendChild(link);
    }

    // GitHub/public/fonts/ वाली फॉन्ट फाइलों के लिए @font-face रजिस्टर करता है
    function registerLocalFontFile(family, filePath) {
        const styleId = "doc-tools-localfont-" + family.replace(/[^a-zA-Z0-9]/g, "-");
        if (document.getElementById(styleId)) return;
        const style = document.createElement("style");
        style.id = styleId;
        style.textContent =
            '@font-face { font-family: "' + family + '"; src: url("' + filePath + '"); font-display: swap; }';
        document.head.appendChild(style);
    }

    function populateFontSelect() {
        const select = document.getElementById("font-family-select");
        if (!select) return;
        const prevValue = select.value;
        select.innerHTML = ALL_FONTS
            .map(function (f, i) {
                return '<option value="' + i + '">' + f.label + "</option>";
            })
            .join("");
        // अगर चुना हुआ फॉन्ट अभी भी लिस्ट में मौजूद है तो उसे फिर select रखें
        if (prevValue !== "" && parseInt(prevValue, 10) < ALL_FONTS.length) {
            select.value = prevValue;
        }
    }

    // toolbar के select से call होता है (onchange="updateFontFamily()")
    window.updateFontFamily = function () {
        const select = document.getElementById("font-family-select");
        if (!select) return;
        const opt = ALL_FONTS[parseInt(select.value, 10)];
        if (!opt) return;

        loadGoogleFontIfNeeded(opt.googleFont);
        document.documentElement.style.setProperty("--doc-font-family", opt.family);

        // font बदलने से लाइनों की चौड़ाई/wrapping बदलती है, इसलिए
        // font-size/line-height/margin बदलने पर जैसे repagination
        // होता है, वैसे ही यहाँ भी कर देते हैं
        if (window.WPSEditor && window.WPSEditor.scheduleRepagination) {
            window.WPSEditor.scheduleRepagination();
        }
        reflowWhenFontLoaded(opt.family);

        // सिर्फ़ फॉन्ट बदला हो (कुछ टाइप न किया हो) तब भी दस्तावेज़ उसी फॉन्ट के
        // साथ सेव हो, ताकि अगली बार उसी में खुले
        if (window.WPSEditor && window.WPSEditor.scheduleAutoSave) {
            window.WPSEditor.scheduleAutoSave();
        }
    };

    // फॉन्ट की फाइल असल में आने के बाद पेज फिर से बाँटना — नहीं तो पेज
    // पहले वाले (fallback) फॉन्ट की चौड़ाई से बँटे रह जाते हैं
    function reflowWhenFontLoaded(family) {
        if (!document.fonts || !document.fonts.load) return;
        document.fonts.load("16px " + family).then(function () {
            if (window.WPSEditor && window.WPSEditor.scheduleRepagination) {
                window.WPSEditor.scheduleRepagination();
            }
        }).catch(function () { /* कोई बात नहीं */ });
    }

    // storage.js इसे किसी सेव्ड दस्तावेज़ को खोलते समय बुलाता है, ताकि
    // dropdown उसी फॉन्ट पर आ जाए जो उस दस्तावेज़ में सेव किया गया था
    // (और ज़रूरत हो तो उसका Google Font भी लोड कर दे)
    window.WPSEditor = window.WPSEditor || {};
    window.WPSEditor.syncFontSelectorUI = function (familyValue) {
        if (!familyValue) return;
        const idx = ALL_FONTS.findIndex(function (f) { return f.family === familyValue; });
        if (idx === -1) return; // dropdown में नहीं मिला (जैसे किसी और डिवाइस पर अपलोड किया फॉन्ट) — CSS var फिर भी लागू रहेगा
        loadGoogleFontIfNeeded(ALL_FONTS[idx].googleFont);
        const select = document.getElementById("font-family-select");
        if (select) select.value = String(idx);
        reflowWhenFontLoaded(ALL_FONTS[idx].family);
    };

    /* ------------------------------------------------
       2c. फ़ोन/कंप्यूटर से सीधे फॉन्ट अपलोड ("➕ फॉन्ट अपलोड" बटन)

       कोई भी .ttf/.otf/.woff/.woff2 फाइल चुनते ही:
         - वह तुरंत document में load होकर dropdown में जुड़ जाती है
         - इसी ब्राउज़र में (localStorage में) याद रह जाती है, यानी
           अगली बार खोलने पर दोबारा select करने की ज़रूरत नहीं
       ध्यान रहे — यह सिर्फ़ उसी ब्राउज़र/डिवाइस पर काम करता है जिसमें
       अपलोड किया गया था। हर डिवाइस/browser पर हमेशा के लिए चाहिए तो
       ऊपर वाला (b) GitHub फ़ोल्डर तरीक़ा इस्तेमाल करें।
    ------------------------------------------------ */
    // पुराने तरीक़े (सिर्फ़ इसी browser की मेमोरी) की याद — अब सिर्फ़ पुराने
    // अपलोड सर्वर पर पहुँचाने के लिए पढ़ी जाती है
    const UPLOAD_STORAGE_KEY = "wps-uploaded-fonts";

    function readLegacyFonts() {
        try {
            return JSON.parse(localStorage.getItem(UPLOAD_STORAGE_KEY) || "[]");
        } catch (e) {
            return [];
        }
    }

    function writeLegacyFonts(list) {
        try {
            if (list.length) localStorage.setItem(UPLOAD_STORAGE_KEY, JSON.stringify(list));
            else localStorage.removeItem(UPLOAD_STORAGE_KEY);
        } catch (e) { /* ignore */ }
    }

    // सर्वर पर सेव फॉन्ट को @font-face से जोड़ता है और dropdown लिस्ट में डालता है.
    // फाइल /api/fonts/file/<नाम> से आती है और browser उसे याद रखता है.
    function registerServerFont(family, label) {
        const quoted = '"' + family + '"';
        if (ALL_FONTS.some(function (f) { return f.family === quoted; })) return;
        const styleId = "doc-tools-uploadfont-" + family.replace(/[^a-zA-Z0-9]/g, "-");
        if (!document.getElementById(styleId)) {
            const style = document.createElement("style");
            style.id = styleId;
            style.textContent =
                '@font-face { font-family: "' + family + '"; src: url("/api/fonts/file/' +
                encodeURIComponent(family) + '"); font-display: swap; }';
            document.head.appendChild(style);
        }
        ALL_FONTS.push({ label: "📎 " + label, family: quoted });
    }

    async function uploadFontToServer(blob, family, label) {
        const res = await fetch(
            "/api/fonts?family=" + encodeURIComponent(family) + "&label=" + encodeURIComponent(label),
            { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: blob }
        );
        if (!res.ok) {
            let msg = "सर्वर पर सेव नहीं हो पाया";
            try { msg = (await res.json()).error || msg; } catch (e) { /* keep default */ }
            throw new Error(msg);
        }
    }

    // सर्वर न मिले तो सिर्फ़ इस बार के लिए फॉन्ट memory से लगा देना
    async function activateFontLocally(label, family, buffer) {
        const fontFace = new FontFace(family, buffer);
        await fontFace.load();
        document.fonts.add(fontFace);
        ALL_FONTS.push({ label: "📎 " + label, family: '"' + family + '"' });
    }

    window.handleFontUpload = async function (event) {
        const file = event.target.files && event.target.files[0];
        if (!file) return;

        const label = file.name.replace(/\.[^.]+$/, ""); // extension हटाकर नाम
        const family = "Uploaded-" + Date.now();

        try {
            let savedOnServer = true;
            let note = "";
            try {
                await uploadFontToServer(file, family, label);
                registerServerFont(family, label);
            } catch (e) {
                savedOnServer = false;
                note = e && e.message ? e.message : "";
                await activateFontLocally(label, family, await file.arrayBuffer());
            }
            populateFontSelect();

            // नया अपलोड किया फॉन्ट तुरंत select करके लगा भी दें
            const select = document.getElementById("font-family-select");
            if (select) {
                select.value = String(ALL_FONTS.length - 1);
                window.updateFontFamily();
            }

            alert(
                savedOnServer
                    ? 'फॉन्ट "' + label + '" हमेशा के लिए सेव हो गया और लागू भी हो गया।'
                    : 'फॉन्ट "' + label + '" अभी लग गया है, पर सर्वर पर सेव नहीं हो पाया (' + note + ") — बंद करने पर चला जाएगा।"
            );
        } catch (e) {
            alert("यह फॉन्ट फाइल load नहीं हो पाई — कोई और फाइल आज़माएँ।");
        } finally {
            event.target.value = ""; // ताकि वही फाइल दोबारा चुनने पर भी onchange चले
        }
    };

    // पेज खुलते ही: सर्वर पर सेव सारे फॉन्ट वापस लाना, और इसी browser में पुराने
    // तरीक़े से रखे फॉन्ट (अगर हों) सर्वर पर भेजकर हमेशा के लिए सेव कर देना.
    // नाम वही रखा जाता है, इसलिए उनसे सेव हुए पुराने दस्तावेज़ भी वैसे ही खुलते हैं.
    async function restoreUploadedFonts() {
        let serverList = [];
        try {
            const res = await fetch("/api/fonts");
            if (res.ok) serverList = await res.json();
        } catch (e) { /* सर्वर न मिला — नीचे पुराने फॉन्ट memory से लगेंगे */ }
        serverList.forEach(function (f) { registerServerFont(f.family, f.label); });

        const legacy = readLegacyFonts();
        if (!legacy.length) return;
        const known = {};
        serverList.forEach(function (f) { known[f.family] = true; });
        const remaining = [];
        for (const item of legacy) {
            if (known[item.familyName]) continue; // पहले से सर्वर पर है
            try {
                const blob = await (await fetch(item.dataUrl)).blob();
                await uploadFontToServer(blob, item.familyName, item.label);
                registerServerFont(item.familyName, item.label);
            } catch (e) {
                remaining.push(item); // अगली बार फिर कोशिश होगी
                try {
                    await activateFontLocally(item.label, item.familyName, await (await fetch(item.dataUrl)).arrayBuffer());
                } catch (e2) { /* खराब entry — छोड़ दें */ }
            }
        }
        writeLegacyFonts(remaining);
    }

    /* ------------------------------------------------
       3. कॉपी / डुप्लीकेट दस्तावेज़
    ------------------------------------------------ */
    window.docDuplicate = async function () {
        const select = document.getElementById("doc-select");
        const id = select && select.value;
        if (!id) {
            alert("पहले दस्तावेज़ को सेव करें, उसके बाद ही उसकी कॉपी बन सकती है।");
            return;
        }
        try {
            const res = await fetch("/api/documents/" + id + "/duplicate", { method: "POST" });
            if (!res.ok) throw new Error("duplicate failed");
            const copy = await res.json();

            // dropdown में नई कॉपी भी जोड़ दें — मौजूदा दस्तावेज़ पर ही
            // बने रहते हैं, कहीं switch नहीं करते
            const option = document.createElement("option");
            option.value = copy._id;
            option.textContent = copy.title || "बिना नाम";
            select.appendChild(option);

            alert('कॉपी बन गई: "' + (copy.title || "बिना नाम") + '"');
        } catch (e) {
            alert("कॉपी बनाने में समस्या हुई — दोबारा कोशिश करें।");
        }
    };

    async function init() {
        // GitHub/public/fonts/ वाली custom फाइलों को register करके ALL_FONTS में जोड़ें
        CUSTOM_FONT_FILES.forEach(function (f) {
            registerLocalFontFile(f.family, f.file);
            ALL_FONTS.push({ label: f.label, family: '"' + f.family + '"' });
        });

        await restoreUploadedFonts(); // पहले अपलोड किए फॉन्ट वापस लाएँ
        populateFontSelect();

        // अगर इस बीच कोई दस्तावेज़ खुल चुका था, तो उसके फॉन्ट पर dropdown ले आएँ
        const current = document.documentElement.style.getPropertyValue("--doc-font-family").trim();
        if (current && window.WPSEditor && window.WPSEditor.syncFontSelectorUI) {
            window.WPSEditor.syncFontSelectorUI(current);
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
