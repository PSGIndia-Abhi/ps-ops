// The customer's pages for the service agreement, opened from the ACCEPT AGREEMENT / NEED MORE INFO
// buttons in the agreement email (sent by itself once they accepted the quotation online):
//   /agreement/accept/<agreementId>?s=<signature>     -> PublicAgreementAccept
//   /agreement/more-info/<agreementId>?s=<signature>  -> PublicAgreementMoreInfo
// No login - the signature in the link is the key (backend utils/quotationAccept.js). The same look
// as the quotation's Accept page. Accepting asks only what is printed in the agreement and may need
// correcting - company name, address and the service start date, all filled in - plus the authorised
// signatory (name and designation, printed in the agreement) and the GST number, and then the final
// copy is emailed and the sales team is told.

import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { FiAlertCircle, FiCalendar, FiCheck, FiFileText, FiMail, FiMessageCircle, FiPhone, FiSend, FiShield } from "react-icons/fi";
import logo from "../../assets/logo.png";
import BrandLoader from "../../components/BrandLoader";
import { API_BASE, safeJson } from "../../api";
import { cleanGst, gstProblem } from "./leadFormHelpers";
import { validPhone } from "./publicPhone";
import "./quoteAccept.css";

const COMPANY_PHONE = "+91 90366 66601";
const COMPANY_EMAIL = "info@bestserve.in";
const MAX_MESSAGE = 1000;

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

async function call(kind, id, sig, options) {
  const res = await fetch(`${API_BASE}/api/crm/public/agreements/${encodeURIComponent(id)}/${kind}?s=${encodeURIComponent(sig || "")}`, {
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

/** Reads the agreement once: [data, setData, loadError]. */
function useAgreement(kind, title) {
  const { id } = useParams();
  const [params] = useSearchParams();
  const sig = params.get("s");
  const [a, setA] = useState(null);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    document.title = `${title} - Bestserve`;
    let alive = true;
    call(kind, id, sig)
      .then((d) => alive && setA(d))
      .catch((err) => alive && setLoadError(err.message));
    return () => {
      alive = false;
    };
  }, [kind, id, sig, title]);
  return { id, sig, a, setA, loadError };
}

function Hero({ a, title }) {
  return (
    <header className="qa-hero">
      <span className="qa-logo">
        <img src={logo} alt="Bestserve" />
      </span>
      {a && (
        <>
          <p className="qa-eyebrow">Service Agreement {a.agreement_number}</p>
          <h1>{title}</h1>
          <p className="qa-lead">Prepared for {a.client_name}</p>
        </>
      )}
    </header>
  );
}

/** Loading / a link that cannot be opened. Null once the agreement is read. */
function Waiting({ a, loadError, title }) {
  if (a) return null;
  return (
    <div className="qa-page">
      <Hero a={a} title={title} />
      <main className="qa-main">
        {loadError ? (
          <section className="qa-card qa-state">
            <span className="qa-state-icon warn">
              <FiAlertCircle />
            </span>
            <h2>This link can&apos;t be opened</h2>
            <p>{loadError}</p>
            <Contact />
          </section>
        ) : (
          <BrandLoader label="Opening your agreement" />
        )}
      </main>
    </div>
  );
}

/** The agreement in short: number, term, services and the monthly charges. */
function Summary({ a }) {
  return (
    <section className="qa-card">
      <div className="qa-meta">
        <span>
          <FiFileText aria-hidden="true" /> {a.agreement_number}
        </span>
        <span>
          <FiCalendar aria-hidden="true" /> {longDate(a.term_start)} – {longDate(a.term_end)}
        </span>
        <span className="qa-tag amc">{a.months} months</span>
      </div>
      {a.services.length > 0 && (
        <ul className="qa-services">
          {a.services.map((name, i) => (
            <li key={`${name}-${i}`}>
              <span className="qa-no">{String(i + 1).padStart(2, "0")}</span>
              <span className="qa-svc">
                <strong>{name}</strong>
              </span>
              <span className="qa-price">
                <small>Included</small>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="qa-total">
        <span>
          Service charges
          <small>All charges are exclusive of GST</small>
        </span>
        <strong>
          {rupees(a.monthly_charge)} <em>+ GST / month</em>
        </strong>
      </div>
    </section>
  );
}

function Withdrawn() {
  return (
    <section className="qa-card qa-state">
      <span className="qa-state-icon warn">
        <FiAlertCircle />
      </span>
      <h2>This agreement has been replaced</h2>
      <p>Please contact us for the latest one.</p>
      <Contact />
    </section>
  );
}

function Footer() {
  return (
    <footer className="qa-foot">
      <strong>Bestserve Pest Management Pvt. Ltd.</strong>
      <Contact />
    </footer>
  );
}

export default function PublicAgreementAccept() {
  const { id, sig, a, setA, loadError } = useAgreement("accept", "Accept agreement");
  const [company, setCompany] = useState("");
  const [address, setAddress] = useState("");
  const [start, setStart] = useState("");
  const [signName, setSignName] = useState("");
  const [signTitle, setSignTitle] = useState("");
  const [gst, setGst] = useState("");
  // The service site: at the address above (ticked) or elsewhere (the site they give prints as the Premises).
  const [sameTicked, setSameTicked] = useState(null);
  const [siteName, setSiteName] = useState(null);
  const [siteAddress, setSiteAddress] = useState(null);
  const [agree, setAgree] = useState(true); // ticked by default; the customer can untick it
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [justAccepted, setJustAccepted] = useState(false);

  // Filled in from the agreement; the customer corrects what is wrong.
  useEffect(() => {
    if (!a?.prefill) return;
    setCompany((v) => v || a.prefill.company_name || "");
    setAddress((v) => v || a.prefill.address || "");
    setStart((v) => v || a.prefill.start_date || "");
    setSignName((v) => v || a.prefill.signatory_name || "");
    setSignTitle((v) => v || a.prefill.signatory_designation || "");
    setGst((v) => v || a.prefill.gst_number || "");
  }, [a]);

  const title = a?.state === "ACCEPTED" ? "Agreement accepted" : "Accept your agreement";
  if (!a) return <Waiting a={a} loadError={loadError} title={title} />;
  // Until they change them: as the agreement has them.
  const sameSite = sameTicked ?? !a.prefill?.site_address;
  const site = { name: siteName ?? (a.prefill?.site_name || ""), address: siteAddress ?? (a.prefill?.site_address || "") };

  async function accept(e) {
    e.preventDefault();
    if (busy) return;
    if (company.trim().length < 2) return setError("Please enter your company name.");
    if (address.trim().length < 5) return setError("Please enter the full address.");
    if (!sameSite && site.address.trim().length < 5) return setError("Please enter the full address of the service site.");
    if (signName.trim().length < 2) return setError("Please enter the name of the authorised signatory.");
    if (signTitle.trim().length < 2) return setError("Please enter the signatory's designation.");
    if (!gst) return setError("Please enter your GST number.");
    if (gstProblem(gst)) return setError(gstProblem(gst));
    if (!start) return setError("Please pick the service start date.");
    if (!agree) return setError("Please tick the box to confirm you accept the agreement.");
    setError("");
    setBusy(true);
    try {
      const d = await call("accept", id, sig, { method: "POST", body: JSON.stringify({
          company_name: company.trim(),
          address: address.trim(),
          start_date: start,
          signatory_name: signName.trim(),
          signatory_designation: signTitle.trim(),
          gst_number: gst,
          same_site: sameSite,
          ...(sameSite ? {} : { site_name: site.name.trim(), site_address: site.address.trim() }),
        }) });
      setA(d);
      setJustAccepted(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="qa-page">
      <Hero a={a} title={title} />
      <main className="qa-main">
        {a.state === "ACCEPTED" && (
          <section className={`qa-card qa-state ${justAccepted ? "pop" : ""}`}>
            <span className="qa-state-icon ok">
              <FiCheck />
            </span>
            <h2>{justAccepted ? `Thank you, ${a.accepted_name}!` : "This agreement is accepted"}</h2>
            <p>
              Accepted by <b>{a.accepted_name}</b>
              {a.accepted_designation ? ` (${a.accepted_designation})` : ""} on {dateTime(a.accepted_at)}.
            </p>
            <p>{justAccepted ? "We are emailing you the final copy. " : ""}Our team will call you shortly to schedule the first service.</p>
            <Person contact={a.contact} />
          </section>
        )}
        {a.state === "WITHDRAWN" && <Withdrawn />}

        <Summary a={a} />

        {a.state === "OPEN" && (
          <form className="qa-card qa-form" onSubmit={accept} noValidate>
            <h2>Confirm the details</h2>
            <label className="qa-field">
              <span>
                Company name <i>*</i>
              </span>
              <input value={company} onChange={(e) => setCompany(e.target.value)} maxLength={150} autoComplete="organization" placeholder="As it should appear on the agreement" />
            </label>
            <label className="qa-field">
              <span>
                Address <i>*</i>
              </span>
              <textarea value={address} onChange={(e) => setAddress(e.target.value)} maxLength={400} autoComplete="street-address" style={{ minHeight: 84 }} placeholder="Registered / office address" />
            </label>
            <label className={`qa-agree qa-site-toggle${sameSite ? " on" : " open"}`}>
              <input type="checkbox" checked={sameSite} onChange={(e) => setSameTicked(e.target.checked)} />
              <span>The service is at this address</span>
            </label>
            {!sameSite && (
              <div className="qa-site">
                <label className="qa-field">
                  <span>Site name</span>
                  <input value={site.name} onChange={(e) => setSiteName(e.target.value)} maxLength={150} placeholder="Branch or building (optional)" />
                </label>
                <label className="qa-field">
                  <span>
                    Service site address <i>*</i>
                  </span>
                  <textarea value={site.address} onChange={(e) => setSiteAddress(e.target.value)} maxLength={400} autoComplete="street-address" style={{ minHeight: 84 }} placeholder="Where the service will be done" />
                  <small className="qa-help">Printed in the agreement as the service premises.</small>
                </label>
              </div>
            )}
            <label className="qa-field">
              <span>
                Authorised signatory <i>*</i>
              </span>
              <input value={signName} onChange={(e) => setSignName(e.target.value)} maxLength={80} autoComplete="name" placeholder="Full name of the person signing" />
              <small className="qa-help">Printed in the agreement as signing for your company.</small>
            </label>
            <label className="qa-field">
              <span>
                Signatory&apos;s designation <i>*</i>
              </span>
              <input value={signTitle} onChange={(e) => setSignTitle(e.target.value)} maxLength={80} autoComplete="organization-title" placeholder="e.g. Director, Facility Manager" />
            </label>
            <label className="qa-field">
              <span>
                GST number <i>*</i>
              </span>
              <input value={gst} onChange={(e) => setGst(cleanGst(e.target.value))} autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="15-character GST number" />
            </label>
            <label className="qa-field">
              <span>
                Service start date <i>*</i>
              </span>
              <input type="date" value={start} min={a.min_start_date} onChange={(e) => setStart(e.target.value)} />
            </label>
            <label className={`qa-agree ${agree ? "on" : ""}`}>
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>
                I{signName.trim() ? <>, <b>{signName.trim()}</b>{signTitle.trim() ? ` (${signTitle.trim()})` : ""},</> : ""} accept this service agreement between <b>{company.trim() || a.client_name}</b> and Bestserve Pest Management Pvt. Ltd., including its terms.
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
                  <FiCheck aria-hidden="true" /> Accept Agreement
                </>
              )}
            </button>
            <p className="qa-secure">
              <FiShield aria-hidden="true" /> Your acceptance is recorded securely with the date and time.
            </p>
          </form>
        )}
        <Footer />
      </main>
    </div>
  );
}

export function PublicAgreementMoreInfo() {
  const { id, sig, a, setA, loadError } = useAgreement("more-info", "Need more info");
  // null = not touched yet: the customer's name / phone from the lead are shown (they may change them)
  const [nameTyped, setName] = useState(null);
  const [phoneTyped, setPhone] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null); // what was sent, for the thank-you card

  const name = nameTyped ?? (a?.customer_contact?.name || a?.signer?.name || "");
  const phone = phoneTyped ?? (a?.customer_contact?.phone || "");

  const title = sent ? "Thank you!" : "Need more information?";
  if (!a) return <Waiting a={a} loadError={loadError} title={title} />;

  async function send(e) {
    e.preventDefault();
    if (busy) return;
    if (name.trim().length < 2) return setError("Please enter your name.");
    if (!validPhone(phone)) return setError("Please enter a valid 10-digit phone number so we can call you back.");
    setError("");
    setBusy(true);
    try {
      const d = await call("more-info", id, sig, { method: "POST", body: JSON.stringify({ name: name.trim(), phone: phone.trim(), message: message.trim() }) });
      setA(d);
      setSent({ name: name.trim(), message: message.trim() });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="qa-page">
      <Hero a={a} title={title} />
      <main className="qa-main">
        {sent && (
          <section className="qa-card qa-state pop">
            <span className="qa-state-icon info">
              <FiCheck />
            </span>
            <h2>Thank you, {sent.name}!</h2>
            <p>We have received your question. Our team will call you shortly.</p>
            {!!sent.message && <p className="qa-quote">{sent.message}</p>}
            <Person contact={a.contact} />
          </section>
        )}
        {!sent && a.state === "ACCEPTED" && (
          <section className="qa-card qa-state">
            <span className="qa-state-icon ok">
              <FiCheck />
            </span>
            <h2>This agreement is already accepted</h2>
            <p>Our team will be in touch with you to schedule the first service. For any question, please call us.</p>
            <Person contact={a.contact} />
            <Contact />
          </section>
        )}
        {!sent && a.state === "WITHDRAWN" && <Withdrawn />}

        <Summary a={a} />

        {!sent && a.state === "OPEN" && (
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
                placeholder="e.g. Can the start date be moved? (optional)"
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
                  <FiSend aria-hidden="true" /> Send Question
                </>
              )}
            </button>
            <p className="qa-secure">
              <FiMessageCircle aria-hidden="true" /> Our team will call you back with the details.
            </p>
          </form>
        )}
        <Footer />
      </main>
    </div>
  );
}
