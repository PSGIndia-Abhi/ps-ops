import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { FiArrowRight, FiBookmark, FiCheck, FiCheckCircle, FiClock, FiCreditCard, FiEdit2, FiFileText, FiMail, FiMapPin, FiPaperclip, FiPlus, FiRefreshCw, FiPrinter, FiUploadCloud, FiX } from "react-icons/fi";
import { ApiError, billingGet, billingPost, billingPut, billingUpload, qs, useBilling } from "./billingApi";
import { GST_RATES, gstHint } from "./calc";
import { CATEGORY_LABEL, amount, dmy, frequencyText, initials, monthLabel, nextBilling, today, typeLabel, unitOf } from "./format";
import DescriptionPicker from "./DescriptionPicker";
import FrequencySelect from "./FrequencySelect";
import { DeliveryFields } from "./InvoiceDelivery";
import { deliveryBody, deliveryFrom, deliveryProblem } from "./delivery";
import { STATES } from "./states";
import { Field, Msg, BackButton } from "./ui";
import { QtyOneSwitch } from "./IssueDialog";
import ServiceToField from "./ServiceToField";
import BillDayField from "./BillDayField";
import PoAreaField from "./PoAreaField";
import { poAreasBody, poAreasProblem, poAreasText } from "./poAreas";
import { deepCleaningServices, pestServices } from "../../components/CreateBookingModal";

// New contract, one step at a time, with everything billing needs in one place:
//   1 Customer      - the customer and its billing profile (Bill To, GSTIN, GST state, payment terms)
//   2 Contract      - billing type, frequency, timing, dates, GST, shortfall rule, description
//   3 Purchase order - only when one is needed: pick one or add a new one here
//   4 Services      - the service, its amount and (Service Plan permission) how many per month
//   6 Print & email - print copies, invoice emails, auto-email, bill-by day (per outlet if needed);
//                     saved on Next (the customer's, used by all its invoices). Not for a group contract.
//   5 Review        - the checklist, then Create
// The billing profile (step 1) and a new PO (step 3) are saved when Next is pressed, since they
// are useful on their own; the contract is created only at the last step.
// The customer type (Commercial / Residential) stays on the customer (Companies screen).

// Chemical is not a billing type here: an AMC / One-time / Termite contract bills services,
// chemicals or both ("What is billed" below). Older CHEMICAL contracts keep working as they are.
const TYPES = [["AMC", "AMC"], ["ONE_TIME", "One-time"], ["TERMITE", "Termite"]];
const PO_TYPES = ["CHEMICAL", "TERMITE"]; // always billed against a PO

// The description suggested for a bill of services (SERVICE) or of chemicals (CHEMICAL), by billing type.
// Never one combined wording: services and chemicals each have their own. It is only a default:
// the user can pick another saved wording or type their own.
function suggestDescription(billingType, frequencyMonths, kind) {
  const once = billingType === "ONE_TIME";
  const when = once ? "for {period}" : Number(frequencyMonths) > 1 ? "for {from_month} to {to_month}" : "for the month of {month}";
  if (kind === "CHEMICAL") return `Towards charges for the chemical charges ${when}`;
  if (billingType === "TERMITE") return "Termite Treatment";
  if (once) return "Pest control service carried out on {period}";
  return `Towards charges for the Pest control service carried out ${when}`;
}
/** Review: a small "✎ Edit" button that goes back to a step. */
const EditStep = ({ onClick, label }) => (
  <button type="button" className="nc-rv-edit" onClick={onClick} aria-label={`Edit ${label}`}><FiEdit2 aria-hidden="true" /> Edit</button>
);
const ordinalDay = (d) => `${d}${d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th"}`;
const STEP_NAMES = { 1: "Customer", 2: "Contract", 3: "Purchase order", 4: "Services & prices", 6: "Print & email", 5: "Review" };
const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z][0-9A-Z][0-9A-Z]$/;
const SQM = "sq.m";
const SQFT = "sq.ft";
// Termite bill structure: priced per square meter or per square foot of treated area (the line's unit)
const AREA_UNITS = [[SQM, "Square meter (sq. m)"], [SQFT, "Square feet (sq. ft)"]];

let lineKey = 0;
// kind: SERVICE (from the service list) or CHEMICAL (typed; remembered for other customers).
// group: optional invoice line summary - lines with the same summary print as ONE invoice line.
// qty: services per month (agreed) for a service, typed quantity for a chemical.
// site: the outlet the service is for ("" = the whole customer / all outlets).
const newLine = (termite, kind = "SERVICE", site = "") => ({ key: (lineKey += 1), kind, site, item_name: "", rate: "", area: "", qty: kind === "CHEMICAL" ? 1 : kind === "SERVICE" && !termite ? 1 : "", group: "", picked: false });
// Group based: one service line per ticked company - the item name on the invoice is its outlet
// (or the company name when it has none / several), quantity = services per month, rate = bill value.
// the short code when a service has one: "General Pest Control (GPC)" -> "GPC"
const tagOf = (svc) => /\(([^()]+)\)\s*$/.exec(svc || "")?.[1] || svc || "";
// Group based: one line per outlet of a ticked company (outlets in `off` are left out). The item name on
// the invoice is the company name, with the outlet when the company has several.
const outletUnits = (c, off = []) => {
  const sites = c.sites || [];
  if (sites.length <= 1) return [{ company: c, site: sites[0]?.site_id || "", outlet: sites[0]?.name || "", name: c.name }];
  return sites.filter((s) => !off.includes(s.site_id)).map((s) => ({ company: c, site: s.site_id, outlet: s.name, name: `${c.name} - ${s.name}` }));
};
/** Group based: the amounts of a list of services added up ("" when none is typed). */
const svcSum = (svcs) => (svcs.some((s) => s.rate !== "") ? String(Math.round(svcs.reduce((t, s) => t + (Number(s.rate) || 0), 0) * 100) / 100) : "");
/** Group based: the services' own quantities per month added up (0 when none is typed). */
const svcQty = (svcs) => svcs.reduce((t, s) => t + (Number(s.qty) > 0 ? Number(s.qty) : 0), 0);
const NO_SVCS = [{ name: "", rate: "" }];
// The bill value is shared equally by the services; amounts filled that way are `auto`, typed ones are not.
// These return { services, bill } - the amounts always add up to the bill value, except while a typed
// amount is more than it (the form then says so).
const paise = (v) => Math.round((Number(v) || 0) * 100);
/** Shares `total` (paise) equally over the services `on` picks; odd paise go to the first ones. */
const shareOut = (svcs, total, on) => {
  const n = svcs.filter(on).length;
  let k = 0;
  return svcs.map((s) => (on(s) ? { ...s, auto: true, rate: String((Math.floor(total / n) + (k++ < total % n ? 1 : 0)) / 100) } : s));
};
const isAuto = (s) => Boolean(s.auto);
/** The amounts filled automatically take what the typed ones leave; with none, the bill value is their sum. */
const balance = (svcs, bill) => {
  if (bill === "" || !svcs.some(isAuto)) return { services: svcs, bill: svcSum(svcs) };
  const typed = svcs.reduce((t, s) => t + (s.auto ? 0 : paise(s.rate)), 0);
  return { services: shareOut(svcs, Math.max(0, paise(bill) - typed), isAuto), bill };
};
/** Bill value typed: divided equally again. */
const withBill = (svcs, bill) => ({ services: bill === "" ? svcs.map((s) => ({ ...s, rate: "", auto: false })) : shareOut(svcs, paise(bill), () => true), bill });
/** One service's amount typed. */
const withAmount = (svcs, bill, i, rate) => balance(svcs.map((s, j) => (j === i ? { ...s, rate, auto: false } : s)), bill);
/** A service added: the bill value is divided again, unless every amount was typed by hand. */
const withAdded = (svcs, bill) => {
  if (bill === "" || (svcs.length > 1 && !svcs.some(isAuto))) return { services: [...svcs, { name: "", rate: "" }], bill };
  return balance([...(svcs.length === 1 ? [{ ...svcs[0], auto: true }] : svcs), { name: "", rate: "", auto: true }], bill);
};
const withRemoved = (svcs, bill, i) => balance(svcs.filter((_, j) => j !== i), bill);
/** The services' amounts do not come to the bill value. */
const offBill = (svcs, bill) => svcSum(svcs) !== "" && paise(svcSum(svcs)) !== paise(bill);
/** Group based, "Separate": the services of one company line. */
const lineSvcs = (l) => (l.svcs?.length ? l.svcs : NO_SVCS);
/** The services as saved on a line: the full names, or the short codes when too long (100 characters);
 *  a service added more than once is named once, its quantities added up. Its own quantity per month
 *  is added when typed: the monthly SOS reads this text to list the company's services one by one
 *  (servicesOf in sos.service.js), so keep the "name · 4/month + name · 8/month" form. */
const svcText = (svcs) => {
  const text = (nameOf) => {
    const byName = new Map();
    for (const s of svcs) if (s.name) byName.set(nameOf(s.name), (byName.get(nameOf(s.name)) || 0) + (Number(s.qty) || 0));
    return [...byName].map(([name, qty]) => `${name}${qty > 0 ? ` · ${qty}/month` : ""}`).join(" + ");
  };
  const full = text((n) => n);
  return full.length <= 100 ? full : text(tagOf);
};
const companyLine = (u) => ({ ...newLine(false, "SERVICE"), company: u.company.company_id, site: u.site, item_name: u.name, base: u.name });
/** An address on one line (its lines joined with commas) - the review shows it cut with "...". */
const oneLine = (text) => String(text || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean).join(", ");
const lineTotal = (l, termite) => Number(l.rate) * (termite && l.kind === "SERVICE" ? Number(l.area) || 0 : Number(l.qty) || 0);
/**
 * A month amount typed on a service line (whole rupees), divided by the services per month: the rate
 * per service to 4 decimals, so rate x services comes back to the typed amount (18,500 / 12 =
 * 1,541.6667 -> 18,500.00). The rate is stored with 4 decimals; amounts stay at 2.
 */
const rateFromMonth = (month, qty) => (month === "" ? "" : String(Math.round(((Number(month) || 0) / (Number(qty) || 1)) * 10000) / 10000));
/** The month amount shown for a line: rate x services, to the paisa (no decimals when whole). */
const monthOf = (l, termite) => String(Math.round(lineTotal(l, termite) * 100) / 100);
/** Whole rupees only in the month box. */
const wholeRupees = (v) => (v === "" ? "" : String(Math.max(0, Math.floor(Number(v)) || 0)));

export default function NewContract() {
  const { me } = useOutletContext();
  const navigate = useNavigate();
  const canPlan = me.can("MANAGE_SERVICE_PLANS");
  const { data: customers } = useBilling("/customers");

  const [step, setStep] = useState(1);
  const [msg, setMsg] = useState({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null); // { id, code, planNote }

  // 1. customer + billing profile
  // Opened from a customer's profile (?company=COMP12): that customer is chosen already.
  const [searchParams] = useSearchParams();
  const [companyId, setCompanyId] = useState(searchParams.get("company") || "");
  // Group based contract (?type=group): a group, the ticked companies of it, one Bill To for the
  // group. The first ticked company is the contract's main company (the later steps use it).
  const groupMode = searchParams.get("type") === "group";
  const { data: contractGroups, error: groupsError, reload: reloadGroups } = useBilling(groupMode ? "/contract-groups" : null);
  const [groupId, setGroupId] = useState("");
  const [groupCompanyIds, setGroupCompanyIds] = useState([]);
  const [groupSitesOff, setGroupSitesOff] = useState([]); // outlets of the ticked companies left out of the contract
  const group = (contractGroups || []).find((g) => g.id === groupId) || null;
  const [profile, setProfile] = useState(null); // the form; null while loading
  const [profileSaved, setProfileSaved] = useState(false);
  // Invoice delivery (print copies, email): loaded with the customer, saved with the Bill To on Next.
  const [delivery, setDelivery] = useState(null);
  const customer = (customers || []).find((c) => c.company_id === companyId) || null;
  const pickedCompanies = (group?.companies || []).filter((c) => groupCompanyIds.includes(c.company_id));
  const groupUnits = pickedCompanies.flatMap((c) => outletUnits(c, groupSitesOff));
  // A company that already has a contract (company based, or another group contract) cannot be ticked;
  // the rest of the group can. Ticks kept in an older draft for such a company are taken off.
  useEffect(() => {
    if (!groupMode || !group) return;
    const taken = new Set(group.companies.filter((c) => c.contract).map((c) => c.company_id));
    if (taken.size) setGroupCompanyIds((ids) => (ids.some((x) => taken.has(x)) ? ids.filter((x) => !taken.has(x)) : ids));
  }, [groupMode, group]);
  // The main company follows the ticks (the first ticked one, in the group's order).
  useEffect(() => {
    if (!groupMode) return;
    const first = (group?.companies || []).find((c) => groupCompanyIds.includes(c.company_id))?.company_id || "";
    setCompanyId((cur) => (cur === first ? cur : first));
  }, [groupMode, group, groupCompanyIds]);
  const residential = customer?.category === "RESIDENTIAL";
  // One contract per customer: a customer that already has one (not ended) cannot get another here -
  // its contract is opened instead. (The server checks it too, also for group contracts.)
  // Its contract is its own or a group contract that covers it (customer.contract, from /customers).
  const existingContract = (!groupMode && customer?.contract) || null;
  // The list offers only customers without a contract. One already chosen stays in it (e.g. opened from
  // its profile), so the "already has a contract" note can show.
  const customerChoices = (customers || []).filter((c) => !c.contract || c.company_id === companyId);
  const customerSelect = useRef(null);

  // 2. contract terms
  const [terms, setTerms] = useState({
    billing_type: "AMC", frequency_months: 1, frequency_unit: "MONTH", bill_timing: "ARREARS", bill_day: 31, start_date: today(), end_date: "", first_bill_from: "",
    shortfall_billing: "PRO_RATA", gst_applicable: true, gst_rate: 18, po_required: false, description_template: null, notes: "",
    separate_bills: null, chemical_description_template: null,
    qty_as_one: true, // "Quantity as 1": invoice lines print amount x 1 (default ✓)
  });
  const setT = (patch) => setTerms((t) => ({ ...t, ...patch }));
  const termite = terms.billing_type === "TERMITE";
  const areaUnit = terms.area_unit === SQFT ? SQFT : SQM;
  // Termite: each item has its own unit (sq. m / sq. ft), chosen in step 4. An item without one (a draft
  // saved before units were per item) uses the contract's old unit, sq. m by default.
  const lineUnit = (l) => (l?.unit === SQFT || l?.unit === SQM ? l.unit : areaUnit);
  const unitText = (u) => (u === SQFT ? "sq. ft" : "sq. m");
  const gstOn = !residential && terms.gst_applicable !== false;
  const needsPo = PO_TYPES.includes(terms.billing_type) || terms.po_required;

  // 3. purchase order
  const [poId, setPoId] = useState("");
  const [addingPo, setAddingPo] = useState(false);
  const [po, setPo] = useState({ po_number: "", po_date: today(), valid_from: "", expiry_date: "", open: false, po_amount: "", areas: [], kind: "STANDARD", remarks: "" });
  const setP = (patch) => setPo((p) => ({ ...p, ...patch }));
  const { data: poData, reload: reloadPos } = useBilling(companyId && needsPo ? `/pos${qs({ company_id: companyId, status: "ACTIVE" })}` : null);
  const poRows = (poData?.rows || []).filter((p) => p.display_status !== "EXPIRED" && !p.contract_id);
  const emptyPo = { po_number: "", po_date: today(), valid_from: "", expiry_date: "", open: false, po_amount: "", areas: [], kind: "STANDARD", remarks: "" };
  // Picking an existing PO fills in its details (shown, not edited, here).
  function choosePo(id) {
    const p = poRows.find((x) => x.id === id);
    setPoId(id);
    setAddingPo(false);
    setPo(p
      ? { po_number: p.po_number, po_date: p.po_date || "", valid_from: p.valid_from || "", expiry_date: p.expiry_date || "", open: Boolean(p.is_open_po), po_amount: p.po_amount ?? "", areas: p.areas || [], kind: p.kind || "STANDARD", remarks: p.remarks || "" }
      : emptyPo);
  }
  function startNewPo() {
    setPoId("");
    setAddingPo(true);
    setPo(emptyPo);
  }
  function cancelNewPo() {
    setAddingPo(false);
    setPo(emptyPo);
    setMsg({});
  }

  // 4. services and prices
  const [lines, setLines] = useState([newLine(false)]);
  const termiteUnits = termite ? [...new Set(lines.filter((l) => l.kind === "SERVICE").map(lineUnit))] : [];
  // one unit for all the items: that unit; mixed: "sq. m / sq. ft"
  // Termite: the rates per sq. ft / sq. m come from the PO (its "PO area and rate"); the Price step
  // then only names the items and picks their unit.
  const poRates = termite ? (po.areas || []).filter((a) => Number(a.rate) > 0) : [];
  const poRateFor = (u) => poRates.find((a) => a.unit === u)?.rate;
  const areaLabel = termiteUnits.length > 1 ? "sq. m / sq. ft" : unitText(termiteUnits[0] || areaUnit);
  const setLine = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  // Services and / or chemicals: lines of a kind that is switched off are kept but not saved.
  const [kinds, setKinds] = useState({ SERVICE: true, CHEMICAL: false });
  const { data: chemicals } = useBilling("/chemicals");
  // Services are set here, in the customer's billing profile: outlet, service, services per month
  // (agreed) and rate per service. The Service Coordinator's monthly SOS then says how many were
  // completed; Fixed amount bills the agreed number, Service based the completed number.
  const [groupText, setGroupText] = useState("");
  // Group based: the services done at the outlets (one or more, "+ Add service" under them; for the
  // monthly SOS) and one line per ticked company (item name = its outlet, bill value, quantity).
  // Each service has its amount; together they are the bill value of every outlet (groupMain.bill, filled
  // into the company lines unless a line's bill value was typed by hand). The bill value is divided
  // equally over the services until an amount is typed. A service's own quantity per month is optional;
  // added up they fill the company line's quantity, unless that was typed by hand (qtyEdited). The bill
  // is always bill value x the line's quantity.
  // mode: ALL = the services are chosen once for every company; SEPARATE = each company line has its
  // own services (line.svcs), whose amounts make that line's bill value.
  const [groupMain, setGroupMain] = useState({ mode: "ALL", services: NO_SVCS, bill: "" });
  const separateSvcs = groupMain.mode === "SEPARATE";
  const chosenSvcs = groupMain.services.map((s) => s.name).filter(Boolean);
  const groupBill = groupMain.bill ?? svcSum(groupMain.services);
  const setGroupSvcs = (r) => setGroupMain((m) => ({ ...m, ...r }));
  const applySvcRate = () => setLines((ls) => ls.map((l) => (l.company ? { ...l, rate: groupBill, rateEdited: false } : l)));
  const svcOf = (l) => svcText(separateSvcs ? lineSvcs(l) : groupMain.services);
  const svcQtyOf = (l) => svcQty(separateSvcs ? lineSvcs(l) : groupMain.services);
  /** Separate: a company's services and bill value, kept together. */
  const setLineSvcs = (key, r) => setLine(key, { svcs: r.services, rate: r.bill });
  // All <-> Separate. Separate starts from the services already chosen for all; each side keeps its own
  // choices. A bill value typed for one company under All is kept (allRate) and divided over its services.
  function changeSvcMode(mode) {
    if (mode === (groupMain.mode || "ALL")) return;
    setGroupMain((m) => ({ ...m, mode }));
    setLines((ls) => ls.map((l) => {
      if (!l.company) return l;
      if (mode === "ALL") return { ...l, rate: l.rateEdited ? l.allRate ?? l.rate : groupBill };
      const own = l.svcs ? { services: l.svcs, bill: svcSum(l.svcs) }
        : l.rateEdited && l.rate !== "" ? withBill(groupMain.services, l.rate) : { services: groupMain.services, bill: groupBill };
      return { ...l, allRate: l.rate, svcs: own.services, rate: own.bill };
    }));
  }
  const groupLines = groupMode && !termite;
  // which companies have a line now: when it does not match the ticks (a restored draft, a reload),
  // the lines are made again below
  const companySig = lines.filter((l) => l.company).map((l) => `${l.company}|${l.site || ""}`).join(",");
  useEffect(() => {
    if (!groupMode || !group) return;
    setLines((ls) => {
      if (termite) {
        // termite work is priced per sq. m / sq. ft (Bill structure); the company lines are dropped
        if (!ls.some((l) => l.company)) return ls;
        const kept = ls.filter((l) => !l.company);
        return kept.some((l) => l.kind === "SERVICE") ? kept : [newLine(true, "SERVICE"), ...kept];
      }
      // one line per ticked outlet (typed values kept), then the chemicals
      const rows = groupUnits.map((u) => {
        const l = ls.find((x) => x.company === u.company.company_id && (x.site || "") === u.site && !x.extra) || companyLine(u);
        // a name not typed by hand is the company (+ outlet) name (also for lines kept from an earlier draft)
        return !l.edited && (l.item_name !== u.name || l.base !== u.name) ? { ...l, item_name: u.name, base: u.name } : l;
      });
      const next = [...rows, ...ls.filter((l) => !l.company && l.kind !== "SERVICE")];
      return next.length === ls.length && next.every((l, i) => l === ls[i]) ? ls : next;
    });
    // pickedCompanies follows group + groupCompanyIds; companySig follows the lines
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupMode, group, groupCompanyIds, groupSitesOff, termite, companySig]);
  // The services' amounts added up go into every company line not typed by hand (new lines too).
  useEffect(() => {
    if (!groupMode || separateSvcs || groupBill === "") return;
    const want = groupBill;
    setLines((ls) => (ls.some((l) => l.company && !l.rateEdited && l.rate !== want)
      ? ls.map((l) => (l.company && !l.rateEdited ? { ...l, rate: want } : l))
      : ls));
  }, [groupMode, separateSvcs, groupBill, group, groupCompanyIds, termite]);
  // The services' quantities per month added up go into every company line whose quantity was not typed
  // by hand; when they are all cleared, a quantity filled this way (qtyAuto) goes back to 1.
  useEffect(() => {
    if (!groupMode || termite) return;
    const filled = (l) => {
      if (!l.company || l.qtyEdited) return l;
      const sum = svcQty(separateSvcs ? lineSvcs(l) : groupMain.services);
      if (!sum) return l.qtyAuto ? { ...l, qty: 1, qtyAuto: false } : l;
      return l.qtyAuto && l.qty === sum ? l : { ...l, qty: sum, qtyAuto: true };
    };
    setLines((ls) => (ls.some((l) => filled(l) !== l) ? ls.map(filled) : ls));
  }, [groupMode, termite, separateSvcs, groupMain.services, lines]);
  function toggleKind(kind) {
    const next = { ...kinds, [kind]: !kinds[kind] };
    if (!next.SERVICE && !next.CHEMICAL) return; // at least one
    setKinds(next);
    if (next[kind] && !lines.some((l) => l.kind === kind)) setLines((ls) => [...ls, newLine(false, kind)]);
  }
  // Termite is billed on the treated area only: one or more termite items (each rate per sq. m /
  // sq. ft × its own area from the SOS), no services to pick, no chemicals and no item summaries.
  // (Also tidies a draft restored from before this rule.)
  useEffect(() => {
    if (!termite) return;
    if (kinds.CHEMICAL || !kinds.SERVICE) setKinds({ SERVICE: true, CHEMICAL: false });
    setLines((ls) => {
      const svc = ls.filter((l) => l.kind === "SERVICE");
      if (svc.length && svc.length === ls.length && svc.every((l) => !l.group && !l.picked)) return ls;
      return svc.length ? svc.map((l) => ({ ...l, group: "", picked: false })) : [newLine(true)];
    });
  }, [termite, kinds.CHEMICAL, kinds.SERVICE]);
  const { data: options } = useBilling(companyId ? `/service-options${qs({ company_id: companyId })}` : null);
  const sites = options?.sites || [];
  // Several outlets: each service line says which outlet it is for (or "All outlets").
  const multiOutlet = sites.length > 1;
  const ALL = "*";
  const serviceGroups = useMemo(() => groupsFor(options), [options]);

  const steps = [
    { n: 1, title: groupMode ? "Group" : "Customer" },
    { n: 2, title: "Contract" },
    ...(needsPo ? [{ n: 3, title: "Purchase order" }] : []),
    { n: 4, title: "Services & prices" },
    { n: 6, title: "Print & email" },
    { n: 5, title: "Review" },
  ];
  const at = steps.findIndex((s) => s.n === step);

  // ---- unfinished contract: kept on this device, offered again next time ------------------------
  // Everything typed is saved in this browser (localStorage) as you go. Leaving and coming back
  // shows "Continue" / "Start over". Nothing is sent to the server until "Create contract".
  const draftKey = `bl-new-contract${groupMode ? "-group" : ""}:${localStorage.getItem("userId") || "me"}`;
  const [resume, setResume] = useState(() => {
    try {
      const d = JSON.parse(localStorage.getItem(draftKey) || "null");
      return d && d.v === 1 && Date.now() - d.savedAt < 30 * 86400000 && d.companyId ? d : null;
    } catch {
      return null;
    }
  });
  const [savedAt, setSavedAt] = useState(null);
  useEffect(() => {
    if (resume || done || !companyId) return undefined; // not while the "continue?" choice is open
    const id = setTimeout(() => {
      try {
        const now = Date.now();
        localStorage.setItem(draftKey, JSON.stringify({
          v: 1, savedAt: now, step, companyId, customerName: (groupMode ? group?.name : customer?.name) || "", stepsTotal: steps.length,
          terms, lines, kinds, poId, addingPo, po, groupText, groupId, groupCompanyIds, groupSitesOff, groupMain,
        }));
        setSavedAt(now);
      } catch { /* storage full or blocked: the form still works */ }
    }, 400);
    return () => clearTimeout(id);
    // steps / customer are derived from the saved fields
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resume, done, companyId, step, terms, lines, kinds, poId, addingPo, po, groupText, groupId, groupCompanyIds, groupSitesOff, groupMain]);
  function continueDraft() {
    const d = resume;
    lineKey = Math.max(lineKey, ...d.lines.map((l) => Number(l.key) || 0));
    setCompanyId(d.companyId);
    setProfile(null);
    // A draft saved when "Chemical" was still a billing type: AMC billing chemicals.
    const oldChemical = d.terms?.billing_type === "CHEMICAL";
    setTerms(oldChemical ? { ...d.terms, billing_type: "AMC" } : d.terms);
    // (a company quantity typed in a draft from before the services' quantities filled it is kept)
    setLines(d.lines.map((l) => (l.company && !l.qtyAuto && l.qtyEdited === undefined && Number(l.qty) !== 1 ? { ...l, qtyEdited: true } : l)));
    setKinds(oldChemical ? { SERVICE: false, CHEMICAL: true } : d.kinds);
    setPoId(d.poId || "");
    setAddingPo(Boolean(d.addingPo));
    setPo(d.po);
    setGroupText(d.groupText || "");
    if (groupMode) {
      setGroupId(d.groupId || "");
      setGroupCompanyIds(d.groupCompanyIds || []);
      setGroupSitesOff(d.groupSitesOff || []);
      const svcs = (d.groupMain?.services || [d.groupMain?.service || d.groupSvcs?.[0]?.service || d.groupService || ""])
        .map((s) => (typeof s === "string" ? { name: s, rate: "" } : s));
      setGroupMain({ mode: d.groupMain?.mode === "SEPARATE" ? "SEPARATE" : "ALL", services: svcs.length ? svcs : NO_SVCS, bill: d.groupMain?.bill ?? svcSum(svcs) });
    }
    setStep(d.step);
    setResume(null);
    // a group contract is named by its group (drafts saved earlier kept the main company's name)
    const groupName = groupMode ? (contractGroups || []).find((g) => g.id === d.groupId)?.name : null;
    setMsg({ ok: `Continuing your contract for ${groupName || d.customerName || (groupMode ? "the group" : "the customer")}.` });
  }
  function startOver() {
    try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
    setResume(null);
  }
  const clearDraft = () => { try { localStorage.removeItem(draftKey); } catch { /* ignore */ } };
  // An unfinished contract for the chosen customer blocks starting another one for it: continue
  // it or discard it first. Checks this kind's draft (while "Continue?" is still open) and the
  // other kind's draft (service based <-> group based).
  const otherDraftKey = `bl-new-contract${groupMode ? "" : "-group"}:${localStorage.getItem("userId") || "me"}`;
  const [otherDraft, setOtherDraft] = useState(() => {
    try {
      const d = JSON.parse(localStorage.getItem(otherDraftKey) || "null");
      return d && d.v === 1 && Date.now() - d.savedAt < 30 * 86400000 && d.companyId ? d : null;
    } catch {
      return null;
    }
  });
  const sameCustomer = (d) => Boolean(d && companyId && String(d.companyId) === String(companyId));
  // Service based form only (the group form picks a group, not one customer).
  const blockingDraft = groupMode ? null : sameCustomer(resume) ? { ...resume, other: false } : sameCustomer(otherDraft) ? { ...otherDraft, other: true } : null;
  function continueBlockingDraft() {
    if (!blockingDraft.other) { continueDraft(); return; }
    // The other kind's form: a full load so it starts from that draft.
    window.location.assign(`/billing/contracts/new?${groupMode ? "" : "type=group&"}resume=1`);
  }
  function discardBlockingDraft() {
    if (!blockingDraft.other) { startOver(); return; }
    try { localStorage.removeItem(otherDraftKey); } catch { /* ignore */ }
    setOtherDraft(null);
  }
  const savedOn = (t) => new Date(t).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  // Opened from the Contracts list's Draft row (?resume=1): continue the draft straight away.
  useEffect(() => {
    if (searchParams.get("resume") === "1" && resume) continueDraft();
    // once, on open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The first invoice starts at "First bill from" when given (billed elsewhere until then), else at the start date.
  const next = nextBilling(terms, terms.first_bill_from || terms.start_date);

  // Description on invoice: required, typed or picked from the master list. Until it is touched, the wording
  // that fits the billing type and what is billed (services / chemicals / both) is suggested.
  // Both ticked: "Separate bills?" (terms.separate_bills, null until answered). Separate = still ONE
  // contract; each period the Bill Run makes a services invoice and a chemicals invoice, each with its
  // own description, same PO.
  const both = kinds.SERVICE && kinds.CHEMICAL;
  const separate = both && terms.separate_bills === true;
  // The main description: services (or the only kind billed); a single bill for both uses the services wording.
  const suggested = suggestDescription(terms.billing_type, terms.frequency_months, kinds.SERVICE ? "SERVICE" : "CHEMICAL");
  const description = (terms.description_template ?? suggested).trim();
  const suggestedChemical = suggestDescription(terms.billing_type, terms.frequency_months, "CHEMICAL");
  const chemicalDescription = (terms.chemical_description_template ?? suggestedChemical).trim();

  // Load the customer's billing profile, or start a new one from the customer's details.
  // (A group contract uses the group's Bill To instead, loaded below.)
  useEffect(() => {
    if (!companyId || groupMode) return undefined;
    let live = true;
    billingGet(`/profiles/${encodeURIComponent(companyId)}`)
      .catch((err) => (err instanceof ApiError && err.status === 404 ? null : Promise.reject(err)))
      .then((p) => {
        if (!live) return;
        setProfileSaved(Boolean(p));
        setProfile(p
          ? { billing_name: p.billing_name || "", gst_number: p.gst_number || "", billing_address: p.billing_address || "", state_code: p.state_code || "29", payment_terms_days: p.payment_terms_days ?? 30,
              service_offered_to: p.service_offered_to || "", service_to_on: Boolean(p.service_offered_to) }
          : { billing_name: "", gst_number: customer?.gst_number || "", billing_address: "", state_code: "29", payment_terms_days: 30, service_offered_to: "", service_to_on: false });
      })
      .catch((err) => live && setMsg({ error: err.message }));
    return () => {
      live = false;
    };
    // customer is looked up from companyId; reloading on its identity alone would refetch needlessly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  // The customer's invoice delivery settings (defaults when it has none yet). A new contract
  // starts with the late alert on (bill by the 25th) unless the customer already has a day, and with
  // "Email invoices automatically" ticked unless the customer already has its emails set up (then its
  // own choice stays).
  const withBillByDefault = (f, data) => ({ ...f, bill_by_day: f.bill_by_day || 25, auto_email: f.auto_email || !data?.settings?.email_parts?.some((x) => x?.to?.length) });
  // Review: the emails as typed - each email's To, with its CC in brackets ("" when none has a To).
  const emailText = (delivery?.parts || [])
    .filter((x) => (x.to || "").trim())
    .map((x) => `${x.to.trim()}${(x.cc || "").trim() ? ` (cc ${x.cc.trim()})` : ""}`)
    .join("; ");
  // Group contract: print copies and email for the group's invoice, kept with the main company (the
  // first ticked one, which the invoice is made under); no per-outlet settings (one invoice for the group).
  useEffect(() => {
    setDelivery(null);
    if (!companyId) return undefined;
    let live = true;
    billingGet(`/customer-profiles/${encodeURIComponent(companyId)}`)
      .then((d) => {
        if (!live) return;
        const form = withBillByDefault(deliveryFrom(d), d);
        setDelivery(groupMode ? { ...form, outlets: [] } : form);
      })
      .catch(() => live && setDelivery(withBillByDefault(deliveryFrom(null))));
    return () => {
      live = false;
    };
  }, [companyId, groupMode]);

  // The group's Bill To: loaded when the group is chosen, or started from the group's name.
  useEffect(() => {
    if (!groupMode || !groupId) return undefined;
    let live = true;
    setProfile(null);
    billingGet(`/group-profiles/${encodeURIComponent(groupId)}`)
      .catch((err) => (err instanceof ApiError && err.status === 404 ? null : Promise.reject(err)))
      .then((p) => {
        if (!live) return;
        setProfileSaved(Boolean(p));
        setProfile(p
          ? { billing_name: p.billing_name || group?.name || "", gst_number: p.gst_number || "", billing_address: p.billing_address || "", state_code: p.state_code || "29", payment_terms_days: p.payment_terms_days ?? 30,
              service_offered_to: p.service_offered_to || "", service_to_on: Boolean(p.service_offered_to) }
          : { billing_name: group?.name || "", gst_number: "", billing_address: "", state_code: "29", payment_terms_days: 30, service_offered_to: "", service_to_on: false });
      })
      .catch((err) => live && setMsg({ error: err.message }));
    return () => {
      live = false;
    };
    // group is looked up from groupId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupMode, groupId]);

  function chooseGroup(id) {
    setGroupId(id);
    setGroupCompanyIds([]);
    setGroupSitesOff([]);
    setProfile(null);
    setProfileSaved(false);
    setPoId("");
    setAddingPo(false);
    setPo(emptyPo);
    setMsg({});
  }
  const toggleCompany = (id) => setGroupCompanyIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  // One card per outlet (a company with one or no outlet: one card). An outlet card ticks its company with
  // just that outlet; unticking its last outlet unticks the company.
  const outletCards = (group?.companies || []).flatMap((c) => ((c.sites || []).length > 1
    ? c.sites.map((s) => ({ key: `${c.company_id}|${s.site_id}`, company: c, site: s }))
    : [{ key: c.company_id, company: c, site: null }]));
  const cardOn = (k) => groupCompanyIds.includes(k.company.company_id) && (!k.site || !groupSitesOff.includes(k.site.site_id));
  const freeCards = outletCards.filter((k) => !k.company.contract);
  function toggleCard(k) {
    const id = k.company.company_id;
    if (k.company.contract) return undefined;
    if (!k.site) return toggleCompany(id);
    const others = k.company.sites.filter((s) => s.site_id !== k.site.site_id).map((s) => s.site_id);
    if (!groupCompanyIds.includes(id)) {
      setGroupCompanyIds((ids) => [...ids, id]);
      setGroupSitesOff((off) => [...off.filter((x) => x !== k.site.site_id), ...others.filter((x) => !off.includes(x))]);
    } else if (groupSitesOff.includes(k.site.site_id)) {
      setGroupSitesOff((off) => off.filter((x) => x !== k.site.site_id));
    } else if (others.every((x) => groupSitesOff.includes(x))) {
      // its last outlet: the company is unticked (and its outlets reset)
      setGroupCompanyIds((ids) => ids.filter((x) => x !== id));
      setGroupSitesOff((off) => off.filter((x) => !others.includes(x)));
    } else {
      setGroupSitesOff((off) => [...off, k.site.site_id]);
    }
    return undefined;
  }

  // PO copy for a new PO (step 3): checked here, uploaded after the PO is saved on Next
  const [poFile, setPoFile] = useState(null);
  function pickPoFile(e) {
    const picked = e.target.files?.[0] || null;
    e.target.value = "";
    if (!picked) return;
    if (!["application/pdf", "image/png", "image/jpeg"].includes(picked.type)) { setMsg({ error: "The PO copy must be a PDF, JPG or PNG." }); return; }
    if (picked.size > 3 * 1024 * 1024) { setMsg({ error: "The PO copy is too large (max 3 MB)." }); return; }
    setMsg({});
    setPoFile(picked);
  }

  function chooseCustomer(id) {
    setCompanyId(id);
    setProfile(null);
    setProfileSaved(false);
    setPoId("");
    setAddingPo(false);
    setPo(emptyPo);
    setMsg({});
  }

  // Step 1 shows the billing fields from the start: empty and locked until a customer is chosen.
  const shown = profile || { billing_name: "", gst_number: "", billing_address: "", state_code: "29", payment_terms_days: 30 };
  // Company based: also locked while the chosen customer already has a contract (choose another).
  const locked = groupMode ? !groupId || !profile : !customer?.category || !profile || Boolean(existingContract);

  // ---- step checks and Next --------------------------------------------------------------------
  function problems(at_ = step) {
    if (at_ === 1 && groupMode) {
      if (!groupId) return "Choose the group.";
      if (group && !freeCards.length) return "Every company of this group already has a contract.";
      if (!pickedCompanies.length) return "Tick at least one company of the group.";
      const noOutlet = pickedCompanies.find((c) => !outletUnits(c, groupSitesOff).length);
      if (noOutlet) return `${noOutlet.name}: tick at least one of its outlets (or untick the company).`;
      const untyped = pickedCompanies.find((c) => !c.category);
      if (untyped) return `${untyped.name}: the customer type is not set. Set it on the customer in Companies first.`;
      if (new Set(pickedCompanies.map((c) => c.category)).size > 1) return "The ticked companies must all be Commercial or all Residential (it decides GST).";
      if (!profile) return "Loading the billing details…";
      if (!profile.billing_name.trim()) return "Type the billing name.";
      if (!profile.billing_address.trim()) return "Type the billing address.";
      const gg = profile.gst_number.trim();
      if (gg && !GSTIN_RE.test(gg)) return "GSTIN must be 15 characters, e.g. 29ABCDE1234F1Z5.";
      if (gg && gg.slice(0, 2) !== profile.state_code) return `The GSTIN starts with ${gg.slice(0, 2)} but the state is ${profile.state_code}; they must match.`;
      if (profile.service_to_on && !(profile.service_offered_to || "").trim()) return "Type the Service Offered To address, or untick it.";
      return "";
    }
    if (at_ === 1 && blockingDraft) return `${blockingDraft.customerName || "This customer"} has an unfinished contract. Continue it or discard it first.`;
    if (at_ === 1) {
      if (!companyId) return "Choose the customer.";
      if (existingContract?.contract_kind === "GROUP") return `${customer?.name?.trim() || "This customer"} is already on the group contract ${existingContract.contract_code}${existingContract.group_name ? ` (${existingContract.group_name})` : ""}. Choose a customer that is not on a contract.`;
      if (existingContract) return `${customer?.name?.trim() || "This customer"} already has contract ${existingContract.contract_code}. A customer can have only one contract - open it to make changes.`;
      if (!customer?.category) return "This customer's type (Corporate / Individual / RWA) is not set. Set it on the customer in Companies first.";
      if (!profile) return "Loading the billing details…";
      if (!profile.billing_name.trim()) return "Type the billing name.";
      if (!profile.billing_address.trim()) return "Type the billing address.";
      const g = profile.gst_number.trim();
      if (g && !GSTIN_RE.test(g)) return "GSTIN must be 15 characters, e.g. 29ABCDE1234F1Z5.";
      if (g && g.slice(0, 2) !== profile.state_code) return `The GSTIN starts with ${g.slice(0, 2)} but the state is ${profile.state_code}; they must match.`;
      if (profile.service_to_on && !(profile.service_offered_to || "").trim()) return "Type the Service Offered To address, or untick it.";
    }
    if (at_ === 6) {
      if (!delivery) return "Loading the print and email settings…";
      const d = deliveryProblem(delivery);
      if (d) return d;
    }
    if (at_ === 2) {
      if (!["ONE_TIME", "TERMITE"].includes(terms.billing_type) && !terms.frequency_months) return "Choose the billing frequency.";
      if (!terms.start_date) return "Choose the start date.";
      if (terms.end_date && terms.end_date < terms.start_date) return "The term end date cannot be before the term start date.";
      if (terms.first_bill_from && terms.first_bill_from < terms.start_date) return "First bill from cannot be before the term start date.";
      if (terms.first_bill_from && terms.end_date && terms.first_bill_from > terms.end_date) return "First bill from cannot be after the term end date.";
      if (gstOn && !GST_RATES.includes(Number(terms.gst_rate))) return `GST rate must be one of ${GST_RATES.join(", ")} %.`;
      if (both && typeof terms.separate_bills !== "boolean") return "Choose whether pest control and chemicals are billed separately.";
      if (!description) return separate ? "Type or choose the description for the pest control bill." : "Type or choose the description on invoice.";
      if (separate && !chemicalDescription) return "Type or choose the description for the chemical bill.";
    }
    if (at_ === 3) {
      if (addingPo) {
        if (!po.po_number.trim()) return "Type the PO number.";
        if (!po.po_date) return "Choose the PO date.";
        if (po.po_amount === "" || Number(po.po_amount) <= 0) return "Type the PO amount.";
        if (termite && poAreasProblem(po.areas)) return poAreasProblem(po.areas);
      } else if (!poId) return "Choose a purchase order, or add a new one.";
    }
    if (at_ === 4) {
      const filled = lines.filter((l) => kinds[l.kind] && (l.item_name || l.rate !== ""));
      if (!filled.length) return "Add at least one service or chemical with its amount.";
      // Services / chemicals chosen on the Contract step must each have an item here.
      if (kinds.CHEMICAL && !lines.some((l) => l.kind === "CHEMICAL" && String(l.item_name || "").trim() && l.rate !== "")) {
        return "Chemicals were chosen on the Contract step: add at least one chemical with its rate (or untick Chemicals there).";
      }
      if (kinds.SERVICE && !termite && !groupLines && !lines.some((l) => l.kind === "SERVICE" && String(l.item_name || "").trim() && l.rate !== "")) {
        return "Services were chosen on the Contract step: add at least one service with its rate (or untick Services there).";
      }
      if (kinds.SERVICE && groupLines) {
        const rows = lines.filter((l) => l.company);
        // All: the one list; Separate: each company's own list, with its name in the message
        for (const [who, svcs, bill] of separateSvcs ? rows.map((l) => [`${l.item_name.trim() || "A company"}: `, lineSvcs(l), l.rate]) : [["", groupMain.services, groupBill]]) {
          const named = svcs.filter((s) => s.name).length;
          const say = (text) => (who ? `${who}${text[0].toLowerCase()}${text.slice(1)}` : text);
          if (!named) return say(who ? "Choose its service." : "Choose the service done at the outlets.");
          if (named !== svcs.length) return say("Choose the added service, or remove it with ✕.");
          if (svcText(svcs).length > 100) return say("Too many services for one line. Remove one, or pick a combined service.");
          if (svcs.some((s) => (s.qty ?? "") !== "" && !(Number.isInteger(Number(s.qty)) && Number(s.qty) >= 1 && Number(s.qty) <= 999))) return say("A service's quantity per month must be a whole number, 1 or more (or leave it empty).");
          if (offBill(svcs, bill)) return say(`The services add up to ₹${amount(Number(svcSum(svcs)))} but the bill value is ₹${amount(Number(bill))}. Make them the same.`);
        }
        if (!rows.length) return "Tick at least one company in step 1.";
        const bad = rows.find((l) => !l.item_name.trim() || l.rate === "" || Number(l.rate) < 0 || !(Number.isInteger(Number(l.qty)) && Number(l.qty) >= 1 && Number(l.qty) <= 999));
        if (bad) return `${bad.item_name.trim() || "A company"}: type the item name, the bill value and the quantity (1 or more).`;
        const names = rows.map((l) => l.item_name.trim().toLowerCase());
        if (new Set(names).size !== names.length) return "Two lines have the same item name. Make each item name different (e.g. add the service).";
      } else if (kinds.SERVICE && !termite) {
        const svc = lines.filter((l) => l.kind === "SERVICE");
        const bad = svc.findIndex((l) => !l.item_name || l.rate === "" || Number(l.rate) < 0 || !(Number.isInteger(Number(l.qty)) && Number(l.qty) >= 1 && Number(l.qty) <= 999));
        if (bad >= 0) return `Service ${bad + 1}: choose the service, the services per month (1 or more) and the rate per service.`;
        if (multiOutlet && svc.some((l) => !l.site)) return "Choose the outlet for each service (or “All outlets”).";
        // The same service may be listed more than once, also for the same outlet: each is its own line.
      }
      const badQty = filled.find((l) => l.kind === "CHEMICAL" && !(Number(l.qty) > 0));
      if (badQty) return `Type the quantity for ${badQty.item_name || "the chemical"}.`;
      for (const kind of termite ? ["SERVICE", "CHEMICAL"] : ["CHEMICAL"]) {
        const own = filled.filter((l) => l.kind === kind);
        const word = kind === "SERVICE" ? "Service" : "Chemical";
        const bad = own.findIndex((l) => !l.item_name.trim() || l.rate === "" || Number(l.rate) < 0);
        if (bad >= 0 && termite && kind === "SERVICE") return `${own.length > 1 ? `Item ${bad + 1}: t` : "T"}ype the item name and the rate per ${areaLabel}.`;
        if (termite && kind === "SERVICE" && !own.length) return `Type the item name and the rate per ${areaLabel}.`;
        if (bad >= 0) return `${word} ${bad + 1}: ${kind === "SERVICE" ? "choose the service" : "type the chemical"} and the ${termite && kind === "SERVICE" ? "rate and the area" : "amount"}.`;
        const names = own.map((l) => l.item_name.trim().toLowerCase());
        if (new Set(names).size !== names.length) return termite && kind === "SERVICE" ? "Two items have the same name. Make each item name different." : `The same ${word.toLowerCase()} is listed twice.`;
      }
    }
    return "";
  }

  async function goNext() {
    const problem = problems();
    if (problem) {
      setMsg({ error: problem });
      return;
    }
    setMsg({});
    setBusy(true);
    try {
      if (step === 1 && groupMode) {
        // The group's Bill To, saved now (one for the whole group).
        await billingPut(`/group-profiles/${encodeURIComponent(groupId)}`, {
          billing_name: profile.billing_name.trim(), billing_address: profile.billing_address.trim(), state_code: profile.state_code,
          payment_terms_days: Number(profile.payment_terms_days) || 0, gst_number: profile.gst_number.trim().toUpperCase(),
          service_offered_to: profile.service_to_on ? (profile.service_offered_to || "").trim() : null,
        });
        setProfileSaved(true);
      } else if (step === 1) {
        // Saved now: the customer can be invoiced from here on, whatever happens next.
        await billingPut(`/profiles/${encodeURIComponent(companyId)}`, {
          billing_name: profile.billing_name.trim(), billing_address: profile.billing_address.trim(), state_code: profile.state_code,
          payment_terms_days: Number(profile.payment_terms_days) || 0, is_active: true, gst_number: profile.gst_number.trim().toUpperCase(),
          service_offered_to: profile.service_to_on ? (profile.service_offered_to || "").trim() : null,
        });
        setProfileSaved(true);
      }
      if (step === 6) {
        // Print copies and email: the customer's, saved now (the Bill To was saved at step 1).
        await billingPut(`/customer-profiles/${encodeURIComponent(companyId)}/settings`, groupMode ? { ...deliveryBody(delivery), outlets: [], for_group: true } : deliveryBody(delivery));
      }
      if (step === 3 && addingPo) {
        const created = await billingPost("/pos", {
          company_id: companyId, contract_id: null, po_number: po.po_number.trim(), po_date: po.po_date,
          valid_from: po.valid_from || null, expiry_date: po.open ? null : po.expiry_date || null,
          po_amount: po.po_amount === "" ? null : po.po_amount, areas: termite ? poAreasBody(po.areas) : [], kind: po.kind, remarks: po.remarks || null,
        });
        // the PO copy (optional), uploaded once the PO exists
        if (poFile) {
          try {
            const fd = new FormData();
            fd.append("file", poFile);
            await billingUpload(`/pos/${created.id}/file`, fd);
            setPoFile(null);
          } catch (err) {
            setMsg({ error: `PO saved, but the copy didn't upload (${err.message}). Upload it from Purchase Orders.` });
          }
        }
        setPoId(created.id);
        setAddingPo(false);
        reloadPos();
      }
      // Termite: the PO's rate per sq. ft / sq. m fills the price items that have no rate yet.
      // Every item takes the PO's rate for its unit (an item in a unit the PO lacks moves to the PO's first unit).
      if (step === 3 && poRates.length) {
        setLines((ls) => ls.map((l) => {
          if (l.kind !== "SERVICE") return l;
          const same = poRates.find((a) => a.unit === lineUnit(l)) || poRates[0];
          return { ...l, rate: String(same.rate), unit: same.unit };
        }));
      }
      setStep(nextAfter());
    } catch (err) {
      setMsg({ error: err.message, errors: err.errors });
    } finally {
      setBusy(false);
    }
  }

  // Edit from the Review page: that step opens, and Next / Save brings you back to Review (any step in
  // between that the change made incomplete is shown first).
  const [backToReview, setBackToReview] = useState(false);
  function editStep(n) {
    setMsg({});
    setBackToReview(true);
    setStep(n);
  }
  function nextAfter() {
    if (!backToReview) return steps[at + 1].n;
    const later = steps.slice(at + 1).find((st) => st.n !== 5 && problems(st.n));
    if (later) {
      setMsg({ error: `Check ${later.title}: ${problems(later.n)}` });
      return later.n;
    }
    setBackToReview(false);
    return 5;
  }

  // Clicking a finished step in the step bar: from Review it is an Edit (back to Review after), else just go there.
  function openStep(n) {
    if (step === 5) editStep(n);
    else { setMsg({}); setStep(n); }
  }

  function goBack() {
    setMsg({});
    if (at > 0) setStep(steps[at - 1].n);
  }

  // ---- create ---------------------------------------------------------------------------------
  const filledLines = lines.filter((l) => kinds[l.kind] && l.item_name && l.rate !== "");
  const total = filledLines.reduce((t, l) => t + lineTotal(l, termite), 0);
  const oneSite = sites.length === 1 ? sites[0].site_id : null;

  async function create() {
    setBusy(true);
    setMsg({});
    try {
      const body = {
        company_id: companyId,
        ...(groupMode ? { contract_kind: "GROUP", group_id: groupId, company_ids: pickedCompanies.map((c) => c.company_id) } : {}),
        billing_type: terms.billing_type,
        // One-time and Termite are billed once (no frequency).
        frequency_months: ["ONE_TIME", "TERMITE"].includes(terms.billing_type) ? null : Number(terms.frequency_months) || 1,
        frequency_unit: unitOf(terms),
        bill_timing: terms.bill_timing,
        bill_day: terms.billing_type === "TERMITE" || terms.bill_day === "" ? null : Number(terms.bill_day),
        start_date: terms.start_date,
        end_date: terms.end_date || null,
        first_bill_from: terms.first_bill_from || null,
        invoice_grouping: "PER_CUSTOMER",
        site_id: null,
        po_required: needsPo,
        gst_applicable: gstOn,
        gst_rate: gstOn ? Number(terms.gst_rate) : 18,
        ...(needsPo ? { po_ids: poId ? [poId] : [] } : {}),
        shortfall_billing: terms.shortfall_billing,
        description_template: description,
        // Separate bills: ONE contract; each period the Bill Run makes a services invoice and a chemicals invoice.
        separate_bills: separate,
        chemical_description_template: separate ? chemicalDescription : null,
        notes: terms.notes || null,
        qty_as_one: termite ? false : terms.qty_as_one !== false,
        lines: filledLines.map((l) => {
          const common = { site_id: groupMode ? null : oneSite, item_kind: l.kind, invoice_group: (l.group || "").trim() || null };
          if (groupMode && l.company) {
            // one invoice line per company: item name, bill value (rate per service) x quantity (services per month)
            return {
              ...common, company_id: l.company, site_id: l.site || null, item_name: l.item_name.trim(), sac_code: "998531", pricing_basis: "PER_SERVICE",
              unit: "Service", rate: l.rate, default_qty: Number(l.qty) || 1, plan_service_type: null, plan_sub_service: svcOf(l),
            };
          }
          if (l.kind === "CHEMICAL") {
            // a typed chemical: a fixed amount each period, not part of the service plan
            return { ...common, item_name: l.item_name.trim(), sac_code: null, pricing_basis: "PER_UNIT", unit: "Nos", rate: l.rate, default_qty: Number(l.qty), plan_service_type: null, plan_sub_service: null };
          }
          return termite
            ? { ...common, item_name: l.item_name, sac_code: "998531", pricing_basis: "PER_UNIT", unit: lineUnit(l), rate: l.rate, default_qty: null } // area: entered on each draft
            : {
              // rate per service x services. default_qty = services per month agreed (Fixed amount
              // bills it every month); Service based bills the completed number from the SOS.
              ...common, site_id: multiOutlet ? (l.site === ALL ? null : l.site || null) : oneSite,
              item_name: l.item_name, sac_code: "998531", pricing_basis: "PER_SERVICE", unit: "Service", rate: l.rate, default_qty: Number(l.qty) || 1,
              plan_service_type: null, plan_sub_service: l.item_name,
            };
        }),
      };
      const planNote = "";
      const created = await billingPost("/contracts", body);
      clearDraft();
      setDone({ id: created.id, code: created.contract_code, planNote });
    } catch (err) {
      setMsg({ error: err.message, errors: err.errors });
    } finally {
      setBusy(false);
    }
  }

  // ---- screens --------------------------------------------------------------------------------
  if (done) {
    return (
      <div className="ac-page nc-page">
        <div className="nc-success">
          <div className="nc-success-hero">
            <div className="nc-success-mark"><FiCheck /></div>
            <div>
              <h2>Contract {done.code} created</h2>
              <p>{customer?.name}{next ? ` · first invoice ${dmy(next.start)} to ${dmy(next.end)}` : ""}</p>
            </div>
          </div>

          <div className="nc-success-grid">
            <div className="nc-success-card">
              <div className="nc-sum-head"><FiFileText /> What was set up</div>
              <dl className="nc-success-dl">
                {groupMode ? <><dt>Group</dt><dd>{group?.name} · {pickedCompanies.length} companies</dd></> : <><dt>Customer</dt><dd>{customer?.name}</dd></>}
                <dt>Billing</dt><dd>{TYPES.find(([v]) => v === terms.billing_type)?.[1]}{terms.billing_type !== "ONE_TIME" ? `, ${frequencyText(terms).toLowerCase()}` : ""}{termite || !terms.bill_day ? "" : ` · bill on the ${ordinalDay(Number(terms.bill_day))}`}</dd>
                <dt>Structure</dt><dd>{termite ? `Per ${areaLabel} of treated area` : terms.shortfall_billing === "FULL" ? "Fixed amount - the agreed services every month" : "Service based - the services completed"}</dd>
                <dt>GST</dt><dd>{gstOn ? `${terms.gst_rate}%` : "No GST"}</dd>
                {terms.first_bill_from && terms.first_bill_from !== terms.start_date && <><dt>First bill from</dt><dd>{dmy(terms.first_bill_from)}</dd></>}
                <dt>Services</dt><dd>{filledLines.length} line{filledLines.length === 1 ? "" : "s"} · ₹{amount(total)} per period{gstOn ? " + GST" : ""}</dd>
              </dl>
            </div>
            <div className="nc-success-card">
              <div className="nc-sum-head"><FiClock /> What happens next</div>
              <ol className="nc-next">
                {!termite && kinds.SERVICE && <li><b>Service Coordinator</b><span>Fills the Monthly SOS{next ? ` for ${monthLabel(next.start.slice(0, 7))}` : ""}: services completed at each outlet.</span></li>}
                {termite && <li><b>Service Coordinator</b><span>Enters the treated area completed on the Monthly SOS{next ? ` for ${monthLabel(next.billMonth)}` : ""} (each {unitOf(terms) === "DAY" ? "day" : unitOf(terms) === "WEEK" ? "week" : "month"} billed).</span></li>}
                <li><b>Bill Run{next ? ` · ${monthLabel(next.billMonth)}` : ""}</b><span>The contract shows as ready once the SOS is in; generate the draft in one click.</span></li>
                <li><b>Issue &amp; send</b><span>Issued with the next number, printed and emailed as set in Print & email.</span></li>
              </ol>
            </div>
          </div>

          <div className="nc-success-actions">
            <button type="button" className="ac-btn" onClick={() => navigate("/billing/contracts")}>All contracts</button>
            <button type="button" className="ac-btn" onClick={() => window.location.reload()}><FiPlus /> Another contract</button>
            <button type="button" className="ac-btn ac-btn-primary" onClick={() => navigate(`/billing/contracts/${done.id}`, { replace: true })}>Open contract</button>
          </div>
        </div>
      </div>
    );
  }

  // Invoice line summaries: ticked lines get one summary; each summary prints as one invoice line.
  const picked = filledLines.filter((l) => l.picked);
  const pickedTotal = picked.reduce((t, l) => t + lineTotal(l, termite), 0);
  const groups = [...filledLines.reduce((m, l) => {
    const g = (l.group || "").trim();
    if (g) m.set(g, [...(m.get(g) || []), l]);
    return m;
  }, new Map())];
  function applyGroup() {
    const text = groupText.replace(/\s+/g, " ").trim();
    if (!text || !picked.length) return;
    const keys = new Set(picked.map((l) => l.key));
    setLines((ls) => ls.map((l) => (keys.has(l.key) ? { ...l, group: text, picked: false } : l)));
    setGroupText("");
  }
  const removeGroup = (name) => setLines((ls) => ls.map((l) => ((l.group || "").trim() === name ? { ...l, group: "" } : l)));

  return (
    <div className="ac-page nc-page">
      <div className="ac-head">
        <div>
          <div className="bl-backrow"><BackButton to="/billing/contracts" label="Contracts" /></div>
          <h1 className="ac-title">New Contract</h1>
        </div>
      </div>

      {resume && (
        <div className="nc-resume" role="status">
          <span className="nc-resume-ic"><FiClock /></span>
          <div className="nc-resume-text">
            <b>You have an unfinished contract{resume.customerName ? ` for ${resume.customerName}` : ""}</b>
            <span>At “{STEP_NAMES[resume.step] || "Customer"}” · saved {new Date(resume.savedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} on this device</span>
          </div>
          <button type="button" className="ac-btn" onClick={startOver}>Start over</button>
          <button type="button" className="ac-btn ac-btn-primary" onClick={continueDraft}>Continue</button>
        </div>
      )}

      <ol className="nc-track" aria-label="Steps">
        {steps.map((s, i) => (
          // A finished step can be opened by clicking it; from Review it comes back to Review (like Edit).
          <li key={s.n} className={i < at ? "done clickable" : i === at ? "on" : ""} aria-current={i === at ? "step" : undefined}
            {...(i < at && !busy ? { role: "button", tabIndex: 0, title: `Go to ${s.title}`, onClick: () => openStep(s.n), onKeyDown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openStep(s.n); } } } : {})}>
            <span className="nc-dot">{i < at ? <FiCheck /> : i + 1}</span>
            <span className="nc-lbl">{s.title}</span>
          </li>
        ))}
      </ol>

      <div className="nc-layout">
      <div className="ac-card nc-card">
        {step === 1 && groupMode && (
          <>
            <h3 className="nc-title">Group and billing details</h3>
            <Field label="Group" required>
              <select className="ac-select" value={groupId} onChange={(e) => chooseGroup(e.target.value)}>
                <option value="">{contractGroups ? (contractGroups.length ? "Choose the group…" : "No groups with companies yet") : groupsError ? "Could not load the groups" : "Loading…"}</option>
                {(contractGroups || []).map((g) => <option key={g.id} value={g.id}>{g.name} ({g.companies.length} compan{g.companies.length === 1 ? "y" : "ies"}{g.companies.some((c) => c.contract) ? `, ${g.companies.filter((c) => !c.contract).length} without a contract` : ""})</option>)}
              </select>
            </Field>
            {groupsError && !contractGroups && (
              <div className="bl-msg err" role="alert">
                Could not load the groups: {groupsError}{" "}
                <button type="button" className="ac-btn sm" onClick={reloadGroups}>Try again</button>
              </div>
            )}
            {group && (
              <div className="nc-group-cos">
                <div className="nc-group-cos-head">
                  <span className="nc-sec-title" style={{ margin: 0 }}>Companies in {group.name}</span>
                  <span className="ac-actions" style={{ gap: 6 }}>
                    <span className="ac-sub" style={{ fontSize: 12.5 }}>{outletCards.filter(cardOn).length} of {freeCards.length} ticked{freeCards.length < outletCards.length ? ` · ${outletCards.length - freeCards.length} already on a contract` : ""}</span>
                    <button type="button" className="ac-btn sm" disabled={!freeCards.length} onClick={() => { setGroupCompanyIds(group.companies.filter((c) => !c.contract).map((c) => c.company_id)); setGroupSitesOff([]); }}>Select all</button>
                    <button type="button" className="ac-btn sm" disabled={!groupCompanyIds.length} onClick={() => { setGroupCompanyIds([]); setGroupSitesOff([]); }}>Clear</button>
                  </span>
                </div>
                <div className="nc-group-list">
                  {outletCards.map((k) => {
                    const c = k.company;
                    const on = !c.contract && cardOn(k);
                    return (
                      <label key={k.key} className={`nc-group-co ${c.contract ? "taken" : on ? "on" : ""}`}>
                        <input type="checkbox" className="bl-cb" checked={on} disabled={Boolean(c.contract)} onChange={() => toggleCard(k)} />
                        <span className="nc-group-co-text">
                          <b>{c.name}</b>
                          <span className="ac-sub">{[c.category ? CATEGORY_LABEL[c.category] : "Customer type not set", k.site ? k.site.name : c.outlets].filter(Boolean).join(" · ")}</span>
                          {c.contract && <span className="ac-sub nc-group-taken">Already on {c.contract.contract_kind === "GROUP" ? "group" : "company based"} contract {c.contract.contract_code}</span>}
                        </span>
                      </label>
                    );
                  })}
                </div>
                <div className="ac-sub" style={{ fontSize: 12, marginTop: 8 }}>Tick only the companies to bill together. The others can get their own company based contract.</div>
              </div>
            )}
            <div className="nc-chip-row"><span className="ac-sub">{group ? "One Bill To for the group: every invoice of this contract is billed to it." : "Choose the group; its Bill To is filled in below."}</span></div>
            <div className="bl-grid g2" style={{ marginTop: 6 }}>
              <Field label="Billing name" required hint="Starts as the group name; change it if the invoices should show another name">
                <input className="ac-input" disabled={locked} value={shown.billing_name} maxLength={255} placeholder="Name printed under Bill To" onChange={(e) => setProfile({ ...shown, billing_name: e.target.value })} />
              </Field>
              <Field label="GSTIN" hint="Optional · 15 characters; the state follows its first 2 digits">
                <input className="ac-input" disabled={locked} value={shown.gst_number} maxLength={15} placeholder="e.g. 29ABCDE1234F1Z5" style={{ textTransform: "uppercase" }}
                  onChange={(e) => {
                    const g = e.target.value.replace(/\s+/g, "").toUpperCase();
                    const code = g.slice(0, 2);
                    setProfile({ ...shown, gst_number: g, ...(STATES.some(([c]) => c === code) ? { state_code: code } : {}) });
                  }} />
              </Field>
              <Field label="Billing address" required>
                <textarea className="ac-textarea" rows={3} disabled={locked} value={shown.billing_address} maxLength={1000} placeholder="As printed under Bill To" onChange={(e) => setProfile({ ...shown, billing_address: e.target.value })} />
              </Field>
              {/* Service Offered To: a different address for the invoice's "Service Offered To" column, typed only when ticked. */}
              <ServiceToField disabled={locked} on={Boolean(shown.service_to_on)} value={shown.service_offered_to || ""}
                onToggle={(v) => setProfile({ ...shown, service_to_on: v })} onChange={(v) => setProfile({ ...shown, service_offered_to: v })} />
              <Field label="State (GST)" required hint={shown.state_code === "29" ? "Karnataka: CGST + SGST" : "Outside Karnataka: IGST"}>
                <select className="ac-select" disabled={locked} value={shown.state_code} onChange={(e) => setProfile({ ...shown, state_code: e.target.value })}>
                  {STATES.map(([code, name]) => <option key={code} value={code}>{code} – {name}</option>)}
                </select>
              </Field>
              <Field label="Payment terms (days)">
                <input type="number" min="0" max="365" className="ac-input" disabled={locked} value={shown.payment_terms_days} onChange={(e) => setProfile({ ...shown, payment_terms_days: e.target.value })} />
              </Field>
            </div>
          </>
        )}

        {step === 1 && !groupMode && (
          <>
            <h3 className="nc-title">Customer and billing details</h3>
            <Field label="Customer" required>
              <select ref={customerSelect} className="ac-select" value={companyId} onChange={(e) => chooseCustomer(e.target.value)}>
                <option value="">Choose a customer…</option>
                {customerChoices.map((c) => <option key={c.company_id} value={c.company_id}>{c.name}{!c.category ? " (customer type not set)" : ""}{c.contract ? ` (${c.contract.contract_kind === "GROUP" ? "on group contract" : "has contract"} ${c.contract.contract_code})` : ""}</option>)}
              </select>
            </Field>
            {customer && !customer.category && (
              <div className="ac-info error" style={{ marginTop: 10 }}>⚠ This customer&apos;s type (Corporate / Individual / RWA) is not set, so it cannot be billed yet. Set it on the customer in Companies, then come back.</div>
            )}
            {/* One contract per customer: this customer has one already - open it instead of making another. */}
            {existingContract && (
              <div className="nc-exists" role="alert">
                <span className="nc-exists-ic"><FiFileText /></span>
                <div className="nc-exists-body">
                  <b>{customer?.name?.trim() || "This customer"} {existingContract.contract_kind === "GROUP" ? `is already on a group contract${existingContract.group_name ? ` (${existingContract.group_name})` : ""}` : "already has a contract"}</b>
                  <div className="nc-exists-meta">
                    <span className="code">{existingContract.contract_code}</span>
                    <span>{typeLabel(existingContract.billing_type, existingContract.frequency_months, existingContract.frequency_unit)}</span>
                    <span className={`st ${String(existingContract.status).toLowerCase()}`}>{existingContract.status === "PAUSED" ? "Paused" : "Active"}</span>
                    {existingContract.start_date && <span>since {dmy(existingContract.start_date)}</span>}
                  </div>
                  <p>A customer can have only one contract. Open it to change services or prices, or choose another customer.</p>
                  <div className="nc-exists-actions">
                    <button type="button" className="ac-btn ac-btn-primary" onClick={() => navigate(`/billing/contracts/${existingContract.id}`)}>Open contract <FiArrowRight /></button>
                    <button type="button" className="ac-btn" onClick={() => { chooseCustomer(""); setTimeout(() => customerSelect.current?.focus(), 0); }}><FiRefreshCw /> Choose another customer</button>
                  </div>
                </div>
              </div>
            )}
            {blockingDraft && !existingContract && (
              <div className="ac-info error" style={{ marginTop: 10, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <span>⚠ {customer?.name?.trim() || blockingDraft.customerName || "This customer"} has an unfinished {blockingDraft.other ? (groupMode ? "service based " : "group ") : ""}contract (saved {savedOn(blockingDraft.savedAt)}). Continue it or discard it first.</span>
                <span className="ac-actions">
                  <button type="button" className="ac-btn" onClick={discardBlockingDraft}>Discard</button>
                  <button type="button" className="ac-btn ac-btn-primary" onClick={continueBlockingDraft}>Continue draft</button>
                </span>
              </div>
            )}
            {/* The billing fields show from the start; they open for typing once a customer is chosen. */}
            {existingContract ? null : customer?.category ? (
              <div className="nc-chip-row">
                <span className={`ac-badge ${residential ? "b-purple" : "b-blue"}`}>{CATEGORY_LABEL[customer.category]}</span>
                <span className="ac-sub">{residential ? "Billed without GST" : "Billed with GST"} · {!profile ? "Loading the billing details…" : profileSaved ? "Billing details found; check and continue" : "No billing details yet; fill them in"}</span>
              </div>
            ) : (
              <div className="nc-chip-row"><span className="ac-sub">{customer ? "Set the customer type first; the billing details open after that." : "Choose the customer; its billing details are filled in below."}</span></div>
            )}
            <div className="bl-grid g2" style={{ marginTop: 6 }}>
              <Field label="Billing name" required>
                <input className="ac-input" disabled={locked} value={shown.billing_name} maxLength={255} placeholder="Type the name printed under Bill To" onChange={(e) => setProfile({ ...shown, billing_name: e.target.value })} />
              </Field>
              {!residential ? (
                <Field label="GSTIN" hint={customer?.gst_number && shown.gst_number === customer.gst_number ? "Optional · from the customer record; the state follows its first 2 digits" : "Optional · 15 characters; the state follows its first 2 digits"}>
                  <input className="ac-input" disabled={locked} value={shown.gst_number} maxLength={15} placeholder="e.g. 29ABCDE1234F1Z5" style={{ textTransform: "uppercase" }}
                    onChange={(e) => {
                      const g = e.target.value.replace(/\s+/g, "").toUpperCase();
                      const code = g.slice(0, 2);
                      setProfile({ ...shown, gst_number: g, ...(STATES.some(([c]) => c === code) ? { state_code: code } : {}) });
                    }} />
                </Field>
              ) : <div />}
              <Field label="Billing address" required>
                <textarea className="ac-textarea" rows={3} disabled={locked} value={shown.billing_address} maxLength={1000} placeholder="As printed under Bill To" onChange={(e) => setProfile({ ...shown, billing_address: e.target.value })} />
              </Field>
              {/* Service Offered To: a different address for the invoice's "Service Offered To" column, typed only when ticked. */}
              <ServiceToField disabled={locked} on={Boolean(shown.service_to_on)} value={shown.service_offered_to || ""}
                onToggle={(v) => setProfile({ ...shown, service_to_on: v })} onChange={(v) => setProfile({ ...shown, service_offered_to: v })} />
              <Field label="State (GST)" required hint={shown.state_code === "29" ? "Karnataka: CGST + SGST" : "Outside Karnataka: IGST"}>
                <select className="ac-select" disabled={locked} value={shown.state_code} onChange={(e) => setProfile({ ...shown, state_code: e.target.value })}>
                  {STATES.map(([code, name]) => <option key={code} value={code}>{code} – {name}</option>)}
                </select>
              </Field>
              <Field label="Payment terms (days)">
                <input type="number" min="0" max="365" className="ac-input" disabled={locked} value={shown.payment_terms_days} onChange={(e) => setProfile({ ...shown, payment_terms_days: e.target.value })} />
              </Field>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <h3 className="nc-title">Contract terms</h3>
            <Field label="Billing type" required>
              <div className="ac-pills">
                {TYPES.map(([v, l]) => (
                  <button key={v} type="button" className={`ac-pill ${terms.billing_type === v ? "active" : ""}`}
                    onClick={() => {
                      setT({
                        billing_type: v, frequency_months: v === "ONE_TIME" || v === "TERMITE" ? null : terms.frequency_months || 1, po_required: PO_TYPES.includes(v) ? true : terms.po_required,
                        frequency_unit: "MONTH",
                        // Termite is billed once: no frequency, bill date or term dates (start = the day it is saved).
                        ...(v === "TERMITE" ? { bill_timing: "ARREARS", bill_day: "", start_date: today(), end_date: "" } : termite ? { bill_day: 31 } : {}),
                      });
                      // Termite always starts from its one area line; other types keep typed lines.
                      if (v === "TERMITE" ? !termite : lines.every((l) => l.rate === "")) setLines([newLine(v === "TERMITE")]);
                    }}>{l}</button>
                ))}
              </div>
            </Field>
            <div className="bl-grid g2" style={{ marginTop: 12 }}>
              {/* Termite is billed once (like One-time): no frequency, bill date or term dates. */}
              {!termite && (
                <>
                  <Field label="Billing frequency" required>
                    <FrequencySelect value={terms.frequency_months} oneTime={terms.billing_type === "ONE_TIME"} onChange={(v) => setT({ frequency_months: v })} />
                  </Field>
                  {/* Bill date: the day to bill; once it passes unbilled, the Bill Run shows it as missed */}
                  <BillDayField day={terms.bill_day} onDay={(v) => setT({ bill_day: v })} />
                  <Field label="Term start date" required><input type="date" className="ac-input" value={terms.start_date} onChange={(e) => setT({ start_date: e.target.value })} /></Field>
                  <Field label="Term end date" hint="Leave empty if it runs until ended"><input type="date" className="ac-input" value={terms.end_date} onChange={(e) => setT({ end_date: e.target.value })} /></Field>
                </>
              )}
              <Field label="First bill from" hint="Already billed in Vyapar? Enter the first date not billed yet. Leave empty to bill from the start date.">
                <input type="date" className="ac-input" value={terms.first_bill_from} min={terms.start_date || undefined} max={terms.end_date || undefined} onChange={(e) => setT({ first_bill_from: e.target.value })} />
              </Field>
              <Field label="GST" hint={residential ? "Residential customer: never charged GST" : gstOn ? gstHint(terms.gst_rate, profile?.state_code) : "Invoices go out without GST"}>
                <div className="nc-gst">
                  <select className="ac-select" value={gstOn ? "YES" : "NO"} disabled={residential} onChange={(e) => setT({ gst_applicable: e.target.value === "YES" })}>
                    <option value="YES">Apply GST</option>
                    <option value="NO">No GST</option>
                  </select>
                  {gstOn && (
                    <span className="nc-rate">
                      <input type="number" min="5" max="28" step="1" className="ac-input" value={terms.gst_rate} onChange={(e) => setT({ gst_rate: e.target.value })} aria-label="GST rate in percent" />
                      <b>%</b>
                    </span>
                  )}
                </div>
              </Field>
              {/* Termite: the bill structure (sq. m / sq. ft) is chosen for each item in step 4 (Price). */}
              {termite ? null : (
              <Field label="Bill structure" hint={terms.shortfall_billing === "FULL" ? "The full amount every period, even if a service is missed" : "Billed for the services actually done (amount ÷ planned × done)"}>
                <select className="ac-select" value={terms.shortfall_billing} onChange={(e) => setT({ shortfall_billing: e.target.value })}>
                  <option value="FULL">Fixed amount</option>
                  <option value="PRO_RATA">Service based</option>
                </select>
              </Field>
              )}
              <Field label="Purchase order">
                <label className="bl-toggle">
                  <input type="checkbox" checked={needsPo} disabled={PO_TYPES.includes(terms.billing_type)} onChange={(e) => setT({ po_required: e.target.checked })} />
                  {PO_TYPES.includes(terms.billing_type) ? "Always needed for this type" : "This customer needs a PO on its invoices"}
                </label>
              </Field>
              <Field label={separate ? "Description – pest control bill" : "Description on invoice"} required hint={description ? `On the invoice: “${descriptionPreview(description, next)}”` : "Type it, or choose a saved one. {month}, {period}, {from_month}, {to_month} are filled in. A new wording is saved for next time."}>
                <DescriptionPicker value={terms.description_template ?? suggested} onChange={(text) => setT({ description_template: text })} />
              </Field>
              {/* What is billed: services, chemicals or both - beside the description it suggests; also sets the lines in step 4.
                  Both: asks whether they are billed separately (two invoices) or on one bill. */}
              {/* Termite: always the termite treatment itself - nothing to choose. */}
              {!termite && (
              <Field label="What is billed" required hint={both ? "" : "Choose one or both"}>
                <div className="nc-kinds" role="group" aria-label="What is billed">
                  {[["SERVICE", "Service"], ["CHEMICAL", "Chemical"]].map(([k, label]) => (
                    <label key={k} className={`nc-kind ${kinds[k] ? "on" : ""}`}>
                      <input type="checkbox" checked={kinds[k]} onChange={() => toggleKind(k)} /> {label}
                    </label>
                  ))}
                </div>
                {both && (
                  <div style={{ marginTop: 10 }}>
                    <div className="ac-sub" style={{ marginBottom: 6 }}>
                      Separate bills for pest control services and chemicals?<span className="bl-req"> *</span>
                    </div>
                    <div className="nc-kinds" role="radiogroup" aria-label="Separate bills" aria-required="true">
                      {[[true, "Yes, separate bills"], [false, "No, one bill"]].map(([v, label]) => (
                        <label key={String(v)} className={`nc-kind ${terms.separate_bills === v ? "on" : ""}`}>
                          <input type="radio" name="nc-separate-bills" checked={terms.separate_bills === v} onChange={() => setT({ separate_bills: v })} /> {label}
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </Field>
              )}
              {separate && (
                <Field label="Description – chemical bill" required hint={chemicalDescription ? `On the invoice: “${descriptionPreview(chemicalDescription, next)}”` : "Type it, or choose a saved one."}>
                  <DescriptionPicker value={terms.chemical_description_template ?? suggestedChemical} onChange={(text) => setT({ chemical_description_template: text })} />
                </Field>
              )}
              {separate && <div />}
              <Field label="Notes" className="bl-span2"><input className="ac-input" value={terms.notes} maxLength={1000} onChange={(e) => setT({ notes: e.target.value })} /></Field>
            </div>
            {next && (
              <div className="ac-info" style={{ marginTop: 12 }}>
                {termite ? (
                  <span>ⓘ Billed once: one invoice for the treated area, in the <b>Bill Run for {monthLabel(next.billMonth)}</b>.</span>
                ) : (
                  <span>ⓘ First invoice: <b>{next.start === next.end ? dmy(next.start) : `${dmy(next.start)} to ${dmy(next.end)}`}</b>, in the <b>Bill Run for {monthLabel(next.billMonth)}</b>.</span>
                )}
              </div>
            )}
          </>
        )}

        {step === 3 && (
          <>
            {/* Title with + Add PO at the top right (Cancel while a new PO is being typed). */}
            <div className="nc-title-row">
              <h3 className="nc-title">Purchase order</h3>
              {addingPo ? (
                <button type="button" className="ac-btn" onClick={cancelNewPo}>✕ Cancel new PO</button>
              ) : (
                <button type="button" className="ac-btn ac-btn-primary" onClick={startNewPo}>+ Add PO</button>
              )}
            </div>
            {/* The customer's purchase orders: picking one fills in its details below. No PO yet: + Add PO. */}
            {!addingPo && (
              <div className="nc-po-pick">
                <Field label="Existing purchase order" hint={poData && !poRows.length ? "This customer has no purchase order yet. Use + Add PO to add one." : ""}>
                  <select className="ac-select" value={poId} disabled={!poRows.length} onChange={(e) => choosePo(e.target.value)}>
                    <option value="">{!poData ? "Loading…" : poRows.length ? "Choose a PO…" : "No purchase orders yet"}</option>
                    {poRows.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.po_number} · {p.is_open_po ? "Open PO" : p.expiry_date ? `till ${dmy(p.expiry_date)}` : `from ${dmy(p.po_date)}`}{p.kind === "ADVANCE" ? " · Advance" : ""}{p.po_amount !== null ? ` · ₹${amount(p.po_amount)}` : ""}{termite && p.areas?.length ? ` · ${poAreasText(p.areas, { left: true })}` : ""}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            )}

            {/* Shown all the time: the chosen PO's details (read-only), or a new PO while + Add PO is open. */}
            <div className="nc-po-state">{poId ? "Details of the chosen PO (change them in Purchase Orders)" : addingPo ? "New purchase order" : "Purchase order details (choose a PO above, or + Add PO)"}</div>
            <div className="bl-grid g2">
              <Field label="PO number" required><input className="ac-input" value={po.po_number} disabled={!addingPo} maxLength={100} onChange={(e) => setP({ po_number: e.target.value })} /></Field>
              <Field label="PO date" required><input type="date" className="ac-input" value={po.po_date} disabled={!addingPo} onChange={(e) => setP({ po_date: e.target.value })} /></Field>
              <Field label="Valid from"><input type="date" className="ac-input" value={po.valid_from} disabled={!addingPo} onChange={(e) => setP({ valid_from: e.target.value })} /></Field>
              <Field label="Expiry date">
                <input type="date" className="ac-input" value={po.open ? "" : po.expiry_date} disabled={!addingPo || po.open} onChange={(e) => setP({ expiry_date: e.target.value })} />
                <label className="bl-toggle" style={{ paddingTop: 4 }}><input type="checkbox" checked={po.open} disabled={!addingPo} onChange={(e) => setP({ open: e.target.checked })} /> Open PO (no end date)</label>
              </Field>
              <Field label="PO amount (₹, incl. GST)" required>
                <input type="number" min="0" step="0.01" className="ac-input" value={po.po_amount} disabled={!addingPo} onChange={(e) => setP({ po_amount: e.target.value })} />
              </Field>
              {/* Termite: the treated area the PO covers; each issued invoice's billed area is deducted from it, like the amount. */}
              {termite && (
                <PoAreaField className="bl-span2" areas={po.areas} disabled={!addingPo} onChange={(areas) => setP({ areas })}
                  hint={poId && !po.areas?.length ? "No area on this PO" : undefined} />
              )}
              <Field label="Remarks" className="bl-span2"><input className="ac-input" value={po.remarks} disabled={!addingPo} maxLength={1000} onChange={(e) => setP({ remarks: e.target.value })} /></Field>
              {addingPo && (
                <Field label="PO copy" className="bl-span2" hint="PDF, JPG or PNG, up to 3 MB (optional)">
                  {poFile ? (
                    <div className="pd-file"><FiPaperclip /><span>{poFile.name}</span><small>{Math.max(1, Math.round(poFile.size / 1024))} KB</small><button type="button" className="sos-rm" onClick={() => setPoFile(null)} aria-label="Remove file"><FiX /></button></div>
                  ) : (
                    <label className="pd-drop"><FiUploadCloud /><span>Choose the PO copy</span><input type="file" accept="application/pdf,image/png,image/jpeg" onChange={pickPoFile} /></label>
                  )}
                </Field>
              )}
            </div>
          </>
        )}

        {step === 4 && (
          <>
            <div className="nc-title-row">
              <h3 className="nc-title">{termite ? "Price" : "Services and prices"}</h3>
              {!termite && <QtyOneSwitch value={terms.qty_as_one !== false} onChange={(v) => setT({ qty_as_one: v })} />}
            </div>
            <p className="ac-sub" style={{ margin: "-6px 0 14px" }}>
              {termite ? (poRates.length ? `Name each item and pick its unit; the rate comes from the PO (${poRates.map((r) => `₹${amount(Number(r.rate))} per ${unitText(r.unit)}`).join(", ")}). Each invoice bills the treated area from the monthly SOS × that rate` : `Fix the rate per ${areaLabel} for each item; each invoice bills the treated area from the monthly SOS × the item's rate`) : "Amount = quantity × rate"}
              {residential || terms.gst_applicable === false ? ", no GST." : ", excluding GST (added on the invoice)."}
              {!termite && (terms.shortfall_billing === "FULL"
                ? " Fixed amount: every month bills the services per month agreed here, even if fewer were done."
                : " Service based: every month bills the services completed (from the Service Coordinator’s monthly SOS) × rate.")}
            </p>
            {/* Services / chemicals were chosen in step 2 (What is billed). */}

            {/* Termite: no services to pick - one or more items, each with the name printed on the
                invoice line and its rate per sq. m / sq. ft. The Service Coordinator enters each item's
                treated area on the monthly SOS; each invoice bills that area × the item's rate. */}
            {termite && (() => {
              const items = lines.filter((l) => l.kind === "SERVICE");
              const rows = items.length ? items : [null];
              const fromPo = poRates.length > 0;
              // with the PO's rates: changing the unit takes the PO's rate for it
              const withRate = (patch) => (fromPo && patch.unit ? { ...patch, rate: String(poRateFor(patch.unit) ?? "") } : patch);
              const firstUnit = fromPo ? poRates[0].unit : areaUnit;
              const setItem = (t, patch) => (t ? setLine(t.key, withRate(patch)) : setLines([{ ...newLine(true), ...withRate({ unit: firstUnit }), ...withRate(patch) }]));
              const many = rows.length > 1;
              const cols = fromPo ? "2fr 1fr" : "2fr 1fr 1fr";
              const grid = { display: "grid", gridTemplateColumns: many ? `${cols} 32px` : cols, gap: 16 };
              const unitChoices = fromPo ? AREA_UNITS.filter(([v]) => poRateFor(v) !== undefined) : AREA_UNITS;
              // a new item takes the unit of the last item (one click for the common case)
              const addItem = () => {
                const base = items.length ? lines : [{ ...newLine(true), ...withRate({ unit: firstUnit }) }];
                const last = base.filter((l) => l.kind === "SERVICE").pop();
                setLines([...base, { ...newLine(true), ...withRate({ unit: lineUnit(last) }) }]);
              };
              return (
                <section className="nc-sec">
                  {rows.map((t, i) => {
                    const u = lineUnit(t);
                    const name = <input className="ac-input" value={t?.item_name ?? ""} maxLength={255} placeholder={i === 0 ? "e.g. Termite Post-Construction Treatment" : "e.g. Termite Pre-Construction Treatment"} onChange={(e) => setItem(t, { item_name: e.target.value })} aria-label={`Item ${i + 1} name`} />;
                    const unit = (
                      <select className="ac-select" value={u} onChange={(e) => setItem(t, { unit: e.target.value })} aria-label={`Item ${i + 1} bill structure`}>
                        {unitChoices.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    );
                    const rate = <input type="number" min="0" step="0.01" className="ac-input" value={t?.rate ?? ""} placeholder="0.00" onChange={(e) => setItem(t, { rate: e.target.value })} aria-label={`Item ${i + 1} rate per ${u === SQFT ? "square foot" : "square meter"}`} />;
                    return (
                      <div key={t?.key ?? "new"} style={{ ...grid, alignItems: "end", marginBottom: 10 }}>
                        {i === 0 ? <Field label="Item name" required>{name}</Field> : name}
                        {i === 0 ? <Field label="Bill structure" required>{unit}</Field> : unit}
                        {!fromPo && (i === 0 ? <Field label={many ? "Rate (₹)" : `Rate per ${unitText(u)} (₹)`} required>{rate}</Field> : rate)}
                        {many && (
                          <button type="button" className="bl-x" style={{ marginBottom: 8 }} onClick={() => setLines(lines.filter((x) => x.key !== t.key))} aria-label={`Remove item ${i + 1}`}>✕</button>
                        )}
                      </div>
                    );
                  })}
                  <div style={{ ...grid, color: "#64748b", fontSize: 12 }}>
                    <span>Printed on the invoice line</span>
                    <span>{fromPo ? "Priced at the PO's rate for this unit" : "Rate per sq. m or per sq. ft"}</span>
                    {!fromPo && <span>The amount for 1 unit. The Service Coordinator enters each item's treated area on the monthly SOS.</span>}
                  </div>
                  <button type="button" className="sp-add" style={{ marginTop: 12 }} onClick={addItem}>+ Add item</button>
                </section>
              );
            })()}

            {kinds.SERVICE && !termite && (
              <section className="nc-sec">
                <div className="nc-sec-title">Services</div>
                {groupLines ? (
                  <>
                    <div className="nc-grp-mode">
                      <div className="bl-seg2" role="group" aria-label="Services for the companies">
                        <button type="button" className={separateSvcs ? "" : "active"} aria-pressed={!separateSvcs} onClick={() => changeSvcMode("ALL")}>All</button>
                        <button type="button" className={separateSvcs ? "active" : ""} aria-pressed={separateSvcs} onClick={() => changeSvcMode("SEPARATE")}>Separate</button>
                      </div>
                      <span className="ac-sub">{separateSvcs ? "Choose the services under each company." : "Choose the services once, below the list; they apply to every company."}</span>
                    </div>
                    <div className="nc-lines priced grp">
                      <div className="nc-line nc-head">
                        <span>Item name (on the invoice)</span>
                        <span className="nc-num">Quantity / month</span>
                        <span className="nc-num">Bill value (₹)</span>
                        <span className="nc-num">Amount (₹)</span>
                      </div>
                      {lines.filter((l) => l.company).map((l) => {
                        const co = pickedCompanies.find((c) => c.company_id === l.company);
                        if (!co) return null;
                        return (
                          <div key={l.key} className="nc-line-wrap">
                            <div className="nc-line">
                              <div className="nc-pickcell">
                                <input type="checkbox" className="bl-cb" checked={l.picked} disabled={!l.item_name || l.rate === ""} onChange={(e) => setLine(l.key, { picked: e.target.checked })} aria-label="Tick for an invoice line summary" />
                                <div className="nc-grp-item">
                                  <input className="ac-input" value={l.item_name} maxLength={255} onChange={(e) => setLine(l.key, { item_name: e.target.value, edited: true })} aria-label={`Item name for ${co.name}`} />
                                  <span className="ac-sub">{[co.name, (co.sites || []).find((s) => s.site_id === l.site)?.name].filter(Boolean).join(" · ")}</span>
                                </div>
                              </div>
                              <div className="nc-grp-qty">
                              <div className="bl-stp sp-stp">
                                <button type="button" onClick={() => setLine(l.key, { qty: Math.max(1, (Number(l.qty) || 1) - 1), qtyEdited: true })} aria-label="Fewer per month">−</button>
                                <input type="number" min="1" max="999" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value, qtyEdited: true })} aria-label="Quantity per month" />
                                <button type="button" onClick={() => setLine(l.key, { qty: Math.min(999, (Number(l.qty) || 0) + 1), qtyEdited: true })} aria-label="More per month">+</button>
                              </div>
                              {/* typed by hand and different from the services' quantities added up */}
                              {l.qtyEdited && svcQtyOf(l) > 0 && Number(l.qty) !== svcQtyOf(l) && (
                                <button type="button" className="nc-grp-useqty" onClick={() => setLine(l.key, { qty: svcQtyOf(l), qtyEdited: false })} title="The services' quantities per month added up">Use {svcQtyOf(l)} (services)</button>
                              )}
                              </div>
                              {/* Separate: a typed bill value is divided equally over the company's services */}
                              <input type="number" min="0" step="0.01" className="ac-input" value={l.rate} placeholder="0.00" aria-label="Bill value"
                                onChange={(e) => (separateSvcs ? setLineSvcs(l.key, withBill(lineSvcs(l), e.target.value)) : setLine(l.key, { rate: e.target.value, rateEdited: true }))} />
                              <span className="nc-num nc-amt">{l.rate === "" ? "—" : amount(lineTotal(l, termite))}</span>
                            </div>
                            {separateSvcs && (
                              <GroupServices own services={lineSvcs(l)} bill={l.rate} serviceGroups={serviceGroups} title={`for ${l.item_name.trim() || co.name}`} amountLabel="Amount (₹)"
                                onChange={(r) => setLineSvcs(l.key, r)} />
                            )}
                            {l.group && <div className="nc-in-group">In invoice line “{l.group}”</div>}
                          </div>
                        );
                      })}
                    </div>
                    {!pickedCompanies.length && (
                      <div className="ac-info" style={{ marginTop: 8 }}>{group ? "No company is ticked. Go back to step 1 and tick the companies of the group." : "Loading the group’s companies…"}</div>
                    )}
                    {!separateSvcs && (
                      <GroupServices services={groupMain.services} bill={groupBill} serviceGroups={serviceGroups} title="done at the outlets" amountLabel="Amount per outlet (₹)"
                        onChange={setGroupSvcs}>
                        <span className="nc-grp-svcsum">
                          <label className="nc-grp-bill">Bill value per outlet (₹)
                            <input type="number" min="0" step="0.01" className="ac-input" value={groupBill} placeholder="0.00" onChange={(e) => setGroupSvcs(withBill(groupMain.services, e.target.value))} />
                          </label>
                          {groupBill !== "" && lines.some((l) => l.company && l.rateEdited) && <button type="button" className="ac-btn sm" onClick={applySvcRate}>Apply to all</button>}
                        </span>
                      </GroupServices>
                    )}
                    <div className="ac-sub" style={{ fontSize: 12, marginTop: 6 }}>One line per outlet of the ticked companies, all on one invoice to the group. To add or remove a company or outlet, go back to step 1.</div>
                  </>
                ) : !termite ? (
                  <>
                    <div className={`nc-lines priced svc2 ${multiOutlet ? "with-outlet" : ""}`}>
                      <div className="nc-line nc-head">
                        {multiOutlet && <span>Outlet</span>}
                        <span>Service</span>
                        <span className="nc-num">Per month</span>
                        <span className="nc-num">Rate / service (₹)</span>
                        <span className="nc-num">Month (₹)</span>
                        <span />
                      </div>
                      {lines.filter((l) => l.kind === "SERVICE").map((l) => (
                        <div key={l.key} className="nc-line-wrap">
                          <div className="nc-line">
                            {multiOutlet && (
                              <select className="ac-select" value={l.site} onChange={(e) => setLine(l.key, { site: e.target.value })} aria-label="Outlet">
                                <option value="">Choose outlet…</option>
                                <option value={ALL}>All outlets</option>
                                {sites.map((s) => <option key={s.site_id} value={s.site_id}>{s.name}</option>)}
                              </select>
                            )}
                            <div className="nc-pickcell">
                              <input type="checkbox" className="bl-cb" checked={l.picked} disabled={!l.item_name || l.rate === ""} onChange={(e) => setLine(l.key, { picked: e.target.checked })} aria-label="Tick for an invoice line summary" />
                              <select className="ac-select" value={l.item_name} onChange={(e) => setLine(l.key, { item_name: e.target.value })} aria-label="Service">
                                <option value="">Choose the service…</option>
                                {serviceGroups.map(([label, names]) => (
                                  <optgroup key={label} label={label}>{names.map((n) => <option key={n} value={n}>{n}</option>)}</optgroup>
                                ))}
                                {l.item_name && !serviceGroups.some(([, names]) => names.includes(l.item_name)) && <option value={l.item_name}>{l.item_name}</option>}
                              </select>
                            </div>
                            <div className="bl-stp sp-stp">
                              <button type="button" onClick={() => setLine(l.key, { qty: Math.max(1, (Number(l.qty) || 1) - 1) })} aria-label="Fewer per month">−</button>
                              <input type="number" min="1" max="999" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} aria-label="Services per month" />
                              <button type="button" onClick={() => setLine(l.key, { qty: Math.min(999, (Number(l.qty) || 0) + 1) })} aria-label="More per month">+</button>
                            </div>
                            <input type="number" min="0" step="any" className="ac-input" value={l.rate} placeholder="0.00" onChange={(e) => setLine(l.key, { rate: e.target.value, month: undefined })} aria-label="Rate per service" />
                            {/* Month amount: typed here, it is divided by the services per month into the rate. */}
                            <input type="number" min="0" step="1" inputMode="numeric" className="ac-input nc-month-input" placeholder="0"
                              value={l.month ?? (l.rate === "" ? "" : monthOf(l, termite))}
                              onChange={(e) => { const m = wholeRupees(e.target.value); setLine(l.key, { month: m, rate: rateFromMonth(m, l.qty) }); }}
                              onBlur={() => setLine(l.key, { month: undefined })}
                              aria-label="Amount per month" />
                            <button type="button" className="bl-x" disabled={lines.filter((x) => x.kind === "SERVICE").length === 1 && !kinds.CHEMICAL} onClick={() => setLines(lines.filter((x) => x.key !== l.key))} aria-label="Remove service">✕</button>
                          </div>
                          {l.group && <div className="nc-in-group">In invoice line “{l.group}”</div>}
                        </div>
                      ))}
                    </div>
                    <button type="button" className="sp-add" style={{ marginTop: 8 }} onClick={() => setLines([...lines, newLine(false, "SERVICE")])}>+ Add service</button>
                    {multiOutlet && <div className="ac-sub" style={{ fontSize: 12, marginTop: 6 }}>Add a line per outlet and service (the same service can have a different rate or count at each outlet).</div>}
                  </>
                ) : (
                <>
                <div className={`nc-lines ${termite ? "termite" : ""}`}>
                  <div className="nc-line nc-head">
                    <span>Service</span>
                    {termite ? <><span>Rate / {areaLabel} (₹)</span><span>Area ({areaLabel})</span></> : <span>Amount (₹)</span>}
                    {canPlan && !termite && <span>Per month</span>}
                    <span />
                  </div>
                  {lines.filter((l) => l.kind === "SERVICE").map((l) => (
                    <div key={l.key} className="nc-line-wrap">
                      <div className="nc-line">
                        <div className="nc-pickcell">
                          <input type="checkbox" className="bl-cb" checked={l.picked} disabled={!l.item_name || l.rate === ""} onChange={(e) => setLine(l.key, { picked: e.target.checked })} aria-label="Tick for an invoice line summary" />
                          <select className="ac-select" value={l.item_name} onChange={(e) => setLine(l.key, { item_name: e.target.value })} aria-label="Service">
                            <option value="">Choose the service…</option>
                            {serviceGroups.map(([label, names]) => (
                              <optgroup key={label} label={label}>{names.map((n) => <option key={n} value={n}>{n}</option>)}</optgroup>
                            ))}
                            {l.item_name && !serviceGroups.some(([, names]) => names.includes(l.item_name)) && <option value={l.item_name}>{l.item_name}</option>}
                          </select>
                        </div>
                        <input type="number" min="0" step="0.01" className="ac-input" value={l.rate} placeholder="0.00" onChange={(e) => setLine(l.key, { rate: e.target.value })} aria-label={termite ? "Rate per square meter" : "Amount"} />
                        {termite && <input type="number" min="0" step="0.01" className="ac-input" value={l.area} placeholder={areaLabel} onChange={(e) => setLine(l.key, { area: e.target.value })} aria-label={`Area in ${areaUnit === SQFT ? "square feet" : "square meters"}`} />}
                        {canPlan && !termite && (
                          <div className="bl-stp sp-stp">
                            <button type="button" onClick={() => setLine(l.key, { visits: Math.max(1, (Number(l.visits) || 1) - 1) })} aria-label="Fewer per month">−</button>
                            <input type="number" min="1" max="31" value={l.visits} onChange={(e) => setLine(l.key, { visits: e.target.value })} aria-label="Per month" />
                            <button type="button" onClick={() => setLine(l.key, { visits: Math.min(31, (Number(l.visits) || 0) + 1) })} aria-label="More per month">+</button>
                          </div>
                        )}
                        <button type="button" className="bl-x" disabled={lines.filter((x) => x.kind === "SERVICE").length === 1 && !kinds.CHEMICAL} onClick={() => setLines(lines.filter((x) => x.key !== l.key))} aria-label="Remove service">✕</button>
                      </div>
                      {l.group && <div className="nc-in-group">In invoice line “{l.group}”</div>}
                    </div>
                  ))}
                </div>
                <button type="button" className="sp-add" style={{ marginTop: 8 }} onClick={() => setLines([...lines, newLine(termite, "SERVICE")])}>+ Add service</button>
                </>
                )}
              </section>
            )}

            {kinds.CHEMICAL && (
              <section className="nc-sec">
                <div className="nc-sec-title">Chemicals</div>
                <datalist id="nc-chemicals">{(chemicals || []).map((c) => <option key={c} value={c} />)}</datalist>
                <div className="nc-lines priced">
                  <div className="nc-line nc-head">
                    <span>Chemical</span>
                    <span className="nc-num">Qty</span>
                    <span className="nc-num">Rate (₹)</span>
                    <span className="nc-num">Amount (₹)</span>
                    <span />
                  </div>
                  {lines.filter((l) => l.kind === "CHEMICAL").map((l) => (
                    <div key={l.key} className="nc-line-wrap">
                      <div className="nc-line">
                        <div className="nc-pickcell">
                          <input type="checkbox" className="bl-cb" checked={l.picked} disabled={!l.item_name.trim() || l.rate === ""} onChange={(e) => setLine(l.key, { picked: e.target.checked })} aria-label="Tick for an invoice line summary" />
                          <input className="ac-input" list="nc-chemicals" value={l.item_name} maxLength={255} placeholder="Type or choose the chemical" onChange={(e) => setLine(l.key, { item_name: e.target.value })} aria-label="Chemical" />
                        </div>
                        {/* − qty + : whole steps from the buttons (never below 1), decimals can still be typed */}
                        <div className="bl-stp sp-stp">
                          <button type="button" disabled={!(Number(l.qty) > 1)} onClick={() => setLine(l.key, { qty: Number((Number(l.qty) - 1).toFixed(3)) })} aria-label="Less quantity">−</button>
                          <input type="number" min="0" step="0.001" value={l.qty} placeholder="Qty" onChange={(e) => setLine(l.key, { qty: e.target.value })} aria-label="Chemical quantity" />
                          <button type="button" onClick={() => setLine(l.key, { qty: Number(((Number(l.qty) || 0) + 1).toFixed(3)) })} aria-label="More quantity">+</button>
                        </div>
                        <input type="number" min="0" step="0.01" className="ac-input" value={l.rate} placeholder="0.00" onChange={(e) => setLine(l.key, { rate: e.target.value })} aria-label="Chemical rate" />
                        <span className="nc-num nc-amt">{l.rate === "" ? "—" : amount(lineTotal(l, termite))}</span>
                        <button type="button" className="bl-x" disabled={lines.filter((x) => x.kind === "CHEMICAL").length === 1 && !kinds.SERVICE} onClick={() => setLines(lines.filter((x) => x.key !== l.key))} aria-label="Remove chemical">✕</button>
                      </div>
                      {l.group && <div className="nc-in-group">In invoice line “{l.group}”</div>}
                    </div>
                  ))}
                </div>
                <button type="button" className="sp-add" style={{ marginTop: 8 }} onClick={() => setLines([...lines, newLine(false, "CHEMICAL")])}>+ Add chemical</button>
                <div className="ac-sub" style={{ fontSize: 12, marginTop: 6 }}>A new chemical is saved for other customers too. Each period bills quantity × rate.</div>
              </section>
            )}

            {termite ? (
              lines.filter((l) => l.kind === "SERVICE").length > 1 ? (
                <div className="nc-total">{lines.filter((l) => l.kind === "SERVICE").length} items · per {areaLabel}{gstOn ? ` + GST ${terms.gst_rate}%` : ""}</div>
              ) : (
                <div className="nc-total">Rate: <b>₹{amount(Number(lines.find((l) => l.kind === "SERVICE")?.rate) || 0)}</b> per {unitText(lineUnit(lines.find((l) => l.kind === "SERVICE")))}{gstOn ? ` + GST ${terms.gst_rate}%` : ""}</div>
              )
            ) : (
              <div className="nc-total">Total per period: <b>₹{amount(total)}</b>{gstOn ? ` + GST ${terms.gst_rate}%` : ""}</div>
            )}

            {/* Invoice line summaries: ticked lines print as ONE invoice line (summary + their total).
                Lines not in a summary print one by one. A single line can have a summary too. */}
            {!termite && (
              <div className="nc-summary">
                <div className="nc-sec-title" style={{ margin: 0 }}>Item summary (optional)</div>
                {picked.length ? (
                  <div className="nc-summary-row">
                    <input className="ac-input" value={groupText} maxLength={255} autoFocus placeholder={`Summary for the ${picked.length} ticked, e.g. Pest control services`} onChange={(e) => setGroupText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && applyGroup()} aria-label="Invoice line summary" />
                    <span className="nc-summary-amt">₹{amount(pickedTotal)}</span>
                    <button type="button" className="ac-btn ac-btn-primary" disabled={!groupText.trim()} onClick={applyGroup}>Add summary</button>
                  </div>
                ) : (
                  <div className="ac-sub" style={{ fontSize: 12.5 }}>{filledLines.length
                    ? "Tick one or more lines above, then type the summary to print for them as one invoice line. Lines not ticked print one by one."
                    : "Enter the rate first. Then tick the line and type the summary to print for it on the invoice."}</div>
                )}
                {picked.length > 0 && <div className="ac-sub" style={{ fontSize: 12 }}>Ticked: {picked.map((l) => l.item_name).join(", ")}</div>}
                {groups.length > 0 && (
                  <ul className="nc-groups">
                    {groups.map(([name, ls]) => (
                      <li key={name}>
                        <div className="nc-group-main">
                          <b>{name}</b>
                          <span className="ac-sub">{ls.map((l) => l.item_name).join(", ")}</span>
                        </div>
                        <span className="nc-summary-amt">₹{amount(ls.reduce((t, l) => t + lineTotal(l, termite), 0))}</span>
                        <button type="button" className="ac-btn sm" onClick={() => removeGroup(name)}>Remove</button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}

        {step === 6 && (
          <>
            <h3 className="nc-title">Print &amp; email</h3>
            {delivery ? (
              <DeliveryFields form={delivery} setForm={setDelivery} />
            ) : (
              <div className="mi-skel">{[0, 1].map((i) => <div key={i} className="mi-skel-row" />)}</div>
            )}
          </>
        )}

        {step === 5 && (
          <>
            <h3 className="nc-title">Review</h3>
            {/* Every detail, shown with icons, coloured tags (text colour only) and a small timeline.
                Each box's Edit goes back to the step it came from. */}
            <div className="nc-rv-boxes">
              <div className="nc-rv-box">
                <div className="nc-rv-box-h">{groupMode ? "Group" : "Customer"} <EditStep label={groupMode ? "group" : "customer"} onClick={() => editStep(1)} /></div>
                <div className="nc-rv-who">
                  <span className="nc-rv-av">{initials(groupMode ? group?.name || "?" : customer?.name || "?")}</span>
                  <div>
                    <b>{groupMode ? group?.name : customer?.name}</b>
                    <div className="nc-rv-tagline">
                      {groupMode ? <span className="nc-rv-t blue">{pickedCompanies.length} companies</span> : customer?.category && <span className="nc-rv-t blue">{CATEGORY_LABEL[customer.category]}</span>}
                    </div>
                  </div>
                </div>
                {groupMode && <div className="nc-rv-tags">{pickedCompanies.map((c) => <span key={c.company_id} className="nc-rv-tag">{c.name}</span>)}</div>}
                <div className="nc-rv-line"><FiFileText aria-hidden="true" /><span>Bill To <b>{profile?.billing_name}</b></span></div>
                {/* The billing address, and the Service Offered To address when it is ticked: one line each, ending in "..." when longer (full address on hover). */}
                {profile?.billing_address?.trim() && (
                  <div className="nc-rv-line nc-rv-addr"><FiMapPin aria-hidden="true" /><span title={profile.billing_address.trim()}><small>Billing address</small><em className="nc-rv-clamp">{oneLine(profile.billing_address)}</em></span></div>
                )}
                {profile?.service_to_on && profile?.service_offered_to?.trim() && (
                  <div className="nc-rv-line nc-rv-addr"><FiMapPin aria-hidden="true" /><span title={profile.service_offered_to.trim()}><small>Service offered to</small><em className="nc-rv-clamp">{oneLine(profile.service_offered_to)}</em></span></div>
                )}
                {profile?.gst_number && <div className="nc-rv-line"><FiCreditCard aria-hidden="true" /><span className="nc-rv-mono" title="GSTIN">{profile.gst_number}</span></div>}
                {needsPo && (
                  <div className="nc-rv-line"><FiBookmark aria-hidden="true" /><span>PO <b className="nc-rv-mono">{poRows.find((p) => p.id === poId)?.po_number || (poId ? "Chosen" : "—")}</b></span><EditStep label="purchase order" onClick={() => editStep(3)} /></div>
                )}
              </div>
              <div className="nc-rv-box">
                <div className="nc-rv-box-h">Contract <EditStep label="contract" onClick={() => editStep(2)} /></div>
                <div className="nc-rv-tagline">
                  <span className="nc-rv-t blue">{TYPES.find(([v]) => v === terms.billing_type)?.[1]}</span>
                  {terms.billing_type !== "ONE_TIME" && <span className="nc-rv-t">{frequencyText(terms)}</span>}
                  {!termite && terms.bill_day && <span className="nc-rv-t">{`Bill on the ${ordinalDay(Number(terms.bill_day))}`}</span>}
                  <span className="nc-rv-t green">{gstOn ? `GST ${terms.gst_rate}%` : "No GST"}</span>
                </div>
                <ol className="nc-rv-time">
                  {!termite && <li><i /><span>Starts</span><b>{dmy(terms.start_date)}{terms.end_date ? ` → ${dmy(terms.end_date)}` : ""}</b></li>}
                  {terms.first_bill_from && terms.first_bill_from !== terms.start_date && (
                    <li><i /><span>First bill from</span><b>{dmy(terms.first_bill_from)}</b><small>billed elsewhere before this date</small></li>
                  )}
                  {next && <li className="now"><i /><span>{termite ? "Invoice" : "First invoice"}</span><b>{termite ? "One invoice" : next.start === next.end ? dmy(next.start) : `${dmy(next.start)} → ${dmy(next.end)}`}</b><small>Bill Run · {monthLabel(next.billMonth)}</small></li>}
                </ol>
              </div>
              {delivery && (
                <div className="nc-rv-box">
                  <div className="nc-rv-box-h">Print &amp; email <EditStep label="print and email" onClick={() => editStep(6)} /></div>
                  <div className="nc-rv-stats">
                    <div className="nc-rv-stat"><FiPrinter aria-hidden="true" /><b>{delivery.print_copies}</b><span>cop{Number(delivery.print_copies) === 1 ? "y" : "ies"}</span></div>
                  </div>
                  <div className="nc-rv-line"><FiMail aria-hidden="true" /><span>{emailText || "No email"}</span></div>
                  {emailText && (
                    <div className="nc-rv-tagline"><span className={`nc-rv-t ${delivery.auto_email ? "green" : ""}`}>● {delivery.auto_email ? "Auto email on issue" : "Not emailed automatically"}</span></div>
                  )}
                </div>
              )}
            </div>
            <div className="nc-rv-boxes one">
              <div className="nc-rv-box">
                <div className="nc-rv-box-h">
                  <span>{separate ? <>Bills · 2 invoices every period <em>(one contract, same PO)</em></> : "Invoice description"}</span>
                  <EditStep label={separate ? "bills" : "invoice description"} onClick={() => editStep(2)} />
                </div>
                <div className={`nc-rv-bills ${separate ? "two" : ""}`}>
                  <div className="nc-rv-bill">
                    {separate && <span className="nc-rv-t blue">Pest control bill</span>}
                    <p>“{descriptionPreview(description, next)}”</p>
                  </div>
                  {separate && (
                    <div className="nc-rv-bill">
                      <span className="nc-rv-t purple">Chemical bill</span>
                      <p>“{descriptionPreview(chemicalDescription, next)}”</p>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* What is billed: the services (group: done at every outlet, with their amounts), then
                one row per invoice line, the total per period and the GST. */}
            <div className="nc-rv-sec">
              <div className="nc-sec-title nc-sec-title-row">{groupMode ? "Services and outlets" : "Services and prices"} <EditStep label="services and prices" onClick={() => editStep(4)} /></div>
              {groupLines && !separateSvcs && chosenSvcs.length > 0 && (
                <div className="nc-rv-tags" style={{ marginBottom: 10 }}>
                  {groupMain.services.filter((s) => s.name).map((s, i) => (
                    <span key={i} className="nc-rv-tag svc">{s.name}{Number(s.qty) > 0 ? ` · ${s.qty}/month` : ""}{s.rate !== "" && <b>₹{amount(Number(s.rate))}</b>}</span>
                  ))}
                </div>
              )}
              <div className="nc-rv-wrap">
                <table className="nc-rv-table">
                  <thead>
                    <tr>
                      <th>Item name</th>
                      <th className="num">{termite ? "Qty" : "Qty / month"}</th>
                      <th className="num">{groupMode ? "Bill value" : "Rate"}</th>
                      <th className="num">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filledLines.map((l) => {
                      const sub = l.company
                        ? (() => { const co = pickedCompanies.find((c) => c.company_id === l.company); return [co?.name, (co?.sites || []).find((s) => s.site_id === l.site)?.name].filter(Boolean).join(" · "); })()
                        : l.kind === "CHEMICAL" ? "Chemical"
                          : multiOutlet && !termite ? (l.site === ALL ? "All outlets" : sites.find((s) => s.site_id === l.site)?.name) : "";
                      return (
                        <tr key={l.key}>
                          <td>
                            <div className="nc-rv-item">{l.item_name}</div>
                            {groupLines && separateSvcs && l.company && (
                              <div className="nc-rv-tags" style={{ marginTop: 4 }}>
                                {lineSvcs(l).filter((s) => s.name).map((s, i) => (
                                  <span key={i} className="nc-rv-tag svc">{s.name}{Number(s.qty) > 0 ? ` · ${s.qty}/month` : ""}{s.rate !== "" && <b>₹{amount(Number(s.rate))}</b>}</span>
                                ))}
                              </div>
                            )}
                            {!termite && (l.group || "").trim() && <div className="ac-sub">Printed as “{l.group.trim()}”</div>}
                            {sub && sub !== l.item_name && <div className="ac-sub">{sub}</div>}
                            {/* phones: quantity × rate here instead of their own columns */}
                            <div className="ac-sub nc-rv-calc">{termite && l.kind === "SERVICE" ? `₹${amount(Number(l.rate))} per ${unitText(lineUnit(l))} × area from the monthly SOS` : `${l.qty} × ₹${amount(Number(l.rate))}`}</div>
                          </td>
                          <td className="num">{termite && l.kind === "SERVICE" ? <span className="ac-sub">Area from SOS</span> : l.qty}</td>
                          <td className="num">₹{amount(Number(l.rate))}{termite && l.kind === "SERVICE" ? ` / ${unitText(lineUnit(l))}` : ""}</td>
                          <td className="num">{termite && l.kind === "SERVICE" ? <span className="ac-sub">Area × rate</span> : <b>₹{amount(lineTotal(l, termite))}</b>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr><td colSpan={3}>Total per period</td><td className="num">₹{amount(total)}</td></tr>
                    {gstOn && <tr className="gst"><td colSpan={3}>GST {terms.gst_rate}%</td><td className="num">₹{amount(total * Number(terms.gst_rate) / 100)}</td></tr>}
                    {gstOn && <tr className="grand"><td colSpan={3}>Invoice total</td><td className="num">₹{amount(total * (1 + Number(terms.gst_rate) / 100))}</td></tr>}
                  </tfoot>
                </table>
              </div>
            </div>

            <ul className="nc-check">
              <li className="ok">Customer type set</li>
              <li className="ok">Billing details saved</li>
              {needsPo && <li className={poId ? "ok" : "bad"}>Purchase order {poId ? "chosen" : "missing"}</li>}
              <li className={filledLines.length ? "ok" : "bad"}>{groupLines ? `${filledLines.filter((l) => l.company).length} outlet${filledLines.filter((l) => l.company).length === 1 ? "" : "s"} priced` : `${filledLines.length} service${filledLines.length === 1 ? "" : "s"} priced`}</li>
              {!termite && kinds.SERVICE && <li className="info">{terms.shortfall_billing === "FULL" ? "Fixed amount: bills the services per month every month" : "Service based: bills the services completed each month (Service Coordinator’s SOS)"}</li>}
            </ul>
          </>
        )}

        <Msg {...msg} />
        <div className="nc-foot">
          {at > 0 ? <button type="button" className="ac-btn" disabled={busy} onClick={goBack}>← Back</button> : <button type="button" className="ac-btn" onClick={() => navigate("/billing/contracts")}>Cancel</button>}
          {step === 5 ? (
            <button type="button" className="ac-btn ac-btn-primary" disabled={busy} onClick={create}>{busy ? "Creating…" : "Create contract"}</button>
          ) : (
            <button type="button" className="ac-btn ac-btn-primary" disabled={busy || (step === 1 && (!customer?.category || !profile || Boolean(blockingDraft) || (!groupMode && Boolean(existingContract))))} onClick={goNext}>
              {busy ? "Saving…" : backToReview ? (step === 1 || step === 6 || (step === 3 && addingPo) ? "Save and back to review →" : "Back to review →") : step === 1 ? "Save and continue →" : step === 3 && addingPo ? "Save PO and continue →" : "Next →"}
            </button>
          )}
        </div>
      </div>

      {/* Live summary of what is being set up, and where the draft is kept. */}
      <aside className="nc-aside">
        <div className="nc-sum">
          <div className="nc-sum-head"><FiFileText /> Contract summary</div>
          <dl>
            {groupMode ? (
              <><dt>Group</dt><dd>{group ? <>{group.name} <span className="ac-sub">· {pickedCompanies.length} of {group.companies.length} companies</span></> : <span className="ac-sub">Not chosen</span>}</dd></>
            ) : (
              <><dt>Customer</dt><dd>{customer?.name || <span className="ac-sub">Not chosen</span>}</dd></>
            )}
            <dt>Billing</dt><dd>{TYPES.find(([v]) => v === terms.billing_type)?.[1]}{terms.billing_type !== "ONE_TIME" ? ` · ${frequencyText(terms).toLowerCase()}` : ""}</dd>
            {!termite && <><dt>Bill date</dt><dd>{terms.bill_day ? `${ordinalDay(Number(terms.bill_day))} of the month` : "The Bill Run day"}</dd></>}
            <dt>Structure</dt><dd>{termite ? `Per ${areaLabel}` : terms.shortfall_billing === "FULL" ? "Fixed amount" : "Service based"}</dd>
            <dt>GST</dt><dd>{gstOn ? `${terms.gst_rate}%` : "No GST"}</dd>
            {next && <><dt>{termite ? "Invoice" : "First invoice"}</dt><dd>{termite ? "One invoice" : next.start === next.end ? dmy(next.start) : `${dmy(next.start)} – ${dmy(next.end)}`}<span className="nc-sum-sub">Bill Run {monthLabel(next.billMonth)}</span></dd></>}
            <dt>Services</dt><dd>{filledLines.length ? `${filledLines.length} line${filledLines.length === 1 ? "" : "s"}` : <span className="ac-sub">None yet</span>}</dd>
            {delivery && <><dt>Print &amp; email</dt><dd>{delivery.print_copies} cop{Number(delivery.print_copies) === 1 ? "y" : "ies"}{delivery.auto_email ? " · auto email" : ""}</dd></>}
          </dl>
          {termite ? (
            filledLines.length > 1 ? (
              <div className="nc-sum-total"><span>Items</span><b>{filledLines.length}</b><span className="nc-sum-sub">each per {areaLabel}{gstOn ? ` + GST ${terms.gst_rate}%` : ""}</span></div>
            ) : (
              <div className="nc-sum-total"><span>Rate per {unitText(lineUnit(lines.find((l) => l.kind === "SERVICE")))}</span><b>₹{amount(Number(lines.find((l) => l.kind === "SERVICE")?.rate) || 0)}</b>{gstOn && <span className="nc-sum-sub">+ GST {terms.gst_rate}%</span>}</div>
            )
          ) : (
            <div className="nc-sum-total"><span>Per period</span><b>₹{amount(total)}</b>{gstOn && <span className="nc-sum-sub">+ GST {terms.gst_rate}%</span>}</div>
          )}
        </div>
        {companyId && (
          <div className="nc-saved"><FiCheckCircle /> {savedAt ? `Draft saved on this device ${new Date(savedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}` : "Draft is saved on this device as you type"}</div>
        )}
      </aside>
      </div>
    </div>
  );
}

/**
 * Group based: a list of services, each with its quantity per month (optional) and its amount, and
 * "+ Add service". Used once for all the companies, or (own) under each company line. bill: the bill
 * value the amounts make up; onChange gets { services, bill }. children: beside "+ Add service".
 */
function GroupServices({ services, bill, onChange, serviceGroups, title, amountLabel, own = false, children }) {
  const set = (i, patch) => onChange({ services: services.map((s, j) => (j === i ? { ...s, ...patch } : s)), bill });
  return (
    <div className={`nc-grp-svcs ${own ? "own" : "all"}`}>
      <div className="nc-grp-svcrow nc-grp-svchead">
        <span>{services.length > 1 ? "Services" : "Service"} {title} <span className="bl-req">*</span></span>
        <span>Qty / month</span>
        <span>{amountLabel}</span>
        <span />
      </div>
      {services.map((sv, i) => (
        <div key={i} className="nc-grp-svcrow">
          <select className="ac-select" value={sv.name} onChange={(e) => set(i, { name: e.target.value })} aria-label={`Service ${i + 1} ${title}`}>
            <option value="">Choose the service…</option>
            {serviceGroups.map(([label, names]) => (
              <optgroup key={label} label={label}>{names.map((n) => <option key={n} value={n}>{n}</option>)}</optgroup>
            ))}
            {sv.name && !serviceGroups.some(([, names]) => names.includes(sv.name)) && <option value={sv.name}>{sv.name}</option>}
          </select>
          <input type="number" min="1" max="999" step="1" className="ac-input" value={sv.qty ?? ""} placeholder="Optional" onChange={(e) => set(i, { qty: e.target.value })} aria-label={`Quantity per month for service ${i + 1} ${title} (optional)`} />
          <input type="number" min="0" step="0.01" className="ac-input" value={sv.rate} placeholder="e.g. 1000" onChange={(e) => onChange(withAmount(services, bill, i, e.target.value))} aria-label={`Amount for service ${i + 1} ${title}`} />
          {services.length > 1
            ? <button type="button" className="bl-x" onClick={() => onChange(withRemoved(services, bill, i))} aria-label={`Remove service ${i + 1} ${title}`} title="Remove this service">✕</button>
            : <span />}
        </div>
      ))}
      <div className="nc-grp-svcfoot">
        <button type="button" className="nc-grp-addsvc" onClick={() => onChange(withAdded(services, bill))}>+ Add service</button>
        {children}
      </div>
      {offBill(services, bill) && (
        <div className="nc-grp-off" role="alert">
          The services add up to ₹{amount(Number(svcSum(services)))} but the bill value is ₹{amount(Number(bill))}.
          <button type="button" className="ac-btn sm" onClick={() => onChange({ services, bill: svcSum(services) })}>Use ₹{amount(Number(svcSum(services)))}</button>
          <button type="button" className="ac-btn sm" onClick={() => onChange(withBill(services, bill))}>Divide equally</button>
        </div>
      )}
    </div>
  );
}

/** Service names: pest control and deep cleaning (the booking lists), then the others used on jobs or quotations. */
function groupsFor(options) {
  const seen = new Set();
  const take = (names) => names.filter((n) => {
    const k = String(n || "").trim().toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const others = [
    ...(options?.services || []).map((s) => s.sub_service),
    ...(options?.all_services || []),
    ...(options?.catalog || []).map((c) => c.name),
  ];
  return [
    ["Pest control", take(pestServices)],
    ["Deep cleaning", take(deepCleaningServices)],
    ["Other", take(others).sort((a, b) => a.localeCompare(b))],
  ].filter(([, names]) => names.length);
}

/** The description as it will read on the first invoice ({month} -> November 2026, ...). */
function descriptionPreview(text, period) {
  if (!period) return text;
  const values = {
    "{month}": monthLabel(period.start),
    "{period}": period.start === period.end ? dmy(period.start) : `${dmy(period.start)} to ${dmy(period.end)}`,
    "{from_month}": monthLabel(period.start),
    "{to_month}": monthLabel(period.end),
  };
  return String(text).replace(/\{(month|period|from_month|to_month)\}/g, (m) => values[m]);
}
