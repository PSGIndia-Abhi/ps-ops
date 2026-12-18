import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  FiAlertTriangle, FiBarChart2, FiBell, FiCalendar, FiCheckCircle, FiCheckSquare, FiChevronDown, FiClock,
  FiCreditCard, FiFileText, FiPieChart, FiUsers,
} from "react-icons/fi";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import useMe from "../../hooks/useMe";
import DateInput from "../../components/accountant/DateInput";
import MultiSelect from "../../components/accountant/MultiSelect";
import { Badge, DataError, EmptyRow, Skeleton } from "./ui";
import { money } from "./format";
import { BUCKETS, NO_GROUP, bucketKeyOf, byDue, customerGroups, daysOverdue, groupByCustomer, nameKey, showDate, sortGroups, todayYmd, ymd, useAccountantData } from "./data";
import { showDue } from "./followups";
import BrandLoader from "../../components/BrandLoader";
import TileDetails from "../../components/TileDetails";

// Y-axis labels in lakhs (1L = 1,00,000), e.g. 500000 -> "5L".
const lakhs = (v) => (v === 0 ? "0" : `${Number((v / 100000).toFixed(1))}L`);

// The trend chart's month columns: up to `maxCount` months, ending at the selected "To" date and
// reaching back only as far as the selected "From" date. A narrow filter (e.g. one month) shows just
// that month instead of padding the chart with months outside what was asked for; a wide filter (the
// default, which can run back years) is capped at `maxCount` so the chart stays readable — anything
// invoiced or collected further back than that will not have a column and so will not show here, even
// though it is still counted in every other total on the page. With no data the axes and legend still
// draw, all at zero.
function trendMonths(fromYmd, toYmd, maxCount = 6) {
  const to = toYmd ? new Date(`${toYmd}T00:00:00`) : new Date();
  const toMonth = new Date(to.getFullYear(), to.getMonth(), 1);
  let count = maxCount;
  if (fromYmd) {
    const from = new Date(`${fromYmd}T00:00:00`);
    const fromMonth = new Date(from.getFullYear(), from.getMonth(), 1);
    const span = (toMonth.getFullYear() - fromMonth.getFullYear()) * 12 + (toMonth.getMonth() - fromMonth.getMonth()) + 1;
    count = Math.min(Math.max(1, span), maxCount);
  }
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(toMonth.getFullYear(), toMonth.getMonth() - (count - 1 - i), 1);
    return { key: ymd(d).slice(0, 7), month: d.toLocaleString("en-US", { month: "short" }), invoiced: 0, collected: 0 };
  });
}
const EMPTY_TICKS = [0, 500000, 1000000, 1500000, 2000000];

// Slices of the Payment Status donut.
const STATUS_SLICES = [
  { key: "PAID", name: "Paid", color: "#16a34a" },
  { key: "PARTIAL", name: "Partial", color: "#2563eb" },
  { key: "PENDING", name: "Pending", color: "#f59e0b" },
  { key: "OVERDUE", name: "Overdue", color: "#dc2626" },
];

const PAYMENT_MODES = [
  ["CASH", "Cash"],
  ["UPI", "UPI"],
  ["BANK_TRANSFER", "Bank Transfer"],
  ["NEFT", "NEFT"],
  ["CHEQUE", "Cheque"],
  ["CARD", "Card"],
  ["OTHER", "Other"],
];
const MODE_LABEL = Object.fromEntries(PAYMENT_MODES);

// The dashboard tables only preview this many rows; "View All" opens the full list on its own page.
const PREVIEW_ROWS = 5;
// Each filter is a list of ticked values; [] = all.
const EMPTY_FILTERS = { group: [], customer: [], site: [], status: [], mode: [] };
const matches = (list, v) => !list.length || list.includes(v);

// Each bucket card previews only its top customers; the rest are behind "View all".
const BUCKET_PREVIEW = 3;

// Splits unpaid invoices into the buckets; inside each, one row per customer (same display name =
// same customer, as elsewhere on the page) with that customer's invoice count and amount in it,
// largest amount first.
function bucketize(unpaid) {
  return BUCKETS.map((b) => {
    const rows = new Map();
    let amount = 0;
    let count = 0;
    for (const i of unpaid) {
      if (bucketKeyOf(i.due_date) !== b.key) continue;
      amount += i.pending_amount;
      count += 1;
      const key = nameKey(i.customer_name);
      const r = rows.get(key) || { id: key, customer: String(i.customer_name || "").trim() || "—", invoices: 0, amount: 0 };
      r.invoices += 1;
      r.amount += i.pending_amount;
      rows.set(key, r);
    }
    return { ...b, amount, count, customers: [...rows.values()].sort((x, y) => y.amount - x.amount) };
  });
}
const uniq = (list, key) => [...new Set(list.map((i) => i[key]).filter(Boolean))].sort();
const sum = (list, key) => list.reduce((s, i) => s + (Number(i[key]) || 0), 0);

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return "Good Morning";
  if (h < 17) return "Good Afternoon";
  return "Good Evening";
}

// What the date range shows before the accountant changes anything: "From" is the oldest unpaid
// invoice's own invoice date, so nothing outstanding is hidden by default; "To" is always today.
// This uses invoice_date rather than due_date because every list below filters invoices by their
// invoice_date — using the due date here instead could put "From" after that same invoice's own
// invoice_date, silently excluding the very invoice the default was set to include. Before the
// invoices have loaded there is nothing to look at yet, so "From" falls back to the 1st of the
// current month. This is a plain function of the data, not stored state, so it stays correct if the
// invoices are reloaded — and Reset returns to it.
function computeRangeDefault(invoices) {
  const today = todayYmd();
  const oldest = invoices
    .filter((i) => i.status !== "CANCELLED" && i.pending_amount > 0)
    .map((i) => i.invoice_date)
    .filter(Boolean)
    .sort()[0];
  return { from: oldest || `${today.slice(0, 8)}01`, to: today };
}

export default function AccountantDashboard() {
  const navigate = useNavigate();
  const { user } = useMe();
  const { invoices, payments, followUps, loading, error, reload } = useAccountantData();
  // null = the accountant has not picked a date themselves yet, so the computed default is shown.
  const [range, setRange] = useState(null);
  const [showFilters, setShowFilters] = useState(false);
  // The tile whose details are open (its label), or null.
  const [tileOpen, setTileOpen] = useState(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const filterRef = useRef(null);

  const rangeDefault = useMemo(() => computeRangeDefault(invoices), [invoices]);
  const effectiveRange = range || rangeDefault;

  // Close the dropdown when the user clicks outside it or presses Escape.
  useEffect(() => {
    if (!showFilters) return undefined;
    const onDown = (e) => { if (!filterRef.current?.contains(e.target)) setShowFilters(false); };
    const onKey = (e) => { if (e.key === "Escape") setShowFilters(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [showFilters]);

  const firstName = (user?.name || "").split(" ")[0];
  const setFilter = (key) => (list) => setFilters((f) => ({ ...f, [key]: list }));
  // Picking customers narrows the Site list to their own sites; ticked sites that
  // don't belong to them are unticked so the two filters never disagree.
  // Ticking groups unticks customers and sites outside them.
  const setGroupFilter = (list) => setFilters((f) => {
    const customer = f.customer.filter((c) => !list.length || invoices.some((i) => i.customer_name === c && list.includes(i.group_name)));
    return {
      ...f,
      group: list,
      customer,
      site: f.site.filter((s) => invoices.some((i) => i.site_name === s && matches(list, i.group_name) && matches(customer, i.customer_name))),
    };
  });
  const setCustomerFilter = (list) => setFilters((f) => ({
    ...f,
    customer: list,
    site: f.site.filter((s) => invoices.some((i) => i.site_name === s && matches(f.group, i.group_name) && matches(list, i.customer_name))),
  }));
  // The count on the Filters button counts only the menus with something ticked, not the two date boxes.
  const activeFilters = Object.values(filters).filter((v) => v.length).length;
  const isDefaultRange = range === null;
  const canReset = activeFilters > 0 || !isDefaultRange;

  // Payments and follow-ups take their customer's group (from the customer's invoices).
  const groupMap = useMemo(() => customerGroups(invoices), [invoices]);
  const groupOf = (row) => groupMap.get(row.customer_id) || NO_GROUP;
  const groupOptions = useMemo(
    () => sortGroups([...invoices.map((i) => i.group_name), ...payments.map((p) => groupMap.get(p.customer_id) || NO_GROUP)]),
    [invoices, payments, groupMap]
  );
  // Only the customers / sites of the ticked groups (and customers).
  const customerOptions = useMemo(
    () => uniq([
      ...invoices.filter((i) => matches(filters.group, i.group_name)),
      ...payments.filter((p) => matches(filters.group, groupMap.get(p.customer_id) || NO_GROUP)),
    ], "customer_name"),
    [invoices, payments, groupMap, filters.group]
  );
  const siteOptions = useMemo(
    () => uniq(invoices.filter((i) => matches(filters.group, i.group_name) && matches(filters.customer, i.customer_name)), "site_name"),
    [invoices, filters.group, filters.customer]
  );

  // ---- apply the filters to each list --------------------------------------------------------
  const inRange = (date) => (!effectiveRange.from || (date && date >= effectiveRange.from)) && (!effectiveRange.to || (date && date <= effectiveRange.to));

  // Invoices matching the menu filters, whatever their date. Used by the "from today" card (Due This Week).
  const scopedInvoices = invoices.filter((i) =>
    (!filters.customer || i.customer_name === filters.customer) &&
    (!filters.site || i.site_name === filters.site) &&
    (!filters.status || i.status === filters.status)
);
  const fInvoices = invoices.filter((i) =>
    matches(filters.group, i.group_name) &&
    matches(filters.customer, i.customer_name) &&
    matches(filters.site, i.site_name) &&
    matches(filters.status, i.status) &&
    inRange(i.invoice_date)
  );
  // const fInvoices = scopedInvoices.filter((i) => inRange(i.invoice_date));
  const fPayments = payments.filter((p) =>
    p.status !== "CANCELLED" &&
    matches(filters.group, groupOf(p)) &&
    matches(filters.customer, p.customer_name) &&
    matches(filters.mode, p.payment_mode) &&
    inRange(p.payment_date)
  );
  // Follow-ups due today or already overdue. "Today" is always today, so the date range
  // does not apply here; the customer filter does.
  const dueFollowUps = followUps
    .filter((f) => f.active && (f.display_status === "TODAY" || f.display_status === "OVERDUE"))
    .filter((f) => matches(filters.group, groupOf(f)) && matches(filters.customer, f.customer_name))
    .sort(byDue);

  // ---- numbers ----------------------------------------------------------------------------
  const live = fInvoices.filter((i) => i.status !== "CANCELLED");
  const unpaid = live.filter((i) => i.pending_amount > 0);
  const overdueInvoices = live.filter((i) => i.status === "OVERDUE");
  // Due in the next 7 days counted from today, so the From/To dates do not apply (like Today's Follow-ups).
  const dueThisWeek = scopedInvoices.filter((i) => {
    if (i.status === "CANCELLED" || !(i.pending_amount > 0)) return false;
    const d = daysOverdue(i.due_date);
    return d != null && d <= 0 && d >= -7;
  });
  const followupsToday = dueFollowUps.filter((f) => f.display_status === "TODAY").length;
  const followupsLate = dueFollowUps.length - followupsToday;
  // Live outstanding for a follow-up: its invoice's pending, or the customer's total pending.
  const pendingByCustomer = new Map();
  for (const i of invoices) {
    if (i.status !== "CANCELLED" && i.pending_amount > 0) pendingByCustomer.set(i.customer_id, (pendingByCustomer.get(i.customer_id) || []).concat(i));
  }
  const followUpAmount = (f) => {
    const list = pendingByCustomer.get(f.customer_id) || [];
    if (f.scope === "INVOICE") return { amount: list.find((i) => i.id === f.invoice_id)?.pending_amount || 0, line: f.invoice_number || "Invoice" };
    return { amount: list.reduce((s, i) => s + i.pending_amount, 0), line: `${list.length} invoice${list.length === 1 ? "" : "s"}` };
  };
  const hasData = invoices.length > 0;

  // Each tile opens the invoices (or payments) its number counts: the same filtered lists.
  const kpis = [
    { key: "blue", icon: FiFileText, label: "Total Invoices", value: live.length, note: money(sum(live, "invoice_amount")), details: { kind: "invoices", rows: live, tone: "#2563eb" } },
    { key: "green", icon: FiCheckCircle, label: "Total Collected", value: money(sum(fPayments, "received_amount")), note: "Received", details: { kind: "payments", rows: fPayments, tone: "#16a34a" } },
    { key: "orange", icon: FiClock, label: "Outstanding", value: money(sum(unpaid, "pending_amount")), note: `${unpaid.length} invoice${unpaid.length === 1 ? "" : "s"}`, details: { kind: "invoices", rows: unpaid, tone: "#f59e0b" } },
    { key: "red", icon: FiAlertTriangle, label: "Overdue", value: money(sum(overdueInvoices, "pending_amount")), note: `${overdueInvoices.length} invoice${overdueInvoices.length === 1 ? "" : "s"}`, details: { kind: "invoices", rows: overdueInvoices, tone: "#ef4444", late: true } },
    { key: "purple", icon: FiCalendar, label: "Due This Week", value: money(sum(dueThisWeek, "pending_amount")), note: `${dueThisWeek.length} invoice${dueThisWeek.length === 1 ? "" : "s"}`, details: { kind: "invoices", rows: dueThisWeek, tone: "#7c3aed" } },
    { key: "light", icon: FiBell, label: "Today's Follow-ups", value: followupsToday, note: followupsLate ? `Due today · ${followupsLate} overdue` : "Due today", to: "/accountant/tasks", tab: "TODAY" },
  ];

  // Trend: invoiced and collected per month, following the selected From/To dates (see trendMonths).
  const trend = (() => {
    const months = trendMonths(effectiveRange.from, effectiveRange.to, 6);
    const byKey = new Map(months.map((m) => [m.key, m]));
    for (const i of live) {
      const m = byKey.get(i.invoice_date.slice(0, 7));
      if (m) m.invoiced += i.invoice_amount;
    }
    for (const p of fPayments) {
      const m = byKey.get(p.payment_date.slice(0, 7));
      if (m) m.collected += p.received_amount;
    }
    return months;
  })();
  const hasTrend = trend.some((m) => m.invoiced > 0 || m.collected > 0);

  // Payment status donut.
  const paymentStatus = STATUS_SLICES
    .filter((sl) => matches(filters.status, sl.key))
    .map((sl) => ({ ...sl, value: live.filter((i) => i.status === sl.key).length }));
  const statusTotal = paymentStatus.reduce((sum2, p) => sum2 + p.value, 0);

  // The preview tables.
  // Records that share a display name are one customer, as on Customer Outstanding.
  const topOutstandingAll = groupByCustomer(live, fPayments, { byName: true })
    .filter((c) => c.outstanding > 0)
    .sort((a, b) => b.outstanding - a.outstanding)
    .map((c) => ({
      id: c.id, customer: c.name, total: c.total_invoiced, paid: c.total_paid, outstanding: c.outstanding,
      days_overdue: Math.max(0, daysOverdue(c.oldest_due) ?? 0),
    }));
  const recentPaymentsAll = [...fPayments]
    .sort((a, b) => b.payment_date.localeCompare(a.payment_date))
    .map((p) => ({ id: p.id, date: p.payment_date, customer: p.customer_name, payment_no: p.payment_number, amount: p.received_amount, mode: p.payment_mode }));

  const buckets = bucketize(unpaid);
  const outstandingTotal = sum(unpaid, "pending_amount");

  const todayFollowUps = dueFollowUps.slice(0, PREVIEW_ROWS);
  const topOutstanding = topOutstandingAll.slice(0, PREVIEW_ROWS);
  const recentPayments = recentPaymentsAll.slice(0, PREVIEW_ROWS);
  const viewAllLabel = (all) => (all.length > PREVIEW_ROWS ? `View All (${all.length})` : "View All");

  // ---- the open tile's details ----
  const openTile = kpis.find((k) => k.label === tileOpen && k.details);
  const invoiceColumns = (late) => [
    { key: "invoice_number", label: "Invoice No" },
    { key: "customer_name", label: "Customer", render: (i) => (
      <>
        {i.customer_name}
        {i.site_name ? <div className="tdx-sub">{i.site_name}</div> : null}
      </>
    ), text: (i) => `${i.customer_name} ${i.site_name || ""}` },
    { key: "invoice_date", label: "Invoice date", render: (i) => showDate(i.invoice_date), text: (i) => showDate(i.invoice_date) },
    { key: "due_date", label: "Due date", render: (i) => showDate(i.due_date), text: (i) => showDate(i.due_date) },
    ...(late ? [{ key: "late", label: "Days late", align: "right", render: (i) => <span className="tdx-bad">{daysOverdue(i.due_date) ?? "—"}</span>, text: () => "" }] : []),
    { key: "invoice_amount", label: "Amount", align: "right", render: (i) => money(i.invoice_amount) },
    { key: "pending_amount", label: "Pending", align: "right", render: (i) => money(i.pending_amount) },
    { key: "status", label: "Status", render: (i) => <Badge value={i.status} /> },
  ];
  const paymentColumns = [
    { key: "payment_date", label: "Date", render: (p) => showDate(p.payment_date), text: (p) => showDate(p.payment_date) },
    { key: "customer_name", label: "Customer" },
    { key: "payment_number", label: "Payment No" },
    { key: "received_amount", label: "Amount", align: "right", render: (p) => money(p.received_amount) },
    { key: "payment_mode", label: "Mode", render: (p) => MODE_LABEL[p.payment_mode] || p.payment_mode || "—", text: (p) => MODE_LABEL[p.payment_mode] || p.payment_mode },
  ];
  const tileDetails = openTile && (
    <TileDetails
      title={openTile.label}
      summary={openTile.details.kind === "payments" ? `${openTile.value} received` : `${openTile.value}${openTile.label === "Total Invoices" ? " invoiced" : " pending"}`}
      tone={openTile.details.tone}
      columns={openTile.details.kind === "payments" ? paymentColumns : invoiceColumns(openTile.details.late)}
      rows={openTile.details.rows}
      rowKey={(r) => r.id}
      onRow={openTile.details.kind === "payments" ? undefined : (i) => navigate(`/accountant/invoices/${i.id}`)}
      empty={openTile.details.kind === "payments" ? "No payments in this period." : "No invoices here."}
      onClose={() => setTileOpen(null)}
    />
  );

  return (
    <div className="ac-page ac-dashboard">
      {tileDetails}
      <div className="ac-head">
        <div>
          <h2 className="ac-title">{greeting()}{firstName ? `, ${firstName}` : ""}</h2>
          <p className="ac-sub">Here's your collection overview</p>
        </div>
        <div className="ac-actions">
          {/* DateInput sends "" while a date is half-typed; keep the last full date so the cards don't jump. */}
          <div className="ac-date-field"><span>From</span><DateInput value={effectiveRange.from} onChange={(v) => v && setRange({ ...effectiveRange, from: v })} ariaLabel="From date" /></div>
          <div className="ac-date-field"><span>To</span><DateInput value={effectiveRange.to} onChange={(v) => v && setRange({ ...effectiveRange, to: v })} ariaLabel="To date" /></div>
          <div className="ac-dropdown-wrap" ref={filterRef}>
            <button type="button" className={`ac-btn ${showFilters ? "ac-btn-primary" : ""}`} onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters} aria-haspopup="true">
              Filters{activeFilters > 0 ? ` (${activeFilters})` : ""} <FiChevronDown />
            </button>

            {showFilters && (
              <div className="ac-dropdown" role="dialog" aria-label="Filters">
                <div className="ac-field">
                  <label>Group</label>
                  <MultiSelect options={groupOptions} value={filters.group} onChange={setGroupFilter} allLabel="All groups" ariaLabel="Groups" />
                </div>
                <div className="ac-field">
                  <label>Customer</label>
                  <MultiSelect options={customerOptions} value={filters.customer} onChange={setCustomerFilter} allLabel="All customers" ariaLabel="Customers" />
                </div>
                <div className="ac-field">
                  <label>Site</label>
                  <MultiSelect options={siteOptions} value={filters.site} onChange={setFilter("site")} allLabel="All sites" ariaLabel="Sites" />
                </div>
                <div className="ac-field">
                  <label>Invoice status</label>
                  <MultiSelect options={STATUS_SLICES.map((sl) => ({ value: sl.key, label: sl.name }))} value={filters.status}
                    onChange={setFilter("status")} allLabel="All statuses" ariaLabel="Invoice status" />
                </div>
                <div className="ac-field">
                  <label>Payment mode</label>
                  <MultiSelect options={PAYMENT_MODES.map(([v, l]) => ({ value: v, label: l }))} value={filters.mode}
                    onChange={setFilter("mode")} allLabel="All modes" ariaLabel="Payment mode" />
                </div>
                <div className="ac-actions" style={{ justifyContent: "flex-end" }}>
                  <button type="button" className="ac-btn" disabled={!canReset}
                    onClick={() => { setFilters(EMPTY_FILTERS); setRange(null); }}>
                    Reset
                  </button>
                  <button type="button" className="ac-btn ac-btn-primary" onClick={() => setShowFilters(false)}>Done</button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <DataError error={error} onRetry={reload} />

      <div className="ac-kpis">
        {kpis.map((k) => (
          <div key={k.label} className={`ac-kpi ${k.key}${k.to || k.details ? " ac-kpi-link" : ""}`}
            {...(k.to ? { role: "link", tabIndex: 0, onClick: () => navigate(k.to, { state: { tab: k.tab } }), onKeyDown: (e) => e.key === "Enter" && navigate(k.to, { state: { tab: k.tab } }) } : {})}
            {...(k.details ? { role: "button", tabIndex: 0, title: `View ${k.label.toLowerCase()}`, onClick: () => setTileOpen(k.label), onKeyDown: (e) => e.key === "Enter" && setTileOpen(k.label) } : {})}>
            <span className="ac-kpi-icon" aria-hidden="true"><k.icon /></span>
            <div className="ac-kpi-label">{k.label}</div>
            <div className="ac-kpi-value">{loading ? <Skeleton width="60%" height={26} /> : hasData || k.to ? k.value : "—"}</div>
            <div className="ac-kpi-note">{k.note}</div>
          </div>
        ))}
      </div>

      <div className="ac-buckets">
        {buckets.map((b) => (
          <div key={b.key} className={`ac-card ac-bucket ${b.tone}`}>
            <div className="ac-bucket-head">
              <span className="ac-bucket-tag">{b.tag}</span>
              <span className="ac-bucket-range">{b.range}</span>
              <span className="ac-bucket-share">{outstandingTotal ? `${Math.round((b.amount / outstandingTotal) * 100)}% of outstanding` : ""}</span>
            </div>
            <div className="ac-bucket-total">
              {loading ? <Skeleton width="55%" height={28} /> : <strong>{money(b.amount)}</strong>}
              <span>{b.count} invoice{b.count === 1 ? "" : "s"} · {b.customers.length} customer{b.customers.length === 1 ? "" : "s"}</span>
            </div>
            <ol className="ac-bucket-list">
              {b.customers.length ? b.customers.slice(0, BUCKET_PREVIEW).map((c, idx) => (
                <li key={c.id}>
                  {/* Opens Customer Outstanding on just this customer, with their invoices expanded. */}
                  <button type="button" className="ac-bucket-row" title={`Open ${c.customer}`}
                    onClick={() => navigate("/accountant/payments/customer-outstanding", { state: { customer: c.id } })}>
                    <span className="ac-bucket-rank">{idx + 1}</span>
                    <span className="ac-bucket-main">
                      <strong title={c.customer}>{c.customer}</strong>
                      <span className="ac-bucket-sub">
                        {c.invoices} invoice{c.invoices === 1 ? "" : "s"}
                        <span className="ac-bucket-bar"><span style={{ width: `${b.amount ? Math.max(4, (c.amount / b.amount) * 100) : 0}%` }} /></span>
                      </span>
                    </span>
                    <span className="ac-bucket-amt">{money(c.amount)}</span>
                  </button>
                </li>
              )) : <li className="ac-bucket-empty">{loading ? <BrandLoader variant="inline" label="Loading" /> : "Nothing in this bucket"}</li>}
            </ol>
            {b.customers.length > BUCKET_PREVIEW && (
              <button type="button" className="ac-bucket-more" onClick={() => navigate("/accountant/payments/customer-outstanding", { state: { bucket: b.key } })}>
                View all {b.customers.length} customers →
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="ac-row-2">
        <div className="ac-card">
          <h3 className="ac-card-title"><FiBarChart2 className="ac-title-icon" />Invoice &amp; Collection Trend</h3>
          <div style={{ height: 240 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trend} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="month" tickLine={false} />
                <YAxis
                  tickFormatter={lakhs}
                  tickLine={false}
                  axisLine={false}
                  {...(hasTrend ? {} : { domain: [0, 2000000], ticks: EMPTY_TICKS })}
                />
                {hasTrend && <Tooltip formatter={(v) => money(v)} />}
                <Legend verticalAlign="top" align="right" height={32} iconType="square" itemSorter={null} />
                <Bar dataKey="invoiced" name="Invoiced" fill="#2563eb" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="collected" name="Collected" fill="#16a34a" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="ac-card">
          <h3 className="ac-card-title"><FiPieChart className="ac-title-icon" />Payment Status</h3>
          <div className="ac-donut-wrap">
            <div style={{ width: 150, height: 150, position: "relative" }}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={statusTotal ? paymentStatus.filter((p) => p.value > 0) : [{ name: "None", value: 1 }]}
                    dataKey="value"
                    innerRadius={48}
                    outerRadius={70}
                    paddingAngle={0}
                    stroke="none"
                    isAnimationActive={false}
                  >
                    {statusTotal
                      ? paymentStatus.filter((p) => p.value > 0).map((p) => <Cell key={p.key} fill={p.color} />)
                      : <Cell fill="#e5e7eb" />}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
                <strong style={{ fontSize: 20 }}>{statusTotal}</strong>
                <span style={{ fontSize: 11, color: "#64748b" }}>Invoices</span>
              </div>
            </div>
            <div className="ac-legend">
              {paymentStatus.map((p) => (
                <div key={p.key}>
                  <span className="dot" style={{ background: p.color }} />
                  {p.name} ({p.value}{statusTotal ? `, ${((p.value / statusTotal) * 100).toFixed(1)}%` : ""})
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="ac-card">
          <div className="ac-card-head">
            <h3 className="ac-card-title"><FiCheckSquare className="ac-title-icon" />Today's Follow-ups</h3>
            <button type="button" className="ac-link" onClick={() => navigate("/accountant/tasks", { state: { tab: "ALL" } })}>{viewAllLabel(dueFollowUps)}</button>
          </div>
          {todayFollowUps.length ? (
            <ul className="ac-fu-list">
              {todayFollowUps.map((f) => {
                const { amount, line } = followUpAmount(f);
                return (
                  <li key={f.id}>
                    <button type="button" onClick={() => navigate(`/accountant/follow-ups/${f.id}`)}>
                      <span className={`ac-fu-list-icon${f.display_status === "OVERDUE" ? " late" : ""}`} aria-hidden="true"><FiBell /></span>
                      <span className="ac-fu-list-main">
                        {/* No customer name found: the reminder's title without its "Payment Reminder - " prefix. */}
                        <strong>{f.customer_name || f.title.replace(/^Payment Reminder\s*-\s*/i, "")}</strong>
                        <span>{amount > 0 ? `${money(amount)} · ${line}` : line}</span>
                      </span>
                      <span className="ac-fu-list-side">
                        <span>{f.display_status === "OVERDUE" ? showDate(f.due_date) : showDue(f.due_date, f.due_time).split(", ").pop()}</span>
                        <Badge value={f.display_status} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="ac-empty" style={{ padding: "24px 8px" }}>{loading ? <BrandLoader variant="inline" label="Loading follow-ups" /> : "No follow-ups due today"}</p>
          )}
        </div>
      </div>

      <div className="ac-row-2b">
        <div className="ac-card">
          <div className="ac-card-head">
            <h3 className="ac-card-title"><FiUsers className="ac-title-icon" />Top Outstanding Customers</h3>
            <button type="button" className="ac-link" onClick={() => navigate("/accountant/payments/customer-outstanding")}>{viewAllLabel(topOutstandingAll)}</button>
          </div>
          <div className="ac-table-wrap">
            <table className="ac-table ac-stack">
              <thead>
                <tr><th>Customer</th><th className="ac-num">Total Invoiced</th><th className="ac-num">Paid</th><th className="ac-num">Outstanding</th><th className="ac-num">Days Overdue</th></tr>
              </thead>
              <tbody>
                {topOutstanding.length ? topOutstanding.map((c) => (
                  <tr key={c.id}>
                    <td>{c.customer}</td><td className="ac-num">{money(c.total)}</td><td className="ac-num">{money(c.paid)}</td>
                    <td className="ac-num" style={{ color: "#dc2626", fontWeight: 600 }}>{money(c.outstanding)}</td>
                    <td className="ac-num">{c.days_overdue || "—"}</td>
                  </tr>
                )) : <EmptyRow cols={5} loading={loading} text="No outstanding customers" />}
              </tbody>
            </table>
          </div>
        </div>

        <div className="ac-card">
          <div className="ac-card-head">
            <h3 className="ac-card-title"><FiCreditCard className="ac-title-icon" />Recent Payments</h3>
            <button type="button" className="ac-link" onClick={() => navigate("/accountant/payments/list")}>{viewAllLabel(recentPaymentsAll)}</button>
          </div>
          <div className="ac-table-wrap">
            <table className="ac-table ac-stack">
              <thead>
                <tr><th>Date</th><th>Customer</th><th>Payment No</th><th className="ac-num">Amount</th><th>Mode</th></tr>
              </thead>
              <tbody>
                {recentPayments.length ? recentPayments.map((p) => (
                  <tr key={p.id}>
                    <td>{showDate(p.date)}</td><td>{p.customer}</td><td>{p.payment_no}</td><td className="ac-num">{money(p.amount)}</td>
                    <td>{MODE_LABEL[p.mode] || p.mode}</td>
                  </tr>
                )) : <EmptyRow cols={5} loading={loading} text="No payments yet" />}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
