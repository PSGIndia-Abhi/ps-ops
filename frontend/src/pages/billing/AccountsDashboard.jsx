import { useEffect, useState } from "react";
import { useNavigate, useOutletContext } from "react-router-dom";
import { FiAlertTriangle, FiCheckCircle, FiClock, FiDownload, FiEdit3, FiFileText, FiInbox, FiMail, FiPlayCircle, FiPrinter, FiRefreshCw, FiSearch, FiSend } from "react-icons/fi";
import { billingGet, billingPost, downloadFile, qs, useBilling } from "./billingApi";
import { amount, dmy, monthLabel, periodLabel, rupees, rupeesShort, thisMonth } from "./format";
import IssueDialog from "./IssueDialog";
import Donut from "./Donut";
import CustomerFilter from "./CustomerFilter";
import { Kpi, Msg, MonthPicker } from "./ui";
import useDebounced from "./useDebounced";
import { BILLING_HOME } from "./access";
import { RowsSkeleton } from "./Skeletons";
import TileDetails from "../../components/TileDetails";
import { BillingPipeline, InvoicedTrend, ProgressRings } from "./DashboardCharts";

// Accounts dashboard: the month at a glance and the three one-click actions.
//   Generate all ready  -> drafts for every contract whose SOS is in and nothing blocks it
//   Issue all drafts    -> checks every draft, shows all warnings, issues (and emails per profile)
//   Download all issued -> every issued invoice of the month in one PDF (or with print copies)

const EMAIL_LABEL = { SENT: ["Email sent", "ok"], FAILED: ["Email failed", "err"] };

// Billing to-do (one table): the stage a contract is in now, and the filter chips over it.
const STAGES = {
  READY: { label: "Ready to bill", tone: "blue", order: 0 },
  DRAFT: { label: "Draft - to issue", tone: "violet", order: 1 },
  BLOCKED: { label: "Blocked", tone: "grey", order: 2 },
  SOS: { label: "Waiting for SOS", tone: "amber", order: 3 },
};
const TODO_CHIPS = [
  { key: "all", label: "All", tone: "dark" },
  { key: "late", label: "Missed bill date", tone: "red" },
  { key: "SOS", label: "Waiting for SOS", tone: "amber" },
  { key: "READY", label: "Ready to bill", tone: "blue" },
  { key: "BLOCKED", label: "Blocked", tone: "grey" },
];

// Every contract of the dashboard's lists once (they overlap: a late one is also waiting or ready).
function todoList(data) {
  if (!data) return [];
  const lateKeys = new Set((data.late || []).map((r) => `${r.contract_id}|${r.period_start}`));
  const byKey = new Map();
  for (const r of [...(data.waiting_sos || []), ...(data.ready || []), ...(data.blocked || []), ...(data.late || [])]) {
    const key = `${r.contract_id}|${r.period_start}`;
    if (byKey.has(key)) continue;
    const stage = r.sos === "PENDING" ? "SOS" : r.already_drafted ? "DRAFT" : r.blocking ? "BLOCKED" : "READY";
    byKey.set(key, { ...r, key, stage, late: lateKeys.has(key) });
  }
  return [...byKey.values()].sort(
    (a, b) =>
      Number(b.late) - Number(a.late) ||
      (b.missed_days || 0) - (a.missed_days || 0) ||
      STAGES[a.stage].order - STAGES[b.stage].order ||
      String(a.customer).localeCompare(String(b.customer))
  );
}

export default function AccountsDashboard() {
  const { me } = useOutletContext();
  const navigate = useNavigate();
  const [month, setMonth] = useState(thisMonth());
  const [picked, setPicked] = useState([]); // customer filter: [] = all customers
  const [search, setSearch] = useState("");
  const q = useDebounced(search);
  const { data, error, loading, reload } = useBilling(`/dashboard${qs({ month, company_ids: picked.join(","), q })}`);
  // Live: refreshed every 2 minutes (numbers and charts animate to the new values).
  const [updatedAt, setUpdatedAt] = useState(null);
  useEffect(() => {
    if (data) setUpdatedAt(new Date());
  }, [data]);
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, 120000);
    return () => clearInterval(id);
  }, [reload]);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState({});
  const [issuing, setIssuing] = useState(null);
  const [lateOpen, setLateOpen] = useState(false); // the "Late" tile's details
  const [todoFilter, setTodoFilter] = useState("all"); // Billing to-do chip
  const todoRows = todoList(data);
  const todoCounts = todoRows.reduce(
    (c, r) => {
      c.all += 1;
      if (r.late) c.late += 1;
      c[r.stage] = (c[r.stage] || 0) + 1;
      return c;
    },
    { all: 0, late: 0 }
  );
  const todoShown = todoRows.filter((r) => todoFilter === "all" || (todoFilter === "late" ? r.late : r.stage === todoFilter));
  const k = data?.kpis;
  const canGenerate = me.can("GENERATE_INVOICE");
  const canIssue = me.can("ISSUE_INVOICE");

  async function generateAll() {
    if (!data?.ready.length) return;
    setBusy("generate");
    setMsg({});
    try {
      const r = await billingPost("/runs", { month, contract_ids: data.ready.map((x) => x.contract_id) });
      setMsg({ ok: `${r.drafts.length} draft${r.drafts.length === 1 ? "" : "s"} created${r.skipped.length ? `, ${r.skipped.length} skipped (${r.skipped.map((s) => `${s.customer || s.contract_code}: ${s.reason}`).join("; ")})` : ""}. Review them, then Issue all.` });
      reload();
    } catch (err) {
      setMsg({ error: err.message });
    } finally {
      setBusy("");
    }
  }

  async function issueAll() {
    setBusy("issue");
    setMsg({});
    try {
      const r = await billingGet("/invoices?status=DRAFT&page_size=200");
      if (!r.rows.length) setMsg({ ok: "There are no drafts to issue." });
      else setIssuing(r.rows); // every draft is checked in the dialog; ones with errors are listed, not issued
    } catch (err) {
      setMsg({ error: err.message });
    } finally {
      setBusy("");
    }
  }

  async function downloadAll(copies) {
    setBusy(copies);
    setMsg({});
    try {
      const r = await downloadFile(`/invoices/download${qs({ month, copies })}`, `Invoices ${monthLabel(month)}.pdf`);
      setMsg({ ok: `Downloaded ${r.count ? `${r.count} invoice(s) - ` : ""}${r.name}` });
    } catch (err) {
      setMsg({ error: err.message });
    } finally {
      setBusy("");
    }
  }

  const goRun = () => navigate(`${BILLING_HOME}/run`);
  // Pipeline steps and progress rings open the list behind them, for the month shown.
  const openStep = (key) => {
    const go = {
      due: `${BILLING_HOME}/run?view=month&month=${month}`,
      sos: `${BILLING_HOME}/sos?view=month&month=${month}&status=SUBMITTED`,
      waiting: `${BILLING_HOME}/sos?view=month&month=${month}&status=NOT_STARTED`,
      billed: `${BILLING_HOME}/invoices?month=${month}&status=ISSUED`,
      emailed: `${BILLING_HOME}/invoices?month=${month}&status=ISSUED&show=EMAILED`,
      paid: `${BILLING_HOME}/invoices?month=${month}&status=ISSUED&show=PAID`,
    }[key];
    if (go) navigate(go);
  };
  const goSos = (r) => navigate(`${BILLING_HOME}/sos/${encodeURIComponent(r.company_id)}?month=${String(r.period_start).slice(0, 7)}`);

  return (
    <div className="ac-page">
      {lateOpen && (
        <TileDetails
          title="Late - past the bill-by day"
          summary={monthLabel(month)}
          tone="#ef4444"
          rows={data?.late || []}
          rowKey={(r) => r.contract_id}
          onRow={(r) => (r.sos === "PENDING" ? goSos(r) : goRun())}
          empty="Nobody is late."
          onClose={() => setLateOpen(false)}
          columns={[
            { key: "customer", label: "Customer" },
            { key: "contract_code", label: "Contract" },
            { key: "period", label: "Period", render: (r) => periodLabel(r.period_start, r.period_end), text: (r) => periodLabel(r.period_start, r.period_end) },
            { key: "missed_days", label: "Days late", align: "right", render: (r) => <span className="tdx-bad">{r.missed_days > 0 ? r.missed_days : "—"}</span> },
            {
              key: "state",
              label: "State",
              render: (r) => <span className={`bl-tag ${r.sos === "PENDING" ? "warn" : r.already_drafted ? "info" : "err"}`}>{r.sos === "PENDING" ? "Waiting for SOS" : r.already_drafted ? "Draft - issue it" : "Not billed"}</span>,
              text: (r) => (r.sos === "PENDING" ? "Waiting for SOS" : r.already_drafted ? "Draft" : "Not billed"),
            },
          ]}
        />
      )}
      <div className="ac-head">
        <div>
          <h1 className="ac-title">Billing dashboard</h1>
          <p className="ac-sub ad-live">
            <span className="ad-live-dot" aria-hidden="true" /> Live · {monthLabel(month)}
            {updatedAt ? ` · updated ${updatedAt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : ""}
          </p>
        </div>
        <div className="ac-actions ad-filters">
          <div className="bl-search ad-search">
            <FiSearch aria-hidden="true" />
            <input className="ac-input" placeholder="Customer or invoice…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
          </div>
          <CustomerFilter
            options={(data?.customers || []).map((c) => ({ id: c.company_id, name: c.name, group: c.group, outlets: c.outlets }))}
            value={picked}
            onChange={setPicked}
          />
          <MonthPicker value={month} fallback={thisMonth()} onChange={setMonth} />
          <button type="button" className={`bl-refresh ${loading ? "spin" : ""}`} onClick={reload} disabled={loading} title="Refresh now" aria-label="Refresh now"><FiRefreshCw /></button>
        </div>
      </div>
      <Msg error={error} />

      {/* One-click actions */}
      <div className="ad-actions">
        <button type="button" className="ad-action blue" disabled={!canGenerate || busy || !k?.ready} onClick={generateAll}>
          <span className="ad-action-icon"><FiPlayCircle /></span>
          <span className="ad-action-text"><b>{busy === "generate" ? "Generating…" : `Generate all ready (${k?.ready ?? 0})`}</b><span>{k?.ready ? `${rupees(k.ready_value)} incl. GST · SOS received, nothing blocking` : "Nothing ready to bill"}</span></span>
        </button>
        <button type="button" className="ad-action green" disabled={!canIssue || busy || !k?.drafts} onClick={issueAll}>
          <span className="ad-action-icon"><FiSend /></span>
          <span className="ad-action-text"><b>{busy === "issue" ? "Loading…" : `Issue all drafts (${k?.drafts ?? 0})`}</b><span>{k?.drafts ? `${rupees(k.drafts_value)} · checked first, emailed as per profile` : "No drafts waiting"}</span></span>
        </button>
        <div className="ad-action purple as-group">
          <span className="ad-action-icon"><FiDownload /></span>
          <span className="ad-action-text"><b>Download all issued ({k?.issued ?? 0})</b><span>One PDF for {monthLabel(month)}</span></span>
          <span className="ad-action-btns">
            <button type="button" className="ac-btn sm" disabled={busy || !k?.issued} onClick={() => downloadAll("original")}><FiFileText /> {busy === "original" ? "…" : "Originals"}</button>
            <button type="button" className="ac-btn sm" disabled={busy || !k?.issued} onClick={() => downloadAll("print")}><FiPrinter /> {busy === "print" ? "…" : "Print copies"}</button>
          </span>
        </div>
      </div>
      <Msg {...msg} />

      <div className="ac-kpis ad-kpis">
        <Kpi color="blue" label="SOS received" icon={FiInbox} progress={k && k.sos_customers ? (k.sos_submitted * 100) / k.sos_customers : null} value={k ? `${k.sos_submitted} / ${k.sos_customers}` : "—"} note="from the Service Coordinator" onClick={() => navigate(`${BILLING_HOME}/sos?month=${month}`)} />
        <Kpi color="green" label="Ready to bill" icon={FiPlayCircle} value={k?.ready ?? "—"} note={k ? rupeesShort(k.ready_value) : ""} onClick={goRun} />
        <Kpi color="orange" label="Waiting for SOS" icon={FiClock} value={k?.waiting_sos ?? "—"} note="cannot bill yet" onClick={() => navigate(`${BILLING_HOME}/sos?month=${month}&status=NOT_STARTED`)} />
        <Kpi color="purple" label="Drafts" icon={FiEdit3} value={k?.drafts ?? "—"} note={k ? rupeesShort(k.drafts_value) : ""} onClick={() => navigate(`${BILLING_HOME}/drafts`)} />
        <Kpi color="blue" label="Issued" icon={FiFileText} value={k?.issued ?? "—"} note={k ? rupeesShort(k.issued_value) : ""} onClick={() => navigate(`${BILLING_HOME}/invoices`)} />
        <Kpi color="red" label="Late" icon={FiAlertTriangle} value={k?.late ?? "—"} note="past the bill-by day" onClick={() => setLateOpen(true)} />
      </div>

      <div className="ad-grid">
        <section className="ac-card ad-panel ad-chartcard">
          <div className="bl-panel-title"><h3 className="ac-card-title" style={{ margin: 0 }}>Billing status - {monthLabel(month)}</h3></div>
          <Donut
            title="Billing status"
            centerValue={k ? k.issued : "—"}
            centerLabel={k ? `issued of ${k.issued + k.drafts + k.ready + k.waiting_sos}` : ""}
            emptyText="Nothing to bill"
            segments={[
              { key: "issued", label: "Issued", value: k?.issued || 0, color: "#e0a800" },
              { key: "drafts", label: "Drafts", value: k?.drafts || 0, color: "#eb6834" },
              { key: "ready", label: "Ready to bill", value: k?.ready || 0, color: "#1baf7a" },
              { key: "waiting", label: "Waiting for SOS", value: k?.waiting_sos || 0, color: "#3b82f6" },
            ]}
          />
        </section>

        <section className="ac-card ad-panel ad-chartcard">
          <div className="bl-panel-title"><h3 className="ac-card-title" style={{ margin: 0 }}>Collections - {monthLabel(month)}</h3><span className="ac-sub">{rupeesShort(k?.issued_value || 0)} invoiced</span></div>
          <Donut
            title="Collections"
            centerValue={k && k.issued_value ? `${Math.round((k.collected * 100) / k.issued_value)}%` : "—"}
            centerLabel="collected"
            emptyText="Nothing invoiced"
            segments={[
              { key: "collected", label: "Collected", value: k?.collected || 0, display: rupeesShort(k?.collected || 0), color: "#0d9488" },
              { key: "pending", label: "Pending", value: k?.pending || 0, display: rupeesShort(k?.pending || 0), color: "#6d5ce8" },
            ]}
          />
        </section>

        <section className="ac-card ad-panel">
          <div className="bl-panel-title"><h3 className="ac-card-title" style={{ margin: 0 }}>Invoiced - last 6 months</h3></div>
          <InvoicedTrend trend={data?.trend || []} month={month} />
          {/* The same numbers as a table, for screen readers. */}
          <table className="ad-sr-only">
            <caption>Invoiced per month</caption>
            <tbody>{(data?.trend || []).map((t) => <tr key={t.month}><th>{monthLabel(t.month)}</th><td>{amount(t.value)}</td><td>{t.invoices}</td></tr>)}</tbody>
          </table>
        </section>

        {/* Billing pipeline (funnel) and the month's progress rings. */}
        <section className="ac-card ad-panel ad-span2">
          <div className="bl-panel-title"><h3 className="ac-card-title" style={{ margin: 0 }}>Billing pipeline - {monthLabel(month)}</h3><span className="ac-sub">How far this month's {k?.due ?? 0} contracts have moved</span></div>
          {loading && !data ? <RowsSkeleton rows={4} /> : <BillingPipeline k={k} onOpen={openStep} />}
        </section>
        <section className="ac-card ad-panel">
          <div className="bl-panel-title"><h3 className="ac-card-title" style={{ margin: 0 }}>Month progress</h3><span className="ac-sub">{monthLabel(month)}</span></div>
          <ProgressRings k={k} onOpen={openStep} />
        </section>

        {/* Billing to-do: every contract of the month once, in the stage it is in now (waiting for SOS,
            blocked, ready to bill, draft), late ones first. The chips filter it. */}
        <section className="ac-card ad-panel ad-span3 adt">
          <div className="bl-panel-title">
            <h3 className="ac-card-title" style={{ margin: 0 }}>Billing to-do - {monthLabel(month)}</h3>
            <button type="button" className="bl-link" onClick={() => navigate(`${BILLING_HOME}/drafts`)}>Drafts to issue ({k?.drafts ?? 0}) →</button>
          </div>
          <div className="adt-chips" role="tablist" aria-label="Filter the to-do list">
            {TODO_CHIPS.map((c) => (
              <button
                key={c.key}
                type="button"
                role="tab"
                aria-selected={todoFilter === c.key}
                className={`adt-chip ${c.tone} ${todoFilter === c.key ? "on" : ""}`}
                onClick={() => setTodoFilter(c.key)}
              >
                {c.label} <span>{todoCounts[c.key] || 0}</span>
              </button>
            ))}
          </div>
          {loading && !data ? <RowsSkeleton rows={4} /> : !todoShown.length ? (
            <div className="ad-empty ok"><FiCheckCircle /> {todoFilter === "all" ? "Nothing to do for this month." : "Nothing here."}</div>
          ) : (
            <div className="adt-wrap">
              <table className="adt-table">
                <thead>
                  <tr><th>Customer</th><th>Contract</th><th>Period</th><th>Stage</th><th>Late by</th><th className="r">Amount</th><th aria-label="Action" /></tr>
                </thead>
                <tbody>
                  {todoShown.map((r) => {
                    const st = STAGES[r.stage];
                    return (
                      <tr key={r.key} className={r.late ? "late" : ""}>
                        <td><b>{r.customer}</b>{r.group && <span className="ac-sub adt-group">{r.group}</span>}</td>
                        <td>{r.contract_code}</td>
                        <td>{periodLabel(r.period_start, r.period_end)}</td>
                        <td><span className={`adt-stage ${st.tone}`} title={r.stage === "BLOCKED" ? (r.warnings || []).join(" · ") : undefined}>{st.label}</span></td>
                        <td className={r.late ? "adt-late" : "adt-muted"}>{!r.late ? "—" : r.missed_days > 0 ? `${r.missed_days} day${r.missed_days === 1 ? "" : "s"}` : "Late"}</td>
                        <td className="r">{r.estimated_total == null ? <span className="adt-muted">—</span> : <b className="bl-num">{rupees(r.estimated_total)}</b>}</td>
                        <td className="r">
                          {r.stage === "SOS" ? <button type="button" className="adt-btn" onClick={() => goSos(r)}>Open SOS →</button>
                            : r.stage === "DRAFT" ? <button type="button" className="adt-btn" onClick={() => navigate(`${BILLING_HOME}/drafts`)}>Issue →</button>
                            : <button type="button" className={`adt-btn ${r.stage === "READY" ? "primary" : ""}`} onClick={goRun}>Bill Run →</button>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="adt-foot ac-sub">
            <span>Late ones first</span>
            <span>{todoShown.length} of {todoRows.length} shown</span>
          </div>
        </section>

        <section className="ac-card ad-panel ad-span3">
          <div className="bl-panel-title"><h3 className="ac-card-title" style={{ margin: 0 }}><FiMail /> Recently issued</h3><button type="button" className="bl-link" onClick={() => navigate(`${BILLING_HOME}/invoices`)}>All →</button></div>
          {!data?.recent.length ? <div className="ad-empty">Nothing issued in {monthLabel(month)} yet.</div> : (
            <div className="cd-list">
              {data.recent.map((r) => {
                const [label, cls] = EMAIL_LABEL[r.email_status] || ["Not emailed", ""];
                return (
                  <div key={r.id} className="cd-item static">
                    <span className="cd-item-main"><b>{r.invoice_number}</b><span className="ac-sub">{r.customer} · {dmy(r.invoice_date)}</span></span>
                    <span className={`bl-tag ${cls}`}>{label}</span>
                    <b className="bl-num">{rupees(r.total)}</b>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {issuing && <IssueDialog drafts={issuing} qtyChoice onDone={() => reload()} onClose={() => { setIssuing(null); reload(); }} />}
    </div>
  );
}
