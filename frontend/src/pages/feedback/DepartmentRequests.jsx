import { useCallback, useEffect, useRef, useState } from "react";
import { FiAlertTriangle, FiChevronRight, FiPaperclip, FiX } from "react-icons/fi";
import { formatDateTime } from "./feedbackApi";
import { DEPT_STATUS, FILE_ACCEPT, MAX_FILE_BYTES, PRIORITIES, deptRequest, fileSize, openAttachment, postJson } from "./deptRequestApi";
import { Card, Chip, ErrorBox, Modal, Segmented } from "./ui";

// Feedback Desk > Requests: requests to a department ("Send request" at the top right of the page).
// A card inside the Requests page (no tab of its own): "Received" = sent to my departments, to answer;
// "Sent" = mine, with the department's status and reply.

function PriorityChip({ priority }) {
  if (priority !== "URGENT") return null;
  return (
    <Chip tone="danger">
      <FiAlertTriangle aria-hidden="true" /> Urgent
    </Chip>
  );
}

/** "Send request": department, subject, message, priority, optional file. */
export function SendRequestModal({ onClose, onSent }) {
  const [departments, setDepartments] = useState(null);
  const [form, setForm] = useState({ org_unit_id: "", subject: "", message: "", priority: "NORMAL" });
  const [file, setFile] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    let live = true;
    deptRequest("/departments")
      .then((list) => live && setDepartments(Array.isArray(list) ? list : []))
      .catch((err) => live && (setDepartments([]), setError(err.message)));
    return () => {
      live = false;
    };
  }, []);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  function pick(f) {
    if (!f) return;
    if (f.size > MAX_FILE_BYTES) {
      setError("The file must be 10 MB or less.");
      return;
    }
    setError("");
    setFile(f);
  }

  async function send() {
    if (!form.org_unit_id) return setError("Choose the department.");
    if (!form.subject.trim()) return setError("Write a subject.");
    if (!form.message.trim()) return setError("Write the request.");
    setSaving(true);
    setError("");
    try {
      const body = new FormData();
      Object.entries(form).forEach(([k, v]) => body.append(k, String(v).trim()));
      if (file) body.append("attachment", file);
      const { request } = await deptRequest("", { method: "POST", body });
      onSent(request);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Send request"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="fb-btn" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="fb-btn fb-btn-primary" onClick={send} disabled={saving || !departments}>
            {saving ? "Sending…" : "Send request"}
          </button>
        </>
      }
    >
      <div className="fb-stack dr-form">
        <ErrorBox error={error} />
        <label className="fb-field">
          <span>
            Department <b className="dr-req">*</b>
          </span>
          <select className="fb-input" value={form.org_unit_id} onChange={set("org_unit_id")} disabled={!departments}>
            <option value="">{departments ? "Choose the department" : "Loading departments…"}</option>
            {(departments || []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="fb-field">
          <span>
            Subject <b className="dr-req">*</b>
          </span>
          <input className="fb-input" value={form.subject} onChange={set("subject")} maxLength={160} placeholder="What is it about?" />
        </label>
        <label className="fb-field">
          <span>
            Request <b className="dr-req">*</b>
          </span>
          <textarea className="fb-input dr-textarea" rows={5} value={form.message} onChange={set("message")} maxLength={4000} placeholder="Explain what you need from the department" />
        </label>
        <div className="fb-field">
          <span>Priority</span>
          <div className="dr-pills" role="radiogroup" aria-label="Priority">
            {PRIORITIES.map((p) => (
              <button
                key={p.value}
                type="button"
                role="radio"
                aria-checked={form.priority === p.value}
                className={`dr-pill ${form.priority === p.value ? `is-on ${p.value === "URGENT" ? "is-urgent" : ""}` : ""}`}
                onClick={() => setForm((f) => ({ ...f, priority: p.value }))}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <div className="fb-field">
          <span>
            File or photo <small className="fb-muted">(optional, up to 10 MB)</small>
          </span>
          {file ? (
            <div className="dr-file">
              <FiPaperclip aria-hidden="true" />
              <span className="dr-file-name">{file.name}</span>
              <small className="fb-muted">{fileSize(file.size)}</small>
              <button type="button" className="fb-icon-btn" onClick={() => setFile(null)} aria-label="Remove the file">
                <FiX />
              </button>
            </div>
          ) : (
            <button type="button" className="fb-btn dr-attach" onClick={() => fileRef.current?.click()}>
              <FiPaperclip aria-hidden="true" /> Attach a file
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept={FILE_ACCEPT}
            hidden
            onChange={(e) => {
              pick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
      </div>
    </Modal>
  );
}

/** One request: details, file, reply; the department marks it done, the sender may cancel it. */
function RequestModal({ request, box, onClose, onChanged }) {
  const [reply, setReply] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const st = DEPT_STATUS[request.status] || { label: request.status, tone: "muted" };
  const open = request.status === "OPEN";

  async function act(path, body) {
    setSaving(true);
    setError("");
    try {
      const { request: updated } = await deptRequest(`/${encodeURIComponent(request.id)}/${path}`, postJson(body || {}));
      onChanged(updated);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  const footer =
    open && box === "received" ? (
      <>
        <button type="button" className="fb-btn" onClick={onClose} disabled={saving}>
          Close
        </button>
        <button type="button" className="fb-btn fb-btn-primary" onClick={() => act("done", { reply: reply.trim() })} disabled={saving}>
          {saving ? "Saving…" : "Mark done"}
        </button>
      </>
    ) : open && box === "sent" ? (
      <>
        <button type="button" className="fb-btn" onClick={onClose} disabled={saving}>
          Close
        </button>
        <button type="button" className="fb-btn fb-btn-danger" onClick={() => act("cancel")} disabled={saving}>
          {saving ? "Cancelling…" : "Cancel request"}
        </button>
      </>
    ) : null;

  return (
    <Modal title={request.subject} onClose={onClose} footer={footer}>
      <div className="fb-stack dr-detail">
        <ErrorBox error={error} />
        <div className="dr-chips">
          <Chip tone={st.tone}>{st.label}</Chip>
          <PriorityChip priority={request.priority} />
        </div>
        <dl className="fb-kv">
          <dt>From</dt>
          <dd>
            {request.from.name}
            {request.from.role && <span className="fb-muted"> · {request.from.role}</span>}
          </dd>
          <dt>To</dt>
          <dd>{request.department.name}</dd>
          <dt>Sent</dt>
          <dd>{formatDateTime(request.created_at)}</dd>
        </dl>
        <p className="dr-message">{request.message}</p>
        {request.attachment && (
          <button
            type="button"
            className="dr-file dr-file-link"
            onClick={() => openAttachment(request.attachment.path).catch((err) => setError(err.message))}
          >
            <FiPaperclip aria-hidden="true" />
            <span className="dr-file-name">{request.attachment.name}</span>
            <small className="fb-muted">{fileSize(request.attachment.size)}</small>
          </button>
        )}
        {request.status === "DONE" && (
          <div className="dr-reply">
            <strong>
              Done by {request.done_by?.name || "the department"} · {formatDateTime(request.done_at)}
            </strong>
            {request.reply ? <p>{request.reply}</p> : <p className="fb-muted">No reply written.</p>}
          </div>
        )}
        {open && box === "received" && (
          <label className="fb-field">
            <span>Reply</span>
            <textarea
              className="fb-input dr-textarea"
              rows={3}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              maxLength={4000}
              placeholder="What was done - the sender sees this"
            />
          </label>
        )}
      </div>
    </Modal>
  );
}

/**
 * The department requests card. Hidden while there is nothing to show, unless `alwaysShow`
 * (when the page has nothing else). `reloadKey` reloads it after a request is sent.
 */
export default function DepartmentRequests({ reloadKey = 0, alwaysShow = false, onCounts }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [box, setBox] = useState(null);
  const [openReq, setOpenReq] = useState(null);

  const load = useCallback(() => {
    deptRequest("")
      .then((d) => {
        setData(d);
        setError("");
      })
      .catch((err) => setError(err.message));
  }, []);
  useEffect(load, [load, reloadKey]);

  const received = data?.received || [];
  const sent = data?.sent || [];
  const receivedOpen = received.filter((r) => r.status === "OPEN").length;
  const sentOpen = sent.filter((r) => r.status === "OPEN").length;
  useEffect(() => {
    if (data) onCounts?.({ received_open: receivedOpen, sent_open: sentOpen });
  }, [data, receivedOpen, sentOpen, onCounts]);

  if (!data) return error ? <ErrorBox error={error} onRetry={load} /> : null;
  const seesReceived = received.length > 0 || (data.my_departments || []).length > 0;
  if (!received.length && !sent.length && !alwaysShow) return null;

  // Open on Received when something waits there, otherwise on Sent.
  const current = box || (seesReceived && (receivedOpen > 0 || !sent.length) ? "received" : "sent");
  const rows = current === "received" ? received : sent;
  const options = [
    ...(seesReceived ? [{ value: "received", label: `Received (${receivedOpen} open)` }] : []),
    { value: "sent", label: `Sent (${sentOpen} open)` },
  ];

  return (
    <Card
      title="Department requests"
      aside={options.length > 1 ? <Segmented options={options} value={current} onChange={setBox} label="Department requests" /> : null}
      bodyClass="dr-body"
    >
      {rows.length === 0 ? (
        <p className="fb-muted dr-empty">
          {current === "received" ? "No requests for your department." : "You have not sent any request. Use \u201cSend request\u201d at the top."}
        </p>
      ) : (
        <ul className="dr-list">
          {rows.map((r) => {
            const st = DEPT_STATUS[r.status] || { label: r.status, tone: "muted" };
            return (
              <li key={r.id}>
                <button type="button" className={`dr-row ${r.status === "OPEN" ? "is-open" : ""}`} onClick={() => setOpenReq(r)}>
                  <span className="dr-row-main">
                    <span className="dr-row-title">
                      <strong>{r.subject}</strong>
                      <PriorityChip priority={r.priority} />
                      {r.attachment && <FiPaperclip className="fb-muted" aria-label="Has a file" />}
                    </span>
                    <small className="fb-muted">
                      {current === "received" ? `From ${r.from.name} · to ${r.department.name}` : `To ${r.department.name}`} · {formatDateTime(r.created_at)}
                    </small>
                  </span>
                  <Chip tone={st.tone}>{st.label}</Chip>
                  <FiChevronRight className="fb-muted" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {openReq && (
        <RequestModal
          request={openReq}
          box={current}
          onClose={() => setOpenReq(null)}
          onChanged={() => {
            setOpenReq(null);
            load();
          }}
        />
      )}
    </Card>
  );
}
