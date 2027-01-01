import "./JobRow.css";
import { jobDisplayStatus, jobServiceDate } from "../utils/jobFilters";
//updated
import { useNavigate } from "react-router-dom";
import { formatDate } from "../utils/date";
import { roleBasePath } from "../auth/roleBasePath";

export default function JobRow({
  job,
  isSelected,
  isExpanded,
  onToggleSelect,
  onToggleExpand,
  onDelete, // set for roles that may delete a booking (Admin Jobs page)
}) {
  const companyLabel = job.companyname;
  const requestedByName =
    job.requestedBy?.name ||
    job.requestedBy?.full_name ||
    job.contact_name ||
    "";
  const requestedById =
    job.requestedBy?.id ||
    job.contact_id ||
    "";
  const requestedByIdText =
    requestedById && /^\d+$/.test(String(requestedById))
      ? ` #${requestedById}`
      : "";
  const title = companyLabel
    ? companyLabel
    : requestedByName || requestedById
      ? `Requested by: ${requestedByName || "Contact"}${requestedByIdText}`
      : "Not Available";
  const service = job.title || job.service_type || "Service Not Available";
  // Same status as the job page (Pending once the date has passed, Awaiting Approval, ...).
  const displayStatus = job.display_status || jobDisplayStatus(job) || "";
  const location = job.site || job.company_site || job.address || "Not Available";
  // Company jobs carry no tag; only a customer without a company is marked.
  const workType = job.companyname ? "" : "Individual Customer";
  // Set only on the Brigade Executive dashboard, for Brigade booking jobs.
  const brigadeFlat = job.brigade_flat;
  const scheduleDate = jobServiceDate(job);
  // Only work that has not started can be deleted (the server checks too).
  const canDelete = !!onDelete && ["NOT_STARTED", "PENDING"].includes(displayStatus);
  const navigate = useNavigate();
  // The job's technicians, by name (the jobs list sends team as [{ id, name }]).
  const technicianNames = (Array.isArray(job.team) ? job.team : [])
    .map((member) => member?.name)
    .filter(Boolean)
    .join(", ");

  // Latest reassign (from the Jobs list API): "testcust3 -> Akash". Shown only while the job still
  // has the team that reassign gave it, and only for the part that changed.
  const last = job.last_reassign;
  const sameList = (a, b) => a.length === b.length && a.every((n) => b.includes(n));
  const currentTechList = (Array.isArray(job.team) ? job.team : []).map((m) => m?.name).filter(Boolean);
  const techChange =
    last &&
    !sameList(last.old_technician_names, last.new_technician_names) &&
    sameList(last.new_technician_names, currentTechList)
      ? last.old_technician_names.join(", ") || "None"
      : null;
  const supChange =
    last &&
    last.old_supervisor_name &&
    last.old_supervisor_name !== last.new_supervisor_name &&
    last.new_supervisor_name === job.supervisor?.name
      ? last.old_supervisor_name
      : null;

  // "View more": straight to the job's page (same as View / Update in the expanded card).
  function openJob(event) {
    event.stopPropagation();
    navigate(`${roleBasePath(localStorage.getItem("role"))}/jobs/${job.id}`);
  }

  function formatScheduleDate(date) {
    if (!date) return "Not Available";
    const parsed = new Date(date);
    if (Number.isNaN(parsed.getTime()) || parsed.getFullYear() === 1970) {
      return "Not Available";
    }
    return formatDate(parsed);
  }

  return (
    <div
      className={`job-row ${isExpanded ? "expanded" : ""}`}
      // No expandable summary (Admin Jobs page): a click on the card opens the job's page.
      onClick={onToggleExpand || openJob}
    >
      <div className="job-row-top">
        <input
          type="checkbox"
          checked={isSelected}
          onChange={onToggleSelect}
          className="job-checkbox"
          onClick={(event) => event.stopPropagation()}
        />

        <div className="job-row-content">
          <div className="job-row-header">
            <div className="job-row-heading">
              <div className="job-companyname">{title}</div>
              <div className="job-meta-line">
                <span className="job-location">{location}</span>
                {(brigadeFlat || workType) && <span className="job-meta-separator" />}
                {brigadeFlat ? (
                  <span className="job-tag job-tag-flat">
                    Flat {brigadeFlat.flat_number} · {brigadeFlat.bhk}
                  </span>
                ) : (
                  workType && <span className="job-tag">{workType}</span>
                )}
              </div>
            </div>

            <div className={`job-status ${displayStatus}`}>
              {displayStatus ? displayStatus.replace(/_/g, " ") : "Not Available"}
            </div>
          </div>

          <div className="job-service">{service}</div>

          <div className="job-row-footer">
            <div className="job-people">
              <div className="job-info-block">
                <div className="job-supervisor-label">Supervisor</div>
                <div className="job-supervisor-name">
                  {supChange ? (
                    <span className="job-change">
                      <span className="job-change-old">{supChange}</span>
                      <span className="job-change-arrow" aria-label="changed to">→</span>
                      {job.supervisor?.name}
                    </span>
                  ) : (
                    job.supervisor?.name || "Not Available"
                  )}
                </div>
              </div>
              <div className="job-info-block">
                <div className="job-supervisor-label">Technician</div>
                <div className="job-supervisor-name">
                  {techChange ? (
                    <span className="job-change">
                      <span className="job-change-old">{techChange}</span>
                      <span className="job-change-arrow" aria-label="changed to">→</span>
                      {technicianNames || "None"}
                    </span>
                  ) : (
                    technicianNames || "Not Available"
                  )}
                </div>
              </div>
            </div>

            <div className="job-info-block job-info-block-right job-date-block">
              <div className="job-supervisor-label">Date of Service</div>
              <div className="job-date">{formatScheduleDate(scheduleDate)}</div>
              {canDelete && (
                <button
                  type="button"
                  className="job-delete-btn"
                  aria-label={`Delete booking ${job.code || title}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onDelete(job);
                  }}
                >
                  Delete
                </button>
              )}
              <button type="button" className="job-view-btn" onClick={openJob}>
                View more
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
