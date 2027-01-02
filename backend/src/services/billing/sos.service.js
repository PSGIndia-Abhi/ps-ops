// SOS - the monthly Statement of Service the Service Coordinator sends to Accounts.
//
// For a customer and calendar month, the services agreed in the customer's billing profile
// (contract lines that are services billed per service) come up per outlet with "assigned" = the
// services per month agreed. The coordinator enters "completed", adds any extra services, and
// submits. Submitted = locked; reopening removes the drafts made from it (so an invoice always uses
// the latest numbers) and is refused once the month is invoiced.
// Tables: billing_sos, billing_sos_lines (20261122_billing_sos.sql).

const { v4: uuid } = require("uuid");
const C = require("./common");
const P = require("./period");
const { logAudit } = require("../Audit.service");
const { notifyUsers } = require("../notifications.service");

const ACCOUNTS_ROLES = ["Accounts Head", "Accounts Executive"];
const norm = (v) => String(v || "").trim().toLowerCase();

/**
 * Group based contract: the services done at one company line, from its saved text
 * ("Drainage Treatment · 8/month + GPC · 1/month"), each reported on its own SOS row.
 * They are counted one by one only when every service has its quantity and together they make the
 * line's quantity (what is billed). Otherwise the line stays one row, named by its services, so the
 * same visit is never billed twice. Other contracts: one row, the service itself.
 */
function servicesOf(line) {
  const perMonth = Number(line.default_qty) || 0;
  const text = line.contract_kind === "GROUP" ? String(line.plan_sub_service || "").trim() : "";
  if (!text) return [{ service: line.item_name, per_month: perMonth }];
  const parts = new Map();
  const re = /(.+?) · (\d+)\/month(?: \+ |$)/y;
  let read = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    parts.set(m[1], (parts.get(m[1]) || 0) + Number(m[2]));
    read = re.lastIndex;
  }
  const whole = read === text.length;
  if (whole && [...parts.values()].reduce((t, n) => t + n, 0) === perMonth) {
    return [...parts].map(([service, n]) => ({ service, per_month: n }));
  }
  return [{ service: whole && parts.size === 1 ? [...parts.keys()][0] : text, per_month: perMonth }];
}

/** The saved SOS row of an agreed row (a line reported as one row matches whatever it was named). */
const savedFor = (saved, a) =>
  saved.find((s) => s.contract_line_id === a.contract_line_id && !s.is_extra && (a.only || norm(s.service) === norm(a.service)));

/** "2026-11" or "2026-11-19" -> "2026-11-01". */
const monthStart = (m) => `${String(m).slice(0, 7)}-01`;

/** First days of `count` calendar months from the month of `date`. */
function monthStarts(date, count = 1) {
  const first = monthStart(date);
  return Array.from({ length: Math.max(1, count) }, (_, i) => C.addMonths(first, i));
}

/**
 * The services agreed for a customer in a month: contract lines that are services billed per
 * service, on active contracts running that month, with the price line in force in the month.
 * A group contract's company line gives one row per service (servicesOf): `company_line` is the
 * company's name on the invoice, `only` = the line has a single row. All its rows have the line's rate.
 */
async function agreedLines(db, companyId, month) {
  const start = monthStart(month);
  const end = C.monthRange(start.slice(0, 7)).end;
  const [rows] = await db.query(
    `SELECT l.id AS contract_line_id, l.contract_id, bc.contract_code, bc.shortfall_billing, bc.contract_kind, l.site_id, s.name AS site,
            l.item_name, l.plan_sub_service, l.default_qty, l.rate, l.sort_order
       FROM billing_contract_lines l
       JOIN billing_contracts bc ON bc.id = l.contract_id
       LEFT JOIN sites s ON s.id = l.site_id
      WHERE bc.company_id = ? AND bc.status = 'ACTIVE'
        AND bc.start_date <= ? AND (bc.end_date IS NULL OR bc.end_date >= ?)
        AND l.is_active = 1 AND l.item_kind = 'SERVICE' AND l.pricing_basis = 'PER_SERVICE'
        AND l.effective_from <= ? AND (l.effective_to IS NULL OR l.effective_to >= ?)
      ORDER BY s.name, l.sort_order, l.item_name`,
    [companyId, end, start, end, start]
  );
  return rows.flatMap((r) => servicesOf(r).map((part, _i, parts) => ({
    contract_line_id: r.contract_line_id,
    contract_id: r.contract_id,
    contract_code: r.contract_code,
    structure: r.shortfall_billing === "FULL" ? "FIXED" : "SERVICE_BASED",
    site_id: r.site_id,
    site: r.site || null,
    service: part.service,
    company_line: r.contract_kind === "GROUP" ? r.item_name : null,
    only: parts.length === 1,
    per_month: part.per_month,
    rate: Number(r.rate),
  })));
}

// ---- Termite: treated area per billing period ------------------------------------------------

/** A Termite area line (rate per sq. m / sq. ft): its area comes from the SOS. */
const isAreaLine = (contract, cl) =>
  contract.billing_type === "TERMITE" && (cl.item_kind || "SERVICE") === "SERVICE" && cl.pricing_basis === "PER_UNIT" && /^sq/i.test(cl.unit || "");

/** The month ("YYYY-MM") whose Bill Run - and SOS - bills a period: in advance its start, else its end. */
const billMonthOf = (contract, period) => (contract.bill_timing === "ADVANCE" ? period.start : period.end).slice(0, 7);
// Termite: the treated area of a period is entered on the SOS of the month the period STARTS (when the
// work is done), whatever month it is billed in; the Bill Run reads it from there.
const areaMonthOf = (contract, period) => period.start.slice(0, 7);

const dayNo = (ymd) => Math.round(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10))) / 86400000);

/**
 * The periods of a Termite contract whose area is entered on the SOS of month `key` ("YYYY-MM"), i.e. that start in it: each week / day of a
 * weekly / daily contract, the month of a monthly one. Periods follow on from next_period_start; one
 * before it is listed only while it has an invoice (it was billed here, not elsewhere).
 */
function periodsBilledIn(contract, key, invoicedStarts) {
  const from = contract.next_period_start;
  if (!from) return [];
  const monthFirst = `${key}-01`;
  const monthEnd = C.monthRange(key).end;
  const unit = P.unitOf(contract);
  let start;
  if (unit === "MONTH") start = from;
  else {
    // the first period (on the contract's 7-day / 1-day steps) that can end in this month
    const step = unit === "WEEK" ? 7 : 1;
    const lo = C.addDays(monthFirst, -step);
    const k = Math.ceil((dayNo(lo) - dayNo(from)) / step);
    start = C.addDays(from, k * step);
  }
  const out = [];
  for (let guard = 0; guard < 80; guard += 1) {
    const period = P.periodFrom(contract, start);
    if (!period || period.start > monthEnd) break;
    const bm = areaMonthOf(contract, period);
    if (bm > key) break;
    const known = period.start >= from || invoicedStarts.has(period.start);
    if (bm === key && period.start >= contract.start_date && known) out.push(period);
    // Billed once (Termite with no frequency): its one period only.
    if (P.isOnce(contract)) break;
    start = P.periodAfter(contract, period);
  }
  return out;
}

/**
 * A month with nothing to report for a Termite customer: where its treated area is entered instead -
 * each active Termite contract's next period and the SOS month that bills it (e.g. a monthly contract
 * billed at the end of the month from 22 Nov: 22 Nov - 21 Dec, entered on the December SOS).
 */
async function termiteNext(db, companyId) {
  const [rows] = await db.query(
    `SELECT contract_code, billing_type, frequency_months, frequency_unit, cycle_start_day, bill_timing,
            DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date,
            DATE_FORMAT(next_period_start, '%Y-%m-%d') AS next_period_start
       FROM billing_contracts WHERE company_id = ? AND status = 'ACTIVE' AND billing_type = 'TERMITE'
      ORDER BY contract_code`,
    [companyId]
  );
  const out = [];
  for (const r of rows) {
    const contract = { ...r, frequency_months: r.frequency_months === null ? null : Number(r.frequency_months), cycle_start_day: Number(r.cycle_start_day) };
    const period = P.nextPeriod(contract);
    if (period) out.push({ contract_code: r.contract_code, period_start: period.start, period_end: period.end, month: areaMonthOf(contract, period) });
  }
  return out;
}

/** The Termite area rows of a customer's SOS for a month: one per area line and period billed. */
async function areaLines(db, companyId, month) {
  const m = monthStart(month);
  const key = m.slice(0, 7);
  const end = C.monthRange(key).end;
  const [rows] = await db.query(
    `SELECT l.id AS contract_line_id, l.contract_id, l.item_name, l.item_kind, l.pricing_basis, l.unit, l.rate, l.site_id, s.name AS site,
            bc.contract_code, bc.billing_type, bc.frequency_months, bc.frequency_unit, bc.cycle_start_day, bc.bill_timing,
            DATE_FORMAT(bc.start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(bc.end_date, '%Y-%m-%d') AS end_date,
            DATE_FORMAT(bc.next_period_start, '%Y-%m-%d') AS next_period_start
       FROM billing_contract_lines l
       JOIN billing_contracts bc ON bc.id = l.contract_id
       LEFT JOIN sites s ON s.id = l.site_id
      WHERE bc.company_id = ? AND bc.status = 'ACTIVE' AND bc.billing_type = 'TERMITE' AND bc.start_date <= ?
        AND l.is_active = 1 AND l.item_kind = 'SERVICE' AND l.pricing_basis = 'PER_UNIT' AND l.unit LIKE 'sq%'
        AND l.effective_from <= ? AND (l.effective_to IS NULL OR l.effective_to >= ?)
      ORDER BY bc.contract_code, l.sort_order`,
    [companyId, end, end, m]
  );
  if (!rows.length) return [];
  const [inv] = await db.query(
    `SELECT contract_id, DATE_FORMAT(period_start, '%Y-%m-%d') AS ps FROM billing_invoices
      WHERE contract_id IN (?) AND status <> 'CANCELLED' AND period_start IS NOT NULL`,
    [[...new Set(rows.map((r) => r.contract_id))]]
  );
  const out = [];
  for (const r of rows) {
    const contract = { ...r, frequency_months: r.frequency_months === null ? null : Number(r.frequency_months), cycle_start_day: Number(r.cycle_start_day) };
    const invoiced = new Set(inv.filter((i) => i.contract_id === r.contract_id).map((i) => i.ps));
    for (const p of periodsBilledIn(contract, key, invoiced)) {
      out.push({
        kind: "AREA", contract_line_id: r.contract_line_id, contract_id: r.contract_id, contract_code: r.contract_code,
        service: r.item_name, site_id: r.site_id, site: r.site || null, unit: r.unit, rate: Number(r.rate),
        frequency_unit: P.unitOf(contract), period_start: p.start, period_end: p.end,
      });
    }
  }
  return out;
}

async function sosRow(db, companyId, month, { lock = false } = {}) {
  const [[row]] = await db.query(
    `SELECT so.*, su.name AS submitted_by_name, ru.name AS reopened_by_name
       FROM billing_sos so
       LEFT JOIN users su ON su.id = so.submitted_by
       LEFT JOIN users ru ON ru.id = so.reopened_by
      WHERE so.company_id = ? AND so.month = ?${lock ? " FOR UPDATE" : ""}`,
    [companyId, monthStart(month)]
  );
  return row || null;
}

async function savedLines(db, sosId) {
  if (!sosId) return [];
  const [rows] = await db.query(
    `SELECT l.*, s.name AS site, IF(bc.contract_kind = 'GROUP', cl.item_name, NULL) AS company_line
       FROM billing_sos_lines l
       LEFT JOIN sites s ON s.id = l.site_id
       LEFT JOIN billing_contract_lines cl ON cl.id = l.contract_line_id
       LEFT JOIN billing_contracts bc ON bc.id = cl.contract_id
      WHERE l.sos_id = ? ORDER BY l.is_extra, s.name, l.sort_order`,
    [sosId]
  );
  return rows;
}

/** Issued invoices of the customer whose period uses this month (then the SOS cannot change). */
async function invoicedFor(db, companyId, month) {
  const [rows] = await db.query(
    `SELECT bi.invoice_number, DATE_FORMAT(bi.period_start, '%Y-%m-%d') AS period_start, DATE_FORMAT(bi.period_end, '%Y-%m-%d') AS period_end, bc.frequency_months
       FROM billing_invoices bi JOIN billing_contracts bc ON bc.id = bi.contract_id
      WHERE bi.company_id = ? AND bi.status = 'ISSUED' AND bi.period_start IS NOT NULL
        AND bi.period_start <= ? AND bi.period_end >= ?`,
    [companyId, C.monthRange(monthStart(month).slice(0, 7)).end, C.addMonths(monthStart(month), -12)]
  );
  const m = monthStart(month);
  return rows.filter((r) => monthStarts(r.period_start, monthsIn(r.period_start, r.period_end)).includes(m)).map((r) => r.invoice_number);
}

/** Calendar months a billing period uses (from its start month), at least 1. */
function monthsIn(start, end) {
  let n = 0;
  let cursor = start;
  while (cursor <= end && n < 24) {
    n += 1;
    cursor = C.addMonths(start, n);
  }
  return Math.max(n, 1);
}

/** The SOS screen for a customer and month: agreed services per outlet with what was entered. */
/**
 * Group based contracts billed under these companies (the contract's main company holds the SOS of
 * all its ticked companies): company_id -> { group, companies: [names] }.
 */
async function groupBillingFor(db, companyIds) {
  const out = new Map();
  if (!companyIds.length) return out;
  const [rows] = await db.query(
    `SELECT bc.company_id, TRIM(g.name) AS group_name, TRIM(co.name) AS company
       FROM billing_contracts bc
       JOIN group_name g ON g.id = bc.group_id
       JOIN billing_contract_companies cc ON cc.contract_id = bc.id
       JOIN companies co ON co.is_active = 1 AND co.id = cc.company_id
      WHERE bc.contract_kind = 'GROUP' AND bc.status = 'ACTIVE' AND bc.company_id IN (?)
      ORDER BY co.name`,
    [companyIds]
  );
  for (const r of rows) {
    const e = out.get(r.company_id) || { group: r.group_name, companies: [] };
    if (!e.companies.includes(r.company)) e.companies.push(r.company);
    out.set(r.company_id, e);
  }
  return out;
}

/** Technicians who served each outlet in the month (visits not cancelled or missed): Map site_id -> [{ id, name }]. */
async function siteTechnicians(db, siteIds, monthFirst, monthEnd) {
  const out = new Map();
  if (!siteIds.length) return out;
  const [rows] = await db.query(
    `SELECT DISTINCT j.company_id AS site_id, u.id, TRIM(u.name) AS name
       FROM job_visits v
       JOIN jobs j ON j.id = v.job_id
       JOIN visit_technicians vt ON vt.visit_id = v.id
       JOIN users u ON u.id = vt.technician_id
      WHERE j.company_id IN (?) AND v.status NOT IN ('CANCELED', 'MISSED')
        AND COALESCE(v.completed_at, v.scheduled_date) >= ? AND COALESCE(v.completed_at, v.scheduled_date) < DATE_ADD(?, INTERVAL 1 DAY)
      ORDER BY name`,
    [siteIds, monthFirst, monthEnd]
  );
  for (const r of rows) {
    const key = String(r.site_id);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push({ id: String(r.id), name: r.name });
  }
  return out;
}

async function sosView(db, companyId, month) {
  const m = monthStart(month);
  const [[company]] = await db.query(
    `SELECT c.id, c.name, g.name AS group_name,
            (SELECT MIN(bc.bill_day) FROM billing_contracts bc WHERE bc.company_id = c.id AND bc.status = 'ACTIVE') AS bill_day
       FROM companies c LEFT JOIN group_name g ON g.id = c.group_id WHERE c.id = ?`,
    [companyId]
  );
  if (!company) throw C.notFound("Customer not found");
  const so = await sosRow(db, companyId, m);
  const allSaved = await savedLines(db, so?.id);
  const saved = allSaved.filter((l) => l.kind !== "AREA");
  const savedAreas = allSaved.filter((l) => l.kind === "AREA");
  const agreed = await agreedLines(db, companyId, m);
  const areasDue = await areaLines(db, companyId, m);
  const submitted = so?.status === "SUBMITTED";

  // Termite: treated area per billing period (submitted: exactly what was sent).
  const areaOut = (a, s) => ({
    contract_line_id: a.contract_line_id, contract_id: a.contract_id, contract_code: a.contract_code || null, service: a.service,
    site_id: a.site_id, site: a.site || null, unit: a.unit, rate: a.rate === null || a.rate === undefined ? null : Number(a.rate),
    frequency_unit: a.frequency_unit || null, period_start: C.ymd(a.period_start), period_end: C.ymd(a.period_end),
    area: s && s.area !== null && s.area !== undefined ? Number(s.area) : null, remarks: s?.remarks || "",
  });
  const areas = submitted
    ? savedAreas.map((s) => areaOut({ ...s, rate: areasDue.find((a) => a.contract_line_id === s.contract_line_id)?.rate ?? null }, s))
    : areasDue.map((a) => areaOut(a, savedAreas.find((s) => s.contract_line_id === a.contract_line_id && C.ymd(s.period_start) === a.period_start)));

  // Submitted: exactly what was sent. Otherwise: the agreement with anything typed so far.
  let lines;
  if (submitted) {
    lines = saved.map((l) => {
      // agreed lines keep no rate on the SOS: the price and billing type come from the agreement
      const a = l.is_extra ? null : agreed.find((x) => x.contract_line_id === l.contract_line_id);
      return {
        contract_line_id: l.contract_line_id, contract_id: l.contract_id, site_id: l.site_id, site: l.site || null, service: l.service,
        company_line: l.company_line || null,
        assigned: Number(l.assigned), completed: l.completed === null ? null : Number(l.completed), is_extra: Boolean(l.is_extra),
        rate: l.rate !== null ? Number(l.rate) : a ? a.rate : null, remarks: l.remarks || "", structure: a ? a.structure : null,
        area: l.area === null || l.area === undefined ? null : Number(l.area), unit: l.unit || null,
      };
    });
    // Lines added to the agreement after the SOS was submitted: shown as not entered (the Bill Run
    // takes them as assigned, nothing completed) until the SOS is reopened and they are filled in.
    for (const a of agreed.filter((x) => !saved.some((s) => s.contract_line_id === x.contract_line_id))) {
      lines.push({
        contract_line_id: a.contract_line_id, contract_id: a.contract_id, site_id: a.site_id, site: a.site, service: a.service, company_line: a.company_line,
        assigned: a.per_month, completed: null, is_extra: false, rate: a.rate, remarks: "", structure: a.structure, added_later: true,
      });
    }
  } else {
    lines = agreed.map((a) => {
      const s = savedFor(saved, a);
      return {
        contract_line_id: a.contract_line_id, contract_id: a.contract_id, site_id: a.site_id, site: a.site, service: a.service, company_line: a.company_line,
        assigned: a.per_month, completed: s && s.completed !== null ? Number(s.completed) : null, is_extra: false,
        rate: a.rate, remarks: s?.remarks || "", structure: a.structure,
      };
    });
    for (const s of saved.filter((x) => x.is_extra)) {
      lines.push({
        contract_line_id: null, contract_id: s.contract_id, site_id: s.site_id, site: s.site || null, service: s.service,
        assigned: 0, completed: s.completed === null ? null : Number(s.completed), is_extra: true,
        rate: s.rate === null ? null : Number(s.rate), remarks: s.remarks || "",
        area: s.area === null || s.area === undefined ? null : Number(s.area), unit: s.unit || null,
      });
    }
  }

  const [sites] = await db.query(`SELECT id, name FROM sites
      WHERE is_active = 1 AND company_id = ?
         OR company_id IN (SELECT cc.company_id FROM billing_contract_companies cc JOIN billing_contracts bc ON bc.id = cc.contract_id
                            WHERE bc.company_id = ? AND bc.status = 'ACTIVE') ORDER BY name`, [companyId, companyId]);
  const invoiced = so ? await invoicedFor(db, companyId, m) : [];
  const billingGroup = (await groupBillingFor(db, [companyId])).get(companyId) || null;
  const agreedLinesCount = lines.filter((l) => !l.is_extra).length;
  const techBySite = await siteTechnicians(db, sites.map((x) => x.id), m, C.monthRange(m.slice(0, 7)).end);
  const allTechs = new Map();
  for (const list of techBySite.values()) for (const t of list) allTechs.set(t.id, t);
  return {
    company_id: company.id,
    customer: company.name,
    group: company.group_name || null,
    // group based contract: shown as the group, its companies are the lines
    billing_group: billingGroup,
    // the earliest Bill date of its contracts (missed once passed with the SOS not submitted)
    ...billDateInfo(m, company.bill_day, so ? so.status : "NOT_STARTED"),
    month: m,
    status: so ? so.status : "NOT_STARTED",
    notes: so?.notes || "",
    submitted_at: so?.submitted_at || null,
    submitted_by: so?.submitted_by_name || null,
    reopened_at: so?.reopened_at || null,
    reopened_by: so?.reopened_by_name || null,
    reopen_reason: so?.reopen_reason || null,
    invoiced,
    has_agreement: agreed.length > 0 || areas.length > 0 || submitted,
    // nothing to report this month: a Termite contract's area is entered on the SOS of the month its period starts
    termite_next: agreed.length > 0 || areas.length > 0 || submitted ? [] : await termiteNext(db, companyId),
    structures: [...new Set(agreed.map((a) => a.structure))],
    outlets: sites.map((s) => ({ site_id: s.id, name: s.name, technicians: techBySite.get(String(s.id)) || [] })),
    // who served the customer's outlets this month
    technicians: [...allTechs.values()].sort((a, b) => String(a.name).localeCompare(String(b.name))),
    lines,
    // Termite: one row per billing period of the month - the treated area completed
    area_lines: areas,
    totals: {
      assigned: lines.filter((l) => !l.is_extra).reduce((t, l) => t + l.assigned, 0),
      completed: lines.filter((l) => !l.is_extra).reduce((t, l) => t + (l.completed || 0), 0),
      extra: lines.filter((l) => l.is_extra).reduce((t, l) => t + (l.completed || 0), 0),
      not_entered: lines.filter((l) => !l.is_extra && l.completed === null).length,
      lines: agreedLinesCount,
    },
  };
}

/** The profile rate for an extra service: same outlet and service, else the same service anywhere. */
function rateFor(agreed, siteId, service) {
  // (a group's company line has one price for its services together, so an extra there is priced by Accounts)
  const same = agreed.filter((a) => !a.company_line && norm(a.service) === norm(service));
  const hit = same.find((a) => (a.site_id || null) === (siteId || null)) || same.find((a) => !a.site_id) || same[0];
  if (hit) return { rate: hit.rate, contract_id: hit.contract_id };
  // Not priced: billed on the contract that has services at that outlet (else the first), rate by Accounts.
  const home = agreed.find((a) => (a.site_id || null) === (siteId || null)) || agreed[0];
  return { rate: null, contract_id: home ? home.contract_id : null };
}

/**
 * Saves the SOS (and submits it when `submit`). body: { notes, lines: [{ contract_line_id, completed, remarks }],
 * extras: [{ site_id, service, completed, remarks }] }.
 */
async function saveSos(conn, req, companyId, month, body, { submit = false } = {}) {
  const m = monthStart(month);
  if (m > monthStart(C.todayIst())) throw C.bad("An SOS can be made up to the current month");
  const [[company]] = await conn.query("SELECT id, name FROM companies WHERE id = ?", [companyId]);
  if (!company) throw C.notFound("Customer not found");
  let so = await sosRow(conn, companyId, m, { lock: true });
  if (so?.status === "SUBMITTED") throw C.bad("This SOS is submitted. Reopen it to change it.");

  const agreed = await agreedLines(conn, companyId, m);
  const areasDue = await areaLines(conn, companyId, m);
  if (!agreed.length && !areasDue.length) throw C.bad(`${company.name} has no services billed per service for ${C.monthName(m)} in its billing profile`);
  const [siteRows] = await conn.query(`SELECT id, name FROM sites
      WHERE is_active = 1 AND company_id = ?
         OR company_id IN (SELECT cc.company_id FROM billing_contract_companies cc JOIN billing_contracts bc ON bc.id = cc.contract_id
                            WHERE bc.company_id = ? AND bc.status = 'ACTIVE')`, [companyId, companyId]);
  const sites = new Set(siteRows.map((s) => s.id));

  // a company line of a group contract has a row per service: { contract_line_id, service, completed }
  const given = (Array.isArray(body.lines) ? body.lines : []).map((l) => ({ ...l, contract_line_id: String(l?.contract_line_id || "") }));
  const rows = agreed.map((a, i) => {
    const g = savedFor(given, a) || {};
    const completed = C.num(g.completed, `${a.service}${a.company_line ? ` - ${a.company_line}` : ""}${a.site ? ` (${a.site})` : ""}: completed`, { integer: true, min: 0, max: 999 });
    if (submit && completed === null) throw C.bad(`Enter completed for ${a.service}${a.company_line ? ` - ${a.company_line}` : ""}${a.site ? ` at ${a.site}` : ""}`);
    return {
      contract_line_id: a.contract_line_id, contract_id: a.contract_id, site_id: a.site_id, service: a.service,
      assigned: a.per_month, completed, is_extra: 0, rate: null, remarks: C.str(g.remarks, "remarks", { max: 255 }), sort_order: i,
    };
  });
  // Termite only (no services agreed): an extra is extra AREA in sq. m / sq. ft, billed at the contract's
  // rate for that unit (from the customer's billing profile), not a count of services.
  const termiteOnly = !agreed.length && areasDue.length > 0;
  const unitKey = (u) => (/ft/i.test(u || "") ? "ft" : "m");
  const extras = (Array.isArray(body.extras) ? body.extras : []).map((x, i) => {
    const service = C.str(x?.service, `Extra service ${i + 1}`, { required: true, max: 255 });
    const siteId = C.str(x?.site_id, `Extra service ${i + 1}: outlet`, { max: 20 });
    if (siteId && !sites.has(siteId)) throw C.bad("An extra service is for an outlet of another customer");
    if (termiteOnly) {
      const area = C.num(x?.area, `Extra ${service}: area`, { required: true, min: 0.01, max: 9999999.99 });
      const unit = C.str(x?.unit, `Extra ${service}: unit`, { required: true, max: 20 });
      const same = areasDue.filter((a) => unitKey(a.unit) === unitKey(unit));
      const home = same.find((a) => (a.site_id || null) === (siteId || null)) || same[0];
      if (!home) throw C.bad(`Extra ${service}: this customer has no Termite rate per ${unitKey(unit) === "ft" ? "sq. ft" : "sq. m"}`);
      return {
        contract_line_id: null, contract_id: home.contract_id, site_id: siteId, service, assigned: 0, completed: null, area, unit: home.unit,
        is_extra: 1, rate: Number(home.rate), remarks: C.str(x?.remarks, "remarks", { max: 255 }), sort_order: 1000 + i,
      };
    }
    const completed = C.num(x?.completed, `Extra ${service}: how many`, { required: true, integer: true, min: 1, max: 999 });
    const priced = rateFor(agreed, siteId, service);
    // No services agreed (Termite only): the extra is billed on the Termite contract (rate by Accounts).
    const homeArea = priced.contract_id ? null : areasDue.find((a) => (a.site_id || null) === (siteId || null)) || areasDue[0];
    return {
      contract_line_id: null, contract_id: priced.contract_id || homeArea?.contract_id || null, site_id: siteId, service, assigned: 0, completed,
      is_extra: 1, rate: priced.rate, remarks: C.str(x?.remarks, "remarks", { max: 255 }), sort_order: 1000 + i,
    };
  });
  // Termite: the treated area completed in each billing period (sq. m / sq. ft, decimals allowed).
  const givenAreas = new Map((Array.isArray(body.areas) ? body.areas : []).map((a) => [`${a?.contract_line_id || ""}|${a?.period_start || ""}`, a]));
  const areaRows = areasDue.map((a, i) => {
    const g = givenAreas.get(`${a.contract_line_id}|${a.period_start}`) || {};
    const when = a.period_start === a.period_end ? C.dmy(a.period_start) : `${C.dmy(a.period_start)} to ${C.dmy(a.period_end)}`;
    const area = C.num(g.area, `${a.service} (${when}): area`, { min: 0, max: 9999999.99 });
    if (submit && area === null) throw C.bad(`Enter the area completed for ${a.service} (${when})`);
    return {
      kind: "AREA", contract_line_id: a.contract_line_id, contract_id: a.contract_id, site_id: a.site_id, service: a.service,
      period_start: a.period_start, period_end: a.period_end, area, unit: a.unit,
      assigned: 0, completed: null, is_extra: 0, rate: null, remarks: C.str(g.remarks, "remarks", { max: 255 }), sort_order: 500 + i,
    };
  });
  const notes = C.str(body.notes, "notes", { max: 1000 });

  if (!so) {
    const id = uuid();
    await conn.query("INSERT INTO billing_sos (id, company_id, month, status, notes, created_by, updated_by) VALUES (?, ?, ?, 'DRAFT', ?, ?, ?)", [id, companyId, m, notes, req.user.id, req.user.id]);
    so = { id };
  } else {
    await conn.query("UPDATE billing_sos SET notes = ?, updated_by = ? WHERE id = ?", [notes, req.user.id, so.id]);
  }
  await conn.query("DELETE FROM billing_sos_lines WHERE sos_id = ?", [so.id]);
  for (const r of [...rows, ...extras, ...areaRows]) {
    await conn.query(
      `INSERT INTO billing_sos_lines
         (id, sos_id, kind, contract_line_id, contract_id, site_id, service, period_start, period_end, assigned, completed, area, unit, is_extra, rate, remarks, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        uuid(), so.id, r.kind || "SERVICE", r.contract_line_id, r.contract_id, r.site_id, r.service, r.period_start || null, r.period_end || null,
        r.assigned, r.completed, r.area ?? null, r.unit || null, r.is_extra, r.rate, r.remarks, r.sort_order,
      ]
    );
  }
  if (submit) {
    await conn.query("UPDATE billing_sos SET status = 'SUBMITTED', submitted_by = ?, submitted_at = NOW() WHERE id = ?", [req.user.id, so.id]);
    const done = rows.reduce((t, r) => t + r.completed, 0);
    const assigned = rows.reduce((t, r) => t + r.assigned, 0);
    const extra = extras.reduce((t, r) => t + (r.completed || 0), 0);
    const areaText = areaRows.length ? `${areaRows.length} termite period${areaRows.length === 1 ? "" : "s"} with the area completed` : "";
    await logAudit(conn, req, {
      module: "BILLING", action: "SOS_SUBMITTED", entity_type: "BILLING_SOS", entity_id: so.id,
      entity_label: `${company.name} ${C.monthName(m)}`, customer_id: companyId,
      summary: `SOS ${C.monthName(m)} submitted: ${[rows.length ? `${done} of ${assigned} completed${extra ? `, ${extra} extra` : ""}` : "", areaText].filter(Boolean).join("; ")}`,
    });
    return { id: so.id, submitted: true, summary: { assigned, completed: done, extra, areas: areaRows.length }, customer: company.name, company_id: company.id, month: m };
  }
  return { id: so.id, submitted: false };
}

/** Tells Accounts that an SOS arrived (after the transaction). */
async function notifyAccounts(db, result) {
  try {
    const [users] = await db.query(
      "SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name IN (?) AND (u.is_active IS NULL OR u.is_active = 1)",
      [ACCOUNTS_ROLES]
    );
    if (!users.length) return;
    const s = result.summary;
    await notifyUsers(users.map((u) => u.id), {
      type: "SOS_SUBMITTED",
      title: `SOS received: ${result.customer}`,
      message: `${C.monthName(result.month)}: ${[
        s.assigned || s.completed || s.extra ? `${s.completed} of ${s.assigned} services completed${s.extra ? `, ${s.extra} extra` : ""}` : "",
        s.areas ? `termite area entered for ${s.areas} period${s.areas === 1 ? "" : "s"}` : "",
      ].filter(Boolean).join("; ")}. Ready for the Bill Run.`,
      entityType: "billing_sos",
      entityId: result.company_id ? `${result.company_id}:${String(result.month).slice(0, 7)}` : result.id,
    });
  } catch (err) {
    console.error("SOS notification failed:", err.message);
  }
}

/**
 * Reopens a submitted SOS (Service Coordinator to correct it, or Accounts sending it back).
 * Removes the drafts made from it; refused once the month is invoiced.
 */
async function reopenSos(conn, req, companyId, month, reason) {
  const m = monthStart(month);
  const so = await sosRow(conn, companyId, m, { lock: true });
  if (!so) throw C.notFound("No SOS for this month");
  if (so.status !== "SUBMITTED") throw C.bad("This SOS is not submitted");
  const invoiced = await invoicedFor(conn, companyId, m);
  if (invoiced.length) throw C.bad(`${C.monthName(m)} is already invoiced (${invoiced.join(", ")}). Cancel the invoice first to change the SOS.`);

  // Drafts that used this month are removed: the Bill Run makes them again from the corrected SOS.
  const [drafts] = await conn.query(
    `SELECT id, DATE_FORMAT(period_start, '%Y-%m-%d') AS ps, DATE_FORMAT(period_end, '%Y-%m-%d') AS pe
       FROM billing_invoices WHERE company_id = ? AND status = 'DRAFT' AND period_start IS NOT NULL FOR UPDATE`,
    [companyId]
  );
  const stale = drafts.filter((d) => monthStarts(d.ps, monthsIn(d.ps, d.pe)).includes(m)).map((d) => d.id);
  if (stale.length) await conn.query("DELETE FROM billing_invoices WHERE id IN (?) AND status = 'DRAFT'", [stale]);

  await conn.query(
    "UPDATE billing_sos SET status = 'DRAFT', reopened_by = ?, reopened_at = NOW(), reopen_reason = ?, updated_by = ? WHERE id = ?",
    [req.user.id, reason, req.user.id, so.id]
  );
  await logAudit(conn, req, {
    module: "BILLING", action: "SOS_REOPENED", entity_type: "BILLING_SOS", entity_id: so.id,
    entity_label: `${companyId} ${C.monthName(m)}`, customer_id: companyId,
    summary: `SOS ${C.monthName(m)} reopened${stale.length ? `, ${stale.length} draft invoice(s) removed` : ""}`, reason,
  });
  return { id: so.id, drafts_removed: stale.length, submitted_by: so.submitted_by };
}

/**
 * Tells Accounts that the Service Coordinator reopened a submitted SOS to correct it (after the
 * transaction), with the reason and how many draft invoices were removed. Not sent when Accounts
 * themselves sent it back. entity_id "<companyId>:<YYYY-MM>" opens that SOS from the notification.
 */
async function notifyReopened(db, { companyId, companyName, month, byUserId, byName, reason, draftsRemoved }) {
  try {
    const [users] = await db.query(
      "SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name IN (?) AND (u.is_active IS NULL OR u.is_active = 1) AND u.id <> ?",
      [ACCOUNTS_ROLES, byUserId]
    );
    if (!users.length) return;
    await notifyUsers(users.map((u) => u.id), {
      type: "SOS_REOPENED",
      title: `SOS reopened: ${companyName}`,
      message: `${C.monthName(month)} reopened by ${byName || "the Service Coordinator"} to correct${reason ? `: ${reason}` : ""}.` +
        (draftsRemoved ? ` ${draftsRemoved} draft invoice${draftsRemoved === 1 ? " was" : "s were"} removed - it comes back in the Bill Run once the SOS is submitted again.` : " Wait for it to be submitted again before billing."),
      entityType: "billing_sos",
      entityId: `${companyId}:${String(month).slice(0, 7)}`,
    });
  } catch (err) {
    console.error("SOS notification failed:", err.message);
  }
}

/** Tells the coordinator who submitted it that Accounts sent the SOS back (after the transaction). */
async function notifySentBack(companyName, month, submittedBy, byUserId, reason, companyId = null) {
  if (!submittedBy || Number(submittedBy) === Number(byUserId)) return;
  try {
    await notifyUsers([submittedBy], {
      type: "SOS_SENT_BACK",
      title: `SOS sent back: ${companyName}`,
      message: `${C.monthName(month)} needs a correction${reason ? `: ${reason}` : ""}. Open it in Monthly SOS, correct and submit again.`,
      entityType: "billing_sos",
      entityId: companyId ? `${companyId}:${String(month).slice(0, 7)}` : null,
    });
  } catch (err) {
    console.error("SOS notification failed:", err.message);
  }
}

/** Submitted SOS lines of a customer for these months (for billing): Map month -> lines. */
async function submittedFor(db, companyId, months) {
  const out = new Map();
  if (!months.length) return out;
  const [rows] = await db.query(
    `SELECT DATE_FORMAT(so.month, '%Y-%m-%d') AS month, so.submitted_at, l.*
       FROM billing_sos so JOIN billing_sos_lines l ON l.sos_id = so.id
      WHERE so.company_id = ? AND so.status = 'SUBMITTED' AND so.month IN (?)`,
    [companyId, months]
  );
  const [subs] = await db.query("SELECT DATE_FORMAT(month, '%Y-%m-%d') AS month FROM billing_sos WHERE company_id = ? AND status = 'SUBMITTED' AND month IN (?)", [companyId, months]);
  for (const s of subs) out.set(s.month, []);
  for (const r of rows) out.get(r.month)?.push(r);
  return out;
}

/**
 * When a customer's SOS for a month is due: { bill_day, bill_date, missed_days }. bill_day = the earliest
 * Bill date of its contracts (null = none set). The SOS reports the month's completed services, so it is
 * due on that day after the month ends - the same day the bill is raised: November SOS, day 10 -> 10 Dec
 * (day 30 / 31 -> the month's last day). missed_days > 0 once that date has passed and the SOS is still
 * not submitted.
 */
function billDateInfo(month, day, status) {
  const d = Number(day);
  if (!(d >= 1 && d <= 31)) return { bill_day: null, bill_date: null, missed_days: 0 };
  const m = monthStart(month).slice(0, 7);
  const dayIn = (ym) => {
    const [y, mm] = ym.split("-").map(Number);
    return `${ym}-${String(Math.min(d, new Date(Date.UTC(y, mm, 0)).getUTCDate())).padStart(2, "0")}`;
  };
  const monthEnd = C.monthRange(m).end;
  const same = dayIn(m);
  const billDate = same >= monthEnd ? same : dayIn(C.addMonths(`${m}-01`, 1).slice(0, 7));
  const today = C.todayIst();
  return { bill_day: d, bill_date: billDate, missed_days: status !== "SUBMITTED" && billDate < today ? C.daysBetween(billDate, today) : 0 };
}

/**
 * Technicians who served each customer in the month: visits (not cancelled or missed) at the
 * customer's outlets, and for a group contract at every company of the group. Map company_id ->
 * [{ id, name }] sorted by name.
 */
async function techniciansFor(db, companyIds, monthFirst, monthEnd) {
  const out = new Map();
  if (!companyIds.length) return out;
  // company the SOS row is for -> the companies whose outlets count for it (itself + its group)
  const members = new Map(companyIds.map((id) => [String(id), new Set([String(id)])]));
  const [groupRows] = await db.query(
    `SELECT bc.company_id, cc.company_id AS member_id
       FROM billing_contracts bc JOIN billing_contract_companies cc ON cc.contract_id = bc.id
      WHERE bc.contract_kind = 'GROUP' AND bc.status = 'ACTIVE' AND bc.company_id IN (?)`,
    [companyIds]
  );
  for (const r of groupRows) members.get(String(r.company_id))?.add(String(r.member_id));
  const allIds = [...new Set([...members.values()].flatMap((set) => [...set]))];
  const [rows] = await db.query(
    `SELECT DISTINCT s.company_id, u.id, TRIM(u.name) AS name
       FROM job_visits v
       JOIN jobs j ON j.id = v.job_id
       JOIN sites s ON s.id = j.company_id
       JOIN visit_technicians vt ON vt.visit_id = v.id
       JOIN users u ON u.id = vt.technician_id
      WHERE s.company_id IN (?) AND v.status NOT IN ('CANCELED', 'MISSED')
        AND COALESCE(v.completed_at, v.scheduled_date) >= ? AND COALESCE(v.completed_at, v.scheduled_date) < DATE_ADD(?, INTERVAL 1 DAY)`,
    [allIds, monthFirst, monthEnd]
  );
  const bySite = new Map();
  for (const r of rows) {
    const key = String(r.company_id);
    if (!bySite.has(key)) bySite.set(key, new Map());
    bySite.get(key).set(String(r.id), r.name);
  }
  for (const [companyId, set] of members) {
    const techs = new Map();
    for (const member of set) for (const [id, name] of bySite.get(member) || []) techs.set(id, name);
    out.set(companyId, [...techs].map(([id, name]) => ({ id, name })).sort((a, b) => String(a.name).localeCompare(String(b.name))));
  }
  return out;
}

/** Month overview: every customer with services to report, and where its SOS stands. */
async function monthOverview(db, month, { q = null, groupId = null, companyIds = [] } = {}) {
  const m = monthStart(month);
  const end = C.monthRange(m.slice(0, 7)).end;
  const [rows] = await db.query(
    `SELECT c.id AS company_id, c.name, g.name AS group_name, MIN(bc.bill_day) AS bill_day,
            COUNT(DISTINCT l.id) AS services, COUNT(DISTINCT l.site_id) AS outlets, COALESCE(SUM(IF(l.pricing_basis = 'PER_SERVICE', l.default_qty, 0)), 0) AS assigned,
            SUM(l.pricing_basis = 'PER_SERVICE') AS counted_lines,
            so.id AS sos_id, so.status, so.submitted_at, su.name AS submitted_by,
            (SELECT GROUP_CONCAT(s2.name ORDER BY s2.name SEPARATOR ', ') FROM sites s2 WHERE s2.is_active = 1 AND s2.company_id = c.id) AS outlet_names,
            (SELECT COALESCE(SUM(sl.completed), 0) FROM billing_sos_lines sl WHERE sl.sos_id = so.id AND sl.is_extra = 0) AS completed,
            (SELECT COALESCE(SUM(sl.completed), 0) FROM billing_sos_lines sl WHERE sl.sos_id = so.id AND sl.is_extra = 1) AS extra
       FROM billing_contract_lines l
       JOIN billing_contracts bc ON bc.id = l.contract_id
       JOIN companies c ON c.is_active = 1 AND c.id = bc.company_id
       LEFT JOIN group_name g ON g.id = c.group_id
       LEFT JOIN billing_sos so ON so.company_id = c.id AND so.month = ?
       LEFT JOIN users su ON su.id = so.submitted_by
      WHERE bc.status = 'ACTIVE' AND bc.start_date <= ? AND (bc.end_date IS NULL OR bc.end_date >= ?)
        AND l.is_active = 1 AND l.item_kind = 'SERVICE'
        AND (l.pricing_basis = 'PER_SERVICE' OR (bc.billing_type = 'TERMITE' AND l.pricing_basis = 'PER_UNIT' AND l.unit LIKE 'sq%'))
        AND l.effective_from <= ? AND (l.effective_to IS NULL OR l.effective_to >= ?)
        -- not the months billed before this software ("First bill from", e.g. in Vyapar): a month is
        -- listed once it is still to be billed here, or when an SOS was made for it
        AND (so.id IS NOT NULL OR bc.next_period_start <= ?)
        AND (? IS NULL OR c.group_id = ?)
        ${companyIds.length ? "AND c.id IN (?)" : ""}
        AND (? IS NULL OR c.name LIKE CONCAT('%', ?, '%') OR g.name LIKE CONCAT('%', ?, '%')
             -- a group contract is found by any of its companies
             OR EXISTS (SELECT 1 FROM billing_contract_companies cc JOIN companies co ON co.is_active = 1 AND co.id = cc.company_id
                         WHERE cc.contract_id = bc.id AND co.name LIKE CONCAT('%', ?, '%')))
      GROUP BY c.id, c.name, g.name, so.id, so.status, so.submitted_at, su.name
      ORDER BY c.name`,
    [m, end, m, end, m, end, groupId, groupId, ...(companyIds.length ? [companyIds] : []), q, q, q, q]
  );
  const groups = await groupBillingFor(db, rows.map((r) => r.company_id));
  const technicians = await techniciansFor(db, rows.map((r) => r.company_id), m, end);
  const list = rows.map((r) => ({
    company_id: r.company_id,
    customer: r.name,
    group: r.group_name || null,
    billing_group: groups.get(r.company_id) || null,
    // the earliest Bill date of its contracts in this month; missed once passed with the SOS not submitted
    ...billDateInfo(m, r.bill_day, r.sos_id ? r.status : "NOT_STARTED"),
    services: Number(r.services),
    outlets: Number(r.outlets),
    outlet_names: r.outlet_names || "",
    // who served the customer's outlets this month (the Technician column and filter)
    technicians: technicians.get(String(r.company_id)) || [],
    assigned: Number(r.assigned),
    // only Termite (area) lines: nothing is counted, so Assigned / Completed do not apply
    area_only: Number(r.counted_lines) === 0,
    completed: r.sos_id ? Number(r.completed) : null,
    extra: r.sos_id ? Number(r.extra) : 0,
    status: r.sos_id ? r.status : "NOT_STARTED",
    submitted_at: r.submitted_at || null,
    submitted_by: r.submitted_by || null,
  }));
  const submitted = list.filter((r) => r.status === "SUBMITTED");
  return {
    month: m,
    rows: list,
    summary: {
      customers: list.length,
      submitted: submitted.length,
      draft: list.filter((r) => r.status === "DRAFT").length,
      not_started: list.filter((r) => r.status === "NOT_STARTED").length,
      assigned: submitted.reduce((t, r) => t + r.assigned, 0),
      completed: submitted.reduce((t, r) => t + (r.completed || 0), 0),
      extra: submitted.reduce((t, r) => t + r.extra, 0),
    },
  };
}

module.exports = {
  monthStart, monthStarts, monthsIn, agreedLines, areaLines, isAreaLine, billMonthOf, areaMonthOf, sosView, saveSos, notifyAccounts, reopenSos, notifySentBack, notifyReopened,
  submittedFor, monthOverview, invoicedFor,
};
