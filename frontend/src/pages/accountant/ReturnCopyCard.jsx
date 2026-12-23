import { useEffect, useState } from "react";
import { FiCheckCircle, FiPlusCircle, FiTrash2, FiX } from "react-icons/fi";
import ReturnCopyDialog from "../../components/accountant/ReturnCopyDialog";
import { showDate } from "./data";
import { MAX_RETURN_COPY_NOTE, fetchInvoiceReturnCopy, photoObjectUrl, removeReturnCopy, showDateTime } from "./returnCopies";

// Invoice details > "Return copy": the customer's signed / stamped copy of this invoice - photos
// (click to enlarge), received-on date, who uploaded it and when, the note, and Remove (with a
// reason). With no copy: "Add return copy". Internal only; clients never see it.

export default function ReturnCopyCard({ invoice }) {
  const [copy, setCopy] = useState(undefined); // undefined = loading, null = none
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState("");
  const [enlarged, setEnlarged] = useState(null); // object URL of the photo shown large

  useEffect(() => {
    let cancelled = false;
    fetchInvoiceReturnCopy(invoice.id)
      .then((c) => { if (!cancelled) { setCopy(c); setError(""); } })
      .catch((err) => { if (!cancelled) { setCopy(null); setError(err.message || "Could not load the return copy"); } });
    return () => { cancelled = true; };
  }, [invoice.id, attempt]);

  const cancelled = invoice.status === "CANCELLED";
  const others = copy ? copy.invoices.filter((i) => i.id !== invoice.id) : [];

  return (
    <div className="ac-card">
      <div className="rc-card-head">
        <h3 className="ac-card-title" style={{ margin: 0 }}>Return copy</h3>
        {copy ? (
          <span className="rc-chip added"><FiCheckCircle /> Added</span>
        ) : copy === null && !error ? (
          <span className="rc-chip missing">Not added</span>
        ) : null}
      </div>

      {notice && <div className="ac-info ok" style={{ margin: "12px 0" }} role="status"><span>{notice}</span></div>}
      {error && (
        <div className="ac-info error" style={{ margin: "12px 0" }} role="alert">
          <span>{error}</span>
          <button type="button" className="ac-link" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      )}

      {copy === undefined && <p className="ac-sub" style={{ marginTop: 12 }}>Loading…</p>}

      {copy === null && !error && (
        <div className="rc-empty">
          <p className="ac-sub">No return copy yet. Add the photo of the customer's signed or stamped copy when it comes back.</p>
          {!cancelled && (
            <button type="button" className="ac-btn ac-btn-primary" onClick={() => { setNotice(""); setAdding(true); }}>
              <FiPlusCircle /> Add return copy
            </button>
          )}
        </div>
      )}

      {copy && (
        <>
          <div className="rc-photos rc-photos-view">
            {copy.photos.map((p, i) => (
              <AuthThumb key={p.id} path={p.path} label={`Return copy photo ${i + 1}`} onOpen={setEnlarged} />
            ))}
          </div>
          <dl className="ac-kv" style={{ marginTop: 12 }}>
            <dt>Received on</dt><dd>{showDate(copy.received_on)}</dd>
            <dt>Uploaded by</dt><dd>{copy.uploaded_by?.name || "—"}, {showDateTime(copy.uploaded_at)}</dd>
            {copy.note && (<><dt>Note</dt><dd>{copy.note}</dd></>)}
            {others.length > 0 && (<><dt>Also covers</dt><dd>{others.map((i) => i.invoice_number).join(", ")}</dd></>)}
          </dl>
          <div style={{ marginTop: 12 }}>
            <button type="button" className="ac-btn rc-remove" onClick={() => { setNotice(""); setRemoving(true); }}>
              <FiTrash2 /> Remove
            </button>
          </div>
        </>
      )}

      {adding && (
        <ReturnCopyDialog
          invoices={[{ id: invoice.id, invoice_number: invoice.invoice_number, customer_id: invoice.customer_id }]}
          onClose={() => setAdding(false)}
          onSaved={(copies) => {
            setAdding(false);
            setCopy(copies[0] || null);
            setNotice("Return copy added.");
          }}
        />
      )}

      {removing && copy && (
        <RemoveDialog
          copy={copy}
          onClose={() => setRemoving(false)}
          onRemoved={() => {
            setRemoving(false);
            setCopy(null);
            setNotice("Return copy removed. You can add the right one now.");
          }}
        />
      )}

      {enlarged && (
        <div className="ac-overlay rc-lightbox" onMouseDown={() => setEnlarged(null)}>
          <button type="button" className="rc-lightbox-x" aria-label="Close photo" onClick={() => setEnlarged(null)}><FiX /></button>
          <img src={enlarged} alt="Return copy, enlarged" onMouseDown={(e) => e.stopPropagation()} />
        </div>
      )}
    </div>
  );
}

// A photo that needs the login token: loaded as a blob, shown from an object URL.
function AuthThumb({ path, label, onOpen }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let made = "";
    photoObjectUrl(path)
      .then((u) => { made = u; if (alive) setUrl(u); else URL.revokeObjectURL(u); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [path]);
  if (failed) return <div className="rc-thumb rc-thumb-missing">Photo could not be loaded</div>;
  return (
    <button type="button" className="rc-thumb" onClick={() => url && onOpen(url)} aria-label={`${label}, enlarge`} disabled={!url}>
      {url ? <img src={url} alt={label} /> : <span className="ac-sub">Loading…</span>}
    </button>
  );
}

function RemoveDialog({ copy, onClose, onRemoved }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const count = copy.invoices.length;

  async function submit(e) {
    e.preventDefault();
    const text = reason.trim();
    if (text.length < 3) {
      setError("Give a reason (at least 3 characters).");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await removeReturnCopy(copy.id, text);
      onRemoved();
    } catch (err) {
      setError(err.message || "The return copy could not be removed.");
      setSaving(false);
    }
  }

  return (
    <div className="ac-overlay" onMouseDown={() => !saving && onClose()}>
      <form className="ac-modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit} noValidate>
        <h3>Remove return copy?</h3>
        <p className="ac-sub" style={{ marginTop: -6 }}>
          {count > 1
            ? `This copy covers ${count} invoices (${copy.invoices.map((i) => i.invoice_number).join(", ")}). It is removed from all of them.`
            : "The copy is hidden, not deleted, and the invoice can get a new one."}
        </p>
        {error && <div className="ac-info error" style={{ margin: "12px 0" }} role="alert"><span>{error}</span></div>}
        <div className="ac-field" style={{ marginTop: 12 }}>
          <label>Reason *</label>
          <textarea className="ac-input rc-note" rows={2} value={reason} maxLength={MAX_RETURN_COPY_NOTE} autoFocus
            onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong invoice ticked" aria-label="Reason" disabled={saving} />
        </div>
        <div className="ac-modal-foot">
          <button type="button" className="ac-btn" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="ac-btn rc-remove-confirm" disabled={saving}>{saving ? "Removing…" : "Remove"}</button>
        </div>
      </form>
    </div>
  );
}
