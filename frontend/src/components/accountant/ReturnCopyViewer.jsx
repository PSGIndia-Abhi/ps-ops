import { useEffect, useState } from "react";
import { FiChevronLeft, FiChevronRight, FiDownload, FiX } from "react-icons/fi";
import {
  downloadPhoto, fetchInvoiceReturnCopy, photoObjectUrl, returnCopyFileName,
} from "../../pages/accountant/returnCopies";
import { showDate } from "../../pages/accountant/data";

// The return copy photos of one invoice, large, on top of the page: arrows between photos,
// "1 / 3", and a download button for the photo shown.
//   invoice: { id, invoice_number }   onClose()
export default function ReturnCopyViewer({ invoice, onClose }) {
  const [copy, setCopy] = useState(null);
  const [urls, setUrls] = useState({}); // photo id -> object URL
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    const made = [];
    fetchInvoiceReturnCopy(invoice.id)
      .then(async (c) => {
        if (!alive) return;
        if (!c || !c.photos?.length) {
          setError("This invoice has no return copy now.");
          return;
        }
        setCopy(c);
        for (const p of c.photos) {
          try {
            const u = await photoObjectUrl(p.path);
            made.push(u);
            if (!alive) return;
            setUrls((prev) => ({ ...prev, [p.id]: u }));
          } catch {
            if (alive) setUrls((prev) => ({ ...prev, [p.id]: "" }));
          }
        }
      })
      .catch((err) => alive && setError(err.message || "Could not load the return copy."));
    return () => {
      alive = false;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [invoice.id]);

  const photos = copy?.photos || [];
  const photo = photos[index];
  const url = photo ? urls[photo.id] : undefined;
  const prev = index > 0 ? () => setIndex(index - 1) : null;
  const next = index < photos.length - 1 ? () => setIndex(index + 1) : null;

  const count = photos.length;
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1));
      else if (e.key === "ArrowRight") setIndex((i) => Math.min(Math.max(count - 1, 0), i + 1));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, count]);

  async function save() {
    if (!photo) return;
    setSaving(true);
    try {
      await downloadPhoto(photo.path, returnCopyFileName(invoice.invoice_number, index, photo.file_type));
    } catch (err) {
      setError(err.message || "Could not download the photo.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ac-overlay rc-lightbox" onMouseDown={onClose} role="dialog" aria-label={`Return copy of ${invoice.invoice_number}`}>
      <div className="rc-viewer-bar" onMouseDown={(e) => e.stopPropagation()}>
        <span className="rc-viewer-title">
          Return copy · {invoice.invoice_number}
          {copy && <span className="rc-viewer-sub">Received {showDate(copy.received_on)}{photos.length > 1 ? ` · ${index + 1} / ${photos.length}` : ""}</span>}
        </span>
        <button type="button" className="rc-viewer-btn" onClick={save} disabled={!url || saving} title="Download this photo" aria-label="Download this photo">
          <FiDownload />
        </button>
        <button type="button" className="rc-viewer-btn" onClick={onClose} title="Close" aria-label="Close"><FiX /></button>
      </div>

      {error ? (
        <div className="rc-viewer-msg" onMouseDown={(e) => e.stopPropagation()}>{error}</div>
      ) : !photo || url === undefined ? (
        <div className="rc-viewer-msg">Loading…</div>
      ) : url ? (
        <img src={url} alt={`Return copy of ${invoice.invoice_number}, photo ${index + 1}`} onMouseDown={(e) => e.stopPropagation()} />
      ) : (
        <div className="rc-viewer-msg">This photo could not be loaded.</div>
      )}

      {photos.length > 1 && (
        <>
          <button type="button" className="rc-viewer-nav left" disabled={!prev} aria-label="Previous photo"
            onMouseDown={(e) => e.stopPropagation()} onClick={() => prev && prev()}><FiChevronLeft /></button>
          <button type="button" className="rc-viewer-nav right" disabled={!next} aria-label="Next photo"
            onMouseDown={(e) => e.stopPropagation()} onClick={() => next && next()}><FiChevronRight /></button>
        </>
      )}
    </div>
  );
}
