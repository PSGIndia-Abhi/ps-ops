import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiAlertTriangle, FiArrowLeft, FiCheckCircle, FiCheckSquare, FiClock, FiPhoneCall, FiSearch, FiSmile, FiX } from "react-icons/fi";
import { ExportButton, FilterBar, FilterSelect, People, PeriodPicker, PersonPicker, Pill, StatTile, Table } from "./reportParts";
import FeedbackDashboard from "./FeedbackDashboard";
import { showDate, showDateTime, usePeriod, usePeriodReport } from "./reportUtils";
import "./ReportsHub.css";
import BrandLoader from "../../components/BrandLoader";

// Reports > Feedback Module (/admin/reports/feedback), and a collector's own report
// (Feedback Desk > My report, mine): the server limits it to their calls and tickets.
// Summary cards + tabs: By collector (admin only), Calls, Tickets. Excel download.
// Admin: everyone or one collector (person picker, ?user_id=) - the same rows as their own report.
// API: GET /api/reports/feedback?from=YYYY-MM-DD&to=YYYY-MM-DD[&user_id=][&format=xlsx]
const CALL_STATUS = {
  DONE: ["Done", "ok"],
  TO_CALL: ["To call", "info"],
  NOT_ANSWERED: ["Not answered", "warn"],
  WRONG_NUMBER: ["Wrong number", "bad"],
  FORM_SENT: ["Form sent", "info"],
  FORM_RECEIVED: ["Form received", "info"],
};
const RESULT = { GOOD: ["Good", "ok"], ISSUE: ["Issue", "bad"], NO_RESPONSE: ["No response", "muted"] };
const TICKET_STATUS = { ACTION_PENDING: ["Action pending", "warn"], CLOSED: ["Closed", "ok"] };
const PRIORITY = { LOW: ["Low", "muted"], MEDIUM: ["Medium", "info"], HIGH: ["High", "warn"], VERY_HIGH: ["Very high", "bad"] };
const ACTION = {
  RESOLVED_ON_CALL: "Resolved on call", SCHEDULE_REVISIT: "Revisit", ESCALATE_OPERATIONS: "Escalated to operations",
  OTHER: "Other", SITE_AUDIT: "Site audit", SUPERVISOR_VISIT: "Supervisor visit", SALES: "Sales",
};
const pct = (a, b) => (b ? Math.round((a * 100) / b) : 0);

export default function FeedbackReport({ mine = false }) {
  const navigate = useNavigate();
  const period = usePeriod();
  const [tab, setTab] = useState("dashboard");
  const [search, setSearch] = useState("");
  const [person, setPerson] = useState(null); // admin: null = all collectors
  const { data, loading, error, startLoading } = usePeriodReport("/api/reports/feedback", period, mine ? null : person);
  const personName = data?.person?.name;
  const single = mine || Boolean(person); // one person's report: no per-collector breakdown

  // Filters for the Calls and Tickets tabs ("" = all); they combine with the search box.
  const NO_CALL_FILTERS = { status: "", result: "", collector: "", customer: "" };
  const NO_TICKET_FILTERS = { status: "", priority: "", department: "", action: "", customer: "" };
  const [callF, setCallF] = useState(NO_CALL_FILTERS);
  const [ticketF, setTicketF] = useState(NO_TICKET_FILTERS);
  const setCall = (k) => (v) => setCallF((f) => ({ ...f, [k]: v }));
  const setTicket = (k) => (v) => setTicketF((f) => ({ ...f, [k]: v }));

  const q = search.trim().toLowerCase();
  const match = (...vals) => !q || vals.flat().some((v) => String(v || "").toLowerCase().includes(q));
  const collectors = (data?.collectors || []).filter((r) => match(r.name));
  const allCalls = data?.calls || [];
  const allTickets = data?.complaints || [];
  const calls = allCalls.filter((r) =>
    match(r.customer, r.site, r.collector, r.done_by) &&
    (!callF.status || r.raw_status === callF.status) &&
    (!callF.result || (callF.result === "NONE" ? !r.result : r.result === callF.result)) &&
    (!callF.collector || (callF.collector === "NONE" ? !r.collector : r.collector === callF.collector)) &&
    (!callF.customer || r.customer === callF.customer));
  const complaints = allTickets.filter((r) =>
    match(r.ticket, r.customer, r.site, r.service_label, r.technician, r.raised_by, r.issue_summary) &&
    (!ticketF.status || r.status === ticketF.status) &&
    (!ticketF.priority || r.priority === ticketF.priority) &&
    (!ticketF.department || (ticketF.department === "NONE" ? !(r.departments || []).length : (r.departments || []).some((d) => d.kind === ticketF.department))) &&
    (!ticketF.action || r.action === ticketF.action) &&
    (!ticketF.customer || r.customer === ticketF.customer));
  const callFiltered = Object.values(callF).some(Boolean) || Boolean(q);
  const ticketFiltered = Object.values(ticketF).some(Boolean) || Boolean(q);
  const s = data?.summary;

  // Choices from the data on screen (only what exists in this period).
  const uniqSorted = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const callCustomers = uniqSorted(allCalls.map((c) => c.customer));
  const callCollectors = uniqSorted(allCalls.map((c) => c.collector));
  const ticketCustomers = uniqSorted(allTickets.map((t) => t.customer));
  const ticketDepts = [...new Map(allTickets.flatMap((t) => t.departments || []).map((d) => [d.kind, d.name])).entries()];
  const ticketActions = uniqSorted(allTickets.map((t) => t.action));

  const tabs = [
    ["dashboard", "Dashboard"],
    ...(single ? [] : [["collectors", "By collector", data?.collectors.length]]),
    ["calls", "Calls", data ? (callFiltered ? `${calls.length} of ${allCalls.length}` : allCalls.length) : undefined],
    ["complaints", "Tickets", data ? (ticketFiltered ? `${complaints.length} of ${allTickets.length}` : allTickets.length) : undefined],
  ];

  return (
    <div className="rh-page rp-page">
      <div className="rh-head rp-head">
        <div>
          {!mine && (
            <button type="button" className="rh-back" onClick={() => navigate("/admin/reports")}>
              <FiArrowLeft aria-hidden="true" /> All reports
            </button>
          )}
          <h2>{mine ? "My feedback report" : personName ? `Feedback report · ${personName}` : "Feedback report"}</h2>
          <p className="rh-sub">
            {period.label} · {mine ? "your feedback calls and the tickets you raised" : personName ? `${personName}'s calls and the tickets they raised` : "all collectors: feedback calls scheduled, done and tickets raised"}
          </p>
        </div>
        <ExportButton path="/api/reports/feedback" period={period} userId={mine ? null : person} sheet={{ collectors: "By collector", calls: "Calls", complaints: "Tickets" }[tab] || null} name={mine ? "My feedback report" : "Feedback report"} />
      </div>

      <div className="rp-toolbar">
        <PeriodPicker period={period} />
        {!mine && (
          <PersonPicker people={data?.people || []} value={person} allLabel="All collectors"
            onChange={(id) => { startLoading(); setPerson(id); if (id && tab === "collectors") setTab("dashboard"); }} />
        )}
        <div className="rp-tabs" role="tablist">
          {tabs.map(([k, l, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
              {l} {n !== undefined && <b>{n}</b>}
            </button>
          ))}
        </div>
        {tab !== "dashboard" && (
          <label className="rp-search">
            <FiSearch aria-hidden="true" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search collector, customer, ticket…" aria-label="Search" />
            {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear search"><FiX /></button>}
          </label>
        )}
      </div>

      {error && <div className="rp-error">{error}</div>}

      {loading && !data ? (
        <BrandLoader label="Loading report" />
      ) : data ? (
        <>
          <div className="rp-tiles six">
            <StatTile onClick={() => { setSearch(""); setTab("calls"); }} tone="blue" icon={FiPhoneCall} label="Calls scheduled" value={s.scheduled} note={`${s.attempts} call attempts`} />
            <StatTile onClick={() => { setSearch(""); setTab("calls"); }} tone="green" icon={FiCheckCircle} label="Calls done" value={s.done} share={pct(s.done, s.scheduled)} note="of scheduled calls" />
            <StatTile onClick={() => { setSearch(""); setTab("calls"); }} tone="teal" icon={FiClock} label="Pending" value={s.pending + s.overdue} share={pct(s.pending + s.overdue, s.scheduled)}
              note={`${s.not_answered} not answered · ${s.wrong_number} wrong no.`} />
            <StatTile onClick={() => { setSearch(""); setTab("calls"); }} tone="amber" icon={FiSmile} label="Satisfaction" value={s.satisfaction === null ? "—" : `${s.satisfaction}%`}
              share={s.satisfaction} note={`${s.good} good · ${s.issue} with issue`} />
            <StatTile onClick={() => { setSearch(""); setTab("complaints"); }} tone="violet" icon={FiAlertTriangle} label="Tickets raised" value={s.complaints} note={`${s.complaints_open} still open`} />
            <StatTile onClick={() => { setSearch(""); setTab("complaints"); }} tone="rose" icon={FiCheckSquare} label="Tickets closed" value={s.complaints_closed} share={pct(s.complaints_closed, s.complaints)} note="of tickets raised" />
          </div>

          {/* filters sit under the summary tiles */}
          {data && tab === "calls" && (
            <FilterBar shown={calls.length} total={allCalls.length} noun="calls" active={callFiltered}
              onClear={() => { setCallF(NO_CALL_FILTERS); setSearch(""); }}>
              <FilterSelect label="Status" value={callF.status} onChange={setCall("status")}
                options={Object.entries(CALL_STATUS).map(([k, [l]]) => [k, l])} />
              <FilterSelect label="Result" value={callF.result} onChange={setCall("result")}
                options={[...Object.entries(RESULT).map(([k, [l]]) => [k, l]), ["NONE", "No result yet"]]} />
              {!single && (
                <FilterSelect label="Collector" value={callF.collector} onChange={setCall("collector")}
                  options={[...callCollectors.map((n) => [n, n]), ["NONE", "Not assigned"]]} />
              )}
              <FilterSelect label="Customer" value={callF.customer} onChange={setCall("customer")} options={callCustomers.map((n) => [n, n])} />
            </FilterBar>
          )}
          {data && tab === "complaints" && (
            <FilterBar shown={complaints.length} total={allTickets.length} noun="tickets" active={ticketFiltered}
              onClear={() => { setTicketF(NO_TICKET_FILTERS); setSearch(""); }}>
              <FilterSelect label="Status" value={ticketF.status} onChange={setTicket("status")}
                options={Object.entries(TICKET_STATUS).map(([k, [l]]) => [k, l])} />
              <FilterSelect label="Priority" value={ticketF.priority} onChange={setTicket("priority")}
                options={Object.entries(PRIORITY).reverse().map(([k, [l]]) => [k, l])} />
              <FilterSelect label="Department" value={ticketF.department} onChange={setTicket("department")}
                options={[...ticketDepts, ["NONE", "Not sent to a department"]]} />
              <FilterSelect label="Action" value={ticketF.action} onChange={setTicket("action")}
                options={ticketActions.map((a) => [a, ACTION[a] || a])} />
              <FilterSelect label="Customer" value={ticketF.customer} onChange={setTicket("customer")} options={ticketCustomers.map((n) => [n, n])} />
            </FilterBar>
          )}

          {tab === "dashboard" && <FeedbackDashboard data={data} from={period.from} to={period.to} mine={single} onOpenTab={(t) => { setSearch(""); setTab(t); }} />}

          {tab === "collectors" && (
            <Table
              empty="No feedback calls scheduled in this period"
              head={["Collector", "Scheduled", "Done", "Pending", "Not answered", "Attempts", "Good", "Issue", "Satisfaction", "Tickets raised", "Tickets closed"]}
              num={[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]}
              rows={collectors.map((r) => (r.id === null ? [
                // No collector yet: these calls can't have been made - only how many are waiting.
                <span key="n" className="rp-name"><b className="rp-waiting">Not assigned</b><small>waiting for a collector</small></span>,
                <span key="s" className="rp-warn">{r.scheduled}</span>,
                "—", "—", "—", "—", "—", "—", "—", "—", "—",
              ] : [
                <span key="n" className="rp-name"><b>{r.name}</b><small>{pct(r.done, r.scheduled)}% done</small></span>,
                r.scheduled,
                r.done,
                r.pending + r.overdue,
                r.not_answered,
                r.attempts,
                r.good,
                <span key="i" className={r.issue ? "rp-warn" : ""}>{r.issue}</span>,
                r.satisfaction === null ? "—" : `${r.satisfaction}%`,
                r.complaints,
                r.complaints_closed,
              ]))}
            />
          )}

          {tab === "calls" && (
            <Table
              empty="No feedback calls scheduled in this period"
              head={["Customer", "Due date", "Collector", "Status", "Result", "Attempts", "Last call", "Done by"]}
              num={[5]}
              rows={calls.map((r) => [
                <span key="c" className="rp-name"><b>{r.customer}</b>{r.site && <small>{r.site}</small>}</span>,
                showDate(r.due_date),
                r.collector || <span key="u" className="rp-muted">Not assigned</span>,
                <Pill key="s" map={CALL_STATUS} value={r.raw_status} />,
                r.result ? <Pill key="r" map={RESULT} value={r.result} /> : <span key="r" className="rp-muted">—</span>,
                r.attempts,
                showDateTime(r.last_call_at),
                r.done_by ? <span key="d" className="rp-name"><span>{r.done_by}</span><small>{showDateTime(r.done_at)}</small></span> : <span key="d" className="rp-muted">—</span>,
              ])}
            />
          )}

          {tab === "complaints" && (
            <Table
              empty="No tickets raised in this period"
              head={["Ticket", "Customer", "Service", "Technician", "Priority", "Action", "Departments", "Status", "Raised by"]}
              rows={complaints.map((r) => [
                <span key="t" className="rp-name"><b>{r.ticket}</b>{r.issue_summary && <small>{r.issue_summary}</small>}</span>,
                <span key="c" className="rp-name"><b>{r.customer}</b>{r.site && <small>{r.site}</small>}</span>,
                r.service_label || <span key="v" className="rp-muted">—</span>,
                <People key="p" list={r.technician ? [r.technician] : []} empty="—" />,
                <Pill key="p2" map={PRIORITY} value={r.priority} />,
                ACTION[r.action] || r.action,
                (r.departments || []).length ? (
                  <span key="dp" className="rp-chips">
                    {r.departments.map((d) => (
                      <span key={d.kind} className={`rp-dept ${d.status === "DONE" ? "done" : "pending"}`} title={d.status === "DONE" ? `Done${d.done_by ? ` by ${d.done_by}` : ""}` : "Pending"}>
                        {d.name}
                      </span>
                    ))}
                  </span>
                ) : <span key="dp" className="rp-muted">—</span>,
                <span key="s" className="rp-name"><Pill map={TICKET_STATUS} value={r.status} />{r.closed_at && <small>Closed {showDate(r.closed_at)}</small>}</span>,
                <span key="b" className="rp-name"><span>{r.raised_by || "—"}</span><small>{showDate(r.created_at)}</small></span>,
              ])}
            />
          )}
        </>
      ) : null}
    </div>
  );
}
