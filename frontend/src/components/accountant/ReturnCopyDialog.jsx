import { useEffect, useRef, useState } from "react";
import { FiCamera, FiImage, FiX } from "react-icons/fi";
import DateInput from "./DateInput";
import { todayYmd } from "../../pages/accountant/data";
import {
  MAX_RETURN_COPY_NOTE,
  MAX_RETURN_COPY_PHOTOS,
  shrinkPhoto,
  uploadReturnCopy,
} from "../../pages/accountant/returnCopies";
import "../../pages/accountant/accountant.css";

// "Add return copy": photos of the customer's signed / stamped invoice copy, attached to one or
// more invoices. Used on Record Payment and Invoice details.
//   invoices: [{ id, invoice_number, customer_id }] - offered with a tick each (all ticked)
//   onClose(), onSaved(copies) - copies = the saved return copies
// One photo can cover several invoices. The server takes the invoices of one customer record per
// upload, so when the ticked invoices span records (Record Payment merges customers with the same
// name) the same photos are uploaded once per record.

export default function ReturnCopyDialog({ invoices, onClose, onSaved }) {
  const [ticked, setTicked] = useState(() => new Set(invoices.map((i) => i.id)));
  const [photos, setPhotos] = useState([]); // [{ file, url }]
  const [receivedOn, setReceivedOn] = useState(todayYmd());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false); // shrinking photos or saving
  const [error, setError] = useState("");
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const photosRef = useRef(photos);
  photosRef.current = photos;

  // Free the preview URLs when the dialog closes.
  useEffect(() => () => photosRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  const today = todayYmd();
  const room = MAX_RETURN_COPY_PHOTOS - photos.length;

  function toggle(id) {
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function addFiles(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    setError("");
    const accepted = files.filter((f) => !f.type || /^image\/(jpeg|png|webp)$/i.test(f.type));
    if (accepted.length < files.length) setError("Only JPEG, PNG or WebP photos can be added.");
    if (accepted.length > room) setError(`Up to ${MAX_RETURN_COPY_PHOTOS} photos per return copy.`);
    const take = accepted.slice(0, Math.max(0, room));
    if (!take.length) return;
    setBusy(true);
    try {
      const shrunk = [];
      for (const f of take) shrunk.push(await shrinkPhoto(f));
      const tooBig = shrunk.filter((f) => f.size > 10 * 1024 * 1024);
      if (tooBig.length) setError("Each photo must be 10 MB or less.");
      const ok = shrunk.filter((f) => f.size <= 10 * 1024 * 1024);
      setPhotos((prev) => [...prev, ...ok.map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, MAX_RETURN_COPY_PHOTOS));
    } finally {
      setBusy(false);
    }
  }

  function removePhoto(index) {
    setPhotos((prev) => {
      URL.revokeObjectURL(prev[index].url);
      return prev.filter((_, i) => i !== index);
    });
  }

  function problem() {
    if (!ticked.size) return "Tick at least one invoice this sheet covers.";
    if (!photos.length) return "Add at least one photo of the return copy.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn)) return "Enter the date on the customer's stamp or signature.";
    if (receivedOn > today) return "Received on cannot be in the future.";
    if (note.trim().length > MAX_RETURN_COPY_NOTE) return `The note can be up to ${MAX_RETURN_COPY_NOTE} characters.`;
    return "";
  }

  async function save(e) {
    e.preventDefault();
    const message = problem();
    if (message) {
      setError(message);
      return;
    }
    setBusy(true);
    setError("");
    // One upload per customer record.
    const groups = new Map();
    for (const inv of invoices) {
      if (!ticked.has(inv.id)) continue;
      if (!groups.has(inv.customer_id)) groups.set(inv.customer_id, []);
      groups.get(inv.customer_id).push(inv);
    }
    const saved = [];
    try {
      for (const list of groups.values()) {
        saved.push(await uploadReturnCopy({
          invoiceIds: list.map((i) => i.id),
          receivedOn,
          note: note.trim(),
          photos: photos.map((p) => p.file),
        }));
      }
      onSaved(saved);
    } catch (err) {
      const done = saved.flatMap((c) => c.invoices.map((i) => i.invoice_number));
      const base = err.message || "The return copy could not be saved.";
      setError(done.length ? `Saved for ${done.join(", ")}. The rest was not saved: ${base}` : base);
      if (done.length) {
        // Untick what was saved, so "Save" again only sends the rest.
        const savedIds = new Set(saved.flatMap((c) => c.invoices.map((i) => i.id)));
        setTicked((prev) => new Set([...prev].filter((id) => !savedIds.has(id))));
      }
      setBusy(false);
    }
  }

  return (
    <div className="ac-overlay" onMouseDown={() => !busy && onClose()}>
      <form className="ac-modal ac-fu-modal rc-modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={save} noValidate>
        <div className="ac-fu-modal-head">
          <h3>Add return copy</h3>
          <button type="button" className="ac-link" aria-label="Close" onClick={onClose} disabled={busy}><FiX /></button>
        </div>
        <p className="ac-sub rc-lead">A photo of the customer's signed or stamped copy, as proof the invoice was delivered.</p>
        {error && <div className="ac-info error" style={{ marginBottom: 12 }} role="alert"><span>{error}</span></div>}

        <div className="ac-fu-form">
          <div className="ac-field">
            <label>Invoices this sheet covers *</label>
            <div className="rc-invoices">
              {invoices.map((inv) => (
                <label key={inv.id} className="ac-checkline rc-invoice">
                  <input type="checkbox" checked={ticked.has(inv.id)} onChange={() => toggle(inv.id)} disabled={busy} />
                  {inv.invoice_number}
                </label>
              ))}
            </div>
          </div>

          <div className="ac-field">
            <label>Photos * <span className="rc-count">{photos.length} / {MAX_RETURN_COPY_PHOTOS}</span></label>
            <div className="rc-photos">
              {photos.map((p, i) => (
                <div key={p.url} className="rc-thumb">
                  <img src={p.url} alt={`Return copy photo ${i + 1}`} />
                  <button type="button" className="rc-thumb-x" aria-label={`Remove photo ${i + 1}`} onClick={() => removePhoto(i)} disabled={busy}><FiX /></button>
                </div>
              ))}
              {room > 0 && (
                <>
                  <button type="button" className="rc-add" onClick={() => cameraRef.current?.click()} disabled={busy}>
                    <FiCamera /><span>Take photo</span>
                  </button>
                  <button type="button" className="rc-add" onClick={() => fileRef.current?.click()} disabled={busy}>
                    <FiImage /><span>Choose file</span>
                  </button>
                </>
              )}
            </div>
            {/* On a phone the first opens the camera; on a computer both open the file picker. */}
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden
              onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden
              onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
            <span className="ac-sub">1 to {MAX_RETURN_COPY_PHOTOS} photos, JPEG, PNG or WebP.</span>
          </div>

          <div className="ac-field">
            <label>Received on *</label>
            <DateInput value={receivedOn} onChange={setReceivedOn} max={today} ariaLabel="Received on" disabled={busy} />
            <span className="ac-sub">The date on the customer's stamp or signature.</span>
          </div>

          <div className="ac-field">
            <label>Note (optional)</label>
            <textarea className="ac-input rc-note" rows={2} value={note} maxLength={MAX_RETURN_COPY_NOTE} disabled={busy}
              onChange={(e) => setNote(e.target.value)} placeholder="e.g. Stamped by front desk" aria-label="Note" />
            <span className="ac-sub rc-note-count">{note.length} / {MAX_RETURN_COPY_NOTE}</span>
          </div>
        </div>

        <div className="ac-modal-foot">
          <button type="button" className="ac-btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="ac-btn ac-btn-primary" disabled={busy}>{busy ? "Saving…" : "Save return copy"}</button>
        </div>
      </form>
    </div>
  );
}
