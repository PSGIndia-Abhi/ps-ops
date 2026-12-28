const ExcelJS = require("exceljs");
const { Readable } = require("stream");
const { pool } = require("../../db");
const { v4: uuid } = require("uuid");
const { notifyInvoiceImport } = require("./notifications.service");
const { insertInvoiceTds } = require("./Tds.service");
const { syncInvoiceStatusesSafely } = require("./InvoiceStatus.service");
const { logAudit } = require("./Audit.service");

const MAX_ROWS = 10000;
const MAX_AMOUNT = 9999999999999.99;

function withStatus(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// ---------------------------------------------------------------------------
// Columns the Excel/CSV file may contain. Headers are matched loosely
// (case, spaces and punctuation are ignored) so "Invoice No." works too.
// ---------------------------------------------------------------------------
const COLUMNS = {
  invoice_number: { label: "Invoice No", required: true, aliases: ["invoiceno", "invoicenumber", "invoice", "invno"] },
  customer: { label: "Customer", required: true, aliases: ["customer", "customername", "customerid", "customercode", "companyid", "company"] },
  // Optional and left out of the template: files no longer carry a site. A file that
  // still has the column is checked as before; without it the invoice has no site.
  site: { label: "Site", required: false, template: false, aliases: ["site", "sitename", "siteid"] },
  invoice_date: { label: "Invoice Date", required: true, aliases: ["invoicedate", "date"] },
  due_date: { label: "Due Date", required: false, aliases: ["duedate"] },
  amount: { label: "Amount", required: true, aliases: ["amount", "invoiceamount", "total"] },
  // Optional: the amount before GST, for customers whose TDS is on the taxable value
  // ("Taxable TDS"). Left blank, it is worked out as Amount / 1.18 (see Tds.service.js).
  taxable: {
    label: "Taxable Value",
    required: false,
    aliases: ["taxablevalue", "taxableamount", "taxable", "amountbeforegst", "basicamount", "basicvalue"],
  },
  remarks: { label: "Remarks", required: false, aliases: ["remarks", "notes"] },
};

const normalizeHeader = (v) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

// Turns whatever ExcelJS gives for a cell (text, number, date, rich text, formula) into plain text.
function cellText(value) {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if (Array.isArray(value.richText)) return value.richText.map((r) => r.text).join("").trim();
    if ("result" in value) return cellText(value.result);
    if ("text" in value) return cellText(value.text);
    return "";
  }
  return String(value).trim();
}

async function loadWorksheet(file) {
  const workbook = new ExcelJS.Workbook();
  const isCsv = /\.csv$/i.test(file.originalname || "");
  try {
    if (isCsv) await workbook.csv.read(Readable.from(file.buffer));
    else await workbook.xlsx.load(file.buffer);
  } catch {
    throw withStatus("The file could not be read. Please upload a valid .xlsx or .csv file.");
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw withStatus("The file has no data.");
  return sheet;
}

// Reads the sheet into plain row objects. Row numbers match the row numbers in Excel.
async function parseFile(file) {
  const sheet = await loadWorksheet(file);

  const headerRow = sheet.getRow(1);
  const columnIndex = {};
  headerRow.eachCell((cell, colNumber) => {
    const key = Object.keys(COLUMNS).find((k) => COLUMNS[k].aliases.includes(normalizeHeader(cellText(cell.value))));
    if (key && columnIndex[key] == null) columnIndex[key] = colNumber;
  });

  const missing = Object.keys(COLUMNS).filter((k) => COLUMNS[k].required && columnIndex[k] == null);
  if (missing.length) {
    throw withStatus(
      `The file is missing these columns: ${missing.map((k) => COLUMNS[k].label).join(", ")}. Please use the template.`
    );
  }

  const rows = [];
  for (let r = 2; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const data = {};
    for (const key of Object.keys(COLUMNS)) {
      data[key] = columnIndex[key] == null ? "" : cellText(row.getCell(columnIndex[key]).value);
    }
    if (Object.values(data).every((v) => v === "")) continue; // skip blank rows
    rows.push({ rowNumber: r, ...data });
    if (rows.length > MAX_ROWS) {
      throw withStatus(`The file has more than ${MAX_ROWS} rows. Please split it into smaller files.`);
    }
  }

  if (!rows.length) throw withStatus("The file has no invoice rows.");
  return rows;
}

// Accepts YYYY-MM-DD and DD/MM/YYYY (or DD-MM-YYYY). Returns YYYY-MM-DD or null.
function parseDate(text) {
  let y;
  let m;
  let d;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (match) [, y, m, d] = match;
  else if ((match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text))) [, d, m, y] = match;
  else return null;

  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  const valid = date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d);
  return valid ? date.toISOString().slice(0, 10) : null;
}

function parseAmount(text) {
  const cleaned = text.replace(/[₹,\s]/g, "").replace(/^rs\.?/i, "");
  if (cleaned === "" || !/^-?\d+(\.\d+)?$/.test(cleaned)) return NaN;
  return Number(cleaned);
}

const DATE_HINT = "use DD/MM/YYYY or YYYY-MM-DD";

// ---------------------------------------------------------------------------
// Validation. Every problem found on a row is returned in plain language.
// ---------------------------------------------------------------------------
async function validateRows(rows, user) {
  // Extra spaces inside a name ("NH  Main Store") are ignored when matching customers.
  const lower = (v) => String(v).trim().replace(/\s+/g, " ").toLowerCase();
  const upper = (v) => String(v).trim().toUpperCase();
  // "Makino (COMP24)": a name followed by the customer id in brackets -- the form the preview
  // shows for a name several customers share, and so the form a downloaded upload carries.
  const splitId = (typed) => {
    const m = /^(.*\S)\s*\(\s*([A-Za-z]+\d+)\s*\)$/.exec(String(typed).trim());
    return m ? { name: m[1], id: m[2] } : null;
  };

  // customers -- matched by name/code (as before) OR by id (COMP1, COMP2,
  // ...), whichever the row has. The id is unambiguous, so it's the safer
  // choice for anyone unsure of the exact customer name; the name still
  // works for people who already know it. The display name (the clean name
  // set on the company) is accepted too.
  const typedCustomers = [...new Set(rows.map((r) => String(r.customer || "").trim()).filter(Boolean))];
  const customersById = new Map(); // upper(id) -> customer
  const customersByNameKey = new Map(); // lower(name, display name or code) -> [customer]
  if (typedCustomers.length) {
    // Look up the whole text and, for "Name (ID)", its name and id parts as well.
    const lookups = typedCustomers.flatMap((t) => {
      const parts = splitId(t);
      return parts ? [t, parts.name, parts.id] : [t];
    });
    const lowerVals = [...new Set(lookups.map(lower))];
    const upperVals = [...new Set(lookups.map(upper))];
    // TRIM: some customers are saved with a stray leading/trailing space ("Krupanidhi College
    // Canteen "), which must not stop a name typed without it from matching. The display
    // name (what accountants see on screen) is accepted as well.
    const [customers] = await pool.query(
      `SELECT id, name, display_name, code, is_active FROM companies
        WHERE UPPER(TRIM(id)) IN (?)
           OR LOWER(TRIM(REGEXP_REPLACE(name, '[[:space:]]+', ' '))) IN (?)
           OR LOWER(TRIM(REGEXP_REPLACE(display_name, '[[:space:]]+', ' '))) IN (?)
           OR LOWER(TRIM(REGEXP_REPLACE(code, '[[:space:]]+', ' '))) IN (?)`,
      [upperVals, lowerVals, lowerVals, lowerVals]
    );
    for (const c of customers) {
      customersById.set(upper(c.id), c);
      for (const key of new Set([lower(c.name), lower(c.display_name || ""), lower(c.code || "")])) {
        if (!key) continue;
        if (!customersByNameKey.has(key)) customersByNameKey.set(key, []);
        customersByNameKey.get(key).push(c);
      }
    }
  }

  // Several customers with the same name/code: one is picked instead of failing the row --
  // an active one first, then one with a site in the user's branch, then the oldest
  // (lowest number in its id). `ambiguous` lets the preview show which id was taken.
  const idNumber = (id) => Number(String(id).replace(/\D/g, "")) || Number.MAX_SAFE_INTEGER;
  function pickCustomer(list) {
    return [...list].sort(
      (a, b) =>
        Number(Boolean(b.is_active)) - Number(Boolean(a.is_active)) ||
        Number(customersInBranch.has(b.id)) - Number(customersInBranch.has(a.id)) ||
        idNumber(a.id) - idNumber(b.id) ||
        String(a.id).localeCompare(String(b.id))
    )[0];
  }

  function matchOne(typed) {
    const byId = customersById.get(upper(typed));
    if (byId) return { customer: byId };
    const matches = customersByNameKey.get(lower(typed)) || [];
    const unique = [...new Map(matches.map((c) => [c.id, c])).values()];
    if (unique.length === 0) return null;
    if (unique.length > 1) return { customer: pickCustomer(unique), ambiguous: true };
    return { customer: unique[0] };
  }

  // The whole text first (as always); then, for "Name (ID)", the id (exact customer) and
  // failing that the name alone (the id may belong to a customer that no longer exists).
  function resolveCustomer(typed) {
    const whole = matchOne(typed);
    if (whole) return whole;
    const parts = splitId(typed);
    if (parts) {
      const byId = customersById.get(upper(parts.id));
      if (byId) return { customer: byId };
      const byName = matchOne(parts.name);
      if (byName) return byName;
    }
    return { error: `Customer "${typed}" was not found` };
  }

  // invoice numbers that already exist
  const existing = new Set();
  const numbers = [...new Set(rows.map((r) => r.invoice_number).filter(Boolean))];
  const allCustomerIds = [...new Set([...customersById.values(), ...[...customersByNameKey.values()].flat()].map((c) => c.id))];
  if (allCustomerIds.length && numbers.length) {
    const [found] = await pool.query(
      `SELECT customer_id, invoice_number FROM invoices WHERE customer_id IN (?) AND invoice_number IN (?)`,
      [allCustomerIds, numbers]
    );
    for (const f of found) existing.add(`${f.customer_id}|${lower(f.invoice_number)}`);
  }

  let userBranchId = null;
  if (user.role !== "admin") {
    const [[row]] = await pool.query("SELECT branch_id FROM users WHERE id = ?", [user.id]);
    userBranchId = row?.branch_id || null;
  }

  // Customers with an active site in the user's branch. Only used to choose between several
  // customers with the same name (see pickCustomer); it no longer blocks a row.
  const customersInBranch = new Set();
  if (userBranchId && allCustomerIds.length) {
    const [inBranch] = await pool.query(
      "SELECT DISTINCT company_id FROM sites WHERE is_active = 1 AND company_id IN (?) AND branch_id = ? AND COALESCE(is_active, 1) = 1",
      [allCustomerIds, userBranchId]
    );
    for (const s of inBranch) customersInBranch.add(s.company_id);
  }

  const seenInFile = new Map(); // customerId|invoice -> first row number

  return rows.map((row) => {
    const errors = [];
    const result = {
      ...row, matched_customer_id: null, matched_site_id: null,
      parsed_invoice_date: null, parsed_due_date: null, parsed_amount: null, parsed_taxable: null,
    };

    // required fields and formats
    if (!row.invoice_number) errors.push("Invoice number is required");
    else if (row.invoice_number.length > 100) errors.push("Invoice number is too long (maximum 100 characters)");

    if (!row.customer) errors.push("Customer is required");

    // A blank amount is accepted and saved as a cancelled ₹0 invoice. An amount of 0 is
    // not uploaded (the row is shown as an error).
    if (!row.amount) result.parsed_amount = 0;
    else {
      const amount = parseAmount(row.amount);
      if (Number.isNaN(amount)) errors.push("Invoice amount is not a valid number");
      else if (amount < 0) errors.push("Invoice amount cannot be negative");
      else if (amount === 0) errors.push("Amount is 0, not uploaded");
      else if (amount > MAX_AMOUNT) errors.push("Invoice amount is too large");
      else result.parsed_amount = amount;
    }

    // Taxable value (optional). Ignored on a blank-amount row (that one is saved as Cancelled).
    if (row.taxable && row.amount) {
      const taxable = parseAmount(row.taxable);
      if (Number.isNaN(taxable)) errors.push("Taxable value is not a valid number");
      else if (taxable <= 0) errors.push("Taxable value must be greater than 0");
      else if (result.parsed_amount > 0 && taxable > result.parsed_amount) errors.push("Taxable value cannot be more than the invoice amount");
      else result.parsed_taxable = taxable;
    }

    if (!row.invoice_date) errors.push("Invoice date is required");
    else {
      result.parsed_invoice_date = parseDate(row.invoice_date);
      if (!result.parsed_invoice_date) errors.push(`Invoice date is not valid (${DATE_HINT})`);
    }

    if (row.due_date) {
      result.parsed_due_date = parseDate(row.due_date);
      if (!result.parsed_due_date) errors.push(`Due date is not valid (${DATE_HINT})`);
      else if (result.parsed_invoice_date && result.parsed_due_date < result.parsed_invoice_date) {
        errors.push("Due date cannot be before the invoice date");
      }
    }

    // customer -- resolved from either the name/code or the id typed on the row
    let customer = null;
    let ambiguous = false;
    if (row.customer) {
      const resolved = resolveCustomer(row.customer);
      if (resolved.error) errors.push(resolved.error);
      else if (!resolved.customer.is_active) errors.push("Customer is inactive");
      else {
        customer = resolved.customer;
        ambiguous = Boolean(resolved.ambiguous);
      }
    }
    const customerName = customer ? String(customer.display_name || customer.name).trim() : row.customer;
    // When the name matched several customers, the id that was taken is shown with it.
    result.customer_display = customer && ambiguous ? `${customerName} (${customer.id})` : customerName;

    // Sites are not looked up or checked: a Site column, if the file has one, is shown as typed
    // and the invoice is created without a site.
    result.site_display = row.site;

    // duplicates
    if (customer && row.invoice_number) {
      result.matched_customer_id = customer.id;
      const key = `${customer.id}|${lower(row.invoice_number)}`;
      if (existing.has(key)) errors.push("Duplicate invoice number: this customer already has this invoice");
      if (seenInFile.has(key)) errors.push(`Duplicate invoice number: also used on row ${seenInFile.get(key)} of this file`);
      else seenInFile.set(key, row.rowNumber);
    }

    return { ...result, errors };
  });
}

// ---------------------------------------------------------------------------
// Persisting the preview so it can be re-opened, downloaded and confirmed.
// ---------------------------------------------------------------------------
const joinErrors = (errors) => (errors.length ? errors.join("\n").slice(0, 500) : null);
const splitErrors = (text) => (text ? text.split("\n").filter(Boolean) : []);

// Checks the file and hands back what it found -- nothing is written to the
// database at this point. The rows (raw, as typed) travel back to the browser
// and are sent again with confirmImport() if the accountant clicks Submit;
// only a submitted, re-validated import is ever persisted.
async function createPreview(file, user) {
  const parsed = await parseFile(file);
  const validated = await validateRows(parsed, user);
  const valid = validated.filter((r) => r.errors.length === 0).length;

  return {
    file_name: String(file.originalname).slice(0, 255),
    status: "DRAFT",
    total: validated.length,
    valid,
    errors: validated.length - valid,
    rows: validated.map((r) => ({
      rowNumber: r.rowNumber,
      invoiceNo: r.invoice_number || "",
      customer: r.customer_display || "",
      site: r.site_display || "",
      invoiceDate: r.invoice_date || "",
      dueDate: r.due_date || "",
      amount: r.amount ? r.parsed_amount ?? r.amount : "", // blank stays blank (it is saved as Cancelled), not ₹0
      taxable: r.taxable ? r.parsed_taxable ?? r.taxable : "", // blank: worked out from the amount when needed
      remarks: r.remarks || "",
      status: r.errors.length === 0 ? "valid" : "error",
      imported: false,
      errors: r.errors,
      // The exact raw values typed in the file, sent back unchanged on Submit so the
      // row can be re-checked from scratch rather than trusting anything the browser sends.
      raw: {
        invoice_number: r.invoice_number, customer: r.customer, site: r.site,
        invoice_date: r.invoice_date, due_date: r.due_date, amount: r.amount, taxable: r.taxable, remarks: r.remarks,
      },
    })),
  };
}

async function loadImport(importId, user) {
  const [[imp]] = await pool.query("SELECT * FROM invoice_imports WHERE id = ?", [importId]);
  // Someone else's import looks the same as a missing one.
  if (!imp || (user.role !== "admin" && String(imp.created_by) !== String(user.id))) {
    throw withStatus("Import not found", 404);
  }
  return imp;
}

async function getImport(importId, user) {
  const imp = await loadImport(importId, user);
  const [rows] = await pool.query(
    "SELECT * FROM invoice_import_rows WHERE import_id = ? ORDER BY `row_number`",
    [importId]
  );

  const mapped = rows.map((r) => {
    const raw = typeof r.raw_data === "string" ? JSON.parse(r.raw_data) : r.raw_data || {};
    const errors = splitErrors(r.error_message);
    return {
      rowNumber: r.row_number,
      invoiceNo: raw.invoice_number || "",
      customer: raw.customer || "",
      site: raw.site || "",
      invoiceDate: raw.invoice_date || "",
      dueDate: raw.due_date || "",
      amount: r.invoice_amount == null || !raw.amount ? raw.amount || "" : Number(r.invoice_amount),
      taxable: raw.taxable || "",
      remarks: raw.remarks || "",
      status: r.is_valid ? "valid" : "error",
      imported: Boolean(r.created_invoice_id),
      errors,
    };
  });

  return {
    import_id: imp.id,
    file_name: imp.file_name,
    status: imp.status,
    total: mapped.length,
    valid: mapped.filter((r) => r.status === "valid").length,
    errors: mapped.filter((r) => r.status === "error").length,
    rows: mapped,
  };
}

// The user's recent uploads, newest first (the page shows 5, then all of these under "View all").
async function listImports(user) {
  const [rows] = await pool.query(
    `SELECT id, file_name, status, total_rows, valid_rows, error_rows, created_at, confirmed_at
     FROM invoice_imports WHERE created_by = ? AND status = 'CONFIRMED' ORDER BY created_at DESC LIMIT 500`,
    [user.id]
  );
  return rows.map((r) => ({
    import_id: r.id,
    file_name: r.file_name,
    status: r.status,
    total: r.total_rows,
    valid: r.valid_rows,
    errors: r.error_rows,
    uploaded_at: r.created_at,
    imported_at: r.confirmed_at,
  }));
}

// Removes an upload from the history. Invoices that were already imported from it are NOT touched.
async function deleteImport(importId, user, req = null) {
  const imp = await loadImport(importId, user);
  await pool.query("DELETE FROM invoice_imports WHERE id = ?", [importId]);
  await logAudit(pool, req || { user }, {
    module: "IMPORT",
    action: "IMPORT_DELETED",
    entity_type: "IMPORT",
    entity_id: importId,
    entity_label: imp.file_name,
    summary: `Upload "${imp.file_name}" removed from history (${imp.total_rows || 0} rows; invoices already imported are kept)`,
    details: { status: imp.status, total_rows: imp.total_rows, valid_rows: imp.valid_rows, error_rows: imp.error_rows },
  });
  return { success: true };
}

// ---------------------------------------------------------------------------
// Undo an upload
// ---------------------------------------------------------------------------
// What an undo would touch: the invoices the upload created (still existing), which of them have
// payments recorded, the payments involved, and any invoice a Billing-module bill points to
// (those can never be undone here - the bill would lose its receivable).
async function undoFacts(db, importId, lock = false) {
  const [invoices] = await db.query(
    `SELECT i.id, i.invoice_number
       FROM invoice_import_rows r JOIN invoices i ON i.id = r.created_invoice_id
      WHERE r.import_id = ?${lock ? " FOR UPDATE" : ""}`,
    [importId]
  );
  const ids = invoices.map((i) => i.id);
  if (!ids.length) return { invoices, ids, paid: new Set(), paymentIds: [], paidAmount: 0, billingBlocked: [] };

  const [allocs] = await db.query("SELECT invoice_id, payment_id, allocated_amount FROM payment_allocations WHERE invoice_id IN (?)", [ids]);
  const [billing] = await db.query(
    "SELECT i.invoice_number FROM billing_invoices b JOIN invoices i ON i.id = b.receivable_invoice_id WHERE b.receivable_invoice_id IN (?)",
    [ids]
  );
  return {
    invoices,
    ids,
    paid: new Set(allocs.map((a) => a.invoice_id)),
    paymentIds: [...new Set(allocs.map((a) => a.payment_id))],
    paidAmount: Math.round(allocs.reduce((s, a) => s + Number(a.allocated_amount || 0), 0) * 100) / 100,
    billingBlocked: billing.map((b) => b.invoice_number),
  };
}

const listNumbers = (nums) => nums.slice(0, 10).join(", ") + (nums.length > 10 ? ` and ${nums.length - 10} more` : "");

// For the confirmation box: how many invoices the upload still has and how many have payments.
async function getUndoInfo(importId, user) {
  await loadImport(importId, user);
  const f = await undoFacts(pool, importId);
  return {
    invoices: f.ids.length,
    paid_invoices: f.paid.size,
    unpaid_invoices: f.ids.length - f.paid.size,
    payments: f.paymentIds.length,
    paid_amount: f.paidAmount,
    billing_blocked: f.billingBlocked,
  };
}

// Undoes an upload, all or nothing, in one transaction. mode:
//   "strict" (default) - refused if any invoice has a payment recorded
//   "unpaid"           - deletes only the invoices with no payment; the paid ones (and their payments) stay
//   "all"              - deletes every invoice, its payment allocations and TDS entries, and each payment
//                        left paying nothing else (a payment that also paid invoices outside this upload,
//                        or is tied to a PO advance / billing adjustment, is kept, only unlinked from these)
// Tasks on deleted invoices go with them. An invoice linked to a Billing-module bill blocks every mode.
// The upload leaves the history only when none of its invoices is left.
async function undoImport(importId, user, req = null, mode = "strict") {
  if (!["strict", "unpaid", "all"].includes(mode)) throw withStatus("Unknown undo option");
  const imp = await loadImport(importId, user);
  const connection = await pool.getConnection();
  let result;
  try {
    await connection.beginTransaction();
    const f = await undoFacts(connection, importId, true);

    if (f.billingBlocked.length) {
      throw withStatus(`This upload cannot be undone because some of its invoices are linked to Billing invoices: ${listNumbers(f.billingBlocked)}. Nothing was deleted.`, 409);
    }
    if (mode === "strict" && f.paid.size) {
      const nums = f.invoices.filter((i) => f.paid.has(i.id)).map((i) => i.invoice_number);
      throw withStatus(`Some invoices in this upload have payments recorded: ${listNumbers(nums)}. Nothing was deleted.`, 409);
    }

    const targets = f.invoices.filter((i) => mode !== "unpaid" || !f.paid.has(i.id));
    const targetIds = targets.map((i) => i.id);
    if (mode === "unpaid" && !targetIds.length && f.ids.length) {
      throw withStatus("Every invoice left in this upload has a payment recorded, so there is nothing to delete without payments.", 409);
    }

    let deletedPayments = [];
    if (targetIds.length) {
      if (mode === "all" && f.paymentIds.length) {
        const [before] = await connection.query(
          "SELECT id, payment_number, received_amount FROM payments WHERE id IN (?) FOR UPDATE",
          [f.paymentIds]
        );
        // tds_transactions on these allocations go with them (ON DELETE CASCADE)
        await connection.query("DELETE FROM tds_transactions WHERE invoice_id IN (?)", [targetIds]);
        await connection.query("DELETE FROM payment_allocations WHERE invoice_id IN (?)", [targetIds]);
        await connection.query(
          `DELETE FROM payments
            WHERE id IN (?)
              AND id NOT IN (SELECT payment_id FROM payment_allocations)
              AND id NOT IN (SELECT payment_id FROM customer_po_advances WHERE payment_id IS NOT NULL)
              AND id NOT IN (SELECT payment_id FROM billing_advance_adjustments WHERE payment_id IS NOT NULL)`,
          [f.paymentIds]
        );
        const [left] = await connection.query("SELECT id FROM payments WHERE id IN (?)", [f.paymentIds]);
        const kept = new Set(left.map((p) => p.id));
        deletedPayments = before.filter((p) => !kept.has(p.id));
      }

      await connection.query("DELETE FROM tasks WHERE reference_type = 'INVOICE' AND reference_id IN (?)", [targetIds]);
      // The import rows' FK to invoices has no cascade: unlink them first.
      await connection.query(
        "UPDATE invoice_import_rows SET created_invoice_id = NULL WHERE import_id = ? AND created_invoice_id IN (?)",
        [importId, targetIds]
      );
      await connection.query("DELETE FROM invoices WHERE id IN (?)", [targetIds]);
    }

    const keptInvoices = f.ids.length - targetIds.length;
    if (!keptInvoices) await connection.query("DELETE FROM invoice_imports WHERE id = ?", [importId]);

    const paidNote = deletedPayments.length
      ? `, ${deletedPayments.length} payment${deletedPayments.length === 1 ? "" : "s"} deleted`
      : "";
    await logAudit(connection, req || { user }, {
      module: "IMPORT",
      action: "IMPORT_UNDONE",
      entity_type: "IMPORT",
      entity_id: importId,
      entity_label: imp.file_name,
      source: "IMPORT",
      summary: `Upload "${imp.file_name}" undone (${mode === "unpaid" ? "invoices without payments" : mode === "all" ? "everything, including payments" : "no payments"}): `
        + `${targetIds.length} invoice${targetIds.length === 1 ? "" : "s"} deleted${paidNote}`
        + (keptInvoices ? `, ${keptInvoices} paid invoice${keptInvoices === 1 ? "" : "s"} kept` : ""),
      details: {
        file_name: imp.file_name,
        mode,
        deleted_invoices: targetIds.length,
        kept_invoices: keptInvoices,
        invoice_numbers: targets.slice(0, 300).map((i) => i.invoice_number),
        deleted_payments: deletedPayments.map((p) => ({ payment_number: p.payment_number, amount: Number(p.received_amount) })),
      },
    });

    await connection.commit();
    result = {
      success: true,
      deleted: targetIds.length,
      deleted_payments: deletedPayments.length,
      kept_invoices: keptInvoices,
      removed_from_history: !keptInvoices,
    };
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
  return result;
}

// Re-checks the rows the browser sends back (never trusting its "valid"/"matched" claims)
// and, only now, writes anything to the database: the invoice_imports record, one
// invoice_import_rows row per line (for the audit trail), and the invoices themselves.
// This is the only place any of this data is ever persisted.
async function confirmImport(fileName, submittedRows, user, req = null) {
  if (!Array.isArray(submittedRows) || !submittedRows.length) throw withStatus("There is nothing to submit.");

  const rawRows = submittedRows.map((r, i) => ({ rowNumber: Number(r.rowNumber) || i + 2, ...(r.raw || {}) }));
  const validated = await validateRows(rawRows, user);
  if (!validated.some((r) => r.errors.length === 0)) throw withStatus("There are no valid records to import.");

  const importId = uuid();
  const safeFileName = String(fileName || "invoices.xlsx").slice(0, 255);
  const connection = await pool.getConnection();
  let imported = 0;
  const skipped = [];
  try {
    await connection.beginTransaction();

    // The customers' TDS settings, copied onto each new invoice.
    const customerIds = [...new Set(validated.map((r) => r.matched_customer_id).filter(Boolean))];
    const [companies] = customerIds.length
      ? await connection.query("SELECT id, tds_applicable, tds_rate, tds_basis FROM companies WHERE id IN (?)", [customerIds])
      : [[]];
    const companyById = new Map(companies.map((c) => [c.id, c]));

    const rowValues = [];
    for (const r of validated) {
      let createdInvoiceId = null;
      let isValid = r.errors.length === 0;
      let errorMessage = joinErrors(r.errors);

      if (isValid) {
        const invoiceId = uuid();
        try {
          await connection.query(
            `INSERT INTO invoices
             (id, invoice_number, customer_id, site_id, invoice_date, due_date, invoice_amount, taxable_amount, pending_amount, status, remarks, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              invoiceId, r.invoice_number, r.matched_customer_id, r.matched_site_id, r.parsed_invoice_date, r.parsed_due_date,
              // A blank amount in the file is saved as a cancelled invoice (0 never gets here).
              r.parsed_amount, r.parsed_taxable, r.parsed_amount, r.parsed_amount > 0 ? "PENDING" : "CANCELLED", r.remarks || null, user.id,
            ]
          );
          await insertInvoiceTds(connection, invoiceId, companyById.get(r.matched_customer_id), r.parsed_amount, r.parsed_taxable);
          createdInvoiceId = invoiceId;
          imported += 1;
        } catch (err) {
          if (err.code !== "ER_DUP_ENTRY") throw err;
          // Someone created the same invoice after the file was checked: keep the row, but show why it was skipped.
          isValid = false;
          errorMessage = "Duplicate invoice number: this customer already has this invoice";
          skipped.push({ rowNumber: r.rowNumber, invoiceNo: r.invoice_number, errors: [errorMessage] });
        }
      }

      rowValues.push([
        uuid(), importId, r.rowNumber,
        JSON.stringify({
          invoice_number: r.invoice_number,
          customer: r.customer_display, customer_id: r.customer,
          site: r.site_display, site_id: r.site,
          invoice_date: r.invoice_date, due_date: r.due_date, amount: r.amount, taxable: r.taxable, remarks: r.remarks,
        }),
        r.customer_display || null, r.matched_customer_id, r.site_display || null, r.matched_site_id,
        r.invoice_number || null, r.parsed_invoice_date, r.parsed_due_date, r.parsed_amount,
        isValid ? 1 : 0, errorMessage, createdInvoiceId,
      ]);
    }

    await connection.query(
      `INSERT INTO invoice_imports (id, file_name, status, total_rows, valid_rows, error_rows, created_by, confirmed_at)
       VALUES (?, ?, 'CONFIRMED', ?, ?, ?, ?, NOW())`,
      [importId, safeFileName, validated.length, imported, validated.length - imported, user.id]
    );
    for (let i = 0; i < rowValues.length; i += 500) {
      await connection.query(
        `INSERT INTO invoice_import_rows
         (id, import_id, \`row_number\`, raw_data, customer_name, matched_customer_id, site_name, matched_site_id,
          invoice_number, invoice_date, due_date, invoice_amount, is_valid, error_message, created_invoice_id)
         VALUES ?`,
        [rowValues.slice(i, i + 500)]
      );
    }

    // One entry for the whole file. Each invoice's own history finds it through its import row.
    await logAudit(connection, req || { user }, {
      module: "IMPORT",
      action: "INVOICES_IMPORTED",
      entity_type: "IMPORT",
      entity_id: importId,
      entity_label: safeFileName,
      source: "IMPORT",
      summary: `${validated.length} rows · ${imported} invoices created · ${validated.length - imported} failed`,
      details: {
        file_name: safeFileName,
        total_rows: validated.length,
        imported,
        failed: validated.length - imported,
        skipped: skipped.slice(0, 50),
      },
    });

    await connection.commit();
    await syncInvoiceStatusesSafely(); // invoices imported with a past due date are stored as OVERDUE right away
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }

  notifyInvoiceImport({
    userId: user.id, importId, fileName: safeFileName,
    total: validated.length, imported, errors: validated.length - imported,
  }).catch((err) => console.error("Invoice import notification failed:", err));

  return { success: true, imported, skipped, import_id: importId };
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------
// A cell starting with = + - @ could run as a formula when the CSV is opened in Excel.
const csvCell = (v) => {
  let text = String(v ?? "");
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

async function buildErrorRowsCsv(importId, user) {
  const data = await getImport(importId, user);
  const hasSite = data.rows.some((r) => r.site); // the Site column only appears when the file had one
  const hasTaxable = data.rows.some((r) => r.taxable); // likewise the Taxable Value column
  const header = [
    "Row", "Invoice No", "Customer", ...(hasSite ? ["Site"] : []), "Invoice Date", "Due Date", "Amount",
    ...(hasTaxable ? ["Taxable Value"] : []), "Error Reason",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const r of data.rows.filter((row) => row.status === "error")) {
    lines.push(
      [
        r.rowNumber, r.invoiceNo, r.customer, ...(hasSite ? [r.site] : []), r.invoiceDate, r.dueDate, r.amount,
        ...(hasTaxable ? [r.taxable] : []), r.errors.join("; "),
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return { fileName: `${data.file_name.replace(/\.[^.]+$/, "")}-errors.csv`, content: `﻿${lines.join("\r\n")}\r\n` };
}

// The original file is never stored, so the download is rebuilt from the saved rows: the template's
// columns (plus Site when the file had one), then the row's Status and Error Reason.
// only = "all" | "unpaid": instead, just the rows whose invoices a delete with that option would remove
// (the page downloads this as a backup right before deleting): every invoice still left from the
// upload, or only those with no payment recorded.
async function buildUploadedFile(importId, user, only = null) {
  if (only && !["all", "unpaid"].includes(only)) throw withStatus("Unknown download option");
  const data = await getImport(importId, user);
  if (only) {
    const f = await undoFacts(pool, importId);
    const targetIds = f.ids.filter((id) => only === "all" || !f.paid.has(id));
    const [linked] = targetIds.length
      ? await pool.query(
        "SELECT `row_number` FROM invoice_import_rows WHERE import_id = ? AND created_invoice_id IN (?)",
        [importId, targetIds]
      )
      : [[]];
    const keep = new Set(linked.map((r) => r.row_number));
    data.rows = data.rows.filter((r) => keep.has(r.rowNumber));
  }
  const hasSite = data.rows.some((r) => r.site);
  const columns = [
    { header: "Invoice No", key: "invoiceNo" },
    { header: "Customer", key: "customer" },
    ...(hasSite ? [{ header: "Site", key: "site" }] : []),
    { header: "Invoice Date", key: "invoiceDate" },
    { header: "Due Date", key: "dueDate" },
    { header: "Amount", key: "amount" },
    { header: "Taxable Value", key: "taxable" },
    { header: "Remarks", key: "remarks" },
    { header: "Status", key: "status" },
    { header: "Error Reason", key: "errorReason", width: 50 },
  ];

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Invoices");
  sheet.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width || 20 }));
  sheet.getRow(1).font = { bold: true };
  for (const r of data.rows) {
    sheet.addRow({
      ...r,
      status: only ? "Deleted" : r.imported ? "Imported" : "Error",
      errorReason: only ? "" : r.errors.join("; "),
    });
  }

  const baseName = data.file_name.replace(/\.[^.]+$/, "") || "invoices";
  return { fileName: `${baseName}${only ? "-deleted" : ""}.xlsx`, buffer: await workbook.xlsx.writeBuffer() };
}

async function buildTemplate() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Invoices");
  sheet.columns = Object.values(COLUMNS).filter((c) => c.template !== false).map((c) => ({ header: c.label, width: 20 }));
  sheet.getRow(1).font = { bold: true };
  return workbook.xlsx.writeBuffer();
}

module.exports = {
  createPreview, getImport, listImports, deleteImport, getUndoInfo, undoImport, confirmImport,
  buildErrorRowsCsv, buildUploadedFile, buildTemplate,
};
