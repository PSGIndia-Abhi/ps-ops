// Small visual pieces for the Supervisor report: a ring gauge, an initials avatar and the audit
// PDF buttons.
import { useState } from "react";
import { FiDownload, FiExternalLink } from "react-icons/fi";
import { apiFetch, safeJson } from "../../api";
import { downloadAuditPdf } from "../audits/auditsApi";

const AVATAR_TONES = ["#2563eb", "#0d9488", "#7c3aed", "#db2777", "#d97706", "#0891b2", "#4f46e5", "#16a34a"];

/** A round progress ring. value 0-100 (null = empty); the middle shows `label` (and `sub`). */
export function Ring({ value, size = 64, stroke = 7, color = "#2563eb", track = "#eef1f6", label, sub, fs = 15 }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = value === null || value === undefined ? 0 : Math.max(0, Math.min(100, value));
  const offset = c - (c * v) / 100;
  return (
    <span className="sv-ring" style={{ width: size, height: size, "--fs": `${fs}px` }}>
      <svg width={size} height={size} aria-hidden="true">
        <circle className="sv-ring-track" cx={size / 2} cy={size / 2} r={r} stroke={track} strokeWidth={stroke} />
        <circle
          className="sv-ring-val"
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={stroke}
          strokeDasharray={c}
          strokeDashoffset={offset}
          style={{ "--c": c, "--o": offset }}
        />
      </svg>
      <span className="sv-ring-center">
        <span>
          <b>{label}</b>
          {sub && <small>{sub}</small>}
        </span>
      </span>
    </span>
  );
}

/**
 * "View PDF" and "Download" for an audit's report - the same PDFs as the Audits page: the final
 * report once it is made, otherwise a draft made from the audit as it is now (marked DRAFT).
 * audit: { id, status, company, audit_date }.
 */
export function AuditPdfButtons({ audit, compact = false }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const draft = audit.status !== "SUBMITTED";

  // The final report's file when it is ready, else the draft preview.
  async function pdfPath() {
    try {
      const res = await apiFetch(`/api/audits/${audit.id}/reports`);
      const latest = (await safeJson(res))?.items?.[0];
      if (res?.ok && latest?.status === "GENERATED") return `/api/audits/${audit.id}/reports/${latest.id}/file`;
    } catch {
      // no report list: use the draft preview
    }
    return `/api/audits/${audit.id}/report-preview`;
  }

  async function view() {
    // Opened straight away (so the browser does not block it), filled once the PDF arrives.
    const win = window.open("", "_blank");
    setBusy("view");
    setError("");
    try {
      const res = await apiFetch(await pdfPath());
      if (!res?.ok) throw new Error("Could not open the PDF");
      const url = URL.createObjectURL(await res.blob());
      if (win) win.location.href = url;
      else window.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      if (win) win.close();
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  async function download() {
    setBusy("download");
    setError("");
    try {
      await downloadAuditPdf(audit.id, audit.company, audit.audit_date);
    } catch (err) {
      setError(err.message || "Could not download the PDF");
    } finally {
      setBusy("");
    }
  }

  return (
    <span className="sv-pdf">
      <button type="button" className="sv-pdf-btn" onClick={view} disabled={!!busy} title={draft ? "Draft report - the audit is not submitted yet" : "Open the audit report"}>
        <FiExternalLink aria-hidden="true" /> {busy === "view" ? "Opening…" : compact ? "View" : draft ? "View draft PDF" : "View PDF"}
      </button>
      <button type="button" className="sv-pdf-btn ghost" onClick={download} disabled={!!busy} title="Save the PDF">
        <FiDownload aria-hidden="true" /> {busy === "download" ? "Saving…" : compact ? "" : "Download"}
      </button>
      {error && <small className="sv-pdf-err" role="alert">{error}</small>}
    </span>
  );
}

/** A coloured circle with the person's initials (the colour follows their id). */
export function Avatar({ id, name, size = 30 }) {
  const initials = String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("") || "?";
  const bg = AVATAR_TONES[Math.abs(Number(id) || 0) % AVATAR_TONES.length];
  return (
    <span className="sv-av" style={{ width: size, height: size, background: bg, fontSize: Math.round(size * 0.38) }} aria-hidden="true">
      {initials}
    </span>
  );
}
