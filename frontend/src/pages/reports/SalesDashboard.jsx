import { useState } from "react";
import {
  FiAward, FiCalendar, FiCheckCircle, FiClipboard, FiFileText, FiMapPin, FiPercent, FiPhone, FiStar, FiTarget, FiTrendingUp, FiUsers,
} from "react-icons/fi";
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card } from "./reportParts";
import { kpiLink } from "./kpiLink";

// Sales Executive report > Dashboard tab: the month at a glance, from the report data.
// onOpenTab(tab): switch to a list tab ("executives", "meetings", "quotations", "conversions", "lost").
const pct = (a, b) => (b ? Math.round((a * 100) / b) : 0);
const inr0 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const money = (n) => inr0.format(Number(n) || 0);
const short = (n) => {
  const v = Number(n) || 0;
  if (v >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`;
  if (v >= 1e5) return `₹${(v / 1e5).toFixed(1)} L`;
  if (v >= 1e3) return `₹${(v / 1e3).toFixed(1)}k`;
  return money(v);
};

// Open pipeline stages (validated six-colour palette; always shown with names + counts).
const STAGES = [
  ["NEW", "New", "#16a34a"],
  ["TO_CALL", "To call", "#2563eb"],
  ["QUALIFIED", "Qualified", "#d97706"],
  ["MEETING_SCHEDULED", "Meeting scheduled", "#7c3aed"],
  ["VISIT_COMPLETED", "Visit completed", "#0d9488"],
  ["QUOTATION_SENT", "Quotation sent", "#e11d48"],
];
const EXECS_SHOWN = 6;

function Ring({ value, label, size = 132, stroke = 14, color = "url(#slRingGrad)" }) {
  const r = (size - stroke) / 2 - 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(value, 100));
  const mid = size / 2;
  return (
    <svg className="fd-ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${v}% ${label || ""}`}>
      <defs>
        <linearGradient id="slRingGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#f59e0b" /><stop offset="100%" stopColor="#e11d48" /></linearGradient>
      </defs>
      <circle cx={mid} cy={mid} r={r} fill="none" stroke="#e8eef8" strokeWidth={stroke} />
      {v > 0 && <circle cx={mid} cy={mid} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${(v / 100) * c} ${c}`} transform={`rotate(-90 ${mid} ${mid})`} />}
      <text x={mid} y={label ? mid + 2 : mid + size * 0.08} textAnchor="middle" className="fd-ring-v" style={{ fontSize: size * 0.2 }}>{value === null ? "—" : `${v}%`}</text>
      {label && <text x={mid} y={mid + size * 0.16} textAnchor="middle" className="fd-ring-l">{label}</text>}
    </svg>
  );
}

/** A round icon node with a progress ring around it (share of the month's leads). */
function MilestoneNode({ share, icon, tone }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  return (
    <span className={`sl-node ${tone}`}>
      <svg viewBox="0 0 72 72" aria-hidden="true">
        <circle cx="36" cy="36" r={r} fill="none" className="sl-node-track" strokeWidth="5" />
        {share > 0 && (
          <circle cx="36" cy="36" r={r} fill="none" className="sl-node-arc" strokeWidth="5" strokeLinecap="round"
            strokeDasharray={`${(share / 100) * c} ${c}`} transform="rotate(-90 36 36)" style={{ "--len": `${(share / 100) * c}` }} />
        )}
      </svg>
      <i>{icon}</i>
    </span>
  );
}

/**
 * Lead journey: ONE group of leads - the leads created in this period - and how many of those same
 * leads have reached each milestone so far, as a share of them (never above 100%).
 * A quotation can be sent without a meeting, so a later milestone can be bigger than the one before.
 */
function LeadJourney({ f }) {
  if (!f) {
    return <div className="fd-empty">The lead journey needs the updated server - refresh after the backend is rebuilt.</div>;
  }
  if (!f.leads) return <div className="fd-empty">No new leads in this period</div>;
  const steps = [
    ["Leads", f.leads, <FiUsers key="i" />, "blue", "new in this period"],
    ["Genuine", f.genuine, <FiCheckCircle key="i" />, "teal", "marked genuine"],
    ["Follow-ups", f.met, <FiMapPin key="i" />, "violet", "had a follow-up"],
    ["Quotations", f.quoted, <FiFileText key="i" />, "amber", "got a quotation"],
    ["Won", f.won, <FiAward key="i" />, "green", "converted"],
  ];
  return (
    <div className="sl-mile">
      <span className="sl-mile-line" aria-hidden="true" />
      {steps.map(([label, n, icon, tone, note], i) => {
        const share = pct(n, f.leads);
        return (
          <div key={label} className={`sl-mile-step ${tone}`}>
            <MilestoneNode share={share} icon={icon} tone={tone} />
            <b>{n}</b>
            <span className="sl-mile-label">{label}</span>
            <small>{note}</small>
            <span className="sl-mile-pct">{i === 0 ? "100%" : `${share}%`}<em>of leads</em></span>
          </div>
        );
      })}
    </div>
  );
}

const STAGE_ICON = {
  NEW: <FiStar key="i" />, TO_CALL: <FiPhone key="i" />, QUALIFIED: <FiCheckCircle key="i" />,
  MEETING_SCHEDULED: <FiCalendar key="i" />, VISIT_COMPLETED: <FiMapPin key="i" />, QUOTATION_SENT: <FiFileText key="i" />,
};

/**
 * Open pipeline as an arrow flow: one chevron per stage that has leads (stages nobody uses are
 * hidden), wider for more leads, each showing icon, count, stage and share.
 */
function PipelineDonut({ pipeline }) {
  const shades = ["#6366f1", "#3b82f6", "#0284c7", "#8b5cf6", "#0d9488", "#059669"];
  const slices = STAGES.map(([k, label], i) => ({ key: k, label, color: shades[i], value: Number(pipeline?.[k] || 0) }));
  const total = slices.reduce((t, x) => t + x.value, 0);
  if (!total) return <div className="fd-empty">No open leads</div>;
  const shown = slices.filter((x) => x.value > 0);
  return (
    <div className="sl-pipe3">
      <div className="sl-pipe3-total"><b>{total}</b><span>open leads</span></div>
      <div className="sl-pipe3-flow" role="list" aria-label="Open leads by stage">
        {shown.map((x, i) => (
          <div key={x.key} role="listitem" className={`sl-chev ${i === 0 ? "first" : ""} ${i === shown.length - 1 ? "last" : ""}`}
            style={{ "--c": x.color, flexGrow: x.value, animationDelay: `${i * 90}ms` }} title={`${x.label}: ${x.value}`}>
            <span className="sl-chev-ico" aria-hidden="true">{STAGE_ICON[x.key]}</span>
            <span className="sl-chev-txt">
              <b>{x.value}<small>{pct(x.value, total)}%</small></b>
              <span>{x.label}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A small ring (share) with a value in the middle - used on the activity cards. */
function SmallRing({ value, color, text }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(value || 0, 100));
  return (
    <svg className="sl-sring" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r={r} fill="none" stroke="#eef2f7" strokeWidth="7" />
      {v > 0 && (
        <circle className="sl-anim-arc" cx="32" cy="32" r={r} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`} transform="rotate(-90 32 32)" style={{ "--len": `${(v / 100) * c}` }} />
      )}
      <text x="32" y="37" textAnchor="middle">{text}</text>
    </svg>
  );
}

/** This period's activity: three compact cards in a row, each a ring + two figures side by side. */
function ActivityCards({ s }) {
  const meetBase = Math.max(s.meetings_scheduled, s.visits_completed);
  const quality = s.genuine + s.lost;
  const cards = [
    {
      tone: "violet", color: "#7c3aed", icon: <FiMapPin key="i" />, title: "Follow-ups",
      ring: pct(s.visits_completed, meetBase), ringText: s.visits_completed,
      figs: [["scheduled", s.meetings_scheduled], ["visits done", s.visits_completed]],
      note: "Visits done include follow-ups booked earlier",
    },
    {
      tone: "blue", color: "#2563eb", icon: <FiClipboard key="i" />, title: "Call Backs",
      ring: pct(s.followups_done, s.followups_due), ringText: s.followups_due ? `${pct(s.followups_done, s.followups_due)}%` : "—",
      figs: [["done", `${s.followups_done}/${s.followups_due}`], ["overdue", s.followups_overdue, s.followups_overdue > 0]],
      note: s.followups_due ? "Lead call backs due in this period" : "No call backs due in this period",
    },
    {
      tone: "teal", color: "#0d9488", icon: <FiUsers key="i" />, title: "Lead quality",
      ring: pct(s.genuine, quality), ringText: quality ? `${pct(s.genuine, quality)}%` : "—",
      figs: [["genuine", s.genuine], ["lost", s.lost, s.lost > 0]],
      note: "Leads marked genuine vs lost",
    },
  ];
  return (
    <div className="sl-acts2">
      {cards.map((c) => (
        <div key={c.title} className={`sl-act2 ${c.tone}`}>
          <SmallRing value={c.ring} color={c.color} text={c.ringText} />
          <div className="sl-act2-main">
            <div className="sl-act-head">
              <span className="sl-act-ico" aria-hidden="true">{c.icon}</span>
              <b>{c.title}</b>
            </div>
            <div className="sl-act2-figs">
              {c.figs.map(([l, v, warn]) => (
                <div key={l} className={warn ? "warn" : ""}><b>{v}</b><span>{l}</span></div>
              ))}
            </div>
            <small>{c.note}</small>
          </div>
        </div>
      ))}
    </div>
  );
}

const initials = (n) => String(n || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("") || "?";
const NAME_TINT = ["#6366f1", "#ec4899", "#0ea5e9", "#f59e0b", "#10b981", "#8b5cf6", "#f43f5e", "#14b8a6"];
// [field, label, light, dark, icon] - each series is drawn with a light -> dark gradient.
const ACT_SERIES = [
  ["leads_generated", "Leads", "#a5b4fc", "#6366f1", <FiUsers key="i" />],
  ["meetings_scheduled", "Follow-ups", "#67e8f9", "#0891b2", <FiMapPin key="i" />],
  ["quotations", "Quotes", "#fcd34d", "#f59e0b", <FiFileText key="i" />],
  ["converted", "Won", "#86efac", "#16a34a", <FiAward key="i" />],
];

/** Hover box for the stacked activity chart. */
function ActTip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const total = payload.reduce((t, p) => t + Number(p.value || 0), 0);
  const row = payload[0]?.payload;
  return (
    <div className="sl-stk-tip">
      <b>{label}</b>
      {ACT_SERIES.map(([k, l, , dark]) => (
        <span key={k}><i style={{ background: dark }} />{l}<em>{row?.[k] ?? 0}</em></span>
      ))}
      <span className="tot">Total activity<em>{total}</em></span>
      {row?.won_value > 0 && <span className="tot">Business won<em>{short(row.won_value)}</em></span>}
    </div>
  );
}

/** Name on the left of each bar: coloured initials bubble + name. */
function NameTick({ x, y, payload, index }) {
  const name = String(payload?.value || "");
  const c = NAME_TINT[index % NAME_TINT.length];
  return (
    <g transform={`translate(${x},${y})`}>
      <circle cx={-150} cy={0} r={13} fill={c} opacity={0.16} />
      <text x={-150} y={4} textAnchor="middle" fontSize={10.5} fontWeight={800} fill={c}>{initials(name)}</text>
      <text x={-130} y={4} fontSize={12.5} fontWeight={600} fill="#1e293b" style={{ textTransform: "capitalize" }}>
        {name.length > 17 ? `${name.slice(0, 16)}…` : name}
      </text>
    </g>
  );
}

/**
 * Sales executives as a colourful stacked bar chart: each person's month split into leads /
 * meetings / quotes / won (most active on top), with team totals as coloured tiles above it.
 */
function ExecActivityStack({ execs, showAll }) {
  const all = execs
    .map((e) => ({ name: e.name, won_value: Number(e.converted_value || 0), ...Object.fromEntries(ACT_SERIES.map(([k]) => [k, Number(e[k] || 0)])) }))
    .map((d) => ({ ...d, total: ACT_SERIES.reduce((t, [k]) => t + d[k], 0) }))
    .sort((a, b) => b.total - a.total || b.won_value - a.won_value);
  if (!all.length) return <div className="fd-empty">No sales executives</div>;
  // Only people with activity get a bar; the rest are listed as chips so the chart has no empty rows.
  const active = all.filter((d) => d.total > 0);
  const idle = all.filter((d) => !d.total);
  const data = showAll ? active : active.slice(0, EXECS_SHOWN + 2);
  const height = data.length * 38 + 28;
  return (
    <div className="sl-stk">
      <div className="sl-stk-tiles">
        {ACT_SERIES.map(([k, l, light, dark, icon]) => (
          <div key={k} className="sl-stk-tile" style={{ "--l": light, "--d": dark }}>
            <span className="ico" aria-hidden="true">{icon}</span>
            <span><b>{all.reduce((t, d) => t + d[k], 0)}</b><small>{l}</small></span>
          </div>
        ))}
      </div>
      {data.length ? (
        <div className="sl-stk-chart">
          <ResponsiveContainer width="100%" height={height}>
            <BarChart data={data} layout="vertical" margin={{ top: 2, right: 36, bottom: 0, left: 0 }} barCategoryGap={7}>
              <defs>
                {ACT_SERIES.map(([k, , light, dark]) => (
                  <linearGradient key={k} id={`slg-${k}`} x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor={light} />
                    <stop offset="100%" stopColor={dark} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid horizontal={false} stroke="#e9edf5" strokeDasharray="3 4" />
              <XAxis type="number" allowDecimals={false} domain={[0, "dataMax"]} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} height={22} />
              <YAxis type="category" dataKey="name" width={172} tick={<NameTick />} axisLine={false} tickLine={false} interval={0} />
              <Tooltip content={<ActTip />} cursor={{ fill: "rgba(99, 102, 241, .07)", radius: 8 }} />
              {ACT_SERIES.map(([k, l], idx) => (
                <Bar key={k} dataKey={k} name={l} stackId="a" fill={`url(#slg-${k})`} stroke="#fff" strokeWidth={2}
                  radius={idx === ACT_SERIES.length - 1 ? [0, 8, 8, 0] : idx === 0 ? [8, 0, 0, 8] : 0} animationDuration={1000}>
                  {idx === ACT_SERIES.length - 1 && (
                    <LabelList dataKey="total" position="right" style={{ fontSize: 12.5, fontWeight: 800, fill: "#0f172a" }} formatter={(v) => (v ? v : "")} />
                  )}
                </Bar>
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="fd-empty">No sales activity in this period</div>
      )}
      {idle.length > 0 && data.length > 0 && (
        <div className="sl-stk-idle">
          <span className="lbl">No activity in this period</span>
          {idle.map((d, i) => (
            <span key={d.name + i} className="chip" style={{ "--c": NAME_TINT[(active.length + i) % NAME_TINT.length] }}>
              <i>{initials(d.name)}</i>{d.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export default function SalesDashboard({ data, single, onOpenTab = () => {} }) {
  const [allExecs, setAllExecs] = useState(false);
  const s = data.summary;
  const execs = data.executives;
  const ring = s.achievement !== null ? s.achievement : s.win_rate;

  return (
    <div className="fd-grid sd-dash sl-dash">
      <section className="fd-card sd-hero sl-hero">
        <Ring value={ring} label={s.achievement !== null ? "of target" : "quotes won"} />
        <div className="sd-hero-main">
          <span className="fd-hero-label">Business won in this period</span>
          <b>{money(s.converted_value)}<small>{s.target ? ` of ${money(s.target)} target` : " · no target set"}</small></b>
          <div className="sd-kpis">
            <div className="green sd-kpi-link" {...kpiLink(() => onOpenTab("conversions"), "conversions")}><i aria-hidden="true"><FiAward /></i><b>{s.converted}</b><span>leads converted</span></div>
            <div className="amber sd-kpi-link" {...kpiLink(() => onOpenTab("quotations"), "quotations")}><i aria-hidden="true"><FiFileText /></i><b>{short(s.quotation_value)}</b><span>{s.quotations} quotations sent</span></div>
            <div className="blue sd-kpi-link" {...kpiLink(() => onOpenTab("quotations"), "quotations")}><i aria-hidden="true"><FiPercent /></i><b>{s.win_rate === null ? "—" : `${s.win_rate}%`}</b><span>of quotes sent were won</span></div>
            <div className="violet sd-kpi-link" {...kpiLink(() => (single ? document.getElementById("sl-pipeline")?.scrollIntoView({ behavior: "smooth", block: "start" }) : onOpenTab("executives")), "open leads")}><i aria-hidden="true"><FiTrendingUp /></i><b>{s.open_leads}</b><span>open leads today</span></div>
          </div>
        </div>
      </section>

      <Card title="Lead journey" sub="Where this period's new leads have got to so far" icon={FiTarget} tone="indigo" className="wide"
        actions={[s.quotations > 0 && { label: "View quotations", onClick: () => onOpenTab("quotations") }, s.converted > 0 && { label: "View conversions", onClick: () => onOpenTab("conversions") }]}>
        <LeadJourney f={data.funnel} />
      </Card>

      {/* Pipeline (today) + activity (this month), side by side in one card - no empty space */}
      <Card id="sl-pipeline" title="Pipeline & activity" sub="Open leads today · work done in this period" icon={FiClipboard} tone="violet" className="wide"
        actions={[s.meetings_scheduled > 0 && { label: "View follow-ups", onClick: () => onOpenTab("meetings") }, s.lost > 0 && { label: "View lost leads", onClick: () => onOpenTab("lost") }]}>
        <div className="sl-pa sl-pa2">
          <div className="fd-ov-block">
            <h4>Open pipeline <small>leads still in progress today</small></h4>
            <PipelineDonut pipeline={data.pipeline} />
          </div>
          <div className="fd-ov-block">
            <h4>Activity <small>in this period</small></h4>
            <ActivityCards s={s} />
          </div>
        </div>
      </Card>

      {!single && (
        <Card title="Sales executives" sub="Leads, follow-ups, quotes and won in this period" icon={FiAward} tone="amber" className="wide"
          actions={[
            execs.length > EXECS_SHOWN + 2 && { label: allExecs ? "Show fewer" : `View all ${execs.length} executives`, onClick: () => setAllExecs((v) => !v), expanded: allExecs, primary: true },
            execs.length > 0 && { label: "Open executive table", onClick: () => onOpenTab("executives") },
          ]}>
          <ExecActivityStack execs={execs} showAll={allExecs} />
        </Card>
      )}
    </div>
  );
}
