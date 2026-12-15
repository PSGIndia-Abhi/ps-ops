import { useEffect, useState } from "react";
import { apiFetch, safeJson } from "../../api";
import { buildXlsx } from "../taskpro/xlsx";
import { downloadTablesPdf, showDate } from "./reportUtils";

// Petrol expenses data for the Sales Executive report (see PetrolExpenses.jsx): the petrol km of
// every field day in the period from Field Tracking, per executive and per day, and its Excel/PDF.
// The software has no petrol rate, so the ₹ per km is typed on the page and kept in this browser.
// API: GET /api/field-tracking/report?from=&to=[&userId=] (managers / admin, at most 31 days).
export const MAX_DAYS = 31;
const RATE_KEY = "rp-petrol-rate";
export const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
export const km = (v) => (v === null || v === undefined ? "—" : `${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 1 })} km`);
const round2 = (v) => Math.round(v * 100) / 100;
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
const hm = (min) => (min === null || min === undefined ? "—" : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`);
const time = (ts) => (ts ? String(ts).slice(11, 16) : "—");
const dayStatus = (d) => (d.petrolKm === null ? "Road km pending" : d.petrolFinal ? "Final" : "Shift open");

/**
 * The petrol data and its controls, used by the Sales Executive report: the page puts the rate box
 * beside the Petrol expenses button, the Excel/PDF buttons at the top right, and <PetrolExpenses>
 * below. enabled: only fetch while the Petrol expenses view is open.
 */
export function usePetrol({ period, userId = null, personName = "", enabled = true }) {
  const tooLong = daysBetween(period.from, period.to) > MAX_DAYS;
  const key = !enabled || tooLong ? "" : `/api/field-tracking/report?from=${period.from}&to=${period.to}${userId ? `&userId=${encodeURIComponent(userId)}` : ""}`;
  const [result, setResult] = useState({ key: "", data: null, error: "" });
  const [rate, setRate] = useState(() => localStorage.getItem(RATE_KEY) || "");

  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    apiFetch(key)
      .then(async (res) => {
        const body = await safeJson(res);
        if (!res?.ok) throw new Error(body?.error || "Could not load the petrol expenses");
        if (live) setResult({ key, data: body, error: "" });
      })
      .catch((err) => live && setResult({ key, data: null, error: err.message }));
    return () => { live = false; };
  }, [key]);

  const changeRate = (v) => {
    const clean = v.replace(/[^\d.]/g, "");
    setRate(clean);
    if (clean) localStorage.setItem(RATE_KEY, clean); else localStorage.removeItem(RATE_KEY);
  };
  const perKm = Number(rate) > 0 ? Number(rate) : null;
  const amount = (k) => (perKm === null || k === null || k === undefined ? null : Math.round(k * perKm));

  const loading = Boolean(key) && result.key !== key;
  const data = key && !loading ? result.data : null;
  const days = data?.days || [];

  // Per executive: field days, visits, petrol km (days still without road km are counted apart).
  const byExec = new Map();
  for (const d of days) {
    const e = byExec.get(d.executive) || { name: d.executive, days: 0, visits: 0, km: 0, pending: 0 };
    e.days += 1;
    e.visits += d.visits || 0;
    if (d.petrolKm === null) e.pending += 1; else e.km = round2(e.km + d.petrolKm);
    byExec.set(d.executive, e);
  }
  const execs = [...byExec.values()].sort((a, b) => b.km - a.km);
  const totalKm = round2(execs.reduce((s, e) => s + e.km, 0));
  const pending = days.filter((d) => d.petrolKm === null).length;

  // The same two tables for the screen, Excel and PDF.
  const execCols = ["Sales executive", "Field days", "Client visits", "Petrol km", ...(perKm ? [`Amount (₹${perKm}/km)`] : []), "Days without km"];
  const dayCols = ["Date", "Sales executive", "Shifts", "Started", "Ended", "On duty", "Client visits", "GPS km", "Petrol km", ...(perKm ? ["Amount"] : []), "Status"];
  const execRow = (e, cell) => [e.name, e.days, e.visits, cell.km(e.km), ...(perKm ? [cell.money(amount(e.km))] : []), e.pending];
  const dayRow = (d, cell) => [cell.date(d.date), d.executive, d.shifts, time(d.firstStart), time(d.lastEnd), hm(d.durationMin), d.visits,
    cell.km(d.gpsKm), cell.km(d.petrolKm), ...(perKm ? [cell.money(amount(d.petrolKm))] : []), dayStatus(d)];
  const file = { km: (v) => (v === null || v === undefined ? null : v), money: (v) => (v === null ? null : v), date: showDate };

  const fileName = `Petrol expenses - ${personName || "All sales executives"} - ${period.label}`;
  async function download(format) {
    if (tooLong) throw new Error(`Pick ${MAX_DAYS} days or fewer`);
    if (!data) throw new Error("Nothing to download yet");
    const totalRow = ["Total", days.length, execs.reduce((s, e) => s + e.visits, 0), totalKm, ...(perKm ? [amount(totalKm)] : []), pending];
    const sheets = [
      { name: "By executive", head: execCols, rows: [...execs.map((e) => execRow(e, file)), totalRow], widths: [28, 11, 12, 12, 16, 14] },
      { name: "Day-wise", head: dayCols, rows: days.map((d) => dayRow(d, file)), widths: [12, 26, 8, 9, 9, 10, 12, 10, 11, 12, 16] },
    ];
    if (format === "pdf") {
      return downloadTablesPdf(`${fileName}.pdf`, sheets.map((s) => ({
        name: s.name, columns: s.head.map((h, i) => ({ header: h, width: s.widths[i] || 12 })), rows: s.rows,
      })));
    }
    const blob = buildXlsx(sheets.map((s) => ({
      name: s.name, columns: s.head.map((h, i) => ({ label: h, width: s.widths[i] || 12 })), rows: s.rows,
    })));
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = `${fileName}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    return undefined;
  }

  return { tooLong, loading, error: loading ? "" : result.error, data, days, execs, totalKm, pending, rate, changeRate, perKm, amount,
    execCols, dayCols, execRow, dayRow, download, userId };
}

