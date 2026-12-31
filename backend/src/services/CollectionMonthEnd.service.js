// Collection Report: month-end snapshots (table collection_month_end).
//
// computeAsOf(date) works out outstanding and overdue as on a date with the same rules as the
// Collection Report (pages/accountant/reports/reportData.js, openAsOf + buckets), so a snapshot and the
// report agree:
//   - invoices not cancelled, dated on or before the date;
//   - paid by then = Record Payment allocations (cash + TDS) of posted payments + Billing payments
//     (cash + TDS, not deleted), each up to its own date; pending = invoice amount - paid (> 0);
//   - days overdue = date - due date; overdue = days > 0; buckets 121+, 91-120, 31-90, 1-30;
//   - business: DEEP when the customer's name contains "Brigade", otherwise PEST;
//   - a customer = records with the same name (case and extra spaces ignored).
//
// ensureMonthEnds() saves every month that has none yet, up to the last completed month: the month that
// just ended as SAVED, older months (before this feature) once as REBUILT. Saved rows are never changed.

const { pool } = require("../../db");

const BUCKETS = [
  { key: "120", name: "Critical", min: 121, max: null },
  { key: "91", name: "High Risk", min: 91, max: 120 },
  { key: "31", name: "Follow-up Needed", min: 31, max: 90 },
  { key: "1", name: "Recently Due", min: 1, max: 30 },
];

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const nameKey = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
const lastDayOf = (y, m) => ymd(new Date(y, m, 0)); // m = 1..12

let missingTableWarned = false;

async function paidRows(db, date, withBilling) {
  const [rows] = await db.query(
    `SELECT i.id, i.invoice_amount, DATE_FORMAT(i.due_date, '%Y-%m-%d') AS due_date,
            COALESCE(co.display_name, co.name) AS customer_name,
            COALESCE((SELECT SUM(pa.allocated_amount + pa.tds_amount)
                        FROM payment_allocations pa
                        JOIN payments p ON p.id = pa.payment_id AND p.status = 'POSTED'
                       WHERE pa.invoice_id = i.id AND p.payment_date <= ?), 0)
            ${withBilling ? `+ COALESCE((SELECT SUM(bp.amount + bp.tds_amount)
                        FROM billing_invoice_payments bp
                        JOIN billing_invoices bi ON bi.id = bp.billing_invoice_id
                       WHERE bi.receivable_invoice_id = i.id AND bp.deleted_at IS NULL AND bp.paid_on <= ?), 0)` : ""}
            AS paid
     FROM invoices i
     JOIN companies co ON co.is_active = 1 AND co.id = i.customer_id
     WHERE i.status <> 'CANCELLED' AND i.invoice_date <= ?`,
    withBilling ? [date, date, date] : [date, date]
  );
  return rows;
}

// { PEST: {...}, DEEP: {...} } as on `date` (YYYY-MM-DD).
async function computeAsOf(date, db = pool) {
  let rows;
  try {
    rows = await paidRows(db, date, true);
  } catch (err) {
    if (err?.code !== "ER_NO_SUCH_TABLE") throw err;
    rows = await paidRows(db, date, false); // no Billing module in this database
  }
  const asOn = new Date(`${date}T00:00:00`);
  const empty = () => ({
    outstanding: 0, overdue: 0, open_invoices: 0, overdue_invoices: 0, customers: new Set(),
    buckets: BUCKETS.map((b) => ({ ...b, amount: 0, invoices: 0, customers: new Set() })),
  });
  const out = { PEST: empty(), DEEP: empty() };

  for (const r of rows) {
    const pending = round2(Number(r.invoice_amount) - Number(r.paid));
    if (pending <= 0.005) continue;
    const t = out[/brigade/i.test(r.customer_name || "") ? "DEEP" : "PEST"];
    const key = nameKey(r.customer_name);
    const days = r.due_date ? Math.round((asOn - new Date(`${r.due_date}T00:00:00`)) / 86400000) : 0;
    t.outstanding += pending;
    t.open_invoices += 1;
    t.customers.add(key);
    if (days > 0) {
      t.overdue += pending;
      t.overdue_invoices += 1;
      const b = t.buckets.find((x) => days >= x.min && (x.max == null || days <= x.max));
      if (b) {
        b.amount += pending;
        b.invoices += 1;
        b.customers.add(key);
      }
    }
  }

  const finish = (t) => ({
    outstanding: round2(t.outstanding),
    overdue: round2(t.overdue),
    open_invoices: t.open_invoices,
    overdue_invoices: t.overdue_invoices,
    customers_with_dues: t.customers.size,
    buckets: t.buckets.map((b) => ({ key: b.key, name: b.name, min: b.min, max: b.max, amount: round2(b.amount), invoices: b.invoices, customers: b.customers.size })),
  });
  return { PEST: finish(out.PEST), DEEP: finish(out.DEEP) };
}

// Saves one month (both businesses) if it has no row yet. Returns true when something was saved.
async function saveMonth(year, month, source) {
  const monthStart = `${year}-${pad(month)}-01`;
  const asOn = lastDayOf(year, month);
  const [[have]] = await pool.query("SELECT COUNT(*) AS n FROM collection_month_end WHERE month = ?", [monthStart]);
  if (have.n >= 2) return false;
  const figures = await computeAsOf(asOn);
  for (const business of ["PEST", "DEEP"]) {
    const f = figures[business];
    // INSERT IGNORE: a row already saved for this month and business is never overwritten.
    await pool.query(
      `INSERT IGNORE INTO collection_month_end
         (month, business, as_on, outstanding, overdue, open_invoices, overdue_invoices, customers_with_dues, buckets, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [monthStart, business, asOn, f.outstanding, f.overdue, f.open_invoices, f.overdue_invoices, f.customers_with_dues, JSON.stringify(f.buckets), source]
    );
  }
  return true;
}

// Every month from the first invoice's month to the last completed month gets a row.
async function ensureMonthEnds(now = new Date()) {
  try {
    const [[first]] = await pool.query("SELECT DATE_FORMAT(MIN(invoice_date), '%Y-%m-01') AS m FROM invoices");
    if (!first?.m) return { saved: 0 };
    const last = new Date(now.getFullYear(), now.getMonth() - 1, 1); // last completed month
    let saved = 0;
    for (let d = new Date(`${first.m}T00:00:00`); d <= last; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      const isLast = d.getFullYear() === last.getFullYear() && d.getMonth() === last.getMonth();
      if (await saveMonth(d.getFullYear(), d.getMonth() + 1, isLast ? "SAVED" : "REBUILT")) saved += 1;
    }
    return { saved };
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") {
      if (!missingTableWarned) {
        console.warn("Month-end snapshots skipped: run backend/src/data/migrations/20261203_create_collection_month_end.sql");
        missingTableWarned = true;
      }
      return { saved: 0, missingTable: true };
    }
    throw err;
  }
}

module.exports = { computeAsOf, saveMonth, ensureMonthEnds, BUCKETS };
