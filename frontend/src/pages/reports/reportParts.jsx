// Shared pieces for the report pages (Service Coordinator, Feedback, …).
import { kpiLink } from "./kpiLink";
import { useEffect, useRef, useState } from "react";
import { FiCalendar, FiCheck, FiChevronDown, FiDownload, FiFileText, FiFilter, FiGrid, FiSearch, FiUsers, FiX } from "react-icons/fi";
import { downloadReport, thisMonth, todayYmd } from "./reportUtils";

/**
 * The period filter every report shares: Month | Date range, then a month box or From / To dates.
 * period: the object from usePeriod() (reportUtils).
 */
export function PeriodPicker({ period }) {
  const today = todayYmd();
  return (
    <>
      <div className="rp-tabs tk-seg" role="tablist" aria-label="Period">
        <button type="button" role="tab" aria-selected={period.mode === "month"} className={period.mode === "month" ? "on" : ""} onClick={() => period.setMode("month")}>Month</button>
        <button type="button" role="tab" aria-selected={period.mode === "range"} className={period.mode === "range" ? "on" : ""} onClick={() => period.setMode("range")}>Date range</button>
      </div>
      {period.mode === "month" ? (
        <label className="rp-month">
          <FiCalendar aria-hidden="true" />
          <input type="month" value={period.month} max={thisMonth()} aria-label="Month" onChange={(e) => e.target.value && period.setMonth(e.target.value)} />
        </label>
      ) : (
        <>
          <label className="rp-month"><span>From</span>
            <input type="date" value={period.rangeFrom} max={period.rangeTo} aria-label="From" onChange={(e) => e.target.value && period.setFrom(e.target.value)} />
          </label>
          <label className="rp-month"><span>To</span>
            <input type="date" value={period.rangeTo} min={period.rangeFrom} max={today} aria-label="To" onChange={(e) => e.target.value && period.setTo(e.target.value)} />
          </label>
        </>
      )}
    </>
  );
}

/**
 * The report download: a caption ("Full report" / the tab's name) and an Excel and a PDF button.
 * onDownload(format) - "xlsx" or "pdf" - returns a promise; its error shows under the buttons.
 */
export function DownloadButtons({ label = "Full report", onDownload, disabled = false }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  async function run(format) {
    setBusy(format);
    setError("");
    try {
      await onDownload(format);
    } catch (err) {
      setError(err.message || "Could not download the report");
    } finally {
      setBusy("");
    }
  }
  return (
    <span className="rp-export">
      <span className="rp-dl" role="group" aria-label={`Download ${label}`}>
        <span className="rp-dl-label"><FiDownload aria-hidden="true" /> {label}</span>
        <button type="button" className="rp-dl-btn xlsx" onClick={() => run("xlsx")} disabled={disabled || Boolean(busy)} title={`Download ${label} as Excel`}>
          <FiGrid aria-hidden="true" /> {busy === "xlsx" ? "Preparing…" : "Excel"}
        </button>
        <button type="button" className="rp-dl-btn pdf" onClick={() => run("pdf")} disabled={disabled || Boolean(busy)} title={`Download ${label} as PDF`}>
          <FiFileText aria-hidden="true" /> {busy === "pdf" ? "Preparing…" : "PDF"}
        </button>
      </span>
      {error && <small role="alert">{error}</small>}
    </span>
  );
}

/**
 * Excel / PDF download for a period's report (period: from usePeriod()).
 * sheet: download only that tab's sheet; none = the full report with every sheet.
 */
export function ExportButton({ path, period, name, userId = null, sheet = null }) {
  return (
    <DownloadButtons label={sheet || "Full report"}
      onDownload={(format) => downloadReport(path, period, `${name} - ${period.label}${sheet ? ` - ${sheet}` : ""}.${format}`, userId, sheet, format)} />
  );
}

/** A labelled horizontal bar list: [{ label, value, tone?, sub? }] scaled to the largest value. */
export function BarList({ rows, total, empty = "Nothing yet" }) {
  const max = Math.max(...rows.map((r) => r.value), 0);
  if (!max) return <div className="fd-empty">{empty}</div>;
  return (
    <ul className="fd-bars">
      {rows.map((r) => (
        <li key={r.label}>
          <span className="fd-bar-label" title={r.label}>{r.label}</span>
          <span className="fd-bar-track"><i className={r.tone || ""} style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span className="fd-bar-val">{r.text ?? r.value}{total ? <small>{Math.round((r.value * 100) / total)}%</small> : null}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A dashboard card with a title, an optional icon badge (icon + tone), a note on the right and
 * optional footer actions: actions = [{ label, onClick, primary? }] ("View more", "Open list", …).
 */
export function Card({ id, title, sub, icon: Icon = null, tone = "blue", className = "", actions = [], children }) {
  const shown = actions.filter(Boolean);
  return (
    <section id={id} className={`fd-card ${className}`}>
      <div className="fd-card-head">
        <h3>
          {Icon && <span className={`fd-card-ico ${tone}`} aria-hidden="true"><Icon /></span>}
          {title}
        </h3>
        {sub && <span>{sub}</span>}
      </div>
      {children}
      {shown.length > 0 && (
        <div className="fd-card-foot">
          {shown.map((a) => (
            <button key={a.label} type="button" className={`fd-more ${a.primary ? "primary" : ""}`} onClick={a.onClick} aria-expanded={a.expanded}>
              {a.label} <span aria-hidden="true">{a.expanded === undefined ? "→" : a.expanded ? "▴" : "▾"}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * "Whose activity" picker for the admin reports: everyone (empty value) or one person.
 * people = [{ id, name }] from the report; onChange(id | null).
 */
/**
 * A summary tile: colored icon badge, label, big value, a note and (optional) a slim bar for the
 * value's share of a total, with the % in a chip. tone: blue | teal | rose | green | amber | violet.
 */
// `onClick`: the tile opens the list behind its number (a report tab).
export function StatTile({ tone = "blue", icon: Icon, label, value, note, share = null, onClick = null }) {
  const p = share === null || share === undefined ? null : Math.max(0, Math.min(Math.round(share), 100));
  return (
    <div className={`rp-tile ${tone}${onClick ? " rp-tile-link" : ""}`} {...(onClick ? kpiLink(onClick, label.toLowerCase()) : {})}>
      <div className="rp-tile-top">
        {Icon && <span className="rp-tile-ico" aria-hidden="true"><Icon /></span>}
        <span className="rp-tile-label">{label}</span>
        {p !== null && <span className="rp-tile-pct">{p}%</span>}
      </div>
      <b className="rp-tile-value">{value}</b>
      {p !== null && (
        <span className="rp-tile-bar" role="img" aria-label={`${p}%`}><i style={{ width: `${p}%` }} /></span>
      )}
      {note && <em className="rp-tile-note">{note}</em>}
    </div>
  );
}

// Colour dots for known filter values (statuses, results, priorities, SOS states).
const FILTER_DOT = {
  DONE: "#16a34a", TO_CALL: "#2563eb", NOT_ANSWERED: "#d97706", FORM_SENT: "#7c3aed", FORM_RECEIVED: "#0d9488", WRONG_NUMBER: "#e11d48",
  GOOD: "#16a34a", ISSUE: "#e11d48", NO_RESPONSE: "#64748b",
  ACTION_PENDING: "#d97706", CLOSED: "#16a34a",
  VERY_HIGH: "#e11d48", HIGH: "#d97706", MEDIUM: "#2563eb", LOW: "#0d9488",
  SUBMITTED: "#16a34a", DRAFT: "#d97706", NOT_STARTED: "#94a3b8",
  ENDED: "#e11d48", PAUSED: "#d97706", NONE: "#cbd5e1",
};

/**
 * A filter dropdown for the report tabs: a chip (label + current value) that opens a menu.
 * "" = all. options = [[value, label]]. Ticks the chosen one, colour dots for known statuses,
 * a search box when there are many options, ✕ to clear just this filter. Keyboard: ↑ ↓ Enter Esc.
 */
export function FilterSelect({ label, value, onChange, options, allLabel = "All" }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const current = options.find(([v]) => v === value);
  const term = q.trim().toLowerCase();
  const list = [["", allLabel], ...options.filter(([, l]) => !term || String(l).toLowerCase().includes(term))];
  const searchable = options.length > 8;

  function pick(v) {
    onChange(v);
    setOpen(false);
    setQ("");
  }
  function onKey(e) {
    if (e.key === "Escape") { setOpen(false); return; }
    if (!open && (e.key === "ArrowDown" || e.key === "Enter")) { e.preventDefault(); setOpen(true); setActive(0); return; }
    if (!open) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(i + 1, list.length - 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    if (e.key === "Enter") { e.preventDefault(); pick(list[active][0]); }
  }

  return (
    <div className={`rp-fs ${value ? "on" : ""} ${open ? "open" : ""}`} ref={ref} onKeyDown={onKey}>
      <button type="button" className="rp-fs-btn" aria-haspopup="listbox" aria-expanded={open}
        onClick={() => { setOpen((o) => !o); setActive(0); }}>
        <span className="rp-fs-label">{label}</span>
        <span className="rp-fs-value">
          {current && FILTER_DOT[current[0]] && <i className="rp-fs-dot" style={{ background: FILTER_DOT[current[0]] }} />}
          {current ? current[1] : allLabel}
        </span>
        <FiChevronDown className="rp-fs-chev" aria-hidden="true" />
      </button>
      {value && (
        <button type="button" className="rp-fs-x" onClick={() => onChange("")} aria-label={`Clear ${label}`} title={`Clear ${label}`}>
          <FiX />
        </button>
      )}

      {open && (
        <div className="rp-fs-pop" role="listbox" aria-label={label}>
          <div className="rp-fs-pop-head">{label}</div>
          {searchable && (
            <div className="rp-pp-search">
              <FiSearch aria-hidden="true" />
              <input value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }} placeholder={`Search ${label.toLowerCase()}…`} aria-label={`Search ${label}`} autoFocus />
            </div>
          )}
          <div className="rp-fs-list">
            {list.map(([v, l], i) => {
              const selected = v === value;
              return (
                <button key={v || "all"} type="button" role="option" aria-selected={selected}
                  className={`rp-fs-opt ${selected ? "on" : ""} ${i === active ? "active" : ""} ${v ? "" : "all"}`}
                  onMouseEnter={() => setActive(i)} onClick={() => pick(v)}>
                  {v ? <i className="rp-fs-dot" style={{ background: FILTER_DOT[v] || "#94a3b8" }} /> : <FiFilter className="rp-fs-all-ico" aria-hidden="true" />}
                  <span>{l}</span>
                  {selected && <FiCheck className="rp-pp-tick" aria-hidden="true" />}
                </button>
              );
            })}
            {list.length === 1 && term && <div className="rp-pp-empty">No match for “{q}”</div>}
          </div>
        </div>
      )}
    </div>
  );
}

/** The filter bar under the toolbar: the dropdowns, how many rows match, and "Clear filters". */
export function FilterBar({ children, shown, total, active, onClear, noun = "rows" }) {
  return (
    <div className="rp-filters">
      <span className="rp-filters-ico" aria-hidden="true"><FiFilter /></span>
      {children}
      <span className="rp-filters-count">{active ? `${shown} of ${total} ${noun}` : `${total} ${noun}`}</span>
      {active && <button type="button" className="rp-filters-clear" onClick={onClear}><FiX aria-hidden="true" /> Clear filters</button>}
    </div>
  );
}

const AVATAR_TONES = ["#2563eb", "#0d9488", "#7c3aed", "#db2777", "#d97706", "#0891b2", "#4f46e5", "#16a34a"];
const personInitials = (n) => String(n || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("") || "?";
const toneOf = (id) => AVATAR_TONES[Math.abs(Number(id) || 0) % AVATAR_TONES.length];

function PersonAvatar({ person, size = 32 }) {
  if (!person) {
    return <span className="rp-pp-av all" style={{ width: size, height: size }} aria-hidden="true"><FiUsers /></span>;
  }
  return (
    <span className="rp-pp-av" style={{ width: size, height: size, background: toneOf(person.id) }} aria-hidden="true">
      {personInitials(person.name)}
    </span>
  );
}

export function PersonPicker({ people = [], value, onChange, allLabel }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const current = people.find((p) => p.id === value) || null;
  const term = q.trim().toLowerCase();
  const options = [null, ...people.filter((p) => !term || p.name.toLowerCase().includes(term))];

  function pick(p) {
    onChange(p ? p.id : null);
    setOpen(false);
    setQ("");
  }
  function onKey(e) {
    if (e.key === "Escape") { setOpen(false); return; }
    if (!open && (e.key === "ArrowDown" || e.key === "Enter")) { e.preventDefault(); setOpen(true); setActive(0); return; }
    if (!open) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(i + 1, options.length - 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    if (e.key === "Enter") { e.preventDefault(); pick(options[active]); }
  }

  return (
    <div className="rp-pp" ref={ref} onKeyDown={onKey}>
      <button type="button" className={`rp-pp-btn ${open ? "open" : ""} ${current ? "picked" : ""}`} aria-haspopup="listbox" aria-expanded={open}
        onClick={() => { setOpen((o) => !o); setActive(0); }}>
        <PersonAvatar person={current} size={26} />
        <span className="rp-pp-text" title={current ? "Showing their activity only" : "Everyone's activity"}>
          <b>{current ? current.name : allLabel}</b>
        </span>
        <FiChevronDown className="rp-pp-chev" aria-hidden="true" />
      </button>

      {open && (
        <div className="rp-pp-pop" role="listbox" aria-label="Whose activity">
          {people.length > 6 && (
            <div className="rp-pp-search">
              <FiSearch aria-hidden="true" />
              <input value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }} placeholder="Search a person…" aria-label="Search people" autoFocus />
            </div>
          )}
          <div className="rp-pp-list">
            {options.map((p, i) => {
              const selected = p ? p.id === value : !value;
              return (
                <button key={p ? p.id : "all"} type="button" role="option" aria-selected={selected}
                  className={`rp-pp-opt ${selected ? "on" : ""} ${i === active ? "active" : ""}`}
                  onMouseEnter={() => setActive(i)} onClick={() => pick(p)}>
                  <PersonAvatar person={p} size={34} />
                  <span className="rp-pp-text">
                    <b>{p ? p.name : allLabel}</b>
                    <small>{p ? "Their activity" : `Everyone · ${people.length} ${people.length === 1 ? "person" : "people"}`}</small>
                  </span>
                  {selected && <FiCheck className="rp-pp-tick" aria-hidden="true" />}
                </button>
              );
            })}
            {!people.length && <div className="rp-pp-empty">No one to choose yet. Refresh if the server was just updated.</div>}
            {people.length > 0 && options.length === 1 && <div className="rp-pp-empty">No one matches “{q}”</div>}
          </div>
        </div>
      )}
    </div>
  );
}

export function People({ list, empty = "Not assigned" }) {
  if (!list?.length) return <span className="rp-muted">{empty}</span>;
  return <span className="rp-chips">{list.map((n) => <span key={n} className="rp-chip">{n}</span>)}</span>;
}

export function Pill({ map, value }) {
  const [label, tone] = map[value] || [value || "—", "muted"];
  return <span className={`rp-pill ${tone}`}>{label}</span>;
}

export function Table({ head, rows, num = [], empty }) {
  if (!rows.length) return <div className="rp-empty">{empty}</div>;
  return (
    <div className="rp-table-wrap">
      <table className="rp-table">
        <thead>
          <tr>{head.map((h, i) => <th key={h} className={num.includes(i) ? "num" : ""}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((cells, r) => (
            <tr key={r}>{cells.map((c, i) => <td key={i} className={num.includes(i) ? "num" : ""}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
