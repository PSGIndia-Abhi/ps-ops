import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  HiOutlineArrowPath,
  HiOutlineCheckCircle,
  HiOutlineClipboardDocumentCheck,
  HiOutlineClock,
  HiOutlineExclamationTriangle,
  HiOutlinePhone,
  HiOutlineUserMinus,
  HiOutlineWrenchScrewdriver,
  HiOutlineXMark,
} from "react-icons/hi2";
import { apiFetch, safeJson } from "../api";
import FilterSelect from "../components/FilterSelect";
import { Sk } from "../components/Skeleton";
import "./AdminAnalysis.css";

// Admin Panel > Dashboard (Admin; Admin Assistant: own branch only, limited by the backend).
// What needs attention in the chosen dates: who has not started, what is pending, what is late and
// what waits for approval. BestServe work only, no Brigade. Everything comes from one request,
// GET /api/dashboard/work-board, which also says what each number counts.

const REFRESH_MS = 5 * 60 * 1000;
const PREVIEW_ROWS = 8;
const BRIGADE_GROUP = "Brigade Group";

const PRESETS = [
  { key: "today", label: "Today" },
  { key: "week", label: "This week" },
  { key: "month", label: "This month" },
  { key: "custom", label: "Custom dates" },
];

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Local calendar dates. Week = Monday to Sunday, month = first to last day.
function presetRange(preset) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  if (preset === "week") {
    const monday = now.getDate() - ((now.getDay() + 6) % 7);
    return { from: ymd(new Date(y, m, monday)), to: ymd(new Date(y, m, monday + 6)) };
  }
  if (preset === "month") return { from: ymd(new Date(y, m, 1)), to: ymd(new Date(y, m + 1, 0)) };
  return { from: ymd(now), to: ymd(now) };
}

// "2026-12-31" -> "31 Dec 2026"
function dayLabel(value) {
  if (!value) return "";
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function monthLabel(value) {
  const [y, m] = value.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
}

function timeLabel(value) {
  if (!value) return "";
  const [h, min] = value.split(":").map(Number);
  return `${h % 12 || 12}:${pad(min)} ${h < 12 ? "AM" : "PM"}`;
}

const whenLabel = (row) => [dayLabel(row.date), timeLabel(row.time)].filter(Boolean).join(", ");
const daysBetween = (a, b) => Math.round((new Date(b.slice(0, 10)) - new Date(a.slice(0, 10))) / 86400000);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const TECH_STATUS = {
  NOT_STARTED: { label: "Not started", tone: "red" },
  WORKING: { label: "Working", tone: "blue" },
  DONE: { label: "Done", tone: "green" },
};

function Place({ row }) {
  return (
    <span className="wb-place">
      <b>{row.customer || "No customer"}</b>
      {row.outlet && row.outlet !== row.customer && <small>{row.outlet}</small>}
    </span>
  );
}

function TechnicianRow({ row, onOpen }) {
  const status = TECH_STATUS[row.status];
  return (
    <li className="wb-row">
      <span className="wb-place">
        <b>{row.name}</b>
        <small>{row.total === 1 ? "1 service" : `${row.done} of ${row.total} services done`}</small>
      </span>
      <span className="wb-mid">
        {row.first && (
          <button type="button" className="wb-link" onClick={() => onOpen(`/admin/jobs/${row.first.jobId}`)}>
            Next: {row.first.customer || "Open job"}
          </button>
        )}
        {row.first && <small>{whenLabel(row.first)}</small>}
      </span>
      <span className={`wb-status wb-${status.tone}`}>{status.label}</span>
      {row.phone ? (
        <a className="wb-call" href={`tel:${row.phone}`} aria-label={`Call ${row.name}`} title={`Call ${row.phone}`}>
          <HiOutlinePhone aria-hidden="true" />
        </a>
      ) : <span className="wb-call-none" />}
    </li>
  );
}

function ServiceRow({ row, today, kind, onOpen }) {
  const late = kind === "overdue" ? daysBetween(row.date, today) : 0;
  return (
    <li>
      <button type="button" className="wb-row wb-row-btn" onClick={() => onOpen(`/admin/jobs/${row.jobId}`)}>
        <Place row={row} />
        <span className="wb-mid">
          <span>{row.service || "Service"}</span>
          <small>{whenLabel(row)}</small>
        </span>
        <span className="wb-end">
          {row.technicians.length
            ? <span>{row.technicians.join(", ")}</span>
            : <span className="wb-status wb-red">Not assigned</span>}
          {kind === "overdue" && <small className="wb-red">{plural(late, "day")} late{row.started ? ", started" : ""}</small>}
        </span>
      </button>
    </li>
  );
}

function ApprovalRow({ row, today, onOpen }) {
  const waiting = row.since ? daysBetween(row.since, today) : null;
  return (
    <li>
      <button
        type="button"
        className="wb-row wb-row-btn"
        onClick={() => onOpen(row.type === "card" ? "/admin/service-cards" : `/admin/jobs/${row.jobId}`)}
      >
        <Place row={row} />
        <span className="wb-mid">
          <span>{row.type === "card" ? "Service card" : "Visit"}</span>
          <small>{row.type === "card" ? monthLabel(row.month) : row.service}</small>
        </span>
        <span className="wb-end">
          <span>{row.technicians.join(", ") || "Not assigned"}</span>
          {waiting !== null && <small>{waiting > 0 ? `Waiting ${plural(waiting, "day")}` : "Sent today"}</small>}
        </span>
      </button>
    </li>
  );
}

function Rows({ kind, rows, today, onOpen }) {
  return (
    <ul className="wb-rows">
      {rows.map((row) => {
        if (kind === "technicians" || kind === "notStarted") return <TechnicianRow key={row.id} row={row} onOpen={onOpen} />;
        if (kind === "approvals") return <ApprovalRow key={`${row.type}-${row.key}`} row={row} today={today} onOpen={onOpen} />;
        return <ServiceRow key={row.key} row={row} today={today} kind={kind} onOpen={onOpen} />;
      })}
    </ul>
  );
}

// The full list behind a card, over the page on the right. Esc or a click outside closes it.
function ListDrawer({ title, kind, rows, count, empty, today, onOpen, onClose }) {
  const closeRef = useRef(null);
  useEffect(() => {
    const before = document.activeElement;
    closeRef.current?.focus();
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, [onClose]);

  return createPortal(
    <div className="wb-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="wb-drawer" role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title} <span>{count}</span></h2>
          <button type="button" ref={closeRef} onClick={onClose} aria-label="Close"><HiOutlineXMark aria-hidden="true" /></button>
        </header>
        <div className="wb-drawer-body">
          {rows.length ? <Rows kind={kind} rows={rows} today={today} onOpen={onOpen} /> : <p className="wb-empty">{empty}</p>}
          {count > rows.length && <p className="wb-note">Showing the first {rows.length} of {count}. Pick a customer or fewer days to see the rest.</p>}
        </div>
      </section>
    </div>,
    document.body
  );
}

function Panel({ title, kind, rows, count, empty, today, onOpen, onAll, className = "" }) {
  return (
    <section className={`wb-panel ${className}`}>
      <header>
        <h2>{title} <span>{count}</span></h2>
        {count > PREVIEW_ROWS && <button type="button" className="wb-link" onClick={onAll}>View all</button>}
      </header>
      {rows.length ? <Rows kind={kind} rows={rows.slice(0, PREVIEW_ROWS)} today={today} onOpen={onOpen} /> : <p className="wb-empty">{empty}</p>}
    </section>
  );
}

export default function AdminAnalysis() {
  const navigate = useNavigate();
  const isAdmin = localStorage.getItem("role")?.trim() === "admin";

  const [preset, setPreset] = useState("today");
  const [custom, setCustom] = useState(() => presetRange("today"));
  const [branchId, setBranchId] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [branches, setBranches] = useState([]);
  const [companies, setCompanies] = useState([]);

  const [result, setResult] = useState({ key: null, data: null, error: "" });
  const [nonce, setNonce] = useState(0); // Refresh / Try again
  const [openList, setOpenList] = useState(null);

  // Lists for the filters. Branch is for the admin only; everyone else is held to their own branch.
  useEffect(() => {
    let live = true;
    const load = async (url, set) => {
      try {
        const res = await apiFetch(url);
        const data = res?.ok ? await safeJson(res) : null;
        if (live && Array.isArray(data)) set(data);
      } catch (err) {
        console.error("Failed to load filter options", err);
      }
    };
    load("/api/companies", setCompanies);
    if (isAdmin) load("/api/branches", setBranches);
    return () => { live = false; };
  }, [isAdmin]);

  const customError = preset !== "custom" ? ""
    : !custom.from || !custom.to ? "Pick both dates."
      : custom.from > custom.to ? "From must be on or before To." : "";

  // Changes only when the filters do; the dates of a preset are worked out at each load, so a page
  // left open overnight moves on to the new day.
  const key = JSON.stringify([preset, preset === "custom" ? custom : null, branchId, companyId]);

  useEffect(() => {
    if (customError) return undefined;
    let live = true;
    async function load() {
      const range = preset === "custom" ? custom : presetRange(preset);
      const q = new URLSearchParams(range);
      if (branchId) q.set("branchId", branchId);
      if (companyId) q.set("companyId", companyId);
      try {
        const res = await apiFetch(`/api/dashboard/work-board?${q}`);
        const body = await safeJson(res);
        if (!res?.ok || !body) throw new Error(body?.error || "Could not load the dashboard");
        if (live) setResult({ key, data: body, error: "" });
      } catch (err) {
        // A failed background refresh keeps the numbers already on the page, with the message above them.
        if (live) setResult((old) => ({ key, data: old.key === key ? old.data : null, error: err.message || "Could not load the dashboard" }));
      }
    }
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [key, nonce, customError, preset, custom, branchId, companyId]);

  const data = !customError && result.key === key ? result.data : null;
  const error = !customError && result.key === key ? result.error : "";
  const loading = !customError && result.key !== key;
  const c = data?.counts;
  const isToday = data ? data.overdueAllEarlier : preset === "today";

  const companyOptions = useMemo(() => [
    { value: "", label: "All customers" },
    ...companies
      .filter((x) => x.group_name !== BRIGADE_GROUP)
      .map((x) => ({ value: x.id, label: x.name }))
      .sort((a, b) => String(a.label).localeCompare(String(b.label))),
  ], [companies]);
  const branchOptions = useMemo(() => [
    { value: "", label: "All branches" },
    ...branches.map((b) => ({ value: b.id, label: b.name })),
  ], [branches]);

  const when = isToday ? "today" : "in these dates";
  const cards = [
    {
      key: "notStarted", title: "Technicians not started", tone: "red", Icon: HiOutlineUserMinus,
      count: c?.notStartedTechnicians, sub: c && (c.technicians ? `of ${plural(c.technicians, "technician")} with work` : `No one has work ${when}`),
      rows: data?.technicians.filter((t) => t.status === "NOT_STARTED"), empty: `Everyone with work ${when} has started.`,
    },
    {
      key: "pending", title: "Services pending", tone: "amber", Icon: HiOutlineClock,
      count: c?.pending, sub: c && (c.unassigned ? `${c.unassigned} not assigned` : "Not started yet"),
      rows: data?.pending, empty: `No services pending ${when}.`,
    },
    {
      key: "inProgress", title: "In progress", tone: "blue", Icon: HiOutlineWrenchScrewdriver,
      count: c?.inProgress, sub: "Work going on", rows: data?.inProgress, empty: "No work is going on.",
    },
    {
      key: "completed", title: "Completed", tone: "green", Icon: HiOutlineCheckCircle,
      count: c?.completed, sub: data && `of ${plural(data.total, "service")} ${when}`, rows: data?.completed, empty: `Nothing completed ${when} yet.`,
    },
    {
      key: "overdue", title: "Overdue", tone: "red", Icon: HiOutlineExclamationTriangle,
      count: c?.overdue, sub: isToday ? "From all earlier days" : "In these dates", rows: data?.overdue, empty: "Nothing is overdue.",
    },
    {
      key: "approvals", title: "Approvals pending", tone: "violet", Icon: HiOutlineClipboardDocumentCheck,
      count: c?.approvals, sub: c && `${plural(c.visitApprovals, "visit")}, ${plural(c.cardApprovals, "service card")}`,
      rows: data?.approvals, empty: "Nothing is waiting for approval.",
    },
  ];
  const technicians = {
    key: "technicians", title: "Technicians", count: c?.technicians, rows: data?.technicians, empty: `No technician has work ${when}.`,
  };
  const pending = cards[1];
  const approvals = cards[5];
  const shownList = data && [...cards, technicians].find((x) => x.key === openList);
  const closeList = useCallback(() => setOpenList(null), []);

  return (
    <div className="wb">
      <div className="wb-head">
        <div>
          <h1>Dashboard</h1>
          <p>
            {data ? (data.range.from === data.range.to ? dayLabel(data.range.from) : `${dayLabel(data.range.from)} to ${dayLabel(data.range.to)}`) : "\u00a0"}
          </p>
        </div>
        <div className="wb-filters">
          <div className="wb-presets" role="group" aria-label="Dates">
            {PRESETS.map((p) => (
              <button key={p.key} type="button" className={preset === p.key ? "on" : ""} aria-pressed={preset === p.key} onClick={() => setPreset(p.key)}>
                {p.label}
              </button>
            ))}
          </div>
          {preset === "custom" && (
            <div className="wb-dates">
              <label>From <input type="date" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom((d) => ({ ...d, from: e.target.value }))} /></label>
              <label>To <input type="date" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom((d) => ({ ...d, to: e.target.value }))} /></label>
            </div>
          )}
          <FilterSelect label="Customer" value={companyId} options={companyOptions} onChange={setCompanyId} searchable searchPlaceholder="Search customers…" floating />
          {isAdmin && <FilterSelect label="Branch" value={branchId} options={branchOptions} onChange={setBranchId} floating />}
          <button type="button" className="wb-refresh" onClick={() => setNonce((n) => n + 1)} aria-label="Refresh" title="Refresh">
            <HiOutlineArrowPath aria-hidden="true" />
          </button>
        </div>
      </div>

      {customError && <p className="wb-error" role="alert">{customError}</p>}
      {error && (
        <p className="wb-error" role="alert">
          {error} <button type="button" className="wb-link" onClick={() => setNonce((n) => n + 1)}>Try again</button>
        </p>
      )}

      {(data || loading) && (
        <div className="wb-cards" aria-busy={loading}>
          {cards.map((card) => (
            <button key={card.key} type="button" className="wb-card" disabled={!data} onClick={() => setOpenList(card.key)}>
              <span className="wb-card-top"><card.Icon className={`wb-${card.tone}`} aria-hidden="true" />{card.title}</span>
              {data
                ? <><strong className={card.count ? `wb-${card.tone}` : "wb-zero"}>{card.count}</strong><small>{card.sub}</small></>
                : <><Sk w={44} h={32} /><Sk w="70%" /></>}
            </button>
          ))}
        </div>
      )}

      {data && (
        <div className="wb-panels">
          <Panel {...technicians} kind="technicians" today={data.today} onOpen={navigate} onAll={() => setOpenList("technicians")} />
          <Panel {...approvals} title="Waiting for approval" kind="approvals" today={data.today} onOpen={navigate} onAll={() => setOpenList("approvals")} />
          <Panel {...pending} title="Customers with pending services" kind="pending" className="wb-wide" today={data.today} onOpen={navigate} onAll={() => setOpenList("pending")} />
        </div>
      )}
      {loading && (
        <div className="wb-panels" aria-hidden="true">
          {[0, 1, 2].map((n) => (
            <div key={n} className={`wb-panel ${n === 2 ? "wb-wide" : ""}`}>
              {[0, 1, 2, 3].map((r) => <Sk key={r} h={40} style={{ display: "block", margin: "10px 0" }} />)}
            </div>
          ))}
        </div>
      )}

      {shownList && (
        <ListDrawer {...shownList} kind={shownList.key} today={data.today} onOpen={navigate} onClose={closeList} />
      )}
    </div>
  );
}
