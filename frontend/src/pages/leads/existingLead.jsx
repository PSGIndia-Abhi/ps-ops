// "Existing lead?" on the new-lead form: when the person calling is already a lead (or a customer),
// find them here and open their lead - the follow-up is added there - instead of typing a duplicate.
// Lists only the leads this person can already see (the same rule as the lead list).
//
// The sales manager, MD and PA (and admin) also get a Customer tab: our customers (the companies
// table). A customer that already has a lead opens that lead (a revised quotation or agreement is
// made there); one without starts the new lead with its name and site address, linked to it, so its
// conversion uses that company instead of adding a duplicate.
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiArrowLeft, FiBriefcase, FiChevronRight, FiMapPin, FiSearch, FiUserCheck, FiX } from "react-icons/fi";
import { LEADS_HOME } from "./access";
import { canPickCustomer, searchCustomers, useLeadData } from "./leadsApi";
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

/** "Bengaluru · 3 sites" - a customer's sites in a line. */
const sitesLine = (c) => (c.sites.length === 0 ? "No site on record" : c.sites.length === 1 ? c.sites[0].address || c.sites[0].name || "1 site" : `${c.sites.length} sites`);

/**
 * onPickCustomer({ companyId, name, address, pincode }): a customer without a lead was picked - the
 * form fills in. Without it (or for other roles) only leads are offered.
 */
export function ExistingLeadPicker({ onPickCustomer } = {}) {
  const viewer = useViewer();
  const navigate = useNavigate();
  const { leads } = useLeadData();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const box = useRef(null);
  const mine = useMemo(() => visibleLeads(leads, viewer), [leads, viewer]);
  const found = useMemo(() => matchLeads(mine, text), [mine, text]);
  // the Customer tab
  const customers = !!onPickCustomer && canPickCustomer();
  const [tab, setTab] = useState("lead");
  const [result, setResult] = useState({ q: "", rows: [], error: "" });
  const [sitesOf, setSitesOf] = useState(null); // a customer with several sites: pick one
  const q = text.trim();
  useEffect(() => {
    if (!customers || tab !== "customer" || q.length < 2 || result.q === q) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      searchCustomers(q)
        .then((rows) => alive && setResult({ q, rows, error: "" }))
        .catch((err) => alive && setResult({ q, rows: [], error: err.message || "Could not search customers." }));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [customers, tab, q, result.q]);
  const searching = tab === "customer" && q.length >= 2 && result.q !== q;

  function chooseSite(c, site) {
    onPickCustomer({ companyId: c.id, name: c.name, address: site?.address || "", pincode: site?.pincode || "" });
    setOpen(false);
    setSitesOf(null);
    setText("");
  }
  function pickCustomer(c) {
    if (c.lead) {
      navigate(`${LEADS_HOME}/${c.lead.id}`); // it already has a lead: the work goes there
      return;
    }
    if (c.sites.length > 1) setSitesOf(c);
    else chooseSite(c, c.sites[0]);
  }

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
        <FiUserCheck /> {customers ? "Existing?" : "Existing lead?"}
      </button>
      {open && (
        <div className="lm-existing-pop" role="dialog" aria-label={customers ? "Find an existing lead or customer" : "Find an existing lead"}>
          <div className="lm-existing-head">
            <strong>{tab === "customer" ? "Find a customer" : "Find an existing lead"}</strong>
            <span>{tab === "customer" ? "A revised quotation or agreement for a customer we already have." : "Open it to add the follow-up there."}</span>
          </div>
          {customers && (
            <div className="lm-existing-tabs" role="tablist">
              {[
                ["lead", "Lead", <FiUserCheck key="i" />],
                ["customer", "Customer", <FiBriefcase key="i" />],
              ].map(([key, label, icon]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  className={tab === key ? "on" : ""}
                  onClick={() => {
                    setTab(key);
                    setSitesOf(null);
                  }}
                >
                  {icon} {label}
                </button>
              ))}
            </div>
          )}
          <div className="lm-existing-search">
            <FiSearch />
            <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={tab === "customer" ? "Customer name or code" : "Company, contact or phone"} />
            {!!text && (
              <button type="button" onClick={() => setText("")} aria-label="Clear">
                <FiX />
              </button>
            )}
          </div>
          {tab === "customer" ? (
            <div className="lm-existing-list">
              {sitesOf ? (
                <>
                  <button type="button" className="lm-existing-back" onClick={() => setSitesOf(null)}>
                    <FiArrowLeft /> {sitesOf.name} - pick the site
                  </button>
                  {sitesOf.sites.map((site) => (
                    <button key={site.id} type="button" className="lm-existing-row" onClick={() => chooseSite(sitesOf, site)}>
                      <span className="lm-existing-avatar site">
                        <FiMapPin />
                      </span>
                      <span className="lm-existing-main">
                        <strong>{site.name || "Site"}</strong>
                        <small>{site.address || "No address on record"}</small>
                      </span>
                      <FiChevronRight className="lm-existing-go" />
                    </button>
                  ))}
                </>
              ) : q.length < 2 ? (
                <p className="lm-existing-empty">Type at least 2 letters of the customer&apos;s name.</p>
              ) : searching ? (
                <p className="lm-existing-empty">Searching customers...</p>
              ) : result.error ? (
                <p className="lm-existing-empty">{result.error}</p>
              ) : result.rows.length === 0 ? (
                <p className="lm-existing-empty">No customer matches &ldquo;{q}&rdquo;. Use the Lead tab, or fill in the form for a new customer.</p>
              ) : (
                result.rows.map((c) => (
                  <button key={c.id} type="button" className="lm-existing-row" onClick={() => pickCustomer(c)}>
                    <span className="lm-existing-avatar customer">{(c.name || "?").trim().charAt(0).toUpperCase()}</span>
                    <span className="lm-existing-main">
                      <strong>{c.name}</strong>
                      <small>{[c.code, sitesLine(c)].filter(Boolean).join(" · ")}</small>
                    </span>
                    <span className="lm-existing-tags">
                      {c.lead ? <span className="lm-existing-customer">Open lead</span> : <span className="lm-existing-new">Add as customer</span>}
                      {!!c.lead?.lead_number && <small className="lm-existing-num">{c.lead.lead_number}</small>}
                    </span>
                    <FiChevronRight className="lm-existing-go" />
                  </button>
                ))
              )}
            </div>
          ) : (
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
          )}
        </div>
      )}
    </div>
  );
}
