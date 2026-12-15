// Writes report tables as a PDF - the PDF twin of reportExcel.sendReportWorkbook.
//   sheets: [{ name, columns: [{ header, key, width }], rows: [{ key: value }] }]
// Landscape A4: the report title, then each section as a numbered title bar and a table whose header
// row repeats on every page it runs onto. Column widths follow the Excel widths, scaled to the page.
const path = require("path");
const PDFDocument = require("pdfkit");

const FONT_DIR = path.join(__dirname, "../../assets/fonts");
const FONTS = { R: "PlusJakartaSans-Regular.ttf", SB: "PlusJakartaSans-SemiBold.ttf", B: "PlusJakartaSans-Bold.ttf" };
const C = {
  ink: "#0f172a", body: "#334155", muted: "#64748b", line: "#e2e8f0", zebra: "#f8fafc",
  head: "#1e40af", barBg: "#dbeafe", barInk: "#1e3a8a",
};
const M = 30; // page margin
const CELL_PAD = 4;
const BASE_SIZE = 7.6; // table text size

const text = (v) => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  return String(v);
};

// Column widths: the Excel widths scaled to the page, but never narrower than the header's longest
// word (so "Missed" is not split into "Misse / d") or, for number columns, the widest number.
function columnWidths(doc, sheet, numeric, W, size) {
  const cols = sheet.columns;
  const total = cols.reduce((s, c) => s + (c.width || 16), 0);
  const want = cols.map((c) => ((c.width || 16) / total) * W);
  doc.font("B").fontSize(size);
  const min = cols.map((c, i) => {
    let m = Math.max(...text(c.header).split(/\s+/).map((w) => doc.widthOfString(w)));
    // Cells: a number whole; for text, its longest word (capped, so one long word cannot take the page).
    doc.font("R");
    for (const r of sheet.rows.slice(0, 500)) {
      const t = text(r[c.key]);
      if (numeric[i]) m = Math.max(m, doc.widthOfString(t));
      else for (const w of t.split(/\s+/)) m = Math.max(m, Math.min(doc.widthOfString(w), 90));
    }
    doc.font("B");
    return m + CELL_PAD * 2 + 4; // a little slack: pdfkit wraps a word that only just fits
  });
  const minSum = min.reduce((a, b) => a + b, 0);
  if (minSum >= W) return null; // does not fit at this size
  // Raise narrow columns to their minimum and take the room from the columns with width to spare.
  let widths = want.map((w, i) => Math.max(w, min[i]));
  for (let pass = 0; pass < 5; pass++) {
    const over = widths.reduce((a, b) => a + b, 0) - W;
    if (over <= 0.5) break;
    const spare = widths.map((w, i) => Math.max(0, w - min[i]));
    const spareSum = spare.reduce((a, b) => a + b, 0);
    widths = widths.map((w, i) => w - (spare[i] / spareSum) * Math.min(over, spareSum));
  }
  return widths;
}

// "2026-11-01" -> "01 Nov 2026" in titles.
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const niceDates = (t) => t.replace(/(\d{4})-(\d{2})-(\d{2})/g, (_, y, m, d) => `${d} ${MON[Number(m) - 1] || m} ${y}`);

function buildReportPdf(title, sheets) {
  title = niceDates(title);
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: M, bufferPages: true, info: { Title: title, Author: "BestServe" } });
  for (const [name, file] of Object.entries(FONTS)) doc.registerFont(name, path.join(FONT_DIR, file));
  const W = doc.page.width - M * 2;
  const bottom = () => doc.page.height - M - 18; // room for the page number
  let y = M;

  // Report title band.
  doc.rect(0, 0, doc.page.width, 6).fill(C.head);
  doc.font("B").fontSize(16).fillColor(C.ink).text(title, M, y + 4, { width: W });
  y = doc.y + 2;
  const made = new Date().toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
  doc.font("R").fontSize(8.5).fillColor(C.muted).text(`BestServe · generated ${made}`, M, y, { width: W });
  y = doc.y + 10;

  const newPage = () => { doc.addPage(); y = M; };

  sheets.forEach((sheet, idx) => {
    const cols = sheet.columns;
    // Numbers line up on the right when a column holds only numbers.
    const numeric = cols.map((c) => sheet.rows.length > 0 && sheet.rows.every((r) => r[c.key] === "" || r[c.key] == null || typeof r[c.key] === "number"));
    // Wide tables step the text size down (to 6pt at least) until every column fits.
    let SIZE = BASE_SIZE;
    let widths = columnWidths(doc, sheet, numeric, W, SIZE);
    while (!widths && SIZE > 6) { SIZE = Math.max(6, SIZE - 0.4); widths = columnWidths(doc, sheet, numeric, W, SIZE); }
    if (!widths) widths = sheet.columns.map((c) => ((c.width || 16) / sheet.columns.reduce((t, x) => t + (x.width || 16), 0)) * W);

    const rowHeight = (cells, font) => {
      doc.font(font).fontSize(SIZE);
      return Math.max(...cells.map((t, i) => doc.heightOfString(t || " ", { width: widths[i] - CELL_PAD * 2 }))) + CELL_PAD * 2;
    };
    const drawRow = (cells, font, fill, color) => {
      const h = rowHeight(cells, font);
      if (fill) doc.rect(M, y, W, h).fill(fill);
      doc.font(font).fontSize(SIZE).fillColor(color);
      let x = M;
      cells.forEach((t, i) => {
        doc.text(t, x + CELL_PAD, y + CELL_PAD, { width: widths[i] - CELL_PAD * 2, align: numeric[i] ? "right" : "left" });
        x += widths[i];
      });
      doc.moveTo(M, y + h).lineTo(M + W, y + h).lineWidth(0.5).strokeColor(C.line).stroke();
      y += h;
    };
    const header = cols.map((c) => text(c.header));
    const drawHeader = () => drawRow(header, "B", C.head, "#ffffff");

    // Section bar - kept on the same page as its header row and first data row.
    const first = sheet.rows[0] ? cols.map((c) => text(sheet.rows[0][c.key])) : null;
    const need = 24 + rowHeight(header, "B") + (first ? rowHeight(first, "R") : 18);
    if (y + need > bottom()) newPage();
    else if (idx > 0) y += 8;
    doc.roundedRect(M, y, W, 20, 4).fill(C.barBg);
    doc.font("B").fontSize(10).fillColor(C.barInk)
      .text(`${idx + 1}. ${sheet.name}`, M + 8, y + 5, { width: W - 120, lineBreak: false });
    doc.font("SB").fontSize(8.5).fillColor(C.barInk)
      .text(sheet.rows.length ? `${sheet.rows.length} row${sheet.rows.length === 1 ? "" : "s"}` : "none", M + W - 110, y + 6, { width: 102, align: "right", lineBreak: false });
    y += 24;
    drawHeader();

    if (!sheet.rows.length) {
      doc.font("R").fontSize(SIZE + 0.4).fillColor(C.muted).text("Nothing in this period.", M + CELL_PAD, y + 5, { width: W });
      y += 20;
      return;
    }
    sheet.rows.forEach((row, i) => {
      const cells = cols.map((c) => text(row[c.key]));
      if (y + rowHeight(cells, "R") > bottom()) { newPage(); drawHeader(); }
      drawRow(cells, "R", i % 2 ? C.zebra : null, C.body);
    });
  });

  // Page numbers.
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    doc.page.margins.bottom = 0; // the footer sits in the margin - stop pdfkit adding a page for it
    doc.font("R").fontSize(7.5).fillColor(C.muted)
      .text(title, M, doc.page.height - M - 6, { width: W * 0.75, lineBreak: false, height: 10 })
      .text(`Page ${i + 1} of ${range.count}`, M + W * 0.75, doc.page.height - M - 6, { width: W * 0.25, align: "right", lineBreak: false, height: 10 });
  }
  return doc;
}

/** Streams the PDF as a download. filename should end in .pdf. */
function sendReportPdf(res, filename, sheets) {
  const doc = buildReportPdf(filename.replace(/\.pdf$/i, ""), sheets);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
  doc.pipe(res);
  doc.end();
}

module.exports = { sendReportPdf };
