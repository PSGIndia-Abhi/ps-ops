import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  FiAlertCircle, FiAlertTriangle, FiArrowLeft, FiAward, FiStar, FiThumbsUp, FiCalendar, FiCheckCircle, FiClock, FiDroplet, FiPieChart, FiRepeat, FiSearch,
  FiShuffle, FiTool, FiUsers, FiX, FiXCircle,
} from "react-icons/fi";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { apiFetch, safeJson } from "../../api";
import { BarList, Card, DownloadButtons, FilterBar, FilterSelect, PersonPicker, Pill, StatTile, Table } from "./reportParts";
import TechnicianPetrol, { TechnicianPetrolDownload, TechnicianPetrolRate } from "./TechnicianPetrol";
import { useTechnicianPetrol } from "./useTechnicianPetrol";
import { kpiLink } from "./kpiLink";
import BackButton from "../../components/BackButton";
import { downloadFile } from "./reportUtils";
import "./ReportsHub.css";
import BrandLoader from "../../components/BrandLoader";

/**
 * Reports > Technicians (admin and admin assistant - the assistant sees its own branch).
 * Same layout as the other team reports: period (month or date range), technician picker (all / one),
 * tabs, summary tiles, filters and Excel.
 *   All technicians: Dashboard (done ring, outcome donut, rankings) and a Technicians table.
 *   One technician:  Dashboard, Visits (each visit) and Changes (every reschedule / reassign with reason).
 * API: GET /api/reports/technicians[/:id][/excel]?from=&to=
 */

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
const monthRange = (ym) => {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(y, m, 0);
  const today = new Date();
  return { from: `${ym}-01`, to: ymd(last > today ? today : last) };
};
const showDate = (d) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const showDateTime = (d) =>
  d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
const pct = (a, b) => (b ? Math.round((a * 100) / b) : 0);

const STATUS = {
  SCHEDULED: ["Scheduled", "info"],
  IN_PROGRESS: ["In progress", "warn"],
  AWAITING_APPROVAL: ["Awaiting approval", "warn"],
  COMPLETED: ["Completed", "ok"],
  MISSED: ["Missed", "bad"],
};
const CHANGE = { Rescheduled: ["Rescheduled", "warn"], Reassigned: ["Reassigned", "info"] };
const OUTCOME = [
  ["done", "Done", "#60a5fa"],
  ["missed", "Missed", "#f59e0b"],
  ["pending", "Pending", "#8b5cf6"],
];
const SHOWN = 8;

// mine: the technician's own report (Technician panel > My report): their detail only, from /technicians/me.
export default function TechnicianReports({ mine = false }) {
  const navigate = useNavigate();
  const jobBase = mine ? "/technician/jobs" : "/admin/jobs";
  const [mode, setMode] = useState("month"); // month | custom
  const [month, setMonth] = useState(thisMonth());
  const [from, setFrom] = useState(monthRange(thisMonth()).from);
  const [to, setTo] = useState(monthRange(thisMonth()).to);
  const period = useMemo(() => (mode === "month" ? monthRange(month) : { from, to }), [mode, month, from, to]);
  const qs = `from=${period.from}&to=${period.to}`;

  const [list, setList] = useState(null);
  const [selected, setSelected] = useState(mine ? "me" : null); // technician id ("me" = the logged-in technician)
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [tab, setTab] = useState("dashboard");
  const [search, setSearch] = useState("");
  const NO_F = { branch: "", activity: "", status: "", customer: "", type: "" };
  // A tile opens the list behind its number: one technician's visits (or changes) with that
  // status, or, for the whole team, the technicians list filtered the same way.
  const tileOpen = (detailTab, status, activity) => {
    setSearch("");
    if (selected) {
      setF({ ...NO_F, status });
      setTab(detailTab);
    } else {
      setF({ ...NO_F, activity });
      setTab("technicians");
    }
  };
  const [f, setF] = useState(NO_F);
  const setFilter = (k) => (v) => setF((x) => ({ ...x, [k]: v }));

  const loadList = useCallback(async () => {
    setList(null);
    setError("");
    try {
      const res = await apiFetch(`/api/reports/technicians?${qs}`);
      const data = await safeJson(res);
      if (!res?.ok) throw new Error(data?.error || "Could not load the report");
      setList(data.technicians || []);
    } catch (err) {
      setError(err.message || "Could not load the report");
      setList([]);
    }
  }, [qs]);

  useEffect(() => {
    if (mine) return; // a technician cannot load the full list
    loadList();
  }, [loadList, reloadKey, mine]);

  const loadDetail = useCallback(async (id, live) => {
    setDetail(null);
    try {
      const res = await apiFetch(`/api/reports/technicians/${id}?${qs}`);
      const data = await safeJson(res);
      if (!res?.ok) throw new Error(data?.error || "Could not load the report");
      if (live()) setDetail(data);
    } catch (err) {
      if (live()) setError(err.message || "Could not load the report");
    }
  }, [qs]);

  useEffect(() => {
    if (!selected) return undefined;
    let on = true;
    loadDetail(selected, () => on);
    return () => {
      on = false;
    };
  }, [selected, loadDetail, reloadKey]);

  function pick(id) {
    setSelected(id);
    setTab("dashboard");
    setF(NO_F);
    setSearch("");
  }

  // ---- totals and lists
  const techs = useMemo(() => list || [], [list]);
  const totals = useMemo(
    () => techs.reduce((s, t) => ({
      jobs: s.jobs + t.jobs, visits: s.visits + t.visits, done: s.done + t.done, missed: s.missed + t.missed,
      pending: s.pending + t.pending, rescheduled: s.rescheduled + t.rescheduled, reassigned: s.reassigned + t.reassigned,
    }), { jobs: 0, visits: 0, done: 0, missed: 0, pending: 0, rescheduled: 0, reassigned: 0 }),
    [techs]
  );
  const s = selected ? detail?.summary : totals;
  const name = selected ? detail?.technician?.name || techs.find((t) => t.id === selected)?.name : null;

  const q = search.trim().toLowerCase();
  const match = (...vals) => !q || vals.some((v) => String(v || "").toLowerCase().includes(q));
  const techRows = techs
    .filter((t) => match(t.name, t.branch) && (!f.branch || t.branch === f.branch)
      && (!f.activity || (f.activity === "visits" ? t.visits > 0 : f.activity === "missed" ? t.missed > 0 : f.activity === "changes" ? t.rescheduled + t.reassigned > 0 : t.visits === 0)))
    .sort((a, b) => b.visits - a.visits || String(a.name).localeCompare(String(b.name)));
  const allVisits = detail?.visits || [];
  const allChanges = detail?.changes || [];
  const visits = allVisits.filter((v) => match(v.job_code, v.job_title, v.customer) && (!f.status || v.status === f.status) && (!f.customer || v.customer === f.customer));
  const changes = allChanges.filter((c) => match(c.job_code, c.customer, c.reason, c.by, c.change) && (!f.type || c.type === f.type));
  const filtered = Object.values(f).some(Boolean) || Boolean(q);
  const uniq = (xs) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const count = (shown, all) => (filtered && tab !== "dashboard" ? `${shown} of ${all}` : all);

  const tabs = selected
    ? [["dashboard", "Dashboard"], ["visits", "Visits", detail ? count(visits.length, allVisits.length) : undefined], ["changes", "Changes", detail ? count(changes.length, allChanges.length) : undefined]]
    : [["dashboard", "Dashboard"], ["technicians", "Technicians", list ? count(techRows.length, techs.length) : undefined]];

  const download = (format) => {
    const base = selected ? `/api/reports/technicians/${selected}/excel` : "/api/reports/technicians/excel";
    return downloadFile(`${base}?${qs}&format=${format}`, `Technician report.${format}`);
  };

  // Petrol expenses: apart from the tabs, worked out from the saved shift route (admin / admin
  // assistant only). One technician when picked, else all. Only fetched while the Petrol view is open.
  const petrolTechId = selected && selected !== "me" ? selected : null;
  const petrol = useTechnicianPetrol({ period, technicianId: petrolTechId, personName: name || "", enabled: tab === "petrol" && !mine });

  const loading = selected ? !detail : list === null;
  const periodLabel = `${showDate(period.from)} – ${showDate(period.to)}`;

  return (
    <div className="rh-page rp-page tk-page">
      <div className="rh-head rp-head">
        <div>
          {mine && <BackButton fallback="/technician" />}
          {!mine && <button type="button" className="rh-back" onClick={() => (selected ? pick(null) : navigate("/admin/reports"))}>
            <FiArrowLeft aria-hidden="true" /> {selected ? "All technicians" : "All reports"}
          </button>}
          <h2>{mine ? "My report" : name ? `Technician report · ${name}` : "Technician report"}</h2>
          <p className="rh-sub">
            {periodLabel} · {name ? `${name}'s visits, reschedules and reassignments${detail?.technician?.branch ? ` · ${detail.technician.branch}` : ""}` : "All technicians: visits done, missed and pending, reschedules and reassignments"}
          </p>
        </div>
        {tab === "petrol" && !mine
          ? <TechnicianPetrolDownload petrol={petrol} />
          : <DownloadButtons label={name && !mine ? `${name}'s report` : "Full report"} onDownload={download} />}
      </div>

      <div className="rp-toolbar">
        <div className="rp-tabs tk-seg" role="tablist" aria-label="Period">
          <button type="button" role="tab" aria-selected={mode === "month"} className={mode === "month" ? "on" : ""} onClick={() => setMode("month")}>Month</button>
          <button type="button" role="tab" aria-selected={mode === "custom"} className={mode === "custom" ? "on" : ""} onClick={() => setMode("custom")}>Date range</button>
        </div>
        {mode === "month" ? (
          <label className="rp-month">
            <FiCalendar aria-hidden="true" />
            <input type="month" value={month} max={thisMonth()} aria-label="Month" onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </label>
        ) : (
          <>
            <label className="rp-month"><span>From</span>
              <input type="date" value={from} max={to} aria-label="From" onChange={(e) => e.target.value && setFrom(e.target.value)} />
            </label>
            <label className="rp-month"><span>To</span>
              <input type="date" value={to} min={from} aria-label="To" onChange={(e) => e.target.value && setTo(e.target.value)} />
            </label>
          </>
        )}
        {!mine && <PersonPicker people={techs.map((t) => ({ id: t.id, name: t.name }))} value={selected} allLabel="All technicians" onChange={pick} />}
        <div className="rp-tabs" role="tablist">
          {tabs.map(([k, l, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
              {l} {n !== undefined && <b>{n}</b>}
            </button>
          ))}
        </div>
        {/* Petrol expenses: apart from the tabs, from the saved shift route (admin / admin assistant only). */}
        {!mine && (
          <button type="button" className={`rp-petrol-btn${tab === "petrol" ? " on" : ""}`} aria-pressed={tab === "petrol"} onClick={() => setTab("petrol")}>
            <FiDroplet aria-hidden="true" /> Petrol expenses
          </button>
        )}
        {tab === "petrol" && !mine && <TechnicianPetrolRate petrol={petrol} />}
        {tab !== "dashboard" && tab !== "petrol" && (
          <label className="rp-search">
            <FiSearch aria-hidden="true" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={selected ? "Search job, customer, reason…" : "Search technician or branch…"} aria-label="Search" />
            {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear search"><FiX /></button>}
          </label>
        )}
      </div>

      {error && (
        <div className="rp-error">
          {error}{" "}
          <button type="button" className="fd-more" onClick={() => { setError(""); setReloadKey((n) => n + 1); }}>Retry</button>
        </div>
      )}

      {tab === "petrol" && !mine ? (
        <TechnicianPetrol petrol={petrol} />
      ) : loading ? (
        <BrandLoader label="Loading report" />
      ) : tab === "dashboard" ? (
        selected
          ? <TechDashboard d={detail} onOpenTab={(t) => { setF(NO_F); setSearch(""); setTab(t); }} onOpenJob={(id) => navigate(`${jobBase}/${id}`)} />
          : <TeamDashboard techs={techs} totals={totals} onPick={pick} onOpenTab={(t) => { setF(NO_F); setSearch(""); setTab(t); }} />
      ) : (
        <>
          <div className="rp-tiles six">
            <StatTile onClick={() => tileOpen("visits", "", "visits")} tone="blue" icon={FiCalendar} label="Visits" value={s.visits} note={`${s.jobs} job${s.jobs === 1 ? "" : "s"}`} />
            <StatTile onClick={() => tileOpen("visits", "COMPLETED", "visits")} tone="green" icon={FiCheckCircle} label="Done" value={s.done} share={pct(s.done, s.visits)} note="of the visits" />
            <StatTile onClick={() => tileOpen("visits", "MISSED", "missed")} tone="rose" icon={FiXCircle} label="Missed" value={s.missed} share={pct(s.missed, s.visits)} note="date passed, not done" />
            <StatTile onClick={() => tileOpen("visits", "", "visits")} tone="teal" icon={FiClock} label="Pending" value={s.pending} share={pct(s.pending, s.visits)} note="still to be done" />
            <StatTile onClick={() => tileOpen("changes", "", "changes")} tone="amber" icon={FiRepeat} label="Rescheduled" value={s.rescheduled} note="date changed" />
            <StatTile onClick={() => tileOpen("changes", "", "changes")} tone="violet" icon={FiShuffle} label="Reassigned" value={s.reassigned} note="technician changed" />
          </div>

          {tab === "technicians" && (
            <>
              <FilterBar shown={techRows.length} total={techs.length} noun="technicians" active={filtered} onClear={() => { setF(NO_F); setSearch(""); }}>
                <FilterSelect label="Branch" value={f.branch} onChange={setFilter("branch")} options={uniq(techs.map((t) => t.branch)).map((b) => [b, b])} />
                <FilterSelect label="Activity" value={f.activity} onChange={setFilter("activity")}
                  options={[["visits", "Has visits"], ["missed", "Has missed visits"], ["changes", "Rescheduled or reassigned"], ["none", "No visits"]]} />
              </FilterBar>
              <Table
                head={["Technician", "Branch", "Jobs", "Visits", "Done", "Missed", "Pending", "Rescheduled", "Reassigned"]}
                num={[2, 3, 4, 5, 6, 7, 8]}
                empty="No technicians match"
                rows={techRows.map((t) => [
                  <button key="n" type="button" className="tk-name" onClick={() => pick(t.id)}>{t.name}</button>,
                  t.branch || "—",
                  t.jobs,
                  t.visits,
                  <b key="d" className={t.done ? "tk-good" : "tk-zero"}>{t.done}</b>,
                  <b key="m" className={t.missed ? "tk-bad" : "tk-zero"}>{t.missed}</b>,
                  t.pending,
                  <b key="r" className={t.rescheduled ? "tk-warn" : "tk-zero"}>{t.rescheduled}</b>,
                  <b key="a" className={t.reassigned ? "tk-info" : "tk-zero"}>{t.reassigned}</b>,
                ])}
              />
            </>
          )}

          {tab === "visits" && (
            <>
              <FilterBar shown={visits.length} total={allVisits.length} noun="visits" active={filtered} onClear={() => { setF(NO_F); setSearch(""); }}>
                <FilterSelect label="Status" value={f.status} onChange={setFilter("status")}
                  options={uniq(allVisits.map((v) => v.status)).map((k) => [k, (STATUS[k] || [k])[0]])} />
                <FilterSelect label="Customer" value={f.customer} onChange={setFilter("customer")} options={uniq(allVisits.map((v) => v.customer)).map((c) => [c, c])} />
              </FilterBar>
              <Table
                head={["Date", "Job", "Customer", "Status", "Completed"]}
                empty="No visits in this period"
                rows={visits.map((v) => [
                  showDate(v.scheduled_date),
                  <span key="j" className="tk-job">
                    <button type="button" className="tk-name" onClick={() => navigate(`${jobBase}/${v.job_id}`)}>{v.job_code || "Job"}</button>
                    {v.job_title && <small title={v.job_title}>{v.job_title}</small>}
                  </span>,
                  v.customer,
                  <Pill key="s" map={STATUS} value={v.status} />,
                  v.completed_at ? showDateTime(v.completed_at) : "—",
                ])}
              />
            </>
          )}

          {tab === "changes" && (
            <>
              <FilterBar shown={changes.length} total={allChanges.length} noun="changes" active={filtered} onClear={() => { setF(NO_F); setSearch(""); }}>
                <FilterSelect label="Type" value={f.type} onChange={setFilter("type")} options={[["Rescheduled", "Rescheduled"], ["Reassigned", "Reassigned"]]} />
              </FilterBar>
              <Table
                head={["When", "Type", "Job", "Customer", "Change", "Reason", "By"]}
                empty="No reschedules or reassignments in this period"
                rows={changes.map((c) => [
                  showDateTime(c.at),
                  <Pill key="t" map={CHANGE} value={c.type} />,
                  <button key="j" type="button" className="tk-name" onClick={() => navigate(`${jobBase}/${c.job_id}`)}>{c.job_code || "Job"}</button>,
                  c.customer,
                  c.change,
                  c.reason || <span key="r" className="rp-muted">No reason given</span>,
                  c.by,
                ])}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Progress ring for the headline card. */
function Ring({ value, label }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(value, 100));
  return (
    <svg className="sd-ring" viewBox="0 0 132 132" role="img" aria-label={`${v}% ${label}`}>
      <circle cx="66" cy="66" r={r} fill="none" stroke="#e8eef8" strokeWidth="14" />
      {v > 0 && (
        <circle cx="66" cy="66" r={r} fill="none" stroke="url(#tkRing)" strokeWidth="14" strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`} transform="rotate(-90 66 66)" />
      )}
      <defs>
        <linearGradient id="tkRing" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#93c5fd" /><stop offset="100%" stopColor="#818cf8" /></linearGradient>
      </defs>
      <text x="66" y="66" textAnchor="middle" className="sd-ring-v">{v}%</text>
      <text x="66" y="86" textAnchor="middle" className="sd-ring-l">{label}</text>
    </svg>
  );
}

/** Headline: done ring + four key figures. `tabs`: the tab each figure opens (missed, pending, rescheduled, extra). */
function Hero({ s, title, extra, tabs, onOpenTab }) {
  const link = (i, what) => kpiLink(() => onOpenTab(tabs[i]), what);
  return (
    <section className="fd-card sd-hero">
      <Ring value={pct(s.done, s.visits)} label="done" />
      <div className="sd-hero-main">
        <span className="fd-hero-label">{title}</span>
        <b>{s.done}<small> of {s.visits} visit{s.visits === 1 ? "" : "s"} done</small></b>
        <div className="sd-kpis">
          <div className="rose sd-kpi-link" {...link(0, "missed visits")}><i aria-hidden="true"><FiAlertCircle /></i><b>{s.missed}</b><span>missed</span></div>
          <div className="blue sd-kpi-link" {...link(1, "pending visits")}><i aria-hidden="true"><FiClock /></i><b>{s.pending}</b><span>pending</span></div>
          <div className="amber sd-kpi-link" {...link(2, "rescheduled visits")}><i aria-hidden="true"><FiRepeat /></i><b>{s.rescheduled}</b><span>rescheduled</span></div>
          <div className="violet sd-kpi-link" {...link(3, extra.label)}><i aria-hidden="true">{extra.icon}</i><b>{extra.value}</b><span>{extra.label}</span></div>
        </div>
      </div>
    </section>
  );
}

/** Done / missed / pending: rounded donut + a gradient tile per outcome with its share bar. */
function OutcomeDonut({ s }) {
  const icon = { done: <FiCheckCircle />, missed: <FiXCircle />, pending: <FiClock /> };
  const slices = OUTCOME.map(([k, label, color]) => ({ key: k, label, color, value: s[k] || 0 }));
  if (!s.visits) return <div className="fd-empty">No visits in this period</div>;
  return (
    <div className="tk-donut">
      <div className="tk-donut-chart">
        <ResponsiveContainer width="100%" height={180}>
          <PieChart>
            <defs>
              {slices.map((x) => (
                <linearGradient key={x.key} id={`tkg-${x.key}`} x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor={x.color} stopOpacity={0.75} />
                  <stop offset="100%" stopColor={x.color} />
                </linearGradient>
              ))}
            </defs>
            <Pie data={slices.filter((x) => x.value)} dataKey="value" nameKey="label" innerRadius={58} outerRadius={82}
              paddingAngle={slices.filter((x) => x.value).length > 1 ? 4 : 0} cornerRadius={8} stroke="none" startAngle={90} endAngle={-270}>
              {slices.filter((x) => x.value).map((x) => <Cell key={x.key} fill={`url(#tkg-${x.key})`} />)}
            </Pie>
            <Tooltip formatter={(v, n) => [v, n]} />
          </PieChart>
        </ResponsiveContainer>
        <span className="tk-donut-mid"><b>{s.visits}</b><small>visits</small></span>
      </div>
      <ul className="tk2-legend">
        {slices.map((x) => (
          <li key={x.key} className={x.key} style={{ "--c": x.color }}>
            <span className="ico" aria-hidden="true">{icon[x.key]}</span>
            <span className="txt"><b>{x.value}</b><small>{x.label}</small></span>
            <span className="bar"><i style={{ width: `${pct(x.value, s.visits)}%` }} /></span>
            <em>{pct(x.value, s.visits)}%</em>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Things to act on, worked out from the numbers (missed visits, no progress, pending, changes). */
function attentionItems(techs, totals) {
  const items = [];
  for (const t of [...techs].filter((x) => x.missed > 0).sort((a, b) => b.missed - a.missed)) {
    items.push({ tone: "bad", icon: <FiXCircle />, title: `${t.name} missed ${t.missed} of ${t.visits} visit${t.visits === 1 ? "" : "s"}`, note: t.done ? `${t.done} done so far` : "No visit done yet in this period", id: t.id });
  }
  const noProgress = techs.filter((t) => t.visits > 0 && !t.done && !t.missed);
  if (noProgress.length) items.push({ tone: "warn", icon: <FiAlertCircle />, title: `${noProgress.length} technician${noProgress.length === 1 ? " has" : "s have"} visits but none done yet`, note: noProgress.map((t) => t.name).slice(0, 3).join(", ") });
  if (totals.pending) items.push({ tone: "info", icon: <FiClock />, title: `${totals.pending} visit${totals.pending === 1 ? "" : "s"} still pending`, note: "Scheduled and not yet due" });
  const changes = totals.rescheduled + totals.reassigned;
  items.push(changes
    ? { tone: "warn", icon: <FiRepeat />, title: `${changes} visit change${changes === 1 ? "" : "s"}`, note: `${totals.rescheduled} rescheduled · ${totals.reassigned} reassigned` }
    : { tone: "good", icon: <FiCheckCircle />, title: "No reschedules or reassignments", note: "Every visit kept its date and technician" });
  if (totals.visits && !totals.missed) items.unshift({ tone: "good", icon: <FiCheckCircle />, title: "No missed visits", note: `${totals.done} of ${totals.visits} done` });
  return items;
}

const AV_TINT = ["#6366f1", "#0d9488", "#db2777", "#0284c7", "#d97706", "#7c3aed", "#059669", "#e11d48"];
const ini = (n) => String(n || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";

/** Workload share under the leaderboard: donut of visits per technician + legend with bars. */
function WorkloadShare({ techs }) {
  const total = techs.reduce((t, x) => t + x.visits, 0);
  const top = techs.slice(0, 5).map((t, i) => ({ key: t.id, name: t.name, value: t.visits, color: AV_TINT[i % AV_TINT.length] }));
  const rest = techs.slice(5).reduce((t, x) => t + x.visits, 0);
  const share = rest > 0 ? [...top, { key: "rest", name: "Others", value: rest, color: "#cbd5e1" }] : top;
  if (!total) return null;
  return (
      <div className="tk4-box tk4-share-box">
        <span className="tk4-label">Workload share <small>{total} visits</small></span>
        <div className="tk5-share">
          <div className="tk5-share-chart">
            <PieChart width={120} height={120}>
                <Pie data={share} dataKey="value" nameKey="name" cx={60} cy={60} innerRadius={38} outerRadius={56} paddingAngle={share.length > 1 ? 3 : 0} cornerRadius={5} stroke="none">
                  {share.map((x) => <Cell key={x.key} fill={x.color} />)}
                </Pie>
                <Tooltip formatter={(v, n) => [`${v} visits`, n]} />
            </PieChart>
            <span className="tk5-share-mid"><b>{total}</b><small>visits</small></span>
          </div>
          <ul className="tk5-share-legend">
            {share.map((x) => (
              <li key={x.key} style={{ "--c": x.color }}>
                <span className="nm"><i />{x.name}</span>
                <b>{pct(x.value, total)}%</b>
                <span className="bar"><i style={{ width: `${pct(x.value, total)}%` }} /></span>
              </li>
            ))}
          </ul>
        </div>
      </div>
  );
}

/** Side panel beside the leaderboard: star performer, done-rate spread, workload share. */
function TeamSide({ techs, onPick }) {
  const pool = techs.filter((t) => t.visits >= 2);
  const star = [...(pool.length ? pool : techs)].sort((a, b) => pct(b.done, b.visits) - pct(a.done, a.visits) || b.done - a.done)[0];
  const bands = [
    ["hi", "Excellent", "80% and above", <FiStar key="i" />, techs.filter((t) => pct(t.done, t.visits) >= 80)],
    ["mid", "Average", "40% to 79%", <FiThumbsUp key="i" />, techs.filter((t) => { const r = pct(t.done, t.visits); return r >= 40 && r < 80; })],
    ["lo", "Low", "below 40%", <FiAlertTriangle key="i" />, techs.filter((t) => pct(t.done, t.visits) < 40)],
  ];
  const starRate = star ? pct(star.done, star.visits) : 0;
  return (
    <aside className="tk4-side">
      {star && (
        <button type="button" className="tk5-star" onClick={() => onPick(star.id)}>
          <span className="tk5-star-tag"><FiAward aria-hidden="true" /> Star performer</span>
          <span className="tk5-star-main">
            <span className="tk5-star-av" aria-hidden="true">{ini(star.name)}</span>
            <span className="tk5-star-who"><b title={star.name}>{star.name}</b><small>{star.done} of {star.visits} visits done</small></span>
          </span>
          <span className="tk5-star-rate">
            <strong>{starRate}%</strong><small>done rate</small>
          </span>
          <span className="tk5-star-bar"><i style={{ width: `${starRate}%` }} /></span>
        </button>
      )}

      <div className="tk4-box">
        <span className="tk4-label">Done rate spread <small>{techs.length} technicians</small></span>
        <div className="tk5-bands">
          {bands.map(([k, label, note, icon, list]) => (
            <div key={k} className={`tk5-band ${k}`}>
              <span className="tk5-band-ico" aria-hidden="true">{icon}</span>
              <span className="tk5-band-main">
                <span className="tk5-band-top"><b>{label}</b><small>{note}</small></span>
                <span className="tk5-faces">
                  {list.slice(0, 5).map((t) => <i key={t.id} title={t.name}>{ini(t.name)}</i>)}
                  {list.length > 5 && <i className="more">+{list.length - 5}</i>}
                  {!list.length && <small>No one</small>}
                </span>
              </span>
              <em>{list.length}</em>
            </div>
          ))}
        </div>
      </div>

    </aside>
  );
}

/** All technicians: headline, outcome, what needs attention, performance leaderboard. */
function TeamDashboard({ techs, totals, onPick, onOpenTab }) {
  const [allRows, setAllRows] = useState(false);
  const [allAlerts, setAllAlerts] = useState(false);
  const active = techs.filter((t) => t.visits > 0);
  const ranked = [...active].sort((a, b) => b.visits - a.visits || pct(b.done, b.visits) - pct(a.done, a.visits));
  const rows = allRows ? ranked : ranked.slice(0, SHOWN);
  const alerts = attentionItems(techs, totals);
  const shownAlerts = allAlerts ? alerts : alerts.slice(0, 4);
  const openTable = { label: "Open technician table", onClick: () => onOpenTab("technicians") };

  return (
    <div className="fd-grid sd-dash">
      <Hero s={totals} title="Visits done in this period" extra={{ icon: <FiUsers />, value: `${active.length}/${techs.length}`, label: "technicians with visits" }}
        tabs={["technicians", "technicians", "technicians", "technicians"]} onOpenTab={onOpenTab} />

      <Card title="Visit outcome" sub="All technicians" icon={FiPieChart} tone="blue" className="tk2-card" actions={[openTable]}>
        <OutcomeDonut s={totals} />
      </Card>

      <Card title="Needs attention" sub="Worked out from this period" icon={FiAlertCircle} tone="blue" className="tk2-card"
        actions={[alerts.length > 4 && { label: allAlerts ? "Show fewer" : `View all ${alerts.length}`, onClick: () => setAllAlerts((v) => !v), expanded: allAlerts, primary: true }]}>
        <ul className="tk2-alerts">
          {shownAlerts.map((a, i) => (
            <li key={i} className={a.tone}>
              <span className="ico" aria-hidden="true">{a.icon}</span>
              <span className="txt"><b>{a.title}</b><small>{a.note}</small></span>
              {a.id && <button type="button" className="go" onClick={() => onPick(a.id)}>Open →</button>}
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Technician performance" sub="Technicians with visits, busiest first · click a row to open" icon={FiTool} tone="violet" className="wide tk2-card"
        actions={[ranked.length > SHOWN && { label: allRows ? "Show fewer" : `View all ${ranked.length} technicians`, onClick: () => setAllRows((v) => !v), expanded: allRows, primary: true }, openTable]}>
        {!ranked.length ? <div className="fd-empty">No technician has visits in this period</div> : (
          <div className="tk4">
          <div className="tk4-left">
          <div className="tk3-board" role="table" aria-label="Technician performance">
            <div className="tk3-row tk3-head" role="row">
              <span role="columnheader">#</span>
              <span role="columnheader">Technician</span>
              <span role="columnheader" className="c">Visits</span>
              <span role="columnheader" className="c">Done</span>
              <span role="columnheader" className="c">Missed</span>
              <span role="columnheader" className="c">Pending</span>
              <span role="columnheader">Done rate</span>
              <span role="columnheader" className="c">Changes</span>
            </div>
            {rows.map((t, i) => {
              const rate = pct(t.done, t.visits);
              const changes = t.rescheduled + t.reassigned;
              return (
                <button key={t.id} type="button" role="row" className="tk3-row" style={{ "--tc": AV_TINT[i % AV_TINT.length], animationDelay: `${Math.min(i, 8) * 40}ms` }} onClick={() => onPick(t.id)}>
                  <span role="cell" className={`tk2-rank r${i + 1}`}>{i + 1}</span>
                  <span role="cell" className="tk3-who">
                    <span className="tk2-av" aria-hidden="true">{ini(t.name)}</span>
                    <span className="tk2-who"><b title={t.name}>{t.name}</b><small>{t.branch || "—"} · {t.jobs} job{t.jobs === 1 ? "" : "s"}</small></span>
                  </span>
                  <span role="cell" className="c tk3-num" data-l="Visits"><b>{t.visits}</b></span>
                  <span role="cell" className="c" data-l="Done"><em className={`tk3-pill done ${t.done ? "" : "zero"}`}>{t.done}</em></span>
                  <span role="cell" className="c" data-l="Missed"><em className={`tk3-pill missed ${t.missed ? "" : "zero"}`}>{t.missed}</em></span>
                  <span role="cell" className="c" data-l="Pending"><em className={`tk3-pill pending ${t.pending ? "" : "zero"}`}>{t.pending}</em></span>
                  <span role="cell" className="tk3-rate">
                    <span className="tk3-rate-bar"><i className={rate >= 80 ? "hi" : rate >= 40 ? "mid" : "lo"} style={{ width: `${Math.max(rate, rate ? 4 : 0)}%` }} /></span>
                    <b>{rate}%</b>
                  </span>
                  <span role="cell" className="c" data-l="Changes" title={`${t.rescheduled} rescheduled · ${t.reassigned} reassigned`}>
                    {changes ? <em className="tk3-pill change"><FiRepeat aria-hidden="true" />{changes}</em> : <span className="tk3-none">—</span>}
                  </span>
                </button>
              );
            })}
          </div>
            <WorkloadShare techs={ranked} />
          </div>
            <TeamSide techs={ranked} onPick={onPick} />
          </div>
        )}
      </Card>
    </div>
  );
}

/** One technician: headline, outcome, reschedules by customer, latest changes, missed visits. */
function TechDashboard({ d, onOpenTab, onOpenJob }) {
  const s = d.summary;
  const missed = d.visits.filter((v) => v.status === "MISSED");
  const reschedules = d.rescheduled_by_customer.reduce((t, r) => t + r.count, 0);
  return (
    <div className="fd-grid sd-dash">
      <Hero s={s} title={`${d.technician?.name || "Technician"} · visits done`} extra={{ icon: <FiShuffle />, value: s.reassigned, label: "reassigned" }}
        tabs={["visits", "visits", "changes", "changes"]} onOpenTab={onOpenTab} />

      <Card title="Visit outcome" sub={`${s.jobs} job${s.jobs === 1 ? "" : "s"}`} icon={FiPieChart} tone="blue" actions={[{ label: "View visits", onClick: () => onOpenTab("visits") }]}>
        <OutcomeDonut s={s} />
      </Card>

      <Card title="Rescheduled by customer" sub="Which customers' visits were moved" icon={FiRepeat} tone="amber" actions={[d.changes.length > 0 && { label: "View changes", onClick: () => onOpenTab("changes") }]}>
        <BarList rows={d.rescheduled_by_customer.slice(0, SHOWN).map((r) => ({ label: r.customer, value: r.count, tone: "warn", text: `${r.count}×` }))} total={reschedules} empty="No reschedules in this period" />
      </Card>

      <Card title="Latest changes" sub="Reschedules and reassignments, newest first" icon={FiShuffle} tone="violet"
        actions={[d.changes.length > 4 && { label: `View all ${d.changes.length} changes`, onClick: () => onOpenTab("changes"), primary: true }]}>
        {!d.changes.length ? <div className="fd-empty">No changes in this period</div> : (
          <ul className="tk-feed">
            {[...d.changes].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 4).map((c) => (
              <li key={c.id} className={c.type === "Rescheduled" ? "warn" : "info"}>
                <span className="tk-feed-top">
                  <Pill map={CHANGE} value={c.type} />
                  <button type="button" className="tk-name" onClick={() => onOpenJob(c.job_id)}>{c.job_code || "Job"}</button>
                  <small>{showDateTime(c.at)}</small>
                </span>
                <b>{c.customer}</b>
                <span>{c.change}</span>
                <em>{c.reason ? `Reason: ${c.reason}` : "No reason given"} · by {c.by}</em>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Missed visits" sub="Visit date passed without being done" icon={FiXCircle} tone="blue"
        actions={[missed.length > 0 && { label: "View all visits", onClick: () => onOpenTab("visits") }]}>
        {!missed.length ? <div className="fd-empty">No missed visits</div> : (
          <ul className="tk-feed">
            {missed.slice(0, 5).map((v) => (
              <li key={v.visit_id} className="bad">
                <span className="tk-feed-top">
                  <button type="button" className="tk-name" onClick={() => onOpenJob(v.job_id)}>{v.job_code || "Job"}</button>
                  <small>{showDate(v.scheduled_date)}</small>
                </span>
                <b>{v.customer}</b>
                {v.job_title && <span>{v.job_title}</span>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
