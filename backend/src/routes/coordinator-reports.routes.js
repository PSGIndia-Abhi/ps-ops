// Reports > Service Coordinator (Admin panel). Read-only.
//
// GET /api/reports/service-coordinator?from=YYYY-MM-DD&to=YYYY-MM-DD (or ?month=YYYY-MM)
//   sos    - one row per customer + outlet + service in the month's service plan (a date range: every
//            month it touches, each row with its month - an SOS is monthly): services
//            planned (frequency), scheduled, not scheduled, done, pending and the technicians.
//            Planned / done follow the Service Tracker (billing/tracker.service) so both agree.
//   starts - billing contracts starting in the period: customer, start date, sales person,
//            frequency, technicians, type of service, amount (rates, excl. GST), area.
//   stops  - contracts ended or paused in the period: the same, plus the reason.
//
// Access: admin (all branches) and admin assistant (own branch), like Reports > Technicians.

const express = require("express");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const { trackerForMonth, planFor } = require("../services/billing/tracker.service");
const { todayIst, monthRange } = require("../services/billing/common");
const { sendReportWorkbook, fmtDate, label } = require("../utils/reportExcel");
const { reportPeriod } = require("../utils/reportPeriod");

const router = express.Router();
// Admin only (the admin assistant sees just the Technician and Supervisor reports).
const ALLOWED = ["admin"];

const FREQ = { 1: "Monthly", 3: "Quarterly", 4: "Every 4 months", 6: "Half-yearly", 12: "Yearly" };
const TYPE = { AMC: "AMC", ONE_TIME: "One time", TERMITE: "Termite", CHEMICAL: "Chemical" };

// Admin: everything. Admin assistant: customers of their branch. A Service Coordinator (their own
// "My report"): customers of their branch - customers are not assigned to one coordinator - or every
// customer when they have no branch.
async function access(req, res) {
  const role = req.user?.role_name || req.user?.role;
  const perms = req.user?.permissions || [];
  const coordinator = role === "Service Coordinator" || perms.includes("MANAGE_SERVICE_PLANS");
  if (!ALLOWED.includes(role) && !coordinator) {
    res.status(403).json({ error: "This report is for admin and service coordinators" });
    return null;
  }
  if (role === "admin") return { companyIds: null };
  const mine = !ALLOWED.includes(role);
  const [[me]] = await pool.query("SELECT branch_id FROM users WHERE id = ?", [req.user.id]);
  if (!me?.branch_id) {
    if (mine) return { companyIds: null, mine };
    res.status(403).json({ error: "Branch not assigned" });
    return null;
  }
  const [rows] = await pool.query("SELECT DISTINCT company_id FROM sites WHERE branch_id = ?", [me.branch_id]);
  return { companyIds: new Set(rows.map((r) => String(r.company_id))), mine };
}

const inScope = (scope, companyId) => !scope.companyIds || scope.companyIds.has(String(companyId));
const uniq = (list) => [...new Set(list.filter(Boolean))];

// Technicians on the visits (not cancelled) of some outlets / customers in a date range.
async function techniciansOn({ siteIds = [], companyIds = [] }, from, to) {
  const sites = uniq(siteIds);
  const customers = uniq(companyIds);
  if (!sites.length && !customers.length) return [];
  const [rows] = await pool.query(
    `SELECT DISTINCT j.company_id AS site_id, s.company_id AS customer_id, j.sub_service, u.name
       FROM job_visits v
       JOIN jobs j ON j.id = v.job_id
       JOIN visit_technicians vt ON vt.visit_id = v.id
       JOIN users u ON u.id = vt.technician_id
       LEFT JOIN sites s ON s.id = j.company_id
      WHERE j.is_archived = 0 AND v.status <> 'CANCELED'
        AND (j.company_id IN (?) OR s.company_id IN (?))
        AND v.scheduled_date >= ? AND (? IS NULL OR v.scheduled_date < ?)`,
    [sites.length ? sites : [null], customers.length ? customers : [null], from, to, to]
  );
  return rows;
}

/* ---------------- SOS: planned vs scheduled vs done ---------------- */
/**
 * One coordinator's activity in the month (admin "person" filter): the customers whose SOS they
 * created, edited or submitted, or whose services-done numbers they typed.
 */
async function customersWorkedBy(userId, monthStart) {
  const [rows] = await pool.query(
    `SELECT company_id FROM billing_sos
      WHERE month = ? AND (created_by = ? OR updated_by = ? OR submitted_by = ?)
     UNION
     SELECT company_id FROM billing_service_months WHERE month = ? AND updated_by = ?`,
    [monthStart, userId, userId, userId, monthStart, userId]
  );
  return new Set(rows.map((r) => String(r.company_id)));
}

/** The Service Coordinators the viewer may pick (admin: all; admin assistant: their branch). */
async function coordinatorsFor(req) {
  const role = req.user?.role_name || req.user?.role;
  let branchId = null;
  if (role !== "admin") {
    const [[me]] = await pool.query("SELECT branch_id FROM users WHERE id = ?", [req.user.id]);
    branchId = me?.branch_id || null;
  }
  const [rows] = await pool.query(
    `SELECT DISTINCT u.id, u.name
       FROM users u
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN role_permissions rp ON rp.role_id = r.id
       LEFT JOIN permissions p ON p.id = rp.permission_id
      WHERE (r.name = 'Service Coordinator' OR p.name = 'MANAGE_SERVICE_PLANS')
        AND r.name <> 'admin' AND COALESCE(u.is_active, 1) = 1
        ${branchId ? "AND u.branch_id = ?" : ""}
      ORDER BY u.name`,
    branchId ? [branchId] : []
  );
  return rows.map((r) => ({ id: r.id, name: String(r.name || "").trim() }));
}

async function sosPart(month, scope) {
  const tracker = await trackerForMonth(pool, month);
  const worked = scope.person ? await customersWorkedBy(scope.person, monthRange(month).start) : null;
  const rows = tracker.rows.filter((r) => inScope(scope, r.company_id) && (!worked || worked.has(String(r.company_id))));
  const range = monthRange(month);
  const techRows = await techniciansOn(
    { siteIds: rows.map((r) => r.site_id), companyIds: rows.filter((r) => !r.site_id).map((r) => r.company_id) },
    range.start,
    range.next
  );
  const techFor = (r) =>
    uniq(
      techRows
        .filter((t) => t.sub_service === r.sub_service && (r.site_id ? t.site_id === r.site_id : String(t.customer_id) === String(r.company_id)))
        .map((t) => t.name)
    ).sort();

  // Statement of Service status per customer for the month.
  const companyIds = uniq(rows.map((r) => r.company_id));
  const sosStatus = new Map();
  const sosBy = new Map(); // who submitted (or last updated) the month's SOS
  if (companyIds.length) {
    const [sos] = await pool.query(
      `SELECT b.company_id, b.status, COALESCE(su.name, uu.name) AS by_name
         FROM billing_sos b
         LEFT JOIN users su ON su.id = b.submitted_by
         LEFT JOIN users uu ON uu.id = COALESCE(b.updated_by, b.created_by)
        WHERE b.month = ? AND b.company_id IN (?)`,
      [range.start, companyIds]
    );
    for (const s of sos) {
      sosStatus.set(String(s.company_id), s.status);
      sosBy.set(String(s.company_id), s.by_name || null);
    }
  }

  const out = rows.map((r) => {
    // Visits in the month: done (from jobs), missed and still to come = everything scheduled.
    // A service the coordinator typed as done was scheduled too, even if not booked as a visit.
    const scheduled = Math.max(r.jobs_done + (r.missed_dates?.length || 0) + r.scheduled_after_today, r.done);
    return {
      company_id: r.company_id,
      customer: String(r.customer || "").trim(),
      site: r.site,
      service: r.sub_service,
      frequency: `${r.planned} / month`,
      planned: r.planned,
      scheduled,
      not_scheduled: Math.max(r.planned - scheduled, 0),
      done: r.done,
      pending: r.pending,
      technicians: techFor(r),
      sos_status: sosStatus.get(String(r.company_id)) || "NOT_STARTED",
      sos_by: sosBy.get(String(r.company_id)) || null,
      status: r.status,
    };
  });
  const sum = (k) => out.reduce((t, r) => t + r[k], 0);
  return {
    summary: {
      customers: companyIds.length,
      planned: sum("planned"),
      scheduled: sum("scheduled"),
      not_scheduled: sum("not_scheduled"),
      done: sum("done"),
      pending: sum("pending"),
      sos_submitted: [...sosStatus.values()].filter((s) => s === "SUBMITTED").length,
    },
    rows: out,
  };
}

/**
 * The SOS part for a period: the month's SOS, or for a date range every month it touches, each row
 * with its month (YYYY-MM) and the summary added up over the months.
 */
async function sosForPeriod(months, scope) {
  const parts = [];
  for (const m of months) parts.push(await sosPart(m, scope)); // one month at a time: each reads the tracker
  const rows = parts.flatMap((p, i) => p.rows.map((r) => ({ ...r, month: months[i] })));
  const sum = (k) => parts.reduce((t, p) => t + p.summary[k], 0);
  return {
    summary: {
      customers: new Set(rows.map((r) => String(r.company_id))).size,
      planned: sum("planned"),
      scheduled: sum("scheduled"),
      not_scheduled: sum("not_scheduled"),
      done: sum("done"),
      pending: sum("pending"),
      sos_submitted: sum("sos_submitted"),
    },
    rows,
  };
}

/* ---------------- Service start / stop lists (billing contracts) ---------------- */
async function contractRows(where, params, scope) {
  const [contracts] = await pool.query(
    `SELECT bc.id, bc.contract_code, bc.company_id, COALESCE(NULLIF(c.display_name, ''), c.name) AS customer,
            DATE_FORMAT(bc.start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(bc.end_date, '%Y-%m-%d') AS end_date,
            bc.billing_type, bc.frequency_months, bc.site_id, bc.status, bc.status_reason,
            DATE_FORMAT(bc.updated_at, '%Y-%m-%d') AS updated_on
       FROM billing_contracts bc
       JOIN companies c ON c.is_active = 1 AND c.id = bc.company_id
      WHERE (${where})${scope.person ? " AND (bc.created_by = ? OR bc.updated_by = ?)" : ""}
      ORDER BY bc.start_date, customer`,
    scope.person ? [...params, scope.person, scope.person] : params
  );
  const list = contracts.filter((c) => inScope(scope, c.company_id));
  if (!list.length) return [];
  const ids = list.map((c) => c.id);
  const companyIds = uniq(list.map((c) => c.company_id));

  const [lines] = await pool.query(
    `SELECT contract_id, site_id, item_name, plan_sub_service, pricing_basis, unit, rate, default_qty
       FROM billing_contract_lines WHERE contract_id IN (?) AND is_active = 1 ORDER BY sort_order`,
    [ids]
  );
  // Sales person: the lead that was converted into this customer.
  const [sales] = await pool.query(
    `SELECT cv.company_id, u.name
       FROM crm_lead_conversions cv
       JOIN crm_leads l ON l.id = cv.lead_id
       JOIN users u ON u.id = l.assigned_sales_employee_id
      WHERE cv.company_id IN (?) AND cv.is_existing_customer = 0`,
    [companyIds]
  );
  const [sites] = await pool.query(
    "SELECT id, company_id, name, city, address FROM sites WHERE is_active = 1 AND company_id IN (?) AND is_active = 1",
    [companyIds]
  );
  const earliest = list.reduce((m, c) => (c.start_date < m ? c.start_date : m), list[0].start_date);
  const techRows = await techniciansOn({ companyIds }, earliest, null);

  const out = [];
  for (const c of list) {
    const cLines = lines.filter((l) => l.contract_id === c.id);
    const plan = await planFor(pool, c.company_id, c.start_date);
    const planLines = (plan?.lines || []).filter((p) => !c.site_id || p.site_id === c.site_id);
    const services = uniq(cLines.map((l) => l.plan_sub_service || l.item_name));
    const freq = uniq(
      planLines
        .filter((p) => !services.length || services.includes(p.sub_service))
        .map((p) => `${p.sub_service}: ${p.visits_per_month}/month`)
    );
    // One entry per service: visits per month (summed over the contract's outlets in the plan) and rate.
    const billingFreq = FREQ[c.frequency_months] || (c.billing_type === "ONE_TIME" ? "One time" : null);
    const serviceLines = services.map((name) => {
      const perMonth = planLines.filter((p) => p.sub_service === name).reduce((t, p) => t + Number(p.visits_per_month || 0), 0);
      const line = cLines.find((l) => (l.plan_sub_service || l.item_name) === name);
      return {
        service: name,
        visits_per_month: perMonth || null,
        frequency: perMonth ? `${perMonth} / month` : billingFreq,
        rate: line ? Number(line.rate) : null,
        basis: line ? line.pricing_basis : null,
        unit: line ? line.unit : null,
      };
    });
    // Sites of the contract: its lines' outlets, else the contract's outlet, else every outlet of the customer.
    const lineSites = uniq(cLines.map((l) => l.site_id));
    const cSites = sites.filter((s) =>
      String(s.company_id) === String(c.company_id) &&
      (lineSites.length ? lineSites.includes(s.id) : !c.site_id || s.id === c.site_id));
    out.push({
      id: c.id,
      contract_code: c.contract_code,
      company_id: c.company_id,
      customer: String(c.customer || "").trim(),
      start_date: c.start_date,
      end_date: c.end_date,
      status: c.status,
      reason: c.status_reason || null,
      billing_type: TYPE[c.billing_type] || c.billing_type,
      sales_person: uniq(sales.filter((s) => String(s.company_id) === String(c.company_id)).map((s) => s.name)).join(", ") || null,
      frequency: freq.length ? freq.join(" · ") : FREQ[c.frequency_months] || (c.billing_type === "ONE_TIME" ? "One time" : null),
      technicians: uniq(techRows.filter((t) => String(t.customer_id) === String(c.company_id)).map((t) => t.name)).sort(),
      services,
      service_lines: serviceLines,
      amount: Math.round(cLines.reduce((t, l) => t + Number(l.rate || 0), 0) * 100) / 100,
      lines: cLines.map((l) => ({ service: l.plan_sub_service || l.item_name, basis: l.pricing_basis, unit: l.unit, rate: Number(l.rate) })),
      area: uniq(cSites.map((s) => s.city)).join(", ") || null,
      outlets: cSites.map((s) => s.name),
    });
  }
  return out;
}

router.get("/service-coordinator", auth, async (req, res) => {
  try {
    const scope = await access(req, res);
    if (!scope) return;
    const period = reportPeriod(req.query);
    const { month } = period;
    const range = { start: period.start, next: period.next };
    // SOS is read month by month; a longer range would make the report slow.
    if (period.months.length > 12) return res.status(400).json({ error: "Choose a period of up to 12 months" });

    // Admin / admin assistant: everyone (default) or one coordinator (?user_id=).
    const people = scope.mine ? [] : await coordinatorsFor(req);
    const pick = Number(req.query.user_id);
    if (!scope.mine && pick) {
      const person = people.find((p) => p.id === pick);
      if (!person) return res.status(404).json({ error: "That coordinator was not found" });
      scope.person = pick;
      scope.personName = person.name;
    }

    const [sos, starts, stops] = await Promise.all([
      sosForPeriod(period.months, scope),
      contractRows("bc.start_date >= ? AND bc.start_date < ?", [range.start, range.next], scope),
      // Ended / paused in the period (by end date, or by when it was changed when no end date).
      contractRows(
        `(bc.end_date >= ? AND bc.end_date < ?)
          OR (bc.status IN ('ENDED','PAUSED') AND bc.end_date IS NULL AND bc.updated_at >= ? AND bc.updated_at < ?)`,
        [range.start, range.next, range.start, range.next],
        scope
      ),
    ]);
    const payload = {
      month,
      months: period.months,
      from: period.from,
      to: period.to,
      period: period.label,
      file_label: period.fileLabel,
      as_of: todayIst(),
      mine: Boolean(scope.mine),
      person: scope.person ? { id: scope.person, name: scope.personName } : null,
      people,
      sos,
      starts,
      stops,
    };
    if (["xlsx", "pdf"].includes(req.query.format)) return sendCoordinatorExcel(res, payload, req.query.sheet);
    res.json(payload);
  } catch (err) {
    console.error("Service coordinator report error:", err);
    res.status(500).json({ error: "Failed to load the service coordinator report" });
  }
});

// Excel: summary, SOS, service start and service stop.
function sendCoordinatorExcel(res, d, only = null) {
  const s = d.sos.summary;
  const contractColumns = (stop) => [
    { header: "Customer", key: "customer", width: 28 },
    { header: "Site / area", key: "site", width: 28 },
    { header: "Contract", key: "contract", width: 14 },
    { header: "Start date", key: "start", width: 14 },
    ...(stop ? [{ header: "Stop date", key: "stop", width: 14 }, { header: "Status", key: "status", width: 11 }] : []),
    { header: "Sales person", key: "sales", width: 20 },
    { header: "Type of service", key: "services", width: 34 },
    { header: "Frequency", key: "frequency", width: 14 },
    { header: "Rate", key: "rates", width: 12 },
    { header: "Technicians", key: "technicians", width: 30 },
    { header: "Amount (excl. GST)", key: "amount", width: 18 },
    ...(stop ? [{ header: "Reason for stop", key: "reason", width: 40 }] : []),
  ];
  // Several services: one per line inside the cell, the frequency and rate lines up beside each.
  const contractRow = (r) => {
    const lines = r.service_lines || [];
    return {
      customer: r.customer,
      site: [(r.outlets || []).join(", "), r.area].filter(Boolean).join(" - "),
      contract: r.contract_code, start: fmtDate(r.start_date), stop: fmtDate(r.end_date),
      status: r.status === "ENDED" ? "Stopped" : label(r.status), sales: r.sales_person || "",
      services: lines.map((l) => l.service).join("\n"),
      frequency: lines.map((l) => l.frequency || "").join("\n"),
      rates: lines.map((l) => (l.rate === null ? "" : l.rate)).join("\n"),
      technicians: r.technicians.join(", "), amount: r.amount, reason: r.reason || "",
    };
  };
  const who = d.mine ? " (mine)" : d.person ? ` - ${d.person.name.replace(/[\\/:*?"<>|]/g, "")}` : "";
  return sendReportWorkbook(res, `Service Coordinator report ${d.file_label}${who}.xlsx`, [
    {
      name: "Summary",
      columns: [{ header: "Figure", key: "k", width: 30 }, { header: "Value", key: "v", width: 16 }],
      rows: [
        { k: "Period", v: d.period },
        { k: "Coordinator", v: d.mine ? "Me" : d.person ? d.person.name : "All coordinators" },
        { k: "Customers", v: s.customers },
        { k: "Services planned", v: s.planned },
        { k: "Scheduled", v: s.scheduled },
        { k: "Not scheduled", v: s.not_scheduled },
        { k: "Services done", v: s.done },
        { k: "Services pending", v: s.pending },
        { k: "SOS submitted", v: s.sos_submitted },
        { k: "Services started", v: d.starts.length },
        { k: "Services stopped", v: d.stops.length },
      ],
    },
    {
      name: "SOS",
      columns: [
        ...(d.months.length > 1 ? [{ header: "Month", key: "month", width: 10 }] : []),
        { header: "Client", key: "customer", width: 28 }, { header: "Outlet", key: "site", width: 22 },
        { header: "Service", key: "service", width: 28 }, { header: "Frequency", key: "frequency", width: 12 },
        { header: "Technicians", key: "technicians", width: 30 }, { header: "Scheduled", key: "scheduled", width: 11 },
        { header: "Not scheduled", key: "not_scheduled", width: 14 }, { header: "Done", key: "done", width: 9 },
        { header: "Pending", key: "pending", width: 10 }, { header: "SOS", key: "sos", width: 13 },
        { header: "SOS by", key: "sos_by", width: 20 },
      ],
      rows: d.sos.rows.map((r) => ({
        ...r, site: r.site || "", technicians: r.technicians.join(", "),
        sos: r.sos_status === "NOT_STARTED" ? "Not started" : label(r.sos_status), sos_by: r.sos_by || "",
      })),
    },
    { name: "Service start", columns: contractColumns(false), rows: d.starts.map(contractRow) },
    { name: "Service stop", columns: contractColumns(true), rows: d.stops.map(contractRow) },
  ], only);
}

module.exports = router;
