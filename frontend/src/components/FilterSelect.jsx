import { useEffect, useRef, useState } from "react";
import { HiOutlineCheck, HiOutlineChevronDown, HiOutlineMagnifyingGlass } from "react-icons/hi2";
import "./FilterSelect.css";

// A filter dropdown in place of a plain <select>: a rounded button with a small label ("Role")
// and the chosen value; the list opens right under it, at most ~8 rows tall, with an optional
// search box for long lists. ↑ ↓ Enter pick, Esc or a click outside closes.
// Same look as the Service cards filters (pages/serviceCards/ServiceCards.jsx).
//   options: [{ value, label }]
export default function FilterSelect({ label, value, options, onChange, searchable = false, searchPlaceholder = "Search…", className = "" }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const wrapRef = useRef(null);
  const listRef = useRef(null);
  const searchRef = useRef(null);
  const buttonRef = useRef(null);

  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  const current = options.find((o) => o.value === value) || options[0];

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => wrapRef.current && !wrapRef.current.contains(e.target) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // Keep the highlighted row in view while moving with the arrow keys.
  useEffect(() => {
    if (open) listRef.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  function openList() {
    setQuery("");
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
    if (searchable) setTimeout(() => searchRef.current?.focus(), 0);
  }

  function pick(o) {
    onChange(o.value);
    setOpen(false);
    buttonRef.current?.focus();
  }

  function onKey(e) {
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openList();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, shown.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (shown[active]) pick(shown[active]);
    }
  }

  return (
    <div className={`fsel ${open ? "open" : ""} ${className}`} ref={wrapRef} onKeyDown={onKey}>
      <button
        type="button"
        ref={buttonRef}
        className="fsel-btn"
        onClick={() => (open ? setOpen(false) : openList())}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        {label && <span className="fsel-label">{label}</span>}
        <b title={current?.label}>{current?.label}</b>
        <HiOutlineChevronDown className="fsel-caret" aria-hidden="true" />
      </button>
      {open && (
        <div className="fsel-pop">
          {searchable && (
            <div className="fsel-search">
              <HiOutlineMagnifyingGlass aria-hidden="true" />
              <input
                ref={searchRef}
                value={query}
                placeholder={searchPlaceholder}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
              />
            </div>
          )}
          <ul className="fsel-list" role="listbox" ref={listRef}>
            {shown.length === 0 && <li className="fsel-empty">Nothing matches “{query.trim()}”.</li>}
            {shown.map((o, i) => (
              <li
                key={o.value || "__all"}
                role="option"
                aria-selected={o.value === value}
                className={`${o.value === value ? "selected" : ""} ${i === active ? "active" : ""}`}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(o)}
              >
                <span>{o.label}</span>
                {o.value === value && <HiOutlineCheck aria-hidden="true" />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
