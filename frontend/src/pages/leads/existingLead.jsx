// "Existing lead?" on the new-lead form: when the person calling is already a lead (or a customer),
// find them here and open their lead - the follow-up is added there - instead of typing a duplicate.
// Lists only the leads this person can already see (the same rule as the lead list).
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiChevronRight, FiSearch, FiUserCheck, FiX } from "react-icons/fi";
import { LEADS_HOME } from "./access";
import { useLeadData } from "./leadsApi";
import { useViewer, visibleLeads } from "./viewer";
import { StageBadge } from "./ui";
import { TemperatureChip } from "./temperature";

const CLOSED = ["LOST", "NOT_GENUINE"];

/** Leads matching the typed text: company, contact, phone or area. Open leads first, then customers, then closed. */
function matchLeads(leads, text, limit = 8) {
  const q = text.trim().toLowerCase();
  const digits = q.replace(/\D/g, "");
  if (q.length < 2) return [];
  const rank = (l) => (l.stage === "WON" ? 1 : CLOSED.includes(l.stage) ? 2 : 0);
  return leads
    .filter(
      (l) =>
        (l.company || "").toLowerCase().includes(q) ||
        (l.contact || "").toLowerCase().includes(q) ||
        (l.area || "").toLowerCase().includes(q) ||
        (digits.length >= 3 && ((l.phone || "").includes(digits) || (l.altPhone || "").includes(digits))),
    )
    .sort((a, b) => rank(a) - rank(b) || new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))
    .slice(0, limit);
}

export function ExistingLeadPicker() {
  const viewer = useViewer();
  const navigate = useNavigate();
  const { leads } = useLeadData();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const box = useRef(null);
  const mine = useMemo(() => visibleLeads(leads, viewer), [leads, viewer]);
  const found = useMemo(() => matchLeads(mine, text), [mine, text]);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div className="lm-existing" ref={box}>
      <button type="button" className={`lm-existing-btn${open ? " on" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <FiUserCheck /> Existing lead?
      </button>
      {open && (
        <div className="lm-existing-pop" role="dialog" aria-label="Find an existing lead">
          <div className="lm-existing-head">
            <strong>Find an existing lead</strong>
            <span>Open it to add the follow-up there.</span>
          </div>
          <div className="lm-existing-search">
            <FiSearch />
            <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Company, contact or phone" />
            {!!text && (
              <button type="button" onClick={() => setText("")} aria-label="Clear">
                <FiX />
              </button>
            )}
          </div>
          <div className="lm-existing-list">
            {text.trim().length < 2 ? (
              <p className="lm-existing-empty">Type at least 2 letters or 3 digits.</p>
            ) : found.length === 0 ? (
              <p className="lm-existing-empty">No lead matches &ldquo;{text.trim()}&rdquo;. Fill in the form to add it as a new lead.</p>
            ) : (
              found.map((l) => (
                <button key={l.id} type="button" className="lm-existing-row" onClick={() => navigate(`${LEADS_HOME}/${l.id}`)}>
                  <span className="lm-existing-avatar">{(l.company || "?").trim().charAt(0).toUpperCase()}</span>
                  <span className="lm-existing-main">
                    <strong>{l.company}</strong>
                    <small>
                      {[l.contact, l.phone, l.area].filter(Boolean).join(" · ")}
                    </small>
                  </span>
                  <span className="lm-existing-tags">
                    {l.stage === "WON" ? <span className="lm-existing-customer">Customer</span> : <StageBadge stage={l.stage} />}
                    {!!l.temperature && !CLOSED.includes(l.stage) && l.stage !== "WON" && <TemperatureChip value={l.temperature} />}
                  </span>
                  <FiChevronRight className="lm-existing-go" />
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
