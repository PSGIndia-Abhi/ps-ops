// Client Portal: the invoice PDF for an invoice that has no Billing-panel original (e.g. entered from
// the accounting software, which stores no file). Drawn in the same layout as the Billing (Invoice
// Generation) invoice - fonts, logo, seller block, Bill To / Invoice Details, amount table, amount in
// words, bank details - using only what the invoices table really holds: no line items, HSN or GST
// split are invented. Payment status is not printed (the app shows it).

const path = require("path");
const PDFDocument = require("pdfkit");
const { amountInWords, SELLER, BANK, LOGO, FONT_DIR } = require("./brigadeInvoiceDocument");

// Same fonts as the Billing invoice: Liberation Sans (Arial metrics), "₹" in Plus Jakarta Sans.
const FONTS = {
  R: "LiberationSans-Regular.ttf",
  B: "LiberationSans-Bold.ttf",
  RS: "PlusJakartaSans-Regular.ttf",
  RSB: "PlusJakartaSans-Bold.ttf",
};

const inr2 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

// DD-MM-YYYY, like the Billing invoice. Accepts a Date (from the DB driver) or "YYYY-MM-DD...".
function dmy(value) {
  if (!value) return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${String(value.getDate()).padStart(2, "0")}-${String(value.getMonth() + 1).padStart(2, "0")}-${value.getFullYear()}`;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
}

/**
 * Writes the invoice PDF to `stream` (an HTTP response).
 * invoice: { invoice_number, invoice_date, due_date, invoice_amount, taxable_amount,
 *            company_name, site_name, site_address }
 * support: { email, phone }
 */
function writeInvoiceSummaryPdf(stream, invoice, support) {
  const doc = new PDFDocument({
    size: "A4",
    margin: 0,
    info: { Title: `Invoice ${invoice.invoice_number || ""}`.trim(), Author: "BestServe" },
  });
  for (const [name, file] of Object.entries(FONTS)) doc.registerFont(name, path.join(FONT_DIR, file));
  doc.pipe(stream);

  const L = 30;
  const R = 565;
  const W = R - L;
  const PAD = 6;
  const LINE = "#7a7a7a";
  const INK = "#111111";
  const MUTED = "#555555";

  const font = (name, size, color = INK) => doc.font(name).fontSize(size).fillColor(color);
  const hline = (y, x1 = L, x2 = R) => doc.moveTo(x1, y).lineTo(x2, y).lineWidth(0.7).strokeColor(LINE).stroke();
  const vline = (x, y1, y2) => doc.moveTo(x, y1).lineTo(x, y2).lineWidth(0.7).strokeColor(LINE).stroke();
  const box = (x, y, w, h) => doc.rect(x, y, w, h).lineWidth(0.7).strokeColor(LINE).stroke();
  const textH = (str, width, size, name = "R") => doc.font(name).fontSize(size).heightOfString(str, { width });

  function moneyAt(value, x, y, width, { bold = false, size = 8, align = "right", prefix = "" } = {}) {
    const sign = `${prefix}${Number(value) < 0 ? "- " : ""}₹ `;
    const amount = inr2.format(Math.abs(Number(value) || 0));
    const signW = doc.font(bold ? "RSB" : "RS").fontSize(size).widthOfString(sign);
    const amountW = doc.font(bold ? "B" : "R").fontSize(size).widthOfString(amount);
    const start = align === "right" ? x + width - signW - amountW : x;
    font(bold ? "RSB" : "RS", size * 0.92).text(sign, start, y + size * 0.06, { lineBreak: false });
    font(bold ? "B" : "R", size).text(amount, start + signW, y, { lineBreak: false });
  }

  // ---- title -------------------------------------------------------------------
  font("B", 12).text("Invoice", L, 26, { width: W, align: "center" });
  let y = 44;
  const frameTop = y;

  // ---- seller (same block as the Billing invoice) ---------------------------------
  try {
    doc.image(LOGO, L + 8, y + 18, { height: 40 });
  } catch {
    font("B", 16).text("BestServe", L + 8, y + 30, { lineBreak: false });
  }
  font("B", 12.5).text(SELLER.name, L + 200, y + 10, { width: W - 208, align: "right" });
  let sy = y + 30;
  for (const line of SELLER.lines) {
    font("R", 7.6).text(line, L + 200, sy, { width: W - 208, align: "right" });
    sy += 13;
  }
  y += 104;
  hline(y);

  // ---- Bill To / Invoice Details ----------------------------------------------------
  const mid = L + Math.round(W / 2);
  font("B", 8.4).text("Bill To", L + PAD, y + 5, { lineBreak: false });
  font("B", 8.4).text("Invoice Details", mid + PAD, y + 5, { width: R - mid - PAD * 2, align: "right", lineBreak: false });
  const partyHead = y;
  y += 19;
  hline(y);

  const billW = mid - L - PAD * 2;
  let by = y + 6;
  for (const [f, t] of [["B", invoice.company_name || ""], ["B", invoice.site_name || ""], ["R", invoice.site_address || ""]]) {
    if (!t) continue;
    font(f, 8).text(t, L + PAD, by, { width: billW });
    by += textH(t, billW, 8, f) + 3;
  }

  const details = [
    `Invoice No. : ${invoice.invoice_number || "-"}`,
    `Date : ${dmy(invoice.invoice_date) || "-"}`,
    `Due Date : ${dmy(invoice.due_date) || "-"}`,
  ];
  let dy = y + 6;
  for (const t of details) {
    font("R", 8).text(t, mid + PAD, dy, { width: R - mid - PAD * 2, align: "right" });
    dy += textH(t, R - mid - PAD * 2, 8) + 4;
  }
  y = Math.max(by, dy) + 8;
  vline(mid, partyHead, y);
  hline(y);

  // ---- amounts ---------------------------------------------------------------------
  const total = round2(invoice.invoice_amount);
  const taxable = round2(invoice.taxable_amount);
  const hasTax = taxable > 0 && taxable < total;
  const amtX = L + Math.round(W * 0.7);
  const numX = L + Math.round(W * 0.06);

  font("B", 8).text("#", L + PAD, y + 5, { lineBreak: false });
  font("B", 8).text("Description", numX + PAD, y + 5, { lineBreak: false });
  font("B", 8).text("Amount", amtX + PAD, y + 5, { width: R - amtX - PAD * 2, align: "right", lineBreak: false });
  const tableTop = y;
  y += 19;
  hline(y);

  const rows = hasTax
    ? [["Taxable value", taxable], ["GST", round2(total - taxable)]]
    : [["Invoice value (including taxes)", total]];
  rows.forEach(([label, value], i) => {
    font("R", 8).text(String(i + 1), L + PAD, y + 6, { lineBreak: false });
    font("R", 8).text(label, numX + PAD, y + 6, { width: amtX - numX - PAD * 2 });
    moneyAt(value, amtX + PAD, y + 6, R - amtX - PAD * 2);
    y += 20;
  });
  y += 16;
  vline(numX, tableTop, y);
  vline(amtX, tableTop, y);
  hline(y);

  // Total (right) and the amount in words (left), like the Billing totals block.
  const totalsTop = y;
  font("B", 8.4).text("Total", mid + PAD, y + 6, { lineBreak: false });
  moneyAt(total, mid + PAD, y + 6, R - mid - PAD * 2, { bold: true, size: 8.4 });
  const words = amountInWords(total);
  font("B", 8).text("Invoice Amount In Words", L + PAD, totalsTop + 6, { width: mid - L - PAD * 2 });
  font("R", 8).text(words, L + PAD, totalsTop + 20, { width: mid - L - PAD * 2 });
  y = totalsTop + Math.max(22, 28 + textH(words, mid - L - PAD * 2, 8));
  vline(mid, totalsTop, y);
  hline(y);

  // ---- bank details --------------------------------------------------------------------
  font("B", 8.4).text("Pay To", L + PAD, y + 5, { lineBreak: false });
  y += 19;
  hline(y);
  let ky = y + 6;
  for (const [label, value] of BANK) {
    font("R", 8).text(`${label} : ${value}`, L + PAD, ky, { width: W - PAD * 2 });
    ky += 13;
  }
  y = ky + 6;
  box(L, frameTop, W, y - frameTop);

  // ---- note ------------------------------------------------------------------------------
  font("R", 7.6, MUTED).text(
    "For the GST tax invoice with item and tax details, "
      + `contact ${support.email} or ${support.phone}.`,
    L, y + 10, { width: W }
  );

  doc.end();
}

module.exports = { writeInvoiceSummaryPdf };
