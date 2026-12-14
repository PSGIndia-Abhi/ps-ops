import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiAlertCircle, FiArrowLeft, FiCheckCircle, FiClock, FiDownload, FiDroplet, FiEdit3, FiFileText, FiHome, FiInbox, FiLayers, FiPieChart, FiSearch, FiTool, FiX } from "react-icons/fi";
import { Cell, Pie, PieChart, Tooltip } from "recharts";
import { apiFetch, safeJson } from "../../api";
import { BarList, Card, FilterSelect, Pill, StatTile, Table } from "./reportParts";
import { showDate } from "./reportUtils";
import "./ReportsHub.css";
import BrandLoader from "../../components/BrandLoader";

// Reports > Brigade (/admin/reports/brigade), admin only. For a period (from - to) and a property:
//   Total requests (with / without PO, by request date), Completed requests (flat by flat, by
//   completion date), Paint and Deep cleaning (done / pending), Invoice copies (received / not -
//   ticked here) and Floor guards installed. Each tile opens its list below; Excel downloads it all.
// API: GET /api/reports/brigade?from=&to=&company_id=[&format=xlsx]
//      PUT /api/reports/brigade/invoices/:id/copy { received }
const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const pad = (n) => String(n).padStart(2, "0");
const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const STATE = { DONE: ["Done", "ok"], PENDING: ["Pending", "warn"], NOT_BOOKED: ["Not booked yet", "muted"] };
// A pending flat (saved, not booked) is "Not booked yet"; a booked service is Done or Pending.
const stateOf = (s) => (s.not_booked ? "NOT_BOOKED" : s.done ? "DONE" : "PENDING");

// inPanel: opened from the Brigade panel (Brigade Executive) - no "All reports" link back to the admin hub.
export default function BrigadeReport({ inPanel = false }) {
  const navigate = useNavigate();
  const [from, setFrom] = useState(() => `${todayYmd().slice(0, 7)}-01`);
  const [to, setTo] = useState(todayYmd);
  const [company, setCompany] = useState("");
  const [properties, setProperties] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("dashboard");
  const [search, setSearch] = useState("");
  const [busyInvoice, setBusyInvoice] = useState("");
  const [downloading, setDownloading] = useState(false);

  const query = `?from=${from}&to=${to}${company ? `&company_id=${encodeURIComponent(company)}` : ""}`;

  useEffect(() => {
    apiFetch("/api/brigade/properties")
      .then(safeJson)
      .then((rows) => setProperties(Array.isArray(rows) ? rows : []))
      .catch(() => setProperties([]));
  }, []);

  useEffect(() => {
    let live = true;
    setLoading(true);
    apiFetch(`/api/reports/brigade${query}`)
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
      const res = await apiFetch(`/api/reports/brigade${query}&format=xlsx${sheet ? `&sheet=${encodeURIComponent(sheet)}` : ""}`);
      if (!res?.ok) throw new Error((await safeJson(res))?.error || "Could not download the report");
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") || "";
      const name = decodeURIComponent((cd.match(/filename="?([^";]+)"?/) || [])[1] || `Brigade report${sheet ? ` - ${sheet}` : ""}.xlsx`);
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

  // Ticks an invoice's copy as received (or not); the list and the tile update straight away.
  async function setCopy(inv, received) {
    setBusyInvoice(inv.id);
    try {
      const res = await apiFetch(`/api/reports/brigade/invoices/${inv.id}/copy`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ received }),
      });
      if (!res?.ok) throw new Error((await safeJson(res))?.error || "Could not save");
      setData((d) => {
        const invoices = d.lists.invoices.map((i) => (i.id === inv.id ? { ...i, copy_received: received, received_on: received ? todayYmd() : null } : i));
        const got = invoices.filter((i) => i.copy_received).length;
        return {
          ...d,
          lists: { ...d.lists, invoices },
          summary: { ...d.summary, invoices: { total: invoices.length, received: got, not_received: invoices.length - got } },
        };
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyInvoice("");
    }
  }

  const s = data?.summary;
  const q = search.trim().toLowerCase();
  const match = (...vals) => !q || vals.some((v) => String(v || "").toLowerCase().includes(q));
  const lists = useMemo(() => {
    const l = data?.lists;
    if (!l) return null;
    const svc = (x) => match(x.property, x.flat_number, x.service, x.code, x.po_number);
    return {
      requests: l.requests.filter(svc),
      completed_flats: l.completed_flats.filter((f) => match(f.property, f.flat_number, ...f.services.map((x) => x.service))),
      paint: l.paint.filter(svc),
      deep: l.deep.filter(svc),
      invoices: l.invoices.filter((i) => match(i.invoice_number, i.property)),
      floor_guards: l.floor_guards.filter(svc),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, q]);

  const tiles = s && [
    [
      "requests",
      "teal",
      FiInbox,
      "Total requests",
      s.requests.total,
      `${s.requests.booked ?? s.requests.total} booked · ${s.requests.pending ?? 0} pending · ${s.requests.with_po} with PO · ${s.requests.without_po} without PO`,
    ],
    ["completed", "green", FiCheckCircle, "Completed requests", s.completed.services, `${s.completed.flats} flat${s.completed.flats === 1 ? "" : "s"}`],
    ["paint", "violet", FiEdit3, "Paint report", s.paint.total, `${s.paint.done} done · ${s.paint.pending} pending`],
    ["deep", "teal", FiDroplet, "Deep cleaning", s.deep.total, `${s.deep.done} done · ${s.deep.pending} pending`],
    ["invoices", "amber", FiFileText, "Invoice copies", s.invoices.total, `${s.invoices.received} received · ${s.invoices.not_received} not received`],
    ["floor", "rose", FiLayers, "Floor guards installed", s.floor_guards, "completed in the period"],
  ];

  // Excel: the Dashboard downloads the full report (every sheet); a tab downloads only its own sheet.
  const SHEET = { requests: "Requests", completed: "Completed (flat-wise)", paint: "Paint", deep: "Deep cleaning", invoices: "Invoice copies", floor: "Floor guards" };
  const sheet = SHEET[tab] || null;
  const tabCount = { requests: lists?.requests.length, completed: lists?.completed_flats.length, paint: lists?.paint.length, deep: lists?.deep.length, invoices: lists?.invoices.length, floor: lists?.floor_guards.length };
  const TABS = [["dashboard", "Dashboard"], ["requests", "Requests"], ["completed", "Completed"], ["paint", "Paint"], ["deep", "Deep cleaning"], ["invoices", "Invoice copies"], ["floor", "Floor guards"]];

  const serviceTable = (rows, empty) => (
    <Table
      empty={empty}
      head={["Property", "Flat", "Service", "Requested", "Status", "Completed", "PO"]}
      rows={rows.map((x) => [
        x.property || "—",
        <span key="f" className="rp-name"><b>{x.flat_number}</b>{x.bhk && <small>{x.bhk}</small>}</span>,
        <span key="s" className="rp-name"><b>{x.service}</b>{x.code && <small>{x.code}</small>}</span>,
        showDate(x.requested_on),
        <Pill key="p" map={STATE} value={stateOf(x)} />,
        showDate(x.completed_on),
        x.po_number || <span key="n" className="rp-muted">No PO</span>,
      ])}
    />
  );

  return (
    <div className="rh-page rp-page">
      <div className="rh-head rp-head">
        <div>
          {!inPanel && (
            <button type="button" className="rh-back" onClick={() => navigate("/admin/reports")}>
              <FiArrowLeft aria-hidden="true" /> All reports
            </button>
          )}
          <h2>{inPanel ? "Report" : "Brigade report"}</h2>
          <p className="rh-sub">
            {showDate(from)} – {showDate(to)} · {data?.property || "All properties"} · requests by request date, completed by completion date
          </p>
        </div>
        <span className="rp-export">
          <button type="button" className="rp-export-btn" onClick={download} disabled={downloading || !data}>
            <FiDownload aria-hidden="true" /> {downloading ? "Preparing…" : sheet ? `Download ${sheet}` : "Download full report"}
          </button>
        </span>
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
        <span className="brr-prop">
          <FilterSelect label="Property" value={company} onChange={setCompany} allLabel="All properties"
            options={properties.map((p) => [String(p.id), p.display_name || p.name])} />
        </span>
        <label className="rp-search">
          <FiSearch aria-hidden="true" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search flat, service, PO, invoice…" aria-label="Search" />
          {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear search"><FiX /></button>}
        </label>
        <div className="rp-tabs brr-tabs" role="tablist">
          {TABS.map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
              {l} {k !== "dashboard" && tabCount[k] !== undefined && <b>{tabCount[k]}</b>}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="rp-error">{error}</div>}

      {loading && !data ? (
        <BrandLoader label="Loading report" />
      ) : data && tab === "dashboard" ? (
        <BrigadeDashboard data={data} onOpenTab={(t) => { setSearch(""); setTab(t); }} />
      ) : data ? (
        <>
          {/* Each tile opens its list below. */}
          <div className="rp-tiles brr-tiles" style={{ "--n": tiles.length }}>
            {tiles.map(([key, tone, Icon, label, value, note]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                aria-pressed={tab === key}
                className={`brr-tile-btn ${tab === key ? "on" : ""}`}
              >
                <StatTile tone={tone} icon={Icon} label={label} value={value} note={note} />
              </button>
            ))}
          </div>

          {tab === "requests" && serviceTable(lists.requests, "No Brigade requests in this period")}
          {tab === "completed" && (
            <Table
              empty="No requests completed in this period"
              head={["Property", "Flat", "Services completed", "Count"]}
              num={[3]}
              rows={lists.completed_flats.map((f) => [
                f.property || "—",
                <span key="f" className="rp-name"><b>{f.flat_number}</b>{f.bhk && <small>{f.bhk}</small>}</span>,
                <span key="s" className="rp-name">
                  {f.services.map((x, i) => <small key={i}>{x.service} · {showDate(x.completed_on)}</small>)}
                </span>,
                f.services.length,
              ])}
            />
          )}
          {tab === "paint" && serviceTable(lists.paint, "No paint requests in this period")}
          {tab === "deep" && serviceTable(lists.deep, "No deep cleaning requests in this period")}
          {tab === "invoices" && (
            <Table
              empty="No Brigade invoices dated in this period"
              head={["Invoice", "Date", "Property", "Total", "Copy received"]}
              num={[3]}
              rows={lists.invoices.map((i) => [
                <b key="n">{i.invoice_number}</b>,
                showDate(i.invoice_date),
                i.property || "—",
                inr.format(i.total),
                <label key="c" style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                  <input type="checkbox" checked={i.copy_received} disabled={busyInvoice === i.id} onChange={(e) => setCopy(i, e.target.checked)} />
                  {i.copy_received ? <span className="rp-name"><b>Received</b><small>{showDate(i.received_on)}{i.received_by ? ` · ${i.received_by}` : ""}</small></span> : <span className="rp-warn">Not received</span>}
                </label>,
              ])}
            />
          )}
          {tab === "floor" && serviceTable(lists.floor_guards, "No floor guards installed in this period")}
        </>
      ) : null}
    </div>
  );
}

const DONUT = [["done", "Done", "#10b981"], ["pending", "Pending", "#f59e0b"], ["not_booked", "Not booked yet", "#94a3b8"]];
const pct = (a, b) => (b ? Math.round((a * 100) / b) : 0);

/** Brigade dashboard: headline, service status, by property, by service, paint / deep cleaning, invoice copies, completed flats. */
function BrigadeDashboard({ data, onOpenTab }) {
  const s = data.summary;
  const l = data.lists;
  const req = l.requests;
  const status = { done: req.filter((x) => !x.not_booked && x.done).length, pending: req.filter((x) => !x.not_booked && !x.done).length, not_booked: req.filter((x) => x.not_booked).length };
  const group = (rows, key) => {
    const m = new Map();
    for (const r of rows) { const k = r[key] || "—"; m.set(k, (m.get(k) || 0) + 1); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const byProperty = group(req, "property");
  const byService = group(req, "service");
  const slices = DONUT.map(([k, label, color]) => ({ key: k, label, color, value: status[k] })).filter((x) => x.value);
  const notReceived = l.invoices.filter((i) => !i.copy_received);
  const recent = [...l.completed_flats].slice(0, 5);

  return (
    <div className="fd-grid sd-dash">
      <section className="fd-card sd-hero">
        <BrRing value={pct(status.done, s.requests.total)} />
        <div className="sd-hero-main">
          <span className="fd-hero-label">Brigade requests in this period</span>
          <b>{s.requests.total}<small> request{s.requests.total === 1 ? "" : "s"} · {s.completed.services} completed</small></b>
          <div className="sd-kpis">
            <div className="green"><i aria-hidden="true"><FiCheckCircle /></i><b>{s.completed.flats}</b><span>flats completed</span></div>
            <div className="amber"><i aria-hidden="true"><FiClock /></i><b>{s.requests.pending ?? status.pending}</b><span>pending</span></div>
            <div className="blue"><i aria-hidden="true"><FiFileText /></i><b>{s.requests.with_po}</b><span>with PO · {s.requests.without_po} without</span></div>
            <div className="violet"><i aria-hidden="true"><FiLayers /></i><b>{s.floor_guards}</b><span>floor guards installed</span></div>
          </div>
        </div>
      </section>

      <Card title="Request status" sub="All requests in the period" icon={FiPieChart} tone="blue" actions={[{ label: "Open requests", onClick: () => onOpenTab("requests") }]}>
        {!req.length ? <div className="fd-empty">No Brigade requests in this period</div> : (
          <div className="brr-donut">
            <div className="brr-donut-chart">
              <PieChart width={170} height={170}>
                <Pie data={slices} dataKey="value" nameKey="label" cx={85} cy={85} innerRadius={54} outerRadius={78} paddingAngle={slices.length > 1 ? 3 : 0} cornerRadius={6} stroke="none">
                  {slices.map((x) => <Cell key={x.key} fill={x.color} />)}
                </Pie>
                <Tooltip />
              </PieChart>
              <span className="brr-donut-mid"><b>{req.length}</b><small>requests</small></span>
            </div>
            <ul className="tk2-legend">
              {DONUT.map(([k, label, color]) => (
                <li key={k} style={{ "--c": color }}>
                  <span className="ico" aria-hidden="true">{k === "done" ? <FiCheckCircle /> : k === "pending" ? <FiClock /> : <FiAlertCircle />}</span>
                  <span className="txt"><b>{status[k]}</b><small>{label}</small></span>
                  <span className="bar"><i style={{ width: `${pct(status[k], req.length)}%` }} /></span>
                  <em>{pct(status[k], req.length)}%</em>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card title="Requests by property" sub="Where the requests came from" icon={FiHome} tone="teal" actions={[{ label: "Open requests", onClick: () => onOpenTab("requests") }]}>
        <BarList rows={byProperty.slice(0, 8).map(([k, v]) => ({ label: k, value: v }))} total={req.length} empty="No requests in this period" />
      </Card>

      <Card title="Requests by service" sub="What was asked for" icon={FiTool} tone="violet">
        <BarList rows={byService.slice(0, 8).map(([k, v]) => ({ label: k, value: v, tone: "good" }))} total={req.length} empty="No requests in this period" />
      </Card>

      <Card title="Paint and deep cleaning" sub="Done vs pending" icon={FiEdit3} tone="amber">
        <div className="brr-pair">
          {[["paint", "Paint", <FiEdit3 key="i" />, "#8b5cf6", s.paint], ["deep", "Deep cleaning", <FiDroplet key="i" />, "#0d9488", s.deep]].map(([k, label, icon, color, x]) => (
            <button key={k} type="button" className="brr-pair-item" style={{ "--c": color }} onClick={() => onOpenTab(k)}>
              <span className="ico" aria-hidden="true">{icon}</span>
              <span className="txt"><b>{x.total}</b><small>{label}</small></span>
              <span className="brr-split" role="img" aria-label={`${x.done} done, ${x.pending} pending`}>
                {x.done > 0 && <i className="done" style={{ flexGrow: x.done }} />}
                {x.pending > 0 && <i className="pend" style={{ flexGrow: x.pending }} />}
              </span>
              <em>{x.done} done · {x.pending} pending</em>
            </button>
          ))}
        </div>
      </Card>

      <Card title="Invoice copies" sub="Signed copies back from the property" icon={FiFileText} tone="rose"
        actions={[{ label: "Open invoice copies", onClick: () => onOpenTab("invoices") }]}>
        {!s.invoices.total ? <div className="fd-empty">No Brigade invoices dated in this period</div> : (
          <>
            <div className="brr-inv">
              <span><b>{s.invoices.received}</b><small>received</small></span>
              <span className="warn"><b>{s.invoices.not_received}</b><small>not received</small></span>
              <span className="brr-inv-bar"><i style={{ width: `${pct(s.invoices.received, s.invoices.total)}%` }} /></span>
            </div>
            {notReceived.length > 0 && (
              <ul className="tk-feed">
                {notReceived.slice(0, 4).map((i) => (
                  <li key={i.id} className="warn">
                    <span className="tk-feed-top"><b>{i.invoice_number}</b><small>{showDate(i.invoice_date)}</small></span>
                    <span>{i.property || "—"} · {inr.format(i.total)}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Card>

      <Card title="Recently completed flats" sub="By completion date" icon={FiInbox} tone="green"
        actions={[l.completed_flats.length > 0 && { label: `Open all ${l.completed_flats.length}`, onClick: () => onOpenTab("completed") }]}>
        {!recent.length ? <div className="fd-empty">No requests completed in this period</div> : (
          <ul className="tk-feed">
            {recent.map((f, i) => (
              <li key={`${f.flat_number}-${i}`} className="info">
                <span className="tk-feed-top"><b>{f.flat_number}{f.bhk ? ` · ${f.bhk}` : ""}</b><small>{f.property || ""}</small></span>
                <span>{f.services.map((x) => x.service).join(", ")}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function BrRing({ value }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(value, 100));
  return (
    <svg className="sd-ring" viewBox="0 0 132 132" role="img" aria-label={`${v}% done`}>
      <circle cx="66" cy="66" r={r} fill="none" stroke="#e8eef8" strokeWidth="14" />
      {v > 0 && <circle cx="66" cy="66" r={r} fill="none" stroke="url(#brRing)" strokeWidth="14" strokeLinecap="round" strokeDasharray={`${(v / 100) * c} ${c}`} transform="rotate(-90 66 66)" />}
      <defs><linearGradient id="brRing" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#34d399" /><stop offset="100%" stopColor="#0d9488" /></linearGradient></defs>
      <text x="66" y="66" textAnchor="middle" className="sd-ring-v">{v}%</text>
      <text x="66" y="86" textAnchor="middle" className="sd-ring-l">done</text>
    </svg>
  );
}
