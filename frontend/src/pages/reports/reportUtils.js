// Shared helpers for the report pages (the period, dates, loading a period's report).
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

export const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** A month's first and last day (to today, in the current month): { from, to }. */
export function monthRange(month) {
  const [y, m] = month.split("-").map(Number);
  const last = `${month}-${pad(new Date(y, m, 0).getDate())}`;
  const today = todayYmd();
  return { from: `${month}-01`, to: last > today ? today : last };
}

/**
 * The period a report shows, chosen with <PeriodPicker> (reportParts): a Month (default: this
 * month) or a Date range. Returns the picker's state plus the period itself:
 *   from / to   the dates the report covers (YYYY-MM-DD)
 *   label       "December 2026" or "01 Dec 2026 – 15 Dec 2026"
 *   query       "from=…&to=…" for the report APIs
 */
export function usePeriod() {
  const [mode, setModeRaw] = useState("month"); // month | range
  const [month, setMonth] = useState(thisMonth());
  const [range, setRange] = useState(() => monthRange(thisMonth()));
  const period = mode === "month" ? monthRange(month) : range;
  // Switching to Date range starts from the month that was showing.
  const setMode = (m) => {
    if (m === "range" && mode === "month") setRange(monthRange(month));
    setModeRaw(m);
  };
  return {
    mode, setMode, month, setMonth,
    rangeFrom: range.from, rangeTo: range.to,
    setFrom: (v) => setRange((r) => ({ ...r, from: v })),
    setTo: (v) => setRange((r) => ({ ...r, to: v })),
    from: period.from,
    to: period.to,
    label: mode === "month" ? monthLabel(month) : `${showDate(period.from)} – ${showDate(period.to)}`,
    query: `from=${period.from}&to=${period.to}`,
  };
}

/** "?from=…&to=…[&user_id=226]" for a report request. */
const reportQuery = (period, userId) => `?${period.query}${userId ? `&user_id=${encodeURIComponent(userId)}` : ""}`;

/** Fetches a file and saves it under the name the server gives (Content-Disposition), else fallbackName.
 *  init: fetch options, e.g. a POST with a JSON body. */
export async function downloadFile(path, fallbackName, init) {
  const res = await apiFetch(path, init);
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

/** Downloads a period's report as Excel or PDF (?format=xlsx|pdf), named as the server names it.
 *  sheet: one tab's sheet only (e.g. "SOS"); empty = the full report with every sheet. */
export function downloadReport(path, period, fallbackName, userId = null, sheet = null, format = "xlsx") {
  return downloadFile(`${path}${reportQuery(period, userId)}&format=${format}${sheet ? `&sheet=${encodeURIComponent(sheet)}` : ""}`, fallbackName);
}

/** The tables of a report built in the page (e.g. the Collection Report) as a PDF, laid out by the server.
 *  sheets: [{ name, columns: [{ header, width }], rows: [[cell, ...]] }] */
export function downloadTablesPdf(filename, sheets) {
  return downloadFile("/api/reports/pdf", filename, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename, sheets }),
  });
}

/** Loads a report for a period (usePeriod) and optionally one person: { data, loading, error, startLoading() }. */
export function usePeriodReport(path, period, userId = null) {
  // Loading follows the request: it is loading until the answer for this exact request has arrived.
  const key = `${path}${reportQuery(period, userId)}`;
  const [result, setResult] = useState({ key: "", data: null, error: "" });
  useEffect(() => {
    let live = true;
    apiFetch(key)
      .then(async (res) => {
        const body = await safeJson(res);
        if (!res?.ok) throw new Error(body?.error || "Could not load the report");
        if (live) setResult({ key, data: body, error: "" });
      })
      .catch((err) => live && setResult((r) => ({ key, data: r.data, error: err.message })));
    return () => { live = false; };
  }, [key]);
  const loading = result.key !== key;
  // Kept so existing callers still work; loading already starts on its own when the request changes.
  const startLoading = () => {};
  return { data: result.data, loading, error: loading ? "" : result.error, startLoading };
}
