import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiAlertCircle, FiArrowLeft, FiCheckCircle, FiClipboard, FiDownload, FiMessageSquare, FiRefreshCw, FiSearch, FiUsers, FiX } from "react-icons/fi";
import { apiFetch, safeJson } from "../../api";
import { PersonPicker, Pill, Table } from "./reportParts";
import { showDate, showDateTime } from "./reportUtils";
import SupervisorDashboard from "./SupervisorDashboard";
import SupervisorPerformance from "./SupervisorPerformance";
import { AuditPdfButtons } from "./svParts";
import "./ReportsHub.css";
import "./SupervisorReport.css";

// Reports > Supervisor (/admin/reports/supervisors): for a period and one supervisor (or all) -
//   Overview (one row per supervisor), Approvals (waiting now / approved with time taken), Site audits,
//   Complaints, Feedback follow-ups and Reschedules. Excel downloads all of it.
// API: GET /api/reports/supervisors?from=&to=[&user_id=][&format=xlsx]
const pad = (n) => String(n).padStart(2, "0");
const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const hrs = (h) => (h === null || h === undefined ? "—" : h < 24 ? `${Math.round(h)} h` : `${Math.round((h / 24) * 10) / 10} days`);
const TICKET = { OPEN: ["Open", "warn"], IN_PROGRESS: ["In progress", "info"], VISIT_SCHEDULED: ["Visit scheduled", "info"], RESOLVED: ["Resolved", "ok"], CLOSED: ["Closed", "ok"] };
const FOLLOW = { DONE: ["Done", "ok"], PENDING: ["Pending", "warn"], OVERDUE: ["Overdue", "bad"] };
const AUDIT = { SUBMITTED: ["Submitted", "ok"], IN_PROGRESS: ["In progress", "warn"] };

// The summary strip on each list tab: [icon, colour, value, label].
const avgOf = (list) => (list.length ? list.reduce((s, n) => s + n, 0) / list.length : null);
const STRIP = {
  overview: (d) => [
    [FiUsers, "#4f46e5", d.rows.length, `supervisors · ${d.rows.filter((r) => r.visits).length} with visits`],
    [FiCheckCircle, "#16a34a", d.totals.done ?? 0, `visits done of ${d.totals.visits ?? 0}`],
    [FiAlertCircle, "#e11d48", d.totals.missed ?? 0, "visits missed"],
    [FiUsers, "#0d9488", d.rows.reduce((s, r) => s + r.team, 0), "technicians in their teams"],
  ],
  approvals: (d) => [
    [FiClipboard, "#d97706", d.approvals.waiting.length, "waiting for approval now"],
    [FiAlertCircle, "#e11d48", d.totals.oldest_waiting_days ?? 0, "days the oldest has waited"],
    [FiCheckCircle, "#16a34a", d.approvals.approved.length, "visits approved in the period"],
    [FiRefreshCw, "#4f46e5", hrs(d.totals.avg_approval_hours), "average time to approve"],
  ],
  audits: (d) => [
    [FiClipboard, "#7c3aed", d.audits.length, "site audits done"],
    [FiUsers, "#4f46e5", new Set(d.audits.map((a) => a.supervisor_id)).size, "supervisors who audited"],
    [FiCheckCircle, "#16a34a", d.audits.filter((a) => a.status === "SUBMITTED").length, "submitted"],
    [FiRefreshCw, "#d97706", d.audits.filter((a) => a.status !== "SUBMITTED").length, "still in progress"],
  ],
  complaints: (d) => [
    [FiAlertCircle, "#e11d48", d.complaints.length, "complaints raised"],
    [FiCheckCircle, "#16a34a", d.complaints.filter((c) => c.closed).length, "closed"],
    [FiClipboard, "#d97706", d.complaints.filter((c) => !c.closed).length, "still open"],
    [FiRefreshCw, "#4f46e5", hrs(avgOf(d.complaints.map((c) => c.hours_to_close).filter((h) => h !== null))), "average time to close"],
  ],
  followups: (d) => [
    [FiMessageSquare, "#0d9488", d.followups.length, "assigned from feedback calls"],
    [FiCheckCircle, "#16a34a", d.followups.filter((f) => f.state === "DONE").length, "done"],
    [FiClipboard, "#d97706", d.followups.filter((f) => f.state === "PENDING").length, "pending"],
    [FiAlertCircle, "#e11d48", d.followups.filter((f) => f.state === "OVERDUE").length, "overdue"],
  ],
  changes: (d) => [
    [FiRefreshCw, "#d97706", d.changes.length, "reschedules and reassignments"],
    [FiClipboard, "#4f46e5", d.changes.filter((c) => c.type === "Rescheduled").length, "visits rescheduled"],
    [FiUsers, "#0d9488", d.changes.filter((c) => c.type === "Reassigned").length, "jobs reassigned"],
    [FiAlertCircle, "#e11d48", d.changes.filter((c) => !c.reason).length, "with no reason given"],
  ],
};

function Strip({ items }) {
  return (
    <div className="sv-strip">
      {items.map(([Icon, color, value, label]) => (
        <div key={label} className="sv-strip-item" style={{ "--c": color }}>
          <span className="sv-strip-ico">{Icon && <Icon />}</span>
          <span>
            <b>{value}</b>
            <small>{label}</small>
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * mine: the logged-in supervisor's own report (Supervisor Panel > My Report, /supervisor/report) -
 * no supervisor picker or back link; the server limits it to them.
 */
export default function SupervisorReport({ mine = false }) {
  const navigate = useNavigate();
  const [from, setFrom] = useState(() => `${todayYmd().slice(0, 7)}-01`);
  const [to, setTo] = useState(todayYmd);
  const [person, setPerson] = useState(null); // null = all supervisors
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("dashboard");
  const [search, setSearch] = useState("");
  const [downloading, setDownloading] = useState(false);

  const query = `?from=${from}&to=${to}${person ? `&user_id=${encodeURIComponent(person)}` : ""}`;

  useEffect(() => {
    let live = true;
    setLoading(true);
    apiFetch(`/api/reports/supervisors${query}`)
      .then(async (res) => {
        const body = await safeJson(res);
        if (!res?.ok) throw new Error(body?.error || "Could not load the report");
        if (live) { setData(body); setError(""); }
      })
      .catch((err) => live && setError(err.message))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [query]);

  async function download() {
    setDownloading(true);
    try {
      const res = await apiFetch(`/api/reports/supervisors${query}&format=xlsx`);
      if (!res?.ok) throw new Error((await safeJson(res))?.error || "Could not download the report");
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") || "";
      const name = decodeURIComponent((cd.match(/filename="?([^";]+)"?/) || [])[1] || "Supervisor report.xlsx");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err.message);
    } finally {
      setDownloading(false);
    }
  }

  const q = search.trim().toLowerCase();
  const match = (...vals) => !q || vals.some((v) => String(v || "").toLowerCase().includes(q));
  const showSup = !person && !mine; // the Supervisor column only when all are shown

  const tabs = data
    ? [
        ["dashboard", "Dashboard"],
        mine ? ["performance", "My score"] : ["performance", "Performance", data.rows.filter((r) => r.score !== null).length],
        ["overview", "Overview", data.rows.length],
        ["approvals", "Approvals", data.approvals.waiting.length + data.approvals.approved.length],
        ["audits", "Site audits", data.audits.length],
        ["complaints", "Complaints", data.complaints.length],
        ["followups", "Feedback follow-ups", data.followups.length],
        ["changes", "Reschedules", data.changes.length],
      ]
    : [];
  const sup = (r) => (showSup ? [r.supervisor || "—"] : []);
  const supHead = showSup ? ["Supervisor"] : [];

  return (
    <div className="rh-page rp-page sv-page">
      <div className="rh-head rp-head">
        <div>
          {!mine && (
            <button type="button" className="rh-back" onClick={() => navigate("/admin/reports")}>
              <FiArrowLeft aria-hidden="true" /> All reports
            </button>
          )}
          <h2>{mine ? "My report" : data?.person ? `Supervisor report · ${data.person.name}` : "Supervisor report"}</h2>
          <p className="rh-sub">
            {showDate(from)} – {showDate(to)} ·{" "}
            {mine
              ? "your team's visits, approvals, site audits, complaints and follow-ups"
              : data?.person
                ? "this supervisor's team, approvals, audits, complaints and follow-ups"
                : "every supervisor: team performance, approvals, audits, complaints and follow-ups"}
          </p>
        </div>
        <button type="button" className="rh-back" onClick={download} disabled={downloading || !data}>
          <FiDownload aria-hidden="true" /> {downloading ? "Preparing…" : "Excel"}
        </button>
      </div>

      <div className="rp-toolbar">
        <label className="rp-month">
          From
          <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="From date" />
        </label>
        <label className="rp-month">
          To
          <input type="date" value={to} min={from} max={todayYmd()} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label="To date" />
        </label>
        {!mine && <PersonPicker people={data?.people || []} value={person} allLabel="All supervisors" onChange={(id) => setPerson(id)} />}
        <div className="rp-tabs" role="tablist">
          {tabs.map(([k, l, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
              {l} {n !== undefined && <b>{n}</b>}
            </button>
          ))}
        </div>
        {!["overview", "dashboard", "performance"].includes(tab) && (
          <label className="rp-search">
            <FiSearch aria-hidden="true" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customer, job, reason…" aria-label="Search" />
            {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear search"><FiX /></button>}
          </label>
        )}
      </div>

      {error && <div className="rp-error">{error}</div>}

      {loading && !data ? (
        <div className="rp-loading">Loading report…</div>
      ) : data ? (
        <>
          {/* List tabs: a small summary strip for that tab (Dashboard and Performance have their own views). */}
          {STRIP[tab] && <Strip items={STRIP[tab](data)} />}

          {tab === "dashboard" && <SupervisorDashboard data={data} onOpenTab={(k) => { setSearch(""); setTab(k); }} />}

          {tab === "performance" && <SupervisorPerformance rows={data.rows} mine={mine} onPick={(id) => !mine && setPerson(id)} />}

          {tab === "overview" && (
            <Table
              empty="No supervisors found"
              head={["Supervisor", "Team", "Jobs", "Visits", "Done", "Missed", "Pending", "On time", "Awaiting approval", "Avg approval", "Audits", "Complaints (open)", "Avg close", "Follow-ups (overdue)", "Resched. / Reassigned"]}
              num={[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]}
              rows={data.rows.map((r) => [
                <button key="n" type="button" className="rp-name" onClick={() => setPerson(r.id)} style={{ all: "unset", cursor: "pointer" }} title="Show only this supervisor">
                  <b>{r.name}</b>{r.branch && <small>{r.branch}</small>}
                </button>,
                r.team,
                r.jobs,
                r.visits,
                r.done,
                <span key="m" className={r.missed ? "rp-bad" : ""}>{r.missed}</span>,
                r.pending,
                r.on_time_pct === null ? "—" : `${r.on_time_pct}%`,
                <span key="w" className={r.waiting_approval ? "rp-warn" : ""}>{r.waiting_approval}</span>,
                hrs(r.avg_approval_hours),
                r.audits,
                <span key="c">{r.complaints} <small className={r.complaints_open ? "rp-warn" : "rp-muted"}>({r.complaints_open})</small></span>,
                hrs(r.avg_close_hours),
                <span key="f">{r.followups} <small className={r.followups_overdue ? "rp-bad" : "rp-muted"}>({r.followups_overdue})</small></span>,
                `${r.rescheduled} / ${r.reassigned}`,
              ])}
            />
          )}

          {tab === "approvals" && (
            <>
              <h3 className="sv-sec">Waiting for approval now <span>{data.approvals.waiting.length}</span></h3>
              <Table
                empty="No visits are waiting for approval"
                head={[...supHead, "Customer", "Job", "Service", "Scheduled", "Waiting since", "Days"]}
                num={[showSup ? 6 : 5]}
                rows={data.approvals.waiting.filter((w) => match(w.supervisor, w.customer, w.job_code, w.service)).map((w) => [
                  ...sup(w), w.customer, w.job_code, w.service, showDate(w.scheduled_on), showDateTime(w.waiting_since),
                  <span key="d" className={w.waiting_days >= 2 ? "rp-bad" : ""}>{w.waiting_days}</span>,
                ])}
              />
              <h3 className="sv-sec">Approved in the period <span>{data.approvals.approved.length}</span></h3>
              <Table
                empty="No visits were approved in this period"
                // time taken and approved-by are recorded from 05 Dec 2026; older approvals show "—"
                head={[...supHead, "Approved by", "Customer", "Job", "Service", "Approved at", "Time taken"]}
                rows={data.approvals.approved.filter((a) => match(a.supervisor, a.approved_by, a.customer, a.job_code, a.service)).map((a) => [
                  ...sup(a), a.approved_by || "—", a.customer, a.job_code, a.service, showDateTime(a.approved_at), hrs(a.hours),
                ])}
              />
            </>
          )}

          {tab === "audits" && (
            <Table
              empty="No site audits in this period"
              head={[...supHead, "Audit", "Date", "Customer", "Type", "Status", "Risk", "Report"]}
              rows={data.audits.filter((a) => match(a.supervisor, a.audit_number, a.customer, a.type)).map((a) => [
                ...sup(a), a.audit_number || "—", showDate(a.audit_date), a.customer, a.type || "—", <Pill key="s" map={AUDIT} value={a.status} />, a.risk || "—",
                <AuditPdfButtons key="pdf" audit={a} />,
              ])}
            />
          )}

          {tab === "complaints" && (
            <Table
              empty="No complaints raised in this period"
              head={[...supHead, "Customer", "Subject", "Priority", "Status", "Raised", "Time to close"]}
              rows={data.complaints.filter((c) => match(c.supervisor, c.customer, c.subject, c.category)).map((c) => [
                ...sup(c), c.customer, c.subject || "—", c.priority || "—", <Pill key="s" map={TICKET} value={c.status} />, showDateTime(c.raised_at), hrs(c.hours_to_close),
              ])}
            />
          )}

          {tab === "followups" && (
            <Table
              empty="No site audits or supervisor visits were assigned from feedback in this period"
              head={[...supHead, "Ticket", "Action", "Customer", "Issue", "Due", "Done", "State"]}
              rows={data.followups.filter((f) => match(f.supervisor, f.ticket_number, f.customer, f.issue, f.action)).map((f) => [
                ...sup(f), f.ticket_number || "—", f.action, f.customer, f.issue || "—", showDate(f.due_at), showDate(f.done_at), <Pill key="s" map={FOLLOW} value={f.state} />,
              ])}
            />
          )}

          {tab === "changes" && (
            <Table
              empty="No reschedules or reassignments in this period"
              head={[...supHead, "Type", "Change", "Reason", "By", "When", "Customer", "Job"]}
              rows={data.changes.filter((c) => match(c.supervisor, c.reason, c.customer, c.job_code, c.by)).map((c) => [
                ...sup(c), c.type, c.change, c.reason || <span key="r" className="rp-muted">No reason given</span>, c.by || "—", showDateTime(c.at), c.customer, c.job_code,
              ])}
            />
          )}
        </>
      ) : null}
    </div>
  );
}
