import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { FiBell, FiChevronDown, FiChevronRight, FiClock, FiCreditCard, FiDownload, FiEye, FiX, FiZap } from "react-icons/fi";
import CustomerReminderPanel from "../../components/accountant/CustomerReminderPanel";
import MultiSelect from "../../components/accountant/MultiSelect";
import { Badge, DataError, EmptyRow, Pager, Skeleton } from "./ui";
import { money } from "./format";
import { BUCKETS, bucketKeyOf, byDue, customerGroups, daysOverdue, groupByCustomer, showDate, sortGroups, useAccountantData, usePaged } from "./data";
import { showDue } from "./followups";
import { exportCsv } from "./exportCsv";

const SORTS = [
  ["OUTSTANDING", "Highest outstanding"],
  ["OVERDUE", "Highest overdue amount"],
  ["OLDEST", "Oldest due date"],
  ["NAME", "Customer name"],
];

const sum = (list, key) => list.reduce((s, c) => s + (Number(c[key]) || 0), 0);

function compare(sort) {
  switch (sort) {
    case "OVERDUE":
      return (a, b) => Number(b.overdue_amount) - Number(a.overdue_amount);
    case "OLDEST":
      return (a, b) => (daysOverdue(b.oldest_due) ?? -Infinity) - (daysOverdue(a.oldest_due) ?? -Infinity);
    case "NAME":
      return (a, b) => String(a.name).localeCompare(String(b.name));
    default:
      return (a, b) => Number(b.outstanding) - Number(a.outstanding);
  }
}

export default function CustomerOutstanding() {
  const navigate = useNavigate();
  const location = useLocation();
  // Clicking a customer on a dashboard bucket card opens this page on just that customer (row expanded).
  const [picked, setPicked] = useState(location.state?.customer ? [String(location.state.customer)] : []); // customer ids as strings; [] = all
  const [groups, setGroups] = useState([]); // [] = all groups
  // "View all" on a dashboard bucket card opens this page filtered to that aging bucket (b1/b2/b3).
  const [bucketKey, setBucketKey] = useState(location.state?.bucket || "");
  const bucket = BUCKETS.find((b) => b.key === bucketKey) || null;
  const { invoices, payments, followUps, loading, error, reminderError, reload } = useAccountantData();
  // Every invoice of each customer (paid ones too, cancelled left out), by due date, for the expanded row.
  const invoicesByCustomer = useMemo(() => {
    const map = new Map();
    for (const i of invoices) {
      if (i.status === "CANCELLED") continue;
      if (!map.has(i.customer_id)) map.set(i.customer_id, []);
      map.get(i.customer_id).push(i);
    }
    for (const list of map.values()) list.sort((a, b) => (a.due_date || "").localeCompare(b.due_date || ""));
    return map;
  }, [invoices]);
  // "View Outstanding" on a follow-up opens this page already searched to that customer.
  const [search, setSearch] = useState(location.state?.search || "");
  const [panel, setPanel] = useState(null); // { id, mode: "reminder" | "history" } -- the side panel that is open
  const [view, setView] = useState("");
  // With a bucket chosen, the list starts in the dashboard card's order: biggest amount in that bucket first.
  const [sort, setSort] = useState(location.state?.bucket ? "BUCKET" : "OUTSTANDING");
  const [minAmount, setMinAmount] = useState("");
  const [open, setOpen] = useState(location.state?.customer || null); // id of the expanded row
  const clearBucket = () => { setBucketKey(""); if (sort === "BUCKET") setSort("OUTSTANDING"); };

  // Customer records that share a display name are one row (same as Record Payment), e.g. one
  // record per outlet or floor. c.ids lists the records in the row.
  const customers = useMemo(() => groupByCustomer(invoices, payments, { byName: true }), [invoices, payments]);
  const withDues = useMemo(() => customers.filter((c) => c.outstanding > 0), [customers]);
  // Each customer record's next open follow-up (their own, or one on any of their invoices), soonest first.
  const nextFollowUpOf = useMemo(() => {
    const map = new Map();
    for (const f of followUps.filter((x) => x.active).sort(byDue)) {
      if (f.customer_id && !map.has(f.customer_id)) map.set(f.customer_id, f);
    }
    return map;
  }, [followUps]);
  // A row's next follow-up: the soonest one over all its customer records.
  const nextFollowUp = (c) => c.ids.map((id) => nextFollowUpOf.get(id)).filter(Boolean).sort(byDue)[0];
  // A row's invoices: every invoice of all its customer records, by due date.
  const rowInvoices = (c) => c.ids.flatMap((id) => invoicesByCustomer.get(id) || [])
    .sort((a, b) => (a.due_date || "").localeCompare(b.due_date || ""));
  const hasData = withDues.length > 0;
  const groupOf = useMemo(() => customerGroups(invoices), [invoices]);
  const groupOptions = useMemo(() => sortGroups(withDues.map((c) => groupOf.get(c.id))), [withDues, groupOf]);
  const inGroups = (c) => !groups.length || groups.includes(groupOf.get(c.id));
  // Only the customers of the ticked groups.
  const customerOptions = withDues.filter(inGroups).sort(compare("NAME"));
  // Ticking groups unticks customers that are not in them.
  const changeGroups = (list) => {
    setGroups(list);
    if (list.length) {
      const keep = picked.filter((id) => withDues.some((c) => String(c.id) === id && list.includes(groupOf.get(c.id))));
      if (keep.length !== picked.length) setPicked(keep);
    }
    setPage(0);
  };

  // A row's unpaid amount that falls in the chosen bucket (0 with no bucket chosen).
  const bucketAmount = (c) => (bucket
    ? c.invoices.filter((i) => bucketKeyOf(i.due_date) === bucket.key).reduce((s, i) => s + i.pending_amount, 0)
    : 0);
  const sortRows = sort === "BUCKET" && bucket ? (a, b) => bucketAmount(b) - bucketAmount(a) : compare(sort);

  const rows = withDues
    .filter((c) => {
      if (!inGroups(c)) return false;
      if (picked.length && !picked.includes(String(c.id))) return false;
      if (bucket && bucketAmount(c) <= 0) return false;
      if (minAmount && Number(c.outstanding) < Number(minAmount)) return false;
      const q = search.trim().toLowerCase();
      return !q || `${c.name} ${c.code || ""}`.toLowerCase().includes(q);
    })
    .sort(sortRows);
  const { pageRows, page, setPage, pageSize } = usePaged(rows, 25); // 25 customers a page

  // The cards reflect whatever is currently filtered/searched, not the whole list.
  const top = [...rows].sort(compare("OUTSTANDING"))[0];
  const totalOutstanding = sum(rows, "outstanding");

  const cards = [
    { key: "orange", label: "Total Outstanding", value: money(totalOutstanding) },
    { key: "blue", label: "Customers With Dues", value: rows.length },
    { key: "red", label: "Overdue Amount", value: money(sum(rows, "overdue_amount")) },
    { key: "purple", label: "Avg. per Customer", value: money(rows.length ? totalOutstanding / rows.length : 0) },
    { key: "light", label: "Highest Outstanding", value: top ? top.name : "—", note: top ? money(top.outstanding) : "" },
  ];

  function exportRows() {
    exportCsv("customer-outstanding.csv", [
      { header: "Group", value: (c) => groupOf.get(c.id) },
      { header: "Customer", value: (c) => c.name },
      { header: "Code", value: (c) => c.code },
      { header: "Total Invoiced", value: (c) => c.total_invoiced },
      { header: "Paid", value: (c) => c.total_paid },
      { header: "Outstanding", value: (c) => c.outstanding },
      { header: "Overdue", value: (c) => c.overdue_amount },
      { header: "Oldest Due", value: (c) => c.oldest_due },
      { header: "Unpaid Invoices", value: (c) => c.unpaid_count },
      { header: "Last Payment", value: (c) => c.last_payment_date },
      { header: "Next Reminder", value: (c) => { const f = nextFollowUp(c); return f ? `${f.due_date} ${f.due_time}`.trim() : ""; } },
    ], rows);
  }

  return (
    <div className="ac-page ac-custout">
      <div className="ac-head">
        <div>
          <h2 className="ac-title">Customer Outstanding</h2>
          <p className="ac-sub">What each customer still owes, grouped by customer</p>
        </div>
        <button type="button" className="ac-btn" onClick={exportRows} disabled={!rows.length}><FiDownload /> Export</button>
      </div>

      <DataError error={error || reminderError} onRetry={reload} />

      <div className="ac-kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
        {cards.map((c) => (
          <div key={c.label} className={`ac-kpi ${c.key}`}>
            <div className="ac-kpi-label">{c.label}</div>
            <div className="ac-kpi-value" style={{ fontSize: 20, overflowWrap: "anywhere" }}>{loading ? <Skeleton width="60%" height={22} /> : hasData ? c.value : "—"}</div>
            {hasData && c.note && <div className="ac-kpi-note">{c.note}</div>}
          </div>
        ))}
      </div>

      <div className="ac-card">
        <div className="ac-filters-5" style={{ marginBottom: 14 }}>
          <input className="ac-input" placeholder="Search customer name or code" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
          <MultiSelect options={groupOptions} value={groups} onChange={changeGroups} allLabel="All Groups" ariaLabel="Groups" />
          <MultiSelect options={customerOptions.map((c) => ({ value: String(c.id), label: c.name }))} value={picked}
            onChange={(list) => { setPicked(list); setPage(0); }} allLabel="All Customers" ariaLabel="Customers" />
          <select className="ac-select" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort by">
            {bucket && <option value="BUCKET">Sort: Highest {bucket.tag} amount</option>}
            {SORTS.map(([v, l]) => <option key={v} value={v}>Sort: {l}</option>)}
          </select>
          <input className="ac-input" type="number" min="0" placeholder="Min. outstanding (₹)" value={minAmount} onChange={(e) => { setMinAmount(e.target.value); setPage(0); }} />
        </div>

        {bucket && (
          <div className={`ac-bucket-chip ${bucket.tone}`}>
            <span>Bucket: <strong>{bucket.tag} · {bucket.range}</strong> — showing customers with invoices in this bucket</span>
            <button type="button" onClick={() => { clearBucket(); setPage(0); }} aria-label="Clear bucket filter" title="Show all customers"><FiX /></button>
          </div>
        )}

        <div className="ac-table-wrap">
          <table className="ac-table ac-stack">
            <thead>
              <tr>
                <th />
                <th>Customer</th>
                <th className="ac-num">Total Invoiced</th><th className="ac-num">Paid</th>
                <th className="ac-num">Outstanding</th>
                {bucket && <th className="ac-num">{bucket.tag} Amount</th>}
                <th className="ac-num">Overdue</th>
                <th>Oldest Due</th><th className="ac-num">Unpaid Invoices</th><th>Last Payment</th><th className="ac-co-icon-col">Reminder</th><th className="ac-co-icon-col">Action</th><th className="ac-co-icon-col">History</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length ? pageRows.map((c) => {
                const expanded = open === c.id;
                const d = daysOverdue(c.oldest_due);
                const list = expanded ? rowInvoices(c) : [];
                return (
                  <Fragment key={c.id}>
                    <tr>
                      <td>
                        <button type="button" className="ac-toggle" aria-label={expanded ? "Hide invoices" : "Show invoices"}
                          onClick={() => setOpen(expanded ? null : c.id)}>
                          {expanded ? <FiChevronDown /> : <FiChevronRight />}
                        </button>
                      </td>
                      <td>{c.name}{c.code && <div className="ac-sub">{c.code}</div>}</td>
                      <td className="ac-num">{money(c.total_invoiced)}</td>
                      <td className="ac-num">{money(c.total_paid)}</td>
                      <td className="ac-num ac-money-red">{money(c.outstanding)}</td>
                      {bucket && <td className={`ac-num ac-bucket-col ${bucket.tone}`}>{money(bucketAmount(c))}</td>}
                      <td className="ac-num">{Number(c.overdue_amount) > 0 ? money(c.overdue_amount) : "—"}</td>
                      <td>
                        {showDate(c.oldest_due) || "—"}
                        {d != null && d > 0 && <div className="ac-due-late">{d} day{d > 1 ? "s" : ""} overdue</div>}
                      </td>
                      <td className="ac-num">{c.unpaid_count}</td>
                      <td>{showDate(c.last_payment_date) || "—"}</td>
                      <td>
                        <ReminderCell followUp={nextFollowUp(c)} customerName={c.name} onOpen={() => setPanel({ id: c.id, mode: "reminder" })} />
                      </td>
                      <td>
                        <ActionMenu
                          customerName={c.name}
                          expanded={expanded}
                          onViewDetails={() => setOpen(expanded ? null : c.id)}
                          onRecordPayment={() => navigate("/accountant/payments/record", { state: { customerId: c.main_id } })}
                        />
                      </td>
                      <td>
                        <button type="button" className="ac-icon-btn" onClick={() => setPanel({ id: c.id, mode: "history" })}
                          title="History" aria-label={`Activity history for ${c.name}`}>
                          <FiClock />
                        </button>
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="ac-expand-row">
                        <td />
                        <td colSpan={bucket ? 12 : 11}>
                          <div className="ac-expand-box">
                            <h4>Invoices</h4>
                            {list.length ? (
                              // Fixed column widths so every row lines up under its heading.
                              <table className="ac-table" style={{ tableLayout: "fixed", width: "100%" }}>
                                <colgroup>
                                  <col style={{ width: "24%" }} /><col style={{ width: "14%" }} /><col style={{ width: "16%" }} />
                                  <col style={{ width: "16%" }} /><col style={{ width: "16%" }} /><col style={{ width: "14%" }} />
                                </colgroup>
                                <thead>
                                  <tr>
                                    <th style={{ textAlign: "left" }}>Invoice No</th><th style={{ textAlign: "left" }}>Due Date</th>
                                    <th className="ac-num">Invoice Amount</th><th className="ac-num">Paid</th><th className="ac-num">Pending</th>
                                    <th style={{ textAlign: "left" }}>Status</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {list.map((i) => (
                                    <tr key={i.id}>
                                      <td style={{ textAlign: "left" }}>
                                        <button type="button" className="ac-link" style={{ textAlign: "left" }} onClick={() => navigate(`/accountant/invoices/${i.id}`)}>
                                          {i.invoice_number}
                                        </button>
                                      </td>
                                      <td style={{ textAlign: "left" }}>{showDate(i.due_date) || "—"}</td>
                                      <td className="ac-num">{money(i.invoice_amount)}</td>
                                      <td className="ac-num" style={i.paid_amount > 0 ? { color: "#15803d" } : undefined}>{money(i.paid_amount)}</td>
                                      <td className={`ac-num ${i.pending_amount > 0 ? "ac-money-red" : ""}`}>{money(i.pending_amount)}</td>
                                      <td style={{ textAlign: "left" }}><Badge value={i.status} /></td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            ) : (
                              <p className="ac-sub">No invoice details available</p>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              }) : <EmptyRow cols={bucket ? 13 : 12} loading={loading} text="No customers with outstanding amounts" />}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}>Total for all {rows.length} customer{rows.length === 1 ? "" : "s"} shown</td>
                <td className="ac-num">{money(sum(rows, "total_invoiced"))}</td>
                <td className="ac-num">{money(sum(rows, "total_paid"))}</td>
                <td className="ac-num ac-money-red">{money(sum(rows, "outstanding"))}</td>
                {bucket && <td className={`ac-num ac-bucket-col ${bucket.tone}`}>{money(rows.reduce((s, c) => s + bucketAmount(c), 0))}</td>}
                <td className="ac-num">{money(sum(rows, "overdue_amount"))}</td>
                <td colSpan={6} />
              </tr>
            </tfoot>
          </table>
        </div>

        <Pager total={rows.length} page={page} pageSize={pageSize} onPage={setPage} />
      </div>

      {panel && customers.find((c) => c.id === panel.id) && (
        <CustomerReminderPanel
          key={`${panel.id}-${panel.mode}`}
          mode={panel.mode}
          customer={customers.find((c) => c.id === panel.id)}
          invoices={invoices}
          payments={payments}
          followUps={followUps}
          onClose={() => setPanel(null)}
          onChanged={reload}
        />
      )}
    </div>
  );
}

// The ⚡ Action menu: the record's payment actions (separate from Reminder and History).
// The menu is fixed-positioned next to the button, so the table's scroll box never clips it.
function ActionMenu({ customerName, expanded, onViewDetails, onRecordPayment }) {
  const [pos, setPos] = useState(null); // { top, left } while open
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!pos) return undefined;
    const close = () => setPos(null);
    const start = btnRef.current?.getBoundingClientRect();
    // Close when the button actually moves (the page or table scrolled), not on any scroll event.
    const onScroll = () => {
      const now = btnRef.current?.getBoundingClientRect();
      if (!now || !start || Math.abs(now.top - start.top) > 2 || Math.abs(now.left - start.left) > 2) close();
    };
    const onDown = (e) => { if (!menuRef.current?.contains(e.target) && !btnRef.current?.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === "Escape") { close(); btnRef.current?.focus(); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [pos]);

  function toggle() {
    if (pos) return setPos(null);
    const r = btnRef.current.getBoundingClientRect();
    const width = 220;
    const height = 92; // two items
    const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
    const top = r.bottom + 6 + height > window.innerHeight ? Math.max(8, r.top - height - 6) : r.bottom + 6;
    setPos({ top, left });
  }
  const run = (fn) => () => { setPos(null); fn(); };

  return (
    <>
      <button type="button" ref={btnRef} className={`ac-icon-btn${pos ? " active" : ""}`} onClick={toggle}
        aria-haspopup="menu" aria-expanded={Boolean(pos)} title="Action" aria-label={`Actions for ${customerName}`}>
        <FiZap />
      </button>
      {pos && (
        <div ref={menuRef} className="ac-action-menu" role="menu" style={{ top: pos.top, left: pos.left }}>
          <button type="button" role="menuitem" onClick={run(onViewDetails)}><FiEye /> {expanded ? "Hide Details" : "View Details"}</button>
          <button type="button" role="menuitem" onClick={run(onRecordPayment)}><FiCreditCard /> Record Payment</button>
        </div>
      )}
    </>
  );
}

// The reminder bell (icon only, no date): grey when the customer has no open reminder,
// green when one is set, red when it is overdue. The date shows in the tooltip.
// Opens the customer's reminder panel.
function ReminderCell({ followUp, customerName, onOpen }) {
  const late = followUp?.display_status === "OVERDUE";
  const label = followUp
    ? `Reminder ${showDue(followUp.due_date, followUp.due_time)} for ${customerName}${late ? " (overdue)" : ""}`
    : `Set a reminder for ${customerName}`;
  // Hover text: short, without the customer's name (the screen-reader label above keeps it).
  const tip = followUp ? `Reminder ${showDue(followUp.due_date, followUp.due_time)}${late ? " (overdue)" : ""}` : "Set reminder";
  return (
    <button type="button" className={`ac-icon-btn ac-bell-icon${followUp ? (late ? " late" : " on") : ""}`} onClick={onOpen} title={tip} aria-label={label}>
      <FiBell />
    </button>
  );
}
