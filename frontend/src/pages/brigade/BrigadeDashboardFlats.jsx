import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { brigadeRequest, formatDate, formatInr } from "./brigadeShared";
import { SearchIcon } from "./PoSheet";
import BrigadePager from "./BrigadePager";
import "./brigade.css";

// The projects behind a Brigade dashboard card (/brigade/dashboard/flats?card=...).
// It asks the backend for the same filters the dashboard used, so the list always has exactly as many
// projects as the card showed. A project is one Excel row / one booking for a flat (a flat can have
// several, e.g. extra work on a new PO): its services done, services still waiting (pending request),
// POs, and how much of it is invoiced. The cards on top switch the list; search
// narrows it; "Download" saves what is shown as a CSV that opens in Excel.

const PAGE_SIZE = 50;

const CARDS = [
  { key: "all", label: "Total projects", tone: "sky" },
  { key: "completed", label: "Completed", tone: "aqua" },
  { key: "not_started", label: "Not started", tone: "slate" },
  { key: "no_po", label: "Waiting for a PO", tone: "orange" },
  { key: "ready", label: "Ready to invoice", tone: "green" },
  { key: "todo", label: "Work to do", tone: "rose" },
];
const HELP = {
  all: "Every project - each Excel row or booking is one project.",
  completed: "All work finished.",
  partly: "Some work done, some still to do.",
  not_started: "No work done yet.",
  no_po: "Projects with no PO from Brigade yet.",
  invoiced: "Projects that have an invoice.",
  ready: "Work finished and PO received, invoice not made yet.",
  todo: "Projects with services booked but not done yet.",
};
const STATE = {
  COMPLETED: ["Completed", "done"],
  PARTLY_DONE: ["Partly done", "part"],
  NOT_STARTED: ["Not started", "open"],
};
const FILTER_KEYS = ["from", "to", "company_ids", "services", "po", "status"];

const initials = (name) => String(name || "?").replace(/^brigade\s+/i, "").trim().slice(0, 2).toUpperCase();
const num = (n) => (Number(n) || 0).toLocaleString("en-IN");

function downloadCsv(rows, card) {
  const head = ["Property", "Flat", "BHK", "From", "State", "Services done", "Services waiting", "Services not done", "PO numbers", "Not on a PO", "Invoiced services", "Ready to invoice", "Value done (excl. GST)", "Last service date"];
  const cell = (v) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [head, ...rows.map((f) => [
    f.property, f.flat, f.bhk || "", f.source || "", STATE[f.state]?.[0] || f.state, f.done_services.join("; "), f.waiting_services.join("; "),
    f.open_services.join("; "), f.po_numbers.join("; "), f.no_po ? "Yes" : "", f.invoiced_services, f.ready_services, f.done_value,
    f.last_date ? formatDate(f.last_date) : "",
  ])].map((r) => r.map(cell).join(","));
  const blob = new Blob([`\uFEFF${lines.join("\r\n")}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `brigade-${card.replace(/_/g, "-")}-projects.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function BrigadeDashboardFlats() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const card = CARDS.some((c) => c.key === params.get("card")) ? params.get("card") : "all";
  const label = params.get("label") || "All time";
  const back = params.get("back") || "";

  // the dashboard filters, passed on as they are
  const filterQs = useMemo(() => {
    const q = new URLSearchParams();
    for (const k of FILTER_KEYS) if (params.get(k)) q.set(k, params.get(k));
    return q.toString();
  }, [params]);

  // every flat of the filters (card "all"), kept with the filters it was loaded for; the cards count from it
  const [loaded, setLoaded] = useState({ qs: null, flats: null, error: "" });
  const all = loaded.qs === filterQs ? loaded.flats : null;
  const error = loaded.qs === filterQs ? loaded.error : "";
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    let live = true;
    brigadeRequest(`/api/brigade/dashboard/flats?card=all${filterQs ? `&${filterQs}` : ""}`)
      .then((d) => { if (live) setLoaded({ qs: filterQs, flats: d.flats || [], error: "" }); })
      .catch((err) => live && setLoaded({ qs: filterQs, flats: null, error: err.message || "Failed to load the projects" }));
    return () => { live = false; };
  }, [filterQs]);

  // same rules as the backend's cards (controllers/brigade.controller.js FLAT_CARDS)
  const inCard = useMemo(() => ({
    all: () => true,
    completed: (f) => f.state === "COMPLETED",
    partly: (f) => f.state === "PARTLY_DONE",
    not_started: (f) => f.state === "NOT_STARTED",
    no_po: (f) => f.no_po,
    invoiced: (f) => f.invoiced_services > 0,
    ready: (f) => f.ready_services > 0,
    todo: (f) => f.waiting_services.length > 0 || f.open_services.length > 0,
  }), []);
  const counts = useMemo(() => Object.fromEntries(CARDS.map((c) => [c.key, all ? all.filter(inCard[c.key]).length : null])), [all, inCard]);
  const rows = useMemo(() => (all || []).filter(inCard[card]), [all, card, inCard]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((f) => [f.flat, f.property, f.bhk, f.source, ...f.po_numbers, ...f.done_services, ...f.waiting_services, ...f.open_services]
      .some((v) => String(v || "").toLowerCase().includes(q)));
  }, [rows, query]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const at = Math.min(page, pages);
  const pageRows = shown.slice((at - 1) * PAGE_SIZE, at * PAGE_SIZE);
  const byProperty = useMemo(() => {
    const m = new Map();
    for (const f of rows) m.set(f.property, (m.get(f.property) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows]);

  const pick = (key) => {
    const next = new URLSearchParams(params);
    next.set("card", key);
    setParams(next, { replace: true });
    setPage(1);
  };
  const current = CARDS.find((c) => c.key === card);

  return (
    <div className="bg-page bdz bnp bdf">
      <section className="bdz-hero">
        <div className="bdz-hero-top">
          <div>
            <span className="bdz-eyebrow">Brigade · Dashboard</span>
            <h1>{current.label}</h1>
            <p>{HELP[card]} · {label}</p>
          </div>
          <div className="bdf-actions">
            <button type="button" className="bdf-btn" onClick={() => navigate(`/brigade/dashboard${back ? `?${back}` : ""}`)}>← Back to dashboard</button>
            <button type="button" className="bdf-btn solid" disabled={!shown.length} onClick={() => downloadCsv(shown, card)}>Download (Excel)</button>
          </div>
        </div>
        <div className="bdf-cards" role="tablist" aria-label="Which projects">
          {CARDS.map((c) => (
            <button key={c.key} type="button" role="tab" aria-selected={card === c.key} className={`bdf-card ${c.tone} ${card === c.key ? "on" : ""}`} onClick={() => pick(c.key)}>
              <span>{c.label}</span>
              <b>{counts[c.key] === null ? "…" : num(counts[c.key])}</b>
            </button>
          ))}
        </div>
      </section>

      {error && <div className="bg-error">{error}</div>}

      <section className="bdz-panel bnp-panel">
        {byProperty.length > 1 && (
          <div className="bdf-props" aria-label="Projects by property">
            {byProperty.map(([name, n]) => <span key={name}><i aria-hidden="true">{initials(name)}</i>{name} <b>{num(n)}</b></span>)}
          </div>
        )}
        <div className="bnp-toolbar">
          <span className="bdf-count">{all ? `${num(shown.length)} project${shown.length === 1 ? "" : "s"}${query ? ` of ${num(rows.length)}` : ""}` : ""}</span>
          <div className="bnp-search">
            <SearchIcon />
            <input value={query} maxLength={100} placeholder="Flat, property, PO or service" aria-label="Search projects" onChange={(e) => { setQuery(e.target.value); setPage(1); }} autoComplete="off" />
          </div>
        </div>

        {!all && !error ? (
          <div className="bpm-skel-grid" role="status" aria-label="Loading projects">
            {Array.from({ length: 8 }).map((_, i) => <span key={i} className="bdz-skel" style={{ height: 56, borderRadius: 12 }} />)}
          </div>
        ) : !rows.length ? (
          <div className="bnp-empty muted"><strong>No projects here</strong><p>Nothing matches this card with the dashboard filters.</p></div>
        ) : !shown.length ? (
          <div className="bnp-empty muted"><strong>No matching projects</strong><p>Try another search.</p></div>
        ) : (
          <div className="bnp-scroll">
            <table className="bnp-table bdf-table">
              <thead>
                <tr>
                  <th>Property · flat · from</th>
                  <th>State</th>
                  <th>Services done</th>
                  <th>Waiting</th>
                  <th>PO</th>
                  <th className="num">Invoiced</th>
                  <th className="num">Value done <small className="bnp-th-note">excl. GST</small></th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((f) => {
                  const [stateLabel, stateTone] = STATE[f.state] || [f.state, "open"];
                  return (
                    <tr key={f.key}>
                      <td>
                        <div className="bnp-who">
                          <span className="bnp-avatar" aria-hidden="true">{initials(f.property)}</span>
                          <span><strong>Flat {f.flat}{f.bhk ? <em> · {f.bhk}</em> : null}</strong><small>{f.property || "—"}</small><small className="bdf-from">{f.source}</small></span>
                        </div>
                      </td>
                      <td><span className={`bdf-state ${stateTone}`}><i aria-hidden="true" />{stateLabel}</span>
                        {f.done > 0 && <small className="bdf-sub">{f.done} of {f.services} done{f.last_date ? ` · last ${formatDate(f.last_date)}` : ""}</small>}</td>
                      <td>
                        <div className="bnp-svcs">
                          {f.done_services.map((s, i) => <span key={`d${i}`} className="bnp-chip done"><i aria-hidden="true" />{s}</span>)}
                          {f.open_services.map((s, i) => <span key={`o${i}`} className="bnp-chip open" title="Booked, not done yet"><i aria-hidden="true" />{s}</span>)}
                          {!f.done_services.length && !f.open_services.length && <span className="bnp-muted">—</span>}
                        </div>
                      </td>
                      <td>
                        <div className="bnp-svcs">
                          {f.waiting_services.map((s, i) => <span key={i} className="bnp-chip open"><i aria-hidden="true" />{s}</span>)}
                          {!f.waiting_services.length && <span className="bnp-muted">—</span>}
                        </div>
                      </td>
                      <td>
                        <div className="bdf-pos">
                          {f.po_numbers.map((p) => (
                            <button key={p} type="button" className="bdf-po" onClick={() => navigate(`/brigade/pos?po=${encodeURIComponent(p)}`)} title="Open this PO">{p}</button>
                          ))}
                          {f.no_po && <span className="bdf-nopo">Not on a PO</span>}
                        </div>
                      </td>
                      <td className="num">
                        {f.invoiced_services ? `${f.invoiced_services} service${f.invoiced_services === 1 ? "" : "s"}` : <span className="bnp-muted">—</span>}
                        {f.ready_services > 0 && <small className="bdf-sub ready">{f.ready_services} ready to invoice</small>}
                      </td>
                      <td className="num">{f.done_value ? formatInr(f.done_value) : <span className="bnp-muted">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <BrigadePager total={shown.length} page={at} size={PAGE_SIZE} onPage={setPage} />
      </section>
    </div>
  );
}
