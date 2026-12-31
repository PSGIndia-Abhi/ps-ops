import { industryLabel } from "./constants";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  FiAlertTriangle,
  FiArrowLeft,
  FiAward,
  FiBell,
  FiBriefcase,
  FiCalendar,
  FiCheck,
  FiClock,
  FiCopy,
  FiEdit2,
  FiFileText,
  FiMail,
  FiMapPin,
  FiMessageCircle,
  FiPhone,
  FiPhoneCall,
  FiPlus,
  FiSend,
  FiSmartphone,
  FiThermometer,
  FiThumbsDown,
  FiUser,
  FiUserCheck,
  FiUsers,
  FiXCircle,
} from "react-icons/fi";
import { LEADS_HOME } from "./access";
import {
  AssignLeadModal,
  CallVerifyModal,
  CancelQuotationModal,
  CloseLeadModal,
  EditConversionModal,
  EditLeadModal,
  FollowUpModal,
  MeetingChangeModal,
  ProviderUpdateModal,
  ScheduleMeetingModal,
  ClosingDateField, SiteTypeName,
  VisitModal,
} from "./dialogs";
import { canSetConversionDate, fetchQuotationPdf, getConversion, getQuotationContent, listQuotations, quotationAccepted, providerName, sendQuotationEmail, setConversionContractType, needsQuotation, setLeadClosingDate, siteArea, todayYmd, useLeadData, userName } from "./leadsApi";
import QuotationBuilder, { PreviewOverlay } from "./QuotationBuilder";
import { downloadQuotationWord } from "./quotationWord";
import { AgreementsTab } from "./Agreements";
import { useToast } from "./hooks";
import { TemperatureBadge, TemperatureHistory } from "./temperature";
import { dateTime, dayLabel, money, stageOf } from "./format";
import { Alert, Badge, Button, Card, Empty, SkeletonRows, StageBadge, Tabs, Who } from "./ui";
import { useViewer, visibleLeads } from "./viewer";
import { ReminderPopup } from "./Reminders";
import { SiteVisitsTab } from "./visits";
import BrandLoader from "../../components/BrandLoader";

const EVENT = {
  CREATED: { icon: <FiPlus />, tone: "info" },
  CALL: { icon: <FiPhoneCall />, tone: "warn" },
  STATUS: { icon: <FiAlertTriangle />, tone: "violet" },
  QUALIFIED: { icon: <FiUserCheck />, tone: "success" },
  REJECTED: { icon: <FiXCircle />, tone: "danger" },
  MEETING: { icon: <FiCalendar />, tone: "info" },
  VISIT: { icon: <FiMapPin />, tone: "teal" },
  QUOTATION: { icon: <FiFileText />, tone: "violet" },
  WON: { icon: <FiAward />, tone: "success" },
  AGREEMENT: { icon: <FiFileText />, tone: "teal" },
  LOST: { icon: <FiThumbsDown />, tone: "danger" },
  TEMPERATURE: { icon: <FiThermometer />, tone: "warn" },
};

/**
 * The lead's journey, the same for everyone who looks at it - the provider who sent it,
 * the telecaller who verifies it, sales and the manager:
 * Submitted -> Verification (genuine or not) -> Meeting -> Site visit -> Quotation -> Outcome.
 */
const JOURNEY = [
  { key: "submitted", label: "Submitted" },
  { key: "verified", label: "Verification" },
  { key: "meeting", label: "Follow-up" },
  { key: "visit", label: "Site Visit" },
  { key: "quotation", label: "Quotation" },
  { key: "closed", label: "Converted" },
];

/** How many steps are complete, and the one now being worked on, for each stage. */
const STAGE_STEP = { NEW: 1, TO_CALL: 1, NEED_MORE_INFO: 1, QUALIFIED: 2, MEETING_SCHEDULED: 3, VISIT_COMPLETED: 4, QUOTATION_SENT: 5, WON: 6 };

/** When each step was reached: from the provider's milestones, or from the lead's own timeline for staff. */
function stepTimes(lead, timeline) {
  if (lead.milestones) return lead.milestones;
  const first = (test) => timeline.find(test);
  const at = (a) => (a ? { at: a.at, by: a.by } : undefined);
  // Converted: the conversion date (the MD / PA may have backdated it), not when it was entered.
  // Entered on another day -> only that day is shown (no time of day is known for it).
  const won = at(first((a) => a.type === "WON"));
  const closed =
    lead.stage === "WON" && lead.convertedOn && (!won?.at || String(won.at).slice(0, 10) !== lead.convertedOn)
      ? { at: `${lead.convertedOn}T12:00:00`, by: won?.by, dayOnly: true }
      : at(first((a) => a.type === "WON" || a.type === "LOST"));
  return {
    submitted: at(first((a) => a.type === "CREATED")) || { at: lead.createdAt },
    verified: at(first((a) => a.type === "QUALIFIED" || a.type === "REJECTED")),
    meeting: at(first((a) => a.type === "MEETING")),
    visit: at(first((a) => a.type === "VISIT" && a.text.startsWith("Site visit completed"))),
    quotation: at(first((a) => a.type === "QUOTATION")),
    closed,
  };
}

function Journey({ lead, timeline, showWho }) {
  const times = stepTimes(lead, timeline);
  const when = (key) => {
    const t = times[key];
    if (!t) return null;
    return typeof t === "string" ? { at: t } : t;
  };

  // Each step is done, now (being worked on), failed (where the lead stopped) or still to come.
  let done = STAGE_STEP[lead.stage] ?? 1;
  let failedAt = -1;
  if (lead.stage === "NOT_GENUINE") failedAt = 1;
  if (lead.stage === "LOST") {
    // Lost after the furthest step it had reached; the steps it never got to stay grey.
    const reached = ["quotation", "visit", "meeting", "verified"].findIndex((k) => when(k));
    done = reached === -1 ? 2 : 5 - reached;
    failedAt = JOURNEY.length - 1;
  }
  const state = (i) => (i === failedAt ? "fail" : i < done && !(failedAt >= 0 && i >= failedAt) ? "done" : i === done && failedAt < 0 ? "now" : "");

  const NOW_TEXT = { NEW: "Waiting for a call", TO_CALL: "Being verified", NEED_MORE_INFO: "More information needed" };
  const NEXT_TEXT = { meeting: "To be scheduled", visit: "Visit pending", quotation: "Quotation pending", closed: "Awaiting decision" };
  const caption = (step, i) => {
    const st = state(i);
    if (st === "fail") return lead.stage === "NOT_GENUINE" ? "Not genuine" : "Lost";
    if (st === "now") return i === 1 ? NOW_TEXT[lead.stage] || "In progress" : NEXT_TEXT[step.key];
    const t = when(step.key);
    if (st === "done" && t?.at) return `${t.dayOnly ? dayLabel(t.at) : dateTime(t.at)}${showWho && t.by ? ` · ${t.by}` : ""}`;
    if (st === "done") return i === 1 ? "Genuine" : "Done";
    return "";
  };

  return (
    <div className="lm-steps" aria-label={`Progress: ${stageOf(lead.stage).label}`}>
      {JOURNEY.map((step, i) => {
        const st = state(i);
        const label = i === JOURNEY.length - 1 && lead.stage === "LOST" ? "Outcome" : step.label;
        return (
          <div key={step.key} className={`lm-step${st ? ` ${st}` : ""}`} style={{ "--i": i }}>
            <span className="lm-step-dot">{st === "done" ? <FiCheck /> : st === "fail" ? <FiXCircle /> : i + 1}</span>
            <span className="lm-step-label">{label}</span>
            {!!caption(step, i) && <small className="lm-step-sub">{caption(step, i)}</small>}
          </div>
        );
      })}
    </div>
  );
}

/**
 * A lead's quotations: what has been sent, each one's PDF, and the button to create another.
 * A standing quotation made with Create Quotation can be revised (a new, revised quotation from its details)
 * or edited (a new one that replaces it - the old one stays, marked Cancelled).
 */
function QuotationsTab({ lead, canAdd, onBuild, onReopen, canCancel, canEdit = canCancel, refreshKey }) {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [opening, setOpening] = useState(null);
  const [viewing, setViewing] = useState(null); // { url, fileName } of the PDF on screen
  const [wording, setWording] = useState(null); // quotation id whose Word file is being made
  const [mailing, setMailing] = useState(null); // quotation id whose email is being sent

  // The lead's history grows with every upload or cancellation, which is what brings the change in.
  useEffect(() => {
    let alive = true;
    listQuotations(lead.id)
      .then((list) => alive && (setRows(list), setError("")))
      .catch((err) => alive && setError(err.message || "Could not load quotations."));
    return () => {
      alive = false;
    };
  }, [lead.id, lead.updatedAt, refreshKey]);

  // Email: the server sends the designed quotation email to the lead straight away, from
  // info@bestserve.in with the quotation PDF attached (the company profile is a link), and the signed-in
  // user in CC. Nothing opens in the browser. The send is logged in the lead's history, so everyone
  // sees "Emailed <when> by <who>"; Resend sends it again straight away.
  async function email(q) {
    if (mailing) return;
    setMailing(q.id);
    try {
      const sent = await sendQuotationEmail(lead.id, q.id);
      // Shown straight away; the list read back from the server says the same from now on.
      setRows((list) => list?.map((r) => (r.id === q.id ? { ...r, emailedAt: sent.emailedAt || new Date().toISOString(), emailedBy: sent.emailedBy } : r)));
      toast(`Quotation emailed to ${sent.to.join(", ")}.${sent.cc.length ? " A copy was sent to you." : ""}`);
    } catch (err) {
      toast(err.message || "Could not send the email. Try again.", true);
    } finally {
      setMailing(null);
    }
  }

  // The quotation as an editable Word file, made from its saved details (same layout as the PDF).
  async function word(q) {
    setWording(q.id);
    try {
      const content = await getQuotationContent(lead.id, q.id);
      await downloadQuotationWord(content, { number: q.number, sentAt: q.sentAt, leadNumber: lead.number, fileName: q.fileName, acceptUrl: q.acceptUrl, infoUrl: q.infoUrl });
    } catch (err) {
      toast(err.message || "Could not make the Word file.", true);
    } finally {
      setWording(null);
    }
  }

  async function open(q) {
    setOpening(q.id);
    try {
      const url = await fetchQuotationPdf(lead.id, q.id);
      setViewing({ url, fileName: q.fileName });
    } catch (err) {
      toast(err.message || "Could not open the quotation.", true);
    } finally {
      setOpening(null);
    }
  }

  // Built from the quotation master.
  const add = canAdd && (
    <Button icon={<FiFileText />} onClick={onBuild}>
      Create Quotation
    </Button>
  );

  if (error) return <Empty title="Could not load quotations" text={error} icon={<FiFileText />} />;
  if (!rows) return <BrandLoader variant="compact" label="Loading quotations" />;
  if (rows.length === 0) {
    return <Empty title="No quotations yet" text={canAdd ? "Create the quotation from the services the customer wants." : "A quotation appears here once the sales team sends one."} icon={<FiFileText />} action={add} />;
  }

  return (
    <>
      {add && <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 14 }}>{add}</div>}
      <div className="lm-table-wrap" style={{ margin: "0 -20px -20px" }}>
        <table className="lm-table">
          <thead>
            <tr>
              <th>Client</th>
              <th>Type</th>
              <th>Amount</th>
              <th>Sent</th>
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {rows.map((q, i) => (
              <tr key={q.id} style={{ "--i": i, cursor: "default", opacity: q.status === "CANCELLED" ? 0.6 : 1 }}>
                <td>
                  <strong style={q.status === "CANCELLED" ? { textDecoration: "line-through" } : undefined}>{q.clientName || lead.company || lead.contact}</strong>
                </td>
                <td>
                  {q.contractType === "AMC" ? <Badge tone="info">AMC</Badge> : q.contractType === "ONE_TIME" ? <Badge tone="teal">One-time</Badge> : <span className="muted">-</span>}
                  {q.revised && (
                    <>
                      {" "}
                      <Badge tone="warn">Revised</Badge>
                    </>
                  )}
                </td>
                <td className="num">{money(q.total)}</td>
                <td className="muted">{dateTime(q.sentAt)}</td>
                <td>
                  {q.status === "CANCELLED" ? (
                    <Badge tone="neutral">Cancelled</Badge>
                  ) : q.acceptedAt ? (
                    <Badge tone="success">
                      <FiCheck aria-hidden="true" /> Accepted
                    </Badge>
                  ) : q.infoRequestedAt ? (
                    <Badge tone="warn">
                      <FiMessageCircle aria-hidden="true" /> Needs more info
                    </Badge>
                  ) : (
                    <Badge tone="violet">{q.status === "SENT" ? "Sent" : q.status}</Badge>
                  )}
                  {/* The customer tapped NEED MORE INFO in the PDF and sent this (not shown once accepted or cancelled). */}
                  {!!q.infoRequestedAt && !q.acceptedAt && q.status !== "CANCELLED" && (
                    <div className="muted" style={{ marginTop: 6, fontSize: 12, maxWidth: 260 }}>
                      <div style={{ whiteSpace: "nowrap" }}>
                        Asked by {q.infoRequestName} · {dateTime(q.infoRequestedAt)}
                      </div>
                      {!!q.infoRequestMessage && <div style={{ marginTop: 3, color: "var(--lm-text, #1f2937)", whiteSpace: "pre-wrap" }}>&ldquo;{q.infoRequestMessage}&rdquo;</div>}
                    </div>
                  )}
                  {/* Accepted by the customer on the online Accept page (button in the PDF / email). */}
                  {!!q.acceptedAt && (
                    <div className="muted" style={{ marginTop: 6, fontSize: 12, whiteSpace: "nowrap" }} title={q.acceptedDesignation || undefined}>
                      By {q.acceptedName}
                      {q.acceptedDesignation ? ` (${q.acceptedDesignation})` : ""} · {dateTime(q.acceptedAt)}
                      {!!q.acceptedGst && <div style={{ marginTop: 3 }}>GST number: {q.acceptedGst}</div>}
                    </div>
                  )}
                  {/* Emailed to the client from the app - from the lead's history, the same for everyone. */}
                  {!!q.emailedAt && (
                    <div className="muted" style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 6, fontSize: 12, whiteSpace: "nowrap" }} title={q.emailedBy ? `Emailed by ${q.emailedBy}` : undefined}>
                      <FiMail aria-hidden="true" style={{ color: "var(--lm-success, #16a34a)" }} />
                      Emailed {dateTime(q.emailedAt)}
                      {q.emailedBy ? ` · ${q.emailedBy}` : ""}
                    </div>
                  )}
                </td>
                <td style={{ textAlign: "right" }}>
                  <span style={{ display: "inline-flex", gap: 8, justifyContent: "flex-end" }}>
                    {q.hasPdf ? (
                      <>
                        <Button size="sm" variant="ghost" icon={<FiFileText />} busy={opening === q.id} onClick={() => open(q)}>
                          View PDF
                        </Button>
                        {/* Only quotations made with Create Quotation have the details a Word file is made from. */}
                        {q.hasContent && (
                          <Button size="sm" variant="ghost" icon={<FiFileText />} busy={wording === q.id} onClick={() => word(q)}>
                            Download Word
                          </Button>
                        )}
                        {/* Email it to the client; one already emailed shows Resend (sends again straight away). */}
                        {q.status !== "CANCELLED" && (
                          <Button
                            size="sm"
                            variant={q.emailedAt ? "ghost" : undefined}
                            icon={<FiMail />}
                            busy={mailing === q.id}
                            disabled={!!mailing}
                            onClick={() => email(q)}
                          >
                            {mailing === q.id ? "Sending..." : q.emailedAt ? "Resend" : "Email"}
                          </Button>
                        )}
                      </>
                    ) : (
                      <span className="muted">No PDF</span>
                    )}
                    {q.status !== "CANCELLED" && q.hasContent && canAdd && canEdit?.(q) && (
                      <Button size="sm" variant="ghost" icon={<FiEdit2 />} onClick={() => onReopen(q, "edit")}>
                        Edit
                      </Button>
                    )}
                    {q.status !== "CANCELLED" && q.hasContent && canAdd && (
                      <Button size="sm" variant="ghost" icon={<FiCopy />} onClick={() => onReopen(q, "duplicate")}>
                        Revise
                      </Button>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {viewing && (
        <PreviewOverlay
          url={viewing.url}
          fileName={viewing.fileName}
          title={viewing.fileName}
          onClose={() => {
            URL.revokeObjectURL(viewing.url);
            setViewing(null);
          }}
        />
      )}
    </>
  );
}

/** The customer record a converted lead became (GET /leads/{id}/conversion). */
/**
 * A customer converted before One-time / AMC was asked at conversion: the sales manager sets it once,
 * so the customer counts in the right tab of the target card.
 */
function SetContractType({ lead }) {
  const toast = useToast();
  const [asking, setAsking] = useState(null); // "ONE_TIME" | "AMC"
  const [busy, setBusy] = useState(false);
  // An existing customer (Existing > Customer) is not counted in targets, so One-time / AMC is not asked.
  const [existing, setExisting] = useState(null);
  useEffect(() => {
    let alive = true;
    getConversion(lead.id)
      .then((c) => alive && setExisting(!!c?.existingCustomer))
      .catch(() => alive && setExisting(false));
    return () => {
      alive = false;
    };
  }, [lead.id]);
  const label = (k) => (k === "AMC" ? "AMC" : "One-time");

  async function save(close) {
    setBusy(true);
    try {
      await setConversionContractType(lead.id, asking);
      toast(`${lead.company} set as ${label(asking)}`);
      close();
    } catch (err) {
      toast(err.message || "Could not save.", true);
      setBusy(false);
    }
  }

  const pill = { border: 0, borderRadius: 999, padding: "7px 16px", fontWeight: 700, fontSize: 13, cursor: "pointer", background: "#fff", color: "var(--lm-navy)" };
  if (existing !== false) return null;
  return (
    <div className="lm-stop" style={{ flexWrap: "wrap" }}>
      <FiAlertTriangle />
      <span style={{ flex: 1, minWidth: 220 }}>One-time or AMC is not set for this customer (converted before it was asked).</span>
      <span style={{ display: "inline-flex", gap: 8 }}>
        <button type="button" style={pill} onClick={() => setAsking("ONE_TIME")}>
          One-time
        </button>
        <button type="button" style={pill} onClick={() => setAsking("AMC")}>
          AMC
        </button>
      </span>
      {asking && (
        <Alert
          icon={<FiCheck />}
          title={`Set ${lead.company} as ${label(asking)}?`}
          onClose={() => {
            setAsking(null);
            setBusy(false);
          }}
          actions={(close) => (
            <>
              <Button variant="ghost" onClick={close} disabled={busy}>
                Back
              </Button>
              <Button busy={busy} onClick={() => save(close)}>
                Set {label(asking)}
              </Button>
            </>
          )}
        >
          It counts in the {label(asking)} tab of the sales target from now on. It cannot be changed afterwards.
        </Alert>
      )}
    </div>
  );
}

function ConversionCard({ lead, isAdmin, canPerson }) {
  const leadId = lead.id;
  const [state, setState] = useState({ leadId: null, data: null, error: "" });
  const [editing, setEditing] = useState(false);
  const [reload, setReload] = useState(0);
  // The Managing Director / Personal Assistant change the date; the heads of sales the person.
  const canDate = canSetConversionDate();

  useEffect(() => {
    let alive = true;
    getConversion(leadId)
      .then((data) => alive && setState({ leadId, data, error: "" }))
      .catch((err) => alive && setState({ leadId, data: null, error: err.message || "Could not load the customer." }));
    return () => {
      alive = false;
    };
  }, [leadId, reload]);

  if (state.leadId !== leadId || (!state.data && !state.error)) return null;
  const c = state.data;
  // Entered on another day than the conversion date = backdated.
  const backdated = c && c.recordedAt && c.convertedAt && c.recordedAt.slice(0, 10) !== c.convertedAt.slice(0, 10);

  return (
    <div className="lm-stop">
      <FiAward />
      {state.error ? (
        state.error
      ) : (
        <span>
          {c.existingCustomer ? "Existing customer" : c.companyId ? "Customer created" : "Converted to customer"}: <b>{c.companyName}</b>
          {c.companyId ? ` (${c.companyId})` : ""}
          {c.convertedBy ? ` ${c.existingCustomer ? "added by" : "by"} ${c.convertedBy}` : ""}
          {c.convertedAt ? (backdated ? `, converted on ${dayLabel(c.convertedAt)} (entered ${dateTime(c.recordedAt)})` : `, ${dateTime(c.convertedAt)}`) : ""}
          {c.existingCustomer ? " - not counted as a new sale" : c.creditedToName ? ` - counts for ${c.creditedToName}` : ""}
          {c.notes && !c.existingCustomer ? ` - ${c.notes}` : ""}
          {isAdmin && c.companyId && (
            <>
              {" "}
              <Link to="/admin/companies" style={{ color: "inherit", textDecoration: "underline" }}>
                Open Companies
              </Link>
            </>
          )}
          {(canDate || canPerson) && (
            <>
              {" "}
              <button
                type="button"
                onClick={() => setEditing(true)}
                style={{ border: 0, background: "none", padding: 0, color: "inherit", textDecoration: "underline", cursor: "pointer", font: "inherit", fontWeight: 700 }}
              >
                Edit conversion
              </button>
            </>
          )}
        </span>
      )}
      {editing && c && (
        <EditConversionModal
          lead={lead}
          conversion={c}
          canDate={canDate}
          canPerson={canPerson}
          onClose={() => setEditing(false)}
          onSaved={() => setReload((n) => n + 1)}
        />
      )}
    </div>
  );
}

/** Gmail's compose window, addressed to `email`. */
const gmailTo = (email) => `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}`;

/** Calls and WhatsApp messages go out from the Android app, so the web only says so. */
function PhonePopup({ lead, kind, onClose }) {
  const toast = useToast();
  const whatsapp = kind === "whatsapp";

  async function copy(close) {
    try {
      await navigator.clipboard.writeText(lead.phone);
      toast("Number copied");
      close();
    } catch {
      toast("Could not copy the number.", true);
    }
  }

  return (
    <Alert
      icon={whatsapp ? <FiMessageCircle /> : <FiSmartphone />}
      tone={whatsapp ? "success" : "info"}
      title={whatsapp ? "WhatsApp from the Android app" : "Call from the Android app"}
      onClose={onClose}
      actions={(close) => (
        <>
          <Button variant="ghost" icon={<FiCopy />} onClick={() => copy(close)}>
            Copy Number
          </Button>
          <Button onClick={close}>OK</Button>
        </>
      )}
    >
      <p>
        Please use the BestServe Android app to {whatsapp ? "message" : "call"} <b>{lead.contact || lead.company}</b>.
      </p>
      <p>
        <b>{lead.phone}</b>
      </p>
    </Alert>
  );
}

/** One labelled value in a details section; a dash when there is nothing to show. */
function Info({ label, children }) {
  const empty = children === null || children === undefined || children === "";
  return (
    <div className="lm-info-row">
      <span>{label}</span>
      <div className={empty ? "muted" : ""}>{empty ? "-" : children}</div>
    </div>
  );
}

function InfoSection({ icon, title, children, wide }) {
  return (
    <section className={`lm-info${wide ? " wide" : ""}`}>
      <h4>
        <span className="lm-info-icon">{icon}</span>
        {title}
      </h4>
      <div>{children}</div>
    </section>
  );
}

/** A person on the lead, with their avatar - or a quiet note when nobody has been given it yet. */
function Person({ id, empty }) {
  const name = userName(id);
  return name ? <Who name={name} size={28} /> : <span className="muted">{empty}</span>;
}

/**
 * The expected closing date of an open lead, and the way back for a Cold one: a new date starts its
 * Hot / Warm / Cold again, and near enough it can have a quotation.
 */
function ClosingDateCard({ lead, canChange, onWarm }) {
  const toast = useToast();
  const cold = lead.temperature === "COLD";
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const open = canChange && (cold || editing);
  const pretty = lead.closingDate ? new Date(`${lead.closingDate}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";

  async function save() {
    if (busy) return;
    if (!date || date < todayYmd()) return setError(date ? "The closing date must be today or later." : "Pick the new closing date.");
    setBusy(true);
    try {
      const now = await setLeadClosingDate(lead.id, date);
      setEditing(false);
      setDate("");
      setError("");
      toast(now === "COLD" ? "Closing date saved. It is still far away, so the lead stays Cold." : `The lead is ${now === "HOT" ? "Hot" : "Warm"} now - the quotation can be made.`);
      // Warm or Hot and still without services (it was Cold): the lead's form opens to complete it.
      if (now && now !== "COLD" && !lead.services?.length) onWarm?.(now);
    } catch (err) {
      setError(err.message || "Could not save the closing date.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card index={1} className="lm-detail">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <strong>Expected closing date: {pretty || "Not added"}</strong>
        </div>
        <span style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {canChange && !cold && !editing && <Button size="sm" variant="ghost" icon={<FiCalendar />} onClick={() => setEditing(true)}>{pretty ? "Change" : "Add"}</Button>}
        </span>
      </div>
      {open && (
        <div style={{ marginTop: 14, display: "grid", gap: 12, maxWidth: 420 }}>
          <ClosingDateField value={date} error={error} onChange={(e) => (setDate(e.target.value), setError(""))} />
          <span style={{ display: "flex", gap: 10 }}>
            <Button size="sm" busy={busy} onClick={save}>Save closing date</Button>
            {!cold && <Button size="sm" variant="ghost" disabled={busy} onClick={() => (setEditing(false), setError(""))}>Cancel</Button>}
          </span>
        </div>
      )}
    </Card>
  );
}

/** "500 sq ft" for the site; an older lead with a different one per service: "Cockroach: 500 sq ft, ...". */
function areaText({ serviceAreas, services, serviceNames }) {
  const show = (n) => `${Number(n).toLocaleString("en-IN")} sq ft`;
  const typed = Object.entries(serviceAreas).filter(([, n]) => Number(n) > 0);
  if (new Set(typed.map(([, n]) => Number(n))).size <= 1 || services.length !== serviceNames.length) return show(siteArea(serviceAreas));
  return typed.map(([id, n]) => (services.includes(id) ? `${serviceNames[services.indexOf(id)]}: ${show(n)}` : show(n))).join(", ");
}

/** The Details tab: the lead's facts grouped the way people look for them. */
function DetailsPanel({ lead, provider, onCall }) {
  return (
    <div className="lm-info-grid">
      <InfoSection icon={<FiUser />} title="Contact">
        <Info label="Contact person">{lead.contact}</Info>
        {!!lead.designation && <Info label="Designation">{lead.designation}</Info>}
        {!!lead.gstNumber && <Info label="GST number">{lead.gstNumber}</Info>}
        <Info label="Phone">
          {lead.phone ? (
            provider ? (
              lead.phone
            ) : (
              <button type="button" className="lm-link" onClick={onCall}>
                {lead.phone}
              </button>
            )
          ) : null}
        </Info>
        <Info label="Alternate phone">{lead.altPhone}</Info>
        <Info label="Email">
          {lead.email ? (
            <a className="lm-link" href={gmailTo(lead.email)} target="_blank" rel="noreferrer">
              {lead.email}
            </a>
          ) : null}
        </Info>
      </InfoSection>

      <InfoSection icon={<FiBriefcase />} title="Requirement">
        <Info label="Source of lead">{lead.source || "Not added"}</Info>
        {!!lead.referenceBy && <Info label="Referred by">{lead.referenceBy}</Info>}
        <Info label="Segment">{industryLabel(lead.industry) || "Not added"}</Info>
        {!!lead.siteType && <Info label="Site type"><SiteTypeName code={lead.siteType} /></Info>}
        {Number(lead.manpower) > 0 && <Info label="Manpower needed">{lead.manpower}</Info>}
        {!!siteArea(lead.serviceAreas) && <Info label="Area">{areaText(lead)}</Info>}
        <Info label="Services">{lead.serviceNames.join(", ") || "Not added"}</Info>
        <Info label="Address">{lead.address}</Info>
        {!!lead.execAddress && lead.execAddress !== lead.address && (
          <Info label="Executive location">{lead.execAddress}</Info>
        )}
        <Info label="Pincode">{lead.pincode || "Not added"}</Info>
        <Info label="Remarks">
          <span style={{ whiteSpace: "pre-line" }}>{lead.requirement}</span>
        </Info>
      </InfoSection>

      {!provider && (lead.competitorName || lead.competitorAmount || lead.competitorEnd || lead.competitorNotes) && (
        <InfoSection icon={<FiUsers />} title="Competitor">
          <Info label="Current service provider">{lead.competitorName}</Info>
          <Info label="Their price">{lead.competitorAmount ? money(Number(lead.competitorAmount)) : ""}</Info>
          <Info label="Contract ends on">{lead.competitorEnd ? new Date(`${lead.competitorEnd}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : ""}</Info>
          <Info label="Notes">
            <span style={{ whiteSpace: "pre-line" }}>{lead.competitorNotes}</span>
          </Info>
        </InfoSection>
      )}

      {provider ? (
        // The provider sees what they sent, never how the lead is progressing.
        <InfoSection icon={<FiClock />} title="Submission">
          <Info label="Submitted">{dateTime(lead.createdAt)}</Info>
        </InfoSection>
      ) : (
        <>
          <InfoSection icon={<FiUsers />} title="Team">
            <Info label="Lead provider">{lead.providerId ? providerName(lead.providerId) : "Internal lead"}</Info>
            <Info label="Telecaller">
              <Person id={lead.telecallerId} empty="Not picked up yet" />
            </Info>
            <Info label="Sales person">
              <Person id={lead.salesId} empty="Not assigned yet" />
            </Info>
            <Info label="Created by">
              <Person id={lead.createdBy} empty="-" />
            </Info>
          </InfoSection>

          <InfoSection icon={<FiClock />} title="Status & Dates">
            <Info label="Stage">
              <StageBadge stage={lead.stage} />
            </Info>
            <Info label="Priority">
              <Badge tone={lead.priority === "HIGH" ? "danger" : "neutral"} plain>
                {lead.priority === "HIGH" ? "High" : "Normal"}
              </Badge>
            </Info>
            <Info label="Next call back">{lead.nextFollowUpAt ? dateTime(lead.nextFollowUpAt) : null}</Info>
            <Info label="Created">{dateTime(lead.createdAt)}</Info>
            <Info label="Last updated">{dateTime(lead.updatedAt)}</Info>
          </InfoSection>
        </>
      )}
    </div>
  );
}

/** While the leads load: the hero, the tab bar and a few rows, shaped like the page. */
function LeadDetailSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading lead">
      <div className="lm-skel" style={{ width: 70, height: 16, margin: "4px 0 16px" }} />
      <section className="lm-hero lm-hero-skel">
        <div style={{ display: "flex", gap: 8 }}>
          <div className="lm-skel" style={{ width: 96, height: 26, borderRadius: 999 }} />
          <div className="lm-skel" style={{ width: 74, height: 26, borderRadius: 999 }} />
        </div>
        <div className="lm-skel" style={{ width: "42%", height: 30, marginTop: 14 }} />
        <div className="lm-skel" style={{ width: "58%", height: 16, marginTop: 12 }} />
        <div style={{ display: "flex", gap: 10, marginTop: 22 }}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="lm-skel" style={{ width: 110, height: 38 }} />
          ))}
        </div>
        <div className="lm-skel" style={{ height: 64, marginTop: 22 }} />
      </section>
      <Card flush index={1} className="lm-detail lm-lead-tabs">
        <div className="lm-tabs">
          {[86, 104, 92, 84].map((w, i) => (
            <div key={i} className="lm-skel" style={{ width: w, height: 34, borderRadius: 10 }} />
          ))}
        </div>
        <SkeletonRows rows={5} />
      </Card>
    </div>
  );
}

export default function LeadDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const viewer = useViewer();
  const { persona } = viewer;
  const { ready, leads, activities, meetings, me } = useLeadData();
  const [tab, setTab] = useState("details");
  const [dialog, setDialog] = useState(null); // "call" | "meeting" | "edit" | "won" | "lost" | { visit | move | cancel: meeting }

  // A lead outside what this person may see is treated exactly like one that does not exist.
  const lead = useMemo(() => visibleLeads(leads, viewer).find((l) => l.id === id), [leads, viewer, id]);
  const timeline = useMemo(() => activities.filter((a) => a.leadId === id).sort((a, b) => new Date(a.at) - new Date(b.at)), [activities, id]);
  const leadMeetings = useMemo(() => meetings.filter((m) => m.leadId === id).sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt)), [meetings, id]);

  // Still loading (e.g. the page was refreshed): the page's shape, not "Lead not found".
  if (!lead && !ready) return <LeadDetailSkeleton />;

  if (!lead) {
    return (
      <Card>
        <Empty
          title="Lead not found"
          text="It may have been removed, or it is not one of your leads."
          action={
            <Link className="lm-link" to={`${LEADS_HOME}/all`}>
              Back to leads
            </Link>
          }
        />
      </Card>
    );
  }

  const provider = persona === "lead_provider";
  const canVerify = persona === "telecaller" || persona === "sales_manager";
  const canSell = persona === "sales" || persona === "sales_manager";
  const stopped = lead.stage === "NOT_GENUINE" || lead.stage === "LOST";
  const openMeeting = leadMeetings.find((m) => m.status !== "COMPLETED");
  const closed = stopped || lead.stage === "WON";

  // The server's own rules, so a button is only offered when pressing it can work:
  // a lead is managed by an admin, whoever manages leads, or anyone on it (creator, telecaller, sales);
  // only the meeting's own sales person (or an admin) records its outcome; converting needs its own permission.
  const myId = String(me?.id || "");
  const canManage = !provider && (viewer.canPick || !!me?.canManage || [lead.createdBy, lead.telecallerId, lead.salesId].some((uid) => uid && String(uid) === myId));
  const myOpenMeeting = leadMeetings.find((m) => m.status !== "COMPLETED" && (viewer.canPick || String(m.salesId) === myId));
  const canConvert = viewer.canPick || !!me?.canConvert;
  const seesAgreements = viewer.canPick || !!me?.canManage;
  // The heads of sales (sales manager, Managing Director, Personal Assistant, admin) can still quote for
  // and edit a lead after it became a customer; the server checks the same.
  const isHead = persona === "sales_manager" || viewer.canPick;
  const headOnCustomer = isHead && lead.stage === "WON";

  // Cold: no quotation until a nearer closing date is given (the server refuses it too).
  const cold = !closed && lead.temperature === "COLD";
  const canQuote = (canSell && canManage && !closed && !cold) || headOnCustomer;
  // Straight from the lead form of a lead closing soon: its quotation opens by itself (it can be closed).
  const mustQuote = !!location.state?.mustQuote && canQuote && needsQuotation(lead);

  // The provider sees only the lead's details: its activity would tell them its status.
  const events = provider ? [] : timeline;

  const tabs = provider
    ? [{ key: "details", label: "Details" }]
    : [
        { key: "details", label: "Details" },
        { key: "quotations", label: "Quotations" },
        // A customer's service agreements - sales managers only (sales executives never see them).
        // Also before it is won, once an agreement went out online (the customer accepted the quotation).
        ...((lead.stage === "WON" || lead.agreementStatus) && seesAgreements ? [{ key: "agreements", label: "Agreements" }] : []),
        { key: "activity", label: "Activities", count: events.length },
        { key: "meetings", label: "Site Visits", count: leadMeetings.length },
      ];

  // Back to wherever the lead was opened from; a page opened directly goes to the lead list.
  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate(`${LEADS_HOME}/all`));

  return (
    <>
      <button type="button" className="lm-crumb" onClick={back}>
        <FiArrowLeft /> Back
      </button>

      <section className={`lm-hero${!provider && lead.contractType ? " tagged" : ""}`}>
        {/* One-time or AMC, from the latest quotation */}
        {!provider && lead.contractType && (
          <span className={`lm-contract-tag ${lead.contractType === "AMC" ? "amc" : "once"}`} title={lead.contractType === "AMC" ? "AMC contract (latest quotation)" : "One-time service (latest quotation)"}>
            <i />
            {lead.contractType === "AMC" ? "AMC" : "One-time"}
          </span>
        )}
        <div className="lm-hero-top">
          <div>
            {!provider && (
              <div className="lm-hero-badges">
                <StageBadge stage={lead.stage} accepted={quotationAccepted(lead)} agreement={lead.agreementStatus} />
                {/* Hot / Warm / Cold: click for when it was marked and when it cooled; "?" for what they mean. */}
                <TemperatureBadge lead={lead} history={timeline} />
              </div>
            )}
            <h1 style={{ marginTop: provider ? 0 : 10 }}>{lead.company}</h1>
            <div className="lm-hero-meta">
              <span>
                <FiPhone /> {lead.contact} · {lead.phone}
              </span>
              <span>
                <FiMapPin /> {lead.area || lead.address}
              </span>
            </div>
          </div>
          {/* The approximate quote is no longer asked for; a converted lead shows what the deal closed at. */}
          {!provider && lead.stage === "WON" && lead.quote > 0 && (
            <div className="lm-hero-quote">
              <small>Deal value</small>
              <strong>{money(lead.quote)}</strong>
            </div>
          )}
        </div>

        {!provider && (
          <div className="lm-hero-actions">
            <button type="button" onClick={() => setDialog({ phone: "call" })}>
              <FiPhone /> Call
            </button>
            <button type="button" onClick={() => setDialog({ phone: "whatsapp" })}>
              <FiMessageCircle /> WhatsApp
            </button>
            {!!lead.email && (
              <a href={gmailTo(lead.email)} target="_blank" rel="noreferrer">
                <FiMail /> Email
              </a>
            )}
            <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lead.address)}`} target="_blank" rel="noreferrer">
              <FiMapPin /> Directions
            </a>
          </div>
        )}

        {/* The provider never learns how their lead is progressing. */}
        {!provider && <Journey lead={lead} timeline={timeline} showWho />}

        {stopped && !provider && (
          <div className="lm-stop">
            <FiXCircle />
            {lead.stage === "NOT_GENUINE" ? "Not genuine" : "Lost"}
            {lead.reason ? ` - ${lead.reason}` : ""}
          </div>
        )}

        {lead.stage === "WON" && !provider && <ConversionCard lead={lead} isAdmin={viewer.canPick} canPerson={isHead} />}
        {lead.stage === "WON" && !lead.contractType && seesAgreements && <SetContractType lead={lead} />}
      </section>

      {!provider && !closed && <ClosingDateCard lead={lead} canChange={canManage} onWarm={(now) => setDialog({ complete: now })} />}

      {!provider && !closed && (
        <div className="lm-head-actions" style={{ margin: "18px 0 0" }}>
          {canVerify && ["NEW", "TO_CALL", "NEED_MORE_INFO"].includes(lead.stage) && (
            <Button icon={<FiPhoneCall />} onClick={() => setDialog("call")}>
              Call &amp; Verify
            </Button>
          )}
          {(((canVerify || (canSell && canManage)) && lead.stage === "QUALIFIED") || (canManage && lead.stage === "MEETING_SCHEDULED" && !openMeeting)) && (
            // A verified lead: the telecaller / manager books it, and so does the sales executive on a
            // lead of their own (their own leads start verified, with no telecaller in between).
            // The second case: the only meeting was cancelled, so the lead needs a new one.
            <Button icon={<FiCalendar />} onClick={() => setDialog("meeting")}>
              Schedule Follow-up
            </Button>
          )}
          {canSell && myOpenMeeting && (
            <Button icon={<FiMapPin />} onClick={() => setDialog({ visit: myOpenMeeting })}>
              Update After Visit
            </Button>
          )}
          {canSell && ["VISIT_COMPLETED", "QUOTATION_SENT"].includes(lead.stage) && (
            <>
              {canConvert && (
                <Button variant="success" icon={<FiAward />} onClick={() => setDialog("won")}>
                  Convert to Customer
                </Button>
              )}
              {/* One open meeting per lead: another is set once this one is done or cancelled. */}
              {!openMeeting && (
                <Button variant="ghost" icon={<FiCalendar />} onClick={() => setDialog("meeting")}>
                  Schedule Another Follow-up
                </Button>
              )}
            </>
          )}
          {canSell && ["MEETING_SCHEDULED", "VISIT_COMPLETED", "QUOTATION_SENT"].includes(lead.stage) && (
            <Button variant="danger" icon={<FiThumbsDown />} onClick={() => setDialog("lost")}>
              Mark as Lost
            </Button>
          )}
          <Button variant="ghost" icon={<FiBell />} onClick={() => setDialog("reminder")}>
            Set Reminder
          </Button>
          {canManage && !!lead.providerId && (
            <Button variant="ghost" icon={<FiSend />} onClick={() => setDialog("providerUpdate")}>
              Update Provider
            </Button>
          )}
          {/* Details can be changed (another number, address...) until the lead becomes a customer. */}
          {canManage && !["WON", "CONVERTED"].includes(lead.stage) && (
            <Button variant="ghost" icon={<FiEdit2 />} onClick={() => setDialog("edit")}>
              Edit Details
            </Button>
          )}
          {/* The sales manager gives the lead to someone (only they and the managers then see it). */}
          {(persona === "sales_manager" || viewer.canPick) && (
            <Button variant="ghost" icon={<FiUserCheck />} onClick={() => setDialog("assign")}>
              {lead.salesId || lead.telecallerId ? `Reassign (${String(lead.salesId || lead.telecallerId) === myId ? "you" : userName(lead.salesId || lead.telecallerId) || "assigned"})` : "Assign"}
            </Button>
          )}
        </div>
      )}

      {/* A customer: follow-ups go on (renewals, add-on services); details stay editable for the heads of sales. */}
      {!provider && lead.stage === "WON" && (canManage || headOnCustomer) && (
        <div className="lm-head-actions" style={{ margin: "18px 0 0" }}>
          {canManage && (
            <Button variant="ghost" icon={<FiClock />} onClick={() => setDialog("followup")}>
              Add Call Back
            </Button>
          )}
          {headOnCustomer && (
            <Button variant="ghost" icon={<FiEdit2 />} onClick={() => setDialog("edit")}>
              Edit Details
            </Button>
          )}
        </div>
      )}

      <Card flush index={1} className="lm-detail lm-lead-tabs">
        {!provider && <Tabs tabs={tabs} value={tab} onChange={setTab} />}
        {/* `key` replays the panel entrance when the tab changes. */}
        <div className="lm-card-body" key={tab} style={{ animation: "lm-rise .4s var(--lm-ease) both" }}>
          {tab === "details" && <DetailsPanel lead={lead} provider={provider} onCall={() => setDialog({ phone: "call" })} />}

          {tab === "activity" &&
            (events.length === 0 ? (
              <Empty title="No activity yet" />
            ) : (
              <ol className="lm-timeline">
                {events.map((a, i) => {
                  const kind = EVENT[a.type] || EVENT.STATUS;
                  return (
                    <li key={a.id} className="lm-event" style={{ "--i": i }}>
                      <span className={`lm-event-dot tone-${kind.tone}`} style={{ "--i": i }}>
                        {kind.icon}
                      </span>
                      <div className="lm-event-body">
                        <strong>{a.text}</strong>
                        <small>
                          {dateTime(a.at)}
                          {!provider && a.by ? ` · ${a.by}` : ""}
                        </small>
                        {!!a.note && <div className="lm-event-note">{a.note}</div>}
                      </div>
                    </li>
                  );
                })}
              </ol>
            ))}

          {tab === "meetings" && (
            // The visit history from the server: start and end time and place, as the Android app records them.
            <SiteVisitsTab
              lead={lead}
              refreshKey={timeline.length}
              canChange={canManage && !closed}
              onMove={(m) => setDialog({ move: m })}
              onCancel={(m) => setDialog({ cancel: m })}
            />
          )}

          {tab === "quotations" && (
            <QuotationsTab
              lead={lead}
              canAdd={(canSell && !closed && !cold) || headOnCustomer}
              onBuild={() => setDialog({ buildQuote: {} })}
              onReopen={(q, mode) => setDialog({ buildQuote: { from: q, mode } })}
              // The server's rule: whoever sent it, a lead manager or admin, while the lead is open.
              canCancel={(q) => !closed && (q.createdBy === myId || viewer.canPick || !!me?.canManage)}
              // Editing makes a revised quotation; on a customer only the heads of sales can.
              canEdit={(q) => headOnCustomer || (!closed && !cold && (q.createdBy === myId || viewer.canPick || !!me?.canManage))}
              onCancel={(q) => setDialog({ cancelQuote: q })}
              refreshKey={timeline.length}
            />
          )}

          {tab === "agreements" && (lead.stage === "WON" || lead.agreementStatus) && seesAgreements && <AgreementsTab lead={lead} refreshKey={timeline.length} />}
        </div>
      </Card>

      {!provider && <TemperatureHistory key={lead.id} leadId={lead.id} refreshKey={timeline.length} />}

      {dialog === "call" && <CallVerifyModal lead={lead} onClose={() => setDialog(null)} onScheduleMeeting={() => setDialog("meeting")} />}
      {dialog === "meeting" && <ScheduleMeetingModal lead={lead} onClose={() => setDialog(null)} />}
      {mustQuote && <QuotationBuilder key="must" lead={lead} onClose={() => navigate(location.pathname, { replace: true, state: null })} />}
      {/* A new quotation for an open lead without services (it was Cold): complete the lead first. */}
      {dialog?.buildQuote && !mustQuote && !dialog.buildQuote.from && !dialog.buildQuote.completed && lead.stage !== "WON" && !lead.services?.length ? (
        <EditLeadModal lead={lead} warmed={lead.temperature === "HOT" ? "HOT" : "WARM"} onClose={(saved) => setDialog(saved ? { buildQuote: { completed: true } } : null)} />
      ) : (
        dialog?.buildQuote && !mustQuote && <QuotationBuilder lead={lead} from={dialog.buildQuote.from} mode={dialog.buildQuote.mode} onClose={() => setDialog(null)} />
      )}
      {dialog === "won" && <CloseLeadModal lead={lead} won onClose={() => setDialog(null)} />}
      {dialog === "lost" && <CloseLeadModal lead={lead} won={false} onClose={() => setDialog(null)} />}
      {dialog?.visit && <VisitModal meeting={dialog.visit} lead={lead} onClose={() => setDialog(null)} />}
      {dialog === "edit" && <EditLeadModal lead={lead} onClose={() => setDialog(null)} />}
      {/* A Cold lead given a nearer date: complete its services and site, then on to the quotation. */}
      {dialog?.complete && <EditLeadModal lead={lead} warmed={dialog.complete} onClose={(saved) => setDialog(saved && canSell && canManage ? { buildQuote: { completed: true } } : null)} />}
      {dialog === "assign" && <AssignLeadModal lead={lead} onClose={() => setDialog(null)} />}
      {dialog === "followup" && <FollowUpModal lead={lead} onClose={() => setDialog(null)} />}      {dialog === "reminder" && <ReminderPopup lead={lead} onClose={() => setDialog(null)} />}
      {dialog === "providerUpdate" && <ProviderUpdateModal lead={lead} onClose={() => setDialog(null)} />}
      {dialog?.cancelQuote && <CancelQuotationModal lead={lead} quotation={dialog.cancelQuote} onClose={() => setDialog(null)} />}
      {dialog?.move && <MeetingChangeModal meeting={dialog.move} lead={lead} mode="move" onClose={() => setDialog(null)} />}
      {dialog?.phone && <PhonePopup lead={lead} kind={dialog.phone} onClose={() => setDialog(null)} />}
      {dialog?.cancel && <MeetingChangeModal meeting={dialog.cancel} lead={lead} mode="cancel" onClose={() => setDialog(null)} />}
    </>
  );
}
