// Brigade dashboard (Brigade panel -> Dashboard): for every property, how far the work has got -
// booked -> completed -> on a PO -> invoiced -> paid - with counts and amounts, the totals, the chart
// series (month by month, service mix, outstanding by age) and what needs attention.
//
//   services   jobs of Brigade bookings (not canceled). A service's value is its price on its PO
//              (brigade_po_lines.amount) or else its booked price; amounts here are excl. GST.
//   invoices   Brigade invoices (billing_invoices, source BRIGADE, issued), incl. GST, with what was
//              collected on their receivable in the Accountant Panel (invoices.paid_amount).
//
// Filters (all optional, all apply to every number and chart):
//   from / to      YYYY-MM-DD: services by their date (start), invoices by invoice date
//   companyIds     properties
//   services       service names (jobs.sub_service)
//   po             "with" | "without": services on a PO / without one (invoices follow the services)
//   status         "done" | "open", per project: every service done and nothing waiting / work still waiting
//
// A project is one piece of work for a flat: one row of the status Excel (its completed services + its
// services still to do), or one booking / Pending request made in BestServe. A flat can have several
// projects (e.g. extra work on a new PO); each counts.

const { pool } = require("../../db");
const { liveSite, liveCustomer } = require("../utils/softDeleted");

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const OPEN = new Set(["CREATED", "NOT_STARTED", "SCHEDULED", "ASSIGNED"]);

function priceOf(row) {
  if (row.line_amount !== null && row.line_amount !== undefined) return Number(row.line_amount);
  let prices = row.prices;
  if (typeof prices === "string") {
    try { prices = JSON.parse(prices); } catch { prices = {}; }
  }
  const p = prices?.[row.sub_service];
  return p === null || p === undefined ? 0 : Number(p) || 0;
}

function blank(companyId, name) {
  return {
    company_id: companyId, property: name || "—",
    // project key -> the project (its services and its pending request)
    flatState: new Map(),
    booked: 0, open: 0, in_progress: 0, completed: 0, completed_value: 0,
    no_po: 0, no_po_completed: 0, no_po_completed_value: 0,
    on_po: 0, on_po_value: 0, ready: 0, ready_value: 0, revision: 0, revision_value: 0, invoiced_services: 0, invoiced_value: 0,
    invoices: 0, invoiced: 0, collected: 0, outstanding: 0, overdue: 0, overdue_count: 0,
    pending_flats: 0, pending_value: 0, pending_services: 0, open_value: 0,
  };
}

/** The Excel row a booking / Pending request came from ("Imported from Excel (sheet, row N)" note). */
function importedRowOf(notes) {
  const m = /^Imported from Excel \((.+), row (\d+)\)/.exec(String(notes || ""));
  return m ? { sheet: m[1], row: Number(m[2]) } : null;
}
const rowKey = (companyId, from) => `x:${companyId || ""}|${from.sheet}|${from.row}`;
/** A Pending request's project: its Excel row, else the request itself. */
const requestKey = (r) => { const from = importedRowOf(r.notes); return from ? rowKey(r.company_id, from) : `r:${r.id}`; };
/** "El Dorado, row 196" / "Booked in BestServe" / "Pending request" - where a project came from. */
function sourceOf(key) {
  if (key.startsWith("x:")) { const [, sheet, row] = key.slice(2).split("|"); return `Excel · ${sheet}, row ${row}`; }
  return key.startsWith("r:") ? "Pending request" : "Booked in BestServe";
}

/** One project of a property, built up from its services and its pending request. */
function flatOf(p, key, flatNumber, bhk) {
  let f = p.flatState.get(key);
  if (!f) {
    f = {
      key, flat: String(flatNumber || "").trim().toUpperCase(), bhk: bhk || null, jobs: 0, done: 0, done_services: [], open_services: [], waiting_services: [],
      pending: false, no_po: false, pos: new Set(), invoiced: 0, ready: 0, revision: 0, done_value: 0, last_date: null,
    };
    p.flatState.set(key, f);
  }
  if (!f.bhk && bhk) f.bhk = bhk;
  return f;
}

/**
 * Where a project stands:
 *   COMPLETED    every service done and nothing waiting
 *   NOT_STARTED  no service done yet (only a pending request / services not done)
 *   PARTLY_DONE  some services done, others still waiting or not done
 */
const stateOf = (f) => (f.done === 0 ? "NOT_STARTED" : f.done === f.jobs && !f.pending ? "COMPLETED" : "PARTLY_DONE");

const ymOf = (d) => (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}` : String(d || "").slice(0, 7));

/** Every month from a to b ("YYYY-MM"), at most 36. */
function monthsBetween(a, b) {
  const out = [];
  if (!a || !b || a > b) return out;
  let [y, m] = a.split("-").map(Number);
  while (out.length < 36) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    out.push(key);
    if (key >= b) break;
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

// revisionPos: PO numbers (lower case) that need revision - work on them is more than the PO amount.
// Their finished, not-invoiced services are counted as "PO revision", not "Ready to invoice".
async function brigadeDashboard({ from = null, to = null, companyIds = [], services = [], po = null, status = null, month = null, withFlats = false, revisionPos = new Set() } = {}) {
  if (month && !from && !to) {
    from = `${month}-01`;
    const [y, m] = month.split("-").map(Number);
    to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  }

  // ---- which project every booking belongs to, and where each project stands overall (all its
  // services and its pending request, whatever the other filters). The status filter works per project
  // on this: "done" = every service done and nothing waiting, "open" = work still waiting (partly done
  // or not started). So done + open always adds up to all the projects, under any other filter.
  const cw = companyIds.length ? " AND bd.company_id IN (?)" : "";
  const [allJobs] = await pool.query(
    `SELECT j.booking_id, j.status, j.notes, bd.company_id
       FROM jobs j JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
      WHERE j.status <> 'CANCELED'${cw}`,
    companyIds.length ? [companyIds] : []
  );
  const [allRequests] = await pool.query(
    `SELECT r.id, r.company_id, r.status, r.notes, r.booking_id FROM brigade_flat_requests r
      WHERE r.status IN ('PENDING', 'BOOKED')${companyIds.length ? " AND r.company_id IN (?)" : ""}`,
    companyIds.length ? [companyIds] : []
  ).catch((err) => (err.code === "ER_NO_SUCH_TABLE" ? [[]] : Promise.reject(err)));
  const bookingKey = new Map(); // booking id -> project key
  for (const r of allRequests) if (r.booking_id) bookingKey.set(r.booking_id, requestKey(r)); // booked from a request
  for (const j of allJobs) {
    const from = importedRowOf(j.notes);
    if (from) bookingKey.set(j.booking_id, rowKey(j.company_id, from)); // imported from an Excel row
  }
  const keyOfBooking = (id) => bookingKey.get(id) || `b:${id}`;
  const overall = new Map(); // project key -> state
  {
    const acc = new Map();
    const at = (k) => acc.get(k) || acc.set(k, { jobs: 0, done: 0, pending: false }).get(k);
    for (const j of allJobs) {
      const a = at(keyOfBooking(j.booking_id));
      a.jobs += 1;
      if (j.status === "COMPLETED") a.done += 1;
    }
    for (const r of allRequests) if (r.status === "PENDING") at(requestKey(r)).pending = true;
    for (const [k, a] of acc) overall.set(k, stateOf(a));
  }
  const wanted = (key) => {
    if (!status) return true;
    const st = overall.get(key) || "NOT_STARTED";
    return status === "done" ? st === "COMPLETED" : st !== "COMPLETED";
  };

  // ---- services ----
  const where = ["j.status <> 'CANCELED'"];
  const params = [];
  if (from) { where.push("DATE(j.start_date) >= ?"); params.push(from); }
  if (to) { where.push("DATE(j.start_date) <= ?"); params.push(to); }
  if (companyIds.length) { where.push("bd.company_id IN (?)"); params.push(companyIds); }
  if (services.length) { where.push("j.sub_service IN (?)"); params.push(services); }
  if (po === "with") where.push("COALESCE(p.po_number, NULLIF(TRIM(bd.client_po_number), '')) IS NOT NULL");
  if (po === "without") where.push("COALESCE(p.po_number, NULLIF(TRIM(bd.client_po_number), '')) IS NULL");

  const [jobRows] = await pool.query(
    `SELECT j.id, j.booking_id, j.status, j.sub_service, j.start_date, bd.company_id, TRIM(co.name) AS property, bd.flat_number, bd.bhk, bd.prices,
            l.amount AS line_amount, COALESCE(p.po_number, NULLIF(TRIM(bd.client_po_number), '')) AS po_number,
            (inv.job_id IS NOT NULL) AS invoiced
       FROM jobs j
       JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
       LEFT JOIN companies co ON co.id = bd.company_id
       LEFT JOIN brigade_po_lines l ON l.job_id = j.id
       LEFT JOIN customer_pos p ON p.id = l.po_id
       LEFT JOIN (SELECT DISTINCT il.job_id FROM billing_invoice_lines il
                    JOIN billing_invoices bi ON bi.id = il.invoice_id AND bi.source = 'BRIGADE' AND bi.status = 'ISSUED'
                   WHERE il.job_id IS NOT NULL) inv ON inv.job_id = j.id
      WHERE ${liveSite("j.company_id")} AND (${where.join(" AND ")})`,
    params
  );
  for (const j of jobRows) j.key = keyOfBooking(j.booking_id);
  const jobs = jobRows.filter((j) => wanted(j.key));

  // A chosen period leaves out services with no date (e.g. TV Unit from a sheet without a completed-date
  // column) - count them so the dashboard can say so instead of letting them vanish.
  let undated = 0;
  if (from || to) {
    const uw = where.filter((w) => !w.startsWith("DATE(j.start_date)"));
    const up = params.slice((from ? 1 : 0) + (to ? 1 : 0));
    const [rows] = await pool.query(
      `SELECT j.booking_id
         FROM jobs j
         JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
         LEFT JOIN brigade_po_lines l ON l.job_id = j.id
         LEFT JOIN customer_pos p ON p.id = l.po_id
        WHERE ${[...uw, "j.start_date IS NULL"].join(" AND ")}`,
      up
    );
    undated = rows.filter((r) => wanted(keyOfBooking(r.booking_id))).length;
  }

  const props = new Map();
  const get = (id, name) => {
    const key = String(id || "");
    if (!props.has(key)) props.set(key, blank(id, name));
    return props.get(key);
  };
  const byMonth = new Map(); // ym -> { completed_po, completed_no_po, completed_value, booked }
  const month0 = () => ({ booked: 0, completed_po: 0, completed_no_po: 0, completed_value: 0, invoiced: 0, collected: 0 });
  const mix = new Map(); // service -> { count, value, completed }

  for (const j of jobs) {
    const p = get(j.company_id, j.property);
    const value = priceOf(j);
    const done = j.status === "COMPLETED";
    const ym = ymOf(j.start_date);
    if (!byMonth.has(ym)) byMonth.set(ym, month0());
    const bm = byMonth.get(ym);
    bm.booked += 1;
    const f = flatOf(p, j.key, j.flat_number, j.bhk);
    f.jobs += 1;
    if (done) { f.done += 1; f.done_services.push(j.sub_service); f.done_value += value; } else f.open_services.push(j.sub_service);
    if (j.po_number) f.pos.add(j.po_number); else f.no_po = true;
    const onRevisionPo = Boolean(j.po_number) && revisionPos.has(String(j.po_number).trim().toLowerCase());
    if (j.po_number && Number(j.invoiced)) f.invoiced += 1;
    else if (j.po_number && done) { if (onRevisionPo) f.revision += 1; else f.ready += 1; }
    if (j.start_date && (!f.last_date || j.start_date > f.last_date)) f.last_date = j.start_date;
    p.booked += 1;
    const sv = mix.get(j.sub_service) || { service: j.sub_service, count: 0, completed: 0, value: 0 };
    sv.count += 1;
    sv.value += value;
    if (done) sv.completed += 1;
    mix.set(j.sub_service, sv);
    if (done) {
      p.completed += 1;
      p.completed_value += value;
      bm.completed_value += value;
      if (j.po_number) bm.completed_po += 1; else bm.completed_no_po += 1;
    } else {
      p.open_value += value;
      if (OPEN.has(j.status)) p.open += 1;
      else p.in_progress += 1;
    }
    if (!j.po_number) {
      p.no_po += 1;
      if (done) { p.no_po_completed += 1; p.no_po_completed_value += value; }
    } else {
      p.on_po += 1;
      p.on_po_value += value;
      if (Number(j.invoiced)) { p.invoiced_services += 1; p.invoiced_value += value; }
      else if (done && onRevisionPo) { p.revision += 1; p.revision_value += value; }
      else if (done) { p.ready += 1; p.ready_value += value; }
    }
  }

  // ---- invoices (follow the property and date filters; "without PO" has none by definition) ----
  // With a service or status filter an invoice counts only its lines of those services / flats (their
  // share of the invoice total, so GST is included the same way), not the whole invoice.
  const iw = ["bi.source = 'BRIGADE'", "bi.status = 'ISSUED'"];
  const ip = [];
  if (from) { iw.push("bi.invoice_date >= ?"); ip.push(from); }
  if (to) { iw.push("bi.invoice_date <= ?"); ip.push(to); }
  if (companyIds.length) { iw.push("bi.company_id IN (?)"); ip.push(companyIds); }
  const [invoiceRaw] = po === "without" ? [[]] : await pool.query(
    `SELECT bi.id, bi.company_id, TRIM(co.name) AS property, bi.invoice_date, bi.total, bi.subtotal,
            COALESCE(r.paid_amount, 0) AS paid, r.due_date
       FROM billing_invoices bi
       LEFT JOIN invoices r ON r.id = bi.receivable_invoice_id
       LEFT JOIN companies co ON co.id = bi.company_id
      WHERE ${liveCustomer("bi.company_id")} AND ${liveSite("bi.site_id")} AND (${iw.join(" AND ")})`,
    ip
  );
  // A status filter splits an invoice between projects by its lines (an invoice of a wanted project
  // counts whole); one with no service lines goes by the projects of its PO. A service filter counts only that
  // service's lines, as their share of the invoice's amount before GST.
  let invoiceRows = invoiceRaw;
  if ((services.length || status) && invoiceRaw.length) {
    const ids = invoiceRaw.map((i) => i.id);
    const [lines] = await pool.query(
      `SELECT il.invoice_id, il.amount, jj.sub_service, jj.booking_id
         FROM billing_invoice_lines il
         JOIN jobs jj ON jj.id = il.job_id
        WHERE il.invoice_id IN (?)`,
      [ids]
    );
    const byInvoice = new Map();
    for (const l of lines) {
      if (!byInvoice.has(l.invoice_id)) byInvoice.set(l.invoice_id, []);
      byInvoice.get(l.invoice_id).push({ ...l, amount: Number(l.amount) || 0 });
    }
    // invoices with no service lines: the flats of the PO(s) they were raised on, equal shares
    const bare = ids.filter((id) => !byInvoice.has(id));
    if (bare.length && status) {
      const [poFlats] = await pool.query(
        `SELECT DISTINCT bip.invoice_id, jj.booking_id
           FROM billing_invoice_pos bip
           JOIN brigade_po_lines l ON l.po_id = bip.po_id
           JOIN jobs jj ON jj.id = l.job_id AND jj.status <> 'CANCELED'
          WHERE bip.invoice_id IN (?)`,
        [bare]
      );
      for (const f of poFlats) {
        if (!byInvoice.has(f.invoice_id)) byInvoice.set(f.invoice_id, []);
        byInvoice.get(f.invoice_id).push({ ...f, amount: 1, sub_service: null, byPo: true });
      }
    }
    const svcSet = new Set(services);
    invoiceRows = [];
    for (const i of invoiceRaw) {
      const ls = byInvoice.get(i.id) || [];
      const keep = ls.filter((l) => wanted(keyOfBooking(l.booking_id)));
      let share;
      if (svcSet.size) {
        const amt = keep.filter((l) => svcSet.has(l.sub_service)).reduce((t, l) => t + l.amount, 0);
        const sub = Number(i.subtotal) || 0;
        share = amt <= 0 ? 0 : sub > 0 ? Math.min(amt / sub, 1) : 1;
      } else {
        const all = ls.reduce((t, l) => t + l.amount, 0);
        share = all > 0 ? keep.reduce((t, l) => t + l.amount, 0) / all : 0;
      }
      if (share <= 0) continue;
      const full = Number(i.total) || 0;
      invoiceRows.push(share >= 1 ? i : { ...i, total: round2(full * share), paid: round2((Number(i.paid) || 0) * share) });
    }
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const ageing = { "0-30": 0, "31-60": 0, "61-90": 0, "90+": 0 };
  const ageingCount = { "0-30": 0, "31-60": 0, "61-90": 0, "90+": 0 };
  for (const i of invoiceRows) {
    const p = get(i.company_id, i.property);
    const total = Number(i.total);
    const paid = Math.min(Number(i.paid) || 0, total);
    const left = Math.max(total - paid, 0);
    p.invoices += 1;
    p.invoiced += total;
    p.collected += paid;
    p.outstanding += left;
    const due = i.due_date ? new Date(i.due_date) : null;
    if (left > 0.5 && due && due < today) { p.overdue += left; p.overdue_count += 1; }
    const ym = ymOf(i.invoice_date);
    if (!byMonth.has(ym)) byMonth.set(ym, month0());
    byMonth.get(ym).invoiced += total;
    byMonth.get(ym).collected += paid;
    if (left > 0.5) {
      const days = Math.floor((today - new Date(i.invoice_date)) / 86400000);
      const bucket = days <= 30 ? "0-30" : days <= 60 ? "31-60" : days <= 90 ? "61-90" : "90+";
      ageing[bucket] += left;
      ageingCount[bucket] += 1;
    }
  }

  // ---- pending requests (services booked for a flat, not scheduled yet) ----
  // They join the project of their Excel row, so a row with work done and work waiting is one project.
  // Filters: property, service, PO (the request's PO), period (the day the request was made), status
  // (per flat, as above).
  {
    const pw = ["r.status = 'PENDING'"];
    const pp = [];
    if (companyIds.length) { pw.push("r.company_id IN (?)"); pp.push(companyIds); }
    if (from) { pw.push("DATE(r.created_at) >= ?"); pp.push(from); }
    if (to) { pw.push("DATE(r.created_at) <= ?"); pp.push(to); }
    if (po === "with") pw.push("NULLIF(TRIM(r.client_po_number), '') IS NOT NULL");
    if (po === "without") pw.push("NULLIF(TRIM(r.client_po_number), '') IS NULL");
    const svcWhere = services.length ? " AND s.sub_service IN (?)" : "";
    if (services.length) pp.push(services);
    const [pending] = await pool.query(
      `SELECT r.id, r.company_id, TRIM(co.name) AS property, r.flat_number, r.bhk, r.notes,
              NULLIF(TRIM(r.client_po_number), '') AS po_number,
              GROUP_CONCAT(s.sub_service ORDER BY s.sort_order SEPARATOR '\\n') AS services,
              COALESCE(SUM(s.price), 0) AS value
         FROM brigade_flat_requests r
         ${services.length ? "JOIN" : "LEFT JOIN"} brigade_flat_request_services s ON s.request_id = r.id${svcWhere}
         LEFT JOIN companies co ON co.id = r.company_id
        WHERE ${pw.join(" AND ")}
        GROUP BY r.id`,
      services.length ? [services, ...pp.slice(0, -1)] : pp
    ).catch((err) => (err.code === "ER_NO_SUCH_TABLE" ? [[]] : Promise.reject(err)));
    for (const r of pending) {
      const key = requestKey(r);
      if (!wanted(key)) continue;
      const p = get(r.company_id, r.property);
      const f = flatOf(p, key, r.flat_number, r.bhk);
      if (!f.pending) p.pending_flats += 1;
      f.pending = true;
      f.waiting_services.push(...String(r.services || "").split("\n").filter(Boolean));
      if (r.po_number) f.pos.add(r.po_number); else f.no_po = true;
      p.pending_value += Number(r.value);
      p.pending_services += String(r.services || "").split("\n").filter(Boolean).length;
    }
  }

  const flatRows = [];
  const rows = [...props.values()]
    .map((p) => {
      const { flatState, ...rest } = p;
      // a project's state is where it stands overall (all its services), when that is known
      const states = [...flatState.values()].map((f) => ({ ...f, state: overall.get(f.key) || stateOf(f) }));
      if (withFlats) {
        for (const f of states) {
          flatRows.push({
            key: f.key, source: sourceOf(f.key), company_id: p.company_id, property: p.property, flat: f.flat, bhk: f.bhk, state: f.state,
            services: f.jobs, done: f.done, done_services: f.done_services, open_services: f.open_services,
            waiting_services: f.waiting_services, po_numbers: [...f.pos].sort(), no_po: f.no_po,
            invoiced_services: f.invoiced, ready_services: f.ready, revision_services: f.revision, done_value: round2(f.done_value), last_date: f.last_date,
          });
        }
      }
      const count = (fn) => states.filter(fn).length;
      const out = {
        ...rest,
        projects: states.length,
        flats: new Set(states.map((f) => f.flat)).size, // distinct flats
        with_services: count((f) => f.jobs > 0), // projects with services
        completed_flats: count((f) => f.state === "COMPLETED"),
        partly_flats: count((f) => f.state === "PARTLY_DONE"),
        not_started_flats: count((f) => f.state === "NOT_STARTED"),
        no_po_flats: count((f) => f.no_po),
        no_po_completed_flats: count((f) => f.no_po && f.state === "COMPLETED"),
        invoiced_flats: count((f) => f.invoiced > 0),
        ready_flats: count((f) => f.ready > 0),
        revision_flats: count((f) => f.revision > 0),
        // work still to do: services waiting (pending request) or booked and not finished
        todo_flats: count((f) => f.waiting_services.length > 0 || f.open_services.length > 0),
        todo_services: p.pending_services + p.open + p.in_progress,
        todo_value: round2(p.pending_value + p.open_value),
      };
      for (const k of ["completed_value", "no_po_completed_value", "on_po_value", "ready_value", "revision_value", "invoiced_value", "invoiced", "collected", "outstanding", "overdue", "pending_value"]) out[k] = round2(out[k]);
      return out;
    })
    .filter((p) => p.booked || p.invoices || p.pending_flats)
    .sort((a, b) => b.booked - a.booked || String(a.property).localeCompare(String(b.property)));

  const sum = (k) => round2(rows.reduce((t, r) => t + (Number(r[k]) || 0), 0));
  const totals = Object.fromEntries(
    ["flats", "with_services", "completed_flats", "partly_flats", "not_started_flats", "no_po_flats", "no_po_completed_flats", "invoiced_flats", "ready_flats", "projects", "booked", "open", "in_progress", "completed", "completed_value", "no_po", "no_po_completed", "no_po_completed_value",
      "on_po", "on_po_value", "ready", "ready_value", "revision", "revision_value", "revision_flats", "invoiced_services", "invoiced_value", "invoices", "invoiced", "collected", "outstanding",
      "overdue", "overdue_count", "pending_flats", "pending_value", "pending_services", "open_value", "todo_flats", "todo_services", "todo_value"].map((k) => [k, sum(k)])
  );

  // month series: the chosen range, else from the first to the last month with data (at most 36)
  // never past the current month: services dated in the future are counted as a data issue instead
  const nowYm = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  const keys = [...byMonth.keys()].filter((k) => /^\d{4}-\d{2}$/.test(k) && k <= nowYm).sort();
  const first = from ? from.slice(0, 7) : keys[0];
  const lastWanted = to ? to.slice(0, 7) : keys[keys.length - 1];
  const last = lastWanted && lastWanted > nowYm ? nowYm : lastWanted;
  const futureDated = jobs.filter((j) => j.start_date && new Date(j.start_date) > new Date(today.getTime() + 86400000 * 31)).length;
  let range = monthsBetween(first, last);
  if (range.length > 24 && !from) range = range.slice(-24);
  const months = range.map((ym) => {
    const m = byMonth.get(ym) || month0();
    return { month: ym, booked: m.booked, completed_po: m.completed_po, completed_no_po: m.completed_no_po, completed_value: round2(m.completed_value), invoiced: round2(m.invoiced), collected: round2(m.collected) };
  });

  // Rows the Excel import held back that still need fixing (Import fixes page); not filtered.
  const importFixes = { rows: 0, invoices: 0 };
  try {
    const [held] = await pool.query("SELECT kind, COUNT(*) AS n FROM brigade_import_held WHERE status = 'OPEN' GROUP BY kind");
    for (const h of held) importFixes[h.kind === "ROW" ? "rows" : "invoices"] = Number(h.n);
  } catch (err) {
    if (err.code !== "ER_NO_SUCH_TABLE") throw err;
  }

  return {
    filters: { from, to, company_ids: companyIds, services, po, status },
    import_fixes: importFixes,
    totals,
    properties: rows,
    months,
    service_mix: [...mix.values()].map((s) => ({ ...s, value: round2(s.value) })).sort((a, b) => b.count - a.count),
    ageing: Object.keys(ageing).map((k) => ({ bucket: k, amount: round2(ageing[k]), count: ageingCount[k] })),
    data_issues: { future_dated: futureDated, undated },
    ...(withFlats ? { flats: flatRows } : {}),
  };
}

/** What the filters can offer: the Brigade properties and the service names used. */
async function dashboardOptions() {
  const [properties] = await pool.query(
    `SELECT c.id AS company_id, TRIM(c.name) AS name FROM companies c JOIN group_name g ON g.id = c.group_id
      WHERE g.name = 'Brigade Group' AND c.is_active = 1 ORDER BY c.name`
  );
  const [svc] = await pool.query(
    `SELECT DISTINCT j.sub_service AS name FROM jobs j JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
      WHERE ${liveSite("j.company_id")} AND (j.sub_service IS NOT NULL AND j.sub_service <> '') ORDER BY j.sub_service`
  );
  return { properties, services: svc.map((s) => s.name) };
}

module.exports = { brigadeDashboard, dashboardOptions };
