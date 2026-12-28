import { FiAlertTriangle, FiBarChart2, FiCheckCircle, FiClipboard, FiClock, FiMessageSquare, FiUserX } from "react-icons/fi";
import { AuditPdfButtons, Avatar, Ring } from "./svParts";
import { showDate } from "./reportUtils";
import { kpiLink } from "./kpiLink";
import "./SupervisorReport.css";

// Supervisor report > Dashboard tab: the period at a glance, from the report data.
// onOpenTab(tab): switch to another tab ("overview", "approvals", "audits", "complaints", "followups", "performance").
const hrs = (h) => (h === null || h === undefined ? "—" : h < 24 ? `${Math.round(h)}h` : `${Math.round((h / 24) * 10) / 10}d`);
const pct = (part, whole) => (whole ? Math.round((part * 100) / whole) : null);
const tone = (p) => (p === null ? "#cbd5e1" : p >= 80 ? "#16a34a" : p >= 60 ? "#d97706" : "#e11d48");

function Panel({ icon: Icon, color, title, sub, link, onLink, children }) {
  return (
    <section className="sv-panel">
      <div className="sv-panel-head">
        <span className="sv-panel-ico" style={{ background: `linear-gradient(135deg, ${color}cc, ${color})` }}>{Icon && <Icon />}</span>
        <div>
          <h4>{title}</h4>
          {sub && <span>{sub}</span>}
        </div>
        {link && <button type="button" className="sv-panel-link" onClick={onLink}>{link} →</button>}
      </div>
      {children}
    </section>
  );
}

export default function SupervisorDashboard({ data, onOpenTab }) {
  const t = data.totals || {};
  const rows = data.rows;
  const active = rows.filter((r) => r.visits > 0).sort((a, b) => b.visits - a.visits);
  const maxVisits = Math.max(1, ...active.map((r) => r.visits));
  const auditors = rows.filter((r) => r.audits > 0).sort((a, b) => b.audits - a.audits);
  const maxAudits = Math.max(1, ...auditors.map((r) => r.audits));

  const done = rows.reduce((s, r) => s + r.done, 0);
  const visits = rows.reduce((s, r) => s + r.visits, 0);
  const onTimeDone = rows.reduce((s, r) => s + (r.on_time_pct === null ? 0 : Math.round((r.on_time_pct * r.done) / 100)), 0);
  const donePct = pct(done, visits);
  const onTimePct = pct(onTimeDone, done);
  const overdue = data.followups.filter((f) => f.state === "OVERDUE");
  const openIssues = (t.complaints_open || 0) + overdue.length;
  const stale = data.approvals.waiting.filter((w) => w.waiting_days > 2);
  const missedBy = rows.filter((r) => r.missed > 0).sort((a, b) => b.missed - a.missed);
  const closeTimes = data.complaints.map((c) => c.hours_to_close).filter((h) => h !== null && h !== undefined);
  const avgClose = closeTimes.length ? closeTimes.reduce((s, n) => s + n, 0) / closeTimes.length : null;
  const closed = (t.complaints || 0) - (t.complaints_open || 0);

  // "Still open" list: visits waiting for approval and open complaints, oldest first (at most 5).
  // The days come from the server (waiting_days, days_open).
  const openAll = [
    ...data.approvals.waiting.map((w) => ({
      supervisor_id: w.supervisor_id, supervisor: w.supervisor, days: w.waiting_days, tab: "approvals",
      title: w.customer, sub: `Waiting for approval · ${w.service || w.job_code} · ${w.supervisor}`,
    })),
    ...data.complaints.filter((c) => !c.closed).map((c) => ({
      supervisor_id: c.supervisor_id, supervisor: c.supervisor, days: c.days_open ?? 0, tab: "complaints",
      title: c.customer, sub: `Complaint · ${c.subject || c.category || "—"} · ${c.supervisor}`,
    })),
  ].sort((a, b) => b.days - a.days);
  const openItems = openAll.slice(0, 5);
  const openCount = openAll.length;

  const alerts = [
    stale.length > 0 && { color: "#e11d48", icon: FiClock, text: "Waiting for approval over 2 days", sub: `oldest ${Math.max(...stale.map((w) => w.waiting_days))} days`, count: stale.length, tab: "approvals" },
    t.complaints_open > 0 && { color: "#d97706", icon: FiAlertTriangle, text: "Complaints still open", sub: "raised in this period", count: t.complaints_open, tab: "complaints" },
    overdue.length > 0 && { color: "#e11d48", icon: FiMessageSquare, text: "Feedback follow-ups overdue", sub: "site audits / supervisor visits", count: overdue.length, tab: "followups" },
    ...missedBy.slice(0, 4).map((r) => ({ color: "#be123c", icon: FiUserX, text: `${r.name} · missed visits`, sub: `${r.missed} of ${r.visits} scheduled visits missed`, count: r.missed, tab: "overview" })),
  ].filter(Boolean);

  return (
    <div className="sv-stack">
      {/* Headline banner */}
      <section className="sv-hero">
        <div>
          <h3>Supervisor performance</h3>
          <p>
            {active.length} of {rows.length} supervisor{rows.length === 1 ? "" : "s"} had visits in this period · {visits} visit{visits === 1 ? "" : "s"} scheduled on their jobs.
          </p>
        </div>
        {[
          ["Visits done", donePct, donePct === null ? "—" : `${donePct}%`, `${done} of ${visits}`, "overview"],
          ["On time", onTimePct, onTimePct === null ? "—" : `${onTimePct}%`, `${onTimeDone} on the day`, "performance"],
          // ring: approved vs still waiting; middle: the average time to approve
          ["Avg approval", pct(t.approved || 0, (t.approved || 0) + (t.waiting_approval || 0)), hrs(t.avg_approval_hours), `${t.approved || 0} approved · ${t.waiting_approval || 0} waiting`, "approvals"],
          ["Open issues", openIssues ? 100 : 0, String(openIssues), `${t.complaints_open || 0} complaints · ${overdue.length} overdue`, "complaints"],
        ].map(([label, value, center, note, tab]) => (
          // Each figure opens the tab with its details.
          <div key={label} className="sv-hero-kpi sv-hero-link" {...kpiLink(() => onOpenTab(tab), label.toLowerCase())}>
            <Ring value={value} size={58} stroke={6} color="#ffffff" track="rgba(255,255,255,.22)" label={center} fs={13} />
            <div style={{ minWidth: 0 }}>
              <b>{label}</b>
              <small>{note}</small>
            </div>
          </div>
        ))}
      </section>

      <div className="sv-grid">
        <Panel icon={FiBarChart2} color="#0d9488" title="Visits by supervisor" sub="Done, missed and pending on their jobs" link="Overview" onLink={() => onOpenTab("overview")}>
          {active.length ? (
            <>
              <div className="sv-bars">
                {active.map((r, i) => {
                  const pending = r.pending + r.awaiting;
                  const p = pct(r.done, r.visits);
                  return (
                    <div key={r.id} className="sv-bar-row">
                      <span className="sv-bar-who"><Avatar id={r.id} name={r.name} size={28} /><b title={r.name}>{r.name}</b></span>
                      <span className="sv-bar-track">
                        <span className="sv-bar-fill" style={{ width: `${(r.visits / maxVisits) * 100}%`, animationDelay: `${i * 60}ms` }}>
                          {r.done > 0 && <span className="sv-seg done" style={{ flex: r.done }} title={`Done ${r.done}`} />}
                          {r.missed > 0 && <span className="sv-seg missed" style={{ flex: r.missed }} title={`Missed ${r.missed}`} />}
                          {pending > 0 && <span className="sv-seg pending" style={{ flex: pending }} title={`Pending ${pending}`} />}
                        </span>
                      </span>
                      <span className="sv-bar-end" style={{ color: tone(p) }}>{p}%<small>{r.done}/{r.visits}</small></span>
                    </div>
                  );
                })}
              </div>
              <div className="sv-legend">
                <span><i style={{ background: "#16a34a" }} />Done</span>
                <span><i style={{ background: "#e11d48" }} />Missed</span>
                <span><i style={{ background: "#d97706" }} />Pending</span>
              </div>
            </>
          ) : (
            <div className="sv-empty">No visits on supervised jobs in this period</div>
          )}
        </Panel>

        <Panel icon={FiAlertTriangle} color="#e11d48" title="Needs attention" sub="What to follow up first">
          {alerts.length ? (
            <div className="sv-alerts">
              {alerts.map((a, i) => (
                <button key={i} type="button" className="sv-alert" style={{ "--a": a.color }} onClick={() => onOpenTab(a.tab)}>
                  <span className="sv-alert-ico"><a.icon /></span>
                  <span className="sv-alert-text"><b>{a.text}</b><small>{a.sub}</small></span>
                  <span className="sv-alert-count">{a.count}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="sv-allclear"><FiCheckCircle size={22} /> All clear — nothing needs attention right now.</div>
          )}
        </Panel>

        <Panel icon={FiClock} color="#d97706" title="Approvals & complaints" sub="How quickly supervisors act" link="Approvals" onLink={() => onOpenTab("approvals")}>
          <div className="sv-gauges">
            <div className="sv-gauge">
              <Ring value={pct(t.approved || 0, (t.approved || 0) + (t.waiting_approval || 0))} size={84} stroke={9} color="#16a34a"
                label={`${t.approved || 0}`} sub="approved" fs={18} />
              <div>
                <b>Visit approvals</b>
                <div className="sv-gauge-big">{hrs(t.avg_approval_hours)}</div>
                <small>average time to approve<br />{t.waiting_approval || 0} waiting now</small>
              </div>
            </div>
            <div className="sv-gauge">
              <Ring value={pct(closed, t.complaints || 0)} size={84} stroke={9} color="#e11d48" label={`${closed}/${t.complaints || 0}`} sub="closed" fs={16} />
              <div>
                <b>Complaints</b>
                <div className="sv-gauge-big">{hrs(avgClose)}</div>
                <small>average time to close<br />{t.complaints_open || 0} still open</small>
              </div>
            </div>
          </div>
          {/* What is still open: visits waiting for approval and open complaints, oldest first */}
          {openItems.length > 0 ? (
            <div className="sv-audits">
              <h5>Still open</h5>
              {openItems.map((o, i) => (
                <button key={i} type="button" className="sv-audit sv-open" onClick={() => onOpenTab(o.tab)}>
                  <Avatar id={o.supervisor_id} name={o.supervisor} size={28} />
                  <span className="sv-audit-text">
                    <b title={o.title}>{o.title}</b>
                    <small>{o.sub}</small>
                  </span>
                  <span className={`sv-audit-chip ${o.days >= 7 ? "late" : "wip"}`}>{o.days === 0 ? "today" : `${o.days} day${o.days === 1 ? "" : "s"}`}</span>
                </button>
              ))}
              {openCount > openItems.length && (
                <button type="button" className="sv-panel-link" style={{ justifySelf: "start" }} onClick={() => onOpenTab("complaints")}>
                  + {openCount - openItems.length} more →
                </button>
              )}
            </div>
          ) : (
            <div className="sv-allclear" style={{ marginTop: 14 }}><FiCheckCircle size={20} /> Nothing waiting for approval and no open complaints.</div>
          )}
          <p className="sv-footnote">Approval times are recorded from 05 Dec 2026.</p>
        </Panel>

        <Panel icon={FiClipboard} color="#7c3aed" title="Site audits" sub="Audits done by each supervisor, with their reports" link="All audits" onLink={() => onOpenTab("audits")}>
          {auditors.length ? (
            <div className="sv-bars">
              {auditors.map((r, i) => (
                <div key={r.id} className="sv-bar-row">
                  <span className="sv-bar-who"><Avatar id={r.id} name={r.name} size={28} /><b title={r.name}>{r.name}</b></span>
                  <span className="sv-bar-track">
                    <span className="sv-bar-fill" style={{ width: `${(r.audits / maxAudits) * 100}%`, animationDelay: `${i * 60}ms` }}>
                      <span className="sv-seg audit" style={{ flex: 1 }} />
                    </span>
                  </span>
                  <span className="sv-bar-end">{r.audits}<small>audit{r.audits === 1 ? "" : "s"}</small></span>
                </div>
              ))}
              {/* The latest five audits, each with its report PDF */}
              <div className="sv-audits">
                <h5>Latest audits</h5>
                {[...data.audits].sort((a, b) => String(b.audit_date).localeCompare(String(a.audit_date))).slice(0, 5).map((a) => (
                  <div key={a.id} className="sv-audit">
                    <Avatar id={a.supervisor_id} name={a.supervisor} size={28} />
                    <span className="sv-audit-text">
                      <b title={a.customer}>{a.customer}</b>
                      <small>{a.audit_number || "Audit"} · {showDate(a.audit_date)} · {a.supervisor}</small>
                    </span>
                    <span className={`sv-audit-chip ${a.status === "SUBMITTED" ? "done" : "wip"}`}>{a.status === "SUBMITTED" ? "Submitted" : "In progress"}</span>
                    <AuditPdfButtons audit={a} compact />
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="sv-empty">No site audits in this period</div>
          )}
        </Panel>
      </div>
    </div>
  );
}
