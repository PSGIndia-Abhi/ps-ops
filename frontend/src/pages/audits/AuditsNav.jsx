import { useLocation, useNavigate } from "react-router-dom";

// "Site Audits" sidebar entry. `base` is the panel root: "/admin" or "/supervisor".
// (Status filtering lives on the Audits page itself, not in the menu.)
// `icon` is optional (the admin sidebar shows one; panels without icons pass nothing).
export default function AuditsNav({ base, icon }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const root = `${base}/audits`;
  return (
    <button className={`nav-btn ${pathname.startsWith(root) ? "active" : ""}`} onClick={() => navigate(root)}>
      {icon && <span className="nav-ico">{icon}</span>}
      Site Audits
    </button>
  );
}
