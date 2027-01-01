// The dialogs that move a lead along: verify a call, schedule, move or cancel
// a meeting, record a visit, upload a quotation, edit the lead and close it.

import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  FiBriefcase, FiCalendar, FiCheck, FiChevronDown, FiCrosshair, FiInfo, FiPlus, FiSave, FiSend, FiSliders, FiThumbsDown, FiThumbsUp, FiTrash2, FiUser, FiX, FiXCircle,
} from "react-icons/fi";
import {
  addFollowUp,
  cancelMeeting,
  cancelQuotation,
  FOLLOW_UP_OUTCOMES,
  sendProviderUpdate,
  closeLead,
  completeVisit,
  findDuplicates,
  getOpenMeeting,
  loadWorkspace,
  lossReasons,
  sourceGroupsFor,
  request,
  rescheduleMeeting,
  salesTeam,
  saveCall,
  scheduleMeeting,
  submitLead,
  updateLead,
} from "./leadsApi";
import PlacesSearchInput from "../../components/maps/PlacesSearchInput";
import { useMapsLibrary } from "@vis.gl/react-google-maps";
import { FORM_SOURCES, industryOptions, REASONS, residenceOption, VISIT_OUTCOMES } from "./constants";
import { dateTime, toLocalInput, tomorrowInput } from "./format";
import { clashesAt, kindLabel, myReminders, openFollowUpsFor, showReminderCard } from "./remindersApi";
import { useToast } from "./hooks";
import { Button, Field, Modal, Note, StageBadge } from "./ui";
import { assigneeRole, assignLead, fetchAssignees, getActiveQuoteMaster, getPricingMaster, leadSalesOwner, needsQuotation, MANAGER_ROLES, siteArea } from "./leadsApi";
import { canSetConversionDate, canSetLeadDate, todayYmd, updateConversion } from "./leadsApi";
import { useViewer } from "./viewer";
import BrandLoader from "../../components/BrandLoader";
import { activeContactDesignations, BUILT_IN_DESIGNATIONS, leadSourceNames } from "./leadsApi";
import {
  composeRemarks, designationText, emptyContact, extraContactProblems, MAX_EXTRA_CONTACTS, SOURCE_OPTIONS, sourceChoice, sourceToSave,
  splitDesignation, splitRemarks, cleanGst, gstProblem,
} from "./leadFormHelpers";
import { ExistingLeadPicker } from "./existingLead";
import { VisitPhotosField } from "./visitPhotos";
import { LEADS_HOME } from "./access";
import { ResidentialLeadForm } from "./residential";
import { TemperatureChip } from "./temperature";
import { RESIDENTIAL_HOME, useResidentialAccess } from "./residentialData";

/** The reasons offered when a lead is closed: the server's list, or ours if it could not be read. */
const reasonChoices = (kind) => {
  const fromServer = lossReasons();
  return fromServer.length > 0 ? fromServer : REASONS[kind];
};

const digits = (text) => text.replace(/\D/g, "").slice(0, 10);
const phoneProblem = (value) => (!value ? "Enter the phone number." : value.length !== 10 ? "Enter a 10-digit number." : !/^[6-9]/.test(value) ? "Mobile numbers start with 6, 7, 8 or 9." : "");

function LeadBar({ lead }) {
  return (
    <div className="lm-leadbar">
      <span className="lm-leadbar-icon">
        <FiBriefcase />
      </span>
      <span className="lm-who-text" style={{ flex: 1 }}>
        <strong>{lead.company}</strong>
        <small>
          {lead.contact} · {lead.phone}
        </small>
      </span>
      <StageBadge stage={lead.stage} />
    </div>
  );
}

/** A choice shown as a row of large radio cards. */
function Choice({ name, value, onChange, options }) {
  return (
    <div className="lm-choice" role="radiogroup">
      {options.map((o) => (
        <label key={o.value} className={`lm-radio tone-${o.tone || "info"}${value === o.value ? " on" : ""}`}>
          <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} />
          <span className="lm-radio-mark" />
          <span className="lm-radio-text">
            <strong>{o.label}</strong>
            {!!o.sub && <small>{o.sub}</small>}
          </span>
        </label>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------ lead form */

/** What is wrong with a pincode, or "" when it is fine (6 digits, not starting with 0). */
const pincodeProblem = (pin) => (!pin ? "Enter the pincode." : /^[1-9]\d{5}$/.test(pin) ? "" : "A pincode has 6 digits.");

/** A 6-digit pincode written in an address ("... Bengaluru, Karnataka 560001, India"), or "". */
// (Not the decimals of map coordinates such as "12.930741".)
const pinIn = (text) => (String(text || "").match(/(?<!\d|\d\.)([1-9]\d{5})(?!\d)/) || [])[1] || "";

/** Map coordinates ("12.930741, 77.578258"), which are never a lead's address: it prints on the quotation. */
const isCoords = (text) => /^\s*-?\d{1,3}\.\d+\s*,\s*-?\d{1,3}\.\d+\s*$/.test(String(text || ""));

/**
 * The pincode fills in from the address: from the place picked on Google, or a 6-digit pincode
 * written in the address. It always stays editable. A pincode typed by hand is never overwritten
 * when the address has none. `setPin(value)` sets the form's pincode.
 * -> { auto, fromAddress(text, postalCode), edited(), reset() } - `auto`: it came from the address.
 */
function usePincodeFromAddress(initialAddress, initialPin, setPin) {
  const [auto, setAuto] = useState(() => !!initialPin && pinIn(initialAddress) === initialPin);
  const fromAddress = (text, postalCode) => {
    const pin = /^[1-9]\d{5}$/.test(postalCode || "") ? postalCode : pinIn(text);
    if (pin) {
      setPin(pin);
      setAuto(true);
    } else if (auto) {
      // The address it came from was changed and has none now: clear it to be typed in.
      setPin("");
      setAuto(false);
    }
  };
  return { auto, fromAddress, edited: () => setAuto(false), reset: () => setAuto(false) };
}

function PincodeField({ value, auto, error, onChange, onEdited }) {
  return (
    <Field label="Pincode" required error={error} hint={auto ? "Taken from the address - change it if needed." : "Fills in from the address - or type it in."}>
      <input
        className={`lm-input${error ? " bad" : ""}`}
        value={value}
        onChange={(e) => {
          onEdited?.();
          onChange(e);
        }}
        inputMode="numeric"
        placeholder="6-digit pincode"
        maxLength={6}
      />
    </Field>
  );
}

/** Where I am now: the browser's location, turned into an address and its pincode by Google (as the app does with the phone's). */
function readMyPlace(geocoding) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("This browser cannot read your location. Type the lead's address."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        const fallback = `${coords.latitude.toFixed(6)}, ${coords.longitude.toFixed(6)}`;
        try {
          const res = geocoding ? await new geocoding.Geocoder().geocode({ location: { lat: coords.latitude, lng: coords.longitude } }) : null;
          const top = res?.results?.[0];
          const postal = top?.address_components?.find((c) => c.types.includes("postal_code"))?.long_name || "";
          const address = (top?.formatted_address || fallback).slice(0, 255);
          resolve({ address, pincode: /^[1-9]\d{5}$/.test(postal) ? postal : pinIn(address) });
        } catch {
          resolve({ address: fallback, pincode: "" });
        }
      },
      () => reject(new Error("Could not read your location. Allow location for this site and try again, or type the lead's address.")),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

/** The pincode Google gives for a typed address in India, or "" (none found, or Maps not loaded). */
async function pincodeForAddress(geocoding, address) {
  if (!geocoding || address.trim().length < 8) return "";
  try {
    const res = await new geocoding.Geocoder().geocode({ address, componentRestrictions: { country: "IN" } });
    const postal = res?.results?.[0]?.address_components?.find((c) => c.types.includes("postal_code"))?.long_name || "";
    return /^[1-9]\d{5}$/.test(postal) ? postal : "";
  } catch {
    return "";
  }
}

// The unfinished new lead, kept in this browser (as the app keeps its draft) until it is saved or
// "Start over" is picked: { values, contacts, sameAsMine, assignTo, leadDate, savedAt }.
const draftKeyFor = (userId) => `bestserve.leadDraft.${userId || "me"}`;
function isDraftEmpty(d, fixedSource) {
  const v = d?.values || {};
  const filled = Object.entries(v).some(([k, val]) => (Array.isArray(val) ? val.length > 0 : val && typeof val === "object" ? Object.values(val).some(Boolean) : k === "source" ? !!val && val !== (fixedSource || "") : String(val ?? "").trim() !== ""));
  return !filled && !(d?.contacts || []).length;
}
function readDraft(key, fixedSource) {
  try {
    const d = JSON.parse(localStorage.getItem(key) || "null");
    return d && typeof d === "object" && d.values && !isDraftEmpty(d, fixedSource) ? d : null;
  } catch {
    return null;
  }
}

const BLANK_LEAD = {
  company: "", contact: "", phone: "", altPhone: "", email: "", address: "", pincode: "", area: "", source: "", requirement: "",
  industry: "", closingDate: "", services: [], siteType: "", serviceAreas: {}, manpower: "",
  designation: "", designationOther: "", sourceOther: "", referenceBy: "", gstNumber: "",
  competitorName: "", competitorAmount: "", competitorEnd: "", competitorNotes: "",
};

/**
 * The optional Competitor block of the lead forms (add and edit): who serves the customer now,
 * their price, when the contract ends, and notes. `set(key)` is the form's own change handler.
 */
/**
 * Industry type and the services asked for (both optional). The services are the Quotation
 * Master's active services (saved by id), the same list as the Android form - so Create Quotation
 * can start with them ticked.
 */
/** The Segment choice that opens the residential lead form instead (not a master industry). */
const RESIDENTIAL = "__residential__";

// The Pricing Master (segment -> default services, site types), read fresh each time a form opens
// (so a change in the master shows at once); the halves of one form share the same read.
// Not readable (older server) = no auto-pick and no site type.
let pricingRead = null;
let pricingReadAt = 0;
const loadPricing = () => {
  if (!pricingRead || Date.now() - pricingReadAt > 5000) {
    pricingReadAt = Date.now();
    pricingRead = getPricingMaster().catch(() => ((pricingRead = null), null));
  }
  return pricingRead;
};
function usePricing() {
  const [pricing, setPricing] = useState(null);
  useEffect(() => {
    let alive = true;
    loadPricing().then((p) => alive && setPricing(p));
    return () => {
      alive = false;
    };
  }, []);
  return pricing;
}

/** A lead's site type as its Pricing Master name (the code itself until the master is read). */
export function SiteTypeName({ code }) {
  const pricing = usePricing();
  return pricing?.settings?.site_types?.find((t) => t.code === code)?.name || code;
}

/** Quotations are priced by the Pricing Master (its switch), not by hand. */
const pricingByMaster = (pricing) => pricing?.settings?.quotation_pricing === "MASTER";

/** The Site Type choice that asks for a number of manpower instead of the sq ft (form only, never saved as a site type). */
const MANPOWER = "__manpower__";
const manpowerPicked = (values) => values.siteType === MANPOWER || (!values.siteType && Number(values.manpower) > 0);

/** What is saved: the manpower, or the site type and its sq ft - never both. */
const siteToSave = (values) =>
  manpowerPicked(values) ? { siteType: "", serviceAreas: {}, manpower: values.manpower } : { siteType: values.siteType, serviceAreas: values.serviceAreas, manpower: "" };

/** Manpower was chosen: its number is needed (also when an older lead is edited). */
const manpowerProblem = (values) => (manpowerPicked(values) && !(Number(values.manpower) > 0) ? "Enter the number of manpower." : "");

/** A new lead's site: its type and its sq ft (when a service is priced by it) are needed - or the number of manpower. */
function siteProblems(values, pricing) {
  const found = {};
  if (!pricingByMaster(pricing)) return found; // priced by hand: not asked
  if (manpowerPicked(values)) {
    if (manpowerProblem(values)) found.manpower = manpowerProblem(values);
    return found;
  }
  if (pricing.settings?.site_types?.length && !values.siteType) found.siteType = "Choose the site type.";
  const asked = (pricing.services || []).some((s) => s.rate && s.is_active && values.services.includes(s.id));
  if (asked && !siteArea(values.serviceAreas)) found.serviceAreas = "Enter the area (sq ft).";
  return found;
}

/** The Hot / Warm / Cold days of the master; the usual ones until it is read. */
const temperatureDays = (pricing) => pricing?.temperature || { hot_days: 4, cold_days: 10 };

/**
 * What a closing date (YYYY-MM-DD) makes a lead today - the server's rule (temperatureForClosing):
 * within hot_days Hot, within cold_days Warm, later Cold. "" without a date.
 */
function closingTemperature(closingDate, days, today = todayYmd()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(closingDate || "")) return "";
  const left = Math.round((Date.parse(`${closingDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  if (left <= days.hot_days) return "HOT";
  return left <= days.cold_days ? "WARM" : "COLD";
}

/**
 * The expected closing date: it makes the lead Hot, Warm or Cold (Pricing Master > Hot / Warm / Cold).
 * With `temperature` the result shows beside the date as it is picked.
 */
export function ClosingDateField({ value, onChange, error, temperature = "", wide = false }) {
  const hint = temperature === "COLD" ? "Cold lead - services and site details are asked when it warms up." : "";
  return (
    <Field label="Expected Closing Date" required error={error} hint={hint} wide={wide}>
      <span className="lm-closing">
        <input className={`lm-input${error ? " bad" : ""}`} type="date" value={value} min={todayYmd()} onChange={onChange} />
        {!!temperature && <TemperatureChip value={temperature} />}
      </span>
    </Field>
  );
}

function IndustryServiceFields({ values, setValues, errors = {}, required = false, residential = false, hideServices = false, servicesOnly = false, siteRequired = false, onTouched, wide = false }) {
  const [services, setServices] = useState(null); // null while loading
  const [loadError, setLoadError] = useState("");
  const pricing = usePricing();
  useEffect(() => {
    let alive = true;
    getActiveQuoteMaster()
      .then((m) => alive && setServices(m.services || []))
      .catch((err) => alive && setLoadError(err.message || "Could not load the services."));
    return () => {
      alive = false;
    };
  }, []);
  // Site type, manpower and sq ft only while quotations are priced by the Pricing Master (its
  // switch); on Manual the form is as before.
  const pricingOn = pricingByMaster(pricing);
  // The ticked services that have a Price Table row: with any of them the site's sq ft is asked.
  const pricedIds = new Set(pricingOn ? (pricing?.services || []).filter((s) => s.rate).map((s) => s.id) : []);
  const priced = (services || []).filter((s) => values.services.includes(s.id) && pricedIds.has(s.id));
  // Manpower is one of the site types: one monthly price for every service, so no sq ft with it.
  const manpowerOn = manpowerPicked(values);
  // Changing the choice clears what the other one asked for, so it is never saved by mistake.
  // A site type ticks its own services too (Pricing Master > Site Types), added to what is ticked.
  const siteServices = (p, code) => {
    const active = new Set((p?.services || []).filter((s) => s.is_active).map((s) => s.id));
    return (p?.settings?.site_types?.find((t) => t.code === code)?.services || []).filter((id) => active.has(id));
  };
  const pickSite = (code) => {
    const adds = code && code !== MANPOWER ? siteServices(pricing, code) : [];
    setValues((v) => {
      if (code === MANPOWER) return { ...v, siteType: MANPOWER, serviceAreas: {} };
      const services = adds.length ? [...v.services, ...adds.filter((id) => !v.services.includes(id))] : v.services;
      return { ...v, siteType: code, manpower: "", services };
    });
    ["siteType", "serviceAreas", "manpower"].forEach((key) => onTouched?.(key));
    if (adds.length) onTouched?.("services");
  };
  const toggle = (id) => {
    setValues((v) => ({ ...v, services: v.services.includes(id) ? v.services.filter((s) => s !== id) : [...v.services, id] }));
    onTouched?.("services");
  };
  // "Residence" comes from the Industry Types master: its name, its place in the order, and only
  // while it is switched on there.
  const options = industryOptions(values.industry);
  const residence = residenceOption();
  if (residential && (residence.active || values.industry === RESIDENTIAL)) {
    const at = residence.before ? options.findIndex((o) => o.value === residence.before) : -1;
    const item = { value: RESIDENTIAL, label: residence.label };
    if (at < 0) options.push(item);
    else options.splice(at, 0, item);
  }
  return (
    <>
      {!servicesOnly && <Field label="Segment" required={required} error={errors.industry} wide={wide}>
        <select
          className={`lm-select${errors.industry ? " bad" : ""}`}
          value={values.industry}
          onChange={(e) => {
            const code = e.target.value;
            // The segment's default services (Pricing Master) are ticked for them; they can still change them.
            const pick = (p) => {
              const segment = p?.segments?.find((s) => s.code === code);
              const active = new Set((p?.services || []).filter((s) => s.is_active).map((s) => s.id));
              const defaults = (segment?.services || []).map((s) => s.service_id).filter((id) => active.has(id));
              // The site type already picked keeps its services ticked too.
              setValues((v) => {
                const site = v.siteType && v.siteType !== MANPOWER ? siteServices(p, v.siteType) : [];
                return { ...v, industry: code, ...(defaults.length ? { services: [...defaults, ...site.filter((id) => !defaults.includes(id))] } : {}) };
              });
              if (defaults.length) onTouched?.("services");
            };
            setValues((v) => ({ ...v, industry: code }));
            onTouched?.("industry");
            // Not read yet (slow network): read it now, then tick.
            if (pricing) pick(pricing);
            else loadPricing().then(pick);
          }}
        >
          <option value="">Select segment</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>}
      {!hideServices && (
        <>
          {/* Site & Pricing: everything the quotation's price is worked out from, in the Pricing Master's order. */}
          {pricingOn && <h3 className="lm-form-title" style={{ gridColumn: "1 / -1", margin: "10px 0 -4px" }}><FiSliders /> Site &amp; Pricing</h3>}
          {/* The site type first: it ticks its own services below (Pricing Master > Site Types). Or Manpower and its number. */}
          {values.industry !== RESIDENTIAL && pricingOn && (
            <Field label="Site Type" required={siteRequired && pricing.settings.site_types?.length > 0} error={errors.siteType} wide>
              <span style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {[...(pricing.settings.site_types || []), { code: MANPOWER, name: "Manpower" }].map((x) => ({ ...x, on: x.code === MANPOWER ? manpowerOn : values.siteType === x.code })).map((x) => (
                  <label key={x.code} className={`lm-radio tone-info${x.on ? " on" : ""}`} style={{ cursor: "pointer" }}>
                    <input
                      type="radio"
                      name="lead-site-type"
                      checked={x.on}
                      onChange={() => pickSite(x.code)}
                      onClick={() => x.on && pickSite("")}
                    />
                    {x.name}
                  </label>
                ))}
              </span>
            </Field>
          )}
          <Field label="Services Requested" required={required} error={errors.services} wide>
            {loadError ? (
              <Note tone="warn">{loadError}</Note>
            ) : !services ? (
              <span className="lm-hint"><BrandLoader variant="inline" label="Loading services" /></span>
            ) : (
              <div className="lm-svc-grid">
                {services.map((s) => (
                  <label key={s.id} className={`lm-svc${values.services.includes(s.id) ? " on" : ""}`}>
                    <input type="checkbox" checked={values.services.includes(s.id)} onChange={() => toggle(s.id)} />
                    {s.name}
                  </label>
                ))}
              </div>
            )}
          </Field>
          {/* One sq ft for the whole site: the price of every ticked Price Table service comes from it. */}
          {!manpowerOn && priced.length > 0 && (
            <Field label="Area (sq ft)" required={siteRequired} error={siteArea(values.serviceAreas) ? "" : errors.serviceAreas}>
              <span className={`lm-qs-unit${errors.serviceAreas && !siteArea(values.serviceAreas) ? " bad" : ""}`} style={{ maxWidth: 260 }}>
                <input
                  inputMode="numeric"
                  value={siteArea(values.serviceAreas)}
                  onChange={(e) => {
                    const v = String(Number(e.target.value.replace(/\D/g, "").slice(0, 9)) || "");
                    setValues((all) => ({ ...all, serviceAreas: v ? Object.fromEntries(all.services.map((id) => [id, v])) : {} }));
                  }}
                  placeholder="e.g. 5000"
                  aria-label="Area in sq ft"
                />
                <em>sq ft</em>
              </span>
            </Field>
          )}
          {values.industry !== RESIDENTIAL && pricingOn && manpowerOn && (
            <Field label="Number of manpower" required error={errors.manpower}>
              <span className={`lm-qs-unit${errors.manpower ? " bad" : ""}`} style={{ maxWidth: 220 }}>
                <input
                  inputMode="numeric"
                  value={values.manpower ?? ""}
                  onChange={(e) => {
                    const manpower = e.target.value.replace(/\D/g, "").slice(0, 3);
                    setValues((v) => ({ ...v, siteType: MANPOWER, manpower }));
                    onTouched?.("manpower");
                  }}
                  placeholder="e.g. 2"
                  aria-label="Number of manpower"
                />
                <em>manpower</em>
              </span>
            </Field>
          )}
        </>
      )}
    </>
  );
}

/** The contact's Designation: the Contact Designations master's titles, then "Other" with a box to type it. */
function DesignationField({ value, other, designations, onChange, onOther, error }) {
  const options = value && value !== "Other" && !designations.includes(value) ? [...designations, value] : designations;
  return (
    <Field label="Designation" error={error}>
      <span style={{ display: "grid", gridTemplateColumns: value === "Other" ? "minmax(0,1fr) minmax(0,1.3fr)" : "1fr", gap: 8 }}>
        <select className="lm-select" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Select designation (optional)</option>
          {options.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
          <option value="Other">Other</option>
        </select>
        {value === "Other" && (
          <input className={`lm-input${error ? " bad" : ""}`} value={other} onChange={(e) => onOther(e.target.value)} placeholder="Type the designation" maxLength={60} />
        )}
      </span>
    </Field>
  );
}

/**
 * Further contact people (up to MAX_EXTRA_CONTACTS), the same fields as the first one; email
 * optional. Kept in the remarks (see leadFormHelpers) - the server stores one contact per lead.
 */
function ExtraContacts({ contacts, setContacts, errors, setErrors, designations }) {
  const setField = (i, key, value) => {
    const v = key === "phone" || key === "alternatePhone" ? digits(value) : value;
    setContacts((list) => list.map((c, j) => (j === i ? { ...c, [key]: v } : c)));
    setErrors((list) => list.map((e, j) => (j === i && e?.[key] ? { ...e, [key]: "" } : e)));
  };
  const remove = (i) => {
    setContacts((list) => list.filter((_, j) => j !== i));
    setErrors((list) => list.filter((_, j) => j !== i));
  };
  return (
    <>
      {contacts.map((c, i) => {
        const er = errors[i] || {};
        const cls = (k) => `lm-input${er[k] ? " bad" : ""}`;
        return (
          <div key={i} className="lm-xcontact wide">
            <div className="lm-xcontact-head">
              <span>Contact {i + 2}</span>
              <button type="button" onClick={() => remove(i)}>
                <FiTrash2 /> Remove
              </button>
            </div>
            <div className="lm-form">
              <Field label="Contact Person" required error={er.name}>
                <input className={cls("name")} value={c.name} onChange={(e) => setField(i, "name", e.target.value)} placeholder="Name" maxLength={120} />
              </Field>
              <DesignationField
                value={c.designation}
                other={c.designationOther}
                designations={designations}
                onChange={(v) => setField(i, "designation", v)}
                onOther={(v) => setField(i, "designationOther", v)}
                error={er.designationOther}
              />
              <Field label="Phone Number" required error={er.phone}>
                <input className={cls("phone")} value={c.phone} onChange={(e) => setField(i, "phone", e.target.value)} inputMode="numeric" placeholder="10-digit mobile number" />
              </Field>
              <Field label="Alternate Phone" error={er.alternatePhone}>
                <input className={cls("alternatePhone")} value={c.alternatePhone} onChange={(e) => setField(i, "alternatePhone", e.target.value)} inputMode="numeric" placeholder="Optional" />
              </Field>
              <Field label="Email" error={er.email}>
                <input className={cls("email")} value={c.email} onChange={(e) => setField(i, "email", e.target.value)} type="email" placeholder="Optional" maxLength={150} />
              </Field>
            </div>
          </div>
        );
      })}
      {contacts.length < MAX_EXTRA_CONTACTS && (
        <div style={{ gridColumn: "1 / -1", display: "flex", justifyContent: "flex-end" }}>
          <button type="button" className="lm-xcontact-add" onClick={() => setContacts((list) => [...list, emptyContact()])}>
            <FiPlus /> Add contact
          </button>
        </div>
      )}
    </>
  );
}

/** The designation master's titles, loaded once (the built-in ones until then). */
function useDesignations() {
  const [list, setList] = useState(BUILT_IN_DESIGNATIONS);
  useEffect(() => {
    let alive = true;
    activeContactDesignations().then((names) => alive && setList(names));
    return () => {
      alive = false;
    };
  }, []);
  return list;
}

// Folds away: closed on a new lead, open when editing one that already has competitor details.
function CompetitorFields({ values, set, errors = {} }) {
  const filled = !!(values.competitorName || values.competitorAmount || values.competitorEnd || values.competitorNotes);
  const [openState, setOpen] = useState(filled);
  // A missing contract end date keeps the block open, so the error shows.
  const open = openState || !!errors.competitorEnd;
  const summary = [values.competitorName, values.competitorAmount && `₹${Number(values.competitorAmount).toLocaleString("en-IN")}`].filter(Boolean).join("  ·  ");
  return (
    <>
      <button type="button" className={`lm-collapse wide${open ? " open" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="lm-collapse-text">
          <strong>Competitor</strong>
          <span>{open ? "Optional - who looks after the customer today. It helps price and time the offer." : summary || "Optional - click to add the current service provider"}</span>
        </span>
        <FiChevronDown className="lm-collapse-icon" />
      </button>
      {open && (
        <>
      <Field label="Current Service Provider">
        <input className="lm-input" value={values.competitorName} onChange={set("competitorName")} placeholder="e.g. ABC Pest Control" maxLength={150} />
      </Field>
      <Field label="Their Price / Contract Amount (₹)">
        <input className="lm-input" value={values.competitorAmount} onChange={set("competitorAmount")} inputMode="numeric" placeholder="What the customer pays them" />
      </Field>
      <Field label="Contract Ends On" required={!!values.competitorName.trim()} error={errors.competitorEnd}>
        <input className={`lm-input${errors.competitorEnd ? " bad" : ""}`} type="date" value={values.competitorEnd} onChange={set("competitorEnd")} />
      </Field>
      <Field label="Notes on the Competitor" wide>
        <textarea className="lm-textarea" value={values.competitorNotes} onChange={set("competitorNotes")} placeholder="What the customer likes or dislikes about them" maxLength={500} />
      </Field>
        </>
      )}
    </>
  );
}

/**
 * The commercial lead form. Used as the provider's "Submit New Lead" page and
 * inside the Add Lead dialog. `onSaved(lead)` runs after a successful save.
 */
export function LeadForm({ onSaved, onCancel, submitLabel = "Submit Lead", fixedSource, onCustomerChange }) {
  const viewer = useViewer();
  const toast = useToast();
  const navigate = useNavigate();
  const provider = viewer.persona === "lead_provider";
  // The sales manager decides who a new lead goes to - themselves unless they pick someone.
  const canAssign = viewer.persona === "sales_manager" && !!viewer.me.id;
  const [people, setPeople] = useState([]);
  const [assignTo, setAssignTo] = useState(() => String(viewer.me.id || ""));
  useEffect(() => {
    if (!canAssign) return undefined;
    let alive = true;
    fetchAssignees()
      .then((list) => alive && setPeople(list))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [canAssign]);
  const [values, setValues] = useState({ ...BLANK_LEAD, source: fixedSource || "" });
  // The lead date: today, unless the MD / PA / sales manager / admin picks the day the lead really
  // came in (leads from before the app was in use). Not on the lead provider's form.
  const askLeadDate = !provider && canSetLeadDate();
  const today = todayYmd();
  const [leadDate, setLeadDate] = useState(today);
  const pricing = usePricing(); // which services need their sq ft
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const designations = useDesignations();
  // Further contact people (kept in the remarks): staff only, as in the app.
  const [contacts, setContacts] = useState([]);
  const [contactErrors, setContactErrors] = useState([]);
  // Segment "Residential": the residential lead details carry on below, with their own save.
  const residentialAllowed = useResidentialAccess();
  const isResidential = !provider && residentialAllowed && values.industry === RESIDENTIAL;

  const clear = (key) => setErrors((er) => (er[key] ? { ...er, [key]: "" } : er));
  const set = (key) => (e) => {
    const value =
      key === "phone" || key === "altPhone"
        ? digits(e.target.value)
        : key === "pincode"
          ? e.target.value.replace(/\D/g, "").slice(0, 6)
          : key === "gstNumber"
            ? cleanGst(e.target.value)
          : key === "competitorAmount"
            ? e.target.value.replace(/\D/g, "").slice(0, 9)
            : e.target.value;
    setValues((v) => ({ ...v, [key]: value }));
    clear(key);
    if (key === "competitorName") clear("competitorEnd");
  };
  const pin = usePincodeFromAddress("", "", (p) => set("pincode")({ target: { value: p } }));

  // ---- Your Location (staff, as in the app): where I am now, read-only, with its pincode. Ticked
  // "same as my location", it is the lead's address too; unticked, the lead's address is typed below
  // and its pincode is optional (the one written in it, else Google's, else none).
  const geocoding = useMapsLibrary("geocoding");
  const geoRef = useRef(null);
  geoRef.current = geocoding;
  const [myAddress, setMyAddress] = useState("");
  const [myPin, setMyPin] = useState("");
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState("");
  // Starts unticked: the lead's own address is typed, unless they tick "same as my location" (as in the app).
  const [sameAsMine, setSameAsMine] = useState(false);
  const pinEdited = useRef(false); // a pincode typed by hand is not replaced by the address's
  const [lookedUp, setLookedUp] = useState({ address: "", pin: "" });
  const noMyAddress = isCoords(myAddress); // Google gave no address for it: only where I am, not a lead's address
  const canUseMine = locating || (!!myAddress && !noMyAddress);
  const useMine = !provider && sameAsMine && canUseMine;
  async function readMine() {
    setLocating(true);
    setLocError("");
    try {
      const place = await readMyPlace(geoRef.current);
      setMyAddress(place.address);
      setMyPin(place.pincode);
      clear("address");
    } catch (err) {
      setLocError(err.message);
    } finally {
      setLocating(false);
    }
  }
  // Read it once the form opens - when Google Maps is ready (for the address), or after 5 s without it.
  const locStarted = useRef(false);
  useEffect(() => {
    if (provider || locStarted.current) return undefined;
    const start = () => {
      if (locStarted.current) return;
      locStarted.current = true;
      readMine();
    };
    if (geocoding) {
      start();
      return undefined;
    }
    const t = setTimeout(start, 5000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geocoding, provider]);
  function toggleSameAsMine() {
    pinEdited.current = false; // another address: its own pincode fills in
    setSameAsMine((on) => !on);
    setValues((v) => ({ ...v, address: "" }));
    clear("address");
    clear("pincode");
  }
  // The lead's own address (unticked): Google's pincode for it when none is written in it.
  const typedAddress = values.address.trim();
  useEffect(() => {
    if (provider || useMine || !typedAddress || pinIn(typedAddress) || lookedUp.address === typedAddress) return undefined;
    let alive = true;
    const t = setTimeout(async () => {
      const found = await pincodeForAddress(geoRef.current, typedAddress);
      if (alive) setLookedUp({ address: typedAddress, pin: found });
    }, 900);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [provider, useMine, typedAddress, lookedUp.address]);
  const findingPin = !useMine && !!typedAddress && !pinIn(typedAddress) && lookedUp.address !== typedAddress;
  // The pincode of the lead's address (my location's when ticked) fills in the box, unless one was typed by hand.
  const leadPin = useMine ? myPin : pinIn(typedAddress) || (lookedUp.address === typedAddress ? lookedUp.pin : "");
  useEffect(() => {
    if (provider || findingPin || pinEdited.current) return;
    setValues((v) => (v.pincode === leadPin ? v : { ...v, pincode: leadPin }));
    if (leadPin) setErrors((er) => (er.pincode ? { ...er, pincode: "" } : er));
  }, [provider, findingPin, leadPin, useMine]);


  // ---- a customer we already have, with no lead in the app ("Existing > Customer", sales manager /
  // MD / PA; one that has a lead opens it instead): the form takes its name and site address, asks
  // no Hot / Warm / Cold, source or competitor, and the lead is saved already converted to that same
  // company (no duplicate, not counted as a new sale). { id, name } or null.
  const [customer, setCustomer] = useState(null);
  // Hot / Warm / Cold from the closing date as it is picked. A Cold lead (closing later than the
  // master's Cold days) is not asked its services or site yet - they are added when it warms up.
  const closingTemp = provider || customer ? "" : closingTemperature(values.closingDate, temperatureDays(pricing), today);
  const coldLead = closingTemp === "COLD";
  // Tells the Add Lead window, so its subtitle fits an existing customer.
  useEffect(() => {
    onCustomerChange?.(!!customer);
  }, [customer, onCustomerChange]);
  function pickCustomer(c) {
    setCustomer({ id: c.companyId, name: c.name });
    clear("source");
    setValues((v) => ({ ...v, company: c.name.slice(0, 150), address: c.address || "" }));
    clear("company");
    clear("address");
    if (c.address) {
      // the lead is at the customer's site, not where I am
      setSameAsMine(false);
      pinEdited.current = false;
      setLookedUp({ address: c.address.trim(), pin: c.pincode || "" });
    }
  }

  // ---- the draft (staff, as in the app): offered when the form opens, saved as it is filled in
  const draftKey = draftKeyFor(viewer.me.id);
  const [draftOffer, setDraftOffer] = useState(() => (provider ? null : readDraft(draftKey, fixedSource)));
  useEffect(() => {
    if (provider || draftOffer) return undefined; // the offer is answered first, so it is not overwritten
    const t = setTimeout(() => {
      const d = { values, contacts, sameAsMine, assignTo, leadDate, customer };
      try {
        if (isDraftEmpty(d, fixedSource)) localStorage.removeItem(draftKey);
        else localStorage.setItem(draftKey, JSON.stringify({ ...d, savedAt: Date.now() }));
      } catch {
        // storage full or blocked: the form works without a draft
      }
    }, 600);
    return () => clearTimeout(t);
  }, [provider, draftOffer, draftKey, fixedSource, values, contacts, sameAsMine, assignTo, leadDate, customer]);
  function continueDraft() {
    const d = draftOffer;
    setValues({ ...BLANK_LEAD, source: fixedSource || "", ...d.values });
    setContacts(Array.isArray(d.contacts) ? d.contacts : []);
    setContactErrors([]);
    setSameAsMine(d.sameAsMine !== false);
    setCustomer(d.customer?.id ? { id: String(d.customer.id), name: String(d.customer.name || "") } : null);
    if (canAssign && d.assignTo) setAssignTo(String(d.assignTo));
    if (askLeadDate && d.leadDate && d.leadDate <= today) setLeadDate(d.leadDate);
    pinEdited.current = !!d.values?.pincode;
    setErrors({});
    setDraftOffer(null);
  }
  function startOver() {
    try {
      localStorage.removeItem(draftKey);
    } catch {
      // nothing to clear
    }
    setDraftOffer(null);
  }
  const clearDraft = () => {
    try {
      localStorage.removeItem(draftKey);
    } catch {
      // nothing to clear
    }
  };

  const duplicates = useMemo(() => findDuplicates(values), [values]);
  // A lead provider picks from the lead source master (their own list). Staff pick Cold call /
  // Referral / Telecall / Other, as in the app.
  const groups = sourceGroupsFor(viewer.persona);

  function validate() {
    const found = {};
    if (!provider && !values.industry) found.industry = "Select the segment.";
    if (values.company.trim().length < 2) found.company = "Enter the company or customer name.";
    if (values.contact.trim().length < 2) found.contact = "Enter the contact person's name.";
    if (values.designation === "Other" && !values.designationOther.trim()) found.designation = "Type the designation.";
    if (phoneProblem(values.phone)) found.phone = phoneProblem(values.phone);
    if (values.altPhone && phoneProblem(values.altPhone)) found.altPhone = phoneProblem(values.altPhone);
    const email = values.email.trim();
    if (!email) found.email = "Enter the email address.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) found.email = "That email looks incomplete.";
    if (!provider && gstProblem(values.gstNumber)) found.gstNumber = gstProblem(values.gstNumber);
    if (provider) {
      if (!values.address.trim()) found.address = "Enter the address.";
      if (pincodeProblem(values.pincode)) found.pincode = pincodeProblem(values.pincode);
    } else if (useMine) {
      // the lead is at my location: it must be read, and its pincode is needed
      if (!myAddress) found.address = "Reading your location - one moment.";
      if (pincodeProblem(values.pincode)) found.pincode = pincodeProblem(values.pincode);
    } else {
      // the lead's own address, typed: its pincode is needed too
      if (!values.address.trim()) found.address = "Type the lead's address.";
      else if (isCoords(values.address)) found.address = "Type the full address, not map numbers.";
      if (pincodeProblem(values.pincode)) found.pincode = findingPin ? "Finding the pincode - one moment, or type it." : pincodeProblem(values.pincode);
    }
    if (!values.source && !customer) found.source = "Choose the source of this lead.";
    else if (!provider && values.source === "other" && !values.sourceOther.trim()) found.sourceOther = "Type where this lead came from.";
    if (!provider && !customer && (!values.closingDate || values.closingDate < today)) found.closingDate = values.closingDate ? "The closing date must be today or later." : "Pick the expected closing date.";
    if (!provider && !coldLead && values.services.length === 0) found.services = "Select at least one service.";
    if (!provider && !coldLead) Object.assign(found, siteProblems(values, pricing));
    if (!provider && !customer && values.competitorName.trim() && !values.competitorEnd) found.competitorEnd = "Pick the date their contract ends.";
    if (askLeadDate && (!leadDate || leadDate > today)) found.leadDate = "Choose the lead date - it cannot be in the future.";
    // A number may appear once on the lead: each contact is checked against the main one and those above it.
    const perContact = contacts.map((c, i) => extraContactProblems(c, [values.phone, values.altPhone, ...contacts.slice(0, i).flatMap((o) => [o.phone, o.alternatePhone])]));
    setErrors(found);
    setContactErrors(perContact);
    const ok = Object.keys(found).length === 0 && perContact.every((e) => Object.keys(e).length === 0);
    // Bring the first problem into view (the form is long).
    if (!ok) setTimeout(() => document.querySelector(".lm-modal .bad, .lm-modal .lm-err, form .bad, form .lm-err")?.scrollIntoView({ behavior: "smooth", block: "center" }), 30);
    return ok;
  }

  // An admin looking at the provider portal is not a provider: a lead saved here would be an
  // ordinary staff lead under the admin, and would never reach any provider's list.
  const providerPreview = provider && !viewer.me.providerId;

  async function save(e) {
    e.preventDefault();
    if (providerPreview) return;
    if (busy || !validate()) return;
    setBusy(true);
    try {
      const input = provider
        ? values
        : {
            ...values,
            ...(coldLead ? { siteType: "", serviceAreas: {}, manpower: "" } : siteToSave(values)),
            address: useMine ? myAddress : values.address,
            execLocation: myAddress.trim(), // where the executive was (saved beside the lead's address)
            customerCompanyId: customer?.id || undefined,
            existingCustomer: !!customer,
            designation: designationText(values.designation, values.designationOther),
            // An existing customer is not asked the source; the server needs one, so it is saved as "other".
            source: customer ? "other" : sourceToSave(values.source, leadSourceNames()),
            referenceBy: !customer && values.source === "referral" ? values.referenceBy.trim() : "",
            services: coldLead ? [] : values.services, // a Cold lead: added when it warms up
            // The remarks, with a typed "Other" source and any extra contacts (the server has no fields for them).
            requirement: composeRemarks(values.requirement, !customer && values.source === "other" ? values.sourceOther : "", contacts),
            // an existing customer has no competitor
            ...(customer ? { competitorName: "", competitorAmount: "", competitorEnd: "", competitorNotes: "" } : {}),
          };
      const lead = await submitLead(
        { ...input, assignTo: canAssign ? assignTo : undefined, leadDate: askLeadDate && leadDate !== today ? leadDate : undefined },
        viewer.me
      );
      const wasCustomer = !!customer;
      toast(wasCustomer ? `${lead.company || values.company} added as an existing customer` : `Lead for ${lead.company || values.company} submitted`);
      clearDraft();
      // ready for the next lead: my location stays
      setValues({ ...BLANK_LEAD, source: fixedSource || "" });
      setContacts([]);
      setContactErrors([]);
      pin.reset();
      pinEdited.current = false;
      setSameAsMine(false);
      setLookedUp({ address: "", pin: "" });
      setCustomer(null);
      setLeadDate(today);
      onSaved?.(lead);
      // its page, to make the quotation or agreement
      if (wasCustomer) navigate(`${LEADS_HOME}/${lead.id}`);
      // Closing soon and theirs to sell: straight to the quotation (it can be closed).
      else if (["sales", "sales_manager"].includes(viewer.persona) && needsQuotation(lead) && (!canAssign || String(assignTo) === String(viewer.me.id))) {
        navigate(`${LEADS_HOME}/${lead.id}`, { state: { mustQuote: true } });
      }
    } catch (err) {
      // the customer got a lead in the meantime: open that one instead of making a second
      if (err.status === 409 && err.data?.lead_id) {
        toast("This customer already has a lead - opening it.");
        clearDraft();
        setCustomer(null);
        onCancel?.();
        navigate(`${LEADS_HOME}/${err.data.lead_id}`);
        return;
      }
      toast(err.message || "Could not submit the lead.", true);
    } finally {
      setBusy(false);
    }
  }

  const cls = (key) => `lm-input${errors[key] ? " bad" : ""}`;

  const segmentField = !provider && (
    <IndustryServiceFields values={values} setValues={setValues} errors={errors} required residential={residentialAllowed} hideServices onTouched={clear} wide />
  );

  // Segment "Residential": the segment stays on top; the residential form carries on below.
  if (isResidential) {
    return (
      <div className="lm-form-strong" style={{ display: "grid", gap: 16 }}>
        <div className="lm-form-top">
          <h3 className="lm-form-title"><FiBriefcase /> Customer Info</h3>
          <ExistingLeadPicker />
        </div>
        <div className="lm-form">{segmentField}</div>
        <ResidentialLeadForm
          onSaved={(created) => {
            clearDraft();
            onSaved?.(created);
            navigate(`${RESIDENTIAL_HOME}/${created.id}`);
          }}
          onCancel={onCancel}
        />
      </div>
    );
  }

  return (
    <form onSubmit={save} noValidate className={provider ? undefined : "lm-form-strong"} style={{ display: "grid", gap: 16 }}>
      {draftOffer && (
        <Note tone="info">
          <span className="lm-draft">
            <span>
              <b>Continue your unfinished lead?</b> {draftOffer.values.company?.trim() || "A lead"} - saved{" "}
              {new Date(draftOffer.savedAt || Date.now()).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })}.
            </span>
            <span className="lm-draft-actions">
              <Button size="sm" variant="ghost" onClick={startOver}>
                Start over
              </Button>
              <Button size="sm" onClick={continueDraft}>
                Continue
              </Button>
            </span>
          </span>
        </Note>
      )}
      {providerPreview && (
        <Note tone="info">
          <b>Preview only.</b> Leads are submitted from a lead provider&apos;s own login, so they appear in that provider&apos;s list.
        </Note>
      )}
      {duplicates.length > 0 && (
        <Note tone="warn">
          <b>Possible duplicate.</b> {duplicates[0].company} ({duplicates[0].phone}) is already a lead.{" "}
          <button type="button" className="lm-link" onClick={() => navigate(`${LEADS_HOME}/${duplicates[0].id}`)} style={{ fontWeight: 700 }}>
            Open that lead
          </button>{" "}
          to add the follow-up there, or submit if this is a different enquiry.
        </Note>
      )}
      {!provider && (
        <div className="lm-form-top">
          <h3 className="lm-form-title"><FiBriefcase /> Customer Info</h3>
          <ExistingLeadPicker onPickCustomer={pickCustomer} />
        </div>
      )}
      {!provider && customer && (
        <Note tone="info">
          <span className="lm-draft">
            <span>
              <b>Existing customer: {customer.name}.</b> It is saved as a converted customer of this company - no new company is added and it is not counted as a new sale. Quotations and agreements can be made on it.
            </span>
            <span className="lm-draft-actions">
              <Button size="sm" variant="ghost" onClick={() => setCustomer(null)}>
                Not this customer
              </Button>
            </span>
          </span>
        </Note>
      )}

      <div className="lm-form">
        {/* The segment comes first, on its own row; the rest of the business follows below it. */}
        {segmentField}
        <Field label="Company / Customer Name" required error={errors.company} wide={!provider}>
          <input className={cls("company")} value={values.company} onChange={set("company")} placeholder="e.g. ABC Pharma Pvt Ltd" maxLength={150} />
        </Field>
        {provider ? (
          <>
            <Field label="Address" required error={errors.address}>
              {/* Google suggestions while typing; a picked place fills in its full address. Typed text is kept as it is too. */}
              <PlacesSearchInput
                value={values.address}
                onInput={(text) => {
                  set("address")({ target: { value: text } });
                  pin.fromAddress(text);
                }}
                onSelect={(place) => {
                  set("address")({ target: { value: place.address.slice(0, 255) } });
                  pin.fromAddress(place.address, place.postalCode);
                }}
                inputProps={{ className: cls("address"), placeholder: "Start typing - pick the address from Google", maxLength: 255 }}
              />
            </Field>
            <PincodeField value={values.pincode} auto={pin.auto} error={errors.pincode} onChange={set("pincode")} onEdited={pin.edited} />
          </>
        ) : (
          <>
            {/* The lead's own address and its pincode; "same as my location" fills both in. Typing in it unticks. */}
            <Field label="Lead Address" required error={errors.address}>
              <PlacesSearchInput
                value={useMine ? myAddress : values.address}
                onInput={(text) => {
                  if (useMine) pinEdited.current = false;
                  setSameAsMine(false);
                  set("address")({ target: { value: text } });
                }}
                onSelect={(place) => {
                  const address = place.address.slice(0, 255);
                  setSameAsMine(false);
                  set("address")({ target: { value: address } });
                  setLookedUp({ address: address.trim(), pin: /^[1-9]\d{5}$/.test(place.postalCode || "") ? place.postalCode : "" });
                }}
                inputProps={{ className: cls("address"), placeholder: "Start typing - pick the address from Google", maxLength: 255 }}
              />
            </Field>
            <Field label="Pincode" required error={errors.pincode} hint={findingPin ? "Finding the pincode for this address..." : "6 digits"}>
              <input
                className={cls("pincode")}
                value={values.pincode}
                onChange={(e) => {
                  pinEdited.current = true;
                  set("pincode")(e);
                }}
                inputMode="numeric"
                placeholder="6-digit pincode"
                maxLength={6}
              />
            </Field>
            <label className={`lm-same${canUseMine ? "" : " off"}`}>
              <input type="checkbox" checked={useMine} disabled={!canUseMine} onChange={toggleSameAsMine} />
              <span>Lead address is the same as my location</span>
            </label>
            {/* Your Location: read-only, from this browser's location - as the app reads the phone's. */}
            <Field label="Your Location" wide hint={noMyAddress && !locating ? "Google could not give the address for this place. Type the lead's address above." : ""}>
              <span className="lm-myloc">
                {locating && !myAddress ? (
                  <>
                    <span className="lm-spinner" /> Reading your location...
                  </>
                ) : myAddress ? (
                  <span className="lm-myloc-text">{myAddress}</span>
                ) : (
                  <>
                    <span className="lm-myloc-text muted">{locError || "Location not read yet."}</span>
                    <button type="button" className="lm-myloc-retry" onClick={readMine} title="Read my location again" aria-label="Read my location again">
                      <FiCrosshair />
                    </button>
                  </>
                )}
              </span>
            </Field>
          </>
        )}
      </div>

      {!provider && <h3 className="lm-form-title"><FiUser /> Contact</h3>}
      <div className="lm-form">
        <Field label="Contact Person" required error={errors.contact}>
          <input className={cls("contact")} value={values.contact} onChange={set("contact")} placeholder="Who should we speak to?" maxLength={120} />
        </Field>
        {!provider && (
          <DesignationField
            value={values.designation}
            other={values.designationOther}
            designations={designations}
            onChange={(v) => set("designation")({ target: { value: v } })}
            onOther={(v) => set("designationOther")({ target: { value: v } }) || clear("designation")}
            error={errors.designation}
          />
        )}
        <Field label="Phone Number" required error={errors.phone}>
          <input className={cls("phone")} value={values.phone} onChange={set("phone")} inputMode="numeric" placeholder="10-digit mobile number" />
        </Field>
        <Field label="Alternate Phone" error={errors.altPhone}>
          <input className={cls("altPhone")} value={values.altPhone} onChange={set("altPhone")} inputMode="numeric" placeholder="Optional" />
        </Field>
        <Field label="Email" required error={errors.email}>
          <input className={cls("email")} value={values.email} onChange={set("email")} type="email" placeholder="name@company.com" />
        </Field>
        {!provider && (
          <Field label="GST Number" error={errors.gstNumber}>
            <input className={cls("gstNumber")} value={values.gstNumber} onChange={set("gstNumber")} placeholder="15-character GST number (optional)" autoCapitalize="characters" autoComplete="off" spellCheck={false} />
          </Field>
        )}
        {!provider && <ExtraContacts contacts={contacts} setContacts={setContacts} errors={contactErrors} setErrors={setContactErrors} designations={designations} />}
      </div>

      {/* Its own block after the contact: the closing date makes the lead Hot / Warm / Cold, and a Cold one skips the services. */}
      {!provider && !customer && (
        <section className={`lm-closing-card${closingTemp ? ` t-${closingTemp.toLowerCase()}` : ""}`}>
          <h3 className="lm-form-title"><FiCalendar /> Expected Closing</h3>
          <div className="lm-form">
            <ClosingDateField value={values.closingDate} onChange={set("closingDate")} error={errors.closingDate} temperature={closingTemp} wide />
          </div>
        </section>
      )}

      {!provider && <h3 className="lm-form-title"><FiInfo /> Lead details</h3>}
      <div className="lm-form">
        {provider ? (
          <Field label="Source of Lead" required error={errors.source}>
            <select className={`lm-select${errors.source ? " bad" : ""}`} value={values.source} onChange={set("source")} disabled={!!fixedSource}>
              <option value="">Select source</option>
              {groups.flatMap((g) => g.names).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
        ) : customer ? null : (
          <>
            <Field label="Source of Lead" required error={errors.source}>
              <select className={`lm-select${errors.source ? " bad" : ""}`} value={values.source} onChange={set("source")}>
                <option value="">Select source</option>
                {SOURCE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            {values.source === "referral" && (
              <Field label="Referred By">
                <input className="lm-input" value={values.referenceBy} onChange={set("referenceBy")} placeholder="Who referred them? (optional)" maxLength={100} />
              </Field>
            )}
            {values.source === "other" && (
              <Field label="Source" required error={errors.sourceOther}>
                <input className={cls("sourceOther")} value={values.sourceOther} onChange={set("sourceOther")} placeholder="Where did this lead come from?" maxLength={100} />
              </Field>
            )}
          </>
        )}
        {canAssign && (
          <Field label="Assign To" required>
            <select className="lm-select" value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
              <option value={String(viewer.me.id)}>Myself</option>
              {people
                .filter((p) => p.id !== String(viewer.me.id))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {assigneeRole(p.role)}
                  </option>
                ))}
            </select>
          </Field>
        )}
        {askLeadDate && (
          <Field label="Lead Date" required error={errors.leadDate}>
            <input className={cls("leadDate")} type="date" value={leadDate} max={today} onChange={(e) => setLeadDate(e.target.value)} />
          </Field>
        )}
        <Field label={provider ? "Requirement / Description" : "Remarks"} error={errors.requirement} wide>
          <textarea className="lm-textarea" value={values.requirement} onChange={set("requirement")} placeholder={provider ? "Optional - e.g. Need pest control contract for factory and warehouse." : "Enter text"} />
        </Field>
        {/* Site & Pricing: services, site type, manpower and the sq ft of the site. */}
        {!provider && !coldLead && <IndustryServiceFields values={values} setValues={setValues} errors={errors} required siteRequired onTouched={clear} servicesOnly />}
        {/* Competitor last: optional, so it sits at the bottom. */}
        {!provider && !customer && <CompetitorFields values={values} set={set} errors={errors} />}
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" busy={busy} disabled={providerPreview} icon={<FiSend />}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

export function AddLeadModal({ onClose }) {
  const { persona } = useViewer();
  const [existingCustomer, setExistingCustomer] = useState(false);
  const sub = existingCustomer
    ? "Existing customer - saved as converted, not counted as a new sale"
    : persona === "sales"
      ? "Your own commercial lead - it is verified and assigned to you straight away"
      : "Commercial lead - it joins the telecaller queue for verification";
  return (
    <Modal title="Add New Lead" sub={sub} onClose={onClose} wide>
      {(close) => <LeadForm submitLabel="Add Lead" onSaved={close} onCancel={close} onCustomerChange={setExistingCustomer} />}
    </Modal>
  );
}

/* ------------------------------------------------------------ call & verify */

const OUTCOMES = [
  { value: "GENUINE", label: "Genuine Lead", sub: "Requirement confirmed - ready for a sales follow-up", tone: "success" },
  { value: "NEED_MORE_INFO", label: "Need More Information", sub: "Follow up again before deciding", tone: "violet" },
  { value: "CALL_BACK", label: "Call Back Later", sub: "The customer asked to be called at another time", tone: "warn" },
  { value: "NO_ANSWER", label: "No Response", sub: "Rang, but nobody picked up - try again later", tone: "warn" },
  { value: "INVALID_NUMBER", label: "Invalid Number", sub: "Wrong or unreachable number - only logs the call", tone: "neutral" },
  { value: "NOT_GENUINE", label: "Not Genuine", sub: "Invalid, duplicate or not a real enquiry", tone: "danger" },
];

/** Telecaller records the result of a call. `onScheduleMeeting` is offered straight after a Genuine result. */
export function CallVerifyModal({ lead, onClose, onScheduleMeeting }) {
  const viewer = useViewer();
  const toast = useToast();
  const [outcome, setOutcome] = useState("GENUINE");
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("");
  const [followUpAt, setFollowUpAt] = useState(tomorrowInput);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const needsFollowUp = FOLLOW_UP_OUTCOMES.includes(outcome);

  async function save(close, thenSchedule) {
    if (busy) return;
    setBusy(true);
    try {
      await saveCall(lead.id, { outcome, notes, reason, feedback, followUpAt: needsFollowUp ? new Date(followUpAt).toISOString() : null }, viewer.me);
      toast("Call details saved");
      close();
      if (thenSchedule) setTimeout(() => onScheduleMeeting?.(lead), 240);
    } catch (err) {
      toast(err.message || "Could not save the call.", true);
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Update Lead - Call Details"
      sub="Record what the customer said on this call"
      onClose={onClose}
      footer={(close) => (
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          {outcome === "GENUINE" && onScheduleMeeting ? (
            <Button busy={busy} icon={<FiCalendar />} onClick={() => save(close, true)}>
              Save &amp; Schedule Follow-up
            </Button>
          ) : (
            <Button busy={busy} icon={<FiCheck />} onClick={() => save(close, false)}>
              Save
            </Button>
          )}
        </>
      )}
    >
      <LeadBar lead={lead} />
      <Field label="Call Outcome" required>
        <Choice name="outcome" value={outcome} onChange={setOutcome} options={OUTCOMES} />
      </Field>
      {outcome === "NOT_GENUINE" && (
        <Field label="Reason" required>
          <select className="lm-select" value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Select a reason</option>
            {reasonChoices("NOT_GENUINE").map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Call Notes" hint="Internal only - the lead provider never sees these.">
        <textarea className="lm-textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Spoke to Mr. Ravi. Interested in annual contract. Request for site visit next week." />
      </Field>
      {needsFollowUp && (
        <Field label="Next Call Back" required hint="This lead appears in Call Backs on that day.">
          <input className="lm-input" type="datetime-local" value={followUpAt} min={toLocalInput()} onChange={(e) => setFollowUpAt(e.target.value)} />
        </Field>
      )}
      {!!lead.providerId && (
        <Field label="Feedback for the Lead Provider" hint="Optional. Shown to the provider next to this lead's status.">
          <input className="lm-input" value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="e.g. Follow-up being scheduled" maxLength={120} />
        </Field>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------ schedule meeting */

export function ScheduleMeetingModal({ lead, onClose }) {
  const viewer = useViewer();
  const toast = useToast();
  // Nobody picks who goes: the lead's own sales person, else whoever schedules it.
  const salesId = lead.salesId || viewer.me.id || "";
  const [when, setWhen] = useState(tomorrowInput);
  const [remindAt, setRemindAt] = useState("");
  // Always at the lead's location - filled in from the lead, and editable.
  const [address, setAddress] = useState(lead.address);
  const [locating, setLocating] = useState(false);
  const geocoding = useMapsLibrary("geocoding");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  // "Use my location": where I am now, from the browser's location, turned into an address by Google.
  function readCurrent() {
    if (!navigator.geolocation) return toast("This browser cannot read your location. Type the address.", true);
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        const fallback = `${coords.latitude.toFixed(6)}, ${coords.longitude.toFixed(6)}`;
        try {
          const res = geocoding ? await new geocoding.Geocoder().geocode({ location: { lat: coords.latitude, lng: coords.longitude } }) : null;
          setAddress((res?.results?.[0]?.formatted_address || fallback).slice(0, 255));
        } catch {
          setAddress(fallback);
        } finally {
          setLocating(false);
        }
      },
      () => {
        setLocating(false);
        toast("Could not read your location. Allow location for this site and try again, or type the address.", true);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }
  // A lead has one open meeting at a time: if it has one, say so instead of offering a second.
  const [open, setOpen] = useState(undefined); // undefined = still checking, null = none

  useEffect(() => {
    let alive = true;
    getOpenMeeting(lead.id)
      .then((m) => alive && setOpen(m))
      .catch(() => alive && setOpen(null)); // the server still refuses a second one
    return () => {
      alive = false;
    };
  }, [lead.id]);

  async function save(close) {
    if (busy) return;
    if (locating) return toast("Reading your location - one moment.", true);
    if (!address.trim()) return toast("Enter the lead location, or use your location.", true);
    setBusy(true);
    try {
      await scheduleMeeting(
        lead.id,
        { salesId, scheduledAt: new Date(when).toISOString(), locationType: "CUSTOMER", address: address.trim(), notes, remindAt, type: "SITE_VISIT" },
        viewer.me,
      );
      toast("Follow-up scheduled");
      close();
    } catch (err) {
      toast(err.message || "Could not schedule the follow-up.", true);
      if (err.status === 409 && err.data?.meeting) {
        const m = err.data.meeting;
        setOpen({ scheduledAt: String(m.scheduled_at || "").replace(" ", "T"), type: m.meeting_type === "OFFICE" ? "MEETING" : "SITE_VISIT", salesName: m.sales_employee_name || "", started: !!m.check_in_at });
      }
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Schedule Follow-up"
      sub="Pick a time for the visit"
      onClose={onClose}
      footer={(close) => (
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button busy={busy} disabled={!!open} icon={<FiCalendar />} onClick={() => save(close)}>
            Schedule Follow-up
          </Button>
        </>
      )}
    >
      <LeadBar lead={lead} />
      {!!open && (
        <Note tone="warn">
          A {open.type === "MEETING" ? "follow-up" : "site visit"} is already scheduled for this lead
          {open.salesName ? ` with ${open.salesName}` : ""}
          {open.scheduledAt ? ` on ${dateTime(open.scheduledAt)}` : ""}
          {open.started ? " and has started" : ""}. Reschedule, cancel or complete it before setting another.
        </Note>
      )}
      <div className="lm-form">
        <Field label="Follow-up Date & Time" required>
          <input className="lm-input" type="datetime-local" value={when} min={toLocalInput()} onChange={(e) => setWhen(e.target.value)} />
        </Field>
        {/* Where the visit is: the lead's location, filled in and editable; Google suggests addresses while typing. */}
        <Field label="Lead Location" required wide>
          {/* Same as the app: locate (live location) and clear, as round icons inside the field. */}
          <div className="lm-addr-field">
            <PlacesSearchInput
              value={address}
              onInput={setAddress}
              onSelect={(place) => setAddress(place.address.slice(0, 255))}
              inputProps={{ className: "lm-input", placeholder: locating ? "Reading your location..." : "Start typing - pick the address from Google", maxLength: 255 }}
            />
            <span className="lm-addr-icons">
              <button type="button" className="lm-addr-icon locate" disabled={locating} onClick={readCurrent} title="Use my current location" aria-label="Use my current location">
                {locating ? <span className="lm-addr-spin" aria-hidden="true" /> : <FiCrosshair />}
              </button>
              {!!address && !locating && (
                <button type="button" className="lm-addr-icon clear" onClick={() => setAddress("")} title="Clear" aria-label="Clear the location">
                  <FiX />
                </button>
              )}
            </span>
          </div>
        </Field>
        <Field label="Follow-up Notes" wide>
          <textarea className="lm-textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Discuss annual pest control contract and site visit." />
        </Field>
        <ReminderInput value={remindAt} onChange={setRemindAt} suggest={when} />
      </div>
    </Modal>
  );
}

/**
 * "Set a reminder" on a meeting / follow-up: off by default - nothing rings unless it is turned on.
 * `value` is '' (off) or 'YYYY-MM-DDTHH:MM'; turning it on starts from `suggest`.
 */
/** An hour before `at` ('YYYY-MM-DDTHH:MM') - or the next full hour from now when that is past. */
function hourBefore(at) {
  const d = at ? new Date(at) : new Date(NaN);
  if (!Number.isNaN(d.getTime())) d.setHours(d.getHours() - 1);
  if (Number.isNaN(d.getTime()) || d.getTime() <= Date.now()) {
    const next = new Date();
    next.setHours(next.getHours() + 1, 0, 0, 0);
    return toLocalInput(next);
  }
  return toLocalInput(d);
}

function ReminderInput({ value, onChange, suggest }) {
  return (
    <Field label="Reminder" wide hint={value ? "It rings only at this date and time - on the phone and here." : "Off - nothing will ring for this."}>
      <div className="lm-reminder-row">
        <label className="lm-check">
          <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked ? hourBefore(suggest) : "")} />
          Set a reminder
        </label>
        {!!value && <input className="lm-input" type="datetime-local" value={value} min={toLocalInput()} onChange={(e) => onChange(e.target.value)} aria-label="Reminder date and time" />}
      </div>
    </Field>
  );
}

/* ------------------------------------------------------------ visit outcome */

export function VisitModal({ meeting, lead, onClose }) {
  const viewer = useViewer();
  const toast = useToast();
  const [outcome, setOutcome] = useState("");
  const [outcomeMissing, setOutcomeMissing] = useState(false);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  // A site visit started in the app needs at least one site photo before it is ended (the server checks it too).
  const needsPhotos = meeting.type === "SITE_VISIT" && !!meeting.checkInAt;
  const [photos, setPhotos] = useState({ saved: 0, uploading: false });
  const [photosMissing, setPhotosMissing] = useState(false);

  async function save(close) {
    if (busy) return;
    if (needsPhotos && photos.uploading) return toast("Wait for the photos to finish uploading.", true);
    const noPhoto = needsPhotos && photos.saved < 1;
    setPhotosMissing(noPhoto);
    if (!outcome) setOutcomeMissing(true);
    if (!outcome || noPhoto) return;
    setBusy(true);
    try {
      await completeVisit(meeting.id, { outcome, notes }, viewer.me);
      toast("Visit updated");
      close();
    } catch (err) {
      toast(err.message || "Could not update the visit.", true);
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Update After Visit"
      sub="What happened at the follow-up?"
      onClose={onClose}
      footer={(close) => (
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button busy={busy} icon={<FiCheck />} onClick={() => save(close)}>
            Save Visit
          </Button>
        </>
      )}
    >
      <LeadBar lead={lead} />
      <Note tone="info">
        Visit check-in with location is done from the mobile app. Here you record the outcome.
      </Note>
      <Field label="Visit Outcome" required error={outcomeMissing ? "Choose how the visit went" : ""}>
        <span className={outcomeMissing ? "lm-choice-missing" : undefined}>
          <Choice
            name="visit"
            value={outcome}
            onChange={(v) => {
              setOutcome(v);
              setOutcomeMissing(false);
            }}
            options={VISIT_OUTCOMES.map((o) => ({ value: o, label: o, tone: o === "Not interested" ? "danger" : "info" }))}
          />
        </span>
      </Field>
      <Field label="Remarks">
        <textarea className="lm-textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What was discussed, next steps..." />
      </Field>
      {needsPhotos && (
        <VisitPhotosField
          meetingId={meeting.id}
          missing={photosMissing}
          onChange={(state) => {
            setPhotos(state);
            if (state.saved > 0) setPhotosMissing(false);
          }}
        />
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------ won / lost */

export function CloseLeadModal({ lead, won, onClose }) {
  const viewer = useViewer();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  // The sales manager converting someone else's lead chooses who it counts for - that sales person
  // (picked to start with) or themselves.
  const myId = String(viewer.me?.id || "");
  const owner = won && viewer.persona === "sales_manager" ? leadSalesOwner(lead) : null;
  const askCredit = !!owner && String(owner.id) !== myId;
  const [creditTo, setCreditTo] = useState(() => (askCredit ? String(owner.id) : ""));
  // The conversion date: today, unless the Managing Director / Personal Assistant picks the day the
  // customer really converted (customers converted before the app was in use).
  const askDate = won && canSetConversionDate();
  const today = todayYmd();
  const [convertedOn, setConvertedOn] = useState(today);

  async function save(close) {
    if (busy) return;
    if (askDate && (!convertedOn || convertedOn > today)) {
      toast("Choose a conversion date - it cannot be in the future.", true);
      return;
    }
    setBusy(true);
    try {
      await closeLead(
        lead.id,
        { won, reason, notes, creditTo: askCredit ? creditTo : undefined, convertedOn: askDate && convertedOn !== today ? convertedOn : undefined },
        viewer.me
      );
      toast(won ? `${lead.company} converted to a customer` : "Lead marked as lost");
      close();
    } catch (err) {
      toast(err.message || "Could not update the lead.", true);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={won ? "Convert to Customer" : "Mark as Lost"}
      sub={won ? "The deal is won - this lead becomes a customer" : "Close this lead without a deal"}
      onClose={onClose}
      footer={(close) => (
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant={won ? "success" : "danger"} busy={busy} icon={won ? <FiThumbsUp /> : <FiThumbsDown />} onClick={() => save(close)}>
            {won ? "Convert to Customer" : "Mark as Lost"}
          </Button>
        </>
      )}
    >
      <LeadBar lead={lead} />
      {askDate && (
        <Field label="Conversion date" required hint="Today by default - pick an earlier day if the customer converted before.">
          <input className="lm-input" type="date" value={convertedOn} max={today} onChange={(e) => setConvertedOn(e.target.value)} />
        </Field>
      )}
      {won && askCredit && (
        <Field label="Count this conversion for" required>
          <Choice
            name="credit"
            value={creditTo}
            onChange={setCreditTo}
            options={[
              {
                value: String(owner.id),
                label: owner.name,
                sub: `${assigneeRole(owner.role) || "Sales Executive"} - ${String(lead.salesId) === String(owner.id) ? "this lead is assigned to them" : "added this lead"}`,
                tone: "success",
              },
              { value: myId, label: `Me (${viewer.me?.name || "Sales Manager"})`, sub: "Count it towards my own target" },
            ]}
          />
        </Field>
      )}
      {won ? (
        <Note tone="success">
          <b>{lead.company}</b> is marked as a customer and the lead closes as won, with its full history kept. A lead can be converted only once.
          {askCredit && <> It counts towards the target of the person chosen above.</>}
        </Note>
      ) : (
        <Field label="Reason" required>
          <select className="lm-select" value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Select a reason</option>
            {reasonChoices("LOST").map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Notes">
        <textarea className="lm-textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={won ? "e.g. Annual contract signed, service to start next month." : "Anything worth remembering about this lead."} />
      </Field>
    </Modal>
  );
}

/* ------------------------------------------------------------ edit lead */

/** Corrects a lead's contact and requirement details. The stage, people and source are not edited here. */
/**
 * `warmed` ("HOT" | "WARM"): opened by itself after a Cold lead was given a nearer closing date - its
 * services start as the segment's defaults (Pricing Master) and the site (site type, sq ft) is needed,
 * so the quotation can follow. onClose(saved) tells whether it was saved.
 */
export function EditLeadModal({ lead, onClose, warmed = "" }) {
  const toast = useToast();
  const pricing = usePricing();
  const coldLead = lead.temperature === "COLD" && !warmed;
  const savedRef = useRef(false);
  const designations = useDesignations();
  // Cold call / Referral / Telecall / Other - or the lead's own older source, kept as it is.
  const ownSource = sourceChoice(lead.sourceRaw);
  // The typed "Other" source and any extra contacts are kept in the remarks (see leadFormHelpers).
  const [initial] = useState(() => splitRemarks(lead.requirement, ownSource === "other", null));
  const [values, setValues] = useState({
    company: lead.company,
    contact: lead.contact,
    ...splitDesignation(lead.designation, null),
    phone: lead.phone,
    altPhone: lead.altPhone,
    email: lead.email,
    gstNumber: lead.gstNumber || "",
    address: lead.address,
    // An older lead without one takes the pincode written in its address, if there is one.
    pincode: lead.pincode || pinIn(lead.address),
    source: ownSource,
    sourceOther: initial.sourceOther,
    referenceBy: lead.referenceBy || "",
    requirement: initial.remarks,
    competitorName: lead.competitorName || "",
    competitorAmount: lead.competitorAmount || "",
    competitorEnd: lead.competitorEnd || "",
    competitorNotes: lead.competitorNotes || "",
    industry: lead.industry || "",
    services: lead.services || [],
    siteType: Number(lead.manpower) > 0 ? MANPOWER : lead.siteType || "",
    serviceAreas: lead.serviceAreas || {},
    manpower: lead.manpower || "",
  });
  const [contacts, setContacts] = useState(initial.contacts);
  const [contactErrors, setContactErrors] = useState([]);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const clear = (key) => setErrors((er) => (er[key] ? { ...er, [key]: "" } : er));
  // Warmed up without services: tick the segment's default services once the master is read,
  // and bring the services into view.
  useEffect(() => {
    if (!warmed) return undefined;
    let alive = true;
    loadPricing().then((p) => {
      if (!alive) return;
      const segment = p?.segments?.find((s) => s.code === lead.industry);
      const active = new Set((p?.services || []).filter((s) => s.is_active).map((s) => s.id));
      const defaults = (segment?.services || []).map((s) => s.service_id).filter((id) => active.has(id));
      if (defaults.length) setValues((v) => (v.services.length ? v : { ...v, services: defaults }));
      // the form opens as a page or a pop-up: its services grid either way (only this form has one open).
      // Wait for the fields' slide-in to finish, or the scroll is lost.
      setTimeout(() => document.querySelector(".lm-svc-grid")?.scrollIntoView({ behavior: "smooth", block: "center" }), 950);
    });
    return () => { alive = false; };
  }, [warmed, lead.industry]);
  const set = (key) => (e) => {
    const value =
      key === "phone" || key === "altPhone"
        ? digits(e.target.value)
        : key === "pincode"
          ? e.target.value.replace(/\D/g, "").slice(0, 6)
          : key === "gstNumber"
            ? cleanGst(e.target.value)
          : key === "competitorAmount"
            ? e.target.value.replace(/\D/g, "").slice(0, 8)
            : e.target.value;
    setValues((v) => ({ ...v, [key]: value }));
    clear(key);
    if (key === "competitorName") clear("competitorEnd");
  };
  const pin = usePincodeFromAddress(lead.address, lead.pincode || pinIn(lead.address), (p) => set("pincode")({ target: { value: p } }));
  // The lead's own older source stays on the list, so it can be kept.
  const sourceOptions = ownSource && !SOURCE_OPTIONS.some((o) => o.value === ownSource) ? [...SOURCE_OPTIONS, { value: ownSource, label: lead.source || ownSource }] : SOURCE_OPTIONS;

  function validate() {
    const found = {};
    if (!values.industry) found.industry = "Select the segment.";
    if (values.company.trim().length < 2) found.company = "Enter the company or customer name.";
    if (values.contact.trim().length < 2) found.contact = "Enter the contact person's name.";
    if (values.designation === "Other" && !values.designationOther.trim()) found.designation = "Type the designation.";
    if (phoneProblem(values.phone)) found.phone = phoneProblem(values.phone);
    if (values.altPhone && phoneProblem(values.altPhone)) found.altPhone = phoneProblem(values.altPhone);
    const email = values.email.trim();
    if (!email) found.email = "Enter the email address.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) found.email = "That email looks incomplete.";
    if (gstProblem(values.gstNumber)) found.gstNumber = gstProblem(values.gstNumber);
    if (!values.address.trim()) found.address = "Enter the address.";
    if (pincodeProblem(values.pincode)) found.pincode = pincodeProblem(values.pincode);
    if (!values.source) found.source = "Choose the source of this lead.";
    else if (values.source === "other" && !values.sourceOther.trim()) found.sourceOther = "Type where this lead came from.";
    // A Cold lead may still have no services (not asked while Cold); once Warm or Hot they are needed.
    if (!coldLead && values.services.length === 0) found.services = "Select at least one service.";
    if (manpowerProblem(values)) found.manpower = manpowerProblem(values);
    // Warmed up: the site the quotation is priced from is needed now (site type, sq ft).
    if (warmed) Object.assign(found, siteProblems(values, pricing));
    if (values.competitorName.trim() && !values.competitorEnd) found.competitorEnd = "Pick the date their contract ends.";
    // A number may appear once on the lead: each contact is checked against the main one and those above it.
    const perContact = contacts.map((c, i) => extraContactProblems(c, [values.phone, values.altPhone, ...contacts.slice(0, i).flatMap((o) => [o.phone, o.alternatePhone])]));
    setErrors(found);
    setContactErrors(perContact);
    const ok = Object.keys(found).length === 0 && perContact.every((e) => Object.keys(e).length === 0);
    if (!ok) setTimeout(() => document.querySelector(".lm-modal .bad, .lm-modal .lm-err, .lm-pf-scroll .bad, .lm-pf-scroll .lm-err")?.scrollIntoView({ behavior: "smooth", block: "center" }), 30);
    return ok;
  }

  async function save(close) {
    if (busy || !validate()) return;
    setBusy(true);
    try {
      await updateLead(lead.id, {
        ...values,
        ...siteToSave(values),
        designation: designationText(values.designation, values.designationOther),
        // Unchanged: the lead's own source is sent back as it was saved.
        source: values.source === ownSource ? lead.sourceRaw : sourceToSave(values.source, leadSourceNames()),
        referenceBy: values.source === "referral" ? values.referenceBy.trim() : "",
        requirement: composeRemarks(values.requirement, values.source === "other" ? values.sourceOther : "", contacts),
      });
      toast(warmed ? "Lead completed - now make the quotation" : "Lead details saved");
      savedRef.current = true;
      close();
    } catch (err) {
      toast(err.message || "Could not save the lead.", true);
      setBusy(false);
    }
  }

  const cls = (key) => `lm-input${errors[key] ? " bad" : ""}`;

  return (
    <Modal
      title={warmed ? "Complete the Lead" : "Edit Lead"}
      sub={warmed ? `The lead is ${warmed === "HOT" ? "Hot" : "Warm"} now - check the services, add the site, then make the quotation` : "Correct the customer's details"}
      onClose={() => onClose(savedRef.current)}
      wide
      footer={(close) => (
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button busy={busy} icon={<FiSave />} onClick={() => save(close)}>
            {warmed ? "Save & Continue" : "Save Changes"}
          </Button>
        </>
      )}
    >
      <div className="lm-form-strong" style={{ display: "grid", gap: 16 }}>
        <h3 className="lm-form-title"><FiBriefcase /> Customer Info</h3>
        <div className="lm-form">
          <IndustryServiceFields values={values} setValues={setValues} errors={errors} required hideServices onTouched={clear} />
          <Field label="Company / Customer Name" required error={errors.company}>
            <input className={cls("company")} value={values.company} onChange={set("company")} maxLength={150} />
          </Field>
          <Field label="Address" required error={errors.address}>
            <input
              className={cls("address")}
              value={values.address}
              onChange={(e) => {
                set("address")(e);
                pin.fromAddress(e.target.value);
              }}
              maxLength={255}
            />
          </Field>
          <PincodeField value={values.pincode} auto={pin.auto} error={errors.pincode} onChange={set("pincode")} onEdited={pin.edited} />
        </div>

        <h3 className="lm-form-title"><FiUser /> Contact</h3>
        <div className="lm-form">
          <Field label="Contact Person" required error={errors.contact}>
            <input className={cls("contact")} value={values.contact} onChange={set("contact")} maxLength={150} />
          </Field>
          <DesignationField
            value={values.designation}
            other={values.designationOther}
            designations={designations}
            onChange={(v) => set("designation")({ target: { value: v } })}
            onOther={(v) => set("designationOther")({ target: { value: v } }) || clear("designation")}
            error={errors.designation}
          />
          <Field label="Phone Number" required error={errors.phone}>
            <input className={cls("phone")} value={values.phone} onChange={set("phone")} inputMode="numeric" />
          </Field>
          <Field label="Alternate Phone" error={errors.altPhone}>
            <input className={cls("altPhone")} value={values.altPhone} onChange={set("altPhone")} inputMode="numeric" placeholder="Optional" />
          </Field>
          <Field label="Email" required error={errors.email}>
            <input className={cls("email")} value={values.email} onChange={set("email")} type="email" placeholder="name@company.com" maxLength={150} />
          </Field>
          <Field label="GST Number" error={errors.gstNumber}>
            <input className={cls("gstNumber")} value={values.gstNumber} onChange={set("gstNumber")} placeholder="15-character GST number (optional)" autoCapitalize="characters" autoComplete="off" spellCheck={false} />
          </Field>
          <ExtraContacts contacts={contacts} setContacts={setContacts} errors={contactErrors} setErrors={setContactErrors} designations={designations} />
        </div>

        <h3 className="lm-form-title"><FiInfo /> Lead details</h3>
        <div className="lm-form">
          <Field label="Source of Lead" required error={errors.source}>
            <select className={`lm-select${errors.source ? " bad" : ""}`} value={values.source} onChange={set("source")}>
              <option value="">Select source</option>
              {sourceOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          {values.source === "referral" && (
            <Field label="Referred By">
              <input className="lm-input" value={values.referenceBy} onChange={set("referenceBy")} placeholder="Who referred them? (optional)" maxLength={100} />
            </Field>
          )}
          {values.source === "other" && (
            <Field label="Source" required error={errors.sourceOther}>
              <input className={cls("sourceOther")} value={values.sourceOther} onChange={set("sourceOther")} placeholder="Where did this lead come from?" maxLength={100} />
            </Field>
          )}
          <Field label="Remarks" wide>
            <textarea className="lm-textarea" value={values.requirement} onChange={set("requirement")} placeholder="Enter text" />
          </Field>
          {/* Site & Pricing: services, site type, manpower and the sq ft of the site (optional while Cold). */}
          <IndustryServiceFields values={values} setValues={setValues} errors={errors} required={!coldLead} siteRequired={!!warmed} servicesOnly onTouched={clear} />
          {/* Competitor last: optional, so it sits at the bottom. */}
          <CompetitorFields values={values} set={set} errors={errors} />
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------ move / cancel a meeting */

/** Reschedules (`mode="move"`) or cancels (`mode="cancel"`) a meeting. The sales person's task follows it. */
export function MeetingChangeModal({ meeting, lead, mode, onClose }) {
  const toast = useToast();
  const cancelling = mode === "cancel";
  const [when, setWhen] = useState(() => (new Date(meeting.scheduledAt).getTime() > Date.now() ? toLocalInput(meeting.scheduledAt) : tomorrowInput()));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(close) {
    if (busy) return;
    setBusy(true);
    try {
      if (cancelling) await cancelMeeting(meeting.id, { reason });
      else await rescheduleMeeting(meeting.id, { scheduledAt: new Date(when).toISOString(), reason });
      toast(cancelling ? "Follow-up cancelled" : "Follow-up moved");
      close();
    } catch (err) {
      toast(err.message || "Could not update the follow-up.", true);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={cancelling ? "Cancel Follow-up" : "Reschedule Follow-up"}
      sub={cancelling ? "The sales person's task for it is cancelled too" : "The sales person's task moves to the new time"}
      onClose={onClose}
      footer={(close) => (
        <>
          <Button variant="ghost" onClick={close}>
            Back
          </Button>
          <Button variant={cancelling ? "danger" : "primary"} busy={busy} icon={cancelling ? <FiXCircle /> : <FiCalendar />} onClick={() => save(close)}>
            {cancelling ? "Cancel Follow-up" : "Reschedule"}
          </Button>
        </>
      )}
    >
      <LeadBar lead={lead} />
      {!cancelling && (
        <Field label="New Date & Time" required>
          <input className="lm-input" type="datetime-local" value={when} min={toLocalInput()} onChange={(e) => setWhen(e.target.value)} />
        </Field>
      )}
      <Field label="Reason" required={cancelling} hint={cancelling ? undefined : "Optional. Kept in the lead's history."}>
        <textarea
          className="lm-textarea"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          placeholder={cancelling ? "e.g. Customer postponed the requirement." : "e.g. Customer asked for Monday instead."}
        />
      </Field>
    </Modal>
  );
}

/* ------------------------------------------------------------ cancel a quotation */

/** Takes a quotation back. It is not deleted: it stays on the lead, marked Cancelled, with its PDF. */
export function CancelQuotationModal({ lead, quotation, onClose }) {
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(close) {
    if (busy) return;
    setBusy(true);
    try {
      await cancelQuotation(lead.id, quotation.id, reason);
      toast(`Quotation for ${quotation.clientName || lead.company || lead.contact} cancelled`);
      close();
    } catch (err) {
      toast(err.message || "Could not cancel the quotation.", true);
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Cancel Quotation"
      sub={`${quotation.clientName || lead.company || lead.contact} - it stays on the lead, marked Cancelled`}
      onClose={onClose}
      footer={(close) => (
        <>
          <Button variant="ghost" onClick={close}>
            Back
          </Button>
          <Button variant="danger" busy={busy} icon={<FiXCircle />} onClick={() => save(close)}>
            Cancel Quotation
          </Button>
        </>
      )}
    >
      <LeadBar lead={lead} />
      <Note tone="warn">
        The quotation and its PDF are kept for the record but no longer count as sent. If no other quotation is left on this lead, it goes back to its earlier stage.
      </Note>
      <Field label="Reason" required>
        <textarea className="lm-textarea" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Wrong amount - a corrected quotation will be sent." />
      </Field>
    </Modal>
  );
}

/* ------------------------------------------------------------ follow-up at any time */

/**
 * Plans the next call or check-in on a lead, outside a verification call - after a visit, a
 * quotation, or whenever it is needed. A lead manager may give it to someone else.
 */
/**
 * The sales manager gives a lead to a sales executive (or another sales manager) to work, or keeps
 * it ("Myself"). Only that person - and the
 * managers - then see it.
 */
export function AssignLeadModal({ lead, onClose }) {
  const viewer = useViewer();
  const toast = useToast();
  const myId = String(viewer.me.id || "");
  const [people, setPeople] = useState(null);
  const [picked, setPicked] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    fetchAssignees()
      .then((list) => alive && setPeople(list))
      .catch((err) => {
        if (!alive) return;
        setPeople([]);
        setError(err.message || "Could not load the team.");
      });
    return () => {
      alive = false;
    };
  }, []);
  const current = String(lead.salesId || lead.telecallerId || "");
  const currentName = current === myId ? "you" : people?.find((p) => p.id === current)?.name;
  const groups = people
    ? [
        { title: "Sales Executives", list: people.filter((p) => p.role === "Sales Executive") },
        { title: "Sales Managers", list: people.filter((p) => MANAGER_ROLES.includes(p.role) && p.id !== myId) },
      ].filter((g) => g.list.length > 0)
    : [];

  async function save(close) {
    if (!picked) return setError("Choose who this lead goes to.");
    if (picked === current) return setError("This lead is already with them.");
    setBusy(true);
    setError("");
    try {
      await assignLead(lead.id, picked);
      const who = picked === myId ? "you" : people.find((p) => p.id === picked)?.name || "them";
      toast(`Lead assigned to ${who}`);
      close();
    } catch (err) {
      setError(err.message || "Could not assign the lead.");
      setBusy(false);
    }
  }

  const option = (id, label, sub) => (
    <label key={id} className={`lm-assign-opt${picked === id ? " on" : ""}`}>
      <input type="radio" name="assignee" checked={picked === id} onChange={() => setPicked(id)} />
      <span>
        <strong>{label}</strong>
        {sub && <small>{sub}</small>}
      </span>
    </label>
  );

  return (
    <Modal
      title="Assign lead"
      sub={lead.company}
      onClose={onClose}
      footer={(close) => (
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button busy={busy} icon={<FiCheck />} onClick={() => save(close)}>
            Assign lead
          </Button>
        </>
      )}
    >
      <div style={{ display: "grid", gap: 14 }}>
        {error && <Note tone="warn">{error}</Note>}
        <p className="lm-hint" style={{ margin: 0 }}>
          {currentName ? `Now with ${currentName}. ` : "Not assigned to anyone yet. "}Only the person you choose (and the managers) will see this lead.
        </p>
        {!people ? (
          <BrandLoader variant="compact" label="Loading the team" />
        ) : (
          <>
            <div className="lm-assign-group">{option(myId, current === myId ? "Myself (now)" : "Myself", "Keep this lead with you")}</div>
            {groups.map((g) => (
              <div key={g.title} className="lm-assign-group">
                <h4>{g.title}</h4>
                {g.list.map((p) => option(p.id, p.id === current ? `${p.name} (now)` : p.name, assigneeRole(p.role)))}
              </div>
            ))}
          </>
        )}
      </div>
    </Modal>
  );
}

/** Add a follow-up - or, with `task` (a work task row), change that one follow-up's date, time and note. */
export function FollowUpModal({ lead, task, onClose }) {
  const viewer = useViewer();
  const toast = useToast();
  const canAssign = viewer.persona === "sales_manager";
  const team = canAssign ? salesTeam() : [];
  const [when, setWhen] = useState(() => (task?.due_date ? `${task.due_date}T${String(task.due_time || "09:00").slice(0, 5)}` : tomorrowInput()));
  // Your own task by default (it shows in your Task Management); a manager can give it to someone else.
  const [assignedTo, setAssignedTo] = useState(() => viewer.me.id);
  const [note, setNote] = useState(task?.description || "");
  const [remindAt, setRemindAt] = useState("");
  const [busy, setBusy] = useState(false);
  // Follow-ups already open on this lead (undefined while checking). A lead keeps ONE follow-up
  // task per person: when that person already has one, the form moves it (the server keeps every
  // earlier time and note in its history) - the same as the Android app.
  const [existing, setExisting] = useState(undefined);
  const [mine, setMine] = useState([]); // my other reminders, for the same-time warning

  useEffect(() => {
    let alive = true;
    openFollowUpsFor(lead.id)
      .then((list) => {
        if (!alive) return;
        setExisting(list);
        const own = list.find((f) => f.forId === String(viewer.me.id));
        if (own && !task) setWhen(`${own.date}T${own.time || "09:00"}`);
      })
      .catch(() => alive && setExisting([]));
    myReminders(viewer.me.id)
      .then((list) => alive && setMine(list))
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.id, viewer.me.id]);

  // The follow-up this one would join: the chosen person's own open one on this lead.
  const current = existing?.find((f) => f.forId === String(assignedTo)) || null;
  const [date, time] = when.split("T");
  // The same-time warning only makes sense for a follow-up that lands on my own list.
  const clash = String(assignedTo) === String(viewer.me.id) ? clashesAt(mine, date, time, current ? `task:${current.id}` : undefined) : [];

  async function save(close) {
    if (busy) return;
    setBusy(true);
    try {
      await addFollowUp(lead.id, { at: new Date(when).toISOString(), note, assignedTo, remindAt });
      const forMe = String(assignedTo) === String(viewer.me.id);
      const who = forMe ? "For you" : `For ${team.find((u) => u.id === String(assignedTo))?.name || "the team"}`;
      showReminderCard({ kind: "followup", title: "Call back added", text: lead.company, sub: `${who} · ${dateTime(when)}`, leadId: lead.id });
      close();
    } catch (err) {
      toast(err.message || "Could not add the call back.", true);
      setBusy(false);
    }
  }

  /** Moves the follow-up that is already there (the server keeps the old time and the note in its history). */
  async function move(close) {
    if (busy) return;
    if (new Date(when) <= new Date()) return toast("Choose a call back time in the future.", true);
    setBusy(true);
    try {
      await addFollowUp(lead.id, { at: new Date(when).toISOString(), note, assignedTo, remindAt });
      toast("Call back moved");
      close();
    } catch (err) {
      toast(err.message || "Could not change the call back.", true);
      setBusy(false);
    }
  }

  const clashNote = clash.length > 0 && (
    <Note tone="warn">
      You already have {clash.length === 1 ? `"${clash[0].title}" (${kindLabel(clash[0].kind).toLowerCase()})` : `${clash.length} things`} at this time. You can still save.
    </Note>
  );

  /** Changes the one follow-up picked (`task`); the server keeps its earlier time in the history. */
  async function change(close) {
    if (busy) return;
    if (new Date(when) <= new Date()) return toast("Choose a call back time in the future.", true);
    setBusy(true);
    try {
      await addFollowUp(lead.id, { at: new Date(when).toISOString(), note, assignedTo: task.assigned_to, remindAt, taskId: task.id });
      toast("Call back changed");
      close();
    } catch (err) {
      toast(err.message || "Could not change the call back.", true);
      setBusy(false);
    }
  }

  if (task) {
    return (
      <Modal
        title="Change Call Back"
        sub={`Now due ${dateTime(`${task.due_date}T${String(task.due_time || "09:00").slice(0, 5)}`)}`}
        onClose={onClose}
        footer={(close) => (
          <>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button busy={busy} icon={<FiCalendar />} onClick={() => change(close)}>
              Save Changes
            </Button>
          </>
        )}
      >
        <LeadBar lead={lead} />
        <div className="lm-form">
          <Field label="New Date & Time" required>
            <input className="lm-input" type="datetime-local" value={when} min={toLocalInput()} onChange={(e) => setWhen(e.target.value)} />
          </Field>
          <Field label="Note" wide>
            <textarea className="lm-textarea" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="What should the call cover?" />
          </Field>
          <ReminderInput value={remindAt} onChange={setRemindAt} suggest={when} />
        </div>
        {clashNote}
      </Modal>
    );
  }

  if (current) {
    return (
      <Modal
        title="Add Call Back"
        sub="A call back is already set on this lead"
        onClose={onClose}
        footer={(close) => (
          <>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button busy={busy} icon={<FiCalendar />} onClick={() => move(close)}>
              Change Date / Time
            </Button>
          </>
        )}
      >
        <LeadBar lead={lead} />
        <Note tone="warn">
          A call back is already set for {dateTime(`${current.date}T${current.time || "09:00"}`)}
          {current.forName ? ` for ${current.forName}` : ""}
          {current.note ? ` - "${current.note}"` : ""}. A lead keeps one call back: set its next date and time here - the earlier ones stay in its history.
        </Note>
        <div className="lm-form">
          <Field label="New Date & Time" required>
            <input className="lm-input" type="datetime-local" value={when} min={toLocalInput()} onChange={(e) => setWhen(e.target.value)} />
          </Field>
          <Field label="Note" wide>
            <textarea className="lm-textarea" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What should the next call cover?" />
          </Field>
          <ReminderInput value={remindAt} onChange={setRemindAt} suggest={when} />
        </div>
        {clashNote}
      </Modal>
    );
  }

  return (
    <Modal
      title="Add Call Back"
      sub="Plan the next call or check-in on this lead"
      onClose={onClose}
      footer={(close) => (
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button busy={busy} disabled={existing === undefined} icon={<FiCalendar />} onClick={() => save(close)}>
            Add Call Back
          </Button>
        </>
      )}
    >
      <LeadBar lead={lead} />
      <div className="lm-form">
        <Field label="Call Back Date & Time" required>
          <input className="lm-input" type="datetime-local" value={when} min={toLocalInput()} onChange={(e) => setWhen(e.target.value)} />
        </Field>
        {canAssign ? (
          <Field label="Assign to" required>
            <select className="lm-select" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
              {team.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                  {u.id === String(viewer.me.id) ? " (me)" : ""}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Field label="Assign to" hint="Call backs you add are yours.">
            <input className="lm-input" value={viewer.me.name || "Me"} disabled />
          </Field>
        )}
        <Field label="What to follow up on" wide>
          <textarea className="lm-textarea" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="e.g. Ask whether the quotation was reviewed by their finance team." />
        </Field>
        <ReminderInput value={remindAt} onChange={setRemindAt} suggest={when} />
      </div>
      {clashNote}
      <Note tone="info">It appears in Call Backs and Reminders on that day.</Note>
    </Modal>
  );
}

/* ------------------------------------------------------------ follow-up call */

const CALL_RESULTS = [
  { value: "DONE", label: "Done", sub: "Nothing more to follow up", tone: "success" },
  { value: "AGAIN", label: "Call Again", sub: "Set the next date and time", tone: "warn" },
];

/**
 * The call on a follow-up of a lead that is already past verification. It never qualifies the
 * lead again: the follow-up is either done (closed in Task Management) or set for a later time.
 */
export function FollowUpCallModal({ lead, onClose }) {
  const viewer = useViewer();
  const toast = useToast();
  const [result, setResult] = useState("DONE");
  const [note, setNote] = useState("");
  const [when, setWhen] = useState(tomorrowInput);
  const [remindAt, setRemindAt] = useState("");
  const [busy, setBusy] = useState(false);
  // The follow-up this call answers: my own open one on the lead, else the first open one (undefined while checking).
  const [current, setCurrent] = useState(undefined);

  useEffect(() => {
    let alive = true;
    openFollowUpsFor(lead.id)
      .then((list) => alive && setCurrent(list.find((f) => f.forId === String(viewer.me.id)) || list[0] || null))
      .catch(() => alive && setCurrent(null));
    return () => {
      alive = false;
    };
  }, [lead.id, viewer.me.id]);

  // Only the person a follow-up is for can close it (the server's rule), so anyone else can only move it.
  const mine = !!current && current.forId === String(viewer.me.id);
  const choice = mine ? result : "AGAIN";

  async function save(close) {
    if (busy) return;
    setBusy(true);
    try {
      if (choice === "DONE") {
        await request(`/api/work-tasks/${current.id}/complete`, { method: "POST", body: { completion_note: note.trim() || undefined } });
        await loadWorkspace();
        toast("Call back done");
      } else {
        const assignedTo = viewer.persona === "sales_manager" && current ? current.forId : viewer.me.id;
        await addFollowUp(lead.id, { at: new Date(when).toISOString(), note, assignedTo, remindAt });
        toast("Next call back set");
      }
      close();
    } catch (err) {
      toast(err.message || "Could not save the call back.", true);
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Call Back"
      sub="Record how this call back went"
      onClose={onClose}
      footer={(close) => (
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button busy={busy} disabled={current === undefined} icon={choice === "DONE" ? <FiCheck /> : <FiCalendar />} onClick={() => save(close)}>
            {choice === "DONE" ? "Mark Done" : "Set Next Call Back"}
          </Button>
        </>
      )}
    >
      <LeadBar lead={lead} />
      {current && (
        <Note tone="info">
          Call back due {dateTime(`${current.date}T${current.time || "09:00"}`)}
          {current.forName ? ` for ${current.forName}` : ""}
          {current.note ? ` - "${current.note}"` : ""}
        </Note>
      )}
      {mine ? (
        <Field label="Result" required>
          <Choice name="result" value={result} onChange={setResult} options={CALL_RESULTS} />
        </Field>
      ) : (
        current !== undefined && (
          <Note tone="warn">{current ? `Only ${current.forName || "the person it is for"} can mark this call back done. You can set its next date and time.` : "This lead has no open call back. Set one below."}</Note>
        )
      )}
      <Field label="Call Notes" hint="Internal only - the lead provider never sees these.">
        <textarea className="lm-textarea" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="e.g. Customer will confirm after their board meeting." />
      </Field>
      {choice === "AGAIN" && (
        <>
          <Field label="Next Call Back" required hint="The lead stays in Call Backs until then.">
            <input className="lm-input" type="datetime-local" value={when} min={toLocalInput()} onChange={(e) => setWhen(e.target.value)} />
          </Field>
          <ReminderInput value={remindAt} onChange={setRemindAt} suggest={when} />
        </>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------ update for the lead provider */

/** A short update the lead provider sees next to their lead - never internal notes. */
export function ProviderUpdateModal({ lead, onClose }) {
  const toast = useToast();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(close) {
    if (busy) return;
    setBusy(true);
    try {
      await sendProviderUpdate(lead.id, message);
      toast("Update sent to the lead provider");
      close();
    } catch (err) {
      toast(err.message || "Could not send the update.", true);
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Update Lead Provider"
      sub="A short note the provider sees on their lead"
      onClose={onClose}
      footer={(close) => (
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button busy={busy} icon={<FiSend />} onClick={() => save(close)}>
            Send Update
          </Button>
        </>
      )}
    >
      <LeadBar lead={lead} />
      <Note tone="warn">The lead provider sees exactly this text, and is notified. Keep internal details out of it.</Note>
      <Field label="Update" required hint={`${message.length}/300`}>
        <textarea className="lm-textarea" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={300} placeholder="e.g. Site visit done - the customer is reviewing our quotation." />
      </Field>
    </Modal>
  );
}

/* ------------------------------------------------------------ edit conversion */

/**
 * Corrects a conversion that is already saved: the conversion date (Managing Director / Personal
 * Assistant only - e.g. a customer converted before the app was in use) and who it counts for (the
 * heads of sales). `conversion` is what getConversion returned. The server checks the same rules.
 */
export function EditConversionModal({ lead, conversion, canDate, canPerson, onClose, onSaved }) {
  const toast = useToast();
  const today = todayYmd();
  const startDate = (conversion.convertedAt || "").slice(0, 10);
  const [date, setDate] = useState(startDate);
  const [person, setPerson] = useState(conversion.creditedTo || "");
  const [people, setPeople] = useState(canPerson ? null : []);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!canPerson) return undefined;
    let alive = true;
    fetchAssignees()
      .then((list) => alive && setPeople(list.filter((p) => String(p.role).toLowerCase() !== "telecaller")))
      .catch((err) => {
        if (!alive) return;
        setPeople([]);
        setError(err.message || "Could not load the sales team.");
      });
    return () => {
      alive = false;
    };
  }, [canPerson]);

  const dateChanged = canDate && date && date !== startDate;
  const personChanged = canPerson && person && person !== (conversion.creditedTo || "");

  async function save(close) {
    if (busy) return;
    if (canDate && (!date || date > today)) return setError("Choose a conversion date - it cannot be in the future.");
    if (!dateChanged && !personChanged) return setError("Nothing has changed.");
    setBusy(true);
    setError("");
    try {
      await updateConversion(lead.id, { convertedOn: dateChanged ? date : undefined, creditTo: personChanged ? person : undefined });
      toast("Conversion updated");
      onSaved?.();
      close();
    } catch (err) {
      setError(err.message || "Could not update the conversion.");
      setBusy(false);
    }
  }

  // The current person stays in the list even if they are no longer on the team list.
  const options = people ? [...people] : [];
  if (conversion.creditedTo && !options.some((p) => p.id === conversion.creditedTo)) {
    options.unshift({ id: conversion.creditedTo, name: conversion.creditedToName || "Current person", role: "" });
  }

  return (
    <Modal
      title="Edit conversion"
      sub={lead.company}
      onClose={onClose}
      footer={(close) => (
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button busy={busy} icon={<FiSave />} onClick={() => save(close)}>
            Save
          </Button>
        </>
      )}
    >
      <LeadBar lead={lead} />
      {canDate && (
        <Field label="Conversion date" required hint="The day the customer really converted. It cannot be in the future.">
          <input className="lm-input" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
        </Field>
      )}
      {canPerson && (
        <Field label="Counts for" required hint="The sales person whose target and Converted count this goes to.">
          {people === null ? (
            <select className="lm-select" disabled>
              <option>Loading…</option>
            </select>
          ) : (
            <select className="lm-select" value={person} onChange={(e) => setPerson(e.target.value)}>
              {!person && <option value="">Select a person</option>}
              {options.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.role ? ` - ${assigneeRole(p.role)}` : ""}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      <Note tone="info">Targets, the Converted count and reports move to the new date and person. The change is kept in the lead&apos;s history.</Note>
      {error && <Note tone="warn">{error}</Note>}
    </Modal>
  );
}
