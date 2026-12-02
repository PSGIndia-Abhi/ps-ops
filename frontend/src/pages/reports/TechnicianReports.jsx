import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiArrowLeft, FiCalendar, FiChevronRight, FiDownload, FiSearch, FiX } from "react-icons/fi";
import { apiFetch, safeJson } from "../../api";
import "./TechnicianReports.css";

/**
 * Reports > Technicians (admin and admin assistant - the assistant sees its own branch).
 * List: every technician with jobs, visits done / missed / pending and how often their visits were
 * rescheduled or reassigned in the period. Click one for the full report: rescheduled per customer,
 * every change with its reason and who made it, and each visit. Excel for both.
 * API: GET /api/reports/technicians[/:id][/excel]?from=&to=
 */

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthRange = (ym) => {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(y, m, 0);
  const today = new Date();
  return { from: `${ym}-01`, to: ymd(last > today ? today : last) };
};
const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
const showDate = (d) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const showDateTime = (d) =>
  d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
const STATUS = {
  SCHEDULED: ["Scheduled", "blue"],
  IN_PROGRESS: ["In progress", "amber"],
  AWAITING_APPROVAL: ["Awaiting approval", "violet"],
  COMPLETED: ["Completed", "green"],
  MISSED: ["Missed", "red"],
};
const initials = (n) =>
  String(n || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("") || "?";

async function downloadExcel(path, fallbackName) {
  const res = await apiFetch(path);
  if (!res?.ok) {
    const data = await safeJson(res);
    throw new Error(data?.error || "Could not download the file");
  }
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") || "";
  const name = decodeURIComponent((cd.match(/filename="?([^";]+)"?/) || [])[1] || fallbackName);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function TechnicianReports() {
  const navigate = useNavigate();
  const [mode, setMode] = useState("month"); // month | custom
  const [month, setMonth] = useState(thisMonth());
  const [from, setFrom] = useState(monthRange(thisMonth()).from);
  const [to, setTo] = useState(monthRange(thisMonth()).to);
  const period = useMemo(() => (mode === "month" ? monthRange(month) : { from, to }), [mode, month, from, to]);

  const [list, setList] = useState(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(null); // technician id
  const [detail, setDetail] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0); // Retry

  const qs = `from=${period.from}&to=${period.to}`;

  const loadList = useCallback(async () => {
    setList(null);
    setError("");
    try {
      const res = await apiFetch(`/api/reports/technicians?${qs}`);
      const data = await safeJson(res);
      if (!res?.ok) throw new Error(data?.error || "Could not load the report");
      setList(data.technicians || []);
    } catch (err) {
      setError(err.message || "Could not load the report");
      setList([]);
    }
  }, [qs]);

  useEffect(() => {
    loadList();
  }, [loadList, reloadKey]);

  useEffect(() => {
    if (!selected) return undefined;
    let live = true;
    setDetail(null);
    apiFetch(`/api/reports/technicians/${selected}?${qs}`)
      .then(async (res) => {
        const data = await safeJson(res);
        if (!res?.ok) throw new Error(data?.error || "Could not load the report");
        if (live) setDetail(data);
      })
      .catch((err) => live && setError(err.message || "Could not load the report"));
    return () => {
      live = false;
    };
  }, [selected, qs, reloadKey]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (list || [])
      .filter((t) => !q || String(t.name || "").toLowerCase().includes(q))
      .sort((a, b) => b.visits - a.visits || String(a.name).localeCompare(String(b.name)));
  }, [list, search]);

  const totals = useMemo(
    () =>
      (list || []).reduce(
        (s, t) => ({ visits: s.visits + t.visits, done: s.done + t.done, missed: s.missed + t.missed, rescheduled: s.rescheduled + t.rescheduled, reassigned: s.reassigned + t.reassigned }),
        { visits: 0, done: 0, missed: 0, rescheduled: 0, reassigned: 0 }
      ),
    [list]
  );

  async function excel() {
    setDownloading(true);
    try {
      if (selected) await downloadExcel(`/api/reports/technicians/${selected}/excel?${qs}`, "Technician report.xlsx");
      else await downloadExcel(`/api/reports/technicians/excel?${qs}`, "Technician report.xlsx");
    } catch (err) {
      setError(err.message);
    } finally {
      setDownloading(false);
    }
  }

  const periodLabel = `${showDate(period.from)} – ${showDate(period.to)}`;

  return (
    <div className="tr-page">
      <div className="tr-head">
        <div>
          {selected ? (
            <button type="button" className="tr-back" onClick={() => setSelected(null)}>
              <FiArrowLeft aria-hidden="true" /> All technicians
            </button>
          ) : (
            <button type="button" className="tr-back" onClick={() => navigate("/admin/reports")}>
              <FiArrowLeft aria-hidden="true" /> All reports
            </button>
          )}
          <h2>{selected ? detail?.technician?.name || "Technician" : "Technicians"}</h2>
          <p className="tr-sub">{periodLabel}{selected && detail?.technician?.branch ? ` · ${detail.technician.branch}` : ""}</p>
        </div>
        <button type="button" className="tr-btn primary" onClick={excel} disabled={downloading}>
          <FiDownload aria-hidden="true" /> {downloading ? "Preparing…" : "Download Excel"}
        </button>
      </div>

      {/* Period */}
      <div className="tr-toolbar">
        <div className="tr-seg" role="tablist">
          <button type="button" role="tab" aria-selected={mode === "month"} className={mode === "month" ? "on" : ""} onClick={() => setMode("month")}>
            Month
          </button>
          <button type="button" role="tab" aria-selected={mode === "custom"} className={mode === "custom" ? "on" : ""} onClick={() => setMode("custom")}>
            Date range
          </button>
        </div>
        {mode === "month" ? (
          <label className="tr-date">
            <FiCalendar aria-hidden="true" />
            <input type="month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </label>
        ) : (
          <>
            <label className="tr-date">
              <span>From</span>
              <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
            </label>
            <label className="tr-date">
              <span>To</span>
              <input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
            </label>
          </>
        )}
        {!selected && (
          <label className="tr-search">
            <FiSearch aria-hidden="true" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search technician" />
            {search && (
              <button type="button" onClick={() => setSearch("")} aria-label="Clear search">
                <FiX />
              </button>
            )}
          </label>
        )}
      </div>

      {error && (
        <div className="tr-error">
          {error}
          <button type="button" className="tr-btn ghost" onClick={() => {
              setError("");
              setReloadKey((n) => n + 1);
            }}>
            Retry
          </button>
        </div>
      )}

      {!selected ? (
        <>
          <div className="tr-cards">
            {[
              ["Visits", totals.visits, ""],
              ["Done", totals.done, "green"],
              ["Missed", totals.missed, "red"],
              ["Rescheduled", totals.rescheduled, "amber"],
              ["Reassigned", totals.reassigned, "violet"],
            ].map(([label, value, tone]) => (
              <div key={label} className={`tr-card ${tone}`}>
                <strong>{list ? value : "–"}</strong>
                <span>{label}</span>
              </div>
            ))}
          </div>

          <div className="tr-table">
            <div className="tr-row tr-th">
              <span>Technician</span>
              <span>Jobs</span>
              <span>Done</span>
              <span>Missed</span>
              <span>Pending</span>
              <span>Rescheduled</span>
              <span>Reassigned</span>
              <span />
            </div>
            {list === null ? (
              Array.from({ length: 6 }).map((_, i) => <div key={i} className="tr-row tr-skel" />)
            ) : shown.length === 0 ? (
              <div className="tr-empty">No technicians found.</div>
            ) : (
              shown.map((t) => (
                <button key={t.id} type="button" className="tr-row tr-link" onClick={() => setSelected(t.id)}>
                  <span className="tr-name">
                    <i className="tr-avatar" aria-hidden="true">{initials(t.name)}</i>
                    <span>
                      <strong>{t.name}</strong>
                      {t.branch && <em>{t.branch}</em>}
                    </span>
                  </span>
                  <span>{t.jobs}</span>
                  <span className="green">{t.done}</span>
                  <span className={t.missed ? "red" : ""}>{t.missed}</span>
                  <span>{t.pending}</span>
                  <span className={t.rescheduled ? "amber" : ""}>{t.rescheduled}</span>
                  <span className={t.reassigned ? "violet" : ""}>{t.reassigned}</span>
                  <span className="tr-go"><FiChevronRight /></span>
                </button>
              ))
            )}
          </div>
        </>
      ) : !detail ? (
        <div className="tr-loading">Loading report…</div>
      ) : (
        <TechnicianDetail d={detail} onOpenJob={(id) => navigate(`/admin/jobs/${id}`)} />
      )}
    </div>
  );
}

function TechnicianDetail({ d, onOpenJob }) {
  const s = d.summary;
  const reschedules = d.changes.filter((c) => c.type === "Rescheduled").length;
  return (
    <>
      <div className="tr-cards">
        {[
          ["Jobs", s.jobs, ""],
          ["Visits done", s.done, "green"],
          ["Missed", s.missed, "red"],
          ["Pending", s.pending, ""],
          ["Rescheduled", s.rescheduled, "amber"],
          ["Reassigned", s.reassigned, "violet"],
        ].map(([label, value, tone]) => (
          <div key={label} className={`tr-card ${tone}`}>
            <strong>{value}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>

      <div className="tr-grid">
        <section className="tr-panel">
          <h3>Rescheduled by customer</h3>
          {d.rescheduled_by_customer.length === 0 ? (
            <p className="tr-muted">No reschedules in this period.</p>
          ) : (
            d.rescheduled_by_customer.map((r) => (
              <div key={r.customer} className="tr-bar-row">
                <span title={r.customer}>{r.customer}</span>
                <span className="tr-bar">
                  <i style={{ width: `${Math.max(8, (r.count / Math.max(1, reschedules)) * 100)}%` }} />
                </span>
                <strong>{r.count}×</strong>
              </div>
            ))
          )}
        </section>

        <section className="tr-panel">
          <h3>Reschedules &amp; reassigns <span>{d.changes.length}</span></h3>
          {d.changes.length === 0 ? (
            <p className="tr-muted">No changes in this period.</p>
          ) : (
            <div className="tr-changes">
              {d.changes.map((c) => (
                <div key={c.id} className="tr-change">
                  <div className="tr-change-top">
                    <span className={`tr-pill ${c.type === "Rescheduled" ? "amber" : "violet"}`}>
                      <i aria-hidden="true" />
                      {c.type}
                    </span>
                    <button type="button" className="tr-job" onClick={() => onOpenJob(c.job_id)}>
                      {c.job_code || "Job"}
                    </button>
                    <span className="tr-when">{showDateTime(c.at)}</span>
                  </div>
                  <div className="tr-customer">{c.customer}</div>
                  <div className="tr-what">{c.change}</div>
                  <div className="tr-reason">
                    <span>Reason:</span> {c.reason || <em>No reason given</em>}
                  </div>
                  <div className="tr-by">By {c.by}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="tr-panel">
        <h3>Visits <span>{d.visits.length}</span></h3>
        {d.visits.length === 0 ? (
          <p className="tr-muted">No visits in this period.</p>
        ) : (
          <div className="tr-visits">
            <div className="tr-vrow tr-th">
              <span>Date</span>
              <span>Job</span>
              <span>Customer</span>
              <span>Status</span>
              <span>Completed</span>
            </div>
            {d.visits.map((v) => {
              const [label, tone] = STATUS[v.status] || [v.status, ""];
              return (
                <div key={`${v.visit_id}`} className="tr-vrow">
                  <span>{showDate(v.scheduled_date)}</span>
                  <span>
                    <button type="button" className="tr-job" onClick={() => onOpenJob(v.job_id)}>
                      {v.job_code || "Job"}
                    </button>
                    <em title={v.job_title}>{v.job_title}</em>
                  </span>
                  <span title={v.customer}>{v.customer}</span>
                  <span className={`tr-status ${tone}`}>
                    <i aria-hidden="true" />
                    {label}
                  </span>
                  <span>{v.completed_at ? showDateTime(v.completed_at) : "—"}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
