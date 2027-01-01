// Feedback Desk > Requests > "Send request": requests to a department. Backend: /api/department-requests.
import { apiFetch, safeJson } from "../../api";

export async function deptRequest(endpoint = "", options) {
  const res = await apiFetch(`/api/department-requests${endpoint}`, options);
  const data = await safeJson(res);
  if (!res?.ok) throw new Error(data?.error || "Request failed");
  return data;
}

export const postJson = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const DEPT_STATUS = {
  OPEN: { label: "Open", tone: "warn" },
  DONE: { label: "Done", tone: "ok" },
  CANCELLED: { label: "Cancelled", tone: "muted" },
};

export const PRIORITIES = [
  { value: "NORMAL", label: "Normal" },
  { value: "URGENT", label: "Urgent" },
];

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const FILE_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf,.doc,.docx,.xls,.xlsx,.txt";

/** Opens an attachment (behind the login token) in a new tab. */
export async function openAttachment(path) {
  const res = await apiFetch(path);
  if (!res?.ok) throw new Error("Could not open the file");
  const url = URL.createObjectURL(await res.blob());
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export const fileSize = (n) => (!n ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
