// Company Overview Dashboard — admin only.
// One screen, no scrolling: header with the health score, red ticker, a row of
// headline tiles, the Problem board (what · customer · who · since when) and
// the Company pulse beside it. Each area's numbers are on its tab (the tab
// shows a count when something there is red or amber).
// Each section loads from its own endpoint (/api/company-dashboard/:section),
// so a slow or failing section never blocks the rest. Refreshes every hour (or on the Refresh button).
// Small screens (below about 1100×640) fall back to a scrolling page.
// Tabs under the header: Overview is this one-screen page; the other tabs show
// one area's full panels on a scrolling page (Brigade adds projects, POs and
// jobs with a property filter, from /api/company-dashboard/brigade-work).
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  FiActivity, FiAlertTriangle, FiArrowLeft, FiBookOpen, FiBriefcase, FiChevronLeft, FiChevronRight, FiClipboard, FiCreditCard, FiGrid,
  FiLayers, FiMaximize, FiPieChart, FiMoon, FiRefreshCw, FiShield, FiSmile, FiSun, FiTool, FiTrendingUp, FiUsers,
  FiCheck, FiClock, FiPlayCircle, FiSearch, FiUserCheck, FiUserX, FiAlertCircle, FiCalendar,
} from "react-icons/fi";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, PolarAngleAxis, RadialBar, RadialBarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { apiFetch, safeJson } from "../../api";
import "./companyDashboard.css";

const SECTIONS = ["missed", "finance", "collection", "accounts", "operations", "sales", "customer", "brigade", "audits"];
const PERIODS = [
  { key: "today", label: "Today" },
  { key: "week", label: "Week" },
  { key: "month", label: "This month" },
  { key: "quarter", label: "Quarter" },
];
const REFRESH_MS = 60 * 60 * 1000; // auto-refresh once an hour; the Refresh button loads fresh data any time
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
function Tile({ k, i, statusWord, onOpen }) {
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
    <div className={`cod-tile cod-3d cod-in-left ${k.s === "r" ? "alert" : ""}${onOpen ? " cod-tile-link" : ""}`} style={{ ...delay(0.12 + i * 0.06), "--sc": C[k.s] }}
      {...(onOpen ? { role: "button", tabIndex: 0, title: `Open the details of ${k.label.toLowerCase()}`, onClick: onOpen, onKeyDown: (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen()) } : {})}>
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
  operations: { title: "Operations", icon: FiTool, acc: "var(--blue)" },
  opsDetail: { title: "Operations team", icon: FiTool, acc: "var(--blue)" },
  sales: { title: "Sales and growth", icon: FiTrendingUp, acc: "var(--violet)" },
  customer: { title: "Complaints & Feedback", icon: FiSmile, acc: "var(--amber)" },
  people: { title: "Technicians & supervisors", icon: FiUsers, acc: "var(--green)" },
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
function SplitBar({ parts, height = 14, onPick, picked = null, fmt = money }) {
  const total = parts.reduce((s, p) => s + p.v, 0);
  return (
    <div className={`cod-split ${onPick ? "pick" : ""}`} style={{ height }}>
      {total > 0 && parts.map((p, i) => p.v > 0 && (
        <div key={p.label} className={`cod-gx ${picked === i ? "on" : picked != null ? "dim" : ""}`}
          data-tip={`${p.label}: ${fmt(p.v)}${onPick ? " · click for customers" : ""}`}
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

// Number tiles that open the list behind them, right under the tiles (click again or ✕ to close).
// tiles: [{ id, label, value, sub, color, tip, list?: { title, cols, rows, render, empty } }].
// A tile without a list (older server) stays a plain box.
function TileLists({ cls = "cod-mini", style, tiles }) {
  const [open, setOpen] = useState(null);
  const ref = useRef(null);
  const cur = tiles.find((t) => t && t.id === open && t.list);
  const toggle = (id) => {
    setOpen((o) => (o === id ? null : id));
    requestAnimationFrame(() => ref.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  };
  return <>
    <div className={cls} style={style}>
      {tiles.filter(Boolean).map((t) => {
        const inner = <>{t.label}<b style={t.color ? { color: t.color } : undefined}>{t.value}</b>{t.sub && <span className="cod-box-sub">{t.sub}</span>}</>;
        return t.list
          ? <button key={t.id} type="button" className={`cod-box cod-boxbtn ${open === t.id ? "on" : ""}`} aria-expanded={open === t.id}
              data-tip={`${t.tip ? `${t.tip}. ` : ""}Click to see the list`} onClick={() => toggle(t.id)}>{inner}</button>
          : <div key={t.id} className="cod-box" data-tip={t.tip}>{inner}</div>;
      })}
    </div>
    <div ref={ref} style={{ scrollMarginTop: 12 }}>
      {cur && (
        <div className="cod-names cod-tlist cod-rise">
          <div className="cod-names-head">
            <b>{cur.list.title} · {n0(cur.list.rows.length)}</b>
            <button type="button" className="cod-names-x" onClick={() => setOpen(null)} aria-label="Close list">✕</button>
          </div>
          <BwTable key={cur.id} empty={cur.list.empty} cols={cur.list.cols} rows={cur.list.rows} render={cur.list.render} />
        </div>
      )}
    </div>
  </>;
}
const daysTone = (d) => (d > 90 ? C.r : d > 30 ? C.a : "var(--ink)");

function CollectionMain({ c }) {
  const [chaseBy, setChaseBy] = useState("amount");
  const [ageOpen, setAgeOpen] = useState(null);
  const buckets = buildBuckets(c.ageing);
  // ageOpen: { key, host } — host is the dashboard root the pop-up renders into.
  const openB = ageOpen && buckets.find((b) => b.key === ageOpen.key);
  const closeAge = useCallback(() => setAgeOpen(null), []);
  const raised = c.invoiceStatus.reduce((s, x) => s + x.n, 0);
  const chase = c.chase[chaseBy];
  const L = c.lists || {};
  const overdueRows = L.owing && L.owing.filter((x) => x.odN > 0).sort((a, b) => b.odV - a.odV);
  return <>
    <TileLists cls="cod-mini three" tiles={[
      { id: "collected", label: "Collected", value: money(c.collected), color: C.g, sub: `${n0(c.payments)} payments`, tip: "Payments received in the selected period",
        list: L.payments && { title: "Payments received", empty: "No payments in this period.", rows: L.payments,
          cols: [{ l: "Date", w: "90px" }, { l: "Customer", w: "minmax(0, 2fr)" }, { l: "Amount" }, { l: "Entered by", w: "minmax(0, 1.2fr)" }],
          render: (r) => <><span>{dmy(r.d)}</span><span className="cod-ellip" style={{ fontWeight: 500 }} title={r.customer}>{r.customer}</span>
            <span className="cod-num" style={{ color: C.g }}>{money(r.v)}</span><span className="cod-ellip">{r.by}</span></> } },
      { id: "outstanding", label: "Outstanding", value: money(c.outstanding), sub: `${n0(c.openInvoices)} invoices · ${n0(c.owingCustomers)} customers`, tip: "Everything still to be collected, as of today",
        list: L.owing && { title: "Customers still owing", empty: "Nothing outstanding.", rows: L.owing,
          cols: [{ l: "Customer", w: "minmax(0, 2fr)" }, { l: "Invoices" }, { l: "Outstanding" }, { l: "Of it overdue" }, { l: "Oldest" }],
          render: (r) => <><span className="cod-ellip" style={{ fontWeight: 500 }} title={r.name}>{r.name}</span><span className="cod-num">{n0(r.n)}</span>
            <span className="cod-num">{money(r.v)}</span><span className="cod-num" style={{ color: r.odV ? C.r : "var(--muted)" }}>{r.odV ? money(r.odV) : "—"}</span>
            <span className="cod-num" style={{ color: daysTone(r.oldest) }}>{r.oldest > 0 ? `${n0(r.oldest)} d` : "not due"}</span></> } },
      { id: "overdue", label: "Overdue", value: money(c.overdue?.v), color: c.overdue?.v ? C.r : C.g, sub: `${n0(c.overdue?.n)} invoices · ${n0(c.overdue?.customers)} customers`, tip: "Unpaid invoices past their due date, as of today",
        list: overdueRows && { title: "Customers with overdue invoices", empty: "Nothing overdue.", rows: overdueRows,
          cols: [{ l: "Customer", w: "minmax(0, 2fr)" }, { l: "Overdue invoices" }, { l: "Overdue amount" }, { l: "Oldest" }],
          render: (r) => <><span className="cod-ellip" style={{ fontWeight: 500 }} title={r.name}>{r.name}</span><span className="cod-num">{n0(r.odN)}</span>
            <span className="cod-num" style={{ color: C.r }}>{money(r.odV)}</span>
            <span className="cod-num" style={{ color: daysTone(r.oldest) }}>{n0(r.oldest)} d</span></> } },
    ]} />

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

// Billed vs received per customer: two bars each, on one scale (the biggest amount of the five).
function BillRecvBars({ data }) {
  const max = Math.max(1, ...data.flatMap((x) => [x.billed, x.received]));
  const w = (v) => `${v ? Math.max(2, (v / max) * 100) : 0}%`;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {data.map((x, i) => (
        <div key={x.name} className="cod-barline" data-tip={`${x.name}: billed ${money(x.billed)} · received ${money(x.received)}`}>
          <span className="cod-ellip" style={{ width: 150 }}>{x.name}</span>
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 3 }}>
            <div className="cod-track" style={{ height: 7 }}><div className="cod-gx" style={{ width: w(x.billed), background: C.b, ...delay(0.6 + i * 0.07) }} /></div>
            <div className="cod-track" style={{ height: 7 }}><div className="cod-gx" style={{ width: w(x.received), background: C.g, ...delay(0.65 + i * 0.07) }} /></div>
          </div>
          <span style={{ minWidth: 92, textAlign: "right", display: "flex", flexDirection: "column", lineHeight: 1.15 }}>
            <b style={{ color: C.b }}>{money(x.billed)}</b>
            <b style={{ color: C.g }}>{money(x.received)}</b>
          </span>
        </div>
      ))}
    </div>
  );
}

// Tax and books: billed vs received with the top customers, then month-end and alerts.
function TaxBooks({ a, prevMonth, open, onToggle, rows }) {
  const br = a.billRecv || { billed: 0, received: 0, invoices: 0, payments: 0 };
  const top = (a.lists?.billRecv || []).slice(0, 5);
  const canTds = !!(top.length && onToggle);
  const canLate = !!(a.lateAlerts && rows.late?.length && onToggle);
  return (
    <div className="cod-tax">
      <div className="cod-tax-tds">
        <button type="button" className={`cod-tax-head ${open === "tds" ? "on" : ""}`} disabled={!canTds} onClick={canTds ? () => onToggle("tds") : undefined}
          data-tip="Billed: invoices dated in this period. Received: payments posted in this period." aria-expanded={canTds ? open === "tds" : undefined}>
          <span className="cod-tax-cap">Billed vs received · this period</span>
          <b className="cod-num"><span style={{ color: C.b }}>{money(br.billed)}</span> <span className="cod-muted">billed</span> · <span style={{ color: C.g }}>{money(br.received)}</span> <span className="cod-muted">received</span></b>
          <span className="cod-muted">{n0(br.invoices)} invoice{br.invoices === 1 ? "" : "s"} · {n0(br.payments)} payment{br.payments === 1 ? "" : "s"}{canTds ? (open === "tds" ? " ▴" : " · all customers ▾") : ""}</span>
        </button>
        {top.length ? <BillRecvBars data={top} />
          : <Empty text="No invoices or payments in this period." />}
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
    tds: L.billRecv?.map((x) => ({ name: x.name, info: `billed ${money(x.billed)} · received ${money(x.received)}`, tone: x.received >= x.billed ? "" : "warn" })),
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
  posExpiring: "POs expiring in 15 days", paused: "Paused contracts", poMissing: "PO needed, no valid PO", tds: "Billed vs received by customer (this period)", late: "Late-billing alerts (30 days)",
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

// Operations: services over the chosen dates (per day, week or month), by how they stand.
const OPS_SERIES = [
  { k: "on_time", label: "Done on time", color: C.g },
  { k: "late", label: "Done late", color: C.t },
  { k: "in_progress", label: "In progress", color: C.b },
  { k: "upcoming", label: "Upcoming", color: C.n },
  { k: "missed", label: "Missed", color: C.r },
];
const OPS_UNIT = { day: "per day", week: "per week", month: "per month" };
const opsTick = (unit, today) => (b) => (unit === "month" ? MONTHS[Number(b.d.slice(5, 7)) - 1]
  : unit === "week" ? dayMonth(b.from) : b.d === today ? "Today" : dayLabel(b.d));
const opsWhen = (unit, b) => (unit === "month" ? `${MONTHS[Number(b.d.slice(5, 7)) - 1]} ${b.d.slice(0, 4)}`
  : unit === "week" ? `${dayMonth(b.from)} – ${dayMonth(b.to)}` : `${dayMonth(b.d)} ${b.d.slice(0, 4)}`);

function OpsTip({ active, payload, unit }) {
  if (!active || !payload?.length) return null;
  const b = payload[0].payload;
  return (
    <div className="cod-ops-tip">
      <b>{opsWhen(unit, b)}</b>
      {OPS_SERIES.map((s) => <span key={s.k}><i style={{ background: s.color }} />{s.label}<em>{n0(b[s.k])}</em></span>)}
      <span className="tot">Services<em>{n0(b.total)}</em></span>
    </div>
  );
}

// Chart types for the Operations panel; the choice is kept in this browser.
const OPS_CHARTS = [["bars3d", "3D Bars"], ["area", "3D Area"], ["lines", "Glow lines"], ["share", "3D Share %"], ["donut", "3D Donut"], ["radial", "Radial"], ["heat", "Heatmap"]];
const OPS_CHART_KEY = "cod-ops-chart";
const OPS_DEPTH = 9; // how far the 3D bars stand out (px)

// A bar segment drawn as a block: front face, a lit top and a shaded right side.
function Bar3D({ x, y, width, height, fill }) {
  if (!height || height <= 0 || !width) return null;
  const d = Math.min(OPS_DEPTH, width * 0.28);
  const side = `${x + width},${y} ${x + width + d},${y - d} ${x + width + d},${y + height - d} ${x + width},${y + height}`;
  const top = `${x},${y} ${x + d},${y - d} ${x + width + d},${y - d} ${x + width},${y}`;
  return (
    <g>
      <polygon points={side} fill={fill} />
      <polygon points={side} fill="#000" fillOpacity={0.28} />
      <rect x={x} y={y} width={width} height={height} fill={fill} />
      <rect x={x} y={y} width={width} height={height} fill="url(#ops-shine)" />
      <polygon points={top} fill={fill} />
      <polygon points={top} fill="#fff" fillOpacity={0.3} />
    </g>
  );
}
const OpsShine = () => (
  <defs>
    <linearGradient id="ops-shine" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stopColor="#fff" stopOpacity={0.05} />
      <stop offset="35%" stopColor="#fff" stopOpacity={0.28} />
      <stop offset="100%" stopColor="#000" stopOpacity={0.12} />
    </linearGradient>
  </defs>
);

// Points of an annular sector on a tilted (elliptical) ring, from angle a0 to a1 (radians).
function ringSector(cx, cy, R, r, tilt, a0, a1) {
  const n = Math.max(2, Math.ceil(((a1 - a0) / (Math.PI * 2)) * 72));
  const pts = [];
  for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; pts.push(`${cx + R * Math.cos(a)},${cy + R * tilt * Math.sin(a)}`); }
  for (let i = n; i >= 0; i--) { const a = a0 + ((a1 - a0) * i) / n; pts.push(`${cx + r * Math.cos(a)},${cy + r * tilt * Math.sin(a)}`); }
  return pts.join(" ");
}

// A donut tilted back with real thickness: the ring is drawn layer by layer, darker underneath.
function Donut3D({ parts, total }) {
  const [hover, setHover] = useState(null);
  const W = 300, H = 250, cx = W / 2, cy = 96, R = 122, r = 70, tilt = 0.52, thick = 22;
  // Each slice starts where the ones before it end (from 12 o'clock, clockwise).
  const angle = (v) => -Math.PI / 2 + (v / total) * Math.PI * 2;
  const slices = parts.map((p, i) => {
    const before = parts.slice(0, i).reduce((s, x) => s + x.value, 0);
    return { ...p, a0: angle(before), a1: angle(before + p.value) };
  });
  const gap = slices.length > 1 ? 0.025 : 0;
  const shown = hover != null ? slices[hover] : null;
  return (
    <div className="cod-ops-donut3d">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" role="img" aria-label="Services by status">
        <ellipse cx={cx} cy={cy + thick + 14} rx={R * 0.95} ry={R * tilt * 0.55} fill="#0f172a" opacity={0.1} />
        {Array.from({ length: thick }, (_, i) => thick - i).map((dy) => (
          <g key={dy}>
            {slices.map((s) => <polygon key={s.name} points={ringSector(cx, cy + dy, R, r, tilt, s.a0 + gap, s.a1 - gap)} fill={s.color} />)}
            {slices.map((s) => <polygon key={`d${s.name}`} points={ringSector(cx, cy + dy, R, r, tilt, s.a0 + gap, s.a1 - gap)} fill="#000" fillOpacity={0.2 + (dy / thick) * 0.18} />)}
          </g>
        ))}
        {slices.map((s, i) => (
          <g key={`t${s.name}`} className="cod-ops-slice" data-tip={`${s.name}: ${n0(s.value)} (${Math.round((s.value / total) * 100)}%)`}
            onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
            style={{ transform: hover === i ? "translateY(-6px)" : "none" }}>
            <polygon points={ringSector(cx, cy, R, r, tilt, s.a0 + gap, s.a1 - gap)} fill={s.color} />
            <polygon points={ringSector(cx, cy, R, r, tilt, s.a0 + gap, s.a1 - gap)} fill="url(#ops-donut-gloss)" />
          </g>
        ))}
        <defs>
          <linearGradient id="ops-donut-gloss" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#fff" stopOpacity={0.35} />
            <stop offset="60%" stopColor="#fff" stopOpacity={0.04} />
            <stop offset="100%" stopColor="#000" stopOpacity={0.08} />
          </linearGradient>
        </defs>
        <text x={cx} y={cy + 8} textAnchor="middle" className="cod-ops-d3-num">{n0(shown ? shown.value : total)}</text>
        <text x={cx} y={cy + 25} textAnchor="middle" className="cod-ops-d3-cap">{shown ? shown.name : "services"}</text>
      </svg>
    </div>
  );
}

// Concentric rings, one per status, each filled to its share of all services.
function OpsRadial({ t }) {
  const rows = OPS_SERIES.map((s) => ({ name: s.label, value: t[s.k], pct: t.total ? (t[s.k] / t.total) * 100 : 0, fill: s.color })).reverse();
  return (
    <div className="cod-ops-radial">
      <div className="cod-ops-radial-chart">
        <ResponsiveContainer width="100%" height="100%">
          <RadialBarChart data={rows} innerRadius="28%" outerRadius="100%" startAngle={90} endAngle={-270} barSize={13}>
            <PolarAngleAxis type="number" domain={[0, 100]} tick={false} axisLine={false} />
            <RadialBar dataKey="pct" background={{ fill: "var(--track)" }} cornerRadius={8} animationDuration={1100} style={{ filter: "drop-shadow(0 2px 3px rgba(15,23,42,.25))" }} />
            <Tooltip formatter={(v, _n, p) => [`${n0(p.payload.value)} · ${Math.round(v)}%`, p.payload.name]} />
          </RadialBarChart>
        </ResponsiveContainer>
      </div>
      <div className="cod-ops-radial-keys">
        {rows.slice().reverse().map((x) => (
          <div key={x.name}><i style={{ background: x.fill }} /><span>{x.name}</span><b>{n0(x.value)}</b><em>{Math.round(x.pct)}%</em></div>
        ))}
      </div>
    </div>
  );
}

// Rows = statuses, columns = days / weeks / months; a deeper tile means more services.
function OpsHeat({ data, unit }) {
  const max = Math.max(1, ...data.flatMap((b) => OPS_SERIES.map((s) => b[s.k])));
  const cols = { gridTemplateColumns: `120px repeat(${data.length}, minmax(18px, 1fr))` };
  return (
    <div className="cod-ops-heat">
      {OPS_SERIES.map((s) => (
        <div key={s.k} className="cod-ops-heat-row" style={cols}>
          <span className="cod-ops-heat-name"><i style={{ background: s.color }} />{s.label}</span>
          {data.map((b, i) => {
            const v = b[s.k];
            return (
              <div key={b.d} className="cod-ops-heat-cell" data-tip={`${opsWhen(unit, b)} · ${s.label}: ${n0(v)}`}
                style={{ "--c": s.color, "--a": v ? 0.25 + (v / max) * 0.75 : 0, ...delay(0.2 + i * 0.015) }}>
                {v > 0 && data.length <= 31 ? v : ""}
              </div>
            );
          })}
        </div>
      ))}
      <div className="cod-ops-heat-row axis" style={cols}>
        <span />
        {data.map((b, i) => <span key={b.d}>{data.length <= 16 || i % Math.ceil(data.length / 16) === 0 ? b.x : ""}</span>)}
      </div>
    </div>
  );
}

function OpsTrend({ o }) {
  const [kind, setKind] = useState(() => {
    const saved = localStorage.getItem(OPS_CHART_KEY);
    return OPS_CHARTS.some(([k]) => k === saved) ? saved : "bars3d";
  });
  const pick = (k) => { setKind(k); localStorage.setItem(OPS_CHART_KEY, k); };
  const unit = o.trendUnit;
  const t = o.trendTotals;
  const data = o.trend.map((b) => ({ ...b, x: opsTick(unit, todayYmd())(b) }));
  const few = data.length < 4;
  const common = { data, margin: { top: 16, right: 16, left: -18, bottom: 0 } };
  const axes = (percent = false) => <>
    <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4" />
    <XAxis dataKey="x" tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 11 }} interval="preserveStartEnd" minTickGap={8} />
    {percent
      ? <YAxis domain={[0, 1]} ticks={[0, 0.25, 0.5, 0.75, 1]} tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 11 }} width={58}
        tickFormatter={(v) => `${Math.round(v * 100)}%`} />
      : <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 11 }} width={40} />}
    <Tooltip content={<OpsTip unit={unit} />} cursor={{ fill: "var(--track)", fillOpacity: 0.45 }} />
  </>;
  const bars3d = (percent) => (
    <BarChart {...common} stackOffset={percent ? "expand" : undefined} barCategoryGap={few ? "34%" : "24%"}>
      <OpsShine />
      {axes(percent)}
      {OPS_SERIES.map((s) => <Bar key={s.k} dataKey={s.k} stackId="a" fill={s.color} maxBarSize={64} shape={<Bar3D />} animationDuration={800} />)}
    </BarChart>
  );

  let chart;
  let custom = false;
  if (!t.total) { chart = <Empty text="No services dated in this period." />; custom = true; }
  else if (kind === "donut") {
    custom = true;
    chart = <Donut3D total={t.total} parts={OPS_SERIES.map((s) => ({ name: s.label, value: t[s.k], color: s.color })).filter((p) => p.value > 0)} />;
  } else if (kind === "radial") { custom = true; chart = <OpsRadial t={t} />; }
  else if (kind === "heat") { custom = true; chart = <OpsHeat data={data} unit={unit} />; }
  else if (kind === "share") chart = bars3d(true);
  else if (kind === "bars3d" || few) chart = bars3d(false);
  else if (kind === "lines") {
    chart = (
      <LineChart {...common}>
        {axes()}
        {/* A status with nothing in the period stays off the chart (its line would just glow along zero). */}
        {OPS_SERIES.filter((s) => t[s.k] > 0).map((s) => <Line key={s.k} type={unit === "day" ? "linear" : "monotone"} dataKey={s.k} stroke={s.color} strokeWidth={2.6}
          style={{ filter: `drop-shadow(0 3px 5px ${s.color})` }}
          dot={data.length <= 31 ? { r: 3, strokeWidth: 2, stroke: "var(--panel)", fill: s.color } : false} activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--panel)" }} animationDuration={900} />)}
      </LineChart>
    );
  } else {
    chart = (
      <AreaChart {...common}>
        <defs>
          {OPS_SERIES.map((s) => (
            <linearGradient key={s.k} id={`ops-${s.k}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity={0.95} />
              <stop offset="100%" stopColor={s.color} stopOpacity={0.45} />
            </linearGradient>
          ))}
        </defs>
        {axes()}
        {/* Each layer casts a shadow up and to the right, so the stack reads as raised bands. */}
        {OPS_SERIES.map((s) => <Area key={s.k} type={unit === "day" ? "linear" : "monotone"} dataKey={s.k} stackId="a" stroke={s.color} strokeWidth={1.8}
          fill={`url(#ops-${s.k})`} style={{ filter: "drop-shadow(5px -4px 3px rgba(15, 23, 42, .28))" }}
          activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--panel)" }} isAnimationActive animationDuration={900} />)}
      </AreaChart>
    );
  }

  return <>
    <div className="cod-ops2-top">
      <div className="cod-ops2-legend">
        {OPS_SERIES.map((s) => <span key={s.k}><i style={{ background: s.color }} />{s.label}<b>{n0(t[s.k])}</b></span>)}
      </div>
      <div className="cod-mini-seg cod-ops-kinds" role="group" aria-label="Chart type">
        {OPS_CHARTS.map(([k, l]) => (
          <button key={k} type="button" className={kind === k ? "on" : ""} aria-pressed={kind === k} onClick={() => pick(k)}>{l}</button>
        ))}
      </div>
    </div>
    {custom ? <div className="cod-ops-custom" key={kind}>{chart}</div>
      : <div className="cod-ops-chart" key={kind}><ResponsiveContainer width="100%" height="100%">{chart}</ResponsiveContainer></div>}
  </>;
}

function operationsBody(o) {
  const t = o.trendTotals;
  const done = t.on_time + t.late;
  const due = t.total - t.upcoming; // services whose date has come
  const donePct = due ? (done / due) * 100 : null;
  const onTimePct = done ? (t.on_time / done) * 100 : null;
  return {
    note: `${n0(t.total)} services · ${OPS_UNIT[o.trendUnit]}`,
    main: <div className="cod-ops2">
      <div className="cod-ops2-chart">
        <OpsTrend o={o} />
      </div>
      <div className="cod-ops2-side">
        <div className="cod-ops2-rings">
          <div>
            <Ring pct={donePct} color={C[band(donePct, 95, 85)]} label="Services done" size={104}>
              <span className="cod-num" style={{ fontSize: 22 }}>{pctText(donePct)}</span>
              <span className="cod-muted" style={{ fontSize: 10.5 }}>done</span>
            </Ring>
            <small>{n0(done)} of {n0(due)} due</small>
          </div>
          <div>
            <Ring pct={onTimePct} color={C[band(onTimePct, 95, 85)]} label="Done on time" size={104}>
              <span className="cod-num" style={{ fontSize: 22 }}>{pctText(onTimePct)}</span>
              <span className="cod-muted" style={{ fontSize: 10.5 }}>on time</span>
            </Ring>
            <small>{n0(t.on_time)} on the day</small>
          </div>
        </div>
        <div className="cod-ops2-split">
          <SplitBar parts={OPS_SERIES.map((s) => ({ label: s.label, v: t[s.k], color: s.color }))} height={12} fmt={n0} />
          {OPS_SERIES.map((s) => (
            <div key={s.k} className="cod-ops2-row">
              <span><i style={{ background: s.color }} />{s.label}</span>
              <b>{n0(t[s.k])}</b>
              <em>{t.total ? `${Math.round((t[s.k] / t.total) * 100)}%` : "—"}</em>
            </div>
          ))}
        </div>
      </div>
    </div>,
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
      <TileLists style={{ marginTop: 16 }} tiles={[
        { id: "visits", label: "Sales visits today", value: `${s.visitsToday.done} of ${s.visitsToday.planned}`, tip: "Checked in / planned for today",
          list: s.lists?.visits && { title: "Sales visits today", empty: "No sales visits planned today.", rows: s.lists.visits,
            cols: [{ l: "Time", w: "60px" }, { l: "Lead", w: "minmax(0, 2fr)" }, { l: "Salesperson", w: "minmax(0, 1.3fr)" }, { l: "Type" }, { l: "Checked in" }],
            render: (r) => <><span className="cod-num">{r.t}</span><span className="cod-ellip" style={{ fontWeight: 500 }} title={r.lead}>{r.lead}</span>
              <span className="cod-ellip">{r.person}</span><span className="cod-ellip">{titleCase(String(r.type || "").replace(/_/g, " "))}</span>
              <span style={{ color: r.checkIn ? C.g : C.a, fontWeight: 600 }}>{r.checkIn ? `at ${r.checkIn}` : "Not yet"}</span></> } },
        { id: "won", label: "Orders won", value: `${s.ordersWonCount} · ${money(s.ordersWon)}`, color: C.g, tip: "Leads converted in the selected period",
          list: s.lists?.won && { title: "Orders won", empty: "No orders won in this period.", rows: s.lists.won,
            cols: [{ l: "Date", w: "90px" }, { l: "Lead", w: "minmax(0, 2fr)" }, { l: "Salesperson", w: "minmax(0, 1.3fr)" }, { l: "Value" }],
            render: (r) => <><span>{dmy(r.d)}</span><span className="cod-ellip" style={{ fontWeight: 500 }} title={r.lead}>{r.lead}</span>
              <span className="cod-ellip">{r.person}</span><span className="cod-num" style={{ color: C.g }}>{money(r.v)}</span></> } },
      ]} />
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

// Complaints: open complaints ranked by age. The card shows the 5 oldest; "View all" opens every
// one in a pop-up (search, age filter, 15 a page).
const ageTone = (hours) => (hours >= 24 * 14 ? "r" : hours >= 48 ? "a" : "g");
function AgeRow({ o, rank, max }) {
  const days = Math.floor(o.hours / 24);
  return (
    <li className={`cod-age tone-${ageTone(o.hours)}`}>
      <span className="cod-age-rank">{rank}</span>
      <div className="cod-age-main">
        <b className="cod-ellip" title={o.company || "Complaint"}>{o.company || "Complaint"}</b>
        <span className="cod-ellip" title={o.title}>{o.title || "—"}</span>
        <span className="cod-age-track"><i style={{ width: `${Math.max(4, (o.hours / max) * 100)}%` }} /></span>
      </div>
      <span className="cod-age-days"><b className="cod-num">{days || n0(o.hours)}</b><small>{days ? (days === 1 ? "day" : "days") : "hours"}</small></span>
    </li>
  );
}
const PREVIEW = 5;
function OldestComplaints({ rows }) {
  const [host, setHost] = useState(null);
  if (!rows.length) return <Empty text="No open complaints." />;
  const max = Math.max(1, ...rows.map((x) => x.hours));
  const bands = [["r", "14+ days"], ["a", "2–14 days"], ["g", "Under 2 days"]].map(([k, l]) => ({ k, l, n: rows.filter((x) => ageTone(x.hours) === k).length }));
  return <>
    <div className="cod-agebands">
      {bands.map((b) => <span key={b.k} className={`cod-ageband tone-${b.k}`}><b className="cod-num">{n0(b.n)}</b>{b.l}</span>)}
    </div>
    <ol className="cod-age-list">{rows.slice(0, PREVIEW).map((o, i) => <AgeRow key={i} o={o} rank={i + 1} max={max} />)}</ol>
    <ViewAll n={rows.length} onOpen={(e) => setHost(e.currentTarget.closest(".cod"))} />
    {host && (
      <ListPopup host={host} onClose={() => setHost(null)} title="Open complaints" sub="longest waiting first" rows={rows.map((o, i) => ({ ...o, rank: i + 1 }))}
        filters={[["all", "All"], ...bands.map((b) => [b.k, `${b.l} · ${b.n}`])]} pick={(o, f) => f === "all" || ageTone(o.hours) === f}
        search={(o) => `${o.company || ""} ${o.title || ""}`}
        render={(list) => <ol className="cod-age-list">{list.map((o) => <AgeRow key={o.rank} o={o} rank={o.rank} max={max} />)}</ol>} />
    )}
  </>;
}

// Complaints: feedback issues, newest first. The card shows a closed/pending split and the 5 latest;
// "View all" opens every one in a pop-up (search, status filter, 15 a page).
function IssueRow({ n }) {
  const done = n.status === "CLOSED";
  return (
    <li className={`cod-issue ${done ? "ok" : "bad"}`}>
      <span className="cod-issue-ico" aria-hidden="true">{done ? <FiCheck /> : <FiClock />}</span>
      <div className="cod-issue-main">
        <b className="cod-ellip" title={n.company}>{n.company}</b>
        <span className="cod-issue-txt" title={n.issue}>{n.issue || "—"}</span>
      </div>
      <div className="cod-issue-side">
        <span className={`cod-pill ${done ? "good" : "bad"}`}>{done ? "Closed" : "Pending"}</span>
        {n.d && <small className="cod-muted"><FiCalendar aria-hidden="true" /> {dmy(n.d)}</small>}
      </div>
    </li>
  );
}
function FeedbackTimeline({ rows }) {
  const [host, setHost] = useState(null);
  if (!rows.length) return <Empty text="No feedback issues raised." />;
  const closed = rows.filter((n) => n.status === "CLOSED").length;
  const pending = rows.length - closed;
  return <>
    <div className="cod-agebands">
      <span className="cod-ageband tone-r"><b className="cod-num">{n0(pending)}</b>Pending</span>
      <span className="cod-ageband tone-g"><b className="cod-num">{n0(closed)}</b>Closed</span>
    </div>
    <ul className="cod-issues">{rows.slice(0, PREVIEW).map((n, i) => <IssueRow key={i} n={n} />)}</ul>
    <ViewAll n={rows.length} onOpen={(e) => setHost(e.currentTarget.closest(".cod"))} />
    {host && (
      <ListPopup host={host} onClose={() => setHost(null)} title="Feedback issues" sub="newest first" rows={rows}
        filters={[["all", "All"], ["PENDING", `Pending · ${pending}`], ["CLOSED", `Closed · ${closed}`]]}
        pick={(n, f) => f === "all" || (f === "CLOSED" ? n.status === "CLOSED" : n.status !== "CLOSED")}
        search={(n) => `${n.company || ""} ${n.issue || ""}`}
        render={(list) => <ul className="cod-issues">{list.map((n, i) => <IssueRow key={i} n={n} />)}</ul>} />
    )}
  </>;
}

function ViewAll({ n, onOpen }) {
  if (n <= PREVIEW) return null;
  return <button type="button" className="cod-viewall" onClick={onOpen}>View all {n0(n)} <FiChevronRight aria-hidden="true" /></button>;
}

// A pop-up with a whole list: search, filter chips and 15 a page.
function ListPopup({ host, onClose, title, sub, rows, filters, pick, search, render }) {
  const [q, setQ] = useState("");
  const [f, setF] = useState("all");
  const term = q.trim().toLowerCase();
  const list = rows.filter((r) => pick(r, f) && (!term || search(r).toLowerCase().includes(term)));
  const { shown, pager } = usePaged(list);
  return (
    <Overlay onClose={onClose} host={host} className="cod-overlay-age" label={title}>
      <section className="cod-panel cod-listpop">
        <div className="cod-listpop-head"><h3>{title}</h3><span className="cod-muted">{n0(rows.length)} · {sub}</span></div>
        <div className="cod-listpop-tools">
          <label className="cod-listpop-search"><FiSearch aria-hidden="true" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search customer or text…" aria-label="Search" autoFocus />
          </label>
          <div className="cod-mini-seg" role="group" aria-label="Filter">
            {filters.map(([k, l]) => <button key={k} type="button" className={f === k ? "on" : ""} aria-pressed={f === k} onClick={() => setF(k)}>{l}</button>)}
          </div>
        </div>
        {list.length ? <>{render(shown)}{pager}</> : <Empty text="Nothing matches." />}
      </section>
    </Overlay>
  );
}

// ---------- small charts for the Complaints, People and Customers sections ----------
const PAL = [C.t, "var(--cat1)", C.a, "var(--cat3)", C.r, C.g, C.s, C.n];
const slices = (rows, colors = PAL) => rows.map((x, i) => ({ key: `${x.label}-${i}`, label: x.label, n: x.v, color: x.color || colors[i % colors.length] }));

function ChartTip({ active, payload, label, fmt = n0 }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="cod-ops-tip">
      <b>{payload[0].payload.full || label}</b>
      {payload.map((p) => <span key={p.dataKey}><i style={{ background: p.color || p.fill }} />{p.name}<em>{fmt(p.value)}</em></span>)}
    </div>
  );
}

// Column (or, with horizontal, bar) chart: data [{ x, full?, ...values }], series [{ k, label, color }].
function MiniBars({ data, series, height = 190, horizontal = false, stacked = false, fmt = n0, empty = "No data yet." }) {
  if (!data?.length || data.every((d) => series.every((s) => !d[s.k]))) return <Empty text={empty} />;
  const tick = { fill: "var(--muted)", fontSize: 11 };
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <BarChart data={data} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: 8, right: 16, left: horizontal ? 4 : -16, bottom: 0 }} barCategoryGap="22%">
          <CartesianGrid vertical={horizontal} horizontal={!horizontal} stroke="var(--line)" strokeDasharray="3 4" />
          {horizontal ? <>
            <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} tick={tick} tickFormatter={fmt} />
            <YAxis type="category" dataKey="x" tickLine={false} axisLine={false} tick={tick} width={120} />
          </> : <>
            <XAxis dataKey="x" tickLine={false} axisLine={false} tick={tick} interval={0} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={tick} width={44} tickFormatter={fmt} />
          </>}
          <Tooltip content={<ChartTip fmt={fmt} />} cursor={{ fill: "var(--track)", fillOpacity: 0.45 }} />
          {series.map((sr, i) => (
            <Bar key={sr.k} dataKey={sr.k} name={sr.label} fill={sr.color} stackId={stacked ? "a" : undefined} maxBarSize={horizontal ? 18 : 42}
              radius={stacked && i < series.length - 1 ? 0 : horizontal ? [0, 6, 6, 0] : [6, 6, 0, 0]} animationDuration={800} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
const short = (t, n = 16) => (t && t.length > n ? `${t.slice(0, n - 1)}…` : t || "—");

function ChartCard({ title, sub, children }) {
  return (
    <div className="cod-donut">
      <div className="cod-donut-title">{title}{sub && <span className="cod-muted" style={{ fontWeight: 400 }}> · {sub}</span>}</div>
      {children}
    </div>
  );
}

const RAISED_STATUS = { OPEN: "Open", IN_PROGRESS: "In progress", VISIT_SCHEDULED: "Visit scheduled", RESOLVED: "Resolved", CLOSED: "Closed", ACTION_PENDING: "Action pending" };
const CALL_STATUS = { TO_CALL: "To call", NOT_ANSWERED: "Not answered", FORM_SENT: "Form sent", FORM_RECEIVED: "Form received", DONE: "Done" };
const RISK_WHY = { feedback: "Feedback issue open", service: "Service overdue", payment: "Unpaid 90+ days" };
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
      <TileLists cls="cod-mini four" style={{ marginTop: 16 }} tiles={[
        c.raised && { id: "raised", label: "Raised this period", color: C.a, value: n0(c.raised.complaints + c.raised.feedback),
          sub: `${n0(c.raised.complaints)} complaints · ${n0(c.raised.feedback)} feedback · ${n0(c.resolved.complaints + c.resolved.feedback)} resolved`,
          tip: "Complaints and feedback issues raised in the selected period, and how many were resolved in it",
          list: c.lists?.raised && { title: "Raised this period", empty: "Nothing raised in this period.", rows: c.lists.raised,
            cols: [{ l: "Date", w: "90px" }, { l: "Type", w: "86px" }, { l: "Customer", w: "minmax(0, 1.5fr)" }, { l: "What", w: "minmax(0, 2fr)" }, { l: "Status", w: "110px" }],
            render: (r) => <><span>{dmy(r.d)}</span><span style={{ color: r.kind === "Complaint" ? C.r : C.a, fontWeight: 600 }}>{r.kind}</span>
              <span className="cod-ellip" style={{ fontWeight: 500 }} title={r.customer}>{r.customer}</span><span className="cod-ellip" title={r.what}>{r.what}</span>
              <span className="cod-ellip">{RAISED_STATUS[r.status] || titleCase(r.status || "")}</span></> } },
        c.calls && { id: "calls", label: "Feedback calls done", color: C.t,
          value: <>{n0(c.calls.done)}<span className="cod-muted" style={{ fontSize: 12, fontWeight: 500 }}> of {n0(c.calls.total)}</span></>,
          sub: `${n0(c.calls.pending)} pending · ${n0(c.calls.notAnswered)} not answered`, tip: "Feedback calls due in the selected period's months",
          list: c.lists?.calls && { title: "Feedback calls", empty: "No feedback calls due in this period.", rows: c.lists.calls,
            cols: [{ l: "Month", w: "80px" }, { l: "Customer", w: "minmax(0, 1.6fr)" }, { l: "Site", w: "minmax(0, 1.4fr)" }, { l: "Status", w: "120px" }, { l: "Result", w: "70px" }, { l: "Caller" }],
            render: (r) => <><span>{monthName(r.m)}</span><span className="cod-ellip" style={{ fontWeight: 500 }} title={r.customer}>{r.customer}</span>
              <span className="cod-ellip" title={r.site}>{r.site}</span>
              <span style={{ color: r.status === "DONE" ? C.g : r.status === "NOT_ANSWERED" ? C.r : C.a, fontWeight: 600 }}>{CALL_STATUS[r.status] || titleCase(r.status || "")}</span>
              <span style={{ color: r.result === "GOOD" ? C.g : r.result === "ISSUE" ? C.r : "var(--muted)" }}>{r.result ? titleCase(r.result) : "—"}</span>
              <span className="cod-ellip">{r.person}</span></> } },
        { id: "requests", label: "Client requests waiting", value: n0(c.requestsWaiting), color: c.requestsWaiting ? C.a : C.g, sub: "not booked yet",
          list: c.lists?.requests && { title: "Client requests waiting to be booked", empty: "No client requests waiting.", rows: c.lists.requests,
            cols: [{ l: "Asked on", w: "90px" }, { l: "Customer", w: "minmax(0, 1.6fr)" }, { l: "Site", w: "minmax(0, 1.4fr)" }, { l: "Service" }, { l: "Wants it on", w: "96px" }, { l: "Waiting", w: "70px" }],
            render: (r) => <><span>{dmy(r.d)}</span><span className="cod-ellip" style={{ fontWeight: 500 }} title={r.customer}>{r.customer}</span>
              <span className="cod-ellip" title={r.site}>{r.site}</span><span className="cod-ellip">{titleCase(String(r.service || "").replace(/_/g, " "))}</span>
              <span>{r.pref ? dmy(r.pref) : "—"}</span><span className="cod-num" style={{ color: r.days > 2 ? C.r : r.days ? C.a : "var(--ink)" }}>{r.days ? `${n0(r.days)} d` : "today"}</span></> } },
        { id: "atRisk", label: "Customers at risk", value: n0(c.atRisk), color: c.atRisk ? C.r : C.g, sub: "2+ problems at once",
          tip: "At risk: 2 or more of open feedback issue, overdue service, invoice unpaid 90+ days",
          list: c.lists?.atRisk && { title: "Customers at risk", empty: "No customer has 2 or more problems at once.", rows: c.lists.atRisk,
            cols: [{ l: "Customer", w: "minmax(0, 1.6fr)" }, { l: "Problems", w: "minmax(0, 2fr)" }],
            render: (r) => <><span className="cod-ellip" style={{ fontWeight: 500 }} title={r.name}>{r.name}</span>
              <span className="cod-chips">{r.why.map((k) => <span key={k} className="cod-pill bad">{RISK_WHY[k] || k}</span>)}</span></> } },
      ]} />
      {c.satisfactionMonthly && <>
        <div className="cod-sub">Charts · this period</div>
        <div className="cod-donuts">
          <Donut title="Feedback calls" center={c.calls.total ? `${Math.round((c.calls.done / c.calls.total) * 100)}%` : "0"} centerLabel="done" empty="No calls due"
            parts={[
              { key: "done", label: "Done", n: c.calls.done, color: C.g },
              { key: "open", label: "To call / in progress", n: Math.max(0, c.calls.pending - c.calls.notAnswered), color: "var(--cat1)" },
              { key: "na", label: "Not answered", n: c.calls.notAnswered, color: C.a },
            ]} />
          <Donut title="Feedback result" center={pctText(c.satisfactionPct)} centerLabel="satisfied" empty="No results yet"
            parts={[{ key: "good", label: "Good", n: c.calls.good, color: C.g }, { key: "issue", label: "Issue raised", n: c.calls.issue, color: C.r }]} />
          <Donut title="Complaints by type" center={n0(c.byCategory.reduce((t, x) => t + x.v, 0))} centerLabel="complaints" empty="No complaints"
            parts={slices(c.byCategory.map((x) => ({ ...x, label: titleCase(x.label) })))} />
          <Donut title="Action on feedback issues" center={n0(c.actions.reduce((t, x) => t + x.v, 0))} centerLabel="issues" empty="No feedback issues"
            parts={slices(c.actions.map((x) => ({ ...x, color: x.label === "No action yet" ? C.r : undefined })), [C.g, "var(--cat1)", C.a, "var(--cat3)"])} />
        </div>
        <div className="cod-donuts" style={{ marginTop: 14 }}>
          <ChartCard title="Satisfaction" sub="6 months, % good feedback">
            <MiniBars data={c.satisfactionMonthly.map((m) => ({ x: m.label, pct: m.pct || 0 }))} series={[{ k: "pct", label: "Satisfied", color: C.g }]}
              fmt={(v) => `${v}%`} empty="No feedback results in the last 6 months." />
          </ChartCard>
          <ChartCard title="Raised vs resolved" sub="this period">
            <MiniBars data={[
              { x: "Complaints", raised: c.raised.complaints, resolved: c.resolved.complaints },
              { x: "Feedback issues", raised: c.raised.feedback, resolved: c.resolved.feedback },
            ]} series={[{ k: "raised", label: "Raised", color: C.a }, { k: "resolved", label: "Resolved", color: C.g }]} empty="Nothing raised or resolved in this period." />
          </ChartCard>
          <ChartCard title="Most complaints" sub="customers, this period">
            <MiniBars horizontal data={c.byCustomer.map((x) => ({ x: short(x.label), full: x.label, n: x.v }))} series={[{ k: "n", label: "Complaints", color: C.r }]}
              empty="No complaints in this period." />
          </ChartCard>
        </div>
      </>}
    </>,
    details: (() => {
      const oldest = c.oldest || [];
      const closedN = c.negative.filter((n) => n.status === "CLOSED").length;
      return <div className="cod-donuts">
        <ChartCard title="Oldest open complaints" sub={`${n0(oldest.length)} open · longest waiting first`}>
          <OldestComplaints rows={oldest} />
        </ChartCard>
        <ChartCard title="Latest feedback issues" sub={`${n0(closedN)} closed · ${n0(c.negative.length - closedN)} pending`}>
          <FeedbackTimeline rows={c.negative} />
        </ChartCard>
      </div>;
    })(),
  };
}

// A coloured KPI tile: icon, label, big value (with "of N"), a note and an optional bar (pct).
// With id + onToggle it is a button that opens the list of names behind it.
function KpiTile({ id, open, onToggle, icon, tone = "b", label, value, of, sub, pct = null, tip }) {
  const Icon = icon;
  const body = <>
    <span className="cod-kpi-top"><span className="cod-kpi-ico" aria-hidden="true"><Icon /></span><span className="cod-kpi-label">{label}</span></span>
    <b className="cod-kpi-val cod-num"><Count value={value} />{of != null && <small> of {n0(of)}</small>}</b>
    {pct != null && <span className="cod-kpi-bar"><i style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} /></span>}
    {sub && <span className="cod-kpi-sub">{sub}</span>}
  </>;
  if (!onToggle) return <div className={`cod-kpi tone-${tone}`} data-tip={tip}>{body}</div>;
  return <button type="button" className={`cod-kpi tone-${tone} ${open === id ? "on" : ""}`} aria-expanded={open === id} data-tip={tip} onClick={() => onToggle(id)}>{body}</button>;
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
    <div className="cod-kpis four">
      <KpiTile id="working" open={open} onToggle={onToggle} icon={FiActivity} tone="g" label="Working" value={t.working} of={t.total}
        pct={t.total ? (t.working / t.total) * 100 : 0} sub="logged in or on shift" tip="Logged in today or a shift is running. Click for names" />
      <KpiTile id="notWorking" open={open} onToggle={t.notWorkingList ? onToggle : null} icon={FiUserX} tone="r" label="Not working" value={t.notWorking}
        sub="has visits today, not logged in" tip="Has visits today, not logged in, no shift running. Click for names" />
      <KpiTile icon={FiCalendar} tone="a" label="Today's visits not done" value={notDone} of={t.visitsToday.total}
        pct={t.visitsToday.total ? (t.visitsToday.done / t.visitsToday.total) * 100 : 0} sub={`${n0(t.visitsToday.done)} done so far today`} />
      <KpiTile icon={FiAlertCircle} tone="r" label="Overdue visits" value={t.overdueVisits}
        sub={`${n0(t.overdueTechs)} technician${t.overdueTechs === 1 ? "" : "s"} · date passed, not done`} />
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
      <div className="cod-kpis" style={{ flex: 1 }}>
        <KpiTile id="active" open={open} onToggle={toggle} icon={FiUserCheck} tone="g" label="Active today" value={p.activeToday} of={p.staff}
          pct={p.staff ? (p.activeToday / p.staff) * 100 : 0} sub="logged in today · click for names" tip="Technicians and supervisors who logged in today" />
        <KpiTile id="absent" open={open} onToggle={toggle} icon={FiUserX} tone="r" label="Not logged in today" value={absent}
          pct={p.staff ? (absent / p.staff) * 100 : 0} sub={`${p.staff ? Math.round((absent / p.staff) * 100) : 0}% of the field team`} tip="No login and no shift today. Click for names" />
        <KpiTile id="shift" open={open} onToggle={toggle} icon={FiPlayCircle} tone="t" label="Technicians on shift" value={p.onShift} sub="a shift is running now" tip="Click for names" />
        <KpiTile id="idle" open={open} onToggle={toggle} icon={FiClock} tone="a" label="Not seen in 1 hour" value={p.idle} sub="logged in, quiet for an hour" tip="Logged in today, nothing in the last hour. Click for names" />
      </div>
    </div>
    {!techKeys.includes(open) && list}
    {t && techSection(t, open, toggle, techKeys.includes(open) ? list : null)}
    {p.techRows && <PeopleCharts p={p} absent={absent} />}
    {p.activeDaily ? <>
        <div className="cod-sub">Staff logins · 14 days</div>
        <SingleBars data={p.activeDaily.map((d, i) => ({ label: i === p.activeDaily.length - 1 ? "Today" : dayLabel(d.d), title: d.d.split("-").reverse().join("/"), v: d.n }))} color={C.g} height={100} grow emptyText="No staff logins recorded in the last 14 days." />
      </> : null}
  </>;
}
// People: technicians and supervisors - charts, then a scorecard each (15 a page).
function PeopleCharts({ p, absent }) {
  const techs = p.techRows;
  const sups = p.supRows || [];
  const top = (list, key, n = 10) => list.filter((x) => x[key] > 0).sort((a, b) => b[key] - a[key]).slice(0, n);
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  const numCell = (v, color) => <span className="num cod-num" style={{ color: v ? color : "var(--muted)" }}>{n0(v)}</span>;
  return <>
    <div className="cod-sub">Field team</div>
    <div className="cod-donuts">
      <Donut title="Field team today" center={pctText(p.activePct)} centerLabel="logged in" empty="No technicians or supervisors"
        parts={[
          { key: "on", label: "Active", n: Math.max(0, p.activeToday - p.idle), color: C.g },
          { key: "idle", label: "Not seen in 1 hour", n: p.idle, color: C.a },
          { key: "off", label: "Not logged in", n: absent, color: C.r },
        ]} />
      <Donut title="Team" center={n0(p.staff)} centerLabel="people" empty="No technicians or supervisors"
        parts={slices(p.byRole.map((x) => ({ ...x, label: titleCase(x.label) })), [C.t, "var(--cat3)", "var(--cat1)", C.a])} />
      <Donut title="Technician visits · this period" center={pct(techs.reduce((t, x) => t + x.done, 0), techs.reduce((t, x) => t + x.total, 0))} centerLabel="done" empty="No visits"
        parts={[
          { key: "ot", label: "Done on time", n: techs.reduce((t, x) => t + x.onTime, 0), color: C.g },
          { key: "lt", label: "Done late", n: techs.reduce((t, x) => t + x.done - x.onTime, 0), color: C.t },
          { key: "ms", label: "Missed", n: techs.reduce((t, x) => t + x.missed, 0), color: C.r },
          { key: "op", label: "Still to do", n: techs.reduce((t, x) => t + Math.max(0, x.total - x.done - x.missed), 0), color: C.n },
        ]} />
    </div>

    <div className="cod-sub">Technicians · this period</div>
    <div className="cod-donuts">
      <ChartCard title="Visits by technician" sub="top 10">
        <MiniBars stacked data={top(techs, "total").map((t) => ({ x: short(t.name, 10), full: t.name, onTime: t.onTime, late: t.done - t.onTime, missed: t.missed }))}
          series={[{ k: "onTime", label: "On time", color: C.g }, { k: "late", label: "Late", color: C.t }, { k: "missed", label: "Missed", color: C.r }]} empty="No visits in this period." />
      </ChartCard>
      <ChartCard title="Hours on shift" sub="top 10">
        <MiniBars horizontal fmt={(v) => `${v} h`} data={top(techs, "shiftHours").map((t) => ({ x: short(t.name), full: t.name, h: t.shiftHours }))}
          series={[{ k: "h", label: "Hours on shift", color: "var(--cat1)" }]} empty="No shifts in this period." />
      </ChartCard>
      <ChartCard title="Feedback issues by technician">
        <MiniBars horizontal data={p.techIssues.map((x) => ({ x: short(x.label), full: x.label, n: x.v }))} series={[{ k: "n", label: "Feedback issues", color: C.r }]}
          empty="No feedback issues against a technician." />
      </ChartCard>
    </div>
    <div className="cod-donut" style={{ marginTop: 14 }}>
      <div className="cod-donut-title">Technician scorecard <span className="cod-muted" style={{ fontWeight: 400 }}>· {n0(techs.length)} technicians</span></div>
      <PagedTable rows={techs} empty="No technicians."
        cols={[{ l: "Technician", w: "minmax(0, 2fr)" }, { l: "Visits", num: true }, { l: "Done", num: true }, { l: "On time", num: true }, { l: "Missed", num: true }, { l: "Shift days", num: true }, { l: "Hours", num: true }]}
        render={(t) => <>
          <span className="cod-cl-name"><i className="cod-cl-av" style={{ background: PAL[t.name.length % PAL.length] }}>{t.name.slice(0, 1).toUpperCase()}</i><span className="cod-ellip">{t.name}</span></span>
          {numCell(t.total, "var(--ink)")}{numCell(t.done, C.g)}
          <span className="num cod-num">{pct(t.onTime, t.done)}</span>
          {numCell(t.missed, C.r)}{numCell(t.shiftDays, "var(--ink)")}
          <span className="num cod-num">{t.shiftHours ? `${t.shiftHours} h` : "—"}</span>
        </>} />
    </div>

    <div className="cod-sub">Supervisors · this period</div>
    <div className="cod-donuts">
      <ChartCard title="Visits on their jobs">
        <MiniBars stacked data={top(sups, "total").map((x) => ({ x: short(x.name, 10), full: x.name, done: x.done, missed: x.missed, open: Math.max(0, x.total - x.done - x.missed) }))}
          series={[{ k: "done", label: "Done", color: C.g }, { k: "missed", label: "Missed", color: C.r }, { k: "open", label: "Still to do", color: C.n }]} empty="No visits on supervised jobs in this period." />
      </ChartCard>
      <ChartCard title="Waiting for their approval" sub="now">
        <MiniBars horizontal data={top(sups, "awaiting").map((x) => ({ x: short(x.name), full: x.name, n: x.awaiting }))} series={[{ k: "n", label: "Visits waiting", color: C.a }]}
          empty="No visits waiting for approval." />
      </ChartCard>
      <ChartCard title="Site audits and complaints">
        <MiniBars data={sups.filter((x) => x.audits || x.complaints).slice(0, 10).map((x) => ({ x: short(x.name, 10), full: x.name, audits: x.audits, complaints: x.complaints }))}
          series={[{ k: "audits", label: "Site audits", color: "var(--cat3)" }, { k: "complaints", label: "Complaints on their jobs", color: C.r }]} empty="No audits or complaints in this period." />
      </ChartCard>
    </div>
    <div className="cod-donut" style={{ marginTop: 14 }}>
      <div className="cod-donut-title">Supervisor scorecard <span className="cod-muted" style={{ fontWeight: 400 }}>· {n0(sups.length)} supervisors</span></div>
      <PagedTable rows={sups} empty="No supervisors."
        cols={[{ l: "Supervisor", w: "minmax(0, 2fr)" }, { l: "Team", num: true }, { l: "Visits", num: true }, { l: "Done", num: true }, { l: "Missed", num: true }, { l: "Awaiting approval", num: true }, { l: "Audits", num: true }, { l: "Complaints", num: true }]}
        render={(x) => <>
          <span className="cod-cl-name"><i className="cod-cl-av" style={{ background: PAL[x.name.length % PAL.length] }}>{x.name.slice(0, 1).toUpperCase()}</i><span className="cod-ellip">{x.name}</span></span>
          {numCell(x.team, "var(--ink)")}{numCell(x.total, "var(--ink)")}{numCell(x.done, C.g)}{numCell(x.missed, C.r)}
          {numCell(x.awaiting, C.a)}{numCell(x.audits, "var(--cat3)")}{numCell(x.complaints, C.r)}
        </>} />
    </div>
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
  const [state, setState] = useState(null);
  const [filter, setFilter] = useState(null);
  const seq = useRef(0);
  const lastFresh = useRef(refreshKey);
  useEffect(() => {
    const my = ++seq.current;
    const fresh = refreshKey !== lastFresh.current;
    lastFresh.current = refreshKey;
    (async () => {
      try {
        const res = await apiFetch(`/api/company-dashboard/billing-glance?${query}${fresh ? "&fresh=1" : ""}`);
        const data = await safeJson(res);
        if (!res?.ok || !data) throw new Error("failed");
        if (my === seq.current) setState({ data });
      } catch {
        if (my === seq.current) setState({ error: true });
      }
    })();
  }, [query, refreshKey]);
  const pick = (k) => setFilter((f) => (f === k ? null : k));

  const d = state?.data;
  let body;
  if (state?.error) body = <div className="cod-error">This section could not load. Press refresh to try again.</div>;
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
        <span className="cod-panel-note">click a coloured slice to list those customers</span>
      </div>
      {body}
    </section>
  );
}

// Brigade tab: projects (properties), POs, billing and bookings → jobs.
// Loads its own section so the property filter does not reload the page.
const BW_ROWS = 10;
const PROJECT_COLORS = { Completed: C.g, "In progress": C.b, "Not started": C.n };
const JOB_STATUS = { CREATED: "Created", NOT_STARTED: "Not started", IN_PROGRESS: "In progress", PAUSED: "Paused", COMPLETED: "Completed" };
// A table that shows BW_ROWS rows a page with Prev / Next and page numbers. The card keeps one
// height on every page (a short last page is padded), so a long list never stretches the panel.
function BwTable({ cols, rows, render, empty }) {
  const [page, setPage] = useState(0);
  const [seen, setSeen] = useState(rows);
  if (seen !== rows) { setSeen(rows); setPage(0); } // new list or new dates: back to page 1
  if (!rows.length) return <Empty text={empty} />;
  const pages = Math.ceil(rows.length / BW_ROWS);
  const p = Math.min(page, pages - 1);
  const shown = rows.slice(p * BW_ROWS, (p + 1) * BW_ROWS);
  const grid = { gridTemplateColumns: cols.map((c) => c.w || "minmax(0, 1fr)").join(" ") };
  // Page numbers: first, last, and the two either side of the current page; gaps shown as "…".
  const nums = [...new Set([0, pages - 1, p - 2, p - 1, p, p + 1, p + 2])].filter((n) => n >= 0 && n < pages).sort((x, y) => x - y);
  return (
    <div className="cod-bw-table">
      <div className="cod-bw-row head" style={grid}>{cols.map((c) => <span key={c.l}>{c.l}</span>)}</div>
      <div className={`cod-bw-body ${pages > 1 ? "paged" : ""}`} style={pages > 1 ? { "--bw-rows": BW_ROWS } : undefined}>
        {shown.map((r, i) => <div key={p * BW_ROWS + i} className="cod-bw-row" style={grid}>{render(r)}</div>)}
      </div>
      {pages > 1 && (
        <div className="cod-tpg">
          <span className="cod-tpg-info">{n0(p * BW_ROWS + 1)}–{n0(p * BW_ROWS + shown.length)} of {n0(rows.length)}</span>
          <div className="cod-tpg-btns">
            <button type="button" onClick={() => setPage(p - 1)} disabled={p === 0} aria-label="Previous page"><FiChevronLeft aria-hidden="true" /> Prev</button>
            {nums.map((n, i) => (
              <Fragment key={n}>
                {i > 0 && n - nums[i - 1] > 1 && <span className="cod-tpg-gap">…</span>}
                <button type="button" className={n === p ? "on" : ""} aria-current={n === p ? "page" : undefined} onClick={() => setPage(n)}>{n + 1}</button>
              </Fragment>
            ))}
            <button type="button" onClick={() => setPage(p + 1)} disabled={p === pages - 1} aria-label="Next page">Next <FiChevronRight aria-hidden="true" /></button>
          </div>
        </div>
      )}
    </div>
  );
}

function BrigadeWork({ query, refreshKey }) {
  const [property, setProperty] = useState("");
  const [state, setState] = useState(null);
  const [list, setList] = useState("projects");
  const listRef = useRef(null);
  const seq = useRef(0);
  const lastFresh = useRef(refreshKey);
  // Clicking a number opens its list below and brings it into view.
  const openList = (id) => {
    setList(id);
    requestAnimationFrame(() => listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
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
    <button type="button" className={`cod-box cod-boxbtn ${list === id ? "on" : ""}`} onClick={() => openList(id)} aria-pressed={list === id} data-tip="Click to see the list">
      {label}<b style={color ? { color } : undefined}>{value}</b>{sub && <span className="cod-box-sub">{sub}</span>}
    </button>
  );

  // The rows behind every number, made once per load (the tables reset to page 1 when their rows change).
  const sets = useMemo(() => {
    if (!d) return null;
    const pr = d.projects.rows || [];
    const byDate = (a, b) => String(b.d || "").localeCompare(String(a.d || ""));
    return {
      projDone: pr.filter((r) => r.state === "Completed"),
      projProg: pr.filter((r) => r.state === "In progress"),
      projNot: pr.filter((r) => r.state === "Not started"),
      revised: (d.pos.rows || []).filter((r) => r.revised),
      jobs: [...(d.jobs.doneRows || []), ...(d.jobs.pendingRows || [])].sort(byDate),
      done: d.jobs.doneRows || [],
      bookings: d.bookingRows || [],
      billed: d.billed.rows || [],
      unbilled: d.unbilled?.rows || [],
    };
  }, [d]);

  const projTable = (rows, empty) => <BwTable empty={empty}
    cols={[{ l: "Property", w: "minmax(0, 2fr)" }, { l: "Status" }, { l: "Flats done" }, { l: "Jobs" }, { l: "Open jobs" }, { l: "Flats waiting" }]}
    rows={rows} render={(r) => <>
      <span className="cod-ellip" style={{ fontWeight: 500 }}>{r.name}</span>
      <span style={{ color: PROJECT_COLORS[r.state], fontWeight: 600 }}>{r.state}</span>
      <span className="cod-num">{r.flats ? `${n0(r.flatsDone)} / ${n0(r.flats)}` : "—"}</span>
      <span className="cod-num">{n0(r.jobs)}</span>
      <span className="cod-num" style={{ color: r.open ? C.a : "var(--muted)" }}>{n0(r.open)}</span>
      <span className="cod-num" style={{ color: r.pendingFlats ? C.a : "var(--muted)" }}>{n0(r.pendingFlats)}</span>
    </>} />;
  const poTable = (rows, empty) => <BwTable empty={empty}
    cols={[{ l: "PO number", w: "minmax(0, 1.4fr)" }, { l: "Date" }, { l: "Properties", w: "minmax(0, 1.6fr)" }, { l: "PO value" }, { l: "Work on PO" }, { l: "Balance" }, { l: "Revised", w: "70px" }]}
    rows={rows} render={(r) => <>
      <span className="cod-ellip" style={{ fontWeight: 500 }}>{r.po}</span>
      <span>{dmy(r.date)}</span>
      <span className="cod-ellip" title={r.properties}>{r.properties || "— no work yet"}</span>
      <span className="cod-num">{r.amount == null ? "No limit" : money(r.amount)}</span>
      <span className="cod-num">{money(r.work)} <small className="cod-muted">· {n0(r.services)}</small></span>
      <span className="cod-num" style={{ color: r.amount == null ? "var(--muted)" : r.amount - r.work < 0 ? C.r : "var(--ink)" }}>{r.amount == null ? "—" : money(r.amount - r.work)}</span>
      <span style={{ color: r.revised ? C.a : "var(--muted)" }}>{r.revised ? "Yes" : "—"}</span>
    </>} />;
  // Jobs: date, property, flat, service, status, value, PO (and billed? for completed jobs).
  const jobTable = (rows, empty, showBilled) => <BwTable empty={empty}
    cols={[{ l: "Job" }, { l: "Date", w: "86px" }, { l: "Property", w: "minmax(0, 1.6fr)" }, { l: "Flat" }, { l: "Service", w: "minmax(0, 1.4fr)" }, { l: "Status" }, { l: "Value" }, { l: showBilled ? "Billed" : "PO" }]}
    rows={rows} render={(r) => <>
      <span className="cod-ellip">{r.code}</span><span>{dmy(r.d)}</span><span className="cod-ellip">{r.property}</span><span>{r.flat || "—"}</span>
      <span className="cod-ellip">{r.service}</span><span>{JOB_STATUS[r.status] || r.status}</span>
      <span className="cod-num">{money(r.value)}</span>
      {showBilled
        ? <span style={{ color: r.billed ? C.g : r.po ? C.a : C.r, fontWeight: 600 }}>{r.billed ? "Billed" : r.po ? "Not yet" : "No PO"}</span>
        : <span className="cod-ellip" style={{ color: r.po ? "var(--ink)" : C.r }}>{r.po || "No PO"}</span>}
    </>} />;

  let body;
  if (state?.error) body = <div className="cod-error">This section could not load. Press refresh to try again.</div>;
  else if (!d) body = <div className="cod-skel" style={{ height: 260 }} />;
  else {
    const p = d.projects;
    const lists = {
      projects: { title: `Projects (properties) · ${n0(p.total)}`, el: projTable(p.rows, "No Brigade properties.") },
      projDone: { title: `Completed projects · ${n0(p.completed)}`, el: projTable(sets.projDone, "No project is fully completed yet.") },
      projProg: { title: `Projects in progress · ${n0(p.inProgress)}`, el: projTable(sets.projProg, "No project in progress.") },
      projNot: { title: `Projects not started · ${n0(p.notStarted)}`, el: projTable(sets.projNot, "Every project has started.") },
      pos: { title: `POs dated in this period · ${n0(d.pos.n)}`, el: poTable(d.pos.rows, "No Brigade POs in this period.") },
      revised: { title: `Revised POs · ${n0(d.pos.revised)}`, el: poTable(sets.revised, "No revised POs in this period.") },
      nopo: { title: `Jobs without a PO · ${n0(d.withoutPo.n)}`, el: <BwTable empty="Every job in this period has a PO."
        cols={[{ l: "Job" }, { l: "Property", w: "minmax(0, 1.6fr)" }, { l: "Flat" }, { l: "Service", w: "minmax(0, 1.4fr)" }, { l: "Date" }, { l: "Status" }, { l: "Value" }]}
        rows={d.withoutPo.rows} render={(r) => <>
          <span className="cod-ellip">{r.code}</span><span className="cod-ellip">{r.property}</span><span>{r.flat}</span>
          <span className="cod-ellip">{r.service}</span><span>{dmy(r.d)}</span><span>{JOB_STATUS[r.status] || r.status}</span>
          <span className="cod-num">{money(r.value)}</span>
        </>} /> },
      bookings: { title: `Bookings in this period · ${n0(d.bookings)}`, el: <BwTable empty="No Brigade bookings in this period."
        cols={[{ l: "Date", w: "86px" }, { l: "Property", w: "minmax(0, 1.8fr)" }, { l: "Flat" }, { l: "Services" }, { l: "Completed" }, { l: "Value" }]}
        rows={sets.bookings} render={(r) => <>
          <span>{dmy(r.d)}</span><span className="cod-ellip" style={{ fontWeight: 500 }}>{r.property}</span><span>{r.flat || "—"}</span>
          <span className="cod-num">{n0(r.services)}</span>
          <span className="cod-num" style={{ color: r.done === r.services ? C.g : r.done ? C.a : "var(--muted)" }}>{n0(r.done)} / {n0(r.services)}</span>
          <span className="cod-num">{money(r.value)}</span>
        </>} /> },
      jobs: { title: `All jobs in this period · ${n0(d.jobs.total)}`, el: jobTable(sets.jobs, "No Brigade jobs in this period.") },
      done: { title: `Completed jobs · ${n0(d.jobs.completed)}`, el: jobTable(sets.done, "No completed jobs in this period.", true) },
      pending: { title: `Pending jobs (not completed) · ${n0(d.jobs.pending)}`, el: <BwTable empty="No pending jobs in this period."
        cols={[{ l: "Job" }, { l: "Property", w: "minmax(0, 1.6fr)" }, { l: "Flat" }, { l: "Service", w: "minmax(0, 1.4fr)" }, { l: "Status" }, { l: "Since" }, { l: "PO" }]}
        rows={d.jobs.pendingRows} render={(r) => <>
          <span className="cod-ellip">{r.code}</span><span className="cod-ellip">{r.property}</span><span>{r.flat}</span>
          <span className="cod-ellip">{r.service}</span><span>{JOB_STATUS[r.status] || r.status}</span>
          <span className="cod-num" style={{ color: r.days > 7 ? C.r : r.days > 2 ? C.a : "var(--ink)" }}>{r.days ? `${n0(r.days)} d` : "today"}</span>
          <span className="cod-ellip" style={{ color: r.po ? "var(--ink)" : C.r }}>{r.po || "No PO"}</span>
        </>} /> },
      billed: { title: `Invoices issued · ${n0(d.billed.n)} · ${money(d.billed.v)}`, el: <BwTable empty="No Brigade invoices issued in this period."
        cols={[{ l: "Invoice", w: "minmax(0, 1.3fr)" }, { l: "Date", w: "86px" }, { l: "Property", w: "minmax(0, 1.8fr)" }, { l: "Lines" }, { l: "Amount" }]}
        rows={sets.billed} render={(r) => <>
          <span className="cod-ellip" style={{ fontWeight: 500 }}>{r.invoice || "—"}</span><span>{dmy(r.d)}</span>
          <span className="cod-ellip">{r.property}</span><span className="cod-num">{n0(r.lines)}</span><span className="cod-num">{money(r.value)}</span>
        </>} /> },
      unbilled: { title: `Work done, not billed yet · ${n0(d.unbilled?.n)} · ${money(d.unbilled?.v)}`, el: jobTable(sets.unbilled, "Every completed job on a PO is billed.") },
    };
    const cur = lists[list] || lists.projects;
    body = <>
      <div className="cod-bw-groups">
        <div><div className="cod-sub">Projects (all time)</div>
          <div className="cod-mini four">
            <Box id="projects" label="Total projects" value={n0(p.total)} sub="Brigade properties" />
            <Box id="projDone" label="Completed" value={n0(p.completed)} color={C.g} sub="every flat done" />
            <Box id="projProg" label="In progress" value={n0(p.inProgress)} color={C.b} />
            <Box id="projNot" label="Not started" value={n0(p.notStarted)} />
          </div></div>
        <div><div className="cod-sub">Purchase orders (this period)</div>
          <div className="cod-mini four">
            <Box id="pos" label="POs came" value={n0(d.pos.n)} />
            <Box id="pos" label="PO value" value={money(d.pos.value)} sub="incl. GST" />
            <Box id="revised" label="Revised POs" value={n0(d.pos.revised)} color={d.pos.revised ? C.a : undefined} sub="new copy or edited" />
            <Box id="nopo" label="Jobs without PO" value={n0(d.withoutPo.n)} color={d.withoutPo.n ? C.r : C.g} sub={money(d.withoutPo.v)} />
          </div></div>
        <div><div className="cod-sub">Bookings → jobs (this period)</div>
          <div className="cod-mini four">
            <Box id="bookings" label="Bookings" value={n0(d.bookings)} />
            <Box id="jobs" label="Jobs" value={n0(d.jobs.total)} sub={`${money(d.jobs.value)} of work`} />
            <Box id="done" label="Completed" value={n0(d.jobs.completed)} color={C.g} sub={d.jobs.total ? `${Math.round((d.jobs.completed / d.jobs.total) * 100)}%` : "—"} />
            <Box id="pending" label="Pending" value={n0(d.jobs.pending)} color={d.jobs.pending ? C.a : C.g} sub={`${n0(d.jobs.inProgress)} in progress`} />
          </div></div>
        <div><div className="cod-sub">Billed and work value</div>
          <div className="cod-mini four">
            <Box id="billed" label="Billed" value={money(d.billed.v)} sub={`${n0(d.billed.n)} invoice${d.billed.n === 1 ? "" : "s"} issued`} />
            <Box id="pos" label="Work value on PO" value={money(d.pos.work)} sub="services on these POs" />
            <Box id="pos" label="PO balance left" value={money(d.pos.balance)} color={d.pos.balance < 0 ? C.r : undefined} sub="PO value − work" />
            {d.unbilled && <Box id="unbilled" label="Work done, not billed yet" value={money(d.unbilled.v)} color={d.unbilled.n ? C.a : undefined}
              sub={`${n0(d.unbilled.n)} completed job${d.unbilled.n === 1 ? "" : "s"} on a PO`} />}
          </div></div>
      </div>
      {d.monthly && <>
        <div className="cod-sub">Jobs per month · 6 months <span className="cod-muted" style={{ fontWeight: 400 }}>· booked vs completed</span></div>
        <PairBars data={d.monthly} a="booked" b="completed" colorA={C.b} colorB={C.g} height={130} emptyText="No Brigade jobs in the last 6 months." />
      </>}
      <div className="cod-sub-row" style={{ marginTop: 18, scrollMarginTop: 12 }} ref={listRef}>
        <div className="cod-sub" style={{ margin: 0 }}>{cur.title}</div>
        <div className="cod-mini-seg" role="group" aria-label="List">
          {[["projects", "Projects"], ["pos", "POs"], ["nopo", "Without PO"], ["bookings", "Bookings"], ["jobs", "Jobs"], ["pending", "Pending"], ["billed", "Billed"], ["unbilled", "Not billed"]].map(([k, l]) => (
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

// Operations tab: the operations team's full picture for the period (/api/company-dashboard/ops-detail).
// Every number opens its list underneath; the lists show the customer, service, date and the why.
const VISIT_STATUS = { SCHEDULED: "Scheduled", MISSED: "Missed", IN_PROGRESS: "In progress", AWAITING_APPROVAL: "Awaiting approval", COMPLETED: "Completed" };
const TICKET_STATUS = { OPEN: "Open", IN_PROGRESS: "In progress", VISIT_SCHEDULED: "Visit scheduled", RESOLVED: "Resolved", CLOSED: "Closed" };
const REQ_STATUS = { NEW: "Waiting to book", ASSIGNED: "Booked", REJECTED: "Rejected", CANCELLED: "Cancelled" };
const SOS_STATUS = { NOT_STARTED: ["No sheet yet", C.r], DRAFT: ["Draft, not submitted", C.a], SUBMITTED: ["Submitted", C.g] };
const CONTRACT_TYPE = { AMC: "AMC", ONE_TIME: "One time", TERMITE: "Termite", CHEMICAL: "Chemical" };
const plural = (n, word) => `${n0(n)} ${word}${n === 1 ? "" : "s"}`;

function OpsDetail({ query, refreshKey }) {
  const [state, setState] = useState(null);
  const [list, setList] = useState("notAssigned");
  const seq = useRef(0);
  const lastFresh = useRef(refreshKey);
  useEffect(() => {
    const my = ++seq.current;
    const fresh = refreshKey !== lastFresh.current;
    lastFresh.current = refreshKey;
    setState((s) => (s?.data ? { ...s, loading: true } : null));
    (async () => {
      try {
        const res = await apiFetch(`/api/company-dashboard/ops-detail?${query}${fresh ? "&fresh=1" : ""}`);
        const data = await safeJson(res);
        if (!res?.ok || !data) throw new Error("failed");
        if (my === seq.current) setState({ data });
      } catch {
        if (my === seq.current) setState({ error: true });
      }
    })();
  }, [query, refreshKey]);

  const d = state?.data;
  const Box = ({ id, label, value, sub, color }) => (
    <button type="button" className={`cod-box cod-boxbtn ${list === id ? "on" : ""}`} onClick={() => setList(id)} aria-pressed={list === id}>
      {label}<b style={color ? { color } : undefined}>{value}</b>{sub && <span className="cod-box-sub">{sub}</span>}
    </button>
  );

  let body;
  if (state?.error) body = <div className="cod-error">This section could not load. Press refresh to try again.</div>;
  else if (!d) body = <div className="cod-skel" style={{ height: 320 }} />;
  else {
    const s = d.services;
    const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "—");
    const visitCols = (extra) => [{ l: "Date", w: "86px" }, { l: "Customer", w: "minmax(0, 1.6fr)" }, { l: "Service", w: "minmax(0, 1.5fr)" }, ...extra];
    const custCell = (r) => <span className="cod-ellip" title={`${r.customer || ""}${r.site ? ` · ${r.site}` : ""}`}><b style={{ fontWeight: 500 }}>{r.customer || "—"}</b>{r.site ? <span className="cod-muted"> · {r.site}</span> : null}</span>;
    const lists = {
      notAssigned: { label: "Not assigned", title: `Not assigned: no technician yet · ${n0(d.notAssigned.rows.length)}`, el: <BwTable empty="Every service in this period has a technician."
        cols={visitCols([{ l: "Why not assigned", w: "minmax(0, 1.8fr)" }, { l: "Supervisor" }])}
        rows={d.notAssigned.rows} render={(r) => <>
          <span>{dmy(r.d)}</span>{custCell(r)}<span className="cod-ellip">{r.service}</span>
          <span className="cod-ellip" style={{ color: /rejected|passed/i.test(r.reason) ? C.r : C.a, fontWeight: 600 }} title={r.reason}>{r.reason}</span>
          <span className="cod-ellip">{r.supervisor || "—"}</span>
        </>} /> },
      notStarted: { label: "Not started", title: `Assigned, date not reached yet · ${n0(d.notStartedRows.length)}`, el: <BwTable empty="No assigned service is waiting for its date."
        cols={visitCols([{ l: "Technician", w: "minmax(0, 1.3fr)" }, { l: "Status" }])}
        rows={d.notStartedRows} render={(r) => <>
          <span>{dmy(r.d)}</span>{custCell(r)}<span className="cod-ellip">{r.service}</span>
          <span className="cod-ellip">{r.techs || "—"}</span>
          <span style={{ color: r.d === d.today ? C.a : C.b, fontWeight: 600 }}>{r.d === d.today ? "Today" : "Upcoming"}</span>
        </>} /> },
      missed: { label: "Missed", title: `Missed services · ${n0(d.missedRows.length)}`, el: <BwTable empty="No missed services in this period."
        cols={visitCols([{ l: "Technician", w: "minmax(0, 1.3fr)" }, { l: "Supervisor" }, { l: "Late by", w: "70px" }])}
        rows={d.missedRows} render={(r) => {
          const days = Math.round((new Date(`${d.today}T00:00:00`) - new Date(`${r.d}T00:00:00`)) / 86400000);
          return <>
            <span>{dmy(r.d)}</span>{custCell(r)}<span className="cod-ellip">{r.service}</span>
            <span className="cod-ellip">{r.techs || <span style={{ color: C.r }}>No technician</span>}</span>
            <span className="cod-ellip">{r.supervisor || "—"}</span>
            <span className="cod-num" style={{ color: days > 7 ? C.r : C.a }}>{days > 0 ? `${n0(days)} d` : "today"}</span>
          </>;
        }} /> },
      plan: { label: "Service plan", title: d.plan ? `Service plan ${monthName(d.plan.month)}: services still short · ${n0(d.plan.rows.length)}` : "Service plan", el: !d.plan ? <Empty text="No service plans set up." /> : <BwTable empty="Every planned service this month is done or booked."
        cols={[{ l: "Customer", w: "minmax(0, 1.7fr)" }, { l: "Service", w: "minmax(0, 1.5fr)" }, { l: "Planned", w: "70px" }, { l: "Done", w: "60px" }, { l: "Still to do", w: "84px" }, { l: "Next visit" }]}
        rows={d.plan.rows} render={(r) => <>
          {custCell(r)}<span className="cod-ellip">{r.service}</span>
          <span className="cod-num">{n0(r.planned)}</span><span className="cod-num">{n0(r.done)}</span>
          <span className="cod-num" style={{ color: C.r, fontWeight: 600 }}>{n0(r.pending)}</span>
          <span style={{ color: r.next ? "var(--ink)" : C.r }}>{r.next ? dmy(r.next) : "No visit booked"}</span>
        </>} /> },
      rescheduled: { label: "Rescheduled", title: `Rescheduled · ${n0(d.rescheduled.n)}`, el: <BwTable empty="No services were rescheduled in this period."
        cols={[{ l: "On", w: "80px" }, { l: "Customer", w: "minmax(0, 1.5fr)" }, { l: "Service", w: "minmax(0, 1.3fr)" }, { l: "From → to", w: "130px" }, { l: "Reason", w: "minmax(0, 1.6fr)" }, { l: "By" }]}
        rows={d.rescheduled.rows} render={(r) => <>
          <span>{dmy(r.d)}</span>{custCell(r)}<span className="cod-ellip">{r.service}</span>
          <span>{r.from ? dmy(r.from) : "—"} → {r.to ? dmy(r.to) : "—"}</span>
          <span className="cod-ellip" title={r.reason} style={{ color: r.reason ? "var(--ink)" : "var(--muted)" }}>{r.reason || "No reason given"}</span>
          <span className="cod-ellip">{r.by || "—"}</span>
        </>} /> },
      revisits: { label: "Revisits", title: `Revisits asked from complaints · ${n0(d.revisits.n)}`, el: <BwTable empty="No revisits were asked in this period."
        cols={[{ l: "Asked on", w: "84px" }, { l: "Customer", w: "minmax(0, 1.6fr)" }, { l: "Service", w: "minmax(0, 1.5fr)" }, { l: "Preferred", w: "86px" }, { l: "Status" }, { l: "Note", w: "minmax(0, 1.2fr)" }]}
        rows={d.revisits.rows} render={(r) => <>
          <span>{dmy(r.d)}</span>{custCell(r)}<span className="cod-ellip">{r.service}</span>
          <span>{r.pref ? dmy(r.pref) : "Any day"}</span>
          <span style={{ color: r.status === "ASSIGNED" ? C.g : r.status === "NEW" ? C.a : C.r, fontWeight: 600 }}>{REQ_STATUS[r.status] || r.status}</span>
          <span className="cod-ellip" title={r.note}>{r.note || "—"}</span>
        </>} /> },
      issues: { label: "Complaints", title: `Complaints raised · ${n0(d.issues.n)}`, el: <BwTable empty="No complaints were raised in this period."
        cols={[{ l: "Raised", w: "80px" }, { l: "Customer", w: "minmax(0, 1.5fr)" }, { l: "Service", w: "minmax(0, 1.3fr)" }, { l: "Complaint", w: "minmax(0, 1.7fr)" }, { l: "Priority", w: "76px" }, { l: "Status" }, { l: "Age", w: "56px" }]}
        rows={d.issues.rows} render={(r) => {
          const open = !["RESOLVED", "CLOSED"].includes(r.status);
          return <>
            <span>{dmy(r.d)}</span>{custCell(r)}<span className="cod-ellip">{r.service || "—"}</span>
            <span className="cod-ellip" title={r.subject}>{r.subject}</span>
            <span style={{ color: ["HIGH", "URGENT"].includes(r.priority) ? C.r : "var(--ink)" }}>{titleCase(r.priority)}</span>
            <span style={{ color: open ? C.a : C.g, fontWeight: 600 }}>{TICKET_STATUS[r.status] || r.status}</span>
            <span className="cod-num">{open ? `${n0(r.age)} d` : "—"}</span>
          </>;
        }} /> },
      newCustomers: { label: "New customers", title: `New customers: contracts started · ${n0(d.newCustomers.contracts)}`, el: <BwTable empty="No new contracts started in this period."
        cols={[{ l: "Started", w: "84px" }, { l: "Customer", w: "minmax(0, 2fr)" }, { l: "Contract" }, { l: "Type" }, { l: "Frequency" }, { l: "Status" }]}
        rows={d.newCustomers.rows} render={(r) => <>
          <span>{dmy(r.d)}</span>{custCell(r)}<span className="cod-ellip">{r.code}</span>
          <span>{CONTRACT_TYPE[r.type] || r.type}</span>
          <span>{r.every ? (r.every === 1 ? "Monthly" : `Every ${r.every} months`) : "—"}</span>
          <span>{titleCase(r.status)}</span>
        </>} /> },
      lost: { label: "Customers lost", title: `Customers lost: service stopped · ${n0(d.lost.n)}`, el: <BwTable empty="No contracts ended or paused in this period."
        cols={[{ l: "Stopped", w: "84px" }, { l: "Customer", w: "minmax(0, 1.6fr)" }, { l: "Contract" }, { l: "Type", w: "80px" }, { l: "Status", w: "76px" }, { l: "Reason", w: "minmax(0, 2fr)" }]}
        rows={d.lost.rows} render={(r) => <>
          <span>{dmy(r.d)}</span>{custCell(r)}<span className="cod-ellip">{r.code}</span>
          <span>{CONTRACT_TYPE[r.type] || r.type}</span>
          <span style={{ color: r.status === "ENDED" ? C.r : C.a, fontWeight: 600 }}>{titleCase(r.status)}</span>
          <span className="cod-ellip" title={r.reason} style={{ color: r.reason ? "var(--ink)" : "var(--muted)" }}>{r.reason || "No reason given"}</span>
        </>} /> },
      sos: { label: "SOS", title: `Service sheets (SOS) · ${d.sos.months.map(monthName).join(", ") || "this period"}`, el: <BwTable empty="No customers needed a service sheet in this period."
        cols={[{ l: "Month", w: "90px" }, { l: "Customer", w: "minmax(0, 2fr)" }, { l: "Status" }, { l: "Value on sheet" }, { l: "Submitted on" }]}
        rows={d.sos.rows} render={(r) => <>
          <span>{monthName(r.m)}</span>{custCell(r)}
          <span style={{ color: SOS_STATUS[r.status][1], fontWeight: 600 }}>{SOS_STATUS[r.status][0]}</span>
          <span className="cod-num">{r.value == null ? "—" : money(r.value)}</span>
          <span>{r.submitted ? dmy(r.submitted) : "—"}</span>
        </>} /> },
    };
    const cur = lists[list] || lists.notAssigned;
    const flow = [
      { label: "Done on time", v: d.flow.onTime, color: C.g },
      { label: "Done late", v: d.flow.late, color: C.t },
      { label: "In progress", v: d.flow.inProgress, color: C.b },
      { label: "Awaiting approval", v: d.flow.awaitingApproval, color: C.s },
      { label: "Assigned, upcoming", v: d.flow.upcoming, color: C.n },
      { label: "Not assigned yet", v: d.flow.notAssigned, color: C.a },
      { label: "Missed", v: d.flow.missed, color: C.r },
    ];
    const plan = d.plan;
    body = <>
      <div className="cod-bw-groups">
        <div><div className="cod-sub">Services in this period</div>
          <div className="cod-mini four">
            <Box id="notStarted" label="Services" value={n0(s.total)} sub="visits dated in the period" />
            <Box id="notStarted" label="Assigned" value={n0(s.assigned)} color={C.b} sub={`${pct(s.assigned, s.total)} have a technician`} />
            <Box id="notAssigned" label="Client request" value={n0(d.notAssigned.rows.length)} color={d.notAssigned.rows.length ? C.r : C.g} sub={s.notAssigned ? `${plural(s.notAssigned, "visit")} · requests` : "client requests included"} />
            <Box id="notStarted" label="Assigned, not started" value={n0(s.notStarted)} sub="date not reached yet" />
          </div></div>
        <div><div className="cod-sub">How the services went</div>
          <div className="cod-mini four">
            <Box id="missed" label="Completed on time" value={n0(s.onTime)} color={C.g} sub={`${pct(s.onTime, s.completed)} of ${plural(s.completed, "done service")}`} />
            <Box id="missed" label="Completed late" value={n0(s.late)} color={s.late ? C.a : undefined} sub="done after the date" />
            <Box id="notStarted" label="In progress" value={n0(s.inProgress)} sub={`${n0(s.awaitingApproval)} awaiting approval`} />
            <Box id="missed" label="Missed" value={n0(s.missed)} color={s.missed ? C.r : C.g} sub="date passed, not done" />
          </div></div>
        <div><div className="cod-sub">Changes and issues</div>
          <div className="cod-mini four">
            <Box id="rescheduled" label="Rescheduled" value={n0(d.rescheduled.n)} color={d.rescheduled.n ? C.a : undefined} sub={`${n0(d.reassigned)} reassigned to another technician`} />
            <Box id="revisits" label="Revisits" value={n0(d.revisits.n)} sub={`${n0(d.revisits.booked)} booked · ${n0(d.revisits.waiting)} waiting`} />
            <Box id="issues" label="Complaints raised" value={n0(d.issues.n)} color={d.issues.open ? C.r : undefined} sub={`${n0(d.issues.open)} open · ${n0(d.issues.urgent)} high priority`} />
            <Box id="issues" label="Complaints resolved" value={n0(d.issues.resolved)} color={d.issues.resolved ? C.g : undefined} sub={pct(d.issues.resolved, d.issues.n)} />
          </div></div>
        <div><div className="cod-sub">Customers</div>
          <div className="cod-mini four">
            <Box id="newCustomers" label="New customers" value={n0(d.newCustomers.contracts)} color={d.newCustomers.contracts ? C.g : undefined} sub="contracts started" />
            <Box id="newCustomers" label="Customer records added" value={n0(d.newCustomers.records)} sub="new in the customer list" />
            <Box id="lost" label="Customers lost" value={n0(d.lost.n)} color={d.lost.n ? C.r : C.g} sub={`${n0(d.lost.ended)} ended · ${n0(d.lost.paused)} paused`} />
            <Box id="plan" label={plan ? `Service plan · ${monthName(plan.month)}` : "Service plan"} value={plan ? `${n0(plan.done)} / ${n0(plan.planned)}` : "—"}
              color={plan && plan.shortServices ? C.a : undefined} sub={plan ? `${plural(plan.shortServices, "service")} short · ${plural(plan.shortCustomers, "customer")}` : "no plans set up"} />
          </div></div>
        <div><div className="cod-sub">Service sheets (SOS) · {d.sos.months.map(monthName).join(", ")}</div>
          <div className="cod-mini four">
            <Box id="sos" label="Sheets needed" value={n0(d.sos.needed)} sub="customers with a running contract" />
            <Box id="sos" label="Submitted" value={n0(d.sos.submitted)} color={C.g} sub={`${money(d.sos.submittedValue)} on the sheets`} />
            <Box id="sos" label="Draft, not submitted" value={n0(d.sos.draft)} color={d.sos.draft ? C.a : undefined} sub={`${money(d.sos.draftValue)} waiting`} />
            <Box id="sos" label="No sheet yet" value={n0(d.sos.missing)} color={d.sos.missing ? C.r : C.g} sub="not started" />
          </div></div>
      </div>

      <div className="cod-ops-viz">
        <div className="cod-box cod-ops-card">
          <div className="cod-sub" style={{ marginTop: 0 }}>Where the services stand</div>
          {s.total ? <>
            <div className="cod-split" style={{ height: 16 }}>
              {flow.filter((p) => p.v > 0).map((p, i) => <div key={p.label} className="cod-gx" data-tip={`${p.label}: ${n0(p.v)}`} style={{ flex: p.v, background: p.color, ...delay(0.4 + i * 0.08) }} />)}
            </div>
            <div className="cod-ops-legend">
              {flow.map((p) => <span key={p.label} style={{ opacity: p.v ? 1 : 0.5 }}><i style={{ background: p.color }} />{p.label}<b>{n0(p.v)}</b></span>)}
            </div>
          </> : <Empty text="No services dated in this period." />}
        </div>
        <div className="cod-box cod-ops-card">
          <div className="cod-sub" style={{ marginTop: 0 }}>Why not assigned</div>
          {d.notAssigned.reasons.length ? <HBars data={d.notAssigned.reasons.map((x) => ({ ...x, color: /rejected|passed/i.test(x.label) ? C.r : C.a }))} labelWidth={190} /> : <Empty text="Every service has a technician." />}
        </div>
        <div className="cod-box cod-ops-card">
          <div className="cod-sub" style={{ marginTop: 0 }}>Why rescheduled</div>
          {d.rescheduled.reasons.length ? <HBars data={d.rescheduled.reasons} color={C.a} labelWidth={190} /> : <Empty text="Nothing was rescheduled." />}
        </div>
        <div className="cod-box cod-ops-card">
          <div className="cod-sub" style={{ marginTop: 0 }}>Done by service <span className="cod-muted" style={{ fontWeight: 400 }}>· done of scheduled</span></div>
          {d.byService.length ? <HBars data={d.byService.map((x) => ({ label: x.label, v: x.total ? Math.round((x.done / x.total) * 100) : 0, color: C.t }))}
            labelWidth={190} fmt={(v) => `${v}%`} /> : <Empty text="No services in this period." />}
        </div>
      </div>

      <div className="cod-sub-row" style={{ marginTop: 18 }}>
        <div className="cod-sub" style={{ margin: 0 }}>{cur.title}</div>
        <div className="cod-mini-seg cod-ops-seg" role="group" aria-label="List">
          {Object.entries(lists).map(([k, l]) => (
            <button key={k} type="button" className={list === k ? "on" : ""} aria-pressed={list === k} onClick={() => setList(k)}>{l.label}</button>
          ))}
        </div>
      </div>
      {cur.el}
    </>;
  }

  return (
    <section className="cod-panel cod-in-up" style={{ ...delay(0.1), "--acc": META.opsDetail.acc }}>
      <div className="cod-panel-head">
        <h2><Ico id="opsDetail" />{META.opsDetail.title}</h2>
        <span className="cod-panel-note">{d ? "click a number for its list" : ""}{state?.loading && <FiRefreshCw className="cod-spin" size={13} aria-hidden="true" style={{ marginLeft: 6 }} />}</span>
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
    main: b.list ? <AuditsMain b={b} risk={risk} riskColor={riskColor} /> : <>
      <div className="cod-mini four">
        <div className="cod-box">Audits done<b style={{ color: C.g }}>{n0(b.audits.done)}</b></div>
        <div className="cod-box">In progress<b style={{ color: C.b }}>{n0(b.audits.inProgress)}</b></div>
        <div className="cod-box" data-tip="Issues recorded in site audits done in the selected period">Issues found<b style={{ color: b.findings.recorded ? C.a : C.g }}>{n0(b.findings.recorded)}</b></div>
        <div className="cod-box" data-tip="Of those, rated High or Critical risk">High / Critical<b style={{ color: b.findings.highRisk ? C.r : C.g }}>{n0(b.findings.highRisk)}</b></div>
      </div>
      <div className="cod-sub">Site audits · 14 days</div>
      <SingleBars data={b.auditDaily.map((d, i) => ({ label: i === b.auditDaily.length - 1 ? "Today" : dayLabel(d.d), title: d.d.split("-").reverse().join("/"), v: d.n }))} color={C.s} height={110} emptyText="No site audits in the last 14 days." />
      {b.risk && <><div className="cod-sub">Audit issues by risk · this period</div>
          {risk.length ? <HBars data={risk.map((x) => ({ label: titleCase(x.level), v: x.n, color: riskColor[String(x.level).toUpperCase()] || C.n }))} labelWidth={90} /> : <Empty text="No audit issues in this period." />}</>}
    </>,
  };
}

// The Audits tab lists: which audits were done, per customer, and the issues
// they found (all for the selected period), worst risk first. Clicking a risk bar opens the issues at that level.
const AUDIT_STATUS = { SUBMITTED: "Done", AMENDING: "Done (amending)", IN_PROGRESS: "In progress" };
const RISK_LEVELS = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];
function AuditTile({ on, onClick, tip, label, value, color }) {
  return (
    <button type="button" className={`cod-box cod-boxbtn ${on ? "on" : ""}`} aria-pressed={on} data-tip={`${tip ? `${tip}. ` : ""}Click to see the list`} onClick={onClick}>
      {label}<b style={{ color }}>{value}</b>
    </button>
  );
}
// Audits tab: the 4 tiles open the matching list below (done / in progress audits, all issues, Critical + High).
function AuditsMain({ b, risk, riskColor }) {
  const [view, setView] = useState("issues");
  const [status, setStatus] = useState("all");
  const [level, setLevel] = useState("TOP"); // TOP = Critical + High
  const ref = useRef(null);
  const go = (v, st, lv) => {
    setView(v); if (st) setStatus(st); if (lv) setLevel(lv);
    requestAnimationFrame(() => ref.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  return <>
    <div className="cod-mini four">
      <AuditTile label="Audits done" value={n0(b.audits.done)} color={C.g} on={view === "audits" && status === "done"} onClick={() => go("audits", "done")} />
      <AuditTile label="In progress" value={n0(b.audits.inProgress)} color={C.b} on={view === "audits" && status === "progress"} onClick={() => go("audits", "progress")} />
      <AuditTile label="Issues found" value={n0(b.findings.recorded)} color={b.findings.recorded ? C.a : C.g} tip="Issues recorded in site audits done in the selected period"
        on={view === "issues" && level === "ALL"} onClick={() => go("issues", null, "ALL")} />
      <AuditTile label="High / Critical" value={n0(b.findings.highRisk)} color={b.findings.highRisk ? C.r : C.g} tip="Of those, rated High or Critical risk"
        on={view === "issues" && level === "TOP"} onClick={() => go("issues", null, "TOP")} />
    </div>
    <div className="cod-sub">Site audits · 14 days</div>
    <SingleBars data={b.auditDaily.map((d, i) => ({ label: i === b.auditDaily.length - 1 ? "Today" : dayLabel(d.d), title: d.d.split("-").reverse().join("/"), v: d.n }))} color={C.s} height={110} emptyText="No site audits in the last 14 days." />
    <AuditLists b={b} risk={risk} riskColor={riskColor} st={{ view, setView, status, setStatus, level, setLevel, ref }} />
  </>;
}

function AuditLists({ b, risk, riskColor, st }) {
  const { view, setView, status, setStatus, level, setLevel, ref } = st;
  const rc = (lvl) => riskColor[String(lvl || "").toUpperCase()] || C.n;
  const Risk = ({ lvl }) => (lvl ? <span style={{ color: rc(lvl), fontWeight: 600 }}>{titleCase(lvl)}</span> : <span className="cod-muted">—</span>);
  const Num = ({ v, color }) => <span className="cod-num" style={{ color: v ? color : "var(--muted)" }}>{n0(v)}</span>;
  const pickLevel = (lvl) => { setLevel(lvl); setView("issues"); };

  const audits = b.list.filter((a) => status === "all" || (status === "done" ? a.status !== "IN_PROGRESS" : a.status === "IN_PROGRESS"));
  const issues = b.issues.filter((x) => (level === "TOP" ? x.level === "CRITICAL" || x.level === "HIGH" : level === "ALL" || x.level === level));
  const topN = b.issues.filter((x) => x.level === "CRITICAL" || x.level === "HIGH").length;

  return <>
    <div className="cod-sub">Audit issues by risk · this period <span className="cod-muted" style={{ fontWeight: 400 }}>· click a level to list those issues</span></div>
    {risk.length ? (
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {(() => {
          const max = Math.max(1, ...risk.map((x) => x.n));
          return risk.map((x, i) => {
            const lvl = String(x.level).toUpperCase();
            return (
              <button key={x.level} type="button" className={`cod-riskbtn ${view === "issues" && level === lvl ? "on" : ""}`} onClick={() => pickLevel(lvl)} aria-label={`${titleCase(x.level)}: ${x.n} issues. Show them`}>
                <span className="cod-ellip" style={{ width: 90 }}>{titleCase(x.level)}</span>
                <div className="cod-track" style={{ height: 10 }}><div className="cod-gx" style={{ width: `${Math.max(3, (x.n / max) * 100)}%`, background: rc(lvl), ...delay(0.4 + i * 0.07) }} /></div>
                <b style={{ minWidth: 44, textAlign: "right" }}>{n0(x.n)}</b>
              </button>
            );
          });
        })()}
      </div>
    ) : <Empty text="No audit issues in this period." />}

    <div className="cod-sub-row" style={{ marginTop: 20, scrollMarginTop: 12 }} ref={ref}>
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
        { l: "Crit", w: "44px" }, { l: "High", w: "44px" }, { l: "Med", w: "44px" }, { l: "Low", w: "44px" }, { l: "Issues", w: "50px" }]}
      rows={audits} render={(a) => <>
        <span className="cod-ellip" style={{ fontWeight: 500 }}>{a.no}</span><span>{dmy(a.d)}</span>
        <span className="cod-ellip" title={a.customer}>{a.customer}</span><span className="cod-ellip" title={a.site}>{a.site}</span>
        <span className="cod-ellip">{a.auditor}</span>
        <span style={{ color: a.status === "IN_PROGRESS" ? C.b : C.g, fontWeight: 600 }}>{AUDIT_STATUS[a.status] || titleCase(a.status)}</span>
        <Risk lvl={a.risk} />
        <Num v={a.c} color={C.r} /><Num v={a.h} color={C.r} /><Num v={a.m} color={C.a} /><Num v={a.l} color={C.g} /><Num v={a.issues} color={C.a} />
      </>} />}

    {view === "customers" && <BwTable empty="No customers with audits in this period."
      cols={[{ l: "Customer", w: "minmax(0, 2fr)" }, { l: "Audits" }, { l: "Last audit" }, { l: "Critical" }, { l: "High" }, { l: "All issues" }]}
      rows={b.customers} render={(c) => <>
        <span className="cod-ellip" style={{ fontWeight: 500 }} title={c.customer}>{c.customer}</span>
        <Num v={c.audits} color="var(--ink)" /><span>{dmy(c.last)}</span>
        <Num v={c.critical} color={C.r} /><Num v={c.high} color={C.r} /><Num v={c.issues} color={C.a} />
      </>} />}

    {view === "issues" && <BwTable empty="No issues at this level in this period."
      cols={[{ l: "Risk", w: "80px" }, { l: "Issue", w: "minmax(0, 2fr)" }, { l: "Customer / site", w: "minmax(0, 1.6fr)" }, { l: "Audit no" }, { l: "Action by", w: "90px" }, { l: "Customer action", w: "minmax(0, 1.8fr)" }]}
      rows={issues} render={(x) => <>
        <Risk lvl={x.level} />
        <span className="cod-ellip" title={x.title} style={{ fontWeight: 500 }}>{x.title}</span>
        <span className="cod-ellip" title={`${x.customer} · ${x.site}`}>{x.customer} <span className="cod-muted">· {x.site}</span></span>
        <span className="cod-ellip">{x.no}</span>
        <span>{x.due ? dmy(x.due) : "—"}</span>
        <span className="cod-ellip" title={x.action}>{x.action || "—"}</span>
      </>} />}
  </>;
}

// Clients: the inactive and the new customers are listed by name, in view.
const CL_ROWS = 15;
// One page of a long list (15 a page) and its page numbers.
function usePaged(rows, size = CL_ROWS) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const cur = Math.min(page, pages);
  return {
    shown: rows.slice((cur - 1) * size, cur * size),
    offset: (cur - 1) * size,
    pager: <Pager page={cur} pages={pages} onPage={setPage} from={(cur - 1) * size + 1} to={Math.min(cur * size, rows.length)} total={rows.length} />,
  };
}
// A table with page numbers: cols [{ l, w?, num? }], render(row, i) -> cells.
function PagedTable({ cols, rows, render, empty }) {
  const { shown, offset, pager } = usePaged(rows);
  if (!rows.length) return <Empty text={empty} />;
  const grid = { gridTemplateColumns: cols.map((c) => c.w || "minmax(0, 1fr)").join(" ") };
  return <>
    <div className="cod-pt-row head" style={grid}>{cols.map((c) => <span key={c.l} className={c.num ? "num" : ""}>{c.l}</span>)}</div>
    {shown.map((r, i) => <div key={offset + i} className="cod-pt-row" style={grid}>{render(r, offset + i)}</div>)}
    {pager}
  </>;
}
// Page numbers: 1 … 4 5 6 … 41 (current page in the middle).
function pageList(cur, total) {
  const set = new Set([1, total, cur - 1, cur, cur + 1].filter((p) => p >= 1 && p <= total));
  const out = [];
  [...set].sort((a, b) => a - b).forEach((p, i, arr) => { if (i && p - arr[i - 1] > 1) out.push("…"); out.push(p); });
  return out;
}
function Pager({ page, pages, onPage, from, to, total }) {
  if (pages <= 1) return null;
  return (
    <div className="cod-pgn">
      <span className="cod-muted">{n0(from)}–{n0(to)} of {n0(total)}</span>
      <div className="cod-pgn-btns">
        <button type="button" disabled={page === 1} onClick={() => onPage(page - 1)} aria-label="Previous page">‹</button>
        {pageList(page, pages).map((p, i) => (p === "…"
          ? <span key={`g${i}`} className="cod-pgn-gap">…</span>
          : <button key={p} type="button" className={p === page ? "on" : ""} aria-current={p === page ? "page" : undefined} onClick={() => onPage(p)}>{p}</button>))}
        <button type="button" disabled={page === pages} onClick={() => onPage(page + 1)} aria-label="Next page">›</button>
      </div>
    </div>
  );
}

function ClientTable({ title, n, rows, due = false, empty, total = 0 }) {
  const { shown, pager } = usePaged(rows);
  return (
    <div className="cod-donut cod-cl-table">
      <div className="cod-donut-title cod-cl-title">{title}<span className={`cod-cl-count ${due ? "bad" : "good"}`}>{n0(n)}</span></div>
      {rows.length ? <>
        <div className={`cod-cl-row head ${due ? "due" : ""}`}><span>Customer</span>{due && <span>Still due</span>}<span>Sites</span><span>Added</span></div>
        {shown.map((x, i) => (
          <div key={`${x.name}-${i}`} className={`cod-cl-row ${due ? "due" : ""}`} data-tip={x.type ? `${x.name} · ${titleCase(x.type)}` : x.name}>
            <span className="cod-cl-name"><i className="cod-cl-av" style={{ background: PAL[(x.name || "").length % PAL.length] }}>{(x.name || "?").trim().slice(0, 1).toUpperCase()}</i><span className="cod-ellip">{x.name}</span></span>
            {due && <b className="cod-num" style={{ color: x.due ? C.r : "var(--muted)" }}>{x.due ? money(x.due) : "—"}</b>}
            <span className="cod-num" style={{ color: x.sites ? "var(--ink)" : C.a }}>{n0(x.sites)}</span>
            <span>{dmy(x.d)}</span>
          </div>
        ))}
        {due && total > 0 && <div className="cod-cl-row due total"><span>Total still due</span><b className="cod-num" style={{ color: C.r }}>{money(total)}</b><span /><span /></div>}
        {pager}
      </> : <Empty text={empty} />}
    </div>
  );
}

function ClientsMain({ c }) {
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
    </div>
    {c.newMonthly && <>
      <div className="cod-sub">Charts</div>
      <div className="cod-donuts">
        <Donut title="Customers" center={n0(c.active + c.inactive)} centerLabel="in total" empty="No customers"
          parts={[{ key: "a", label: "Active", n: c.active, color: C.g }, { key: "i", label: "Inactive", n: c.inactive, color: C.n }]} />
        <Donut title="Contracts" center={c.active ? `${Math.round((c.withContract / c.active) * 100)}%` : "0"} centerLabel="have a contract" empty="No active customers"
          parts={[{ key: "y", label: "Running contract", n: c.withContract, color: C.t }, { key: "n", label: "No running contract", n: c.withoutContract, color: C.a }]} />
        {c.byType && <Donut title="Customers by type" center={n0(c.active)} centerLabel="active" empty="No customers"
          parts={slices(c.byType.map((t) => ({ label: titleCase(t.type), v: t.n })))} />}
      </div>
      <div className="cod-donuts" style={{ marginTop: 14 }}>
        <ChartCard title="New customers" sub="6 months">
          <MiniBars data={c.newMonthly.map((m) => ({ x: m.label, n: m.n }))} series={[{ k: "n", label: "New customers", color: C.g }]} empty="No new customers in the last 6 months." />
        </ChartCard>
        <ChartCard title="Owe the most" sub="outstanding today">
          <MiniBars horizontal fmt={money} data={c.topOwing.map((t) => ({ x: short(t.name), full: t.name, v: t.v }))} series={[{ k: "v", label: "Outstanding", color: C.r }]} empty="Nothing outstanding." />
        </ChartCard>
        <ChartCard title="Top customers by invoiced value" sub="this period">
          <MiniBars horizontal fmt={money} data={c.top.map((t) => ({ x: short(t.name), full: t.name, v: t.v }))} series={[{ k: "v", label: "Invoiced", color: C.t }]} empty="No invoices issued from Billing in this period." />
        </ChartCard>
      </div>
    </>}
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

// Problem board, chart + list. Left: problems per team as red/amber bars (click one to filter).
// Right: the most urgent problems as a list with page numbers.
const PB_ROW_H = 50;
function ProblemBoard({ mis, error, fit }) {
  const [filter, setFilter] = useState(null); // { t: "team" | "person", k }
  const [redOnly, setRedOnly] = useState(false);
  const [page, setPage] = useState(1);
  const boxRef = useRef(null);
  const peopleRef = useRef(null);
  const h = useBoxHeight(boxRef, fit, !!mis);
  const ph = useBoxHeight(peopleRef, true, !!mis);
  if (error) return <div className="cod-error">The Problem board could not load. It will retry at the next refresh.</div>;
  if (!mis) return <div className="cod-skel" style={{ height: 320 }} />;

  const areas = (mis.byModule || []).filter((m) => m.n > 0 || m.error).sort((a, b) => b.red - a.red || b.n - a.n);
  const max = Math.max(1, ...areas.map((a) => a.n));
  const team = filter?.t === "team" ? filter.k : null;
  const person = filter?.t === "person" ? filter.k : null;
  const sel = areas.find((a) => a.module === team);
  const owner = (mis.owners || []).find((o) => o.name === person);
  const base = sel ? sel.rows || [] : owner ? mis.rowsByOwner?.[owner.name] || [] : mis.rows || [];
  const rows = redOnly ? base.filter((r) => r.severity === "RED") : base;
  const size = fit ? Math.max(4, Math.floor((h - 100) / PB_ROW_H)) : CL_ROWS;
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const cur = Math.min(page, pages);
  const shown = rows.slice((cur - 1) * size, cur * size);
  const pick = (t, k) => { setFilter((f) => (k == null || (f?.t === t && f.k === k) ? null : { t, k })); setPage(1); };
  const total = sel ? sel.n : owner ? owner.n : mis.total;
  const owners = (mis.owners || []).slice(0, Math.max(1, Math.floor((ph + 4) / 38)));

  return <div className="cod-board cod-pb">
    <div className="cod-board-bar">
      <div className="cod-board-sum">
        <span><b className={`cod-num ${mis.red ? "cod-beat" : ""}`} style={{ color: C.r, fontSize: 22 }}><Count value={mis.total} /></b> problems</span>
        <span><b className="cod-num" style={{ color: C.r }}>{n0(mis.red)}</b> red</span>
        {mis.atStake ? <span data-tip="Unpaid invoices, invoices missing in Accounts, drafts and Brigade work without a PO"><b className="cod-num">{money(mis.atStake)}</b> at stake</span> : null}
        {mis.noOwner ? <span data-tip="No person assigned in the system"><b className="cod-num" style={{ color: C.a }}>{n0(mis.noOwner)}</b> with no owner</span> : null}
      </div>
    </div>
    <div className="cod-pb-body">
      <div className="cod-pb-chart">
        <div className="cod-pb-title"><b>Problems by team</b><span className="cod-pb-key"><i className="red" />red <i className="amber" />amber</span></div>
        <button type="button" className={`cod-pb-bar all ${!filter ? "on" : ""}`} onClick={() => pick("team", null)}>
          <span className="cod-pb-name">All teams</span><b className="cod-num">{n0(mis.total)}</b>
        </button>
        {areas.map((a, i) => (
          <button key={a.module} type="button" className={`cod-pb-bar ${team === a.module ? "on" : ""}`} aria-pressed={team === a.module}
            onClick={() => pick("team", a.module)} data-tip={`${a.module}: ${n0(a.n)} problems, ${n0(a.red)} red${a.v ? ` · ${money(a.v)}` : ""} · next step: ${a.next}`}>
            <span className="cod-pb-name"><span className="cod-mtag">{a.tag}</span><span className="cod-ellip">{a.module}</span></span>
            <span className="cod-pb-track">
              {a.error ? <span className="cod-muted" style={{ fontSize: 11 }}>could not load</span> : <>
                <span className="cod-pb-seg red" style={{ width: `${(a.red / max) * 100}%`, animationDelay: `${0.05 + i * 0.04}s` }} />
                <span className="cod-pb-seg amber" style={{ width: `${((a.n - a.red) / max) * 100}%`, animationDelay: `${0.05 + i * 0.04}s` }} />
              </>}
            </span>
            <b className="cod-num">{a.error ? "?" : n0(a.n)}</b>
          </button>
        ))}
        <div className="cod-pb-title cod-pb-sub"><b>Who has the most</b><span className="cod-muted">click a person to see their problems</span></div>
        <div className="cod-pb-people" ref={peopleRef}>
          <div className="cod-pb-people-in">
            {owners.length ? owners.map((o) => (
              <button key={o.name} type="button" className={`cod-pb-person ${person === o.name ? "on" : ""}`} aria-pressed={person === o.name}
                onClick={() => pick("person", o.name)} data-tip={`${o.name}: ${o.modules.map((m) => `${m.module} ${m.n}`).join(", ")} · oldest ${n0(o.oldest)} days`}>
                <span className="cod-ellip"><b>{o.name}</b><span className="cod-muted"> · {o.modules.slice(0, 2).map((m) => m.module).join(", ")}</span></span>
                <span className="cod-pb-pn">{o.red ? <span style={{ color: C.r }}>{n0(o.red)} red</span> : null}{o.red && o.red < o.n ? " · " : ""}{o.red < o.n ? <span style={{ color: C.a }}>{n0(o.n - o.red)} amber</span> : null}</span>
              </button>
            )) : <Empty text="No one has open problems." />}
          </div>
        </div>
      </div>
      <div className="cod-pb-list" ref={boxRef}>
        <div className="cod-pb-title">
          <b>{sel ? sel.module : owner ? owner.name : "Top problems"}</b>
          <span className="cod-muted">{rows.length < total ? `most urgent ${n0(rows.length)} of ${n0(total)}` : `${n0(rows.length)} problems`}</span>
          <span className="cod-mini-seg" role="group" aria-label="Severity">
            {[[false, "All"], [true, "Red only"]].map(([k, l]) => (
              <button key={l} type="button" className={redOnly === k ? "on" : ""} aria-pressed={redOnly === k} onClick={() => { setRedOnly(k); setPage(1); }}>{l}</button>
            ))}
          </span>
        </div>
        {shown.length ? <>
          <div className="cod-pb-rows">
            {shown.map((r, i) => (
              <div key={`${r.tag}-${cur}-${i}`} className={`cod-pb-row cod-rise ${r.severity === "RED" ? "red" : "amber"}`} style={delay(0.03 + i * 0.02)} data-tip={`Next step: ${r.next}`}>
                <span className="cod-mtag">{r.tag}</span>
                <div className="cod-pb-main">
                  <b className="cod-ellip" title={r.what}>{r.what}</b>
                  <span className="cod-ellip cod-muted" title={`${r.customer} · ${r.owner}`}>{r.customer} · {r.noOwner ? <em>no owner ({r.owner})</em> : r.owner}</span>
                </div>
                <div className="cod-pb-side">
                  <b className="cod-num" style={{ color: r.severity === "RED" ? C.r : C.a }}>{r.days ? `${n0(r.days)} d` : "today"}</b>
                  {r.amount != null && <small className="cod-num">{money(r.amount)}</small>}
                </div>
              </div>
            ))}
          </div>
          {pages > 1 && <Pager page={cur} pages={pages} onPage={setPage} from={(cur - 1) * size + 1} to={Math.min(cur * size, rows.length)} total={rows.length} />}
        </> : <Empty text={redOnly ? "No red problems here." : "No problems here."} />}
      </div>
    </div>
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
  { id: "operations", label: "Operations", icon: "operations", panels: ["opsDetail", "operations"] },
  { id: "sales", label: "Sales Growth", icon: "sales", panels: ["sales"] },
  { id: "customer", label: "Complaints & Feedback", icon: "customer", panels: ["customer"] },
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
  // Done on Refresh and period change; the hourly auto-refresh does not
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
    bri = D("brigade"), mis = D("missed");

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
    cus && { label: "Customers at risk", upIsGood: false, value: cus.atRisk, note: "2+ problems at once", s: cus.atRisk ? "r" : "g" },
  ];
  const TILE_ORDER = ["Invoiced", "Collected", "Outstanding", "90+ days due", "Services completed", "Missed services", "Open complaints", "Customer satisfaction", "New leads", "Sales pipeline", "Orders won", "Customers at risk"];
  const tileFor = (label) => tiles[TILE_ORDER.indexOf(label)];
  // Each headline tile opens the tab that breaks its number down.
  const TILE_TAB = {
    Invoiced: "accounts", Collected: "collection", Outstanding: "collection", "90+ days due": "collection",
    "Services completed": "operations", "Missed services": "operations",
    "Open complaints": "customer", "Customer satisfaction": "customer", "Customers at risk": "customer",
    "New leads": "sales", "Sales pipeline": "sales", "Orders won": "sales",
  };
  const statusWord = { g: "On track", a: "Watch", r: "Act today", t: "Info", n: "No data" };

  // ---------- company pulse ----------
  const collectionRate = fin && fin.invoiced ? Math.min(100, Math.round((fin.collected / fin.invoiced) * 100)) : null;
  const areas = [
    { name: "Collection rate", v: collectionRate, hint: "collected ÷ invoiced" },
    { name: "Services on time", v: ops?.completedPct ?? null, hint: "completed ÷ scheduled" },
    { name: "Lead follow-ups on time", v: sal?.followUpOnTimePct ?? null, hint: "done by due date" },
    { name: "Complaints within SLA", v: cus?.withinSlaPct ?? null, hint: "open under 48 h" },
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
  if (bri?.findings?.highRisk) actions.push(`follow up ${bri.findings.highRisk} high-risk audit issue${bri.findings.highRisk > 1 ? "s" : ""}`);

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
        return k ? <Tile key={label} k={k} i={i} statusWord={statusWord} onOpen={TILE_TAB[label] ? () => pickTab(TILE_TAB[label]) : undefined} /> : <div key={label} className="cod-tile"><div className="cod-skel" style={{ height: 74 }} /></div>;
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

  const panel = (id, d, from) => <Panel key={id} id={id} state={sections[id]} render={BODIES[id]} d={d} from={from} />;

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
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : ""}
              style={{ "--acc": META[t.icon].acc }} onClick={() => pickTab(t.id)}>
              <Ico id={t.icon} size={13} />{t.label}
            </button>
          ))}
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
              : id === "opsDetail" ? <OpsDetail key={id} query={query} refreshKey={freshKey} />
              : id === "billingGlance" ? <BillingGlance key={id} query={query} refreshKey={freshKey} />
                : panel(id, 0.1 + i * 0.1, "up")))}
          </div>
        )}

        {!one && <div className="cod-foot">Company Overview · live from all modules · refreshes every hour (use Refresh for the latest) · admin only · {tab === "overview" ? "click an area card for its full details" : "pick a tab above"}</div>}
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
