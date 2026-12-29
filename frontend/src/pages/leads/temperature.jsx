// Hot / Warm / Cold - worked out by the server from the expected closing date and the days kept in
// Pricing Master > Hot / Warm / Cold. While the lead is not converted it cools by itself; a new
// closing date starts it again. Closed leads (converted, lost, not genuine) show none.
// Also here: the "Send quotation" flag on a Hot or Warm lead that has no quotation yet.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FiCheck, FiCheckCircle, FiClock, FiFileText, FiHelpCircle, FiSun, FiX } from "react-icons/fi";
import { dayLabel } from "./format";
import { TEMPERATURE_KEYS, TEMPERATURE_LABEL, getPricingMaster, getTemperatureHistory, needsAgreement, needsQuotation, setLeadTemperature } from "./leadsApi";
import { useToast } from "./hooks";
import { Card } from "./ui";

const Flame = () => (
  <svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true">
    <path d="M12 2.5c.6 3.2 4.8 5.6 4.8 10.4A4.8 4.8 0 0 1 12 17.7a4.8 4.8 0 0 1-4.8-4.8c0-2.2 1.1-3.6 2.2-4.8.3 1.6 1.2 2.6 2.1 3 0-3.1-.4-6 .5-8.6Z" />
    <path d="M8 20.5h8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" fill="none" />
  </svg>
);
const Snow = () => (
  <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <path d="M12 2.5v19M3.8 7.25l16.4 9.5M3.8 16.75l16.4-9.5M9.5 4.2 12 6.5l2.5-2.3M9.5 19.8 12 17.5l2.5 2.3" />
  </svg>
);
// Popups go into the leads page root, not inside the card that opened them (cards clip what overflows).
const popupHost = () => document.querySelector(".lm-root") || document.body;

const ICON = { HOT: <Flame />, WARM: <FiSun />, COLD: <Snow /> };

/** What each one means, in the master's days. */
const meaning = ({ hot_days: hot, cold_days: cold }) => ({
  HOT: { title: `Closing within ${hot} days`, text: "Make the quotation now and close the lead.", next: `Not converted in ${hot} days: turns Warm` },
  WARM: { title: `Closing in ${hot + 1} to ${cold} days`, text: "Make the quotation and keep in touch with the customer.", next: `Not converted in ${cold} days: turns Cold` },
  COLD: { title: `Closing after ${cold} days, or not closed in time`, text: "No quotation can be made for now.", next: "Give a new closing date to open it again" },
});

const day = (ymd) => dayLabel(`${ymd}T12:00:00`);

/** The small coloured tag on a lead row. Nothing when not set. */
export function TemperatureChip({ value }) {
  if (!TEMPERATURE_KEYS.includes(value)) return null;
  return (
    <span className={`lm-temp-chip ${value.toLowerCase()}`} title={`${TEMPERATURE_LABEL[value]} lead`}>
      {ICON[value]}
      {TEMPERATURE_LABEL[value]}
    </span>
  );
}

/**
 * "Temperature History" on the lead page: every Hot / Warm / Cold change, by a person or by itself.
 * Nothing while there is none. `refreshKey` changes when the lead's history grows, which reloads it.
 */
export function TemperatureHistory({ leadId, refreshKey }) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    getTemperatureHistory(leadId)
      .then((list) => alive && (setRows(list), setError("")))
      .catch((err) => alive && setError(err.message || "Could not load the temperature history."));
    return () => {
      alive = false;
    };
  }, [leadId, refreshKey]);
  if (!error && rows.length === 0) return null;
  return (
    <Card flush index={1} className="lm-detail" title="Temperature History">
      {error ? (
        <div className="lm-card-body muted">{error}</div>
      ) : (
        <div className="lm-table-wrap">
          <table className="lm-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>From</th>
                <th>To</th>
                <th>Changed by</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{day(r.on)}</td>
                  <td>{r.from ? <TemperatureChip value={r.from} /> : "-"}</td>
                  <td>{r.to ? <TemperatureChip value={r.to} /> : "Cleared"}</td>
                  <td>{r.by}</td>
                  <td>
                    {r.reason}
                    {r.closingChanged && r.closingDate ? ` (closing ${day(r.closingDate)})` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

const dayMs = 86400000;
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / dayMs);
const localYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * Hot / Warm / Cold in the lead's top card: the coloured chip (click: how it got here and what is
 * next) and a "?" (what the three mean). Nothing on a closed lead or one never marked.
 * `history`: the lead's timeline (its TEMPERATURE entries are the earlier markings).
 */
export function TemperatureBadge({ lead, history = [] }) {
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);
  if (["WON", "LOST", "NOT_GENUINE"].includes(lead.stage)) return null;
  const current = lead.temperature;
  if (!current) return null;
  return (
    <span className="lm-temp-badge">
      <button type="button" className={`lm-temp-chip big ${current.toLowerCase()}`} onClick={() => setOpen(true)} title="See how it got here">
        {ICON[current]}
        {TEMPERATURE_LABEL[current]}
      </button>
      <button type="button" className="lm-temp-q" onClick={() => setHelp(true)} aria-label="What do Hot, Warm and Cold mean?" title="What's this">
        <FiHelpCircle />
      </button>
      <NeedsQuotationChip lead={lead} />
      <SendAgreementChip lead={lead} />
      {open && <TemperatureStory lead={lead} history={history} onClose={() => setOpen(false)} />}
      {help && <TemperatureHelp onClose={() => setHelp(false)} />}
    </span>
  );
}

/** The popup: when it was marked and by whom, when it cooled (or will), and earlier markings. */
function TemperatureStory({ lead, history, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const current = lead.temperature;
  const picked = lead.temperaturePicked || current;
  const pickedOn = lead.temperatureAt ? String(lead.temperatureAt).slice(0, 10) : "";
  const today = localYmd();
  const steps = [];
  if (pickedOn) {
    steps.push({ key: picked, done: true, title: `Became ${TEMPERATURE_LABEL[picked]}`, when: day(pickedOn), sub: lead.temperatureBy ? `By ${lead.temperatureBy}` : "" });
    if (picked === "HOT" && lead.temperatureWarmOn) {
      const warmOn = lead.temperatureWarmOn;
      steps.push({ key: "WARM", done: today >= warmOn, title: today >= warmOn ? "Turned Warm" : "Turns Warm", when: day(warmOn), sub: "Not converted in time" });
    }
    if (picked !== "COLD" && lead.temperatureColdOn) {
      const coldOn = lead.temperatureColdOn;
      steps.push({ key: "COLD", done: today >= coldOn, title: today >= coldOn ? "Turned Cold" : "Turns Cold", when: day(coldOn), sub: "Not converted in time" });
    }
  }
  // Earlier markings (before the one that counts now), newest first.
  const earlier = history
    .filter((a) => a.type === "TEMPERATURE" && (!lead.temperatureAt || new Date(a.at) < new Date(String(lead.temperatureAt).replace(" ", "T")) - 60000))
    .sort((a, b) => new Date(b.at) - new Date(a.at));
  const days = pickedOn ? Math.max(0, daysBetween(pickedOn, today)) : 0;
  return createPortal(
    <div className="lm-temp-help-back" onClick={onClose} role="presentation">
      <div className="lm-temp-help" role="dialog" aria-modal="true" aria-label={`${TEMPERATURE_LABEL[current]} lead`} onClick={(e) => e.stopPropagation()}>
        <div className={`lm-temp-help-top tone-${current.toLowerCase()}`}>
          <button type="button" className="lm-temp-help-x" onClick={onClose} aria-label="Close">
            <FiX />
          </button>
          <small>CUSTOMER INTEREST</small>
          <h3 style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {ICON[current]} {TEMPERATURE_LABEL[current]} lead
          </h3>
          <p>{pickedOn ? `${days === 0 ? "Today it became" : `${days} day${days === 1 ? "" : "s"} since it became`} ${TEMPERATURE_LABEL[picked]}.${lead.closingDate ? ` Expected to close ${day(lead.closingDate)}.` : ""}` : "Marked before the dates were kept."}</p>
        </div>
        <ol className="lm-temp-steps">
          {steps.map((st, i) => (
            <li key={i} className={`${st.key.toLowerCase()}${st.done ? " done" : " next"}`}>
              <span className="lm-temp-step-dot">{st.done ? ICON[st.key] : <FiClock />}</span>
              <div>
                <strong>{st.title}</strong>
                <em>{st.when}</em>
                {!!st.sub && <p>{st.sub}</p>}
              </div>
            </li>
          ))}
        </ol>
        {earlier.length > 0 && (
          <div className="lm-temp-earlier">
            <small>EARLIER</small>
            {earlier.slice(0, 5).map((a) => (
              <p key={a.id}>
                {a.text} <span>· {dateText(a.at)}</span>
              </p>
            ))}
          </div>
        )}
        <p className="lm-temp-help-note">If the lead is converted, it is no longer counted.</p>
        <button type="button" className="lm-temp-help-ok" onClick={onClose}>
          Close
        </button>
      </div>
    </div>,
    popupHost(),
  );
}

const dateText = (at) => {
  const d = new Date(String(at).replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

/** "Send quotation" tag for a Hot lead with no quotation yet. Nothing otherwise. */
export function NeedsQuotationChip({ lead }) {
  if (!needsQuotation(lead)) return null;
  return (
    <span className="lm-temp-chip hot" title="Hot lead with no quotation yet - send the quotation">
      <FiFileText />
      Send quotation
    </span>
  );
}

/** Blinking "Send agreement" tag once the customer has accepted a quotation. Nothing otherwise. */
export function SendAgreementChip({ lead }) {
  if (!needsAgreement(lead)) return null;
  return (
    <span className="lm-temp-chip agree" title="The customer accepted the quotation - send the agreement">
      <FiFileText />
      Send agreement
    </span>
  );
}

/** "What's this" popup: what Hot, Warm and Cold mean, and how they cool. */
function TemperatureHelp({ onClose }) {
  const [days, setDays] = useState({ hot_days: 4, cold_days: 10 });
  useEffect(() => {
    let alive = true;
    getPricingMaster()
      .then((p) => alive && p.temperature && setDays(p.temperature))
      .catch(() => {}); // the usual days are shown
    return () => {
      alive = false;
    };
  }, []);
  const MEANING = meaning(days);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="lm-temp-help-back" onClick={onClose} role="presentation">
      <div className="lm-temp-help" role="dialog" aria-modal="true" aria-label="Hot, Warm or Cold" onClick={(e) => e.stopPropagation()}>
        <div className="lm-temp-help-top">
          <button type="button" className="lm-temp-help-x" onClick={onClose} aria-label="Close">
            <FiX />
          </button>
          <small>CUSTOMER INTEREST</small>
          <h3>Hot, Warm or Cold?</h3>
          <p>It comes from the expected closing date. If the lead is not converted, it cools down by itself.</p>
        </div>
        <div className="lm-temp-help-body">
          {TEMPERATURE_KEYS.map((k) => (
            <div key={k} className={`lm-temp-help-item ${k.toLowerCase()}`}>
              <span className="lm-temp-help-icon">{ICON[k]}</span>
              <div>
                <strong>{TEMPERATURE_LABEL[k]}</strong>
                <em>{MEANING[k].title}</em>
                <p>{MEANING[k].text}</p>
                <span className="lm-temp-help-next">{MEANING[k].next}</span>
              </div>
            </div>
          ))}
        </div>
        <p className="lm-temp-help-note">A new closing date starts the days again. Not interested: mark the lead as lost and it is closed.</p>
        <button type="button" className="lm-temp-help-ok" onClick={onClose}>
          Got it
        </button>
      </div>
    </div>,
    popupHost(),
  );
}

/** The line under the cards: when it was marked, and when it cools next. */
function statusLine(lead) {
  const current = lead.temperature;
  if (!current) return "";
  const picked = lead.temperaturePicked;
  const on = lead.temperatureAt ? day(lead.temperatureAt.slice(0, 10)) : "";
  const by = lead.temperatureBy ? ` by ${lead.temperatureBy}` : "";
  const parts = [];
  parts.push(picked && picked !== current ? `Marked ${TEMPERATURE_LABEL[picked]}${by}${on ? ` on ${on}` : ""}, not converted - now ${TEMPERATURE_LABEL[current]}` : `${TEMPERATURE_LABEL[current]} since ${on || "-"}${by}`);
  if (lead.temperatureChangesOn) parts.push(`turns ${current === "HOT" ? "Warm" : "Cold"} on ${day(lead.temperatureChangesOn)} if not converted`);
  return parts.join(" · ");
}

/**
 * The three cards on the lead page. Clicking one marks it (and starts its days again); someone who
 * may not set it only sees the current one. Hidden on closed leads.
 */
export function TemperaturePicker({ lead, canSet }) {
  const toast = useToast();
  const [saving, setSaving] = useState("");
  const [saved, setSaved] = useState(false);
  const [help, setHelp] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (["WON", "LOST", "NOT_GENUINE"].includes(lead.stage)) return null;
  const current = lead.temperature;
  if (!canSet && !current) return null;

  const save = async (key) => {
    setSaving(key || "clear");
    setSaved(false);
    try {
      await setLeadTemperature(lead.id, key);
      setSaved(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setSaved(false), 2200);
    } catch (err) {
      toast(err.message || "Could not save Hot / Warm / Cold.", true);
    } finally {
      setSaving("");
    }
  };

  const line = statusLine(lead);

  return (
    <div className="lm-temp">
      <div className="lm-temp-head">
        <span className="lm-temp-overline">Customer interest</span>
        <button type="button" className="lm-temp-what" onClick={() => setHelp(true)}>
          <FiHelpCircle /> What&apos;s this
        </button>
      </div>
      <div className="lm-temp-options" role="radiogroup" aria-label="Hot, warm or cold">
        {TEMPERATURE_KEYS.filter((k) => canSet || k === current).map((key) => {
          const on = current === key;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={on}
              className={`lm-temp-btn ${key.toLowerCase()}${on ? " on" : ""}${saving && saving !== key ? " dim" : ""}${canSet ? "" : " static"}`}
              disabled={!!saving}
              onClick={canSet ? () => save(key) : undefined}
              title={canSet ? (on ? `Mark ${TEMPERATURE_LABEL[key]} again - starts the days again` : `Mark ${TEMPERATURE_LABEL[key]}`) : undefined}
            >
              <span className="lm-temp-ico">{saving === key ? <span className="lm-temp-spin" /> : ICON[key]}</span>
              <span className="lm-temp-name">{TEMPERATURE_LABEL[key]}</span>
              {on && <FiCheck className="lm-temp-tick" />}
            </button>
          );
        })}
      </div>
      <div className="lm-temp-foot">
        <small>
          {line || (canSet ? "Not marked yet" : "")}
          {canSet && current && (
            <>
              {" · "}
              <button type="button" className="lm-link" onClick={() => save(null)} disabled={!!saving} style={{ border: 0, background: "none", padding: 0, color: "var(--lm-primary)", cursor: "pointer", font: "inherit" }}>
                Clear
              </button>
            </>
          )}
        </small>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <NeedsQuotationChip lead={lead} />
          <SendAgreementChip lead={lead} />
          <span className={`lm-temp-saved${saved ? " show" : ""}`} aria-live="polite">
            <FiCheckCircle /> Saved
          </span>
        </span>
      </div>
      {help && <TemperatureHelp onClose={() => setHelp(false)} />}
    </div>
  );
}
