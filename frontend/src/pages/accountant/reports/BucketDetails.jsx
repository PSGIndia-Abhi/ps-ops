import { Fragment, useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { FiArrowLeft, FiChevronDown, FiChevronRight, FiDownload, FiSearch } from "react-icons/fi";
import { DataError, EmptyRow, Pager, Skeleton } from "../ui";
import { money } from "../format";
import { showDate, useAccountantData, usePaged } from "../data";
import { BUSINESSES, useBusiness } from "../business";
import { BusinessSwitch } from "./CollectionReport";
import { REPORT_BUCKETS, bucketBySlug, buildBucketDetails, downloadBucketXlsx, fetchCollectionDetails, longDate, short } from "./reportData";
import "./reports.css";

const PAGE_SIZE = 25;
const SORTS = [
  ["PENDING", "Highest pending"],
  ["OLDEST", "Oldest due"],
  ["NAME", "Customer name"],
];
const compare = {
  PENDING: (a, b) => b.pending - a.pending,
  OLDEST: (a, b) => b.oldestDays - a.oldestDays || b.pending - a.pending,
  NAME: (a, b) => a.name.localeCompare(b.name),
};

// Admin Panel > Reports > Collection Executive > "View all N customers" on an overdue bucket card:
// every customer in that bucket, with their invoices. The bucket is in the address
// (/admin/reports/collection-executives/buckets/critical?from=&to=&exec=) so the page survives a refresh;
// from/to/exec are the report's dates and executive, used for "Collected this period".
export default function BucketDetails() {
  const { bucket: slug } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const bucket = bucketBySlug(slug);
  const from = params.get("from") || "";
  const to = params.get("to") || "";
  const executiveId = params.get("exec") || "";
  const query = params.toString() ? `?${params.toString()}` : "";

  const { invoices, payments, business, loading, error, reload } = useAccountantData();
  const [, setBusiness] = useBusiness();

  // The report's allocations for the dates, for "Collected this period".
  const [details, setDetails] = useState(null);
  const [detailsError, setDetailsError] = useState("");
  useEffect(() => {
    if (!from || !to) return undefined;
    let live = true;
    fetchCollectionDetails(from, to)
      .then((d) => { if (live) setDetails(d); })
      .catch((e) => { if (live) setDetailsError(e.message || "Could not load the collections for these dates"); });
    return () => { live = false; };
  }, [from, to]);

  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("PENDING");
  const [open, setOpen] = useState(null); // customer key of the opened row

  const data = useMemo(
    () => (bucket ? buildBucketDetails({ invoices, payments, details, bucket, from, to, executiveId }) : null),
    [invoices, payments, details, bucket, from, to, executiveId]
  );
  const rows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.customers.filter((c) => !q || c.name.toLowerCase().includes(q)).sort(compare[sort]);
  }, [data, search, sort]);
  const { pageRows, page, setPage, pageSize } = usePaged(rows, PAGE_SIZE);

  if (!bucket) return <Navigate to="/admin/reports/collection-executives" replace />;

  const businessLabel = BUSINESSES.find((b) => b.key === business)?.label || business;
  const shownPending = rows.reduce((s, c) => s + c.pending, 0);
  // A past To date needs the server's paid-by-then figures before any number is right.
  const waiting = Boolean(from && to) && !details && !detailsError;
  const busy = loading || waiting;
  const asOfText = data?.historic ? `as on ${longDate(data.asOf)}` : "as on today";

  return (
    <div className="ac-page ac-cr">
      <div className="ac-head">
        <div>
          <button type="button" className="ac-link ac-cr-back" onClick={() => navigate("/admin/reports/collection-executives")}>
            <FiArrowLeft aria-hidden="true" /> Collection Report
          </button>
          <h2 className="ac-title">
            <span className="ac-cr-dot" style={{ background: bucket.color }} aria-hidden="true" />
            {bucket.name} · {bucket.range} overdue
          </h2>
          <p className="ac-sub">{businessLabel} · every customer with invoices in this bucket, {asOfText}</p>
        </div>
        <div className="ac-actions">
          <BusinessSwitch value={business} onChange={(b) => { setBusiness(b); setPage(0); setOpen(null); }} />
          <button type="button" className="ac-btn" disabled={!data || loading || !data.customers.length}
            onClick={() => downloadBucketXlsx(bucket, data, { businessLabel })}>
            <FiDownload /> Export Excel
          </button>
        </div>
      </div>

      {/* Switch bucket without going back; the report's dates go along. */}
      <div className="ac-cr-tabs" role="tablist" aria-label="Overdue bucket">
        {REPORT_BUCKETS.map((b) => (
          <button key={b.key} type="button" role="tab" aria-selected={b.key === bucket.key}
            className={b.key === bucket.key ? "on" : ""} style={{ "--c": b.color }}
            onClick={() => { navigate(`/admin/reports/collection-executives/buckets/${b.slug}${query}`); setPage(0); setOpen(null); setSearch(""); }}>
            {b.name}<small>{b.range}</small>
          </button>
        ))}
      </div>

      <DataError error={error || detailsError} onRetry={reload} />

      <div className="ac-kpis ac-cr-kpis">
        <Kpi tone="red" label="Pending" value={data ? short(data.pending) : "—"} note={`${bucket.range} overdue · ${asOfText}`} busy={busy} />
        <Kpi tone="orange" label="Invoices" value={data?.invoiceCount ?? "—"} note="unpaid in this bucket" busy={busy} />
        <Kpi tone="blue" label="Customers" value={data?.customers.length ?? "—"} note="with dues in this bucket" busy={busy} />
        <Kpi tone="purple" label="Oldest" value={data?.oldestDays ? `${data.oldestDays} days` : "—"} note="past the due date" busy={busy} />
        <Kpi tone="green" label="Collected this period" value={data?.collected == null ? "—" : short(data.collected)}
          note={from && to ? `${longDate(from)} – ${longDate(to)}` : "open from the report to see this"} busy={busy} />
      </div>

      <div className="ac-card">
        <div className="ac-cr-fields" style={{ marginBottom: 14 }}>
          <div className="ac-cr-search">
            <FiSearch aria-hidden="true" />
            <input className="ac-input" placeholder="Search customer" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); setOpen(null); }} aria-label="Search customer" />
          </div>
          <select className="ac-select" value={sort} onChange={(e) => { setSort(e.target.value); setPage(0); }} aria-label="Sort by">
            {SORTS.map(([v, l]) => <option key={v} value={v}>Sort: {l}</option>)}
          </select>
          {search && <span className="ac-sub">{rows.length} customer{rows.length === 1 ? "" : "s"} · {money(shownPending)}</span>}
        </div>

        <div className="ac-table-wrap">
          <table className="ac-table ac-stack">
            <thead>
              <tr><th /><th>Customer</th><th className="ac-num">Invoices</th><th className="ac-num">Pending</th><th className="ac-num">Oldest Due</th><th>Last Paid</th></tr>
            </thead>
            <tbody>
              {pageRows.length ? pageRows.map((c) => {
                const expanded = open === c.key;
                return (
                  <Fragment key={c.key}>
                    <tr>
                      <td>
                        <button type="button" className="ac-toggle" aria-label={expanded ? "Hide invoices" : "Show invoices"} onClick={() => setOpen(expanded ? null : c.key)}>
                          {expanded ? <FiChevronDown /> : <FiChevronRight />}
                        </button>
                      </td>
                      <td>{c.name}</td>
                      <td className="ac-num">{c.invoices.length}</td>
                      <td className="ac-num ac-money-red">{money(c.pending)}</td>
                      <td className={`ac-num ${c.oldestDays > 90 ? "ac-cr-bad" : c.oldestDays > 30 ? "ac-cr-warn" : ""}`}>{c.oldestDays} d</td>
                      <td>{c.lastPaid ? showDate(c.lastPaid) : <span className="ac-cr-bad">never</span>}</td>
                    </tr>
                    {expanded && (
                      <tr className="ac-expand-row">
                        <td />
                        <td colSpan={5}>
                          <div className="ac-expand-box">
                            <table className="ac-table">
                              <thead>
                                <tr>
                                  <th>Invoice No</th><th>Invoice Date</th><th>Due Date</th><th className="ac-num">Days Overdue</th>
                                  <th className="ac-num">Amount</th><th className="ac-num">Paid</th><th className="ac-num">Pending</th>
                                </tr>
                              </thead>
                              <tbody>
                                {c.invoices.map((i) => (
                                  <tr key={i.id}>
                                    <td>{i.invoice_number}</td>
                                    <td>{showDate(i.invoice_date) || "—"}</td>
                                    <td>{showDate(i.due_date) || "—"}</td>
                                    <td className="ac-num">{i.days}</td>
                                    <td className="ac-num">{money(i.invoice_amount)}</td>
                                    <td className="ac-num" style={i.paid_amount > 0 ? { color: "#15803d" } : undefined}>{money(i.paid_amount)}</td>
                                    <td className="ac-num ac-money-red">{money(i.pending_amount)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              }) : <EmptyRow cols={6} loading={busy} text={search ? "No customer matches the search" : "No customers in this bucket"} />}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={2}>Total for {rows.length} customer{rows.length === 1 ? "" : "s"}</td>
                  <td className="ac-num">{rows.reduce((s, c) => s + c.invoices.length, 0)}</td>
                  <td className="ac-num ac-money-red">{money(shownPending)}</td>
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
