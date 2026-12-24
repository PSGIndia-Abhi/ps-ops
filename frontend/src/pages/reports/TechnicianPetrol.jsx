import { FiCalendar, FiDroplet, FiHome, FiNavigation, FiUsers } from "react-icons/fi";
import { DownloadButtons, StatTile, Table } from "./reportParts";
import { showDate } from "./reportUtils";
import { MAX_DAYS, inr, km } from "./useTechnicianPetrol";

// Reports > Technician > Petrol: the petrol km of every shift day in the chosen period, per
// technician and per day. The km are worked out from the saved route (shift start / home -> GPS
// points -> end), so they match the Tracking History screen. Data and downloads: useTechnicianPetrol.js.

/** The ₹ per km box (the software has no petrol rate; it is kept in this browser). */
export function TechnicianPetrolRate({ petrol }) {
  return (
    <label className="rp-month rp-petrol-rate" title="The software has no petrol rate: type it here (kept in this browser)">
      <FiDroplet aria-hidden="true" /> Rate ₹
      <input inputMode="decimal" value={petrol.rate} onChange={(e) => petrol.changeRate(e.target.value)} placeholder="per km" aria-label="Petrol rate in rupees per km" />
      / km
    </label>
  );
}

/** Excel / PDF of the petrol view, for the page header. */
export function TechnicianPetrolDownload({ petrol }) {
  return <DownloadButtons label="Petrol expenses" onDownload={petrol.download} disabled={!petrol.data} />;
}

/** The petrol view: tiles, by technician (all technicians only) and day-wise. */
export default function TechnicianPetrol({ petrol: p }) {
  if (p.tooLong) {
    return <div className="rp-error">Petrol expenses can be shown for up to {MAX_DAYS} days at a time. Pick a month or a shorter date range.</div>;
  }
  if (p.error) return <div className="rp-error">{p.error}</div>;
  if (p.loading || !p.data) return <div className="rp-loading">Loading petrol expenses…</div>;
  const toDays = () => document.getElementById("rp-tech-petrol-days")?.scrollIntoView({ behavior: "smooth", block: "start" });
  const screen = { km, money: (v) => (v === null ? "—" : inr.format(v)), date: showDate };
  const totalAmount = p.perKm ? inr.format(p.amount(p.totalKm)) : "—";
  const fromHomeDays = p.days.filter((d) => d.startFromHome).length;
  return (
    <div className="rp-petrol">
      <div className="rp-tiles">
        <StatTile onClick={toDays} tone="blue" icon={FiNavigation} label="Petrol km" value={km(p.totalKm)} note="from the saved route" />
        <StatTile onClick={toDays} tone="green" icon={FiDroplet} label="Petrol amount" value={totalAmount} note={p.perKm ? `at ₹${p.perKm} per km` : "type the rate per km above"} />
        <StatTile onClick={toDays} tone="violet" icon={FiCalendar} label="Shift days" value={p.days.length} note={`${p.totals.length} technician${p.totals.length === 1 ? "" : "s"}`} />
        <StatTile onClick={toDays} tone="amber" icon={FiHome} label="Started from home" value={fromHomeDays} note={`of ${p.days.length} day${p.days.length === 1 ? "" : "s"}`} />
      </div>
      {!p.technicianId && (
        <>
          <h3 className="rp-petrol-h">By technician</h3>
          <Table head={p.techCols} num={p.perKm ? [1, 2, 3] : [1, 2]} rows={p.totals.map((t) => p.techRow(t, screen))} empty="No shift days in this period" />
        </>
      )}
      <h3 className="rp-petrol-h" id="rp-tech-petrol-days">Day-wise</h3>
      <Table
        head={p.dayCols}
        num={p.perKm ? [2, 6, 7, 8, 9] : [2, 6, 7, 8]}
        rows={p.days.map((d) => p.dayRow(d, screen))}
        empty="No shift days in this period"
      />
    </div>
  );
}
