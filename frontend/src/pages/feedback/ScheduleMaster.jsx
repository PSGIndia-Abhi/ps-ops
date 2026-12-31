import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FEEDBACK_HOME } from "./access";
import { FiAlertCircle, FiBell, FiCalendar, FiCheckCircle, FiMapPin, FiPhoneCall, FiCheck, FiChevronDown, FiEdit2, FiPlus, FiRefreshCw, FiRepeat, FiSearch, FiTool, FiTrash2, FiX, FiXCircle } from "react-icons/fi";
import { deleteSchedule, formatDay, getScheduleOptions, getSchedules, saveSchedule } from "./feedbackApi";
import { Card, Chip, Empty, ErrorBox, Loading, Modal, PageHead, Segmented, Switch, Toast } from "./ui";

// Feedback Desk › Masters › Call schedule (admin, service coordinators, operations managers): which
// customers and sites get feedback calls, and how often. Sites without a schedule get no calls.
//   Every few days      a call every 7 / 15 / 30... days
//   Dates of the month  a call on the 1st (and 15th...) of every month
//   After each service  a call the day after each service - optionally only the first N services (a
//                       new customer's first 3), then every N days or no more calls.
// A site's own schedule wins over its customer's (all sites) schedule. Several customers and sites
// can be picked at once: each gets its own schedule.

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const ordinal = (n) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const listText = (items) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0] || "?");

const MODES = [
  { value: "EVERY_N_DAYS", label: "Every few days", hint: "Every 7, 15 or 30 days", icon: FiRepeat },
  { value: "MONTH_DAYS", label: "Dates of the month", hint: "e.g. the 1st of every month", icon: FiCalendar },
  { value: "AFTER_EACH_SERVICE", label: "After each service", hint: "The day after a service", icon: FiTool },
];

const EMPTY = {
  targets: [], // [{ company_id, site_id }] - site_id null = all the customer's sites; [{ group_id }] = a group's head
  modes: ["EVERY_N_DAYS"], // one or more ways of calling - each becomes its own schedule
  every_days: "7",
  month_days: [1],
  limit_first: false,
  first_services: "3",
  then: "every", // after the first N services: "every" N days, or "stop"
  then_every_days: "15",
  service_types: [],
  start_date: todayIso(),
  end_date: "",
  note: "",
  is_active: true,
};

// Who a schedule is for, as a picker target: a group's head, a customer (all sites) or one site.
const targetOf = (s) => (s.group ? { group_id: s.group.id } : { company_id: s.customer.id, site_id: s.site?.id || null });

function formOf(s) {
  if (!s) return { ...EMPTY, start_date: todayIso() };
  return {
    targets: [targetOf(s)],
    modes: [s.mode],
    every_days: String(s.every_days || 7),
    month_days: s.month_days?.length ? s.month_days : [1],
    limit_first: Boolean(s.first_services),
    first_services: String(s.first_services || 3),
    then: s.then_every_days ? "every" : s.first_services ? "stop" : "every",
    then_every_days: String(s.then_every_days || 15),
    service_types: s.service_types || [],
    start_date: s.start_date,
    end_date: s.end_date || "",
    note: s.note || "",
    is_active: s.is_active,
  };
}

const addDaysIso = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

// Does a "days of the month" rule call on this day? A day past the month's end is its last day.
function onMonthDayIso(iso, days) {
  const d = Number(iso.slice(8, 10));
  const last = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).getUTCDate();
  return (days || []).some((x) => Math.min(Number(x), last) === d);
}

// The next call of an ended schedule by its old frequency, never before today: the last call + every
// N days (moved on by N days at a time while it is in the past), or the next of its days of the month
// after the last call. null when it can't be worked out (no call yet, or "after each service").
function nextCallByFrequency(s) {
  const today = todayIso();
  if (!s.last_due_date) return null;
  if (s.mode === "EVERY_N_DAYS" && Number(s.every_days) > 0) {
    const n = Number(s.every_days);
    let d = addDaysIso(s.last_due_date, n);
    while (d < today) d = addDaysIso(d, n);
    return d;
  }
  if (s.mode === "MONTH_DAYS" && s.month_days?.length) {
    let d = [addDaysIso(s.last_due_date, 1), today].sort().at(-1);
    for (let i = 0; i < 62; i += 1, d = addDaysIso(d, 1)) if (onMonthDayIso(d, s.month_days)) return d;
  }
  return null;
}

// Scheduling an ended schedule again: the same rule for the same length of time, starting on the next
// call by the old frequency (last call + its frequency); else the day after it ended, or today if later.
// Both dates can be changed in the form.
function renewForm(s) {
  const f = formOf(s);
  const from = nextCallByFrequency(s) || [addDaysIso(s.end_date, 1), todayIso()].sort().at(-1);
  return { ...f, start_date: from, end_date: addDaysIso(from, Math.max(1, daysBetween(s.start_date, s.end_date))), is_active: true };
}

// One rule per ticked way of calling.
function ruleOf(f, mode) {
  const after = mode === "AFTER_EACH_SERVICE";
  return {
    mode,
    every_days: mode === "EVERY_N_DAYS" ? Number(f.every_days) : null,
    month_days: mode === "MONTH_DAYS" ? f.month_days : null,
    first_services: after && f.limit_first ? Number(f.first_services) : null,
    then_every_days: after && f.limit_first && f.then === "every" ? Number(f.then_every_days) : null,
  };
}

function bodyOf(f) {
  return {
    targets: f.targets,
    ...ruleOf(f, f.modes[0]),
    rules: f.modes.map((m) => ruleOf(f, m)),
    service_types: [], // every service counts
    start_date: f.start_date,
    end_date: f.end_date || null,
    note: f.note.trim() || null,
    is_active: f.is_active,
  };
}

/** The rules in words, one line per ticked way of calling. */
function previewLines(f) {
  return f.modes.map((mode) => previewText(f, mode));
}

// A Sunday call is made on the Monday (the dates after it keep counting from the Sunday).
const isSunday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay() === 0;
const callDayText = (iso) => (isSunday(iso) ? `${formatDay(addDaysIso(iso, 1))} (Sun → Mon)` : formatDay(iso));

function previewText(f, mode) {
  const only = f.service_types.length ? `, only for ${f.service_types.join(", ")}` : "";
  if (mode === "EVERY_N_DAYS") {
    const n = Number(f.every_days);
    if (!f.start_date || !Number.isInteger(n) || n < 1) return `A call every ${f.every_days || "?"} days, the first on the start date${only}.`;
    const dates = [0, 1, 2].map((k) => callDayText(addDaysIso(f.start_date, k * n)));
    return `A call every ${n} days: ${dates.join(", ")}…${only}. A Sunday call is made on the Monday.`;
  }
  if (mode === "MONTH_DAYS") return `A call on the ${listText([...f.month_days].sort((a, b) => a - b).map(ordinal))} of every month${only}.`;
  if (!f.limit_first) return `A call the day after each service${only}.`;
  const then = f.then === "every" ? `, then a call every ${f.then_every_days || "?"} days` : ", then no more calls";
  return `A call the day after each of the first ${f.first_services || "?"} services${then}${only}.`;
}

/**
 * Customers and their sites in one field: type to search, tick customers (all their sites) and / or
 * single sites. single = one pick only (editing a schedule).
 */
// taken: customers / sites that already have a schedule ([{ company_id, site_id }]); they show greyed
// out and cannot be picked again - their schedule is changed with Edit in the list below.
function TargetPicker({ customers, groups = [], value, onChange, single, taken = [], onDone, inline = false }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  // Customers under a group whose outlets are opened ("Choose outlets"), by customer id.
  const [opened, setOpened] = useState(() => new Set());
  const box = useRef(null);
  const inputRef = useRef(null);
  const fieldRef = useRef(null);
  // a new pick: the box scrolls to the end, where the search input is
  useEffect(() => { if (fieldRef.current) fieldRef.current.scrollTop = fieldRef.current.scrollHeight; }, [value.length]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const byId = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  const has = (cid, sid) => value.some((t) => !t.group_id && t.company_id === cid && (t.site_id || null) === (sid || null));
  const wholeCustomer = (cid) => has(cid, null);
  const groupOn = (gid) => value.some((t) => t.group_id === gid);

  // Already scheduled: the whole customer, or single sites of it.
  const takenWhole = useMemo(() => new Set(taken.filter((t) => !t.group_id && !t.site_id).map((t) => t.company_id)), [taken]);
  // Groups whose head already has a schedule.
  const takenGroups = useMemo(() => new Set(taken.filter((t) => t.group_id).map((t) => t.group_id)), [taken]);
  const takenSites = useMemo(() => new Set(taken.filter((t) => t.site_id).map((t) => t.site_id)), [taken]);
  // The "all sites" row is blocked when the customer, or any of its sites, already has a schedule
  // (a whole-customer schedule would call those sites twice).
  const customerTaken = (c) => takenWhole.has(c.id) || c.sites.some((st) => takenSites.has(st.id));

  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return customers.map((c) => ({ c, sites: c.sites }));
    return customers
      .map((c) => {
        // a hit on the customer's group lists all its customers, with all their sites
        const nameHit = c.name.toLowerCase().includes(t) || (c.group || "").toLowerCase().includes(t);
        const sites = nameHit ? c.sites : c.sites.filter((st) => `${st.name} ${st.city || ""}`.toLowerCase().includes(t));
        return nameHit || sites.length ? { c, sites } : null;
      })
      .filter(Boolean);
  }, [q, customers]);

  // Already scheduled customers and sites are not listed at all (edit those on their schedule).
  // A customer with some sites scheduled shows only its free sites (no "All sites" row: that would
  // call the scheduled ones twice); a customer with nothing left to schedule is left out.
  const visible = useMemo(
    () =>
      matches
        .map(({ c, sites }) => {
          if (takenWhole.has(c.id)) return null;
          const showAll = !customerTaken(c);
          if (c.sites.length <= 1) return showAll ? { c, sites, showAll } : null;
          const free = sites.filter((st) => !takenSites.has(st.id));
          return showAll || free.length ? { c, sites: free, showAll } : null;
        })
        .filter(Boolean),
    // customerTaken reads takenWhole / takenSites
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [matches, takenWhole, takenSites]
  );

  // The list by group: a group is one entry (its head, then its customers under it), a customer in no
  // group is its own entry. Entries A-Z by the group's or the customer's name; customers keep their
  // A-Z order. A group is listed when its name or one of its customers matches the search, also when
  // all its customers are scheduled (its head can still be).
  const entries = useMemo(() => {
    const t = q.trim().toLowerCase();
    const byGroup = new Map();
    const out = [];
    const groupEntry = (gid, name) => {
      if (!byGroup.has(gid)) {
        const e = { key: `g:${gid}`, name, gid, group: name, items: [] };
        byGroup.set(gid, e);
        out.push(e);
      }
      return byGroup.get(gid);
    };
    for (const item of visible) {
      // By the group's id; by its name when the id is not there (then the head can't be picked).
      const gid = item.c.group_id && groupById.has(item.c.group_id) ? item.c.group_id : item.c.group ? `name:${item.c.group}` : null;
      if (gid) groupEntry(gid, groupById.get(gid)?.name || item.c.group).items.push(item);
      else out.push({ key: item.c.id, name: item.c.name, item });
    }
    for (const g of groups) {
      if (!t || g.name.toLowerCase().includes(t) || matches.some(({ c }) => c.group_id === g.id)) groupEntry(g.id, g.name);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }, [visible, groups, groupById, matches, q]);

  // After a pick the list closes, so the rest of the form is reachable at once;
  // clicking the field opens it again to add more.
  function closeList() {
    setOpen(false);
    setQ("");
    inputRef.current?.blur();
  }

  // The group's head: one call for the group (not its customers - those are ticked on their own).
  function toggleGroup(gid, { fromList = true } = {}) {
    const on = groupOn(gid);
    if (single) {
      onChange(on ? [] : [{ group_id: gid }]);
      closeList();
      return;
    }
    onChange(on ? value.filter((t) => t.group_id !== gid) : [...value, { group_id: gid }]);
    if (fromList && !onDone) closeList();
  }

  function toggle(cid, sid, { fromList = true } = {}) {
    const on = has(cid, sid);
    if (single) {
      onChange(on ? [] : [{ company_id: cid, site_id: sid || null }]);
      closeList();
      return;
    }
    if (on) {
      onChange(value.filter((t) => !(t.company_id === cid && (t.site_id || null) === (sid || null))));
    } else {
      // A whole customer replaces its single sites.
      const rest = sid ? value : value.filter((t) => t.company_id !== cid);
      onChange([...rest, { company_id: cid, site_id: sid || null }]);
    }
    // several picks: the list stays open until OK (onDone)
    if (fromList && !onDone) closeList();
  }

  // An outlet ticked / unticked under "Choose outlets". With the whole customer ticked, unticking one
  // outlet keeps the others (the whole-customer pick becomes its other outlets).
  function toggleOutlet(c, sid) {
    if (!single && wholeCustomer(c.id)) {
      const rest = value.filter((t) => t.group_id || t.company_id !== c.id);
      onChange([...rest, ...c.sites.filter((st) => st.id !== sid).map((st) => ({ company_id: c.id, site_id: st.id }))]);
      return;
    }
    toggle(c.id, sid, { fromList: false });
  }
  const flipOpened = (cid) => setOpened((prev) => { const next = new Set(prev); if (next.has(cid)) next.delete(cid); else next.add(cid); return next; });

  // One customer in the list: a one-site customer is one row; a customer with several outlets is
  // its head row (tick = all its outlets) with the outlets indented below.
  function renderCustomer({ c, sites, showAll }) {
    const whole = wholeCustomer(c.id);
    // A one-site customer is just its customer row.
    if (c.sites.length <= 1) {
      return (
        <div key={c.id} className="fb-tp-group">
          <label className={`fb-tp-opt ${whole ? "is-on" : ""}`}>
            <input type={single ? "radio" : "checkbox"} checked={whole} onChange={() => toggle(c.id, null)} />
            <span className="fb-tp-text">
              <span className="fb-tp-name">{c.name}</span>
              <span className="fb-tp-meta">{[c.sites[0]?.name, c.sites[0]?.city].filter(Boolean).join(" · ") || "All sites"}</span>
            </span>
          </label>
        </div>
      );
    }
    // Several outlets: the customer once as the group's head (tick = all its outlets), its outlets indented below.
    const count = (
      <span className="fb-tp-count">
        {showAll ? c.sites.length : sites.length} outlet{(showAll ? c.sites.length : sites.length) === 1 ? "" : "s"}
        {showAll ? "" : " left"}
      </span>
    );
    return (
      <div key={c.id} className="fb-tp-group is-multi">
        {showAll ? (
          <label className={`fb-tp-opt fb-tp-head ${whole ? "is-on" : ""}`}>
            <input type={single ? "radio" : "checkbox"} checked={whole} onChange={() => toggle(c.id, null)} />
            <span className="fb-tp-text">
              <span className="fb-tp-name">{c.name}</span>
              <span className="fb-tp-meta">Select all outlets</span>
            </span>
            {count}
          </label>
        ) : (
          <div className="fb-tp-opt fb-tp-head is-static">
            <span className="fb-tp-text">
              <span className="fb-tp-name">{c.name}</span>
              <span className="fb-tp-meta">Some outlets already have a schedule</span>
            </span>
            {count}
          </div>
        )}
        <div className="fb-tp-subs">
          {sites.map((st) => {
            const on = whole || has(c.id, st.id);
            return (
              <label key={st.id} className={`fb-tp-opt fb-tp-sub ${on ? "is-on" : ""} ${whole ? "is-disabled" : ""}`}>
                <input type={single ? "radio" : "checkbox"} checked={on} disabled={whole} onChange={() => toggle(c.id, st.id)} />
                <span className="fb-tp-text">
                  <span className="fb-tp-name">{st.name || st.id}</span>
                  {st.city && <span className="fb-tp-meta">{st.city}</span>}
                </span>
              </label>
            );
          })}
        </div>
      </div>
    );
  }

  // A group: its name as the head row (tick = a schedule for the group's head: one call for the
  // group), its customers indented below by customer name (tick = that customer's own schedule).
  // Ticking both makes both. A customer with some outlets already scheduled cannot be picked whole:
  // its free outlets are listed instead.
  function renderGroup({ key, gid, group, items }) {
    const on = groupOn(gid);
    const count = <span className="fb-tp-count">{items.length} customer{items.length === 1 ? "" : "s"}</span>;
    return (
      <div key={key} className="fb-tp-group is-multi">
        {takenGroups.has(gid) || !groupById.has(gid) ? (
          <div className="fb-tp-opt fb-tp-head is-static">
            <span className="fb-tp-text">
              <span className="fb-tp-name">{group}</span>
              <span className="fb-tp-meta">{groupById.has(gid) ? "Group head already has a schedule" : "Group"}</span>
            </span>
            {count}
          </div>
        ) : (
          <label className={`fb-tp-opt fb-tp-head ${on ? "is-on" : ""}`}>
            <input type={single ? "radio" : "checkbox"} checked={on} onChange={() => toggleGroup(gid)} />
            <span className="fb-tp-text">
              <span className="fb-tp-name">{group}</span>
              <span className="fb-tp-meta">Group head · one call for the group</span>
            </span>
            {count}
          </label>
        )}
        <div className="fb-tp-subs">
          {items.flatMap(({ c, sites, showAll }) => {
            if (showAll) {
              const on = wholeCustomer(c.id);
              const many = c.sites.length > 1;
              // "Choose outlets": some of the customer's outlets instead of all of them.
              const picked = many ? c.sites.filter((st) => has(c.id, st.id)) : [];
              const searchHit = !!q.trim() && sites.length < c.sites.length; // the search matched some outlets only
              const show = many && (opened.has(c.id) || picked.length > 0 || searchHit);
              const outlets = searchHit && !opened.has(c.id) ? sites : c.sites;
              return [
                <div key={c.id} className="fb-tp-subrow">
                  <label className={`fb-tp-opt fb-tp-sub ${on ? "is-on" : picked.length ? "is-part" : ""}`}>
                    <input type={single ? "radio" : "checkbox"} checked={on} onChange={() => toggle(c.id, null)} />
                    <span className="fb-tp-text">
                      <span className="fb-tp-name">{c.name}</span>
                      <span className="fb-tp-meta">
                        {!many
                          ? [c.sites[0]?.name, c.sites[0]?.city].filter(Boolean).join(" · ")
                          : !on && picked.length
                          ? `${picked.length} of ${c.sites.length} outlets`
                          : `All ${c.sites.length} outlets`}
                      </span>
                    </span>
                  </label>
                  {many && (
                    <button type="button" className="fb-tp-more" aria-expanded={show} onClick={() => flipOpened(c.id)}>
                      {show ? "Hide outlets" : "Choose outlets"} <FiChevronDown aria-hidden="true" className={show ? "is-up" : ""} />
                    </button>
                  )}
                </div>,
                ...(show
                  ? [
                      <div key={`${c.id}:outlets`} className="fb-tp-subs fb-tp-outlets">
                        {outlets.map((st) => {
                          const stOn = on || has(c.id, st.id);
                          return (
                            <label key={st.id} className={`fb-tp-opt fb-tp-sub ${stOn ? "is-on" : ""}`}>
                              <input type={single ? "radio" : "checkbox"} checked={stOn} onChange={() => toggleOutlet(c, st.id)} />
                              <span className="fb-tp-text">
                                <span className="fb-tp-name">{st.name || st.id}</span>
                                {st.city && <span className="fb-tp-meta">{st.city}</span>}
                              </span>
                            </label>
                          );
                        })}
                      </div>,
                    ]
                  : []),
              ];
            }
            return sites.map((st) => {
              const on = has(c.id, st.id);
              return (
                <label key={st.id} className={`fb-tp-opt fb-tp-sub ${on ? "is-on" : ""}`}>
                  <input type={single ? "radio" : "checkbox"} checked={on} onChange={() => toggle(c.id, st.id)} />
                  <span className="fb-tp-text">
                    <span className="fb-tp-name">{c.name}</span>
                    <span className="fb-tp-meta">{[st.name, st.city].filter(Boolean).join(" · ")}</span>
                  </span>
                </label>
              );
            });
          })}
        </div>
      </div>
    );
  }

  const label = (t) => {
    if (t.group_id) return { main: groupById.get(t.group_id)?.name || "Group", sub: "Group head" };
    const c = byId.get(t.company_id);
    if (!t.site_id) return { main: c?.name || t.company_id, sub: `All ${c?.sites.length || ""} sites`.replace("  ", " ") };
    const st = c?.sites.find((x) => x.id === t.site_id);
    return { main: st?.name || t.site_id, sub: c?.name || "" };
  };

  return (
    // inline (new schedule, before OK): the list is part of the dialog and stays open, tall enough to pick from
    <div className={`fb-tp ${open || inline ? "is-open" : ""} ${inline ? "is-inline" : ""}`} ref={box}>
      <div className="fb-tp-field" ref={fieldRef} onClick={() => { setOpen(true); inputRef.current?.focus(); }}>
        <FiSearch aria-hidden="true" className="fb-muted" />
        {value.map((t) => {
          const l = label(t);
          return (
            <span key={t.group_id ? `g:${t.group_id}` : `${t.company_id}|${t.site_id || ""}`} className="fb-tp-tag">
              <b>{l.main}</b>
              <small>{l.sub}</small>
              <button type="button" aria-label={`Remove ${l.main}`} onClick={(e) => { e.stopPropagation(); if (t.group_id) toggleGroup(t.group_id, { fromList: false }); else toggle(t.company_id, t.site_id, { fromList: false }); }}>
                <FiX />
              </button>
            </span>
          );
        })}
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setOpen(false))}
          placeholder={value.length ? (single ? "" : "Add more…") : "Search a customer or site"}
          aria-label="Search customers and sites"
        />
        <FiChevronDown aria-hidden="true" className="fb-muted fb-tp-caret" />
      </div>
      {(open || inline) && (
        <div className="fb-tp-menu" role="group" aria-label="Customers and sites">
          {!entries.length && (
            <div className="fb-tp-empty">{q.trim() ? `No customer or site to schedule matches “${q}”.` : "Every customer and site already has a call schedule."}</div>
          )}
          {entries.map((e) => (e.group ? renderGroup(e) : renderCustomer(e.item)))}
          {/* OK: closes the list so the next fields (how often, from when) can be filled in */}
          <div className="fb-tp-foot">
            <span>{value.length ? `${value.length} selected` : "Nothing selected yet"}</span>
            <button type="button" className="fb-tp-ok" onMouseDown={(e) => e.preventDefault()} onClick={() => { closeList(); onDone?.(); }}>OK</button>
          </div>
        </div>
      )}
    </div>
  );
}

// schedules: the existing schedules - their customers / sites cannot be picked again here
// (except the one being edited).
function ScheduleForm({ schedule, options, onSaved, onClose, renew = false, schedules = [], targets = null }) {
  // targets: a new schedule started from "Not scheduled" (the customer / sites already picked)
  const [f, setF] = useState(() => (renew ? renewForm(schedule) : { ...formOf(schedule), ...(targets && !schedule ? { targets } : {}) }));
  const taken = useMemo(
    () => schedules.filter((s) => s.id !== schedule?.id).map(targetOf),
    [schedules, schedule]
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // Editing an "all sites" schedule of a customer with several sites: untick sites to stop calling
  // them (saved as one schedule per kept site). keep = the ticked site ids.
  const editCustomer = useMemo(() => {
    if (!schedule || renew || schedule.group || schedule.site) return null;
    const c = options.customers.find((x) => x.id === schedule.customer?.id);
    return c && c.sites.length > 1 ? c : null;
  }, [schedule, renew, options.customers]);
  const [keep, setKeep] = useState(() => new Set(editCustomer ? editCustomer.sites.map((st) => st.id) : []));
  const showKeep = Boolean(editCustomer) && f.targets.length === 1 && f.targets[0].company_id === editCustomer.id && !f.targets[0].site_id;
  const cutDown = showKeep && keep.size < editCustomer.sites.length;
  const flipKeep = (sid) => setKeep((prev) => { const next = new Set(prev); if (next.has(sid)) next.delete(sid); else next.add(sid); return next; });
  // New schedule: customers and sites first; OK in their list shows the rest (editing shows all at once).
  const [picked, setPicked] = useState(Boolean(schedule));
  const showRest = picked && f.targets.length > 0;
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e?.target ? (e.target.type === "checkbox" ? e.target.checked : e.target.value) : e }));
  const toggleIn = (k, v) => setF((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((n) => n !== v) : [...x[k], v] }));

  async function save() {
    if (!f.targets.length) return setError("Pick at least one customer or site");
    if (!f.modes.length) return setError("Pick when to call");
    if (f.modes.includes("MONTH_DAYS") && !f.month_days.length) return setError("Pick at least one date of the month");
    if (cutDown && !keep.size) return setError("Keep at least one site - to stop all of them, delete the schedule");
    setSaving(true);
    setError("");
    try {
      // Sites unticked: one schedule per kept site, in the customer's site order.
      const kept = cutDown ? editCustomer.sites.filter((st) => keep.has(st.id)).map((st) => ({ company_id: editCustomer.id, site_id: st.id })) : null;
      const res = await saveSchedule(schedule?.id, kept ? { ...bodyOf(f), targets: kept } : bodyOf(f));
      const removedText = res?.removed_calls ? ` ${res.removed_calls} waiting call${res.removed_calls === 1 ? " was" : "s were"} removed from the Home page.` : "";
      onSaved(
        renew
          ? `Scheduled again from ${formatDay(f.start_date)}${f.end_date ? ` to ${formatDay(f.end_date)}` : ""}.`
          : kept
          ? `Schedule saved for ${kept.length} of ${editCustomer.sites.length} sites${kept.length > 1 ? " (one schedule per site)" : ""}.${removedText}`
          : schedule
          ? "Schedule saved."
          : `${f.targets.length > 1 ? `${f.targets.length} schedules` : "Schedule"} added. Calls due today are on the Home page.`
      );
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Modal
      wide
      className="fb-sched-modal"
      title={renew ? "Schedule again" : schedule ? "Edit schedule" : "Add a schedule"}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="fb-btn" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="fb-btn fb-btn-primary" onClick={save} disabled={saving || !showRest}>
            {saving ? "Saving…" : f.targets.length > 1 ? `Save ${f.targets.length} schedules` : cutDown && keep.size > 1 ? `Save ${keep.size} site schedules` : "Save schedule"}
          </button>
        </>
      }
    >
      <div className="fb-sched-form">
        <ErrorBox error={error} />

        <section className="fb-sched-sec">
          <div className="fb-sched-label">
            <span className="fb-sched-step">1</span>
            <span className="fb-sched-label-text">
              <span>Customers & sites <span className="fb-req">*</span></span>
              <small>{schedule ? "One customer (all sites) or one site" : "Pick a customer for all its sites, or single sites. Each gets its own schedule."}</small>
            </span>
          </div>
          <TargetPicker customers={options.customers} groups={options.groups || []} value={f.targets} onChange={(targets) => setF((x) => ({ ...x, targets }))} single={Boolean(schedule)} taken={taken}
            onDone={schedule ? undefined : () => setPicked(true)} inline={!schedule && !showRest} />
          {showKeep && (
            <div className="fb-keep">
              <div className="fb-keep-head">
                <b>Sites to call</b>
                <span className="fb-muted">
                  {cutDown ? `${keep.size} of ${editCustomer.sites.length} sites · the others get no more calls` : `All ${editCustomer.sites.length} sites · untick a site to stop its calls`}
                </span>
              </div>
              {editCustomer.sites.map((st) => {
                const on = keep.has(st.id);
                const busy = (schedule.started_sites || []).includes(st.id); // its call is being worked on: stays
                return (
                  <label key={st.id} className={`fb-keep-opt ${on ? "is-on" : "is-off"} ${busy ? "is-busy" : ""}`} title={busy ? "Its call is being worked on - it stays until that call is done" : undefined}>
                    <input type="checkbox" checked={on} disabled={busy} onChange={() => flipKeep(st.id)} />
                    <span className="fb-strong">{st.name || st.id}</span>
                    {st.city && <span className="fb-muted">{st.city}</span>}
                    {busy ? <span className="fb-keep-tag is-busy">Call in progress</span> : !on && <span className="fb-keep-tag">Removed</span>}
                  </label>
                );
              })}
            </div>
          )}
        </section>

        {!showRest && (
          <div className="fb-sched-wait">
            {f.targets.length ? "Press OK in the list to choose when to call." : "Tick the customers and sites to call, then press OK."}
          </div>
        )}
        {showRest && (<>

        <section className="fb-sched-sec">
          <div className="fb-sched-label">
            <span className="fb-sched-step">2</span>
            <span className="fb-sched-label-text">
              <span>When to call</span>
              <small>Pick one or more. Each one becomes its own schedule; a site never gets two calls at once.</small>
            </span>
          </div>
          <div className="fb-sched-modes" role="group" aria-label="When to call">
            {MODES.map((m) => {
              const on = f.modes.includes(m.value);
              const Icon = m.icon;
              return (
                <button
                  key={m.value}
                  type="button"
                  aria-pressed={on}
                  className={`fb-sched-mode ${on ? "is-on" : ""}`}
                  // At least one stays ticked; the order follows the list above.
                  onClick={() => setF((x) => ({ ...x, modes: on ? (x.modes.length > 1 ? x.modes.filter((v) => v !== m.value) : x.modes) : MODES.map((y) => y.value).filter((v) => v === m.value || x.modes.includes(v)) }))}
                >
                  <span className="fb-sched-mode-tick" aria-hidden="true">{on && <FiCheck />}</span>
                  <Icon aria-hidden="true" />
                  <span>
                    <b>{m.label}</b>
                    <small>{m.hint}</small>
                  </span>
                </button>
              );
            })}
          </div>

          {f.modes.includes("EVERY_N_DAYS") && (
          <div className="fb-sched-panel">
            {f.modes.length > 1 && <div className="fb-sched-panel-h">Every few days</div>}
              <div className="fb-sched-line">
                Call every
                <input type="number" min={1} max={365} className="fb-input fb-input-num" value={f.every_days} onChange={set("every_days")} aria-label="Days" />
                days
                <span className="fb-sched-presets">
                  {[7, 15, 30].map((n) => (
                    <button key={n} type="button" className={`fb-mini-chip ${Number(f.every_days) === n ? "is-on" : ""}`} onClick={() => setF((x) => ({ ...x, every_days: String(n) }))}>
                      {n} days
                    </button>
                  ))}
                </span>
              </div>
          </div>
          )}

          {f.modes.includes("MONTH_DAYS") && (
          <div className="fb-sched-panel">
            {f.modes.length > 1 && <div className="fb-sched-panel-h">Dates of the month</div>}
              <div className="fb-month-pick">
                {/* A month calendar: tick the dates the call is made on, every month. */}
                <div className="fb-month-cal" role="group" aria-label="Dates of the month">
                  <div className="fb-month-cal-h">
                    <FiCalendar aria-hidden="true" /> Every month
                  </div>
                  <div className="fb-month-cal-grid">
                    {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                      <button key={d} type="button" className={`fb-month-day ${f.month_days.includes(d) ? "is-on" : ""}`} aria-pressed={f.month_days.includes(d)} onClick={() => toggleIn("month_days", d)}>
                        {d}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="fb-month-side">
                  <div className="fb-small fb-muted">Calls on</div>
                  <div className="fb-month-picked">
                    {f.month_days.length ? `The ${listText([...f.month_days].sort((a, b) => a - b).map(ordinal))}` : "No date picked"}
                  </div>
                  <div className="fb-small fb-muted" style={{ marginTop: 6 }}>
                    Quick pick
                  </div>
                  <div className="fb-mini-chips">
                    {[
                      ["1st", [1]],
                      ["1st & 15th", [1, 15]],
                      ["Last day", [31]],
                    ].map(([lbl, days]) => (
                      <button key={lbl} type="button" className={`fb-mini-chip ${JSON.stringify([...f.month_days].sort((a, b) => a - b)) === JSON.stringify(days) ? "is-on" : ""}`} onClick={() => setF((x) => ({ ...x, month_days: days }))}>
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <span className="fb-small fb-muted" style={{ marginTop: "auto" }}>
                    29, 30 or 31 falls on the last day in shorter months.
                  </span>
                </div>
              </div>
          </div>
          )}

          {f.modes.includes("AFTER_EACH_SERVICE") && (
          <div className="fb-sched-panel">
            {f.modes.length > 1 && <div className="fb-sched-panel-h">After each service</div>}
              <div className="fb-stack" style={{ gap: 10 }}>
                <label className="fb-sched-line">
                  <input type="checkbox" checked={f.limit_first} onChange={set("limit_first")} />
                  Only the first
                  <input type="number" min={1} max={100} className="fb-input fb-input-num" value={f.first_services} onChange={set("first_services")} disabled={!f.limit_first} aria-label="Number of services" />
                  services from the start date
                  <span className="fb-small fb-muted">(e.g. a new customer)</span>
                </label>
                {f.limit_first && (
                  <div className="fb-sched-line">
                    After that
                    <select className="fb-select" style={{ width: 150 }} value={f.then} onChange={set("then")} aria-label="After that">
                      <option value="every">call every</option>
                      <option value="stop">no more calls</option>
                    </select>
                    {f.then === "every" && (
                      <>
                        <input type="number" min={1} max={365} className="fb-input fb-input-num" value={f.then_every_days} onChange={set("then_every_days")} aria-label="Days after that" />
                        days
                      </>
                    )}
                  </div>
                )}
              </div>
          </div>
          )}
        </section>

        <div className="fb-sched-label">
          <span className="fb-sched-step">3</span>
          <span className="fb-sched-label-text">
            <span>Dates</span>
            <small>When the calls start, and stop (optional)</small>
          </span>
        </div>
        <section className="fb-sched-sec fb-sched-grid is-3">
          <label className="fb-field" htmlFor="fb-sc-start">
            <span>
              Start date <span className="fb-req">*</span>
            </span>
            <input id="fb-sc-start" type="date" className="fb-input" value={f.start_date} onChange={set("start_date")} disabled={Boolean(schedule?.locked_call) && !renew} />
            {/* The start date can be changed only until the first call is acted on; the calls after it follow it. */}
            {renew && schedule?.last_due_date ? (
              <small className="fb-sched-date-note">
                Last call {formatDay(schedule.last_due_date)}
                {nextCallByFrequency(schedule) ? ` · next call by the old frequency: ${formatDay(nextCallByFrequency(schedule))}` : ""}. You can change it.
              </small>
            ) : schedule?.locked_call && !renew ? (
              <small className="fb-sched-date-note is-lock">
                Locked: the first call (due {formatDay(schedule.locked_call.due_date)}) is already {schedule.locked_call.done ? "done" : schedule.locked_call.by ? `taken by ${schedule.locked_call.by}` : "started"}.
              </small>
            ) : schedule?.waiting_calls > 0 ? (
              <small className="fb-sched-date-note">
                {schedule.mode === "AFTER_EACH_SERVICE"
                  ? `The call due ${formatDay(schedule.waiting_due_date)} keeps its date (it comes from the service).`
                  : `The first call (due ${formatDay(schedule.waiting_due_date)}) isn't taken yet: a new start date moves it, and the next calls follow the new date.`}
              </small>
            ) : null}
          </label>
          <label className="fb-field" htmlFor="fb-sc-end">
            End date (optional)
            <input id="fb-sc-end" type="date" className="fb-input" value={f.end_date} min={f.start_date || undefined} onChange={set("end_date")} />
          </label>
          <label className="fb-field" htmlFor="fb-sc-note">
            Note (optional)
            <input id="fb-sc-note" className="fb-input" maxLength={300} placeholder="e.g. New customer" value={f.note} onChange={set("note")} />
          </label>
        </section>

        <div className="fb-sched-preview">
          <FiCalendar aria-hidden="true" />
          <span className="fb-stack" style={{ gap: 2 }}>
            {previewLines(f).map((line) => (
              <span key={line}>{line}</span>
            ))}
          </span>
        </div>
        </>)}
      </div>
    </Modal>
  );
}

/**
 * Schedules whose end date has passed (still switched on): a card asking to take action - schedule
 * the calls again (the same rule, for the same length of time) or close the schedule. On the
 * Dashboard and the Call schedule page. schedules = the list (else it loads it); onChanged after an action.
 */
export function EndedSchedules({ schedules: given, onChanged }) {
  const [loaded, setLoaded] = useState(null);
  const [options, setOptions] = useState(null);
  const [renewing, setRenewing] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const clearNotice = useCallback(() => setNotice(""), []);
  const reload = useCallback(() => {
    if (given) return;
    getSchedules()
      .then((d) => setLoaded(d.schedules || []))
      .catch(() => setLoaded([]));
  }, [given]);
  useEffect(reload, [reload]);

  const ended = (given || loaded || []).filter((x) => x.ended);
  if (!ended.length && !notice && !renewing) return null;

  function done(text) {
    setNotice(text);
    reload();
    onChanged?.();
  }

  async function startRenew(x) {
    setError("");
    try {
      setOptions(options || (await getScheduleOptions()));
      setRenewing(x);
    } catch (err) {
      setError(err.message);
    }
  }

  async function close(x) {
    setBusy(x.id);
    setError("");
    try {
      await saveSchedule(x.id, { ...bodyOf(formOf(x)), is_active: false });
      done(`${x.customer.name}${x.site ? ` · ${x.site.name}` : ""}: schedule closed. No more calls.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <Toast notice={notice ? { text: notice } : null} onClose={clearNotice} />
      {ended.length > 0 && (
        <section className="fb-ended" aria-label="Schedules that have ended">
          <div className="fb-ended-head">
            <span className="fb-ended-icon">
              <FiAlertCircle aria-hidden="true" />
            </span>
            <div>
              <div className="fb-ended-title">
                {ended.length === 1 ? "A call schedule has ended" : `${ended.length} call schedules have ended`} · take action
              </div>
              <div className="fb-ended-sub">No more feedback calls are made for these. Schedule the calls again, or close the schedule.</div>
            </div>
          </div>
          <ErrorBox error={error} />
          <div className="fb-ended-list">
            {ended.map((x) => (
              <div key={x.id} className="fb-ended-item">
                <div className="fb-ended-who">
                  <b>{x.customer.name}</b>
                  <span>{x.group ? "Group head" : x.site ? [x.site.name, x.site.city].filter(Boolean).join(" · ") : "All sites"}</span>
                </div>
                <div className="fb-ended-rule">
                  <span>{x.text}</span>
                  <span>
                    {formatDay(x.start_date)} – {formatDay(x.end_date)} · {x.calls_made} call{x.calls_made === 1 ? "" : "s"} made
                  </span>
                </div>
                <div className="fb-ended-last">
                  <span>Last call</span>
                  {x.last_due_date ? <b>{formatDay(x.last_due_date)}</b> : <em>No calls</em>}
                </div>
                <div className="fb-ended-actions">
                  <button type="button" className="fb-btn fb-btn-sm fb-btn-primary" onClick={() => startRenew(x)} disabled={busy === x.id}>
                    <FiRefreshCw aria-hidden="true" /> Schedule again
                  </button>
                  <button type="button" className="fb-btn fb-btn-sm" onClick={() => close(x)} disabled={busy === x.id}>
                    <FiXCircle aria-hidden="true" /> {busy === x.id ? "Closing…" : "Close"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {renewing && options && (
        <ScheduleForm
          renew
          schedule={renewing}
          schedules={given || loaded || []}
          options={options}
          onClose={() => setRenewing(null)}
          onSaved={(text) => {
            setRenewing(null);
            done(text);
          }}
        />
      )}
    </>
  );
}

/**
 * Customers and sites with no call schedule: a customer with nothing scheduled (all its sites), or
 * the sites of a customer that has only some scheduled. "Schedule" opens Add schedule for them.
 */
function notScheduled(customers, schedules) {
  const whole = new Set(schedules.filter((s) => !s.site).map((s) => s.customer.id));
  const sites = new Set(schedules.filter((s) => s.site).map((s) => s.site.id));
  return customers
    .filter((c) => !whole.has(c.id))
    .map((c) => {
      const free = c.sites.filter((st) => !sites.has(st.id));
      return free.length ? { c, free, all: free.length === c.sites.length } : null;
    })
    .filter(Boolean);
}

/** The not scheduled rows for the table: a customer with nothing scheduled (one row), else one row per free site. */
function notScheduledRows(customers, schedules) {
  return notScheduled(customers, schedules).flatMap(({ c, free, all }) =>
    all
      ? [{ key: c.id, customer: c, site: c.sites.length === 1 ? c.sites[0] : null, sites: c.sites.length, targets: [{ company_id: c.id, site_id: null }] }]
      : free.map((st) => ({ key: `${c.id}|${st.id}`, customer: c, site: st, sites: 1, targets: [{ company_id: c.id, site_id: st.id }] }))
  );
}

const PAGE_SIZE = 25; // rows a page on the Call schedule list

const AVATAR_TONES = ["#0284c7", "#7c3aed", "#059669", "#d97706", "#db2777", "#4f46e5", "#0d9488", "#dc2626"];
const initialsOf = (name) => String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
const toneOf = (key) => AVATAR_TONES[[...String(key || "")].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % AVATAR_TONES.length];

/** Customer + site cell: initials avatar, name, and the site (or "All N sites") with a pin. */
function WhoCell({ customer, site, allSites }) {
  return (
    <div className="cs-who">
      <span className="cs-avatar" style={{ background: toneOf(customer.id || customer.name) }} aria-hidden="true">{initialsOf(customer.name)}</span>
      <span className="cs-who-text">
        <span className="cs-name">{customer.name}</span>
        <span className="cs-site">
          <FiMapPin aria-hidden="true" />
          {site ? [site.name, site.city].filter(Boolean).join(" · ") : allSites}
        </span>
      </span>
    </div>
  );
}

/**
 * 5 page numbers around the open page, plus the first and last pages with "…" for the gaps:
 * 1 2 3 4 5 … 20 / 1 … 6 7 8 9 10 … 20 / 1 … 16 17 18 19 20.
 */
function pageNumbers(at, pages) {
  const first = Math.max(1, Math.min(at - 2, pages - 4));
  const nums = Array.from({ length: Math.min(5, pages) }, (_, i) => first + i);
  const out = [];
  if (nums[0] > 1) out.push(1);
  if (nums[0] > 2) out.push("…start");
  out.push(...nums);
  if (nums[nums.length - 1] < pages - 1) out.push("…end");
  if (nums[nums.length - 1] < pages) out.push(pages);
  return out;
}

export default function ScheduleMaster() {
  const navigate = useNavigate();
  const [schedules, setSchedules] = useState(null);
  const [options, setOptions] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const clearNotice = useCallback(() => setNotice(""), []);
  const [editing, setEditing] = useState(null); // a schedule, or "new"
  const [newTargets, setNewTargets] = useState(null); // "new" started from Not scheduled
  // Scheduled (default) / Not scheduled / All
  const [view, setViewRaw] = useState("NOT"); // opens on Not scheduled
  // 25 rows a page (scheduled first, then not scheduled); a new view or search starts on page 1
  const [page, setPage] = useState(1);
  const setView = (v) => { setViewRaw(v); setPage(1); };
  // Not scheduled rows ticked for a new schedule (keys); "Add schedule" shows only with some ticked
  const [picked, setPicked] = useState(() => new Set());
  const [removing, setRemoving] = useState(null);
  // Deleting an "all sites" schedule: the sites to delete it for (all ticked = the whole schedule).
  const [dropSites, setDropSites] = useState(() => new Set());
  const [q, setQ] = useState("");

  const load = useCallback(() => {
    Promise.all([getSchedules(), getScheduleOptions()])
      .then(([s, o]) => {
        setSchedules(s.schedules || []);
        setOptions(o);
        setError("");
      })
      .catch((err) => setError(err.message));
  }, []);
  useEffect(load, [load]);

  if (!schedules || !options) return error ? <ErrorBox error={error} onRetry={load} /> : <Loading />;

  const t = q.trim().toLowerCase();
  const hit = (customer, site) => !t || customer.name.toLowerCase().includes(t) || `${site?.name || ""} ${site?.city || ""}`.toLowerCase().includes(t);
  // Customers / sites with no schedule (Not scheduled view)
  const unscheduled = notScheduledRows(options.customers || [], schedules);
  const shown = view === "NOT" ? [] : schedules.filter((s) => hit(s.customer, s.site));
  const shownNot = view === "SCHEDULED" ? [] : unscheduled.filter((r) => hit(r.customer, r.site));
  // this page's rows: scheduled ones first, then the not scheduled ones
  const total = shown.length + shownNot.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const at = Math.min(page, pages);
  const from = (at - 1) * PAGE_SIZE;
  const pageShown = shown.slice(from, from + PAGE_SIZE);
  const pageNot = shownNot.slice(Math.max(0, from - shown.length), Math.max(0, from + PAGE_SIZE - shown.length));
  // ticked rows that still have no schedule
  const pickedRows = unscheduled.filter((r) => picked.has(r.key));
  const allShownPicked = pageNot.length > 0 && pageNot.every((r) => picked.has(r.key));
  const pick = (key, on) => setPicked((prev) => { const next = new Set(prev); if (on) next.add(key); else next.delete(key); return next; });
  const pickAllShown = (on) => setPicked((prev) => { const next = new Set(prev); pageNot.forEach((r) => (on ? next.add(r.key) : next.delete(r.key))); return next; });

  // The customer's sites when the schedule being deleted is for all its sites (several sites only).
  const removingSites = (() => {
    if (!removing || removing.group || removing.site) return null;
    const c = (options.customers || []).find((x) => x.id === removing.customer?.id);
    return c && c.sites.length > 1 ? c.sites : null;
  })();
  const askRemove = (s) => {
    const c = !s.group && !s.site ? (options.customers || []).find((x) => x.id === s.customer?.id) : null;
    // sites whose call someone has acted on can't be deleted: not ticked
    setDropSites(new Set(c ? c.sites.filter((st) => !(s.started_sites || []).includes(st.id)).map((st) => st.id) : []));
    setRemoving(s);
  };
  const busySites = new Set(removing?.started_sites || []);
  const partRemove = Boolean(removingSites) && dropSites.size < removingSites.length;
  // Not at all while a call of it is being worked on (a one-site / group schedule, or every site busy-or-kept).
  const blockRemove = Boolean(removing?.started_call) && (!removingSites || !partRemove);

  async function remove() {
    setError("");
    try {
      if (partRemove) {
        // Some sites only: the schedule stays for the other sites (one schedule per site).
        const keep = removingSites.filter((st) => !dropSites.has(st.id));
        const out = await saveSchedule(removing.id, { ...bodyOf(formOf(removing)), targets: keep.map((st) => ({ company_id: removing.customer.id, site_id: st.id })) });
        setSchedules(out.schedules);
        const n = Number(out.removed_calls || 0);
        setNotice(`Schedule deleted for ${dropSites.size} site${dropSites.size === 1 ? "" : "s"}; it stays for ${keep.map((st) => st.name).join(", ")}.${n ? ` ${n} waiting call${n === 1 ? " was" : "s were"} removed from the Home page.` : ""}`);
        setRemoving(null);
        return;
      }
      const out = await deleteSchedule(removing.id);
      setSchedules(out.schedules);
      const n = Number(out.removed_calls || 0);
      setNotice(`Schedule deleted.${n ? ` ${n} waiting call${n === 1 ? " was" : "s were"} removed from the Home page.` : ""}`);
    } catch (err) {
      setError(err.message);
    }
    setRemoving(null);
  }

  return (
    <>
      <PageHead
        title="Call schedule"
        sub="Only the customers and sites set here get feedback calls. Each call shows on the Home page on its due date."
        actions={
          // Always here: with rows ticked it opens Add schedule with them picked, else an empty one.
          <button type="button" className="fb-btn fb-btn-primary" onClick={() => { setNewTargets(pickedRows.length ? pickedRows.flatMap((r) => r.targets) : null); setEditing("new"); }}>
            <FiPlus aria-hidden="true" /> Add schedule{pickedRows.length ? ` (${pickedRows.length})` : ""}
          </button>
        }
      />
      <Toast notice={notice ? { text: notice } : null} onClose={clearNotice} />
      <ErrorBox error={error} />
      {/* Ended schedules are handled on the Alerts page. */}

      {/* At a glance: click a tile to open that list */}
      <div className="cs-stats">
        {[
          { key: "NOT", tone: "amber", icon: FiAlertCircle, value: unscheduled.length, label: "Not scheduled", sub: "No feedback calls yet", onClick: () => setView("NOT"), on: view === "NOT" },
          { key: "SCHEDULED", tone: "blue", icon: FiCalendar, value: schedules.length, label: "Scheduled", sub: "Customers & sites with a plan", onClick: () => setView("SCHEDULED"), on: view === "SCHEDULED" },
          { key: "ENDED", tone: "red", icon: FiBell, value: schedules.filter((x) => x.ended).length, label: "Ended", sub: "Open Alerts to act", onClick: () => navigate(`${FEEDBACK_HOME}/alerts`, { state: { from: "schedule" } }) },
        ].map(({ key, tone, icon, value, label, sub, onClick, on }) => {
          const Icon = icon;
          const Tag = onClick ? "button" : "div";
          return (
            <Tag key={key} {...(onClick ? { type: "button", onClick } : {})} className={`cs-stat ${tone} ${on ? "is-on" : ""} ${key === "ENDED" && !value ? "is-calm" : ""}`}>
              <Icon className="cs-stat-bg" aria-hidden="true" />
              <span className="cs-stat-ic"><Icon /></span>
              <span className="cs-stat-text">
                <small>{label}</small>
                <b>{value}</b>
                <em>{sub}</em>
              </span>
            </Tag>
          );
        })}
      </div>

      <Card bodyClass="is-flush">
        <div className="fb-filters">
          <label className="cs-search">
            <FiSearch aria-hidden="true" />
            <input placeholder="Search customer or site" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search customer or site" />
            {q && <button type="button" onClick={() => { setQ(""); setPage(1); }} aria-label="Clear search"><FiX /></button>}
          </label>
          <span className="cs-hint">
            {view === "NOT" ? "Tick customers or sites, then Add schedule" : `${schedules.filter((s) => s.is_active).length} on · ${schedules.length} scheduled`}
          </span>
          {/* Scheduled / Not scheduled / All - in the right corner */}
          <div style={{ marginLeft: "auto" }}>
            <Segmented
              label="Show"
              value={view}
              onChange={setView}
              options={[
                { value: "NOT", label: `Not scheduled (${unscheduled.length})` },
                { value: "SCHEDULED", label: `Scheduled (${schedules.length})` },
                { value: "ALL", label: "All" },
              ]}
            />
          </div>
        </div>
        {!shown.length && !shownNot.length ? (
          <Empty
            title={t ? "Nothing matches" : view === "NOT" ? "Everything is scheduled" : "No schedules yet"}
            text={t ? "Clear the search." : view === "NOT" ? "Every customer and site has a call schedule." : "Add one: pick a customer (or one of its sites) and how often to call. Sites without a schedule get no feedback calls."}
          />
        ) : (
          <div className="fb-table-wrap">
            <table className="fb-table cs-table">
              <thead>
                <tr>
                  {pageNot.length > 0 && (
                    <th className="fb-check-col">
                      <input type="checkbox" checked={allShownPicked} onChange={(e) => pickAllShown(e.target.checked)} aria-label="Tick every not scheduled row on this page" />
                    </th>
                  )}
                  <th>Customer · Site</th>
                  {view === "NOT" ? (
                    // Not scheduled only: no call columns (they would all be empty)
                    <>
                      <th>Sites</th>
                      <th>Status</th>
                    </>
                  ) : (
                    <>
                      <th>When to call</th>
                      <th>From</th>
                      <th>Calls made</th>
                      <th aria-label="Actions" />
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {pageShown.map((s) => (
                  <tr key={s.id} className={s.is_active ? "" : "fb-row-off"}>
                    {pageNot.length > 0 && <td className="fb-check-col" />}
                    <td>
                      <WhoCell customer={s.customer} site={s.site} allSites={s.group ? "Group head" : "All sites"} />
                    </td>
                    <td className="fb-small" style={{ maxWidth: 320 }}>
                      <span className="cs-rule"><FiRepeat aria-hidden="true" /> {s.text}</span>
                      {s.note && <div className="fb-muted" style={{ marginTop: 4 }}>{s.note}</div>}
                    </td>
                    <td className="fb-small" style={{ whiteSpace: "nowrap" }}>
                      {formatDay(s.start_date)}
                      {s.end_date ? ` – ${formatDay(s.end_date)}` : ""}
                      {s.ended && (
                        <div>
                          <span className="fb-ended-chip">Ended · take action</span>
                        </div>
                      )}
                    </td>
                    <td className="fb-small">
                      {s.calls_made ? (
                        <span className="cs-calls"><b>{s.calls_made}</b> · last due {formatDay(s.last_due_date)}</span>
                      ) : (
                        <Chip>None yet</Chip>
                      )}
                    </td>
                    <td className="fb-right" style={{ whiteSpace: "nowrap" }}>
                      <button type="button" className="fb-btn fb-btn-sm" onClick={() => setEditing(s)} aria-label="Edit">
                        <FiEdit2 aria-hidden="true" /> Edit
                      </button>{" "}
                      <button type="button" className="fb-btn fb-btn-sm fb-btn-danger-outline" onClick={() => askRemove(s)} aria-label="Delete">
                        <FiTrash2 aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
                {/* Not scheduled: no calls are made; Schedule opens Add schedule with it picked */}
                {pageNot.map((r) => (
                  <tr key={`not-${r.key}`} className={`fb-row-unscheduled ${picked.has(r.key) ? "is-picked" : ""}`} onClick={() => pick(r.key, !picked.has(r.key))}>
                    <td className="fb-check-col" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={picked.has(r.key)} onChange={(e) => pick(r.key, e.target.checked)} aria-label={`Tick ${r.customer.name}${r.site ? ` ${r.site.name}` : ""}`} />
                    </td>
                    <td>
                      <WhoCell customer={r.customer} site={r.site} allSites={`All ${r.sites} sites`} />
                    </td>
                    {view === "NOT" && (
                      <td><span className="cs-sites">{r.site ? "1 site" : `${r.sites} sites`}</span></td>
                    )}
                    {/* one cell across the call columns: nothing to show until it is scheduled */}
                    <td colSpan={view === "NOT" ? 1 : 4}>
                      <span className="cs-status"><i aria-hidden="true" />No calls yet</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {total > PAGE_SIZE && (
          <div className="fb-pager">
            <span>
              {from + 1}–{Math.min(from + PAGE_SIZE, total)} of {total}
            </span>
            <div className="fb-row" style={{ gap: 8 }}>
              <button type="button" className="fb-btn fb-btn-sm" disabled={at <= 1} onClick={() => setPage(at - 1)}>
                Previous
              </button>
              {/* page numbers: 5 around the open page, the first / last, "…" between */}
              {pageNumbers(at, pages).map((n) => typeof n === "string" ? (
                <span key={n} className="fb-page-gap" aria-hidden="true">…</span>
              ) : (
                <button key={n} type="button" className={`fb-btn fb-btn-sm fb-page-no ${n === at ? "is-on" : ""}`} aria-current={n === at ? "page" : undefined} onClick={() => setPage(n)}>
                  {n}
                </button>
              ))}
              <button type="button" className="fb-btn fb-btn-sm" disabled={at >= pages} onClick={() => setPage(at + 1)}>
                Next
              </button>
            </div>
          </div>
        )}
      </Card>

      {/* Ticked rows: a bar at the bottom to schedule them together */}
      {pickedRows.length > 0 && !editing && (
        <div className="cs-selbar" role="region" aria-label="Ticked customers and sites">
          <span className="cs-selbar-n"><FiCheckCircle aria-hidden="true" /> {pickedRows.length} selected</span>
          <button type="button" className="cs-selbar-clear" onClick={() => setPicked(new Set())}>Clear</button>
          <button type="button" className="fb-btn fb-btn-primary" onClick={() => { setNewTargets(pickedRows.flatMap((r) => r.targets)); setEditing("new"); }}>
            <FiPlus aria-hidden="true" /> Add schedule
          </button>
        </div>
      )}

      {editing && (
        <ScheduleForm
          schedule={editing === "new" ? null : editing}
          schedules={schedules}
          options={options}
          targets={editing === "new" ? newTargets : null}
          onClose={() => setEditing(null)}
          onSaved={(text) => {
            setEditing(null);
            setNotice(text);
            setPicked(new Set());
            load();
          }}
        />
      )}
      {removing && (
        <Modal
          title="Delete this schedule?"
          onClose={() => setRemoving(null)}
          footer={
            <>
              <button type="button" className="fb-btn" onClick={() => setRemoving(null)}>
                Cancel
              </button>
              <button type="button" className="fb-btn fb-btn-danger" onClick={remove} disabled={blockRemove || (Boolean(removingSites) && !dropSites.size)}>
                {partRemove ? `Delete for ${dropSites.size} site${dropSites.size === 1 ? "" : "s"}` : "Delete"}
              </button>
            </>
          }
        >
          <p>
            {removing.customer.name}
            {removing.site ? ` · ${removing.site.name}` : " · all sites"}: {removing.text}. No new calls will be made for {removingSites ? "the sites ticked below" : "it"}. Their calls nobody has started yet are removed from the Home page; calls already taken or worked on stay.
          </p>
          {removing.started_call && (
            <div className="fb-keep-block">
              {removingSites
                ? `Sites with a call someone has already worked on can't be deleted until that call is done.`
                : `Can't delete: someone has already worked on its call (due ${formatDay(removing.started_call.due_date)}${removing.started_call.by ? `, with ${removing.started_call.by}` : ""}). Delete it after that call is done.`}
            </div>
          )}
          {removingSites && (
            <div className="fb-keep">
              <div className="fb-keep-head">
                <b>Delete for</b>
                <span className="fb-muted">
                  {partRemove ? `${dropSites.size} of ${removingSites.length} sites · the others keep their calls` : `All ${removingSites.length} sites · untick a site to keep its calls`}
                </span>
              </div>
              {removingSites.map((st) => {
                const on = dropSites.has(st.id);
                const busy = busySites.has(st.id);
                return (
                  <label key={st.id} className={`fb-keep-opt ${on ? "is-drop" : ""} ${busy ? "is-busy" : ""}`}>
                    <input type="checkbox" checked={on} disabled={busy} onChange={() => setDropSites((prev) => { const next = new Set(prev); if (next.has(st.id)) next.delete(st.id); else next.add(st.id); return next; })} />
                    <span className="fb-strong">{st.name || st.id}</span>
                    {st.city && <span className="fb-muted">{st.city}</span>}
                    {busy ? <span className="fb-keep-tag is-busy">Call in progress</span> : on ? <span className="fb-keep-tag">Delete</span> : <span className="fb-keep-tag is-keep">Keeps calls</span>}
                  </label>
                );
              })}
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
