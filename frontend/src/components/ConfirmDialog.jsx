import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { FiAlertTriangle, FiTrash2 } from "react-icons/fi";
import "./ConfirmDialog.css";

// In-app confirm dialog box. Two ways to use it:
//
//   New (hooks/useConfirm.jsx): rendered only while asking -
//     <ConfirmDialog title message confirmText cancelText danger onAnswer={(yes) => …} />
//
//   Older pages (Group Management, Users, Departments, Billing, Brigade…): always rendered, shown
//   while `open` -
//     <ConfirmDialog open title message confirmLabel onConfirm onCancel />
//   These get the same look; defaults as before: "Are you sure?", a red "Delete" button.
export default function ConfirmDialog(props) {
  const legacy = typeof props.onAnswer !== "function";
  if (legacy && !props.open) return null;

  if (!legacy) return <ConfirmBox {...props} />;

  const { title = "Are you sure?", message, confirmLabel = "Delete", onConfirm, onCancel } = props;
  return (
    <ConfirmBox
      title={title}
      message={message}
      confirmText={confirmLabel}
      cancelText="Cancel"
      danger
      onAnswer={(yes) => (yes ? onConfirm?.() : onCancel?.())}
    />
  );
}

function ConfirmBox({ title, message, confirmText = "OK", cancelText = "Cancel", danger, onAnswer }) {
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
