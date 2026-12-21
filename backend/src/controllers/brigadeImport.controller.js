// Brigade bulk import (Brigade panel -> Import): existing work from the client's
// Excel tracker into BestServe, with the invoice report (Vyapar "Sale Report") alongside.
//
//   POST /api/brigade/import/check   files + mapping -> report (nothing saved)
//   POST /api/brigade/import         files + mapping -> starts the import, returns its id
//   GET  /api/brigade/import/history                 -> recent imports (progress, counts)
//   POST /api/brigade/import/:id/undo                -> removes everything one import made
//
// Files: "file" = the status tracker (one sheet per property), "invoices" = the invoice report
// (optional). Each sheet is mapped to a property, its site and a requested-by contact (guessed
// from the sheet name when possible).
//
// Only clean ("Ready") rows are imported. Every row with something wrong goes to Import fixes
// (brigade_import_held) with its reasons, exactly as it was in the Excel. Rows are grouped by PO:
// when one row of a PO is wrong, the whole PO waits - all its rows and its invoices. A PO is
// held when: a row has an error, a row has no PO value, the same flat + PO is in two properties,
// it is billed twice (two invoices with the same amount), its invoices do not add up to the PO
// value, the Bill Value column and the invoice report disagree, or an invoice row is wrong.
//
// Per Ready flat row:
//   - completed services -> one booking (+ brigade_booking_details with the Excel amounts and the
//     PO) and one COMPLETED job + COMPLETED visit per service;
//   - services still to do -> one Pending flat (brigade_flat_requests + services).
// Per Ready PO: the PO (customer_pos, source BRIGADE) with its value = the sum of its rows' PO
// values, and its invoices from the report saved as RECORDS (billing_invoices, source BRIGADE,
// content.imported = true): no number is generated, no PDF, nothing in the Accountant Panel. The
// PO's completed services go on its (latest) invoice, so they count as invoiced and the PO
// balance goes down by what was billed.
// Rows are written the way bookings.controller / brigade.controller write them, but without
// notifications and without the photo rule (this is past work).
// Tables: database/brigade/07_brigade_imports.sql, 09_brigade_import_fixes.sql.

const multer = require("multer");
const { v4: uuid } = require("uuid");
const { pool } = require("../../db");
const { readWorkbook, readInvoiceReport, poFromOrder } = require("../services/brigadeImport.service");
const { BRIGADE_GROUP_NAME, BRIGADE_SERVICE_TYPE } = require("../services/brigade.service");

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: 2 } });
const OPEN_JOB_STATUSES = new Set(["CREATED", "NOT_STARTED", "IN_PROGRESS", "PAUSED"]);
const PO_SOURCE = "Imported from Excel";
const MONEY_TOLERANCE = 1; // ₹ - amounts closer than this are the same
// Runs going on in THIS server process. A run still marked RUNNING that is not here and started
// long ago was cut off (the server restarted): it is marked FAILED so it can be undone.
const ACTIVE_RUNS = new Set();
const STALE_RUN_HOURS = 3;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendError(res, err, fallback) {
  if (err?.status) return res.status(err.status).json({ error: err.message });
  if (err?.code === "ER_NO_SUCH_TABLE") {
    return res.status(503).json({ error: "Import is not set up yet - run database/brigade/07_brigade_imports.sql and 09_brigade_import_fixes.sql" });
  }
  console.error(fallback, err);
  return res.status(500).json({ error: fallback });
}

// multer for the status Excel ("file") and the invoice report ("invoices"), with readable errors.
function acceptFile(req, res, next) {
  upload.fields([{ name: "file", maxCount: 1 }, { name: "invoices", maxCount: 1 }])(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "File is too large (max 10 MB)" });
    return res.status(400).json({ error: "Invalid upload. Send the Excel in the 'file' field and the invoice report in 'invoices'." });
  });
}

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const poKey = (s) => String(s ?? "").trim().toLowerCase();
const sameMoney = (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < MONEY_TOLERANCE;
const inr = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/* ------------------------------------------------------------------ */
/* Properties, sites and contacts the sheets can be mapped to          */
/* ------------------------------------------------------------------ */

async function loadOptions(db) {
  const [rows] = await db.query(
    `SELECT co.id AS company_id, co.name AS company_name, co.code AS company_code,
            s.id AS site_id, s.name AS site_name, s.address, s.city, s.state, s.branch_id
     FROM companies co
     JOIN group_name g ON g.id = co.group_id
     LEFT JOIN sites s ON s.company_id = co.id AND s.is_active = 1
     WHERE g.name = ? AND co.is_active = 1
     ORDER BY co.name ASC, s.name ASC`,
    [BRIGADE_GROUP_NAME]
  );
  const siteIds = rows.map((r) => r.site_id).filter(Boolean);
  const [contacts] = siteIds.length
    ? await db.query(
        "SELECT id, name, phone, company_id AS site_id FROM contacts WHERE company_id IN (?) AND is_active = 1 ORDER BY name ASC",
        [siteIds]
      )
    : [[]];

  const byCompany = new Map();
  for (const r of rows) {
    if (!byCompany.has(r.company_id)) {
      byCompany.set(r.company_id, { id: r.company_id, name: r.company_name, code: r.company_code, sites: [] });
    }
    if (r.site_id) {
      byCompany.get(r.company_id).sites.push({
        id: r.site_id,
        name: r.site_name,
        branch_id: r.branch_id,
        address: [r.address, r.city, r.state].map((x) => (x || "").trim()).filter(Boolean).join(", "),
        contacts: contacts.filter((c) => String(c.site_id) === String(r.site_id)).map((c) => ({ id: c.id, name: c.name, phone: c.phone })),
      });
    }
  }
  return [...byCompany.values()];
}

// Sheet "El Dorado" -> property "Brigade Eldorado"; one site / one contact is picked when it is the only one.
function guessMapping(sheetName, options) {
  const key = norm(sheetName);
  const company = options.find((c) => {
    const name = norm(c.name).replace(/^brigade/, "");
    return name && key && (name === key || name.includes(key) || key.includes(name));
  });
  if (!company) return { company_id: "", site_id: "", contact_id: "", skip: false };
  const site = company.sites.length === 1 ? company.sites[0] : null;
  const contact = site && site.contacts.length === 1 ? site.contacts[0] : null;
  return { company_id: company.id, site_id: site?.id || "", contact_id: contact?.id || "", skip: false };
}

function readMapping(raw) {
  if (!raw) return {};
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    throw new HttpError(400, "Invalid sheet mapping");
  }
}

/** PO numbers written in a PO cell, also when it is wrong ("4500072725/#4500074776" -> both). */
function poNumbersIn(raw) {
  return String(raw ?? "")
    .split(/[/,;&\s]+/)
    .map((s) => s.replace(/^#+/, "").trim())
    .filter((s) => s && !/^(pending|yet|to|not|received|na)$/i.test(s));
}

/** "BSBR26-27/274" -> { fy: "26-27", seq: 274 }; other shapes -> nulls. */
function numberParts(number) {
  const m = String(number).match(/(\d{2}-\d{2})\/(\d+)$/);
  return m ? { fy: m[1], seq: Number(m[2]) } : { fy: null, seq: null };
}

/* ------------------------------------------------------------------ */
/* Check: workbook + invoice report + mapping -> plan + report         */
/* ------------------------------------------------------------------ */

/**
 * Reads both files, matches them to the database and sorts every row into Ready or Needs fixing.
 * Returns { plan, pos, invoices, held, report } - only `report` goes back to the browser.
 */
async function buildPlan(db, buffer, mappingInput, user, reportBuffer = null) {
  const { sheets } = await readWorkbook(buffer);
  const invoiceReport = reportBuffer ? await readInvoiceReport(reportBuffer) : null;
  const options = await loadOptions(db);
  const issues = [];
  const sheetReports = [];

  const [bhkRows] = await db.query("SELECT name FROM brigade_bhk_types WHERE is_active = 1");
  const bhkMaster = new Set(bhkRows.map((r) => r.name));
  const [[userRow]] = await db.query("SELECT branch_id FROM users WHERE id = ?", [user.id]);

  // Resolve every project sheet's mapping first, so the database reads below cover all mapped properties.
  const mapped = [];
  for (const sheet of sheets) {
    if (!sheet.isProject) {
      sheetReports.push({ name: sheet.name, is_project: false, reason: sheet.reason });
      continue;
    }
    const given = mappingInput[sheet.name];
    const m = given ? { company_id: given.company_id || "", site_id: given.site_id || "", contact_id: given.contact_id || "", skip: Boolean(given.skip) } : guessMapping(sheet.name, options);
    const company = options.find((c) => String(c.id) === String(m.company_id));
    const site = company?.sites.find((s) => String(s.id) === String(m.site_id));
    const contact = site?.contacts.find((c) => String(c.id) === String(m.contact_id));
    let mappingError = "";
    if (!m.skip) {
      if (!company) mappingError = "Choose the Brigade property for this sheet";
      else if (!site) mappingError = "Choose the property site for this sheet";
      else if (!contact) mappingError = "Choose the requested-by contact for this sheet";
      else if (!site.branch_id && !userRow?.branch_id) mappingError = "This site has no branch - set the branch on the site first";
    }
    mapped.push({ sheet, m, company, site, contact, mappingError, guessed: !given });
  }

  const companyIds = [...new Set(mapped.filter((x) => !x.m.skip && x.company).map((x) => x.company.id))];
  const prices = new Map();
  const existingDone = new Set();
  const openJobs = new Set();
  const pendingFlats = new Set(); // flats with a Pending request made in the app (not by an import)
  const importedRows = new Set(); // company|sheet|row of Excel rows already brought in as a request
  if (companyIds.length) {
    const [priceRows] = await db.query(
      "SELECT company_id, bhk, sub_service, price FROM brigade_prices WHERE flat_id IS NULL AND company_id IN (?)",
      [companyIds]
    );
    for (const p of priceRows) prices.set(`${p.company_id}|${p.bhk}|${p.sub_service}`, Number(p.price));
    const [jobRows] = await db.query(
      `SELECT bd.company_id, bd.flat_number, j.sub_service, j.status,
              DATE_FORMAT(COALESCE(j.completed_at, j.start_date), '%Y-%m-%d') AS d
       FROM jobs j JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
       WHERE j.status <> 'CANCELED' AND bd.company_id IN (?)`,
      [companyIds]
    );
    for (const j of jobRows) {
      if (j.status === "COMPLETED") existingDone.add(`${j.company_id}|${j.flat_number}|${j.sub_service}|${j.d || ""}`);
      if (OPEN_JOB_STATUSES.has(j.status)) openJobs.add(`${j.company_id}|${j.flat_number}|${j.sub_service}`);
    }
    const [reqRows] = await db.query(
      "SELECT company_id, flat_number, status, notes FROM brigade_flat_requests WHERE status <> 'CANCELED' AND company_id IN (?)",
      [companyIds]
    );
    for (const r of reqRows) {
      const from = importedRowOf(r.notes);
      if (from) importedRows.add(`${r.company_id}|${from.sheet}|${from.row}`);
      else if (r.status === "PENDING") pendingFlats.add(`${r.company_id}|${r.flat_number}`);
    }
  }
  // Brigade POs already saved, and invoice numbers already in BestServe.
  const [poRows] = await db.query("SELECT id, po_number, brigade_po_key, po_amount FROM customer_pos WHERE source = 'BRIGADE'");
  const savedPos = new Map(poRows.map((p) => [p.brigade_po_key, p]));
  const savedInvoices = new Map();
  if (invoiceReport?.invoices.length) {
    const [invRows] = await db.query(
      `SELECT i.invoice_number, i.status, i.total, p.brigade_po_key
         FROM billing_invoices i
         LEFT JOIN billing_invoice_pos ip ON ip.invoice_id = i.id
         LEFT JOIN customer_pos p ON p.id = ip.po_id
        WHERE i.invoice_number IN (?)`,
      [invoiceReport.invoices.map((x) => x.number)]
    );
    for (const r of invRows) savedInvoices.set(r.invoice_number.toLowerCase(), r);
  }
  const savedInvoiced = new Map();
  if (invoiceReport?.invoices.length) {
    const [rows] = await db.query(
      `SELECT p.brigade_po_key AS po, COALESCE(SUM(i.total), 0) AS total
         FROM billing_invoices i
         JOIN billing_invoice_pos ip ON ip.invoice_id = i.id
         JOIN customer_pos p ON p.id = ip.po_id AND p.source = 'BRIGADE'
        WHERE i.source = 'BRIGADE' AND i.status = 'ISSUED'
        GROUP BY p.brigade_po_key`
    );
    for (const r of rows) savedInvoiced.set(r.po, Number(r.total) || 0);
  }

  /* ---- 1. every row of every mapped sheet, with its own problems ---- */
  const records = []; // one per Excel row with a flat number
  const flatSheets = new Map(); // company|flat -> first sheet, to catch a flat in two sheets of one property
  let blocking = 0; // sheet mapping errors: nothing is imported until they are chosen
  for (const { sheet, m, company, site, contact, mappingError, guessed } of mapped) {
    const report = {
      name: sheet.name,
      is_project: true,
      mapping: m,
      guessed,
      flats: sheet.flats.length,
      ready_rows: 0,
      held_rows: 0,
      completed: 0,
      pending_flats: 0,
      pending_services: 0,
      already: 0,
      nothing_to_import: 0,
      notes: sheet.notes,
      errors: 0,
      warnings: 0,
    };
    sheetReports.push(report);
    if (m.skip) {
      report.skipped = true;
      continue;
    }
    if (mappingError) {
      blocking++;
      issues.push({ sheet: sheet.name, row: null, flat: null, level: "error", blocking: true, message: mappingError });
      report.errors++;
      continue;
    }
    for (const i of sheet.issues) if (i.level === "warning") issues.push(i);
    report.warnings = sheet.issues.filter((i) => i.level === "warning").length;

    const flatByRow = new Map(sheet.flats.map((f) => [f.row, f]));
    const rowNumbers = Object.keys(sheet.cells).map(Number).sort((a, b) => a - b);
    for (const rowNo of rowNumbers) {
      const f = flatByRow.get(rowNo) || null;
      const rec = {
        sheet, report, company, site, contact, row: rowNo, f,
        flat: f?.flat || String(sheet.cells[rowNo][sheet.columns.flat - 1] ?? "").trim(),
        poCell: sheet.columns.po ? String(sheet.cells[rowNo][sheet.columns.po - 1] ?? "").trim() : "",
        problems: sheet.issues.filter((i) => i.level === "error" && i.row === rowNo).map((i) => ({ column: i.column ?? null, message: i.message })),
        completed: [],
        pending: [],
      };
      records.push(rec);
      if (!f || rec.problems.length) continue;
      const problem = (message, column = null) => rec.problems.push({ column, message });

      const flatKey = `${company.id}|${f.flat}`;
      if (flatSheets.has(flatKey) && flatSheets.get(flatKey) !== sheet.name) {
        problem(`Flat ${f.flat} is also in sheet "${flatSheets.get(flatKey)}" for the same property - keep one row`, sheet.columns.flat);
        continue;
      }
      flatSheets.set(flatKey, sheet.name);

      const hasPending = f.services.some((s) => s.status === "pending");
      if (f.bhk && !bhkMaster.has(f.bhk)) {
        problem(`BHK "${f.bhk}" is not in the BHK list - add it in Prices & BHK`, sheet.columns.bhk);
        continue;
      }
      if (!f.bhk && hasPending) {
        problem("BHK is empty - it is needed for the services still to do", sheet.columns.bhk);
        continue;
      }
      const warn = (message) => issues.push({ sheet: sheet.name, row: f.row, flat: f.flat, level: "warning", message });
      if (!f.bhk) warn("BHK is empty - imported without BHK");

      // Price-list price; for a service counted in points (Electrical Shifting / Chipping) the list
      // holds the price of one point, so it is multiplied by the No. of points on the row.
      const priceOf = (service, count = null) => {
        const unit = prices.get(`${company.id}|${f.bhk}|${service}`);
        if (unit === undefined || unit === null) return null;
        return count && count > 0 ? unit * count : unit;
      };
      for (const s of f.services.filter((x) => x.status === "completed")) {
        if (existingDone.has(`${company.id}|${f.flat}|${s.service}|${s.date || ""}`)) {
          report.already++;
          continue;
        }
        const amount = s.amount ?? priceOf(s.service, s.count);
        if (amount === null) {
          problem(`${s.service}: no amount in the Excel and no price in Prices & BHK`, s.amountCol || null);
          continue;
        }
        rec.completed.push({ ...s, amount: round2(amount) });
      }

      rec.alreadyIn = importedRows.has(`${company.id}|${sheet.name}|${f.row}`);
      if (rec.alreadyIn) {
        // this row's Pending request came in with an earlier import
      } else if (hasPending && pendingFlats.has(flatKey)) {
        warn("Already waiting in Pending - the services still to do were not added");
      } else {
        for (const s of f.services.filter((x) => x.status === "pending")) {
          if (openJobs.has(`${company.id}|${f.flat}|${s.service}`)) {
            warn(`${s.service}: already booked and not finished - not added to Pending`);
            continue;
          }
          const price = s.amount ?? priceOf(s.service, s.count);
          if (price === null) warn(`${s.service}: no price - add it in Prices & BHK before scheduling`);
          rec.pending.push({ ...s, amount: price === null ? null : round2(price) });
        }
      }
    }
  }

  /* ---- 2. group the rows by PO (a row whose PO cell is wrong joins every PO written in it) ---- */
  const parent = new Map();
  const find = (k) => {
    while (parent.get(k) !== k) {
      parent.set(k, parent.get(parent.get(k)));
      k = parent.get(k);
    }
    return k;
  };
  const union = (a, b) => {
    for (const k of [a, b]) if (!parent.has(k)) parent.set(k, k);
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  records.forEach((rec, i) => {
    const node = `r${i}`;
    union(node, node);
    rec.poKeys = rec.f?.poNumber ? [poKey(rec.f.poNumber)] : poNumbersIn(rec.poCell).map(poKey);
    for (const k of rec.poKeys) union(node, `p:${k}`);
  });
  const invoices = invoiceReport?.invoices || [];
  for (const inv of invoices) if (inv.po && parent.has(`p:${poKey(inv.po)}`)) inv.group = find(`p:${poKey(inv.po)}`);

  const groups = new Map();
  records.forEach((rec, i) => {
    const g = find(`r${i}`);
    if (!groups.has(g)) groups.set(g, { id: g, records: [], invoices: [], problems: [] });
    groups.get(g).records.push(rec);
    rec.group = groups.get(g);
  });
  for (const inv of invoices) if (inv.group) groups.get(inv.group).invoices.push(inv);

  /* ---- 3. PO checks ---- */
  for (const g of groups.values()) {
    const keys = [...new Set(g.records.flatMap((r) => r.poKeys))];
    g.keys = keys;
    if (!keys.length) continue; // a row without a PO: only its own problems count
    const flatsRows = g.records.filter((r) => r.f);
    const poNumber = g.records.find((r) => r.f?.poNumber)?.f.poNumber || keys[0];
    g.poNumber = poNumber;
    const gp = (message) => g.problems.push({ column: null, message });
    if (keys.length > 1) gp(`The PO cell has more than one PO (${keys.join(", ")}) - these POs are held together`);

    for (const r of flatsRows) {
      if (r.f.poValue === null || r.f.poValue === undefined) r.problems.push({ column: r.sheet.columns.poValue, message: `PO ${poNumber} has no PO value on this row` });
    }
    // The same flat + PO in two properties
    const byFlat = new Map();
    for (const r of flatsRows) (byFlat.get(r.f.flat) || byFlat.set(r.f.flat, []).get(r.f.flat)).push(r);
    for (const [flat, rs] of byFlat) {
      const props = [...new Set(rs.map((r) => r.sheet.name))];
      if (props.length > 1) for (const r of rs) r.problems.push({ column: r.sheet.columns.flat, message: `Flat ${flat} with PO ${poNumber} is in ${props.join(" and ")} - keep it in one property` });
    }

    // The same flat + PO on two rows of a sheet: usually the same work typed twice (or one job split over
    // two rows with the PO value repeated), which would double the PO. Held so someone decides.
    for (const [flat, rs] of byFlat) {
      const bySheet = new Map();
      for (const r of rs) (bySheet.get(r.sheet.name) || bySheet.set(r.sheet.name, []).get(r.sheet.name)).push(r);
      for (const list of bySheet.values()) {
        if (list.length < 2) continue;
        const rows = list.map((r) => r.row).join(", ");
        for (const r of list) {
          r.problems.push({
            column: r.sheet.columns.poValue || r.sheet.columns.flat,
            message: `Flat ${flat} and PO ${poNumber} are on ${list.length} rows (${rows}) - if it is the same work, clear the PO value on one row or leave the repeat row out`,
          });
        }
      }
    }

    const poAmount = round2(flatsRows.reduce((t, r) => t + (Number(r.f.poValue) || 0), 0));
    g.poAmount = poAmount;
    const saved = savedPos.get(poKey(poNumber));
    g.savedPo = saved || null;
    if (saved && saved.po_amount !== null && !sameMoney(saved.po_amount, poAmount)) {
      gp(`PO ${poNumber} is already saved in BestServe with value ${inr(saved.po_amount)}; the sheet adds up to ${inr(poAmount)}`);
    }

    if (!invoiceReport) continue;
    const live = g.invoices.filter((x) => !x.cancelled);
    const liveTotal = round2(live.reduce((t, x) => t + x.total, 0));
    for (const inv of g.invoices) {
      if (inv.problems.length) gp(`Invoice ${inv.number} (report row ${inv.row}): ${inv.problems.map((p) => p.message).join("; ")}`);
      const already = savedInvoices.get(inv.number.toLowerCase());
      if (already) {
        if (already.brigade_po_key === poKey(poNumber) && sameMoney(already.total, inv.total)) inv.already = true;
        else gp(`Invoice ${inv.number} is already in BestServe ${already.brigade_po_key ? `on PO ${already.brigade_po_key}` : ""} with ${inr(already.total)}`);
      }
    }
    const byAmount = new Map();
    for (const x of live) (byAmount.get(round2(x.total)) || byAmount.set(round2(x.total), []).get(round2(x.total))).push(x);
    for (const [amount, list] of byAmount) {
      if (list.length > 1) gp(`Billed ${list.length === 2 ? "twice" : `${list.length} times`}? ${list.map((x) => x.number).join(", ")} are ${list.length === 2 ? "both" : "all"} ${inr(amount)} on PO ${poNumber}`);
    }
    if (live.length && !sameMoney(liveTotal, poAmount)) {
      gp(`Invoiced ${inr(liveTotal)} (${live.map((x) => x.number).join(", ")}) but the PO value is ${inr(poAmount)}`);
    }
    // Bill Value (sheets that have the column) must agree with the invoice report.
    const billRows = flatsRows.filter((r) => r.sheet.hasBillValue);
    if (billRows.length) {
      const billed = billRows.filter((r) => r.f.billValue !== null && r.f.billValue !== undefined);
      const billTotal = round2(billed.reduce((t, r) => t + r.f.billValue, 0));
      if (billed.length && !live.length) gp(`Bill Value ${inr(billTotal)} is filled but the invoice report has no invoice for PO ${poNumber}`);
      else if (!billed.length && live.length) gp(`The invoice report has ${live.map((x) => x.number).join(", ")} for PO ${poNumber} but Bill Value is empty`);
      else if (billed.length && !sameMoney(billTotal, liveTotal)) gp(`Bill Value ${inr(billTotal)} differs from the invoices ${inr(liveTotal)} for PO ${poNumber}`);
    }
    g.live = live;
  }

  /* ---- 4. Ready or held ---- */
  const held = [];
  const plan = [];
  const pos = [];
  const readyInvoices = [];
  const heldGroups = new Set();
  for (const g of groups.values()) {
    const bad = g.problems.length || g.records.some((r) => r.problems.length);
    if (!bad) continue;
    heldGroups.add(g);
    const firstBad = g.records.find((r) => r.problems.length);
    for (const r of g.records) {
      const problems = [...r.problems, ...g.problems];
      if (!problems.length) problems.push({ column: null, message: `Held with PO ${g.poNumber}: row ${firstBad.row} of ${firstBad.sheet.name} needs fixing` });
      r.report.held_rows++;
      for (const p of problems) issues.push({ sheet: r.sheet.name, row: r.row, flat: r.flat, level: "error", message: p.message });
      held.push({
        kind: "ROW", sheet: r.sheet.name, company_id: r.company.id, site_id: r.site.id, contact_id: r.contact.id,
        excel_row: r.row, flat_number: String(r.flat || "").slice(0, 20) || null, po_number: (r.f?.poNumber || r.poCell || "").slice(0, 100) || null,
        invoice_number: null, headers: r.sheet.headers, cells: r.sheet.cells[r.row], problems,
      });
    }
  }
  const heldInvoice = (inv, extra) => {
    const problems = [...inv.problems, ...extra];
    for (const p of problems) issues.push({ sheet: invoiceReport.sheet, row: inv.row, flat: null, level: "error", message: `Invoice ${inv.number}: ${p.message}` });
    held.push({
      kind: "INVOICE", sheet: invoiceReport.sheet, company_id: null, site_id: null, contact_id: null,
      excel_row: inv.row, flat_number: null, po_number: (inv.order || "").slice(0, 100) || null, invoice_number: inv.number.slice(0, 30),
      headers: invoiceReport.headers, cells: inv.cells, problems,
    });
  };
  let invoicesAlready = 0;
  const onSavedPo = new Map(); // po key -> invoices for a PO already in BestServe (not in this sheet)
  for (const inv of invoices) {
    const g = inv.group ? groups.get(inv.group) : null;
    if (!g && inv.po && savedPos.has(poKey(inv.po))) {
      (onSavedPo.get(poKey(inv.po)) || onSavedPo.set(poKey(inv.po), []).get(poKey(inv.po))).push(inv);
      continue;
    }
    if (!g) {
      const why = inv.po ? `PO ${inv.po} is not in the status sheet` : "No PO (Order No) - it cannot be linked to a PO";
      heldInvoice(inv, inv.problems.length && !inv.po ? [] : [{ column: invoiceReport.columns.order, message: why }]);
      continue;
    }
    if (heldGroups.has(g)) {
      heldInvoice(inv, [{ column: null, message: `Its PO ${g.poNumber} is in Import fixes` }]);
      continue;
    }
    if (inv.already) {
      invoicesAlready++;
      continue;
    }
    const firstRow = g.records.find((r) => r.f) || g.records[0];
    readyInvoices.push({ ...inv, groupId: g.id, poNumber: g.poNumber, company_id: firstRow.company.id });
  }

  // Invoices for a PO already in BestServe: ready when, with what is already invoiced on it, they add
  // up to its value; they then go onto it with its completed services not invoiced yet.
  for (const [key, list] of onSavedPo) {
    const saved = savedPos.get(key);
    const problems = [];
    for (const inv of list) {
      if (inv.problems.length) problems.push({ column: null, message: inv.problems.map((p) => p.message).join("; ") });
      const already = savedInvoices.get(inv.number.toLowerCase());
      if (already) problems.push({ column: invoiceReport.columns.number, message: `Invoice ${inv.number} is already in BestServe with ${inr(already.total)}` });
    }
    const live = list.filter((x) => !x.cancelled);
    const byAmount = new Map();
    for (const x of live) (byAmount.get(round2(x.total)) || byAmount.set(round2(x.total), []).get(round2(x.total))).push(x);
    for (const [amount, l] of byAmount) if (l.length > 1) problems.push({ column: null, message: `Billed more than once? ${l.map((x) => x.number).join(", ")} are all ${inr(amount)} on PO ${saved.po_number}` });
    const before = savedInvoiced.get(key) || 0;
    const after = round2(before + live.reduce((t, x) => t + x.total, 0));
    if (saved.po_amount === null) problems.push({ column: null, message: `PO ${saved.po_number} has no value in BestServe` });
    else if (live.length && !sameMoney(after, saved.po_amount)) {
      problems.push({ column: null, message: `PO ${saved.po_number} would be invoiced ${inr(after)}${before ? ` (${inr(before)} already)` : ""} but its value is ${inr(saved.po_amount)}` });
    }
    let companyId = null;
    if (!problems.length) {
      const [[b]] = await db.query("SELECT company_id FROM brigade_booking_details WHERE TRIM(client_po_number) = ? AND company_id IS NOT NULL LIMIT 1", [saved.po_number]);
      const [[r]] = b ? [[null]] : await db.query("SELECT company_id FROM brigade_flat_requests WHERE TRIM(client_po_number) = ? LIMIT 1", [saved.po_number]);
      companyId = b?.company_id || r?.company_id || null;
      if (!companyId) problems.push({ column: null, message: `PO ${saved.po_number} has no flat in BestServe, so the invoice has no property` });
    }
    if (problems.length) {
      for (const inv of list) heldInvoice(inv, problems);
      continue;
    }
    const groupId = `saved:${key}`;
    for (const inv of list) readyInvoices.push({ ...inv, groupId, poNumber: saved.po_number, company_id: companyId });
    pos.push({ groupId, po_number: saved.po_number, amount: saved.po_amount, saved, existing: true });
  }

  // Ready rows -> plan items. Every Excel row is one project: its completed services (one booking) and
  // its services still to do (one Pending request). A row with neither still comes in, as an empty
  // Pending request, so the flat shows as a project and its services can be added when it is scheduled.
  for (const r of records) {
    if (heldGroups.has(r.group)) continue;
    r.report.ready_rows++;
    if (!r.f) continue;
    const pending = [...r.pending];
    const hasServices = r.f.services.length > 0;
    const empty = !hasServices && !r.alreadyIn && !pendingFlats.has(`${r.company.id}|${r.f.flat}`);
    if (!r.completed.length && !pending.length && !empty) {
      r.report.nothing_to_import++;
      continue;
    }
    r.report.completed += r.completed.length;
    r.report.pending_services += pending.length;
    if (pending.length || empty) r.report.pending_flats++;
    if (empty) issues.push({ sheet: r.sheet.name, row: r.row, flat: r.f.flat, level: "warning", message: "No service marked done or to do - added to Pending with no services, to be chosen when it is scheduled" });
    const item = {
      sheet: r.sheet.name,
      row: r.row,
      flat: r.f.flat,
      bhk: r.f.bhk,
      company: r.company,
      site: r.site,
      contact: r.contact,
      branchId: r.site.branch_id || userRow?.branch_id || null,
      poNumber: r.f.poNumber,
      poValue: r.f.poValue,
      remarks: r.f.remarks,
      groupId: r.group.id,
      completed: r.completed,
      pending,
      empty,
    };
    plan.push(item);
  }
  // Ready POs: saved with the sum of their rows' PO values (an existing one is reused as it is).
  for (const g of groups.values()) {
    if (heldGroups.has(g) || !g.keys.length) continue;
    pos.push({ groupId: g.id, po_number: g.poNumber, amount: g.poAmount, saved: g.savedPo });
  }

  for (const s of sheetReports) {
    if (s.is_project && !s.skipped && s.errors === 0) s.errors = s.held_rows;
  }
  const project = sheetReports.filter((s) => s.is_project && !s.skipped);
  const sum = (k) => project.reduce((t, s) => t + (s[k] || 0), 0);
  const heldPos = new Set([...heldGroups].map((g) => g.poNumber).filter(Boolean));
  const totals = {
    sheets: project.length,
    flats: sum("flats"),
    ready_rows: sum("ready_rows"),
    held_rows: sum("held_rows"),
    held_pos: heldPos.size,
    ready_pos: pos.length,
    completed: sum("completed"),
    pending_flats: sum("pending_flats"),
    pending_services: sum("pending_services"),
    already: sum("already"),
    nothing_to_import: sum("nothing_to_import"),
    invoices_in_report: invoices.length,
    invoices_ready: readyInvoices.length,
    invoices_cancelled: readyInvoices.filter((x) => x.cancelled).length,
    invoices_held: held.filter((h) => h.kind === "INVOICE").length,
    invoices_already: invoicesAlready,
    invoiced_amount: round2(readyInvoices.filter((x) => !x.cancelled).reduce((t, x) => t + x.total, 0)),
    blocking,
    errors: issues.filter((i) => i.level === "error").length,
    warnings: issues.filter((i) => i.level === "warning").length,
  };
  issues.sort((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1) || (b.blocking ? 1 : 0) - (a.blocking ? 1 : 0));
  const report = {
    sheets: sheetReports,
    totals,
    issues,
    invoice_report: invoiceReport ? { sheet: invoiceReport.sheet, invoices: invoices.length } : null,
    can_import: blocking === 0 && (plan.length > 0 || held.length > 0 || readyInvoices.length > 0 || pos.length > 0),
    options: options.map((c) => ({ id: c.id, name: c.name, sites: c.sites.map((s) => ({ id: s.id, name: s.name, contacts: s.contacts })) })),
  };
  return { plan, pos, invoices: readyInvoices, held, report };
}

function readUpload(req) {
  const file = req.files?.file?.[0];
  if (!file?.buffer?.length) throw new HttpError(400, "Choose the Excel file to upload");
  if (!/\.xlsx$/i.test(file.originalname || "")) throw new HttpError(400, "Upload an Excel .xlsx file");
  const invoices = req.files?.invoices?.[0] || null;
  if (invoices && !/\.xlsx$/i.test(invoices.originalname || "")) throw new HttpError(400, "Upload the invoice report as an Excel .xlsx file");
  return { file, invoices: invoices?.buffer?.length ? invoices : null };
}

// POST /api/brigade/import/check  (multipart: file, invoices?, mapping JSON)
async function checkImport(req, res) {
  try {
    const { file, invoices } = readUpload(req);
    const { report } = await buildPlan(pool, file.buffer, readMapping(req.body?.mapping), req.user, invoices?.buffer || null);
    res.json({ file_name: file.originalname, invoices_file_name: invoices?.originalname || null, ...report });
  } catch (err) {
    sendError(res, err, "Failed to check the file");
  }
}

/* ------------------------------------------------------------------ */
/* Import                                                             */
/* ------------------------------------------------------------------ */

async function nextJobCode(conn, companyCode) {
  const [[row]] = await conn.query("SELECT value FROM sequences WHERE name = 'job_code' FOR UPDATE");
  const next = row.value + 1;
  await conn.query("UPDATE sequences SET value = ? WHERE name = 'job_code'", [next]);
  return companyCode ? `${companyCode} ${next}` : `${new Date().getFullYear()}-${next}`;
}

/** The Excel row a booking / Pending request came from, read from its "Imported from Excel (sheet, row N)" note. */
function importedRowOf(notes) {
  const m = /^Imported from Excel \((.+), row (\d+)\)/.exec(String(notes || ""));
  return m ? { sheet: m[1], row: Number(m[2]) } : null;
}

function jobNotes(item, s) {
  return [
    `Imported from Excel (${item.sheet}, row ${item.row})`,
    s.type && s.type !== s.service ? s.type : null,
    s.count ? `Points: ${s.count}` : null,
  ].filter(Boolean).join(" · ");
}

let bookingSeq = 0;

// One flat in one transaction: its completed jobs and/or its Pending flat.
async function importFlat(conn, item, userId, importId, created) {
  const subServices = item.completed.map((s) => s.service);
  item.jobs = [];
  if (item.completed.length) {
    const bookingId = uuid();
    bookingSeq = (bookingSeq + 1) % 1000;
    await conn.query(
      `INSERT INTO bookings
       (id, code, contact_id, company_id, service_type, sub_services, notes, created_by_user_id, created_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), 'ACTIVE')`,
      [bookingId, `B-${Date.now()}${String(bookingSeq).padStart(3, "0")}`, item.contact.id, item.site.id, BRIGADE_SERVICE_TYPE,
        JSON.stringify(subServices), item.remarks, userId]
    );
    const prices = Object.fromEntries(item.completed.map((s) => [s.service, s.amount]));
    await conn.query(
      `INSERT INTO brigade_booking_details
       (booking_id, company_id, site_id, flat_id, flat_number, bhk, prices, total_price,
        client_po_number, po_source, po_date, po_amount, created_by_user_id)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      [bookingId, item.company.id, item.site.id, item.flat, item.bhk || "", JSON.stringify(prices),
        round2(item.completed.reduce((t, s) => t + s.amount, 0)),
        item.poNumber, item.poNumber ? PO_SOURCE : null, item.poNumber ? item.poValue : null, userId]
    );
    created.booking_ids.push(bookingId);

    for (const s of item.completed) {
      const jobId = uuid();
      const when = s.date ? `${s.date} 00:00:00` : null;
      await conn.query(
        `INSERT INTO jobs
         (id, code, booking_id, service_type, sub_service, status, supervisor_id, team, company_id, requested_by_contact_id,
          address, created_by_user_id, branch_id, approval_status, approved_at, start_date, completed_at, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'COMPLETED', NULL, '[]', ?, ?, ?, ?, ?, 'APPROVED', ?, ?, ?, ?, NOW(), NOW())`,
        [jobId, await nextJobCode(conn, item.company.code), bookingId, BRIGADE_SERVICE_TYPE, s.service, item.site.id,
          item.contact.id, item.site.address || null, userId, item.branchId, when, when, when, jobNotes(item, s)]
      );
      await conn.query(
        `INSERT INTO job_visits
         (id, job_id, visit_number, scheduled_date, status, started_at, completed_at, created_by_user_id, created_at, updated_at)
         VALUES (?, ?, 1, ?, 'COMPLETED', ?, ?, ?, NOW(), NOW())`,
        [uuid(), jobId, when, when, when, userId]
      );
      await conn.query(
        `INSERT INTO job_history (id, job_id, action, message, metadata, created_by_user_id, created_at)
         VALUES (?, ?, 'IMPORTED', ?, ?, ?, NOW())`,
        [uuid(), jobId, `Imported from Excel - ${item.sheet}, row ${item.row}`,
          JSON.stringify({ import_id: importId, sheet: item.sheet, row: item.row }), userId]
      );
      created.job_ids.push(jobId);
      item.jobs.push({ id: jobId, service: s.service, amount: s.amount });
    }
  }

  if (item.pending.length || item.empty) {
    const requestId = uuid();
    await conn.query(
      `INSERT INTO brigade_flat_requests
       (id, company_id, site_id, flat_number, bhk, contact_id, address,
        client_po_number, po_source, po_date, po_amount, notes, created_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
      [requestId, item.company.id, item.site.id, item.flat, item.bhk || "", item.contact.id, item.site.address || null,
        item.poNumber, item.poNumber ? PO_SOURCE : null, item.poNumber ? item.poValue : null,
        [`Imported from Excel (${item.sheet}, row ${item.row})`, item.remarks].filter(Boolean).join(" · "), userId]
    );
    for (const [i, s] of item.pending.entries()) {
      await conn.query(
        "INSERT INTO brigade_flat_request_services (id, request_id, sub_service, price, sort_order) VALUES (?, ?, ?, ?, ?)",
        [uuid(), requestId, s.service, s.amount, i]
      );
    }
    created.request_ids.push(requestId);
  }

  await conn.query("UPDATE brigade_imports SET created = ? WHERE id = ?", [JSON.stringify(created), importId]);
}

/**
 * One Ready PO in one transaction: the PO (created unless it is already saved) and its invoice
 * records from the report. The PO's completed services from this import go on its latest live
 * invoice as lines, so they count as invoiced.
 */
async function importPo(conn, po, poInvoices, jobs, ctx) {
  const { userId, importId, created, fileName } = ctx;
  let poId = po.saved?.id || null;
  if (!poId) {
    poId = uuid();
    await conn.query(
      `INSERT INTO customer_pos (id, source, company_id, contract_id, po_number, po_date, po_amount, po_kind, po_source, status, remarks, created_by, updated_by)
       VALUES (?, 'BRIGADE', NULL, NULL, ?, NULL, ?, 'STANDARD', ?, 'ACTIVE', ?, ?, ?)`,
      [poId, po.po_number, po.amount, PO_SOURCE, `Imported from Excel (import ${importId})`, userId, userId]
    );
    created.po_ids.push(poId);
  }
  if (po.existing && !jobs.length) {
    const [rows] = await conn.query(
      `SELECT j.id, j.sub_service, bd.prices
         FROM jobs j JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
        WHERE j.status = 'COMPLETED' AND TRIM(bd.client_po_number) = ?
          AND NOT EXISTS (SELECT 1 FROM billing_invoice_lines l JOIN billing_invoices i ON i.id = l.invoice_id AND i.status = 'ISSUED' WHERE l.job_id = j.id)`,
      [po.po_number]
    );
    for (const r of rows) {
      const prices = typeof r.prices === "string" ? JSON.parse(r.prices || "{}") : r.prices || {};
      jobs.push({ id: r.id, service: r.sub_service, amount: Number(prices?.[r.sub_service]) || 0 });
    }
  }
  const live = poInvoices.filter((x) => !x.cancelled);
  const latest = [...live].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number)))[0];
  for (const inv of poInvoices) {
    const id = uuid();
    const total = inv.cancelled ? 0 : round2(inv.total);
    const subtotal = round2(total / 1.18);
    const gst = round2(total - subtotal);
    const cgst = round2(gst / 2);
    const sgst = round2(gst - cgst);
    const { fy, seq } = numberParts(inv.number);
    const content = {
      imported: true,
      import_id: importId,
      source: "Invoice report",
      file_name: fileName,
      report_row: inv.row,
      order_no: inv.order,
      po_number: po.po_number,
      party: inv.party,
      gstin: inv.gstin,
      transaction_type: inv.type,
      report_total: inv.total,
      payment_type: inv.paymentType,
      received: inv.received,
      balance: inv.balance,
      due_date: inv.due,
      report_status: inv.status,
    };
    await conn.query(
      `INSERT INTO billing_invoices
         (id, source, is_manual, bill_kind, contract_id, company_id, site_id, billing_type, customer_category, tax_mode, gst_rate,
          place_of_supply, invoice_date, due_date, invoice_number, fy, seq, subtotal, cgst, sgst, igst, round_off, total,
          print_copies, description, status, receivable_invoice_id, content, issued_by, issued_at,
          cancelled_by, cancelled_at, cancel_reason, created_by, updated_by)
       VALUES (?, 'BRIGADE', 0, '', NULL, ?, NULL, NULL, 'COMMERCIAL', 'CGST_SGST', 18, '29-Karnataka', ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?,
               1, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, inv.company_id, inv.date, inv.due, inv.number, fy, seq, subtotal, cgst, sgst, total,
        `Brigade - PO ${po.po_number} (imported from the invoice report)`, inv.cancelled ? "CANCELLED" : "ISSUED",
        JSON.stringify(content), userId, `${inv.date} 00:00:00`,
        inv.cancelled ? userId : null, inv.cancelled ? `${inv.date} 00:00:00` : null, inv.cancelled ? "Cancelled in the invoice report (imported)" : null,
        userId, userId]
    );
    await conn.query("INSERT INTO billing_invoice_pos (invoice_id, po_id) VALUES (?, ?)", [id, poId]);
    if (latest && inv === latest) {
      for (const [i, job] of jobs.entries()) {
        await conn.query(
          `INSERT INTO billing_invoice_lines (id, invoice_id, job_id, item_name, sac_code, unit, pricing_basis, rate, quantity, amount, sort_order)
           VALUES (?, ?, ?, ?, '998533', 'Service', 'FIXED', ?, 1, ?, ?)`,
          [uuid(), id, job.id, String(job.service).slice(0, 255), job.amount, job.amount, i]
        );
      }
    }
    created.invoice_ids.push(id);
  }
  // Saved with the PO, so a run that stops half way still knows what to undo.
  await conn.query("UPDATE brigade_imports SET created = ? WHERE id = ?", [JSON.stringify(created), importId]);
}

// opts.skipHeld: do not save held rows (Import fixes keeps its own); opts.afterDone(result): runs
// before the run is marked DONE (Import fixes marks the rows it brought in).
async function runImport(importId, built, userId, fileName, opts = {}) {
  ACTIVE_RUNS.add(importId);
  try {
    await runImportSteps(importId, built, userId, fileName, opts);
  } finally {
    ACTIVE_RUNS.delete(importId);
  }
}

/** Marks runs that were cut off (RUNNING, not in this process, older than STALE_RUN_HOURS) as FAILED. */
async function markStoppedRuns(db) {
  const [rows] = await db.query(
    "SELECT id FROM brigade_imports WHERE status = 'RUNNING' AND created_at < NOW() - INTERVAL ? HOUR",
    [STALE_RUN_HOURS]
  );
  const stopped = rows.map((r) => r.id).filter((id) => !ACTIVE_RUNS.has(id));
  if (stopped.length) {
    await db.query(
      "UPDATE brigade_imports SET status = 'FAILED', error = ?, finished_at = NOW() WHERE id IN (?) AND status = 'RUNNING'",
      ["Stopped before it finished (the server restarted). Undo it to remove what it saved, then import again.", stopped]
    );
  }
}

async function runImportSteps(importId, built, userId, fileName, opts) {
  const { plan, pos, invoices, held } = built;
  const created = { booking_ids: [], job_ids: [], request_ids: [], po_ids: [], invoice_ids: [] };
  const summary = {
    flats_total: plan.length, flats_done: 0, completed_jobs: 0, pending_flats: 0,
    pos_total: pos.length, pos_done: 0, invoices: 0, held_rows: 0, held_invoices: 0, failed: [],
  };
  const save = () => pool.query("UPDATE brigade_imports SET summary = ?, created = ? WHERE id = ?", [JSON.stringify(summary), JSON.stringify(created), importId]).catch(() => {});

  // 1. Ready flat rows
  const failedGroups = new Set();
  for (const item of plan) {
    const conn = await pool.getConnection();
    const before = { b: created.booking_ids.length, j: created.job_ids.length, r: created.request_ids.length };
    try {
      await conn.beginTransaction();
      await importFlat(conn, item, userId, importId, created);
      await conn.commit();
      summary.flats_done++;
      summary.completed_jobs += item.completed.length;
      if (item.pending.length || item.empty) summary.pending_flats++;
    } catch (err) {
      await conn.rollback().catch(() => {});
      // Forget the ids of the rolled-back flat.
      created.booking_ids.length = before.b;
      created.job_ids.length = before.j;
      created.request_ids.length = before.r;
      item.jobs = [];
      failedGroups.add(item.groupId);
      summary.failed.push({ sheet: item.sheet, row: item.row, flat: item.flat, error: err.message });
      console.error("Brigade import: flat failed", item.sheet, item.row, err);
    } finally {
      conn.release();
    }
    if (summary.flats_done % 20 === 0) await save();
  }

  // 2. Ready POs with their invoice records
  const jobsByGroup = new Map();
  for (const item of plan) for (const j of item.jobs || []) (jobsByGroup.get(item.groupId) || jobsByGroup.set(item.groupId, []).get(item.groupId)).push(j);
  const invoicesByGroup = new Map();
  for (const inv of invoices) (invoicesByGroup.get(inv.groupId) || invoicesByGroup.set(inv.groupId, []).get(inv.groupId)).push(inv);
  for (const po of pos) {
    const poInvoices = invoicesByGroup.get(po.groupId) || [];
    const conn = await pool.getConnection();
    const before = { p: created.po_ids.length, i: created.invoice_ids.length };
    try {
      await conn.beginTransaction();
      await importPo(conn, po, poInvoices, jobsByGroup.get(po.groupId) || [], { userId, importId, created, fileName });
      await conn.commit();
      summary.pos_done++;
      summary.invoices += poInvoices.length;
      if (failedGroups.has(po.groupId)) summary.failed.push({ po: po.po_number, error: "A flat of this PO failed - its services are not on the invoice" });
    } catch (err) {
      await conn.rollback().catch(() => {});
      created.po_ids.length = before.p;
      created.invoice_ids.length = before.i;
      summary.failed.push({ po: po.po_number, error: err.message });
      console.error("Brigade import: PO failed", po.po_number, err);
    } finally {
      conn.release();
    }
    if (summary.pos_done % 20 === 0) await save();
  }

  // 3. Rows that need fixing -> Import fixes
  for (let i = 0; !opts.skipHeld && i < held.length; i += 200) {
    const chunk = held.slice(i, i + 200);
    await pool.query(
      `INSERT INTO brigade_import_held
         (id, import_id, kind, sheet, company_id, site_id, contact_id, excel_row, flat_number, po_number, invoice_number, headers, cells, problems)
       VALUES ?`,
      [chunk.map((h) => [uuid(), importId, h.kind, h.sheet.slice(0, 100), h.company_id, h.site_id, h.contact_id, h.excel_row,
        h.flat_number, h.po_number, h.invoice_number, JSON.stringify(h.headers), JSON.stringify(h.cells), JSON.stringify(h.problems)])]
    );
  }
  summary.held_rows = held.filter((h) => h.kind === "ROW").length;
  summary.held_invoices = held.filter((h) => h.kind === "INVOICE").length;
  if (opts.afterDone) await opts.afterDone({ summary, created, plan });

  await pool.query(
    "UPDATE brigade_imports SET status = 'DONE', summary = ?, created = ?, finished_at = NOW() WHERE id = ?",
    [JSON.stringify(summary), JSON.stringify(created), importId]
  );
}

// POST /api/brigade/import  (multipart: file, invoices?, mapping JSON) -> { import_id } and runs in the background
async function startImport(req, res) {
  try {
    const { file, invoices } = readUpload(req);
    await markStoppedRuns(pool);
    const [[running]] = await pool.query(
      "SELECT id FROM brigade_imports WHERE status = 'RUNNING' AND created_at > NOW() - INTERVAL 1 HOUR LIMIT 1"
    );
    if (running) throw new HttpError(409, "Another import is still running. Wait for it to finish.");

    const built = await buildPlan(pool, file.buffer, readMapping(req.body?.mapping), req.user, invoices?.buffer || null);
    const { report } = built;
    if (!report.can_import) {
      return res.status(400).json({ error: report.totals.blocking ? "Choose the property, site and contact for every sheet first" : "Nothing to import", ...report });
    }
    const importId = uuid();
    const fileName = [file.originalname, invoices?.originalname].filter(Boolean).join(" + ").slice(0, 255);
    await pool.query(
      "INSERT INTO brigade_imports (id, file_name, status, summary, created, created_by_user_id) VALUES (?, ?, 'RUNNING', ?, ?, ?)",
      [importId, fileName, JSON.stringify({ flats_total: built.plan.length, flats_done: 0, pos_total: built.pos.length, pos_done: 0 }),
        JSON.stringify({ booking_ids: [], job_ids: [], request_ids: [], po_ids: [], invoice_ids: [] }), req.user.id]
    );
    res.status(202).json({ import_id: importId, flats: built.plan.length, totals: report.totals });

    runImport(importId, built, req.user.id, invoices?.originalname || null).catch(async (err) => {
      console.error("Brigade import failed", err);
      await pool.query("UPDATE brigade_imports SET status = 'FAILED', error = ?, finished_at = NOW() WHERE id = ?", [String(err.message).slice(0, 1000), importId]).catch(() => {});
    });
  } catch (err) {
    sendError(res, err, "Failed to start the import");
  }
}

/* ------------------------------------------------------------------ */
/* History and undo                                                   */
/* ------------------------------------------------------------------ */

function parseJson(v, fallback) {
  if (v === null || v === undefined) return fallback;
  if (typeof v === "object") return v;
  try { return JSON.parse(v); } catch { return fallback; }
}

// GET /api/brigade/import/history
async function listImports(req, res) {
  try {
    await markStoppedRuns(pool);
    const [rows] = await pool.query(
      `SELECT i.id, i.file_name, i.status, i.summary, i.created, i.error, i.created_at, i.finished_at, i.undone_at,
              u.name AS created_by, uu.name AS undone_by
       FROM brigade_imports i
       LEFT JOIN users u ON u.id = i.created_by_user_id
       LEFT JOIN users uu ON uu.id = i.undone_by_user_id
       ORDER BY i.created_at DESC
       LIMIT 30`
    );
    const ids = rows.map((r) => r.id);
    const heldBy = new Map();
    if (ids.length) {
      const [h] = await pool.query(
        "SELECT import_id, kind, status, COUNT(*) AS n FROM brigade_import_held WHERE import_id IN (?) GROUP BY import_id, kind, status",
        [ids]
      ).catch((err) => (err.code === "ER_NO_SUCH_TABLE" ? [[]] : Promise.reject(err)));
      for (const x of h) {
        const e = heldBy.get(x.import_id) || { rows: 0, invoices: 0, open: 0 };
        if (x.kind === "ROW") e.rows += Number(x.n);
        else e.invoices += Number(x.n);
        if (x.status === "OPEN") e.open += Number(x.n);
        heldBy.set(x.import_id, e);
      }
    }
    res.json(rows.map((r) => {
      const created = parseJson(r.created, {});
      return {
        id: r.id,
        file_name: r.file_name,
        status: r.status,
        summary: parseJson(r.summary, {}),
        counts: {
          bookings: created.booking_ids?.length || 0,
          jobs: created.job_ids?.length || 0,
          pending: created.request_ids?.length || 0,
          pos: created.po_ids?.length || 0,
          invoices: created.invoice_ids?.length || 0,
          held_rows: heldBy.get(r.id)?.rows || 0,
          held_invoices: heldBy.get(r.id)?.invoices || 0,
        },
        error: r.error,
        created_at: r.created_at,
        finished_at: r.finished_at,
        undone_at: r.undone_at,
        created_by: r.created_by,
        undone_by: r.undone_by,
      };
    }));
  } catch (err) {
    sendError(res, err, "Failed to load imports");
  }
}

// POST /api/brigade/import/:id/undo — removes the bookings, jobs, Pending flats, POs, invoice records and
// held rows one import made. Refused when any of its jobs is on an invoice made since, any of its Pending
// flats was scheduled since, or one of its held rows was already fixed and imported.
async function undoImport(req, res) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[imp]] = await conn.query("SELECT id, status, created FROM brigade_imports WHERE id = ? FOR UPDATE", [req.params.id]);
    if (!imp) throw new HttpError(404, "Import not found");
    // A failed / stopped run is undone too: it removes what the run saved before it stopped.
    if (!["DONE", "FAILED"].includes(imp.status)) throw new HttpError(409, imp.status === "UNDONE" ? "This import was already undone" : "This import is still running - wait for it to finish");
    const created = parseJson(imp.created, {});
    const jobIds = created.job_ids || [];
    const bookingIds = created.booking_ids || [];
    const requestIds = created.request_ids || [];
    const poIds = created.po_ids || [];
    const invoiceIds = created.invoice_ids || [];

    if (jobIds.length) {
      const [[inv]] = await conn.query(
        `SELECT COUNT(*) AS n FROM billing_invoice_lines l JOIN billing_invoices i ON i.id = l.invoice_id
          WHERE l.job_id IN (?) AND i.source = 'BRIGADE' AND i.status <> 'CANCELLED' ${invoiceIds.length ? "AND i.id NOT IN (?)" : ""}`,
        invoiceIds.length ? [jobIds, invoiceIds] : [jobIds]
      );
      if (Number(inv.n)) throw new HttpError(409, `${inv.n} imported service(s) are already on an invoice - this import cannot be undone`);
    }
    if (requestIds.length) {
      const [[moved]] = await conn.query("SELECT COUNT(*) AS n FROM brigade_flat_requests WHERE id IN (?) AND status <> 'PENDING'", [requestIds]);
      if (Number(moved.n)) throw new HttpError(409, `${moved.n} imported Pending flat(s) were already scheduled or canceled - this import cannot be undone`);
    }
    const [[fixed]] = await conn.query("SELECT COUNT(*) AS n FROM brigade_import_held WHERE import_id = ? AND status = 'IMPORTED'", [imp.id])
      .catch((err) => (err.code === "ER_NO_SUCH_TABLE" ? [[{ n: 0 }]] : Promise.reject(err)));
    if (Number(fixed.n)) throw new HttpError(409, `${fixed.n} row(s) of this import were already fixed and imported - undo that import first`);

    if (invoiceIds.length) await conn.query("DELETE FROM billing_invoices WHERE id IN (?) AND source = 'BRIGADE'", [invoiceIds]); // + lines, PO links
    if (jobIds.length) {
      await conn.query("DELETE FROM job_history WHERE job_id IN (?)", [jobIds]);
      await conn.query("DELETE FROM jobs WHERE id IN (?)", [jobIds]); // visits and PO lines go with them (ON DELETE CASCADE)
    }
    if (bookingIds.length) await conn.query("DELETE FROM bookings WHERE id IN (?)", [bookingIds]); // + brigade_booking_details
    if (requestIds.length) await conn.query("DELETE FROM brigade_flat_requests WHERE id IN (?)", [requestIds]); // + its services
    let posRemoved = 0;
    if (poIds.length) {
      // Only POs nothing else uses by now (an invoice, a service line or a PO file added since keeps it).
      const [r] = await conn.query(
        `DELETE FROM customer_pos WHERE id IN (?) AND source = 'BRIGADE'
            AND NOT EXISTS (SELECT 1 FROM billing_invoice_pos ip WHERE ip.po_id = customer_pos.id)
            AND NOT EXISTS (SELECT 1 FROM brigade_po_lines l WHERE l.po_id = customer_pos.id)
            AND NOT EXISTS (SELECT 1 FROM customer_po_files f WHERE f.po_id = customer_pos.id)`,
        [poIds]
      );
      posRemoved = r.affectedRows;
    }
    // A run from Import fixes: the rows it brought in wait there again.
    await conn.query("UPDATE brigade_import_held SET status = 'OPEN', fixed_import_id = NULL WHERE fixed_import_id = ?", [imp.id])
      .catch((err) => (err.code === "ER_NO_SUCH_TABLE" ? null : Promise.reject(err)));
    const [heldDel] = await conn.query("DELETE FROM brigade_import_held WHERE import_id = ?", [imp.id])
      .catch((err) => (err.code === "ER_NO_SUCH_TABLE" ? [{ affectedRows: 0 }] : Promise.reject(err)));
    await conn.query("UPDATE brigade_imports SET status = 'UNDONE', undone_at = NOW(), undone_by_user_id = ? WHERE id = ?", [req.user.id, imp.id]);
    await conn.commit();
    res.json({
      success: true,
      removed: { bookings: bookingIds.length, jobs: jobIds.length, pending: requestIds.length, pos: posRemoved, invoices: invoiceIds.length, held: heldDel.affectedRows },
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    sendError(res, err, "Failed to undo the import");
  } finally {
    conn.release();
  }
}

module.exports = { acceptFile, checkImport, startImport, listImports, undoImport, buildPlan, runImport, markStoppedRuns, poFromOrder, importedRowOf, HttpError, sendError };
