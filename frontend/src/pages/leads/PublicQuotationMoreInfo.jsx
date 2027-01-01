// The customer's "Need more info" page, opened from the NEED MORE INFO button in the quotation PDF:
// /quotation/more-info/<quotationId>?s=<signature>. No login - the signature in the link is the key
// (backend utils/quotationAccept.js). Shows the quotation's summary; the customer types their name
// and what they would like to know. The request is recorded on the quotation, shown on the lead in
// the Leads app and the web, and the sales team is told. Same look as the Accept page.

import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { FiAlertCircle, FiCalendar, FiCheck, FiClock, FiFileText, FiMail, FiMessageCircle, FiPhone, FiSend } from "react-icons/fi";
import logo from "../../assets/logo.png";
import { validPhone } from "./publicPhone";
import BrandLoader from "../../components/BrandLoader";
import { API_BASE, safeJson } from "../../api";
import "./quoteAccept.css";

const COMPANY_PHONE = "+91 90366 66601";
const COMPANY_EMAIL = "info@bestserve.in";
const PER = { MONTHLY: "/ month", YEARLY: "/ year", ONE_TIME: "one-time" };
const MAX_MESSAGE = 1000;

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const rupees = (n) => `₹${inr.format(Number(n) || 0)}`;
function longDate(ymd) {
  if (!ymd) return "";
  const d = new Date(`${String(ymd).slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

async function call(id, sig, options) {
  const res = await fetch(`${API_BASE}/api/crm/public/quotations/${encodeURIComponent(id)}/more-info?s=${encodeURIComponent(sig || "")}`, {
    ...options,
    headers: { "Content-Type": "application/json" },
  });
  const data = await safeJson(res);
  if (!res.ok) {
    const err = new Error(data?.error || "Something went wrong. Please try again.");
    err.status = res.status;
    throw err;
  }
  return data;
}

function Contact() {
  return (
    <div className="qa-contact">
      <a href={`tel:${COMPANY_PHONE.replace(/\s/g, "")}`}>
        <FiPhone aria-hidden="true" /> {COMPANY_PHONE}
      </a>
      <a href={`mailto:${COMPANY_EMAIL}`}>
        <FiMail aria-hidden="true" /> {COMPANY_EMAIL}
      </a>
    </div>
  );
}

function Person({ contact }) {
  if (!contact?.name && !contact?.phone) return null;
  return (
    <p className="qa-person">
      Your contact: <b>{contact.name}</b>
      {contact.phone && (
        <>
          {" · "}
          <a href={`tel:${contact.phone.replace(/\s/g, "")}`}>{contact.phone}</a>
        </>
      )}
    </p>
  );
}

export default function PublicQuotationMoreInfo() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const sig = params.get("s");
  const [q, setQ] = useState(null);
  const [loadError, setLoadError] = useState("");
  // null = not touched yet: the lead's name / phone from the quotation are shown (the customer may change them)
  const [nameTyped, setName] = useState(null);
  const [phoneTyped, setPhone] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // what was sent, for the thank-you card
  const [sent, setSent] = useState(null);

  useEffect(() => {
    document.title = "Need more info - Bestserve";
    let alive = true;
    call(id, sig)
      .then((d) => alive && setQ(d))
      .catch((err) => alive && setLoadError(err.message));
    return () => {
      alive = false;
    };
  }, [id, sig]);

  const name = nameTyped ?? (q?.customer_contact?.name || "");
  const phone = phoneTyped ?? (q?.customer_contact?.phone || "");

  async function send(e) {
    e.preventDefault();
    if (busy) return;
    if (name.trim().length < 2) return setError("Please enter your name.");
    if (!validPhone(phone)) return setError("Please enter a valid 10-digit phone number so we can call you back.");
    setError("");
    setBusy(true);
    try {
      const d = await call(id, sig, { method: "POST", body: JSON.stringify({ name: name.trim(), phone: phone.trim(), message: message.trim() }) });
      setQ(d);
      setSent({ name: name.trim(), message: message.trim() });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const header = (
    <header className="qa-hero">
      <span className="qa-logo">
        <img src={logo} alt="Bestserve" />
      </span>
      {q && (
        <>
          <p className="qa-eyebrow">Quotation {q.quotation_number}</p>
          <h1>{sent ? "Thank you!" : "Need more information?"}</h1>
          <p className="qa-lead">Prepared for {q.client_name}</p>
        </>
      )}
    </header>
  );

  if (!q && !loadError) {
    return (
      <div className="qa-page">
        {header}
        <main className="qa-main">
          <BrandLoader label="Opening your quotation" />
        </main>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="qa-page">
        {header}
        <main className="qa-main">
          <section className="qa-card qa-state">
            <span className="qa-state-icon warn">
              <FiAlertCircle />
            </span>
            <h2>This link can&apos;t be opened</h2>
            <p>{loadError}</p>
            <Contact />
          </section>
        </main>
      </div>
    );
  }

  const per = q.billing ? PER[q.billing] : "";
  const summary = (
    <section className="qa-card">
      <div className="qa-meta">
        <span>
          <FiFileText aria-hidden="true" /> {q.quotation_number}
        </span>
        <span>
          <FiCalendar aria-hidden="true" /> {longDate(q.quotation_date)}
        </span>
        {q.state === "OPEN" && (
          <span>
            <FiClock aria-hidden="true" /> Valid until {longDate(q.valid_until)}
          </span>
        )}
        {q.contract_type && <span className={`qa-tag ${q.contract_type === "AMC" ? "amc" : "once"}`}>{q.contract_type === "AMC" ? "AMC" : "One-time"}</span>}
      </div>
      {q.services.length > 0 && (
        <ul className="qa-services">
          {q.services.map((s, i) => (
            <li key={`${s.name}-${i}`}>
              <span className="qa-no">{String(i + 1).padStart(2, "0")}</span>
              <span className="qa-svc">
                <strong>{s.name}</strong>
                {!!s.plan && <small>{s.plan}</small>}
              </span>
              <span className="qa-price">{q.package || s.price === null ? <small>Included</small> : `${rupees(s.price)}`}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="qa-total">
        <span>
          Total{q.discount > 0 ? " (after discount)" : ""}
          <small>All charges are exclusive of GST</small>
        </span>
        <strong>
          {rupees(q.total)} <em>+ GST {per}</em>
        </strong>
      </div>
    </section>
  );

  return (
    <div className="qa-page">
      {header}
      <main className="qa-main">
        {sent && (
          <section className="qa-card qa-state pop">
            <span className="qa-state-icon info">
              <FiCheck />
            </span>
            <h2>Thank you, {sent.name}!</h2>
            <p>We have received your request. Our team will call you shortly with the information you need.</p>
            {!!sent.message && <p className="qa-quote">{sent.message}</p>}
            <Person contact={q.contact} />
          </section>
        )}
        {!sent && q.state === "ACCEPTED" && (
          <section className="qa-card qa-state">
            <span className="qa-state-icon ok">
              <FiCheck />
            </span>
            <h2>This quotation is already accepted</h2>
            <p>Our team will be in touch with you to schedule the first service. For any question, please call us.</p>
            <Person contact={q.contact} />
            <Contact />
          </section>
        )}
        {!sent && (q.state === "WITHDRAWN" || q.state === "EXPIRED") && (
          <section className="qa-card qa-state">
            <span className="qa-state-icon warn">
              <FiAlertCircle />
            </span>
            <h2>{q.state === "WITHDRAWN" ? "This quotation has been withdrawn" : "This quotation has expired"}</h2>
            <p>
              {q.state === "WITHDRAWN"
                ? "It was replaced or cancelled. Please contact us for the latest quotation."
                : `It was valid until ${longDate(q.valid_until)}. Please contact us for an updated quotation.`}
            </p>
            <Contact />
          </section>
        )}

        {summary}

        {!sent && q.state === "OPEN" && (
          <form className="qa-card qa-form" onSubmit={send} noValidate>
            <h2>Tell us what you would like to know</h2>
            <label className="qa-field">
              <span>
                Your name <i>*</i>
              </span>
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" placeholder="Full name" />
            </label>
            <label className="qa-field">
              <span>
                Phone number <i>*</i>
              </span>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/[^\d+\s-]/g, "").slice(0, 16))}
                inputMode="tel"
                autoComplete="tel"
                placeholder="10-digit mobile number"
              />
              <small className="qa-help">We will call you on this number.</small>
            </label>
            <label className="qa-field">
              <span>Your question</span>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value.slice(0, MAX_MESSAGE))}
                maxLength={MAX_MESSAGE}
                placeholder="e.g. Can the service be done after business hours? (optional)"
              />
              <small className="qa-count">
                {message.length} / {MAX_MESSAGE}
              </small>
            </label>
            {!!error && (
              <p className="qa-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="qa-accept qa-ask" disabled={busy}>
              {busy ? "Sending..." : (
                <>
                  <FiSend aria-hidden="true" /> Send Request
                </>
              )}
            </button>
            <p className="qa-secure">
              <FiMessageCircle aria-hidden="true" /> Our team will call you back with the details.
            </p>
          </form>
        )}

        <footer className="qa-foot">
          <strong>Bestserve Pest Management Pvt. Ltd.</strong>
          <Contact />
        </footer>
      </main>
    </div>
  );
}
