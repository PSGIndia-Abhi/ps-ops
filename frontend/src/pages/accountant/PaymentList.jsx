import { Fragment, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { FiCalendar, FiCheck, FiCheckCircle, FiChevronDown, FiChevronRight, FiCreditCard, FiDownload, FiPlusCircle, FiSearch } from "react-icons/fi";
import { MdEventAvailable } from "react-icons/md";
import { Badge, DataError, EmptyRow, Pager, Skeleton } from "./ui";
import { money } from "./format";
import { NO_GROUP, customerGroups, fetchPayment, showDate, sortGroups, todayYmd, useAccountantData, usePaged } from "./data";
import { exportCsv } from "./exportCsv";
import DateInput from "../../components/accountant/DateInput";
import MultiSelect from "../../components/accountant/MultiSelect";
import BrandLoader from "../../components/BrandLoader";
import { fetchReturnCopyStatus } from "./returnCopies";

const MODES = [
  ["CASH", "Cash"],
  ["UPI", "UPI"],
  ["BANK_TRANSFER", "Bank Transfer"],
  ["NEFT", "NEFT"],
  ["CHEQUE", "Cheque"],
  ["CARD", "Card"],
  ["OTHER", "Other"],
];
const MODE_LABEL = Object.fromEntries(MODES);

const sum = (list, key) => list.reduce((s, p) => s + (Number(p[key]) || 0), 0);

export default function PaymentList() {
  const navigate = useNavigate();
  const location = useLocation();
  const { invoices, payments, loading, error, reload } = useAccountantData();
  const [search, setSearch] = useState("");
  // Ticked filter values; [] = all.
  const [picked, setPicked] = useState([]);
  const [modes, setModes] = useState([]);
  const [statuses, setStatuses] = useState([]);
  // "View all" on the Collection Report opens this page already filtered to the report's dates.
  const [from, setFrom] = useState(location.state?.from || "");
  const [to, setTo] = useState(location.state?.to || "");
  const [open, setOpen] = useState(null); // id of the expanded row
  const [details, setDetails] = useState({}); // payment id -> { allocations } or { error }

  const [groups, setGroups] = useState([]); // [] = all groups
  // A payment's group is its customer's group (from the customer's invoices).
  const groupMap = useMemo(() => customerGroups(invoices), [invoices]);
  const groupOf = (p) => groupMap.get(p.customer_id) || NO_GROUP;
  const groupOptions = useMemo(() => sortGroups(payments.map((p) => groupMap.get(p.customer_id) || NO_GROUP)), [payments, groupMap]);
  const inGroups = (p) => !groups.length || groups.includes(groupOf(p));
  // Only the customers of the ticked groups.
  const customers = useMemo(
    () => [...new Set(payments.filter((p) => !groups.length || groups.includes(groupMap.get(p.customer_id) || NO_GROUP)).map((p) => p.customer_name))].sort(),
    [payments, groups, groupMap]
  );
  const hasData = payments.length > 0;
  // Ticking groups unticks customers that are not in them.
  const changeGroups = (list) => {
    setGroups(list);
    if (list.length) {
      const keep = picked.filter((c) => payments.some((p) => p.customer_name === c && list.includes(groupOf(p))));
      if (keep.length !== picked.length) setPicked(keep);
    }
    setPage(0);
  };

  const rows = payments.filter((p) => {
    if (!inGroups(p)) return false;
    if (picked.length && !picked.includes(p.customer_name)) return false;
    if (modes.length && !modes.includes(p.payment_mode)) return false;
    if (statuses.length && !statuses.includes(p.status)) return false;
    if (from && p.payment_date < from) return false;
    if (to && p.payment_date > to) return false;
    const q = search.trim().toLowerCase();
    return !q || `${p.payment_number} ${p.customer_name} ${p.reference_number}`.toLowerCase().includes(q);
  });
  const { pageRows, page, setPage, pageSize } = usePaged(rows, 25); // 25 payments a page

  // The 4 tiles reflect whatever is currently filtered/searched, not the whole list.
  const shown = rows.filter((p) => p.status !== "CANCELLED");
  const monthKey = todayYmd().slice(0, 7);
  const thisMonth = shown.filter((p) => p.payment_date.startsWith(monthKey));
  const today = shown.filter((p) => p.payment_date === todayYmd());

  const cards = [
    { key: "green", icon: <FiCheckCircle />, label: "Total Received", value: money(sum(shown, "received_amount")) },
    { key: "blue", icon: <FiCalendar />, label: "Received This Month", value: money(sum(thisMonth, "received_amount")) },
    { key: "purple", icon: <FiCreditCard />, label: "Payments", value: shown.length },
    { key: "orange", icon: <MdEventAvailable />, label: "Received Today", value: money(sum(today, "received_amount")), note: `${today.length} payment${today.length === 1 ? "" : "s"}` },
  ];

  const filterChange = (setter) => (e) => { setter(e.target.value); setPage(0); };
  const listChange = (setter) => (list) => { setter(list); setPage(0); };

  // The invoices a payment was applied to are loaded when its row is opened.
  async function toggle(id) {
    if (open === id) {
      setOpen(null);
      return;
    }
    setOpen(id);
    if (details[id]) return;
    try {
      const data = await fetchPayment(id);
      const allocations = data.allocations || [];
      // Return copies: whether each invoice had one when this payment was recorded, and whether it has one now.
      // Optional extra: if it can't be loaded, the column just isn't shown.
      let rc = null;
      const invoiceIds = allocations.map((a) => a.invoice_id);
      if (invoiceIds.length && data.created_at) {
        try {
          const [then, now] = await Promise.all([fetchReturnCopyStatus(invoiceIds, data.created_at), fetchReturnCopyStatus(invoiceIds)]);
          rc = { then, now };
        } catch {
          rc = null;
        }
      }
      setDetails((d) => ({ ...d, [id]: { allocations, rc } }));
    } catch (err) {
      setDetails((d) => ({ ...d, [id]: { error: err.message || "Could not load the invoices for this payment" } }));
    }
  }

  function exportRows() {
    exportCsv("payments.csv", [
      { header: "Payment No", value: (p) => p.payment_number },
      { header: "Date", value: (p) => p.payment_date },
      { header: "Group", value: (p) => groupOf(p) },
      { header: "Customer", value: (p) => p.customer_name },
      { header: "Mode", value: (p) => MODE_LABEL[p.payment_mode] || p.payment_mode },
      { header: "UTR No", value: (p) => p.reference_number },
      { header: "Received", value: (p) => p.received_amount },
      { header: "Allocated", value: (p) => p.allocated_amount },
      { header: "Unallocated", value: (p) => p.received_amount - p.allocated_amount },
      { header: "Status", value: (p) => p.status },
      { header: "Created By", value: (p) => p.created_by },
    ], rows);
  }

  return (
    <div className="ac-page ac-paymentlist">
      <div className="ac-head">
        <div>
          <h2 className="ac-title ac-title-icon"><FiCreditCard /> Payment List</h2>
          <p className="ac-sub">All payments received from customers</p>
        </div>
        <div className="ac-actions">
          <button type="button" className="ac-btn ac-btn-primary" onClick={() => navigate("/accountant/payments/record")}>
            <FiPlusCircle /> Record Payment
          </button>
          <button type="button" className="ac-btn" onClick={exportRows} disabled={!rows.length}><FiDownload /> Export</button>
        </div>
      </div>

      <DataError error={error} onRetry={reload} />

      <div className="ac-kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
        {cards.map((c) => (
          <div key={c.label} className={`ac-kpi ${c.key}`}>
            <span className="ac-kpi-icon" aria-hidden="true">{c.icon}</span>
            <div className="ac-kpi-label">{c.label}</div>
            <div className="ac-kpi-value" style={{ fontSize: 20 }}>{loading ? <Skeleton width="60%" height={22} /> : hasData ? c.value : "—"}</div>
            {!!c.note && !loading && hasData && <div className="ac-kpi-note">{c.note}</div>}
          </div>
        ))}
      </div>

      <div className="ac-card">
        <div className="ac-filters-pl" style={{ marginBottom: 14 }}>
          <div className="ac-search"><FiSearch /><input className="ac-input" placeholder="Search payment no, customer or UTR no" value={search} onChange={filterChange(setSearch)} /></div>
          <MultiSelect options={groupOptions} value={groups} onChange={changeGroups} allLabel="All Groups" ariaLabel="Groups" />
          <MultiSelect options={customers} value={picked} onChange={listChange(setPicked)} allLabel="All Customers" ariaLabel="Customers" />
          <MultiSelect options={MODES.map(([v, l]) => ({ value: v, label: l }))} value={modes} onChange={listChange(setModes)} allLabel="All Modes" ariaLabel="Payment modes" />
          <MultiSelect options={[{ value: "POSTED", label: "Posted" }]} value={statuses} onChange={listChange(setStatuses)} allLabel="All Status" ariaLabel="Status" />
          <div className="ac-grid-2" style={{ gap: 6 }}>
            <DateInput ariaLabel="From date" style={{ width: "100%", minWidth: 0 }} value={from} onChange={(v) => filterChange(setFrom)({ target: { value: v } })} />
            <DateInput ariaLabel="To date" style={{ width: "100%", minWidth: 0 }} value={to} onChange={(v) => filterChange(setTo)({ target: { value: v } })} />
          </div>
        </div>

        <div className="ac-table-wrap">
          <table className="ac-table ac-stack">
            <thead>
              <tr>
                <th />
                <th>Payment No</th><th>Received Date</th><th>Updated Date</th><th>Customer</th><th>Mode</th><th>UTR No</th>
                <th className="ac-num">Received</th><th className="ac-num">Allocated</th>
                <th>Status</th><th>Created By</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length ? pageRows.map((p) => {
                const expanded = open === p.id;
                const detail = details[p.id];
                return (
                  <Fragment key={p.id}>
                    <tr>
                      <td>
                        <button type="button" className="ac-toggle" aria-label={expanded ? "Hide details" : "Show details"} onClick={() => toggle(p.id)}>
                          {expanded ? <FiChevronDown /> : <FiChevronRight />}
                        </button>
                      </td>
                      <td>{p.payment_number}</td>
                      <td>{showDate(p.payment_date)}</td>
                      <td>{showDate(p.updated_at) || "—"}</td>
                      <td>{p.customer_name}</td>
                      <td>{MODE_LABEL[p.payment_mode] || p.payment_mode}</td>
                      <td>{p.reference_number || "—"}</td>
                      <td className="ac-num">{money(p.received_amount)}</td>
                      <td className="ac-num">{money(p.allocated_amount)}</td>
                      <td><Badge value={p.status} /></td>
                      <td>{p.created_by || "—"}</td>
                    </tr>
                    {expanded && (
                      <tr className="ac-expand-row">
                        <td />
                        <td colSpan={10}>
                          <div className="ac-expand-box">
                            <h4>Allocated to invoices</h4>
                            {!detail && <BrandLoader variant="compact" label="Loading details" />}
                            {detail?.error && <p className="ac-sub" style={{ color: "#b91c1c" }}>{detail.error}</p>}
                            {detail?.allocations && (detail.allocations.length ? (
                              <table className="ac-table">
                                <thead><tr><th>Invoice No</th><th className="ac-num">Allocated Amount</th>{detail.rc && <th>Return Copy When Recorded</th>}</tr></thead>
                                <tbody>
                                  {detail.allocations.map((a) => (
                                    <tr key={a.invoice_id}>
                                      <td>
                                        <button type="button" className="ac-link" onClick={() => navigate(`/accountant/invoices/${a.invoice_id}`)}>
                                          {a.invoice_number}
                                        </button>
                                      </td>
                                      <td className="ac-num">{money(a.allocated_amount)}</td>
                                      {detail.rc && <td><CopyWhenPaid then={detail.rc.then[a.invoice_id]} now={detail.rc.now[a.invoice_id]} /></td>}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            ) : (
                              <p className="ac-sub">Not allocated to any invoice</p>
                            ))}
                            <p className="ac-sub" style={{ marginTop: 10 }}>Remarks: {p.remarks || "—"}</p>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              }) : <EmptyRow cols={11} loading={loading} text="No payments found" />}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={7}>Total for all {rows.length} row{rows.length === 1 ? "" : "s"} shown (cancelled payments excluded)</td>
                <td className="ac-num">{money(sum(shown, "received_amount"))}</td>
                <td className="ac-num">{money(sum(shown, "allocated_amount"))}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>

        <Pager total={rows.length} page={page} pageSize={pageSize} onPage={setPage} />
      </div>
    </div>
  );
}

// One invoice's return copy for a payment: had one when the payment was recorded, got one later, or still has none.
function CopyWhenPaid({ then, now }) {
  if (then?.added) return <span className="rc-chip added"><FiCheck /> Had copy</span>;
  if (now?.added) return <span className="rc-chip later" title="Added after this payment was recorded">Added later ({showDate(now.received_on)})</span>;
  return <span className="rc-chip missing">Not added</span>;
}
