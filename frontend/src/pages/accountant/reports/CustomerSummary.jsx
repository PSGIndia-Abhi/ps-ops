import { Fragment, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FiArrowLeft, FiChevronDown, FiChevronRight, FiDownload, FiSearch, FiUsers } from "react-icons/fi";
import { DataError, EmptyRow, Pager, Skeleton } from "../ui";
import { money } from "../format";
import { nameKey, showDate, todayYmd, useAccountantData, usePaged } from "../data";
import { BUSINESSES, useBusiness } from "../business";
import { BusinessSwitch } from "./CollectionReport";
import { buildCollectionReport, downloadCustomersXlsx, fetchCollectionDetails, longDate, modeLabel, presetRange, short } from "./reportData";
import "./reports.css";

const PAGE_SIZE = 25;
const SORTS = [
  ["OUTSTANDING", "Highest outstanding"],
  ["COLLECTED", "Highest collected"],
  ["OVERDUE", "Highest overdue"],
  ["OLDEST", "Oldest due"],
  ["NAME", "Customer name"],
];
const compare = {
  OUTSTANDING: (a, b) => b.outstanding - a.outstanding,
  COLLECTED: (a, b) => b.collected - a.collected || b.outstanding - a.outstanding,
  OVERDUE: (a, b) => b.overdue - a.overdue,
  OLDEST: (a, b) => b.oldestDays - a.oldestDays,
  NAME: (a, b) => a.name.localeCompare(b.name),
};
const SHOW = [
  ["", "All customers"],
  ["PAID", "Paid in these dates"],
  ["NOT_PAID", "Overdue, paid nothing"],
];

// Admin Panel > Reports > Collection Executive > Customer-wise Summary > "View all":
// every customer, collected in the report's dates and outstanding today, with their invoices
// and payments. /admin/reports/collection-executives/customers?from=&to=&exec=
// The numbers come from the same buildCollectionReport() as the report, so they always match it.
export default function CustomerSummary() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  // The report's dates; opened without them (typed address), this month.
  const isYmd = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
  const { from, to } = isYmd(params.get("from")) && isYmd(params.get("to")) && params.get("from") <= params.get("to")
    ? { from: params.get("from"), to: params.get("to") }
    : presetRange("month");
  const executiveId = params.get("exec") || "";

  const { invoices, payments, business, loading, error, reload } = useAccountantData();
  const [, setBusiness] = useBusiness();

  // Which invoices each payment paid (for the opened row's "Invoices Paid").
  const [details, setDetails] = useState(null);
  useEffect(() => {
    let live = true;
    fetchCollectionDetails(from, to).then((d) => { if (live) setDetails(d); }).catch(() => { if (live) setDetails({}); });
    return () => { live = false; };
  }, [from, to]);

  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("OUTSTANDING");
  const [show, setShow] = useState("");
  const [open, setOpen] = useState(null); // customer key of the opened row

  // Same calculation as the report's Customer-wise Summary.
  const report = useMemo(
    () => buildCollectionReport({ invoices, payments, details, targets: [], business, executiveId, from, to }),
    [invoices, payments, details, business, executiveId, from, to]
  );

  // Each customer's open invoices (as on the To date, like the report) and the payments in the dates.
  const byCustomer = useMemo(() => {
    const map = new Map();
    const entry = (name) => {
      const k = nameKey(name);
      if (!map.has(k)) map.set(k, { invoices: [], payments: [] });
      return map.get(k);
    };
    for (const i of report.open) {
      entry(i.customer_name).invoices.push({ ...i, days: Math.max(0, i.days) });
    }
    for (const p of report.paymentRows) entry(p.customer_name).payments.push(p);
    for (const v of map.values()) v.invoices.sort((a, b) => b.days - a.days);
    return map;
  }, [report.open, report.paymentRows]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return report.customers
      .filter((c) => !q || c.name.toLowerCase().includes(q))
      .filter((c) => (show === "PAID" ? c.collected > 0 : show === "NOT_PAID" ? c.overdue > 0 && c.collected === 0 : true))
      .sort(compare[sort]);
  }, [report.customers, search, show, sort]);
  const { pageRows, page, setPage, pageSize } = usePaged(rows, PAGE_SIZE);

  const businessLabel = BUSINESSES.find((b) => b.key === business)?.label || business;
  const total = (key) => rows.reduce((s, c) => s + c[key], 0);
  // A past To date needs the server's paid-by-then figures before outstanding is right.
  const busy = loading || (to < todayYmd() && !details);
  const asOfText = report.historic ? `as on ${longDate(report.asOf)}` : "today";
  const resetView = () => { setPage(0); setOpen(null); };

  return (
    <div className="ac-page ac-cr">
      <div className="ac-head">
        <div>
          <button type="button" className="ac-link ac-cr-back" onClick={() => navigate("/admin/reports/collection-executives")}>
            <FiArrowLeft aria-hidden="true" /> Collection Report
          </button>
          <h2 className="ac-title ac-title-icon"><FiUsers /> Customer-wise Summary</h2>
          <p className="ac-sub">{businessLabel} · collected {longDate(from)} – {longDate(to)} · outstanding {report.historic ? `as on ${longDate(report.asOf)}` : "as on today"}</p>
        </div>
        <div className="ac-actions">
          <BusinessSwitch value={business} onChange={(b) => { setBusiness(b); resetView(); }} />
          <button type="button" className="ac-btn" disabled={loading || !rows.length}
            onClick={() => downloadCustomersXlsx(rows, byCustomer, { from, to, businessLabel })}>
            <FiDownload /> Export Excel
          </button>
        </div>
      </div>

      <DataError error={error} onRetry={reload} />

      <div className="ac-kpis ac-cr-kpis">
        <Kpi tone="blue" label="Customers" value={report.customers.length} note="with dues or a payment" busy={busy} />
        <Kpi tone="green" label="Collected" value={short(report.collected)} note={`${report.customersPaid} customer${report.customersPaid === 1 ? "" : "s"} paid`} busy={busy} />
        <Kpi tone="orange" label="Outstanding" value={short(report.outstanding)} note={`${report.customersWithDues} with dues · ${asOfText}`} busy={busy} />
        <Kpi tone="red" label="Overdue" value={short(report.overdue)} note="past the due date" busy={busy} />
        <Kpi tone="purple" label="Paid nothing" value={report.customers.filter((c) => c.overdue > 0 && c.collected === 0).length} note="overdue customers, in these dates" busy={busy} />
      </div>

      <div className="ac-card">
        <div className="ac-cr-fields" style={{ marginBottom: 14 }}>
          <div className="ac-cr-search">
            <FiSearch aria-hidden="true" />
            <input className="ac-input" placeholder="Search customer" value={search} onChange={(e) => { setSearch(e.target.value); resetView(); }} aria-label="Search customer" />
          </div>
          <select className="ac-select" value={show} onChange={(e) => { setShow(e.target.value); resetView(); }} aria-label="Show">
            {SHOW.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select className="ac-select" value={sort} onChange={(e) => { setSort(e.target.value); resetView(); }} aria-label="Sort by">
            {SORTS.map(([v, l]) => <option key={v} value={v}>Sort: {l}</option>)}
          </select>
        </div>

        <div className="ac-table-wrap">
          <table className="ac-table ac-stack">
            <thead>
              <tr>
                <th /><th>Customer</th><th className="ac-num">Collected</th><th className="ac-num">Outstanding</th>
                <th className="ac-num">Overdue</th><th>Last Paid</th><th className="ac-num">Oldest Due</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length ? pageRows.map((c) => {
                const expanded = open === c.key;
                const more = byCustomer.get(c.key) || { invoices: [], payments: [] };
                return (
                  <Fragment key={c.key}>
                    <tr>
                      <td>
                        <button type="button" className="ac-toggle" aria-label={expanded ? "Hide details" : "Show details"} onClick={() => setOpen(expanded ? null : c.key)}>
                          {expanded ? <FiChevronDown /> : <FiChevronRight />}
                        </button>
                      </td>
                      <td>{c.name}</td>
                      <td className={`ac-num ${c.collected ? "ac-cr-ok" : "ac-sub"}`}>{money(c.collected)}</td>
                      <td className="ac-num">{money(c.outstanding)}</td>
                      <td className={`ac-num ${c.overdue ? "ac-money-red" : ""}`}>{c.overdue ? money(c.overdue) : "—"}</td>
                      <td>{c.lastPaid ? showDate(c.lastPaid) : <span className="ac-cr-bad">never</span>}</td>
                      <td className={`ac-num ${c.oldestDays > 90 ? "ac-cr-bad" : c.oldestDays > 30 ? "ac-cr-warn" : ""}`}>{c.oldestDays ? `${c.oldestDays} d` : "—"}</td>
                    </tr>
                    {expanded && (
                      <tr className="ac-expand-row">
                        <td />
                        <td colSpan={6}>
                          <div className="ac-expand-box">
                            <h4>Payments in these dates</h4>
                            {more.payments.length ? (
                              <table className="ac-table">
                                <thead><tr><th>Date</th><th>Payment No</th><th>Mode</th><th>Reference</th><th>Invoices Paid</th><th className="ac-num">Amount</th><th>Recorded By</th></tr></thead>
                                <tbody>
                                  {more.payments.map((p) => (
                                    <tr key={p.id}>
                                      <td>{showDate(p.payment_date)}</td><td>{p.payment_number}</td><td>{modeLabel(p.payment_mode)}</td>
                                      <td className="ac-sub">{p.reference_number || "—"}</td>
                                      <td>{p.invoices.length ? p.invoices.join(", ") : <span className="ac-sub">—</span>}</td>
                                      <td className="ac-num ac-cr-ok">{money(p.received_amount)}</td><td>{p.created_by || "—"}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            ) : <p className="ac-sub">No payment in these dates</p>}

                            <h4 style={{ marginTop: 14 }}>Unpaid invoices ({asOfText})</h4>
                            {more.invoices.length ? (
                              <table className="ac-table">
                                <thead><tr><th>Invoice No</th><th>Invoice Date</th><th>Due Date</th><th className="ac-num">Days Overdue</th><th className="ac-num">Amount</th><th className="ac-num">Paid</th><th className="ac-num">Pending</th></tr></thead>
                                <tbody>
                                  {more.invoices.map((i) => (
                                    <tr key={i.id}>
                                      <td>{i.invoice_number}</td><td>{showDate(i.invoice_date) || "—"}</td><td>{showDate(i.due_date) || "—"}</td>
                                      <td className={`ac-num ${i.days > 90 ? "ac-cr-bad" : i.days > 30 ? "ac-cr-warn" : ""}`}>{i.days || "not due"}</td>
                                      <td className="ac-num">{money(i.invoice_amount)}</td>
                                      <td className="ac-num" style={i.paid_amount > 0 ? { color: "#15803d" } : undefined}>{money(i.paid_amount)}</td>
                                      <td className="ac-num ac-money-red">{money(i.pending_amount)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            ) : <p className="ac-sub">Nothing pending</p>}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              }) : <EmptyRow cols={7} loading={busy} text={search || show ? "No customer matches" : "No customers to show"} />}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={2}>Total for {rows.length} customer{rows.length === 1 ? "" : "s"}</td>
                  <td className="ac-num">{money(total("collected"))}</td>
                  <td className="ac-num">{money(total("outstanding"))}</td>
                  <td className="ac-num ac-money-red">{money(total("overdue"))}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <Pager total={rows.length} page={page} pageSize={pageSize} onPage={(p) => { setPage(p); setOpen(null); }} />
      </div>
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
