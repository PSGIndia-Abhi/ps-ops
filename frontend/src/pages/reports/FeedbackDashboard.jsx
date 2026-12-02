import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  FiActivity, FiAlertTriangle, FiArrowUpCircle, FiAward, FiBarChart2, FiCheckCircle, FiClipboard, FiFlag, FiFrown,
  FiMeh, FiPhoneCall, FiPieChart, FiSearch, FiShoppingBag, FiSmile, FiTool, FiTrendingUp, FiUserCheck,
} from "react-icons/fi";
import { Card } from "./reportParts";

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

/** Calls due per day of the month: done vs not done yet. */
function byDay(calls, month) {
  const [y, m] = month.split("-").map(Number);
  const days = new Date(y, m, 0).getDate();
  const rows = Array.from({ length: days }, (_, i) => ({ day: i + 1, done: 0, open: 0 }));
  for (const c of calls) {
    const d = Number(String(c.due_date || "").slice(8, 10));
    if (!d || !rows[d - 1]) continue;
    if (c.raw_status === "DONE") rows[d - 1].done += 1;
    else rows[d - 1].open += 1;
  }
  return rows;
}

function DayTip({ active, payload, label, month }) {
  if (!active || !payload?.length) return null;
  const done = payload.find((p) => p.dataKey === "done")?.value || 0;
  const open = payload.find((p) => p.dataKey === "open")?.value || 0;
  const date = new Date(`${month}-${String(label).padStart(2, "0")}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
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
  if (!total) return <div className="fd-empty">No calls this month</div>;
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

function PriorityColumns({ tickets }) {
  const rows = PRIORITY.map(([k, label, color]) => ({ key: k, label, color, value: tickets.filter((t) => t.priority === k).length }));
  if (!tickets.length) return <div className="fd-empty">No tickets raised</div>;
  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={rows} margin={{ top: 20, right: 4, left: -24, bottom: 0 }} barCategoryGap="32%">
        <CartesianGrid vertical={false} stroke={C.grid} strokeDasharray="4 4" />
        <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#334155", fontWeight: 600 }} tickLine={false} axisLine={false} interval={0} />
        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: C.axis }} tickLine={false} axisLine={false} />
        <Tooltip formatter={(v) => [`${v} ticket${v === 1 ? "" : "s"}`, "Raised"]} cursor={{ fill: "rgba(37,99,235,.06)", radius: 8 }} />
        <Bar dataKey="value" radius={[10, 10, 3, 3]} maxBarSize={46} minPointSize={2}>
          {rows.map((r) => <Cell key={r.key} fill={r.color} />)}
          <LabelList dataKey="value" position="top" className="sd-col-label" />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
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

const initials = (n) => String(n || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("") || "?";

function CollectorCards({ people }) {
  if (!people.length) return <div className="fd-empty">No collectors with calls this month</div>;
  const collectors = people.filter((p) => p.id !== null);
  return (
    <ul className="fd-collectors">
      {collectors.map((p, i) => (
        <li key={p.id} className={p.id === "other" ? "unassigned" : ""}>
          <span className="fd-col-rank">{i + 1}</span>
          <span className="sd-avatar" aria-hidden="true">{p.id === "other" ? "…" : initials(p.name)}</span>
          <div className="fd-col-main">
            <b title={p.name}>{p.name}</b>
            <span>{p.done}/{p.scheduled} calls done · {p.attempts} attempts</span>
            <div className="fd-col-chips">
              <span className="sat">{p.satisfaction === null ? "—" : `${p.satisfaction}%`} satisfied</span>
              <span className="tix">{p.complaints} ticket{p.complaints === 1 ? "" : "s"}</span>
            </div>
          </div>
          <Ring value={pct(p.done, p.scheduled)} size={58} stroke={7} color="#2563eb" />
        </li>
      ))}
      {/* Calls with no collector can't have been made: just how many are waiting for one. */}
      {people.filter((p) => p.id === null).map((p) => (
        <li key="none" className="fd-col-waiting">
          <span className="fd-col-wait-ico" aria-hidden="true"><FiAlertTriangle /></span>
          <div className="fd-col-main">
            <b>Not assigned</b>
            <span>Assign a collector so these calls can be made</span>
          </div>
          <div className="fd-col-wait-n">
            <b>{p.scheduled}</b>
            <small>call{p.scheduled === 1 ? "" : "s"} waiting</small>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function FeedbackDashboard({ data, month, mine, onOpenTab = () => {} }) {
  const [allPeople, setAllPeople] = useState(false);
  const s = data.summary;
  const calls = data.calls;
  const tickets = data.complaints;
  const answered = s.good + s.issue + s.no_response;
  const days = byDay(calls, month);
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
          <span className="fd-hero-label">Feedback calls completed this month</span>
          <b>{s.done}<small> of {s.scheduled} scheduled</small></b>
          <div className="sd-kpis">
            <div className="green"><i aria-hidden="true"><FiSmile /></i><b>{s.satisfaction === null ? "—" : `${s.satisfaction}%`}</b><span>satisfaction</span></div>
            <div className="blue"><i aria-hidden="true"><FiPhoneCall /></i><b>{s.attempts}</b><span>call attempts</span></div>
            <div className="amber"><i aria-hidden="true"><FiAlertTriangle /></i><b>{s.complaints}</b><span>tickets raised</span></div>
            <div className="violet"><i aria-hidden="true"><FiCheckCircle /></i><b>{pct(s.complaints_closed, s.complaints)}%</b><span>tickets closed</span></div>
          </div>
        </div>
      </section>

      <Card title="Calls by due date" sub="Done vs not done yet, per day" icon={FiTrendingUp} tone="blue" className="wide" actions={[toCalls]}>
        {!hasDays ? <div className="fd-empty">No calls due this month</div> : (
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
                <Tooltip content={<DayTip month={month} />} cursor={{ fill: "rgba(37,99,235,.06)", radius: 6 }} />
                <Bar dataKey="done" stackId="d" fill="url(#fdDayDone)" stroke="#fff" strokeWidth={1} />
                <Bar dataKey="open" stackId="d" fill="url(#fdDayOpen)" stroke="#fff" strokeWidth={1} radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </>
        )}
      </Card>

      <Card title="Call status" sub={`${calls.length} calls`} icon={FiPieChart} tone="indigo" actions={[toCalls]}>
        <StatusDonut calls={calls} />
      </Card>

      <Card title="Call result" sub={answered ? `${answered} calls with a result` : "Customer answers"} icon={FiActivity} tone="green" actions={[toCalls]}>
        <ResultTiles s={s} />
      </Card>

      <Card title="Tickets by priority" sub={`${s.complaints} raised · ${s.complaints_open} open · ${s.complaints_closed} closed`} icon={FiBarChart2} tone="rose" actions={[toTickets]}>
        <PriorityColumns tickets={tickets} />
      </Card>

      <Card title="Action taken on tickets" sub="What was done for each ticket" icon={FiClipboard} tone="amber" actions={[toTickets]}>
        <ActionList tickets={tickets} />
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
          <CollectorCards people={shownPeople} />
        </Card>
      )}
    </div>
  );
}
