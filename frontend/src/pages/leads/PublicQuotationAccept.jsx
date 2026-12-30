// The customer's "Accept quotation" page, opened from the Accept button in the quotation PDF or
// email: /quotation/accept/<quotationId>?s=<signature>. No login - the signature in the link is the
// key (backend utils/quotationAccept.js). Shows the quotation's summary; the customer checks their
// name, designation and GST number (filled in from the lead) and the email the service agreement goes
// to, and accepts. Accepting is recorded on the quotation, the sales team is told, and the service
// agreement is emailed to that address.

import { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { FiAlertCircle, FiCalendar, FiCheck, FiClock, FiEdit2, FiFileText, FiMail, FiPhone, FiShield } from "react-icons/fi";
import logo from "../../assets/logo.png";
import BrandLoader from "../../components/BrandLoader";
import { API_BASE, safeJson } from "../../api";
import { cleanGst, gstProblem } from "./leadFormHelpers";
import "./quoteAccept.css";

const COMPANY_PHONE = "+91 90366 66601";
const COMPANY_EMAIL = "info@bestserve.in";
const PER = { MONTHLY: "/ month", YEARLY: "/ year", ONE_TIME: "one-time" };

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const rupees = (n) => `₹${inr.format(Number(n) || 0)}`;
function longDate(ymd) {
  if (!ymd) return "";
  const d = new Date(`${String(ymd).slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}
function dateTime(s) {
  if (!s) return "";
  const d = new Date(String(s).replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
}

async function call(id, sig, options) {
  const res = await fetch(`${API_BASE}/api/crm/public/quotations/${encodeURIComponent(id)}/accept?s=${encodeURIComponent(sig || "")}`, {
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

export default function PublicQuotationAccept() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const sig = params.get("s");
  const [q, setQ] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [name, setName] = useState("");
  const [designation, setDesignation] = useState("");
  const [email, setEmail] = useState("");
  const [gst, setGst] = useState("");
  const [editing, setEditing] = useState(false);
  const nameRef = useRef(null);
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [justAccepted, setJustAccepted] = useState(false);

  useEffect(() => {
    document.title = "Accept quotation - Bestserve";
    let alive = true;
    call(id, sig)
      .then((d) => {
        if (!alive) return;
        // The lead's contact person; Edit unlocks them (one the lead does not have is open from the start).
        setName(d.customer_contact?.name || "");
        setDesignation(d.customer_contact?.designation || "");
        setGst(d.customer_contact?.gst_number || "");
        setEmail(d.prefill?.email || ""); // where the quotation was emailed, else the lead's email
        setQ(d);
      })
      .catch((err) => alive && setLoadError(err.message));
    return () => {
      alive = false;
    };
  }, [id, sig]);

  async function accept(e) {
    e.preventDefault();
    if (busy) return;
    if (name.trim().length < 2) return setError("Please enter your name.");
    if (designation.trim().length < 2) return setError("Please enter your designation.");
    if (!gst) return setError("Please enter your GST number.");
    if (gstProblem(gst)) return setError(gstProblem(gst));
    const emails = email.split(/[,;\s]+/).filter(Boolean);
    if (!emails.length) return setError("Please enter your email address - we send the service agreement there.");
    if (emails.some((x) => !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(x))) return setError("Please check the email address.");
    if (!agree) return setError("Please tick the box to confirm you accept the quotation.");
    setError("");
    setBusy(true);
    try {
      const d = await call(id, sig, { method: "POST", body: JSON.stringify({ name: name.trim(), designation: designation.trim(), gst_number: gst, email: emails.join(", ") }) });
      setQ(d);
      setJustAccepted(true);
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
          <h1>{q.state === "ACCEPTED" ? "Quotation accepted" : "Accept your quotation"}</h1>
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
        {q.state === "ACCEPTED" && (
          <section className={`qa-card qa-state ${justAccepted ? "pop" : ""}`}>
            <span className="qa-state-icon ok">
              <FiCheck />
            </span>
            <h2>{justAccepted ? `Thank you, ${q.accepted_name}!` : "This quotation is accepted"}</h2>
            <p>
              Accepted by <b>{q.accepted_name}</b>
              {q.accepted_designation ? ` (${q.accepted_designation})` : ""} on {dateTime(q.accepted_at)}.
            </p>
            {justAccepted && q.accepted_email ? (
              <p>
                We are emailing your <b>service agreement</b> to <b>{q.accepted_email}</b>. Please review it and accept it online from that email.
              </p>
            ) : (
              <p>Our team will call you shortly to schedule the first service.</p>
            )}
            {(q.contact?.name || q.contact?.phone) && (
              <p className="qa-person">
                Your contact: <b>{q.contact.name}</b>
                {q.contact.phone && (
                  <>
                    {" · "}
                    <a href={`tel:${q.contact.phone.replace(/\s/g, "")}`}>{q.contact.phone}</a>
                  </>
                )}
              </p>
            )}
          </section>
        )}
        {(q.state === "WITHDRAWN" || q.state === "EXPIRED") && (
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

        {q.state === "OPEN" && (
          <form className="qa-card qa-form" onSubmit={accept} noValidate>
            <div className="qa-form-head">
              <h2>Confirm your acceptance</h2>
              {!editing && !!(q.customer_contact?.name || q.customer_contact?.designation || q.customer_contact?.gst_number) && (
                <button
                  type="button"
                  className="qa-edit"
                  aria-label="Edit name, designation and GST number"
                  onClick={() => {
                    setEditing(true);
                    nameRef.current?.focus();
                  }}
                >
                  <FiEdit2 aria-hidden="true" /> Edit
                </button>
              )}
            </div>
            <label className="qa-field">
              <span>
                Your name <i>*</i>
              </span>
              <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} readOnly={!editing && !!q.customer_contact?.name} maxLength={120} autoComplete="name" placeholder="Full name" />
            </label>
            <label className="qa-field">
              <span>
                Designation <i>*</i>
              </span>
              <input value={designation} onChange={(e) => setDesignation(e.target.value)} readOnly={!editing && !!q.customer_contact?.designation} maxLength={120} autoComplete="organization-title" placeholder="e.g. Facility Manager" />
            </label>
            <label className="qa-field">
              <span>
                GST number <i>*</i>
              </span>
              <input value={gst} onChange={(e) => setGst(cleanGst(e.target.value))} readOnly={!editing && !!q.customer_contact?.gst_number} autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="15-character GST number" />
            </label>
            <label className="qa-field">
              <span>
                Email <i>*</i>
              </span>
              <input type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={320} autoComplete="email" placeholder="name@company.com" />
              <small className="qa-help">We will email your service agreement here.</small>
            </label>
            <label className={`qa-agree ${agree ? "on" : ""}`}>
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>
                I accept this quotation from Bestserve Pest Management Pvt. Ltd. for <b>{q.client_name}</b>.
              </span>
            </label>
            {!!error && (
              <p className="qa-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="qa-accept" disabled={busy}>
              {busy ? "Accepting..." : (
                <>
                  <FiCheck aria-hidden="true" /> Accept Quotation
                </>
              )}
            </button>
            <p className="qa-secure">
              <FiShield aria-hidden="true" /> Your acceptance is recorded securely with the date and time.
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
