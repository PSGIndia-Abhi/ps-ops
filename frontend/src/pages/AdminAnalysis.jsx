import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FaEye } from "react-icons/fa";
import { apiFetch } from "../api";
import { formatDate } from "../utils/date";
import ServiceStatusDonut from "../components/ServiceStatusDonut";
import FilterSelect from "../components/FilterSelect";
import "./AdminAnalysis.css";

const ICONS = {
  arrow: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 17L17 7M9 7h8v8" />
    </svg>
  ),
  calendar: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  ),
  check: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <path d="M8 12.5l2.5 2.5L16 9" />
    </svg>
  ),
  clock: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 7v5l3 3" />
    </svg>
  ),
  alert: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3l10 18H2L12 3z" />
      <line x1="12" y1="10" x2="12" y2="14" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  ),
  users: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  ),
  filter: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </svg>
  ),
  userCheck: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <polyline points="17 11 19 13 23 9" />
    </svg>
  ),
  spinner: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12a9 9 0 1 1-9-9" />
    </svg>
  ),
  pipeline: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="6" y1="12" x2="18" y2="12" />
      <line x1="10" y1="18" x2="14" y2="18" />
    </svg>
  ),
  pieChart: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
      <path d="M22 12A10 10 0 0 0 12 2v10z" />
    </svg>
  ),
  clipboard: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <line x1="8" y1="8" x2="16" y2="8" />
      <line x1="8" y1="12" x2="16" y2="12" />
      <line x1="8" y1="16" x2="12" y2="16" />
    </svg>
  ),
};

// The API counts Created jobs as Not Started and Paused jobs as In Progress.
const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "NOT_STARTED", label: "Not Started" },
  { value: "IN_PROGRESS", label: "In Progress" },
  { value: "COMPLETED", label: "Completed" },
];

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const TILES = [
  {
    key: "scheduled",
    dataset: "tile-scheduled",
    label: "Scheduled",
    dynamicSub: true,
    color: "#2563eb",
    icon: "calendar",
    format: (v) => v ?? 0,
  },
  {
    key: "completed",
    dataset: "tile-completed",
    label: "Completed",
    dynamicSub: true,
    color: "#15803d",
    icon: "check",
    format: (v) => v ?? 0,
  },
  {
    key: "notStarted",
    dataset: "tile-not-started",
    label: "Jobs not started",
    dynamicSub: true,
    color: "#6d28d9",
    icon: "clipboard",
    format: (v) => v ?? 0,
  },
  {
    key: "pending",
    dataset: "tile-pending",
    label: "Pending",
    sub: (t) => `Time passed today${t?.noTimeToday ? `. ${plural(t.noTimeToday, "job")} without a time` : ""}`,
    color: "#c2570c",
    icon: "clock",
    format: (v) => v ?? 0,
  },
  {
    key: "overdue",
    dataset: "tile-overdue",
    label: "Overdue",
    sub: (tiles) => (tiles?.overdueSince ? `Before today, since ${formatDate(tiles.overdueSince)}` : "Before today"),
    color: "#dc2626",
    icon: "alert",
    format: (v) => v ?? 0,
  },
];

// Second row: what needs someone to act (GET /api/dashboard/attention, which says what each counts).
// `to` = the list a card opens, with the same filters.
const ATTENTION_CARDS = [
  { key: "notStarted", label: "Technicians not started", icon: "userCheck", tone: "violet", to: "/admin/analysis/attention-technicians",
    sub: (a) => (a.withWork ? `of ${a.withWork} with work${a.teamIsToday ? " today" : ""}` : `No one has work${a.teamIsToday ? " today" : ""}`) },
  { key: "inProgress", label: "In progress now", icon: "spinner", tone: "blue", to: "/admin/analysis/attention-in-progress",
    sub: (a) => (a.inProgressOld ? `Today's visits. ${a.inProgressOld} more from earlier days` : "Today's visits") },
  { key: "upcoming", label: "Upcoming", icon: "clock", tone: "amber", to: "/admin/analysis/tile-tomorrow", tomorrow: true,
    sub: () => `Jobs for tomorrow, ${formatDate(todayStr(1))}` },
  { key: "approvals", label: "Approvals pending", icon: "clipboard", tone: "teal", to: "/admin/analysis/attention-approvals",
    sub: (a) => `${plural(a.visitApprovals, "visit")}, ${plural(a.cardApprovals, "service card")}` },
  { key: "newRequests", label: "New service requests", icon: "calendar", tone: "red", to: "/admin/service-requests",
    sub: () => "From clients, not handled yet" },
];
const TEAM_TONE = { "Not started": "metric-bad", Working: "metric-info", Done: "metric-good" };

const BRIGADE_GROUP = "Brigade Group";
const FILTER_DELAY_MS = 350; // several ticks in a row load once

function todayStr(addDays = 0) {
  const now = new Date(); // local date: toISOString() is still on yesterday before 5:30 AM
  now.setDate(now.getDate() + addDays);
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

// Good Morning / Afternoon / Evening / Night — based on the viewer's local
// clock, recomputed on every render.
function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good Morning";
  if (hour < 17) return "Good Afternoon";
  if (hour < 21) return "Good Evening";
  return "Good Night";
}

// dd/mm/yyyy display text for the "From" field's overlay (see render) —
// the native <input type="date"> underneath keeps "YYYY-MM-DD" throughout,
// unchanged, for its own value/onChange and everything downstream.
function toDDMMYYYY(ymd) {
  if (!ymd) return "";
  const [y, m, d] = ymd.split("-");
  return `${d}/${m}/${y}`;
}

// Turns the active from/to filter into a human label used on tile
// subtitles and widget headers — a single DD/MM/YYYY date, or a range of
// two. No "Today" special-case: every displayed date on this dashboard
// renders through the same DD/MM/YYYY formatDate() (see utils/date.js) so
// the format stays consistent regardless of which date happens to be
// selected.
function formatRangeLabel(from, to) {
  if (!from || !to) return "";
  if (from === to) return formatDate(from);
  return `${formatDate(from)} – ${formatDate(to)}`;
}

function customerStatusClass(status) {
  if (status === "Overdue") return "metric-bad";
  if (status === "Pending") return "metric-warn";
  return "metric-info";
}

// row.oldestDue: the date of the customer's oldest open service.
function customerStatusText(row) {
  if (row.status === "Overdue") return `Overdue since ${formatDate(row.oldestDue)}`;
  return row.status === "Pending" ? "Due today" : `Upcoming, ${formatDate(row.oldestDue)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dayName(ymd) {
  if (ymd === todayStr()) return "Today";
  if (ymd === todayStr(1)) return "Tomorrow";
  return new Date(`${ymd}T00:00:00`).toLocaleDateString("en-GB", { weekday: "long" });
}

// One white box: icon, title and its link on one line, then the content (or the `empty` message).
function Widget({ icon, tone, title, href, linkText = "View all", empty, children }) {
  return (
    <section className="widget-card">
      <header className="widget-head">
        <span className={`widget-head-icon whead-${tone}`}>{ICONS[icon]}</span>
        <h3>{title}</h3>
        {href && <a href={href} target="_blank" rel="noopener noreferrer">{linkText}</a>}
      </header>
      {empty ? <div className="widget-empty">{empty}</div> : children}
    </section>
  );
}

// The page's filters, with tomorrow in place of the chosen dates (the Upcoming card).
function forTomorrow(queryString) {
  const params = new URLSearchParams(queryString);
  params.set("from", todayStr(1));
  params.set("to", todayStr(1));
  return params.toString();
}

// Auto-refresh cadence for the Analysis dashboard's data fetch.
const REFRESH_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes

// Opens on today's work; Reset comes back to it.
const defaultFilters = () => ({
  from: todayStr(),
  to: todayStr(),
  status: "",
  companyIds: [],
  technicianIds: [],
});

export default function AdminAnalysis() {
  const navigate = useNavigate();

  const [tiles, setTiles] = useState(null);
  const [overview, setOverview] = useState(null);
  const [team, setTeam] = useState(null);
  const [actionItems, setActionItems] = useState(null);
  const [attention, setAttention] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [filters, setFilters] = useState(defaultFilters);
  const [companies, setCompanies] = useState([]);
  const [technicians, setTechnicians] = useState([]);

  // Customer and Technician choices, loaded once. The backend gives the Admin Assistant only their
  // own branch's technicians.
  useEffect(() => {
    let isMounted = true;
    async function load(url, set) {
      try {
        const res = await apiFetch(url);
        const data = res?.ok ? await res.json() : null;
        if (isMounted && Array.isArray(data)) set(data);
      } catch (err) {
        console.error("Failed to load filter options", err);
      }
    }
    load("/api/companies", setCompanies);
    load("/api/users?role=technician", setTechnicians);
    return () => {
      isMounted = false;
    };
  }, []);

  const companyOptions = useMemo(() => [
    { value: "", label: "All customers" },
    ...companies
      .filter((c) => c.group_name !== BRIGADE_GROUP)
      .map((c) => ({ value: String(c.id), label: String(c.name || "").trim() || "No name" }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ], [companies]);
  const technicianOptions = useMemo(() => [
    { value: "", label: "All technicians" },
    ...technicians
      .map((t) => ({ value: String(t.id), label: String(t.name || "").trim() || "No name" }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ], [technicians]);

  const dateError = !filters.from || !filters.to
    ? "Pick both dates."
    : filters.from > filters.to ? "From must be on or before To." : "";

  // Every row ticked is the same as no filter.
  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    if (filters.status) params.set("status", filters.status);
    const picked = (ids, options) => ids.length > 0 && ids.length < options.length - 1;
    if (picked(filters.companyIds, companyOptions)) params.set("companyIds", filters.companyIds.join(","));
    if (picked(filters.technicianIds, technicianOptions)) params.set("technicianIds", filters.technicianIds.join(","));
    return params.toString();
  }, [filters, companyOptions, technicianOptions]);

  // Stable per-queryString loader so the Service Status widget's own
  // "Retry" button can re-run the same fetch the page uses, instead of a
  // full page reload.
  const loadData = useCallback(async ({ isMounted = () => true } = {}) => {
    try {
      setLoading(true);
      setError(null);
      const [tilesRes, overviewRes, teamRes, actionRes, attentionRes, tomorrowRes] = await Promise.all([
        apiFetch(`/api/dashboard/top-tiles?${queryString}`),
        apiFetch(`/api/dashboard/service-overview?${queryString}`),
        apiFetch(`/api/dashboard/team-overview?${queryString}`),
        apiFetch(`/api/dashboard/overdue-overview?${queryString}`),
        apiFetch(`/api/dashboard/attention?${queryString}`),
        apiFetch(`/api/dashboard/top-tiles?${forTomorrow(queryString)}`),
      ]);

      if (!tilesRes?.ok || !overviewRes?.ok || !teamRes?.ok || !actionRes?.ok || !attentionRes?.ok || !tomorrowRes?.ok) {
        throw new Error("Failed to load analysis data");
      }

      const [tilesData, overviewData, teamData, actionData, attentionData, tomorrowData] = await Promise.all([
        tilesRes.json(),
        overviewRes.json(),
        teamRes.json(),
        actionRes.json(),
        attentionRes.json(),
        tomorrowRes.json(),
      ]);

      if (!isMounted()) return;
      setTiles(tilesData);
      setOverview(overviewData);
      setTeam(teamData);
      setActionItems(actionData);
      setAttention({ ...attentionData, upcoming: tomorrowData.notStarted ?? 0 });
    } catch (err) {
      console.error(err);
      if (isMounted()) setError(err.message || "Failed to load analysis data");
    } finally {
      if (isMounted()) setLoading(false);
    }
  }, [queryString]);

  // Bumped by manualRefresh() (the Retry button) to force the effect below
  // to tear down its current interval and start a fresh one — so a manual
  // refresh resets the 10-minute countdown instead of the old interval
  // firing again right on its heels.
  const [refreshNonce, setRefreshNonce] = useState(0);
  const manualRefresh = useCallback(() => setRefreshNonce((n) => n + 1), []);

  useEffect(() => {
    let mounted = true;
    const isMounted = () => mounted;

    if (dateError) return undefined;
    const first = setTimeout(() => loadData({ isMounted }), FILTER_DELAY_MS);
    // Only one interval is ever live: the cleanup below always clears the
    // previous one (on every dep change — queryString via loadData, or a
    // manual refresh via refreshNonce — and on unmount) before this effect
    // can set a new one.
    const interval = setInterval(() => loadData({ isMounted }), REFRESH_INTERVAL_MS);
    return () => {
      mounted = false;
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [loadData, refreshNonce, dateError]);

  function updateFilter(key, value) {
    setFilters((prev) => ({ ...prev, [key]: value }));
  }

  function resetFilters() {
    setFilters(defaultFilters());
  }

  const hasFilters = Boolean(filters.status || filters.companyIds.length || filters.technicianIds.length)
    || filters.from !== todayStr() || filters.to !== todayStr();

  const rangeLabel = formatRangeLabel(filters.from, filters.to);

  const statusBreakdown = overview?.statusBreakdown || null;
  const pendingCustomers = overview?.customerPendingServices || [];

  // Only real upcoming dates: today onward, at least one service scheduled
  // (the API's window includes zero-count days too), capped to the next 5
  // — the rest live behind "View Calendar".
  const upcomingServices = (team?.upcomingServices || [])
    .filter((day) => day.count > 0 && day.date >= todayStr())
    .slice(0, 5);
  const overdueServices = actionItems?.overdueServices || [];

  return (
    <div className="analysis-page">
      <div className="analysis-header">
        <div>
          <h1>{getGreeting()}</h1>
          <p>Overview of BestServe services</p>
        </div>

        <div className="analysis-header-controls">
          <div className="date-range-group">
            <label className="date-field">
              <span>From</span>
              {/* Same native date input as before (same box, same
                  click-to-open picker, same value/onChange) — the overlay
                  span just paints dd/mm/yyyy on top of it. The input's own
                  text is made transparent via CSS so only the overlay
                  shows, but every native behavior (typing, the calendar
                  popup, keyboard nav) still belongs to the real input. */}
              <span className="date-input-wrap">
                <input
                  type="date"
                  className="date-input-native"
                  value={filters.from}
                  max={filters.to}
                  onChange={(e) => updateFilter("from", e.target.value)}
                />
                <span className="date-display-overlay" aria-hidden="true">
                  {toDDMMYYYY(filters.from)}
                </span>
              </span>
            </label>
            <label className="date-field">
              <span>To</span>
              <span className="date-input-wrap">
                <input
                  type="date"
                  className="date-input-native"
                  value={filters.to}
                  min={filters.from}
                  onChange={(e) => updateFilter("to", e.target.value)}
                />
                <span className="date-display-overlay" aria-hidden="true">
                  {toDDMMYYYY(filters.to)}
                </span>
              </span>
            </label>
          </div>

          <FilterSelect label="Customer" multiple floating searchable searchPlaceholder="Search customers…" value={filters.companyIds} options={companyOptions} onChange={(ids) => updateFilter("companyIds", ids)} />
          <FilterSelect label="Technician" multiple floating searchable searchPlaceholder="Search technicians…" value={filters.technicianIds} options={technicianOptions} onChange={(ids) => updateFilter("technicianIds", ids)} />
          <FilterSelect label="Status" floating value={filters.status} options={STATUS_OPTIONS} onChange={(status) => updateFilter("status", status)} />
          {hasFilters && (
            <button type="button" className="filter-reset-btn" onClick={resetFilters}>Reset</button>
          )}
        </div>
      </div>

      {dateError && <div className="analysis-error" role="alert">{dateError}</div>}
      {error && <div className="analysis-error">{error}</div>}

      {/* ---------- TOP KPI TILES ---------- */}
      <div className="analysis-tiles">
        {TILES.map((tile) => {
          const data = loading ? null : tiles;
          // Each tile opens the list behind its number (analysisDatasets.jsx),
          // with the same filters as the dashboard.
          return (
            <button
              type="button"
              className="analysis-tile analysis-tile-link"
              key={tile.key}
              style={{ background: tile.color }}
              title={`View ${tile.label.toLowerCase()} details`}
              onClick={() => navigate(`/admin/analysis/${tile.dataset}?${queryString}`)}
            >
              <div className="analysis-tile-body">
                <div className="analysis-tile-label">{tile.label}</div>
                <div className="analysis-tile-value">
                  {data ? tile.format(data[tile.key]) : "—"}
                </div>
                <div className="analysis-tile-sub">
                  {tile.dynamicSub ? rangeLabel : typeof tile.sub === "function" ? tile.sub(data) : tile.sub}
                </div>
              </div>
              <span className="analysis-tile-icon">{ICONS[tile.icon]}</span>
            </button>
          );
        })}
      </div>

      {/* ---------- WHAT NEEDS SOMEONE TO ACT ---------- */}
      <div className="attention-cards">
        {ATTENTION_CARDS.map((card) => {
          const ready = !loading && attention;
          return (
            <button type="button" key={card.key} className={`attention-card attention-${card.tone}`} onClick={() => navigate(card.to.startsWith("/admin/analysis") ? `${card.to}?${card.tomorrow ? forTomorrow(queryString) : queryString}` : card.to)}>
              <span className="attention-icon">{ICONS[card.icon]}</span>
              <span className="attention-body">
                <strong>{ready ? attention[card.key] : "—"}</strong>
                <b>{card.label}</b>
                <small>{ready ? card.sub(attention) : "\u00a0"}</small>
              </span>
              <span className="card-arrow" aria-hidden="true">{ICONS.arrow}</span>
            </button>
          );
        })}
      </div>

      {/* ---------- TECHNICIANS / STATUS / CUSTOMERS ---------- */}
      <div className="analysis-widgets">
        <Widget
          icon="userCheck" tone="violet" title={attention?.teamIsToday ? "Technicians Today" : "Technicians"}
          href={`/admin/analysis/attention-technicians?${queryString}`}
          empty={!loading && !attention?.technicians.length && (attention?.teamIsToday ? "No technician has work today" : "No technician has work in these dates")}
        >
          <ul className="widget-list">
            {(loading ? [] : attention?.technicians || []).map((t) => (
              <li key={t.technicianId}>
                <span className="dash-avatar" aria-hidden="true">{String(t.technicianName || "?").trim().charAt(0).toUpperCase()}</span>
                <span className="dash-main">
                  <b>{t.technicianName}</b>
                  <small>{t.done} of {plural(t.total, "service")} done</small>
                </span>
                <span className={`dash-end ${TEAM_TONE[t.status]}`}>{t.status}</span>
              </li>
            ))}
          </ul>
        </Widget>

        <Widget icon="pieChart" tone="amber" title="Service Status">
          <ServiceStatusDonut
            data={statusBreakdown}
            loading={loading}
            error={error}
            onRetry={manualRefresh}
          />
        </Widget>

        <Widget
          icon="users" tone="teal" title="Customer Pending Services"
          href={`/admin/analysis/pending-customers?${queryString}`}
          empty={!loading && pendingCustomers.length === 0 && "No pending services 🎉"}
        >
          <ul className="widget-list">
            {(loading ? [] : pendingCustomers).map((row) => (
              <li key={row.companyId}>
                <span className="dash-main">
                  <b>{row.companyName}</b>
                  <small className={customerStatusClass(row.status)}>{customerStatusText(row)}</small>
                </span>
                <span className="dash-end"><b>{row.pending}</b> open</span>
              </li>
            ))}
          </ul>
        </Widget>
      </div>

      {/* ---------- OVERDUE ACTION LIST / UPCOMING ---------- */}
      <div className="analysis-widgets-wide">
        <Widget
          icon="alert" tone="red" title="Overdue Services - Action Required"
          href={`/admin/analysis/overdue-services?${queryString}`}
          empty={!loading && overdueServices.length === 0 && "No overdue services 🎉"}
        >
          <div className="table-scroll">
            <table className="widget-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Service</th>
                  <th>Employee</th>
                  <th>Due date</th>
                  <th>Late by</th>
                  <th aria-label="View job" />
                </tr>
              </thead>
              <tbody>
                {(loading ? [] : overdueServices).map((row) => (
                  <tr key={row.jobId}>
                    <td><b>{row.companyName}</b><small>{row.siteName}</small></td>
                    <td>{row.service}</td>
                    <td>{row.employee}</td>
                    <td className="cell-nowrap">{formatDate(row.dueDate)}</td>
                    <td className="cell-nowrap metric-bad">{plural(row.daysLate, "day")}</td>
                    <td>
                      <button
                        type="button"
                        className="row-action-btn"
                        title="View job"
                        onClick={() => navigate(`/admin/jobs/${row.jobId}`)}
                      >
                        <FaEye />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Widget>

        <Widget
          icon="calendar" tone="blue" title="Upcoming Services" linkText="Calendar"
          href={`/admin/analysis/upcoming-calendar?${queryString}`}
          empty={!loading && upcomingServices.length === 0 && "No upcoming services"}
        >
          <ul className="widget-list">
            {(loading ? [] : upcomingServices).map((day) => (
              <li key={day.date}>
                <span className="dash-date" aria-hidden="true">
                  <b>{day.date.slice(8)}</b>
                  <small>{MONTHS[Number(day.date.slice(5, 7)) - 1]}</small>
                </span>
                <span className="dash-main"><b>{dayName(day.date)}</b><small>{formatDate(day.date)}</small></span>
                <span className="dash-end"><b>{day.count}</b> {day.count === 1 ? "job" : "jobs"}</span>
              </li>
            ))}
          </ul>
        </Widget>
      </div>
    </div>
  );
}
