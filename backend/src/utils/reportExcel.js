// Sends report data as an Excel file (.xlsx), one sheet per table.
//   sheets: [{ name, columns: [{ header, key, width }], rows: [{ key: value }], title? }]
const ExcelJS = require("exceljs");

async function sendReportWorkbook(res, filename, sheets) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "BestServe";
  wb.created = new Date();
  for (const sheet of sheets) {
    const ws = wb.addWorksheet(sheet.name.slice(0, 31));
    ws.columns = sheet.columns.map((c) => ({ header: c.header, key: c.key, width: c.width || 16 }));
    const header = ws.getRow(1);
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E40AF" } };
    header.alignment = { vertical: "middle" };
    header.height = 20;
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
