// Feedback Desk > Leave requests: technician leave (applied in the app) that waits for the Service
// Coordinator or the Operations Manager. Backend: /api/technician-leaves.
//   chain: Supervisor -> Service Coordinator -> Operations Manager (a level with nobody is skipped)
import { apiFetch, safeJson } from "../../../api";

export async function leaveRequest(endpoint, options) {
  const res = await apiFetch(`/api/technician-leaves${endpoint}`, options);
  const data = await safeJson(res);
  if (!res?.ok) {
    const err = new Error(data?.error || "Request failed");
    err.status = res?.status;
    throw err;
  }
  return data;
}

// The roles that approve leave on the web (the supervisor acts in the app).
export const LEAVE_ROLES = ["Service Coordinator", "Operations Manager", "admin"];

// Service Coordinator and Operations Manager have it on the Leave page (pages/leave, its "Technicians &
// supervisors" tab), not as a menu item of its own. Admin keeps the separate "Leave requests" menu item.
export const REQUEST_DESK_ROLES = ["Service Coordinator", "Operations Manager"];
export const isRequestDeskRole = (...roles) => roles.some((r) => REQUEST_DESK_ROLES.includes(String(r || "").trim()));
export const LEAVE_PAGE_TAB = "/feedback-desk/leave?tab=app";

export const LEAVE_STATUS = {
  PENDING: { label: "Pending", tone: "warn" },
  APPROVED: { label: "Approved", tone: "ok" },
  REJECTED: { label: "Rejected", tone: "danger" },
  CANCELLED: { label: "Cancelled", tone: "muted" },
};

/** A supervisor applying for their own leave (the backend sends applicant_role; technician otherwise). */
export const isSupervisorLeave = (l) => String(l?.applicant_role || "").trim().toLowerCase() === "supervisor";
export const applicantLabel = (l) => (isSupervisorLeave(l) ? "Supervisor" : "Technician");

export const LEVELS = ["SUPERVISOR", "SERVICE_COORDINATOR", "OPERATIONS_MANAGER"];
export const LEVEL_LABEL = {
  SUPERVISOR: "Supervisor",
  SERVICE_COORDINATOR: "Service Coordinator",
  OPERATIONS_MANAGER: "Operations Manager",
};
/** The note of whoever forwarded it to the person who has it now ({ by, note }), or null. */
export function forwardNote(leave) {
  const last = leave.history?.[leave.history.length - 1];
  return leave.status === "PENDING" && last?.action === "FORWARDED" && last.note ? last : null;
}
/** Has the request come up to this approver's level (waiting there, decided there or sent on)? Admin ("ANY"): always. */
export const reachedLevel = (l, level) => LEVELS.indexOf(l.current_level) >= LEVELS.indexOf(level);

const fmtDay = (ymd) =>
  ymd ? new Date(`${ymd}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

/** "05 Jan 2027" or "05 Jan 2027 – 07 Jan 2027". */
export const leaveRange = (l) => (l.from_date === l.to_date ? fmtDay(l.from_date) : `${fmtDay(l.from_date)} – ${fmtDay(l.to_date)}`);

/** Server times are "YYYY-MM-DD HH:mm:ss" (IST). */
export const leaveWhen = (v) => {
  if (!v) return "—";
  const d = new Date(String(v).replace(" ", "T"));
  return Number.isNaN(d.getTime())
    ? v
    : d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
};
