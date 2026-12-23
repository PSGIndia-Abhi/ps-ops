import { useEffect, useMemo, useState } from "react";
import { FiCalendar, FiEdit3, FiSearch, FiUser, FiUsers, FiX } from "react-icons/fi";
import { apiFetch, safeJson } from "../api";
import "./ReassignRescheduleDialog.css";
import BrandLoader from "../components/BrandLoader";

/**
 * Job page "Reassign / Reschedule": one dialog for the job's visit - new date & time, supervisor and
 * technicians - saved together. Uses the existing APIs:
 *   PATCH /api/visits/:id/reschedule  (only before the visit starts: Scheduled or Missed; the server
 *                                       also moves the job's scheduled date while it hasn't started)
 *   POST  /api/jobs/assign            (scope "current": job supervisor + team, and the open visit's
 *                                       technicians - same as the Supervisor dialog)
 * so the change shows on the dashboard, job lists and the technician / supervisor apps.
 */

const REASONS = ["Client asked", "Technician unavailable", "Weather", "Material not ready", "Site not accessible", "Other"];

const PICK_ROLES = ["admin", "branch_admin", "admin_assistant", "brigade_executive", "Operations Manager", "Service Coordinator", "feedback_collector"];

export default function ReassignRescheduleDialog({ job, visit, initialDate, initialTime, onClose, onDone }) {
  const role = localStorage.getItem("role");
  const isSupervisor = role === "supervisor";
  const canReschedule = !!visit && ["SCHEDULED", "MISSED"].includes(String(visit.status || "").toUpperCase());

  const startSupervisor = job?.supervisor?.id ? String(job.supervisor.id) : "";
  const startTechs = useMemo(() => (job?.team || []).map((m) => Number(m.id)).filter(Boolean), [job]);

  const [date, setDate] = useState(initialDate || "");
  const [time, setTime] = useState(initialTime || "");
  const [supervisorId, setSupervisorId] = useState(startSupervisor);
  const [techIds, setTechIds] = useState(startTechs);
  const [supervisors, setSupervisors] = useState([]);
  const [technicians, setTechnicians] = useState([]);
  const [techSearch, setTechSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [reasonPick, setReasonPick] = useState("");
  const [reasonNote, setReasonNote] = useState("");

  // People lists - same sources as the Supervisor (assign) dialog.
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        if (PICK_ROLES.includes(role)) {
          const [sups, techs] = await Promise.all([
            apiFetch("/api/users?role=supervisor").then(safeJson),
            apiFetch("/api/users?role=technician").then(safeJson),
          ]);
          if (!live) return;
          setSupervisors(Array.isArray(sups) ? sups : []);
          setTechnicians(Array.isArray(techs) ? techs : []);
        } else if (isSupervisor) {
          const team = await apiFetch("/api/teams/my/team").then(safeJson);
          if (live) setTechnicians(Array.isArray(team) ? team : []);
        }
      } catch {
        if (live) setError("Could not load supervisors and technicians");
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [role, isSupervisor]);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !saving && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  // The job's current technicians first (marked "Selected"), then everyone else A-Z. Ordered by who
  // was on the job when the dialog opened, so ticking doesn't make the list jump.
  const shownTechs = useMemo(() => {
    const q = techSearch.trim().toLowerCase();
    const name = (t) => String(t.name || "");
    return technicians
      .filter((t) => !q || name(t).toLowerCase().includes(q))
      .sort((a, b) => Number(startTechs.includes(Number(b.id))) - Number(startTechs.includes(Number(a.id))) || name(a).localeCompare(name(b)));
  }, [technicians, techSearch, startTechs]);

  const toggleTech = (id) => setTechIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const dateChanged = canReschedule && (date !== (initialDate || "") || time !== (initialTime || ""));
  const sameTechs = techIds.length === startTechs.length && techIds.every((id) => startTechs.includes(id));
  const teamChanged = (!isSupervisor && supervisorId !== startSupervisor) || !sameTechs;

  async function save(e) {
    e.preventDefault();
    if (!dateChanged && !teamChanged) return onClose();
    if (dateChanged && (!date || !time)) return setError("Please pick the new date and time.");
    if (teamChanged && !isSupervisor && !supervisorId) return setError("Please choose a supervisor.");
    if (!reasonPick) return setError("Please choose the reason for this change.");
    if (reasonPick === "Other" && !reasonNote.trim()) return setError("Please write the reason.");
    // e.g. "Client asked - shop closed on Sunday"; shown in the Timeline and Reports > Technicians.
    const reason = [reasonPick === "Other" ? "" : reasonPick, reasonNote.trim()].filter(Boolean).join(" - ");

    setSaving(true);
    setError("");
    try {
      if (dateChanged) {
        const res = await apiFetch(`/api/visits/${visit.id}/reschedule`, {
          method: "PATCH",
          body: JSON.stringify({ scheduled_date: date, scheduled_time: time, reason }),
        });
        if (!res?.ok) {
          const data = await safeJson(res);
          throw new Error(data?.error || "Could not reschedule the visit");
        }
      }
      if (teamChanged) {
        let sup = supervisorId;
        if (isSupervisor) {
          try {
            sup = JSON.parse(atob(localStorage.getItem("token").split(".")[1])).id;
          } catch {
            sup = job?.supervisor?.id;
          }
        }
        const res = await apiFetch("/api/jobs/assign", {
          method: "POST",
          body: JSON.stringify({ jobIds: [job.id], supervisorId: sup, technicianIds: techIds, scope: "current", reason }),
        });
        if (!res?.ok) {
          const data = await safeJson(res);
          throw new Error(data?.error || "Could not update the supervisor and technicians");
        }
      }
      onDone([dateChanged && "Visit rescheduled", teamChanged && "Team updated"].filter(Boolean).join(" · "));
    } catch (err) {
      setError(err.message || "Could not save the changes");
      setSaving(false);
    }
  }

  return (
    <div className="rr-overlay" onMouseDown={(e) => e.target === e.currentTarget && !saving && onClose()}>
      <form className="rr-dialog" onSubmit={save} role="dialog" aria-modal="true" aria-labelledby="rr-title">
        <div className="rr-head">
          <div>
            <h3 id="rr-title">Reassign / Reschedule</h3>
            <p>{job?.code ? `Job ${job.code}` : ""}{visit?.visit_number ? ` · Visit #${visit.visit_number}` : ""}</p>
          </div>
          <button type="button" className="rr-icon-btn" onClick={onClose} disabled={saving} aria-label="Close">
            <FiX />
          </button>
        </div>

        {/* Date & time */}
        <section className="rr-section">
          <div className="rr-section-title">
            <FiCalendar aria-hidden="true" /> Visit date & time
          </div>
          {canReschedule ? (
            <div className="rr-row">
              <label className="rr-field">
                <span>Date</span>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
              <label className="rr-field">
                <span>Time</span>
                <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
              </label>
            </div>
          ) : (
            <p className="rr-note">
              {visit ? "This visit has already started, so its date can't be changed." : "This job has no visit to reschedule."}
            </p>
          )}
        </section>

        {/* Supervisor */}
        {!isSupervisor && (
          <section className="rr-section">
            <div className="rr-section-title">
              <FiUser aria-hidden="true" /> Supervisor
            </div>
            <select className="rr-select" value={supervisorId} onChange={(e) => setSupervisorId(e.target.value)} disabled={loading}>
              <option value="">{loading ? "Loading…" : "Choose a supervisor"}</option>
              {supervisors.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.name}
                </option>
              ))}
            </select>
          </section>
        )}

        {/* Technicians */}
        <section className="rr-section">
          <div className="rr-section-title">
            <FiUsers aria-hidden="true" /> Technicians <span className="rr-count">{techIds.length} selected</span>
          </div>
          <label className="rr-search">
            <FiSearch aria-hidden="true" />
            <input value={techSearch} onChange={(e) => setTechSearch(e.target.value)} placeholder="Search technicians" />
          </label>
          <div className="rr-techs">
            {loading ? (
              <BrandLoader variant="compact" label="Loading technicians" />
            ) : shownTechs.length === 0 ? (
              <p className="rr-note">No technicians found.</p>
            ) : (
              shownTechs.map((t) => {
                const id = Number(t.id);
                const on = techIds.includes(id);
                return (
                  <label key={id} className={`rr-tech ${on ? "on" : ""}`}>
                    <input type="checkbox" checked={on} onChange={() => toggleTech(id)} />
                    <span>{t.name}</span>
                    {startTechs.includes(id) && <em className="rr-tag">Current</em>}
                  </label>
                );
              })
            )}
          </div>
        </section>

        {/* Reason (required) - kept with the change for the Timeline and Reports > Technicians */}
        <section className="rr-section">
          <div className="rr-section-title">
            <FiEdit3 aria-hidden="true" /> Reason for the change
          </div>
          <div className="rr-reasons" role="radiogroup" aria-label="Reason">
            {REASONS.map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={reasonPick === r}
                className={`rr-reason ${reasonPick === r ? "on" : ""}`}
                onClick={() => setReasonPick(r)}
              >
                {r}
              </button>
            ))}
          </div>
          <input
            className="rr-note-input"
            value={reasonNote}
            onChange={(e) => setReasonNote(e.target.value)}
            maxLength={300}
            placeholder={reasonPick === "Other" ? "Write the reason" : "Add a note (optional)"}
          />
        </section>

        {error && <div className="rr-error">{error}</div>}

        <div className="rr-actions">
          <button type="button" className="rr-btn ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="rr-btn primary" disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </div>
  );
}
