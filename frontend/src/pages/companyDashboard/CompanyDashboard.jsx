// Company Overview Dashboard — admin only.
// One screen, no scrolling: header with the health score, red ticker, a row of
// headline tiles, the Problem board (what · customer · who · since when) and
// the Company pulse beside it. Each area's numbers are on its tab (the tab
// shows a count when something there is red or amber).
// Each section loads from its own endpoint (/api/company-dashboard/:section),
// so a slow or failing section never blocks the rest. Refreshes every 5 min.
// Small screens (below about 1100×640) fall back to a scrolling page.
// Tabs under the header: Overview is this one-screen page; the other tabs show
// one area's full panels on a scrolling page (Brigade adds projects, POs and
// jobs with a property filter, from /api/company-dashboard/brigade-work).
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  FiActivity, FiAlertTriangle, FiArrowLeft, FiBookOpen, FiBriefcase, FiChevronLeft, FiChevronRight, FiClipboard, FiCreditCard, FiGrid,
  FiLayers, FiMaximize, FiPieChart, FiMoon, FiRefreshCw, FiShield, FiSmile, FiSun, FiTool, FiTrendingUp, FiUsers,
} from "react-icons/fi";
import { apiFetch, safeJson } from "../../api";
import "./companyDashboard.css";

const SECTIONS = ["missed", "finance", "collection", "accounts", "operations", "sales", "customer", "people", "brigade", "audits", "clients"];
const PERIODS = [
  { key: "today", label: "Today" },
  { key: "week", label: "Week" },
  { key: "month", label: "This month" },
  { key: "quarter", label: "Quarter" },
];
const REFRESH_MS = 5 * 60 * 1000;
const THEME_KEY = "cod-theme";
// Colours are CSS variables so both themes work from the same markup.
const C = { g: "var(--green)", a: "var(--amber)", r: "var(--red)", t: "var(--teal)", b: "var(--blue)", s: "var(--sky)", n: "var(--neutral)" };

// ---------- formatting ----------
const n0 = (v) => Math.round(Number(v) || 0).toLocaleString("en-IN");
function money(v) {
  const x = Number(v) || 0;
  if (Math.abs(x) >= 1e7) return `₹${(x / 1e7).toFixed(2)} Cr`;
  if (Math.abs(x) >= 1e5) return `₹${(x / 1e5).toFixed(1)} L`;
  return `₹${n0(x)}`;
}
const pctText = (v) => (v == null ? "—" : `${Math.round(v)}%`);
const delay = (s) => ({ animationDelay: `${s}s` });
const dayLabel = (d) => `${Number(d.slice(8))}`;
// "2026-12-01".."2026-12-07" → "01 Dec – 07 Dec 2026"; a single day → "07 Dec 2026".
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayMonth = (s) => `${s.slice(8, 10)} ${MONTHS[Number(s.slice(5, 7)) - 1]}`;
const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const rangeText =({ from, to }) => (from === to
  ? `${dayMonth(to)} ${to.slice(0, 4)}`
  : `${dayMonth(from)}${from.slice(0, 4) !== to.slice(0, 4) ? ` ${from.slice(0, 4)}` : ""} – ${dayMonth(to)} ${to.slice(0, 4)}`);
const titleCase = (s) => String(s || "").toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());

// Change vs previous period. `upIsGood` decides the colour.
function delta(cur, prev, upIsGood = true, unit = "%") {
  if (cur == null || prev == null) return null;
  if (unit === "pts" || unit === "n") {
    const d = Math.round(cur - prev);
    if (!d) return { text: "No change", tone: "flat" };
    return { text: `${d > 0 ? "▲" : "▼"} ${Math.abs(d)}${unit === "pts" ? " pts" : ""}`, tone: (d > 0) === upIsGood ? "good" : "bad" };
  }
  if (!prev) return cur ? { text: "▲ new", tone: upIsGood ? "good" : "bad" } : { text: "No change", tone: "flat" };
  const d = ((cur - prev) / prev) * 100;
  if (Math.abs(d) < 0.5) return { text: "No change", tone: "flat" };
  // A tiny earlier period makes the % explode (e.g. 130309%); cap the label.
  if (d > 999) return { text: "▲ 999%+", tone: upIsGood ? "good" : "bad" };
  return { text: `${d > 0 ? "▲" : "▼"} ${Math.abs(d).toFixed(1)}%`, tone: (d > 0) === upIsGood ? "good" : "bad" };
}
const band = (v, green, amber) => (v == null ? "n" : v >= green ? "g" : v >= amber ? "a" : "r");

// ---------- animated number ----------
function useCountUp(target, ms = 1600) {
  const [v, setV] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const goal = Number(target) || 0;
    const start = from.current;
    const t0 = performance.now();
    let raf;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      setV(start + (goal - start) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = goal;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}
function Count({ value, format = n0 }) {
  const v = useCountUp(value);
  return <>{value == null ? "—" : format(v)}</>;
}

function Ring({ pct, size = 96, stroke = 3.2, color = C.t, children, label }) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  // 3D look: a raised arc with a light bevel along it, seen straight on (not
  // tilted), so the arc length is exactly the value. Flat ends (no round caps)
  // so 50% never looks like 55%. The bevel has a smaller radius, so its dash is
  // scaled to cover the same angle.
  const R = 15.9155;
  const k = (R - stroke * 0.24) / R;
  return (
    <div className="cod-ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 36 36" role="img" aria-label={label}>
        <g transform="rotate(-90 18 18)">
          <circle className="cod-ring-groove" cx="18" cy="18" r={R} fill="none" style={{ stroke: "var(--track)", strokeWidth: stroke }} />
          {pct != null && p > 0 && <>
            <circle key={p} className="cod-sweep cod-ring-arc" cx="18" cy="18" r={R} fill="none"
              style={{ stroke: color, color, strokeWidth: stroke, strokeDasharray: `${p} 100` }} />
            <circle key={`h${p}`} className="cod-sweep cod-ring-hi" cx="18" cy="18" r={R * k} fill="none"
              style={{ strokeWidth: stroke * 0.28, strokeDasharray: `${p * k} ${100 * k}` }} />
          </>}
        </g>
      </svg>
      <div className="cod-ring-mid">{children}</div>
    </div>
  );
}

const Empty = ({ text = "Nothing here. All clear." }) => <div className="cod-empty">{text}</div>;

// Two bars per label (e.g. invoiced vs collected).
// A chart with nothing to draw collapses to one line instead of a blank box.
// grow: the chart stretches to fill the panel's leftover height (height becomes the minimum).
const Grow = ({ on, children }) => (on ? <div className="cod-grow">{children}</div> : <>{children}</>);
const barsBox = (height, grow) => (grow ? { minHeight: height } : { height });

function PairBars({ data, a, b, colorA, colorB, height = 130, fmt = n0, start = 0.5, grow = false, emptyText = "No data for this chart yet." }) {
  if (!data?.length || data.every((x) => !x[a] && !x[b])) return <Empty text={emptyText} />;
  const max = Math.max(1, ...data.flatMap((x) => [x[a], x[b]]));
  return (
    <Grow on={grow}>
      <div className="cod-vbars" style={barsBox(height, grow)}>
        {data.map((x, i) => (
          <div key={x.label} data-tip={`${x.label} · ${titleCase(a)} ${fmt(x[a])} · ${titleCase(b)} ${fmt(x[b])}`}>
            <div className="cod-vbar-pair">
              <div className={`cod-gy ${x[a] ? "cod-3dbar" : ""}`} style={{ height: `${(x[a] / max) * 100}%`, minHeight: x[a] ? 3 : 0, background: colorA, ...delay(start + i * 0.07) }} />
              <div className={`cod-gy ${x[b] ? "cod-3dbar" : ""}`} style={{ height: `${(x[b] / max) * 100}%`, minHeight: x[b] ? 3 : 0, background: colorB, ...delay(start + 0.08 + i * 0.07) }} />
            </div>
          </div>
        ))}
      </div>
      <div className="cod-vlabels">{data.map((x) => <span key={x.label}>{x.label}</span>)}</div>
    </Grow>
  );
}

// One bar per label, value printed on top.
function SingleBars({ data, color, height = 90, start = 0.5, showValues = true, grow = false, fmt = n0, emptyText = "No data for this chart yet." }) {
  if (!data?.length || data.every((x) => !x.v)) return <Empty text={emptyText} />;
  const max = Math.max(1, ...data.map((x) => x.v));
  return (
    <Grow on={grow}>
      <div className="cod-vbars" style={barsBox(height, grow)}>
        {data.map((x, i) => (
          <div key={x.label + i} data-tip={`${x.title || x.label}: ${fmt(x.v)}`}>
            {showValues && x.v > 0 && <span className="cod-vbar-val">{fmt(x.v)}</span>}
            <div className={`cod-vbar-stack cod-gy ${x.v ? "cod-3dbar" : ""}`} style={{ height: x.v ? `${Math.max(6, (x.v / max) * 82)}%` : 3, background: x.v ? color : "var(--track)", ...delay(start + i * 0.03) }} />
          </div>
        ))}
      </div>
      <div className="cod-vlabels">{data.map((x, i) => <span key={x.label + i}>{x.label}</span>)}</div>
    </Grow>
  );
}

// Horizontal bars with a label and value.
function HBars({ data, color, labelWidth = 120, fmt = n0, start = 0.6, sqrt = false }) {
  const scale = (v) => (sqrt ? Math.sqrt(v) : v);
  const max = Math.max(1, ...data.map((x) => scale(x.v)));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
      {data.map((x, i) => (
        <div key={x.label} className="cod-barline" data-tip={`${x.label}: ${fmt(x.v)}`}>
          <span className="cod-ellip" style={{ width: labelWidth }}>{x.label}</span>
          <div className="cod-track" style={{ height: 10 }}>
            <div className="cod-gx" style={{ width: `${x.v ? Math.max(3, (scale(x.v) / max) * 100) : 0}%`, background: x.color || color, ...delay(start + i * 0.07) }} />
          </div>
          <b style={{ minWidth: 44, textAlign: "right" }}>{fmt(x.v)}</b>
        </div>
      ))}
    </div>
  );
}

// ---------- headline tile ----------
// When a refresh changes the number, the tile flashes green (better) or red
// (worse) and a small ▲/▼ floats up. The first load never flashes.
function Tile({ k, i, statusWord }) {
  const [seen, setSeen] = useState(k.value);
  const [flash, setFlash] = useState(null);
  if (seen !== k.value) {
    setSeen(k.value);
    if (seen != null && k.value != null) {
      const up = k.value > seen;
      setFlash({ up, better: up === (k.upIsGood !== false), id: (flash?.id || 0) + 1 });
    }
  }
  useEffect(() => {
    if (!flash) return undefined;
    const t = setTimeout(() => setFlash(null), 2400);
    return () => clearTimeout(t);
  }, [flash]);
  const tone = flash ? (flash.better ? "good" : "bad") : "";
  return (
    <div className={`cod-tile cod-3d cod-in-left ${k.s === "r" ? "alert" : ""}`} style={{ ...delay(0.12 + i * 0.06), "--sc": C[k.s] }}>
      {flash && <span key={`f${flash.id}`} className={`cod-flash ${tone}`} aria-hidden="true" />}
      {flash && <span key={`a${flash.id}`} className={`cod-float ${tone}`} aria-hidden="true">{flash.up ? "▲" : "▼"}</span>}
      <div className="cod-tile-top">
        <span>{k.label}</span>
        <span className={`cod-dot ${k.s === "r" ? "cod-pulse" : ""}`} style={{ background: C[k.s] }} title={statusWord[k.s]} />
      </div>
      <div className="cod-tile-val cod-num"><Count value={k.value} format={k.fmt} /></div>
      <div className="cod-tile-foot">
        {k.d ? <span className={`cod-chip ${k.d.tone}`}>{k.d.text}</span> : <span className="cod-muted">{k.note}</span>}
      </div>
      <div className="cod-tile-bar cod-gx" style={{ background: C[k.s], ...delay(0.4 + i * 0.05) }} />
    </div>
  );
}

// ---------- sections: title, icon, accent colour ----------
const META = {
  overview: { title: "Overview", icon: FiGrid, acc: "var(--teal)" },
  missed: { title: "Problem board", icon: FiAlertTriangle, acc: "var(--red)" },
  collection: { title: "Collection Team", icon: FiCreditCard, acc: "var(--teal)" },
  accounts: { title: "Accounts Team", icon: FiBookOpen, acc: "var(--blue)" },
  brigadeWork: { title: "Brigade projects, POs and jobs", icon: FiLayers, acc: "var(--sky)" },
  billingGlance: { title: "Billing at a glance", icon: FiPieChart, acc: "var(--blue)" },
  salesGlance: { title: "Sales at a glance", icon: FiPieChart, acc: "var(--violet)" },
  complaintsGlance: { title: "Complaints & tickets at a glance", icon: FiPieChart, acc: "var(--amber)" },
  operations: { title: "Operations", icon: FiTool, acc: "var(--blue)" },
  sales: { title: "Sales and growth", icon: FiTrendingUp, acc: "var(--violet)" },
  customer: { title: "Satisfaction and customers at risk", icon: FiSmile, acc: "var(--amber)" },
  people: { title: "People and technicians", icon: FiUsers, acc: "var(--green)" },
  brigade: { title: "Brigade", icon: FiShield, acc: "var(--sky)" },
  audits: { title: "Audits", icon: FiClipboard, acc: "var(--rose)" },
  clients: { title: "Customers", icon: FiBriefcase, acc: "var(--neutral)" },
};

const Ico = ({ id, size = 16 }) => {
  const m = META[id];
  const I = m.icon;
  return <span className="cod-ico" style={{ "--acc": m.acc }}><I size={size} aria-hidden="true" /></span>;
};

// A section panel. `render(data)` returns { main, details }: the chart and
// key numbers, then the detail lists underneath.
function Panel({ id, state, render, className = "", d = 0.4, from = "up" }) {
  const m = META[id];
  let body = null;
  let note = m.note;
  if (state?.error) body = <div className="cod-error">This section could not load. It will retry at the next refresh.</div>;
  else if (!state?.data) body = <div className="cod-skel" />;
  else {
    const out = render(state.data);
    if (out.note) note = out.note;
    body = <>{out.main}{out.details && <div className="cod-more">{out.details}</div>}</>;
  }
  return (
    <section className={`cod-panel cod-in-${from} ${className}`} style={{ ...delay(d), "--acc": m.acc }}>
      <div className="cod-panel-head"><h2><Ico id={id} />{m.title}</h2>{note && <span className="cod-panel-note">{note}</span>}</div>
      {body}
    </section>
  );
}

// ---------- section bodies ----------
// ---------- Collection Team ----------
const dmy = (ymd) => {
  if (!ymd) return "";
  const [y, m, d] = ymd.split("-");
  return `${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1]}${y === String(new Date().getFullYear()) ? "" : ` ${y}`}`;
};
const STATUS_COLORS = { Paid: C.g, "Partly paid": C.a, Unpaid: C.r };

// A split bar: each part's width follows its value.
// onPick (optional): segments become clickable; `picked` is the open index.
function SplitBar({ parts, height = 14, onPick, picked = null }) {
  const total = parts.reduce((s, p) => s + p.v, 0);
  return (
    <div className={`cod-split ${onPick ? "pick" : ""}`} style={{ height }}>
      {total > 0 && parts.map((p, i) => p.v > 0 && (
        <div key={p.label} className={`cod-gx ${picked === i ? "on" : picked != null ? "dim" : ""}`}
          data-tip={`${p.label}: ${money(p.v)}${onPick ? " · click for customers" : ""}`}
          onClick={onPick ? () => onPick(i) : undefined}
          style={{ flex: p.v, background: p.color, ...delay(0.5 + i * 0.1) }} />
      ))}
    </div>
  );
}

// ---------- Outstanding by age: 3 buckets ----------
// B1 120+ days, B2 31–120 days, B3 0–30 days. Each bucket joins the backend's
// age bands; a customer with invoices in several of B2's bands is added
// together once (matched by customer id), so bucket totals still equal the bands.
const BUCKETS = [
  { key: "B1", title: "120+ days", bands: [4], color: "var(--red)" },
  { key: "B2", title: "31–120 days", bands: [1, 2, 3], color: "var(--orange)" },
  { key: "B3", title: "0–30 days", bands: [0], color: "var(--teal)" },
];
const rupees = (v) => `₹ ${Math.round(Number(v) || 0).toLocaleString("en-IN")}`;
function buildBuckets(ageing) {
  const all = ageing.reduce((s, a) => s + a.v, 0);
  return BUCKETS.map((b) => {
    const bands = b.bands.map((i) => ageing[i]).filter(Boolean);
    const v = bands.reduce((s, a) => s + a.v, 0);
    const byCust = new Map();
    bands.forEach((a) => (a.customers || []).forEach((x) => {
      const k = x.id != null ? `id:${x.id}` : `name:${x.name}`;
      const cur = byCust.get(k);
      if (!cur) byCust.set(k, { ...x });
      else {
        cur.n += x.n; cur.v += x.v; cur.oldest = Math.max(cur.oldest, x.oldest);
        cur.invs = [cur.invs, x.invs].filter(Boolean).join(", ");
      }
    }));
    const customers = [...byCust.values()].sort((p, q) => q.v - p.v);
    const listed = bands.every((a) => Array.isArray(a.customers));
    return { ...b, v, pct: all ? (v / all) * 100 : 0, customers, listed, invoices: customers.reduce((s, x) => s + x.n, 0) };
  });
}
const pctLabel = (p) => (p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`);

function BucketCard({ b, open, onToggle }) {
  const top = b.customers.slice(0, 3);
  return (
    <div className={`cod-bucket ${open ? "on" : ""}`} style={{ "--band": b.color }}>
      <div className="cod-bucket-head">
        <span className="cod-bucket-title"><span className="cod-bucket-key">{b.key}</span>{b.title}</span>
        <span className="cod-bucket-pct" data-tip="Share of everything outstanding">{pctLabel(b.pct)} of outstanding</span>
      </div>
      <div className="cod-bucket-sum">
        <b className="cod-num">{rupees(b.v)}</b>
        {b.listed && <span>{n0(b.invoices)} invoices · {n0(b.customers.length)} customers</span>}
      </div>
      {b.listed && (top.length ? (
        <div className="cod-bucket-top">
          {top.map((x, i) => (
            <div key={`${x.id ?? x.name}`} className="cod-bucket-row" data-tip={x.invs ? `${x.name}: ${x.invs}` : x.name}>
              <span className="cod-bucket-rank">{i + 1}</span>
              <span className="cod-bucket-who">
                <span className="cod-ellip" style={{ fontWeight: 600 }}>{x.name}</span>
                <span className="cod-bucket-meta">{n0(x.n)} invoice{x.n === 1 ? "" : "s"}</span>
                <span className="cod-bucket-share"><i className="cod-gx" style={{ width: `${b.v ? Math.max(2, (x.v / b.v) * 100) : 0}%` }} /></span>
              </span>
              <b className="cod-num cod-bucket-amt">{rupees(x.v)}</b>
            </div>
          ))}
        </div>
      ) : <Empty text="Nothing outstanding in this bucket." />)}
      {b.listed && b.customers.length > 0 && (
        <button type="button" className="cod-bucket-all" aria-haspopup="dialog" onClick={onToggle}>
          {`View all ${n0(b.customers.length)} customers →`}
        </button>
      )}
    </div>
  );
}

// Every customer in one bucket, in a pop-up: rank, customer, invoices, oldest
// days overdue, amount due. Search filters the list; the total line is always
// the whole bucket, and while searching a second line totals what is shown.
function AgePopup({ band, host, onClose }) {
  const [q, setQ] = useState("");
  const rows = band.customers || [];
  const ranked = rows.map((x, i) => ({ ...x, rank: i + 1 }));
  const term = q.trim().toLowerCase();
  const shown = term ? ranked.filter((x) => x.name.toLowerCase().includes(term) || x.invs.toLowerCase().includes(term)) : ranked;
  const invoices = rows.reduce((s, x) => s + x.n, 0);
  return (
    <Overlay onClose={onClose} host={host} className="cod-overlay-age" label={`${band.key} ${band.title} customers`}>
      <section className="cod-panel cod-agepop" style={{ "--band": band.color, "--acc": band.color }}>
        <div className="cod-agepop-head">
          <span className="cod-bucket-title" style={{ fontSize: 17 }}><span className="cod-bucket-key">{band.key}</span>{band.title}</span>
          <span className="cod-bucket-pct">{pctLabel(band.pct)} of outstanding</span>
        </div>
        <div className="cod-bucket-sum" style={{ marginBottom: 10 }}>
          <b className="cod-num" style={{ fontSize: 26 }}>{rupees(band.v)}</b>
          <span>{n0(invoices)} invoices · {n0(rows.length)} customers</span>
        </div>
        <input className="cod-agepop-search" type="search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Search customer or invoice number…" aria-label="Search customer or invoice number" autoFocus />
        <div className="cod-agerow head"><span>#</span><span>Customer</span><span>Invoices</span><span>Days overdue</span><span>Amount due</span></div>
        {shown.length ? shown.map((x) => (
          <div key={`${x.id ?? x.name}`} className="cod-agerow" data-tip={x.invs ? `${x.name}: ${x.invs}` : x.name}>
            <span className="cod-bucket-rank">{x.rank}</span>
            <span className="cod-ellip" style={{ fontWeight: 500 }}>{x.name}</span>
            <span className="cod-num">{n0(x.n)}</span>
            <span className="cod-num" style={{ color: x.oldest > 90 ? C.r : x.oldest > 30 ? C.a : "var(--ink)" }}>
              {x.oldest > 0 ? `${n0(x.oldest)} d` : "not due"}
            </span>
            <b className="cod-num" style={{ color: "var(--band)" }}>{rupees(x.v)}</b>
          </div>
        )) : <Empty text={rows.length ? "No customer matches the search." : "No unpaid invoices in this bucket."} />}
        {term && shown.length > 0 && (
          <div className="cod-agerow total sub"><span /><span>Shown: {n0(shown.length)} of {n0(rows.length)} customers</span>
            <span className="cod-num">{n0(shown.reduce((s, x) => s + x.n, 0))}</span><span /><b className="cod-num">{rupees(shown.reduce((s, x) => s + x.v, 0))}</b></div>
        )}
        <div className="cod-agerow total"><span /><span>Total {band.key}</span><span className="cod-num">{n0(invoices)}</span><span /><b className="cod-num">{rupees(band.v)}</b></div>
      </section>
    </Overlay>
  );
}

function CollectionMain({ c }) {
  const [chaseBy, setChaseBy] = useState("amount");
  const [ageOpen, setAgeOpen] = useState(null);
  const buckets = buildBuckets(c.ageing);
  // ageOpen: { key, host } — host is the dashboard root the pop-up renders into.
  const openB = ageOpen && buckets.find((b) => b.key === ageOpen.key);
  const closeAge = useCallback(() => setAgeOpen(null), []);
  const raised = c.invoiceStatus.reduce((s, x) => s + x.n, 0);
  const chase = c.chase[chaseBy];
  return <>
    <div className="cod-mini three">
      <div className="cod-box" data-tip="Payments received in the selected period">Collected<b style={{ color: C.g }}>{money(c.collected)}</b><span className="cod-box-sub">{n0(c.payments)} payments</span></div>
      <div className="cod-box" data-tip="Everything still to be collected, as of today">Outstanding<b>{money(c.outstanding)}</b><span className="cod-box-sub">{n0(c.openInvoices)} invoices · {n0(c.owingCustomers)} customers</span></div>
      <div className="cod-box" data-tip="Money received but not yet matched to invoices">Not matched<b style={{ color: c.unmatched.n ? C.a : C.g }}>{n0(c.unmatched.n)}</b><span className="cod-box-sub">{money(c.unmatched.v)}</span></div>
    </div>

    <div className="cod-sub">Invoices raised this period · {n0(raised)}</div>
    <SplitBar parts={c.invoiceStatus.map((x) => ({ label: x.s, v: x.billed, color: STATUS_COLORS[x.s] }))} />
    <div className="cod-status-rows">
      {c.invoiceStatus.map((x) => (
        <div key={x.s} className="cod-status-row">
          <span><i className="cod-dot" style={{ background: STATUS_COLORS[x.s], width: 8, height: 8, marginRight: 8 }} />{x.s}</span>
          <b className="cod-num">{n0(x.n)}</b>
          <span className="cod-num" data-tip="Billed">{money(x.billed)}</span>
          <span className="cod-num" style={{ color: x.bal ? C.r : "var(--muted)" }} data-tip="Balance still due">{x.bal ? `${money(x.bal)} due` : "—"}</span>
        </div>
      ))}
    </div>

    <div className="cod-sub">Outstanding by age · {money(c.outstanding)}</div>
    <div className="cod-buckets">
      {buckets.map((b) => (
        <BucketCard key={b.key} b={b} open={ageOpen?.key === b.key} onToggle={(e) => setAgeOpen({ key: b.key, host: e.currentTarget.closest(".cod") })} />
      ))}
    </div>
    {openB && <AgePopup key={openB.key} band={openB} host={ageOpen.host} onClose={closeAge} />}

    <div className="cod-sub cod-sub-row">
      <span>Who to chase</span>
      <span className="cod-mini-seg" role="group" aria-label="Sort customers by">
        <button type="button" className={chaseBy === "amount" ? "on" : ""} aria-pressed={chaseBy === "amount"} onClick={() => setChaseBy("amount")}>Highest ₹</button>
        <button type="button" className={chaseBy === "oldest" ? "on" : ""} aria-pressed={chaseBy === "oldest"} onClick={() => setChaseBy("oldest")}>Oldest days</button>
      </span>
    </div>
    {chase.length ? chase.map((d) => (
      <div key={`${chaseBy}-${d.name}`} className="cod-row"><span className="cod-ellip">{d.name}</span>
        <span style={{ display: "flex", gap: 12, flex: "none" }}>
          <span style={{ color: d.oldest > 90 ? C.r : d.oldest > 30 ? C.a : C.g, fontSize: 12 }}>{n0(d.oldest)} d</span>
          <b className="cod-num">{money(d.v)}</b>
        </span>
      </div>
    )) : <Empty text="Nothing outstanding." />}
  </>;
}

function collectionBody(c) {
  return {
    note: `Head: ${c.team.head || "not set"}`,
    main: <CollectionMain c={c} />,
    details: <>
      <div className="cod-sub" style={{ marginTop: 0 }}>Recently paid</div>
      {c.recent.length ? c.recent.map((p, i) => (
        <div key={`${p.d}-${i}`} className="cod-row">
          <span className="cod-ellip"><span className="cod-muted" style={{ marginRight: 8 }}>{dmy(p.d)}</span>{p.customer}</span>
          <span style={{ display: "flex", gap: 12, flex: "none" }}><span className="cod-muted" style={{ fontSize: 12 }}>{p.by}</span><b className="cod-num" style={{ color: C.g }}>{money(p.v)}</b></span>
        </div>
      )) : <Empty text="No payments in this period." />}
      <div className="cod-sub">Collected by team member</div>
      {c.byMember.length ? c.byMember.map((m) => (
        <div key={m.name} className="cod-row">
          <span className="cod-ellip">{m.name}{m.other && <span className="cod-pill flat" style={{ marginLeft: 8 }} data-tip="Not in the Collection Team in the org chart">Other</span>}</span>
          <span style={{ display: "flex", gap: 12, flex: "none" }}><span className="cod-muted" style={{ fontSize: 12 }}>{n0(m.n)} payments</span><b className="cod-num" style={{ color: m.v ? "var(--ink)" : C.r }}>{money(m.v)}</b></span>
        </div>
      )) : <Empty text="No team members set in the org chart." />}
      <div className="cod-row" style={{ marginTop: 8 }}>
        <span>Owing customers with no payment contact</span>
        <b className="cod-num" style={{ color: c.noContact ? C.a : C.g, flex: "none" }}>{n0(c.noContact)}</b>
      </div>
    </>,
  };
}

// ---------- Accounts Team ----------
const daysSince = (ymd) => (ymd ? Math.floor((Date.now() - new Date(`${ymd}T00:00:00`).getTime()) / 86400000) : 0);
const monthName = (ym) => {
  if (!ym) return "";
  const [y, m] = ym.split("-");
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1]} ${y}`;
};
const lastMonthYm = () => {
  const d = new Date();
  const p = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return `${p.getFullYear()}-${String(p.getMonth() + 1).padStart(2, "0")}`;
};


const ymLabel = (ym) => monthName(ym).replace(` ${new Date().getFullYear()}`, "");

// ---------- Accounts charts ----------
const TONE_WORD = { r: "Stuck", a: "Waiting", g: "Clear", t: "Done" };
const TONE_ICON = { r: "✕", a: "!", g: "✓", t: "✓" };

// Billing as a flow, left to right: where is the work waiting?
// Bar length = that step's count against the largest step (same scale for all).
function BillingFlow({ steps, open, onToggle }) {
  const max = Math.max(1, ...steps.map((s) => s.n));
  return (
    <div className="cod-flow" role="list" aria-label="Billing flow">
      {steps.map((s, i) => {
        const can = !!(s.rows && s.rows.length && onToggle);
        const Tag = can ? "button" : "div";
        return (
          <Tag key={s.id} role="listitem" type={can ? "button" : undefined} className={`cod-flow-step tone-${s.tone} ${open === s.id ? "on" : ""} ${can ? "can" : ""}`}
            style={{ "--tc": C[s.tone] }} data-tip={`${s.tip}${can ? ". Click for customers" : ""}`}
            onClick={can ? () => onToggle(s.id) : undefined} aria-expanded={can ? open === s.id : undefined}>
            <span className="cod-flow-n">{i + 1}</span>
            <span className="cod-flow-label">{s.label}</span>
            <b className="cod-num cod-flow-val">{n0(s.n)}</b>
            <span className="cod-flow-sub">{s.sub || "\u00a0"}</span>
            <span className="cod-flow-bar"><i className="cod-gx" style={{ width: s.n ? `${Math.max(4, (s.n / max) * 100)}%` : 0, ...delay(0.4 + i * 0.08) }} /></span>
            <span className="cod-flow-state"><i aria-hidden="true">{TONE_ICON[s.tone]}</i>{TONE_WORD[s.tone]}{can && <span className="cod-check-caret" aria-hidden="true">{open === s.id ? "▴" : "▾"}</span>}</span>
          </Tag>
        );
      })}
    </div>
  );
}

// Contracts ending and POs expiring on a 30-day line from today, at their real
// dates. Contracts are circles, POs are diamonds (shape, not only colour).
const TL_DAYS = 30;
function ContractsTimeline({ ending, posExpiring, late, chips, open, onToggle }) {
  const pts = [
    ...(ending || []).map((x) => ({ kind: "c", d: x.d, name: x.name, code: x.code })),
    ...(posExpiring || []).map((x) => ({ kind: "p", d: x.d, name: x.name, code: `PO ${x.code}` })),
  ].map((x) => ({ ...x, in: Math.max(0, -daysSince(x.d)) })).filter((x) => x.in <= TL_DAYS);
  // one marker per type and day; the tooltip lists everything on it
  const groups = new Map();
  pts.forEach((x) => {
    const k = `${x.kind}-${x.in}`;
    if (!groups.has(k)) groups.set(k, { kind: x.kind, in: x.in, d: x.d, items: [] });
    groups.get(k).items.push(x);
  });
  const marks = [...groups.values()];
  return (
    <div className="cod-tl">
      <div className="cod-tl-late">
        <span className="cod-tl-cap">Already late</span>
        {late.map((x) => {
          const can = !!(x.n && x.rows?.length && onToggle);
          return (
            <button key={x.id} type="button" className={`cod-tl-latebox ${x.n ? "bad" : ""} ${open === x.id ? "on" : ""}`} disabled={!can}
              onClick={can ? () => onToggle(x.id) : undefined} data-tip={x.tip} aria-expanded={can ? open === x.id : undefined}>
              <b className="cod-num">{n0(x.n)}</b><span>{x.label}</span>
            </button>
          );
        })}
      </div>
      <div className="cod-tl-main">
        <div className="cod-tl-legend">
          <span><i className="cod-tl-mk c" />Contract ending</span>
          <span><i className="cod-tl-mk p" />PO expiring</span>
          <span className="cod-muted">next {TL_DAYS} days</span>
        </div>
        <div className="cod-tl-track" aria-label={`${marks.length ? `${pts.length} expiring in the next ${TL_DAYS} days` : `Nothing expiring in the next ${TL_DAYS} days`}`}>
          <div className="cod-tl-lane c" />
          <div className="cod-tl-lane p" />
          {[0, 7, 15, 30].map((t) => <span key={t} className="cod-tl-tick" style={{ left: `${(t / TL_DAYS) * 100}%` }} />)}
          {marks.map((m) => (
            <span key={`${m.kind}-${m.in}`} className={`cod-tl-mk ${m.kind} on-track`} style={{ left: `${(m.in / TL_DAYS) * 100}%` }}
              data-tip={`${m.in === 0 ? "Today" : `In ${m.in} days`} (${dmy(m.d)}): ${m.items.map((x) => `${x.name} ${x.code}`).join(", ")}`}>
              {m.items.length > 1 && <em>{m.items.length}</em>}
            </span>
          ))}
          {!marks.length && <span className="cod-tl-empty">Nothing expiring in the next {TL_DAYS} days</span>}
        </div>
        <div className="cod-tl-axis">
          {[["Today", 0], ["7 d", 7], ["15 d", 15], ["30 d", 30]].map(([l, t]) => <span key={l} style={{ left: `${(t / TL_DAYS) * 100}%` }}>{l}</span>)}
        </div>
        <div className="cod-tl-chips">
          {chips.map((x) => {
            const can = !!(x.n && x.rows?.length && onToggle);
            return (
              <button key={x.id} type="button" className={`cod-tl-chip ${x.n ? `tone-${x.tone}` : ""} ${open === x.id ? "on" : ""}`} disabled={!can}
                onClick={can ? () => onToggle(x.id) : undefined} data-tip={x.tip} aria-expanded={can ? open === x.id : undefined}>
                <i className="cod-dot" style={{ background: C[x.n ? x.tone : "g"], width: 7, height: 7 }} />{x.label}<b className="cod-num">{n0(x.n)}</b>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// Tax and books: TDS headline with its top customers, then month-end and alerts.
function TaxBooks({ a, prevMonth, open, onToggle, rows }) {
  const top = (a.tdsByCustomer || []).slice(0, 5);
  const canTds = !!(a.tdsPending.n && rows.tds?.length && onToggle);
  const canLate = !!(a.lateAlerts && rows.late?.length && onToggle);
  return (
    <div className="cod-tax">
      <div className="cod-tax-tds">
        <button type="button" className={`cod-tax-head ${open === "tds" ? "on" : ""}`} disabled={!canTds} onClick={canTds ? () => onToggle("tds") : undefined}
          data-tip="TDS expected from customers, not yet recorded as deducted" aria-expanded={canTds ? open === "tds" : undefined}>
          <span className="cod-tax-cap">TDS pending</span>
          <b className="cod-num">{money(a.tdsPending.v)}</b>
          <span className="cod-muted">{n0(a.tdsPending.n)} invoices{canTds ? (open === "tds" ? " ▴" : " · all customers ▾") : ""}</span>
        </button>
        {top.length ? <HBars data={top.map((t) => ({ label: t.name, v: t.v }))} color={C.a} labelWidth={150} fmt={money} />
          : <Empty text="No TDS pending." />}
      </div>
      <div className="cod-tax-side">
        <div className={`cod-tax-stat tone-${a.monthEnd.lastSaved ? "g" : "r"}`} data-tip={a.monthEnd.lastMonth ? `Last saved month-end: ${monthName(a.monthEnd.lastMonth)}` : "No month-end saved yet"}>
          <span className="cod-tax-cap">Month-end · {monthName(prevMonth)}</span>
          <b><i aria-hidden="true">{a.monthEnd.lastSaved ? "✓" : "✕"}</i> {a.monthEnd.lastSaved ? "Saved" : "Not saved"}</b>
        </div>
        <button type="button" className={`cod-tax-stat ${a.lateAlerts ? "tone-a" : "tone-g"} ${open === "late" ? "on" : ""}`} disabled={!canLate}
          onClick={canLate ? () => onToggle("late") : undefined} data-tip="Customers already warned about late bills (30 days)" aria-expanded={canLate ? open === "late" : undefined}>
          <span className="cod-tax-cap">Late-billing alerts · 30 days</span>
          <b><span className="cod-num">{n0(a.lateAlerts)}</span>{canLate && <span className="cod-check-caret" aria-hidden="true">{open === "late" ? "▴" : "▾"}</span>}</b>
        </button>
      </div>
    </div>
  );
}

function AccountsMain({ a }) {
  const [open, setOpen] = useState(null);
  const toggle = a.lists ? (id) => setOpen((cur) => (cur === id ? null : id)) : null;
  const L = a.lists || {};
  const dueTone = !a.contractsDue.n ? "g" : daysSince(a.contractsDue.oldest) > 15 ? "r" : "a";
  const prevMonth = lastMonthYm();
  const nz = (n, bad = "a") => (n ? bad : "g");
  const rows = {
    contractsDue: L.contractsDue?.map((x) => ({ name: x.name, role: `${x.code}${x.type ? ` · ${x.type}` : ""}`, info: `waiting since ${dmy(x.d)}`, tone: daysSince(x.d) > 15 ? "bad" : "warn" })),
    drafts: L.drafts?.map((x) => ({ name: x.name, info: `${money(x.v)} · drafted ${dmy(x.d)}`, tone: "warn" })),
    sos: L.sos?.map((x) => ({ name: x.name, info: `${monthName(x.m)} sheet not submitted`, tone: "warn" })),
    missing: L.missing?.map((x) => ({ name: x.name, role: x.code, info: money(x.v), tone: "bad" })),
    ending: L.ending?.map((x) => ({ name: x.name, role: x.code, info: `ends ${dmy(x.d)}`, tone: "warn" })),
    expired: L.expired?.map((x) => ({ name: x.name, role: x.code, info: `ended ${dmy(x.d)}`, tone: "bad" })),
    paused: L.paused?.map((x) => ({ name: x.name, role: x.code, info: x.reason || "paused", tone: "warn" })),
    poMissing: L.poMissing?.map((x) => ({ name: x.name, role: x.code, info: "no valid PO", tone: "bad" })),
    posExpiring: L.posExpiring?.map((x) => ({ name: x.name, role: `PO ${x.code}`, info: `expires ${dmy(x.d)}`, tone: "warn" })),
    posExpired: L.posExpired?.map((x) => ({ name: x.name, role: `PO ${x.code}`, info: `expired ${dmy(x.d)}`, tone: "bad" })),
    tds: L.tds?.map((x) => ({ name: x.name, info: `${n0(x.n)} invoice${x.n === 1 ? "" : "s"} · ${money(x.v)}`, tone: "warn" })),
    late: L.late?.map((x) => ({ name: x.name, info: `${monthName(x.m)} alert sent`, tone: "warn" })),
  };
  return <>
    {(a.backlog || a.issuedMonthly) && (
      <div className="cod-acc-charts">
        <div>
          <div className="cod-sub" style={{ marginTop: 0 }}>Billing backlog · waiting since</div>
          <SingleBars data={(a.backlog || []).map((x) => ({ label: ymLabel(x.m), title: `${monthName(x.m)}: contracts not billed`, v: x.n }))} color={C.r} height={90} emptyText="Nothing waiting to be billed." />
        </div>
        <div>
          <div className="cod-sub" style={{ marginTop: 0 }}>Issued from Billing · 6 months</div>
          <SingleBars data={(a.issuedMonthly || []).map((x) => ({ label: x.label, title: `${x.label}: ${n0(x.n)} invoices`, v: x.v }))} color={C.b} height={90} fmt={money} emptyText="No invoices issued in 6 months." />
        </div>
      </div>
    )}

    <div className="cod-sub">Billing · where the work is waiting</div>
    <BillingFlow open={open} onToggle={toggle} steps={[
      { id: "contractsDue", label: "Contracts due", n: a.contractsDue.n, sub: a.contractsDue.n ? `since ${dmy(a.contractsDue.oldest)}` : "", tone: dueTone, rows: rows.contractsDue,
        tip: "Active contracts whose billing period has started but no invoice is issued" },
      { id: "sos", label: "Service sheets", n: a.sosPending, sub: "not submitted", tone: nz(a.sosPending), rows: a.sosPending ? rows.sos : null,
        tip: "Counted services cannot be billed until the month's sheet is submitted" },
      { id: "drafts", label: "Drafts", n: a.drafts.n, sub: a.drafts.n ? money(a.drafts.v) : "not issued", tone: nz(a.drafts.n), rows: a.drafts.n ? rows.drafts : null,
        tip: "Prepared in Billing but not issued" },
      { id: "issued", label: "Issued", n: a.issued.n, sub: `${money(a.issued.v)} this period`, tone: "t", rows: null,
        tip: "Issued from Billing in the selected period" },
      { id: "missing", label: "Missing in Accounts", n: a.missingInAccounts.n, sub: a.missingInAccounts.n ? money(a.missingInAccounts.v) : "all in Accounts", tone: nz(a.missingInAccounts.n, "r"),
        rows: a.missingInAccounts.n ? rows.missing : null, tip: "Issued in Billing but not in the collection list" },
    ]} />
    {["contractsDue", "sos", "drafts", "missing"].includes(open) && <NameList key={open} title={LIST_TITLES[open]} rows={rows[open]} onClose={() => toggle(open)} />}

    <div className="cod-sub">Contracts and POs · what expires when</div>
    <ContractsTimeline open={open} onToggle={toggle} ending={L.ending} posExpiring={L.posExpiring}
      late={[
        { id: "expired", label: "contracts past end date", n: a.contractsExpired, rows: rows.expired, tip: "Still active after the end date: billing against an expired contract" },
        { id: "posExpired", label: "expired POs still active", n: a.posExpired, rows: rows.posExpired, tip: "Close or renew these POs" },
      ]}
      chips={[
        { id: "ending", label: "Ending in 30 days", n: a.contractsEnding, tone: "a", rows: rows.ending, tip: "Renew before they end" },
        { id: "posExpiring", label: "POs expiring in 15 days", n: a.posExpiring, tone: "a", rows: rows.posExpiring, tip: "Get a new PO before billing stops" },
        { id: "paused", label: "Paused", n: a.contractsPaused, tone: "a", rows: rows.paused, tip: "Revenue on hold" },
        { id: "poMissing", label: "PO needed, none valid", n: a.poMissing, tone: "r", rows: rows.poMissing, tip: "The customer may reject the invoice" },
      ]} />
    {["expired", "posExpired", "ending", "posExpiring", "paused", "poMissing"].includes(open) && <NameList key={open} title={LIST_TITLES[open]} rows={rows[open]} onClose={() => toggle(open)} />}

    <div className="cod-sub">Tax and books</div>
    <TaxBooks a={a} prevMonth={prevMonth} open={open} onToggle={toggle} rows={rows} />
    {["tds", "late"].includes(open) && <NameList key={open} title={LIST_TITLES[open]} rows={rows[open]} onClose={() => toggle(open)} />}
  </>;
}

const LIST_TITLES = {
  contractsDue: "Contracts due, not billed", sos: "Service sheets not submitted", drafts: "Draft invoices not issued", missing: "Issued, missing in Accounts",
  expired: "Contracts past end date, still active", posExpired: "Expired POs still active", ending: "Contracts ending in 30 days",
  posExpiring: "POs expiring in 15 days", paused: "Paused contracts", poMissing: "PO needed, no valid PO", tds: "TDS pending by customer", late: "Late-billing alerts (30 days)",
};

function accountsBody(a) {
  const members = a.byMember || [];
  return {
    note: `Head: ${a.team.head || "not set"}`,
    main: <AccountsMain a={a} />,
    details: <>
      <div className="cod-sub" style={{ marginTop: 0 }}>Invoices issued by team member · this period</div>
      {members.length
        ? <HBars data={members.map((m) => ({ label: m.other ? `${m.name} (other)` : m.name, v: m.v }))} color={C.b} labelWidth={150} fmt={money} />
        : <Empty text="No team members set in the org chart." />}
    </>,
  };
}

function operationsBody(o) {
  const max = Math.max(1, ...o.daily.map((d) => d.scheduled));
  const doneTotal = o.daily.reduce((s, d) => s + d.completed, 0);
  const schedTotal = o.daily.reduce((s, d) => s + d.scheduled, 0);
  return {
    main: <>
      <div className="cod-legend"><span><i style={{ background: C.t }} />Done</span><span><i style={{ background: C.r }} />Not done</span><span className="cod-muted">· {doneTotal} of {schedTotal} done in 14 days</span></div>
      <div className="cod-grow">
        <div className="cod-vbars" style={{ minHeight: 150 }}>
          {o.daily.map((d, i) => {
            const notDone = Math.max(0, d.scheduled - d.completed);
            const donePct = d.completed + notDone ? (d.completed / (d.completed + notDone)) * 100 : 0;
            const faces = d.scheduled ? { "--face-top": notDone > 0 ? C.r : C.t, "--face-side": `linear-gradient(to top, ${C.t} 0 ${donePct}%, ${C.r} ${donePct}% 100%)` } : {};
            return (
              <div key={d.d} data-tip={`${d.d.split("-").reverse().join("/")}: ${d.completed} done, ${notDone} not done`}>
                {d.scheduled > 0 && <span className="cod-vbar-val">{d.scheduled}</span>}
                <div className={`cod-vbar-stack cod-gy ${d.scheduled ? "cod-3dbar stack" : ""}`} style={{ height: d.scheduled ? `${Math.max(6, (d.scheduled / max) * 82)}%` : 3, background: d.scheduled ? "transparent" : "var(--track)", ...faces, ...delay(0.5 + i * 0.04) }}>
                  {d.completed > 0 && <div style={{ flex: d.completed, background: C.t }} />}
                  {notDone > 0 && <div style={{ flex: notDone, background: C.r, opacity: 0.85 }} />}
                </div>
              </div>
            );
          })}
        </div>
        <div className="cod-vlabels">{o.daily.map((d, i) => <span key={d.d}>{i === o.daily.length - 1 ? "Today" : dayLabel(d.d)}</span>)}</div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 18, marginTop: 18 }}>
        <Ring pct={o.onTimePct} color={C[band(o.onTimePct, 95, 85)]} label="On-time completion">
          <span className="cod-num" style={{ fontSize: 22 }}>{pctText(o.onTimePct)}</span>
          <span className="cod-muted" style={{ fontSize: 10.5 }}>on time</span>
        </Ring>
        <div className="cod-muted" style={{ fontSize: 12.5, lineHeight: 1.5 }}>
          {o.onTimePct == null ? "No services completed in this period yet." : `${pctText(o.onTimePct)} of the services completed in this period were done on the scheduled day.`}
        </div>
      </div>
    </>,
  };
}

function salesBody(s) {
  const top = Math.max(1, s.funnel[0].v);
  const colors = [C.b, C.s, C.t, C.g];
  const hasMonthly = s.monthly?.some((m) => m.created || m.won);
  return {
    main: <>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {s.funnel.map((f, i) => (
          <div key={f.name} style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span className="cod-ink2" style={{ width: 104, fontSize: 12.5 }}>{f.name}</span>
            <div style={{ flex: 1, display: "flex", justifyContent: "center" }}>
              <div className="cod-funnel-bar cod-gc" style={{ width: `${Math.max(8, (f.v / top) * 100)}%`, background: colors[i], ...delay(0.5 + i * 0.12) }}><Count value={f.v} /></div>
            </div>
            <span className="cod-muted" style={{ width: 40, textAlign: "right", fontSize: 12 }}>{i && s.funnel[i - 1].v ? `${Math.round((f.v / s.funnel[i - 1].v) * 100)}%` : ""}</span>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, margin: "14px 0 4px" }}>
        <span className="cod-tone red">Hot<b>{s.temperature.hot}</b></span>
        <span className="cod-tone amber">Warm<b>{s.temperature.warm}</b></span>
        <span className="cod-tone blue">Cold<b>{s.temperature.cold}</b></span>
      </div>
      {s.monthly && (<>
        <div className="cod-sub">Leads · 6 months</div>
        <div className="cod-legend"><span><i style={{ background: C.b }} />Created</span><span><i style={{ background: C.g }} />Won</span></div>
        <PairBars data={s.monthly} a="created" b="won" colorA={C.b} colorB={C.g} height={110} start={0.6} grow emptyText="No leads in the last 6 months." />
      </>)}
      {!hasMonthly && <div className="cod-spacer" />}
      <div className="cod-mini" style={{ marginTop: 16 }}>
        <div className="cod-box">Sales visits today<b>{s.visitsToday.done} of {s.visitsToday.planned}</b></div>
        <div className="cod-box">Orders won<b style={{ color: C.g }}>{s.ordersWonCount} · {money(s.ordersWon)}</b></div>
      </div>
    </>,
    details: <>
      {s.sources && (<>
        <div className="cod-sub" style={{ marginTop: 0 }}>Lead sources · this period</div>
        {s.sources.length ? <HBars data={s.sources.map((x) => ({ label: x.name, v: x.n }))} color={C.s} labelWidth={150} /> : <Empty text="No leads created this period." />}
      </>)}
      <div className="cod-sub" style={s.sources ? undefined : { marginTop: 0 }}>Salespeople</div>
      <div className="cod-table-5 cod-muted" style={{ fontSize: 11.5, textTransform: "uppercase", letterSpacing: ".05em", padding: "0 6px 6px" }}><span>Name</span><span>Leads</span><span>Quotes</span><span>Won</span><span>Conv.</span></div>
      {s.people.length ? s.people.map((p) => (
        <div key={p.name} className="cod-row cod-table-5"><span className="cod-ellip">{p.name}</span><span>{p.leads}</span><span>{p.quotes}</span><span>{p.won}</span><b style={{ color: p.conv >= 18 ? C.g : p.conv >= 10 ? C.a : C.r }}>{p.conv}%</b></div>
      )) : <Empty text="No leads assigned this period." />}
    </>,
  };
}

function customerBody(c) {
  const maxAge = Math.max(1, ...c.ages.map((a) => a.v));
  const ageColor = [C.g, C.a, C.r];
  return {
    main: <>
      <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
        <Ring pct={c.satisfactionPct} size={110} color={C[band(c.satisfactionPct, 80, 60)]} label="Customer satisfaction">
          <span className="cod-num" style={{ fontSize: 24 }}>{pctText(c.satisfactionPct)}</span>
          <span className="cod-muted" style={{ fontSize: 10.5 }}>satisfied</span>
        </Ring>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 9 }}>
          {c.ages.map((a, i) => (
            <div key={a.name} className="cod-barline"><span style={{ width: 70 }}>{a.name}</span>
              <div className="cod-track" style={{ height: 10 }}><div className="cod-gx" style={{ width: `${(a.v / maxAge) * 100}%`, background: ageColor[i], ...delay(0.6 + i * 0.1) }} /></div>
              <b style={{ width: 22, textAlign: "right" }}>{a.v}</b></div>
          ))}
          <span className="cod-muted" style={{ fontSize: 11.5 }}><b style={{ color: "var(--ink)" }}>{c.openComplaints}</b> open complaints</span>
        </div>
      </div>
      <div className="cod-spacer" />
      <div className="cod-mini" style={{ marginTop: 16 }}>
        <div className="cod-box">Client requests waiting<b style={{ color: c.requestsWaiting ? C.a : C.g }}>{c.requestsWaiting}</b></div>
        <div className="cod-box" data-tip="At risk: 2 or more of open feedback issue, overdue service, invoice unpaid 90+ days">Customers at risk<b style={{ color: c.atRisk ? C.r : C.g }}>{c.atRisk}</b></div>
      </div>
    </>,
    details: <>
      <div className="cod-sub" style={{ marginTop: 0 }}>Latest feedback issues</div>
      {c.negative.length ? c.negative.map((n, i) => (
        <div key={i} className="cod-row" data-tip={n.issue}>
          <span className="cod-ellip">{n.company}{n.issue && <span className="cod-muted"> · {n.issue}</span>}</span>
          <span className={`cod-pill ${n.status === "CLOSED" ? "good" : "bad"}`}>{n.status === "CLOSED" ? "Closed" : "Pending"}</span>
        </div>
      )) : <Empty text="No feedback issues raised." />}
    </>,
  };
}

// A count box that opens the list of names behind it. Boxes without names
// (no list from the backend yet) stay plain.
function NameBox({ id, open, onToggle, label, tip, children }) {
  if (!onToggle) return <div className="cod-box" data-tip={tip}>{label}{children}</div>;
  const on = open === id;
  return (
    <button type="button" className={`cod-box cod-boxbtn ${on ? "on" : ""}`} aria-expanded={on} data-tip={tip}
      onClick={() => onToggle(id)}>{label}{children}</button>
  );
}

// The names behind one box: name, role, and when they were last seen.
const NAMES_SHOWN = 20;
function NameList({ title, rows, onClose }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, NAMES_SHOWN);
  return (
    <div className="cod-names cod-rise">
      <div className="cod-names-head">
        <b>{title} · {n0(rows.length)}</b>
        <button type="button" className="cod-names-x" onClick={onClose} aria-label="Close list">✕</button>
      </div>
      {rows.length ? shown.map((r, i) => (
        <div key={`${r.name}-${i}`} className="cod-names-row">
          <span className="cod-ellip"><b style={{ fontWeight: 500 }}>{r.name}</b>{r.role ? <span className="cod-muted"> · {titleCase(r.role)}</span> : null}</span>
          <span className={`cod-names-info ${r.tone || ""}`}>{r.info}</span>
        </div>
      )) : <div className="cod-muted" style={{ padding: "6px 2px" }}>No one.</div>}
      {rows.length > NAMES_SHOWN && (
        <button type="button" className="cod-names-more" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `+${n0(rows.length - NAMES_SHOWN)} more`}
        </button>
      )}
    </div>
  );
}

const seenInfo = (s) => (s.lastSeen ? `last seen ${s.lastSeen}` : "not logged in today");
const STAFF_LISTS = {
  active: { title: "Active today", pick: (s) => s.lastSeen, info: seenInfo },
  absent: { title: "Not logged in today", pick: (s) => !s.lastSeen && !s.shiftSince, info: () => "not logged in today", tone: "bad" },
  shift: { title: "Technicians on shift", pick: (s) => s.shiftSince, info: (s) => `on shift since ${s.shiftSince}` },
  idle: { title: "Not seen in 1 hour", pick: (s) => s.lastSeen && s.idle, info: seenInfo, tone: "warn" },
  working: { title: "Technicians working", pick: (s) => s.tech && (s.lastSeen || s.shiftSince), info: (s) => (s.shiftSince ? `on shift since ${s.shiftSince}` : seenInfo(s)) },
};
function staffNames(key, staffList) {
  const def = STAFF_LISTS[key];
  return staffList.filter(def.pick).map((s) => ({ name: s.name, role: s.role, info: def.info(s), tone: def.tone }));
}

// Technicians today: who is working, visits not done, overdue, and who to chase.
function techSection(t, open, onToggle, listEl) {
  const notDone = t.visitsToday.total - t.visitsToday.done;
  return <>
    <div className="cod-sub">Technicians · {n0(t.total)}</div>
    <div className="cod-mini four">
      <NameBox id="working" open={open} onToggle={onToggle} label="Working" tip="Logged in today or a shift is running. Click for names">
        <b style={{ color: t.working ? C.g : C.a }}><Count value={t.working} /></b>
      </NameBox>
      <NameBox id="notWorking" open={open} onToggle={t.notWorkingList ? onToggle : null} label="Not working" tip="Has visits today, not logged in, no shift running. Click for names">
        <b style={{ color: t.notWorking ? C.r : C.g }}><Count value={t.notWorking} /></b>
      </NameBox>
      <div className="cod-box">Visits not done<b style={{ color: notDone ? C.a : C.g }}>{n0(notDone)}<span className="cod-muted" style={{ fontSize: 12, fontWeight: 500 }}> of {n0(t.visitsToday.total)}</span></b></div>
      <div className="cod-box">Overdue visits<b style={{ color: t.overdueVisits ? C.r : C.g }}>{n0(t.overdueVisits)}<span className="cod-muted" style={{ fontSize: 12, fontWeight: 500 }}> · {t.overdueTechs} tech{t.overdueTechs === 1 ? "" : "s"}</span></b></div>
    </div>
    {listEl}
  </>;
}

// People panel body. A component (not a plain function) because clicking a
// box opens a list of names, which needs state.
function PeopleMain({ p }) {
  const [open, setOpen] = useState(null);
  const toggle = p.staffList ? (id) => setOpen((cur) => (cur === id ? null : id)) : null;
  const close = () => setOpen(null);
  const t = p.technicians;
  let list = null;
  if (open === "notWorking" && t?.notWorkingList) {
    list = <NameList key={open} title="Not working" onClose={close}
      rows={t.notWorkingList.map((x) => ({ name: x.name, role: "Technician", info: `${x.todayTotal} visit${x.todayTotal === 1 ? "" : "s"} today, not logged in`, tone: "bad" }))} />;
  } else if (open && STAFF_LISTS[open] && p.staffList) {
    list = <NameList key={open} title={STAFF_LISTS[open].title} onClose={close} rows={staffNames(open, p.staffList)} />;
  }
  const techKeys = ["working", "notWorking"];
  const absent = Math.max(0, p.staff - p.activeToday);
  return <>
    <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
      <Ring pct={p.activePct} color={C[band(p.activePct, 95, 85)]} label="Staff active today">
        <span className="cod-num" style={{ fontSize: 22 }}>{pctText(p.activePct)}</span>
      </Ring>
      <div className="cod-mini" style={{ flex: 1 }}>
        <NameBox id="active" open={open} onToggle={toggle} label="Active today" tip="Staff who logged in today. Click for names">
          <b style={{ color: C.g }}><Count value={p.activeToday} /><span className="cod-muted" style={{ fontSize: 12, fontWeight: 500 }}> of {n0(p.staff)}</span></b>
        </NameBox>
        <NameBox id="absent" open={open} onToggle={toggle} label="Not logged in today" tip="Staff with no login and no shift today. Click for names">
          <b style={{ color: absent ? C.r : C.g }}><Count value={absent} /></b>
        </NameBox>
        <NameBox id="shift" open={open} onToggle={toggle} label="Technicians on shift" tip="Click for names">
          <b style={{ color: C.t }}><Count value={p.onShift} /></b>
        </NameBox>
        <NameBox id="idle" open={open} onToggle={toggle} label="Not seen in 1 hour" tip="Logged in today, nothing in the last hour. Click for names">
          <b style={{ color: p.idle ? C.a : C.g }}><Count value={p.idle} /></b>
        </NameBox>
      </div>
    </div>
    {!techKeys.includes(open) && list}
    {t && techSection(t, open, toggle, techKeys.includes(open) ? list : null)}
    {p.activeDaily ? <>
        <div className="cod-sub">Staff logins · 14 days</div>
        <SingleBars data={p.activeDaily.map((d, i) => ({ label: i === p.activeDaily.length - 1 ? "Today" : dayLabel(d.d), title: d.d.split("-").reverse().join("/"), v: d.n }))} color={C.g} height={100} grow emptyText="No staff logins recorded in the last 14 days." />
      </> : null}
  </>;
}
function peopleBody(p) {
  return { main: <PeopleMain p={p} /> };
}

// Brigade: work for Brigade sites — POs, invoicing and bookings.
function brigadeBody(b) {
  const max = Math.max(1, b.booked, b.invoiced);
  return {
    main: <>
      <div className="cod-mini">
        <div className="cod-tone red" style={{ padding: 12 }}>Jobs without a PO<b style={{ fontSize: 24 }}><Count value={b.noPo.n} /></b><span>{money(b.noPo.v)} of work</span></div>
        <div className="cod-tone amber" style={{ padding: 12 }}>POs not invoiced<b style={{ fontSize: 24 }}><Count value={b.notInvoiced.n} /></b><span>{money(b.notInvoiced.v)} to bill</span></div>
      </div>
      <div className="cod-sub">Work booked vs invoiced (this period)</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="cod-barline"><span style={{ width: 70 }}>Booked</span><div className="cod-track" style={{ height: 12 }}><div className="cod-gx" style={{ width: `${(b.booked / max) * 100}%`, background: C.b }} /></div><b style={{ width: 70, textAlign: "right" }}>{money(b.booked)}</b></div>
        <div className="cod-barline"><span style={{ width: 70 }}>Invoiced</span><div className="cod-track" style={{ height: 12 }}><div className="cod-gx" style={{ width: `${(b.invoiced / max) * 100}%`, background: C.t, ...delay(0.2) }} /></div><b style={{ width: 70, textAlign: "right" }}>{money(b.invoiced)}</b></div>
      </div>
      {b.bookingsMonthly && <><div className="cod-sub">Bookings · 6 months</div>
        <SingleBars data={b.bookingsMonthly.map((m) => ({ label: m.label, title: `${m.label} · ${money(m.v)}`, v: m.n }))} color={C.b} height={110} emptyText="No Brigade bookings in the last 6 months." /></>}
    </>,
  };
}

// ---------- donut ----------
// A ring of parts of one whole: 2px surface gaps between slices, the total in
// the centre, a legend beside it (label + value in text ink, the swatch carries
// the colour). Hover any slice for its tooltip; slices with `pick` are
// clickable and so are their legend rows (keyboard too).
const DONUT_R = 58;
const DONUT_W = 16;
function Donut({ title, parts, center, centerLabel, picked, onPick, empty = "Nothing yet." }) {
  const total = parts.reduce((s, p) => s + (p.n || 0), 0);
  const C2 = 2 * Math.PI * DONUT_R;
  const shown = parts.filter((p) => p.n > 0);
  const gap = shown.length > 1 ? 2.5 : 0;
  const arcs = shown.reduce((out, p) => {
    const start = out.length ? out[out.length - 1].start + out[out.length - 1].span : 0;
    const span = (p.n / total) * C2;
    return [...out, { ...p, start, span, len: Math.max(0.5, span - gap) }];
  }, []);
  const pct = (n) => (total ? Math.round((n / total) * 100) : 0);
  const tip = (p) => `${p.label}: ${n0(p.n)}${p.v != null ? ` · ${money(p.v)}` : ""} · ${pct(p.n)}%`;
  return (
    <div className="cod-donut">
      <div className="cod-donut-title">{title}</div>
      <div className="cod-donut-body">
        <div className="cod-donut-ring">
          <svg viewBox="0 0 150 150" role="img" aria-label={`${title}: ${shown.map(tip).join("; ") || empty}`}>
            <circle cx="75" cy="75" r={DONUT_R} fill="none" stroke="var(--track)" strokeWidth={DONUT_W} />
            {arcs.map((a, i) => (
              <circle key={a.key} cx="75" cy="75" r={DONUT_R} fill="none" stroke={a.color} strokeWidth={DONUT_W}
                strokeDasharray={`${a.len} ${C2 - a.len}`} strokeDashoffset={-a.start} transform="rotate(-90 75 75)"
                className={`cod-donut-arc ${a.pick ? "pick" : ""} ${picked && picked !== a.pick ? "dim" : ""}`}
                style={delay(0.3 + i * 0.08)} data-tip={tip(a)} onClick={a.pick ? () => onPick(a.pick) : undefined} />
            ))}
          </svg>
          <div className="cod-donut-mid">
            <b className="cod-num">{total ? center : "0"}</b>
            <span>{total ? centerLabel : empty}</span>
          </div>
        </div>
        <ul className="cod-donut-legend">
          {parts.map((p) => {
            const Tag = p.pick ? "button" : "div";
            return (
              <li key={p.key}>
                <Tag {...(p.pick ? { type: "button", onClick: () => onPick(p.pick), "aria-pressed": picked === p.pick } : {})}
                  className={`cod-donut-key ${p.pick ? "pick" : ""} ${picked === p.pick && p.pick ? "on" : ""} ${!p.n ? "zero" : ""}`} data-tip={tip(p)}>
                  <i style={{ background: p.color }} />
                  <span className="cod-ellip">{p.label}</span>
                  <b className="cod-num">{n0(p.n)}</b>
                  {p.v != null && <small>{money(p.v)}</small>}
                </Tag>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

// Accounts tab: billing at a glance — four donuts and the customer-wise table.
// Clicking a slice (or its legend row) filters the table to those customers.
const TYPE_LABEL = { AMC: "AMC", TERMITE: "Termite", ONE_TIME: "One-time", CHEMICAL: "Chemical" };
const BG_FILTERS = {
  AMC: { label: "AMC invoices", test: (o) => o.AMC > 0 },
  TERMITE: { label: "Termite invoices", test: (o) => o.TERMITE > 0 },
  ONE_TIME: { label: "One-time invoices", test: (o) => o.ONE_TIME > 0 },
  CHEMICAL: { label: "Chemical invoices", test: (o) => o.CHEMICAL > 0 },
  notSent: { label: "Issued, not submitted", test: (o) => o.notSent > 0 },
  drafts: { label: "Drafts not issued", test: (o) => o.drafts > 0 },
  billMissed: { label: "Bill date missed", test: (o) => o.billState === "missed" },
  billDue: { label: "Due, bill-by day not passed", test: (o) => o.billState === "due" },
  sosMissed: { label: "Missed SOS", test: (o) => o.sosMissed > 0 },
};
const ymText = (ym) => (ym ? `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}` : "");

function BillingGlance({ query, refreshKey }) {
  const [segment, setSegment] = useState("all");
  const state = useSection("billing-glance", segment === "all" ? query : `${query}&segment=${segment}`, refreshKey);
  const [filter, setFilter] = useState(null);
  const pick = (k) => setFilter((f) => (f === k ? null : k));

  const d = state?.data;
  let body;
  if (state?.error) body = <LoadError state={state} />;
  else if (!d) body = <div className="cod-skel" style={{ height: 300 }} />;
  else {
    const t = d.byType;
    const typeTotal = Object.values(t).reduce((s, x) => s + x.n, 0);
    const dl = d.delivery;
    const submitted = d.issued - dl.none;
    const rows = filter ? d.customers.filter(BG_FILTERS[filter].test) : d.customers;
    body = <>
      <div className="cod-donuts">
        <Donut title="Invoices generated · this period" center={n0(typeTotal)} centerLabel="invoices" picked={filter} onPick={pick} empty="No invoices"
          parts={["AMC", "TERMITE", "ONE_TIME", "CHEMICAL"].map((k, i) => ({ key: k, label: TYPE_LABEL[k], n: t[k].n, v: t[k].v, color: `var(--cat${i + 1})`, pick: k }))} />
        <Donut title="Submitted to customer · this period" center={`${d.issued ? Math.round((submitted / d.issued) * 100) : 0}%`} centerLabel={`${n0(submitted)} of ${n0(d.issued)} sent`} picked={filter} onPick={pick} empty="Nothing issued"
          parts={[
            { key: "both", label: "Email + hard copy", n: dl.both, color: C.g },
            { key: "email", label: "Email only", n: dl.email, color: "var(--cat1)" },
            { key: "print", label: "Hard copy only", n: dl.print, color: "var(--cat3)" },
            { key: "other", label: "WhatsApp / link", n: dl.other, color: C.n },
            { key: "none", label: "Not submitted", n: dl.none, color: C.r, pick: "notSent" },
          ]} />
        <Donut title="Invoices · issued vs draft" center={n0(d.drafts.n)} centerLabel="drafts not issued" picked={filter} onPick={pick} empty="No invoices"
          parts={[
            { key: "issued", label: "Issued this period", n: d.issued, color: C.g },
            { key: "draft", label: "Draft, not issued", n: d.drafts.n, v: d.drafts.v, color: C.a, pick: "drafts" },
          ]} />
        <Donut title="Bill date · customers on contract" center={n0(d.billDate.missed)} centerLabel="missed bill date" picked={filter} onPick={pick} empty="No active contracts"
          parts={[
            { key: "ok", label: "Billed up to date", n: d.billDate.ok, color: C.g },
            { key: "due", label: "Due, bill-by day ahead", n: d.billDate.due, color: C.a, pick: "billDue" },
            { key: "missed", label: "Bill date missed", n: d.billDate.missed, color: C.r, pick: "billMissed" },
          ]} />
        <Donut title="Service sheets (SOS) · past months" center={n0(d.sos.missed)} centerLabel="missed SOS" picked={filter} onPick={pick} empty="No service sheets"
          parts={[
            { key: "ok", label: "Submitted", n: d.sos.ok, color: C.g },
            { key: "missed", label: "Missed (still draft)", n: d.sos.missed, color: C.r, pick: "sosMissed" },
          ]} />
      </div>

      <div className="cod-sub-row" style={{ marginTop: 18 }}>
        <div className="cod-sub" style={{ margin: 0 }}>Customer-wise · {n0(rows.length)}{filter ? ` · ${BG_FILTERS[filter].label}` : ""}</div>
        {filter && <button type="button" className="cod-names-more" onClick={() => setFilter(null)}>✕ Clear filter</button>}
      </div>
      <BwTable empty={filter ? "No customers for this filter." : "No billing activity yet."}
        cols={[{ l: "Customer", w: "minmax(0, 2.2fr)" }, { l: "AMC", w: "54px" }, { l: "Termite", w: "64px" }, { l: "One-time", w: "70px" }, { l: "Chem", w: "54px" },
          { l: "Invoiced" }, { l: "Drafts", w: "64px" }, { l: "Not sent", w: "70px" }, { l: "Bill date" }, { l: "SOS missed" }]}
        rows={rows} render={(o) => <>
          <span className="cod-ellip" style={{ fontWeight: 500 }} title={o.name}>{o.name}</span>
          {["AMC", "TERMITE", "ONE_TIME", "CHEMICAL"].map((k) => <span key={k} className="cod-num" style={{ color: o[k] ? "var(--ink)" : "var(--muted)" }}>{n0(o[k])}</span>)}
          <span className="cod-num">{o.invoices ? `${n0(o.invoices)} · ${money(o.value)}` : "—"}</span>
          <span className="cod-num" style={{ color: o.drafts ? C.a : "var(--muted)" }} title={o.drafts ? money(o.draftValue) : undefined}>{n0(o.drafts)}</span>
          <span className="cod-num" style={{ color: o.notSent ? C.r : "var(--muted)" }}>{n0(o.notSent)}</span>
          <span style={{ color: o.billState === "missed" ? C.r : o.billState === "due" ? C.a : "var(--muted)", fontWeight: o.billState ? 600 : 400 }}>
            {o.billState === "missed" ? `✕ Missed · since ${dmy(o.billSince)}` : o.billState === "due" ? "! Due" : "—"}
          </span>
          <span style={{ color: o.sosMissed ? C.r : "var(--muted)", fontWeight: o.sosMissed ? 600 : 400 }}>{o.sosMissed ? `✕ ${n0(o.sosMissed)} · from ${ymText(o.sosSince)}` : "—"}</span>
        </>} />
    </>;
  }

  return (
    <section className="cod-panel cod-in-up" style={{ ...delay(0.1), "--acc": META.billingGlance.acc }}>
      <div className="cod-panel-head">
        <h2><Ico id="billingGlance" />{META.billingGlance.title}</h2>
        <SegSwitch value={segment} onChange={setSegment} />
      </div>
      {body}
    </section>
  );
}

// The All / Commercial / Residential switch on the Sales and Accounts blocks.
const SEGMENTS = [["all", "All"], ["commercial", "Commercial"], ["residential", "Residential"]];
function SegSwitch({ value, onChange }) {
  return (
    <div className="cod-seg cod-segswitch" role="group" aria-label="Customer type">
      {SEGMENTS.map(([k, l]) => (
        <button key={k} type="button" className={value === k ? "on" : ""} aria-pressed={value === k} onClick={() => onChange(k)}>{l}</button>
      ))}
    </div>
  );
}

// Loads one dashboard section on its own (tab blocks); skips the server cache
// only when Refresh was pressed. A failed load (e.g. the backend restarting)
// retries after 4 s, 15 s, then every 30 s (or on Try again), and the block reloads every 5 minutes like the
// rest of the page; data already shown stays while a reload runs or fails.
function useSection(name, query, refreshKey) {
  const [state, setState] = useState(null);
  const [tries, setTries] = useState(0);
  const seq = useRef(0);
  const lastFresh = useRef(refreshKey);
  useEffect(() => {
    let timer = null;
    let alive = true;
    const run = async (fresh, attempt) => {
      const my = ++seq.current;
      try {
        const res = await apiFetch(`/api/company-dashboard/${name}?${query}${fresh ? "&fresh=1" : ""}`);
        const data = await safeJson(res);
        if (!res?.ok || !data) throw new Error("failed");
        if (alive && my === seq.current) setState({ data });
      } catch {
        if (!alive || my !== seq.current) return;
        // Retry after 4 s and 15 s, then keep trying every 30 s while it is down.
        if (attempt >= 2) setState((s) => (s?.data ? s : { error: true }));
        timer = setTimeout(() => run(fresh, attempt + 1), attempt === 0 ? 4000 : attempt === 1 ? 15000 : 30000);
      }
    };
    const fresh = refreshKey !== lastFresh.current;
    lastFresh.current = refreshKey;
    run(fresh, 0);
    const every = setInterval(() => run(false, 0), REFRESH_MS);
    return () => { alive = false; clearTimeout(timer); clearInterval(every); };
  }, [name, query, refreshKey, tries]);
  return state && { ...state, retry: () => { setState(null); setTries((n) => n + 1); } };
}

// The "could not load" line of a tab block, with a Try again button.
function LoadError({ state, text = "This section could not load. It keeps trying every 30 seconds." }) {
  return (
    <div className="cod-error" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
      <span>{text}</span>
      {state?.retry && <button type="button" className="cod-names-more" onClick={state.retry}>↻ Try again</button>}
    </div>
  );
}

// Sales Growth tab: sales at a glance — KPI boxes, five donuts, the funnel and
// 6-month chart, and the list area at the bottom. Clicking a box or a donut
// slice switches the list area to the rows behind it (no pop-up):
//   "people"   salesperson-wise table (the default; "behind" filters it)
//   "revised"  existing customers revised
//   "kind:key" the leads behind a box / slice (section `sales-list`)
const TARGET_TONE = { reached: C.g, "on pace": C.a, behind: C.r };
// A number box; with onClick it is a button that shows when it is the active pick.
function KpiBox({ label, value, sub, color, on = false, onClick }) {
  const inner = <>{label}<b style={color ? { color } : undefined}>{value}</b>{sub && <span className="cod-box-sub">{sub}</span>}</>;
  return onClick
    ? <button type="button" className={`cod-box cod-boxbtn ${on ? "on" : ""}`} onClick={onClick} aria-pressed={on}>{inner}</button>
    : <div className="cod-box">{inner}</div>;
}

// The lead funnel New → Contacted → Quotation sent → Won, with step conversion.
function SalesFunnel({ s }) {
  const top = Math.max(1, s.funnel[0].v);
  const colors = [C.b, C.s, C.t, C.g];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {s.funnel.map((f, i) => (
        <div key={f.name} style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span className="cod-ink2" style={{ width: 104, fontSize: 12.5 }}>{f.name}</span>
          <div style={{ flex: 1, display: "flex", justifyContent: "center" }}>
            <div className="cod-funnel-bar cod-gc" style={{ width: `${Math.max(8, (f.v / top) * 100)}%`, background: colors[i], ...delay(0.5 + i * 0.12) }}><Count value={f.v} /></div>
          </div>
          <span className="cod-muted" style={{ width: 40, textAlign: "right", fontSize: 12 }}>{i && s.funnel[i - 1].v ? `${Math.round((f.v / s.funnel[i - 1].v) * 100)}%` : ""}</span>
        </div>
      ))}
    </div>
  );
}

// "gpc,rodent_control" → "GPC, Rodent control"
const prettyService = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean)
  .map((x) => (x.length <= 3 ? x.toUpperCase() : (x.charAt(0).toUpperCase() + x.slice(1)).replace(/_/g, " "))).join(", ");
const prettyStage = (s) => titleCase(String(s || "").replace(/_/g, " "));
const TEMP_TONE = { HOT: C.r, WARM: C.a, COLD: "var(--cat1)" };

// What each pick lists: its title and any columns beyond the common ones.
const LIST_META = {
  newLeads: { title: () => "New leads" },
  newCustomers: { title: () => "New customers", extra: [{ l: "Converted", w: "92px", r: (x) => dmy(x.converted) }, { l: "Won", r: (x) => (x.wonValue != null ? money(x.wonValue) : "—"), num: true }] },
  source: { title: (k, label) => `Leads from ${label || k}` },
  temp: { title: (k) => `Open leads · ${k === "NONE" ? "not rated" : titleCase(k)}` },
  quotes: {
    title: (k) => (k === "pending" ? "Open leads with no quotation yet" : k === "draft" ? "Quotation created, not sent" : "Quotation sent, waiting reply"),
    extra: [{ l: "Quotation", r: (x) => x.quoteNo || "—" }, { l: "Sent", w: "92px", r: (x) => (x.sent ? dmy(x.sent) : "—") }],
  },
  agreements: { title: (k) => (k === "signed" ? "Agreements signed" : "Agreements sent, not signed"), extra: [{ l: "Agreement", r: (x) => x.agreementNo || "—" }] },
  visits: {
    title: (k) => `Visits & meetings · ${k}`,
    extra: [{ l: "Visit", w: "128px", r: (x) => (x.visitAt ? `${dmy(x.visitAt.slice(0, 10))} ${x.visitAt.slice(11)}` : "—") }, { l: "Type", r: (x) => prettyStage(x.visitType) }],
  },
};

function SalesLeadList({ query, refreshKey, kind, pickKey, label, onClose }) {
  const state = useSection("sales-list", `${query}&kind=${encodeURIComponent(kind)}&key=${encodeURIComponent(pickKey)}`, refreshKey);
  const [q, setQ] = useState("");
  const meta = LIST_META[kind] || { title: () => "Leads" };
  const rows = state?.data?.rows || [];
  const needle = q.trim().toLowerCase();
  const shown = needle ? rows.filter((x) => [x.customer, x.service, x.plan, x.source, x.salesperson, x.no, x.phone].some((v) => String(v || "").toLowerCase().includes(needle))) : rows;
  const total = shown.reduce((s, x) => s + (x.amount || 0), 0);
  const extra = meta.extra || [];
  const cols = [
    { l: "Customer", w: "minmax(0, 1.8fr)" }, { l: "Service", w: "minmax(0, 1.5fr)" }, { l: "Plan", w: "minmax(0, .8fr)" },
    { l: "Source", w: "minmax(0, 1fr)" }, { l: "Salesperson", w: "minmax(0, 1fr)" }, { l: "Stage", w: "minmax(0, .9fr)" },
    ...extra.map((c) => ({ l: c.l, w: c.w || "minmax(0, .9fr)" })),
    { l: "Created", w: "92px" }, { l: "Amount", w: "minmax(0, .8fr)" },
  ];
  return (
    <div className="cod-sales-list">
      <div className="cod-sub-row">
        <div className="cod-sub" style={{ margin: 0 }}>
          {meta.title(pickKey, label)} · {state?.data ? n0(shown.length) : "…"}{state?.data && total > 0 ? ` · ${money(total)}` : ""}
          {rows.length >= 500 && <span className="cod-muted" style={{ fontWeight: 400 }}> · first 500</span>}
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <input className="cod-list-search" type="search" placeholder="Search customer, service, salesperson…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search this list" />
          <button type="button" className="cod-names-more" onClick={onClose}>✕ Back to salespeople</button>
        </div>
      </div>
      {state?.error ? <div className="cod-error">This list could not load. It will retry shortly.</div>
        : !state?.data ? <div className="cod-skel" style={{ height: 160 }} />
          : <BwTable empty={needle ? "Nothing matches the search." : "Nothing in this list."} cols={cols} rows={shown} render={(x) => <>
            <span className="cod-ellip" style={{ fontWeight: 500 }} title={[x.customer, x.no, x.phone].filter(Boolean).join(" · ")}>
              {x.customer}{x.type === "commercial" ? "" : <span className="cod-muted"> · Res.</span>}
            </span>
            <span className="cod-ellip" title={prettyService(x.service)}>{prettyService(x.service) || "—"}</span>
            <span className="cod-ellip">{prettyStage(x.plan) || "—"}</span>
            <span className="cod-ellip">{titleCase(x.source)}</span>
            <span className="cod-ellip" style={{ color: x.salesperson === "Not assigned" ? "var(--muted)" : undefined }}>{x.salesperson}</span>
            <span className="cod-ellip">
              {x.temp && TEMP_TONE[x.temp] && <i className="cod-dot" style={{ background: TEMP_TONE[x.temp], marginRight: 6 }} title={titleCase(x.temp)} />}
              {prettyStage(x.stage) || "—"}
            </span>
            {extra.map((c) => <span key={c.l} className={`cod-ellip ${c.num ? "cod-num" : ""}`}>{c.r(x)}</span>)}
            <span>{dmy(x.created)}</span>
            <span className="cod-num">{x.amount != null ? money(x.amount) : "—"}</span>
          </>} />}
    </div>
  );
}

function SalesGlance({ query, refreshKey }) {
  const [segment, setSegment] = useState("all");
  const q = segment === "all" ? query : `${query}&segment=${segment}`;
  const state = useSection("sales-glance", q, refreshKey);
  // sel: null (salesperson-wise), "behind", "revised", or "kind:key" (a lead list)
  const [sel, setSel] = useState(null);
  const [selLabel, setSelLabel] = useState("");
  const pick = (k, label = "") => { setSel((cur) => (cur === k ? null : k)); setSelLabel(label); };
  const d = state?.data;
  let body;
  if (state?.error) body = <LoadError state={state} />;
  else if (!d) body = <div className="cod-skel" style={{ height: 300 }} />;
  else {
    const t = d.temperature;
    const open = t.HOT + t.WARM + t.COLD + t.NONE;
    const isList = sel && sel.includes(":");
    const [kind, pickKey] = isList ? [sel.slice(0, sel.indexOf(":")), sel.slice(sel.indexOf(":") + 1)] : [null, null];
    const people = sel === "behind" ? d.salespeople.filter((p) => p.targetState === "behind") : d.salespeople;
    const srcPick = (s) => `source:${s.other ? "__more" : s.name}`;
    body = <>
      <div className="cod-mini cod-kpi5">
        <KpiBox label="New leads" value={n0(d.newLeads)} sub="this period · click to list" on={sel === "newLeads:"} onClick={() => pick("newLeads:")} />
        <KpiBox label="New customers" value={n0(d.newCustomers)} color={d.newCustomers ? C.g : undefined} sub={`${money(d.wonValue)} won`} on={sel === "newCustomers:"} onClick={() => pick("newCustomers:")} />
        <KpiBox label="Existing customers revised" value={n0(d.revised.length)} sub="new quotation for a customer" on={sel === "revised"} onClick={() => pick("revised")} />
        <KpiBox label="Visits / meetings missed" value={n0(d.visits.missed)} color={d.visits.missed ? C.r : C.g} sub="this period" on={sel === "visits:missed"} onClick={() => pick("visits:missed")} />
        <KpiBox label="Target not reached" value={n0(d.behind)} color={d.behind ? C.r : C.g} sub={`salespeople · ${ymText(d.month)}`} on={sel === "behind"} onClick={() => pick("behind")} />
      </div>
      <div className="cod-donuts" style={{ marginTop: 14 }}>
        <Donut title="Lead source · this period" center={n0(d.newLeads)} centerLabel="new leads" picked={sel} empty="No leads"
          onPick={(k) => pick(k, (d.sources.find((s) => srcPick(s) === k) || {}).name)}
          parts={d.sources.map((s, i) => ({ key: s.name, label: s.name, n: s.n, color: s.other ? C.n : `var(--src${i + 1})`, pick: srcPick(s) }))} />
        <Donut title="Open leads · not converted" center={n0(open)} centerLabel="open leads" picked={sel} onPick={pick} empty="No open leads"
          parts={[
            { key: "HOT", label: "Hot", n: t.HOT, color: C.r, pick: "temp:HOT" },
            { key: "WARM", label: "Warm", n: t.WARM, color: C.a, pick: "temp:WARM" },
            { key: "COLD", label: "Cold", n: t.COLD, color: "var(--cat1)", pick: "temp:COLD" },
            { key: "NONE", label: "Not rated", n: t.NONE, color: C.n, pick: "temp:NONE" },
          ]} />
        <Donut title="Quotations · open leads" center={n0(d.quotes.pending)} centerLabel="no quotation yet" picked={sel} onPick={pick} empty="No open leads"
          parts={[
            { key: "sent", label: "Sent, waiting reply", n: d.quotes.sent, color: C.g, pick: "quotes:sent" },
            { key: "draft", label: "Created, not sent", n: d.quotes.draft, color: C.a, pick: "quotes:draft" },
            { key: "pending", label: "Pending (none yet)", n: d.quotes.pending, color: C.r, pick: "quotes:pending" },
          ]} />
        <Donut title="Agreements · open leads" center={n0(d.agreements.waiting)} centerLabel="waiting signature" picked={sel} onPick={pick} empty="No agreements"
          parts={[
            { key: "signed", label: "Signed", n: d.agreements.signed, color: C.g, pick: "agreements:signed" },
            { key: "waiting", label: "Sent, not signed", n: d.agreements.waiting, color: C.a, pick: "agreements:waiting" },
          ]} />
        <Donut title="Visits & meetings · this period" center={n0(d.visits.missed)} centerLabel="missed" picked={sel} onPick={pick} empty="None scheduled"
          parts={[
            { key: "done", label: "Done", n: d.visits.done, color: C.g, pick: "visits:done" },
            { key: "upcoming", label: "Upcoming", n: d.visits.upcoming, color: "var(--cat1)", pick: "visits:upcoming" },
            { key: "missed", label: "Missed", n: d.visits.missed, color: C.r, pick: "visits:missed" },
          ]} />
      </div>

      {d.funnel && (
        <div className="cod-tab-grid" style={{ marginTop: 6 }}>
          <div>
            <div className="cod-sub">Lead funnel · this period</div>
            <SalesFunnel s={d} />
          </div>
          <div>
            <div className="cod-sub">Leads · 6 months</div>
            <div className="cod-legend"><span><i style={{ background: C.b }} />Created</span><span><i style={{ background: C.g }} />Won</span></div>
            <PairBars data={d.monthly} a="created" b="won" colorA={C.b} colorB={C.g} height={130} start={0.6} emptyText="No leads in the last 6 months." />
          </div>
        </div>
      )}

      <div className="cod-sub-row" style={{ marginTop: 18 }}>
        <div className="cod-mini-seg" role="group" aria-label="List">
          <button type="button" className={!sel || sel === "behind" ? "on" : ""} aria-pressed={!sel || sel === "behind"} onClick={() => setSel(null)}>Salesperson-wise · {n0(d.salespeople.length)}</button>
          <button type="button" className={sel === "revised" ? "on" : ""} aria-pressed={sel === "revised"} onClick={() => setSel("revised")}>Existing customers revised · {n0(d.revised.length)}</button>
          {isList && <button type="button" className="on" aria-pressed="true">{(LIST_META[kind] || { title: () => "Leads" }).title(pickKey, selLabel)}</button>}
        </div>
        {sel === "behind" && <span className="cod-muted" style={{ fontSize: 12.5 }}>Showing salespeople below target · <button type="button" className="cod-names-more" onClick={() => setSel(null)}>✕ Show all</button></span>}
      </div>

      {isList ? (
        <SalesLeadList key={sel} query={q} refreshKey={refreshKey} kind={kind} pickKey={pickKey} label={selLabel} onClose={() => setSel(null)} />
      ) : sel === "revised" ? (
        <BwTable empty="No existing customer got a revised quotation in this period."
          cols={[{ l: "Customer", w: "minmax(0, 2fr)" }, { l: "New quotation" }, { l: "Replaces" }, { l: "Amount" }, { l: "Revised by" }, { l: "Date", w: "90px" }]}
          rows={d.revised} render={(x) => <>
            <span className="cod-ellip" style={{ fontWeight: 500 }} title={x.customer}>{x.customer}</span>
            <span className="cod-ellip">{x.no}</span>
            <span className="cod-ellip cod-muted">{x.replaces || "—"}</span>
            <span className="cod-num">{money(x.v)}</span>
            <span className="cod-ellip">{x.by}</span>
            <span>{dmy(x.d)}</span>
          </>} />
      ) : (
        <BwTable empty={sel === "behind" ? "Every salesperson with a target is on track." : "No salesperson activity yet."}
          cols={[{ l: "Salesperson", w: "minmax(0, 1.6fr)" }, { l: "Leads", w: "52px" }, { l: "Conv.", w: "56px" }, { l: "Hot", w: "48px" }, { l: "Warm", w: "52px" }, { l: "Cold", w: "48px" },
            { l: "Quotes sent / pending" }, { l: "Agreements waiting", w: "minmax(0, .9fr)" }, { l: "Visits missed", w: "minmax(0, .8fr)" }, { l: "Won", w: "48px" },
            { l: `Target ${ymText(d.month)}` }, { l: "Achieved" }]}
          rows={people} render={(p) => <>
            <span className="cod-ellip" style={{ fontWeight: 500, color: p.uid === "none" ? "var(--muted)" : undefined }}>{p.name}</span>
            <span className="cod-num" style={{ color: p.leads ? "var(--ink)" : "var(--muted)" }}>{n0(p.leads)}</span>
            <span className="cod-num" style={{ color: p.conv == null ? "var(--muted)" : p.conv >= 18 ? C.g : p.conv >= 10 ? C.a : C.r, fontWeight: 600 }}>{p.conv == null ? "—" : `${p.conv}%`}</span>
            <span className="cod-num" style={{ color: p.hot ? C.r : "var(--muted)" }}>{n0(p.hot)}</span>
            <span className="cod-num" style={{ color: p.warm ? C.a : "var(--muted)" }}>{n0(p.warm)}</span>
            <span className="cod-num" style={{ color: p.cold ? "var(--ink)" : "var(--muted)" }}>{n0(p.cold)}</span>
            <span className="cod-num">{n0(p.quoteSent)} <span className="cod-muted">/</span> <span style={{ color: p.quotePending ? C.r : "var(--muted)" }}>{n0(p.quotePending)}</span></span>
            <span className="cod-num" style={{ color: p.agrWaiting ? C.a : "var(--muted)" }}>{n0(p.agrWaiting)}</span>
            <span className="cod-num" style={{ color: p.visitsMissed ? C.r : "var(--muted)" }}>{n0(p.visitsMissed)}</span>
            <span className="cod-num" style={{ color: p.won ? C.g : "var(--muted)" }}>{n0(p.won)}</span>
            <span className="cod-num">{p.target == null ? <span className="cod-muted">not set</span> : money(p.target)}</span>
            <span className="cod-num" style={{ color: TARGET_TONE[p.targetState] || "var(--ink)", fontWeight: p.targetState ? 600 : 400 }}>
              {money(p.achieved)}{p.pct != null && ` · ${p.pct}%`}{p.targetState === "behind" ? " ✕" : p.targetState === "reached" ? " ✓" : ""}
            </span>
          </>} />
      )}
    </>;
  }
  return (
    <section className="cod-panel cod-in-up" style={{ ...delay(0.1), "--acc": META.salesGlance.acc }}>
      <div className="cod-panel-head">
        <h2><Ico id="salesGlance" />{META.salesGlance.title}</h2>
        <SegSwitch value={segment} onChange={(s) => { setSegment(s); }} />
      </div>
      {body}
    </section>
  );
}

// Complaints & Feedback tab: one block for three kinds of tickets (switch at
// the top right). Boxes, donut slices and department rows filter the list at
// the bottom of the block (no pop-up). Rows come from `complaints-glance`:
// raised this period, solved this period, or still open from any date.
const CMP_SOURCES = [
  ["complaints", "Client app complaints"],
  ["feedback", "Feedback issues"],
  ["staff", "Staff tickets"],
];
const CMP_WORD = { complaints: "complaints", feedback: "feedback issues", staff: "tickets" };
const CMP_LATE_DAYS = 2;
const PRIORITY_ORDER = ["Urgent", "Very High", "High", "Medium", "Normal", "Low"];
const priRank = (p) => (PRIORITY_ORDER.includes(p) ? PRIORITY_ORDER.indexOf(p) : PRIORITY_ORDER.length);
const PRIORITY_TONE ={ Urgent: C.r, "Very High": C.r, High: "var(--cat2)", Medium: "var(--cat1)", Normal: "var(--cat1)", Low: C.n };
const daysText = (v) => (v == null ? "—" : `${v < 10 ? v.toFixed(1) : Math.round(v)} d`);
const cmpFilters = {
  raised: { label: "Raised this period", test: (x) => x.createdIn },
  solved: { label: "Solved this period", test: (x) => x.solvedIn },
  pending: { label: "Pending now", test: (x) => x.open },
  late: { label: `Pending over ${CMP_LATE_DAYS} days`, test: (x) => x.open && x.days > CMP_LATE_DAYS },
};
const cmpTest = (sel) => {
  if (!sel) return () => true;
  if (cmpFilters[sel]) return cmpFilters[sel].test;
  const [k, ...rest] = sel.split(":");
  const v = rest.join(":");
  if (k === "svc") return (x) => x.service === v;
  if (k === "svcmore") return (x) => !v.split("|").includes(x.service);
  if (k === "dept") return (x) => x.depts.some((d) => d.name === v);
  if (k === "pri") return (x) => x.priority === v;
  return () => true;
};
const cmpLabel = (sel) => (cmpFilters[sel] ? cmpFilters[sel].label
  : sel.startsWith("svcmore:") ? "Other services"
    : sel.startsWith("svc:") ? `Service · ${sel.slice(4)}`
      : sel.startsWith("dept:") ? `Department · ${sel.slice(5)}`
        : sel.startsWith("pri:") ? `Priority · ${sel.slice(4)}` : "");

// The three boxes at the top of the block open these lists (sel "x:<name>").
const CMP_EXTRA_TITLE = {
  requests: "Client app service requests · waiting, or raised / handled this period",
  risk: "Customers at risk · why and since when",
  calls: "Feedback calls · this period",
};
const REQ_STATUS = { NEW: "Waiting", ASSIGNED: "Booked (job created)", REJECTED: "Declined", CANCELLED: "Withdrawn by client" };
const REQ_TONE = { NEW: C.a, ASSIGNED: C.g, REJECTED: C.r, CANCELLED: C.n };
const RISK_TONE = { feedback: C.a, service: C.b, payment: C.r };
const CALL_RESULT = {
  GOOD: ["✓ Good", C.g], ISSUE: ["✕ Issue raised", C.r], NO_RESPONSE: ["No response", C.n],
  TO_CALL: ["Call not done", C.a], NOT_ANSWERED: ["Not answered", C.a], WRONG_NUMBER: ["Wrong number", C.r],
  FORM_SENT: ["Form sent, waiting", C.a], FORM_RECEIVED: ["Form received", C.b],
};
// "2026-11-28 16:08" → "28 Nov, 16:08" (year shown when not this year)
const dmyTime = (s) => (s ? `${dmy(s.slice(0, 10))}, ${s.slice(11, 16)}` : "—");

// Per department: tickets raised, solved, pending, average days to solve and
// the longest still open. A feedback ticket counts once for each department
// part, with that part's own days.
function cmpDepartments(rows) {
  const m = new Map();
  rows.forEach((x) => x.depts.forEach((d) => {
    if (!m.has(d.name)) m.set(d.name, { name: d.name, raised: 0, solved: 0, pending: 0, daySum: 0, longest: 0 });
    const o = m.get(d.name);
    if (x.createdIn) o.raised += 1;
    if (d.open) { o.pending += 1; o.longest = Math.max(o.longest, d.days); } else { o.solved += 1; o.daySum += d.days; }
  }));
  return [...m.values()].map((o) => ({ ...o, avg: o.solved ? o.daySum / o.solved : null }))
    .sort((a, b) => b.pending - a.pending || b.raised - a.raised || a.name.localeCompare(b.name));
}

function ComplaintsGlance({ query, refreshKey, cus }) {
  const state = useSection("complaints-glance", query, refreshKey);
  const [source, setSource] = useState("complaints");
  const [sel, setSel] = useState(null);
  const [q, setQ] = useState("");
  const pick = (k) => setSel((cur) => (cur === k ? null : k));
  const d = state?.data;
  let body;
  if (state?.error) body = <LoadError state={state} />;
  else if (!d) body = <div className="cod-skel" style={{ height: 300 }} />;
  else {
    const rows = d[source] || [];
    const word = CMP_WORD[source];
    const raised = rows.filter((x) => x.createdIn).length;
    const solvedRows = rows.filter((x) => x.solvedIn);
    const pending = rows.filter((x) => x.open).length;
    const late = rows.filter(cmpFilters.late.test).length;
    const avg = solvedRows.length ? solvedRows.reduce((s, x) => s + x.days, 0) / solvedRows.length : null;

    // Service (or, for staff tickets, where it was raised from): top 6, rest grouped.
    const svcMap = new Map();
    rows.forEach((x) => svcMap.set(x.service, (svcMap.get(x.service) || 0) + 1));
    const svcAll = [...svcMap.entries()].sort((a, b) => b[1] - a[1]);
    const svcTop = svcAll.slice(0, svcAll.length > 6 ? 5 : 6);
    const svcRest = svcAll.slice(svcTop.length);
    const svcParts = [
      ...svcTop.map(([name, n], i) => ({ key: name, label: name, n, color: name === "Not known" ? C.n : `var(--src${i + 1})`, pick: `svc:${name}` })),
      ...(svcRest.length ? [{ key: "__more", label: `${svcRest.length} more services`, n: svcRest.reduce((s, x) => s + x[1], 0), color: C.n, pick: `svcmore:${svcTop.map((x) => x[0]).join("|")}` }] : []),
    ];
    const depts = cmpDepartments(rows);
    const priMap = new Map();
    rows.forEach((x) => priMap.set(x.priority, (priMap.get(x.priority) || 0) + 1));
    const priParts = [...priMap.entries()]
      .sort((a, b) => priRank(a[0]) - priRank(b[0]))
      .map(([name, n]) => ({ key: name, label: name, n, color: PRIORITY_TONE[name] || C.n, pick: `pri:${name}` }));

    const needle = q.trim().toLowerCase();
    const test = cmpTest(sel);
    const list = rows.filter(test).filter((x) => !needle || [x.no, x.title, x.customer, x.site, x.service, x.raisedBy, ...x.depts.map((t) => t.name)]
      .some((v) => String(v || "").toLowerCase().includes(needle)));
    const c = d.calls;
    const reqs = d.requests || [], risks = d.atRisk || [], callRows = d.callRows || [];
    const reqWaiting = reqs.filter((x) => x.open).length;
    const hit = (...vals) => !needle || vals.some((v) => String(v || "").toLowerCase().includes(needle));
    const extra = sel && sel.startsWith("x:") ? sel.slice(2) : null;
    const reqList = reqs.filter((x) => hit(x.customer, x.site, x.service, x.requestedBy, x.handledBy));
    const riskList = risks.filter((x) => hit(x.customer, ...x.reasons.map((t) => t.label)));
    const callList = callRows.filter((x) => hit(x.customer, x.site, x.collector, x.result));
    const extraCount = extra === "requests" ? reqList.length : extra === "risk" ? riskList.length : callList.length;

    body = <>
      <div className="cod-mini three" style={{ marginBottom: 12 }}>
        <KpiBox label="Customer satisfaction" value={pctText(cus?.satisfactionPct)} color={C[band(cus?.satisfactionPct, 80, 60)]}
          sub={`${n0(callRows.length)} feedback calls this period · click to list`} on={sel === "x:calls"} onClick={() => pick("x:calls")} />
        <KpiBox label="Client requests waiting" value={n0(reqWaiting)} color={reqWaiting ? C.a : C.g}
          sub="service requests from the client app · click to list" on={sel === "x:requests"} onClick={() => pick("x:requests")} />
        <KpiBox label="Customers at risk" value={n0(risks.length)} color={risks.length ? C.r : C.g}
          sub="2+ of: open feedback issue, overdue service, unpaid 90+ days" on={sel === "x:risk"} onClick={() => pick("x:risk")} />
      </div>
      <div className="cod-mini cod-kpi5">
        <KpiBox label={`${titleCase(word)} raised`} value={n0(raised)} sub="this period · click to list" on={sel === "raised"} onClick={() => pick("raised")} />
        <KpiBox label="Solved" value={n0(solvedRows.length)} color={solvedRows.length ? C.g : undefined} sub="this period" on={sel === "solved"} onClick={() => pick("solved")} />
        <KpiBox label="Pending now" value={n0(pending)} color={pending ? C.a : C.g} sub="still open, any date" on={sel === "pending"} onClick={() => pick("pending")} />
        <KpiBox label={`Pending over ${CMP_LATE_DAYS} days`} value={n0(late)} color={late ? C.r : C.g} sub="oldest first in the list" on={sel === "late"} onClick={() => pick("late")} />
        <KpiBox label="Avg. time to solve" value={avg == null ? "—" : daysText(avg)} sub={avg == null ? "nothing solved this period" : `${n0(solvedRows.length)} solved this period`} />
      </div>

      <div className="cod-donuts" style={{ marginTop: 14 }}>
        <Donut title={`Solved vs pending · ${word}`} center={n0(pending)} centerLabel="pending now" picked={sel} onPick={pick} empty={`No ${word}`}
          parts={[
            { key: "solved", label: "Solved this period", n: solvedRows.length, color: C.g, pick: "solved" },
            { key: "pending", label: `Pending, up to ${CMP_LATE_DAYS} days`, n: pending - late, color: C.a, pick: "pending" },
            { key: "late", label: `Pending over ${CMP_LATE_DAYS} days`, n: late, color: C.r, pick: "late" },
          ]} />
        <Donut title={source === "staff" ? "Raised from" : `${titleCase(word)} by service`} center={n0(rows.length)} centerLabel={word} picked={sel} onPick={pick} empty={`No ${word}`} parts={svcParts} />
        <Donut title={source === "staff" ? "Raised by department" : `${titleCase(word)} by department`} center={n0(depts.length)} centerLabel="departments" picked={sel} onPick={pick} empty={`No ${word}`}
          parts={depts.slice(0, 6).map((o, i) => ({ key: o.name, label: o.name, n: o.solved + o.pending, color: `var(--src${i + 1})`, pick: `dept:${o.name}` }))} />
        <Donut title="Priority" center={n0(rows.length)} centerLabel={word} picked={sel} onPick={pick} empty={`No ${word}`} parts={priParts} />
        {source === "feedback" && (
          <Donut title="Feedback calls · this period" center={n0(c.issue)} centerLabel="with an issue" empty="No feedback calls"
            parts={[
              { key: "good", label: "Good", n: c.good, color: C.g },
              { key: "issue", label: "Issue raised", n: c.issue, color: C.r },
              { key: "nr", label: "No response", n: c.noResponse, color: C.n },
              { key: "nd", label: "Call not done yet", n: c.notDone, color: C.a },
            ]} />
        )}
      </div>

      <div className="cod-sub" style={{ marginTop: 6 }}>Department-wise · time taken</div>
      <BwTable empty={`No ${word} yet.`}
        cols={[{ l: "Department", w: "minmax(0, 1.8fr)" }, { l: "Raised (period)" }, { l: "Solved" }, { l: "Pending now" }, { l: "Avg. days to solve" }, { l: "Longest open" }]}
        rows={depts} render={(o) => <>
          <button type="button" className={`cod-linkbtn cod-ellip ${sel === `dept:${o.name}` ? "on" : ""}`} onClick={() => pick(`dept:${o.name}`)} title="Show this department's tickets below">{o.name}</button>
          <span className="cod-num">{n0(o.raised)}</span>
          <span className="cod-num" style={{ color: o.solved ? C.g : "var(--muted)" }}>{n0(o.solved)}</span>
          <span className="cod-num" style={{ color: o.pending ? C.a : "var(--muted)" }}>{n0(o.pending)}</span>
          <span className="cod-num">{daysText(o.avg)}</span>
          <span className="cod-num" style={{ color: o.longest > CMP_LATE_DAYS ? C.r : "var(--muted)" }}>{o.pending ? daysText(o.longest) : "—"}</span>
        </>} />

      <div className="cod-sales-list">
        <div className="cod-sub-row" style={{ marginTop: 18 }}>
          <div className="cod-sub" style={{ margin: 0 }}>
            {extra ? CMP_EXTRA_TITLE[extra] : sel ? cmpLabel(sel) : `All ${word}`} · {n0(extra ? extraCount : list.length)}
          </div>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <input className="cod-list-search" type="search" placeholder="Search customer, service, department…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search this list" />
            {sel && <button type="button" className="cod-names-more" onClick={() => setSel(null)}>✕ Show all {word}</button>}
          </div>
        </div>
        {extra === "requests" ? (
          <BwTable key={sel} empty={needle ? "Nothing matches the search." : "No client requests in this period."}
            cols={[{ l: "Customer · site", w: "minmax(0, 1.6fr)" }, { l: "Service asked", w: "minmax(0, 1.8fr)" }, { l: "Raised by", w: "minmax(0, 1fr)" },
              { l: "Raised on", w: "120px" }, { l: "Wanted on", w: "minmax(0, .9fr)" }, { l: "Status", w: "minmax(0, .9fr)" }, { l: "Handled on", w: "120px" },
              { l: "Handled by", w: "minmax(0, 1fr)" }, { l: "Days", w: "60px" }]}
            rows={reqList} render={(x) => <>
              <span className="cod-ellip" style={{ fontWeight: 500 }} title={[x.customer, x.site].filter(Boolean).join(" · ")}>
                {x.customer}{x.site && <span className="cod-muted"> · {x.site}</span>}
              </span>
              <span className="cod-ellip" title={x.service}>{x.service}</span>
              <span className="cod-ellip">{x.requestedBy}</span>
              <span>{dmyTime(x.created)}</span>
              <span className="cod-ellip">{x.preferred ? dmy(x.preferred) : "Any day"}{x.slot ? <span className="cod-muted"> · {titleCase(x.slot)}</span> : ""}</span>
              <span className="cod-ellip" style={{ color: REQ_TONE[x.status] || "var(--ink)", fontWeight: 600 }} title={x.note || undefined}>{REQ_STATUS[x.status] || titleCase(x.status)}</span>
              <span className={x.handled ? "" : "cod-muted"}>{x.handled ? dmyTime(x.handled) : "—"}</span>
              <span className="cod-ellip">{x.handledBy || <span className="cod-muted">—</span>}</span>
              <span className="cod-num" style={{ color: x.open && x.days > CMP_LATE_DAYS ? C.r : undefined, fontWeight: x.open ? 600 : 400 }}>{daysText(x.days)}</span>
            </>} />
        ) : extra === "risk" ? (
          <BwTable key={sel} empty={needle ? "Nothing matches the search." : "No customer is at risk."}
            cols={[{ l: "Customer", w: "minmax(0, 1.4fr)" }, { l: "Why at risk · since when", w: "minmax(0, 3fr)" }, { l: "At risk since", w: "110px" }, { l: "Days", w: "60px" }]}
            rows={riskList} render={(x) => <>
              <span className="cod-ellip" style={{ fontWeight: 500 }}>{x.customer}</span>
              <span className="cod-risk-why">
                {x.reasons.map((t) => (
                  <span key={t.kind} className="cod-risk-chip" style={{ "--tone": RISK_TONE[t.kind] }}>
                    <b>{t.label}</b> · {n0(t.n)}{t.v != null ? ` · ${money(t.v)}` : ""} · since {dmy(t.since)}
                  </span>
                ))}
              </span>
              <span>{x.since ? dmy(x.since) : "—"}</span>
              <span className="cod-num" style={{ color: C.r, fontWeight: 600 }}>{x.since ? `${n0(daysSince(x.since))} d` : "—"}</span>
            </>} />
        ) : extra === "calls" ? (
          <BwTable key={sel} empty={needle ? "Nothing matches the search." : "No feedback calls this period."}
            cols={[{ l: "Customer · site", w: "minmax(0, 1.8fr)" }, { l: "Called by", w: "minmax(0, 1fr)" }, { l: "Month", w: "90px" },
              { l: "Due on", w: "100px" }, { l: "Done on", w: "120px" }, { l: "Result", w: "minmax(0, 1fr)" }]}
            rows={callList} render={(x) => <>
              <span className="cod-ellip" style={{ fontWeight: 500 }} title={[x.customer, x.site].filter(Boolean).join(" · ")}>
                {x.customer}{x.site && <span className="cod-muted"> · {x.site}</span>}
              </span>
              <span className="cod-ellip">{x.collector}</span>
              <span>{ymText(x.month)}</span>
              <span>{dmy(x.due)}</span>
              <span className={x.done ? "" : "cod-muted"}>{x.done ? dmyTime(x.done) : "—"}</span>
              <span style={{ color: CALL_RESULT[x.result || x.status]?.[1] || "var(--muted)", fontWeight: 600 }}>{CALL_RESULT[x.result || x.status]?.[0] || titleCase(x.status)}</span>
            </>} />
        ) : <BwTable key={`${source}-${sel}`} empty={needle ? "Nothing matches the search." : `No ${word} in this list.`}
          cols={[{ l: source === "complaints" ? "Complaint" : "Ticket", w: "minmax(0, 2fr)" }, { l: source === "staff" ? "Raised by" : "Customer · site", w: "minmax(0, 1.5fr)" },
            { l: source === "staff" ? "From" : "Service", w: "minmax(0, 1.2fr)" }, { l: "Department", w: "minmax(0, 1.3fr)" }, { l: "Priority", w: "84px" },
            { l: "Status", w: "minmax(0, .9fr)" }, { l: "Raised", w: "92px" }, { l: "Solved", w: "92px" }, { l: "Days", w: "64px" }]}
          rows={sel === "late" || sel === "pending" ? [...list].sort((a, b) => b.days - a.days) : list}
          render={(x) => <>
            <span className="cod-ellip" style={{ fontWeight: 500 }} title={[x.no, x.title].filter(Boolean).join(" · ")}>
              {x.no && <span className="cod-muted">{x.no} · </span>}{x.title}
            </span>
            <span className="cod-ellip" title={[x.customer, x.site].filter(Boolean).join(" · ")}>
              {x.customer}{x.site && <span className="cod-muted"> · {x.site}</span>}
            </span>
            <span className="cod-ellip" style={{ color: x.service === "Not known" ? "var(--muted)" : undefined }}>{x.service}</span>
            <span className="cod-ellip" title={x.depts.map((t) => `${t.name}: ${t.open ? "pending" : "done"} · ${daysText(t.days)}`).join("\n")}>
              {x.depts.map((t, i) => <Fragment key={t.name}>{i ? ", " : ""}<span style={{ color: t.open ? undefined : C.g }}>{t.name}{x.depts.length > 1 && !t.open ? " ✓" : ""}</span></Fragment>)}
            </span>
            <span><i className="cod-dot" style={{ background: PRIORITY_TONE[x.priority] || C.n, marginRight: 6 }} />{x.priority}</span>
            <span className="cod-ellip" style={{ color: x.open ? C.a : C.g, fontWeight: 600 }}>{x.open ? x.status : `✓ ${x.status}`}</span>
            <span>{dmy(x.created.slice(0, 10))}</span>
            <span className={x.solved ? "" : "cod-muted"}>{x.solved ? dmy(x.solved.slice(0, 10)) : "—"}</span>
            <span className="cod-num" style={{ color: x.open && x.days > CMP_LATE_DAYS ? C.r : undefined, fontWeight: x.open ? 600 : 400 }}>{daysText(x.days)}</span>
          </>} />}
      </div>
    </>;
  }
  return (
    <section className="cod-panel cod-in-up" style={{ ...delay(0.1), "--acc": META.complaintsGlance.acc }}>
      <div className="cod-panel-head">
        <h2><Ico id="complaintsGlance" />{META.complaintsGlance.title}</h2>
        <div className="cod-seg cod-segswitch" role="group" aria-label="Ticket type">
          {CMP_SOURCES.map(([k, l]) => (
            <button key={k} type="button" className={source === k ? "on" : ""} aria-pressed={source === k}
              onClick={() => { setSource(k); setSel(null); setQ(""); }}>
              {l}{d ? ` · ${n0((d[k] || []).filter((x) => x.open).length)}` : ""}
            </button>
          ))}
        </div>
      </div>
      {body}
    </section>
  );
}

// Brigade tab: projects (properties), POs, billing and bookings → jobs.
// Loads its own section so the property filter does not reload the page.
const BW_ROWS = 15;
const PROJECT_COLORS = { Completed: C.g, "In progress": C.b, "Not started": C.n };
const JOB_STATUS = { CREATED: "Created", NOT_STARTED: "Not started", IN_PROGRESS: "In progress", PAUSED: "Paused", COMPLETED: "Completed" };
function BwTable({ cols, rows, render, empty }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return <Empty text={empty} />;
  const shown = all ? rows : rows.slice(0, BW_ROWS);
  const grid = { gridTemplateColumns: cols.map((c) => c.w || "minmax(0, 1fr)").join(" ") };
  return (
    <div className="cod-bw-table">
      <div className="cod-bw-row head" style={grid}>{cols.map((c) => <span key={c.l}>{c.l}</span>)}</div>
      {shown.map((r, i) => <div key={i} className="cod-bw-row" style={grid}>{render(r)}</div>)}
      {rows.length > BW_ROWS && <button type="button" className="cod-names-more" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show all ${n0(rows.length)}`}</button>}
    </div>
  );
}

function BrigadeWork({ query, refreshKey }) {
  const [property, setProperty] = useState("");
  const [state, setState] = useState(null);
  const [list, setList] = useState("projects");
  const seq = useRef(0);
  const lastFresh = useRef(refreshKey);
  useEffect(() => {
    const my = ++seq.current;
    // Skip the server cache only when Refresh was pressed.
    const fresh = refreshKey !== lastFresh.current;
    lastFresh.current = refreshKey;
    setState((s) => (s?.data ? { ...s, loading: true } : null));
    (async () => {
      try {
        const res = await apiFetch(`/api/company-dashboard/brigade-work?${query}${property ? `&property=${encodeURIComponent(property)}` : ""}${fresh ? "&fresh=1" : ""}`);
        const data = await safeJson(res);
        if (!res?.ok || !data) throw new Error("failed");
        if (my === seq.current) setState({ data });
      } catch {
        if (my === seq.current) setState({ error: true });
      }
    })();
  }, [query, property, refreshKey]);

  const d = state?.data;
  const Box = ({ id, label, value, sub, color }) => (
    <button type="button" className={`cod-box cod-boxbtn ${list === id ? "on" : ""}`} onClick={() => setList(id)} aria-pressed={list === id}>
      {label}<b style={color ? { color } : undefined}>{value}</b>{sub && <span className="cod-box-sub">{sub}</span>}
    </button>
  );
  const Stat = ({ label, value, sub, color }) => (
    <div className="cod-box">{label}<b style={color ? { color } : undefined}>{value}</b>{sub && <span className="cod-box-sub">{sub}</span>}</div>
  );

  let body;
  if (state?.error) body = <LoadError state={state} />;
  else if (!d) body = <div className="cod-skel" style={{ height: 260 }} />;
  else {
    const p = d.projects;
    const lists = {
      projects: { title: `Projects (properties) · ${n0(p.total)}`, el: <BwTable empty="No Brigade properties."
        cols={[{ l: "Property", w: "minmax(0, 2fr)" }, { l: "Status" }, { l: "Flats done" }, { l: "Jobs" }, { l: "Open jobs" }, { l: "Flats waiting" }]}
        rows={p.rows} render={(r) => <>
          <span className="cod-ellip" style={{ fontWeight: 500 }}>{r.name}</span>
          <span style={{ color: PROJECT_COLORS[r.state], fontWeight: 600 }}>{r.state}</span>
          <span className="cod-num">{r.flats ? `${n0(r.flatsDone)} / ${n0(r.flats)}` : "—"}</span>
          <span className="cod-num">{n0(r.jobs)}</span>
          <span className="cod-num" style={{ color: r.open ? C.a : "var(--muted)" }}>{n0(r.open)}</span>
          <span className="cod-num" style={{ color: r.pendingFlats ? C.a : "var(--muted)" }}>{n0(r.pendingFlats)}</span>
        </>} /> },
      pos: { title: `POs dated in this period · ${n0(d.pos.n)}`, el: <BwTable empty="No Brigade POs in this period."
        cols={[{ l: "PO number", w: "minmax(0, 1.4fr)" }, { l: "Date" }, { l: "Properties", w: "minmax(0, 1.6fr)" }, { l: "PO value" }, { l: "Work on PO" }, { l: "Balance" }, { l: "Revised", w: "70px" }]}
        rows={d.pos.rows} render={(r) => <>
          <span className="cod-ellip" style={{ fontWeight: 500 }}>{r.po}</span>
          <span>{dmy(r.date)}</span>
          <span className="cod-ellip" title={r.properties}>{r.properties || "— no work yet"}</span>
          <span className="cod-num">{r.amount == null ? "No limit" : money(r.amount)}</span>
          <span className="cod-num">{money(r.work)} <small className="cod-muted">· {n0(r.services)}</small></span>
          <span className="cod-num" style={{ color: r.amount == null ? "var(--muted)" : r.amount - r.work < 0 ? C.r : "var(--ink)" }}>{r.amount == null ? "—" : money(r.amount - r.work)}</span>
          <span style={{ color: r.revised ? C.a : "var(--muted)" }}>{r.revised ? "Yes" : "—"}</span>
        </>} /> },
      nopo: { title: `Jobs without a PO · ${n0(d.withoutPo.n)}`, el: <BwTable empty="Every job in this period has a PO."
        cols={[{ l: "Job" }, { l: "Property", w: "minmax(0, 1.6fr)" }, { l: "Flat" }, { l: "Service", w: "minmax(0, 1.4fr)" }, { l: "Date" }, { l: "Status" }, { l: "Value" }]}
        rows={d.withoutPo.rows} render={(r) => <>
          <span className="cod-ellip">{r.code}</span><span className="cod-ellip">{r.property}</span><span>{r.flat}</span>
          <span className="cod-ellip">{r.service}</span><span>{dmy(r.d)}</span><span>{JOB_STATUS[r.status] || r.status}</span>
          <span className="cod-num">{money(r.value)}</span>
        </>} /> },
      pending: { title: `Pending jobs (not completed) · ${n0(d.jobs.pending)}`, el: <BwTable empty="No pending jobs in this period."
        cols={[{ l: "Job" }, { l: "Property", w: "minmax(0, 1.6fr)" }, { l: "Flat" }, { l: "Service", w: "minmax(0, 1.4fr)" }, { l: "Status" }, { l: "Since" }, { l: "PO" }]}
        rows={d.jobs.pendingRows} render={(r) => <>
          <span className="cod-ellip">{r.code}</span><span className="cod-ellip">{r.property}</span><span>{r.flat}</span>
          <span className="cod-ellip">{r.service}</span><span>{JOB_STATUS[r.status] || r.status}</span>
          <span className="cod-num" style={{ color: r.days > 7 ? C.r : r.days > 2 ? C.a : "var(--ink)" }}>{r.days ? `${n0(r.days)} d` : "today"}</span>
          <span className="cod-ellip" style={{ color: r.po ? "var(--ink)" : C.r }}>{r.po || "No PO"}</span>
        </>} /> },
    };
    const cur = lists[list] || lists.projects;
    body = <>
      <div className="cod-bw-groups">
        <div><div className="cod-sub">Projects (all time)</div>
          <div className="cod-mini four">
            <Box id="projects" label="Total projects" value={n0(p.total)} sub="Brigade properties" />
            <Box id="projects" label="Completed" value={n0(p.completed)} color={C.g} sub="every flat done" />
            <Box id="projects" label="In progress" value={n0(p.inProgress)} color={C.b} />
            <Box id="projects" label="Not started" value={n0(p.notStarted)} />
          </div></div>
        <div><div className="cod-sub">Purchase orders (this period)</div>
          <div className="cod-mini four">
            <Box id="pos" label="POs came" value={n0(d.pos.n)} />
            <Box id="pos" label="PO value" value={money(d.pos.value)} sub="incl. GST" />
            <Box id="pos" label="Revised POs" value={n0(d.pos.revised)} color={d.pos.revised ? C.a : undefined} sub="new copy or edited" />
            <Box id="nopo" label="Jobs without PO" value={n0(d.withoutPo.n)} color={d.withoutPo.n ? C.r : C.g} sub={money(d.withoutPo.v)} />
          </div></div>
        <div><div className="cod-sub">Bookings → jobs (this period)</div>
          <div className="cod-mini four">
            <Stat label="Bookings" value={n0(d.bookings)} />
            <Box id="pending" label="Jobs" value={n0(d.jobs.total)} sub={`${money(d.jobs.value)} of work`} />
            <Stat label="Completed" value={n0(d.jobs.completed)} color={C.g} sub={d.jobs.total ? `${Math.round((d.jobs.completed / d.jobs.total) * 100)}%` : "—"} />
            <Box id="pending" label="Pending" value={n0(d.jobs.pending)} color={d.jobs.pending ? C.a : C.g} sub={`${n0(d.jobs.inProgress)} in progress`} />
          </div></div>
        <div><div className="cod-sub">Billed and work value</div>
          <div className="cod-mini four">
            <Stat label="Billed" value={money(d.billed.v)} sub={`${n0(d.billed.n)} invoice${d.billed.n === 1 ? "" : "s"} issued`} />
            <Box id="pos" label="Work value on PO" value={money(d.pos.work)} sub="services on these POs" />
            <Box id="pos" label="PO balance left" value={money(d.pos.balance)} color={d.pos.balance < 0 ? C.r : undefined} sub="PO value − work" />
            {d.unbilled && <Stat label="Work done, not billed yet" value={money(d.unbilled.v)} color={d.unbilled.n ? C.a : undefined}
              sub={`${n0(d.unbilled.n)} completed job${d.unbilled.n === 1 ? "" : "s"} on a PO`} />}
          </div></div>
      </div>
      {d.monthly && <>
        <div className="cod-sub">Jobs per month · 6 months <span className="cod-muted" style={{ fontWeight: 400 }}>· booked vs completed</span></div>
        <PairBars data={d.monthly} a="booked" b="completed" colorA={C.b} colorB={C.g} height={130} emptyText="No Brigade jobs in the last 6 months." />
      </>}
      <div className="cod-sub-row" style={{ marginTop: 18 }}>
        <div className="cod-sub" style={{ margin: 0 }}>{cur.title}</div>
        <div className="cod-mini-seg" role="group" aria-label="List">
          {[["projects", "Projects"], ["pos", "POs"], ["nopo", "Without PO"], ["pending", "Pending jobs"]].map(([k, l]) => (
            <button key={k} type="button" className={list === k ? "on" : ""} aria-pressed={list === k} onClick={() => setList(k)}>{l}</button>
          ))}
        </div>
      </div>
      {cur.el}
    </>;
  }

  return (
    <section className="cod-panel cod-in-up" style={{ ...delay(0.1), "--acc": META.brigadeWork.acc }}>
      <div className="cod-panel-head">
        <h2><Ico id="brigadeWork" />{META.brigadeWork.title}</h2>
        <label className="cod-date cod-prop">
          <span>Property</span>
          <select value={property} onChange={(e) => setProperty(e.target.value)} aria-label="Property filter" disabled={!d && !state?.error}>
            <option value="">All properties</option>
            {(d?.properties || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          {state?.loading && <FiRefreshCw className="cod-spin" size={13} aria-hidden="true" />}
        </label>
      </div>
      {body}
    </section>
  );
}

// Audits: site audits done and the issues they found.
function auditsBody(b) {
  const riskColor = { CRITICAL: C.r, HIGH: C.r, MEDIUM: C.a, LOW: C.g };
  const order = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  const risk = (b.risk || []).slice().sort((x, y) => (order[String(x.level).toUpperCase()] ?? 9) - (order[String(y.level).toUpperCase()] ?? 9));
  return {
    main: <>
      <div className="cod-mini four">
        <div className="cod-box">Audits done<b style={{ color: C.g }}>{n0(b.audits.done)}</b></div>
        <div className="cod-box">In progress<b style={{ color: C.b }}>{n0(b.audits.inProgress)}</b></div>
        <div className="cod-box">Open issues<b style={{ color: b.findings.open ? C.a : C.g }}>{n0(b.findings.open)}</b></div>
        <div className="cod-box">Issues overdue<b style={{ color: b.findings.overdue ? C.r : C.g }}>{n0(b.findings.overdue)}</b></div>
      </div>
      <div className="cod-sub">Site audits · 14 days</div>
      <SingleBars data={b.auditDaily.map((d, i) => ({ label: i === b.auditDaily.length - 1 ? "Today" : dayLabel(d.d), title: d.d.split("-").reverse().join("/"), v: d.n }))} color={C.s} height={110} emptyText="No site audits in the last 14 days." />
      {b.list ? <AuditLists b={b} risk={risk} riskColor={riskColor} />
        : b.risk && <><div className="cod-sub">Open audit issues by risk</div>
          {risk.length ? <HBars data={risk.map((x) => ({ label: titleCase(x.level), v: x.n, color: riskColor[String(x.level).toUpperCase()] || C.n }))} labelWidth={90} /> : <Empty text="No open audit issues." />}</>}
    </>,
  };
}

// The Audits tab lists: which audits were done, per customer, and the open
// issues worst risk first. Clicking a risk bar opens the issues at that level.
const AUDIT_STATUS = { SUBMITTED: "Done", AMENDING: "Done (amending)", IN_PROGRESS: "In progress" };
const RISK_LEVELS = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];
function AuditLists({ b, risk, riskColor }) {
  const [view, setView] = useState("issues");
  const [status, setStatus] = useState("all");
  const [level, setLevel] = useState("TOP"); // TOP = Critical + High
  const rc = (lvl) => riskColor[String(lvl || "").toUpperCase()] || C.n;
  const Risk = ({ lvl }) => (lvl ? <span style={{ color: rc(lvl), fontWeight: 600 }}>{titleCase(lvl)}</span> : <span className="cod-muted">—</span>);
  const Num = ({ v, color }) => <span className="cod-num" style={{ color: v ? color : "var(--muted)" }}>{n0(v)}</span>;
  const pickLevel = (lvl) => { setLevel(lvl); setView("issues"); };

  const audits = b.list.filter((a) => status === "all" || (status === "done" ? a.status !== "IN_PROGRESS" : a.status === "IN_PROGRESS"));
  const issues = b.issues.filter((x) => (level === "TOP" ? x.level === "CRITICAL" || x.level === "HIGH" : level === "ALL" || x.level === level));
  const topN = b.issues.filter((x) => x.level === "CRITICAL" || x.level === "HIGH").length;

  return <>
    <div className="cod-sub">Open audit issues by risk <span className="cod-muted" style={{ fontWeight: 400 }}>· click a level to list those issues</span></div>
    {risk.length ? (
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {(() => {
          const max = Math.max(1, ...risk.map((x) => x.n));
          return risk.map((x, i) => {
            const lvl = String(x.level).toUpperCase();
            return (
              <button key={x.level} type="button" className={`cod-riskbtn ${view === "issues" && level === lvl ? "on" : ""}`} onClick={() => pickLevel(lvl)} aria-label={`${titleCase(x.level)}: ${x.n} open issues. Show them`}>
                <span className="cod-ellip" style={{ width: 90 }}>{titleCase(x.level)}</span>
                <div className="cod-track" style={{ height: 10 }}><div className="cod-gx" style={{ width: `${Math.max(3, (x.n / max) * 100)}%`, background: rc(lvl), ...delay(0.4 + i * 0.07) }} /></div>
                <b style={{ minWidth: 44, textAlign: "right" }}>{n0(x.n)}</b>
              </button>
            );
          });
        })()}
      </div>
    ) : <Empty text="No open audit issues." />}

    <div className="cod-sub-row" style={{ marginTop: 20 }}>
      <div className="cod-mini-seg" role="group" aria-label="List">
        {[["issues", `Critical & High issues · ${n0(topN)}`], ["audits", `Audits · ${n0(b.list.length)}`], ["customers", `Customers · ${n0(b.customers.length)}`]].map(([k, l]) => (
          <button key={k} type="button" className={view === k ? "on" : ""} aria-pressed={view === k} onClick={() => { setView(k); if (k === "issues") setLevel("TOP"); }}>{l}</button>
        ))}
      </div>
      {view === "audits" && (
        <div className="cod-mini-seg" role="group" aria-label="Audit status">
          {[["all", "All"], ["done", "Done"], ["progress", "In progress"]].map(([k, l]) => (
            <button key={k} type="button" className={status === k ? "on" : ""} aria-pressed={status === k} onClick={() => setStatus(k)}>{l}</button>
          ))}
        </div>
      )}
      {view === "issues" && (
        <div className="cod-mini-seg" role="group" aria-label="Risk level">
          {[["TOP", "Critical + High"], ...RISK_LEVELS.map((x) => [x, titleCase(x)]), ["ALL", "All"]].map(([k, l]) => (
            <button key={k} type="button" className={level === k ? "on" : ""} aria-pressed={level === k} onClick={() => setLevel(k)}>{l}</button>
          ))}
        </div>
      )}
    </div>

    {view === "audits" && <BwTable empty="No audits in this period. Pick Quarter or a wider date range."
      cols={[{ l: "Audit no" }, { l: "Date", w: "90px" }, { l: "Customer", w: "minmax(0, 1.6fr)" }, { l: "Site", w: "minmax(0, 1.4fr)" }, { l: "Auditor" }, { l: "Status" }, { l: "Risk", w: "80px" },
        { l: "Crit", w: "44px" }, { l: "High", w: "44px" }, { l: "Med", w: "44px" }, { l: "Low", w: "44px" }, { l: "Open", w: "50px" }]}
      rows={audits} render={(a) => <>
        <span className="cod-ellip" style={{ fontWeight: 500 }}>{a.no}</span><span>{dmy(a.d)}</span>
        <span className="cod-ellip" title={a.customer}>{a.customer}</span><span className="cod-ellip" title={a.site}>{a.site}</span>
        <span className="cod-ellip">{a.auditor}</span>
        <span style={{ color: a.status === "IN_PROGRESS" ? C.b : C.g, fontWeight: 600 }}>{AUDIT_STATUS[a.status] || titleCase(a.status)}</span>
        <Risk lvl={a.risk} />
        <Num v={a.c} color={C.r} /><Num v={a.h} color={C.r} /><Num v={a.m} color={C.a} /><Num v={a.l} color={C.g} /><Num v={a.open} color={C.a} />
      </>} />}

    {view === "customers" && <BwTable empty="No customers with audits in this period or open issues."
      cols={[{ l: "Customer", w: "minmax(0, 2fr)" }, { l: "Audits (period)" }, { l: "Last audit" }, { l: "Open critical" }, { l: "Open high" }, { l: "All open" }, { l: "Overdue" }]}
      rows={b.customers} render={(c) => <>
        <span className="cod-ellip" style={{ fontWeight: 500 }} title={c.customer}>{c.customer}</span>
        <Num v={c.audits} color="var(--ink)" /><span>{dmy(c.last)}</span>
        <Num v={c.critical} color={C.r} /><Num v={c.high} color={C.r} /><Num v={c.open} color={C.a} /><Num v={c.overdue} color={C.r} />
      </>} />}

    {view === "issues" && <BwTable empty="No open issues at this level."
      cols={[{ l: "Risk", w: "80px" }, { l: "Issue", w: "minmax(0, 2fr)" }, { l: "Customer / site", w: "minmax(0, 1.6fr)" }, { l: "Audit no" }, { l: "Due", w: "90px" }, { l: "Overdue", w: "76px" }, { l: "Customer action", w: "minmax(0, 1.8fr)" }]}
      rows={issues} render={(x) => <>
        <Risk lvl={x.level} />
        <span className="cod-ellip" title={x.title} style={{ fontWeight: 500 }}>{x.title}</span>
        <span className="cod-ellip" title={`${x.customer} · ${x.site}`}>{x.customer} <span className="cod-muted">· {x.site}</span></span>
        <span className="cod-ellip">{x.no}</span>
        <span>{x.due ? dmy(x.due) : "—"}</span>
        <span className="cod-num" style={{ color: x.late > 0 ? C.r : "var(--muted)" }}>{x.late > 0 ? `${n0(x.late)} d` : "—"}</span>
        <span className="cod-ellip" title={x.action}>{x.action || "—"}</span>
      </>} />}
  </>;
}

// Clients: the inactive and the new customers are listed by name, in view.
const CL_ROWS = 6;
function ClientTable({ title, n, rows, due = false, empty, total = 0 }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, CL_ROWS);
  return (
    <div className="cod-cl-table">
      <div className="cod-sub" style={{ marginTop: 0 }}>{title} · {n0(n)}</div>
      {rows.length ? <>
        <div className={`cod-cl-row head ${due ? "due" : ""}`}><span>Customer</span>{due && <span>Still due</span>}<span>Sites</span><span>Added</span></div>
        {shown.map((x, i) => (
          <div key={`${x.name}-${i}`} className={`cod-cl-row ${due ? "due" : ""}`} data-tip={x.type ? `${x.name} · ${titleCase(x.type)}` : x.name}>
            <span className="cod-ellip" style={{ fontWeight: 500 }}>{x.name}</span>
            {due && <b className="cod-num" style={{ color: x.due ? C.r : "var(--muted)" }}>{x.due ? money(x.due) : "—"}</b>}
            <span className="cod-num" style={{ color: x.sites ? "var(--ink)" : C.a }}>{n0(x.sites)}</span>
            <span>{dmy(x.d)}</span>
          </div>
        ))}
        {rows.length > CL_ROWS && (
          <button type="button" className="cod-names-more" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show all ${n0(rows.length)}`}</button>
        )}
        {due && total > 0 && <div className="cod-cl-row due total"><span>Total still due</span><b className="cod-num" style={{ color: C.r }}>{money(total)}</b><span /><span /></div>}
      </> : <Empty text={empty} />}
    </div>
  );
}

function ClientsMain({ c }) {
  const typeColors = [C.t, C.b, C.a, C.s, C.n];
  const hasLists = Array.isArray(c.inactiveList) && Array.isArray(c.newList);
  const stat = (label, value, color, sub) => (
    <div className="cod-cl-stat"><div className="cod-muted" style={{ fontSize: 12 }}>{label}</div><div className="cod-num" style={{ fontSize: 24, color }}>{value}</div>{sub}</div>
  );
  return <>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 32, alignItems: "center" }}>
      <div style={{ display: "flex", gap: 26, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div><div className="cod-muted" style={{ fontSize: 12 }}>Active customers</div><div className="cod-num" style={{ fontSize: 34 }}><Count value={c.active} /></div></div>
        {stat("New this period", `+${n0(c.newThisPeriod)}`, C.g, null)}
        {stat("Sites", n0(c.sites), "var(--ink)", null)}
        {stat("Inactive", n0(c.inactive), "var(--ink-2)", c.inactiveDue ? <div className="cod-cl-due">{money(c.inactiveDue)} still due</div> : null)}
      </div>
      {c.byType && (
        <div style={{ flex: "1 1 260px", minWidth: 240 }}>
          <div className="cod-sub" style={{ marginTop: 0 }}>Customers by type</div>
          <HBars data={c.byType.map((t, i) => ({ label: titleCase(t.type), v: t.n, color: typeColors[i % typeColors.length] }))} labelWidth={90} />
        </div>
      )}
      <div style={{ flex: "2 1 360px", minWidth: 300 }}>
        <div className="cod-sub" style={{ marginTop: 0 }}>Top customers by invoiced value</div>
        {c.top.length ? <HBars data={c.top.map((t) => ({ label: t.name, v: t.v }))} color={C.t} labelWidth={190} fmt={money} start={0.8} />
          : <Empty text="No invoices issued from Billing in this period." />}
      </div>
    </div>
    {hasLists && (
      <div className="cod-cl-tables">
        <ClientTable title="Inactive customers" n={c.inactive} rows={c.inactiveList} due empty="No inactive customers." total={c.inactiveDue} />
        <ClientTable title="New customers this period" n={c.newThisPeriod} rows={c.newList} empty="No new customers in this period." />
      </div>
    )}
  </>;
}

function clientsBody(c) {
  return { main: <ClientsMain c={c} /> };
}

// ---------- Problem board ----------
// One list of every problem: what, for whom, who owns it, since when, how big,
// and the next step. Three views: all red, by person, by area.
const BOARD_ROWS = 12;

function ProblemRow({ r, i }) {
  return (
    <div className={`cod-prow cod-rise sev-${r.severity}`} style={delay(0.04 + i * 0.025)}>
      <span className="cod-mtag" data-tip={r.module}>{r.tag}</span>
      <span className="cod-ellip" data-tip={r.what} style={{ fontWeight: 500 }}>{r.what}</span>
      <span className="cod-ellip cod-ink2" data-tip={r.customer}>{r.customer}</span>
      <span className="cod-ellip">
        {r.noOwner
          ? <><span className="cod-ink2">{r.owner}</span> <span className="cod-pill warn" data-tip="No person is assigned in the system">no owner</span></>
          : <span data-tip={r.owner}>{r.owner}</span>}
      </span>
      <span className="cod-since">
        {r.since ? <span className="cod-muted">{dmy(r.since)}</span> : null}
        <b className="cod-num" style={{ color: r.severity === "RED" ? C.r : C.a }}>{r.days ? `${n0(r.days)} d` : "today"}</b>
      </span>
      <b className="cod-num cod-impact">{r.amount != null ? money(r.amount) : "—"}</b>
      <span className="cod-ellip cod-next" data-tip={`Next step: ${r.next}`}>{r.next}</span>
    </div>
  );
}

// Height of an element, kept up to date (used to fit board rows to the screen).
function useBoxHeight(ref, on, ready) {
  const [h, setH] = useState(0);
  useEffect(() => {
    if (!on || !ref.current || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(([e]) => setH(e.contentRect.height));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref, on, ready]);
  return h;
}

const PROW_H = 36;     // fixed row height in one-screen mode
const PHEAD_H = 26;    // column header row
const PPAGER_H = 34;   // ◂ 1–14 of 60 ▸
const PROBLEM_HEAD = <div className="cod-prow head"><span /><span>Problem</span><span>Customer / site</span><span>Who</span><span>Since</span><span>Impact</span><span>Next step</span></div>;

// The rows. In one-screen mode (`fit`) it shows as many rows as fit the space
// and pages with arrows, so the page never scrolls; otherwise "Show more".
function ProblemList({ rows, empty, fit }) {
  const [more, setMore] = useState(false);
  const [page, setPage] = useState(0);
  const boxRef = useRef(null);
  const h = useBoxHeight(boxRef, fit, rows.length > 0);
  if (!rows.length) return <Empty text={empty} />;
  if (fit) {
    const per = Math.max(3, Math.floor((h - PHEAD_H - PPAGER_H) / PROW_H));
    const pages = Math.max(1, Math.ceil(rows.length / per));
    const p = Math.min(page, pages - 1);
    const start = p * per;
    const shown = rows.slice(start, start + per);
    return (
      <div ref={boxRef} className="cod-ptable fit">
        {PROBLEM_HEAD}
        {shown.map((r, i) => <ProblemRow key={`${r.tag}-${start + i}-${r.what}`} r={r} i={i} />)}
        <div className="cod-pager">
          <button type="button" onClick={() => setPage(Math.max(0, p - 1))} disabled={p === 0} aria-label="Previous rows"><FiChevronLeft size={16} aria-hidden="true" /></button>
          <span>{n0(start + 1)}–{n0(Math.min(rows.length, start + per))} of {n0(rows.length)}</span>
          <button type="button" onClick={() => setPage(Math.min(pages - 1, p + 1))} disabled={p >= pages - 1} aria-label="Next rows"><FiChevronRight size={16} aria-hidden="true" /></button>
        </div>
      </div>
    );
  }
  const shown = more ? rows : rows.slice(0, BOARD_ROWS);
  return (
    <div className="cod-ptable">
      {PROBLEM_HEAD}
      {shown.map((r, i) => <ProblemRow key={`${r.tag}-${i}-${r.what}`} r={r} i={i} />)}
      {rows.length > BOARD_ROWS && (
        <button type="button" className="cod-names-more" onClick={() => setMore((v) => !v)}>
          {more ? "Show fewer" : `Show ${n0(rows.length - BOARD_ROWS)} more`}
        </button>
      )}
    </div>
  );
}

function ProblemBoard({ mis, error, fit }) {
  const [view, setView] = useState("red");
  const [pick, setPick] = useState(null);
  const setViewKeep = (v) => { setView(v); setPick(null); };
  if (error) return <div className="cod-error">The Problem board could not load. It will retry at the next refresh.</div>;
  if (!mis) return <div className="cod-skel" style={{ height: 320 }} />;

  const rows = mis.rows || [];
  const reds = rows.filter((r) => r.severity === "RED");
  const areas = (mis.byModule || []).filter((m) => m.n > 0 || m.error).sort((a, b) => b.red - a.red || b.n - a.n);
  const owners = mis.owners || [];
  let list = null;
  if (view === "red") {
    list = <ProblemList key="red" fit={fit} rows={reds.length ? reds : rows} empty="No problems right now." />;
  } else if (view === "area") {
    const m = areas.find((a) => a.module === pick);
    list = <>
      <div className="cod-missed-chips" role="group" aria-label="Problem areas">
        {areas.map((a) => (
          <button key={a.module} type="button" aria-pressed={pick === a.module} className={pick === a.module ? "on" : ""}
            data-tip={`${a.module}: ${n0(a.n)} problems, ${n0(a.red)} red`} onClick={() => setPick((cur) => (cur === a.module ? null : a.module))}>
            {a.module}<b>{a.error ? "?" : n0(a.n)}</b>
          </button>
        ))}
      </div>
      <ProblemList key={`area-${pick}`} fit={fit} rows={m ? m.rows : rows} empty="Nothing in this area." />
    </>;
  } else {
    const noOwnerRows = rows.filter((r) => r.noOwner);
    const personRows = pick === "__none" ? noOwnerRows : pick ? (mis.rowsByOwner?.[pick] || []) : null;
    list = <>
      <div className="cod-people">
        <button type="button" className={`cod-person ${pick === "__none" ? "on" : ""}`} onClick={() => setPick((cur) => (cur === "__none" ? null : "__none"))}
          data-tip="Problems with no person assigned in the system">
          <span className="cod-ellip"><b>No owner</b><span className="cod-muted"> · teams only</span></span>
          <span className="cod-person-n" style={{ color: C.a }}>{n0(mis.noOwner)}</span>
        </button>
        {owners.slice(0, fit ? 11 : 15).map((p) => (
          <button key={p.name} type="button" className={`cod-person ${pick === p.name ? "on" : ""}`} onClick={() => setPick((cur) => (cur === p.name ? null : p.name))}
            data-tip={`${p.name}: ${p.modules.map((m) => `${m.module} ${m.n}`).join(", ")} · oldest ${n0(p.oldest)} days`}>
            <span className="cod-ellip"><b style={{ fontWeight: 600 }}>{p.name}</b><span className="cod-muted"> · {p.modules.slice(0, 2).map((m) => m.module).join(", ")}</span></span>
            <span className="cod-person-n">{p.red ? <span style={{ color: C.r }}>{n0(p.red)} red</span> : null}{p.red && p.red < p.n ? " · " : ""}{p.red < p.n ? `${n0(p.n - p.red)} amber` : ""}</span>
          </button>
        ))}
      </div>
      {personRows
        ? <ProblemList key={`p-${pick}`} fit={fit} rows={personRows} empty="No open problems for this person." />
        : <div className="cod-muted" style={{ padding: "8px 2px", fontSize: 12.5 }}>Click a person to see their problems.</div>}
    </>;
  }
  return <div className="cod-board">
    <div className="cod-board-bar">
      <div className="cod-board-sum">
        <span><b className={`cod-num ${mis.red ? "cod-beat" : ""}`} style={{ color: C.r, fontSize: 22 }}><Count value={mis.total} /></b> problems</span>
        <span><b className="cod-num" style={{ color: C.r }}>{n0(mis.red)}</b> red</span>
        {mis.atStake ? <span data-tip="Unpaid invoices, invoices missing in Accounts, drafts and Brigade work without a PO"><b className="cod-num">{money(mis.atStake)}</b> at stake</span> : null}
        <span><b className="cod-num">{n0(mis.people)}</b> people involved</span>
        {mis.noOwner ? <span data-tip="No person assigned in the system"><b className="cod-num" style={{ color: C.a }}>{n0(mis.noOwner)}</b> with no owner</span> : null}
      </div>
      <span className="cod-mini-seg" role="group" aria-label="Board view">
        {[["red", "All red"], ["person", "By person"], ["area", "By area"]].map(([k, l]) => (
          <button key={k} type="button" className={view === k ? "on" : ""} aria-pressed={view === k} onClick={() => setViewKeep(k)}>{l}</button>
        ))}
      </span>
    </div>
    {list}
  </div>;
}

// ---------- one-screen layout: area cards and the overlay ----------
// Large enough screens get a page that never scrolls; smaller ones scroll.
const ONE_SCREEN_MQ = "(min-width: 1100px) and (min-height: 640px)";
function useMedia(query) {
  const [match, setMatch] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatch(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [query]);
  return match;
}

// Which section feeds each area (every area now has its own endpoint).
const DATA_OF = {};
const has = (n, t) => (n ? t : "g");

// The 3–4 numbers a manager needs from each area, with a colour each (used
// for the count on each tab).
function cardLines(id, d) {
  switch (id) {
    case "collection": {
      const old = d.ageing?.[4]?.v || 0;
      return [
        { l: "Collected", v: money(d.collected), t: "g" },
        { l: "Outstanding", v: money(d.outstanding), t: "n" },
        { l: "Over 120 days", v: money(old), t: has(old, "r") },
        { l: "Not matched", v: n0(d.unmatched?.n || 0), t: has(d.unmatched?.n, "a") },
      ];
    }
    case "accounts":
      return [
        { l: "Contracts not billed", v: n0(d.contractsDue.n), t: !d.contractsDue.n ? "g" : daysSince(d.contractsDue.oldest) > 15 ? "r" : "a" },
        { l: "Missing in Accounts", v: d.missingInAccounts.n ? `${n0(d.missingInAccounts.n)} · ${money(d.missingInAccounts.v)}` : "0", t: has(d.missingInAccounts.n, "r") },
        { l: "TDS pending", v: money(d.tdsPending.v), t: has(d.tdsPending.n, "a") },
        { l: "Service sheets pending", v: n0(d.sosPending), t: has(d.sosPending, "a") },
      ];
    case "operations":
      return [
        { l: "Services done", v: pctText(d.completedPct), t: band(d.completedPct, 95, 85) },
        { l: "Missed services", v: n0(d.missed), t: has(d.missed, "r") },
        { l: "Done on the day", v: pctText(d.onTimePct), t: band(d.onTimePct, 95, 85) },
        { l: "Scheduled", v: n0(d.scheduled), t: "n" },
      ];
    case "sales":
      return [
        { l: "New leads", v: n0(d.newLeads), t: d.newLeads >= d.newLeadsPrev ? "g" : "a" },
        { l: "Pipeline", v: money(d.pipeline), t: "t" },
        { l: "Orders won", v: money(d.ordersWon), t: d.ordersWon >= d.ordersWonPrev ? "g" : "a" },
        { l: "Follow-ups on time", v: pctText(d.followUpOnTimePct), t: band(d.followUpOnTimePct, 80, 60) },
      ];
    case "customer":
      return [
        { l: "Open complaints", v: n0(d.openComplaints), t: has(d.openComplaints, "a") },
        { l: "Past 48 h SLA", v: n0(d.ages?.[2]?.v || 0), t: has(d.ages?.[2]?.v, "r") },
        { l: "Satisfaction", v: pctText(d.satisfactionPct), t: band(d.satisfactionPct, 80, 60) },
        { l: "Customers at risk", v: n0(d.atRisk), t: has(d.atRisk, "r") },
      ];
    case "people": {
      const absent = Math.max(0, d.staff - d.activeToday);
      const t = d.technicians || {};
      return [
        { l: "Active today", v: `${n0(d.activeToday)} of ${n0(d.staff)}`, t: band(d.activePct, 95, 85) },
        { l: "Not logged in", v: n0(absent), t: has(absent, "a") },
        { l: "Technicians not working", v: n0(t.notWorking || 0), t: has(t.notWorking, "r") },
        { l: "Overdue visits", v: n0(t.overdueVisits || 0), t: has(t.overdueVisits, "r") },
      ];
    }
    case "brigade":
      return [
        { l: "Jobs without PO", v: d.noPo.n ? `${n0(d.noPo.n)} · ${money(d.noPo.v)}` : "0", t: has(d.noPo.n, "r") },
        { l: "POs not invoiced", v: d.notInvoiced.n ? `${n0(d.notInvoiced.n)} · ${money(d.notInvoiced.v)}` : "0", t: has(d.notInvoiced.n, "a") },
        { l: "Booked this period", v: money(d.booked), t: "n" },
      ];
    case "audits":
      return [
        { l: "Open audit issues", v: n0(d.findings.open), t: has(d.findings.open, "a") },
        { l: "Issues overdue", v: n0(d.findings.overdue), t: has(d.findings.overdue, "r") },
        { l: "Audits done", v: `${n0(d.audits.done)} · ${n0(d.audits.inProgress)} in progress`, t: "n" },
      ];
    case "clients":
      return [
        { l: "Active customers", v: n0(d.active), t: "n" },
        { l: "New this period", v: `+${n0(d.newThisPeriod)}`, t: d.newThisPeriod ? "g" : "n" },
        { l: "Inactive", v: d.inactiveDue ? `${n0(d.inactive)} · ${money(d.inactiveDue)} due` : n0(d.inactive), t: d.inactiveDue ? "r" : "n" },
        { l: "Sites", v: n0(d.sites), t: "n" },
      ];
    default:
      return [];
  }
}

// The full panel of one area over the page. Esc or ✕ closes it.
// Pop-ups can stack (an area panel, then a list from it): Esc closes only the
// top one. `host` renders it straight into the dashboard root, so a panel's
// entry animation cannot trap it inside the panel.
const overlayStack = [];
function Overlay({ onClose, children, host = null, className = "", label }) {
  const idRef = useRef(Symbol("overlay"));
  useEffect(() => {
    const id = idRef.current;
    overlayStack.push(id);
    const onKey = (e) => { if (e.key === "Escape" && overlayStack[overlayStack.length - 1] === id) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const i = overlayStack.indexOf(id);
      if (i >= 0) overlayStack.splice(i, 1);
    };
  }, [onClose]);
  const node = (
    <div className={`cod-overlay ${className}`} role="dialog" aria-modal="true" aria-label={label} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cod-overlay-box">
        <button type="button" className="cod-overlay-x" onClick={onClose} aria-label="Close">✕</button>
        {children}
      </div>
    </div>
  );
  return host ? createPortal(node, host) : node;
}

const BODIES = { collection: collectionBody, accounts: accountsBody, operations: operationsBody, sales: salesBody, customer: customerBody, people: peopleBody, brigade: brigadeBody, audits: auditsBody, clients: clientsBody };

// Tabs across the top. Overview is the one-screen page; every other tab shows
// that area's full panels on a scrolling page. "brigadeWork" is the Brigade
// projects / PO / jobs block, which loads on its own with a property filter.
const TABS = [
  { id: "overview", label: "Overview", icon: "overview" },
  { id: "accounts", label: "Accounts", icon: "accounts", panels: ["billingGlance", "accounts"] },
  { id: "collection", label: "Collection Team", icon: "collection", panels: ["collection"] },
  { id: "brigade", label: "Brigade", icon: "brigade", panels: ["brigadeWork"] },
  { id: "audits", label: "Audits", icon: "audits", panels: ["audits"] },
  { id: "operations", label: "Operations", icon: "operations", panels: ["operations"] },
  { id: "sales", label: "Sales Growth", icon: "sales", panels: ["salesGlance"] },
  { id: "customer", label: "Complaints & Feedback", icon: "customer", panels: ["complaintsGlance"] },
  { id: "people", label: "People", icon: "people", panels: ["people"] },
  { id: "clients", label: "Customers", icon: "clients", panels: ["clients"] },
];
const TAB_KEY = "cod-tab";

// ======================================================================
export default function CompanyDashboard() {
  const navigate = useNavigate();
  const [period, setPeriod] = useState("month");
  const [theme, setTheme] = useState(() => localStorage.getItem(THEME_KEY) || "light");
  const [sections, setSections] = useState({});
  const [loading, setLoading] = useState(false);
  const [tip, setTip] = useState(null);
  const [overlay, setOverlay] = useState(null);
  const closeOverlay = useCallback(() => setOverlay(null), []);
  const [tab, setTab] = useState(() => {
    const t = localStorage.getItem(TAB_KEY);
    return TABS.some((x) => x.id === t) ? t : "overview";
  });
  const pickTab = (t) => {
    setTab(t);
    localStorage.setItem(TAB_KEY, t);
    window.scrollTo?.(0, 0);
  };
  const [freshKey, setFreshKey] = useState(0);
  // One screen without scrolling only on the Overview tab.
  const one = useMedia(ONE_SCREEN_MQ) && tab === "overview";

  // One shared tooltip for every chart bar: hover anything with data-tip.
  const onTipOver = (e) => {
    const el = e.target.closest?.("[data-tip]");
    if (!el) { setTip(null); return; }
    const r = el.getBoundingClientRect();
    const x = Math.min(window.innerWidth - 120, Math.max(120, r.left + r.width / 2));
    setTip((cur) => (cur && cur.text === el.dataset.tip && cur.x === x ? cur : { text: el.dataset.tip, x, y: r.top }));
  };
  useEffect(() => {
    const hide = () => setTip(null);
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    localStorage.setItem(THEME_KEY, next);
  };

  // `custom` holds the FROM/TO dates when period is "custom". `boxRange` is
  // what the two date boxes and the header show: the custom dates, or the
  // dates the backend reports for the selected period.
  const [custom, setCustom] = useState(null);
  const [boxRange, setBoxRange] = useState(null);
  const query = period === "custom" && custom
    ? `period=custom&from=${custom.from}&to=${custom.to}`
    : `period=${period}`;

  // Only the newest load may write results, so a slow answer for an old
  // period never overwrites the one now selected.
  const loadSeq = useRef(0);
  const load = useCallback(async (q, fresh = false) => {
    const seq = ++loadSeq.current;
    setLoading(true);
    await Promise.all(SECTIONS.map(async (s) => {
      try {
        const res = await apiFetch(`/api/company-dashboard/${s}?${q}${fresh ? "&fresh=1" : ""}`);
        const data = await safeJson(res);
        if (!res?.ok || !data) throw new Error(data?.error || "failed");
        if (seq !== loadSeq.current) return;
        setSections((prev) => ({ ...prev, [s]: { data } }));
        if (data.range) setBoxRange((cur) => (cur && cur.from === data.range.from && cur.to === data.range.to ? cur : { from: data.range.from, to: data.range.to }));
      } catch {
        if (seq !== loadSeq.current) return;
        setSections((prev) => ({ ...prev, [s]: { ...prev[s], error: true } }));
      }
    }));
    if (seq === loadSeq.current) setLoading(false);
  }, []);

  // Bumping `intro` remounts the page body so the slide-in plays again.
  // Done on Refresh and period change; the 5-minute auto-refresh does not
  // replay it (changed numbers flash instead), so readers aren't disturbed.
  const [intro, setIntro] = useState(0);
  const replay = () => setIntro((n) => n + 1);

  const changePeriod = (p) => {
    if (p === period) return;
    setSections({});
    setPeriod(p);
    replay();
  };
  // Editing FROM or TO switches to a custom range once both dates are valid
  // (From on or before To, nothing in the future).
  const today = todayYmd();
  const changeDate = (field, value) => {
    if (!boxRange) return;
    const next = { ...boxRange, [field]: value };
    if (!next.from || !next.to || next.from > next.to || next.to > today) return;
    if (period === "custom" && custom && next.from === custom.from && next.to === custom.to) return;
    setSections({});
    setCustom(next);
    setBoxRange(next);
    setPeriod("custom");
    replay();
  };
  const refreshNow = () => { replay(); setFreshKey(Date.now()); load(query, true); };

  useEffect(() => {
    load(query);
    const id = setInterval(() => load(query), REFRESH_MS);
    return () => clearInterval(id);
  }, [query, load]);

  const D = (s) => sections[s]?.data;
  const fin = D("finance"), ops = D("operations"), sal = D("sales"), cus = D("customer"),
    ppl = D("people"), bri = D("brigade"), mis = D("missed");

  const allRows = mis?.rows || [];
  const reds = allRows.filter((r) => r.severity === "RED");

  // ---------- headline tiles ----------
  const tiles = [
    fin && { label: "Invoiced", value: fin.invoiced, fmt: money, d: delta(fin.invoiced, fin.invoicedPrev), s: fin.invoiced >= fin.invoicedPrev ? "g" : "a" },
    fin && { label: "Collected", value: fin.collected, fmt: money, d: delta(fin.collected, fin.collectedPrev), s: fin.collected >= fin.collectedPrev ? "g" : "a" },
    fin && { label: "Outstanding", upIsGood: false, value: fin.outstanding, fmt: money, note: "", s: fin.outstanding && fin.over90 / fin.outstanding > 0.5 ? "r" : "a" },
    fin && { label: "90+ days due", upIsGood: false, value: fin.over90, fmt: money, note: fin.outstanding ? `${Math.round((fin.over90 / fin.outstanding) * 100)}% of outstanding` : "", s: !fin.over90 ? "g" : fin.over90 / (fin.outstanding || 1) > 0.25 ? "r" : "a" },
    ops && { label: "Services completed", value: ops.completedPct, fmt: (v) => `${Math.round(v)}%`, d: delta(ops.completedPct, ops.completedPctPrev, true, "pts"), s: band(ops.completedPct, 95, 85) },
    ops && { label: "Missed services", upIsGood: false, value: ops.missed, d: delta(ops.missed, ops.missedPrev, false, "n"), s: !ops.missed ? "g" : ops.missed > ops.missedPrev ? "r" : "a" },
    sal && { label: "Sales pipeline", value: sal.pipeline, fmt: money, note: "open quotations", s: "t" },
    cus && { label: "Open complaints", upIsGood: false, value: cus.openComplaints, d: delta(cus.openComplaints, cus.openComplaintsPrev, false, "n"), s: !cus.openComplaints ? "g" : cus.ages[2].v ? "r" : "a" },
    cus && { label: "Customer satisfaction", value: cus.satisfactionPct, fmt: (v) => `${Math.round(v)}%`, d: delta(cus.satisfactionPct, cus.satisfactionPctPrev, true, "pts"), note: cus.satisfactionPct == null ? "no feedback yet" : `${cus.feedbackCount} responses`, s: band(cus.satisfactionPct, 80, 60) },
    sal && { label: "New leads", value: sal.newLeads, d: delta(sal.newLeads, sal.newLeadsPrev), s: sal.newLeads >= sal.newLeadsPrev ? "g" : "a" },
    sal && { label: "Orders won", value: sal.ordersWon, fmt: money, d: delta(sal.ordersWon, sal.ordersWonPrev), s: sal.ordersWon >= sal.ordersWonPrev ? "g" : "a" },
    ppl && { label: "Staff active today", value: ppl.activeToday, note: `${pctText(ppl.activePct)} of ${n0(ppl.staff)}`, d: delta(ppl.activeToday, ppl.activeYesterday, true, "n"), s: band(ppl.activePct, 95, 85) },
  ];
  const TILE_ORDER = ["Invoiced", "Collected", "Outstanding", "90+ days due", "Services completed", "Missed services", "Open complaints", "Customer satisfaction", "New leads", "Sales pipeline", "Orders won", "Staff active today"];
  const tileFor = (label) => tiles[TILE_ORDER.indexOf(label)];
  const statusWord = { g: "On track", a: "Watch", r: "Act today", t: "Info", n: "No data" };

  // ---------- company pulse ----------
  const collectionRate = fin && fin.invoiced ? Math.min(100, Math.round((fin.collected / fin.invoiced) * 100)) : null;
  const areas = [
    { name: "Collection rate", v: collectionRate, hint: "collected ÷ invoiced" },
    { name: "Services on time", v: ops?.completedPct ?? null, hint: "completed ÷ scheduled" },
    { name: "Lead follow-ups on time", v: sal?.followUpOnTimePct ?? null, hint: "done by due date" },
    { name: "Complaints within SLA", v: cus?.withinSlaPct ?? null, hint: "open under 48 h" },
    { name: "Staff active today", v: ppl?.activePct ?? null, hint: "logged in today" },
  ];
  const scored = areas.filter((a) => a.v != null);
  const health = scored.length ? Math.round(scored.reduce((s, a) => s + a.v, 0) / scored.length) : null;
  const missByModule = (mis?.byModule || []).filter((m) => m.n > 0).sort((x, y) => y.n - x.n).slice(0, 8)
    .map((m) => ({ label: m.module, v: m.n }));

  // ---------- "act today" line ----------
  const actions = [];
  if (fin?.over90) actions.push(`collect ${money(fin.over90)} stuck over 90 days`);
  if (cus?.ages?.[2]?.v) actions.push(`close ${cus.ages[2].v} complaint${cus.ages[2].v > 1 ? "s" : ""} past SLA`);
  if (ops?.missed) actions.push(`rebook ${ops.missed} missed service visit${ops.missed > 1 ? "s" : ""}`);
  if (bri?.findings?.overdue) actions.push(`chase ${bri.findings.overdue} overdue audit issues`);

  const ticker = reds.slice(0, 14);

  const fullScreen = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.();
  };

  // ---------- reusable blocks ----------
  const tickerBlock = mis && (
    <div className={`cod-ticker cod-in-right ${ticker.length ? "" : "calm"}`} style={delay(0.05)}>
      <div className="cod-ticker-label">
        <span className={`cod-dot ${ticker.length ? "cod-pulse" : ""}`} style={{ background: ticker.length ? C.r : C.g }} />
        {ticker.length ? "MISSED NOW" : "ALL CLEAR"}
      </div>
      <div className="cod-ticker-view">
        {ticker.length ? (
          <div className="cod-ticker-track">{[...ticker, ...ticker].map((r, i) => (
            <span key={i}>● <b>{r.customer !== "—" ? r.customer : r.owner}</b> · {r.what}{r.amount != null ? ` · ${money(r.amount)}` : ""} · {r.days ? `${n0(r.days)} d` : "today"}</span>
          ))}</div>
        ) : <span className="cod-ticker-calm">No red items right now.</span>}
      </div>
    </div>
  );

  const tilesBlock = (labels) => (
    <section className="cod-tiles" aria-label="Headline numbers">
      {labels.map((label, i) => {
        const k = tileFor(label);
        return k ? <Tile key={label} k={k} i={i} statusWord={statusWord} /> : <div key={label} className="cod-tile"><div className="cod-skel" style={{ height: 74 }} /></div>;
      })}
    </section>
  );

  const boardBlock = (
    <section className="cod-panel cod-missed cod-in-left" style={{ ...delay(0.3), "--acc": META.missed.acc }}>
      <div className="cod-scan" aria-hidden="true" />
      <div className="cod-panel-head" style={{ marginBottom: 8 }}>
        <h2 style={{ fontSize: 19 }}><Ico id="missed" />Problem board</h2>
        <span className="cod-panel-note">what · customer · who · since when · how big · next step</span>
      </div>
      <ProblemBoard mis={mis} error={sections.missed?.error} fit={one} />
    </section>
  );

  const pulseBlock = (
    <section className="cod-panel cod-pulse cod-in-right" style={{ ...delay(0.35), gap: 18, "--acc": META.overview.acc }}>
      <div className="cod-panel-head" style={{ marginBottom: 0 }}><h2 style={{ fontSize: 19 }}><Ico id="overview" />Company pulse</h2></div>
      <div className="cod-pulse-top">
        <Ring pct={health} size={150} stroke={2.6} color={C[band(health, 80, 60)]} label={`Health score ${health ?? "not available"} out of 100`}>
          <span className="cod-num" style={{ fontSize: 44, lineHeight: 1 }}><Count value={health} /></span>
          <span className="cod-muted" style={{ fontSize: 12, marginTop: 4 }}>out of 100</span>
        </Ring>
        <div className="cod-pulse-bars">
          {areas.map((a, i) => (
            <div key={a.name} data-tip={`${a.name}: ${a.hint}`}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 6 }}>
                <span className="cod-ink2">{a.name}</span>
                <b className="cod-num">{pctText(a.v)}</b>
              </div>
              <div className="cod-track"><div className="cod-gx" style={{ width: `${a.v ?? 0}%`, background: C[band(a.v, 80, 60)], ...delay(0.5 + i * 0.08) }} /></div>
            </div>
          ))}
        </div>
      </div>
      <div>
        <div className="cod-sub" style={{ marginTop: 0 }}>Where the problems are</div>
        {missByModule.length ? <HBars data={missByModule} color={C.r} labelWidth={130} sqrt /> : <Empty text="No problems in any area." />}
      </div>
      <div className="cod-spacer" />
      <div className="cod-act">
        {actions.length ? <><b>Act today:</b> {actions.join(", ")}.</> : <><b>All clear:</b> no urgent action across the company right now.</>}
      </div>
    </section>
  );

  const panel = (id, d, from) => <Panel key={id} id={id} state={sections[DATA_OF[id] || id]} render={BODIES[id]} d={d} from={from} />;

  // The count on each tab: the area's first red number (else amber), the
  // same numbers the area cards used to show; hover lists all of them.
  const tabBadge = (tabId) => {
    let lines = [];
    try {
      if (tabId !== "overview") {
        const data = sections[DATA_OF[tabId] || tabId]?.data;
        if (data) lines = cardLines(tabId, data);
      }
    } catch { lines = []; }
    const bad = lines.filter((x) => x.t === "r" || x.t === "a");
    if (!bad.length) return null;
    const top = bad.find((x) => x.t === "r") || bad[0];
    return { t: top.t, text: String(top.v).split(" · ")[0], tip: bad.map((x) => `${x.l}: ${x.v}`).join(" · ") };
  };

  return (
    <div className={`cod ${theme === "dark" ? "dark" : ""} ${one ? "one" : ""}`} onMouseOver={onTipOver} onMouseLeave={() => setTip(null)}>
      <div className="cod-wrap">
        {/* ---------- header ---------- */}
        <header className="cod-head cod-in-down">
          <div className="cod-brand">
            <button type="button" className="cod-btn cod-back" onClick={() => navigate("/admin")} aria-label="Back to admin" title="Back to admin"><FiArrowLeft size={18} aria-hidden="true" /></button>
            <div className="cod-logo"><FiActivity size={22} aria-hidden="true" /></div>
            <div>
              <h1>Company Overview</h1>
              <p>{boxRange ? rangeText(boxRange) : "loading…"}</p>
            </div>
          </div>
          <div className="cod-controls">
            <div className="cod-seg" role="group" aria-label="Period">
              {PERIODS.map((p) => (
                <button key={p.key} type="button" className={period === p.key ? "on" : ""} aria-pressed={period === p.key} onClick={() => changePeriod(p.key)}>{p.label}</button>
              ))}
            </div>
            <div className="cod-dates">
              <label className="cod-date"><span>From</span>
                <input type="date" value={boxRange?.from || ""} max={boxRange?.to || today} disabled={!boxRange}
                  onChange={(e) => changeDate("from", e.target.value)} aria-label="From date" />
              </label>
              <label className="cod-date"><span>To</span>
                <input type="date" value={boxRange?.to || ""} min={boxRange?.from} max={today} disabled={!boxRange}
                  onChange={(e) => changeDate("to", e.target.value)} aria-label="To date" />
              </label>
            </div>
            <button type="button" className="cod-health" onClick={() => (tab === "overview" ? null : setOverlay("pulse"))}
              style={{ "--hc": C[band(health, 80, 60)] }} title="Company pulse: health of each area"
              aria-label={`Health score ${health ?? "not available"} out of 100. Open company pulse`}>
              <i className="cod-dot" style={{ background: C[band(health, 80, 60)] }} />
              Health <b className="cod-num">{health ?? "—"}</b>
            </button>
            <button type="button" className="cod-btn cod-icon" onClick={toggleTheme} aria-label={theme === "dark" ? "Switch to light mode" : "Switch to night mode"} title={theme === "dark" ? "Light mode" : "Night mode"}>
              {theme === "dark" ? <FiSun aria-hidden="true" /> : <FiMoon aria-hidden="true" />}
            </button>
            <button type="button" className="cod-btn cod-icon" onClick={refreshNow} disabled={loading} aria-label="Refresh now" title="Refresh now">
              <FiRefreshCw aria-hidden="true" className={loading ? "cod-spin" : ""} />
            </button>
            <button type="button" className="cod-btn cod-icon" onClick={fullScreen} aria-label="Full screen" title="Full screen"><FiMaximize aria-hidden="true" /></button>
          </div>
        </header>

        <nav className="cod-tabs cod-in-down" role="tablist" aria-label="Dashboard areas">
          {TABS.map((t) => {
            const b = tabBadge(t.id);
            return (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : ""}
                style={{ "--acc": META[t.icon].acc }} onClick={() => pickTab(t.id)} title={b?.tip || undefined}>
                <Ico id={t.icon} size={13} />{t.label}
                {b && <span className={`cod-tab-badge ${b.t}`} aria-label={b.tip}>{b.text}</span>}
              </button>
            );
          })}
        </nav>

        {tab === "overview" ? (
          <Fragment key={intro}>
            {tickerBlock}
            {tilesBlock(TILE_ORDER)}
            <div className="cod-main">
              {boardBlock}
              {pulseBlock}
            </div>
          </Fragment>
        ) : (
          <div className="cod-tabview" key={`${tab}-${intro}`} role="tabpanel">
            {(TABS.find((t) => t.id === tab)?.panels || []).map((id, i) => (id === "brigadeWork"
              ? <BrigadeWork key={id} query={query} refreshKey={freshKey} />
              : id === "billingGlance" ? <BillingGlance key={id} query={query} refreshKey={freshKey} />
              : id === "salesGlance" ? <SalesGlance key={id} query={query} refreshKey={freshKey} />
              : id === "complaintsGlance" ? <ComplaintsGlance key={id} query={query} refreshKey={freshKey} cus={cus} />
                : panel(id, 0.1 + i * 0.1, "up")))}
          </div>
        )}

        {!one && <div className="cod-foot">Company Overview · live from all modules · cached up to 5 minutes · admin only · {tab === "overview" ? "click an area card for its full details" : "pick a tab above"}</div>}
      </div>
      {overlay && (
        <Overlay onClose={closeOverlay}>
          {overlay === "pulse" ? pulseBlock : panel(overlay, 0, "up")}
        </Overlay>
      )}
      {tip && <div className="cod-tip" role="tooltip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>}
    </div>
  );
}
