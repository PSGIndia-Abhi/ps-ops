import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { FiActivity, FiAlertCircle, FiAward, FiBarChart2, FiCalendar, FiCheckCircle, FiClipboard, FiFilter, FiPieChart, FiRepeat, FiUsers } from "react-icons/fi";
import { Card } from "./reportParts";
import { kpiLink } from "./kpiLink";

// Status colours for the SOS donut (validated: always shown with names + counts beside it).
const SOS_COLOR = { SUBMITTED: "#16a34a", DRAFT: "#d97706", NOT_STARTED: "#e11d48" };
// Planned vs done columns.
const COL = { planned: "#0d9488", done: "#2563eb", grid: "#eef2f7", axis: "#94a3b8" };

/** "General Pest Control (GPC)" -> "GPC"; other names shortened for the axis. */
function shortService(name) {
  const m = String(name).match(/\(([^)]+)\)\s*$/);
  if (m) return m[1];
  return name.length > 14 ? `${name.slice(0, 13)}…` : name;
}

/** Progress ring (SVG) with the % in the middle. */
function Ring({ value, label }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(value, 100));
  return (
    <svg className="sd-ring" viewBox="0 0 132 132" role="img" aria-label={`${v}% ${label}`}>
      <circle cx="66" cy="66" r={r} fill="none" stroke="#e8eef8" strokeWidth="14" />
      <circle cx="66" cy="66" r={r} fill="none" stroke="url(#sdRing)" strokeWidth="14" strokeLinecap="round"
        strokeDasharray={`${(v / 100) * c} ${c}`} transform="rotate(-90 66 66)" />
      <defs>
        <linearGradient id="sdRing" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#14b8a6" /><stop offset="100%" stopColor="#2563eb" /></linearGradient>
      </defs>
      <text x="66" y="66" textAnchor="middle" className="sd-ring-v">{v}%</text>
      <text x="66" y="86" textAnchor="middle" className="sd-ring-l">{label}</text>
    </svg>
  );
}

const FUNNEL_TONE = {
  plan: ["#2dd4bf", "#0d9488"],
  sched: ["#22d3ee", "#0891b2"],
  done: ["#60a5fa", "#2563eb"],
};
const FUNNEL_ICON = { plan: FiClipboard, sched: FiCalendar, done: FiCheckCircle };

/** Half-circle gauge (SVG): value as a share of the whole, number in the middle. */
function Gauge({ value, total, tone, id }) {
  const share = total ? Math.max(0, Math.min(value / total, 1)) : 0;
  const r = 70;
  const len = Math.PI * r; // half circle
  return (
    <svg className="sd-gauge" viewBox="0 0 180 104" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor={FUNNEL_TONE[tone][0]} />
          <stop offset="100%" stopColor={FUNNEL_TONE[tone][1]} />
        </linearGradient>
      </defs>
      <path d="M 20 92 A 70 70 0 0 1 160 92" fill="none" stroke="#edf2f8" strokeWidth="16" strokeLinecap="round" />
      {share > 0 && (
        <path d="M 20 92 A 70 70 0 0 1 160 92" fill="none" stroke={`url(#${id})`} strokeWidth="16" strokeLinecap="round"
          strokeDasharray={`${share * len} ${len}`} />
      )}
      <text x="90" y="80" textAnchor="middle" className="sd-gauge-v">{value}</text>
      <text x="90" y="98" textAnchor="middle" className="sd-gauge-p">{Math.round(share * 100)}% of planned</text>
    </svg>
  );
}

/**
 * Plan -> scheduled -> done as three gauges in a row, each showing its share of the plan,
 * with the step-to-step conversion on the arrow between them.
 */
function Funnel({ steps }) {
  const first = steps[0][1];
  return (
    <div className="sd-gauges">
      {steps.map(([label, n, tone], i) => {
        const Icon = FUNNEL_ICON[tone];
        const prev = i ? steps[i - 1][1] : null;
        return (
          <div key={label} className="sd-gauge-wrap">
            {i > 0 && (
              <div className="sd-gauge-arrow" aria-hidden="true">
                <span className="sd-gauge-line" />
                <span className="sd-gauge-conv"><b>{prev ? `${Math.round((n * 100) / prev)}%` : "—"}</b>carried on</span>
                <span className="sd-gauge-line" />
              </div>
            )}
            <div className={`sd-gauge-card ${tone}`}>
              <div className="sd-gauge-head">
                <span className="sd-flow-ico"><Icon /></span>
                <span>{label}</span>
              </div>
              <Gauge value={n} total={first} tone={tone} id={`sdGauge-${tone}`} />
              <small className={prev !== null && prev - n > 0 ? "warn" : ""}>
                {prev === null ? "This period's plan" : prev - n > 0 ? `${prev - n} dropped after ${steps[i - 1][0].toLowerCase()}` : `All ${steps[i - 1][0].toLowerCase()} carried on`}
              </small>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Small ring split into done / booked / not scheduled, % done in the middle. */
function MiniRing({ c }) {
  const r = 26;
  const circ = 2 * Math.PI * r;
  const total = Math.max(c.planned, 1);
  const segs = [["done", c.done], ["booked", c.booked], ["none", c.none]].filter(([, n]) => n > 0);
  const gap = segs.length > 1 ? 3 : 0;
  let offset = 0;
  return (
    <svg className="sd-mring" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r={r} fill="none" stroke="#eef2f7" strokeWidth="9" />
      {segs.map(([k, n]) => {
        const len = Math.max((n / total) * circ - gap, 1);
        const el = (
          <circle key={k} cx="32" cy="32" r={r} fill="none" stroke={C[k]} strokeWidth="9"
            strokeDasharray={`${len} ${circ}`} strokeDashoffset={-offset} transform="rotate(-90 32 32)" />
        );
        offset += (n / total) * circ;
        return el;
      })}
      <text x="32" y="36" textAnchor="middle" className="sd-mring-v">{pct(c.done, c.planned)}%</text>
    </svg>
  );
}

function SosDonut({ slices, total }) {
  if (!total) return <div className="fd-empty">No customers with a plan</div>;
  const shown = slices.filter((x) => x.value > 0);
  return (
    <div className="sd-donut">
      <div className="sd-donut-chart">
        <ResponsiveContainer width="100%" height={170}>
          <PieChart>
            <Pie data={shown} dataKey="value" nameKey="label" innerRadius={60} outerRadius={78} cornerRadius={6} paddingAngle={shown.length > 1 ? 4 : 0}
              stroke="#fff" strokeWidth={2} startAngle={90} endAngle={-270} isAnimationActive={false}>
              {shown.map((x) => <Cell key={x.key} fill={SOS_COLOR[x.key]} />)}
            </Pie>
            <Tooltip formatter={(v, n) => [`${v} customer${v === 1 ? "" : "s"}`, n]} />
          </PieChart>
        </ResponsiveContainer>
        <div className="sd-donut-mid"><b>{total}</b><span>customers</span></div>
      </div>
      <ul className="sd-donut-legend">
        {slices.map((x) => (
          <li key={x.key}>
            <i style={{ background: SOS_COLOR[x.key] }} />
            <span>{x.label}</span>
            <b>{x.value}</b>
            <small>{pct(x.value, total)}%</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ServiceTip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="fd-tip">
      <b>{d.name}</b>
      <span><i style={{ background: COL.planned }} />Planned <strong>{d.planned}</strong></span>
      <span><i style={{ background: COL.done }} />Done <strong>{d.done}</strong></span>
    </div>
  );
}

function ServiceColumns({ services }) {
  if (!services.length) return <div className="fd-empty">No services planned</div>;
  return (
    <>
      <div className="fd-legend">
        <span><i style={{ background: COL.planned }} />Planned</span>
        <span><i style={{ background: COL.done }} />Done</span>
      </div>
      <ResponsiveContainer width="100%" height={220}>
        <BarChart data={services} margin={{ top: 20, right: 4, left: -24, bottom: 0 }} barGap={4} barCategoryGap="30%">
          <defs>
            <linearGradient id="sdColPlan" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#14b8a6" /><stop offset="100%" stopColor={COL.planned} /></linearGradient>
            <linearGradient id="sdColDone" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#3b82f6" /><stop offset="100%" stopColor={COL.done} /></linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={COL.grid} strokeDasharray="4 4" />
          <XAxis dataKey="short" tick={{ fontSize: 11.5, fill: "#334155", fontWeight: 600 }} tickLine={false} axisLine={false} interval={0} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: COL.axis }} tickLine={false} axisLine={false} />
          <Tooltip content={<ServiceTip />} cursor={{ fill: "rgba(37,99,235,.06)", radius: 8 }} />
          <Bar dataKey="planned" fill="url(#sdColPlan)" radius={[8, 8, 2, 2]} maxBarSize={30}>
            <LabelList dataKey="planned" position="top" className="sd-col-label" />
          </Bar>
          <Bar dataKey="done" fill="url(#sdColDone)" radius={[8, 8, 2, 2]} maxBarSize={30} minPointSize={2}>
            <LabelList dataKey="done" position="top" className="sd-col-label" />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </>
  );
}

const initials = (n) => String(n || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("");

/** Ranked technician cards: initials avatar, name, services; top 3 get a medal. */
function TechCards({ techs }) {
  if (!techs.length) return <div className="fd-empty">No technicians on visits yet</div>;
  const medal = ["gold", "silver", "bronze"];
  return (
    <ol className="sd-techs">
      {techs.map(([name, n], i) => (
        <li key={name} className={medal[i] || ""}>
          <span className="sd-rank">{i + 1}</span>
          <span className="sd-avatar" aria-hidden="true">{initials(name)}</span>
          <span className="sd-tech-name" title={name}>{name}</span>
          <span className="sd-tech-n"><b>{n}</b> service{n === 1 ? "" : "s"}</span>
        </li>
      ))}
    </ol>
  );
}

// Service Coordinator report > Dashboard tab: the month at a glance, built from the report data
// (SOS rows, services started / stopped) - no extra request.
// Per customer: done / booked but not done yet / not scheduled (the three add up to planned),
// drawn as a small ring per customer with the numbers written beside it.
const C = { done: "#2563eb", booked: "#0d9488", none: "#f59e0b" };
const pct = (a, b) => (b ? Math.round((a * 100) / b) : 0);
const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const SOS = [["SUBMITTED", "Submitted", "good"], ["DRAFT", "Draft", "warn"], ["NOT_STARTED", "Not started", "muted"]];
const SOS_LABEL = { SUBMITTED: ["SOS submitted", "good"], DRAFT: ["SOS draft", "warn"], NOT_STARTED: ["SOS not started", "muted"] };

/** One customer tile: ring (done | booked | not scheduled), name, SOS state and the numbers. */
function CustomerRow({ c }) {
  const [sosText, sosTone] = SOS_LABEL[c.sos] || SOS_LABEL.NOT_STARTED;
  const title = `${c.done} done · ${c.booked} booked, not done · ${c.none} not scheduled`;
  return (
    <li className={`sd-ctile ${c.none ? "risk" : c.done >= c.planned ? "ok" : "going"}`} title={title}>
      <div role="img" aria-label={`${c.name}: ${title}, of ${c.planned} planned`}>
        <MiniRing c={c} />
      </div>
      <div className="sd-ctile-body">
        <span className="sd-cust-name">{c.name}</span>
        <span className={`sd-sos ${sosTone}`}>{sosText}</span>
        <ul className="sd-ctile-nums">
          <li><i className="done" /><b>{c.done}</b> done</li>
          <li><i className="booked" /><b>{c.booked}</b> booked</li>
          <li className={c.none ? "warn" : ""}><i className="none" /><b>{c.none}</b> not scheduled</li>
        </ul>
        <small className="sd-of">of {c.planned} planned</small>
      </div>
    </li>
  );
}

const CUSTOMERS_SHOWN = 4;
const TECHS_SHOWN = 5;
const REASONS_SHOWN = 2;

// onOpenTab(tab): switch the report to one of its list tabs ("sos", "starts", "stops").
export default function ServiceCoordinatorDashboard({ data, onOpenTab = () => {} }) {
  const [allCustomers, setAllCustomers] = useState(false);
  const [allTechs, setAllTechs] = useState(false);
  const [allReasons, setAllReasons] = useState(false);
  const s = data.sos.summary;
  const rows = data.sos.rows;

  // Per customer: planned = done + booked (scheduled, not done) + not scheduled.
  const byCustomer = new Map();
  for (const r of rows) {
    const c = byCustomer.get(r.customer) || { name: r.customer, planned: 0, done: 0, scheduled: 0, sos: r.sos_status };
    c.planned += r.planned;
    c.done += Math.min(r.done, r.planned);
    c.scheduled += Math.min(r.scheduled, r.planned);
    byCustomer.set(r.customer, c);
  }
  const customers = [...byCustomer.values()]
    .map((c) => ({ ...c, booked: Math.max(c.scheduled - c.done, 0), none: Math.max(c.planned - Math.max(c.scheduled, c.done), 0) }))
    .sort((a, b) => b.none - a.none || b.planned - a.planned);

  const sosSlices = SOS.map(([k, label]) => ({ key: k, label, value: customers.filter((c) => c.sos === k).length }));

  const byService = new Map();
  for (const r of rows) {
    const x = byService.get(r.service) || { planned: 0, done: 0 };
    x.planned += r.planned;
    x.done += Math.min(r.done, r.planned);
    byService.set(r.service, x);
  }
  const services = [...byService.entries()]
    .sort((a, b) => b[1].planned - a[1].planned)
    .map(([name, x]) => ({ name, short: shortService(name), planned: x.planned, done: x.done }));

  const techCount = new Map();
  for (const r of rows) for (const t of r.technicians) techCount.set(t, (techCount.get(t) || 0) + 1);
  const techs = [...techCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const shownCustomers = allCustomers ? customers : customers.slice(0, CUSTOMERS_SHOWN);
  const shownTechs = allTechs ? techs : techs.slice(0, TECHS_SHOWN);
  const shownReasons = allReasons ? data.stops : data.stops.slice(0, REASONS_SHOWN);
  const toSos = { label: "View details", onClick: () => onOpenTab("sos") };

  const startValue = data.starts.reduce((t, r) => t + (r.amount || 0), 0);
  const stopValue = data.stops.reduce((t, r) => t + (r.amount || 0), 0);

  return (
    <div className="fd-grid sd-dash">
      {/* Headline: progress ring + key figures */}
      <section className="fd-card sd-hero">
        <Ring value={pct(s.done, s.planned)} label="done" />
        <div className="sd-hero-main">
          <span className="fd-hero-label">Services done in this period</span>
          <b>{s.done}<small> of {s.planned} planned</small></b>
          <div className="sd-kpis">
            <div className="blue sd-kpi-link" {...kpiLink(() => onOpenTab("sos"), "the SOS list")}><i aria-hidden="true"><FiCalendar /></i><b>{pct(s.scheduled, s.planned)}%</b><span>scheduled ({s.scheduled})</span></div>
            <div className="amber sd-kpi-link" {...kpiLink(() => onOpenTab("sos"), "the SOS list")}><i aria-hidden="true"><FiAlertCircle /></i><b>{s.not_scheduled}</b><span>not scheduled yet</span></div>
            <div className="green sd-kpi-link" {...kpiLink(() => onOpenTab("sos"), "the SOS list")}><i aria-hidden="true"><FiCheckCircle /></i><b>{s.sos_submitted}/{s.customers}</b><span>SOS submitted</span></div>
            <div className="violet sd-kpi-link" {...kpiLink(() => onOpenTab(data.starts.length || !data.stops.length ? "starts" : "stops"), "service starts and stops")}><i aria-hidden="true"><FiRepeat /></i><b>{data.starts.length} / {data.stops.length}</b><span>started / stopped</span></div>
          </div>
        </div>
      </section>

      {/* Funnel: planned -> scheduled -> done */}
      <Card title="From plan to done" sub="How many services move through each step" icon={FiFilter} tone="teal" className="wide" actions={[toSos]}>
        <Funnel steps={[
          ["Planned", s.planned, "plan"],
          ["Scheduled", s.scheduled, "sched"],
          ["Done", s.done, "done"],
        ]} />
      </Card>

      <Card title="Services by customer" sub="Customers with services still to schedule first" icon={FiActivity} tone="blue" className="wide"
        actions={[
          customers.length > CUSTOMERS_SHOWN && {
            label: allCustomers ? "Show fewer" : `View all ${customers.length} customers`,
            onClick: () => setAllCustomers((v) => !v),
            expanded: allCustomers,
            primary: true,
          },
          customers.length > 0 && { label: "Open SOS list", onClick: () => onOpenTab("sos") },
        ]}>
        {!customers.length ? <div className="fd-empty">No service plans in this period</div> : (
          <>
            <div className="fd-legend">
              <span><i style={{ background: C.done }} />Done</span>
              <span><i style={{ background: C.booked }} />Booked, not done</span>
              <span><i style={{ background: C.none }} />Not scheduled</span>
            </div>
            <ul className="sd-ctiles">
              {shownCustomers.map((c) => <CustomerRow key={c.name} c={c} />)}
            </ul>
          </>
        )}
      </Card>

      <Card title="SOS status" sub={`${customers.length} customers in this period`} icon={FiPieChart} tone="green" actions={[customers.length > 0 && toSos]}>
        <SosDonut slices={sosSlices} total={customers.length} />
      </Card>

      <Card title="Services by type" sub="Planned vs done" icon={FiBarChart2} tone="indigo" actions={[services.length > 0 && toSos]}>
        <ServiceColumns services={services} />
      </Card>

      <Card title="Technicians" sub="Services they worked on in this period" icon={FiAward} tone="amber"
        actions={[techs.length > TECHS_SHOWN && {
          label: allTechs ? "Show fewer" : `View all ${techs.length} technicians`,
          onClick: () => setAllTechs((v) => !v),
          expanded: allTechs,
          primary: true,
        }]}>
        <TechCards techs={shownTechs} />
      </Card>

      <Card title="Service start & stop" sub="Contracts in this period (rates, excl. GST)" icon={FiUsers} tone="rose"
        actions={[
          data.stops.length > REASONS_SHOWN && {
            label: allReasons ? "Show fewer" : `View all ${data.stops.length} reasons`,
            onClick: () => setAllReasons((v) => !v),
            expanded: allReasons,
            primary: true,
          },
          data.starts.length > 0 && { label: "View service start list", onClick: () => onOpenTab("starts") },
          data.stops.length > 0 && { label: "View service stop list", onClick: () => onOpenTab("stops") },
        ]}>
        <div className="sd-startstop">
          <div className="good"><span>Started</span><b>{data.starts.length}</b><em>{inr.format(startValue)}</em></div>
          <div className="bad"><span>Stopped / paused</span><b>{data.stops.length}</b><em>{inr.format(stopValue)}</em></div>
        </div>
        {data.stops.length > 0 && (
          <ul className="sd-reasons">
            {shownReasons.map((r) => (
              <li key={r.id}><b>{r.customer}</b><span>{r.reason || "No reason given"}</span></li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
