// Accountant Panel > Reports: everything the Collection Report and Set Targets pages compute.
//
// The numbers come from the same invoices and payments the Dashboard uses (useAccountantData,
// already limited to the business chosen in the header), plus /api/reports/* for what those
// lists do not carry: which invoices each payment paid, invoices added and import files, the
// monthly targets and the Collection Executives.
//
// Date-filtered: target, collected, payments, customers paid, invoices added, uploads.
// Outstanding, overdue and the age buckets: as on the To date (live when the range runs to today).

import { getJson, send, nameKey, todayYmd } from "../data";
import { buildXlsx } from "../../taskpro/xlsx";
import { apiFetch } from "../../../api";
import { downloadTablesPdf } from "../../reports/reportUtils";

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
export const fetchCollectionDetails = (from, to) => getJson(`/api/reports/collection?from=${from}&to=${to}`);
export const fetchExecutives = () => getJson("/api/reports/executives");
export const fetchTargets = (fromMonth, toMonth) => getJson(`/api/reports/targets?from=${fromMonth}&to=${toMonth}`);
export const saveTarget = (body) => send("PUT", "/api/reports/targets", body);
export const fetchMonthEnd = (fromMonth, toMonth) => getJson(`/api/reports/month-end?from=${fromMonth}&to=${toMonth}`);

// ---------------------------------------------------------------------------
// Dates ("YYYY-MM-DD" strings throughout)
// ---------------------------------------------------------------------------
const pad = (n) => String(n).padStart(2, "0");
const toYmd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (ymd) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const DAY = 86400000;
// Whole days from a to b (b - a).
export const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / DAY);
export const monthOf = (ymd) => ymd.slice(0, 7);
const monthStart = (month) => `${month}-01`;
export const monthEnd = (month) => {
  const [y, m] = month.split("-").map(Number);
  return toYmd(new Date(y, m, 0));
};
export const addMonths = (month, n) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthLabel = (month, long = false) => {
  const [y, m] = month.split("-").map(Number);
  return long ? `${MONTHS[m - 1]} ${y}` : `${MONTHS[m - 1]} ${String(y).slice(2)}`;
};
// "2026-11-30" -> "30 Nov 2026"
export const longDate = (ymd) => (ymd ? `${ymd.slice(8, 10)} ${MONTHS[Number(ymd.slice(5, 7)) - 1]} ${ymd.slice(0, 4)}` : "");

// Indian financial year (April - March) that a month falls in: "2026-11" -> 2026 (FY 2026-27).
export const fyOf = (month) => {
  const [y, m] = month.split("-").map(Number);
  return m >= 4 ? y : y - 1;
};
export const fyMonths = (fy) => Array.from({ length: 12 }, (_, i) => addMonths(`${fy}-04`, i));
export const fyLabel = (fy) => `FY ${fy}-${String(fy + 1).slice(2)}`;

export const PRESETS = [
  { key: "today", label: "Today" },
  { key: "week", label: "This Week" },
  { key: "month", label: "This Month" },
  { key: "lastMonth", label: "Last Month" },
  { key: "quarter", label: "This Quarter" },
  { key: "fy", label: "This FY" },
];

// { from, to } for a preset, relative to today.
export function presetRange(key, today = todayYmd()) {
  const t = parse(today);
  const month = monthOf(today);
  switch (key) {
    case "today":
      return { from: today, to: today };
    case "week": {
      const back = (t.getDay() + 6) % 7; // Monday starts the week
      return { from: toYmd(new Date(t.getFullYear(), t.getMonth(), t.getDate() - back)), to: today };
    }
    case "lastMonth": {
      const m = addMonths(month, -1);
      return { from: monthStart(m), to: monthEnd(m) };
    }
    case "quarter": {
      const q = Math.floor(t.getMonth() / 3) * 3; // Jan-Mar, Apr-Jun, Jul-Sep, Oct-Dec (the same as FY quarters)
      return { from: toYmd(new Date(t.getFullYear(), q, 1)), to: today };
    }
    case "fy":
      return { from: `${fyOf(month)}-04-01`, to: today };
    case "month":
    default:
      return { from: monthStart(month), to: today };
  }
}

// ---------------------------------------------------------------------------
// Buckets: overdue invoices by days past their due date (counted today).
// ---------------------------------------------------------------------------
export const REPORT_BUCKETS = [
  { key: "120", slug: "critical", name: "Critical", tone: "red", range: "120+ days", color: "#991b1b", soft: "#fef2f2", min: 121, max: Infinity },
  { key: "91", slug: "high-risk", name: "High Risk", tone: "red", range: "91–120 days", color: "#dc2626", soft: "#fef2f2", min: 91, max: 120 },
  { key: "31", slug: "follow-up-needed", name: "Follow-up Needed", tone: "orange", range: "31–90 days", color: "#ea580c", soft: "#fff7ed", min: 31, max: 90 },
  { key: "1", slug: "recently-due", name: "Recently Due", tone: "teal", range: "1–30 days", color: "#0d9488", soft: "#f0fdfa", min: 1, max: 30 },
];
const bucketOfDays = (d) => REPORT_BUCKETS.find((b) => d >= b.min && d <= b.max) || null;

// ---------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------
// A month's target for the chosen executive ("" = all of them added up).
function monthTargetFn(targets, executiveId) {
  const map = new Map();
  for (const t of targets) {
    if (executiveId && String(t.user_id) !== String(executiveId)) continue;
    map.set(t.month, (map.get(t.month) || 0) + (Number(t.amount) || 0));
  }
  return (month) => map.get(month) || 0;
}

// The target for a date range: each month's target, prorated by the days of it the range covers.
function rangeTarget(monthTarget, from, to) {
  let total = 0;
  let prorated = false;
  for (let m = monthOf(from); m <= monthOf(to); m = addMonths(m, 1)) {
    const amount = monthTarget(m);
    if (!amount) continue;
    const start = from > monthStart(m) ? from : monthStart(m);
    const end = to < monthEnd(m) ? to : monthEnd(m);
    const days = daysBetween(start, end) + 1;
    const inMonth = daysBetween(monthStart(m), monthEnd(m)) + 1;
    if (days < inMonth) prorated = true;
    total += (amount * days) / inMonth;
  }
  return { target: Math.round(total), prorated };
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------
const sum = (list, f) => list.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const within = (d, from, to) => d && d >= from && d <= to;

/**
 * @param invoices, payments  from useAccountantData (business already applied)
 * @param details             /api/reports/collection for the same dates
 * @param targets             /api/reports/targets rows (any business; filtered here)
 */
/**
 * Open (unpaid) invoices as on a date, each with `days` = days past its due date on that date.
 *   To today or later -> live: today's pending amounts.
 *   To in the past    -> rebuilt from details.paid_as_of (paid up to To, from the server): pending then =
 *                        invoice amount - paid by then, only invoices dated on or before To.
 * Until a past range's paid_as_of arrives, today's figures are used (the page shows it as loading).
 */
export function openAsOf({ invoices, details, to, today = todayYmd() }) {
  const asOf = to && to < today ? to : today;
  const lateOn = (due) => (due ? daysBetween(due, asOf) : 0);
  const historic = asOf < today && Array.isArray(details?.paid_as_of);
  let open;
  if (historic) {
    const paid = new Map(details.paid_as_of.map((r) => [r.invoice_id, Number(r.paid) || 0]));
    open = invoices
      .filter((i) => paid.has(i.id))
      .map((i) => ({ ...i, pending_amount: Math.max(0, Math.round((i.invoice_amount - paid.get(i.id)) * 100) / 100) }))
      .filter((i) => i.pending_amount > 0.005);
  } else {
    open = invoices.filter((i) => i.status !== "CANCELLED" && i.pending_amount > 0);
  }
  return { open: open.map((i) => ({ ...i, days: lateOn(i.due_date) })), asOf, historic };
}

export function buildCollectionReport({ invoices, payments, details, targets, business, executiveId, from, to, today = todayYmd() }) {
  const byExec = (id) => !executiveId || String(id ?? "") === String(executiveId);
  const invoiceById = new Map(invoices.map((i) => [i.id, i]));

  // ---- money in -----------------------------------------------------------------------------
  const posted = payments.filter((p) => p.status !== "CANCELLED" && byExec(p.created_by_id));
  const inRange = posted.filter((p) => within(p.payment_date, from, to));
  const paymentIds = new Set(inRange.map((p) => p.id));
  const allocations = (details?.allocations || []).filter((a) => paymentIds.has(a.payment_id));
  const collected = sum(inRange, (p) => p.received_amount);

  // ---- target -------------------------------------------------------------------------------
  const businessTargets = (targets || []).filter((t) => t.business === business);
  const monthTarget = monthTargetFn(businessTargets, executiveId);
  const { target, prorated } = rangeTarget(monthTarget, from, to);
  const shortfall = Math.max(0, target - collected);
  const achievement = target ? collected / target : null;

  // Pace: days of the range gone by (up to today) and still to come.
  const elapsedEnd = to < today ? to : today;
  const elapsedDays = from > today ? 0 : daysBetween(from, elapsedEnd) + 1;
  const remainingDays = to >= today ? daysBetween(from > today ? from : today, to) + 1 : 0;
  const totalDays = daysBetween(from, to) + 1;
  const avgPerDay = elapsedDays ? collected / elapsedDays : 0;
  const neededPerDay = remainingDays && shortfall ? shortfall / remainingDays : 0;
  const byDay = new Map();
  for (const p of inRange) byDay.set(p.payment_date, (byDay.get(p.payment_date) || 0) + p.received_amount);
  const bestDay = [...byDay.entries()].sort((a, b) => b[1] - a[1])[0] || null;
  let status = "NONE";
  if (target) {
    if (collected >= target) status = "ACHIEVED";
    else if (to < today) status = "MISSED";
    else status = collected >= (target * elapsedDays) / totalDays ? "ON_TRACK" : "BEHIND";
  }

  // ---- 6-month trend, ending with the "to" month ------------------------------------------------
  const lastMonth = monthOf(to);
  const trend = Array.from({ length: 6 }, (_, i) => {
    const m = addMonths(lastMonth, i - 5);
    const monthCollected = sum(posted.filter((p) => monthOf(p.payment_date || "") === m), (p) => p.received_amount);
    const monthTargetAmount = monthTarget(m);
    return {
      month: m,
      label: monthLabel(m),
      target: monthTargetAmount,
      collected: Math.round(monthCollected),
      pct: monthTargetAmount ? Math.round((monthCollected / monthTargetAmount) * 100) : null,
      below: monthTargetAmount > 0 && monthCollected < monthTargetAmount,
    };
  });
  // Months in a row (ending with the last finished month) that missed their target.
  let missedStreak = 0;
  for (let i = trend.length - 1; i >= 0; i--) {
    const t = trend[i];
    if (monthEnd(t.month) >= today) continue; // the month is not over yet
    if (t.target && t.below) missedStreak++;
    else break;
  }

  // ---- outstanding as on the To date (today for a range that runs to today), by age bucket ------------
  const { open, asOf, historic } = openAsOf({ invoices, details, to, today });
  const outstanding = sum(open, (i) => i.pending_amount);
  const overdueList = open.filter((i) => i.days > 0);
  const overdue = sum(overdueList, (i) => i.pending_amount);
  const notDue = outstanding - overdue;

  // Money the payments in the dates put on invoices, by how late each invoice was when it was paid.
  const recoveredBy = new Map(); // bucket key | "early"
  for (const a of allocations) {
    const late = a.due_date && a.payment_date ? daysBetween(a.due_date, a.payment_date) : 0;
    const key = bucketOfDays(late)?.key || "early";
    recoveredBy.set(key, (recoveredBy.get(key) || 0) + (Number(a.allocated_amount) || 0));
  }

  const buckets = REPORT_BUCKETS.map((b) => {
    const list = overdueList.filter((i) => bucketOfDays(i.days)?.key === b.key);
    const custs = new Map();
    for (const i of list) {
      const k = nameKey(i.customer_name);
      const c = custs.get(k) || { name: String(i.customer_name || "").trim() || "—", amount: 0, invoices: 0 };
      c.amount += i.pending_amount;
      c.invoices += 1;
      custs.set(k, c);
    }
    const amount = sum(list, (i) => i.pending_amount);
    return {
      ...b,
      amount,
      count: list.length,
      customers: [...custs.values()].sort((x, y) => y.amount - x.amount),
      share: overdue ? amount / overdue : 0,
      recovered: recoveredBy.get(b.key) || 0,
    };
  });

  // Where the money in the dates came from: each bucket (oldest first), paid before due, and not put on any invoice.
  const unallocatedPayments = inRange.filter((p) => p.received_amount - p.allocated_amount > 0.5);
  const unallocated = sum(unallocatedPayments, (p) => p.received_amount - p.allocated_amount);
  const sources = [
    ...buckets.map((b) => ({ key: b.key, label: b.name, sub: b.range, color: b.color, amount: b.recovered })),
    { key: "early", label: "Paid Before Due", sub: "not yet due", color: "#16a34a", amount: recoveredBy.get("early") || 0 },
    ...(unallocated > 0 ? [{ key: "none", label: "Unallocated", sub: "not on any invoice", color: "#94a3b8", amount: unallocated }] : []),
  ];
  const sourcesTotal = sum(sources, (s) => s.amount) || 1;

  // ---- customers ---------------------------------------------------------------------------------
  const custMap = new Map();
  const cust = (name) => {
    const k = nameKey(name);
    if (!custMap.has(k)) custMap.set(k, { key: k, name: String(name || "").trim() || "—", collected: 0, outstanding: 0, overdue: 0, oldestDays: 0, lastPaid: "", payments: 0 });
    return custMap.get(k);
  };
  for (const i of open) {
    const c = cust(i.customer_name);
    c.outstanding += i.pending_amount;
    const d = i.days;
    if (d > 0) {
      c.overdue += i.pending_amount;
      c.oldestDays = Math.max(c.oldestDays, d);
    }
  }
  for (const p of inRange) {
    const c = cust(p.customer_name);
    c.collected += p.received_amount;
    c.payments += 1;
  }
  // Last payment on or before the end date (any executive), for every customer listed.
  for (const p of payments) {
    if (p.status === "CANCELLED" || !p.payment_date || p.payment_date > to) continue;
    const c = custMap.get(nameKey(p.customer_name));
    if (c && p.payment_date > c.lastPaid) c.lastPaid = p.payment_date;
  }
  const customers = [...custMap.values()].filter((c) => c.collected > 0 || c.outstanding > 0)
    .sort((a, b) => b.outstanding - a.outstanding || b.collected - a.collected);
  const customersPaid = customers.filter((c) => c.collected > 0).length;
  const customersWithDues = customers.filter((c) => c.outstanding > 0).length;
  // Overdue customers who paid nothing in the dates, biggest overdue first.
  const notPaying = customers.filter((c) => c.overdue > 0 && c.collected === 0).sort((a, b) => b.overdue - a.overdue);

  // ---- payments table ------------------------------------------------------------------------------
  const allocByPayment = new Map();
  for (const a of allocations) {
    if (!allocByPayment.has(a.payment_id)) allocByPayment.set(a.payment_id, []);
    allocByPayment.get(a.payment_id).push(a.invoice_number);
  }
  const paymentRows = [...inRange]
    .sort((a, b) => b.payment_date.localeCompare(a.payment_date) || String(b.payment_number).localeCompare(String(a.payment_number)))
    .map((p) => ({ ...p, invoices: allocByPayment.get(p.id) || [] }));
  const invoicesPaidAgainst = new Set(allocations.map((a) => a.invoice_id)).size;

  // ---- invoices added and uploads --------------------------------------------------------------------
  const added = (details?.invoices_added || [])
    .filter((r) => invoiceById.has(r.id) && byExec(r.created_by))
    .map((r) => ({ ...r, invoice: invoiceById.get(r.id) }));
  const addedValue = sum(added, (r) => r.invoice.invoice_amount);
  const manual = added.filter((r) => !r.import_id);
  const imports = (details?.imports || [])
    .filter((f) => byExec(f.created_by))
    .map((f) => {
      const rows = added.filter((r) => r.import_id === f.id);
      return { ...f, added: rows.length, value: sum(rows, (r) => r.invoice.invoice_amount) };
    })
    // A file belongs to this business when it added invoices here, or added none at all (failed / not confirmed).
    .filter((f) => f.added > 0 || !(details?.invoices_added || []).some((r) => r.import_id === f.id));
  const uploadErrors = sum(imports, (f) => f.error_rows);

  // ---- pain points ----------------------------------------------------------------------------------
  const pains = [];
  const pct = (x) => `${Math.round(x * 100)}%`;
  if (!target) {
    pains.push({ tone: "blue", icon: "🎯", title: "No target set for these dates", text: "Set monthly targets on the Set Targets page to see target vs collection." });
  } else if (status === "ACHIEVED") {
    pains.push({ tone: "green", icon: "✓", title: `Target achieved: ${pct(achievement)}`, text: `Collected ${inr(collected)} against ${inr(target)}.` });
  } else if (status === "MISSED") {
    pains.push({ tone: "red", icon: "!", title: `Target missed by ${inr(shortfall)} (${pct(shortfall / target)})`, text: missedStreak > 1 ? `${missedStreak} months in a row below target.` : `Collected ${inr(collected)} against ${inr(target)}.` });
  } else {
    pains.push({
      tone: status === "BEHIND" ? "red" : "orange",
      icon: "!",
      title: `${inr(shortfall)} still to collect for the target`,
      text: `${remainingDays} day${remainingDays === 1 ? "" : "s"} left · needs ${inr(neededPerDay)} a day (so far ${inr(avgPerDay)} a day)${missedStreak ? ` · ${missedStreak} month${missedStreak === 1 ? "" : "s"} in a row below target before this` : ""}.`,
    });
  }
  const oldest = buckets[0];
  if (oldest.amount > 0) {
    const top = oldest.customers.slice(0, 3);
    const topShare = oldest.amount ? sum(top, (c) => c.amount) / oldest.amount : 0;
    pains.push({
      tone: "red",
      icon: "₹",
      title: `${inr(oldest.amount)} in Critical (overdue 120+ days)`,
      text: `${inr(oldest.recovered)} of it recovered in these dates. ${top.map((c) => c.name).join(", ")} hold ${pct(topShare)} of it.`,
    });
  }
  if (notPaying.length) {
    pains.push({
      tone: "orange",
      icon: "⏳",
      title: `${notPaying.length} overdue customer${notPaying.length === 1 ? "" : "s"} paid nothing in these dates`,
      text: `Biggest: ${notPaying.slice(0, 3).map((c) => `${c.name} (${inr(c.overdue)})`).join(", ")}.`,
    });
  }
  if (unallocated > 0) {
    pains.push({
      tone: "yellow",
      icon: "?",
      title: `${inr(unallocated)} received but not put on any invoice`,
      text: `${unallocatedPayments.length} payment${unallocatedPayments.length === 1 ? "" : "s"} not fully allocated, so outstanding looks higher than it is.`,
    });
  }
  if (uploadErrors > 0) {
    pains.push({
      tone: "blue",
      icon: "⤓",
      title: `${uploadErrors} invoice row${uploadErrors === 1 ? "" : "s"} rejected in uploads`,
      text: "These invoices are not being tracked until they are corrected and uploaded again.",
    });
  }

  return {
    from, to, today, totalDays,
    collected, target, prorated, shortfall, achievement, status,
    elapsedDays, remainingDays, avgPerDay, neededPerDay, bestDay, missedStreak,
    trend,
    asOf, historic, open, outstanding, overdue, notDue, openCount: open.length, overdueCount: overdueList.length,
    buckets, sources, sourcesTotal, unallocated,
    customers, customersPaid, customersWithDues,
    paymentRows, invoicesPaidAgainst,
    added, addedValue, manual, imports, uploadErrors,
    pains,
  };
}

export const bucketBySlug = (slug) => REPORT_BUCKETS.find((b) => b.slug === slug) || null;

/**
 * One overdue bucket in full, for the Bucket Details page (Admin Panel). Counted exactly like the
 * report's bucket card: open invoices (not cancelled, pending > 0) whose days past due today fall in
 * the bucket, grouped by customer name.
 * "Collected this period" = money the payments in from..to (recorded by executiveId, if given) put on
 * invoices that were this many days late on the day they were paid - the card's figure.
 */
export function buildBucketDetails({ invoices, payments, details, bucket, from, to, executiveId }) {
  // As on the report's To date, exactly like the bucket card (live when To is today or later).
  const { open, asOf, historic } = openAsOf({ invoices, details, to });
  const list = open.filter((i) => i.days >= bucket.min && i.days <= bucket.max);

  const lastPaid = new Map();
  for (const p of payments) {
    if (p.status === "CANCELLED" || !p.payment_date || p.payment_date > asOf) continue;
    const k = nameKey(p.customer_name);
    if (p.payment_date > (lastPaid.get(k) || "")) lastPaid.set(k, p.payment_date);
  }

  const custs = new Map();
  for (const i of list) {
    const k = nameKey(i.customer_name);
    if (!custs.has(k)) custs.set(k, { key: k, name: String(i.customer_name || "").trim() || "—", invoices: [], pending: 0, oldestDays: 0, lastPaid: lastPaid.get(k) || "" });
    const c = custs.get(k);
    const days = i.days;
    c.invoices.push(i);
    c.pending += i.pending_amount;
    c.oldestDays = Math.max(c.oldestDays, days);
  }
  const customers = [...custs.values()];
  for (const c of customers) c.invoices.sort((a, b) => b.days - a.days);

  // Collected this period from this bucket (needs the report's dates).
  let collected = null;
  if (from && to && details) {
    const ids = new Set(payments
      .filter((p) => p.status !== "CANCELLED" && within(p.payment_date, from, to) && (!executiveId || String(p.created_by_id ?? "") === String(executiveId)))
      .map((p) => p.id));
    collected = sum((details.allocations || []).filter((a) => {
      if (!ids.has(a.payment_id)) return false;
      const late = a.due_date && a.payment_date ? daysBetween(a.due_date, a.payment_date) : 0;
      return late >= bucket.min && late <= bucket.max;
    }), (a) => a.allocated_amount);
  }

  return {
    customers,
    pending: sum(list, (i) => i.pending_amount),
    invoiceCount: list.length,
    oldestDays: customers.reduce((m, c) => Math.max(m, c.oldestDays), 0),
    collected,
    asOf,
    historic,
  };
}

// Excel of the Customer-wise Summary page: the customers shown (after search / filter / sort),
// their unpaid invoices today, and their payments in the dates.
export function downloadCustomersXlsx(customers, byCustomer, { from, to, businessLabel }) {
  const m = (v) => ({ money: Math.round((Number(v) || 0) * 100) / 100 });
  const d = (v) => (v ? { dmy: v } : "");
  const of = (c) => byCustomer.get(c.key) || { invoices: [], payments: [] };
  const sheets = [
    {
      name: "Customers",
      columns: [
        { label: "Customer", width: 44 }, { label: "Collected", width: 15 }, { label: "Outstanding", width: 15 },
        { label: "Overdue", width: 15 }, { label: "Last Paid", width: 13 }, { label: "Oldest Overdue (days)", width: 20 },
      ],
      rows: customers.map((c) => [c.name, m(c.collected), m(c.outstanding), m(c.overdue), d(c.lastPaid), c.oldestDays || ""]),
    },
    {
      name: "Unpaid Invoices",
      columns: [
        { label: "Customer", width: 44 }, { label: "Invoice No", width: 24 }, { label: "Invoice Date", width: 13 }, { label: "Due Date", width: 13 },
        { label: "Days Overdue", width: 13 }, { label: "Amount", width: 15 }, { label: "Paid", width: 15 }, { label: "Pending", width: 15 },
      ],
      rows: customers.flatMap((c) => of(c).invoices.map((i) => [c.name, i.invoice_number, d(i.invoice_date), d(i.due_date), i.days, m(i.invoice_amount), m(i.paid_amount), m(i.pending_amount)])),
    },
    {
      name: "Payments",
      columns: [
        { label: "Customer", width: 44 }, { label: "Date", width: 13 }, { label: "Payment No", width: 16 }, { label: "Mode", width: 14 },
        { label: "Reference", width: 20 }, { label: "Invoices Paid", width: 36 }, { label: "Amount", width: 15 }, { label: "Recorded By", width: 20 },
      ],
      rows: customers.flatMap((c) => of(c).payments.map((p) => [c.name, d(p.payment_date), p.payment_number, modeLabel(p.payment_mode), p.reference_number, p.invoices.join(", "), m(p.received_amount), p.created_by])),
    },
  ];
  const fileName = `Customer-wise Summary ${from} to ${to} - ${businessLabel}.xlsx`;
  const href = URL.createObjectURL(buildXlsx(sheets));
  const link = document.createElement("a");
  link.href = href;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(href);
  apiFetch("/api/audit-logs/export-event", {
    method: "POST",
    body: JSON.stringify({ report: "Customer-wise Summary", file_name: fileName, rows: customers.length, format: "XLSX", filters: { from, to, business: businessLabel } }),
  }).catch(() => {});
}

// Excel of one bucket: a customer sheet and an invoice sheet.
export function downloadBucketXlsx(bucket, data, { businessLabel }) {
  const m = (v) => ({ money: Math.round((Number(v) || 0) * 100) / 100 });
  const d = (v) => (v ? { dmy: v } : "");
  const customers = [...data.customers].sort((a, b) => b.pending - a.pending);
  const sheets = [
    {
      name: "Customers",
      columns: [{ label: "Customer", width: 44 }, { label: "Invoices", width: 10 }, { label: "Pending", width: 15 }, { label: "Oldest Overdue (days)", width: 20 }, { label: "Last Paid", width: 13 }],
      rows: customers.map((c) => [c.name, c.invoices.length, m(c.pending), c.oldestDays, d(c.lastPaid)]),
    },
    {
      name: "Invoices",
      columns: [
        { label: "Customer", width: 44 }, { label: "Invoice No", width: 24 }, { label: "Invoice Date", width: 13 }, { label: "Due Date", width: 13 },
        { label: "Days Overdue", width: 13 }, { label: "Amount", width: 15 }, { label: "Paid", width: 15 }, { label: "Pending", width: 15 },
      ],
      rows: customers.flatMap((c) => c.invoices.map((i) => [c.name, i.invoice_number, d(i.invoice_date), d(i.due_date), i.days, m(i.invoice_amount), m(i.paid_amount), m(i.pending_amount)])),
    },
  ];
  const fileName = `${bucket.name} (${bucket.range} overdue) - ${businessLabel}.xlsx`;
  const href = URL.createObjectURL(buildXlsx(sheets));
  const link = document.createElement("a");
  link.href = href;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(href);
  apiFetch("/api/audit-logs/export-event", {
    method: "POST",
    body: JSON.stringify({ report: `Overdue Bucket - ${bucket.name}`, file_name: fileName, rows: data.invoiceCount, format: "XLSX", filters: { bucket: bucket.range, business: businessLabel } }),
  }).catch(() => {});
}

// "₹ 3,75,500" (same as money() in format.js, kept here so the pain-point text has no import cycle).
const inr = (n) => `₹ ${(Math.round(Number(n)) || 0).toLocaleString("en-IN")}`;

// Short lakh/crore form for cards: 825000 -> "₹8.25L".
export function short(n) {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 1e7) return `₹${(v / 1e7).toFixed(2)}Cr`;
  if (Math.abs(v) >= 1e5) return `₹${(v / 1e5).toFixed(2)}L`;
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
}

// ---------------------------------------------------------------------------
// Excel export
// ---------------------------------------------------------------------------
const MODE_LABEL = { CASH: "Cash", UPI: "UPI", BANK_TRANSFER: "Bank Transfer", NEFT: "NEFT", CHEQUE: "Cheque", CARD: "Card", OTHER: "Other" };
export const modeLabel = (m) => MODE_LABEL[m] || m || "";

// The Collection Report's tables - the same ones go to the Excel file and the PDF.
function collectionSheets(r, { businessLabel, executiveLabel }) {
  const m = (v) => ({ money: Math.round((Number(v) || 0) * 100) / 100 });
  const d = (v) => (v ? { dmy: v } : "");
  const sheets = [
    {
      name: "Summary",
      columns: [{ label: "Item", width: 34 }, { label: "Value", width: 22 }],
      rows: [
        ["Business", businessLabel],
        ["Executive", executiveLabel],
        ["From", d(r.from)],
        ["To", d(r.to)],
        ["Target", m(r.target)],
        ["Collected", m(r.collected)],
        ["Achievement", r.achievement == null ? "No target" : { pct: r.achievement }],
        ["Shortfall", m(r.shortfall)],
        ["Payments recorded", r.paymentRows.length],
        ["Customers paid", r.customersPaid],
        ["Invoices added", r.added.length],
        ["Invoices added - value", m(r.addedValue)],
        ["Excel uploads", r.imports.length],
        ["Manual invoices", r.manual.length],
        [`Outstanding (as on ${longDate(r.asOf)})`, m(r.outstanding)],
        [`Overdue (as on ${longDate(r.asOf)})`, m(r.overdue)],
        ["Received but not on any invoice", m(r.unallocated)],
      ],
    },
    {
      name: "Payments",
      columns: [
        { label: "Date", width: 13 }, { label: "Payment No", width: 16 }, { label: "Customer", width: 40 }, { label: "Mode", width: 14 },
        { label: "Reference", width: 20 }, { label: "Invoices Paid", width: 40 }, { label: "Amount", width: 15 }, { label: "Recorded By", width: 20 },
      ],
      rows: r.paymentRows.map((p) => [d(p.payment_date), p.payment_number, p.customer_name, modeLabel(p.payment_mode), p.reference_number, p.invoices.join(", "), m(p.received_amount), p.created_by]),
    },
    {
      name: "Overdue Ageing",
      columns: [{ label: "Bucket", width: 18 }, { label: "Days Overdue", width: 14 }, { label: "Pending", width: 15 }, { label: "Invoices", width: 10 }, { label: "Customers", width: 11 }, { label: "Share of Overdue", width: 16 }, { label: "Collected This Period", width: 20 }],
      rows: r.buckets.map((b) => [b.name, b.range, m(b.amount), b.count, b.customers.length, { pct: b.share }, m(b.recovered)]),
    },
    {
      name: "Customers",
      columns: [{ label: "Customer", width: 44 }, { label: "Collected", width: 15 }, { label: "Outstanding", width: 15 }, { label: "Overdue", width: 15 }, { label: "Last Paid", width: 13 }, { label: "Oldest Overdue (days)", width: 20 }],
      rows: r.customers.map((c) => [c.name, m(c.collected), m(c.outstanding), m(c.overdue), d(c.lastPaid), c.oldestDays || ""]),
    },
    {
      name: "Uploads",
      columns: [{ label: "Date", width: 13 }, { label: "File", width: 40 }, { label: "Status", width: 13 }, { label: "Rows", width: 9 }, { label: "Added", width: 9 }, { label: "Errors", width: 9 }, { label: "Value", width: 15 }, { label: "Uploaded By", width: 20 }],
      rows: [
        ...r.imports.map((f) => [d(f.created_date), f.file_name, f.status, f.total_rows, f.added, f.error_rows, m(f.value), f.created_by_name || ""]),
        ...(r.manual.length ? [["", "Manual entry", "", r.manual.length, r.manual.length, 0, m(sum(r.manual, (x) => x.invoice.invoice_amount)), ""]] : []),
      ],
    },
  ];
  return sheets;
}

function logExport(r, fileName, format, { businessLabel, executiveLabel }) {
  apiFetch("/api/audit-logs/export-event", {
    method: "POST",
    body: JSON.stringify({ report: "Collection Report", file_name: fileName, rows: r.paymentRows.length, format, filters: { from: r.from, to: r.to, executive: executiveLabel, business: businessLabel } }),
  }).catch(() => {});
}

// A cell as text for the PDF: { money } -> ₹1,23,456.00, { dmy } -> 01 Dec 2026, { pct } -> 45%.
const pdfCell = (v) => {
  if (v === null || v === undefined) return "";
  if (typeof v !== "object") return v;
  if ("money" in v) return `₹${Number(v.money).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if ("dmy" in v) return longDate(v.dmy);
  if ("pct" in v) return `${Math.round(Number(v.pct) * 100)}%`;
  return "";
};

/** The Collection Report as a PDF: the Excel tables, laid out by the server (POST /api/reports/pdf). */
export async function downloadReportPdf(r, labels) {
  const fileName = `Collection Report ${r.from} to ${r.to}.pdf`;
  const sheets = collectionSheets(r, labels).map((sh) => ({
    name: sh.name,
    columns: sh.columns.map((c) => ({ header: c.label, width: c.width })),
    rows: sh.rows.map((row) => row.map(pdfCell)),
  }));
  await downloadTablesPdf(fileName, sheets);
  logExport(r, fileName, "PDF", labels);
}

export function downloadReportXlsx(r, labels) {
  const sheets = collectionSheets(r, labels);
  const fileName = `Collection Report ${r.from} to ${r.to}.xlsx`;
  const href = URL.createObjectURL(buildXlsx(sheets));
  const link = document.createElement("a");
  link.href = href;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(href);
  logExport(r, fileName, "XLSX", labels);
}

// ---------------------------------------------------------------------------
// Month-end snapshots (/api/reports/month-end; table collection_month_end)
// ---------------------------------------------------------------------------
// The six month-ends shown in the trend: ending with the To month when it is finished, else the month
// before it (the current month has no month-end yet).
export function monthEndWindow(to, today = todayYmd()) {
  const lastDone = addMonths(monthOf(today), -1);
  const end = monthOf(to) < monthOf(today) ? monthOf(to) : lastDone;
  return { from: addMonths(end, -5), to: end };
}

// Rows of one business, one per month of the window (null figures where nothing is saved).
export function monthEndTrend(rows, business, window) {
  const byMonth = new Map((rows || []).filter((r) => r.business === business).map((r) => [r.month, r]));
  return Array.from({ length: 6 }, (_, i) => {
    const m = addMonths(window.from, i);
    const r = byMonth.get(m);
    return {
      month: m,
      label: monthLabel(m),
      outstanding: r ? Math.round(r.outstanding) : null,
      overdue: r ? Math.round(r.overdue) : null,
      source: r?.source || null,
      saved_at: r?.saved_at || null,
    };
  });
}

// The saved month-end for the report's To date, when To is the last day of a finished month.
export function monthEndFor(rows, business, to, today = todayYmd()) {
  const m = monthOf(to);
  if (!to || to !== monthEnd(m) || m >= monthOf(today)) return null;
  return (rows || []).find((r) => r.business === business && r.month === m) || null;
}
