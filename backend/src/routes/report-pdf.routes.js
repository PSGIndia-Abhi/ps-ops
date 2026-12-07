// POST /api/reports/pdf - turns report tables the page has already built into a PDF.
// Used by reports whose Excel file is made in the browser (the Collection Report), so their PDF
// matches every other report's. It only lays out what it is sent: no data is read here.
//   body: { filename: "Collection Report 2026-12-01 to 2026-12-07.pdf",
//           sheets: [{ name, columns: [{ header, width }], rows: [[cell, ...], ...] }] }
const express = require("express");
const auth = require("../middleware/auth.middleware");
const { sendReportPdf } = require("../utils/reportPdf");

const router = express.Router();

const MAX_ROWS = 20000;
const clean = (v) => (v === null || v === undefined ? "" : typeof v === "number" ? v : String(v).slice(0, 2000));

router.post("/pdf", auth, (req, res) => {
  try {
    const { filename, sheets } = req.body || {};
    if (!Array.isArray(sheets) || !sheets.length) return res.status(400).json({ error: "Nothing to put in the PDF" });
    let count = 0;
    const tables = sheets.slice(0, 30).map((s) => {
      const columns = (Array.isArray(s.columns) ? s.columns : []).slice(0, 30)
        .map((c, i) => ({ header: String(c?.header ?? ""), key: `c${i}`, width: Math.min(80, Math.max(4, Number(c?.width) || 16)) }));
      const rows = (Array.isArray(s.rows) ? s.rows : []).map((r) => {
        const row = {};
        columns.forEach((c, i) => { row[c.key] = clean(Array.isArray(r) ? r[i] : ""); });
        return row;
      });
      count += rows.length;
      return { name: String(s.name || "Table").slice(0, 80), columns, rows };
    });
    if (count > MAX_ROWS) return res.status(400).json({ error: "Too many rows for one PDF" });
    // A plain file name: letters, numbers, spaces, dots and dashes.
    const name = `${String(filename || "Report").replace(/\.pdf$/i, "").replace(/[^\w .-]/g, "_").slice(0, 120)}.pdf`;
    sendReportPdf(res, name, tables);
  } catch (err) {
    console.error("Report PDF failed:", err);
    if (!res.headersSent) res.status(500).json({ error: "Failed to build the PDF" });
  }
});

module.exports = router;
