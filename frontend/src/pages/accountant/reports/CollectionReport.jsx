import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { FiAlertTriangle, FiArrowLeft, FiTarget } from "react-icons/fi";
import DateInput from "../../../components/accountant/DateInput";
import { DataError, EmptyRow, Skeleton } from "../ui";
import { money } from "../format";
import { showDate, todayYmd, useAccountantData } from "../data";
import { BUSINESSES, useBusiness } from "../business";
import {
  PRESETS, addMonths, buildCollectionReport, downloadReportPdf, downloadReportXlsx, fetchCollectionDetails, fetchExecutives, fetchMonthEnd, fetchTargets,
  monthEndFor, monthEndTrend, monthEndWindow,
  longDate, modeLabel, monthOf, presetRange, short,
} from "./reportData";
import { DownloadButtons } from "../../reports/reportParts";
import "../../reports/ReportsHub.css";
import "./reports.css";

// Rows each list shows on the report; "View all" opens the full page.
const PREVIEW = 5;

const lakhs = (v) => (v === 0 ? "0" : `${Number((v / 100000).toFixed(1))}L`);

const STATUS_CHIP = {
  ACHIEVED: { text: "Achieved", cls: "green" },
  MISSED: { text: "Missed", cls: "red" },
  BEHIND: { text: "Behind", cls: "red" },
  ON_TRACK: { text: "On track", cls: "green" },
  NONE: { text: "No target", cls: "grey" },
};

// Opened two ways:
//   Accountant Panel  /accountant/reports/collection            (the Collection Executive)
//   Admin Panel       /admin/reports/collection-executives      (admin=true, from the Team reports hub)
// In the Admin Panel the Accountant Panel pages cannot be opened, so "View all" shows the full list
// here instead, and the Pest Control / Deep Clean switch sits on this page (the admin header has none).
export default function CollectionReport({ admin = false }) {
  const navigate = useNavigate();
  const { invoices, payments, business, loading, error, reload } = useAccountantData();
  const [, setBusiness] = useBusiness();
  const targetsPath = admin ? "/admin/reports/collection-executives/targets" : "/accountant/reports/targets";
  // Admin Panel only: which lists are opened in full ("payments", "customers", "uploads", "bucket-<key>").
  const [showAll, setShowAll] = useState({});
  const toggleAll = (key) => setShowAll((s) => ({ ...s, [key]: !s[key] }));
  const rowsOf = (key, list, preview = PREVIEW) => (showAll[key] ? list : list.slice(0, preview));

  const [preset, setPreset] = useState("month");
  const [range, setRange] = useState(() => presetRange("month"));
  const [executiveId, setExecutiveId] = useState("");
  const { from, to } = range;
  const validRange = Boolean(from && to && from <= to);

  // Extras from /api/reports: which invoices the payments paid, invoices added, uploads (per date range).
  // Kept with the dates it was loaded for, so a change of dates shows as loading until the new answer arrives.
  const detailsKey = `${from}|${to}`;
  const [loaded, setLoaded] = useState({ key: "", data: null, error: "" });
  useEffect(() => {
    if (!validRange) return undefined;
    let live = true;
    fetchCollectionDetails(from, to)
      .then((data) => { if (live) setLoaded({ key: `${from}|${to}`, data, error: "" }); })
      .catch((e) => { if (live) setLoaded({ key: `${from}|${to}`, data: null, error: e.message || "Could not load the report details" }); });
    return () => { live = false; };
  }, [from, to, validRange]);
  const current = loaded.key === detailsKey;
  const details = current ? loaded.data : null;
  const detailsError = current ? loaded.error : "";
  const detailsLoading = validRange && !current;

  // Targets for the 6-month chart and the chosen dates.
  const targetFrom = validRange ? [addMonths(monthOf(to), -5), monthOf(from)].sort()[0] : "";
  const targetTo = validRange ? monthOf(to) : "";
  const [targets, setTargets] = useState([]);
  const [targetsError, setTargetsError] = useState("");
  useEffect(() => {
    if (!targetFrom || !targetTo) return undefined;
    let live = true;
    fetchTargets(targetFrom, targetTo)
      .then((rows) => { if (live) { setTargets(rows); setTargetsError(""); } })
      .catch((e) => { if (live) { setTargets([]); setTargetsError(e.message || "Could not load the targets"); } });
    return () => { live = false; };
  }, [targetFrom, targetTo]);

  const [executives, setExecutives] = useState([]);
  useEffect(() => {
    fetchExecutives().then(setExecutives).catch(() => setExecutives([]));
  }, []);

  const today = todayYmd();
  const r = useMemo(
    () => (validRange ? buildCollectionReport({ invoices, payments, details, targets, business, executiveId, from, to, today }) : null),
    [invoices, payments, details, targets, business, executiveId, from, to, today, validRange]
  );

  // Month-end snapshots: the 6-month trend, and the saved figures for a finished month's To date.
  const meWindow = validRange ? monthEndWindow(to, today) : null;
  const [monthEndRows, setMonthEndRows] = useState([]);
  useEffect(() => {
    if (!meWindow) return undefined;
    let live = true;
    const fromM = [meWindow.from, monthOf(to)].sort()[0];
    const toM = [meWindow.to, monthOf(to)].sort()[1];
    fetchMonthEnd(fromM, toM).then((rows) => { if (live) setMonthEndRows(rows); }).catch(() => { if (live) setMonthEndRows([]); });
    return () => { live = false; };
  }, [meWindow?.from, meWindow?.to, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const trend = meWindow ? monthEndTrend(monthEndRows, business, meWindow) : [];
  const snapshot = validRange ? monthEndFor(monthEndRows, business, to, today) : null;

  // Each list shows its first rows here; "View all" opens the full page.
  const uploadRows = r
    ? [
      ...r.imports.map((f) => ({ ...f, key: f.id, source: "EXCEL" })),
      ...(r.manual.length ? [{ key: "manual", source: "MANUAL", total_rows: r.manual.length, added: r.manual.length, error_rows: 0, value: r.manual.reduce((s, x) => s + x.invoice.invoice_amount, 0) }] : []),
    ]
    : [];

  const busy = loading || detailsLoading;
  const businessLabel = BUSINESSES.find((b) => b.key === business)?.label || business;
  const executiveLabel = executiveId ? executives.find((e) => String(e.id) === executiveId)?.name || "—" : "All executives";

  function choosePreset(key) {
    setPreset(key);
    setRange(presetRange(key));
  }
  const setDate = (key) => (v) => {
    setPreset("custom");
    setRange((cur) => ({ ...cur, [key]: v }));
  };

  const chip = STATUS_CHIP[r?.status || "NONE"];
  const gaugePct = r?.achievement == null ? 0 : Math.min(1, r.achievement);

  return (
    <div className="ac-page ac-cr">
      <div className="rh-head rp-head ac-cr-head">
        <div>
          {admin && (
            <button type="button" className="rh-back" onClick={() => navigate("/admin/reports")}>
              <FiArrowLeft aria-hidden="true" /> All reports
            </button>
          )}
          <h2>Collection Report</h2>
          <p className="rh-sub">
            {businessLabel} · {executiveLabel} · {validRange ? `${longDate(from)} – ${longDate(to)}` : "choose the dates"}
          </p>
        </div>
        <div className="ac-cr-actions">
          <DownloadButtons disabled={!r || busy}
            onDownload={(format) => (format === "pdf" ? downloadReportPdf(r, { businessLabel, executiveLabel }) : downloadReportXlsx(r, { businessLabel, executiveLabel }))} />
          <button type="button" className="ac-cr-targets" onClick={() => navigate(targetsPath)}>
            <FiTarget aria-hidden="true" /> Set Targets
          </button>
        </div>
      </div>

      <div className="ac-card ac-cr-filters">
        <div className="ac-cr-chips">
          {PRESETS.map((p) => (
            <button key={p.key} type="button" className={`ac-cr-chip${preset === p.key ? " on" : ""}`} onClick={() => choosePreset(p.key)}>{p.label}</button>
          ))}
          <span className={`ac-cr-chip static${preset === "custom" ? " on" : ""}`}>Custom</span>
        </div>
        <div className="ac-cr-fields">
          {admin && <BusinessSwitch value={business} onChange={setBusiness} />}
          <div className="ac-date-field"><span>From</span><DateInput value={from} onChange={setDate("from")} ariaLabel="From date" /></div>
          <div className="ac-date-field"><span>To</span><DateInput value={to} onChange={setDate("to")} ariaLabel="To date" /></div>
          <select className="ac-select" value={executiveId} onChange={(e) => setExecutiveId(e.target.value)} aria-label="Collection executive">
            <option value="">All executives</option>
            {executives.map((e) => <option key={e.id} value={String(e.id)}>{e.name}</option>)}
          </select>
        </div>
      </div>

      {!validRange && <div className="ac-cr-note warn">The From date must be on or before the To date.</div>}
      <DataError error={error || detailsError} onRetry={reload} />
      {targetsError && <div className="ac-cr-note warn">{targetsError}</div>}

      {r && (
        <>
          <div className="ac-kpis ac-cr-kpis">
            <Kpi tone="slate" label="Target" value={r.target ? short(r.target) : "—"} note={r.target ? (r.prorated ? "part-month, prorated" : "for these dates") : "not set"} busy={busy} />
            <Kpi tone="green" label="Collected" value={short(r.collected)} note={`${r.paymentRows.length} payment${r.paymentRows.length === 1 ? "" : "s"}`} busy={busy} />
            <Kpi tone="purple" label="Achievement" value={r.achievement == null ? "—" : `${(r.achievement * 100).toFixed(1)}%`} note={r.target ? (r.shortfall ? `short by ${short(r.shortfall)}` : "target reached") : "no target"} busy={busy} />
            <Kpi tone="orange" label="Outstanding" value={short(r.outstanding)} note={`${r.openCount} open invoices · ${r.historic ? `as on ${longDate(r.asOf)}` : "today"}`} busy={busy} />
            <Kpi tone="red" label="Overdue" value={short(r.overdue)} note={`${r.overdueCount} invoices past due`} busy={busy} />
            <Kpi tone="blue" label="Invoices Added" value={r.added.length} note={`${short(r.addedValue)} · ${r.imports.length} Excel file${r.imports.length === 1 ? "" : "s"}`} busy={busy} />
            <Kpi tone="teal" label="Customers Paid" value={r.customersPaid} note={`of ${r.customersWithDues} with dues`} busy={busy} />
          </div>

          {/* Pending by age bucket: overdue invoices as on the To date (today for a range up to today), oldest first. */}
          <div className="ac-card">
            <div className="ac-card-head">
              <h3 className="ac-card-title">Overdue Ageing</h3>
              <span className="ac-sub">{short(r.overdue)} overdue as on {longDate(r.asOf)} · {r.overdueCount} invoices · days past the due date</span>
            </div>
            {/* A finished month's To date: compare with the figures saved at that month-end. */}
            {snapshot && !busy && (
              <MonthEndLine snapshot={snapshot} outstanding={r.outstanding} />
            )}
            {r.overdue > 0 ? (
              <>
                <div className="ac-cr-stack">
                  {r.buckets.filter((b) => b.amount > 0).map((b) => (
                    <span key={b.key} style={{ width: `${b.share * 100}%`, background: b.color }} title={`${b.name} (${b.range}): ${money(b.amount)}`}>
                      {b.share >= 0.08 ? `${b.name} · ${Math.round(b.share * 100)}%` : b.share >= 0.04 ? `${Math.round(b.share * 100)}%` : ""}
                    </span>
                  ))}
                </div>
                <div className="ac-cr-stack-legend"><span>◀ Oldest (hardest to collect)</span><span>Newest ▶</span></div>
              </>
            ) : null}
            <div className="ac-cr-buckets">
              {r.buckets.map((b) => (
                <div key={b.key} className="ac-cr-bucket" style={{ "--c": b.color, "--s": b.soft }}>
                  <div className="ac-cr-bucket-head"><div><strong>{b.name}</strong><div className="ac-cr-bucket-range">{b.range} overdue</div></div><span>{Math.round(b.share * 100)}% of total overdue</span></div>
                  <div className="ac-cr-bucket-amt">{busy ? <Skeleton width="60%" height={24} /> : short(b.amount)}</div>
                  <div className="ac-sub">{b.count} invoice{b.count === 1 ? "" : "s"} · {b.customers.length} customer{b.customers.length === 1 ? "" : "s"}</div>
                  <div className="ac-cr-recovered"><span>Collected this period</span><b>{money(b.recovered)}</b></div>
                  <ul>
                    {b.customers.length ? b.customers.slice(0, 3).map((c) => (
                      <li key={c.name}><span title={c.name}>{c.name}</span><span>{short(c.amount)}</span></li>
                    )) : <li className="ac-cr-empty">Nothing in this bucket</li>}
                  </ul>
                  {b.customers.length > 3 && admin && (
                    // Admin Panel: opens the Bucket Details page, carrying the report's dates and executive.
                    <button type="button" className="ac-link"
                      onClick={() => navigate(`/admin/reports/collection-executives/buckets/${b.slug}?${new URLSearchParams({ from, to, ...(executiveId ? { exec: executiveId } : {}) })}`)}>
                      View all {b.customers.length} customers →
                    </button>
                  )}
                  {b.customers.length > 3 && !admin && (
                    // Opens Customer Outstanding showing only this bucket's customers and invoices.
                    <button type="button" className="ac-link"
                      onClick={() => navigate("/accountant/payments/customer-outstanding", {
                        state: { ageRange: { min: b.min, max: Number.isFinite(b.max) ? b.max : null, name: b.name, range: b.range, tone: b.tone } },
                      })}>
                      View all {b.customers.length} customers →
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="ac-cr-row ac-cr-row-a">
            <div className="ac-card">
              <div className="ac-card-head">
                <h3 className="ac-card-title">Target vs Collection — last 6 months</h3>
                <span className="ac-sub">Red: below target</span>
              </div>
              <div style={{ height: 260 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={r.trend} margin={{ top: 18, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" tickLine={false} />
                    <YAxis tickFormatter={lakhs} tickLine={false} axisLine={false} />
                    <Tooltip formatter={(v) => money(v)} />
                    <Legend verticalAlign="top" align="right" height={28} iconType="square" />
                    <Bar dataKey="target" name="Target" fill="#cbd5e1" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="collected" name="Collected" fill="#2563eb" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                      {r.trend.map((t) => <Cell key={t.month} fill={t.below ? "#dc2626" : "#2563eb"} />)}
                      <LabelList dataKey="pct" position="top" formatter={(v) => (v == null ? "" : `${v}%`)} style={{ fontSize: 11, fill: "#334155", fontWeight: 600 }} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="ac-card ac-cr-progress">
              <div className="ac-card-head">
                <h3 className="ac-card-title">Target Progress</h3>
                <span className={`ac-cr-status ${chip.cls}`}>{chip.text}</span>
              </div>
              <svg viewBox="0 0 200 115" className="ac-cr-gauge" role="img" aria-label={`Achievement ${r.achievement == null ? "not available" : `${Math.round(r.achievement * 100)}%`}`}>
                <path d="M15 100 A85 85 0 0 1 185 100" fill="none" stroke="#eef2f7" strokeWidth="18" strokeLinecap="round" />
                {gaugePct > 0 && (
                  <path d="M15 100 A85 85 0 0 1 185 100" fill="none" stroke={r.status === "ACHIEVED" ? "#16a34a" : "#2563eb"} strokeWidth="18" strokeLinecap="round"
                    strokeDasharray={`${gaugePct * 267} 267`} />
                )}
                <text x="100" y="86" textAnchor="middle" fontSize="26" fontWeight="700" fill="#0f172a">
                  {r.achievement == null ? "—" : `${(r.achievement * 100).toFixed(1)}%`}
                </text>
                <text x="100" y="105" textAnchor="middle" fontSize="11" fill="#64748b">
                  {short(r.collected)} of {r.target ? short(r.target) : "no target"}
                </text>
              </svg>
              <div className="ac-cr-stats">
                <Stat label="Shortfall" value={r.target ? money(r.shortfall) : "—"} tone={r.shortfall ? "bad" : "ok"} />
                <Stat label="Avg per day so far" value={money(r.avgPerDay)} />
                <Stat label={r.remainingDays ? `Needed per day (${r.remainingDays} left)` : "Days left"} value={r.remainingDays ? (r.target ? money(r.neededPerDay) : "—") : "0"} tone={r.neededPerDay > r.avgPerDay ? "warn" : ""} />
                <Stat label="Best day" value={r.bestDay ? `${short(r.bestDay[1])} · ${showDate(r.bestDay[0])}` : "—"} tone="ok" />
              </div>
            </div>
          </div>

          {/* Outstanding and overdue as saved at each month-end (collection_month_end). */}
          <div className="ac-card">
            <div className="ac-card-head">
              <h3 className="ac-card-title">Month-end Outstanding — last 6 months</h3>
              <span className="ac-sub">as saved at each month-end · {businessLabel} · all customers</span>
            </div>
            {trend.some((t) => t.outstanding != null) ? (
              <>
                <div style={{ height: 230 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={trend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="label" tickLine={false} />
                      <YAxis tickFormatter={lakhs} tickLine={false} axisLine={false} />
                      <Tooltip formatter={(v) => (v == null ? "not saved" : money(v))}
                        labelFormatter={(l, p) => { const s = p?.[0]?.payload?.source; return s === "REBUILT" ? `${l} (rebuilt)` : s ? `${l} (saved ${p[0].payload.saved_at})` : l; }} />
                      <Legend verticalAlign="top" align="right" height={28} iconType="square" />
                      <Bar dataKey="outstanding" name="Outstanding" fill="#f59e0b" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      <Bar dataKey="overdue" name="Overdue" fill="#dc2626" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                {trend.some((t) => t.source === "REBUILT") && (
                  <p className="ac-sub" style={{ fontSize: 12, margin: "6px 0 0" }}>
                    Months before the month-end save started are rebuilt from payment dates; months after it are the figures saved at that month-end.
                  </p>
                )}
              </>
            ) : (
              <p className="ac-sub">No month-end figures saved yet. They are saved on the 1st of every month.</p>
            )}
          </div>

          <div className="ac-cr-row ac-cr-row-b">
            <div className="ac-card">
              <div className="ac-card-head">
                <h3 className="ac-card-title ac-title-icon"><FiAlertTriangle /> Attention Required</h3>
                <span className="ac-sub">worked out from these dates</span>
              </div>
              {busy ? <Skeleton height={120} /> : r.pains.map((p) => (
                <div key={p.title} className={`ac-cr-pain ${p.tone}`}>
                  <span className="ac-cr-pain-ic" aria-hidden="true">{p.icon}</span>
                  <div><div className="ac-cr-pain-t">{p.title}</div><div className="ac-cr-pain-d">{p.text}</div></div>
                </div>
              ))}
            </div>

            {/* "Collection by Invoice Age" was removed: each bucket card already shows "Collected this period". */}
            <div className="ac-card">
              <h3 className="ac-card-title">Activity Summary</h3>
              <div className="ac-cr-stats">
                <Stat label="Payments recorded" value={r.paymentRows.length} />
                <Stat label="Invoices paid against" value={r.invoicesPaidAgainst} />
                <Stat label="Excel uploads" value={r.imports.length} />
                <Stat label="Manual invoices" value={r.manual.length} />
              </div>
            </div>
          </div>

          <div className="ac-card">
            <div className="ac-card-head">
              <h3 className="ac-card-title">Payments Received: who paid, when, how much</h3>
              <span className="ac-sub">{r.paymentRows.length} payment{r.paymentRows.length === 1 ? "" : "s"} · {money(r.collected)}</span>
            </div>
            <div className="ac-table-wrap">
              <table className="ac-table ac-stack">
                <thead>
                  <tr><th>Date</th><th>Payment No</th><th>Customer</th><th>Mode</th><th>Reference</th><th>Invoices Paid</th><th className="ac-num">Amount</th><th>Recorded By</th></tr>
                </thead>
                <tbody>
                  {r.paymentRows.length ? rowsOf("payments", r.paymentRows).map((p) => (
                    <tr key={p.id}>
                      <td>{showDate(p.payment_date)}</td>
                      <td>{p.payment_number}</td>
                      <td>{p.customer_name}</td>
                      <td><span className={`ac-cr-mode m-${String(p.payment_mode).toLowerCase()}`}>{modeLabel(p.payment_mode)}</span></td>
                      <td className="ac-sub">{p.reference_number || "—"}</td>
                      <td>{p.invoices.length ? p.invoices.join(", ") : <span className="ac-sub">not on any invoice</span>}</td>
                      <td className="ac-num"><strong>{money(p.received_amount)}</strong></td>
                      <td>{p.created_by || "—"}</td>
                    </tr>
                  )) : <EmptyRow cols={8} loading={busy} text="No payments in these dates" />}
                </tbody>
              </table>
            </div>
            <ViewAll total={r.paymentRows.length} what="payments" expanded={admin && showAll.payments}
              onClick={() => (admin ? toggleAll("payments") : navigate("/accountant/payments/list", { state: { from, to } }))} />
          </div>

          <div className="ac-cr-row ac-cr-row-c">
            <div className="ac-card">
              <div className="ac-card-head">
                <h3 className="ac-card-title">Customer-wise Summary</h3>
                <span className="ac-sub">collected in the dates · outstanding {r.historic ? `as on ${longDate(r.asOf)}` : "today"}</span>
              </div>
              <div className="ac-table-wrap">
                <table className="ac-table ac-stack">
                  <thead>
                    <tr><th>Customer</th><th className="ac-num">Collected</th><th className="ac-num">Outstanding</th><th>Last Paid</th><th className="ac-num">Oldest Due</th></tr>
                  </thead>
                  <tbody>
                    {r.customers.length ? r.customers.slice(0, PREVIEW).map((c) => (
                      <tr key={c.key}>
                        <td>{c.name}</td>
                        <td className={`ac-num ${c.collected ? "ac-cr-ok" : "ac-sub"}`}>{money(c.collected)}</td>
                        <td className="ac-num">{money(c.outstanding)}</td>
                        <td>{c.lastPaid ? showDate(c.lastPaid) : <span className="ac-cr-bad">never</span>}</td>
                        <td className={`ac-num ${c.oldestDays > 90 ? "ac-cr-bad" : c.oldestDays > 30 ? "ac-cr-warn" : ""}`}>{c.oldestDays ? `${c.oldestDays} d` : "—"}</td>
                      </tr>
                    )) : <EmptyRow cols={5} loading={busy} text="No customers to show" />}
                  </tbody>
                </table>
              </div>
              {/* Admin Panel: the Customer-wise Summary page, with the report's dates and executive. */}
              <ViewAll total={r.customers.length} what="customers"
                onClick={() => navigate(admin
                  ? `/admin/reports/collection-executives/customers?${new URLSearchParams({ from, to, ...(executiveId ? { exec: executiveId } : {}) })}`
                  : "/accountant/payments/customer-outstanding")} />
            </div>

            <div className="ac-card">
              <div className="ac-card-head">
                <h3 className="ac-card-title">Invoice Upload Log</h3>
                <span className="ac-sub">{r.added.length} invoice{r.added.length === 1 ? "" : "s"} added · {money(r.addedValue)}</span>
              </div>
              <div className="ac-table-wrap">
                <table className="ac-table ac-stack">
                  <thead>
                    <tr><th>Date</th><th>Source</th><th className="ac-num">Rows</th><th className="ac-num">Added</th><th className="ac-num">Errors</th><th className="ac-num">Value</th></tr>
                  </thead>
                  <tbody>
                    {uploadRows.length ? rowsOf("uploads", uploadRows).map((f) => (
                      <tr key={f.key}>
                        <td>{f.source === "EXCEL" ? showDate(f.created_date) : "—"}</td>
                        <td title={f.created_by_name ? `Uploaded by ${f.created_by_name}` : undefined}>
                          {f.source === "EXCEL" ? <>Excel · {f.file_name}{f.status !== "CONFIRMED" && <span className="ac-sub"> ({String(f.status).toLowerCase()})</span>}</> : "Manual entry"}
                        </td>
                        <td className="ac-num">{f.total_rows}</td>
                        <td className="ac-num ac-cr-ok">{f.added}</td>
                        <td className={`ac-num ${f.error_rows ? "ac-cr-bad" : ""}`}>{f.error_rows}</td>
                        <td className="ac-num">{money(f.value)}</td>
                      </tr>
                    )) : <EmptyRow cols={6} loading={busy} text="No invoices added in these dates" />}
                  </tbody>
                </table>
              </div>
              <ViewAll total={uploadRows.length} what="uploads" expanded={admin && showAll.uploads}
                onClick={() => (admin ? toggleAll("uploads") : navigate("/accountant/invoices/upload"))} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Kpi({ tone, label, value, note, busy }) {
  return (
    <div className={`ac-kpi ac-cr-kpi ${tone}`}>
      <div className="ac-kpi-label">{label}</div>
      <div className="ac-kpi-value">{busy ? <Skeleton width="60%" height={24} /> : value}</div>
      <div className="ac-kpi-note">{note}</div>
    </div>
  );
}

// "Month-end snapshot (saved 01 Feb 2026 00:10): ₹65.5L — matches ✓" under Overdue Ageing, for a
// finished month's To date. A difference means invoices or payments of that month changed afterwards
// (or, for a branch user, that the snapshot counts all customers).
function MonthEndLine({ snapshot, outstanding }) {
  const diff = Math.round(outstanding - snapshot.outstanding);
  const when = snapshot.source === "REBUILT" ? "rebuilt from payment dates" : `saved ${snapshot.saved_at}`;
  return (
    <div className={`ac-cr-note ${Math.abs(diff) <= 1 ? "ok" : "warn"}`} style={{ margin: "0 0 12px" }}>
      Month-end snapshot ({when}): <strong>{money(snapshot.outstanding)}</strong> outstanding, {money(snapshot.overdue)} overdue
      {Math.abs(diff) <= 1
        ? " — matches ✓"
        : ` — ${money(Math.abs(diff))} ${diff > 0 ? "more" : "less"} now (invoices or payments of that month changed after month-end)`}
    </div>
  );
}

// "Showing 6 of 233 · View all →" under a list, only when there is more than fits.
// With expanded (Admin Panel, list opened in full) it offers "Show less" instead.
function ViewAll({ total, what, onClick, expanded = false }) {
  if (total <= PREVIEW) return null;
  return (
    <div className="ac-cr-viewall">
      <span className="ac-sub">Showing {expanded ? total : PREVIEW} of {total} {what}</span>
      <button type="button" className="ac-btn" onClick={onClick}>{expanded ? "Show less ↑" : "View all →"}</button>
    </div>
  );
}

// Pest Control / Deep Clean, for the Admin Panel (the Accountant Panel has this switch in its header).
export function BusinessSwitch({ value, onChange, disabled = false }) {
  return (
    <div className="ac-cr-switch" role="group" aria-label="Business">
      {BUSINESSES.map((b) => (
        <button key={b.key} type="button" className={value === b.key ? "on" : ""} aria-pressed={value === b.key} disabled={disabled} onClick={() => onChange(b.key)}>
          {b.label}
        </button>
      ))}
    </div>
  );
}

function Stat({ label, value, tone = "" }) {
  return (
    <div className="ac-cr-stat">
      <div className="ac-cr-stat-k">{label}</div>
      <div className={`ac-cr-stat-v ${tone}`}>{value}</div>
    </div>
  );
}
