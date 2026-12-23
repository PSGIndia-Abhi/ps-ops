import { useMemo, useState } from "react";
import { useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import {
  FiCheck, FiClock, FiCalendar, FiMapPin, FiSend,
  FiSun, FiSunrise, FiMoon,
} from "react-icons/fi";
import { MdPestControl, MdCleaningServices } from "react-icons/md";
import { apiFetch, safeJson } from "../api";
import { pestServices, deepCleaningServices } from "../components/CreateBookingModal";
import { formatDate, ymd } from "./portalUtils";
import PortalLoader from "./PortalLoader";
import ServiceMultiSelect from "./ServiceMultiSelect";

// Each outlet gets one service type from the server (outlet.service_type): Brigade Group
// outlets Deep Cleaning, every other client Pest Control. There is no "Both".
const TYPES = [
  { key: "PEST", label: "Pest Control", hint: "Cockroach, rodent, mosquito, termite…", tone: "green", Icon: MdPestControl },
  { key: "DEEP", label: "Deep Cleaning", hint: "Deep cleaning, floor protection, painting…", tone: "blue", Icon: MdCleaningServices },
];
const catalogFor = (t) => (t === "DEEP" ? deepCleaningServices : pestServices);

const SLOTS = [
  { key: "ANY", label: "Any time", Icon: FiClock },
  { key: "MORNING", label: "Morning", Icon: FiSunrise },
  { key: "AFTERNOON", label: "Afternoon", Icon: FiSun },
  { key: "EVENING", label: "Evening", Icon: FiMoon },
];
const SLOT_LABEL = Object.fromEntries(SLOTS.map((s) => [s.key, s.label]));

// Quick date picks; each sets a real date (the system saves one preferred date).
function quickDates() {
  const add = (n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return ymd(d);
  };
  const today = new Date();
  const toMonday = ((8 - today.getDay()) % 7) || 7;
  return [
    { key: "tomorrow", label: "Tomorrow", value: add(1) },
    { key: "in2", label: "In 2 days", value: add(2) },
    { key: "monday", label: "Next Monday", value: add(toMonday) },
  ];
}

export default function PortalRequestService() {
  const navigate = useNavigate();
  const { portal } = useOutletContext();
  const [params] = useSearchParams();
  const outlets = portal.outlets;

  const [siteId, setSiteId] = useState(() => params.get("site") || (outlets.length === 1 ? outlets[0].id : ""));
  const [picked, setPicked] = useState([]);
  const [date, setDate] = useState("");
  const [showPicker, setShowPicker] = useState(false);
  const [slot, setSlot] = useState("ANY");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);
  const [errorField, setErrorField] = useState(null); // "outlet" | "services": marks that box red


  // The outlet decides the service type; before one is chosen, use the type all the
  // client's outlets share (Pest Control if they differ or the server has not said).
  const typeOf = (id) => {
    const o = outlets.find((x) => x.id === id);
    if (o) return o.service_type === "DEEP" ? "DEEP" : "PEST";
    return outlets.length && outlets.every((x) => x.service_type === "DEEP") ? "DEEP" : "PEST";
  };
  const type = typeOf(siteId);
  // Services offered for the outlet's type (the dropdown has its own search box).
  const catalog = useMemo(() => catalogFor(type), [type]);

  function changeOutlet(id) {
    setSiteId(id);
    if (errorField === "outlet") { setErrorField(null); setFormError(null); }
    // Keep only choices that still belong to the new outlet's type.
    const allowed = catalogFor(typeOf(id));
    setPicked((p) => p.filter((s) => allowed.includes(s)));
  }
  const quick = useMemo(() => quickDates(), []);

  async function submit(e) {
    e.preventDefault();
    if (!siteId) {
      setErrorField("outlet");
      return setFormError("Please choose the outlet.");
    }
    if (!picked.length) {
      setErrorField("services");
      return setFormError("Please choose at least one service.");
    }
    setSaving(true);
    setFormError(null);
    setErrorField(null);
    const startedAt = Date.now();
    try {
      const res = await apiFetch("/api/client-portal/service-requests", {
        method: "POST",
        body: JSON.stringify({ site_id: siteId, service_type: type, sub_services: picked, preferred_date: date || null, preferred_slot: slot, notes }),
      });
      const body = await safeJson(res);
      if (!res?.ok) throw new Error(body?.error || "Could not send your request");
      // Keep the loader up a moment so it doesn't just flash, then show the "Request sent" page.
      const wait = 700 - (Date.now() - startedAt);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      navigate("/client/request-service/sent", {
        state: {
          outlet: outlet ? outlet.name || outlet.id : "",
          type: typeInfo.label,
          typeTone: typeInfo.tone,
          services: picked,
          date: date || null,
          slot: SLOT_LABEL[slot],
          notes: notes.trim(),
        },
      });
    } catch (err) {
      setFormError(err.message);
      setSaving(false);
    }
  }

  const outlet = outlets.find((o) => o.id === siteId);
  const typeInfo = TYPES.find((t) => t.key === type);
  const quickPicked = quick.find((q) => q.value === date);

  // Progress steps: done when filled in; the first unfinished one is "current".
  const steps = [
    { label: "Outlet", done: !!siteId },
    { label: "Service type", done: !!type },
    { label: "Services", done: picked.length > 0 },
    { label: "Schedule", done: !!date || slot !== "ANY" },
    { label: "Send", done: false },
  ];
  const current = steps.findIndex((s) => !s.done);

  return (
    <div className="cp-page cp-rq">
      <section className="cp-hero">
        <div>
          <h2>Request a service</h2>
          <p>Tell us what you need and when. Our team will confirm and schedule it.</p>
        </div>
      </section>

      <ol className="cp-rq-steps" aria-label="Progress">
        {steps.map((s, i) => (
          <li key={s.label} className={s.done ? "done" : i === current ? "now" : ""}>
            <span className="cp-rq-step-dot">{s.done ? <FiCheck aria-hidden="true" /> : i + 1}</span>
            <span>{s.label}</span>
          </li>
        ))}
      </ol>

      {saving && (
        <div className="cp-rq-overlay">
          <PortalLoader label="Sending your request…" />
        </div>
      )}

      <div className="cp-rq-layout">
        <form id="cp-rq-form" className="cp-card cp-rq-form" onSubmit={submit}>
          <section className={`cp-rq-sec ${errorField === "outlet" ? "has-error" : ""}`}>
            <h3>1 · Outlet</h3>
            <div className={`cp-rq-outlet ${siteId ? "set" : ""}`}>
              <span className="cp-rq-outlet-pin" aria-hidden="true"><FiMapPin /></span>
              <span className="cp-rq-outlet-text">
                <strong>{outlet ? outlet.name || outlet.id : "Choose the outlet"}</strong>
                <small>{outlet ? outlet.address || outlet.city || "" : "Where should we do the work?"}</small>
              </span>
              {outlets.length > 1 && (
                <label className="cp-rq-outlet-change">
                  <span>{siteId ? "Change" : "Choose"}</span>
                  <select value={siteId} onChange={(e) => changeOutlet(e.target.value)} aria-label="Outlet">
                    <option value="">Choose outlet</option>
                    {outlets.map((o) => <option key={o.id} value={o.id}>{o.name || o.id}{o.city ? ` · ${o.city}` : ""}</option>)}
                  </select>
                </label>
              )}
            </div>
          </section>

          <section className="cp-rq-sec">
            <h3>2 · Service type</h3>
            {/* One tile only: the type this outlet is serviced for (no choice to make). */}
            <div className="cp-rq-types single">
              <div className={`cp-rq-type tone-${typeInfo.tone} active`}>
                <span className="cp-rq-type-check" aria-hidden="true"><FiCheck /></span>
                <span className="cp-rq-type-icon" aria-hidden="true"><typeInfo.Icon /></span>
                <strong>{typeInfo.label}</strong>
                <small>{typeInfo.hint}</small>
              </div>
            </div>
          </section>

          <section className={`cp-rq-sec ${errorField === "services" ? "has-error" : ""}`}>
            <h3>3 · Services <small>{picked.length ? `${picked.length} selected` : "choose one or more"}</small></h3>
            <ServiceMultiSelect
              options={catalog} value={picked} type={type}
              onChange={(next) => {
                setPicked(next);
                if (errorField === "services" && next.length) { setErrorField(null); setFormError(null); }
              }}
            />
            {errorField === "services" && <p className="cp-rq-field-error">Choose at least one service.</p>}
          </section>

          <section className="cp-rq-sec">
            <h3>4 · Schedule <small>optional</small></h3>
            <div className="cp-rq-when">
              <div>
                <span className="cp-rq-label">Preferred date</span>
                <div className="cp-rq-chips">
                  {quick.map((q) => {
                    const on = quickPicked?.key === q.key;
                    return (
                      <button
                        type="button" key={q.key} aria-pressed={on} className={`cp-rq-chip ${on ? "active" : ""}`}
                        onClick={() => { setDate(on ? "" : q.value); setShowPicker(false); }}
                      >
                        {on && <FiCheck aria-hidden="true" />} {q.label}
                      </button>
                    );
                  })}
                  <button
                    type="button" aria-pressed={showPicker || (!!date && !quickPicked)}
                    className={`cp-rq-chip ${showPicker || (date && !quickPicked) ? "active" : ""}`}
                    onClick={() => setShowPicker(true)}
                  >
                    <FiCalendar aria-hidden="true" /> {date && !quickPicked ? formatDate(date) : "Pick a date"}
                  </button>
                </div>
                {(showPicker || (date && !quickPicked)) && (
                  <input className="cp-rq-date" type="date" value={date} min={ymd(new Date())} onChange={(e) => setDate(e.target.value)} aria-label="Preferred date" />
                )}
              </div>
              <div>
                <span className="cp-rq-label">Time of day</span>
                <div className="cp-rq-slots" role="radiogroup" aria-label="Time of day">
                  {SLOTS.map((s) => {
                    const Icon = s.Icon;
                    const on = slot === s.key;
                    return (
                      <button type="button" role="radio" aria-checked={on} key={s.key} className={`cp-rq-slot ${on ? "active" : ""}`} onClick={() => setSlot(s.key)}>
                        <Icon aria-hidden="true" /> {s.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <label className="cp-field cp-rq-notes">Additional notes <small className="cp-muted">optional</small>
              <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} placeholder="Areas to cover, access timings, contact on site…" />
            </label>
          </section>
        </form>

        <aside className="cp-rq-side">
          <section className="cp-card cp-rq-summary" aria-label="Your request">
            <h3>Your request</h3>
            <p>Fills in as you choose</p>
            <div className="cp-rq-kv"><span>Outlet</span><strong>{outlet ? outlet.name || outlet.id : "—"}</strong></div>
            <div className="cp-rq-kv"><span>Type</span><strong className={`tone-${typeInfo.tone}`}>{typeInfo.label}</strong></div>
            <div className="cp-rq-kv"><span>Services</span><strong>{picked.length ? picked.join(", ") : "—"}</strong></div>
            <div className="cp-rq-kv"><span>When</span><strong>{date ? formatDate(date) : "Any date"} · {SLOT_LABEL[slot]}</strong></div>
            <button type="submit" form="cp-rq-form" className="cp-rq-send" disabled={saving}>
              <FiSend aria-hidden="true" /> {saving ? "Sending…" : "Send request"}
            </button>
            {formError && <div className="cp-rq-send-error" role="alert">{formError}</div>}
            <p className="cp-rq-hint">You can cancel it while it’s waiting for our team. <button type="button" className="cp-link cp-rq-view" onClick={() => navigate("/client/requests")}>View my requests →</button></p>
          </section>

        </aside>
      </div>
    </div>
  );
}
