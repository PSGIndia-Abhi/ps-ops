import { useEffect, useMemo, useState } from "react";
import { apiFetch, safeJson } from "../api";
import { compareDateValues, toDateInputValue, toTimeInputValue } from "../utils/date";
import "./ReassignRescheduleDialog.css";
// Same look as the "Assign team" dialog (AssignWorkOrderModal): bgm-/awo-/bg- classes.
import "../pages/brigade/brigade.css";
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

const Required = () => <span className="rr-required" aria-label="required"> *</span>;

// visit: the job page passes its open visit. Left out (Jobs page "Reassign / Reschedule" with one job),
// the dialog loads the job's open visit itself - the earliest one not done or cancelled.
// mode: "both" (job page: date + team), "reassign" (supervisor + technicians) or "reschedule" (date & time).
export default function ReassignRescheduleDialog({ job, visit: visitProp, initialDate: initialDateProp, initialTime: initialTimeProp, mode = "both", onClose, onDone }) {
  const showDate = mode !== "reassign";
  const showTeam = mode !== "reschedule";
  const dialogTitle = mode === "reassign" ? "Reassign" : mode === "reschedule" ? "Reschedule" : "Reassign / Reschedule";
  const role = localStorage.getItem("role");
  const isSupervisor = role === "supervisor";
  const loadsVisit = visitProp === undefined;
  const [visit, setVisit] = useState(loadsVisit ? null : visitProp);
  const [initialDate, setInitialDate] = useState(initialDateProp || "");
  const [initialTime, setInitialTime] = useState(initialTimeProp || "");
  const [loadingVisit, setLoadingVisit] = useState(loadsVisit);
  const canReschedule = !!visit && ["SCHEDULED", "MISSED"].includes(String(visit.status || "").toUpperCase());

  const startSupervisor = job?.supervisor?.id ? String(job.supervisor.id) : "";
  const startTechs = useMemo(() => (job?.team || []).map((m) => Number(m.id)).filter(Boolean), [job]);

  // The minute the dialog was opened: the earliest date & time accepted.
  const [openedAt] = useState(() => {
    const now = new Date();
    now.setSeconds(0, 0);
    return now;
  });
  // Reschedule starts on the present date and time. With the team also in the dialog ("both") it
  // starts on the visit's own, so changing only the team never moves the visit.
  const [date, setDate] = useState(showTeam ? initialDate || "" : toDateInputValue(openedAt));
  const [time, setTime] = useState(showTeam ? initialTime || "" : openedAt.toTimeString().slice(0, 5));
  const [supervisorId, setSupervisorId] = useState(startSupervisor);
  // Starts empty: the technicians ticked here REPLACE the current ones (shown first, tagged "Current").
  // Nobody ticked = the current technicians stay.
  const [techIds, setTechIds] = useState([]);
  const [supervisors, setSupervisors] = useState([]);
  const [technicians, setTechnicians] = useState([]);
  const [techSearch, setTechSearch] = useState("");
  const [supOpen, setSupOpen] = useState(false);
  const [techOpen, setTechOpen] = useState(false);
  const [supSearch, setSupSearch] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!loadsVisit || !job?.id) {
      setLoadingVisit(false);
      return;
    }
    let live = true;
    apiFetch(`/api/visits/jobs/${job.id}/visits`)
      .then(safeJson)
      .then((rows) => {
        if (!live) return;
        const list = Array.isArray(rows) ? rows : Array.isArray(rows?.visits) ? rows.visits : [];
        const open =
          [...list]
            .filter((v) => !["COMPLETED", "CANCELED"].includes(String(v.status || "").toUpperCase()))
            .sort((a, b) => compareDateValues(a.scheduled_date, b.scheduled_date))[0] || null;
        const d = open ? toDateInputValue(open.scheduled_date) : "";
        const t = open ? toTimeInputValue(open.scheduled_date) : "";
        setVisit(open);
        setInitialDate(d);
        setInitialTime(t);
        if (showTeam) {
          setDate(d);
          setTime(t);
        }
      })
      .catch(() => live && setVisit(null))
      .finally(() => live && setLoadingVisit(false));
    return () => {
      live = false;
    };
  }, [loadsVisit, job?.id, showTeam]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState(null); // { field, message }
  // Bring the message into view when it is below the visible part of the dialog.
  useEffect(() => {
    if (fieldError) document.querySelector(".rr-modal .rr-field-error")?.scrollIntoView({ block: "nearest" });
  }, [fieldError]);
  const [reasonPick, setReasonPick] = useState("");
  const [otherReason, setOtherReason] = useState(""); // written reason, when "Other" is picked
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
  const query = techSearch.trim().toLowerCase();
  const shownTechs = useMemo(() => {
    const q = query;
    const name = (t) => String(t.name || "");
    return technicians
      .filter((t) => !q || name(t).toLowerCase().includes(q) || String(t.branch_name || "").toLowerCase().includes(q))
      .sort((a, b) => Number(startTechs.includes(Number(b.id))) - Number(startTechs.includes(Number(a.id))) || name(a).localeCompare(name(b)));
  }, [technicians, query, startTechs]);

  // Supervisors: the job's current one first (green "Current"), then A-Z; searchable by name or branch.
  const shownSups = useMemo(() => {
    const q = supSearch.trim().toLowerCase();
    return supervisors
      .filter((s) => !q || String(s.name || "").toLowerCase().includes(q) || String(s.branch_name || "").toLowerCase().includes(q))
      .sort(
        (a, b) =>
          Number(String(b.id) === startSupervisor) - Number(String(a.id) === startSupervisor) ||
          String(a.name || "").localeCompare(String(b.name || ""))
      );
  }, [supervisors, supSearch, startSupervisor]);
  const chosenSup = supervisors.find((s) => String(s.id) === supervisorId);

  // One technician only: picking someone replaces the current team; picking them again clears it.
  const toggleTech = (id) => setTechIds((prev) => (prev.includes(id) ? [] : [id]));
  // "Abhishek, Kiran +3" for the closed Technicians field.
  const techNames = (ids) => {
    const names = ids.map(
      (id) =>
        technicians.find((t) => Number(t.id) === Number(id))?.name ||
        (job?.team || []).find((m) => Number(m?.id) === Number(id))?.name ||
        "Unknown"
    );
    return names.length > 2 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", ");
  };
  // A single current technician can't be ticked (it is the one being replaced). With 2+ current
  // technicians they can be ticked, to keep some and drop the others (e.g. "testcust3, Akash -> Akash").
  const lockCurrent = startTechs.length < 2;
  const isLocked = (id) => lockCurrent && startTechs.includes(Number(id));


  const dateChanged = showDate && canReschedule && (date !== (initialDate || "") || time !== (initialTime || ""));
  const newTechIds = techIds.length ? techIds : startTechs;
  const sameTechs = newTechIds.length === startTechs.length && newTechIds.every((id) => startTechs.includes(id));
  const teamChanged = showTeam && ((!isSupervisor && supervisorId !== startSupervisor) || !sameTechs);

  // A message under the field it is about ("date", "reason" or "note"), which is also marked red.
  const failField = (field, message) => {
    setError("");
    setFieldError({ field, message });
  };
  const clearField = (...fields) => setFieldError((prev) => (prev && fields.includes(prev.field) ? null : prev));
  const fieldMessage = (...fields) =>
    fieldError && fields.includes(fieldError.field) ? (
      <p className="rr-field-error" role="alert">{fieldError.message}</p>
    ) : null;

  async function save(e) {
    e.preventDefault();
    setFieldError(null);
    if (!dateChanged && !teamChanged) {
      return mode === "reschedule" ? failField("date", "Pick a new date or time.") : onClose();
    }
    if (dateChanged && (!date || !time)) return failField("date", "Please pick the new date and time.");
    if (dateChanged && !(new Date(`${date}T${time}`) >= openedAt)) return failField("date", "The date and time can't be in the past.");
    if (teamChanged && !isSupervisor && !supervisorId) return setError("Please choose a supervisor.");
    if (!reasonPick) return failField("reason", "Please choose the reason for this change.");
    if (reasonPick === "Other" && !otherReason.trim()) return failField("other", "Please write the reason.");
    // e.g. "Client asked - shop closed on Sunday"; shown in the Timeline and Reports > Technicians.
    const reason = [reasonPick === "Other" ? otherReason.trim() : reasonPick, reasonNote.trim()].filter(Boolean).join(" - ");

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
          body: JSON.stringify({ jobIds: [job.id], supervisorId: sup, technicianIds: newTechIds, scope: "current", reason }),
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
    <div className="bgm-overlay" style={{ zIndex: 1300 }} onMouseDown={(e) => e.target === e.currentTarget && !saving && onClose()}>
      {/* noValidate: save() checks the fields and shows its own messages */}
      <form className={`awo-modal rr-modal ${showTeam ? "" : "rr-short"}`} onSubmit={save} noValidate role="dialog" aria-modal="true" aria-labelledby="rr-title">
        <div className="bgm-header">
          <div>
            <h3 id="rr-title">{dialogTitle}</h3>
            <p>{job?.code ? `Job ${job.code}` : ""}{visit?.visit_number ? ` · Visit #${visit.visit_number}` : ""}</p>
          </div>
          <button type="button" className="bgm-close" onClick={onClose} disabled={saving} aria-label="Close">
            ×
          </button>
        </div>

        <div className="awo-body">
          {/* The visit as it is now (read only); people only in Reschedule, where they can't be changed */}
          {showDate && canReschedule && (
            <dl className="rr-now">
              <div>
                <dt>Current visit</dt>
                <dd>{[initialDate && initialDate.split("-").reverse().join("/"), initialTime].filter(Boolean).join(" ") || "Not set"}</dd>
              </div>
              {!showTeam && (
                <>
                  <div>
                    <dt>Supervisor</dt>
                    <dd>{job?.supervisor?.name || "None"}</dd>
                  </div>
                  <div>
                    <dt>Technician</dt>
                    <dd>{(job?.team || []).map((m) => m?.name).filter(Boolean).join(", ") || "None"}</dd>
                  </div>
                </>
              )}
            </dl>
          )}

          {/* Date & time */}
          {!showDate ? null : canReschedule ? (
            <div>
              <div className="bg-grid-2">
                <div className="bg-field">
                  <label htmlFor="rr-date">New visit date{!showTeam && <Required />}</label>
                  <input
                    id="rr-date"
                    type="date"
                    className={fieldError?.field === "date" ? "invalid" : ""}
                    min={toDateInputValue(new Date())}
                    value={date}
                    onChange={(e) => { setDate(e.target.value); clearField("date"); }}
                  />
                </div>
                <div className="bg-field">
                  <label htmlFor="rr-time">New visit time{!showTeam && <Required />}</label>
                  <input
                    id="rr-time"
                    type="time"
                    className={fieldError?.field === "date" ? "invalid" : ""}
                    value={time}
                    onChange={(e) => { setTime(e.target.value); clearField("date"); }}
                  />
                </div>
              </div>
              {fieldMessage("date")}
            </div>
          ) : (
            <div className="bg-field">
              <span className="bg-label">Visit date &amp; time</span>
              <p className="rr-note">
                {loadingVisit ? "Loading the visit…" : visit ? "This visit has already started, so its date can't be changed." : "This job has no visit to reschedule."}
              </p>
            </div>
          )}

          {/* Supervisor */}
          {showTeam && !isSupervisor && (
            <div className="bg-field">
              <label htmlFor="rr-supervisor">Supervisor</label>
              <button
                type="button"
                id="rr-supervisor"
                className={`rr-sup-btn ${supOpen ? "open" : ""}`}
                onClick={() => {
                  setSupOpen((o) => !o);
                  setTechOpen(false);
                }}
                disabled={loading}
                aria-expanded={supOpen}
              >
                <span className="rr-sup-name">{loading ? "Loading…" : chosenSup ? chosenSup.name : "Select supervisor"}</span>
                {chosenSup && String(chosenSup.id) === startSupervisor && <span className="bg-chip ok">Current</span>}
                {chosenSup?.branch_name && <span className="bg-chip muted">{chosenSup.branch_name}</span>}
                <span className="rr-sup-caret" aria-hidden="true">▾</span>
              </button>
              {supOpen && (
                <>
                  <input
                    type="search"
                    value={supSearch}
                    onChange={(e) => setSupSearch(e.target.value)}
                    placeholder="Search supervisor or branch"
                    aria-label="Search supervisors"
                    autoFocus
                  />
                  <div className="awo-tech-list rr-sup-list" role="radiogroup" aria-label="Supervisor">
                    {shownSups.length === 0 ? (
                      <div className="bgm-search-empty">No supervisor matches "{supSearch}"</div>
                    ) : (
                      shownSups.map((s) => {
                        const on = String(s.id) === supervisorId;
                        const isCurrent = String(s.id) === startSupervisor;
                        return (
                          <label key={s.id} className={`awo-tech-row ${on ? "active" : ""} ${isCurrent ? "rr-row-current" : ""}`}>
                            <input
                              type="radio"
                              name="rr-supervisor"
                              checked={on}
                              disabled={isCurrent}
                              onChange={() => {
                                setSupervisorId(String(s.id));
                                setSupOpen(false);
                                setSupSearch("");
                              }}
                            />
                            <span className="awo-tech-name">{s.name}</span>
                            {String(s.id) === startSupervisor && <span className="bg-chip ok">Current</span>}
                            {s.branch_name && <span className="bg-chip muted">{s.branch_name}</span>}
                          </label>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Technicians */}
          {showTeam && (
          <div className="bg-field">
            <div className="awo-tech-head">
              <span className="bg-label">Technicians</span>
              <span className="bg-field-hint">
                {techIds.length
                  ? "Replaces the current team"
                  : startTechs.length
                    ? "None ticked - current team stays"
                    : `${technicians.length} available`}
              </span>
            </div>
            {/* Same dropdown as Supervisor: a field showing the team, opening a searchable list. */}
            <button
              type="button"
              className={`rr-sup-btn ${techOpen ? "open" : ""}`}
              onClick={() => {
                setTechOpen((o) => !o);
                setSupOpen(false);
              }}
              disabled={loading}
              aria-expanded={techOpen}
            >
              <span className="rr-sup-name">
                {loading
                  ? "Loading…"
                  : techIds.length
                    ? techNames(techIds)
                    : startTechs.length
                      ? techNames(startTechs)
                      : "Select technicians"}
              </span>
              {!loading && !techIds.length && startTechs.length > 0 && <span className="bg-chip ok">Current</span>}
              {techIds.length > 0 && <span className="bg-chip accent">New</span>}
              <span className="rr-sup-caret" aria-hidden="true">▾</span>
            </button>

            {techOpen && (
            <>
            <input
              type="search"
              value={techSearch}
              onChange={(e) => setTechSearch(e.target.value)}
              placeholder="Search technician or branch"
              aria-label="Search technicians"
              autoFocus
            />
            <div className="awo-tech-list rr-tech-list">
              {loading ? (
                <div className="bgm-search-empty"><BrandLoader variant="inline" label="Loading technicians" /></div>
              ) : shownTechs.length === 0 ? (
                <div className="bgm-search-empty">
                  {technicians.length ? `No technician matches "${techSearch}"` : "No technicians available"}
                </div>
              ) : (
                <>
                  {shownTechs.map((t) => {
                    const id = Number(t.id);
                    const on = techIds.includes(id);
                    return (
                      <label key={id} className={`awo-tech-row ${on ? "active" : ""} ${isLocked(id) ? "rr-row-current" : ""}`}>
                        <input
                          type="radio"
                          name="rr-technician"
                          checked={on}
                          disabled={isLocked(id)}
                          onChange={() => toggleTech(id)}
                          onClick={() => on && toggleTech(id)}
                        />
                        <span className="awo-tech-name">{t.name}</span>
                        {startTechs.includes(id) && <span className="bg-chip ok">Current</span>}
                        {t.branch_name && <span className="bg-chip muted">{t.branch_name}</span>}
                      </label>
                    );
                  })}
                </>
              )}
            </div>
            </>
            )}
          </div>

          )}

          {/* What will change, old -> new (e.g. "testcust3 -> Akash") */}
          {(() => {
            const nameOf = (id) =>
              (job?.team || []).find((m) => Number(m?.id) === Number(id))?.name ||
              technicians.find((t) => Number(t.id) === Number(id))?.name ||
              "Unknown";
            const rows = [];
            if (showTeam && !isSupervisor && supervisorId !== startSupervisor) {
              rows.push({
                key: "sup",
                label: "Supervisor",
                from: job?.supervisor?.name || "None",
                to: chosenSup?.name || "None",
                undo: () => setSupervisorId(startSupervisor),
              });
            }
            if (showTeam && techIds.length && !sameTechs) {
              rows.push({
                key: "tech",
                label: techIds.length === 1 && startTechs.length <= 1 ? "Technician" : "Technicians",
                from: startTechs.map(nameOf).join(", ") || "None",
                to: techIds.map(nameOf).join(", "),
                undo: () => setTechIds([]),
              });
            }
            if (dateChanged) {
              const fmt = (d, t) => [d ? d.split("-").reverse().join("/") : "", t].filter(Boolean).join(" ");
              rows.push({
                key: "date",
                label: "Visit",
                from: fmt(initialDate, initialTime) || "Not set",
                to: fmt(date, time),
                undo: () => {
                  setDate(initialDate || "");
                  setTime(initialTime || "");
                },
              });
            }
            if (!rows.length) return null;
            return (
              <div className="rr-change" aria-live="polite">
                <span className="bg-label">Change</span>
                {rows.map((r) => (
                  <div key={r.key} className="rr-change-row">
                    <span className="rr-change-label">{r.label}</span>
                    <span className="rr-change-from">{r.from}</span>
                    <span className="rr-change-arrow" aria-label="changes to">→</span>
                    <strong className="rr-change-to">{r.to}</strong>
                    <button type="button" className="rr-change-undo" onClick={r.undo}>
                      Undo
                    </button>
                  </div>
                ))}
              </div>
            );
          })()}

          {/* Reason (required) - kept with the change for the Timeline and Reports > Technicians */}
          <div className="bg-field">
            <span className="bg-label">Reason for the change<Required /></span>
            <div
              className={`bg-filter-chips ${fieldError?.field === "reason" ? "rr-invalid" : ""}`}
              role="radiogroup"
              aria-label="Reason"
              aria-required="true"
            >
              {REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={reasonPick === r}
                  className={`bg-filter-chip ${reasonPick === r ? "active" : ""}`}
                  onClick={() => { setReasonPick(r); clearField("reason", "other"); }}
                >
                  {r}
                </button>
              ))}
            </div>
            {fieldMessage("reason")}
            {/* "Other" opens its own box for the reason; the optional note stays below it.
                Lengths: the server keeps 500 characters of "reason - note". */}
            {reasonPick === "Other" && (
              <>
                <input
                  value={otherReason}
                  onChange={(e) => { setOtherReason(e.target.value); clearField("other"); }}
                  maxLength={190}
                  className={fieldError?.field === "other" ? "invalid" : ""}
                  placeholder="Write the reason *"
                  aria-label="Reason (required)"
                  autoFocus
                />
                {fieldMessage("other")}
              </>
            )}
            <input
              value={reasonNote}
              onChange={(e) => setReasonNote(e.target.value)}
              maxLength={300}
              placeholder="Add a note (optional)"
              aria-label="Note (optional)"
            />
          </div>

          {error && <div className="bg-error" role="alert">{error}</div>}
        </div>

        <div className="awo-footer">
          <button type="button" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={saving || loadingVisit || (!showTeam && !canReschedule)}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </div>
  );
}
