// Bill Run, draft invoices, issuing, issued invoices, PDF and cancel.
// Payloads: docs/Invoice Generation - API Payloads.docx §9 - §11.

const { pool } = require("../../../db");
const C = require("../../services/billing/common");
const PAY = require("../../services/billing/payment.service");
const D = require("../../services/billing/draft.service");
const I = require("../../services/billing/issue.service");
const { renderBillingInvoicePdf, renderBillingInvoicesPdf } = require("../../utils/billingInvoiceDocument");
const delivery = require("../../services/billing/delivery.service");

const TYPES = ["AMC", "ONE_TIME", "TERMITE", "CHEMICAL"];

function sendPdf(res, content, fileName, options) {
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  renderBillingInvoicePdf(content, res, options);
}

// The file is named by the invoice number alone ("/" cannot be in a file name): BSPMPL26-27-1199.pdf
const pdfName = (inv) => `${String(inv.invoice_number || "Invoice draft").replace(/\//g, "-")}.pdf`;

// GET /due?month=2026-11&type=&category=&q=   (month=ALL: every contract's next bill)
const due = C.handle("Failed to load the bill run", async (req, res) => {
  const month = req.query.month === "ALL" ? "ALL" : C.month(req.query.month || C.todayIst().slice(0, 7));
  res.json(
    await D.dueList(pool, month, {
      type: C.oneOf(req.query.type, "type", TYPES, { required: false }),
      category: C.oneOf(req.query.category, "category", ["COMMERCIAL", "RESIDENTIAL"], { required: false }),
      q: C.str(req.query.q, "q", { max: 100 }),
    })
  );
});

// GET /runs/preview?month=2026-11&contract_ids=a,b : the Before generating page (extra services without a rate)
const runPreview = C.handle("Failed to load the drafts to generate", async (req, res) => {
  const month = C.month(req.query.month);
  const ids = [...new Set(String(req.query.contract_ids || "").split(",").map((s) => s.trim()).filter(Boolean))];
  if (!ids.length) throw C.bad("Select the contracts to bill");
  if (ids.length > 500) throw C.bad("Too many contracts in one run (max 500)");
  res.json({ month, contracts: await D.previewDrafts(pool, month, ids) });
});

// POST /runs { month, contract_ids, extras: [{ sos_line_ids, rate, quantity }] }
// extras: each extra SOS service without a rate, as entered on the Before generating page (rate, and
// the quantity to bill).
const run = C.handle("Failed to generate the drafts", async (req, res) => {
  const month = C.month(req.body?.month);
  const ids = Array.isArray(req.body?.contract_ids) ? [...new Set(req.body.contract_ids.map(String))] : [];
  if (!ids.length) throw C.bad("Select the contracts to bill");
  if (ids.length > 500) throw C.bad("Too many contracts in one run (max 500)");
  const raw = Array.isArray(req.body?.extras) ? req.body.extras : [];
  if (raw.length > 1000) throw C.bad("Too many extra services");
  const extras = raw.map((x) => {
    const lineIds = Array.isArray(x?.sos_line_ids) ? [...new Set(x.sos_line_ids.map(String).filter(Boolean))] : [];
    if (!lineIds.length || lineIds.length > 50) throw C.bad("Extra service not found on the SOS");
    const rate = Number(x?.rate);
    if (!Number.isFinite(rate) || rate <= 0 || rate > 10000000) throw C.bad("Each extra service needs a rate more than 0");
    const hasQty = x?.quantity !== undefined && x?.quantity !== null && x?.quantity !== "";
    const quantity = hasQty ? Number(x.quantity) : null;
    if (hasQty && (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100000)) throw C.bad("Each extra service needs a quantity more than 0");
    return { sos_line_ids: lineIds, rate: Math.round(rate * 100) / 100, quantity: hasQty ? Math.round(quantity * 1000) / 1000 : null };
  });
  res.status(201).json(await D.generateDrafts(pool, month, ids, req.user.id, extras));
});

// GET /invoices?status=DRAFT|ISSUED|CANCELLED (comma list)&month&company_id&type&q&show&page&page_size
// show (optional, issued invoices): EMAILED / NOT_EMAILED (an email went out or not), PAID / UNPAID.
const EMAIL_SENT_SQL = "EXISTS (SELECT 1 FROM billing_invoice_shares s WHERE s.billing_invoice_id = bi.id AND s.channel = 'EMAIL' AND s.status = 'SENT')";
const SHOW_SQL = {
  EMAILED: `AND ${EMAIL_SENT_SQL}`,
  NOT_EMAILED: `AND NOT ${EMAIL_SENT_SQL}`,
  PAID: `AND bi.status = 'ISSUED' AND ${PAY.STATUS_SQL} = 'PAID'`,
  UNPAID: `AND bi.status = 'ISSUED' AND ${PAY.STATUS_SQL} <> 'PAID'`,
};
const list = C.handle("Failed to load invoices", async (req, res) => {
  const statuses = String(req.query.status || "DRAFT")
    .split(",")
    .map((s) => C.oneOf(s, "status", ["DRAFT", "ISSUED", "CANCELLED"]));
  const month = C.month(req.query.month, "month", { required: false });
  const range = month ? C.monthRange(month) : null;
  const companyId = C.str(req.query.company_id, "company_id", { max: 20 });
  const type = C.oneOf(req.query.type, "type", TYPES, { required: false });
  const q = C.str(req.query.q, "q", { max: 100 });
  const { page, pageSize, offset } = C.paging(req.query);
  // Customer filter (checkboxes): company_ids=a,b - none = every customer.
  const companyIds = String(req.query.company_ids || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 500);
  const show = C.oneOf(req.query.show, "show", Object.keys(SHOW_SQL), { required: false });
  // Billing invoices only (Brigade invoices, source BRIGADE, have their own screens).
  const where = `bi.source = 'BILLING' AND bi.status IN (?)
      AND (? IS NULL OR (bi.invoice_date >= ? AND bi.invoice_date < ?))
      AND (? IS NULL OR bi.company_id = ?) AND (? IS NULL OR bi.billing_type = ?)
      ${companyIds.length ? "AND bi.company_id IN (?)" : ""}
      ${show ? SHOW_SQL[show] : ""}
      AND (? IS NULL OR c.name LIKE CONCAT('%', ?, '%') OR g.name LIKE CONCAT('%', ?, '%') OR bi.invoice_number LIKE CONCAT('%', ?, '%'))`;
  const params = [statuses, month, range?.start || null, range?.next || null, companyId, companyId, type, type, ...(companyIds.length ? [companyIds] : []), q, q, q, q];
  // Group based contracts are billed in the group's name: shown as the customer.
  const joins = `JOIN companies c ON c.is_active = 1 AND c.id = bi.company_id
       JOIN billing_contracts bc ON bc.id = bi.contract_id
       LEFT JOIN group_name g ON g.id = bc.group_id AND bc.contract_kind = 'GROUP'`;
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM billing_invoices bi ${joins} WHERE ${where}`, params);
  const [rows] = await pool.query(
    `SELECT bi.id, bi.status, bi.invoice_number, DATE_FORMAT(bi.invoice_date, '%Y-%m-%d') AS invoice_date, bi.company_id, COALESCE(TRIM(g.name), c.name) AS customer, c.name AS company_name, g.id IS NOT NULL AS is_group, bi.is_manual,
            bc.contract_code, bi.billing_type, DATE_FORMAT(bi.period_start, '%Y-%m-%d') AS period_start, DATE_FORMAT(bi.period_end, '%Y-%m-%d') AS period_end,
            bi.subtotal, bi.total, bi.advance_adjusted, bi.print_copies,
            IF(bi.status = 'ISSUED', ${PAY.STATUS_SQL}, NULL) AS receivable_status, ${PAY.PAID_SQL} AS paid_amount,
            (SELECT COUNT(*) FROM billing_invoice_lines l WHERE l.invoice_id = bi.id AND l.pricing_basis <> 'FIXED' AND l.quantity = 0 AND l.adjustment_type <> 'MANUAL' AND l.services_planned IS NULL) AS lines_needing_input,
            (SELECT COALESCE(SUM(GREATEST(l.services_planned - l.services_done, 0)), 0) FROM billing_invoice_lines l
              WHERE l.invoice_id = bi.id AND l.services_planned IS NOT NULL) AS service_shortfall,
            (SELECT GROUP_CONCAT(po.po_number ORDER BY po.po_date SEPARATOR ', ') FROM billing_invoice_pos bp JOIN customer_pos po ON po.id = bp.po_id
              WHERE bp.invoice_id = bi.id) AS po_numbers,
            (SELECT JSON_OBJECT('channel', s.channel, 'status', s.status, 'error', s.error_message, 'at', DATE_FORMAT(s.created_at, '%Y-%m-%dT%H:%i:%s'), 'by', u.name)
               FROM billing_invoice_shares s LEFT JOIN users u ON u.id = s.created_by
              WHERE s.billing_invoice_id = bi.id ORDER BY s.created_at DESC LIMIT 1) AS last_shared
       FROM billing_invoices bi
       ${joins}
      WHERE ${where}
      ORDER BY bi.invoice_date DESC, bi.fy DESC, bi.seq DESC, c.name
      LIMIT ? OFFSET ?`,
    [...params, pageSize, offset]
  );
  res.json({
    rows: rows.map((r) => ({
      ...r,
      subtotal: Number(r.subtotal),
      total: Number(r.total),
      advance_adjusted: Number(r.advance_adjusted),
      paid_amount: Number(r.paid_amount),
      print_copies: Number(r.print_copies),
      is_group: Boolean(Number(r.is_group)),
      is_manual: Boolean(Number(r.is_manual)),
      lines_needing_input: Number(r.lines_needing_input),
      service_shortfall: Number(r.service_shortfall),
      po_numbers: r.po_numbers ? r.po_numbers.split(", ") : [],
      last_shared: C.json(r.last_shared, null),
      check: r.status !== "DRAFT" ? null : Number(r.lines_needing_input) ? "ERRORS" : Number(r.service_shortfall) ? "WARNINGS" : "OK",
    })),
    total: Number(total),
    page,
    page_size: pageSize,
  });
});

// GET /invoices/:id
const get = C.handle("Failed to load the invoice", async (req, res) => {
  const inv = await D.loadInvoice(pool, req.params.id);
  delete inv.content;
  // Payments recorded in Billing (not connected to the Accountant Panel for now).
  if (inv.status !== "DRAFT") {
    const pay = await PAY.forInvoice(pool, inv.id);
    inv.collection = pay.summary;
    inv.payments = pay.payments;
  } else {
    inv.collection = null;
    inv.payments = [];
  }
  res.json(inv);
});

// PUT /invoices/:id  (draft)
const save = C.handle("Failed to save the draft", async (req, res) => {
  const inv = await D.saveDraft(pool, req.params.id, req.body || {}, req.user.id);
  delete inv.content;
  res.json(inv);
});

// DELETE /invoices/:id  (draft)
const remove = C.handle("Failed to delete the draft", async (req, res) => {
  const [result] = await pool.query("DELETE FROM billing_invoices WHERE id = ? AND status = 'DRAFT'", [req.params.id]);
  if (!result.affectedRows) {
    const [[exists]] = await pool.query("SELECT status FROM billing_invoices WHERE id = ?", [req.params.id]);
    if (!exists) throw C.notFound("Invoice not found");
    throw C.bad("Only drafts can be deleted");
  }
  res.json({ success: true });
});

// POST /invoices/:id/check
const check = C.handle("Failed to check the invoice", async (req, res) => {
  const result = await D.checkInvoice(pool, req.params.id);
  delete result.invoice;
  res.json(result);
});

// GET /invoices/:id/preview  (PDF marked PREVIEW, no number)
const preview = C.handle("Failed to preview the invoice", async (req, res) => {
  const inv = await D.loadInvoice(pool, req.params.id);
  if (inv.status !== "DRAFT") throw C.bad("Only drafts have a preview - open the issued PDF instead");
  // ?qty_one=1: "Quantity as 1" ticked on the draft
  sendPdf(res, I.buildContent(inv, "", { qtyAsOne: req.query.qty_one === "1" }), "Invoice preview.pdf", { preview: true });
});

// POST /invoices/issue { ids, confirm_warnings }
const issue = C.handle("Failed to issue the invoices", async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
  if (!ids.length) throw C.bad("Select the drafts to issue");
  if (ids.length > 200) throw C.bad("Too many invoices in one go (max 200)");
  // qty_as_one: "Quantity as 1" chosen when issuing (lines print amount x 1); left out = each contract's own setting
  const qtyAsOne = req.body?.qty_as_one === undefined || req.body?.qty_as_one === null ? undefined : C.bool(req.body.qty_as_one);
  const result = await I.issueMany(pool, ids, req, { confirmWarnings: C.bool(req.body?.confirm_warnings), qtyAsOne });
  // Delivered as the customer's billing profile says: emailed to the outlet / customer addresses.
  // Invoices issued together for exactly the same addresses go in one email (one PDF each).
  const emails = await delivery.emailIssuedMany(pool, result.issued.map((it) => it.id), req.user.id);
  for (const it of result.issued) it.email = emails.get(it.id);
  res.json(result);
});

// POST /invoices/manual { contract_id, invoice_date, description, qty_as_one, lines: [{ contract_line_id, quantity } | { item_name, amount, quantity }] }
// A manual (extra, one-off) invoice: made from the contract's prices and issued at once - no draft step.
// Warnings (back-dated, over the PO amount, ...) do not stop it; errors (no valid PO when one is
// required, ...) do, and then nothing is kept.
const manual = C.handle("Failed to generate the invoice", async (req, res) => {
  const id = await D.createManual(pool, req.body || {}, req.user.id);
  let issued;
  try {
    // "Quantity as 1" chosen on the screen: true = each line prints as its amount x 1; false (or left
    // out, as before) = rate x the typed quantity.
    const qtyAsOne = req.body?.qty_as_one === true || req.body?.qty_as_one === "true";
    issued = await I.issueOne(pool, id, req, { confirmWarnings: true, qtyAsOne });
  } catch (err) {
    await pool.query("DELETE FROM billing_invoices WHERE id = ? AND status = 'DRAFT'", [id]);
    throw err;
  }
  issued.email = await delivery.emailIssued(pool, issued.id, req.user.id);
  res.status(201).json({ issued: [issued], failed: [] });
});

// GET /invoices/download?month=2026-11&status=ISSUED&copies=original|print&company_id=&ids=a,b
// All the invoices in ONE PDF: original only, or every print copy set in the profile (print all).
const download = C.handle("Failed to download the invoices", async (req, res) => {
  const month = C.month(req.query.month, "month", { required: false });
  const range = month ? C.monthRange(month) : null;
  const statuses = String(req.query.status || "ISSUED").split(",").map((s) => C.oneOf(s, "status", ["ISSUED", "CANCELLED"]));
  const companyId = C.str(req.query.company_id, "company_id", { max: 20 });
  const ids = String(req.query.ids || "").split(",").map((s) => s.trim()).filter(Boolean);
  const withCopies = C.oneOf(req.query.copies, "copies", ["ORIGINAL", "PRINT"], { fallback: "ORIGINAL" }) === "PRINT";
  const [rows] = await pool.query(
    `SELECT bi.id, bi.invoice_number, bi.status, bi.print_copies, bi.content FROM billing_invoices bi
      WHERE bi.source = 'BILLING' AND bi.status IN (?) AND bi.content IS NOT NULL
        AND (? IS NULL OR (bi.invoice_date >= ? AND bi.invoice_date < ?))
        AND (? IS NULL OR bi.company_id = ?)
        ${ids.length ? "AND bi.id IN (?)" : ""}
      ORDER BY bi.fy, bi.seq
      LIMIT 501`,
    [statuses, month, range?.start || null, range?.next || null, companyId, companyId, ...(ids.length ? [ids] : [])]
  );
  if (!rows.length) throw C.notFound("No issued invoices to download for this selection");
  if (rows.length > 500) throw C.bad("More than 500 invoices - pick a month or a customer");
  // Print copies: invoices set to 0 copies are left out (nothing is printed for them).
  const items = rows
    .map((r) => ({ content: C.json(r.content, null), copies: withCopies ? Number(r.print_copies) : 1, cancelled: r.status === "CANCELLED" }))
    .filter((i) => i.copies > 0);
  if (!items.length) throw C.bad("Print copies are set to 0 for these invoices - nothing to print. Use Print on the invoice to print one by hand.");
  // one invoice: named by its number; several: one combined file for the month / selection
  const name = rows.length === 1
    ? pdfName(rows[0])
    : `Invoices ${month ? C.monthName(range.start) : "selected"}${withCopies ? " (print copies)" : ""}.pdf`;
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.setHeader("X-Invoice-Count", String(rows.length));
  renderBillingInvoicesPdf(items, res, { title: name.replace(/\.pdf$/, "") });
});

// GET /invoices/:id/pdf  (issued: one Original copy from the frozen content)
const pdf = C.handle("Failed to open the invoice", async (req, res) => {
  const [[row]] = await pool.query("SELECT invoice_number, status, content FROM billing_invoices WHERE id = ?", [req.params.id]);
  if (!row) throw C.notFound("Invoice not found");
  if (row.status === "DRAFT") throw C.bad("This invoice is not issued yet - use the preview");
  const content = C.json(row.content, null);
  sendPdf(res, content, pdfName({ ...row, content }), { cancelled: row.status === "CANCELLED" });
});

// POST /invoices/:id/cancel { reason }
const cancel = C.handle("Failed to cancel the invoice", async (req, res) => {
  const reason = C.str(req.body?.reason, "reason", { required: true, max: 500 });
  res.json(await I.cancelIssued(pool, req.params.id, req, reason));
});

module.exports = { due, run, runPreview, list, get, save, remove, check, preview, issue, manual, download, pdf, cancel, sendPdf, pdfName };
