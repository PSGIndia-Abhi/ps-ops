import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  FiActivity, FiAlertTriangle, FiArrowUpCircle, FiAward, FiBarChart2, FiCheckCircle, FiClipboard, FiFlag, FiFrown,
  FiMeh, FiPhoneCall, FiPieChart, FiSearch, FiShoppingBag, FiSmile, FiTool, FiTrendingUp, FiUserCheck,
  FiBriefcase, FiClock, FiDollarSign, FiZap,
} from "react-icons/fi";
import { Card } from "./reportParts";
import { kpiLink } from "./kpiLink";

// Feedback report > Dashboard tab: the month at a glance, built from the report data
// (calls, tickets, collectors) - no extra request. Each card uses its own kind of chart.
// onOpenTab(tab): switch the report to a list tab ("calls", "complaints", "collectors").
const C = { done: "#2563eb", open: "#f59e0b", grid: "#eef2f7", axis: "#94a3b8" };
const pct = (a, b) => (b ? Math.round((a * 100) / b) : 0);

// Call status colours (validated together; always shown with names + counts beside them).
const STATUS = [
  ["DONE", "Done", "#16a34a"],
  ["TO_CALL", "To call", "#2563eb"],
  ["NOT_ANSWERED", "Not answered", "#d97706"],
  ["FORM_SENT", "Form sent", "#7c3aed"],
  ["FORM_RECEIVED", "Form received", "#0d9488"],
  ["WRONG_NUMBER", "Wrong number", "#e11d48"],
];
// Ticket priority, most urgent first (validated palette).
const PRIORITY = [
  ["VERY_HIGH", "Very high", "#e11d48"],
  ["HIGH", "High", "#d97706"],
  ["MEDIUM", "Medium", "#2563eb"],
  ["LOW", "Low", "#0d9488"],
];
const ACTION = {
  RESOLVED_ON_CALL: ["Resolved on call", FiPhoneCall, "green"],
  SCHEDULE_REVISIT: ["Revisit", FiTool, "blue"],
  ESCALATE_OPERATIONS: ["Escalated to operations", FiArrowUpCircle, "rose"],
  SITE_AUDIT: ["Site audit", FiSearch, "violet"],
  SUPERVISOR_VISIT: ["Supervisor visit", FiUserCheck, "teal"],
  SALES: ["Sales", FiShoppingBag, "amber"],
  OTHER: ["Other", FiFlag, "slate"],
};
const COLLECTORS_SHOWN = 6;

/** Calls due per day of the period (from - to, YYYY-MM-DD): done vs not done yet. */
function byDay(calls, from, to) {
  const rows = [];
  const index = new Map();
  const oneMonth = from.slice(0, 7) === to.slice(0, 7);
  for (let d = new Date(`${from}T00:00:00`); d <= new Date(`${to}T00:00:00`) && rows.length < 400; d.setDate(d.getDate() + 1)) {
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    index.set(date, rows.length);
    // The axis shows the day number; across months, "15 Nov".
    rows.push({ date, day: oneMonth ? String(d.getDate()) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }), done: 0, open: 0 });
  }
  for (const c of calls) {
    const i = index.get(String(c.due_date || "").slice(0, 10));
    if (i === undefined) continue;
    if (c.raw_status === "DONE") rows[i].done += 1;
    else rows[i].open += 1;
  }
  return rows;
}

function DayTip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const done = payload.find((p) => p.dataKey === "done")?.value || 0;
  const open = payload.find((p) => p.dataKey === "open")?.value || 0;
  const date = new Date(`${payload[0].payload.date}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  return (
    <div className="fd-tip">
      <b>{date}</b>
      <span><i style={{ background: C.done }} />Done <strong>{done}</strong></span>
      <span><i style={{ background: C.open }} />Not done <strong>{open}</strong></span>
    </div>
  );
}

/** Progress ring (SVG) with the % in the middle. size / stroke / colour adjustable. */
function Ring({ value, label, size = 132, stroke = 14, color = "url(#fdRingGrad)" }) {
  const r = (size - stroke) / 2 - 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(value, 100));
  const mid = size / 2;
  return (
    <svg className="fd-ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${v}% ${label || ""}`}>
      <defs>
        <linearGradient id="fdRingGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#22c55e" /><stop offset="100%" stopColor="#2563eb" /></linearGradient>
      </defs>
      <circle cx={mid} cy={mid} r={r} fill="none" stroke="#e8eef8" strokeWidth={stroke} />
      {v > 0 && (
        <circle cx={mid} cy={mid} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`} transform={`rotate(-90 ${mid} ${mid})`} />
      )}
      <text x={mid} y={label ? mid + 2 : mid + size * 0.08} textAnchor="middle" className="fd-ring-v" style={{ fontSize: size * 0.2 }}>{v}%</text>
      {label && <text x={mid} y={mid + size * 0.16} textAnchor="middle" className="fd-ring-l">{label}</text>}
    </svg>
  );
}

function StatusDonut({ calls }) {
  const slices = STATUS.map(([k, label, color]) => ({ key: k, label, color, value: calls.filter((c) => c.raw_status === k).length }));
  const total = calls.length;
  if (!total) return <div className="fd-empty">No calls in this period</div>;
  const shown = slices.filter((x) => x.value > 0);
  return (
    <div className="sd-donut">
      <div className="sd-donut-chart">
        <ResponsiveContainer width="100%" height={170}>
          <PieChart>
            <Pie data={shown} dataKey="value" nameKey="label" innerRadius={60} outerRadius={78} cornerRadius={6}
              paddingAngle={shown.length > 1 ? 4 : 0} stroke="#fff" strokeWidth={2} startAngle={90} endAngle={-270} isAnimationActive={false}>
              {shown.map((x) => <Cell key={x.key} fill={x.color} />)}
            </Pie>
            <Tooltip formatter={(v, n) => [`${v} call${v === 1 ? "" : "s"}`, n]} />
          </PieChart>
        </ResponsiveContainer>
        <div className="sd-donut-mid"><b>{total}</b><span>calls</span></div>
      </div>
      <ul className="sd-donut-legend">
        {slices.map((x) => (
          <li key={x.key} className={x.value ? "" : "zero"}>
            <i style={{ background: x.color }} />
            <span>{x.label}</span>
            <b>{x.value}</b>
            <small>{pct(x.value, total)}%</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ResultTiles({ s }) {
  const total = s.good + s.issue + s.no_response;
  const tiles = [
    ["Good", s.good, <FiSmile key="i" />, "green", "#16a34a"],
    ["Issue", s.issue, <FiFrown key="i" />, "rose", "#e11d48"],
    ["No response", s.no_response, <FiMeh key="i" />, "slate", "#64748b"],
  ];
  if (!total) return <div className="fd-empty">No results yet</div>;
  return (
    <div className="fd-results">
      {tiles.map(([label, n, icon, tone, color]) => (
        <div key={label} className={`fd-result ${tone}`}>
          <span className="fd-result-ico" aria-hidden="true">{icon}</span>
          <Ring value={pct(n, total)} size={72} stroke={8} color={color} />
          <b>{n}</b>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

/** Priority as one segmented strip (most urgent first) with a chip per level underneath. */
function PriorityStrip({ tickets }) {
  const rows = PRIORITY.map(([k, label, color]) => ({ key: k, label, color, value: tickets.filter((t) => t.priority === k).length }));
  if (!tickets.length) return <div className="fd-empty">No tickets raised</div>;
  return (
    <div className="fd-prio">
      <div className="fd-prio-bar" role="img" aria-label={rows.map((r) => `${r.label} ${r.value}`).join(", ")}>
        {rows.filter((r) => r.value).map((r) => (
          <i key={r.key} style={{ flexGrow: r.value, background: r.color }} title={`${r.label}: ${r.value}`}>
            {r.value}
          </i>
        ))}
      </div>
      <div className="fd-prio-chips">
        {rows.map((r) => (
          <span key={r.key} className={r.value ? "" : "zero"}>
            <i style={{ background: r.color }} />{r.label}<b>{r.value}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

const DEPT_ICON = { OPERATIONS: FiTool, ACCOUNTS: FiDollarSign, SALES_TEAM: FiShoppingBag };
const DEPT_TONE = { OPERATIONS: "blue", ACCOUNTS: "violet", SALES_TEAM: "amber" };

/** One card per department the tickets were sent to: sent, done / pending bar, avg days to close. */
function DepartmentCards({ departments }) {
  if (!departments.length) {
    return <EmptyStrip icon={<FiBriefcase />} text="Not sent to any department yet" note="Tickets sent to Operations, Accounts or Sales show here." />;
  }
  return (
    <div className="fd-depts">
      {departments.map((d) => {
        const Icon = DEPT_ICON[d.kind] || FiBriefcase;
        return (
          <div key={d.kind} className={`fd-dept ${DEPT_TONE[d.kind] || "teal"}`}>
            <div className="fd-dept-top">
              <span className="fd-dept-ico" aria-hidden="true"><Icon /></span>
              <span className="fd-dept-name" title={d.name}>{d.name}</span>
              <span className="fd-dept-pct">{pct(d.done, d.sent)}%</span>
            </div>
            <div className="fd-dept-n"><b>{d.sent}</b><span>ticket{d.sent === 1 ? "" : "s"} sent</span></div>
            <div className="fd-dept-bar" role="img" aria-label={`${d.done} done, ${d.pending} pending`}>
              {d.done > 0 && <i className="done" style={{ flexGrow: d.done }} />}
              {d.pending > 0 && <i className="pending" style={{ flexGrow: d.pending }} />}
            </div>
            <div className="fd-dept-foot">
              <span><i className="done" />{d.done} done</span>
              <span className={d.pending ? "warn" : ""}><i className="pending" />{d.pending} pending</span>
              <span className="fd-dept-avg">{d.avg_days_to_close === null ? "—" : `${d.avg_days_to_close}d`} avg</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ActionList({ tickets }) {
  const counts = new Map();
  for (const t of tickets) counts.set(t.action, (counts.get(t.action) || 0) + 1);
  const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (!rows.length) return <div className="fd-empty">No tickets raised</div>;
  return (
    <ul className="fd-actions">
      {rows.map(([k, n]) => {
        const [label, Icon, tone] = ACTION[k] || [k, FiFlag, "slate"];
        return (
          <li key={k} className={tone}>
            <span className="fd-action-ico" aria-hidden="true"><Icon /></span>
            <span className="fd-action-label">{label}</span>
            <span className="fd-action-n">{n}</span>
            <small>{pct(n, tickets.length)}%</small>
          </li>
        );
      })}
    </ul>
  );
}

/** A slim "nothing here" strip instead of a big empty box. */
function EmptyStrip({ icon, text, note, tone = "slate" }) {
  return (
    <div className={`fd-empty-strip ${tone}`}>
      <span className="fd-empty-ico" aria-hidden="true">{icon}</span>
      <div><b>{text}</b>{note && <small>{note}</small>}</div>
    </div>
  );
}

const initials = (n) => String(n || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("") || "?";

/**
 * Collector profile cards: header band (avatar, name, rank, ring for % done) and a row of stat
 * boxes. "Not assigned" (calls with no collector) is a separate amber card: only how many wait.
 */
function CollectorCards({ people, onViewCalls }) {
  if (!people.length) return <div className="fd-empty">No collectors with calls in this period</div>;
  const collectors = people.filter((p) => p.id !== null);
  const waiting = people.find((p) => p.id === null);
  return (
    <ul className="fd-pcards">
      {collectors.map((p, i) => {
        const rate = pct(p.done, p.scheduled);
        const level = rate >= 80 ? "good" : rate >= 50 ? "ok" : "low";
        return (
          <li key={p.id} className={`fd-pcard ${p.id === "other" ? "other" : ""}`}>
            <div className="fd-pcard-head">
              <span className="fd-pcard-av" aria-hidden="true">{p.id === "other" ? "…" : initials(p.name)}</span>
              <div className="fd-pcard-who">
                <b title={p.name}>{p.name}</b>
                <span>
                  {p.id === "other" ? "Not feedback collectors" : `#${i + 1} · Feedback collector`}
                </span>
                <em className={`fd-pcard-level ${level}`}>
                  {level === "good" ? "On track" : level === "ok" ? "Catching up" : "Behind"}
                </em>
              </div>
              <div className="fd-pcard-ring">
                <Ring value={rate} size={70} stroke={8} color="#ffffff" />
                <small>done</small>
              </div>
            </div>
            <div className="fd-pcard-stats">
              <div><b>{p.done}<small>/{p.scheduled}</small></b><span>calls done</span></div>
              <div><b>{p.pending + p.overdue}</b><span>pending</span></div>
              <div><b>{p.attempts}</b><span>attempts</span></div>
              <div className="sat"><b>{p.satisfaction === null ? "—" : `${p.satisfaction}%`}</b><span>satisfied</span></div>
              <div className="tix"><b>{p.complaints}</b><span>tickets</span></div>
            </div>
          </li>
        );
      })}
      {waiting && (
        <li className="fd-pcard waiting">
          <div className="fd-wait-body">
            <span className="fd-wait-ico" aria-hidden="true"><FiAlertTriangle /></span>
            <div>
              <b>Not assigned</b>
              <span>No collector yet, so these calls can't be made. Assign a collector to start calling.</span>
            </div>
          </div>
          <div className="fd-wait-foot">
            <div className="fd-wait-n"><b>{waiting.scheduled}</b><span>call{waiting.scheduled === 1 ? "" : "s"} waiting for a collector</span></div>
            {onViewCalls && <button type="button" className="fd-more" onClick={onViewCalls}>View these calls <span aria-hidden="true">→</span></button>}
          </div>
        </li>
      )}
    </ul>
  );
}

/** The "no tickets" state: a cheerful all-clear banner with a few figures, not an empty box. */
function TicketsAllClear({ s, calls }) {
  return (
    <div className="fd-allclear">
      <div className="fd-allclear-main">
        <span className="fd-allclear-badge" aria-hidden="true"><FiCheckCircle /></span>
        <div>
          <b>All clear - no tickets in this period</b>
          <span>Customers reported no issues that needed action.</span>
        </div>
      </div>
      <div className="fd-allclear-figs">
        <div><b>0</b><span>tickets raised</span></div>
        <div><b>{s.good + s.issue + s.no_response}</b><span>calls with a result</span></div>
        <div><b>{s.satisfaction === null ? "—" : `${s.satisfaction}%`}</b><span>satisfaction</span></div>
        <div><b>{calls.length}</b><span>calls in this period</span></div>
      </div>
    </div>
  );
}

export default function FeedbackDashboard({ data, from, to, mine, onOpenTab = () => {} }) {
  const [allPeople, setAllPeople] = useState(false);
  const s = data.summary;
  const calls = data.calls;
  const tickets = data.complaints;
  const answered = s.good + s.issue + s.no_response;
  const days = byDay(calls, from, to);
  const hasDays = days.some((d) => d.done || d.open);
  const people = (data.collectors || []).filter((c) => c.scheduled > 0).sort((a, b) => {
    const rank = (x) => (x.id === null ? 2 : x.id === "other" ? 1 : 0); // real collectors first
    return rank(a) - rank(b) || pct(b.done, b.scheduled) - pct(a.done, a.scheduled);
  });
  const shownPeople = allPeople ? people : people.slice(0, COLLECTORS_SHOWN);
  const toCalls = calls.length > 0 && { label: "View calls", onClick: () => onOpenTab("calls") };
  const toTickets = tickets.length > 0 && { label: "View tickets", onClick: () => onOpenTab("complaints") };

  return (
    <div className="fd-grid sd-dash">
      {/* Headline: ring + key figures */}
      <section className="fd-card sd-hero">
        <Ring value={pct(s.done, s.scheduled)} label="done" />
        <div className="sd-hero-main">
          <span className="fd-hero-label">Feedback calls completed in this period</span>
          <b>{s.done}<small> of {s.scheduled} scheduled</small></b>
          <div className="sd-kpis">
            <div className="green sd-kpi-link" {...kpiLink(() => onOpenTab("calls"), "the calls")}><i aria-hidden="true"><FiSmile /></i><b>{s.satisfaction === null ? "—" : `${s.satisfaction}%`}</b><span>satisfaction</span></div>
            <div className="blue sd-kpi-link" {...kpiLink(() => onOpenTab("calls"), "the calls")}><i aria-hidden="true"><FiPhoneCall /></i><b>{s.attempts}</b><span>call attempts</span></div>
            <div className="amber sd-kpi-link" {...kpiLink(() => onOpenTab("complaints"), "the tickets")}><i aria-hidden="true"><FiAlertTriangle /></i><b>{s.complaints}</b><span>tickets raised</span></div>
            <div className="violet sd-kpi-link" {...kpiLink(() => onOpenTab("complaints"), "the tickets")}><i aria-hidden="true"><FiCheckCircle /></i><b>{pct(s.complaints_closed, s.complaints)}%</b><span>tickets closed</span></div>
          </div>
        </div>
      </section>

      <Card title="Calls by due date" sub="Done vs not done yet, per day" icon={FiTrendingUp} tone="blue" className="wide" actions={[toCalls]}>
        {!hasDays ? <div className="fd-empty">No calls due in this period</div> : (
          <>
            <div className="fd-legend">
              <span><i style={{ background: C.done }} />Done</span>
              <span><i style={{ background: C.open }} />Not done</span>
            </div>
            <ResponsiveContainer width="100%" height={230}>
              <BarChart data={days} margin={{ top: 8, right: 4, left: -22, bottom: 0 }} barCategoryGap="22%">
                <defs>
                  <linearGradient id="fdDayDone" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#3b82f6" /><stop offset="100%" stopColor={C.done} /></linearGradient>
                  <linearGradient id="fdDayOpen" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#fbbf24" /><stop offset="100%" stopColor={C.open} /></linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke={C.grid} strokeDasharray="4 4" />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: C.axis }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={8} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: C.axis }} tickLine={false} axisLine={false} />
                <Tooltip content={<DayTip />} cursor={{ fill: "rgba(37,99,235,.06)", radius: 6 }} />
                <Bar dataKey="done" stackId="d" fill="url(#fdDayDone)" stroke="#fff" strokeWidth={1} />
                <Bar dataKey="open" stackId="d" fill="url(#fdDayOpen)" stroke="#fff" strokeWidth={1} radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </>
        )}
      </Card>

      {/* Calls overview: status donut + status chips + result tiles, side by side */}
      <Card title="Calls overview" sub={`${calls.length} calls · ${answered} with a result`} icon={FiPieChart} tone="indigo" className="wide" actions={[toCalls]}>
        {!calls.length ? <EmptyStrip icon={<FiPhoneCall />} text="No feedback calls due in this period" /> : (
          <div className="fd-ov">
            <div className="fd-ov-block">
              <h4>Call status</h4>
              <StatusDonut calls={calls} />
            </div>
            <div className="fd-ov-block">
              <h4>Call result <small>{answered ? `${answered} answered` : ""}</small></h4>
              <ResultTiles s={s} />
              <div className="fd-sat">
                <span><FiActivity aria-hidden="true" /> Satisfaction</span>
                <span className="fd-sat-bar"><i style={{ width: `${s.satisfaction || 0}%` }} /></span>
                <b>{s.satisfaction === null ? "—" : `${s.satisfaction}%`}</b>
              </div>
            </div>
          </div>
        )}
      </Card>

      {/* Tickets: summary + priority columns + actions, side by side */}
      <Card title="Tickets" sub="Raised from feedback calls in this period" icon={FiBarChart2} tone="rose" className="wide" actions={[toTickets]}>
        {!tickets.length ? <TicketsAllClear s={s} calls={calls} /> : (
          <div className="fd-tk2">
            {/* figures strip */}
            <div className="fd-tk-strip">
              <div className="fd-tk-ring">
                <Ring value={pct(s.complaints_closed, s.complaints)} size={78} stroke={9} color="#16a34a" />
                <span>closed</span>
              </div>
              <div className="fd-tk-fig"><i className="ico rose"><FiAlertTriangle /></i><b>{s.complaints}</b><span>raised</span></div>
              <div className="fd-tk-fig"><i className="ico amber"><FiClock /></i><b>{s.complaints_open}</b><span>open</span></div>
              <div className="fd-tk-fig"><i className="ico green"><FiCheckCircle /></i><b>{s.complaints_closed}</b><span>closed</span></div>
              <div className="fd-tk-fig"><i className="ico blue"><FiZap /></i>
                <b>{data.tickets_avg_days_to_close === null || data.tickets_avg_days_to_close === undefined ? "—" : `${data.tickets_avg_days_to_close}d`}</b>
                <span>avg time to close</span>
              </div>
            </div>

            {/* departments the tickets were sent to */}
            <div className="fd-ov-block">
              <h4>Sent to departments <small>one ticket can go to several</small></h4>
              <DepartmentCards departments={data.departments || []} />
            </div>

            <div className="fd-tk-bottom">
              <div className="fd-ov-block">
                <h4>By priority</h4>
                <PriorityStrip tickets={tickets} />
              </div>
              <div className="fd-ov-block">
                <h4>Action taken</h4>
                <ActionList tickets={tickets} />
              </div>
            </div>
          </div>
        )}
      </Card>

      {!mine && (
        <Card title="Collectors" sub="Calls done out of scheduled" icon={FiAward} tone="teal" className="wide"
          actions={[
            people.length > COLLECTORS_SHOWN && {
              label: allPeople ? "Show fewer" : `View all ${people.length} collectors`,
              onClick: () => setAllPeople((v) => !v),
              expanded: allPeople,
              primary: true,
            },
            people.length > 0 && { label: "Open collector table", onClick: () => onOpenTab("collectors") },
          ]}>
          <CollectorCards people={shownPeople} onViewCalls={() => onOpenTab("calls")} />
        </Card>
      )}
    </div>
  );
}
