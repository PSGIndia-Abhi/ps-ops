import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiArrowLeft, FiCheckCircle, FiDownload, FiDroplet, FiEdit3, FiFileText, FiInbox, FiLayers, FiSearch, FiX } from "react-icons/fi";
import { apiFetch, safeJson } from "../../api";
import { Pill, StatTile, Table } from "./reportParts";
import { showDate } from "./reportUtils";
import "./ReportsHub.css";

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

export default function BrigadeReport() {
  const navigate = useNavigate();
  const [from, setFrom] = useState(() => `${todayYmd().slice(0, 7)}-01`);
  const [to, setTo] = useState(todayYmd);
  const [company, setCompany] = useState("");
  const [properties, setProperties] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("requests");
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
      const res = await apiFetch(`/api/reports/brigade${query}&format=xlsx`);
      if (!res?.ok) throw new Error((await safeJson(res))?.error || "Could not download the report");
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") || "";
      const name = decodeURIComponent((cd.match(/filename="?([^";]+)"?/) || [])[1] || "Brigade report.xlsx");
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
          <button type="button" className="rh-back" onClick={() => navigate("/admin/reports")}>
            <FiArrowLeft aria-hidden="true" /> All reports
          </button>
          <h2>Brigade report</h2>
          <p className="rh-sub">
            {showDate(from)} – {showDate(to)} · {data?.property || "All properties"} · requests by request date, completed by completion date
          </p>
        </div>
        <button type="button" className="rh-back" onClick={download} disabled={downloading || !data}>
          <FiDownload aria-hidden="true" /> {downloading ? "Preparing…" : "Excel"}
        </button>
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
        <label className="rp-month">
          <select value={company} onChange={(e) => setCompany(e.target.value)} aria-label="Property" style={{ border: 0, outline: 0, font: "inherit", fontSize: 14, background: "transparent", color: "#0f172a" }}>
            <option value="">All properties</option>
            {properties.map((p) => <option key={p.id} value={p.id}>{p.display_name || p.name}</option>)}
          </select>
        </label>
        <label className="rp-search">
          <FiSearch aria-hidden="true" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search flat, service, PO, invoice…" aria-label="Search" />
          {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear search"><FiX /></button>}
        </label>
      </div>

      {error && <div className="rp-error">{error}</div>}

      {loading && !data ? (
        <div className="rp-loading">Loading report…</div>
      ) : data ? (
        <>
          {/* Each tile opens its list below. */}
          <div className="rp-tiles">
            {tiles.map(([key, tone, Icon, label, value, note]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                aria-pressed={tab === key}
                style={{ all: "unset", cursor: "pointer", borderRadius: 18, outline: tab === key ? "2px solid #2563eb" : "none", outlineOffset: 2 }}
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
