// The quotation builder: makes a customer quotation for a lead from the quotation master
// (services with their treatment rows, the price chart and the standard clauses), shows it
// as a draft PDF, and saves it. Saving numbers it (QT-...), stores the PDF on the lead and
// moves the lead to Quotation Sent.
//
// It can also open an existing quotation's details (`from`): "duplicate" saves a new quotation
// from them; "edit" saves a new one that replaces it (the old one is kept, marked Cancelled).
//
// The server draws the PDF and checks everything again (utils/crmQuotationDocument.js).

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FiCheck, FiChevronDown, FiChevronUp, FiDownload, FiEye, FiFileText, FiPlus, FiPrinter, FiSave, FiTrash2, FiX } from "react-icons/fi";
import { money } from "./format";
import { generateQuotation, getActiveQuoteMaster, getQuotationContent, previewQuotation, proposalFileName } from "./leadsApi";
import { useToast } from "./hooks";
import { PriceTableEditor } from "./PriceTable";
import { priceTableForSave, priceTableFromContent, priceTableTotal } from "./priceTableData";
import { frequencyNames, frequencyOptions, isDailyPlan, planVisits, planVisitsOn, servicePrice, sortPlans, startPlanFor, unitPriceOf } from "./quoteOptions";
import { Alert, Button, Empty, Field, Modal, Note, SkeletonRows } from "./ui";

/** Today as 'YYYY-MM-DD' in the browser's local time (the default quotation date). */
const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const ROW_KEYS = ["defense_area", "material_used", "treatment_area", "frequency"];
const BLANK_ROW = { defense_area: "", material_used: "", treatment_area: "", frequency: "" };

/** "A", "A and B", "A, B and C". */
function joinNames(names) {
  if (names.length <= 1) return names[0] || "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
const defaultSubject = (names, customer) =>
  `Treatment plan and charges for ${joinNames(names) || "pest control"} at your ${customer ? `${customer} ` : ""}premises.`;
// The title printed on the quotation (the server prints the same).
const PROPOSAL_TYPES = [
  { key: "PEST", label: "Proposal for Pest Control Services", hint: "Pest control services" },
  { key: "GENERAL", label: "Proposal for General Services", hint: "Other services" },
];

/** One small section of the form with a number, a title and a line under it. */
function Step({ no, title, children, action }) {
  return (
    <section style={{ marginBottom: 30 }}>
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, paddingBottom: 10, marginBottom: 16, borderBottom: "1px solid var(--lm-line)" }}>
        <h3 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 10 }}>
          <span
            style={{
              width: 26, height: 26, borderRadius: 8, display: "inline-grid", placeItems: "center", flex: "none",
              background: "var(--lm-primary-soft, #eaf1ff)", color: "var(--lm-primary)", fontSize: 13, fontWeight: 800,
            }}
          >
            {no}
          </span>
          {title}
        </h3>
        {action}
      </header>
      {children}
    </section>
  );
}

/**
 * A quotation PDF over the whole screen, inside the page (no pop-up to block), with a Download
 * button that saves it as `fileName`. Used for the draft preview here and for saved quotations on
 * the lead's Quotations tab. Rendered inside .lm-root, where the Lead Management button styles live.
 */
export function PreviewOverlay({ url, fileName, onClose, title = "Preview - draft, not saved" }) {
  const frame = useRef(null);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // The browser's own PDF toolbar is hidden (#toolbar=0): its download icon saves a blob under a
  // random name. Download and Print here replace it.
  function print() {
    try {
      frame.current.contentWindow.focus();
      frame.current.contentWindow.print();
    } catch {
      window.open(url, "_blank", "noopener");
    }
  }

  return createPortal(
    <div style={{ position: "fixed", inset: 0, zIndex: 3000, background: "rgba(15,23,42,.72)", display: "flex", flexDirection: "column" }} role="dialog" aria-modal="true" aria-label="Quotation preview">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "10px 16px", background: "#fff", flexWrap: "wrap" }}>
        <strong style={{ overflowWrap: "anywhere" }}>{title}</strong>
        <span style={{ display: "flex", gap: 8 }}>
          <a className="lm-btn primary sm" href={url} download={fileName} style={{ textDecoration: "none" }}>
            <FiDownload /> Download
          </a>
          <Button size="sm" variant="ghost" icon={<FiPrinter />} onClick={print}>
            Print
          </Button>
          <Button size="sm" variant="ghost" icon={<FiX />} onClick={onClose}>
            Close
          </Button>
        </span>
      </div>
      <iframe ref={frame} title="Quotation preview" src={`${url}#toolbar=0&navpanes=0`} style={{ flex: 1, border: 0, width: "100%", background: "#525659" }} />
    </div>,
    document.querySelector(".lm-root") || document.body,
  );
}

/**
 * A picked service: its plan, frequency, rate, price and treatment rows (copied from the master,
 * edited here only). Price = frequency x rate (one service's price - from the master, and it can be
 * changed for this quotation), worked out again whenever the plan, frequency or rate changes; the
 * price itself can still be typed over.
 */
function ServicePick({ service, pick, plans, frequencies, quotationDate, onChange, onRemove, tried = false }) {
  const setRow = (i, key, value) => onChange({ rows: pick.rows.map((r, j) => (j === i ? { ...r, [key]: value } : r)) });
  const hasRate = pick.rate !== "" && Number(pick.rate) >= 0;
  const priceText = (p, visits, rate = pick.rate) => pickPriceText(service, p, visits, rate);

  // Picking a plan sets every row's frequency text (e.g. Weekly Once) and fills in the Frequency from
  // the plan (Daily: the days in the quotation date's month - see planVisitsOn); a plan with no number
  // keeps the Frequency as typed. The price follows Frequency x Rate. All can still be changed.
  function choosePlan(planId) {
    const next = plans.find((p) => p.id === planId);
    if (!next) return onChange({ planId });
    const filled = planVisitsOn(next, quotationDate);
    const visits = filled === null ? pick.visits : String(filled);
    onChange({
      planId,
      visits,
      visitsAuto: filled !== null,
      ...(hasRate ? { price: priceText(next, visits) } : {}),
      rows: pick.rows.map((r) => ({ ...r, frequency: next.name })),
    });
  }
  function setVisits(text) {
    const visits = text.replace(/\D/g, "").slice(0, 4);
    // Typed by hand: a later change of the quotation date no longer changes it.
    onChange({ visits, visitsAuto: false, ...(hasRate ? { price: priceText(plan, visits) } : {}) });
  }
  function setRate(text) {
    const rate = text.replace(/[^\d.]/g, "").slice(0, 10);
    onChange({ rate, ...(rate !== "" && Number(rate) >= 0 ? { price: priceText(plan, pick.visits, rate) } : {}) });
  }

  const plan = plans.find((p) => p.id === pick.planId);
  const per = plan ? { MONTHLY: "/ month", YEARLY: "/ year", ONE_TIME: "one-time" }[plan.billing] : "";
  const periodWord = plan?.billing === "YEARLY" ? "a year" : plan?.billing === "ONE_TIME" ? "in all" : "a month";
  return (
    <div className="lm-qs">
      {/* The service, with its row and remove buttons */}
      <div className="lm-qs-head">
        <div className="lm-qs-name">
          <strong>{service.name}</strong>
          <small>{pick.rows.length} treatment row{pick.rows.length === 1 ? "" : "s"}</small>
        </div>
        <span className="lm-qs-actions">
          <Button size="sm" variant="ghost" icon={pick.open ? <FiChevronUp /> : <FiChevronDown />} onClick={() => onChange({ open: !pick.open })}>
            {pick.open ? "Hide rows" : "Edit rows"}
          </Button>
          <Button size="sm" variant="ghost" icon={<FiTrash2 />} onClick={onRemove} aria-label={`Remove ${service.name}`} />
        </span>
      </div>

      {/* Plan, then the price as a sum: Frequency x Rate = Price - every box the same height, one line of label each. */}
      <div className="lm-qs-price">
        <label className="lm-field lm-qs-plan">
          <span className="lm-label">Plan <i>*</i></span>
          <select className={`lm-select${tried && !pick.planId ? " bad" : ""}`} value={pick.planId} onChange={(e) => choosePlan(e.target.value)}>
            <option value="">Select plan</option>
            {sortPlans(plans).map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </label>
        <label className="lm-field">
          <span className="lm-label">Frequency <i>*</i></span>
          <span className={`lm-qs-unit${tried && !(Number(pick.visits) >= 1) ? " bad" : ""}`}>
            <input
              inputMode="numeric"
              value={pick.visits}
              onChange={(e) => setVisits(e.target.value)}
              placeholder="0"
              aria-label={`${service.name} frequency - services ${periodWord}`}
            />
            <em>{periodWord === "in all" ? "services" : `/ ${periodWord.replace("a ", "")}`}</em>
          </span>
        </label>
        <span className="lm-qs-op" aria-hidden="true">&times;</span>
        <label className="lm-field">
          <span className="lm-label">Rate / service (Rs.) <i>*</i></span>
          <input
            className={`lm-input${(pick.planId && !hasRate) || (tried && !(Number(pick.rate) > 0)) ? " bad" : ""}`}
            inputMode="decimal"
            value={pick.rate}
            onChange={(e) => setRate(e.target.value)}
            placeholder="0"
            aria-label={`${service.name} rate per service`}
          />
        </label>
        <span className="lm-qs-op" aria-hidden="true">=</span>
        <label className="lm-field">
          <span className="lm-label">Price (Rs.) {per} <i>*</i></span>
          <input
            className={`lm-input lm-qs-total${tried && !(Number(pick.price) > 0) ? " bad" : ""}`}
            inputMode="decimal"
            value={pick.price}
            onChange={(e) => onChange({ price: e.target.value.replace(/[^\d.]/g, "") })}
            placeholder="0"
          />
        </label>
      </div>
      {/* Shown under the whole row so the fields above stay aligned. */}
      {plan && !hasRate && (
        <div style={{ marginTop: 10 }}>
          <Note tone="warn">
            No price per service in the master for <b>{service.name}</b>. Enter the rate here, or set it once in Quotation Master &rarr; Price per Service.
          </Note>
        </div>
      )}

      {pick.open && (
        <div style={{ marginTop: 14 }}>
          <div className="lm-table-wrap">
            <table className="lm-table">
              <thead>
                <tr>
                  <th>Defense Area</th>
                  <th>Material Used</th>
                  <th>Location / Treatment Area</th>
                  <th style={{ width: 140 }}>Frequency</th>
                  <th aria-label="Remove" style={{ width: 50 }} />
                </tr>
              </thead>
              <tbody>
                {pick.rows.map((r, i) => (
                  <tr key={i} style={{ cursor: "default", animation: "none" }}>
                    {ROW_KEYS.map((k) => (
                      <td key={k}>
                        {k === "frequency" ? (
                          <select className="lm-select" style={{ width: "100%", height: 38 }} value={r.frequency} onChange={(e) => setRow(i, "frequency", e.target.value)} aria-label={`${service.name} row ${i + 1} frequency`}>
                            <option value="">Select</option>
                            {frequencyOptions(frequencies, r.frequency).map((f) => (
                              <option key={f} value={f}>{f}</option>
                            ))}
                          </select>
                        ) : (
                          <input className="lm-input" style={{ height: 38 }} value={r[k]} onChange={(e) => setRow(i, k, e.target.value)} maxLength={k === "treatment_area" ? 255 : k === "material_used" ? 160 : 120} aria-label={`${service.name} row ${i + 1} ${k.replace("_", " ")}`} />
                        )}
                      </td>
                    ))}
                    <td>
                      <Button size="sm" variant="ghost" icon={<FiTrash2 />} disabled={pick.rows.length === 1} onClick={() => onChange({ rows: pick.rows.filter((_, j) => j !== i) })} aria-label="Remove row" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: 8 }}>
            <Button size="sm" variant="ghost" icon={<FiPlus />} onClick={() => onChange({ rows: [...pick.rows, { ...BLANK_ROW, frequency: plan?.name || "" }] })}>Add Row</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Standard clauses (locked ones always included, optional ones tickable) plus lines typed for this customer only. */
function ClausePicker({ title, clauses, checked, onToggle, extra, onExtra }) {
  const [draft, setDraft] = useState("");
  function add() {
    const t = draft.trim();
    if (t.length < 3) return;
    onExtra([...extra, t]);
    setDraft("");
  }
  return (
    <div style={{ marginBottom: 18 }}>
      <div className="lm-label" style={{ marginBottom: 8 }}>{title}</div>
      <div style={{ display: "grid", gap: 6 }}>
        {/* "Always included" lines are not listed - they always go on the quotation PDF. */}
        {clauses
          .filter((c) => !c.is_default)
          .map((c) => (
            <label key={c.id} style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer" }}>
              <input type="checkbox" checked={checked.has(c.id)} onChange={() => onToggle(c.id)} style={{ marginTop: 3 }} />
              <span>{c.text}</span>
            </label>
          ))}
        {extra.map((t, i) => (
          <div key={`x${i}`} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
            <input type="checkbox" checked readOnly style={{ marginTop: 3 }} aria-label="Added for this quotation" />
            <span style={{ flex: 1 }}>{t} <span className="lm-hint">(this quotation only)</span></span>
            <Button size="sm" variant="ghost" icon={<FiTrash2 />} onClick={() => onExtra(extra.filter((_, j) => j !== i))} aria-label="Remove line" />
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <input className="lm-input" value={draft} maxLength={500} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="Add a line for this customer only..." aria-label={`Add to ${title}`} />
        <Button variant="ghost" icon={<FiPlus />} onClick={add} disabled={draft.trim().length < 3}>Add</Button>
      </div>
    </div>
  );
}

/** The price text for `visits` services: visits x the rate; with no rate, the older price chart's. */
function pickPriceText(service, plan, visits, rate) {
  if (rate !== "" && rate !== undefined && Number(rate) >= 0) return String(Math.round(Number(rate) * (Number(visits) || 0) * 100) / 100);
  const v = servicePrice({ ...service, service_price: null }, plan, visits);
  return v === undefined ? "0" : String(v);
}

// A service as it starts on the quotation: its treatment rows from the master, on the plan named
// like those rows' frequency (else the first monthly plan). The Frequency comes from that plan (Daily:
// the days in the quotation date's month), else 0 to be typed; the price is Frequency x Rate.
function startPick(service, plans, quotationDate) {
  const plan = startPlanFor(service, plans);
  const filled = planVisitsOn(plan, quotationDate);
  const visits = filled === null ? 0 : filled;
  const unit = unitPriceOf(service);
  const price = unit !== null ? pickPriceText(service, plan, visits, String(unit)) : "0";
  const frequency = plan?.name || "";
  return {
    planId: plan?.id || "",
    visits: String(visits),
    visitsAuto: filled !== null,
    rate: unit !== null ? String(unit) : "",
    price,
    rows: service.treatments.length
      ? service.treatments.map((t) => ({ defense_area: t.defense_area, material_used: t.material_used, treatment_area: t.treatment_area, frequency: frequency || t.frequency }))
      : [{ ...BLANK_ROW, frequency }],
    open: false,
  };
}

const sameText = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

// The form's starting state from a saved quotation's content. Services and plans are matched to
// the master by name; a service no longer in the master can't be put back and is listed in `missing`.
function stateFromContent(content, master) {
  const picks = {};
  const order = [];
  const missing = [];
  for (const s of content.services || []) {
    const service = master.services.find((x) => sameText(x.name, s.name));
    if (!service || picks[service.id]) {
      if (!service) missing.push(s.name);
      continue;
    }
    const plan =
      master.plans.find((p) => sameText(p.name, s.plan) && p.billing === s.billing) || master.plans.find((p) => sameText(p.name, s.plan));
    // Saved before the frequency was kept: the plan's own frequency. A package quotation saved no
    // price per service: it is worked out again from the master.
    const visits = s.visits ? Number(s.visits) : planVisits(plan);
    const again = servicePrice(service, plan, visits);
    const unit = unitPriceOf(service);
    picks[service.id] = {
      planId: plan?.id || "",
      visits: String(visits),
      // the rate this quotation used, else today's from the master
      rate: s.unitPrice !== undefined && s.unitPrice !== null ? String(s.unitPrice) : unit !== null ? String(unit) : "",
      price: s.price !== null && s.price !== undefined ? String(s.price) : again !== undefined ? String(again) : "",
      rows: (s.rows || []).map((r) => Object.fromEntries(ROW_KEYS.map((k) => [k, r[k] || ""]))),
      open: false,
    };
    order.push(service.id);
  }

  // Ticked optional clauses come back ticked; lines typed for that customer come back as extra lines.
  // The always-included ones are added by the server anyway.
  const checked = new Set();
  const extra = { VALUE_ADDED: [], TERMS: [] };
  for (const [kind, lines] of [["VALUE_ADDED", content.valueAdded], ["TERMS", content.terms]]) {
    for (const text of lines || []) {
      const clause = master.clauses.find((c) => c.kind === kind && sameText(c.text, text));
      if (!clause) extra[kind].push(text);
      else if (!clause.is_default) checked.add(clause.id);
    }
  }

  const p = content.pricing || {};
  const c = content.customer || {};
  return {
    customer: { name: c.name || "", address: c.address || "", attention: c.attention || "", phone: c.phone || "" },
    picks,
    order,
    missing,
    subject: content.subject || "",
    specificRequest: content.specificRequest || "",
    proposalType: content.proposalType === "GENERAL" ? "GENERAL" : "PEST",
    revised: !!content.revised,
    quotationDate: content.quotationDate || "",
    validDays: String(content.validDays || 30),
    contractMonths: String(content.contractMonths || 12),
    oneTimeService: !!content.oneTimeService,
    contractPeriodText: content.contractPeriodText || "One-time Service",
    discount: content.totals?.discount ? String(content.totals.discount) : "",
    mode: p.mode === "PACKAGE" ? "PACKAGE" : "PER_SERVICE",
    pkg: {
      amount: p.amount ? String(p.amount) : "",
      billing: p.billing || "MONTHLY",
      planLabel: p.planLabel || "",
      // The server's default wording ("services 1 to N") is left out so it follows the services picked now.
      description: /^Pest management services .* as per scope above$/.test(p.description || "") ? "" : p.description || "",
    },
    checked,
    extraValue: extra.VALUE_ADDED,
    extraTerms: extra.TERMS,
    table: priceTableFromContent(content.priceTable),
    perOutlet: !!content.perOutlet,
    contractType: content.contractType === "AMC" || content.contractType === "ONE_TIME" ? content.contractType : "",
  };
}

export default function QuotationBuilder({ lead, from = null, mode: openMode = "", onClose }) {
  const editing = !!from && openMode === "edit";
  const fromName = from?.clientName || lead.company || lead.contact || "";
  // The services the customer asked for on the lead (Quotation Master ids) - ticked to start with.
  const [leadServices] = useState(() => lead.services || []);
  const toast = useToast();
  const [master, setMaster] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [customer, setCustomer] = useState({ name: lead.company || lead.contact || "", address: lead.address || "", attention: lead.contact || "", phone: lead.phone || "" });
  const [picks, setPicks] = useState({}); // serviceId -> { planId, price, rows, open }
  const [order, setOrder] = useState([]); // serviceIds in the order picked
  const [subject, setSubject] = useState("");
  const [subjectEdited, setSubjectEdited] = useState(false);
  // The customer's specific request (optional) - printed on the quotation above the services.
  const [specificRequest, setSpecificRequest] = useState("");
  const [proposalType, setProposalType] = useState("PEST"); // the title: Pest Control / General Services Proposal
  const [revised, setRevised] = useState(false);
  // The date printed on the PDF - any date they like. An edit keeps the saved one; new and duplicate start at today.
  const [quotationDate, setQuotationDate] = useState(todayYmd());
  const [validDays, setValidDays] = useState("30");
  const [contractMonths, setContractMonths] = useState("12");
  // One-time / fixed number of services: the PDF prints this text as the contract period, not the months.
  const [oneTimeService, setOneTimeService] = useState(false);
  const [contractPeriodText, setContractPeriodText] = useState("One-time Service");
  const [discount, setDiscount] = useState(""); // special discount in rupees, off the main total
  // A new quotation starts as one package price, its amount the total of the picked services'
  // prices from the master. The amount and billing follow the services until they are changed by hand.
  const [mode, setMode] = useState("PACKAGE");
  const [pkg, setPkg] = useState({ amount: "", billing: "MONTHLY", planLabel: "", description: "" });
  const [pkgEdited, setPkgEdited] = useState(false); // the package amount was typed in
  const [billingEdited, setBillingEdited] = useState(false); // the package billing was chosen
  // Optional price table in the client's format; its total row's amount is the package price.
  const [table, setTable] = useState(null);
  const [perOutlet, setPerOutlet] = useState(false); // the price is for one outlet
  const [contractType, setContractType] = useState(""); // "ONE_TIME" | "AMC" - asked when saving
  const [checked, setChecked] = useState(new Set());
  const [extraValue, setExtraValue] = useState([]);
  // Terms: one bar opens and closes both lists (as Competitor on the lead form); starts closed.
  const [termsOpen, setTermsOpen] = useState(false);
  const [extraTerms, setExtraTerms] = useState([]);
  const [error, setError] = useState("");
  // Set once Save / Preview found something missing: the empty Plan, Frequency, Rate and Price boxes then show in red.
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(""); // "preview" | "send"
  const [previewUrl, setPreviewUrl] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [missing, setMissing] = useState([]); // services on the old quotation no longer in the master

  useEffect(() => {
    let alive = true;
    Promise.all([getActiveQuoteMaster(), from ? getQuotationContent(lead.id, from.id) : null])
      .then(([m, content]) => {
        if (!alive) return;
        if (content) {
          const st = stateFromContent(content, m);
          setCustomer(st.customer);
          setPicks(st.picks);
          setOrder(st.order);
          setMissing(st.missing);
          setSubject(st.subject);
          setSubjectEdited(true);
          setSpecificRequest(st.specificRequest);
          setProposalType(st.proposalType);
          // An edit goes to the customer as a revised proposal; it can be unticked.
          setRevised(editing || st.revised);
          setQuotationDate(editing && st.quotationDate ? st.quotationDate : todayYmd());
          setValidDays(st.validDays);
          setContractMonths(st.contractMonths);
          setOneTimeService(st.oneTimeService);
          setContractPeriodText(st.contractPeriodText);
          setDiscount(st.discount);
          setMode(st.mode);
          setPkg(st.pkg);
          // A saved quotation keeps its own package amount and billing.
          setPkgEdited(true);
          setBillingEdited(true);
          setTable(st.table);
          setPerOutlet(st.perOutlet);
          setContractType(st.contractType);
          setChecked(st.checked);
          setExtraValue(st.extraValue);
          setExtraTerms(st.extraTerms);
        } else {
          const asked = leadServices.map((id) => m.services.find((s) => s.id === id)).filter(Boolean);
          if (asked.length) {
            setPicks(Object.fromEntries(asked.map((s) => [s.id, startPick(s, m.plans, todayYmd())])));
            setOrder(asked.map((s) => s.id));
          }
        }
        setMaster(m);
      })
      .catch((err) => alive && setLoadError(err.message || "Could not load the quotation."));
    return () => {
      alive = false;
    };
  }, [leadServices, from, lead.id, editing]);
  useEffect(() => () => previewUrl && URL.revokeObjectURL(previewUrl), [previewUrl]);

  const serviceById = useMemo(() => new Map((master?.services || []).map((s) => [s.id, s])), [master]);
  const pickedNames = order.map((id) => serviceById.get(id)?.name).filter(Boolean);
  const shownSubject = subjectEdited ? subject : defaultSubject(pickedNames, customer.name.trim());

  // The picked services' prices added up (each on its plan from the master), and how they are
  // billed (the one billing they share, else monthly) - the package price until it is typed in.
  const servicesTotal = order.reduce((sum, id) => sum + (Number(picks[id]?.price) || 0), 0);
  const servicesBilling = useMemo(() => {
    const kinds = new Set(order.map((id) => master?.plans.find((x) => x.id === picks[id]?.planId)?.billing || "MONTHLY"));
    return kinds.size === 1 ? [...kinds][0] : "MONTHLY";
  }, [order, picks, master]);
  const pkgAmountText = pkgEdited ? pkg.amount : servicesTotal > 0 ? String(Math.round(servicesTotal * 100) / 100) : "";
  const pkgBilling = billingEdited ? pkg.billing : servicesBilling;

  // With a price table the quotation is one package price - the table's total.
  const tableTotal = priceTableTotal(table);
  const priceMode = table ? "PACKAGE" : mode;
  const pkgAmount = table ? tableTotal : Number(pkgAmountText) || 0;

  const totals = useMemo(() => {
    if (priceMode === "PACKAGE") {
      const a = pkgAmount;
      return { monthly: pkgBilling === "MONTHLY" ? a : 0, yearly: pkgBilling === "YEARLY" ? a : 0, oneTime: pkgBilling === "ONE_TIME" ? a : 0 };
    }
    let monthly = 0;
    let yearly = 0;
    let oneTime = 0;
    for (const id of order) {
      const p = picks[id];
      const plan = master?.plans.find((x) => x.id === p.planId);
      const v = Number(p.price) || 0;
      if (plan?.billing === "ONE_TIME") oneTime += v;
      else if (plan?.billing === "YEARLY") yearly += v;
      else monthly += v;
    }
    return { monthly, yearly, oneTime };
  }, [priceMode, pkgAmount, pkgBilling, order, picks, master]);

  // The discount comes off the main total: monthly if there is one, else the AMC, else one-time
  // (the same rule the server uses).
  const mainBilling = totals.monthly > 0 ? "MONTHLY" : totals.yearly > 0 ? "YEARLY" : "ONE_TIME";
  const mainTotal = { MONTHLY: totals.monthly, YEARLY: totals.yearly, ONE_TIME: totals.oneTime }[mainBilling];
  const discountValue = Number(discount) || 0;
  const finalTotal = Math.max(0, mainTotal - discountValue);
  // A sales executive may give at most the discount the sales manager set in Quotation Master
  // (rupees; null = no limit). The server checks the same.
  const isSalesExecutive = localStorage.getItem("role") === "Sales Executive";
  // How many lines the closed Terms bar shows as ticked (the optional lines ticked, plus this customer's own).
  const termsTicked = (master?.clauses || []).filter((c) => !c.is_default && checked.has(c.id)).length + extraValue.length + extraTerms.length;
  const maxDiscount = isSalesExecutive ? master?.settings?.max_discount ?? null : null;
  const overLimit = maxDiscount !== null && discountValue > maxDiscount;
  const PER_TEXT = { MONTHLY: "/ month", YEARLY: "/ year (AMC)", ONE_TIME: "one-time" };
  const perText = (b) => `${PER_TEXT[b]}${perOutlet ? " + per outlet" : ""}`;

  function toggleService(service) {
    if (picks[service.id]) {
      removeService(service.id);
      return;
    }
    setPicks((all) => ({ ...all, [service.id]: startPick(service, master.plans, quotationDate) }));
    setOrder((o) => [...o, service.id]);
  }
  function removeService(id) {
    setPicks((all) => {
      const next = { ...all };
      delete next[id];
      return next;
    });
    setOrder((o) => o.filter((x) => x !== id));
  }
  const updatePick = (id, patch) => setPicks((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
  // A new quotation date: a Daily plan's Frequency that came from the plan follows the new month
  // (e.g. 31 -> 28), and its price with it. A Frequency typed by hand is left alone.
  function changeQuotationDate(ymd) {
    setQuotationDate(ymd);
    if (!master) return;
    setPicks((all) => {
      let changed = false;
      const next = { ...all };
      for (const [id, p] of Object.entries(all)) {
        const plan = master.plans.find((x) => x.id === p.planId);
        if (!p.visitsAuto || !isDailyPlan(plan)) continue;
        const filled = planVisitsOn(plan, ymd);
        if (filled === null || String(filled) === p.visits) continue;
        const visits = String(filled);
        const service = serviceById.get(id);
        next[id] = { ...p, visits, ...(p.rate !== "" && Number(p.rate) >= 0 && service ? { price: pickPriceText(service, plan, visits, p.rate) } : {}) };
        changed = true;
      }
      return changed ? next : all;
    });
  }
  const toggleClause = (id) =>
    setChecked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** The request body, or a message saying what is missing. */
  function build() {
    if (customer.name.trim().length < 2) return { problem: "Enter the customer name." };
    if (!order.length) return { problem: "Pick at least one service." };
    const services = [];
    for (const id of order) {
      const s = serviceById.get(id);
      const p = picks[id];
      const rows = p.rows.filter((r) => ROW_KEYS.some((k) => r[k].trim()));
      if (!rows.length) return { problem: `${s.name}: add at least one treatment row.` };
      if (rows.some((r) => ROW_KEYS.some((k) => !r[k].trim()))) return { problem: `${s.name}: a treatment row is not complete. Open "Edit rows" and fill every column or remove the row.` };
      const plan = master.plans.find((x) => x.id === p.planId);
      if (!plan) return { problem: `${s.name}: select a plan.` };
      const visits = Number(p.visits);
      if (!Number.isInteger(visits) || visits < 1 || visits > 1000) return { problem: `${s.name}: enter the frequency (number of services).` };
      if (!(Number(p.rate) > 0)) return { problem: `${s.name}: enter the rate per service.` };
      if (!(Number(p.price) > 0)) return { problem: `${s.name}: enter the price.` };
      const unit = p.rate !== "" && Number(p.rate) >= 0 ? Number(p.rate) : null;
      services.push({
        name: s.name,
        plan: plan.name,
        billing: plan.billing,
        price: priceMode === "PER_SERVICE" ? Number(p.price) : null,
        visits,
        ...(unit !== null ? { unitPrice: unit } : {}),
        rows: rows.map((r) => Object.fromEntries(ROW_KEYS.map((k) => [k, r[k].trim()]))),
      });
    }
    if (table) {
      if (!table.rows[0].some((c) => c.trim())) return { problem: "Price table: fill in the headings (first row)." };
      if (!(tableTotal > 0)) return { problem: "Price table: type the amounts in the last column." };
    } else if (mode === "PACKAGE" && !(Number(pkgAmountText) > 0)) return { problem: "Enter the package amount." };
    if (totals.monthly + totals.yearly + totals.oneTime <= 0) return { problem: "The total must be more than zero." };
    if (discountValue > 0 && discountValue >= mainTotal) return { problem: `The discount must be less than the total (${money(mainTotal)} ${PER_TEXT[mainBilling]}).` };
    if (overLimit) return { problem: `The most you can give as a discount is ${money(maxDiscount)} (set by the sales manager).` };
    if (shownSubject.trim().length < 5) return { problem: "Enter the subject." };
    const pickedClauses = (kind) => master.clauses.filter((c) => c.kind === kind && (c.is_default || checked.has(c.id))).map((c) => c.text);
    return {
      content: {
        customer: { name: customer.name.trim(), address: customer.address.trim(), attention: customer.attention.trim(), phone: customer.phone.trim() },
        subject: shownSubject.trim(),
        specificRequest: specificRequest.trim(),
        proposalType,
        revised,
        quotationDate: quotationDate || todayYmd(),
        validDays: Number(validDays) || 30,
        contractMonths: Number(contractMonths) || 12,
        ...(oneTimeService ? { oneTimeService: true, contractPeriodText: contractPeriodText.trim() || "One-time Service" } : {}),
        discount: discountValue,
        services,
        pricing: priceMode === "PACKAGE"
          ? { mode: "PACKAGE", amount: pkgAmount, billing: pkgBilling, planLabel: pkg.planLabel.trim(), description: pkg.description.trim() }
          : { mode: "PER_SERVICE" },
        priceTable: table ? priceTableForSave(table) : null,
        perOutlet,
        valueAdded: [...pickedClauses("VALUE_ADDED"), ...extraValue],
        terms: [...pickedClauses("TERMS"), ...extraTerms],
      },
    };
  }

  async function preview() {
    const { content, problem } = build();
    if (problem) {
      setTried(true);
      return setError(problem);
    }
    setError("");
    setBusy("preview");
    try {
      const url = await previewQuotation(lead.id, content);
      setPreviewUrl(url);
    } catch (err) {
      setError(err.message || "Could not make the preview.");
    } finally {
      setBusy("");
    }
  }

  function askToSend() {
    const { problem } = build();
    if (problem) {
      setTried(true);
      return setError(problem);
    }
    setError("");
    setConfirming(true);
  }

  async function send(closeConfirm) {
    if (!contractType) return;
    const { content: built } = build();
    const content = { ...built, contractType };
    setBusy("send");
    try {
      await generateQuotation(lead.id, content, editing ? { replacesQuotationId: from.id } : {});
      toast(
        editing
          ? `New quotation for ${content.customer.name} saved. The previous one is marked Cancelled.`
          : `Quotation for ${content.customer.name} saved. Open it from the Quotations tab.`,
      );
      closeConfirm();
      onClose();
    } catch (err) {
      setError(err.message || "Could not save the quotation.");
      setBusy("");
      closeConfirm();
    }
  }

  const footer = (
    <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 18, flexWrap: "wrap" }}>
        {mainTotal > 0 &&
          (discountValue > 0 ? (
            <span style={{ display: "inline-flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
              <span className="muted" style={{ textDecoration: "line-through" }}>{money(mainTotal)}</span>
              <span style={{ color: "#15803d", fontWeight: 600 }}>- {money(discountValue)} discount</span>
              <strong style={{ fontSize: 16 }}>
                {money(finalTotal)} {perText(mainBilling)}
              </strong>
            </span>
          ) : (
            <strong style={{ fontSize: 16 }}>
              {money(mainTotal)} {perText(mainBilling)}
            </strong>
          ))}
        {/* the other totals (no discount on them) */}
        {mainBilling !== "YEARLY" && totals.yearly > 0 && <strong>{money(totals.yearly)} / year (AMC)</strong>}
        {mainBilling !== "ONE_TIME" && totals.oneTime > 0 && <strong>{money(totals.oneTime)} one-time</strong>}
        {mainTotal === 0 && <span className="lm-hint">Pick services to see the total</span>}
      </div>
      <span style={{ display: "flex", gap: 10 }}>
        <Button variant="ghost" icon={<FiEye />} busy={busy === "preview"} disabled={!!busy || !master} onClick={preview}>Preview PDF</Button>
        <Button icon={<FiSave />} disabled={!!busy || !master} onClick={askToSend}>Save</Button>
      </span>
    </div>
  );

  return (
    <Modal wide title={editing ? `Edit Quotation - ${fromName}` : from ? `Duplicate Quotation - ${fromName}` : "Create Quotation"} sub={lead.company || lead.contact} onClose={onClose} footer={footer}>
      {loadError ? (
        <Empty title="Could not load the quotation master" text={loadError} icon={<FiFileText />} />
      ) : !master ? (
        <SkeletonRows rows={6} />
      ) : (
        <>
          {from && (
            <div style={{ marginBottom: 18 }}>
              <Note tone="info">
                {editing ? (
                  <>
                    Saving makes a <b>new quotation</b>. The current one is kept and marked <b>Cancelled - replaced</b> by it.
                  </>
                ) : (
                  <>
                    Saving makes a <b>new quotation</b>. The one you copied stays as it is.
                  </>
                )}
              </Note>
            </div>
          )}
          {missing.length > 0 && (
            <div style={{ marginBottom: 18 }}>
              <Note tone="warn">
                Not in the Quotation Master any more, so not filled in: <b>{missing.join(", ")}</b>. Pick a replacement service below if needed.
              </Note>
            </div>
          )}
          <Step no="1" title="Customer">
            <div className="lm-form">
              <Field label="Customer / company name" required>
                <input className="lm-input" value={customer.name} maxLength={150} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} />
              </Field>
              <Field label="Contact person (Attn)">
                <input className="lm-input" value={customer.attention} maxLength={100} onChange={(e) => setCustomer({ ...customer, attention: e.target.value })} />
              </Field>
              <Field label="Address" wide>
                <textarea className="lm-textarea" style={{ minHeight: 70 }} value={customer.address} maxLength={400} onChange={(e) => setCustomer({ ...customer, address: e.target.value })} />
              </Field>
              <Field label="Phone">
                <input className="lm-input" value={customer.phone} maxLength={30} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} />
              </Field>
            </div>
          </Step>

          <Step no="2" title="Services">
            {master.services.length === 0 ? (
              <Note tone="warn">No active services in the Quotation Master yet. Ask the sales manager to add them.</Note>
            ) : (
              <>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
                  {master.services.map((s) => {
                    const on = !!picks[s.id];
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => toggleService(s)}
                        className={`lm-btn ${on ? "primary" : "ghost"}`}
                        aria-pressed={on}
                        style={{ borderRadius: 999 }}
                      >
                        {on ? <FiCheck /> : <FiPlus />} {s.name}
                      </button>
                    );
                  })}
                </div>
                {order.map((id) => (
                  <ServicePick
                    key={id}
                    service={serviceById.get(id)}
                    pick={picks[id]}
                    plans={master.plans}
                    frequencies={frequencyNames(master)}
                    quotationDate={quotationDate}
                    onChange={(patch) => updatePick(id, patch)}
                    onRemove={() => removeService(id)}
                    tried={tried}
                  />
                ))}
              </>
            )}
          </Step>

          <Step no="3" title="Specific request">
            <textarea
              className="lm-textarea"
              style={{ minHeight: 80, width: "100%" }}
              value={specificRequest}
              maxLength={1000}
              onChange={(e) => setSpecificRequest(e.target.value)}
              placeholder="e.g. Treatment only on Sundays; odourless chemicals in the kitchen area; monthly report to the facility manager."
              aria-label="Specific request"
            />
          </Step>

          <Step no="4" title="Price">
            {table ? (
              // Only an older quotation still has a price table: it can be changed or removed here.
              <div style={{ marginBottom: 14 }}>
                <PriceTableEditor table={table} onChange={setTable} />
                <Note tone="info">
                  One package price from the price table: <b>{tableTotal > 0 ? money(tableTotal) : "type the amounts in its last column"}</b>. Choose how it is billed below.
                </Note>
              </div>
            ) : (
            <div className="lm-choice" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", marginBottom: 14 }}>
              {[
                { key: "PACKAGE", label: "One package price", hint: "One amount for all the services together." },
                { key: "PER_SERVICE", label: "Price per service", hint: "Each service shows its own price; the total adds up." },
              ].map((o) => (
                <label key={o.key} className={`lm-radio tone-info${mode === o.key ? " on" : ""}`}>
                  <input type="radio" name="pricing" checked={mode === o.key} onChange={() => setMode(o.key)} />
                  <span className="lm-radio-mark" />
                  <span>
                    <strong>{o.label}</strong>
                  </span>
                </label>
              ))}
            </div>
            )}
            {priceMode === "PACKAGE" && (
              <div className="lm-form">
                {!table && (
                  <Field
                    label="Package amount (Rs.)"
                    required
                    hint={
                      !pkgEdited ? (
                        ""
                      ) : servicesTotal > 0 && Number(pkg.amount) !== servicesTotal ? (
                        <button
                          type="button"
                          onClick={() => setPkgEdited(false)}
                          style={{ border: 0, background: "none", padding: 0, color: "var(--lm-primary)", cursor: "pointer", font: "inherit" }}
                        >
                          Use the services total ({money(servicesTotal)})
                        </button>
                      ) : (
                        ""
                      )
                    }
                  >
                    <input
                      className="lm-input"
                      inputMode="decimal"
                      value={pkgAmountText}
                      onChange={(e) => {
                        setPkgEdited(true);
                        setPkg({ ...pkg, amount: e.target.value.replace(/[^\d.]/g, "") });
                      }}
                      placeholder="e.g. 158000"
                    />
                  </Field>
                )}
                <Field label="Billing">
                  <select
                    className="lm-select"
                    value={pkgBilling}
                    onChange={(e) => {
                      setBillingEdited(true);
                      setPkg({ ...pkg, billing: e.target.value });
                    }}
                  >
                    <option value="MONTHLY">Per month</option>
                    <option value="YEARLY">Per year (AMC)</option>
                    <option value="ONE_TIME">One-time</option>
                  </select>
                </Field>
                <Field label="Plan shown on the quotation">
                  <input className="lm-input" value={pkg.planLabel} maxLength={80} onChange={(e) => setPkg({ ...pkg, planLabel: e.target.value })} />
                </Field>
                <Field label="Description">
                  <input className="lm-input" value={pkg.description} maxLength={200} onChange={(e) => setPkg({ ...pkg, description: e.target.value })} />
                </Field>
              </div>
            )}

            {/* The discount, right under the price: one flow from the price to the final amount. */}
            <div className="lm-label" style={{ margin: "18px 0 8px" }}>
              Discount (Rs.)
            </div>
            <div className="lm-form">
              <Field
                label={`Special discount (Rs.)${mainTotal > 0 ? ` - off the ${{ MONTHLY: "monthly", YEARLY: "yearly (AMC)", ONE_TIME: "one-time" }[mainBilling]} total` : ""}`}
                error={overLimit ? `You can give at most ${money(maxDiscount)} (set by the sales manager).` : ""}
                hint={maxDiscount !== null ? `Max ${money(maxDiscount)} - set by the sales manager.` : ""}
              >
                <input
                  className={`lm-input${overLimit ? " bad" : ""}`}
                  inputMode="decimal"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value.replace(/[^\d.]/g, ""))}
                  placeholder={maxDiscount !== null ? `Up to ${maxDiscount}` : "e.g. 5000"}
                />
              </Field>
              <div style={{ alignSelf: "end" }}>
                {mainTotal > 0 && (
                  <div style={{ border: "1px solid var(--lm-border)", borderRadius: 12, padding: "12px 14px", background: "#f8fafc", display: "grid", gap: 8 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                      <span className="muted">Subtotal</span>
                      <span className="muted">
                        {money(mainTotal)} {perText(mainBilling)}
                      </span>
                    </div>
                    {discountValue > 0 && (
                      // a plain line, as on the quotation (not highlighted); red only when it is too much
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", color: discountValue >= mainTotal || overLimit ? "var(--lm-danger)" : undefined }}>
                        <span className={discountValue >= mainTotal || overLimit ? "" : "muted"}>Special discount</span>
                        <span className={discountValue >= mainTotal || overLimit ? "" : "muted"}>- {money(discountValue)}</span>
                      </div>
                    )}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", borderTop: "1px solid var(--lm-border)", paddingTop: 8 }}>
                      <strong>Final amount</strong>
                      <strong style={{ fontSize: 18 }}>
                        {money(finalTotal)} <span style={{ fontSize: 13, fontWeight: 500 }}>{perText(mainBilling)}</span>
                      </strong>
                    </div>
                  </div>
                )}
                <label className={`lm-outlet${perOutlet ? " on" : ""}`}>
                  <input type="checkbox" checked={perOutlet} onChange={(e) => setPerOutlet(e.target.checked)} />
                  <span>
                    <strong>Price is per outlet</strong>
                    <small>The quotation says &quot;{PER_TEXT[mainBilling] === "one-time" ? "one-time" : PER_TEXT[mainBilling].replace("/ ", "per ")} + per outlet&quot;</small>
                  </span>
                </label>
              </div>
            </div>
          </Step>

          <Step no="5" title="Proposal details">
            {/* The title printed on the quotation, in bold. */}
            <div className="lm-label" style={{ marginBottom: 8 }}>Proposal title</div>
            <div className="lm-choice" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", marginBottom: 14 }}>
              {PROPOSAL_TYPES.map((o) => (
                <label key={o.key} className={`lm-radio tone-info${proposalType === o.key ? " on" : ""}`}>
                  <input type="radio" name="proposalType" checked={proposalType === o.key} onChange={() => setProposalType(o.key)} />
                  <span className="lm-radio-mark" />
                  <span>
                    <strong>{o.label}</strong>
                  </span>
                </label>
              ))}
            </div>
            <div className="lm-form">
              <Field label="Subject" wide>
                <textarea
                  className="lm-textarea"
                  style={{ minHeight: 64 }}
                  value={shownSubject}
                  maxLength={500}
                  onChange={(e) => {
                    setSubjectEdited(true);
                    setSubject(e.target.value);
                  }}
                />
              </Field>
              <Field label="Quotation date (printed on the PDF)">
                <input className="lm-input" type="date" value={quotationDate} onChange={(e) => changeQuotationDate(e.target.value)} />
              </Field>
              <Field label="Valid for (days)">
                <input className="lm-input" inputMode="numeric" value={validDays} onChange={(e) => setValidDays(e.target.value.replace(/\D/g, "").slice(0, 3))} />
              </Field>
              <Field label="Contract period (months)">
                <input
                  className="lm-input"
                  inputMode="numeric"
                  value={contractMonths}
                  disabled={oneTimeService}
                  style={oneTimeService ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                  onChange={(e) => setContractMonths(e.target.value.replace(/\D/g, "").slice(0, 2))}
                />
              </Field>
              <label style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer" }}>
                <input type="checkbox" checked={oneTimeService} onChange={(e) => setOneTimeService(e.target.checked)} />
                <span>One-time / fixed service (no contract months)</span>
              </label>
              {oneTimeService && (
                <Field label="Contract period text (printed on the PDF)">
                  <input
                    className="lm-input"
                    value={contractPeriodText}
                    maxLength={30}
                    placeholder="One-time Service"
                    onChange={(e) => setContractPeriodText(e.target.value)}
                  />
                </Field>
              )}
              <label style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer" }}>
                <input type="checkbox" checked={revised} onChange={(e) => setRevised(e.target.checked)} />
                <span>This is a revised proposal</span>
              </label>
            </div>
          </Step>

          <Step no="6" title="Value added services and terms">
            {/* One open / close bar for both lists (as Competitor on the lead form); starts closed. */}
            <button type="button" className={`lm-collapse${termsOpen ? " open" : ""}`} onClick={() => setTermsOpen((o) => !o)} aria-expanded={termsOpen} style={{ marginTop: 0, marginBottom: termsOpen ? 14 : 0 }}>
              <span className="lm-collapse-text">
                <strong>Terms &amp; conditions</strong>
                <span>{termsTicked ? `${termsTicked} ticked` : "Value added services and terms - click to choose"}</span>
              </span>
              <FiChevronDown className="lm-collapse-icon" />
            </button>
            {termsOpen && (
              <>
                <ClausePicker title="Value Added Services" clauses={master.clauses.filter((c) => c.kind === "VALUE_ADDED")} checked={checked} onToggle={toggleClause} extra={extraValue} onExtra={setExtraValue} />
                <ClausePicker title="Terms & Conditions" clauses={master.clauses.filter((c) => c.kind === "TERMS")} checked={checked} onToggle={toggleClause} extra={extraTerms} onExtra={setExtraTerms} />
              </>
            )}
          </Step>

          {!!error && <Note tone="danger">{error}</Note>}
        </>
      )}

      {previewUrl && (
        <PreviewOverlay
          url={previewUrl}
          fileName={proposalFileName(customer.name.trim())}
          onClose={() => {
            URL.revokeObjectURL(previewUrl);
            setPreviewUrl("");
          }}
        />
      )}
      {confirming && (
        <Alert
          icon={<FiSave />}
          title={editing ? "Save the new quotation and cancel the current one?" : "Save this quotation?"}
          onClose={() => setConfirming(false)}
          actions={(close) => (
            <>
              <Button variant="ghost" onClick={close} disabled={busy === "send"}>Back</Button>
              <Button icon={<FiSave />} busy={busy === "send"} disabled={!contractType} onClick={() => send(close)}>Save</Button>
            </>
          )}
        >
          <div className="lm-contract">
            <span className="lm-contract-label">Is this quotation for a one-time service or an AMC?</span>
            <div className="lm-contract-options" role="radiogroup">
              {[
                { key: "ONE_TIME", label: "One-time" },
                { key: "AMC", label: "AMC" },
              ].map((o) => (
                <button key={o.key} type="button" role="radio" aria-checked={contractType === o.key} className={`lm-contract-option${contractType === o.key ? " on" : ""}`} onClick={() => setContractType(o.key)}>
                  <strong>{o.label}</strong>
                </button>
              ))}
            </div>
          </div>
          {lead.stage === "WON" ? (
            <>The PDF is saved on the lead. It stays a <b>customer</b>.</>
          ) : (
            <>The PDF is saved on the lead, and the lead moves to <b>Quotation Sent</b>.</>
          )}
          {editing && (
            <>
              {" "}
              The current one stays in the list, marked <b>Cancelled - replaced</b> by the new one.
            </>
          )}{" "}
          You can then open the PDF from the Quotations tab and share it with the customer.
        </Alert>
      )}
    </Modal>
  );
}
