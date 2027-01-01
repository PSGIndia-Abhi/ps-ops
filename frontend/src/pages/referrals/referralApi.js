// Refer & Earn: staff refer a person for a job (with photo) or a business. Backend: /api/referrals.
import { useEffect, useState } from "react";
import { apiFetch, safeJson } from "../../api";

export async function referralRequest(endpoint, options) {
  const res = await apiFetch(`/api/referrals${endpoint}`, options);
  const data = await safeJson(res);
  if (!res?.ok) {
    const err = new Error(data?.error || "Request failed");
    err.status = res?.status;
    throw err;
  }
  return data;
}

export const JOB_ROLES = [
  { value: "technician", label: "Technician" },
  { value: "supervisor", label: "Supervisor" },
  { value: "accounts", label: "Accounts" },
  { value: "admin", label: "Admin" },
  { value: "sales", label: "Sales" },
  { value: "other", label: "Other" },
];

/** The work a person is referred for: the typed-in text when "Other" was chosen. */
export const jobLabel = (r) => (r?.job_role === "other" && r?.job_role_other ? r.job_role_other : labelOf(JOB_ROLES, r?.job_role));

export const RELATIONS = [
  { value: "friend", label: "Friend" },
  { value: "relative", label: "Relative" },
  { value: "colleague", label: "Ex-colleague" },
  { value: "other", label: "Other" },
];

/** "Type of business": the Leads industry type master, [{ value, label }] ([] if it cannot be read). */
export function useBusinessTypes() {
  const [types, setTypes] = useState([]);
  useEffect(() => {
    let live = true;
    referralRequest("/business-types")
      .then((list) => live && setTypes(Array.isArray(list) ? list : []))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return types;
}

export const EMPLOYEE_STATUS = {
  NEW: { label: "New", tone: "info" },
  CONTACTED: { label: "Contacted", tone: "warn" },
  JOINED: { label: "Joined", tone: "ok" },
  NOT_SUITABLE: { label: "Not suitable", tone: "muted" },
};

export const BUSINESS_STATUS = {
  NEW: { label: "New", tone: "info" },
  CONTACTED: { label: "Contacted", tone: "warn" },
  WON: { label: "Became customer", tone: "ok" },
  LOST: { label: "Not interested", tone: "muted" },
};

export const labelOf = (list, value) => list.find((o) => o.value === value)?.label || value || "—";

/** Server times are "YYYY-MM-DD HH:mm:ss" (IST). */
export function when(v) {
  if (!v) return "—";
  const d = new Date(String(v).replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

/** An image behind the login token, as an object URL (null while loading or on error). */
export function useAuthImage(path) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!path) return undefined;
    let objectUrl = null;
    let live = true;
    apiFetch(path)
      .then((res) => (res?.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || !live) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {});
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path]);
  return url;
}

/** Admin menu badge: referrals still New (employee + business). 0 when not enabled. */
export function useNewReferralCount(enabled, pathname) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    referralRequest("/counts")
      .then((c) => live && setCount(Number(c?.employee?.NEW || 0) + Number(c?.business?.NEW || 0)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [enabled, pathname]);
  return enabled ? count : 0;
}
