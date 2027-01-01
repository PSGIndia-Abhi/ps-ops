// Leave for website logins (every staff panel's "Leave" link): apply for my leave; approve my team's.
// It goes up the user hierarchy: my reporting manager approves, rejects or forwards to theirs.
// Backend: /api/staff-leaves. (Technicians and supervisors: their own leave in the app.)
import { apiFetch, safeJson } from "../../api";

export async function staffLeaveRequest(endpoint = "", options) {
  const res = await apiFetch(`/api/staff-leaves${endpoint}`, options);
  const data = await safeJson(res);
  if (!res?.ok) throw new Error(data?.error || "Request failed");
  return data;
}

export const post = (body) => ({ method: "POST", body: JSON.stringify(body || {}) });

export const STATUS = {
  PENDING: { label: "Pending", tone: "warn" },
  APPROVED: { label: "Approved", tone: "ok" },
  REJECTED: { label: "Rejected", tone: "danger" },
  CANCELLED: { label: "Cancelled", tone: "muted" },
};

export const MAX_DAYS = 60;
export const MAX_BACKDATE_DAYS = 30;

const fmtDay = (d) => {
  const x = new Date(`${d}T00:00:00`);
  return Number.isNaN(x.getTime()) ? d : x.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};
export const leaveRange = (l) => (l.from_date === l.to_date ? fmtDay(l.from_date) : `${fmtDay(l.from_date)} – ${fmtDay(l.to_date)}`);
export const daysLabel = (n) => `${n} day${n === 1 ? "" : "s"}`;
export const when = (v) => {
  if (!v) return "—";
  const d = new Date(String(v).replace(" ", "T"));
  return Number.isNaN(d.getTime())
    ? v
    : d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
};

/** Days from `from` to `to`, both counted (YYYY-MM-DD strings). */
export function countDays(from, to) {
  if (!from || !to || to < from) return 0;
  return Math.round((new Date(`${to}T00:00:00`) - new Date(`${from}T00:00:00`)) / 86400000) + 1;
}

export function todayPlus(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Who has it now, in words. */
export function withWhom(l) {
  if (l.status === "PENDING") return `With ${l.approver.name}`;
  if (l.status === "CANCELLED") return "Cancelled";
  return l.decided_by ? `By ${l.decided_by.name}` : "";
}
