import { FiCalendar, FiDroplet, FiMapPin, FiNavigation } from "react-icons/fi";
import { DownloadButtons, StatTile, Table } from "./reportParts";
import { showDate } from "./reportUtils";
import { MAX_DAYS, inr, km } from "./usePetrol";

// Reports > Sales Executive > Petrol expenses: the petrol km of every field day in the chosen
// period, per executive and per day. The km are the Field Tracking ones (start -> clients -> back,
// each leg capped at its road km + allowance), so they always match the Field Tracking screen.
// Data and downloads: usePetrol.js.

/** The ₹ per km box (the software has no petrol rate; it is kept in this browser). */
export function PetrolRate({ petrol }) {
  return (
    <label className="rp-month rp-petrol-rate" title="The software has no petrol rate: type it here (kept in this browser)">
      <FiDroplet aria-hidden="true" /> Rate ₹
      <input inputMode="decimal" value={petrol.rate} onChange={(e) => petrol.changeRate(e.target.value)} placeholder="per km" aria-label="Petrol rate in rupees per km" />
      / km
    </label>
  );
}

/** Excel / PDF of the petrol view, for the page header. */
export function PetrolDownload({ petrol }) {
  return <DownloadButtons label="Petrol expenses" onDownload={petrol.download} disabled={!petrol.data} />;
}

/** The petrol view: tiles, by executive (all executives only) and day-wise. */
export default function PetrolExpenses({ petrol: p }) {
  if (p.tooLong) {
    return <div className="rp-error">Petrol expenses can be shown for up to {MAX_DAYS} days at a time. Pick a month or a shorter date range.</div>;
  }
  if (p.error) return <div className="rp-error">{p.error}</div>;
  if (p.loading || !p.data) return <div className="rp-loading">Loading petrol expenses…</div>;
  // The tiles sum up the day-wise table: they bring it into view.
  const toDays = () => document.getElementById("rp-petrol-days")?.scrollIntoView({ behavior: "smooth", block: "start" });
  const screen = { km, money: (v) => (v === null ? "—" : inr.format(v)), date: showDate };
  return (
    <div className="rp-petrol">
      <div className="rp-tiles">
        <StatTile onClick={toDays} tone="blue" icon={FiNavigation} label="Petrol km" value={km(p.totalKm)} note={p.pending ? `${p.pending} day${p.pending === 1 ? "" : "s"} still without road km` : "all days worked out"} />
        <StatTile onClick={toDays} tone="green" icon={FiDroplet} label="Petrol amount" value={p.perKm ? inr.format(p.amount(p.totalKm)) : "—"} note={p.perKm ? `at ₹${p.perKm} per km` : "type the rate per km above"} />
        <StatTile onClick={toDays} tone="violet" icon={FiCalendar} label="Field days" value={p.days.length} note={`${p.execs.length} executive${p.execs.length === 1 ? "" : "s"}`} />
        <StatTile onClick={toDays} tone="amber" icon={FiMapPin} label="Client visits" value={p.days.reduce((s, d) => s + (d.visits || 0), 0)} note="checked in on field days" />
      </div>
      {!p.userId && (
        <>
          <h3 className="rp-petrol-h">By executive</h3>
          <Table head={p.execCols} num={[1, 2, 3, 4, 5]} rows={p.execs.map((e) => p.execRow(e, screen))} empty="No field days in this period" />
        </>
      )}
      <h3 className="rp-petrol-h" id="rp-petrol-days">Day-wise</h3>
      <Table head={p.dayCols} num={[2, 6, 7, 8, ...(p.perKm ? [9] : [])]} rows={p.days.map((d) => p.dayRow(d, screen))} empty="No field days in this period" />
    </div>
  );
}
