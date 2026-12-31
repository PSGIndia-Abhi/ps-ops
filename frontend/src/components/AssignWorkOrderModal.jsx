import { useState, useEffect } from "react";
import { apiFetch, safeJson } from "../api";
import { compareDateValues, toDateInputValue, toTimeInputValue } from "../utils/date";
// Shared modal / form styles (bgm-* / bg-*).
import "../pages/brigade/brigade.css";
import BrandLoader from "../components/BrandLoader";

function getLoggedInUser() {
  try {
    const token = localStorage.getItem("token");
    if (!token) return null;
    return JSON.parse(atob(token.split(".")[1]));
  } catch {
    return null;
  }
} 

const loggedUser = getLoggedInUser();


// Same reasons as Reassign / Reschedule (ReassignRescheduleDialog.jsx).
const REASONS = ["Client asked", "Technician unavailable", "Weather", "Material not ready", "Site not accessible", "Other"];

// Mounted only while open, so every opening starts fresh and the hooks below always run in order.

// Selected technicians shown as chips above the list; the rest as "+N more".
const CHIP_LIMIT = 6;
export default function AssignWorkOrderModal(props) {
  if (!props.isOpen) return null;
  return <AssignWorkOrderDialog {...props} />;
}

function AssignWorkOrderDialog({
  isOpen,
  jobCount,
  onClose,
  onAssign,
  hideSupervisor = false,
  // Booking forms pass this: there are no existing jobs yet, so no "apply to" choice.
  hideScope = false,
  // Jobs pages: same layout as the job page's Reassign / Reschedule - visit date & time (one job
  // only), supervisor, technicians and a required reason. `job` = the one selected job, if any.
  showVisitAndReason = false,
  job = null,
  // false: Jobs-page "Reassign" - no visit date row at all (dates have their own "Reschedule").
  showVisit = true,
}) {

  // Selection state (IDs only)
  const [selectedSupervisorId, setSelectedSupervisorId] = useState("");
  const [selectedTechnicianIds, setSelectedTechnicianIds] = useState([]);
  const [assignScope, setAssignScope] = useState("current");
  const [rangeStart, setRangeStart] = useState("");
  const [rangeEnd, setRangeEnd] = useState("");
  const role = localStorage.getItem("role");
  const loggedUser = getLoggedInUser();
  const isSupervisor = role === "supervisor";

  // Loaded users
  const [supervisors, setSupervisors] = useState([]);
  const [technicians, setTechnicians] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [techSearch, setTechSearch] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Visit date & time + reason (showVisitAndReason only)
  const singleJob = showVisitAndReason && jobCount === 1 && job?.id ? job : null;
  const [visit, setVisit] = useState(null);
  const [loadingVisit, setLoadingVisit] = useState(false);
  const [initialDate, setInitialDate] = useState("");
  const [initialTime, setInitialTime] = useState("");
  const [visitDate, setVisitDate] = useState("");
  const [visitTime, setVisitTime] = useState("");
  const [reasonPick, setReasonPick] = useState("");
  const [reasonNote, setReasonNote] = useState("");
  const canReschedule = !!visit && ["SCHEDULED", "MISSED"].includes(String(visit.status || "").toUpperCase());

  // One job: start from its current supervisor and technicians, like Reassign / Reschedule.
  useEffect(() => {
    if (!singleJob) return;
    if (singleJob.supervisor?.id) setSelectedSupervisorId(String(singleJob.supervisor.id));
    const ids = (Array.isArray(singleJob.team) ? singleJob.team : [])
      .map((m) => (m && typeof m === "object" ? m.id : m))
      .filter((id) => id !== null && id !== undefined);
    setSelectedTechnicianIds(ids);
  }, [singleJob?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // One job: its open visit (earliest not done or cancelled - same as the job page).
  useEffect(() => {
    if (!singleJob) return;
    let live = true;
    setLoadingVisit(true);
    apiFetch(`/api/visits/jobs/${singleJob.id}/visits`)
      .then(safeJson)
      .then((rows) => {
        if (!live) return;
        const list = Array.isArray(rows) ? rows : Array.isArray(rows?.visits) ? rows.visits : [];
        const open =
          [...list]
            .filter((v) => !["COMPLETED", "CANCELED"].includes(String(v.status || "").toUpperCase()))
            .sort((a, b) => compareDateValues(a.scheduled_date, b.scheduled_date))[0] || null;
        setVisit(open);
        const d = open ? toDateInputValue(open.scheduled_date) : "";
        const t = open ? toTimeInputValue(open.scheduled_date) : "";
        setInitialDate(d);
        setInitialTime(t);
        setVisitDate(d);
        setVisitTime(t);
      })
      .catch(() => live && setVisit(null))
      .finally(() => live && setLoadingVisit(false));
    return () => {
      live = false;
    };
  }, [singleJob?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fetch supervisors & technicians when modal opens
useEffect(() => {
  if (!isOpen) return;

  async function loadUsers() {
    try {
      setLoadingUsers(true);
      // ADMIN
      // (Brigade Executive picks from the same lists, scoped to her branch by the backend.)
      // The Feedback Desk roles book re-visits from the same form (backend needs VIEW_USER).
      if (["admin", "branch_admin", "admin_assistant", "brigade_executive", "Operations Manager", "Service Coordinator", "feedback_collector"].includes(role)) {
        const [supRes, techRes] = await Promise.all([
          apiFetch("/api/users?role=supervisor"),
          apiFetch("/api/users?role=technician"),
        ]);
        const [sups, techs] = await Promise.all([
          supRes.json(),
          techRes.json(),
        ]);
        setSupervisors(Array.isArray(sups) ? sups : []);
        setTechnicians(Array.isArray(techs) ? techs : []);
      }

      // SUPERVISOR
      if (role === "supervisor") {
        const teamRes = await apiFetch("/api/teams/my/team");
        const team = await teamRes.json();
        setTechnicians(Array.isArray(team) ? team : []);
      }

    } catch (err) {
      console.error("Failed loading users", err);
      setSupervisors([]);
      setTechnicians([]);
    } finally {
      setLoadingUsers(false);
    }
  }

  loadUsers();
}, [isOpen, role]);

  useEffect(() => {
    if (!isOpen) return;
    setAssignScope("current");
    setRangeStart("");
    setRangeEnd("");
  }, [isOpen]);

  function toggleTechnician(id) {
    setSelectedTechnicianIds((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : [...prev, id]
    );
  }

async function handleAssign() {

  let supervisorToSend = selectedSupervisorId;

  // supervisor assigning → automatically himself
  if (role === "supervisor") {
    const token = JSON.parse(atob(localStorage.getItem("token").split(".")[1]));
    supervisorToSend = token.id;
  }

  if (!supervisorToSend) {
    setError("Please select a supervisor");
    return;
  }

  if (assignScope === "range") {
    if (!rangeStart || !rangeEnd) {
      setError("Please select a start and end date");
      return;
    }
    if (new Date(rangeEnd) < new Date(rangeStart)) {
      setError("End date cannot be before start date");
      return;
    }
  }

  // Reason (required) and the visit's new date (one job, before it starts).
  let reason;
  const dateChanged = !!singleJob && canReschedule && (visitDate !== initialDate || visitTime !== initialTime);
  if (showVisitAndReason) {
    if (dateChanged && (!visitDate || !visitTime)) {
      setError("Please pick the new date and time.");
      return;
    }
    if (!reasonPick) {
      setError("Please choose the reason for this change.");
      return;
    }
    if (reasonPick === "Other" && !reasonNote.trim()) {
      setError("Please write the reason.");
      return;
    }
    // e.g. "Client asked - shop closed on Sunday"; shown in the Timeline and Reports > Technicians.
    reason = [reasonPick === "Other" ? "" : reasonPick, reasonNote.trim()].filter(Boolean).join(" - ");
  }

  setError("");

  if (dateChanged) {
    setSaving(true);
    try {
      const res = await apiFetch(`/api/visits/${visit.id}/reschedule`, {
        method: "PATCH",
        body: JSON.stringify({ scheduled_date: visitDate, scheduled_time: visitTime, reason }),
      });
      if (!res?.ok) {
        const data = await safeJson(res);
        throw new Error(data?.error || "Could not reschedule the visit");
      }
      setInitialDate(visitDate);
      setInitialTime(visitTime);
    } catch (err) {
      setError(err.message || "Could not reschedule the visit");
      setSaving(false);
      return;
    }
    setSaving(false);
  }

  const scopePayload =
    jobCount === 1
      ? {
          scope: assignScope,
          rangeStart: assignScope === "range" ? rangeStart : undefined,
          rangeEnd: assignScope === "range" ? rangeEnd : undefined,
        }
      : {};

  onAssign({
    supervisorId: Number(supervisorToSend),
    technicianIds: selectedTechnicianIds,
    ...scopePayload,
    ...(reason !== undefined ? { reason } : {}),
  });
}
  const techLabel = (tech) => (tech.branch_name ? `${tech.name} - ${tech.branch_name}` : tech.name);
  const query = techSearch.trim().toLowerCase();
  const visibleTechnicians = query
    ? technicians.filter((t) => techLabel(t).toLowerCase().includes(query))
    : technicians;
  const allVisibleSelected =
    visibleTechnicians.length > 0 && visibleTechnicians.every((t) => selectedTechnicianIds.includes(t.id));

  function toggleAllVisible() {
    const ids = visibleTechnicians.map((t) => t.id);
    setSelectedTechnicianIds((prev) =>
      allVisibleSelected ? prev.filter((id) => !ids.includes(id)) : [...new Set([...prev, ...ids])]
    );
  }

  const showScope = jobCount === 1 && !hideScope;

  const selectedTechs = selectedTechnicianIds
    .map((id) => technicians.find((t) => t.id === id))
    .filter(Boolean);

  return (
    <div className="bgm-overlay" style={{ zIndex: 1300 }}>
      <div className="awo-modal" role="dialog" aria-modal="true" aria-labelledby="awo-title">
        <div className="bgm-header">
          <div>
            <h3 id="awo-title">{jobCount === 1 ? "Assign team" : `Assign ${jobCount} jobs`}</h3>
            <p>
              {singleJob?.code
                ? `Job ${singleJob.code}${visit?.visit_number ? ` · Visit #${visit.visit_number}` : ""}`
                : hideSupervisor
                  ? "Choose technicians from your team"
                  : "Choose a supervisor and technicians"}
            </p>
          </div>
          <button type="button" className="bgm-close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <div className="awo-body">
          {/* Scope selection (single job only) */}
          {showScope && (
            <div className="bg-field">
              <span className="bg-label">Apply to</span>
              <div className="bg-filter-chips" role="radiogroup" aria-label="Apply to">
                {[
                  { key: "current", label: "This job only" },
                  { key: "range", label: "Date range" },
                  { key: "future", label: "All following jobs" },
                ].map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    role="radio"
                    aria-checked={assignScope === option.key}
                    onClick={() => setAssignScope(option.key)}
                    className={`bg-filter-chip ${assignScope === option.key ? "active" : ""}`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {showScope && assignScope === "range" && (
            <div className="bg-grid-2">
              <div className="bg-field">
                <label htmlFor="awo-from">From</label>
                <input id="awo-from" type="date" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} />
              </div>
              <div className="bg-field">
                <label htmlFor="awo-to">To</label>
                <input id="awo-to" type="date" value={rangeEnd} min={rangeStart || undefined} onChange={(e) => setRangeEnd(e.target.value)} />
              </div>
            </div>
          )}

          {/* Visit date & time - one job, before its visit starts (as in Reassign / Reschedule) */}
          {showVisitAndReason && showVisit && (
            singleJob && canReschedule ? (
              <div className="bg-grid-2">
                <div className="bg-field">
                  <label htmlFor="awo-visit-date">Visit date</label>
                  <input id="awo-visit-date" type="date" value={visitDate} onChange={(e) => setVisitDate(e.target.value)} />
                </div>
                <div className="bg-field">
                  <label htmlFor="awo-visit-time">Visit time</label>
                  <input id="awo-visit-time" type="time" value={visitTime} onChange={(e) => setVisitTime(e.target.value)} />
                </div>
              </div>
            ) : (
              <div className="bg-field">
                <span className="bg-label">Visit date &amp; time</span>
                <p className="awo-note">
                  {!singleJob
                    ? "The date can be changed when one job is selected."
                    : loadingVisit
                      ? "Loading the visit…"
                      : visit
                        ? "This visit has already started, so its date can't be changed."
                        : "This job has no visit to reschedule."}
                </p>
              </div>
            )
          )}

          {/* Supervisor select (Admin only) */}
          {!hideSupervisor && (
            <div className="bg-field">
              <label htmlFor="awo-supervisor">Supervisor</label>
              <select
                id="awo-supervisor"
                value={selectedSupervisorId}
                onChange={(e) => {
                  setSelectedSupervisorId(e.target.value);
                  setError("");
                }}
                disabled={loadingUsers}
              >
                <option value="">{loadingUsers ? "Loading…" : "Select supervisor"}</option>
                {(Array.isArray(supervisors) ? supervisors : []).map((sup) => (
                  <option key={sup.id} value={sup.id}>
                    {sup.branch_name ? `${sup.name} - ${sup.branch_name}` : sup.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Technicians */}
          <div className="bg-field">
            <div className="awo-tech-head">
              <span className="bg-label">Technicians</span>
              <span className="bg-field-hint">
                {selectedTechnicianIds.length
                  ? `${selectedTechnicianIds.length} selected`
                  : `${technicians.length} available`}
              </span>
            </div>
            <input
              type="search"
              value={techSearch}
              onChange={(e) => setTechSearch(e.target.value)}
              placeholder="Search technician or branch"
              aria-label="Search technicians"
            />

            {selectedTechs.length > 0 && (
              <div className="awo-selected">
                {selectedTechs.slice(0, CHIP_LIMIT).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className="awo-selected-chip"
                    onClick={() => toggleTechnician(t.id)}
                    aria-label={`Remove ${t.name}`}
                  >
                    {t.name} <span aria-hidden="true">×</span>
                  </button>
                ))}
                {selectedTechs.length > CHIP_LIMIT && (
                  <span className="awo-selected-more">+{selectedTechs.length - CHIP_LIMIT} more</span>
                )}
                {selectedTechs.length > 1 && (
                  <button type="button" className="awo-selected-clear" onClick={() => setSelectedTechnicianIds([])}>
                    Clear all
                  </button>
                )}
              </div>
            )}

            <div className={`awo-tech-list ${showVisitAndReason ? "rr-tech-list" : ""}`}>
              {loadingUsers ? (
                <div className="bgm-search-empty"><BrandLoader variant="inline" label="Loading technicians" /></div>
              ) : visibleTechnicians.length === 0 ? (
                <div className="bgm-search-empty">
                  {technicians.length ? `No technician matches "${techSearch}"` : "No technicians available"}
                </div>
              ) : (
                <>
                  <label className="awo-tech-row awo-tech-all">
                    <input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisible} />
                    <span>{query ? `Select all ${visibleTechnicians.length} shown` : "Select all"}</span>
                  </label>
                  {visibleTechnicians.map((tech) => {
                    const checked = selectedTechnicianIds.includes(tech.id);
                    return (
                      <label key={tech.id} className={`awo-tech-row ${checked ? "active" : ""}`}>
                        <input type="checkbox" checked={checked} onChange={() => toggleTechnician(tech.id)} />
                        <span className="awo-tech-name">{tech.name}</span>
                        {tech.branch_name && <span className="bg-chip muted">{tech.branch_name}</span>}
                      </label>
                    );
                  })}
                </>
              )}
            </div>
          </div>

          {/* Reason (required) - kept with the change for the Timeline and Reports > Technicians */}
          {showVisitAndReason && (
            <div className="bg-field">
              <span className="bg-label">Reason for the change</span>
              <div className="bg-filter-chips" role="radiogroup" aria-label="Reason">
                {REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    aria-checked={reasonPick === r}
                    className={`bg-filter-chip ${reasonPick === r ? "active" : ""}`}
                    onClick={() => setReasonPick(r)}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <input
                value={reasonNote}
                onChange={(e) => setReasonNote(e.target.value)}
                maxLength={300}
                placeholder={reasonPick === "Other" ? "Write the reason" : "Add a note (optional)"}
                aria-label="Note"
              />
            </div>
          )}

          {error && <div className="bg-error" role="alert">{error}</div>}
        </div>

        <div className="awo-footer">
          <button type="button" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={handleAssign} disabled={saving}>
            {saving ? "Saving…" : `Assign${selectedTechnicianIds.length ? ` (${selectedTechnicianIds.length})` : ""}`}
          </button>
        </div>
      </div>
    </div>
  );
}
