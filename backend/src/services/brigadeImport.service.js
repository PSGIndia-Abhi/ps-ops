// Brigade bulk import — reading the client's Excel tracker.
//
// The tracker has one sheet per property and one row per flat; each service is
// a group of columns (done? / count / completed date / amount). This file only
// READS the workbook into plain objects and notes what is wrong with each row;
// brigadeImport.controller.js matches them to the database and saves them.
//
// Rules (agreed with the business):
//   "Yes" in a service column      -> the service happened  -> completed job
//   blank, but listed in PO Items  -> ordered, not done yet  -> Pending
//   blank and not listed, NA / No  -> not ordered           -> skipped
// Filters and hidden rows in Excel are ignored: every row is read.

const ExcelJS = require("exceljs");
const { evaluateFormula } = require("./excelFormula");

// Service column groups: the header that starts the group, our service name, the
// columns that follow it.
const SERVICE_GROUPS = [
  { headers: ["floorguard"], service: "Floor Protection", cols: ["flag", "date", "amount"], code: "FG" },
  { headers: ["electricalpointshifting"], service: "Electrical Shifting", cols: ["flag", "count", "date", "amount"], code: "ES" },
  { headers: ["electricalchipping", "electricalcipping"], service: "Electrical Chipping", cols: ["flag", "count", "date", "amount"], code: "EC" },
  { headers: ["tvunit"], service: "TV Unit", cols: ["flag", "amount"], code: "TV" },
  { headers: ["plumbingwork"], service: "Plumbing Work", cols: ["flag", "date", "amount"], code: "PL" },
  // "Task Type 5": painting type, then its status / date / amount
  { headers: ["tasktype5"], service: "Painting", cols: ["type", "flag", "date", "amount"], code: "PT" },
  { headers: ["debrisremoval", "debrisremove"], service: "Debris Removal", cols: ["flag", "date", "amount"], code: "DR" },
  // The client has one Deep Cleaning column; it is booked as "Deep Cleaning with Scrubbing".
  { headers: ["deepcleaning"], service: "Deep Cleaning with Scrubbing", cols: ["flag", "date", "amount"], code: "DC" },
];

// PO Items codes (FG,ES2,PT,DR,DC) -> our service. Digits after a code are counts.
const PO_ITEM_CODES = {
  FG: "Floor Protection",
  ES: "Electrical Shifting",
  EES: "Electrical Shifting",
  EC: "Electrical Chipping",
  TV: "TV Unit",
  TVU: "TV Unit",
  PL: "Plumbing Work",
  PT: "Painting",
  P: "Painting",
  DR: "Debris Removal",
  DC: "Deep Cleaning with Scrubbing", // the client's single Deep Cleaning column is billed as with scrubbing
};

/**
 * The BestServe service for a group on one row. Painting (Task Type 5) is split by the kind the
 * client picked: "Painting One Round" when it says one round, otherwise "Painting Touch Up" -
 * "Painting" typed by hand, any spelling, and a blank type all mean touch up.
 */
function serviceName(group, cell) {
  if (group.code !== "PT") return group.service;
  return /one\s*round/i.test(text(cell.type)) ? "Painting One Round" : "Painting Touch Up";
}

const FLAT_HEADERS = ["flatnumber", "flatno", "unit"];
const MAX_ISSUES_PER_SHEET = 2000;

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** A cell's value with formulas resolved to their saved result. */
function cellValue(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    if (v.richText) return v.richText.map((r) => r.text).join("");
    if (v.text !== undefined) return cellValue(v.text); // hyperlink (its text can be rich text too)
    if ("result" in v) return v.result === undefined ? null : cellValue(v.result);
    if (v.formula || v.sharedFormula) return null; // formula never calculated
    if (v.error) return null;
    return null;
  }
  return v;
}

/**
 * A cell's value; a formula the file has no saved value for is worked out like Excel would
 * (No. of x 1200, IF(...)), following the cells it refers to. null when it cannot be worked out.
 */
function sheetValue(ws, address, depth = 0) {
  const cell = ws.getCell(address);
  const v = cellValue(cell.value);
  if (v !== null) return v instanceof Date ? isoDate(v) : v;
  if (depth > 8 || cell.type !== ExcelJS.ValueType.Formula || !cell.formula) return null;
  const out = evaluateFormula(cell.formula, (ref) => sheetValue(ws, ref, depth + 1));
  return out === null || out === undefined ? null : out;
}

function text(v) {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return isoDate(v);
  return String(v).replace(/\s+/g, " ").trim();
}

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

/** "Yes" -> "yes"; NA / No / false / - -> "no"; blank -> ""; anything else -> "other". */
function readFlag(v) {
  if (v === true) return "yes";
  if (v === false) return "no";
  const s = norm(text(v));
  if (!s) return "";
  if (["yes", "y", "yea", "yess", "done", "completed"].includes(s)) return "yes";
  if (["na", "no", "n", "false", "nil", "0", "notrequired"].includes(s)) return "no";
  if (text(v) === "-") return "no";
  return "other";
}

/** A real Excel date, or dd/mm/yyyy, dd-mm-yyyy, yyyy-mm-dd text. { date: "YYYY-MM-DD" } | { bad: "text" } | null */
function readDate(v) {
  if (v === null || v === undefined || text(v) === "") return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? { bad: String(v) } : { date: isoDate(v) };
  const s = text(v);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return validDate(+m[1], +m[2], +m[3], s);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) {
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return validDate(year, +m[2], +m[1], s);
  }
  return { bad: s };
}

function validDate(y, mo, d, raw) {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return { bad: raw };
  if (y < 2015 || y > 2100) return { bad: raw };
  return { date: isoDate(dt) };
}

function readNumber(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/**
 * "l-123" / "L 0123" / "I-0206," -> "L-0123"; "P-108P" / "p 12p" -> "P-108P" / "P-012P" (3 digits and
 * a letter). null when it cannot be a flat number.
 */
function normalizeFlat(raw) {
  const s = text(raw).toUpperCase().replace(/\s+/g, "").replace(/[,.;:]+$/, "");
  let m = s.match(/^([A-Z])-?(\d{1,4})$/);
  if (m) return `${m[1]}-${m[2].padStart(4, "0")}`;
  m = s.match(/^([A-Z])-?(\d{1,3})([A-Z])$/);
  return m ? `${m[1]}-${m[2].padStart(3, "0")}${m[3]}` : null;
}

/** "2 bhk" / "2BHK" / "2 bhk'" -> "2 BHK"; "1rk" -> "1 RK"; "villa" -> "Villa". */
function normalizeBhk(raw) {
  const s = text(raw).replace(/^['"`.,;:]+|['"`.,;:]+$/g, "").trim();
  if (!s) return "";
  const compact = s.toLowerCase().replace(/\s+/g, "");
  let m = compact.match(/^(\d+(?:\.\d+)?)bhk$/);
  if (m) return `${m[1]} BHK`;
  m = compact.match(/^(\d+)rk$/);
  if (m) return `${m[1]} RK`;
  if (compact === "villa") return "Villa";
  return s;
}

/** The PO cell: { number } | { none: true, note } | { error } */
function readPo(raw) {
  // "#4500074382" -> "4500074382": the "#" in front is not part of the number
  const s = text(raw).replace(/^[#\s]+/, "").replace(/\/\s*#/g, "/");
  if (!s) return { none: true };
  if (/^pending$|^yet\s*to|^not\s*received/i.test(s)) return { none: true, note: `PO "${s}" read as no PO yet` };
  if (/[/,;&]|\s/.test(s)) return { error: `Two PO numbers in one cell ("${s}") - keep one PO per row` };
  if (s.length > 100) return { error: "PO number is too long" };
  return { number: s };
}

/** "FG,ES2,PT,DR,DC" -> { services: Set, unknown: [] } */
function readPoItems(raw) {
  const services = new Set();
  const unknown = [];
  for (const token of text(raw).toUpperCase().split(/[,\s.+/&]+/).filter(Boolean)) {
    const code = token.replace(/[^A-Z]/g, "");
    if (!code) continue;
    if (PO_ITEM_CODES[code]) services.add(PO_ITEM_CODES[code]);
    else unknown.push(token);
  }
  return { services, unknown };
}

function headerMap(ws) {
  const map = {};
  ws.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => {
    const key = norm(text(cellValue(cell.value)));
    if (key && !map[key]) map[key] = col;
  });
  return map;
}

/** The sheet's column headings as written (row 1), up to the last heading. */
function headerLabels(ws) {
  let last = 0;
  ws.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => {
    if (text(cellValue(cell.value))) last = Math.max(last, col);
  });
  const labels = [];
  for (let c = 1; c <= last; c++) labels.push(text(cellValue(ws.getRow(1).getCell(c).value)));
  return labels;
}

/** One row's values, one per heading, as shown in Excel (formulas worked out, dates as YYYY-MM-DD). */
function rowCells(ws, row, count) {
  const out = [];
  for (let c = 1; c <= count; c++) {
    const v = sheetValue(ws, row.getCell(c).address);
    out.push(v === null || v === undefined ? "" : typeof v === "number" ? v : text(v));
  }
  return out;
}

/**
 * Reads the workbook buffer. Returns
 * { sheets: [{ name, isProject, reason?, flats: [...], issues: [...], notes: [...], stats }] }
 * Each flat: { sheet, row, flat, bhk, poNumber, poValue, remarks, services: [{ service, status, date, amount, count, row }] }
 */
async function readWorkbook(buffer) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    const err = new Error("This is not a readable Excel (.xlsx) file");
    err.status = 400;
    throw err;
  }

  const sheets = [];
  for (const ws of wb.worksheets) {
    const head = headerMap(ws);
    const flatCol = FLAT_HEADERS.map((h) => head[h]).find(Boolean);
    const groups = SERVICE_GROUPS.map((g) => ({ ...g, start: g.headers.map((h) => head[h]).find(Boolean) })).filter((g) => g.start);
    if (!flatCol || !groups.length) {
      sheets.push({ name: ws.name, isProject: false, reason: "No Flat No and service columns - not a project sheet, skipped", flats: [], issues: [], notes: [], stats: {} });
      continue;
    }
    sheets.push(readProjectSheet(ws, head, flatCol, groups));
  }
  return { sheets };
}

function readProjectSheet(ws, head, flatCol, groups) {
  const col = (...names) => names.map((n) => head[n]).find(Boolean);
  const cBhk = col("bhk");
  const cPo = col("postatus", "ponumber", "pono", "po");
  const cPoValue = col("povalue");
  const cItems = col("poitems", "poitem");
  const cRemarks = col("remarks");
  const cBill = col("billvalue");
  const headers = headerLabels(ws);
  const cells = {}; // row number -> its values (kept for rows that go to Import fixes)

  const issues = [];
  const notes = [];
  const flats = [];
  const unknownCodes = new Map();
  const stats = { rows: 0, emptyRows: 0, hiddenRows: 0, filterOn: Boolean(ws.autoFilter) };
  // column: the 1-based Excel column the problem is in (null = the whole row)
  const addIssue = (row, flat, level, message, column = null) => {
    if (issues.length < MAX_ISSUES_PER_SHEET) issues.push({ sheet: ws.name, row, flat, level, message, column });
  };

  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const get = (c) => (c ? cellValue(row.getCell(c).value) : null);
    const flatRaw = text(get(flatCol));
    if (!flatRaw) {
      stats.emptyRows++;
      continue;
    }
    stats.rows++;
    if (row.hidden) stats.hiddenRows++;
    cells[r] = rowCells(ws, row, headers.length);

    const flat = normalizeFlat(flatRaw);
    if (!flat) {
      addIssue(r, flatRaw, "error", `Flat number "${flatRaw}" is not like L-0123 or L-012P`, flatCol);
      continue;
    }

    const po = readPo(get(cPo));
    if (po.error) addIssue(r, flat, "error", po.error, cPo);
    if (po.note) addIssue(r, flat, "warning", po.note, cPo);

    const items = readPoItems(get(cItems));
    for (const u of items.unknown) unknownCodes.set(u, (unknownCodes.get(u) || 0) + 1);

    const services = [];
    for (const g of groups) {
      const cell = {};
      g.cols.forEach((name, i) => { cell[name] = get(g.start + i); });
      const flag = readFlag(cell.flag);
      const date = g.cols.includes("date") ? readDate(cell.date) : null;
      // A formula with no saved value (No. of x 1200, IF on the BHK, ...) is worked out here.
      const amountCol = g.cols.includes("amount") ? g.start + g.cols.indexOf("amount") : null;
      const amount = readNumber(cell.amount ?? (amountCol ? sheetValue(ws, row.getCell(amountCol).address) : null));
      const count = g.cols.includes("count") ? readNumber(cell.count) : null;

      const dateCol = g.cols.includes("date") ? g.start + g.cols.indexOf("date") : null;
      if (date?.bad) addIssue(r, flat, "warning", `${g.service}: date "${date.bad}" could not be read - left empty`, dateCol);
      const hasDate = Boolean(date?.date);

      let status = "skip";
      if (flag === "yes") {
        status = "completed";
      } else if (flag === "other") {
        addIssue(r, flat, "warning", `${g.service}: "${text(cell.flag)}" is not Yes / NA - treated as not done`);
        if (items.services.has(g.service)) status = "pending";
      } else if (flag === "" && hasDate) {
        status = "completed";
        addIssue(r, flat, "warning", `${g.service}: completed date given but not marked Yes - imported as completed`);
      } else if (flag === "no" && hasDate) {
        addIssue(r, flat, "warning", `${g.service}: marked "${text(cell.flag)}" but has a completed date - skipped`);
      } else if (flag === "" && items.services.has(g.service)) {
        status = "pending";
      }
      if (status === "skip") continue;

      if (status === "completed" && !hasDate && g.cols.includes("date")) {
        addIssue(r, flat, "warning", `${g.service}: marked Yes but no completed date - imported as completed, date unknown`);
      }
      services.push({
        service: serviceName(g, cell),
        status,
        date: hasDate ? date.date : null,
        amount: amount && amount > 0 ? amount : null,
        count: count && count > 0 ? count : null,
        type: g.cols.includes("type") ? text(cell.type) || null : null,
        amountCol,
      });
    }

    flats.push({
      sheet: ws.name,
      row: r,
      flat,
      bhk: normalizeBhk(get(cBhk)),
      poNumber: po.number || null,
      poError: Boolean(po.error),
      poValue: readNumber(get(cPoValue)),
      // Bill Value filled = this row is already invoiced (sheets without the column: undefined)
      billValue: cBill ? readNumber(get(cBill)) : undefined,
      remarks: text(get(cRemarks)) || null,
      services,
    });
  }

  checkRepeatedFlats(flats, addIssue);

  if (stats.filterOn && stats.hiddenRows) notes.push(`A filter is on in Excel - ${stats.hiddenRows} hidden flat rows are included anyway.`);
  if (stats.emptyRows) notes.push(`${stats.emptyRows} empty rows (no flat number) skipped.`);
  if (unknownCodes.size) {
    notes.push(`PO Items codes not recognised (ignored): ${[...unknownCodes].map(([c, n]) => `${c}×${n}`).join(", ")}.`);
  }
  if (groups.some((g) => g.service === "TV Unit")) notes.push("TV Unit has no completed-date column - TV Unit jobs are imported with the date unknown.");

  const columns = { flat: flatCol, bhk: cBhk || null, po: cPo || null, poValue: cPoValue || null, bill: cBill || null };
  return { name: ws.name, isProject: true, flats, issues, notes, stats, headers, cells, columns, hasBillValue: Boolean(cBill) };
}

const fmtDate = (d) => {
  if (!d) return "no date";
  const [y, m, day] = d.split("-");
  return `${day}-${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1]}-${y}`;
};

/**
 * A flat on more than one row of a sheet. Usually extra work added later on a new PO,
 * so every row is imported as its own booking. Only the services that repeat are checked:
 *   - same service, same date, on two rows      -> imported once (warning)
 *   - completed on one row, pending on another  -> the pending one is dropped (warning)
 *   - pending on two rows                       -> kept once (warning)
 *   - completed on two rows with different dates -> one job each (a repeat visit, warning)
 * An empty BHK is filled from the flat's other rows when they agree.
 * Changes the flats in place.
 */
function checkRepeatedFlats(flats, addIssue) {
  const byFlat = new Map();
  for (const f of flats) (byFlat.get(f.flat) || byFlat.set(f.flat, []).get(f.flat)).push(f);

  for (const [flat, rows] of byFlat) {
    if (rows.length < 2) continue;

    const bhks = new Set(rows.map((r) => r.bhk).filter(Boolean));
    if (bhks.size === 1) {
      const [bhk] = bhks;
      for (const r of rows) if (!r.bhk) r.bhk = bhk;
    }

    const services = new Set(rows.flatMap((r) => r.services.map((s) => s.service)));
    for (const service of services) {
      const hits = rows.flatMap((r) => r.services.filter((s) => s.service === service).map((s) => ({ r, s })));
      if (hits.length < 2) continue;
      const done = hits.filter((h) => h.s.status === "completed");
      const todo = hits.filter((h) => h.s.status === "pending");
      const drop = (h) => { h.r.services = h.r.services.filter((x) => x !== h.s); };

      if (done.length) {
        for (const h of todo) {
          drop(h);
          addIssue(h.r.row, flat, "warning", `${service}: still to do here but already completed on row ${done[0].r.row} - not added to Pending`);
        }
      } else {
        for (const h of todo.slice(1)) {
          drop(h);
          addIssue(h.r.row, flat, "warning", `${service}: also still to do on row ${todo[0].r.row} - added to Pending once`);
        }
      }

      if (done.length > 1) {
        const dates = new Set(done.map((h) => h.s.date || ""));
        if (dates.size === 1) {
          for (const h of done.slice(1)) {
            drop(h);
            addIssue(h.r.row, flat, "warning", `${service}: same service and date as row ${done[0].r.row} - imported once`);
          }
        } else {
          // Done again on another date = a repeat visit (the app allows re-booking a completed service).
          const detail = done.map((h) => `${h.r.row}: ${fmtDate(h.s.date)}`).join(", ");
          for (const h of done) {
            addIssue(h.r.row, flat, "warning",
              `${service} was done more than once (rows ${detail}) - each is imported as its own job`);
          }
        }
      }
    }

    for (const r of rows) {
      if (!r.services.length) addIssue(r.row, flat, "warning", `Flat ${flat} is on another row too and this row has nothing to import - skipped`);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Invoice report (Vyapar "Sale Report"): one row per invoice           */
/* ------------------------------------------------------------------ */

// Report heading -> field. The heading row is found by its "Invoice No" heading.
const REPORT_FIELDS = {
  date: ["date", "invoicedate"],
  order: ["orderno", "ponumber", "pono"],
  number: ["invoiceno", "invoicenumber"],
  party: ["partyname", "party"],
  gstin: ["gstin"],
  type: ["transactiontype", "type"],
  total: ["totalamount", "total", "amount"],
  paymentType: ["paymenttype"],
  received: ["receivedpaidamount", "receivedamount", "received"],
  balance: ["balancedue", "balance"],
  due: ["duedate"],
  status: ["status"],
};

/** Order No "#4500068283-1" -> PO "4500068283" (a "-1" after the PO marks a second bill on it). */
function poFromOrder(raw) {
  return text(raw).replace(/^[#\s]+/, "").replace(/-\d{1,2}$/, "").trim();
}

/**
 * Reads the invoice report buffer. Returns { sheet, headers, invoices: [...], issues: [...] }.
 * Each invoice: { row, number, date, order, po, party, gstin, type, cancelled, total, paymentType,
 *                 received, balance, due, status, cells }
 */
async function readInvoiceReport(buffer) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    const err = new Error("The invoice report is not a readable Excel (.xlsx) file");
    err.status = 400;
    throw err;
  }
  for (const ws of wb.worksheets) {
    let headRow = 0;
    for (let r = 1; r <= Math.min(ws.rowCount, 15) && !headRow; r++) {
      ws.getRow(r).eachCell({ includeEmpty: false }, (cell) => {
        if (["invoiceno", "invoicenumber"].includes(norm(text(cellValue(cell.value))))) headRow = r;
      });
    }
    if (!headRow) continue;

    const head = {};
    const headers = [];
    ws.getRow(headRow).eachCell({ includeEmpty: true }, (cell, col) => {
      const label = text(cellValue(cell.value));
      headers[col - 1] = label;
      const key = norm(label);
      if (key && !head[key]) head[key] = col;
    });
    for (let i = 0; i < headers.length; i++) headers[i] = headers[i] || "";
    const colOf = Object.fromEntries(Object.entries(REPORT_FIELDS).map(([f, names]) => [f, names.map((n) => head[n]).find(Boolean) || null]));

    const invoices = [];
    const issues = [];
    const seen = new Map();
    for (let r = headRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const get = (f) => (colOf[f] ? cellValue(row.getCell(colOf[f]).value) : null);
      const number = text(get("number"));
      if (!number) continue;
      const cells = [];
      for (let c = 1; c <= headers.length; c++) {
        const v = cellValue(row.getCell(c).value);
        cells.push(v === null || v === undefined ? "" : typeof v === "number" ? v : text(v));
      }
      const problems = [];
      const date = readDate(get("date"));
      if (!date?.date) problems.push({ column: colOf.date, message: date?.bad ? `Invoice date "${date.bad}" could not be read` : "Invoice date is empty" });
      const due = readDate(get("due"));
      const type = text(get("type"));
      const cancelled = /cancel/i.test(type);
      const total = readNumber(get("total"));
      if (total === null && !cancelled) problems.push({ column: colOf.total, message: "Total amount is empty" });
      const order = text(get("order"));
      const po = poFromOrder(order);
      if (!po && !cancelled) problems.push({ column: colOf.order, message: "Order No (PO) is empty" });
      if (number.length > 30) problems.push({ column: colOf.number, message: "Invoice number is too long" });
      if (seen.has(number.toLowerCase())) problems.push({ column: colOf.number, message: `Invoice number is also on row ${seen.get(number.toLowerCase())}` });
      else seen.set(number.toLowerCase(), r);
      invoices.push({
        row: r,
        number,
        date: date?.date || null,
        order,
        po: po || null,
        party: text(get("party")) || null,
        gstin: text(get("gstin")) || null,
        type: type || null,
        cancelled,
        total: total ?? 0,
        paymentType: text(get("paymentType")) || null,
        received: readNumber(get("received")),
        balance: readNumber(get("balance")),
        due: due?.date || null,
        status: text(get("status")) || null,
        cells,
        problems,
      });
    }
    return { sheet: ws.name, headers, columns: colOf, invoices, issues };
  }
  const err = new Error('The invoice report has no "Invoice No" column');
  err.status = 400;
  throw err;
}

module.exports = { readWorkbook, readInvoiceReport, poFromOrder, normalizeFlat, normalizeBhk, readDate, readFlag, readPoItems, SERVICE_GROUPS };
