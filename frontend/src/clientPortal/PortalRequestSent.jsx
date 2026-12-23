import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { FiCheck, FiArrowLeft, FiPlus, FiMapPin, FiCalendar, FiClipboard, FiUsers, FiTruck } from "react-icons/fi";
import { formatDate } from "./portalUtils";

// Shown right after a client sends a service request. The details come from the request page
// (router state); opened directly without them, it goes back to the request page.
export default function PortalRequestSent() {
  const navigate = useNavigate();
  const { state } = useLocation();
  if (!state?.services?.length) return <Navigate to="/client/request-service" replace />;

  const when = `${state.date ? formatDate(state.date) : "Any date"} · ${state.slot || "Any time"}`;
  const next = [
    { icon: <FiClipboard />, title: "We review your request", text: "Our team checks the services and the outlet." },
    { icon: <FiUsers />, title: "We schedule the visit", text: "A technician is assigned for your preferred date and time." },
    { icon: <FiTruck />, title: "You track it in Jobs & Visits", text: "The job shows there once it’s assigned." },
  ];

  return (
    <div className="cp-page cp-rs">
      <section className="cp-rs-hero">
        <span className="cp-rs-tick" aria-hidden="true"><FiCheck /></span>
        <div className="cp-rs-hero-text">
          <h2>Your request has been sent</h2>
          <p>Thank you. Our team will confirm and schedule it shortly.</p>
        </div>
        <div className="cp-rs-actions">
          <button type="button" className="cp-rs-btn ghost" onClick={() => navigate("/client/requests", { replace: true })}>
            <FiArrowLeft aria-hidden="true" /> View my requests
          </button>
          <button type="button" className="cp-rs-btn" onClick={() => navigate("/client/request-service", { replace: true })}>
            <FiPlus aria-hidden="true" /> Request another service
          </button>
        </div>
      </section>

      <div className="cp-rs-grid">
        <section className="cp-card cp-rs-box">
        <h3>Request details</h3>
        <div className="cp-rs-summary">
          <div className="cp-rs-row"><span><FiMapPin aria-hidden="true" /> Outlet</span><strong>{state.outlet || "—"}</strong></div>
          <div className="cp-rs-row"><span>Type</span><strong className={`tone-${state.typeTone}`}>{state.type}</strong></div>
          <div className="cp-rs-row"><span><FiCalendar aria-hidden="true" /> Preferred</span><strong>{when}</strong></div>
          <div className="cp-rs-row top">
            <span>Services</span>
            <div className="cp-rs-tags">
              {state.services.map((s) => <span key={s} className="cp-rs-tag">{s}</span>)}
            </div>
          </div>
          {state.notes && <div className="cp-rs-row top"><span>Notes</span><p>{state.notes}</p></div>}
        </div>
        </section>

        <section className="cp-card cp-rs-box">
        <h3>What happens next</h3>
        <ol className="cp-rs-next">
          {next.map(({ icon, title, text }) => (
            <li key={title}>
              <span className="cp-rs-next-icon" aria-hidden="true">{icon}</span>
              <span><strong>{title}</strong><small>{text}</small></span>
            </li>
          ))}
        </ol>
        </section>
      </div>
    </div>
  );
}
