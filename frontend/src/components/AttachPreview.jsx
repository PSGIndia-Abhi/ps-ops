import { useEffect, useMemo } from "react";
import { FiFileText, FiX } from "react-icons/fi";
import "./ConfirmDialog.css";

// Photos / PDFs picked for a reply but not sent yet: small thumbnails with ✕ to remove one.
// `onRemove(index)` is called after the user confirms (the caller shows the dialog).
export default function AttachPreview({ files, onRemove }) {
  const urls = useMemo(() => files.map((f) => (f.type?.startsWith("image/") ? URL.createObjectURL(f) : null)), [files]);
  useEffect(() => () => urls.forEach((u) => u && URL.revokeObjectURL(u)), [urls]);
  if (!files.length) return null;
  return (
    <ul className="atp-list" aria-label="Files to send">
      {files.map((f, i) => (
        <li key={`${f.name}-${i}`} className="atp-item" title={f.name}>
          {urls[i] ? <img src={urls[i]} alt={f.name} /> : <span className="atp-pdf"><FiFileText aria-hidden="true" /><small>PDF</small></span>}
          <button type="button" className="atp-x" onClick={() => onRemove(i)} aria-label={`Remove ${f.name}`}><FiX aria-hidden="true" /></button>
        </li>
      ))}
    </ul>
  );
}
