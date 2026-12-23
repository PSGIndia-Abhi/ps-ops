import { useEffect, useMemo, useState } from "react";
import { useNavigate, useOutletContext } from "react-router-dom";
import { FiLayers, FiPlus, FiMapPin, FiCalendar, FiSend, FiInbox, FiRefreshCw, FiChevronRight } from "react-icons/fi";
import { REQUEST_STATUS as STATUS, statusOf, SLOT_LABEL } from "./requestUtils";
import { apiFetch, safeJson } from "../api";
import { formatDate, serviceLabel } from "./portalUtils";
import PortalLoader from "./PortalLoader";
import useConfirm from "../hooks/useConfirm";
import OutletPicker from "./OutletPicker";

const STATUS_CARDS = [
  { key: "all", label: "All", tone: "blue", Icon: FiLayers },
  ...Object.entries(STATUS).map(([key, s]) => ({ key, ...s })),
];
// My Requests: every service request the client sent from "Request a Service", with its status.
export default function PortalMyRequests() {
  const navigate = useNavigate();
  const [confirm, confirmDialog] = useConfirm();
  const { portal } = useOutletContext();
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [status, setStatus] = useState("all");
  const [outletId, setOutletId] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await apiFetch("/api/client-portal/service-requests");
        const body = await safeJson(res);
        if (!res?.ok) throw new Error(body?.error || "Failed to load your requests");
        if (!cancelled) {
          setRequests(body.requests || []);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  // Outlet filter first; the status cards count within that outlet.
  const inOutlet = useMemo(
    () => (outletId ? requests.filter((r) => r.site_id === outletId) : requests),
    [requests, outletId]
  );
  const counts = useMemo(() => {
    const c = { all: inOutlet.length };
    inOutlet.forEach((r) => { c[r.status] = (c[r.status] || 0) + 1; });
    return c;
  }, [inOutlet]);
  const shown = status === "all" ? inOutlet : inOutlet.filter((r) => r.status === status);

  async function cancel(request) {
    if (!(await confirm({ title: "Cancel this request?", message: "Our team will not book it.", confirmText: "Cancel request", cancelText: "Keep it", danger: true }))) return;
    const res = await apiFetch(`/api/client-portal/service-requests/${request.id}/cancel`, { method: "PATCH" });
    const body = await safeJson(res);
    if (!res?.ok) return setError(body?.error || "Could not cancel the request");
    setReloadKey((n) => n + 1);
  }

  const noFilter = status === "all" && !outletId;

  return (
    <div className="cp-page cp-mr">
      {confirmDialog}
      <section className="cp-hero">
        <div>
          <h2>My Requests</h2>
          <p>Every service you asked for, and where it stands.</p>
        </div>
        <button className="cp-btn" onClick={() => navigate("/client/request-service")}><FiPlus /> Request a service</button>
      </section>

      <div className="cp-cs-cards" role="tablist" aria-label="Request status">
        {STATUS_CARDS.map((s) => {
          const on = status === s.key;
          return (
            <button
              key={s.key} type="button" role="tab" aria-selected={on}
              className={`cp-cs-card tone-${s.tone} ${on ? "active" : ""}`}
              onClick={() => setStatus(s.key)}
            >
              <span className="cp-cs-icon" aria-hidden="true"><s.Icon /></span>
              <span className="cp-cs-text"><strong>{counts[s.key] || 0}</strong><span>{s.label}</span></span>
            </button>
          );
        })}
      </div>

      <div className="cp-toolbar cp-mr-toolbar">
        {portal.outlets.length > 1 && (
          <OutletPicker outlets={portal.outlets} value={outletId} onChange={setOutletId} className="cp-picker-box" />
        )}
        <button className="cp-icon-btn cp-mr-refresh" onClick={() => setReloadKey((n) => n + 1)} aria-label="Refresh" title="Refresh"><FiRefreshCw /></button>
      </div>

      {error && <div className="cp-alert">{error}</div>}

      {loading && requests.length === 0 ? (
        <section className="cp-card"><PortalLoader compact label="Loading your requests…" /></section>
      ) : shown.length === 0 ? (
        <section className="cp-card">
          <div className="cp-empty-state">
            <FiInbox aria-hidden="true" />
            <strong>{noFilter ? "No requests yet" : "No requests found"}</strong>
            <span>{noFilter ? "Ask for a service and you can follow it here." : "Try another filter."}</span>
            {noFilter && <button className="cp-btn" onClick={() => navigate("/client/request-service")}><FiPlus /> Request a service</button>}
          </div>
        </section>
      ) : (
        <ul className="cp-mr-list">
          {shown.map((r) => {
            const st = statusOf(r.status);
            const StIcon = st.Icon;
            return (
              <li
                key={r.id} className={`cp-card cp-mr-item tone-${st.tone}`} role="link" tabIndex={0}
                onClick={() => navigate(`/client/requests/${encodeURIComponent(r.id)}`)}
                onKeyDown={(e) => { if (e.key === "Enter") navigate(`/client/requests/${encodeURIComponent(r.id)}`); }}
              >
                <div className="cp-mr-top">
                  <span className={`cp-mr-icon tone-${st.tone}`} aria-hidden="true"><StIcon /></span>
                  <span className="cp-mr-title">
                    <strong>{serviceLabel(r.service_type)} · {r.sub_services.length} service{r.sub_services.length === 1 ? "" : "s"}</strong>
                    <small>
                      <span><FiMapPin aria-hidden="true" /> {r.site_name || "—"}</span>
                      <span><FiSend aria-hidden="true" /> Sent {formatDate(r.created_at)}</span>
                      <span><FiCalendar aria-hidden="true" /> {r.preferred_date ? formatDate(r.preferred_date) : "Any date"} · {SLOT_LABEL[r.preferred_slot] || "Any time"}</span>
                    </small>
                  </span>
                  {r.status === "NEW" && (
                    <button className="cp-link cp-mr-cancel" onClick={(e) => { e.stopPropagation(); cancel(r); }}>Cancel request</button>
                  )}
                  <span className={`cp-mr-pill tone-${st.tone}`}>{st.label}</span>
                  <FiChevronRight className="cp-mr-chevron" aria-hidden="true" />
                </div>
                <div className="cp-mr-tags">
                  {r.sub_services.map((s) => <span key={s} className="cp-mr-tag">{s}</span>)}
                </div>
                {r.notes && <p className="cp-mr-notes">“{r.notes}”</p>}
                {r.staff_note && <p className={`cp-request-note ${r.status === "REJECTED" ? "bad" : ""}`}><b>BestServe:</b> {r.staff_note}</p>}
                {r.jobs.length > 0 && (
                  <div className="cp-mr-foot">
                    {r.jobs.map((j) => (
                      <button key={j.id} className="cp-tag cp-tag-link" onClick={(e) => { e.stopPropagation(); navigate(`/client/jobs/${encodeURIComponent(j.id)}`); }}>
                        Job #{j.code} · {j.sub_service}
                      </button>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
