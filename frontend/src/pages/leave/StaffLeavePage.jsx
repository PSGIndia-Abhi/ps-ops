import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { FiCalendar, FiCheck, FiChevronRight, FiCornerUpRight, FiPlus, FiSearch, FiX } from "react-icons/fi";
import { STATUS, MAX_BACKDATE_DAYS, MAX_DAYS, countDays, daysLabel, leaveRange, post, staffLeaveRequest, todayPlus, when, withWhom } from "./staffLeaveApi";
import "./staffLeave.css";

// <panel>/leave - every staff panel except Technician and Supervisor (they apply in the app).
//   My leave        apply (goes to my reporting manager in the user hierarchy), my requests, cancel
//   Team requests   requests waiting for me, or that passed through me: approve, reject, forward up

function Chip({ tone, children }) {
  return <span className={`sl-chip sl-tone-${tone}`}>{children}</span>;
}

function Modal({ title, onClose, children, footer }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  // On document.body: over the whole screen, and clear of the panel's own styles (TaskPro's shell).
  return createPortal(
    <div className="sl-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sl-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sl-modal-h">
          <h2>{title}</h2>
          <button type="button" className="sl-icon-btn" onClick={onClose} aria-label="Close">
            <FiX />
          </button>
        </div>
        <div className="sl-modal-b">{children}</div>
        {footer && <div className="sl-modal-f">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Apply for my leave (also opened from Feedback Desk > Requests). `me` = GET /api/staff-leaves/me. */
export function ApplyModal({ me, onClose, onSent }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const days = countDays(from, to || from);

  async function send() {
    const last = to || from;
    if (!from) return setError("Choose the first day of leave.");
    if (last < from) return setError("The last day cannot be before the first day.");
    if (days > MAX_DAYS) return setError(`At most ${MAX_DAYS} days in one request.`);
    if (reason.trim().length < 3) return setError("Write the reason.");
    setSaving(true);
    setError("");
    try {
      await staffLeaveRequest("", post({ from_date: from, to_date: last, reason: reason.trim() }));
      onSent();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Apply for leave"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="sl-btn" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="sl-btn sl-btn-primary" onClick={send} disabled={saving}>
            {saving ? "Sending…" : "Send request"}
          </button>
        </>
      }
    >
      <div className="sl-stack">
        {error && <div className="sl-error">{error}</div>}
        <div className="sl-goes">
          Goes to <strong>{me.manager.name}</strong> (your reporting manager). They approve it, or send it up to their manager.
        </div>
        <div className="sl-row2">
          <label className="sl-field">
            <span>From *</span>
            <input
              type="date"
              className="sl-input"
              value={from}
              min={todayPlus(-MAX_BACKDATE_DAYS)}
              onChange={(e) => {
                setFrom(e.target.value);
                if (to && to < e.target.value) setTo(e.target.value);
              }}
            />
          </label>
          <label className="sl-field">
            <span>To</span>
            <input type="date" className="sl-input" value={to} min={from || todayPlus(-MAX_BACKDATE_DAYS)} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        {days > 0 && <div className="sl-days">{daysLabel(days)} leave</div>}
        <label className="sl-field">
          <span>Reason *</span>
          <textarea className="sl-input sl-textarea" rows={4} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} placeholder="Why do you need leave?" />
        </label>
      </div>
    </Modal>
  );
}

const ACTION_TEXT = { APPLIED: "Applied", FORWARDED: "Forwarded", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Cancelled" };

/** One request: details, steps, and (when it waits for me) approve / reject / forward. */
function DetailModal({ id, onClose, onChanged }) {
  const [leave, setLeave] = useState(null);
  const [error, setError] = useState("");
  const [action, setAction] = useState(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    staffLeaveRequest(`/${encodeURIComponent(id)}`)
      .then((d) => live && setLeave(d.leave))
      .catch((err) => live && setError(err.message));
    return () => {
      live = false;
    };
  }, [id]);

  async function submit() {
    if (action === "reject" && note.trim().length < 3) return setError("Write why the leave cannot be given.");
    setSaving(true);
    setError("");
    try {
      await staffLeaveRequest(`/${encodeURIComponent(id)}/${action}`, post(note.trim() ? { note: note.trim() } : {}));
      onChanged();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  const st = leave ? STATUS[leave.status] : null;
  const canAct = leave && (leave.can_approve || leave.can_reject || leave.can_forward);
  const footer = !leave ? null : action ? (
    <>
      <button type="button" className="sl-btn" onClick={() => setAction(null)} disabled={saving}>
        Back
      </button>
      <button type="button" className={`sl-btn ${action === "reject" ? "sl-btn-danger" : "sl-btn-primary"}`} onClick={submit} disabled={saving}>
        {saving ? "Saving…" : action === "approve" ? "Approve" : action === "reject" ? "Reject" : `Forward to ${leave.forward_to?.name}`}
      </button>
    </>
  ) : canAct ? (
    <>
      {leave.can_forward && (
        <button type="button" className="sl-btn" onClick={() => setAction("forward")}>
          <FiCornerUpRight /> Forward to {leave.forward_to.name}
        </button>
      )}
      {leave.can_reject && (
        <button type="button" className="sl-btn sl-btn-danger" onClick={() => setAction("reject")}>
          <FiX /> Reject
        </button>
      )}
      {leave.can_approve && (
        <button type="button" className="sl-btn sl-btn-primary" onClick={() => setAction("approve")}>
          <FiCheck /> Approve
        </button>
      )}
    </>
  ) : null;

  return (
    <Modal title={leave ? `Leave: ${leave.applicant.name}` : "Leave request"} onClose={onClose} footer={footer}>
      {error && <div className="sl-error">{error}</div>}
      {!leave ? (
        !error && <div className="sl-muted">Loading…</div>
      ) : (
        <div className="sl-stack">
          <div className="sl-chips">
            <Chip tone={st.tone}>{st.label}</Chip>
            <span className="sl-muted">{withWhom(leave)}</span>
          </div>
          <dl className="sl-kv">
            <dt>Applied by</dt>
            <dd>
              {leave.applicant.name}
              {leave.applicant.role && <span className="sl-muted"> · {leave.applicant.role}</span>}
            </dd>
            <dt>Leave dates</dt>
            <dd>
              {leaveRange(leave)} · {daysLabel(leave.days)}
            </dd>
            <dt>Reason</dt>
            <dd className="sl-pre">{leave.reason}</dd>
            {leave.decision_note && (
              <>
                <dt>{leave.status === "REJECTED" ? "Why rejected" : "Note"}</dt>
                <dd className="sl-pre">{leave.decision_note}</dd>
              </>
            )}
          </dl>
          <ol className="sl-steps">
            {leave.history.map((h, i) => (
              <li key={`${h.at}-${i}`} className={`sl-step sl-step-${h.action.toLowerCase()}`}>
                <strong>
                  {ACTION_TEXT[h.action]}
                  {h.to ? ` → ${h.to}` : ""}
                </strong>
                <span className="sl-muted">
                  {h.by} · {when(h.at)}
                </span>
                {h.note && <span className="sl-note">“{h.note}”</span>}
              </li>
            ))}
            {leave.status === "PENDING" && (
              <li className="sl-step sl-step-waiting">
                <strong>Waiting for {leave.approver.name}</strong>
              </li>
            )}
          </ol>
          {action && (
            <label className="sl-field">
              <span>{action === "reject" ? "Why can the leave not be given? *" : "Note (optional)"}</span>
              <textarea
                className="sl-input sl-textarea"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={1000}
                autoFocus
                placeholder={action === "forward" ? `Anything ${leave.forward_to?.name} should know` : "Anything the applicant should know"}
              />
            </label>
          )}
        </div>
      )}
    </Modal>
  );
}

function LeaveTable({ rows, showApplicant, onOpen, onCancel }) {
  return (
    <div className="sl-table-wrap">
      <table className="sl-table">
        <thead>
          <tr>
            {showApplicant && <th>Applied by</th>}
            <th>Leave dates</th>
            <th className="sl-right">Days</th>
            <th>Reason</th>
            <th>Status</th>
            <th>Applied</th>
            <th aria-hidden="true" />
          </tr>
        </thead>
        <tbody>
          {rows.map((l) => {
            const st = STATUS[l.status];
            return (
              <tr key={l.id} className="is-link" tabIndex={0} onClick={() => onOpen(l.id)} onKeyDown={(e) => e.key === "Enter" && onOpen(l.id)}>
                {showApplicant && (
                  <td>
                    <strong>{l.applicant.name}</strong>
                    {l.applicant.role && <small className="sl-sub">{l.applicant.role}</small>}
                  </td>
                )}
                <td className="sl-nowrap">{leaveRange(l)}</td>
                <td className="sl-right">{l.days}</td>
                <td className="sl-reason" title={l.reason}>
                  {l.reason}
                </td>
                <td>
                  <Chip tone={st.tone}>{st.label}</Chip>
                  <small className="sl-sub">{withWhom(l)}</small>
                </td>
                <td className="sl-nowrap sl-muted">{when(l.created_at)}</td>
                <td className="sl-end">
                  {onCancel && l.status === "PENDING" ? (
                    <button
                      type="button"
                      className="sl-link-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCancel(l);
                      }}
                    >
                      Cancel
                    </button>
                  ) : (
                    <FiChevronRight className="sl-muted" aria-hidden="true" />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function StaffLeavePage() {
  const [params, setParams] = useSearchParams();
  const [me, setMe] = useState(null);
  const [mine, setMine] = useState(null);
  const [inbox, setInbox] = useState(null);
  const [team, setTeam] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [applying, setApplying] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [view, setView] = useState("WAITING");
  const [search, setSearch] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let live = true;
    Promise.all([staffLeaveRequest("/me"), staffLeaveRequest("/mine"), staffLeaveRequest("/inbox"), staffLeaveRequest("/team?status=ALL")])
      .then(([m, a, b, c]) => {
        if (!live) return;
        setMe(m);
        setMine(a.leaves || []);
        setInbox(b.leaves || []);
        setTeam(c.leaves || []);
        setError("");
      })
      .catch((err) => live && setError(err.message));
    return () => {
      live = false;
    };
  }, [reloadKey]);

  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const hasTeam = (inbox?.length || 0) > 0 || (team?.length || 0) > 0;
  const tab = params.get("tab") === "team" && hasTeam ? "team" : params.get("tab") === "mine" || !hasTeam ? "mine" : inbox?.length ? "team" : "mine";
  const pickTab = (t) => setParams(t === "mine" ? { tab: "mine" } : { tab: "team" }, { replace: true });

  const counts = useMemo(() => {
    const c = { WAITING: inbox?.length || 0, PENDING: 0, APPROVED: 0, REJECTED: 0, CANCELLED: 0, ALL: team?.length || 0 };
    (team || []).forEach((l) => (c[l.status] = (c[l.status] || 0) + 1));
    return c;
  }, [inbox, team]);

  const teamRows = useMemo(() => {
    const base = view === "WAITING" ? inbox || [] : view === "ALL" ? team || [] : (team || []).filter((l) => l.status === view);
    const q = search.trim().toLowerCase();
    return q ? base.filter((l) => [l.applicant.name, l.applicant.role, l.reason].some((v) => String(v || "").toLowerCase().includes(q))) : base;
  }, [view, inbox, team, search]);

  async function cancel(l) {
    if (!window.confirm(`Cancel your leave for ${leaveRange(l)}?`)) return;
    try {
      await staffLeaveRequest(`/${encodeURIComponent(l.id)}/cancel`, post({}));
      setNotice("Leave request cancelled.");
      reload();
    } catch (err) {
      setError(err.message);
    }
  }

  const loading = !error && (!me || !mine || !inbox || !team);
  const TILES = [
    ["WAITING", "Waiting for me", "red"],
    ["PENDING", "Pending", "amber"],
    ["APPROVED", "Approved", "green"],
    ["REJECTED", "Rejected", "violet"],
    ["CANCELLED", "Cancelled", "blue"],
    ["ALL", "All", "indigo"],
  ];

  return (
    <div className="sl-page">
      <div className="sl-head">
        <div>
          <h1>Leave</h1>
          <p className="sl-muted">Your leave goes to your reporting manager, who approves it or sends it up to their manager.</p>
        </div>
        {me?.can_apply && (
          <button type="button" className="sl-btn sl-btn-primary" onClick={() => setApplying(true)}>
            <FiPlus /> Apply for leave
          </button>
        )}
      </div>

      {notice && <div className="sl-notice">{notice}</div>}
      {error && <div className="sl-error">{error}</div>}
      {me && !me.can_apply && <div className="sl-warn">{me.reason}</div>}

      {hasTeam && (
        <div className="sl-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "mine"} className={`sl-tab ${tab === "mine" ? "is-on" : ""}`} onClick={() => pickTab("mine")}>
            My leave
          </button>
          <button type="button" role="tab" aria-selected={tab === "team"} className={`sl-tab ${tab === "team" ? "is-on" : ""}`} onClick={() => pickTab("team")}>
            Team requests <span className={`sl-count ${counts.WAITING ? "is-new" : ""}`}>{counts.WAITING}</span>
          </button>
        </div>
      )}

      {loading ? (
        <div className="sl-card sl-empty">Loading leave…</div>
      ) : tab === "mine" ? (
        <div className="sl-card">
          {!mine?.length ? (
            <div className="sl-empty">
              <FiCalendar />
              <strong>No leave yet</strong>
              <span>{me?.can_apply ? "Leave you apply for appears here." : "Once your reporting manager is set, you can apply here."}</span>
            </div>
          ) : (
            <LeaveTable rows={mine} onOpen={setOpenId} onCancel={cancel} />
          )}
        </div>
      ) : (
        <>
          <div className="sl-tiles">
            {TILES.map(([key, label, color]) => (
              <button key={key} type="button" className={`sl-tile sl-tile-${color} ${view === key ? "is-on" : ""}`} onClick={() => setView(key)}>
                <span className="sl-tile-n">{counts[key] || 0}</span>
                <span className="sl-tile-l">{label}</span>
              </button>
            ))}
          </div>
          <div className="sl-card">
            <div className="sl-toolbar">
              <label className="sl-search">
                <FiSearch aria-hidden="true" />
                <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, role or reason" />
              </label>
            </div>
            {!teamRows.length ? (
              <div className="sl-empty">
                <FiCalendar />
                <strong>{view === "WAITING" ? "Nothing waiting for you" : "No requests here"}</strong>
                <span>Leave from people who report to you appears here.</span>
              </div>
            ) : (
              <LeaveTable rows={teamRows} showApplicant onOpen={setOpenId} />
            )}
          </div>
        </>
      )}

      {applying && me?.manager && (
        <ApplyModal
          me={me}
          onClose={() => setApplying(false)}
          onSent={() => {
            setApplying(false);
            setNotice(`Leave request sent to ${me.manager.name}.`);
            pickTab("mine");
            reload();
          }}
        />
      )}
      {openId && (
        <DetailModal
          id={openId}
          onClose={() => setOpenId(null)}
          onChanged={() => {
            setOpenId(null);
            setNotice("Leave request updated.");
            reload();
          }}
        />
      )}
    </div>
  );
}
