import { useState } from "react";
import { FiAward, FiChevronDown, FiChevronUp, FiInfo } from "react-icons/fi";
import { Avatar, Ring } from "./svParts";
import "./SupervisorReport.css";

// Supervisor report > Performance tab: the top three on a podium, then everyone ranked, then the
// supervisors with no visits (folded). The score and its parts come from the server.
// onPick(id): narrow the report to that supervisor.
const PARTS = [
  ["visits", "Visits done", 40],
  ["on_time", "On time", 20],
  ["complaints", "Complaints", 15],
  ["followups", "Follow-ups", 15],
  ["approvals", "Approvals", 10],
];
const RATING = {
  GOOD: ["Good", "#16a34a"],
  AVERAGE: ["Average", "#d97706"],
  NEEDS_ATTENTION: ["Needs attention", "#e11d48"],
  NO_ACTIVITY: ["No activity", "#94a3b8"],
};
const MEDALS = [
  ["#d4a514", "#fff8db"], // gold
  ["#94a3b8", "#f3f5f9"], // silver
  ["#c47a3a", "#fdf0e4"], // bronze
];
const tone = (s) => (s >= 80 ? "#16a34a" : s >= 60 ? "#d97706" : "#e11d48");

function Chip({ rating }) {
  const [label, color] = RATING[rating] || RATING.NO_ACTIVITY;
  return <span className="sv-chip" style={{ "--k": color }}>{label}</span>;
}

// The five parts as small bars; `compact` (on the podium cards) stacks them in one column.
function Parts({ parts, compact = false }) {
  return (
    <div className="sv-parts" style={compact ? { gridTemplateColumns: "1fr", gap: 7, textAlign: "left" } : undefined}>
      {PARTS.map(([k, label, w]) => {
        const v = parts?.[k];
        const na = v === null || v === undefined;
        return (
          <div key={k} className={`sv-part${na ? " na" : ""}`} title={na ? `${label}: nothing to measure` : `${label}: ${v}% (weight ${w})`}>
            <small>{label} <b>{na ? "—" : `${v}%`}</b></small>
            <div className="sv-part-track">{!na && <i style={{ width: `${v}%`, background: `linear-gradient(90deg, ${tone(v)}99, ${tone(v)})` }} />}</div>
          </div>
        );
      })}
    </div>
  );
}

/** A supervisor's own score (My Report): one large card, no ranking of others. */
function MyScore({ row }) {
  if (!row) return <div className="sv-empty">Your report could not be found.</div>;
  if (row.score === null) {
    return (
      <div className="sv-myscore">
        <Avatar id={row.id} name={row.name} size={56} />
        <div className="sv-myscore-body">
          <h3>{row.name}</h3>
          <Chip rating="NO_ACTIVITY" />
          <p>No visits were scheduled on your jobs in this period, so there is no score yet. Pick a wider date range to see it.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="sv-myscore" style={{ "--pc": tone(row.score) }}>
      <Ring value={row.score} size={132} stroke={12} color={tone(row.score)} label={row.score} sub="out of 100" fs={34} />
      <div className="sv-myscore-body">
        <h3>{row.name}</h3>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, margin: "6px 0 14px" }}>
          <Chip rating={row.rating} />
          <span style={{ fontSize: 13, color: "#64748b" }}>{row.done} of {row.visits} visits done · team of {row.team}</span>
        </div>
        <Parts parts={row.parts} />
        <p>Score from: visits done (40), done on time (20), complaints closed (15), feedback follow-ups done (15) and nothing waiting for approval over 2 days (10). A part with nothing to measure is left out.</p>
      </div>
    </div>
  );
}

export default function SupervisorPerformance({ rows, onPick, mine = false }) {
  const [howOpen, setHowOpen] = useState(false);
  const [showIdle, setShowIdle] = useState(false);
  if (mine) return <MyScore row={rows[0]} />;
  const ranked = rows.filter((r) => r.score !== null).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const idle = rows.filter((r) => r.score === null);
  const top = ranked.slice(0, 3);
  // podium order on wide screens: 2nd, 1st, 3rd
  const podium = top.length === 3 ? [top[1], top[0], top[2]] : top;

  return (
    <div className="sv-stack">
      <div className="sv-perf-top">
        <FiAward size={20} color="#d4a514" />
        <b style={{ fontSize: 15, color: "#0f172a" }}>Leaderboard</b>
        <span style={{ fontSize: 12.5, color: "#64748b" }}>· {ranked.length} ranked</span>
        <div className="sv-how">
          <button type="button" className="sv-how-btn" onClick={() => setHowOpen((o) => !o)} aria-expanded={howOpen}>
            <FiInfo style={{ verticalAlign: -2, marginRight: 5 }} />How the score works
          </button>
          {howOpen && (
            <div className="sv-how-box" role="dialog">
              <h5>Score out of 100</h5>
              <ul>
                <li><span>Visits done</span><b>40</b></li>
                <li><span>Done on or before the scheduled day</span><b>20</b></li>
                <li><span>Complaints closed</span><b>15</b></li>
                <li><span>Feedback follow-ups done</span><b>15</b></li>
                <li><span>Nothing waiting for approval over 2 days</span><b>10</b></li>
              </ul>
              A part with nothing to measure (for example no complaints) is left out and the score comes from the rest.
              <div style={{ marginTop: 8 }}>
                <Chip rating="GOOD" /> 80+ &nbsp; <Chip rating="AVERAGE" /> 60–79 &nbsp; <Chip rating="NEEDS_ATTENTION" /> below 60
              </div>
            </div>
          )}
        </div>
      </div>

      {top.length > 0 ? (
        <div className="sv-podium">
          {podium.map((r) => {
            const place = top.indexOf(r);
            const [pc, pbg] = MEDALS[place];
            return (
              <button key={r.id} type="button" className={`sv-pod${place === 0 ? " first" : ""}`} style={{ "--pc": pc, "--pbg": pbg }} onClick={() => onPick(r.id)} title="Show only this supervisor">
                <span className="sv-medal">{place + 1}</span>
                <Avatar id={r.id} name={r.name} size={place === 0 ? 54 : 46} />
                <span className="sv-pod-name">{r.name}</span>
                <span className="sv-pod-sub">{r.branch || "—"} · {r.done}/{r.visits} visits done</span>
                <Ring value={r.score} size={place === 0 ? 104 : 90} stroke={10} color={tone(r.score)} label={r.score} sub="score" fs={place === 0 ? 26 : 22} />
                <Chip rating={r.rating} />
                <span style={{ width: "100%", marginTop: 6 }}><Parts parts={r.parts} compact /></span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="sv-empty">No supervisor had visits in this period, so there is nobody to rank yet.</div>
      )}

      {ranked.length > 3 && (
        <div className="sv-board">
          {ranked.slice(3).map((r, i) => (
            <div key={r.id} className="sv-row">
              <span className="sv-rank">{i + 4}</span>
              <button type="button" className="sv-who" onClick={() => onPick(r.id)} title="Show only this supervisor">
                <Avatar id={r.id} name={r.name} size={34} />
                <span style={{ minWidth: 0 }}>
                  <b>{r.name}</b>
                  <small>{r.branch || "—"} · team {r.team} · {r.done}/{r.visits} visits</small>
                </span>
              </button>
              <Ring value={r.score} size={52} stroke={6} color={tone(r.score)} label={r.score} fs={14} />
              <Chip rating={r.rating} />
              <Parts parts={r.parts} />
            </div>
          ))}
        </div>
      )}

      {idle.length > 0 && (
        <div className="sv-noact">
          <button type="button" onClick={() => setShowIdle((s) => !s)} aria-expanded={showIdle}>
            {showIdle ? <FiChevronUp /> : <FiChevronDown />} No activity in this period · {idle.length} supervisor{idle.length === 1 ? "" : "s"}
          </button>
          {showIdle && (
            <div className="sv-noact-list">
              {idle.map((r) => (
                <span key={r.id}><Avatar id={r.id} name={r.name} size={24} />{r.name}</span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
