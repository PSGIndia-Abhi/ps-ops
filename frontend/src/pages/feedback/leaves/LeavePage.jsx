import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { FiCheck, FiCornerUpRight, FiMic, FiX } from "react-icons/fi";
import { apiFetch } from "../../../api";
import { Card, Chip, ErrorBox, Loading, Modal, PageHead, Steps, Timeline, Toast } from "../ui";
import { FEEDBACK_HOME } from "../access";
import { LEAVE_STATUS, LEVELS, LEVEL_LABEL, leaveRange, leaveRequest, leaveWhen, applicantLabel, isSupervisorLeave, LEAVES_IN_REQUESTS, isRequestDeskRole } from "./leaveApi";
import { useFeedbackAccess } from "../feedbackContext";
import "./leaves.css";

// Feedback Desk > Leave requests > one request: details, the voice message, where it is in the
// chain, its history, and Approve / Forward / Reject when it waits at the caller's level.

const ACTIONS = {
  approve: { title: "Approve leave", button: "Approve", tone: "fb-btn-ok", noteLabel: "Note (optional)", required: false, done: "Leave approved" },
  forward: { title: "Forward leave", button: "Forward", tone: "fb-btn-primary", noteLabel: "Note (optional)", required: false, done: "Leave forwarded" },
  reject: { title: "Reject leave", button: "Reject", tone: "fb-btn-danger", noteLabel: "Reason for rejecting", required: true, done: "Leave rejected" },
};

const HISTORY = {
  APPLIED: { title: "Applied", event: "OPENED", tone: "info" },
  FORWARDED: { title: "Forwarded", event: "ASSIGNED", tone: "violet" },
  APPROVED: { title: "Approved", event: "DONE", tone: "ok" },
  REJECTED: { title: "Rejected", event: "CANCELLED", tone: "danger" },
  CANCELLED: { title: "Cancelled by the person who applied", event: "CANCELLED", tone: "muted" },
};

// The voice message, loaded with the login token (an <audio src> cannot send it).
function VoicePlayer({ voice }) {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl = null;
    let live = true;
    apiFetch(voice.path)
      .then((res) => (res?.ok ? res.blob() : Promise.reject(new Error("failed"))))
      .then((blob) => {
        if (!live) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [voice.path]);
  if (failed) return <span className="fb-muted fb-small">The voice message could not be loaded.</span>;
  if (!url) return <span className="fb-muted fb-small">Loading the voice message…</span>;
  return (
    <div className="lv-voice">
      <audio controls preload="metadata" src={url}>
        <track kind="captions" />
      </audio>
      {voice.duration_seconds ? <span className="fb-muted fb-small">{Math.round(voice.duration_seconds)} s</span> : null}
    </div>
  );
}

// Supervisor -> Service Coordinator -> Operations Manager, with the state of each level.
function chainSteps(leave) {
  const at = LEVELS.indexOf(leave.current_level);
  const forwardedFrom = new Set((leave.history || []).filter((h) => h.action === "FORWARDED").map((h) => h.level));
  // A supervisor's own leave has no supervisor step: it starts at the Service Coordinator.
  const levels = isSupervisorLeave(leave) ? LEVELS.filter((l) => l !== "SUPERVISOR") : LEVELS;
  return levels.map((level) => {
    const i = LEVELS.indexOf(level);
    let state = "todo";
    let sub = "";
    if (i < at) {
      state = forwardedFrom.has(level) ? "done" : "skipped";
      sub = forwardedFrom.has(level) ? "Forwarded" : "Skipped";
    } else if (i === at) {
      if (leave.status === "PENDING") {
        state = "current";
        sub = "Waiting";
      } else if (leave.status === "CANCELLED") {
        state = "skipped";
        sub = "Cancelled";
      } else {
        state = "done";
        sub = LEAVE_STATUS[leave.status]?.label || leave.status;
      }
    } else if (leave.status !== "PENDING") {
      state = "skipped";
    }
    return { key: level, label: LEVEL_LABEL[level], state, sub };
  });
}

export default function LeavePage() {
  const { role: scopeRole } = useFeedbackAccess();
  // Service Coordinator / Operations Manager: back to Requests > Leaves; admin: the Leave requests page.
  const leavesBack = isRequestDeskRole(localStorage.getItem("role"), scopeRole) ? LEAVES_IN_REQUESTS : `${FEEDBACK_HOME}/leaves`;
  const { id } = useParams();
  const [leave, setLeave] = useState(null);
  const [error, setError] = useState(null);
  const [action, setAction] = useState(null); // "approve" | "forward" | "reject"
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState(null);

  const load = useCallback(() => {
    leaveRequest(`/${encodeURIComponent(id)}`)
      .then((d) => {
        setLeave(d.leave);
        setError(null);
      })
      .catch((err) => setError(err));
  }, [id]);
  useEffect(load, [load]);

  function openAction(key) {
    setAction(key);
    setNote("");
    setActionError("");
  }

  async function submit() {
    const a = ACTIONS[action];
    const text = note.trim();
    if (a.required && text.length < 3) {
      setActionError("Write the reason (at least 3 characters).");
      return;
    }
    setSaving(true);
    setActionError("");
    try {
      await leaveRequest(`/${encodeURIComponent(id)}/${action}`, { method: "POST", body: JSON.stringify(text ? { note: text } : {}) });
      setAction(null);
      setNotice({ text: a.done });
      load();
    } catch (err) {
      setActionError(err.message);
      // Someone else acted first: show the request as it is now.
      if (err.status === 409 || err.status === 403) load();
    } finally {
      setSaving(false);
    }
  }

  const closeNotice = useCallback(() => setNotice(null), []);
  const closeAction = useCallback(() => !saving && setAction(null), [saving]);

  if (error) {
    return (
      <div className="lv-page">
        <PageHead title="Leave request" back={leavesBack} />
        <ErrorBox error={error.message} onRetry={load} />
      </div>
    );
  }
  if (!leave) return <Loading text="Loading the leave request…" />;

  const st = LEAVE_STATUS[leave.status] || { label: leave.status, tone: "muted" };
  const canAct = leave.can_approve || leave.can_reject || leave.can_forward;
  const nextLevel = LEVEL_LABEL[LEVELS[LEVELS.indexOf(leave.current_level) + 1]];
  const history = [...(leave.history || [])].reverse().map((h, i) => {
    const m = HISTORY[h.action] || { title: h.action, event: "", tone: "muted" };
    const title =
      h.action === "FORWARDED" && h.to_level
        ? `Forwarded to ${LEVEL_LABEL[h.to_level]}`
        : h.action === "APPLIED" && h.to_level
          ? `Applied · sent to ${LEVEL_LABEL[h.to_level]}`
          : h.level && (h.action === "APPROVED" || h.action === "REJECTED")
            ? `${m.title} by the ${LEVEL_LABEL[h.level]}`
            : m.title;
    return { key: `${h.at}-${i}`, title, detail: h.note || "", sub: `${h.by} · ${leaveWhen(h.at)}`, event: m.event, tone: m.tone };
  });

  return (
    <div className="lv-page">
      <PageHead
        title={`Leave: ${leave.technician?.name}`}
        sub={`${leaveRange(leave)} · ${leave.days} day${leave.days === 1 ? "" : "s"}`}
        after={<Chip tone={st.tone}>{st.label}</Chip>}
        back={leavesBack}
      />

      <div className="fb-grid-side lv-grid">
        <div className="lv-main">
          <Card title="Approval">
            <Steps steps={chainSteps(leave)} label="Approval chain" />
            {leave.status === "PENDING" && !canAct && (
              <p className="fb-muted fb-small lv-wait">This request is with the {leave.current_level_label}. You can act when it reaches you.</p>
            )}
            {leave.decision_note && leave.status !== "PENDING" && (
              <p className="lv-decision">
                <strong>{leave.status === "REJECTED" ? "Reason:" : "Note:"}</strong> {leave.decision_note}
              </p>
            )}
          </Card>

          <Card title="Request">
            <dl className="fb-kv">
              <dt>{applicantLabel(leave)}</dt>
              <dd>
                {leave.technician?.name}
                {leave.technician?.phone && <span className="fb-muted"> · {leave.technician.phone}</span>}
              </dd>
              <dt>Branch</dt>
              <dd>{leave.branch?.name || "—"}</dd>
              {!isSupervisorLeave(leave) && (
                <>
                  <dt>Supervisor</dt>
                  <dd>{leave.supervisor?.name || "—"}</dd>
                </>
              )}
              <dt>Leave dates</dt>
              <dd>
                {leaveRange(leave)} ({leave.days} day{leave.days === 1 ? "" : "s"})
              </dd>
              <dt>Applied</dt>
              <dd>{leaveWhen(leave.created_at)}</dd>
              <dt>Reason</dt>
              <dd className="lv-reason-full">{leave.reason || <span className="fb-muted">No written reason</span>}</dd>
              {leave.voice && (
                <>
                  <dt>
                    <FiMic aria-hidden="true" /> Voice
                  </dt>
                  <dd>
                    <VoicePlayer voice={leave.voice} />
                  </dd>
                </>
              )}
              {leave.decided_by && (
                <>
                  <dt>{LEAVE_STATUS[leave.status]?.label || "Decided"} by</dt>
                  <dd>
                    {leave.decided_by.name} · {leaveWhen(leave.decided_at)}
                  </dd>
                </>
              )}
            </dl>
          </Card>
        </div>

        <div className="lv-side">
          {canAct && (
            <Card title="Your decision">
              <div className="lv-actions">
                {leave.can_approve && (
                  <button type="button" className="fb-btn fb-btn-ok fb-btn-block" onClick={() => openAction("approve")}>
                    <FiCheck aria-hidden="true" /> Approve
                  </button>
                )}
                {leave.can_forward && nextLevel && (
                  <button type="button" className="fb-btn fb-btn-block" onClick={() => openAction("forward")}>
                    <FiCornerUpRight aria-hidden="true" /> Forward to {nextLevel}
                  </button>
                )}
                {leave.can_reject && (
                  <button type="button" className="fb-btn fb-btn-danger-outline fb-btn-block" onClick={() => openAction("reject")}>
                    <FiX aria-hidden="true" /> Reject
                  </button>
                )}
              </div>
            </Card>
          )}
          <Card title="History">
            <Timeline items={history} limit={8} />
          </Card>
        </div>
      </div>

      {action && (
        <Modal
          title={ACTIONS[action].title}
          onClose={closeAction}
          footer={
            <>
              <button type="button" className="fb-btn" onClick={closeAction} disabled={saving}>
                Cancel
              </button>
              <button type="button" className={`fb-btn ${ACTIONS[action].tone}`} onClick={submit} disabled={saving}>
                {saving ? "Saving…" : action === "forward" ? `Forward to ${nextLevel}` : ACTIONS[action].button}
              </button>
            </>
          }
        >
          <p className="lv-confirm">
            {leave.technician?.name} · {leaveRange(leave)} · {leave.days} day{leave.days === 1 ? "" : "s"}
          </p>
          <label className="fb-field">
            {ACTIONS[action].noteLabel}
            <textarea
              className="fb-textarea"
              rows={3}
              maxLength={1000}
              value={note}
              autoFocus
              onChange={(e) => setNote(e.target.value)}
              placeholder={action === "reject" ? "Why the leave cannot be given" : `Anything the ${applicantLabel(leave).toLowerCase()} or the next approver should know`}
            />
          </label>
          {actionError && <ErrorBox error={actionError} />}
        </Modal>
      )}

      <Toast notice={notice} onClose={closeNotice} />
    </div>
  );
}
