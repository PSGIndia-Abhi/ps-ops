import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FiDownload, FiRepeat } from "react-icons/fi";
import { apiFetch, safeJson } from "../api";
import { formatDateTime } from "../utils/date";
import { DataError, EmptyRow, Pager } from "./accountant/ui";
import "./accountant/accountant.css";
import "./AdminReassignLog.css";

// Admin -> Reassign Log: every reassignment (supervisor / technicians changed) and every visit
// reschedule - when, who did it, old -> new people (names only), old -> new date, and the reason.
// Read only. Data: GET /api/reassign-log (backend/src/routes/reassign-log.routes.js).

const PAGE_SIZE = 25;

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const thisMonth = () => {
  const now = new Date();
  return { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to: ymd(now) };
};
const emptyFilters = () => ({ ...thisMonth(), type: "", supervisor_id: "", technician_id: "", q: "" });

function toQuery(filters, extra = {}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...filters, ...extra })) if (v !== "" && v != null) params.set(k, v);
  return params.toString();
}

const listText = (names) => (names?.length ? names.join(", ") : "None");
const sameList = (a = [], b = []) => a.length === b.length && a.every((x) => b.includes(x));

// "Old → New" when it changed, else just the value.
function Change({ from, to }) {
  if (from === to) return <>{to || "None"}</>;
  return (
    <>
      <span className="ac-audit-old">{from || "None"}</span> → <span className="ac-audit-new">{to || "None"}</span>
    </>
  );
}

export default function AdminReassignLog() {
  const [draft, setDraft] = useState(emptyFilters); // what is typed in the filter boxes
  const [filters, setFilters] = useState(emptyFilters); // what was applied
  const [page, setPage] = useState(0);
  const [data, setData] = useState({ rows: [], total: 0, summary: {}, supervisors: [], technicians: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/reassign-log?${toQuery(filters, { page: page + 1, page_size: PAGE_SIZE })}`);
      const body = await safeJson(res);
      if (!res.ok) throw new Error(body?.error || "Could not load the reassign log");
      setData(body);
      setError("");
    } catch (err) {
      setError(err.message || "Could not load the reassign log");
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
      const res = await apiFetch(`/api/reassign-log/excel?${toQuery(filters)}`);
      if (!res.ok) throw new Error((await safeJson(res))?.error || "Could not download the Excel file");
      const href = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = href;
      link.download = `reassign-log-${filters.from}-to-${filters.to}.xlsx`;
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
          <h2 className="ac-title ac-audit-title"><FiRepeat className="ac-title-icon" /><span>Reassign Log</span></h2>
        </div>
        <button type="button" className="ac-btn ac-btn-primary" onClick={exportExcel} disabled={exporting}>
          <FiDownload /> {exporting ? "Downloading…" : "Download Excel"}
        </button>
      </div>

      <DataError error={error} onRetry={load} />

      <div className="ac-audit-filters rl-filters">
        <label className="ac-date-field"><span>From</span><input className="ac-input" type="date" value={draft.from} max={draft.to || undefined} onChange={set("from")} /></label>
        <label className="ac-date-field"><span>To</span><input className="ac-input" type="date" value={draft.to} min={draft.from || undefined} onChange={set("to")} /></label>
        <select className="ac-select" value={draft.type} onChange={set("type")} aria-label="Type">
          <option value="">Type: All</option>
          <option value="REASSIGNED">Reassign</option>
          <option value="RESCHEDULED">Reschedule</option>
        </select>
        <select className="ac-select" value={draft.supervisor_id} onChange={set("supervisor_id")} aria-label="Supervisor">
          <option value="">Supervisor: All</option>
          {(data.supervisors || []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <select className="ac-select" value={draft.technician_id} onChange={set("technician_id")} aria-label="Technician">
          <option value="">Technician: All</option>
          {(data.technicians || []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <input className="ac-input ac-audit-search" placeholder="Search job, customer, name, reason" value={draft.q} onChange={set("q")}
          onKeyDown={(e) => { if (e.key === "Enter") apply(); }} aria-label="Search" />
        <div className="ac-audit-filter-btns">
          <button type="button" className="ac-btn ac-btn-primary" onClick={apply}>Apply</button>
          <button type="button" className="ac-btn" onClick={reset}>Reset</button>
        </div>
      </div>

      <div className="ac-stats rl-stats">
        <div className="ac-stat blue"><div className="ac-stat-label">Changes in range</div><div className="ac-stat-value">{count(s.total)}</div></div>
        <div className="ac-stat orange"><div className="ac-stat-label">Reassigned</div><div className="ac-stat-value">{count(s.reassigned)}</div></div>
        <div className="ac-stat green"><div className="ac-stat-label">Rescheduled</div><div className="ac-stat-value">{count(s.rescheduled)}</div></div>
        <div className="ac-stat red"><div className="ac-stat-label">Jobs affected</div><div className="ac-stat-value">{count(s.jobs)}</div></div>
      </div>

      <div className="ac-card ac-audit-card rl-card">
        <div className="ac-table-wrap">
          <table className="ac-table ac-audit-table">
            <thead>
              <tr>
                <th>Date &amp; Time</th><th>Job</th><th>Type</th><th>Changed by</th>
                <th>Supervisor</th><th>Technicians</th><th>Visit date</th><th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {!loading && data.rows.length ? data.rows.map((r) => {
                const isReassign = r.type === "REASSIGNED";
                const techsChanged = isReassign && !sameList(r.old_technicians, r.new_technicians);
                return (
                  <tr key={r.id}>
                    <td data-label="Date & Time" style={{ whiteSpace: "nowrap" }}>{formatDateTime(r.created_at)}</td>
                    <td data-label="Job">
                      {/* Customer · site first; the job code underneath (or alone if there is no customer). */}
                      <div>
                        <Link to={`/admin/jobs/${r.job_id}`}>{[r.customer, r.site].filter(Boolean).join(" · ") || r.job_code || "Open job"}</Link>
                        {(r.customer || r.site) && r.job_code && <div className="ac-audit-muted">{r.job_code}</div>}
                      </div>
                    </td>
                    <td data-label="Type">
                      <span><span className={`ac-badge ${isReassign ? "pending" : "partial"}`}>{r.type_label}</span>
                        {!isReassign && r.visit_number && <div className="ac-audit-muted">Visit #{r.visit_number}</div>}</span>
                    </td>
                    <td data-label="Changed by"><div>{r.changed_by}{r.changed_by_role && <div className="ac-audit-muted">{r.changed_by_role}</div>}</div></td>
                    <td data-label="Supervisor"><span><Change from={r.old_supervisor} to={r.new_supervisor} /></span></td>
                    <td data-label="Technicians" className="ac-audit-change">
                      <span>{techsChanged ? <Change from={listText(r.old_technicians)} to={listText(r.new_technicians)} /> : listText(r.new_technicians)}</span>
                    </td>
                    <td data-label="Visit date" style={{ whiteSpace: "nowrap" }}>
                      {isReassign ? (
                        !r.visit_date ? "—" : r.visit_date_recorded ? formatDateTime(r.visit_date) : (
                          // Older record: the date wasn't saved then, so this is the job's date now.
                          <span className="ac-audit-muted" title="Not recorded at the time of the change: this is the job's scheduled date now">
                            {formatDateTime(r.visit_date)}<br />(job date now)
                          </span>
                        )
                      ) : <span><span className="ac-audit-old">{formatDateTime(r.old_date)}</span><br />→ <span className="ac-audit-new">{formatDateTime(r.new_date)}</span></span>}
                    </td>
                    <td data-label="Reason">{r.reason || "—"}</td>
                  </tr>
                );
              }) : (
                <EmptyRow cols={8} loading={loading} text="No reassignments or reschedules for these filters" />
              )}
            </tbody>
          </table>
        </div>
        <Pager total={data.total || 0} pageSize={PAGE_SIZE} page={page} onPage={setPage} />
      </div>
    </div>
  );
}
