import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FiCheck, FiChevronDown, FiSearch, FiX } from "react-icons/fi";
import {
  MdPestControl, MdPestControlRodent, MdCleaningServices, MdLayers, MdElectricalServices, MdPlumbing, MdFormatPaint,
} from "react-icons/md";
import { GiBugNet, GiBeetleShell, GiAnt, GiBed, GiFly, GiBee, GiSnake, GiGecko, GiHouse, GiWaterDrop, GiSmokeBomb, GiSpray } from "react-icons/gi";

// Icon + colour for a service, picked from words in its name. First match wins.
const VISUALS = [
  { test: /general pest/i, Icon: MdPestControl, tone: "green" },
  { test: /mosquito/i, Icon: GiBugNet, tone: "blue" },
  { test: /cockroach/i, Icon: GiBeetleShell, tone: "orange" },
  { test: /\bant\b/i, Icon: GiAnt, tone: "orange" },
  { test: /bed bug/i, Icon: GiBed, tone: "orange" },
  { test: /\bfly\b/i, Icon: GiFly, tone: "orange" },
  { test: /bee/i, Icon: GiBee, tone: "amber" },
  { test: /rodent/i, Icon: MdPestControlRodent, tone: "violet" },
  { test: /snake/i, Icon: GiSnake, tone: "violet" },
  { test: /lizard/i, Icon: GiGecko, tone: "violet" },
  { test: /termite/i, Icon: GiHouse, tone: "brown" },
  { test: /drainage/i, Icon: GiWaterDrop, tone: "teal" },
  { test: /fumigation/i, Icon: GiSmokeBomb, tone: "slate" },
  { test: /clean|scrub|sticker|debris/i, Icon: MdCleaningServices, tone: "blue" },
  { test: /floor/i, Icon: MdLayers, tone: "teal" },
  { test: /electrical/i, Icon: MdElectricalServices, tone: "amber" },
  { test: /plumbing/i, Icon: MdPlumbing, tone: "teal" },
  { test: /paint/i, Icon: MdFormatPaint, tone: "violet" },
];
const visualFor = (name) => VISUALS.find((v) => v.test.test(name)) || { Icon: GiSpray, tone: "slate" };

// Category tabs, from words in the service name. A tab shows only when it has services;
// anything that matches none goes under "Others".
const CATEGORIES = [
  { key: "general", label: "General", test: /general pest/i },
  { key: "mosquito", label: "Mosquito", test: /mosquito/i },
  { key: "cockroach", label: "Cockroach", test: /cockroach/i },
  { key: "rodent", label: "Rodent", test: /rodent|\brat\b/i },
  { key: "termite", label: "Termite", test: /termite/i },
  { key: "cleaning", label: "Cleaning", test: /clean|scrub|sticker|debris/i },
  { key: "works", label: "Repairs & works", test: /electrical|plumbing|paint|floor/i },
];
const categoryOf = (name) => (CATEGORIES.find((c) => c.test.test(name)) || { key: "others" }).key;

// Services picker: a box on the form (chosen services as green chips) that opens a centred
// popup with search, category tabs, a 3-column grid of tick cards, and a footer with Clear / Done.
// Ticks apply straight away; Done (or ✕ / Esc / clicking outside) just closes the popup.
export default function ServiceMultiSelect({ options, value, onChange, placeholder = "Select services…" }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("all");
  const searchRef = useRef(null);

  const tabs = useMemo(() => {
    const counts = {};
    options.forEach((o) => { const k = categoryOf(o); counts[k] = (counts[k] || 0) + 1; });
    const list = CATEGORIES.filter((c) => counts[c.key]).map((c) => ({ key: c.key, label: c.label, n: counts[c.key] }));
    if (counts.others) list.push({ key: "others", label: "Others", n: counts.others });
    return [{ key: "all", label: "All", n: options.length }, ...list];
  }, [options]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return options.filter((o) => (tab === "all" || categoryOf(o) === tab) && (!q || o.toLowerCase().includes(q)));
  }, [options, query, tab]);

  // While open: Esc closes, and the page behind does not scroll.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const t = setTimeout(() => searchRef.current?.focus({ preventScroll: true }), 80);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      clearTimeout(t);
    };
  }, [open]);

  function openPopup() {
    setQuery("");
    setTab("all");
    setOpen(true);
  }

  function toggle(service) {
    onChange(value.includes(service) ? value.filter((s) => s !== service) : [...value, service]);
  }

  return (
    <div className="cp-sm">
      <button type="button" className={`cp-sm-field ${value.length ? "has-value" : ""}`} onClick={openPopup} aria-haspopup="dialog">
        <span className="cp-sm-field-text">
          {value.length ? `${value.length} service${value.length === 1 ? "" : "s"} selected` : placeholder}
        </span>
        <span className="cp-sm-field-cta">{value.length ? "Change" : "Choose"} <FiChevronDown aria-hidden="true" /></span>
      </button>

      {value.length > 0 && (
        <div className="cp-sm-chips">
          {value.map((s) => {
            const v = visualFor(s);
            return (
              <span key={s} className="cp-sm-chip" title={s}>
                <span className={`cp-sm-chip-icon tone-${v.tone}`} aria-hidden="true"><v.Icon /></span>
                <span className="cp-sm-chip-text">{s}</span>
                <button type="button" aria-label={`Remove ${s}`} onClick={() => toggle(s)}><FiX aria-hidden="true" /></button>
              </span>
            );
          })}
        </div>
      )}

      {open && createPortal(
        <div className="cp-sm-overlay" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="cp-sm-modal" role="dialog" aria-modal="true" aria-labelledby="cp-sm-title">
            <header className="cp-sm-head">
              <div>
                <h3 id="cp-sm-title">Choose services</h3>
                <small>Tick everything you need. You can pick several.</small>
              </div>
              <button type="button" className="cp-sm-close" onClick={() => setOpen(false)} aria-label="Close"><FiX /></button>
            </header>

            <div className="cp-sm-tools">
              <label className="cp-sm-search">
                <FiSearch aria-hidden="true" />
                <input ref={searchRef} type="search" placeholder="Search services…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search services" />
              </label>
              {tabs.length > 2 && (
                <div className="cp-sm-tabs" role="tablist" aria-label="Service categories">
                  {tabs.map((t) => (
                    <button
                      key={t.key} type="button" role="tab" aria-selected={tab === t.key}
                      className={`cp-sm-tab ${tab === t.key ? "active" : ""}`} onClick={() => setTab(t.key)}
                    >
                      {t.label} <span>{t.n}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <ul className="cp-sm-grid" role="listbox" aria-multiselectable="true" aria-label="Services">
              {shown.map((s) => {
                const on = value.includes(s);
                const v = visualFor(s);
                return (
                  <li key={s} role="option" aria-selected={on}>
                    <label className={`cp-sm-card ${on ? "on" : ""}`}>
                      <input type="checkbox" checked={on} onChange={() => toggle(s)} />
                      <span className={`cp-sm-icon tone-${v.tone}`} aria-hidden="true"><v.Icon /></span>
                      <span className="cp-sm-name">{s}</span>
                      <span className="cp-sm-tick" aria-hidden="true"><FiCheck /></span>
                    </label>
                  </li>
                );
              })}
              {shown.length === 0 && <li className="cp-sm-none">No service matches “{query}”.</li>}
            </ul>

            <footer className="cp-sm-foot">
              <div className="cp-sm-foot-info">
                <strong>{value.length} of {options.length} selected</strong>
                {value.length > 0 && (
                  <span className="cp-sm-foot-chips">
                    {value.slice(0, 3).map((s) => <span key={s}>{s}</span>)}
                    {value.length > 3 && <span className="more">+{value.length - 3} more</span>}
                  </span>
                )}
              </div>
              {value.length > 0 && <button type="button" className="cp-sm-clear" onClick={() => onChange([])}>Clear</button>}
              <button type="button" className="cp-sm-done" onClick={() => setOpen(false)}><FiCheck aria-hidden="true" /> Done</button>
            </footer>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
