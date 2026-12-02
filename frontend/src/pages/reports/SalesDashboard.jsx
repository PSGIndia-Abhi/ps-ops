import { useState } from "react";
import {
  FiAward, FiCalendar, FiCheckCircle, FiClipboard, FiFileText, FiMapPin, FiPercent, FiPhone, FiStar, FiTarget, FiTrendingUp, FiUsers,
} from "react-icons/fi";
import { Card } from "./reportParts";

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
const initials = (n) => String(n || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("") || "?";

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
 * Lead journey: ONE group of leads - the leads created this month - and how many of those same
 * leads have reached each milestone so far, as a share of them (never above 100%).
 * A quotation can be sent without a meeting, so a later milestone can be bigger than the one before.
 */
function LeadJourney({ f }) {
  if (!f) {
    return <div className="fd-empty">The lead journey needs the updated server - refresh after the backend is rebuilt.</div>;
  }
  if (!f.leads) return <div className="fd-empty">No new leads this month</div>;
  const steps = [
    ["Leads", f.leads, <FiUsers key="i" />, "blue", "new this month"],
    ["Genuine", f.genuine, <FiCheckCircle key="i" />, "teal", "marked genuine"],
    ["Meetings", f.met, <FiMapPin key="i" />, "violet", "had a meeting"],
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

/** Open pipeline: one wide segmented bar (all open leads by stage) + a tile per stage under it. */
function PipelineDonut({ pipeline }) {
  // One blue family, light -> dark as leads move along the stages (calmer than a colour per stage).
  const shades = ["#bfdbfe", "#93c5fd", "#60a5fa", "#3b82f6", "#2563eb", "#1e40af"];
  const slices = STAGES.map(([k, label], i) => ({ key: k, label, color: shades[i], dark: i < 2, value: Number(pipeline?.[k] || 0) }));
  const total = slices.reduce((t, x) => t + x.value, 0);
  if (!total) return <div className="fd-empty">No open leads</div>;
  const shown = slices.filter((x) => x.value > 0);
  return (
    <div className="sl-pipe2">
      <div className="sl-pipe2-top">
        <div className="sl-pipe2-total"><b>{total}</b><span>open leads today</span></div>
        <div className="sl-pipe2-bar" role="img" aria-label={shown.map((x) => `${x.label} ${x.value}`).join(", ")}>
          {shown.map((x) => (
            <i key={x.key} className={x.dark ? "dark" : ""} style={{ flexGrow: x.value, background: x.color }} title={`${x.label}: ${x.value}`}>
              {pct(x.value, total) >= 8 ? `${pct(x.value, total)}%` : ""}
            </i>
          ))}
        </div>
      </div>
      <div className="sl-pipe2-tiles">
        {slices.map((x) => (
          <div key={x.key} className={`sl-pipe2-tile ${x.value ? "" : "zero"}`} style={{ "--ac": x.color }}>
            <span className="sl-stage-ico" aria-hidden="true">{STAGE_ICON[x.key]}</span>
            <b>{x.value}</b>
            <span className="sl-pipe2-label">{x.label}</span>
            <small>{pct(x.value, total)}%</small>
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

/** This month's activity: three compact cards in a row, each a ring + two figures side by side. */
function ActivityCards({ s }) {
  const meetBase = Math.max(s.meetings_scheduled, s.visits_completed);
  const quality = s.genuine + s.lost;
  const cards = [
    {
      tone: "violet", color: "#2563eb", icon: <FiMapPin key="i" />, title: "Meetings",
      ring: pct(s.visits_completed, meetBase), ringText: s.visits_completed,
      figs: [["scheduled", s.meetings_scheduled], ["visits done", s.visits_completed]],
      note: "Visits done include meetings booked earlier",
    },
    {
      tone: "blue", color: "#2563eb", icon: <FiClipboard key="i" />, title: "Follow-ups",
      ring: pct(s.followups_done, s.followups_due), ringText: s.followups_due ? `${pct(s.followups_done, s.followups_due)}%` : "—",
      figs: [["done", `${s.followups_done}/${s.followups_due}`], ["overdue", s.followups_overdue, s.followups_overdue > 0]],
      note: s.followups_due ? "Lead follow-ups due this month" : "No follow-ups due this month",
    },
    {
      tone: "teal", color: "#2563eb", icon: <FiUsers key="i" />, title: "Lead quality",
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

const MEDAL_TONE = ["gold", "silver", "bronze"];

/** Target gauge (half circle) for the player cards. */
function TargetGauge({ value }) {
  const r = 34;
  const len = Math.PI * r;
  const v = value === null ? 0 : Math.max(0, Math.min(value, 100));
  const tone = value === null ? "none" : value >= 80 ? "good" : value >= 40 ? "ok" : "low";
  return (
    <svg className={`sl-gauge ${tone}`} viewBox="0 0 88 52" aria-hidden="true">
      <path d="M 10 46 A 34 34 0 0 1 78 46" fill="none" className="sl-gauge-track" strokeWidth="9" strokeLinecap="round" />
      {v > 0 && (
        <path d="M 10 46 A 34 34 0 0 1 78 46" fill="none" className="sl-gauge-arc sl-anim-arc" strokeWidth="9" strokeLinecap="round"
          strokeDasharray={`${(v / 100) * len} ${len}`} style={{ "--len": `${(v / 100) * len}` }} />
      )}
      <text x="44" y="44" textAnchor="middle">{value === null ? "—" : `${v}%`}</text>
    </svg>
  );
}

/**
 * Sales executives as compact "player cards" - the same design for everyone, ranked by business
 * won; the top 3 carry a medal. Gauge = share of their monthly target.
 */
function ExecPodium({ execs, showAll }) {
  if (!execs.length) return <div className="fd-empty">No sales executives</div>;
  const shown = showAll ? execs : execs.slice(0, EXECS_SHOWN + 2);
  return (
    <div className="sl-players">
      {shown.map((e, i) => (
        <div key={e.id} className={`sl-player ${MEDAL_TONE[i] || ""}`} style={{ animationDelay: `${Math.min(i, 8) * 60}ms` }}>
          <div className="sl-player-top">
            <span className="sl-player-av" aria-hidden="true">
              {initials(e.name)}
              <em>{i + 1}</em>
            </span>
            <div className="sl-player-who">
              <b title={e.name}>{e.name}</b>
              <small>{e.target ? `Target ${short(e.target)}` : "No target set"}</small>
            </div>
          </div>
          <div className="sl-player-mid">
            <TargetGauge value={e.achievement} />
            <div className="sl-player-won">
              <b>{short(e.converted_value)}</b>
              <small>business won</small>
            </div>
          </div>
          <div className="sl-player-stats">
            <span title="Leads generated"><FiUsers aria-hidden="true" />{e.leads_generated}</span>
            <span title="Meetings scheduled"><FiMapPin aria-hidden="true" />{e.meetings_scheduled}</span>
            <span title="Quotations sent"><FiFileText aria-hidden="true" />{e.quotations}</span>
            <span className="won" title="Leads converted"><FiAward aria-hidden="true" />{e.converted}</span>
          </div>
        </div>
      ))}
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
          <span className="fd-hero-label">Business won this month</span>
          <b>{money(s.converted_value)}<small>{s.target ? ` of ${money(s.target)} target` : " · no target set"}</small></b>
          <div className="sd-kpis">
            <div className="green"><i aria-hidden="true"><FiAward /></i><b>{s.converted}</b><span>leads converted</span></div>
            <div className="amber"><i aria-hidden="true"><FiFileText /></i><b>{short(s.quotation_value)}</b><span>{s.quotations} quotations sent</span></div>
            <div className="blue"><i aria-hidden="true"><FiPercent /></i><b>{s.win_rate === null ? "—" : `${s.win_rate}%`}</b><span>of quotes sent were won</span></div>
            <div className="violet"><i aria-hidden="true"><FiTrendingUp /></i><b>{s.open_leads}</b><span>open leads today</span></div>
          </div>
        </div>
      </section>

      <Card title="Lead journey" sub="Where this month's new leads have got to so far" icon={FiTarget} tone="indigo" className="wide"
        actions={[s.quotations > 0 && { label: "View quotations", onClick: () => onOpenTab("quotations") }, s.converted > 0 && { label: "View conversions", onClick: () => onOpenTab("conversions") }]}>
        <LeadJourney f={data.funnel} />
      </Card>

      {/* Pipeline (today) + activity (this month), side by side in one card - no empty space */}
      <Card title="Pipeline & activity" sub="Open leads today · work done this month" icon={FiClipboard} tone="violet" className="wide"
        actions={[s.meetings_scheduled > 0 && { label: "View meetings", onClick: () => onOpenTab("meetings") }, s.lost > 0 && { label: "View lost leads", onClick: () => onOpenTab("lost") }]}>
        <div className="sl-pa sl-pa2">
          <div className="fd-ov-block">
            <h4>Open pipeline <small>leads still in progress today</small></h4>
            <PipelineDonut pipeline={data.pipeline} />
          </div>
          <div className="fd-ov-block">
            <h4>Activity <small>this month</small></h4>
            <ActivityCards s={s} />
          </div>
        </div>
      </Card>

      {!single && (
        <Card title="Sales executives" sub="Ranked by business won this month" icon={FiAward} tone="amber" className="wide"
          actions={[
            execs.length > EXECS_SHOWN + 2 && { label: allExecs ? "Show fewer" : `View all ${execs.length} executives`, onClick: () => setAllExecs((v) => !v), expanded: allExecs, primary: true },
            execs.length > 0 && { label: "Open executive table", onClick: () => onOpenTab("executives") },
          ]}>
          <ExecPodium execs={execs} showAll={allExecs} />
        </Card>
      )}
    </div>
  );
}
