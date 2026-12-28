import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiAlertTriangle, FiCheck, FiCheckCircle, FiClock, FiDownload, FiEye, FiFileText, FiList, FiPieChart, FiSearch, FiXCircle } from "react-icons/fi";
import { Badge, DataError, EmptyRow, Pager } from "./ui";
import { money } from "./format";
import { showDate, sortGroups, useAccountantData, usePaged } from "./data";
import { exportCsv } from "./exportCsv";
import DateInput from "../../components/accountant/DateInput";
import MultiSelect from "../../components/accountant/MultiSelect";
import { downloadInvoiceReturnCopy, fetchReturnCopyStatus } from "./returnCopies";
import ReturnCopyViewer from "../../components/accountant/ReturnCopyViewer";

const TABS = [
  { key: "ALL", label: "All Invoices", icon: <FiList /> },
  { key: "PENDING", label: "Pending", icon: <FiClock /> },
  { key: "OVERDUE", label: "Overdue", icon: <FiAlertTriangle /> },
  { key: "PARTIAL", label: "Partially Paid", icon: <FiPieChart /> },
  { key: "PAID", label: "Paid", icon: <FiCheckCircle /> },
  { key: "CANCELLED", label: "Cancelled", icon: <FiXCircle /> },
];

const STATUS_OPTIONS = [
  { value: "PENDING", label: "Pending" },
  { value: "PARTIAL", label: "Partially Paid" },
  { value: "PAID", label: "Paid" },
  { value: "OVERDUE", label: "Overdue" },
  { value: "CANCELLED", label: "Cancelled" },
];

export default function InvoiceList() {
  const navigate = useNavigate();
  const { invoices, loading, error, reload } = useAccountantData();
  const [tab, setTab] = useState("ALL");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState([]); // customers; [] = all
  const [dateFrom, setDateFrom] = useState(""); // invoice date range; "" = open-ended
  const [dateTo, setDateTo] = useState("");
  const [statuses, setStatuses] = useState([]); // [] = all
  const [groups, setGroups] = useState([]); // [] = all groups
  const [copyFilter, setCopyFilter] = useState(""); // "" = all, "ADDED", "MISSING"

  // Which invoices have a return copy (the customer's signed/stamped copy).
  // null until loaded, or when it could not be loaded: the column then shows nothing.
  const [rcStatus, setRcStatus] = useState(null);
  const rcIds = invoices.map((i) => i.id).join(",");
  useEffect(() => {
    if (!rcIds) return undefined;
    let live = true;
    fetchReturnCopyStatus(rcIds.split(","))
      .then((s) => live && setRcStatus(s))
      .catch(() => live && setRcStatus(null));
    return () => { live = false; };
  }, [rcIds]);
  const hasCopy = (i) => Boolean(rcStatus?.[i.id]?.added);
  const [rcViewing, setRcViewing] = useState(null); // the invoice whose return copy is open large
  const [rcSaving, setRcSaving] = useState(null); // id of the invoice whose return copy is downloading
  async function downloadCopy(inv) {
    setRcSaving(inv.id);
    try {
      await downloadInvoiceReturnCopy(inv.id, inv.invoice_number);
    } catch (err) {
      window.alert(err.message || "Could not download the return copy.");
    } finally {
      setRcSaving(null);
    }
  }

  // "No Group" goes last.
  const groupOptions = useMemo(
    () => sortGroups(invoices.map((i) => i.group_name)),
    [invoices]
  );
  const inGroups = (i) => !groups.length || groups.includes(i.group_name);
  // Only the customers of the ticked groups.
  const customers = useMemo(
    () => [...new Set(invoices.filter((i) => !groups.length || groups.includes(i.group_name)).map((i) => i.customer_name))].sort(),
    [invoices, groups]
  );
  // Ticking groups unticks customers that are not in them.
  const changeGroups = (list) => {
    setGroups(list);
    if (list.length) {
      const keep = picked.filter((c) => invoices.some((i) => i.customer_name === c && list.includes(i.group_name)));
      if (keep.length !== picked.length) setPicked(keep);
    }
    setPage(0);
  };

  const rows = invoices.filter((i) => {
    if (tab !== "ALL" && i.status !== tab) return false;
    if (statuses.length && !statuses.includes(i.status)) return false;
    if (!inGroups(i)) return false;
    if (picked.length && !picked.includes(i.customer_name)) return false;
    if (dateFrom && i.invoice_date < dateFrom) return false;
    if (dateTo && i.invoice_date > dateTo) return false;
    if (copyFilter && rcStatus && (copyFilter === "ADDED") !== hasCopy(i)) return false;
    const q = search.trim().toLowerCase();
    return !q || `${i.invoice_number} ${i.customer_name}`.toLowerCase().includes(q);
  });
  const { pageRows, page, setPage, pageSize } = usePaged(rows);

  function exportRows() {
    exportCsv("invoices.csv", [
      { header: "Invoice No", value: (i) => i.invoice_number },
      { header: "Date", value: (i) => i.invoice_date },
      { header: "Due Date", value: (i) => i.due_date },
      { header: "Group", value: (i) => i.group_name },
      { header: "Customer", value: (i) => i.customer_name },
      { header: "Site", value: (i) => i.site_name },
      { header: "Invoice Amount", value: (i) => i.invoice_amount },
      { header: "Paid", value: (i) => i.paid_amount },
      { header: "Pending", value: (i) => i.pending_amount },
      { header: "Status", value: (i) => i.status },
      ...(rcStatus ? [{ header: "Return Copy", value: (i) => (hasCopy(i) ? "Added" : "Not added") }] : []),
    ], rows);
  }

  return (
    <div className="ac-page">
      <div className="ac-head">
        <h2 className="ac-title ac-title-icon"><FiFileText /> Invoices</h2>
        <div className="ac-actions">
          <button type="button" className="ac-btn" onClick={exportRows} disabled={!rows.length}><FiDownload /> Export</button>
        </div>
      </div>

      <DataError error={error} onRetry={reload} />

      <div className="ac-card">
        <div className="ac-tabs" style={{ marginBottom: 14 }}>
          {TABS.map((t) => (
            <button key={t.key} type="button" className={`ac-tab ${tab === t.key ? "active" : ""}`} onClick={() => { setTab(t.key); setPage(0); }}>
              <span className="ac-tab-icon">{t.icon}</span>{t.label}
            </button>
          ))}
        </div>

        <div className="ac-filters-6" style={{ marginBottom: 14 }}>
          <div className="ac-search"><FiSearch /><input className="ac-input" placeholder="Search invoice no or customer" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} /></div>
          <MultiSelect options={groupOptions} value={groups} onChange={changeGroups} allLabel="All Groups" ariaLabel="Groups" />
          <MultiSelect options={customers} value={picked} onChange={(list) => { setPicked(list); setPage(0); }} allLabel="All Customers" ariaLabel="Customers" />
          <div className="ac-date-field" style={{ display: "flex", minWidth: 0 }}><span>From</span><DateInput ariaLabel="Invoice date from" style={{ width: "100%" }} value={dateFrom} onChange={(v) => { setDateFrom(v); setPage(0); }} /></div>
          <div className="ac-date-field" style={{ display: "flex", minWidth: 0 }}><span>To</span><DateInput ariaLabel="Invoice date to" style={{ width: "100%" }} value={dateTo} onChange={(v) => { setDateTo(v); setPage(0); }} /></div>
          <MultiSelect options={STATUS_OPTIONS} value={statuses} onChange={(list) => { setStatuses(list); setPage(0); }} allLabel="All Status" ariaLabel="Status" />
          <select className="ac-select" aria-label="Return copy" value={copyFilter} disabled={!rcStatus}
            onChange={(e) => { setCopyFilter(e.target.value); setPage(0); }}>
            <option value="">All Return Copies</option>
            <option value="ADDED">Return copy added</option>
            <option value="MISSING">Return copy not added</option>
          </select>
        </div>

        <div className="ac-table-wrap">
          <table className="ac-table ac-stack">
            <thead>
              <tr>
                <th>Invoice No</th><th>Date</th><th>Due Date</th><th>Customer</th>
                <th className="ac-num">Invoice Amount</th><th className="ac-num">Paid</th><th className="ac-num">Pending</th>
                <th>Status</th><th className="rc-col">Return Copy</th><th>Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length ? pageRows.map((i) => (
                <tr key={i.id}>
                  <td>{i.invoice_number}</td>
                  <td>{showDate(i.invoice_date)}</td>
                  <td>{showDate(i.due_date) || "—"}</td>
                  <td>{i.customer_name}{i.site_name && <div className="ac-sub">{i.site_name}</div>}</td>
                  <td className="ac-num">{money(i.invoice_amount)}</td>
                  <td className="ac-num">{money(i.paid_amount)}</td>
                  <td className="ac-num">{money(i.pending_amount)}</td>
                  <td><Badge value={i.status} /></td>
                  <td className="rc-col">
                    {!rcStatus ? "" : hasCopy(i)
                      ? (
                        <span className="rc-chip added rc-chip-actions" title={`Return copy added, received ${showDate(rcStatus[i.id].received_on)}`}>
                          <FiCheck /> {showDate(rcStatus[i.id].received_on)}
                          <button type="button" className="rc-chip-btn" onClick={() => setRcViewing(i)}
                            title="View return copy" aria-label={`View return copy of ${i.invoice_number}`}>
                            <FiEye />
                          </button>
                          <button type="button" className="rc-chip-btn" onClick={() => downloadCopy(i)} disabled={rcSaving === i.id}
                            title="Download return copy" aria-label={`Download return copy of ${i.invoice_number}`}>
                            <FiDownload />
                          </button>
                        </span>
                      )
                      : <span className="rc-dash" title="No return copy" aria-label="No return copy">—</span>}
                  </td>
                  <td>
                    <button type="button" className="ac-link" onClick={() => navigate(`/accountant/invoices/${i.id}`)} aria-label="View invoice">
                      <FiEye />
                    </button>
                  </td>
                </tr>
              )) : <EmptyRow cols={10} loading={loading} text="No invoices found" />}
            </tbody>
          </table>
        </div>

        <Pager total={rows.length} page={page} pageSize={pageSize} onPage={setPage} />
      </div>
      {rcViewing && <ReturnCopyViewer invoice={rcViewing} onClose={() => setRcViewing(null)} />}
    </div>
  );
}
