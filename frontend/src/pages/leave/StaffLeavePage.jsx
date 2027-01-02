import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useSearchParams } from "react-router-dom";
import { FiArchive, FiCheck, FiCheckCircle, FiChevronRight, FiCornerUpLeft, FiCornerUpRight, FiInbox, FiLayers, FiPlus, FiSearch, FiX, FiXCircle } from "react-icons/fi";
import { STATUS, MAX_DAYS, countDays, daysLabel, leaveRange, post, staffLeaveRequest, todayPlus, when, withWhom } from "./staffLeaveApi";
import { forwardNote, isRequestDeskRole, leaveRequest } from "../feedback/leaves/leaveApi";
import { leaveChanged } from "./useLeaveWaiting";
import { Empty, Tiles } from "../feedback/ui";
import "../feedback/feedback.css"; // the boxes and tables (every class starts with fb- / lv-)
import "../feedback/leaves/leaves.css";
import "./staffLeave.css";

const AppLeaveList = lazy(() => import("../feedback/leaves/LeaveList"));
const AppLeaveRequest = lazy(() => import("../feedback/leaves/LeavePage"));

// <panel>/leave - every staff panel except Technician and Supervisor (they apply in the app).
//   My leave        apply (goes to my reporting manager in the user hierarchy), my requests, cancel
//   Team requests   requests waiting for me, or that passed through me: approve, reject, forward up,
//                   take back what I forwarded while nobody has acted on it. Only for those with people under them.
//   Technicians & supervisors   Service Coordinator / Operations Manager only: leave applied for in the app
//                   (pages/feedback/leaves), shown here: ?tab=app, one request &request=<id>
// Admin has no reporting manager and no leave of their own: only sees everyone's requests, no actions.

function Chip({ tone, children }) {
  return <span className={`sl-chip sl-tone-${tone}`}>{children}</span>;
}

/** `fixed`: always the same size; what does not fit scrolls inside. */
function Modal({ title, onClose, children, footer, fixed = false }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  // On document.body: over the whole screen, and clear of the panel's own styles (TaskPro's shell).
  return createPortal(
    <div className="sl-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`sl-modal ${fixed ? "sl-modal-fixed" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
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
    if (from < todayPlus(0)) return setError("Leave cannot start on a past date.");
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
              min={todayPlus(0)}
              onChange={(e) => {
                setFrom(e.target.value);
                if (to && to < e.target.value) setTo(e.target.value);
              }}
            />
          </label>
          <label className="sl-field">
            <span>To</span>
            <input type="date" className="sl-input" value={to} min={from || todayPlus(0)} onChange={(e) => setTo(e.target.value)} />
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

/** Cancel my own pending request? */
function CancelModal({ leave, onClose, onDone }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    setSaving(true);
    setError("");
    try {
      await staffLeaveRequest(`/${encodeURIComponent(leave.id)}/cancel`, post({}));
      onDone();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Cancel leave request?"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="sl-btn" onClick={onClose} disabled={saving}>
            No, keep it
          </button>
          <button type="button" className="sl-btn sl-btn-danger" onClick={confirm} disabled={saving}>
            {saving ? "Cancelling…" : "Yes, cancel leave"}
          </button>
        </>
      }
    >
      <div className="sl-stack">
        {error && <div className="sl-error">{error}</div>}
        <div>
          Your leave for <strong>{leaveRange(leave)}</strong> ({daysLabel(leave.days)}) will be cancelled, and {leave.approver.name} will be told.
        </div>
      </div>
    </Modal>
  );
}

/** One request: details, and (when it waits for me) approve / reject / forward, or take back my forward. */
function DetailModal({ id, viewOnly, onClose, onChanged, onTakenBack }) {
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

  // Taken back: the popup stays open, now with Approve / Reject / Forward.
  async function takeBack() {
    setSaving(true);
    setError("");
    try {
      await staffLeaveRequest(`/${encodeURIComponent(id)}/take-back`, post({}));
      onTakenBack();
    } catch (err) {
      setError(err.message);
    }
    // Also after a refusal: the next manager may just have answered it.
    await staffLeaveRequest(`/${encodeURIComponent(id)}`)
      .then((d) => setLeave(d.leave))
      .catch(() => {});
    setSaving(false);
  }

  const st = leave ? STATUS[leave.status] : null;
  const canAct = !viewOnly && leave && (leave.can_approve || leave.can_reject || leave.can_forward);
  const sentNote = canAct ? forwardNote(leave) : null; // only for who answers it now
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
  ) : !viewOnly && leave.can_take_back ? (
    <button type="button" className="sl-btn sl-btn-primary" onClick={takeBack} disabled={saving}>
      <FiCornerUpLeft /> {saving ? "Taking back…" : "Take back"}
    </button>
  ) : null;

  return (
    <Modal title={leave ? `Leave: ${leave.applicant.name}` : "Leave request"} onClose={onClose} footer={footer} fixed>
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
            {sentNote && (
              <>
                <dt>Note from {sentNote.by}</dt>
                <dd className="sl-pre">{sentNote.note}</dd>
              </>
            )}
            {leave.decision_note && (
              <>
                <dt>{leave.status === "REJECTED" ? "Why rejected" : "Note"}</dt>
                <dd className="sl-pre">{leave.decision_note}</dd>
              </>
            )}
          </dl>
          {!viewOnly && leave.can_take_back && (
            <div className="sl-goes">{leave.approver.name} has not answered yet. Take it back to approve, reject or forward it yourself.</div>
          )}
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

const TILES = [
  ["WAITING", "Waiting for me", "danger", FiInbox],
  ["PENDING", "Pending", "warn", FiLayers],
  ["APPROVED", "Approved", "ok", FiCheckCircle],
  ["REJECTED", "Rejected", "violet", FiXCircle],
  ["CANCELLED", "Cancelled", "muted", FiArchive],
  ["ALL", "All", "dark", FiLayers],
];

/**
 * My leave / Team requests: boxes, search, dates and table, the same as the technicians' list
 * (pages/feedback/leaves/LeaveList.jsx). `inbox` (waiting for me) is only given for the team.
 * The reason is not in the table, only in the request's popup (DetailModal).
 */
function LeaveBoard({ rows, inbox, mine = false, emptyText, onOpen, onCancel }) {
  const [view, setView] = useState(inbox ? "WAITING" : "ALL");
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const inPeriod = (l) => (!from || l.to_date >= from) && (!to || l.from_date <= to);
  const all = rows.filter(inPeriod);
  const pick = (key) => (key === "WAITING" ? (inbox || []).filter(inPeriod) : key === "ALL" ? all : all.filter((l) => l.status === key));
  const q = search.trim().toLowerCase();
  const fields = (l) => (mine ? [l.reason, l.approver.name] : [l.applicant.name, l.applicant.role, l.reason]);
  const shown = pick(view).filter((l) => !q || fields(l).some((v) => String(v || "").toLowerCase().includes(q)));
  const narrowed = q || from || to;

  return (
    <div className="fb-embed lv-page">
      <Tiles
        items={TILES.filter(([key]) => key !== "WAITING" || inbox).map(([key, label, tone, icon]) => ({
          label,
          tone,
          icon,
          value: pick(key).length,
          active: view === key,
          onClick: () => setView(key),
        }))}
      />
      <section className="fb-card lv-list">
        <div className="lv-filters">
          <label className="lv-search">
            <FiSearch aria-hidden="true" />
            <input className="fb-input" type="search" placeholder={mine ? "Search reason or manager" : "Search name, role or reason"} value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <label className="lv-date">
            <span>Leave from</span>
            <input className="fb-input" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="lv-date">
            <span>to</span>
            <input className="fb-input" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </label>
          {(from || to) && (
            <button type="button" className="fb-btn fb-btn-sm fb-btn-link" onClick={() => { setFrom(""); setTo(""); }}>
              Clear dates
            </button>
          )}
        </div>
        {!shown.length ? (
          <Empty
            title={view === "WAITING" ? "Nothing waiting for you" : mine && view === "ALL" && !narrowed ? "No leave yet" : "No leave requests here"}
            text={narrowed ? "Try another filter." : emptyText}
          />
        ) : (
          <div className="fb-table-wrap">
            <table className="fb-table lv-table">
              <thead>
                <tr>
                  {!mine && <th>Applied by</th>}
                  <th>Leave dates</th>
                  <th className="fb-right">Days</th>
                  <th>Status</th>
                  <th>Applied</th>
                  <th aria-hidden="true" />
                </tr>
              </thead>
              <tbody>
                {shown.map((l) => {
                  const st = STATUS[l.status];
                  return (
                    <tr key={l.id} className="is-link" tabIndex={0} onClick={() => onOpen(l.id)} onKeyDown={(e) => e.target === e.currentTarget && e.key === "Enter" && onOpen(l.id)}>
                      {!mine && (
                        <td>
                          <strong>{l.applicant.name}</strong>
                          {l.applicant.role && <small className="lv-meta">{l.applicant.role}</small>}
                        </td>
                      )}
                      <td className="lv-nowrap">{leaveRange(l)}</td>
                      <td className="fb-right fb-num">{l.days}</td>
                      <td>
                        <Chip tone={st.tone}>{st.label}</Chip>
                        <small className="lv-meta">{withWhom(l)}</small>
                      </td>
                      <td className="lv-nowrap">{when(l.created_at)}</td>
                      <td className="lv-go">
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
                          <FiChevronRight aria-hidden="true" />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default function StaffLeavePage() {
  const isAdmin = localStorage.getItem("role")?.trim() === "admin";
  const appLeaveDesk = isRequestDeskRole(localStorage.getItem("role"));
  const { pathname } = useLocation();
  const [appLeaveWaiting, setAppLeaveWaiting] = useState(0);
  const [params, setParams] = useSearchParams();
  const [me, setMe] = useState(null);
  const [mine, setMine] = useState(null);
  const [inbox, setInbox] = useState(null);
  const [team, setTeam] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [applying, setApplying] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => {
    setReloadKey((k) => k + 1);
    leaveChanged();
  }, []);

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

  // Technician / supervisor leave (applied in the app) waiting at this user's level.
  useEffect(() => {
    if (!appLeaveDesk) return undefined;
    let live = true;
    leaveRequest("/count")
      .then((d) => live && setAppLeaveWaiting(Number(d?.pending) || 0))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [appLeaveDesk, reloadKey]);

  // Team requests: only when people report to me, or a request came to me.
  const hasTeam = !!me?.has_team || !!inbox?.length || !!team?.length;
  const picked = params.get("tab");
  const tab = isAdmin ? "team" : picked === "app" && appLeaveDesk ? "app" : !hasTeam ? "mine" : picked === "team" || picked === "mine" ? picked : inbox?.length ? "team" : "mine";
  const pickTab = (t) => setParams(t === "mine" ? { tab: "mine" } : { tab: "team" }, { replace: true });

  const loading = !error && (!me || !mine || !inbox || !team);
  const waiting = inbox?.length || 0;

  // One technician's / supervisor's request: only that, without the page's title, tabs and Apply.
  const request = tab === "app" ? params.get("request") : null;
  if (request) {
    return (
      <div className="sl-page">
        <div className="fb-embed">
          <Suspense fallback={<div className="sl-card sl-empty">Loading leave…</div>}>
            <AppLeaveRequest key={request} leaveId={request} backTo={`${pathname}?tab=app`} onChanged={reload} />
          </Suspense>
        </div>
      </div>
    );
  }

  return (
    <div className="sl-page">
      <div className="sl-head">
        <div>
          <h1>Leave</h1>
          <p className="sl-muted">
            {isAdmin ? "Everyone's leave requests and where each one stands." : "Your leave goes to your reporting manager, who approves it or sends it up to their manager."}
          </p>
        </div>
        {!isAdmin && me?.can_apply && (
          <button type="button" className="sl-btn sl-btn-primary" onClick={() => setApplying(true)}>
            <FiPlus /> Apply for leave
          </button>
        )}
      </div>

      {notice && <div className="sl-notice">{notice}</div>}
      {error && <div className="sl-error">{error}</div>}
      {!isAdmin && me && !me.can_apply && <div className="sl-warn">{me.reason}</div>}

      {!isAdmin && (hasTeam || appLeaveDesk) && (
        <div className="sl-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "mine"} className={`sl-tab ${tab === "mine" ? "is-on" : ""}`} onClick={() => pickTab("mine")}>
            My leave
          </button>
          {hasTeam && (
            <button type="button" role="tab" aria-selected={tab === "team"} className={`sl-tab ${tab === "team" ? "is-on" : ""}`} onClick={() => pickTab("team")}>
              Team requests <span className={`sl-count ${waiting ? "is-new" : ""}`}>{waiting}</span>
            </button>
          )}
          {appLeaveDesk && (
            <button type="button" role="tab" aria-selected={tab === "app"} className={`sl-tab ${tab === "app" ? "is-on" : ""}`} onClick={() => setParams({ tab: "app" }, { replace: true })} title="Leave that technicians and supervisors applied for in the app">
              Technicians &amp; supervisors <span className={`sl-count ${appLeaveWaiting ? "is-new" : ""}`}>{appLeaveWaiting}</span>
            </button>
          )}
        </div>
      )}

      {tab === "app" ? (
        <div className="fb-embed">
          <Suspense fallback={<div className="sl-card sl-empty">Loading leave…</div>}>
            <AppLeaveList embedded onOpen={(id) => setParams({ tab: "app", request: id })} />
          </Suspense>
        </div>
      ) : loading ? (
        <div className="sl-card sl-empty">Loading leave…</div>
      ) : tab === "mine" ? (
        <LeaveBoard
          key="mine"
          mine
          rows={mine || []}
          emptyText={me?.can_apply ? "Leave you apply for appears here." : "Once your reporting manager is set, you can apply here."}
          onOpen={setOpenId}
          onCancel={setCancelling}
        />
      ) : (
        <LeaveBoard
          key="team"
          rows={team || []}
          inbox={isAdmin ? undefined : inbox || []}
          emptyText={isAdmin ? "Leave that staff apply for appears here." : "Leave from people who report to you appears here."}
          onOpen={setOpenId}
        />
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
      {cancelling && (
        <CancelModal
          leave={cancelling}
          onClose={() => setCancelling(null)}
          onDone={() => {
            setCancelling(null);
            setNotice("Leave request cancelled.");
            reload();
          }}
        />
      )}
      {openId && (
        <DetailModal
          id={openId}
          viewOnly={isAdmin}
          onClose={() => setOpenId(null)}
          onTakenBack={reload}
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
