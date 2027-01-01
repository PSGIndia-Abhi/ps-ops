import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { FiAlertCircle, FiAlertTriangle, FiCheckCircle, FiDownload, FiFileText, FiTrash2, FiUploadCloud, FiX } from "react-icons/fi";
import { apiFetch, safeJson } from "../../api";
import useConfirm from "../../hooks/useConfirm";
import { money } from "./format";
import "../../components/ConfirmDialog.css";
import { downloadFile, recallImportId, rememberImportId } from "./download";
import "./accountant.css";
import BrandLoader from "../../components/BrandLoader";

const MAX_MB = 5;
const RECENT_SHOWN = 6; // Recent Uploads: rows visible at once; with more, the list scrolls (.ac-recent-scroll)

// "23 Dec 2026, 10:42 am"
function uploadedOn(value) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export default function UploadInvoice() {
  const navigate = useNavigate();
  const [file, setFile] = useState(null);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { text, ok? } -- ok: a success note instead of an error
  const inputRef = useRef(null);
  const [history, setHistory] = useState(null); // null while loading, then the list of recent uploads
  const [removing, setRemoving] = useState("");
  const [confirm, confirmDialog] = useConfirm(); // in-page Yes / No box instead of the browser popup
  const [choice, setChoice] = useState(null); // the 3-choice undo box: { item, info, resolve }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch("/api/invoices/import");
        const data = res?.ok ? await safeJson(res) : null;
        if (!cancelled) setHistory(Array.isArray(data) ? data : []);
      } catch {
        if (!cancelled) setHistory([]);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Downloads the upload, rebuilt from its saved rows (the original file is not kept), with each row's status.
  async function downloadUpload(item) {
    const name = `${item.file_name.replace(/\.[^.]+$/, "") || "invoices"}.xlsx`;
    const error = await downloadFile(`/api/invoices/import/${item.import_id}/file`, name);
    if (error) setMessage({ text: error });
  }

  // Undoes an upload. First asks the server what it would delete:
  //   no payments on its invoices -> a plain Yes / No, then everything goes
  //   some payments recorded      -> 3 choices: only the invoices without payments, everything
  //                                  (payments too), or cancel
  // The server re-checks it all in one transaction; an invoice linked to a Billing bill blocks it.
  async function undoUpload(item) {
    setMessage(null);
    setRemoving(item.import_id);
    let info;
    try {
      const res = await apiFetch(`/api/invoices/import/${item.import_id}/undo`);
      info = res ? await safeJson(res) : null;
      if (!res?.ok || !info) {
        setMessage({ text: info?.error || "The upload could not be checked. Please try again." });
        return;
      }
    } catch {
      setMessage({ text: "Network problem. Please check your connection and try again." });
      return;
    } finally {
      setRemoving("");
    }

    if (info.billing_blocked?.length) {
      setMessage({ text: `This upload cannot be deleted because some of its invoices are linked to Billing invoices: ${info.billing_blocked.slice(0, 10).join(", ")}${info.billing_blocked.length > 10 ? ` and ${info.billing_blocked.length - 10} more` : ""}.` });
      return;
    }

    let mode;
    if (!info.paid_invoices) {
      const n = info.invoices;
      const yes = await confirm({
        title: "Do you really want to delete this upload?",
        message: `This will permanently delete the ${n} invoice${n === 1 ? "" : "s"} created from "${item.file_name}" and remove it from Recent Uploads. This cannot be reversed.`,
        confirmText: "Yes, delete",
        cancelText: "No",
        danger: true,
      });
      if (!yes) return;
      mode = "strict";
    } else {
      mode = await new Promise((resolve) => setChoice({ item, info, resolve }));
      setChoice(null);
      if (!mode) return;
    }

    setRemoving(item.import_id);
    try {
      // Backup first: an Excel file of exactly the invoices about to be deleted ("unpaid only" -> just
      // those without payments). If it cannot be downloaded, nothing is deleted.
      const backupName = `${item.file_name.replace(/\.[^.]+$/, "") || "invoices"}-deleted.xlsx`;
      const backupError = await downloadFile(
        `/api/invoices/import/${item.import_id}/file?only=${mode === "unpaid" ? "unpaid" : "all"}`,
        backupName
      );
      if (backupError) {
        setMessage({ text: `Nothing was deleted: the backup file of the invoices could not be downloaded (${backupError}). Please try again.` });
        return;
      }

      const res = await apiFetch(`/api/invoices/import/${item.import_id}/undo`, { method: "POST", body: JSON.stringify({ mode }) });
      const data = res ? await safeJson(res) : null;
      if (!res?.ok) {
        setMessage({ text: data?.error || "The upload could not be deleted. Please try again." });
        return;
      }
      const n = data?.deleted || 0;
      const p = data?.deleted_payments || 0;
      const k = data?.kept_invoices || 0;
      if (data?.removed_from_history) {
        if (recallImportId() === item.import_id) rememberImportId("");
        setHistory((list) => list.filter((h) => h.import_id !== item.import_id));
      }
      setMessage({
        ok: true,
        text: `"${item.file_name}" was deleted: ${n} invoice${n === 1 ? "" : "s"} deleted`
          + (p ? `, ${p} payment${p === 1 ? "" : "s"} deleted` : "")
          + (k ? `. ${k} invoice${k === 1 ? "" : "s"} with payments ${k === 1 ? "was" : "were"} kept, so the file stays in Recent Uploads.` : ".")
          + " A copy of the deleted invoices was downloaded.",
      });
    } catch {
      setMessage({ text: "Network problem. Please check your connection and try again." });
    } finally {
      setRemoving("");
    }
  }

  // Only Excel (.xlsx) files are accepted. Dragged-in files skip the file picker's filter, so check here too.
  function pick(f) {
    if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) {
      setFile(null);
      setMessage({ text: "Only Excel files (.xlsx) can be uploaded. Please choose an Excel file." });
      return;
    }
    if (f.size > MAX_MB * 1024 * 1024) {
      setFile(null);
      setMessage({ text: `The file is too large (maximum ${MAX_MB} MB).` });
      return;
    }
    setFile(f);
    setMessage(null);
  }

  // Sends the file to be checked, then opens the Review & Validate tab. Nothing is saved to the
  // database yet -- the checked rows travel to that page in memory, and only clicking Submit there
  // (which re-checks and saves them) ever writes anything.
  async function upload() {
    setBusy(true);
    setMessage(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await apiFetch("/api/invoices/import/preview", { method: "POST", body: form });
      const data = res ? await safeJson(res) : null;
      if (!res?.ok || !data) {
        setMessage({ text: data?.error || "The file could not be checked. Please try again." });
        return;
      }
      navigate("/accountant/invoices/review", { state: { uploaded: true, review: data } });
    } catch {
      setMessage({ text: "Network problem. Please check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function downloadTemplate() {
    const error = await downloadFile("/api/invoices/import/template", "invoice-import-template.xlsx");
    if (error) setMessage({ text: error });
  }

  return (
    <div className="ac-page">
      <div className="ac-head">
        <div>
          <h2 className="ac-title">Upload Invoices</h2>
        </div>
        <button type="button" className="ac-btn" onClick={downloadTemplate}><FiDownload /> Download Template</button>
      </div>

      <div className="ac-card">
        {message && (
          <div className={`ac-info ${message.ok ? "" : "error"}`} style={{ marginBottom: 16 }}>
            {message.ok
              ? <FiCheckCircle style={{ flexShrink: 0, marginTop: 2 }} />
              : <FiAlertCircle style={{ flexShrink: 0, marginTop: 2 }} />}
            <span>{message.text}</span>
          </div>
        )}

        <div
          className={`ac-dropzone ${drag ? "drag" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]); }}
        >
          <FiUploadCloud className="ac-drop-icon" />
          <p className="ac-drop-title">Drag and drop your Excel file here</p>
          <p className="ac-drop-hint">or</p>
          <button type="button" className="ac-btn ac-btn-primary" onClick={() => inputRef.current?.click()}>Select Excel File</button>
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            hidden
            onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }}
          />
          <p className="ac-drop-hint" style={{ marginTop: 14 }}>
            <strong>Only Excel files (.xlsx) are allowed.</strong> PDF, images and other file types are not supported (max {MAX_MB} MB).
          </p>

          {file && (
            <div className="ac-filechip">
              {file.name}
              <button type="button" onClick={() => setFile(null)} aria-label="Remove file" style={{ background: "none", border: 0, cursor: "pointer", display: "flex" }}>
                <FiX />
              </button>
            </div>
          )}
        </div>

        <div className="ac-actions" style={{ justifyContent: "flex-end", marginTop: 16 }}>
          <button type="button" className="ac-btn ac-btn-primary" disabled={!file || busy} onClick={upload}>
            {busy ? "Checking file…" : "Upload & Validate"}
          </button>
        </div>
      </div>

      <div className="ac-card">
        <h3 className="ac-card-title">Recent Uploads</h3>
        {history === null && <BrandLoader variant="compact" label="Loading uploads" />}
        {history?.length === 0 && <p className="ac-sub">No uploads yet</p>}
        {history?.length > 0 && (
          <ul className={`ac-recent-list ${history.length > RECENT_SHOWN ? "ac-recent-scroll" : ""}`}>
            {history.map((h) => (
              <li key={h.import_id} className="ac-recent-item">
                <FiFileText className="ac-recent-icon" />
                <button type="button" className="ac-link ac-recent-name" title={h.file_name}
                  onClick={() => navigate(`/accountant/invoices/review?import=${h.import_id}`)}>
                  {h.file_name}
                </button>
                <span className="ac-recent-date" title="Uploaded on">{uploadedOn(h.imported_at || h.uploaded_at)}</span>
                <button
                  type="button"
                  className="ac-remove ac-remove-neutral ac-remove-download"
                  title="Download"
                  aria-label={`Download ${h.file_name}`}
                  disabled={removing === h.import_id}
                  onClick={() => downloadUpload(h)}
                >
                  <FiDownload />
                </button>
                <button
                  type="button"
                  className="ac-remove ac-remove-danger"
                  title="Delete upload (and its invoices)"
                  aria-label={`Delete ${h.file_name}`}
                  disabled={removing === h.import_id}
                  onClick={() => undoUpload(h)}
                >
                  <FiTrash2 />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {confirmDialog}
      {choice && <UndoChoiceDialog fileName={choice.item.file_name} info={choice.info} onAnswer={choice.resolve} />}
    </div>
  );
}

// Undo when some invoices have payments: 3 choices. Answers "unpaid", "all" or null (cancel).
// "No" has the focus, so Enter never deletes anything by accident.
function UndoChoiceDialog({ fileName, info, onAnswer }) {
  const noRef = useRef(null);
  useEffect(() => {
    noRef.current?.focus();
    const onKey = (e) => { if (e.key === "Escape") onAnswer(null); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onAnswer]);
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  return createPortal(
    <div className="cfm-overlay" onMouseDown={(e) => e.target === e.currentTarget && onAnswer(null)}>
      <div className="cfm-box" style={{ width: "min(480px, 100%)" }} role="alertdialog" aria-modal="true" aria-labelledby="undo-title" aria-describedby="undo-msg">
        <span className="cfm-icon danger" aria-hidden="true"><FiAlertTriangle /></span>
        <h3 id="undo-title">Some invoices in this file have payments recorded</h3>
        <p id="undo-msg">
          <strong>{fileName}</strong><br />
          {plural(info.invoices, "invoice")} · {plural(info.paid_invoices, "invoice")} with payments
          ({plural(info.payments, "payment")}, {money(info.paid_amount)}) · {plural(info.unpaid_invoices, "invoice")} without payment
        </p>
        <div className="cfm-actions" style={{ flexDirection: "column" }}>
          {info.unpaid_invoices > 0 && (
            <button type="button" className="cfm-btn primary undo-dark-red" style={{ flex: "none" }} onClick={() => onAnswer("unpaid")}>
              Yes, delete unpaid only ({info.unpaid_invoices})
            </button>
          )}
          <button type="button" className="cfm-btn primary undo-light-red" style={{ flex: "none" }} onClick={() => onAnswer("all")}>
            Yes, delete all + payments
          </button>
          <button type="button" ref={noRef} className="cfm-btn" style={{ flex: "none" }} onClick={() => onAnswer(null)}>
            No, cancel
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
