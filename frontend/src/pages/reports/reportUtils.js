// Shared helpers for the report pages (month, dates, loading a month's report).
import { useEffect, useState } from "react";
import { apiFetch, safeJson } from "../../api";

const pad = (n) => String(n).padStart(2, "0");
export const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
export const monthLabel = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
export const showDate = (d) => {
  if (!d) return "—";
  const x = new Date(String(d).length === 10 ? `${d}T00:00:00` : d);
  return Number.isNaN(x.getTime()) ? "—" : x.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};
export const showDateTime = (d) => {
  if (!d) return "—";
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? "—" : x.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};

/** "?month=2026-11[&user_id=226]" for a report request. */
const reportQuery = (month, userId) => `?month=${month}${userId ? `&user_id=${encodeURIComponent(userId)}` : ""}`;

/** Downloads a month's report as Excel (?format=xlsx), named as the server names it.
 *  sheet: one tab's sheet only (e.g. "SOS"); empty = the full report with every sheet. */
export async function downloadReport(path, month, fallbackName, userId = null, sheet = null) {
  const res = await apiFetch(`${path}${reportQuery(month, userId)}&format=xlsx${sheet ? `&sheet=${encodeURIComponent(sheet)}` : ""}`);
  if (!res?.ok) {
    const body = await safeJson(res);
    throw new Error(body?.error || "Could not download the report");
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

/** Loads a report for a month (and optionally one person): { data, loading, error, startLoading() }. */
export function useMonthReport(path, month, userId = null) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    apiFetch(`${path}${reportQuery(month, userId)}`)
      .then(async (res) => {
        const body = await safeJson(res);
        if (!res?.ok) throw new Error(body?.error || "Could not load the report");
        if (live) { setData(body); setError(""); }
      })
      .catch((err) => live && setError(err.message))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [path, month, userId]);
  const startLoading = () => { setLoading(true); setError(""); };
  return { data, loading, error, startLoading };
}
