import { useEffect, useState } from "react";
import { apiFetch, safeJson } from "../../api";
import { buildXlsx } from "../taskpro/xlsx";
import { downloadTablesPdf, showDate } from "./reportUtils";

// Petrol expenses data for the Technician report (see TechnicianPetrol.jsx): the petrol km of every
// shift day in the period, per technician and per day, worked out from the saved route (shift start
// point/home -> GPS points -> end). The software has no petrol rate, so the rate per km is typed on
// the page and kept in this browser, like the Sales Executive petrol report.
// API: GET /api/shifts/petrol-report?from=&to=[&technicianId=] (admin / admin assistant, at most 31 days).
export const MAX_DAYS = 31;
const RATE_KEY = "rp-tech-petrol-rate";
export const km = (v) => (v === null || v === undefined ? "—" : `${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 1 })} km`);
export const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;

function dayNote(d) {
  if (d.open) return "Shift still open";
  if (d.autoClosed) return "Auto-closed (km to last point)";
  return "";
}

/**
 * The petrol data and its controls for the Technician report: the page puts the rate box beside the
 * Petrol tab, the Excel/PDF buttons at the top right, and <TechnicianPetrol> below.
 * enabled: only fetch while the Petrol view is open. technicianId: one technician, or null for all.
 */
export function useTechnicianPetrol({ period, technicianId = null, personName = "", enabled = true }) {
  const tooLong = daysBetween(period.from, period.to) > MAX_DAYS;
  const key = !enabled || tooLong
    ? ""
    : `/api/shifts/petrol-report?from=${period.from}&to=${period.to}${technicianId ? `&technicianId=${encodeURIComponent(technicianId)}` : ""}`;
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
  const totals = data?.totals || [];
  const totalKm = Math.round(totals.reduce((s, t) => s + (t.km || 0), 0) * 10) / 10;

  // Tables shared by the screen, Excel and PDF.
  const techCols = ["Technician", "Field days", "Petrol km", ...(perKm ? [`Amount (₹${perKm}/km)`] : [])];
  const dayCols = ["Date", "Technician", "Shifts", "Started", "Ended", "From home", "Petrol km",
    ...(perKm ? ["Amount"] : []), "GPS points", "Dropped", "Note"];
  const techRow = (t, cell) => [t.technicianName, t.days, cell.km(t.km), ...(perKm ? [cell.money(amount(t.km))] : [])];
  const dayRow = (d, cell) => [cell.date(d.date), d.technicianName, d.shifts, d.firstStart || "—", d.lastEnd || "—",
    d.startFromHome ? "Yes" : "No", cell.km(d.km), ...(perKm ? [cell.money(amount(d.km))] : []),
    d.points, d.droppedPoints, dayNote(d)];
  const file = { km: (v) => (v === null || v === undefined ? null : v), money: (v) => (v === null ? null : v), date: showDate };

  const fileName = `Technician petrol - ${personName || "All technicians"} - ${period.from} to ${period.to}`;
  async function download(format) {
    if (tooLong) throw new Error(`Pick ${MAX_DAYS} days or fewer`);
    if (!data) throw new Error("Nothing to download yet");
    const sheets = [];
    if (!technicianId) {
      const totalRow = ["Total", days.length, totalKm, ...(perKm ? [amount(totalKm)] : [])];
      sheets.push({ name: "By technician", head: techCols, rows: [...totals.map((t) => techRow(t, file)), totalRow], widths: [26, 11, 12, 16] });
    }
    sheets.push({ name: "Day-wise", head: dayCols, rows: days.map((d) => dayRow(d, file)), widths: [12, 26, 8, 9, 9, 11, 11, 12, 11, 9, 28] });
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

  return { tooLong, loading, error: loading ? "" : result.error, data, days, totals, totalKm,
    rate, changeRate, perKm, amount, techCols, dayCols, techRow, dayRow, download, technicianId };
}
