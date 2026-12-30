import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineCheck, HiOutlineChevronDown, HiOutlineMagnifyingGlass } from "react-icons/hi2";
import "./FilterSelect.css";

// A filter dropdown in place of a plain <select>: a rounded button with a small label ("Role")
// and the chosen value; the list opens right under it, at most ~8 rows tall, with an optional
// search box for long lists. ↑ ↓ Enter pick, Esc or a click outside closes.
// Same look as the Service cards filters (pages/serviceCards/ServiceCards.jsx).
//   options: [{ value, label, hint?, disabled? }] - hint: a second, smaller line, searched too.
// floating: the list opens above everything (its own layer on the page) instead of inside the
//   parent - for dialogs, forms and tables, where a scrolling parent would cut it off.
// block: as wide as its field (forms). id / ariaLabel / disabled / autoFocus go on the button.
// multiple: every row gets a checkbox and several can be ticked; value / onChange use an array of
//   the ticked values. Nothing ticked = no filter (everything shows). The first option (value "",
//   e.g. "All companies") ticks every row, and clicking it again unticks them all; any single row
//   can be ticked / unticked. The list stays open while ticking. countLabel(n) is the button text
//   when more than one is ticked.
export default function FilterSelect({
  label, value, options, onChange, searchable = false, searchPlaceholder = "Search…", className = "",
  multiple = false, countLabel = (n) => `${n} selected`,
  floating = false, block = false, id, ariaLabel, disabled = false, autoFocus = false,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const wrapRef = useRef(null);
  const listRef = useRef(null);
  const searchRef = useRef(null);
  const buttonRef = useRef(null);
  const popRef = useRef(null);
  const [place, setPlace] = useState(null); // floating: where the list sits on the screen

  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((o) => `${o.label} ${o.hint || ""}`.toLowerCase().includes(q)) : options;
  const current = options.find((o) => o.value === value) || options[0];
  // multiple: the ticked values (an older single value is read as one tick).
  const picked = multiple ? (Array.isArray(value) ? value : value ? [value] : []) : [];
  const allValues = multiple ? options.filter((o) => o.value !== "").map((o) => o.value) : [];
  const allOn = allValues.length > 0 && allValues.every((v) => picked.includes(v));
  const isOn = (o) => (multiple ? (o.value === "" ? allOn : picked.includes(o.value)) : o.value === value);
  const buttonText = !multiple
    ? current?.label
    : allOn || picked.length === 0
      ? options[0]?.label
      : picked.length === 1
        ? options.find((o) => o.value === picked[0])?.label || countLabel(1)
        : countLabel(picked.length);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => wrapRef.current && !wrapRef.current.contains(e.target) && !popRef.current?.contains(e.target) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // floating: under the button, or above it when there is more room there; follows scrolling.
  useLayoutEffect(() => {
    if (!open || !floating) return undefined;
    const update = () => {
      const r = buttonRef.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 14;
      const above = r.top - 14;
      const up = below < 260 && above > below;
      const width = Math.min(Math.max(r.width, 260), window.innerWidth - 16);
      setPlace({
        left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
        width,
        ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }),
        "--fsel-room": `${Math.max(120, Math.min(296, (up ? above : below) - (searchable ? 56 : 8)))}px`,
      });
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open, floating, searchable]);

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
    if (o.disabled) return;
    if (multiple) {
      // "All" ticks every row, or unticks them all when every row is ticked. Any other row is
      // ticked / unticked on its own. The list stays open.
      if (o.value === "") {
        onChange(allOn ? [] : allValues);
        return;
      }
      onChange(picked.includes(o.value) ? picked.filter((v) => v !== o.value) : [...picked, o.value]);
      return;
    }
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

  const pop = open && (
    <div className={`fsel-pop ${floating ? "fsel-floating" : ""}`} ref={popRef} style={floating ? place || { visibility: "hidden" } : undefined}>
      {searchable && (
        <div className="fsel-search">
          <HiOutlineMagnifyingGlass aria-hidden="true" />
          <input
            ref={searchRef}
            value={query}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
          />
        </div>
      )}
      <ul className="fsel-list" role="listbox" aria-multiselectable={multiple || undefined} ref={listRef}>
        {shown.length === 0 && <li className="fsel-empty">Nothing matches “{query.trim()}”.</li>}
        {shown.map((o, i) => (
          <li
            key={o.value || "__all"}
            role="option"
            aria-selected={isOn(o)}
            aria-disabled={o.disabled || undefined}
            className={`${isOn(o) ? "selected" : ""} ${i === active ? "active" : ""} ${multiple ? "fsel-multi" : ""} ${o.disabled ? "fsel-off" : ""}`}
            onMouseEnter={() => setActive(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(o)}
          >
            {multiple && <input type="checkbox" className="fsel-check" checked={isOn(o)} readOnly tabIndex={-1} aria-hidden="true" />}
            <span>{o.label}{o.hint && <small className="fsel-hint">{o.hint}</small>}</span>
            {!multiple && o.value === value && <HiOutlineCheck aria-hidden="true" />}
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <div className={`fsel ${block ? "fsel-block" : ""} ${open ? "open" : ""} ${className}`} ref={wrapRef} onKeyDown={onKey}>
      <button
        type="button"
        ref={buttonRef}
        className="fsel-btn"
        id={id}
        disabled={disabled}
        autoFocus={autoFocus}
        aria-label={ariaLabel ? `${ariaLabel}: ${buttonText || ""}` : undefined}
        onClick={() => (open ? setOpen(false) : openList())}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        {label && <span className="fsel-label">{label}</span>}
        <b title={buttonText}>{buttonText}</b>
        <HiOutlineChevronDown className="fsel-caret" aria-hidden="true" />
      </button>
      {floating && pop ? createPortal(pop, document.body) : pop}
    </div>
  );
}
