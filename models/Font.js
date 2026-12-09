const mongoose = require("mongoose");

// A font file the user uploaded from the editor ("➕ फॉन्ट अपलोड"). It is kept
// in the database so it stays for good — on every device and browser, and
// after the browser's own storage is cleared.
const fontSchema = new mongoose.Schema(
    {
        family: { type: String, required: true, unique: true }, // CSS font-family name, e.g. "Uploaded-1700000000000"
        label: { type: String, default: "फॉन्ट" },              // name shown in the font list
        mime: { type: String, default: "font/ttf" },
        data: { type: Buffer, required: true }
    },
    { timestamps: true }
);

module.exports = mongoose.model("Font", fontSchema);
