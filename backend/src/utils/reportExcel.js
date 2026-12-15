// Sends report data as an Excel file (.xlsx), one sheet per table.
//   sheets: [{ name, columns: [{ header, key, width }], rows: [{ key: value }], title? }]
//   only (optional): a sheet name (?sheet= on the report URL) - the file then holds just that
//   sheet and its name ends with " - <sheet>". Without it the full report is sent: a first
//   "Full report" sheet with every section one after another, then one sheet per section.
// A "YYYY-MM" in the file name is written as the month's name: "... - November 2026.xlsx".
const ExcelJS = require("exceljs");
const { sendReportPdf } = require("./reportPdf");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const BLUE = "FF1E40AF";

function styleHeader(row) {
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BLUE } };
  row.alignment = { vertical: "middle" };
  row.height = 20;
}

/** The "Full report" sheet: report title, then each section's title bar, headers and rows. */
function addFullSheet(wb, title, sheets) {
  const ws = wb.addWorksheet("Full report");
  const width = Math.max(...sheets.map((s) => s.columns.length));
  // Column widths: the widest any section needs at that position.
  ws.columns = Array.from({ length: width }, (_, i) => ({
    width: Math.max(...sheets.map((s) => (s.columns[i] ? s.columns[i].width || 16 : 10))),
  }));
  const t = ws.addRow([title]);
  t.font = { bold: true, size: 15, color: { argb: BLUE } };
  // Tall enough for the 15pt title, text centred - a shorter row crops the top of the letters.
  t.height = 30;
  t.alignment = { vertical: "middle" };
  ws.mergeCells(t.number, 1, t.number, width);
  sheets.forEach((sheet, idx) => {
    ws.addRow([]);
    const bar = ws.addRow([`${idx + 1}. ${sheet.name}${sheet.rows.length ? `  (${sheet.rows.length})` : "  (none)"}`]);
    bar.font = { bold: true, size: 12, color: { argb: "FF1E3A8A" } };
    bar.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDBEAFE" } };
    // Tall enough for the 12pt bold section title, text centred (20 cropped it).
    bar.height = 26;
    bar.alignment = { vertical: "middle" };
    ws.mergeCells(bar.number, 1, bar.number, width);
    styleHeader(ws.addRow(sheet.columns.map((c) => c.header)));
    for (const row of sheet.rows) {
      const added = ws.addRow(sheet.columns.map((c) => row[c.key] ?? ""));
      added.alignment = { vertical: "top", wrapText: true };
    }
  });
}

async function sendReportWorkbook(res, filename, sheets, only = null) {
  // Only a month on its own ("2026-11"), never the start of a full date ("2026-12-01 to 2026-12-05").
  filename = filename.replace(/ (\d{4})-(\d{2})(?![-\d])/, (_, y, m) => ` - ${MONTHS[Number(m) - 1] || m} ${y}`);
  if (only) {
    const pick = sheets.filter((s) => s.name.toLowerCase() === String(only).toLowerCase());
    if (!pick.length) return res.status(400).json({ error: `Unknown sheet: ${only}` });
    sheets = pick;
    filename = filename.replace(/\.xlsx$/i, ` - ${pick[0].name}.xlsx`);
  }
  // ?format=pdf on the report URL: the same sections as a PDF instead of a workbook.
  if (res.req?.query?.format === "pdf") return sendReportPdf(res, filename.replace(/\.xlsx$/i, ".pdf"), sheets);
  const wb = new ExcelJS.Workbook();
  wb.creator = "BestServe";
  wb.created = new Date();
  if (sheets.length > 1) addFullSheet(wb, filename.replace(/\.xlsx$/i, ""), sheets);
  for (const sheet of sheets) {
    const ws = wb.addWorksheet(sheet.name.slice(0, 31));
    ws.columns = sheet.columns.map((c) => ({ header: c.header, key: c.key, width: c.width || 16 }));
    styleHeader(ws.getRow(1));
    for (const row of sheet.rows) {
      const added = ws.addRow(row);
      // Cells with several lines (e.g. one service per line) wrap and line up at the top.
      added.alignment = { vertical: "top", wrapText: true };
    }
    ws.views = [{ state: "frozen", ySplit: 1 }];
    if (sheet.rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columns.length } };
  }
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
  await wb.xlsx.write(res);
  res.end();
}

const fmtDate = (d) => {
  if (!d) return "";
  const x = new Date(String(d).length === 10 ? `${d}T00:00:00` : d);
  return Number.isNaN(x.getTime()) ? "" : x.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};
const fmtDateTime = (d) => {
  if (!d) return "";
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? "" : x.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};
const label = (s) => String(s || "").replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

module.exports = { sendReportWorkbook, fmtDate, fmtDateTime, label };
