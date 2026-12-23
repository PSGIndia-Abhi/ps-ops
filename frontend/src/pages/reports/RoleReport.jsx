import { Navigate, useNavigate, useParams } from "react-router-dom";
import { FiArrowLeft } from "react-icons/fi";
import { reportByKey } from "./reportsCatalog";
import "./ReportsHub.css";

// A role's report (/admin/reports/:role) that is still being built: shows what it will contain.
// Each one is replaced by a working report once its backend report API is added.
export default function RoleReport() {
  const { role } = useParams();
  const navigate = useNavigate();
  const report = reportByKey(role);
  if (!report || report.ready) return <Navigate to="/admin/reports" replace />;
  const Icon = report.icon;

  return (
    <div className="rh-page">
      <div className="rh-head">
        <button type="button" className="rh-back" onClick={() => navigate("/admin/reports")}>
          <FiArrowLeft aria-hidden="true" /> All reports
        </button>
        <h2>{report.title} report</h2>
        <p className="rh-sub">{report.summary}</p>
      </div>

      <section className={`rh-prep ${report.tone}`}>
        <span className="rh-icon big" aria-hidden="true"><Icon /></span>
        <div>
          <strong>This report is being built</strong>
          {/* A report can say what it covers (`intro`); otherwise it is one line per person in the role. */}
          <p>{report.intro || `It will show, for each ${report.title.toLowerCase()} and for the period you choose:`}</p>
        </div>
      </section>

      <div className="rh-metrics">
        {report.metrics.map(([name, text]) => (
          <div key={name} className={`rh-metric ${report.tone}`}>
            <b>{name}</b>
            <span>{text}</span>
            <em aria-hidden="true">—</em>
          </div>
        ))}
      </div>
    </div>
  );
}
