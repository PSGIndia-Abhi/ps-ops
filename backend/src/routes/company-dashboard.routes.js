// =====================================================
// COMPANY OVERVIEW DASHBOARD (admin only, read-only)
//
// One endpoint per dashboard section so each section loads on its own:
//   GET /api/company-dashboard/:section?period=today|week|month|quarter
// sections: finance, operations, sales, customer, people, brigade, clients, missed,
//           brigade-work (Brigade tab; also takes &property=<company id>),
//           ops-detail (Operations tab: services, assignment, plan, SOS, revisits, customers)
//
// Every query here is a plain SELECT — this file never writes. Results are
// cached in memory for 5 minutes per (section, period) so a dashboard left
// open on a screen does not load the database.
// =====================================================
const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const { liveSite, liveCustomer, liveCustomerSite } = require("../utils/softDeleted");

const CACHE_MS = 5 * 60 * 1000;
const cache = new Map();

function adminOnly(req, res, next) {
  if (req.user?.role !== "admin") {
    return res.status(403).json({ error: "Only admins can open the company dashboard" });
  }
  next();
}

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const num = (v) => Number(v) || 0;

// The selected period and the period just before it (same length), for the
// "vs last period" arrows on the headline numbers.
function periodRange(period) {
  const today = new Date();
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let from;
  let prevFrom;
  let prevTo;
  if (period === "today") {
    from = t;
    prevFrom = addDays(t, -1);
    prevTo = addDays(t, -1);
  } else if (period === "week") {
    const dow = (t.getDay() + 6) % 7; // Monday = 0
    from = addDays(t, -dow);
    prevFrom = addDays(from, -7);
    prevTo = addDays(t, -7);
  } else {
    // month (default) or quarter: compare the same number of days from the
    // start of the previous period, never past the day before this one.
    const qm = period === "quarter" ? Math.floor(t.getMonth() / 3) * 3 : t.getMonth();
    const step = period === "quarter" ? 3 : 1;
    from = new Date(t.getFullYear(), qm, 1);
    prevFrom = new Date(t.getFullYear(), qm - step, 1);
    const elapsed = Math.round((t - from) / 86400000);
    const sameDay = addDays(prevFrom, elapsed);
    const dayBefore = addDays(from, -1);
    prevTo = sameDay < dayBefore ? sameDay : dayBefore;
  }
  return { from: ymd(from), to: ymd(t), prevFrom: ymd(prevFrom), prevTo: ymd(prevTo) };
}

// A custom From/To range (YYYY-MM-DD, both days included), compared with the
// same number of days just before it. Returns null when the dates are not
// usable: bad format, From after To, To in the future, or longer than a year.
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
function parseYmd(s) {
  if (!YMD_RE.test(String(s || ""))) return null;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return ymd(dt) === s ? dt : null; // rejects 2026-02-31 and the like
}
function customRange(fromStr, toStr) {
  const from = parseYmd(fromStr);
  const to = parseYmd(toStr);
  if (!from || !to || from > to) return null;
  const now = new Date();
  if (to > new Date(now.getFullYear(), now.getMonth(), now.getDate())) return null;
  const days = Math.round((to - from) / 86400000) + 1;
  if (days > 366) return null;
  return { from: ymd(from), to: ymd(to), prevFrom: ymd(addDays(from, -days)), prevTo: ymd(addDays(from, -1)) };
}

async function one(sql, params = []) {
  const [rows] = await pool.query(sql, params);
  return rows[0] || {};
}
async function many(sql, params = []) {
  const [rows] = await pool.query(sql, params);
  return rows;
}

// Last N calendar months ending this month: [{ key: '2026-12', label: 'Dec' }]
function lastMonths(n) {
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const now = new Date();
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push({ key: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, label: names[d.getMonth()] });
  }
  return out;
}
function lastDays(n) {
  const t = new Date();
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(ymd(addDays(t, -i)));
  return out;
}

// A team from the org chart (org_units + user_org_units): its head and its
// current, active members. Matched on the unit name so a renamed team such as
// "Collections Team" still works.
async function orgTeam(namePrefix) {
  const rows = await many(
    `SELECT o.name team, u.id, u.name, uo.is_head
       FROM org_units o
       JOIN user_org_units uo ON uo.org_unit_id = o.id
       JOIN users u ON u.id = uo.user_id
      WHERE o.is_active = 1 AND o.name LIKE ? AND u.is_active = 1
        AND (uo.effective_to IS NULL OR uo.effective_to >= CURDATE())
      ORDER BY uo.is_head DESC, u.name`, [`${namePrefix}%`]);
  const head = rows.find((x) => num(x.is_head));
  return {
    name: rows[0]?.team || null,
    head: head ? head.name : null,
    members: rows.map((x) => ({ id: num(x.id), name: x.name })),
  };
}

// Per-person figures for a team: every member (0 when they did nothing),
// then anyone outside the team who still did the work, flagged as other.
function byMember(team, rows) {
  const got = new Map(rows.map((x) => [num(x.user_id), x]));
  const out = team.members.map((m) => {
    const x = got.get(m.id);
    got.delete(m.id);
    return { name: m.name, n: num(x?.n), v: num(x?.v), other: false };
  });
  for (const x of got.values()) out.push({ name: x.name || "Unknown user", n: num(x.n), v: num(x.v), other: true });
  return out.sort((a, b) => Number(a.other) - Number(b.other) || b.v - a.v || a.name.localeCompare(b.name));
}

// A tile's list (the rows behind a number). A failing list query is logged and gives an
// empty list, so it never hides the numbers.
const tileList = (name, q) => q.catch((err) => { console.error(`Company dashboard list ${name} error:`, err.message); return []; });

// Accounts receivable (invoices table): open = not paid, not cancelled, money due.
// Deleted (inactive) customers / outlets are left out of every figure.
const OPEN_AR = `i.status NOT IN ('PAID','CANCELLED') AND i.pending_amount > 0 AND ${liveCustomerSite("i.customer_id", "i.site_id")}`;

// ---------------------------------------------------------------- COLLECTION TEAM
async function collection(r) {
  const [team, col, out, overdue, status, ageing, byAmount, byOldest, recent, mine, noContact, ageCust] = await Promise.all([
    orgTeam("Collection"),
    one(`SELECT COALESCE(SUM(received_amount),0) v, COUNT(*) n FROM payments WHERE ${liveCustomer("customer_id")} AND (status='POSTED' AND payment_date BETWEEN ? AND ?)`, [r.from, r.to]),
    one(`SELECT COALESCE(SUM(i.pending_amount),0) v, COUNT(*) n, COUNT(DISTINCT i.customer_id) customers FROM invoices i WHERE ${OPEN_AR}`),
    // Unpaid and past the due date, as of today.
    one(`SELECT COALESCE(SUM(i.pending_amount),0) v, COUNT(*) n, COUNT(DISTINCT i.customer_id) customers
           FROM invoices i WHERE ${OPEN_AR} AND i.due_date < CURDATE()`),
    // Invoices raised in the period, by what has been paid. Worked out from the
    // amounts: the status column only says PAID or OVERDUE, never partly paid.
    many(`SELECT CASE WHEN i.pending_amount <= 0 THEN 'Paid' WHEN i.paid_amount > 0 THEN 'Partly paid' ELSE 'Unpaid' END s,
                 COUNT(*) n, COALESCE(SUM(i.invoice_amount),0) billed, COALESCE(SUM(i.paid_amount),0) paid, COALESCE(SUM(i.pending_amount),0) bal
            FROM invoices i WHERE ${liveCustomer("i.customer_id")} AND ${liveSite("i.site_id")} AND (i.status <> 'CANCELLED' AND i.invoice_date BETWEEN ? AND ?) GROUP BY s`, [r.from, r.to]),
    one(`SELECT
           COALESCE(SUM(CASE WHEN DATEDIFF(CURDATE(), i.due_date) <= 30 THEN i.pending_amount END),0) b0,
           COALESCE(SUM(CASE WHEN DATEDIFF(CURDATE(), i.due_date) BETWEEN 31 AND 60 THEN i.pending_amount END),0) b1,
           COALESCE(SUM(CASE WHEN DATEDIFF(CURDATE(), i.due_date) BETWEEN 61 AND 90 THEN i.pending_amount END),0) b2,
           COALESCE(SUM(CASE WHEN DATEDIFF(CURDATE(), i.due_date) BETWEEN 91 AND 120 THEN i.pending_amount END),0) b3,
           COALESCE(SUM(CASE WHEN DATEDIFF(CURDATE(), i.due_date) > 120 THEN i.pending_amount END),0) b4
         FROM invoices i WHERE ${OPEN_AR}`),
    many(`SELECT c.name, SUM(i.pending_amount) v, MAX(DATEDIFF(CURDATE(), i.due_date)) oldest
            FROM invoices i LEFT JOIN companies c ON c.id = i.customer_id
           WHERE ${OPEN_AR} GROUP BY i.customer_id, c.name ORDER BY v DESC LIMIT 5`),
    many(`SELECT c.name, SUM(i.pending_amount) v, MAX(DATEDIFF(CURDATE(), i.due_date)) oldest
            FROM invoices i LEFT JOIN companies c ON c.id = i.customer_id
           WHERE ${OPEN_AR} GROUP BY i.customer_id, c.name ORDER BY oldest DESC LIMIT 5`),
    many(`SELECT DATE_FORMAT(p.payment_date, '%Y-%m-%d') d, c.name customer, p.received_amount v, u.name by_user
            FROM payments p LEFT JOIN companies c ON c.id = p.customer_id LEFT JOIN users u ON u.id = p.created_by
           WHERE ${liveCustomer("p.customer_id")} AND (p.status='POSTED' AND p.payment_date BETWEEN ? AND ?)
           ORDER BY p.payment_date DESC, p.created_at DESC LIMIT 5`, [r.from, r.to]),
    many(`SELECT p.created_by user_id, u.name, COUNT(*) n, COALESCE(SUM(p.received_amount),0) v
            FROM payments p LEFT JOIN users u ON u.id = p.created_by
           WHERE ${liveCustomer("p.customer_id")} AND (p.status='POSTED' AND p.payment_date BETWEEN ? AND ?) GROUP BY p.created_by, u.name`, [r.from, r.to]),
    one(`SELECT COUNT(DISTINCT i.customer_id) n FROM invoices i
          WHERE ${OPEN_AR}
            AND NOT EXISTS (SELECT 1 FROM customer_payment_contacts cc WHERE cc.customer_id = i.customer_id AND cc.is_active = 1)`),
    // Ageing by customer: per band, each customer's unpaid invoices in that band.
    // Same band edges as the ageing totals above, so each list adds up to its band.
    many(`SELECT x.band, x.customer_id, c.name, COUNT(*) n, COALESCE(SUM(x.pending_amount),0) v, MAX(x.d) oldest,
                 SUBSTRING(GROUP_CONCAT(x.invoice_number ORDER BY x.d DESC SEPARATOR ', '), 1, 400) invs
            FROM (SELECT i.customer_id, i.invoice_number, i.pending_amount, DATEDIFF(CURDATE(), i.due_date) d,
                         CASE WHEN DATEDIFF(CURDATE(), i.due_date) <= 30 THEN 0 WHEN DATEDIFF(CURDATE(), i.due_date) <= 60 THEN 1
                              WHEN DATEDIFF(CURDATE(), i.due_date) <= 90 THEN 2 WHEN DATEDIFF(CURDATE(), i.due_date) <= 120 THEN 3 ELSE 4 END band
                    FROM invoices i WHERE ${OPEN_AR} AND i.due_date IS NOT NULL) x
            LEFT JOIN companies c ON c.id = x.customer_id
           GROUP BY x.band, x.customer_id, c.name
           ORDER BY v DESC`),
  ]);
  // Tile lists: every payment in the period, and every customer still owing (with the overdue part).
  const [payList, owing] = await Promise.all([
    tileList("collection.payments", many(`SELECT DATE_FORMAT(p.payment_date, '%Y-%m-%d') d, c.name customer, p.received_amount v, u.name by_user
            FROM payments p LEFT JOIN companies c ON c.id = p.customer_id LEFT JOIN users u ON u.id = p.created_by
           WHERE ${liveCustomer("p.customer_id")} AND (p.status='POSTED' AND p.payment_date BETWEEN ? AND ?)
           ORDER BY p.payment_date DESC, p.created_at DESC LIMIT 500`, [r.from, r.to])),
    tileList("collection.owing", many(`SELECT c.name, COUNT(*) n, COALESCE(SUM(i.pending_amount),0) v,
                 SUM(i.due_date < CURDATE()) od_n, COALESCE(SUM(CASE WHEN i.due_date < CURDATE() THEN i.pending_amount END),0) od_v,
                 MAX(DATEDIFF(CURDATE(), i.due_date)) oldest
            FROM invoices i LEFT JOIN companies c ON c.id = i.customer_id
           WHERE ${OPEN_AR} GROUP BY i.customer_id, c.name ORDER BY v DESC LIMIT 500`)),
  ]);
  const order = ["Paid", "Partly paid", "Unpaid"];
  const st = new Map(status.map((x) => [x.s, x]));
  const ageList = (b) => ageCust.filter((x) => num(x.band) === b).map((x) => ({
    id: x.customer_id, name: x.name || "Unknown customer", n: num(x.n), v: num(x.v), oldest: num(x.oldest), invs: x.invs || "",
  }));
  return {
    team: { name: team.name, head: team.head },
    collected: num(col.v), payments: num(col.n),
    outstanding: num(out.v), openInvoices: num(out.n), owingCustomers: num(out.customers),
    overdue: { v: num(overdue.v), n: num(overdue.n), customers: num(overdue.customers) },
    invoiceStatus: order.map((s) => {
      const x = st.get(s);
      return { s, n: num(x?.n), billed: num(x?.billed), paid: num(x?.paid), bal: num(x?.bal) };
    }),
    ageing: [
      { band: "0–30", v: num(ageing.b0), customers: ageList(0) },
      { band: "31–60", v: num(ageing.b1), customers: ageList(1) },
      { band: "61–90", v: num(ageing.b2), customers: ageList(2) },
      { band: "91–120", v: num(ageing.b3), customers: ageList(3) },
      { band: "120+", v: num(ageing.b4), customers: ageList(4) },
    ],
    chase: {
      amount: byAmount.map((x) => ({ name: x.name || "Unknown customer", v: num(x.v), oldest: num(x.oldest) })),
      oldest: byOldest.map((x) => ({ name: x.name || "Unknown customer", v: num(x.v), oldest: num(x.oldest) })),
    },
    recent: recent.map((x) => ({ d: x.d, customer: x.customer || "Unknown customer", v: num(x.v), by: x.by_user || "—" })),
    byMember: byMember(team, mine),
    noContact: num(noContact.n),
    lists: {
      payments: payList.map((x) => ({ d: x.d, customer: x.customer || "Unknown customer", v: num(x.v), by: x.by_user || "—" })),
      owing: owing.map((x) => ({ name: x.name || "Unknown customer", n: num(x.n), v: num(x.v), odN: num(x.od_n), odV: num(x.od_v), oldest: num(x.oldest) })),
    },
  };
}

// ---------------------------------------------------------------- ACCOUNTS TEAM
// Work waiting for the Accounts team: billing, contracts and POs, tax and books.
async function accounts(r) {
  const [team, due, drafts, sos, missing, ending, expired, paused, poMissing, poSoon, poExpired, billRecv, monthEnd, late, issued] = await Promise.all([
    orgTeam("Accounts"),
    // Contracts whose next billing period has started but is not invoiced.
    one(`SELECT COUNT(*) n, DATE_FORMAT(MIN(next_period_start), '%Y-%m-%d') oldest
           FROM billing_contracts WHERE ${liveCustomer("company_id")} AND (status='ACTIVE' AND next_period_start <= CURDATE())`),
    one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) v FROM billing_invoices WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (status='DRAFT')`),
    // Monthly service sheets (SOS) still in draft, up to this month.
    one(`SELECT COUNT(*) n FROM billing_sos WHERE ${liveCustomer("company_id")} AND (status='DRAFT' AND month <= LAST_DAY(CURDATE()))`),
    // Issued in Billing but not in the Accounts invoices list, so not collected.
    one(`SELECT COUNT(*) n, COALESCE(SUM(b.total),0) v, MIN(b.invoice_number) first
           FROM billing_invoices b
          WHERE ${liveCustomer("b.company_id")} AND ${liveSite("b.site_id")} AND (b.status='ISSUED'
            AND NOT EXISTS (SELECT 1 FROM invoices i WHERE ${liveCustomer("i.customer_id")} AND ${liveSite("i.site_id")} AND (i.id = b.receivable_invoice_id OR i.invoice_number = b.invoice_number)))`),
    one(`SELECT COUNT(*) n FROM billing_contracts WHERE ${liveCustomer("company_id")} AND (status='ACTIVE' AND end_date BETWEEN CURDATE() AND CURDATE() + INTERVAL 30 DAY)`),
    one(`SELECT COUNT(*) n FROM billing_contracts WHERE ${liveCustomer("company_id")} AND (status='ACTIVE' AND end_date < CURDATE())`),
    one(`SELECT COUNT(*) n FROM billing_contracts WHERE ${liveCustomer("company_id")} AND (status='PAUSED')`),
    one(`SELECT COUNT(*) n FROM billing_contracts bc
          WHERE ${liveCustomer("bc.company_id")} AND (bc.status='ACTIVE' AND bc.po_required = 1
            AND NOT EXISTS (SELECT 1 FROM customer_pos p WHERE ${liveCustomer("p.company_id")} AND (p.company_id = bc.company_id AND p.status='ACTIVE'
                             AND (p.expiry_date IS NULL OR p.expiry_date >= CURDATE()))))`),
    one(`SELECT COUNT(*) n FROM customer_pos WHERE ${liveCustomer("company_id")} AND (status='ACTIVE' AND expiry_date BETWEEN CURDATE() AND CURDATE() + INTERVAL 15 DAY)`),
    one(`SELECT COUNT(*) n FROM customer_pos WHERE ${liveCustomer("company_id")} AND (status='ACTIVE' AND expiry_date < CURDATE())`),
    // Billed vs received in the period: invoices dated in it (not cancelled) and payments posted in it.
    one(`SELECT (SELECT COALESCE(SUM(invoice_amount),0) FROM invoices WHERE ${liveCustomer("customer_id")} AND ${liveSite("site_id")} AND (status <> 'CANCELLED' AND invoice_date BETWEEN ? AND ?)) billed,
                (SELECT COUNT(*) FROM invoices WHERE ${liveCustomer("customer_id")} AND ${liveSite("site_id")} AND (status <> 'CANCELLED' AND invoice_date BETWEEN ? AND ?)) invoices,
                (SELECT COALESCE(SUM(received_amount),0) FROM payments WHERE ${liveCustomer("customer_id")} AND (status='POSTED' AND payment_date BETWEEN ? AND ?)) received,
                (SELECT COUNT(*) FROM payments WHERE ${liveCustomer("customer_id")} AND (status='POSTED' AND payment_date BETWEEN ? AND ?)) payments`,
        [r.from, r.to, r.from, r.to, r.from, r.to, r.from, r.to]),
    // Month-end snapshot for last month saved?
    one(`SELECT DATE_FORMAT(MAX(month), '%Y-%m') last_month,
                SUM(DATE_FORMAT(month, '%Y-%m') = DATE_FORMAT(CURDATE() - INTERVAL 1 MONTH, '%Y-%m')) last_saved
           FROM collection_month_end`),
    one(`SELECT COUNT(*) n FROM billing_late_alerts WHERE sent_at >= CURDATE() - INTERVAL 30 DAY`),
    many(`SELECT b.issued_by user_id, u.name, COUNT(*) n, COALESCE(SUM(b.total),0) v
            FROM billing_invoices b LEFT JOIN users u ON u.id = b.issued_by
           WHERE ${liveCustomer("b.company_id")} AND ${liveSite("b.site_id")} AND (b.status='ISSUED' AND b.invoice_date BETWEEN ? AND ?) GROUP BY b.issued_by, u.name`, [r.from, r.to]),
  ]);
  const members = byMember(team, issued);

  // Charts and the customers behind each check (opened by clicking a line).
  // Lists are capped; the counts above stay exact.
  const months = lastMonths(6);
  const LIST = 100;
  const [backlog, issuedM, lDue, lDrafts, lSos, lMissing, lEnding, lExpired, lPaused, lPoMissing, lPoSoon, lPoExpired, lBillRecv, lLate] = await Promise.all([
    many(`SELECT DATE_FORMAT(next_period_start, '%Y-%m') k, COUNT(*) n FROM billing_contracts
           WHERE ${liveCustomer("company_id")} AND (status='ACTIVE' AND next_period_start <= CURDATE()) GROUP BY k ORDER BY k`),
    many(`SELECT DATE_FORMAT(invoice_date, '%Y-%m') k, COUNT(*) n, COALESCE(SUM(total),0) v FROM billing_invoices
           WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (status='ISSUED' AND invoice_date >= ?) GROUP BY k`, [`${months[0].key}-01`]),
    many(`SELECT c.name, bc.contract_code code, bc.billing_type type, DATE_FORMAT(bc.next_period_start, '%Y-%m-%d') d
            FROM billing_contracts bc JOIN companies c ON c.is_active = 1 AND c.id = bc.company_id
           WHERE ${liveCustomer("bc.company_id")} AND (bc.status='ACTIVE' AND bc.next_period_start <= CURDATE()) ORDER BY bc.next_period_start, c.name LIMIT ${LIST}`),
    many(`SELECT c.name, b.total v, DATE_FORMAT(b.created_at, '%Y-%m-%d') d FROM billing_invoices b LEFT JOIN companies c ON c.id = b.company_id
           WHERE ${liveCustomer("b.company_id")} AND ${liveSite("b.site_id")} AND (b.status='DRAFT') ORDER BY b.created_at LIMIT ${LIST}`),
    many(`SELECT c.name, DATE_FORMAT(s.month, '%Y-%m') m FROM billing_sos s LEFT JOIN companies c ON c.id = s.company_id
           WHERE ${liveCustomer("s.company_id")} AND (s.status='DRAFT' AND s.month <= LAST_DAY(CURDATE())) ORDER BY s.month, c.name LIMIT ${LIST}`),
    many(`SELECT b.invoice_number code, c.name, b.total v FROM billing_invoices b LEFT JOIN companies c ON c.id = b.company_id
           WHERE ${liveCustomer("b.company_id")} AND ${liveSite("b.site_id")} AND (b.status='ISSUED'
             AND NOT EXISTS (SELECT 1 FROM invoices i WHERE ${liveCustomer("i.customer_id")} AND ${liveSite("i.site_id")} AND (i.id = b.receivable_invoice_id OR i.invoice_number = b.invoice_number)))
           ORDER BY b.invoice_date LIMIT ${LIST}`),
    many(`SELECT c.name, bc.contract_code code, DATE_FORMAT(bc.end_date, '%Y-%m-%d') d FROM billing_contracts bc JOIN companies c ON c.is_active = 1 AND c.id = bc.company_id
           WHERE ${liveCustomer("bc.company_id")} AND (bc.status='ACTIVE' AND bc.end_date BETWEEN CURDATE() AND CURDATE() + INTERVAL 30 DAY) ORDER BY bc.end_date LIMIT ${LIST}`),
    many(`SELECT c.name, bc.contract_code code, DATE_FORMAT(bc.end_date, '%Y-%m-%d') d FROM billing_contracts bc JOIN companies c ON c.is_active = 1 AND c.id = bc.company_id
           WHERE ${liveCustomer("bc.company_id")} AND (bc.status='ACTIVE' AND bc.end_date < CURDATE()) ORDER BY bc.end_date LIMIT ${LIST}`),
    many(`SELECT c.name, bc.contract_code code, bc.status_reason reason FROM billing_contracts bc JOIN companies c ON c.is_active = 1 AND c.id = bc.company_id
           WHERE ${liveCustomer("bc.company_id")} AND (bc.status='PAUSED') ORDER BY c.name LIMIT ${LIST}`),
    many(`SELECT c.name, bc.contract_code code FROM billing_contracts bc JOIN companies c ON c.is_active = 1 AND c.id = bc.company_id
           WHERE ${liveCustomer("bc.company_id")} AND (bc.status='ACTIVE' AND bc.po_required = 1
             AND NOT EXISTS (SELECT 1 FROM customer_pos p WHERE ${liveCustomer("p.company_id")} AND (p.company_id = bc.company_id AND p.status='ACTIVE'
                              AND (p.expiry_date IS NULL OR p.expiry_date >= CURDATE()))))
           ORDER BY c.name LIMIT ${LIST}`),
    many(`SELECT c.name, p.po_number code, DATE_FORMAT(p.expiry_date, '%Y-%m-%d') d FROM customer_pos p LEFT JOIN companies c ON c.id = p.company_id
           WHERE ${liveCustomer("p.company_id")} AND (p.status='ACTIVE' AND p.expiry_date BETWEEN CURDATE() AND CURDATE() + INTERVAL 15 DAY) ORDER BY p.expiry_date LIMIT ${LIST}`),
    many(`SELECT c.name, p.po_number code, DATE_FORMAT(p.expiry_date, '%Y-%m-%d') d FROM customer_pos p LEFT JOIN companies c ON c.id = p.company_id
           WHERE ${liveCustomer("p.company_id")} AND (p.status='ACTIVE' AND p.expiry_date < CURDATE()) ORDER BY p.expiry_date LIMIT ${LIST}`),
    // Billed vs received per customer in the period, biggest billing first.
    many(`SELECT c.name, SUM(x.b) billed, SUM(x.r) received FROM (
              SELECT customer_id, invoice_amount b, 0 r FROM invoices WHERE ${liveCustomer("customer_id")} AND ${liveSite("site_id")} AND (status <> 'CANCELLED' AND invoice_date BETWEEN ? AND ?)
              UNION ALL
              SELECT customer_id, 0 b, received_amount r FROM payments WHERE ${liveCustomer("customer_id")} AND (status='POSTED' AND payment_date BETWEEN ? AND ?)
            ) x LEFT JOIN companies c ON c.id = x.customer_id
           GROUP BY x.customer_id, c.name ORDER BY billed DESC, received DESC LIMIT ${LIST}`, [r.from, r.to, r.from, r.to]),
    many(`SELECT c.name, DATE_FORMAT(a.month, '%Y-%m') m FROM billing_late_alerts a LEFT JOIN companies c ON c.id = a.company_id
           WHERE a.sent_at >= CURDATE() - INTERVAL 30 DAY ORDER BY a.sent_at DESC LIMIT ${LIST}`),
  ]);
  const im = new Map(issuedM.map((x) => [x.k, x]));
  const nm = (x) => x.name || "Unknown customer";

  return {
    backlog: backlog.map((x) => ({ m: x.k, n: num(x.n) })),
    issuedMonthly: months.map((m) => ({ label: m.label, m: m.key, n: num(im.get(m.key)?.n), v: num(im.get(m.key)?.v) })),
    lists: {
      contractsDue: lDue.map((x) => ({ name: nm(x), code: x.code, type: x.type, d: x.d })),
      drafts: lDrafts.map((x) => ({ name: nm(x), v: num(x.v), d: x.d })),
      sos: lSos.map((x) => ({ name: nm(x), m: x.m })),
      missing: lMissing.map((x) => ({ name: nm(x), code: x.code, v: num(x.v) })),
      ending: lEnding.map((x) => ({ name: nm(x), code: x.code, d: x.d })),
      expired: lExpired.map((x) => ({ name: nm(x), code: x.code, d: x.d })),
      paused: lPaused.map((x) => ({ name: nm(x), code: x.code, reason: x.reason || "" })),
      poMissing: lPoMissing.map((x) => ({ name: nm(x), code: x.code })),
      posExpiring: lPoSoon.map((x) => ({ name: nm(x), code: x.code, d: x.d })),
      posExpired: lPoExpired.map((x) => ({ name: nm(x), code: x.code, d: x.d })),
      billRecv: lBillRecv.map((x) => ({ name: nm(x), billed: num(x.billed), received: num(x.received) })),
      late: lLate.map((x) => ({ name: nm(x), m: x.m })),
    },
    team: { name: team.name, head: team.head },
    issued: { n: members.reduce((s, x) => s + x.n, 0), v: members.reduce((s, x) => s + x.v, 0) },
    contractsDue: { n: num(due.n), oldest: due.oldest || null },
    drafts: { n: num(drafts.n), v: num(drafts.v) },
    sosPending: num(sos.n),
    missingInAccounts: { n: num(missing.n), v: num(missing.v), first: missing.first || null },
    contractsEnding: num(ending.n),
    contractsExpired: num(expired.n),
    contractsPaused: num(paused.n),
    poMissing: num(poMissing.n),
    posExpiring: num(poSoon.n),
    posExpired: num(poExpired.n),
    billRecv: { billed: num(billRecv.billed), received: num(billRecv.received), invoices: num(billRecv.invoices), payments: num(billRecv.payments) },
    monthEnd: { lastMonth: monthEnd.last_month || null, lastSaved: !!num(monthEnd.last_saved) },
    lateAlerts: num(late.n),
    byMember: members,
  };
}

// Open-job filter shared with the Analysis dashboard: jobs.company_id points
// at sites.id; archived jobs are ignored.
const LIVE_JOB = `COALESCE(j.is_archived, 0) = 0 AND ${liveSite("j.company_id")}`;
// BestServe jobs only: a Brigade job is one booked from the Brigade panel (it has a Brigade booking).
// Used by the Operations detail; Brigade work has its own tab.
const NOT_BRIGADE_JOB = "NOT EXISTS (SELECT 1 FROM brigade_booking_details bd WHERE bd.booking_id = j.booking_id)";

// ---------------------------------------------------------------- FINANCE
async function finance(r) {
  const [inv, invPrev, col, colPrev, out, drafts, poExp] = await Promise.all([
    // Invoiced = the Accounts invoices list (Excel uploads plus invoices Billing
    // and Brigade push over), the same list Outstanding and collections use.
    one(`SELECT COALESCE(SUM(invoice_amount),0) v FROM invoices WHERE ${liveCustomer("customer_id")} AND ${liveSite("site_id")} AND (status <> 'CANCELLED' AND invoice_date BETWEEN ? AND ?)`, [r.from, r.to]),
    one(`SELECT COALESCE(SUM(invoice_amount),0) v FROM invoices WHERE ${liveCustomer("customer_id")} AND ${liveSite("site_id")} AND (status <> 'CANCELLED' AND invoice_date BETWEEN ? AND ?)`, [r.prevFrom, r.prevTo]),
    one(`SELECT COALESCE(SUM(received_amount),0) v FROM payments WHERE ${liveCustomer("customer_id")} AND (status='POSTED' AND payment_date BETWEEN ? AND ?)`, [r.from, r.to]),
    one(`SELECT COALESCE(SUM(received_amount),0) v FROM payments WHERE ${liveCustomer("customer_id")} AND (status='POSTED' AND payment_date BETWEEN ? AND ?)`, [r.prevFrom, r.prevTo]),
    one(`SELECT
           COALESCE(SUM(pending_amount),0) total,
           COALESCE(SUM(CASE WHEN DATEDIFF(CURDATE(), due_date) <= 30 THEN pending_amount END),0) b0,
           COALESCE(SUM(CASE WHEN DATEDIFF(CURDATE(), due_date) BETWEEN 31 AND 60 THEN pending_amount END),0) b1,
           COALESCE(SUM(CASE WHEN DATEDIFF(CURDATE(), due_date) BETWEEN 61 AND 90 THEN pending_amount END),0) b2,
           COALESCE(SUM(CASE WHEN DATEDIFF(CURDATE(), due_date) > 90 THEN pending_amount END),0) b3
         FROM invoices WHERE ${liveCustomer("customer_id")} AND ${liveSite("site_id")} AND (status NOT IN ('PAID','CANCELLED') AND pending_amount > 0)`),
    one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) v FROM billing_invoices WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (status='DRAFT')`),
    many(`SELECT p.po_number, c.name company, p.expiry_date, DATEDIFF(p.expiry_date, CURDATE()) days_left
            FROM customer_pos p LEFT JOIN companies c ON c.id = p.company_id
           WHERE ${liveCustomer("p.company_id")} AND (p.status='ACTIVE' AND p.expiry_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 15 DAY))
           ORDER BY p.expiry_date LIMIT 5`),
  ]);

  const months = lastMonths(6);
  const start = `${months[0].key}-01`;
  const [invM, colM, topDue] = await Promise.all([
    many(`SELECT DATE_FORMAT(invoice_date,'%Y-%m') k, SUM(invoice_amount) v FROM invoices
           WHERE ${liveCustomer("customer_id")} AND ${liveSite("site_id")} AND (status <> 'CANCELLED' AND invoice_date >= ?) GROUP BY k`, [start]),
    many(`SELECT DATE_FORMAT(payment_date,'%Y-%m') k, SUM(received_amount) v FROM payments
           WHERE ${liveCustomer("customer_id")} AND (status='POSTED' AND payment_date >= ?) GROUP BY k`, [start]),
    many(`SELECT c.name, SUM(i.pending_amount) v, MAX(DATEDIFF(CURDATE(), i.due_date)) oldest
            FROM invoices i LEFT JOIN companies c ON c.id = i.customer_id
           WHERE ${liveCustomer("i.customer_id")} AND ${liveSite("i.site_id")} AND (i.status NOT IN ('PAID','CANCELLED') AND i.pending_amount > 0)
           GROUP BY i.customer_id, c.name ORDER BY v DESC LIMIT 5`),
  ]);
  const im = new Map(invM.map((x) => [x.k, num(x.v)]));
  const cm = new Map(colM.map((x) => [x.k, num(x.v)]));

  return {
    invoiced: num(inv.v), invoicedPrev: num(invPrev.v),
    collected: num(col.v), collectedPrev: num(colPrev.v),
    outstanding: num(out.total),
    over90: num(out.b3),
    ageing: [
      { band: "0–30 days", v: num(out.b0) },
      { band: "31–60", v: num(out.b1) },
      { band: "61–90", v: num(out.b2) },
      { band: "90+", v: num(out.b3) },
    ],
    trend: months.map((m) => ({ label: m.label, invoiced: im.get(m.key) || 0, collected: cm.get(m.key) || 0 })),
    topDue: topDue.map((x) => ({ name: x.name || "Unknown customer", v: num(x.v), oldest: num(x.oldest) })),
    drafts: { n: num(drafts.n), v: num(drafts.v) },
    posExpiring: poExp.map((p) => ({ po: p.po_number, company: p.company, daysLeft: num(p.days_left) })),
  };
}

// The Operations chart over the chosen dates: one point per day (up to 45 days), per week
// (Monday start, up to 6 months) or per month beyond that. Each point splits the services
// dated in it into done on time / done late / in progress / missed / upcoming.
const TREND_KEYS = ["on_time", "late", "in_progress", "missed", "upcoming"];
function trendBuckets(r, dm) {
  const start = new Date(`${r.from}T00:00:00`);
  const end = new Date(`${r.to}T00:00:00`);
  const days = Math.round((end - start) / 86400000) + 1;
  const unit = days <= 45 ? "day" : days <= 183 ? "week" : "month";
  const keyOf = (d) => {
    if (unit === "day") return ymd(d);
    if (unit === "week") return ymd(addDays(d, -((d.getDay() + 6) % 7)));
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
  };
  const buckets = new Map();
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const k = keyOf(d);
    if (!buckets.has(k)) buckets.set(k, { d: k, from: ymd(d), to: ymd(d), on_time: 0, late: 0, in_progress: 0, missed: 0, upcoming: 0 });
    const b = buckets.get(k);
    b.to = ymd(d);
    const row = dm.get(ymd(d));
    if (row) for (const t of TREND_KEYS) b[t] += num(row[t]);
  }
  const trend = [...buckets.values()].map((b) => ({ ...b, total: TREND_KEYS.reduce((s, t) => s + b[t], 0) }));
  const totals = Object.fromEntries(TREND_KEYS.map((t) => [t, trend.reduce((s, b) => s + b[t], 0)]));
  return { trendUnit: unit, trend, trendTotals: { ...totals, total: TREND_KEYS.reduce((s, t) => s + totals[t], 0) } };
}

// ---------------------------------------------------------------- OPERATIONS
async function operations(r) {
  const svc = (from, to) => one(
    `SELECT COUNT(*) scheduled,
            SUM(j.status='COMPLETED') completed,
            SUM(j.status NOT IN ('COMPLETED','CANCELED')) missed,
            SUM(j.status='COMPLETED' AND j.completed_at IS NOT NULL AND DATE(j.completed_at) <= DATE(j.start_date)) on_time
       FROM jobs j
      WHERE ${LIVE_JOB} AND j.status <> 'CANCELED'
        AND DATE(j.start_date) BETWEEN ? AND ? AND j.start_date < NOW()`, [from, to]);

  const [cur, prev, daily, overdue] = await Promise.all([
    svc(r.from, r.to),
    svc(r.prevFrom, r.prevTo),
    // Services (visits) per day across the chosen dates, by how they stand.
    many(`SELECT DATE_FORMAT(v.scheduled_date,'%Y-%m-%d') d,
                 SUM(v.status = 'COMPLETED' AND DATE(v.completed_at) <= DATE(v.scheduled_date)) on_time,
                 SUM(v.status = 'COMPLETED' AND (v.completed_at IS NULL OR DATE(v.completed_at) > DATE(v.scheduled_date))) late,
                 SUM(v.status IN ('IN_PROGRESS','AWAITING_APPROVAL')) in_progress,
                 SUM(v.status = 'MISSED' OR (v.status = 'SCHEDULED' AND DATE(v.scheduled_date) < CURDATE())) missed,
                 SUM(v.status = 'SCHEDULED' AND DATE(v.scheduled_date) >= CURDATE()) upcoming
            FROM job_visits v JOIN jobs j ON j.id = v.job_id
           WHERE ${LIVE_JOB} AND j.status <> 'CANCELED' AND v.status <> 'CANCELED'
             AND DATE(v.scheduled_date) BETWEEN ? AND ?
           GROUP BY d`, [r.from, r.to]),
    many(`SELECT co.name company, s.name site, j.sub_service, u.name supervisor,
                 DATEDIFF(CURDATE(), j.start_date) days_late
            FROM jobs j
            JOIN sites s ON s.is_active = 1 AND j.company_id = s.id
            JOIN companies co ON co.is_active = 1 AND s.company_id = co.id
            LEFT JOIN users u ON u.id = j.supervisor_id
           WHERE ${LIVE_JOB} AND j.status NOT IN ('COMPLETED','CANCELED') AND j.start_date < CURDATE()
           ORDER BY j.start_date ASC LIMIT 5`),
  ]);
  const dm = new Map(daily.map((x) => [x.d, x]));
  const pct = (a, b) => (num(b) ? Math.round((num(a) / num(b)) * 100) : null);

  return {
    scheduled: num(cur.scheduled),
    completedPct: pct(cur.completed, cur.scheduled), completedPctPrev: pct(prev.completed, prev.scheduled),
    missed: num(cur.missed), missedPrev: num(prev.missed),
    onTimePct: pct(cur.on_time, cur.completed),
    ...trendBuckets(r, dm),
    overdue: overdue.map((o) => ({
      name: `${o.company || ""}${o.site ? " · " + o.site : ""}`,
      service: o.sub_service, owner: o.supervisor, daysLate: num(o.days_late),
    })),
  };
}

// ---------------------------------------------------------------- SALES
// Commercial leads move through pipeline_stage (NEW ... QUOTATION_SENT, WON,
// LOST); residential leads use lead_status (new, contacted, converted, lost).
const { notExistingCustomerSql, temperatureSql, loadTemperatureDays } = require("../utils/crmLeadManagement");
const WON = "(l.pipeline_stage = 'WON' OR l.lead_status = 'converted')";
const LOST = "(l.pipeline_stage = 'LOST' OR l.lead_status = 'lost')";

async function sales(r) {
  const days = await loadTemperatureDays(pool); // Hot / Warm / Cold master
  const [cur, prevLeads, temp, pipeline, won, wonPrev, people, visits, fu] = await Promise.all([
    one(`SELECT COUNT(*) total,
                SUM(COALESCE(l.pipeline_stage,'NEW') <> 'NEW' OR COALESCE(l.lead_status,'new') <> 'new') progressed,
                SUM(l.pipeline_stage IN ('QUOTATION_SENT','WON')
                    OR EXISTS (SELECT 1 FROM crm_lead_quotations q WHERE q.lead_id = l.id AND q.status <> 'CANCELLED')) quoted,
                SUM(${WON}) won
           FROM crm_leads l WHERE DATE(l.created_at) BETWEEN ? AND ? AND ${notExistingCustomerSql("l")}`, [r.from, r.to]),
    one(`SELECT COUNT(*) n FROM crm_leads l WHERE DATE(l.created_at) BETWEEN ? AND ? AND ${notExistingCustomerSql("l")}`, [r.prevFrom, r.prevTo]),
    one(`SELECT SUM(x.t='HOT') hot, SUM(x.t='WARM') warm, SUM(x.t='COLD') cold
           FROM (SELECT ${temperatureSql("l", days)} AS t FROM crm_leads l WHERE NOT ${WON} AND NOT ${LOST}) x`),
    one(`SELECT COALESCE(SUM(q.total_amount),0) v
           FROM crm_lead_quotations q JOIN crm_leads l ON l.id = q.lead_id
          WHERE q.status <> 'CANCELLED' AND NOT ${WON} AND NOT ${LOST}
            AND q.id = (SELECT q2.id FROM crm_lead_quotations q2 WHERE q2.lead_id = q.lead_id AND q2.status <> 'CANCELLED'
                         ORDER BY q2.created_at DESC LIMIT 1)`),
    one(`SELECT COUNT(*) n, COALESCE(SUM(l.amount),0) v FROM crm_lead_conversions c JOIN crm_leads l ON l.id = c.lead_id
          WHERE DATE(c.converted_at) BETWEEN ? AND ? AND c.is_existing_customer = 0`, [r.from, r.to]),
    one(`SELECT COALESCE(SUM(l.amount),0) v FROM crm_lead_conversions c JOIN crm_leads l ON l.id = c.lead_id
          WHERE DATE(c.converted_at) BETWEEN ? AND ? AND c.is_existing_customer = 0`, [r.prevFrom, r.prevTo]),
    many(`SELECT u.name, COUNT(*) leads,
                 SUM(EXISTS (SELECT 1 FROM crm_lead_quotations q WHERE q.lead_id = l.id AND q.status <> 'CANCELLED')) quotes,
                 SUM(${WON}) won
            FROM crm_leads l JOIN users u ON u.id = l.assigned_sales_employee_id
           WHERE DATE(l.created_at) BETWEEN ? AND ? AND ${notExistingCustomerSql("l")}
           GROUP BY u.id, u.name ORDER BY won DESC, leads DESC LIMIT 6`, [r.from, r.to]),
    one(`SELECT COUNT(*) planned, SUM(check_in_at IS NOT NULL) done FROM crm_lead_meetings
          WHERE DATE(scheduled_at) = CURDATE() AND status <> 'CANCELLED'`),
    one(`SELECT COUNT(*) due, SUM(status='COMPLETED' AND DATE(completed_at) <= due_date) on_time
           FROM work_tasks WHERE task_type='LEAD_FOLLOW_UP' AND status <> 'CANCELLED' AND due_date BETWEEN ? AND ?`, [r.from, r.to]),
  ]);

  const months = lastMonths(6);
  const mStart = `${months[0].key}-01`;
  const [sources, createdM, wonM] = await Promise.all([
    many(`SELECT COALESCE(NULLIF(TRIM(l.lead_source),''),'Not set') src, COUNT(*) n, SUM(${WON}) won
            FROM crm_leads l WHERE DATE(l.created_at) BETWEEN ? AND ? AND ${notExistingCustomerSql("l")}
           GROUP BY src ORDER BY n DESC LIMIT 5`, [r.from, r.to]),
    many(`SELECT DATE_FORMAT(l.created_at,'%Y-%m') k, COUNT(*) n FROM crm_leads l WHERE l.created_at >= ? AND ${notExistingCustomerSql("l")} GROUP BY k`, [mStart]),
    many(`SELECT DATE_FORMAT(converted_at,'%Y-%m') k, COUNT(*) n FROM crm_lead_conversions WHERE converted_at >= ? AND is_existing_customer = 0 GROUP BY k`, [mStart]),
  ]);
  const cm = new Map(createdM.map((x) => [x.k, num(x.n)]));
  const wm = new Map(wonM.map((x) => [x.k, num(x.n)]));
  // Tile lists: today's sales visits, and the orders won in the period.
  const LEAD_NAME = "COALESCE(NULLIF(TRIM(l.company_name),''), NULLIF(TRIM(l.customer_name),''), 'Lead')";
  const [visitList, wonList] = await Promise.all([
    tileList("sales.visits", many(`SELECT DATE_FORMAT(m.scheduled_at, '%H:%i') t, ${LEAD_NAME} lead_name, u.name person, m.meeting_type type,
                 m.status, DATE_FORMAT(m.check_in_at, '%H:%i') check_in
            FROM crm_lead_meetings m LEFT JOIN crm_leads l ON l.id = m.lead_id LEFT JOIN users u ON u.id = m.sales_employee_id
           WHERE DATE(m.scheduled_at) = CURDATE() AND m.status <> 'CANCELLED' ORDER BY m.scheduled_at LIMIT 500`)),
    tileList("sales.won", many(`SELECT DATE_FORMAT(c.converted_at, '%Y-%m-%d') d, ${LEAD_NAME} lead_name, u.name person, l.amount v
            FROM crm_lead_conversions c JOIN crm_leads l ON l.id = c.lead_id LEFT JOIN users u ON u.id = l.assigned_sales_employee_id
           WHERE DATE(c.converted_at) BETWEEN ? AND ? AND c.is_existing_customer = 0 ORDER BY c.converted_at DESC LIMIT 500`, [r.from, r.to])),
  ]);

  return {
    sources: sources.map((s) => ({ name: s.src, n: num(s.n), won: num(s.won) })),
    monthly: months.map((m) => ({ label: m.label, created: cm.get(m.key) || 0, won: wm.get(m.key) || 0 })),
    newLeads: num(cur.total), newLeadsPrev: num(prevLeads.n),
    funnel: [
      { name: "New", v: num(cur.total) },
      { name: "Contacted", v: num(cur.progressed) },
      { name: "Quotation sent", v: num(cur.quoted) },
      { name: "Won", v: num(cur.won) },
    ],
    temperature: { hot: num(temp.hot), warm: num(temp.warm), cold: num(temp.cold) },
    pipeline: num(pipeline.v),
    ordersWon: num(won.v), ordersWonPrev: num(wonPrev.v), ordersWonCount: num(won.n),
    people: people.map((p) => ({
      name: p.name, leads: num(p.leads), quotes: num(p.quotes), won: num(p.won),
      conv: num(p.leads) ? Math.round((num(p.won) / num(p.leads)) * 100) : 0,
    })),
    visitsToday: { planned: num(visits.planned), done: num(visits.done) },
    lists: {
      visits: visitList.map((x) => ({ t: x.t, lead: x.lead_name, person: x.person || "—", type: x.type, status: x.status, checkIn: x.check_in || null })),
      won: wonList.map((x) => ({ d: x.d, lead: x.lead_name, person: x.person || "—", v: num(x.v) })),
    },
    followUpOnTimePct: num(fu.due) ? Math.round((num(fu.on_time) / num(fu.due)) * 100) : null,
  };
}

// ---------------------------------------------------------------- CUSTOMER
// Complaints = client job tickets (complaint desk) + feedback tickets still
// waiting for action.
async function customer(r) {
  const fb = (from, to) => one(
    `SELECT SUM(result='GOOD') good, SUM(result='ISSUE') issue FROM feedback_requests
      WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (result IS NOT NULL AND period_month BETWEEN DATE_FORMAT(?, '%Y-%m-01') AND ?)`, [from, to]);

  const [cur, prev, ages, oldest, negative, requests, atRisk, openPrev] = await Promise.all([
    fb(r.from, r.to),
    fb(r.prevFrom, r.prevTo),
    one(`SELECT SUM(h < 24) a, SUM(h >= 24 AND h < 48) b, SUM(h >= 48) c, COUNT(*) total FROM (
           SELECT TIMESTAMPDIFF(HOUR, created_at, NOW()) h FROM job_tickets WHERE ${liveSite("site_id")} AND (status IN ('OPEN','IN_PROGRESS'))
           UNION ALL
           SELECT TIMESTAMPDIFF(HOUR, created_at, NOW()) h FROM feedback_tickets WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (status = 'ACTION_PENDING')
         ) t`),
    many(`SELECT * FROM (
            SELECT t.subject title, tc.name company, TIMESTAMPDIFF(HOUR, t.created_at, NOW()) hours FROM job_tickets t
              LEFT JOIN sites ts ON ts.id = t.site_id LEFT JOIN companies tc ON tc.id = ts.company_id
             WHERE ${liveSite("t.site_id")} AND (t.status IN ('OPEN','IN_PROGRESS'))
            UNION ALL
            SELECT f.issue_summary, c.name, TIMESTAMPDIFF(HOUR, f.created_at, NOW()) FROM feedback_tickets f
              LEFT JOIN companies c ON c.id = f.company_id WHERE ${liveCustomer("f.company_id")} AND ${liveSite("f.site_id")} AND (f.status = 'ACTION_PENDING')
          ) x ORDER BY hours DESC LIMIT 200`),
    many(`SELECT c.name company, f.issue_summary, f.status, f.created_at FROM feedback_tickets f
            LEFT JOIN companies c ON c.id = f.company_id WHERE ${liveCustomer("f.company_id")} AND ${liveSite("f.site_id")} ORDER BY f.created_at DESC LIMIT 100`),
    one(`SELECT COUNT(*) n FROM client_service_requests WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (status = 'NEW')`),
    one(`SELECT COUNT(*) n FROM (
           SELECT cid FROM (
             SELECT DISTINCT f.company_id cid, 'feedback' k FROM feedback_tickets f WHERE f.status='ACTION_PENDING'
             UNION ALL
             SELECT DISTINCT s.company_id, 'service' FROM jobs j JOIN sites s ON s.is_active = 1 AND j.company_id = s.id
              WHERE ${LIVE_JOB} AND j.status NOT IN ('COMPLETED','CANCELED') AND j.start_date < CURDATE()
             UNION ALL
             SELECT DISTINCT i.customer_id, 'payment' FROM invoices i
              WHERE i.status NOT IN ('PAID','CANCELLED') AND i.pending_amount > 0 AND DATEDIFF(CURDATE(), i.due_date) > 90
           ) u GROUP BY cid HAVING COUNT(DISTINCT k) >= 2
         ) r`),
    one(`SELECT
           (SELECT COUNT(*) FROM job_tickets WHERE ${liveSite("site_id")} AND (DATE(created_at) <= ? AND (status IN ('OPEN','IN_PROGRESS') OR DATE(updated_at) > ?)))
         + (SELECT COUNT(*) FROM feedback_tickets WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (DATE(created_at) <= ? AND (status='ACTION_PENDING' OR DATE(closed_at) > ?))) n`,
      [r.prevTo, r.prevTo, r.prevTo, r.prevTo]),
  ]);
  const sat = (x) => (num(x.good) + num(x.issue) ? Math.round((num(x.good) / (num(x.good) + num(x.issue))) * 100) : null);
  const total = num(ages.total);

  // More for the period: feedback calls, complaints raised vs resolved, what they were about,
  // which customers complained most, what was done on feedback issues, and satisfaction by month.
  const months = lastMonths(6);
  const monthStart = (d) => `${d.slice(0, 7)}-01`;
  const [calls, raised, resolved, byCategory, byCustomer, actions, satM] = await Promise.all([
    one(`SELECT COUNT(*) total, SUM(status='DONE') done, SUM(status='NOT_ANSWERED') not_answered,
                SUM(status IN ('TO_CALL','NOT_ANSWERED','FORM_SENT','FORM_RECEIVED')) pending
           FROM feedback_requests WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (period_month BETWEEN ? AND ?)`, [monthStart(r.from), r.to]),
    one(`SELECT (SELECT COUNT(*) FROM job_tickets WHERE ${liveSite("site_id")} AND (DATE(created_at) BETWEEN ? AND ?)) complaints,
                (SELECT COUNT(*) FROM feedback_tickets WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (DATE(created_at) BETWEEN ? AND ?)) feedback`, [r.from, r.to, r.from, r.to]),
    one(`SELECT (SELECT COUNT(*) FROM job_tickets WHERE ${liveSite("site_id")} AND (status IN ('RESOLVED','CLOSED') AND DATE(updated_at) BETWEEN ? AND ?)) complaints,
                (SELECT COUNT(*) FROM feedback_tickets WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (status='CLOSED' AND DATE(closed_at) BETWEEN ? AND ?)) feedback`, [r.from, r.to, r.from, r.to]),
    many(`SELECT COALESCE(NULLIF(TRIM(category),''),'Other') k, COUNT(*) n FROM job_tickets
           WHERE ${liveSite("site_id")} AND (DATE(created_at) BETWEEN ? AND ?) GROUP BY k ORDER BY n DESC LIMIT 6`, [r.from, r.to]),
    many(`SELECT COALESCE(c.name, 'Unknown customer') name, COUNT(*) n FROM (
            SELECT s.company_id cid FROM job_tickets t JOIN sites s ON s.is_active = 1 AND s.id = t.site_id WHERE ${liveSite("t.site_id")} AND (DATE(t.created_at) BETWEEN ? AND ?)
            UNION ALL
            SELECT f.company_id FROM feedback_tickets f WHERE ${liveCustomer("f.company_id")} AND ${liveSite("f.site_id")} AND (DATE(f.created_at) BETWEEN ? AND ?)
          ) x LEFT JOIN companies c ON c.id = x.cid GROUP BY x.cid, c.name ORDER BY n DESC LIMIT 5`, [r.from, r.to, r.from, r.to]),
    many(`SELECT COALESCE(action, 'NONE') k, COUNT(*) n FROM feedback_tickets WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (DATE(created_at) BETWEEN ? AND ?) GROUP BY k`, [r.from, r.to]),
    many(`SELECT DATE_FORMAT(period_month, '%Y-%m') k, SUM(result='GOOD') good, SUM(result='ISSUE') issue
            FROM feedback_requests WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (result IS NOT NULL AND period_month >= ?) GROUP BY k`, [`${months[0].key}-01`]),
  ]);
  const sm = new Map(satM.map((x) => [x.k, x]));
  // Tile lists: complaints and feedback issues raised in the period, the feedback calls,
  // client requests waiting to be booked, and the customers at risk (with why).
  const [raisedList, callList, reqList, riskList] = await Promise.all([
    tileList("customer.raised", many(`SELECT * FROM (
            SELECT DATE_FORMAT(t.created_at, '%Y-%m-%d') d, 'Complaint' kind, tc.name customer, t.subject what, t.status
              FROM job_tickets t LEFT JOIN sites ts ON ts.id = t.site_id LEFT JOIN companies tc ON tc.id = ts.company_id
             WHERE ${liveSite("t.site_id")} AND (DATE(t.created_at) BETWEEN ? AND ?)
            UNION ALL
            SELECT DATE_FORMAT(f.created_at, '%Y-%m-%d'), 'Feedback', c.name, f.issue_summary, f.status
              FROM feedback_tickets f LEFT JOIN companies c ON c.id = f.company_id
             WHERE ${liveCustomer("f.company_id")} AND ${liveSite("f.site_id")} AND (DATE(f.created_at) BETWEEN ? AND ?)
          ) x ORDER BY x.d DESC LIMIT 500`, [r.from, r.to, r.from, r.to])),
    tileList("customer.calls", many(`SELECT DATE_FORMAT(fr.period_month, '%Y-%m') m, c.name customer, s.name site, fr.status, fr.result, u.name person
            FROM feedback_requests fr LEFT JOIN companies c ON c.id = fr.company_id LEFT JOIN sites s ON s.id = fr.site_id
            LEFT JOIN users u ON u.id = fr.collector_user_id
           WHERE ${liveCustomer("fr.company_id")} AND ${liveSite("fr.site_id")} AND (fr.period_month BETWEEN ? AND ?)
           ORDER BY fr.status = 'DONE', fr.period_month DESC, c.name LIMIT 500`, [monthStart(r.from), r.to])),
    tileList("customer.requests", many(`SELECT DATE_FORMAT(sr.created_at, '%Y-%m-%d') d, c.name customer, s.name site, sr.service_type,
                 DATE_FORMAT(sr.preferred_date, '%Y-%m-%d') pref, DATEDIFF(CURDATE(), DATE(sr.created_at)) days
            FROM client_service_requests sr LEFT JOIN companies c ON c.id = sr.company_id LEFT JOIN sites s ON s.id = sr.site_id
           WHERE ${liveCustomer("sr.company_id")} AND ${liveSite("sr.site_id")} AND (sr.status = 'NEW') ORDER BY sr.created_at LIMIT 500`)),
    tileList("customer.atRisk", many(`SELECT c.name, GROUP_CONCAT(DISTINCT u.k ORDER BY u.k SEPARATOR ',') ks FROM (
             SELECT DISTINCT f.company_id cid, 'feedback' k FROM feedback_tickets f WHERE f.status='ACTION_PENDING'
             UNION ALL
             SELECT DISTINCT s.company_id, 'service' FROM jobs j JOIN sites s ON s.is_active = 1 AND j.company_id = s.id
              WHERE ${LIVE_JOB} AND j.status NOT IN ('COMPLETED','CANCELED') AND j.start_date < CURDATE()
             UNION ALL
             SELECT DISTINCT i.customer_id, 'payment' FROM invoices i
              WHERE i.status NOT IN ('PAID','CANCELLED') AND i.pending_amount > 0 AND DATEDIFF(CURDATE(), i.due_date) > 90
           ) u LEFT JOIN companies c ON c.id = u.cid
           GROUP BY u.cid, c.name HAVING COUNT(DISTINCT u.k) >= 2 ORDER BY COUNT(DISTINCT u.k) DESC, c.name LIMIT 500`)),
  ]);
  const ACTION = { RESOLVED_ON_CALL: "Resolved on the call", SCHEDULE_REVISIT: "Revisit scheduled", ESCALATE_OPERATIONS: "Sent to Operations", NONE: "No action yet" };

  return {
    satisfactionPct: sat(cur), satisfactionPctPrev: sat(prev),
    feedbackCount: num(cur.good) + num(cur.issue),
    openComplaints: total, openComplaintsPrev: num(openPrev.n),
    ages: [
      { name: "Under 24 h", v: num(ages.a) },
      { name: "24–48 h", v: num(ages.b) },
      { name: "Over 48 h", v: num(ages.c) },
    ],
    withinSlaPct: total ? Math.round(((total - num(ages.c)) / total) * 100) : null,
    oldest: oldest.map((o) => ({ title: o.title, company: o.company, hours: num(o.hours) })),
    negative: negative.map((n) => ({ company: n.company || "Unknown customer", issue: n.issue_summary, status: n.status, d: n.created_at ? ymd(new Date(n.created_at)) : null })),
    requestsWaiting: num(requests.n),
    atRisk: num(atRisk.n),
    calls: { total: num(calls.total), done: num(calls.done), pending: num(calls.pending), notAnswered: num(calls.not_answered),
      good: num(cur.good), issue: num(cur.issue) },
    raised: { complaints: num(raised.complaints), feedback: num(raised.feedback) },
    resolved: { complaints: num(resolved.complaints), feedback: num(resolved.feedback) },
    byCategory: byCategory.map((x) => ({ label: x.k, v: num(x.n) })),
    byCustomer: byCustomer.map((x) => ({ label: x.name, v: num(x.n) })),
    actions: actions.map((x) => ({ label: ACTION[x.k] || x.k, v: num(x.n) })).sort((a, b) => b.v - a.v),
    satisfactionMonthly: months.map((m) => ({ label: m.label, m: m.key, pct: sat(sm.get(m.key) || {}) })),
    lists: {
      raised: raisedList.map((x) => ({ d: x.d, kind: x.kind, customer: x.customer || "Unknown customer", what: x.what || "—", status: x.status })),
      calls: callList.map((x) => ({ m: x.m, customer: x.customer || "Unknown customer", site: x.site || "—", status: x.status, result: x.result, person: x.person || "—" })),
      requests: reqList.map((x) => ({ d: x.d, customer: x.customer || "Unknown customer", site: x.site || "—", service: x.service_type, pref: x.pref, days: num(x.days) })),
      atRisk: riskList.map((x) => ({ name: x.name || "Unknown customer", why: String(x.ks || "").split(",").filter(Boolean) })),
    },
  };
}

// ---------------------------------------------------------------- PEOPLE
// Staff = active users whose role is not a client-portal role.
const STAFF = "u.is_active = 1 AND COALESCE(r.name, u.role, '') NOT LIKE '%client%'";

// Technicians today. "Working" = logged in today or a shift is running.
// "Not working" counts only technicians who have visits today, so people with
// nothing scheduled are not flagged. Overdue = visits from before today that
// are still scheduled, in progress or missed (archived jobs excluded).
const TECH = `${STAFF} AND COALESCE(r.name, u.role, '') LIKE '%technician%'`;
const SUPERVISOR = `${STAFF} AND COALESCE(r.name, u.role, '') LIKE '%supervisor%'`;
// The People section: the field team only - technicians and supervisors.
const FIELD = `${STAFF} AND (COALESCE(r.name, u.role, '') LIKE '%technician%' OR COALESCE(r.name, u.role, '') LIKE '%supervisor%')`;
const OPEN_VISIT = "v.status IN ('SCHEDULED','IN_PROGRESS','MISSED')";

async function technicianToday() {
  const [total, working, today, overdue, rows] = await Promise.all([
    one(`SELECT COUNT(*) n FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE ${TECH}`),
    one(`SELECT COUNT(*) n FROM users u LEFT JOIN roles r ON r.id = u.role_id
          WHERE ${TECH}
            AND (EXISTS (SELECT 1 FROM user_daily_activity a WHERE a.user_id = u.id AND a.activity_date = CURDATE())
              OR EXISTS (SELECT 1 FROM technician_shifts s WHERE s.technician_id = u.id AND s.status = 'ACTIVE'))`),
    one(`SELECT COUNT(*) total, COALESCE(SUM(v.status = 'COMPLETED'), 0) done
           FROM job_visits v JOIN jobs j ON j.id = v.job_id
          WHERE ${LIVE_JOB} AND v.status <> 'CANCELED' AND DATE(v.scheduled_date) = CURDATE()`),
    one(`SELECT COUNT(*) n FROM job_visits v JOIN jobs j ON j.id = v.job_id
          WHERE ${LIVE_JOB} AND ${OPEN_VISIT} AND DATE(v.scheduled_date) < CURDATE()`),
    many(`SELECT u.name,
                 SUM(DATE(v.scheduled_date) = CURDATE()) today_total,
                 SUM(DATE(v.scheduled_date) = CURDATE() AND v.status = 'COMPLETED') today_done,
                 SUM(DATE(v.scheduled_date) < CURDATE()) overdue,
                 MAX(CASE WHEN DATE(v.scheduled_date) < CURDATE() THEN DATEDIFF(CURDATE(), v.scheduled_date) END) oldest_days,
                 EXISTS (SELECT 1 FROM user_daily_activity a WHERE a.user_id = u.id AND a.activity_date = CURDATE()) logged_in,
                 EXISTS (SELECT 1 FROM technician_shifts s WHERE s.technician_id = u.id AND s.status = 'ACTIVE') on_shift
            FROM visit_technicians vt
            JOIN job_visits v ON v.id = vt.visit_id
            JOIN jobs j ON j.id = v.job_id
            JOIN users u ON u.id = vt.technician_id
           WHERE ${LIVE_JOB}
             AND ((DATE(v.scheduled_date) = CURDATE() AND v.status <> 'CANCELED')
               OR (DATE(v.scheduled_date) < CURDATE() AND ${OPEN_VISIT}))
           GROUP BY u.id, u.name`),
  ]);
  const list = rows.map((x) => {
    const todayTotal = num(x.today_total);
    const todayDone = num(x.today_done);
    const onShift = !!num(x.on_shift);
    return {
      name: x.name, todayTotal, todayDone, notDone: todayTotal - todayDone,
      overdue: num(x.overdue), oldestDays: num(x.oldest_days),
      onShift, working: onShift || !!num(x.logged_in),
    };
  });
  const followUp = list
    .filter((t) => t.overdue > 0 || t.notDone > 0)
    .sort((a, b) => (b.overdue - a.overdue) || (b.notDone - a.notDone) || (b.oldestDays - a.oldestDays))
    .slice(0, 5);
  return {
    total: num(total.n),
    working: num(working.n),
    notWorking: list.filter((t) => t.todayTotal > 0 && !t.working).length,
    notWorkingList: list.filter((t) => t.todayTotal > 0 && !t.working)
      .map((t) => ({ name: t.name, todayTotal: t.todayTotal }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    visitsToday: { total: num(today.total), done: num(today.done) },
    overdueVisits: num(overdue.n),
    overdueTechs: list.filter((t) => t.overdue > 0).length,
    followUp,
  };
}

async function people(r) {
  const [totals, prevActive, onShift, idle] = await Promise.all([
    one(`SELECT COUNT(*) staff,
                SUM(EXISTS (SELECT 1 FROM user_daily_activity a WHERE a.user_id = u.id AND a.activity_date = CURDATE())) active
           FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE ${FIELD}`),
    one(`SELECT COUNT(DISTINCT a.user_id) n FROM user_daily_activity a
           JOIN users u ON u.id = a.user_id LEFT JOIN roles r ON r.id = u.role_id
          WHERE ${FIELD} AND a.activity_date = DATE_SUB(CURDATE(), INTERVAL 1 DAY)`),
    one(`SELECT COUNT(DISTINCT technician_id) n FROM technician_shifts WHERE status = 'ACTIVE'`),
    one(`SELECT COUNT(*) n FROM (
           SELECT a.user_id, MAX(a.last_seen_at) seen FROM user_daily_activity a
             JOIN users u ON u.id = a.user_id LEFT JOIN roles r ON r.id = u.role_id
            WHERE ${FIELD} AND a.activity_date = CURDATE() GROUP BY a.user_id
         ) t WHERE t.seen < DATE_SUB(NOW(), INTERVAL 1 HOUR)`),
  ]);
  const days = lastDays(14);
  const dailyRows = await many(
    `SELECT DATE_FORMAT(a.activity_date,'%Y-%m-%d') d, COUNT(DISTINCT a.user_id) n
       FROM user_daily_activity a JOIN users u ON u.id = a.user_id LEFT JOIN roles r ON r.id = u.role_id
      WHERE ${FIELD} AND a.activity_date BETWEEN ? AND ? GROUP BY d`, [days[0], days[days.length - 1]]);
  const dm = new Map(dailyRows.map((x) => [x.d, num(x.n)]));
  // Every staff member with today's login and shift, so the page can show
  // names behind each count (active, not logged in, idle, on shift, working).
  const staffRows = await many(
    `SELECT u.name, COALESCE(r.name, u.role, '') role,
            DATE_FORMAT(a.first_seen, '%H:%i') first_seen, DATE_FORMAT(a.last_seen, '%H:%i') last_seen,
            (a.last_seen < NOW() - INTERVAL 1 HOUR) idle,
            DATE_FORMAT(sh.started_at, '%H:%i') shift_since
       FROM users u LEFT JOIN roles r ON r.id = u.role_id
       LEFT JOIN (SELECT user_id, MIN(first_seen_at) first_seen, MAX(last_seen_at) last_seen
                    FROM user_daily_activity WHERE activity_date = CURDATE() GROUP BY user_id) a ON a.user_id = u.id
       LEFT JOIN (SELECT technician_id, MIN(started_at) started_at
                    FROM technician_shifts WHERE status = 'ACTIVE' GROUP BY technician_id) sh ON sh.technician_id = u.id
      WHERE ${FIELD}
      ORDER BY u.name`);
  const staffList = staffRows.map((x) => ({
    name: x.name, role: x.role,
    firstSeen: x.first_seen || null, lastSeen: x.last_seen || null,
    idle: !!num(x.idle), shiftSince: x.shift_since || null,
    tech: /technician/i.test(x.role || ""),
  }));
  const staff = num(totals.staff);
  const active = num(totals.active);
  // Technician data must not take the whole People section down with it.
  const technicians = await technicianToday().catch((err) => {
    console.error("Company dashboard technicians error:", err.message);
    return null;
  });
  // Technicians and supervisors in the period. Each list is on its own: one that fails leaves only
  // its chart empty (and says which in the server log) instead of the whole section.
  const safe = (name, q) => q.catch((err) => { console.error(`Company dashboard people.${name} error:`, err.message); return []; });
  const [byRole, techRows, techIssues, supRows] = await Promise.all([
    safe("byRole", many(`SELECT COALESCE(NULLIF(r.name,''), u.role, 'No role') k, COUNT(*) n FROM users u LEFT JOIN roles r ON r.id = u.role_id
           WHERE ${FIELD} GROUP BY k ORDER BY n DESC`)),
    // Per technician: visits dated in the period on their name (done / on time / missed / still open),
    // and their shifts in the period (days with a shift, hours on shift).
    safe("technicians", many(`SELECT u.id, u.name,
                 COALESCE(v.total, 0) total, COALESCE(v.done, 0) done, COALESCE(v.on_time, 0) on_time, COALESCE(v.missed, 0) missed,
                 COALESCE(sh.days, 0) shift_days, COALESCE(sh.minutes, 0) shift_min
            FROM users u LEFT JOIN roles r ON r.id = u.role_id
            LEFT JOIN (
              SELECT vt.technician_id tid, COUNT(DISTINCT v.id) total,
                     COUNT(DISTINCT CASE WHEN v.status = 'COMPLETED' THEN v.id END) done,
                     COUNT(DISTINCT CASE WHEN v.status = 'COMPLETED' AND DATE(v.completed_at) <= DATE(v.scheduled_date) THEN v.id END) on_time,
                     COUNT(DISTINCT CASE WHEN v.status = 'MISSED' OR (v.status = 'SCHEDULED' AND DATE(v.scheduled_date) < CURDATE()) THEN v.id END) missed
                FROM visit_technicians vt JOIN job_visits v ON v.id = vt.visit_id JOIN jobs j ON j.id = v.job_id
               WHERE ${LIVE_JOB} AND v.status <> 'CANCELED' AND DATE(v.scheduled_date) BETWEEN ? AND ?
               GROUP BY vt.technician_id) v ON v.tid = u.id
            LEFT JOIN (
              SELECT technician_id tid, COUNT(DISTINCT DATE(started_at)) days,
                     SUM(GREATEST(0, TIMESTAMPDIFF(MINUTE, started_at, COALESCE(ended_at, NOW())))) minutes
                FROM technician_shifts WHERE DATE(started_at) BETWEEN ? AND ? GROUP BY technician_id) sh ON sh.tid = u.id
           WHERE ${TECH}
           ORDER BY done DESC, total DESC, u.name`, [r.from, r.to, r.from, r.to])),
    safe("techIssues", many(`SELECT u.name, COUNT(*) n FROM feedback_tickets f JOIN users u ON u.id = f.technician_user_id
           WHERE ${liveCustomer("f.company_id")} AND ${liveSite("f.site_id")} AND (DATE(f.created_at) BETWEEN ? AND ?) GROUP BY u.id, u.name ORDER BY n DESC LIMIT 8`, [r.from, r.to])),
    // Per supervisor: team size, visits dated in the period on the jobs they supervise, visits
    // waiting for their approval now, site audits they did and complaints raised on their jobs.
    safe("supervisors", many(`SELECT u.id, u.name,
                 (SELECT COUNT(*) FROM supervisor_technicians st WHERE st.supervisor_id = u.id) team,
                 COALESCE(v.total, 0) total, COALESCE(v.done, 0) done, COALESCE(v.missed, 0) missed,
                 (SELECT COUNT(*) FROM job_visits av JOIN jobs aj ON aj.id = av.job_id
                   WHERE aj.supervisor_id = u.id AND av.status = 'AWAITING_APPROVAL' AND COALESCE(aj.is_archived, 0) = 0) awaiting,
                 (SELECT COUNT(*) FROM audits a WHERE a.auditor_user_id = u.id AND a.status <> 'CANCELLED' AND a.audit_date BETWEEN ? AND ?) audits,
                 (SELECT COUNT(DISTINCT t.id) FROM job_tickets t JOIN job_ticket_links l ON l.ticket_id = t.id JOIN jobs tj ON tj.id = l.job_id
                   WHERE tj.supervisor_id = u.id AND DATE(t.created_at) BETWEEN ? AND ?) complaints
            FROM users u LEFT JOIN roles r ON r.id = u.role_id
            LEFT JOIN (
              SELECT j.supervisor_id sid, COUNT(*) total, SUM(v.status = 'COMPLETED') done,
                     SUM(v.status = 'MISSED' OR (v.status = 'SCHEDULED' AND DATE(v.scheduled_date) < CURDATE())) missed
                FROM job_visits v JOIN jobs j ON j.id = v.job_id
               WHERE ${LIVE_JOB} AND v.status <> 'CANCELED' AND DATE(v.scheduled_date) BETWEEN ? AND ?
               GROUP BY j.supervisor_id) v ON v.sid = u.id
           WHERE ${SUPERVISOR}
           ORDER BY total DESC, u.name`, [r.from, r.to, r.from, r.to, r.from, r.to])),
  ]);
  return {
    byRole: byRole.map((x) => ({ label: x.k, v: num(x.n) })),
    techRows: techRows.map((x) => ({ name: x.name, total: num(x.total), done: num(x.done), onTime: num(x.on_time), missed: num(x.missed),
      shiftDays: num(x.shift_days), shiftHours: Math.round(num(x.shift_min) / 6) / 10 })),
    techIssues: techIssues.map((x) => ({ label: x.name, v: num(x.n) })),
    supRows: supRows.map((x) => ({ name: x.name, team: num(x.team), total: num(x.total), done: num(x.done), missed: num(x.missed),
      awaiting: num(x.awaiting), audits: num(x.audits), complaints: num(x.complaints) })),
    technicians,
    staffList,
    activeDaily: days.map((d) => ({ d, n: dm.get(d) || 0 })),
    staff, activeToday: active, activeYesterday: num(prevActive.n),
    activePct: staff ? Math.round((active / staff) * 100) : null,
    onShift: num(onShift.n), idle: num(idle.n),
  };
}

// ---------------------------------------------------------------- BRIGADE + AUDITS
async function brigade(r) {
  const days = lastDays(14);
  const [noPo, notInvoiced, booked, invoiced, audits, findings, daily] = await Promise.all([
    one(`SELECT COUNT(*) n, COALESCE(SUM(total_price),0) v FROM brigade_booking_details
          WHERE client_po_number IS NULL OR TRIM(client_po_number) = ''`),
    one(`SELECT COUNT(*) n, COALESCE(SUM(v),0) v FROM (
           SELECT bd.client_po_number po, SUM(bd.total_price) v FROM brigade_booking_details bd
            WHERE TRIM(COALESCE(bd.client_po_number,'')) <> ''
              AND NOT EXISTS (SELECT 1 FROM brigade_invoices bi WHERE bi.po_number = bd.client_po_number)
            GROUP BY bd.client_po_number) t`),
    one(`SELECT COALESCE(SUM(total_price),0) v FROM brigade_booking_details WHERE DATE(created_at) BETWEEN ? AND ?`, [r.from, r.to]),
    one(`SELECT COALESCE(SUM(total),0) v FROM brigade_invoices WHERE invoice_date BETWEEN ? AND ?`, [r.from, r.to]),
    one(`SELECT SUM(status IN ('SUBMITTED','AMENDING')) done, SUM(status='IN_PROGRESS') in_progress
           FROM audits WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (audit_date BETWEEN ? AND ?)`, [r.from, r.to]),
    // Issues found in audits dated in the period (findings are never closed in the software, so no open/overdue).
    one(`SELECT COUNT(*) n, SUM(UPPER(TRIM(f.risk_level)) IN ('HIGH','CRITICAL')) high
           FROM audit_findings f JOIN audits a ON a.id = f.audit_id AND a.status <> 'CANCELLED'
          WHERE a.audit_date BETWEEN ? AND ?`, [r.from, r.to]),
    many(`SELECT DATE_FORMAT(audit_date,'%Y-%m-%d') d, COUNT(*) n FROM audits
           WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (status <> 'CANCELLED' AND audit_date BETWEEN ? AND ?) GROUP BY d`, [days[0], days[days.length - 1]]),
  ]);
  const dm = new Map(daily.map((x) => [x.d, num(x.n)]));
  const months = lastMonths(6);
  const [risk, bookM] = await Promise.all([
    many(`SELECT COALESCE(NULLIF(TRIM(f.risk_level),''),'Not rated') lvl, COUNT(*) n
            FROM audit_findings f JOIN audits a ON a.id = f.audit_id AND a.status <> 'CANCELLED'
           WHERE a.audit_date BETWEEN ? AND ? GROUP BY lvl ORDER BY n DESC LIMIT 5`, [r.from, r.to]),
    many(`SELECT DATE_FORMAT(created_at,'%Y-%m') k, COUNT(*) n, COALESCE(SUM(total_price),0) v FROM brigade_booking_details
           WHERE created_at >= ? GROUP BY k`, [`${months[0].key}-01`]),
  ]);
  const bm = new Map(bookM.map((x) => [x.k, x]));
  return {
    risk: risk.map((x) => ({ level: x.lvl, n: num(x.n) })),
    bookingsMonthly: months.map((m) => ({ label: m.label, n: num(bm.get(m.key)?.n), v: num(bm.get(m.key)?.v) })),
    noPo: { n: num(noPo.n), v: num(noPo.v) },
    notInvoiced: { n: num(notInvoiced.n), v: num(notInvoiced.v) },
    booked: num(booked.v), invoiced: num(invoiced.v),
    audits: { done: num(audits.done), inProgress: num(audits.in_progress) },
    findings: { recorded: num(findings.n), highRisk: num(findings.high) },
    auditDaily: days.map((d) => ({ d, n: dm.get(d) || 0 })),
  };
}

// ---------------------------------------------------------------- BILLING AT A GLANCE
// The Accounts tab donuts and the customer-wise table (Billing module).
//   generated   issued invoices dated in the period, by billing type
//   submitted   those invoices by how they reached the customer (share log:
//               email not failed, a logged print = hard copy, WhatsApp/link/other)
//   drafts      draft invoices not issued yet (any date)
//   bill date   customers with an active contract whose last month is still not
//               billed: missed once the profile's bill-by day has passed (or
//               when no bill-by day is set), else "due, not late yet"
//   SOS         service sheets of past months: submitted vs still draft (missed)
async function billingGlance(r) {
  const [types, shares, drafts, billing, sos] = await Promise.all([
    many(`SELECT company_id, billing_type t, COUNT(*) n, COALESCE(SUM(total),0) v FROM billing_invoices
           WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (status = 'ISSUED' AND invoice_date BETWEEN ? AND ?) GROUP BY company_id, billing_type`, [r.from, r.to]),
    many(`SELECT bi.company_id,
                 MAX(s.channel = 'EMAIL' AND s.status <> 'FAILED') em,
                 MAX(s.channel = 'PRINT') pr,
                 MAX(s.channel IN ('WHATSAPP','LINK','OTHER') AND s.status <> 'FAILED') oth
            FROM billing_invoices bi
            LEFT JOIN billing_invoice_shares s ON s.billing_invoice_id = bi.id AND s.revoked_at IS NULL
           WHERE ${liveCustomer("bi.company_id")} AND ${liveSite("bi.site_id")} AND (bi.status = 'ISSUED' AND bi.invoice_date BETWEEN ? AND ?)
           GROUP BY bi.id, bi.company_id`, [r.from, r.to]),
    many(`SELECT company_id, COUNT(*) n, COALESCE(SUM(total),0) v FROM billing_invoices WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (status = 'DRAFT') GROUP BY company_id`),
    many(`SELECT bc.company_id, DATE_FORMAT(MIN(bc.next_period_start),'%Y-%m-%d') d, MAX(bp.bill_by_day) by_day
            FROM billing_contracts bc LEFT JOIN billing_profiles bp ON bp.company_id = bc.company_id
           WHERE ${liveCustomer("bc.company_id")} AND (bc.status = 'ACTIVE') GROUP BY bc.company_id`),
    many(`SELECT company_id, SUM(status = 'DRAFT') missed, SUM(status = 'SUBMITTED') ok,
                 DATE_FORMAT(MIN(CASE WHEN status = 'DRAFT' THEN month END),'%Y-%m') oldest
            FROM billing_sos WHERE ${liveCustomer("company_id")} AND (month < DATE_FORMAT(CURDATE(), '%Y-%m-01')) GROUP BY company_id`),
  ]);

  const rows = new Map();
  const row = (id) => {
    const k = String(id);
    if (!rows.has(k)) rows.set(k, { id: k, AMC: 0, TERMITE: 0, ONE_TIME: 0, CHEMICAL: 0, invoices: 0, value: 0, drafts: 0, draftValue: 0, notSent: 0, billState: null, billSince: null, sosMissed: 0, sosSince: null });
    return rows.get(k);
  };

  const byType = { AMC: { n: 0, v: 0 }, TERMITE: { n: 0, v: 0 }, ONE_TIME: { n: 0, v: 0 }, CHEMICAL: { n: 0, v: 0 } };
  for (const x of types) {
    const t = byType[x.t] ? x.t : "ONE_TIME";
    byType[t].n += num(x.n); byType[t].v += num(x.v);
    const o = row(x.company_id);
    o[t] += num(x.n); o.invoices += num(x.n); o.value += num(x.v);
  }

  const delivery = { both: 0, email: 0, print: 0, other: 0, none: 0 };
  for (const s of shares) {
    const em = num(s.em) > 0; const pr = num(s.pr) > 0; const oth = num(s.oth) > 0;
    const k = em && pr ? "both" : em ? "email" : pr ? "print" : oth ? "other" : "none";
    delivery[k] += 1;
    if (k === "none") row(s.company_id).notSent += 1;
  }

  const draftTotal = { n: 0, v: 0 };
  for (const x of drafts) {
    draftTotal.n += num(x.n); draftTotal.v += num(x.v);
    const o = row(x.company_id); o.drafts = num(x.n); o.draftValue = num(x.v);
  }

  // bill date: a contract whose next period starts before this month has last month unbilled
  const today = new Date();
  const monthStart = ymd(new Date(today.getFullYear(), today.getMonth(), 1));
  const billDate = { ok: 0, due: 0, missed: 0 };
  for (const b of billing) {
    if (!b.d || b.d >= monthStart) { billDate.ok += 1; continue; }
    const byDay = b.by_day == null ? null : num(b.by_day);
    const late = byDay == null || today.getDate() > byDay;
    const o = row(b.company_id);
    o.billState = late ? "missed" : "due";
    o.billSince = b.d;
    billDate[late ? "missed" : "due"] += 1;
  }

  const sosTotal = { ok: 0, missed: 0 };
  for (const s of sos) {
    sosTotal.ok += num(s.ok); sosTotal.missed += num(s.missed);
    if (num(s.missed)) { const o = row(s.company_id); o.sosMissed = num(s.missed); o.sosSince = s.oldest; }
  }

  // customer names, for the rows we have
  const ids = [...rows.keys()];
  const names = ids.length ? await many(`SELECT id, COALESCE(NULLIF(TRIM(display_name),''), TRIM(name)) name FROM companies WHERE id IN (?)`, [ids]) : [];
  const nm = new Map(names.map((x) => [String(x.id), x.name]));
  const customers = [...rows.values()]
    .map((o) => ({ ...o, name: nm.get(o.id) || o.id }))
    .filter((o) => o.invoices || o.drafts || o.notSent || o.billState || o.sosMissed)
    .sort((a, b) => (b.billState === "missed") - (a.billState === "missed") || b.sosMissed - a.sosMissed
      || b.notSent - a.notSent || b.drafts - a.drafts || b.value - a.value);

  return { byType, delivery, drafts: draftTotal, issued: shares.length, billDate, sos: sosTotal, customers: customers.slice(0, 400) };
}

// ---------------------------------------------------------------- AUDITS
// The Audits tab: the same headline numbers as before, plus three lists —
// audits in the period, customers (audits + open issues by risk), and the
// open issues themselves, worst risk first. Risk = override, else computed.
async function audits(r) {
  const days = lastDays(14);
  const RISK = "UPPER(COALESCE(NULLIF(TRIM(f.risk_level),''),'NOT RATED'))";
  const [counts, findings, daily, risk, list, customers, issues] = await Promise.all([
    one(`SELECT SUM(status IN ('SUBMITTED','AMENDING')) done, SUM(status='IN_PROGRESS') in_progress
           FROM audits WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (audit_date BETWEEN ? AND ?)`, [r.from, r.to]),
    // Issues found in audits dated in the period (findings are never closed in the software, so no open/overdue).
    one(`SELECT COUNT(*) n, SUM(UPPER(TRIM(f.risk_level)) IN ('HIGH','CRITICAL')) high
           FROM audit_findings f JOIN audits a ON a.id = f.audit_id AND a.status <> 'CANCELLED'
          WHERE a.audit_date BETWEEN ? AND ?`, [r.from, r.to]),
    many(`SELECT DATE_FORMAT(audit_date,'%Y-%m-%d') d, COUNT(*) n FROM audits
           WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (status <> 'CANCELLED' AND audit_date BETWEEN ? AND ?) GROUP BY d`, [days[0], days[days.length - 1]]),
    many(`SELECT COALESCE(NULLIF(TRIM(f.risk_level),''),'Not rated') lvl, COUNT(*) n
            FROM audit_findings f JOIN audits a ON a.id = f.audit_id AND a.status <> 'CANCELLED'
           WHERE a.audit_date BETWEEN ? AND ? GROUP BY lvl ORDER BY n DESC LIMIT 5`, [r.from, r.to]),
    many(`SELECT a.audit_number no, DATE_FORMAT(a.audit_date,'%Y-%m-%d') d, COALESCE(c.display_name, c.name) customer,
                 s.name site, u.name auditor, a.audit_type type, a.status,
                 COALESCE(NULLIF(a.overall_risk_override,''), a.overall_risk) risk,
                 SUM(${RISK} = 'CRITICAL') c_n, SUM(${RISK} = 'HIGH') h_n, SUM(${RISK} = 'MEDIUM') m_n, SUM(${RISK} = 'LOW') l_n,
                 COUNT(f.id) issues, SUM(f.status = 'OPEN') open_n
            FROM audits a
            LEFT JOIN companies c ON c.id = a.company_id
            LEFT JOIN sites s ON s.id = a.site_id
            LEFT JOIN users u ON u.id = a.auditor_user_id
            LEFT JOIN audit_findings f ON f.audit_id = a.id
           WHERE ${liveCustomer("a.company_id")} AND ${liveSite("a.site_id")} AND (a.status <> 'CANCELLED' AND a.audit_date BETWEEN ? AND ?)
           GROUP BY a.id, a.audit_number, a.audit_date, c.display_name, c.name, s.name, u.name, a.audit_type, a.status, a.overall_risk_override, a.overall_risk
           ORDER BY a.audit_date DESC, a.audit_number DESC LIMIT 300`, [r.from, r.to]),
    many(`SELECT COALESCE(c.display_name, c.name) customer,
                 COUNT(DISTINCT CASE WHEN a.audit_date BETWEEN ? AND ? THEN a.id END) audits_n,
                 DATE_FORMAT(MAX(a.audit_date),'%Y-%m-%d') last_d,
                 COUNT(DISTINCT CASE WHEN ${RISK}='CRITICAL' THEN f.id END) c_n,
                 COUNT(DISTINCT CASE WHEN ${RISK}='HIGH' THEN f.id END) h_n,
                 COUNT(DISTINCT f.id) issues_n
            FROM audits a
            LEFT JOIN companies c ON c.id = a.company_id
            LEFT JOIN audit_findings f ON f.audit_id = a.id
           WHERE ${liveCustomer("a.company_id")} AND ${liveSite("a.site_id")} AND (a.status <> 'CANCELLED' AND a.audit_date BETWEEN ? AND ?)
           GROUP BY a.company_id, c.display_name, c.name
           ORDER BY c_n DESC, h_n DESC, issues_n DESC LIMIT 300`, [r.from, r.to, r.from, r.to]),
    many(`SELECT ${RISK} lvl, f.title, a.audit_number no, COALESCE(c.display_name, c.name) customer, s.name site,
                 DATE_FORMAT(f.action_due_date,'%Y-%m-%d') due, DATEDIFF(CURDATE(), f.action_due_date) late,
                 f.customer_action_text action
            FROM audit_findings f
            JOIN audits a ON a.id = f.audit_id AND a.status <> 'CANCELLED'
            LEFT JOIN companies c ON c.id = a.company_id
            LEFT JOIN sites s ON s.id = a.site_id
           WHERE a.audit_date BETWEEN ? AND ?
           ORDER BY FIELD(${RISK}, 'CRITICAL','HIGH','MEDIUM','LOW') = 0, FIELD(${RISK}, 'CRITICAL','HIGH','MEDIUM','LOW'),
                    f.action_due_date IS NULL, f.action_due_date
           LIMIT 500`, [r.from, r.to]),
  ]);
  const dm = new Map(daily.map((x) => [x.d, num(x.n)]));
  return {
    audits: { done: num(counts.done), inProgress: num(counts.in_progress) },
    findings: { recorded: num(findings.n), highRisk: num(findings.high) },
    auditDaily: days.map((d) => ({ d, n: dm.get(d) || 0 })),
    risk: risk.map((x) => ({ level: x.lvl, n: num(x.n) })),
    list: list.map((x) => ({
      no: x.no, d: x.d, customer: x.customer || "—", site: x.site || "—", auditor: x.auditor || "—", type: x.type,
      status: x.status, risk: x.risk || null,
      c: num(x.c_n), h: num(x.h_n), m: num(x.m_n), l: num(x.l_n), issues: num(x.issues), open: num(x.open_n),
    })),
    customers: customers.map((x) => ({
      customer: x.customer || "—", audits: num(x.audits_n), last: x.last_d, critical: num(x.c_n), high: num(x.h_n),
      issues: num(x.issues_n),
    })),
    issues: issues.map((x) => ({
      level: x.lvl, title: x.title, no: x.no, customer: x.customer || "—", site: x.site || "—",
      due: x.due, late: x.late == null ? null : num(x.late), action: x.action || "",
    })),
  };
}

// ---------------------------------------------------------------- BRIGADE WORK
// The Brigade tab: projects (properties), POs, billing and bookings -> jobs,
// optionally for one property (opts.property = company id).
//   projects   all time: a project is completed when every active flat has
//              services and none is still open, and no flat request is pending
//   jobs       Brigade services (not canceled) dated in the period (service date,
//              else created date); a service's value is its PO line amount, else
//              its booked price (excl. GST)
//   POs        Brigade POs dated in the period; "revised" = a second PO copy was
//              uploaded, or the PO was edited a day or more after it was created
//   billed     Brigade invoices issued in the period (incl. GST)
function servicePrice(row) {
  if (row.line_amount !== null && row.line_amount !== undefined) return num(row.line_amount);
  let prices = row.prices;
  if (typeof prices === "string") { try { prices = JSON.parse(prices); } catch { prices = {}; } }
  return num(prices?.[row.sub_service]);
}

async function brigadeWork(r, opts = {}) {
  const prop = typeof opts.property === "string" && opts.property ? opts.property : null;
  const bdWhere = prop ? " AND bd.company_id = ?" : "";
  const bdParam = prop ? [prop] : [];

  const properties = await many(
    `SELECT c.id, TRIM(c.name) name FROM companies c JOIN group_name g ON g.id = c.group_id
      WHERE g.name = 'Brigade Group' AND c.is_active = 1 ORDER BY c.name`);
  const shownProps = prop ? properties.filter((p) => String(p.id) === prop) : properties;
  const propIds = shownProps.map((p) => p.id);

  const noTable = (err) => (err.code === "ER_NO_SUCH_TABLE" ? [] : Promise.reject(err));
  const [flats, flatJobs, pendingReq, jobs, billed] = await Promise.all([
    propIds.length ? many(`SELECT company_id, flat_number FROM brigade_flats WHERE is_active = 1 AND company_id IN (?)`, [propIds]).catch(noTable) : [],
    many(`SELECT bd.company_id, bd.flat_number, COUNT(*) n, SUM(j.status <> 'COMPLETED') open_n
            FROM jobs j JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
           WHERE ${liveSite("j.company_id")} AND (j.status <> 'CANCELED'${bdWhere})
           GROUP BY bd.company_id, bd.flat_number`, bdParam),
    many(`SELECT company_id, COUNT(*) n FROM brigade_flat_requests WHERE status = 'PENDING'${prop ? " AND company_id = ?" : ""}
           GROUP BY company_id`, bdParam).catch(noTable),
    many(`SELECT j.id, j.code, j.status, j.sub_service, j.booking_id,
                 DATE_FORMAT(COALESCE(j.start_date, j.created_at), '%Y-%m-%d') d,
                 bd.company_id, TRIM(co.name) property, bd.flat_number, bd.prices, l.amount line_amount,
                 COALESCE(p.po_number, NULLIF(TRIM(bd.client_po_number), '')) po_number,
                 EXISTS (SELECT 1 FROM billing_invoice_lines il
                           JOIN billing_invoices bi ON bi.id = il.invoice_id AND bi.source = 'BRIGADE' AND bi.status = 'ISSUED'
                          WHERE il.job_id = j.id) invoiced
            FROM jobs j
            JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
            LEFT JOIN companies co ON co.id = bd.company_id
            LEFT JOIN brigade_po_lines l ON l.job_id = j.id
            LEFT JOIN customer_pos p ON p.id = l.po_id
           WHERE ${liveSite("j.company_id")} AND (j.status <> 'CANCELED' AND DATE(COALESCE(j.start_date, j.created_at)) BETWEEN ? AND ?${bdWhere})`,
      [r.from, r.to, ...bdParam]),
    many(`SELECT i.invoice_number, DATE_FORMAT(i.invoice_date, '%Y-%m-%d') d, i.total, TRIM(co.name) property,
                 (SELECT COUNT(*) FROM billing_invoice_lines il WHERE il.invoice_id = i.id) lines_n
            FROM billing_invoices i LEFT JOIN companies co ON co.id = i.company_id
           WHERE ${liveCustomer("i.company_id")} AND ${liveSite("i.site_id")} AND (i.source = 'BRIGADE' AND i.status = 'ISSUED' AND i.invoice_date BETWEEN ? AND ?${prop ? " AND i.company_id = ?" : ""})
           ORDER BY i.invoice_date DESC, i.id DESC`,
      [r.from, r.to, ...bdParam]),
  ]);

  // POs, with the work put on each one (all time) and the properties it covers.
  const poSql = (withFiles) => `
    SELECT p.id, p.po_number, DATE_FORMAT(COALESCE(p.po_date, p.created_at), '%Y-%m-%d') po_date, p.po_amount, p.status,
           ${withFiles ? "(SELECT COUNT(*) FROM customer_po_files f WHERE f.po_id = p.id)" : "0"} files,
           (p.updated_at IS NOT NULL AND p.updated_at > p.created_at + INTERVAL 1 DAY) edited,
           COALESCE(w.v, 0) work_value, COALESCE(w.n, 0) services, w.props
      FROM customer_pos p
      LEFT JOIN (SELECT l.po_id, SUM(l.amount) v, COUNT(*) n, GROUP_CONCAT(DISTINCT TRIM(co.name) ORDER BY co.name SEPARATOR ', ') props
                   FROM brigade_po_lines l
                   JOIN jobs j ON j.id = l.job_id
                   JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
                   LEFT JOIN companies co ON co.id = bd.company_id
                  WHERE 1 = 1${bdWhere}
                  GROUP BY l.po_id) w ON w.po_id = p.id
     WHERE ${liveCustomer("p.company_id")} AND (p.source = 'BRIGADE' AND DATE(COALESCE(p.po_date, p.created_at)) BETWEEN ? AND ?${prop ? " AND w.po_id IS NOT NULL" : ""})
     ORDER BY COALESCE(p.po_date, p.created_at) DESC`;
  const poParams = [...bdParam, r.from, r.to];
  const pos = await many(poSql(true), poParams).catch((err) => (err.code === "ER_NO_SUCH_TABLE" ? many(poSql(false), poParams) : Promise.reject(err)));

  // Jobs per month (last 6 months): booked vs completed, same property filter.
  const months = lastMonths(6);
  const monthRows = await many(
    `SELECT DATE_FORMAT(COALESCE(j.start_date, j.created_at), '%Y-%m') k, COUNT(*) n, SUM(j.status = 'COMPLETED') done
       FROM jobs j JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
      WHERE ${liveSite("j.company_id")} AND (j.status <> 'CANCELED' AND COALESCE(j.start_date, j.created_at) >= ?${bdWhere})
      GROUP BY k`, [`${months[0].key}-01`, ...bdParam]);
  const mm = new Map(monthRows.map((x) => [x.k, x]));

  // ---- projects ----
  const flatsBy = new Map();
  for (const f of flats) {
    const k = String(f.company_id);
    if (!flatsBy.has(k)) flatsBy.set(k, new Set());
    flatsBy.get(k).add(String(f.flat_number));
  }
  const workBy = new Map(); // company -> Map(flat -> { n, open })
  for (const x of flatJobs) {
    const k = String(x.company_id);
    if (!workBy.has(k)) workBy.set(k, new Map());
    workBy.get(k).set(String(x.flat_number), { n: num(x.n), open: num(x.open_n) });
  }
  const pendBy = new Map(pendingReq.map((x) => [String(x.company_id), num(x.n)]));
  const projectRows = shownProps.map((p) => {
    const k = String(p.id);
    const fl = flatsBy.get(k) || new Set();
    const work = workBy.get(k) || new Map();
    let jobsN = 0;
    let openN = 0;
    for (const w of work.values()) { jobsN += w.n; openN += w.open; }
    let flatsDone = 0;
    for (const f of fl) { const w = work.get(f); if (w && w.n && !w.open) flatsDone += 1; }
    const pending = pendBy.get(k) || 0;
    const allFlatsDone = fl.size ? flatsDone === fl.size : jobsN > 0;
    const state = !jobsN ? "Not started" : allFlatsDone && !openN && !pending ? "Completed" : "In progress";
    return { id: p.id, name: p.name, flats: fl.size, flatsDone, jobs: jobsN, open: openN, pendingFlats: pending, state };
  }).sort((a, b) => ({ "In progress": 0, Completed: 1, "Not started": 2 })[a.state] - ({ "In progress": 0, Completed: 1, "Not started": 2 })[b.state] || String(a.name).localeCompare(String(b.name)));

  // ---- jobs in the period ----
  const bookings = new Set();
  let completed = 0;
  let inProgress = 0;
  let workValue = 0;
  let noPoN = 0;
  let noPoV = 0;
  let unbilledN = 0;
  let unbilledV = 0;
  const pendingJobs = [];
  const noPoJobs = [];
  const doneJobs = [];
  const unbilledJobs = [];
  const bookingMap = new Map(); // booking -> { property, flat, d, services, done, value }
  const today = Date.now();
  for (const j of jobs) {
    bookings.add(j.booking_id);
    const v = servicePrice(j);
    workValue += v;
    const row = { code: j.code, property: j.property || "—", flat: j.flat_number, service: j.sub_service, status: j.status, d: j.d, value: v, po: j.po_number || null };
    const b = bookingMap.get(j.booking_id) || { booking: j.booking_id, property: j.property || "—", flat: j.flat_number, d: j.d, services: 0, done: 0, value: 0 };
    b.services += 1; b.value += v;
    if (j.status === "COMPLETED") b.done += 1;
    if (j.d && (!b.d || j.d < b.d)) b.d = j.d;
    bookingMap.set(j.booking_id, b);
    if (j.status === "COMPLETED") {
      completed += 1;
      doneJobs.push({ ...row, billed: !!num(j.invoiced) });
      // Done, on a PO, not on an issued invoice yet: ready to bill.
      if (j.po_number && !num(j.invoiced)) { unbilledN += 1; unbilledV += v; unbilledJobs.push(row); }
    } else {
      if (j.status === "IN_PROGRESS" || j.status === "PAUSED") inProgress += 1;
      pendingJobs.push({ ...row, days: j.d ? Math.max(0, Math.floor((today - new Date(`${j.d}T00:00:00`).getTime()) / 86400000)) : 0 });
    }
    if (!j.po_number) { noPoN += 1; noPoV += v; noPoJobs.push(row); }
  }
  pendingJobs.sort((a, b) => b.days - a.days);
  doneJobs.sort((a, b) => String(b.d || "").localeCompare(String(a.d || "")));
  unbilledJobs.sort((a, b) => b.value - a.value);
  const bookingRows = [...bookingMap.values()].sort((a, b) => String(b.d || "").localeCompare(String(a.d || "")));
  noPoJobs.sort((a, b) => b.value - a.value);

  const poRows = pos.map((p) => ({
    po: p.po_number, date: p.po_date, amount: p.po_amount == null ? null : num(p.po_amount), status: p.status,
    work: num(p.work_value), services: num(p.services), properties: p.props || "",
    revised: num(p.files) > 1 || num(p.edited) > 0,
  }));
  const poValue = poRows.reduce((s, p) => s + (p.amount || 0), 0);
  const poWork = poRows.reduce((s, p) => s + p.work, 0);
  const limited = poRows.filter((p) => p.amount != null);

  return {
    properties: properties.map((p) => ({ id: p.id, name: p.name })),
    property: prop,
    projects: {
      total: projectRows.length,
      completed: projectRows.filter((p) => p.state === "Completed").length,
      inProgress: projectRows.filter((p) => p.state === "In progress").length,
      notStarted: projectRows.filter((p) => p.state === "Not started").length,
      rows: projectRows,
    },
    pos: {
      n: poRows.length, value: poValue, revised: poRows.filter((p) => p.revised).length,
      work: poWork,
      balance: limited.reduce((s, p) => s + (p.amount - p.work), 0),
      rows: poRows.slice(0, 200),
    },
    withoutPo: { n: noPoN, v: noPoV, rows: noPoJobs.slice(0, 200) },
    billed: {
      n: billed.length, v: billed.reduce((t, x) => t + num(x.total), 0),
      rows: billed.slice(0, 200).map((x) => ({ invoice: x.invoice_number, d: x.d, property: x.property || "—", lines: num(x.lines_n), value: num(x.total) })),
    },
    unbilled: { n: unbilledN, v: unbilledV, rows: unbilledJobs.slice(0, 200) },
    bookingRows: bookingRows.slice(0, 200),
    monthly: months.map((m) => ({ label: m.label, booked: num(mm.get(m.key)?.n), completed: num(mm.get(m.key)?.done) })),
    bookings: bookings.size,
    jobs: { total: jobs.length, completed, pending: jobs.length - completed, inProgress, value: workValue, pendingRows: pendingJobs.slice(0, 200), doneRows: doneJobs.slice(0, 200) },
  };
}

// ---------------------------------------------------------------- CLIENTS
async function clients(r) {
  const [counts, sites, top, byType, inactiveDue, inactiveList, newList] = await Promise.all([
    // Deleted (inactive) customers and outlets are not shown anywhere, so "inactive" is always 0.
    one(`SELECT SUM(is_active = 1) active, SUM(is_active = 1 AND DATE(created_at) BETWEEN ? AND ?) new_n,
                0 inactive FROM companies`, [r.from, r.to]),
    one(`SELECT COUNT(*) n FROM sites s JOIN companies c ON c.id = s.company_id WHERE s.is_active = 1 AND c.is_active = 1`),
    many(`SELECT c.name, SUM(bi.total) v FROM billing_invoices bi LEFT JOIN companies c ON c.id = bi.company_id
           WHERE ${liveCustomer("bi.company_id")} AND ${liveSite("bi.site_id")} AND (bi.status = 'ISSUED' AND bi.invoice_date BETWEEN ? AND ?)
           GROUP BY bi.company_id, c.name ORDER BY v DESC LIMIT 5`, [r.from, r.to]),
    many(`SELECT COALESCE(type,'Not set') t, COUNT(*) n FROM companies WHERE is_active = 1 GROUP BY t ORDER BY n DESC`),
    // Money owed by / list of deleted customers: hidden (deleted data is not shown anywhere).
    Promise.resolve({ v: 0 }),
    Promise.resolve([]),
    // Who the new customers are (click-to-open list).
    many(`SELECT c.name, c.type, DATE_FORMAT(c.created_at, '%Y-%m-%d') d,
                 (SELECT COUNT(*) FROM sites s WHERE s.is_active = 1 AND s.company_id = c.id AND s.is_active = 1) sites
            FROM companies c WHERE c.is_active = 1 AND DATE(c.created_at) BETWEEN ? AND ? ORDER BY c.created_at DESC LIMIT 200`, [r.from, r.to]),
  ]);
  // More: new customers by month, who owes the most, and who has a running contract.
  const months = lastMonths(6);
  const [newM, owing, contracts] = await Promise.all([
    many(`SELECT DATE_FORMAT(created_at, '%Y-%m') k, COUNT(*) n FROM companies WHERE is_active = 1 AND created_at >= ? GROUP BY k`, [`${months[0].key}-01`]),
    many(`SELECT COALESCE(c.name, 'Unknown customer') name, SUM(i.pending_amount) v FROM invoices i LEFT JOIN companies c ON c.id = i.customer_id
           WHERE ${OPEN_AR} GROUP BY i.customer_id, c.name ORDER BY v DESC LIMIT 5`),
    one(`SELECT COUNT(*) active, SUM(EXISTS (SELECT 1 FROM billing_contracts bc WHERE ${liveCustomer("bc.company_id")} AND (bc.company_id = c.id AND bc.status = 'ACTIVE'))) with_contract
           FROM companies c WHERE c.is_active = 1`),
  ]);
  const nm = new Map(newM.map((x) => [x.k, num(x.n)]));
  return {
    newMonthly: months.map((m) => ({ label: m.label, m: m.key, n: nm.get(m.key) || 0 })),
    topOwing: owing.map((x) => ({ name: x.name, v: num(x.v) })),
    withContract: num(contracts.with_contract), withoutContract: num(contracts.active) - num(contracts.with_contract),
    byType: byType.map((x) => ({ type: x.t, n: num(x.n) })),
    active: num(counts.active), newThisPeriod: num(counts.new_n), inactive: num(counts.inactive),
    sites: num(sites.n),
    top: top.map((t) => ({ name: t.name || "Unknown customer", v: num(t.v) })),
    inactiveDue: num(inactiveDue.v),
    inactiveList: inactiveList.map((x) => ({ name: x.name || "Unknown customer", type: x.type || "", d: x.d, sites: num(x.sites), due: num(x.due) })),
    newList: newList.map((x) => ({ name: x.name || "Unknown customer", type: x.type || "", d: x.d, sites: num(x.sites) })),
  };
}

// ---------------------------------------------------------------- PROBLEM BOARD
// Every problem across the company in one list, each answering: what is wrong,
// for which customer, who owns it, since when, how big, and the next step.
// A source is written once (FROM ... WHERE plus column expressions); the list,
// the totals and the per-person figures are all built from it.
//   owner : the responsible person, or NULL when the data has no one; the page
//           then shows the source's team marked "no owner".
//   amount: rupees where money is involved, else NULL.
//   red   : SQL condition for "act now" (same rules as before).
//   stake : the amount counts toward "₹ at stake" (kept to sources that do not
//           overlap, so the same money is never added twice).
const PROBLEM_SOURCES = [
  {
    module: "Services", tag: "SVC", team: "Operations Team", next: "Rebook the service",
    from: `FROM jobs j LEFT JOIN sites s ON j.company_id = s.id LEFT JOIN companies co ON s.company_id = co.id
           LEFT JOIN users u ON u.id = j.supervisor_id
          WHERE ${LIVE_JOB} AND j.status NOT IN ('COMPLETED','CANCELED') AND j.start_date < CURDATE()`,
    what: "CONCAT('Service not done · ', COALESCE(j.sub_service, j.service_type, 'visit'))",
    customer: "CONCAT(COALESCE(co.name,''), IF(s.name IS NULL, '', CONCAT(' · ', s.name)))",
    owner: "u.name", since: "j.start_date", days: "DATEDIFF(CURDATE(), j.start_date)",
    red: "DATEDIFF(CURDATE(), j.start_date) >= 3",
  },
  {
    module: "Visits", tag: "VIS", team: "Operations Team", next: "Reschedule the visit",
    from: `FROM job_visits v JOIN jobs j ON j.id = v.job_id
           LEFT JOIN sites s ON j.company_id = s.id LEFT JOIN companies co ON s.company_id = co.id
          WHERE ${LIVE_JOB} AND ${OPEN_VISIT} AND DATE(v.scheduled_date) < CURDATE()`,
    what: "CONCAT('Visit ', v.visit_number, ' not completed · ', COALESCE(j.sub_service, j.service_type, 'service'))",
    customer: "CONCAT(COALESCE(co.name,''), IF(s.name IS NULL, '', CONCAT(' · ', s.name)))",
    owner: `(SELECT GROUP_CONCAT(u.name ORDER BY u.name SEPARATOR ', ')
               FROM visit_technicians vt JOIN users u ON u.id = vt.technician_id WHERE vt.visit_id = v.id)`,
    since: "v.scheduled_date", days: "DATEDIFF(CURDATE(), v.scheduled_date)",
    red: "DATEDIFF(CURDATE(), v.scheduled_date) >= 3",
  },
  {
    // A technician with visits today who has not logged in and has no shift running.
    module: "Technicians", tag: "TEC", team: "Operations Team", next: "Call the technician",
    from: `FROM users u LEFT JOIN roles r ON r.id = u.role_id
           JOIN (SELECT vt.technician_id, COUNT(*) n FROM visit_technicians vt
                   JOIN job_visits v ON v.id = vt.visit_id JOIN jobs j ON j.id = v.job_id
                  WHERE ${LIVE_JOB} AND v.status <> 'CANCELED' AND DATE(v.scheduled_date) = CURDATE()
                  GROUP BY vt.technician_id) tv ON tv.technician_id = u.id
          WHERE u.is_active = 1
            AND NOT EXISTS (SELECT 1 FROM user_daily_activity a WHERE a.user_id = u.id AND a.activity_date = CURDATE())
            AND NOT EXISTS (SELECT 1 FROM technician_shifts sh WHERE sh.technician_id = u.id AND sh.status = 'ACTIVE')`,
    what: "CONCAT('Not working today · ', tv.n, ' visit', IF(tv.n = 1, '', 's'), ' booked')",
    customer: null, owner: "u.name", since: "CURDATE()", days: "0", red: "1",
  },
  {
    module: "Payments", tag: "PAY", team: "Collection Team", next: "Call the customer", stake: true,
    from: `FROM invoices i LEFT JOIN companies c ON c.id = i.customer_id
          WHERE ${OPEN_AR} AND i.due_date < CURDATE()`,
    what: "CONCAT('Invoice ', i.invoice_number, ' unpaid')",
    customer: "c.name", owner: null, since: "i.due_date", days: "DATEDIFF(CURDATE(), i.due_date)",
    amount: "i.pending_amount", red: "DATEDIFF(CURDATE(), i.due_date) > 90",
  },
  {
    module: "No contact", tag: "CON", team: "Collection Team", next: "Add a payment contact",
    from: `FROM (SELECT i.customer_id, SUM(i.pending_amount) v, MIN(i.due_date) since
                   FROM invoices i WHERE ${OPEN_AR} GROUP BY i.customer_id) cu
           LEFT JOIN companies c ON c.id = cu.customer_id
          WHERE NOT EXISTS (SELECT 1 FROM customer_payment_contacts cc WHERE cc.customer_id = cu.customer_id AND cc.is_active = 1)`,
    what: "'No contact to call'", customer: "c.name", owner: null,
    since: "cu.since", days: "DATEDIFF(CURDATE(), cu.since)", amount: "cu.v",
    red: "DATEDIFF(CURDATE(), cu.since) > 90",
  },
  {
    module: "TDS", tag: "TDS", team: "Accounts Team", next: "Get the TDS details",
    from: `FROM (SELECT i.customer_id, COUNT(*) n, SUM(t.pending_tds) v, MIN(i.invoice_date) since
                   FROM invoice_tds t JOIN invoices i ON i.id = t.invoice_id
                  WHERE t.status = 'PENDING' GROUP BY i.customer_id) td
           LEFT JOIN companies c ON c.id = td.customer_id WHERE 1 = 1`,
    what: "CONCAT('TDS pending · ', td.n, ' invoice', IF(td.n = 1, '', 's'))",
    customer: "c.name", owner: null, since: "td.since", days: "DATEDIFF(CURDATE(), td.since)",
    amount: "td.v", red: "DATEDIFF(CURDATE(), td.since) > 90",
  },
  {
    module: "Follow-ups", tag: "FUP", team: "Sales Team", next: "Follow up the lead",
    from: `FROM work_tasks t LEFT JOIN crm_leads l ON l.id = t.source_id LEFT JOIN users u ON u.id = t.assigned_to
          WHERE t.task_type = 'LEAD_FOLLOW_UP' AND t.status IN ('OPEN','IN_PROGRESS') AND t.due_date < CURDATE()`,
    what: "'Lead follow-up not done'", customer: "COALESCE(l.customer_name, t.title)",
    owner: "u.name", since: "t.due_date", days: "DATEDIFF(CURDATE(), t.due_date)",
    red: "DATEDIFF(CURDATE(), t.due_date) >= 3",
  },
  {
    module: "Follow-ups", tag: "MTG", team: "Sales Team", next: "Update or rebook the follow-up",
    from: `FROM crm_lead_meetings m LEFT JOIN crm_leads l ON l.id = m.lead_id LEFT JOIN users u ON u.id = m.sales_employee_id
          WHERE m.scheduled_at < NOW() - INTERVAL 1 DAY AND m.check_in_at IS NULL AND m.status NOT IN ('CANCELLED','COMPLETED')`,
    what: "'Sales follow-up missed'", customer: "l.customer_name",
    owner: "u.name", since: "DATE(m.scheduled_at)", days: "DATEDIFF(CURDATE(), m.scheduled_at)",
    red: "DATEDIFF(CURDATE(), m.scheduled_at) >= 3",
  },
  {
    module: "Not billed", tag: "UNB", team: "Accounts Team", next: "Issue the invoice",
    from: `FROM billing_contracts bc JOIN companies c ON c.is_active = 1 AND c.id = bc.company_id
          WHERE bc.status = 'ACTIVE' AND bc.next_period_start <= CURDATE()`,
    what: "CONCAT('Contract not billed · ', bc.contract_code)", customer: "c.name",
    owner: null, since: "bc.next_period_start", days: "DATEDIFF(CURDATE(), bc.next_period_start)",
    red: "DATEDIFF(CURDATE(), bc.next_period_start) > 15",
  },
  {
    module: "Drafts", tag: "BIL", team: "Accounts Team", next: "Issue the draft", stake: true,
    from: `FROM billing_invoices b LEFT JOIN companies c ON c.id = b.company_id LEFT JOIN users u ON u.id = b.created_by
          WHERE b.status = 'DRAFT' AND b.created_at < NOW() - INTERVAL 3 DAY`,
    what: "'Draft invoice not issued'", customer: "c.name",
    owner: "u.name", since: "DATE(b.created_at)", days: "DATEDIFF(CURDATE(), b.created_at)",
    amount: "b.total", red: "DATEDIFF(CURDATE(), b.created_at) > 7",
  },
  {
    module: "Missing in Accounts", tag: "MIA", team: "Accounts Team", next: "Add it to Accounts", stake: true,
    from: `FROM billing_invoices b LEFT JOIN companies c ON c.id = b.company_id LEFT JOIN users u ON u.id = b.issued_by
          WHERE ${liveCustomer("b.company_id")} AND ${liveSite("b.site_id")} AND (b.status = 'ISSUED'
            AND NOT EXISTS (SELECT 1 FROM invoices i WHERE ${liveCustomer("i.customer_id")} AND ${liveSite("i.site_id")} AND (i.id = b.receivable_invoice_id OR i.invoice_number = b.invoice_number)))`,
    what: "CONCAT('Not in Accounts · ', b.invoice_number)", customer: "c.name",
    owner: "u.name", since: "b.invoice_date", days: "DATEDIFF(CURDATE(), b.invoice_date)",
    amount: "b.total", red: "1",
  },
  {
    module: "Service sheets", tag: "SOS", team: "Operations Team", next: "Submit the service sheet",
    from: `FROM billing_sos so LEFT JOIN companies c ON c.id = so.company_id LEFT JOIN users u ON u.id = so.created_by
          WHERE so.status = 'DRAFT' AND so.month <= LAST_DAY(CURDATE())`,
    what: "CONCAT('Service sheet not submitted · ', DATE_FORMAT(so.month, '%b %Y'))", customer: "c.name",
    owner: "u.name", since: "so.month", days: "DATEDIFF(CURDATE(), so.month)",
    red: "DATEDIFF(CURDATE(), so.month) >= 30",
  },
  {
    module: "Paused contracts", tag: "PAU", team: "Accounts Team", next: "Resume or end the contract",
    from: `FROM billing_contracts bc JOIN companies c ON c.is_active = 1 AND c.id = bc.company_id WHERE bc.status = 'PAUSED'`,
    what: "CONCAT('Contract paused · ', COALESCE(NULLIF(bc.status_reason, ''), bc.contract_code))", customer: "c.name",
    owner: null, since: "DATE(bc.updated_at)", days: "DATEDIFF(CURDATE(), bc.updated_at)", red: "0",
  },
  {
    module: "Contracts ending", tag: "END", team: "Accounts Team", next: "Renew the contract",
    from: `FROM billing_contracts bc JOIN companies c ON c.is_active = 1 AND c.id = bc.company_id
          WHERE bc.status = 'ACTIVE' AND bc.end_date BETWEEN CURDATE() AND CURDATE() + INTERVAL 30 DAY`,
    what: "CONCAT('Contract ends ', DATE_FORMAT(bc.end_date, '%d %b'), ' · ', bc.contract_code)", customer: "c.name",
    owner: null, since: "bc.end_date", days: "0", red: "0",
  },
  {
    module: "Contracts expired", tag: "EXP", team: "Accounts Team", next: "Renew or close the contract",
    from: `FROM billing_contracts bc JOIN companies c ON c.is_active = 1 AND c.id = bc.company_id
          WHERE bc.status = 'ACTIVE' AND bc.end_date < CURDATE()`,
    what: "CONCAT('Contract expired, still active · ', bc.contract_code)", customer: "c.name",
    owner: null, since: "bc.end_date", days: "DATEDIFF(CURDATE(), bc.end_date)", red: "1",
  },
  {
    module: "POs", tag: "PO", team: "Accounts Team", next: "Renew or close the PO",
    from: `FROM customer_pos p LEFT JOIN companies c ON c.id = p.company_id WHERE p.status = 'ACTIVE' AND p.expiry_date < CURDATE()`,
    what: "CONCAT('PO ', p.po_number, ' expired, still active')", customer: "c.name",
    owner: null, since: "p.expiry_date", days: "DATEDIFF(CURDATE(), p.expiry_date)", red: "1",
  },
  {
    module: "POs expiring", tag: "POE", team: "Accounts Team", next: "Get a new PO",
    from: `FROM customer_pos p LEFT JOIN companies c ON c.id = p.company_id
          WHERE p.status = 'ACTIVE' AND p.expiry_date BETWEEN CURDATE() AND CURDATE() + INTERVAL 15 DAY`,
    what: "CONCAT('PO ', p.po_number, ' expires ', DATE_FORMAT(p.expiry_date, '%d %b'))", customer: "c.name",
    owner: null, since: "p.expiry_date", days: "0", red: "0",
  },
  {
    module: "Complaints", tag: "CMP", team: "Quality Team", next: "Close the complaint",
    from: `FROM job_tickets t LEFT JOIN users u ON u.id = t.created_by_user_id
          WHERE t.status IN ('OPEN','IN_PROGRESS') AND t.created_at < NOW() - INTERVAL 48 HOUR`,
    what: "CONCAT('Complaint past 48 h SLA · ', t.subject)", customer: null,
    owner: "u.name", since: "DATE(t.created_at)", days: "DATEDIFF(NOW(), t.created_at)", red: "1",
  },
  {
    module: "Feedback issues", tag: "FBI", team: "Quality Team", next: "Act on the feedback",
    from: `FROM feedback_tickets f LEFT JOIN companies c ON c.id = f.company_id LEFT JOIN users u ON u.id = f.action_owner_user_id
          WHERE f.status = 'ACTION_PENDING' AND COALESCE(f.action_due_at, f.created_at + INTERVAL 48 HOUR) < NOW()`,
    what: "CONCAT('Feedback issue not actioned', IF(COALESCE(f.issue_summary, '') = '', '', CONCAT(' · ', f.issue_summary)))",
    customer: "c.name", owner: "u.name",
    since: "DATE(COALESCE(f.action_due_at, f.created_at + INTERVAL 48 HOUR))",
    days: "DATEDIFF(NOW(), COALESCE(f.action_due_at, f.created_at + INTERVAL 48 HOUR))", red: "1",
  },
  {
    module: "Feedback calls", tag: "FBC", team: "Feedback team", next: "Make the call",
    from: `FROM feedback_requests fr LEFT JOIN companies c ON c.id = fr.company_id LEFT JOIN users u ON u.id = fr.collector_user_id
          WHERE fr.status IN ('TO_CALL','NOT_ANSWERED') AND fr.next_call_at < NOW() - INTERVAL 1 DAY`,
    what: "'Feedback call not made'", customer: "c.name",
    owner: "u.name", since: "DATE(fr.next_call_at)", days: "DATEDIFF(NOW(), fr.next_call_at)",
    red: "DATEDIFF(NOW(), fr.next_call_at) > 7",
  },
  {
    module: "Brigade", tag: "BRG", team: "Brigade team", next: "Get the PO", stake: true,
    from: `FROM brigade_booking_details bd LEFT JOIN sites s ON s.id = bd.site_id
          WHERE (bd.client_po_number IS NULL OR TRIM(bd.client_po_number) = '') AND bd.created_at < NOW() - INTERVAL 7 DAY`,
    what: "CONCAT('Job without PO · flat ', COALESCE(bd.flat_number, ''))", customer: "s.name",
    owner: null, since: "DATE(bd.created_at)", days: "DATEDIFF(NOW(), bd.created_at)",
    amount: "bd.total_price", red: "DATEDIFF(NOW(), bd.created_at) > 30",
  },
  {
    module: "Audits", tag: "AUD", team: "Quality Team", next: "Close the audit issue",
    from: `FROM audit_findings f JOIN audits a ON a.id = f.audit_id LEFT JOIN companies c ON c.id = a.company_id
           LEFT JOIN users u ON u.id = a.auditor_user_id
          WHERE f.status = 'OPEN' AND f.action_due_date < CURDATE()`,
    what: "CONCAT('Audit issue not closed · ', f.title)", customer: "c.name",
    owner: "u.name", since: "f.action_due_date", days: "DATEDIFF(CURDATE(), f.action_due_date)",
    red: "DATEDIFF(CURDATE(), f.action_due_date) >= 7",
  },
  {
    module: "Service requests", tag: "REQ", team: "Operations Team", next: "Reply to the client",
    from: `FROM client_service_requests sr LEFT JOIN companies c ON c.id = sr.company_id
          WHERE sr.status = 'NEW' AND sr.created_at < NOW() - INTERVAL 24 HOUR`,
    what: "CONCAT('Client request not answered', IF(COALESCE(sr.service_type, '') = '', '', CONCAT(' · ', sr.service_type)))",
    customer: "c.name", owner: null, since: "DATE(sr.created_at)", days: "DATEDIFF(NOW(), sr.created_at)",
    red: "DATEDIFF(NOW(), sr.created_at) >= 3",
  },
];

const problemSelect = (s) => `SELECT ${s.what} what, ${s.customer || "NULL"} customer, ${s.owner || "NULL"} owner,
    DATE_FORMAT(${s.since}, '%Y-%m-%d') since, GREATEST(0, ${s.days}) days, ${s.amount || "NULL"} amount,
    (${s.red}) red ${s.from}`;
const PROBLEM_ROWS = 25; // most urgent rows sent per type
const problemRow = (src, x) => ({
  module: src.module, tag: src.tag, next: src.next,
  what: x.what || src.module, customer: x.customer || "—",
  owner: x.owner || src.team, noOwner: !x.owner,
  since: x.since || null, days: num(x.days),
  amount: x.amount == null ? null : num(x.amount),
  severity: num(x.red) ? "RED" : "AMBER",
});

async function missed() {
  const results = await Promise.all(PROBLEM_SOURCES.map(async (src) => {
    try {
      const inner = problemSelect(src);
      const [rows, byOwner] = await Promise.all([
        many(`SELECT * FROM (${inner}) x ORDER BY x.red DESC, x.days DESC LIMIT ${PROBLEM_ROWS}`),
        many(`SELECT x.owner, COUNT(*) n, COALESCE(SUM(x.red), 0) r, COALESCE(SUM(x.amount), 0) v, MAX(x.days) d
                FROM (${inner}) x GROUP BY x.owner`),
      ]);
      const ownerRows = byOwner.map((o) => ({ owner: o.owner, n: num(o.n), r: num(o.r), v: num(o.v), d: num(o.d) }));
      return {
        src,
        n: ownerRows.reduce((s, o) => s + o.n, 0),
        red: ownerRows.reduce((s, o) => s + o.r, 0),
        v: ownerRows.reduce((s, o) => s + o.v, 0),
        noOwner: ownerRows.filter((o) => !o.owner).reduce((s, o) => s + o.n, 0),
        owners: ownerRows,
        rows: rows.map((x) => problemRow(src, x)),
      };
    } catch (err) {
      // One table being unavailable must not hide every other problem.
      console.error(`Company dashboard problems[${src.module}] error:`, err.message);
      return { src, n: 0, red: 0, v: 0, noOwner: 0, owners: [], rows: [], error: true };
    }
  }));

  const urgency = (a, b) => (a.severity === b.severity ? b.days - a.days : a.severity === "RED" ? -1 : 1);
  // Combined list: at most 8 per type, so one long backlog (years-old unpaid
  // invoices) cannot push every other kind of problem off the board.
  const rows = results.flatMap((x) => x.rows.slice(0, 8)).sort(urgency).slice(0, 60);

  // Per person, across every type. Rows without an owner are counted under
  // "no owner", not under a person.
  const people = new Map();
  for (const x of results) {
    for (const o of x.owners) {
      if (!o.owner) continue;
      const p = people.get(o.owner) || { name: o.owner, n: 0, red: 0, v: 0, oldest: 0, modules: {} };
      p.n += o.n; p.red += o.r; p.v += o.v; p.oldest = Math.max(p.oldest, o.d);
      p.modules[x.src.module] = (p.modules[x.src.module] || 0) + o.n;
      people.set(o.owner, p);
    }
  }
  const owners = [...people.values()]
    .map((p) => ({ ...p, modules: Object.entries(p.modules).map(([module, n]) => ({ module, n })).sort((a, b) => b.n - a.n) }))
    .sort((a, b) => b.red - a.red || b.n - a.n)
    .slice(0, 40);
  // The most urgent rows for each of those people (from the rows already
  // fetched), so clicking a person shows their problems.
  const rowsByOwner = {};
  for (const p of owners) {
    rowsByOwner[p.name] = results.flatMap((x) => x.rows.filter((r) => !r.noOwner && r.owner === p.name)).sort(urgency).slice(0, 12);
  }

  return {
    total: results.reduce((s, x) => s + x.n, 0),
    red: results.reduce((s, x) => s + x.red, 0),
    noOwner: results.reduce((s, x) => s + x.noOwner, 0),
    atStake: results.filter((x) => x.src.stake).reduce((s, x) => s + x.v, 0),
    people: people.size,
    byModule: results.map((x) => ({
      module: x.src.module, tag: x.src.tag, team: x.src.team, next: x.src.next,
      n: x.n, red: x.red, v: x.v, noOwner: x.noOwner, error: !!x.error,
      rows: [...x.rows].sort(urgency),
    })),
    owners,
    rowsByOwner,
    rows,
  };
}

// ---------------------------------------------------------------- OPERATIONS (tab detail)
// The Operations tab's full picture for the period. Read-only, like the rest of this file.
//   services  - visits (job_visits) dated in the period: assigned / not assigned, not started,
//               in progress, awaiting approval, done on time / late, missed.
//   notAssigned - why open visits have no technician (worked out from the job: approval, date),
//               plus client requests still to book or rejected (with the staff note).
//   plan      - the Service Tracker for the month of the To date: planned, done, still short.
//   rescheduled / reassigned - job_history in the period (reason from the history metadata).
//   revisits  - revisits asked from a complaint (client_service_requests.complaint_id).
//   issues    - complaints (job_tickets) raised in the period, with the service they are about.
//   newCustomers / lost - billing contracts started / ended or paused in the period (same rule
//               as Reports > Service Coordinator) and customer records created.
//   sos       - monthly service sheets for the months in the period: submitted, draft, not
//               started, and their value (rate from the sheet line, else the contract line).
const OPS_ROWS = 300;
const custName = "COALESCE(NULLIF(c.display_name, ''), c.name)";
const parseMeta = (v) => { if (!v) return {}; if (typeof v === "object") return v; try { return JSON.parse(v); } catch { return {}; } };

async function opsDetail(r) {
  const { todayIst } = require("../services/billing/common");
  const { trackerForMonth } = require("../services/billing/tracker.service");
  const today = todayIst();
  const monthFrom = `${r.from.slice(0, 7)}-01`;
  const monthTo = `${r.to.slice(0, 7)}-01`;
  // Every month the period touches ("2026-11-01", "2026-12-01"); at most 13 for a one-year range.
  const months = [];
  for (let d = new Date(`${monthFrom}T00:00:00`); ymd(d) <= monthTo; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(ymd(d));

  const [visits, history, requests, tickets, starts, stops, newCos, sosRows, expected, plan] = await Promise.all([
    many(`SELECT v.id, v.status, v.visit_number, DATE_FORMAT(v.scheduled_date, '%Y-%m-%d') d,
                 DATE_FORMAT(v.completed_at, '%Y-%m-%d') done_on,
                 (v.status = 'COMPLETED' AND DATE(v.completed_at) <= DATE(v.scheduled_date)) on_time,
                 j.code, j.sub_service, j.service_type, j.approval_status,
                 s.name site, ${custName} customer, su.name supervisor,
                 GROUP_CONCAT(DISTINCT tu.name ORDER BY tu.name SEPARATOR ', ') techs
            FROM job_visits v
            JOIN jobs j ON j.id = v.job_id
            LEFT JOIN sites s ON s.id = j.company_id
            LEFT JOIN companies c ON c.id = s.company_id
            LEFT JOIN users su ON su.id = j.supervisor_id
            LEFT JOIN visit_technicians vt ON vt.visit_id = v.id
            LEFT JOIN users tu ON tu.id = vt.technician_id
           WHERE ${LIVE_JOB} AND j.status <> 'CANCELED' AND v.status <> 'CANCELED' AND ${NOT_BRIGADE_JOB}
             AND DATE(v.scheduled_date) BETWEEN ? AND ?
           GROUP BY v.id
           ORDER BY v.scheduled_date`, [r.from, r.to]),
    many(`SELECT h.action, h.metadata, DATE_FORMAT(h.created_at, '%Y-%m-%d') d, u.name by_name,
                 j.code, j.sub_service, s.name site, ${custName} customer
            FROM job_history h
            JOIN jobs j ON j.id = h.job_id
            LEFT JOIN users u ON u.id = h.created_by_user_id
            LEFT JOIN sites s ON s.id = j.company_id
            LEFT JOIN companies c ON c.id = s.company_id
           WHERE h.action IN ('RESCHEDULED', 'REASSIGNED') AND ${NOT_BRIGADE_JOB} AND DATE(h.created_at) BETWEEN ? AND ?
           ORDER BY h.created_at DESC`, [r.from, r.to]),
    many(`SELECT q.status, q.complaint_id, q.service_type, q.sub_services, q.staff_note, q.notes,
                 DATE_FORMAT(q.created_at, '%Y-%m-%d') d, DATE_FORMAT(q.preferred_date, '%Y-%m-%d') pref,
                 s.name site, ${custName} customer
            FROM client_service_requests q
            LEFT JOIN sites s ON s.id = q.site_id
            LEFT JOIN companies c ON c.id = q.company_id
           WHERE ${liveCustomer("q.company_id")} AND ${liveSite("q.site_id")} AND (DATE(q.created_at) BETWEEN ? AND ?)
           ORDER BY q.created_at DESC`, [r.from, r.to]).catch(() => []),
    many(`SELECT t.subject, t.status, t.priority, t.category, DATE_FORMAT(t.created_at, '%Y-%m-%d') d,
                 DATEDIFF(CURDATE(), t.created_at) age, s.name site, ${custName} customer,
                 (SELECT GROUP_CONCAT(DISTINCT j.sub_service SEPARATOR ', ') FROM job_ticket_links l JOIN jobs j ON j.id = l.job_id WHERE l.ticket_id = t.id) service
            FROM job_tickets t
            LEFT JOIN sites s ON s.id = t.site_id
            LEFT JOIN companies c ON c.id = s.company_id
           WHERE ${liveSite("t.site_id")} AND (DATE(t.created_at) BETWEEN ? AND ?)
           ORDER BY t.created_at DESC`, [r.from, r.to]),
    many(`SELECT ${custName} customer, bc.contract_code, bc.billing_type, bc.frequency_months, bc.status,
                 DATE_FORMAT(bc.start_date, '%Y-%m-%d') start_date
            FROM billing_contracts bc JOIN companies c ON c.is_active = 1 AND c.id = bc.company_id
           WHERE ${liveCustomer("bc.company_id")} AND (bc.start_date BETWEEN ? AND ?)
           ORDER BY bc.start_date`, [r.from, r.to]),
    many(`SELECT ${custName} customer, bc.contract_code, bc.billing_type, bc.status, bc.status_reason,
                 DATE_FORMAT(COALESCE(bc.end_date, bc.updated_at), '%Y-%m-%d') stopped_on
            FROM billing_contracts bc JOIN companies c ON c.is_active = 1 AND c.id = bc.company_id
           WHERE ${liveCustomer("bc.company_id")} AND ((bc.end_date BETWEEN ? AND ?)
              OR (bc.status IN ('ENDED','PAUSED') AND bc.end_date IS NULL AND DATE(bc.updated_at) BETWEEN ? AND ?))
           ORDER BY stopped_on`, [r.from, r.to, r.from, r.to]),
    one(`SELECT COUNT(*) n FROM companies WHERE is_active = 1 AND DATE(created_at) BETWEEN ? AND ?`, [r.from, r.to]),
    many(`SELECT so.id, so.status, DATE_FORMAT(so.month, '%Y-%m') m, ${custName} customer,
                 DATE_FORMAT(so.submitted_at, '%Y-%m-%d') submitted_on,
                 COALESCE(SUM(CASE WHEN l.kind = 'AREA' THEN COALESCE(l.area, 0)
                                   WHEN bc.shortfall_billing = 'FULL' THEN COALESCE(l.assigned, 0)
                                   ELSE COALESCE(l.completed, 0) END * COALESCE(l.rate, cl.rate, 0)), 0) value
            FROM billing_sos so
            LEFT JOIN companies c ON c.id = so.company_id
            LEFT JOIN billing_sos_lines l ON l.sos_id = so.id
            LEFT JOIN billing_contract_lines cl ON cl.id = l.contract_line_id
            LEFT JOIN billing_contracts bc ON bc.id = l.contract_id
           WHERE ${liveCustomer("so.company_id")} AND (so.month BETWEEN ? AND ?)
           GROUP BY so.id ORDER BY so.month, customer`, [monthFrom, monthTo]),
    // Customers with a contract running in each month of the period: each needs a service sheet.
    many(`SELECT DISTINCT DATE_FORMAT(m.month, '%Y-%m') m, bc.company_id, ${custName} customer
            FROM (${months.map(() => "SELECT ? AS month").join(" UNION ALL ")}) m
            JOIN billing_contracts bc ON bc.start_date <= LAST_DAY(m.month)
                 AND (bc.end_date IS NULL OR bc.end_date >= m.month) AND bc.status <> 'ENDED'
            JOIN companies c ON c.is_active = 1 AND c.id = bc.company_id
           ORDER BY m, customer`, months),
    trackerForMonth(pool, r.to.slice(0, 7)).catch(() => null),
  ]);

  // ---- services (visits)
  const isDone = (v) => v.status === "COMPLETED";
  const late = (v) => v.d < today;
  const svc = { total: visits.length, assigned: 0, notAssigned: 0, notStarted: 0, notStartedLate: 0, notStartedUpcoming: 0,
    inProgress: 0, awaitingApproval: 0, completed: 0, onTime: 0, late: 0, missed: 0 };
  // Where each service stands, one bucket each (they add up to the total) - for the status bar.
  const flow = { onTime: 0, late: 0, inProgress: 0, awaitingApproval: 0, missed: 0, notAssigned: 0, upcoming: 0 };
  const reasonCount = new Map();
  const notAssignedRows = [];
  const notStartedRows = [];
  const missedRows = [];
  const byService = new Map();
  for (const v of visits) {
    const hasTech = Boolean(v.techs);
    const missed = v.status === "MISSED" || (v.status === "SCHEDULED" && late(v));
    const key = v.sub_service || v.service_type || "Other";
    if (isDone(v)) flow[num(v.on_time) ? "onTime" : "late"]++;
    else if (v.status === "IN_PROGRESS") flow.inProgress++;
    else if (v.status === "AWAITING_APPROVAL") flow.awaitingApproval++;
    else if (missed) flow.missed++;
    else if (!hasTech) flow.notAssigned++;
    else flow.upcoming++;
    const bs = byService.get(key) || { label: key, total: 0, done: 0 };
    bs.total++; if (isDone(v)) bs.done++;
    byService.set(key, bs);
    if (isDone(v)) { svc.completed++; if (num(v.on_time)) svc.onTime++; else svc.late++; }
    if (v.status === "IN_PROGRESS") svc.inProgress++;
    if (v.status === "AWAITING_APPROVAL") svc.awaitingApproval++;
    if (missed) { svc.missed++; missedRows.push(v); }
    if (!hasTech && !isDone(v)) {
      svc.notAssigned++;
      const reason = v.approval_status === "PENDING" ? "Job waiting for approval"
        : v.approval_status === "REJECTED" ? "Job rejected"
          : late(v) ? "Date passed, no technician sent"
            : "Technician not picked yet";
      reasonCount.set(reason, (reasonCount.get(reason) || 0) + 1);
      notAssignedRows.push({ ...v, reason });
      continue;
    }
    svc.assigned++;
    // Not started = assigned and the date has not come yet (today included). Once the date has
    // passed without a start it is Missed, not Not started.
    if (v.status === "SCHEDULED" && !late(v)) {
      svc.notStarted++;
      svc.notStartedUpcoming++;
      notStartedRows.push(v);
    }
  }
  // Client requests in the period still waiting to be booked, or rejected (the staff note says why).
  const reqWaiting = requests.filter((q) => q.status === "NEW");
  const reqRejected = requests.filter((q) => q.status === "REJECTED");
  if (reqWaiting.length) reasonCount.set("Client request not booked yet", reqWaiting.length);
  if (reqRejected.length) reasonCount.set("Client request rejected", reqRejected.length);
  const subList = (x) => { try { const a = typeof x === "string" ? JSON.parse(x) : x; return Array.isArray(a) ? a.join(", ") : ""; } catch { return ""; } };
  const requestRows = [...reqWaiting, ...reqRejected].map((q) => ({
    customer: q.customer, site: q.site, service: subList(q.sub_services) || q.service_type, d: q.pref || q.d,
    reason: q.status === "NEW" ? "Client request not booked yet" : `Client request rejected${q.staff_note ? `: ${q.staff_note}` : ""}`,
  }));

  // ---- reschedules / reassignments
  const changes = history.map((h) => ({ ...h, meta: parseMeta(h.metadata) }));
  const resched = changes.filter((h) => h.action === "RESCHEDULED");
  const reasons = new Map();
  for (const h of resched) { const k = String(h.meta.reason || "").trim() || "No reason given"; reasons.set(k, (reasons.get(k) || 0) + 1); }
  const ymdOf = (d) => (d ? String(d instanceof Date ? ymd(d) : d).slice(0, 10) : null);

  // ---- revisits (asked from a complaint)
  const revisits = requests.filter((q) => q.complaint_id);

  // ---- complaints about services
  const openTicket = (t) => !["RESOLVED", "CLOSED"].includes(t.status);

  // ---- service sheets (SOS)
  const sosKey = (m, cust) => `${m}|${cust}`;
  const haveSos = new Set(sosRows.map((s) => sosKey(s.m, s.customer)));
  const sosMissing = expected.filter((e) => !haveSos.has(sosKey(e.m, e.customer)));
  const submitted = sosRows.filter((s) => s.status === "SUBMITTED");
  const drafts = sosRows.filter((s) => s.status === "DRAFT");
  const sum = (list) => list.reduce((t, s) => t + num(s.value), 0);

  const tr = plan?.summary || null;
  const shortRows = (plan?.rows || []).filter((x) => x.status === "SHORT");

  const cap = (list) => list.slice(0, OPS_ROWS);
  const visitRow = (v) => ({ code: v.code, customer: v.customer, site: v.site, service: v.sub_service || v.service_type, d: v.d,
    status: v.status, techs: v.techs, supervisor: v.supervisor, visit: v.visit_number, reason: v.reason });

  return {
    today,
    services: svc,
    flow,
    byService: [...byService.values()].sort((a, b) => b.total - a.total).slice(0, 8),
    notAssigned: {
      reasons: [...reasonCount.entries()].map(([label, v]) => ({ label, v })).sort((a, b) => b.v - a.v),
      rows: cap([...notAssignedRows.map(visitRow), ...requestRows]),
    },
    notStartedRows: cap(notStartedRows.map(visitRow)),
    missedRows: cap(missedRows.map(visitRow)),
    plan: tr && {
      month: plan.month, planned: num(tr.planned), done: num(tr.done), pct: num(tr.done_percent),
      shortServices: num(tr.short_services), shortCustomers: num(tr.short_customers), scheduledNotDue: num(tr.scheduled_not_due),
      rows: cap(shortRows.map((x) => ({ customer: x.customer, site: x.site, service: x.sub_service, planned: x.planned, done: x.done,
        pending: x.pending, next: x.next_visit ? ymdOf(x.next_visit) : null }))),
    },
    rescheduled: {
      n: resched.length,
      reasons: [...reasons.entries()].map(([label, v]) => ({ label, v })).sort((a, b) => b.v - a.v).slice(0, 6),
      rows: cap(resched.map((h) => ({ d: h.d, customer: h.customer, site: h.site, service: h.sub_service, code: h.code,
        from: ymdOf(h.meta.old_date), to: ymdOf(h.meta.new_date), reason: h.meta.reason || "", by: h.by_name }))),
    },
    reassigned: changes.filter((h) => h.action === "REASSIGNED").length,
    revisits: {
      n: revisits.length,
      booked: revisits.filter((q) => q.status === "ASSIGNED").length,
      waiting: revisits.filter((q) => q.status === "NEW").length,
      rejected: revisits.filter((q) => ["REJECTED", "CANCELLED"].includes(q.status)).length,
      rows: cap(revisits.map((q) => ({ d: q.d, customer: q.customer, site: q.site, service: subList(q.sub_services) || q.service_type,
        status: q.status, pref: q.pref, note: q.staff_note || "" }))),
    },
    issues: {
      n: tickets.length,
      open: tickets.filter(openTicket).length,
      resolved: tickets.filter((t) => !openTicket(t)).length,
      urgent: tickets.filter((t) => openTicket(t) && ["HIGH", "URGENT"].includes(t.priority)).length,
      rows: cap(tickets.map((t) => ({ d: t.d, customer: t.customer, site: t.site, service: t.service || "", subject: t.subject,
        status: t.status, priority: t.priority, age: num(t.age) }))),
    },
    newCustomers: {
      records: num(newCos.n),
      contracts: starts.length,
      rows: cap(starts.map((s) => ({ customer: s.customer, code: s.contract_code, type: s.billing_type, every: num(s.frequency_months), d: s.start_date, status: s.status }))),
    },
    lost: {
      n: stops.length,
      ended: stops.filter((s) => s.status === "ENDED").length,
      paused: stops.filter((s) => s.status === "PAUSED").length,
      rows: cap(stops.map((s) => ({ customer: s.customer, code: s.contract_code, type: s.billing_type, d: s.stopped_on, status: s.status, reason: s.status_reason || "" }))),
    },
    sos: {
      months: [...new Set(expected.map((e) => e.m).concat(sosRows.map((s) => s.m)))].sort(),
      needed: expected.length,
      submitted: submitted.length, submittedValue: sum(submitted),
      draft: drafts.length, draftValue: sum(drafts),
      missing: sosMissing.length,
      rows: cap([
        ...sosMissing.map((e) => ({ customer: e.customer, m: e.m, status: "NOT_STARTED", value: null, submitted: null })),
        ...drafts.map((s) => ({ customer: s.customer, m: s.m, status: "DRAFT", value: num(s.value), submitted: null })),
        ...submitted.map((s) => ({ customer: s.customer, m: s.m, status: "SUBMITTED", value: num(s.value), submitted: s.submitted_on })),
      ]),
    },
  };
}

const SECTIONS = { finance, collection, accounts, operations, sales, customer, people, brigade, audits, "brigade-work": brigadeWork, "billing-glance": billingGlance, clients, missed, "ops-detail": opsDetail };
const PERIODS = ["today", "week", "month", "quarter"];

router.get("/:section", auth, adminOnly, async (req, res) => {
  const fn = SECTIONS[req.params.section];
  if (!fn) return res.status(404).json({ error: "Unknown dashboard section" });
  let range;
  let key;
  if (req.query.period === "custom") {
    range = customRange(req.query.from, req.query.to);
    if (!range) return res.status(400).json({ error: "Pick a valid date range: From on or before To, not in the future, up to one year" });
    key = `${req.params.section}:custom:${range.from}:${range.to}`;
  } else {
    const period = PERIODS.includes(req.query.period) ? req.query.period : "month";
    range = periodRange(period);
    key = `${req.params.section}:${period}`;
  }
  // Optional property filter (a company id); only the Brigade tab sends it.
  const property = typeof req.query.property === "string" ? req.query.property.trim().slice(0, 40) : "";
  if (property) key += `:p:${property}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS && req.query.fresh !== "1") {
    return res.json({ ...hit.data, updatedAt: hit.at });
  }
  try {
    const data = { ...(await fn(range, { property })), range };
    const at = Date.now();
    cache.set(key, { at, data });
    // Custom ranges add new keys; drop stale entries so the cache stays small.
    if (cache.size > 200) for (const [k, v] of cache) if (at - v.at >= CACHE_MS) cache.delete(k);
    res.json({ ...data, updatedAt: at });
  } catch (err) {
    console.error(`Company dashboard ${req.params.section} error:`, err);
    res.status(500).json({ error: "Failed to load this dashboard section" });
  }
});

module.exports = router;
