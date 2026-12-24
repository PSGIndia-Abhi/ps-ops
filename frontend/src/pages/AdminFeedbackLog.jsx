import { useCallback, useEffect, useState } from "react";
import { FiDownload, FiMessageSquare } from "react-icons/fi";
import { apiFetch, safeJson } from "../api";
import { formatDateTime } from "../utils/date";
import { DataError, EmptyRow, Pager } from "./accountant/ui";
import "./accountant/accountant.css";
import "./AdminReassignLog.css";

// Admin -> Logs -> Feedback Log: every customer feedback given - when, customer and site, who
// collected it, whom they spoke with, the answers, other comments and complaints raised.
// Read only. Data: GET /api/feedback-log (backend/src/routes/feedback-log.routes.js).

const PAGE_SIZE = 25;

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const thisMonth = () => {
  const now = new Date();
  return { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to: ymd(now) };
};
const emptyFilters = () => ({ ...thisMonth(), result: "", collector_id: "", q: "" });

function toQuery(filters, extra = {}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...filters, ...extra })) if (v !== "" && v != null) params.set(k, v);
  return params.toString();
}

export default function AdminFeedbackLog() {
  const [draft, setDraft] = useState(emptyFilters);
  const [filters, setFilters] = useState(emptyFilters);
  const [page, setPage] = useState(0);
  const [data, setData] = useState({ rows: [], total: 0, summary: {}, collectors: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/feedback-log?${toQuery(filters, { page: page + 1, page_size: PAGE_SIZE })}`);
      const body = await safeJson(res);
      if (!res.ok) throw new Error(body?.error || "Could not load the feedback log");
      setData(body);
      setError("");
    } catch (err) {
      setError(err.message || "Could not load the feedback log");
    } finally {
      setLoading(false);
    }
  }, [filters, page]);

  useEffect(() => {
    load();
  }, [load]);

  const set = (k) => (e) => setDraft((d) => ({ ...d, [k]: e.target.value }));
  const apply = () => { setPage(0); setFilters(draft); };
  const reset = () => { const f = emptyFilters(); setDraft(f); setPage(0); setFilters(f); };

  async function exportExcel() {
    setExporting(true);
    try {
      const res = await apiFetch(`/api/feedback-log/excel?${toQuery(filters)}`);
      if (!res.ok) throw new Error((await safeJson(res))?.error || "Could not download the Excel file");
      const href = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = href;
      link.download = `feedback-log-${filters.from}-to-${filters.to}.xlsx`;
      link.click();
      URL.revokeObjectURL(href);
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  }

  const s = data.summary || {};
  const count = (n) => (loading ? "…" : (n || 0).toLocaleString("en-IN"));

  return (
    <div className="ac-page ac-audit-page">
      <div className="ac-head ac-audit-head">
        <div>
          <h2 className="ac-title ac-audit-title"><FiMessageSquare className="ac-title-icon" /><span>Feedback Log</span></h2>
        </div>
        <button type="button" className="ac-btn ac-btn-primary" onClick={exportExcel} disabled={exporting}>
          <FiDownload /> {exporting ? "Downloading…" : "Download Excel"}
        </button>
      </div>

      <DataError error={error} onRetry={load} />

      <div className="ac-audit-filters rl-filters fl-filters">
        <label className="ac-date-field"><span>From</span><input className="ac-input" type="date" value={draft.from} max={draft.to || undefined} onChange={set("from")} /></label>
        <label className="ac-date-field"><span>To</span><input className="ac-input" type="date" value={draft.to} min={draft.from || undefined} onChange={set("to")} /></label>
        <select className="ac-select" value={draft.result} onChange={set("result")} aria-label="Result">
          <option value="">Result: All</option>
          <option value="GOOD">Good</option>
          <option value="ISSUE">Issue</option>
        </select>
        <select className="ac-select" value={draft.collector_id} onChange={set("collector_id")} aria-label="Collected by">
          <option value="">Collected by: All</option>
          {(data.collectors || []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <input className="ac-input ac-audit-search" placeholder="Search customer, site, name, answer" value={draft.q} onChange={set("q")}
          onKeyDown={(e) => { if (e.key === "Enter") apply(); }} aria-label="Search" />
        <div className="ac-audit-filter-btns">
          <button type="button" className="ac-btn ac-btn-primary" onClick={apply}>Apply</button>
          <button type="button" className="ac-btn" onClick={reset}>Reset</button>
        </div>
      </div>

      <div className="ac-stats rl-stats">
        <div className="ac-stat blue"><div className="ac-stat-label">Feedback given</div><div className="ac-stat-value">{count(s.total)}</div></div>
        <div className="ac-stat green"><div className="ac-stat-label">Good</div><div className="ac-stat-value">{count(s.good)}</div></div>
        <div className="ac-stat orange"><div className="ac-stat-label">With issues</div><div className="ac-stat-value">{count(s.issues)}</div></div>
        <div className="ac-stat red"><div className="ac-stat-label">Complaints raised</div><div className="ac-stat-value">{count(s.tickets)}</div></div>
      </div>

      <div className="ac-card ac-audit-card rl-card">
        <div className="ac-table-wrap">
          <table className="ac-table ac-audit-table">
            <thead>
              <tr>
                <th>Date &amp; Time</th><th>Customer</th><th>Collected by</th><th>Result</th>
                <th>Answers</th><th>Other feedback</th><th>Complaints</th>
              </tr>
            </thead>
            <tbody>
              {!loading && data.rows.length ? data.rows.map((r) => (
                <tr key={r.id}>
                  <td data-label="Date & Time" style={{ whiteSpace: "nowrap" }}>{formatDateTime(r.submitted_at)}</td>
                  <td data-label="Customer">
                    <div>
                      {r.customer || "—"}
                      {r.site && <div className="ac-audit-muted">{r.site}</div>}
                    </div>
                  </td>
                  <td data-label="Collected by">
                    <div>
                      {r.collected_by}
                      <div className="ac-audit-muted">
                        {r.source_label}{r.spoke_with ? ` · spoke with ${r.spoke_with}` : ""}
                      </div>
                    </div>
                  </td>
                  <td data-label="Result">
                    <span className={`ac-badge ${r.has_issue ? "pending" : "paid"}`}>{r.has_issue ? "Issue" : "Good"}</span>
                  </td>
                  <td data-label="Answers">
                    {r.answers.length ? (
                      <ul className="fl-answers">
                        {r.answers.map((a, i) => (
                          <li key={i}>
                            <span className="ac-audit-muted">{a.question}:</span>{" "}
                            <span className={a.bad ? "fl-bad" : "fl-good"}>{a.answer}</span>
                          </li>
                        ))}
                      </ul>
                    ) : "—"}
                  </td>
                  <td data-label="Other feedback">{r.other_feedback || "—"}</td>
                  <td data-label="Complaints" style={{ whiteSpace: "nowrap" }}>
                    {r.tickets.length ? r.tickets.map((t) => (
                      <div key={t.ticket}>{t.ticket} <span className="ac-audit-muted">{t.status === "CLOSED" ? "Closed" : "Open"}</span></div>
                    )) : "—"}
                  </td>
                </tr>
              )) : (
                <EmptyRow cols={7} loading={loading} text="No feedback for these filters" />
              )}
            </tbody>
          </table>
        </div>
        <Pager total={data.total || 0} pageSize={PAGE_SIZE} page={page} onPage={setPage} />
      </div>
    </div>
  );
}
