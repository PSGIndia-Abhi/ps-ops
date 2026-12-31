import { useState } from "react";
import { monthLabel, rupeesShort } from "./format";

// Accounts dashboard charts (AccountsDashboard.jsx):
//   BillingPipeline - funnel: contracts due -> SOS received -> billed -> emailed -> paid
//   ProgressRings   - three gauges: SOS received %, billed %, collected %
//   InvoicedTrend   - last 6 months invoiced, a smooth line over a shaded area, hover per month
// All from GET /billing/dashboard (kpis, trend); no data of their own.

const pct = (n, of) => (of > 0 ? Math.min(100, Math.round((n * 100) / of)) : 0);

/* ---------- Billing pipeline (funnel) ---------- */
// Each step's bar is as long as its count against the first step's, so the drop-off is the picture.
// onOpen(stepKey): opens the list behind a step ("due", "sos", "waiting", "billed", "emailed", "paid").
export function BillingPipeline({ k, onOpen }) {
  const due = k?.due || 0;
  const steps = [
    { key: "due", label: "Contracts due", value: due, color: "#1e3a8a" },
    { key: "sos", label: "SOS received", value: Math.max(0, due - (k?.waiting_sos || 0)), color: "#1d4ed8" },
    { key: "billed", label: "Billed", value: k?.issued || 0, color: "#2563eb" },
    { key: "emailed", label: "Emailed", value: k?.emailed || 0, color: "#3b82f6" },
    { key: "paid", label: "Paid", value: k?.paid_count || 0, color: "#0d9488" },
  ];
  if (!due && !k?.issued) return <div className="ad-empty">Nothing due this month.</div>;
  const base = Math.max(1, due, k?.issued || 0);
  return (
    <div className="dc-funnel" role="list" aria-label="Billing pipeline">
      {steps.map((s, i) => (
        <div key={s.key} role="listitem">
          <button type="button" className="dc-fstep" onClick={onOpen ? () => onOpen(s.key) : undefined} disabled={!onOpen}
            title={`${s.label}: ${s.value}${i ? ` (${pct(s.value, due || base)}% of due)` : ""} - click to open`}>
            <span className="dc-fname">{s.label}</span>
            <span className="dc-ftrack">
              <span className="dc-fbar" style={{ width: `${s.value ? Math.max(6, (s.value * 100) / base) : 0}%`, background: s.color }}>
                {s.value > 0 && <b>{s.value}</b>}
              </span>
            </span>
            <span className="dc-fval">{i === 0 ? s.value : `${pct(s.value, due || base)}%`}</span>
          </button>
          {s.key === "sos" && k?.waiting_sos > 0 && (
            <button type="button" className="dc-fdrop" onClick={onOpen ? () => onOpen("waiting") : undefined} disabled={!onOpen}>▼ {k.waiting_sos} still waiting for SOS →</button>
          )}
        </div>
      ))}
    </div>
  );
}

/* ---------- Progress rings ---------- */
function Ring({ value, color, label, note, onClick }) {
  const r = 48, c = 2 * Math.PI * r;
  return (
    <button type="button" className="dc-ring" onClick={onClick} disabled={!onClick} aria-label={`${label}: ${value}%, ${note} - open`}>
      <svg viewBox="0 0 120 120" width="120" height="120" aria-hidden="true">
        <circle cx="60" cy="60" r={r} fill="none" stroke="#eef2f7" strokeWidth="12" />
        <circle
          cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="12" strokeLinecap="round"
          strokeDasharray={`${(c * value) / 100} ${c}`} transform="rotate(-90 60 60)" className="dc-ring-arc"
        />
        <text x="60" y="67" textAnchor="middle" fontSize="22" fontWeight="700" fill="#0f172a">{value}%</text>
      </svg>
      <b>{label}</b>
      <span>{note}</span>
    </button>
  );
}

// onOpen(key): "sos", "billed" or "paid".
export function ProgressRings({ k, onOpen }) {
  const due = k?.due || 0;
  const sos = Math.max(0, due - (k?.waiting_sos || 0));
  const issued = k?.issued || 0;
  return (
    <div className="dc-rings">
      <Ring value={pct(sos, due)} color="#2563eb" label="SOS received" note={`${sos} of ${due}`} onClick={onOpen && (() => onOpen("sos"))} />
      <Ring value={pct(issued, due)} color="#7c3aed" label="Billed" note={`${issued} of ${due}`} onClick={onOpen && (() => onOpen("billed"))} />
      <Ring value={pct(k?.collected || 0, k?.issued_value || 0)} color="#0d9488" label="Collected" note={`${rupeesShort(k?.collected || 0)} of ${rupeesShort(k?.issued_value || 0)}`} onClick={onOpen && (() => onOpen("paid"))} />
    </div>
  );
}

/* ---------- Invoiced trend (smooth area) ---------- */
// A smooth curve through the points (Catmull-Rom turned into cubic Beziers), kept inside the plot.
function smoothPath(pts) {
  if (pts.length < 2) return "";
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1x = p1.x + (p2.x - p0.x) / 6, c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6, c2y = p2.y - (p3.y - p1.y) / 6;
    const lo = Math.min(p1.y, p2.y), hi = Math.max(p1.y, p2.y); // no overshoot above / below the two points
    d += ` C${c1x} ${Math.min(hi, Math.max(lo, c1y))},${c2x} ${Math.min(hi, Math.max(lo, c2y))},${p2.x} ${p2.y}`;
  }
  return d;
}

// A round top for the y-axis: 1, 2 or 5 times a power of ten above the largest value.
function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].map((m) => m * p).find((x) => x >= v);
}

export function InvoicedTrend({ trend = [], month }) {
  const [hover, setHover] = useState(null);
  const W = 520, H = 210, L = 48, R = 16, T = 36, B = 30;
  const top = niceMax(Math.max(0, ...trend.map((t) => t.value)));
  const x = (i) => L + (i * (W - L - R)) / Math.max(1, trend.length - 1);
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const pts = trend.map((t, i) => ({ x: x(i), y: y(t.value) }));
  const line = smoothPath(pts);
  const area = line && `${line} L${x(trend.length - 1)} ${H - B} L${x(0)} ${H - B} Z`;
  const cur = trend.findIndex((t) => t.month === month);
  const at = hover ?? (cur >= 0 ? cur : trend.length - 1);
  const shown = trend[at];
  const prev = trend[at - 1];
  const change = prev && prev.value > 0 ? Math.round(((shown.value - prev.value) * 100) / prev.value) : null;
  const ticks = [0, top / 2, top];

  if (!trend.length) return <div className="ad-empty">No invoices yet.</div>;
  return (
    <div className="dc-trend">
      <div className="dc-trend-sum">
        <b>{rupeesShort(shown?.value || 0)}</b> in {monthLabel(shown?.month)}
        {change !== null && <span className={change >= 0 ? "up" : "down"}>{change >= 0 ? "▲" : "▼"} {Math.abs(change)}% vs {monthLabel(prev.month).slice(0, 3)}</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="dc-trend-svg" role="img" aria-label="Invoiced value per month, last 6 months" onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id="dc-trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#2563eb" stopOpacity="0.28" />
            <stop offset="1" stopColor="#2563eb" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v === 0 ? "#cbd5e1" : "#eef2f7"} />
            <text x={L - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="#94a3b8">{v === 0 ? "0" : rupeesShort(v)}</text>
          </g>
        ))}
        {area && <path d={area} fill="url(#dc-trend-fill)" />}
        {line && <path d={line} fill="none" stroke="#2563eb" strokeWidth="2.5" strokeLinejoin="round" />}
        {shown && <line x1={x(at)} x2={x(at)} y1={T - 6} y2={H - B} stroke="#cbd5e1" strokeDasharray="3 3" />}
        {pts.map((p, i) => (
          <circle key={trend[i].month} cx={p.x} cy={p.y} r={i === at ? 6 : 3.5} fill="#2563eb" stroke="#fff" strokeWidth={i === at ? 2.5 : 1.5} />
        ))}
        {trend.map((t, i) => (
          <text key={t.month} x={x(i)} y={H - 10} textAnchor="middle" fontSize="11.5" fontWeight={i === at ? 700 : 400} fill={i === at ? "#0f172a" : "#64748b"}>
            {monthLabel(t.month).slice(0, 3)}
          </text>
        ))}
        {shown && (() => {
          const bw = 138, bx = Math.min(W - R - bw, Math.max(L, x(at) - bw / 2));
          return (
            <g pointerEvents="none">
              <rect x={bx} y="2" width={bw} height="28" rx="7" fill="#0f172a" />
              <text x={bx + bw / 2} y="20" textAnchor="middle" fontSize="12" fill="#fff">
                {monthLabel(shown.month).slice(0, 3)} · {rupeesShort(shown.value)} · {shown.invoices} inv.
              </text>
            </g>
          );
        })()}
        {/* Hover targets: one column per month, wider than the dot. */}
        {trend.map((t, i) => (
          <rect key={`hit-${t.month}`} x={x(i) - (W - L - R) / (2 * Math.max(1, trend.length - 1))} y={T - 6} width={(W - L - R) / Math.max(1, trend.length - 1)} height={H - B - T + 6}
            fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
    </div>
  );
}
