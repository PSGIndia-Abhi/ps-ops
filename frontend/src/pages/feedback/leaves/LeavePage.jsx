import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { FiCheck, FiClock, FiCornerUpLeft, FiCornerUpRight, FiMapPin, FiMessageSquare, FiMic, FiPhone, FiUser, FiUserCheck, FiX } from "react-icons/fi";
import { apiFetch } from "../../../api";
import { BackButton, Card, Chip, ErrorBox, Loading, Modal, PageHead, Steps, Toast } from "../ui";
import { FEEDBACK_HOME } from "../access";
import { forwardNote, LEAVE_STATUS, LEVELS, LEVEL_LABEL, leaveRange, leaveRequest, leaveWhen, applicantLabel, isSupervisorLeave, LEAVE_PAGE_TAB, isRequestDeskRole } from "./leaveApi";
import { useFeedbackAccess } from "../feedbackContext";
import "./leaves.css";

// Feedback Desk > Leave requests > one request: details, the voice message, where it is in the
// chain, and Approve / Forward / Reject when it waits at the caller's level, or Take back
// what they forwarded while the next level has not acted.

const ACTIONS = {
  approve: { title: "Approve leave", button: "Approve", tone: "fb-btn-ok", noteLabel: "Note (optional)", required: false, done: "Leave approved" },
  forward: { title: "Forward leave", button: "Forward", tone: "fb-btn-primary", noteLabel: "Note (optional)", required: false, done: "Leave forwarded" },
  reject: { title: "Reject leave", button: "Reject", tone: "fb-btn-danger", noteLabel: "Reason for rejecting", required: true, done: "Leave rejected" },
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

const initials = (name) =>
  String(name || "?")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

/** One detail of the request: a coloured icon, what it is, and the value. */
function Fact({ icon, tone, label, children }) {
  return (
    <div className="lv-fact">
      <span className={`lv-fact-icon fb-tl-${tone}`} aria-hidden="true">
        {icon}
      </span>
      <div>
        <dt>{label}</dt>
        <dd>{children}</dd>
      </div>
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

// `leaveId`, `backTo`, `onChanged`: when the Leave page (pages/leave) shows the request inside itself.
export default function LeavePage({ leaveId, backTo, onChanged }) {
  const { role: scopeRole } = useFeedbackAccess();
  // Service Coordinator / Operations Manager: back to the Leave page; admin: the Leave requests page.
  const leavesBack = backTo || (isRequestDeskRole(localStorage.getItem("role"), scopeRole) ? LEAVE_PAGE_TAB : `${FEEDBACK_HOME}/leaves`);
  const params = useParams();
  const id = leaveId || params.id;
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
      onChanged?.();
      load();
    } catch (err) {
      setActionError(err.message);
      // Someone else acted first: show the request as it is now.
      if (err.status === 409 || err.status === 403) load();
    } finally {
      setSaving(false);
    }
  }

  async function takeBack() {
    setSaving(true);
    try {
      await leaveRequest(`/${encodeURIComponent(id)}/take-back`, { method: "POST", body: "{}" });
      setNotice({ text: "Taken back. It waits for your answer." });
      onChanged?.();
    } catch (err) {
      setNotice({ text: err.message, tone: "warn" });
    }
    // Also after a refusal: the next level may just have answered it.
    load();
    setSaving(false);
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
  const sentNote = canAct ? forwardNote(leave) : null; // only for who answers it now
  const nextLevel = LEVEL_LABEL[LEVELS[LEVELS.indexOf(leave.current_level) + 1]];
  return (
    <div className="lv-page">
      <header className="lv-hero">
        <BackButton fallback={leavesBack} />
        <div className="lv-hero-who">
          <span className="lv-avatar" aria-hidden="true">
            {initials(leave.technician?.name)}
          </span>
          <div className="lv-hero-text">
            <h1>{leave.technician?.name}</h1>
            <div className="lv-hero-sub">
              <span className="lv-hero-role">{applicantLabel(leave)}</span>
              {leave.branch?.name && (
                <span>
                  <FiMapPin aria-hidden="true" /> {leave.branch.name}
                </span>
              )}
              {leave.technician?.phone && (
                <span>
                  <FiPhone aria-hidden="true" /> {leave.technician.phone}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="lv-hero-when">
          <div>
            <small>Leave dates</small>
            <strong>{leaveRange(leave)}</strong>
          </div>
          <div className="lv-hero-days">
            <strong>{leave.days}</strong>
            <small>day{leave.days === 1 ? "" : "s"}</small>
          </div>
        </div>
        <Chip tone={st.tone}>{st.label}</Chip>
      </header>

      <div className={`fb-grid-side lv-grid ${canAct || leave.can_take_back ? "" : "is-single"}`}>
        <div className="lv-main">
          <Card title="Approval" className="lv-card lv-approval">
            <Steps steps={chainSteps(leave)} label="Approval chain" />
            {leave.status === "PENDING" && !canAct && (
              <p className="fb-muted fb-small lv-wait">
                This request is with the {leave.current_level_label}. {leave.can_take_back ? "They have not answered yet, so you can take it back." : "You can act when it reaches you."}
              </p>
            )}
            {leave.decision_note && leave.status !== "PENDING" && (
              <p className="lv-decision">
                <strong>{leave.status === "REJECTED" ? "Reason:" : "Note:"}</strong> {leave.decision_note}
              </p>
            )}
          </Card>

          <Card title="Request" className="lv-card">
            <dl className="lv-facts">
              <Fact icon={<FiClock />} tone="violet" label="Applied">
                {leaveWhen(leave.created_at)}
              </Fact>
              <Fact icon={<FiMapPin />} tone="ok" label="Branch">
                {leave.branch?.name || "—"}
              </Fact>
              {!isSupervisorLeave(leave) && (
                <Fact icon={<FiUser />} tone="warn" label="Supervisor">
                  {leave.supervisor?.name || "—"}
                </Fact>
              )}
              {leave.decided_by && (
                <Fact icon={<FiUserCheck />} tone={leave.status === "REJECTED" ? "danger" : "ok"} label={`${LEAVE_STATUS[leave.status]?.label || "Decided"} by`}>
                  {leave.decided_by.name} · {leaveWhen(leave.decided_at)}
                </Fact>
              )}
            </dl>
            {sentNote && (
              <div className="lv-reason-box lv-note-box">
                <h3>
                  <FiCornerUpRight aria-hidden="true" /> Note from {sentNote.by}
                </h3>
                <p className="lv-reason-full">{sentNote.note}</p>
              </div>
            )}
            <div className="lv-reason-box">
              <h3>
                <FiMessageSquare aria-hidden="true" /> Reason
              </h3>
              <p className="lv-reason-full">{leave.reason || <span className="fb-muted">No written reason</span>}</p>
            </div>
            {leave.voice && (
              <div className="lv-reason-box lv-voice-box">
                <h3>
                  <FiMic aria-hidden="true" /> Voice message
                </h3>
                <VoicePlayer voice={leave.voice} />
              </div>
            )}
          </Card>
        </div>

        {(canAct || leave.can_take_back) && (
          <div className="lv-side">
            {leave.can_take_back && (
              <Card title="Your decision" className="lv-card lv-decide">
                <div className="lv-actions">
                  <p className="fb-muted fb-small lv-take">Take it back to approve, reject or forward it yourself.</p>
                  <button type="button" className="fb-btn fb-btn-primary fb-btn-block" onClick={takeBack} disabled={saving}>
                    <FiCornerUpLeft aria-hidden="true" /> {saving ? "Taking back…" : "Take back"}
                  </button>
                </div>
              </Card>
            )}
            {canAct && (
              <Card title="Your decision" className="lv-card lv-decide">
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
          </div>
        )}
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
