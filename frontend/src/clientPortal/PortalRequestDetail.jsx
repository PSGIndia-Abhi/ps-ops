import { useEffect, useState } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { FiArrowLeft, FiMapPin, FiCalendar, FiSend, FiUser, FiCheck, FiX, FiSlash, FiChevronRight, FiInbox } from "react-icons/fi";
import { apiFetch, safeJson } from "../api";
import { formatDate, serviceLabel } from "./portalUtils";
import PortalLoader from "./PortalLoader";
import useConfirm from "../hooks/useConfirm";
import { statusOf, SLOT_LABEL, requestRef } from "./requestUtils";

// Progress steps for a request. A declined / cancelled request ends at that step instead of "Scheduled".
function stepsFor(r) {
  const sent = { key: "sent", label: "Sent", text: formatDate(r.created_at), state: "done", Icon: FiSend };
  if (r.status === "REJECTED") {
    return [sent, { key: "review", label: "Reviewed", state: "done", Icon: FiCheck },
      { key: "end", label: "Declined", text: r.handled_at ? formatDate(r.handled_at) : "", state: "bad", Icon: FiX }];
  }
  if (r.status === "CANCELLED") {
    return [sent, { key: "end", label: "Cancelled", text: r.handled_at ? formatDate(r.handled_at) : "By you", state: "off", Icon: FiSlash }];
  }
  const scheduled = r.status === "ASSIGNED";
  return [
    sent,
    { key: "review", label: "Under review", text: scheduled ? "" : "Our team is checking it", state: scheduled ? "done" : "now", Icon: FiInbox },
    { key: "sched", label: "Scheduled", text: scheduled && r.handled_at ? formatDate(r.handled_at) : "", state: scheduled ? "done" : "todo", Icon: FiCalendar },
  ];
}

// Detail of one service request (opened from My Requests).
export default function PortalRequestDetail() {
  const { requestId } = useParams();
  const navigate = useNavigate();
  const [confirm, confirmDialog] = useConfirm();
  const { portal } = useOutletContext();
  const [request, setRequest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await apiFetch("/api/client-portal/service-requests");
        const body = await safeJson(res);
        if (!res?.ok) throw new Error(body?.error || "Failed to load the request");
        const found = (body.requests || []).find((r) => String(r.id) === String(requestId));
        if (!cancelled) {
          setRequest(found || null);
          setError(found ? null : "This request was not found.");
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
  }, [requestId, reloadKey]);

  async function cancel() {
    if (!(await confirm({ title: "Cancel this request?", message: "Our team will not book it.", confirmText: "Cancel request", cancelText: "Keep it", danger: true }))) return;
    setBusy(true);
    const res = await apiFetch(`/api/client-portal/service-requests/${request.id}/cancel`, { method: "PATCH" });
    const body = await safeJson(res);
    setBusy(false);
    if (!res?.ok) return setError(body?.error || "Could not cancel the request");
    setReloadKey((n) => n + 1);
  }

  const back = (
    <button type="button" className="cp-link cp-rd-back" onClick={() => navigate("/client/requests")}>
      <FiArrowLeft aria-hidden="true" /> My Requests
    </button>
  );

  if (loading && !request) return <div className="cp-page">{back}<PortalLoader label="Loading the request…" /></div>;
  if (!request) {
    return (
      <div className="cp-page">
        {back}
        <section className="cp-card"><div className="cp-empty-state"><FiInbox aria-hidden="true" /><strong>{error || "Request not found"}</strong></div></section>
      </div>
    );
  }

  const r = request;
  const st = statusOf(r.status);
  const outlet = portal.outlets.find((o) => o.id === r.site_id);
  const address = outlet ? outlet.address || outlet.city || "" : "";
  const steps = stepsFor(r);

  return (
    <div className="cp-page cp-rd">
      {confirmDialog}
      <section className="cp-card cp-rd-head">
        <button type="button" className="cp-rd-back-btn" onClick={() => navigate("/client/requests")} aria-label="Back to My Requests" title="Back to My Requests">
          <FiArrowLeft aria-hidden="true" />
        </button>
        <span className={`cp-mr-icon tone-${st.tone}`} aria-hidden="true"><st.Icon /></span>
        <div className="cp-rd-head-text">
          <h2>{serviceLabel(r.service_type)} · {r.sub_services.length} service{r.sub_services.length === 1 ? "" : "s"}</h2>
          <small>{requestRef(r.id)} · Sent {formatDate(r.created_at)}</small>
        </div>
        <span className={`cp-mr-pill tone-${st.tone}`}>{st.label}</span>
        {r.status === "NEW" && (
          <button type="button" className="cp-rd-cancel" onClick={cancel} disabled={busy}>
            <FiX aria-hidden="true" /> {busy ? "Cancelling…" : "Cancel request"}
          </button>
        )}
      </section>

      {error && <div className="cp-alert">{error}</div>}

      <div className="cp-rd-grid">
        <section className="cp-card cp-rd-box">
          <h3>Request details</h3>
          <dl className="cp-rd-dl">
            <div><dt><FiMapPin aria-hidden="true" /> Outlet</dt><dd><strong>{r.site_name || "—"}</strong>{address && <small>{address}</small>}</dd></div>
            <div><dt>Service type</dt><dd><strong>{serviceLabel(r.service_type)}</strong></dd></div>
            <div>
              <dt>Services</dt>
              <dd><span className="cp-rd-tags">{r.sub_services.map((s) => <span key={s} className="cp-mr-tag">{s}</span>)}</span></dd>
            </div>
            <div><dt><FiCalendar aria-hidden="true" /> Preferred</dt><dd><strong>{r.preferred_date ? formatDate(r.preferred_date) : "Any date"} · {SLOT_LABEL[r.preferred_slot] || "Any time"}</strong></dd></div>
            {r.notes && <div><dt>Your notes</dt><dd className="cp-rd-notes">{r.notes}</dd></div>}
            <div><dt><FiUser aria-hidden="true" /> Sent by</dt><dd><strong>{r.requested_by_name || "—"}</strong><small>{formatDate(r.created_at)}</small></dd></div>
          </dl>

          {r.staff_note && (
            <div className={`cp-rd-staff ${r.status === "REJECTED" ? "bad" : ""}`}>
              <b>Note from BestServe</b>
              <p>{r.staff_note}</p>
            </div>
          )}

          {r.jobs.length > 0 && (
            <div className="cp-rd-jobs">
              <b>Scheduled jobs</b>
              {r.jobs.map((j) => (
                <button key={j.id} type="button" className="cp-rd-job" onClick={() => navigate(`/client/jobs/${encodeURIComponent(j.id)}`)}>
                  <span><strong>Job #{j.code}</strong><small>{j.sub_service}</small></span>
                  <FiChevronRight aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="cp-card cp-rd-box">
          <h3>Progress</h3>
          <ol className="cp-rd-steps">
            {steps.map((s) => (
              <li key={s.key} className={s.state}>
                <span className="cp-rd-dot" aria-hidden="true"><s.Icon /></span>
                <span><strong>{s.label}</strong>{s.text && <small>{s.text}</small>}</span>
              </li>
            ))}
          </ol>
          {r.status === "NEW" && <p className="cp-rd-hint">You can cancel it while it’s waiting for our team.</p>}
        </section>
      </div>
    </div>
  );
}
