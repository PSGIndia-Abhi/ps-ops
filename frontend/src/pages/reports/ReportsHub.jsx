import { useNavigate } from "react-router-dom";
import { FiChevronRight } from "react-icons/fi";
import { REPORTS } from "./reportsCatalog";
import "./ReportsHub.css";

// The admin assistant sees only these two reports (own branch); admin sees every card.
const ASSISTANT_REPORTS = ["technicians", "supervisors"];

// Reports hub (/admin/reports): one card per role. Click a card to open that role's report.
export default function ReportsHub() {
  const navigate = useNavigate();
  const isAssistant = localStorage.getItem("role") === "admin_assistant";
  const reports = isAssistant ? REPORTS.filter((r) => ASSISTANT_REPORTS.includes(r.key)) : REPORTS;
  return (
    <div className="rh-page">
      <div className="rh-head">
        <p className="rh-kicker">Reports</p>
        <h2>Team reports</h2>
        <p className="rh-sub">Choose a role to see each person&apos;s report.</p>
      </div>

      <div className="rh-grid">
        {reports.map((r) => {
          const Icon = r.icon;
          return (
            <button key={r.key} type="button" className={`rh-card ${r.tone}`} onClick={() => navigate(`/admin/reports/${r.key}`)}>
              <span className="rh-icon" aria-hidden="true"><Icon /></span>
              <span className="rh-body">
                <span className="rh-title">
                  {r.title}
                  {!r.ready && <span className="rh-soon">Being built</span>}
                </span>
                <span className="rh-text">{r.summary}</span>
              </span>
              <FiChevronRight className="rh-go" aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
