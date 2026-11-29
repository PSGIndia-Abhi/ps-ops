import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { FiAlertTriangle, FiTrash2 } from "react-icons/fi";
import "./ConfirmDialog.css";

// In-app confirm dialog box (see hooks/useConfirm.jsx for how to use it).
export default function ConfirmDialog({ title, message, confirmText, cancelText, danger, onAnswer }) {
  const okRef = useRef(null);
  useEffect(() => {
    okRef.current?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") onAnswer(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onAnswer]);

  return createPortal(
    <div className="cfm-overlay" onMouseDown={(e) => e.target === e.currentTarget && onAnswer(false)}>
      <div className="cfm-box" role="alertdialog" aria-modal="true" aria-labelledby="cfm-title" aria-describedby={message ? "cfm-msg" : undefined}>
        <span className={`cfm-icon ${danger ? "danger" : ""}`} aria-hidden="true">{danger ? <FiTrash2 /> : <FiAlertTriangle />}</span>
        <h3 id="cfm-title">{title}</h3>
        {message && <p id="cfm-msg">{message}</p>}
        <div className="cfm-actions">
          <button type="button" className="cfm-btn" onClick={() => onAnswer(false)}>{cancelText}</button>
          <button type="button" ref={okRef} className={`cfm-btn primary ${danger ? "danger" : ""}`} onClick={() => onAnswer(true)}>{confirmText}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
