import "./JobRow.css";
import "./JobHeader.css";
import { useState } from "react";
import RequesterPopover from "./RequesterPopover";

// visitSummary: { date, time, statusKey, statusLabel } - the job's visit, shown under the title.
// visitAction:  { label, onClick, busy, busyLabel } - "Mark completed" / "Approve" (office roles).
export default function JobHeader({ job, setIsAssignOpen, onReassign, visitSummary, visitAction }) {
  const [showRequester, setShowRequester] = useState(false);
  if (!job) return null;

  const role = localStorage.getItem("role");
  const canAssign = role !== "technician";
  const canViewRequester = role !== "technician" && role !== "temporary_worker";

  const {
    title,
    code,
    status,
    requestedBy,
    supervisor,
    team = []
  } = job;

  const displayStatus = job.display_status || status || "";

  const companyName = job.requestedBy?.company?.site ?? "-";
  // The service address entered on the booking; the site address if none.
  const address = job.address || job.requestedBy?.company?.address || "";
  const companyLabel = job.requestedBy?.company?.name;

  return (
    <div className="job-header jh">
      <div className="jh-top">
        <span className="jh-code">{code}</span>
        <span className={`job-status ${displayStatus}`}>
          {displayStatus ? displayStatus.replace(/_/g, " ") : "-"}
        </span>
        {/* Booking code here, since the job page's Booking section is hidden. */}
        {/* Brigade executives work by flat and PO, so the booking code is not shown to them. */}
        {role !== "brigade_executive" && (job.booking_code || job.booking_id) && (
          <span className="jh-booking" title="Booking code">
            Booking <strong>{job.booking_code || job.booking_id}</strong>
          </span>
        )}
        {/* Same two actions as the Jobs list: Reassign (supervisor / technician) and Reschedule
            (visit date & time). onReassign(mode) opens the dialog in that mode (JobPage). */}
        {onReassign && (
          <button type="button" className={`jh-reassign jh-reassign-primary ${visitAction ? "" : "jh-push"}`} onClick={() => onReassign("reassign")}>
            Reassign
          </button>
        )}
        {onReassign && (
          <button type="button" className="jh-reassign jh-reassign-outline" onClick={() => onReassign("reschedule")}>
            Reschedule
          </button>
        )}
        {/* One-step finish for the office team (JobPage decides when it shows). */}
        {visitAction && (
          <button
            type="button"
            className={`jh-complete ${onReassign ? "" : "jh-push"}`}
            onClick={visitAction.onClick}
            disabled={visitAction.busy}
            aria-busy={visitAction.busy}
          >
            <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {visitAction.busy ? visitAction.busyLabel : visitAction.label}
          </button>
        )}
      </div>

      <h1 className="jh-title">{title}</h1>
      <div className="jh-sub">
        {companyLabel && companyLabel !== companyName ? `${companyLabel} · ${companyName}` : companyName}
      </div>

      {visitSummary && (
        <div className="jh-visit">
          <span className="jh-label">Visit</span>
          <span className="jh-visit-date">
            {visitSummary.date}
            {visitSummary.time ? ` · ${visitSummary.time}` : ""}
          </span>
          {/* Booked with a date only (stored as 00:00): say so, the time can be set from Reschedule. */}
          {!visitSummary.time && <span className="jh-visit-notime">Time not set</span>}
          <span className={`jh-visit-status ${visitSummary.statusKey}`}>
            <i aria-hidden="true" />
            {visitSummary.statusLabel}
          </span>
        </div>
      )}

      {/* PEOPLE */}
      <div className="jh-people">
        {/* REQUESTED BY */}
        {canViewRequester && (
          <div className="jh-person">
            <span className="jh-label">Requested by</span>
            {requestedBy ? (
              <button
                type="button"
                className="jh-link"
                onClick={() => setShowRequester(prev => !prev)}
                aria-expanded={showRequester}
              >
                {requestedBy.name}
              </button>
            ) : (
              <span className="jh-value">-</span>
            )}
          </div>
        )}

        {/* SUPERVISOR */}
        {role !== "technician" && (
          <div className="jh-person">
            <span className="jh-label">Supervisor</span>
            {canAssign && setIsAssignOpen ? (
              <button
                type="button"
                className="jh-link"
                onClick={() => setIsAssignOpen(true)}
                title="Change team"
              >
                {supervisor?.name ?? "Unassigned"}
              </button>
            ) : (
              <span className="jh-value">{supervisor?.name ?? "Unassigned"}</span>
            )}
          </div>
        )}

        {/* TEAM */}
        {role !== "technician" && team.length > 0 && (
          <div className="jh-person">
            <span className="jh-label">Technician</span>
            <span className="jh-value">{team.map(m => m.name).join(", ")}</span>
          </div>
        )}
      </div>

      {address && (
        <div className="jh-address">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path
              d="M12 21s-7-6.1-7-11.5A7 7 0 0 1 19 9.5C19 14.9 12 21 12 21Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <circle cx="12" cy="9.5" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
          </svg>
          <span>
            <span className="jh-label">Address</span>
            <span className="jh-address-text">{address}</span>
          </span>
        </div>
      )}

      {/* POPOVER (always below the people row) */}
      {showRequester && requestedBy && (
        <div className="requester-popover">
          <RequesterPopover
            contact={requestedBy}
            onClose={() => setShowRequester(false)}
          />
        </div>
      )}
    </div>
  );
}
