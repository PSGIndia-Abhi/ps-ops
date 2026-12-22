import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  FiArrowLeft, FiAward, FiCheckCircle, FiDroplet, FiFileText, FiMapPin, FiSearch, FiTrendingUp, FiUsers, FiX,
} from "react-icons/fi";
import { ExportButton, FilterBar, FilterSelect, PeriodPicker, PersonPicker, Pill, StatTile, Table } from "./reportParts";
import PetrolExpenses, { PetrolDownload, PetrolRate } from "./PetrolExpenses";
import { usePetrol } from "./usePetrol";
import SalesDashboard from "./SalesDashboard";
import { showDate, showDateTime, usePeriod, usePeriodReport } from "./reportUtils";
import "./ReportsHub.css";
import BrandLoader from "../../components/BrandLoader";

// Reports > Sales Executive (/admin/reports/sales-executives).
// Dashboard + tabs: By executive, Meetings, Quotations, Conversions, Lost. Person picker (all /
// one executive), filters, Excel download. Numbers follow the CRM's Sales Performance report.
// API: GET /api/reports/sales?from=YYYY-MM-DD&to=YYYY-MM-DD[&user_id=][&format=xlsx]
const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const money = (n) => (n === null || n === undefined ? "—" : inr.format(n));
const pct = (a, b) => (b ? Math.round((a * 100) / b) : 0);
const pretty = (s) => String(s || "").toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const MEETING_STATUS = { SCHEDULED: ["Scheduled", "info"], COMPLETED: ["Completed", "ok"], CANCELLED: ["Cancelled", "muted"] };
const MEETING_TYPE = { SITE_VISIT: "Site visit", OFFICE_MEETING: "Office follow-up", OFFICE: "Office follow-up", CALL: "Call" };

// mine: the Sales Executive's own report (Lead Management > My report) - the server limits it to them.
export default function SalesReport({ mine = false }) {
  const navigate = useNavigate();
  const period = usePeriod();
  const [tab, setTab] = useState("dashboard");
  const [search, setSearch] = useState("");
  const [person, setPerson] = useState(null);
  const { data, loading, error, startLoading } = usePeriodReport("/api/reports/sales", period, person);
  const personName = data?.person?.name;
  const single = Boolean(person) || mine;
  const petrol = usePetrol({ period, userId: person, personName: personName || "", enabled: tab === "petrol" && !mine });

  const NO_F = { executive: "", status: "", type: "", contract: "" };
  const [f, setF] = useState(NO_F);
  const setFilter = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const q = search.trim().toLowerCase();
  const match = (...vals) => !q || vals.flat().some((v) => String(v || "").toLowerCase().includes(q));
  const byExec = (r) => !f.executive || r.executive === f.executive;

  const allExecs = data?.executives || [];
  const allMeetings = data?.meetings || [];
  const allQuotes = data?.quotations || [];
  const allWon = data?.conversions || [];
  const allLost = data?.lost || [];
  const execs = allExecs.filter((e) => match(e.name));
  const meetings = allMeetings.filter((m) => match(m.lead_name, m.lead_number, m.executive, m.outcome_notes) && byExec(m)
    && (!f.status || m.status === f.status) && (!f.type || m.meeting_type === f.type));
  const quotes = allQuotes.filter((x) => match(x.quotation_number, x.lead_name, x.lead_number, x.executive) && byExec(x));
  const won = allWon.filter((w) => match(w.lead_name, w.lead_number, w.executive, w.service_name) && byExec(w)
    && (!f.contract || (w.contract_type || "NONE") === f.contract));
  const lost = allLost.filter((x) => match(x.lead_name, x.lead_number, x.executive, x.competitor_name, x.note) && byExec(x));
  const filtered = Object.values(f).some(Boolean) || Boolean(q);
  const s = data?.summary;

  const uniqSorted = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const count = (shown, all) => (data ? (filtered && tab !== "dashboard" ? `${shown} of ${all}` : all) : undefined);
  const tabs = [
    ["dashboard", "Dashboard"],
    ...(single ? [] : [["executives", "By executive", data ? allExecs.length : undefined]]),
    ["meetings", "Follow-ups", count(meetings.length, allMeetings.length)],
    ["quotations", "Quotations", count(quotes.length, allQuotes.length)],
    ["conversions", "Conversions", count(won.length, allWon.length)],
    ["lost", "Lost", count(lost.length, allLost.length)],
  ];
  // A tile opens the list behind its number.
  const openList = (t) => { setSearch(""); setF(NO_F); setTab(t); };
  const listOf = { meetings: [meetings, allMeetings, "follow-ups"], quotations: [quotes, allQuotes, "quotations"], conversions: [won, allWon, "conversions"], lost: [lost, allLost, "leads"] }[tab];
  const execOptions = uniqSorted((listOf ? listOf[1] : []).map((r) => r.executive)).map((n) => [n, n]);

  return (
    <div className="rh-page rp-page">
      <div className="rh-head rp-head">
        <div>
          {!mine && (
            <button type="button" className="rh-back" onClick={() => navigate("/admin/reports")}>
              <FiArrowLeft aria-hidden="true" /> All reports
            </button>
          )}
          <h2>{mine ? "My report" : personName ? `Sales Executive report · ${personName}` : "Sales Executive report"}</h2>
          <p className="rh-sub">
            {period.label} · {personName ? `${personName}'s leads, follow-ups, quotations and conversions` : "All sales executives: leads, follow-ups, quotations, conversions and targets"}
          </p>
        </div>
        {tab === "petrol" ? <PetrolDownload petrol={petrol} /> : <ExportButton path="/api/reports/sales" period={period} userId={person} sheet={{ executives: "By executive", meetings: "Follow-ups", quotations: "Quotations", conversions: "Conversions", lost: "Lost" }[tab] || null} name={mine ? "My sales report" : "Sales Executive report"} />}
      </div>

      <div className="rp-toolbar">
        <PeriodPicker period={period} />
        {!mine && (
          <PersonPicker people={data?.people || []} value={person} allLabel="All sales executives"
            onChange={(id) => { startLoading(); setPerson(id); setF(NO_F); if (id && tab === "executives") setTab("dashboard"); }} />
        )}
        <div className="rp-tabs" role="tablist">
          {tabs.map(([k, l, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
              {l} {n !== undefined && <b>{n}</b>}
            </button>
          ))}
        </div>
        {/* Petrol expenses: apart from the tabs, from Field Tracking (managers / admin only). */}
        {!mine && (
          <button type="button" className={`rp-petrol-btn${tab === "petrol" ? " on" : ""}`} aria-pressed={tab === "petrol"} onClick={() => setTab("petrol")}>
            <FiDroplet aria-hidden="true" /> Petrol expenses
          </button>
        )}
        {tab === "petrol" && !mine && <PetrolRate petrol={petrol} />}
        {!["dashboard", "petrol"].includes(tab) && (
          <label className="rp-search">
            <FiSearch aria-hidden="true" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search lead, customer, executive…" aria-label="Search" />
            {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear search"><FiX /></button>}
          </label>
        )}
      </div>

      {error && <div className="rp-error">{error}</div>}

      {loading && !data ? (
        <BrandLoader label="Loading report" />
      ) : tab === "petrol" ? (
        <PetrolExpenses petrol={petrol} />
      ) : data && tab === "dashboard" ? (
        <SalesDashboard data={data} single={single} onOpenTab={(t) => { setSearch(""); setF(NO_F); setTab(t); }} />
      ) : data ? (
        <>
          <div className="rp-tiles six">
            <StatTile onClick={single ? null : () => openList("executives")} tone="blue" icon={FiUsers} label="Leads generated" value={s.leads_generated} note={`${s.genuine} genuine`} />
            <StatTile onClick={() => openList("meetings")} tone="violet" icon={FiMapPin} label="Follow-ups" value={s.meetings_scheduled} note={`${s.visits_completed} visits completed`} />
            <StatTile onClick={() => openList("quotations")} tone="amber" icon={FiFileText} label="Quotations" value={s.quotations} note={money(s.quotation_value)} />
            <StatTile onClick={() => openList("conversions")} tone="green" icon={FiAward} label="Converted" value={s.converted} note={`${money(s.converted_value)} won · ${s.win_rate === null ? "no quotes" : `${s.win_rate}% of quotes won`}`} />
            <StatTile onClick={single ? null : () => openList("executives")} tone="teal" icon={FiCheckCircle} label="Target achieved" value={s.achievement === null ? "—" : `${s.achievement}%`}
              share={s.achievement} note={s.target ? `of ${money(s.target)}` : "no target set"} />
            <StatTile onClick={single ? null : () => openList("executives")} tone="rose" icon={FiTrendingUp} label="Open leads" value={s.open_leads} note={`${s.lost} lost in this period`} />
          </div>

          {listOf && (
            <FilterBar shown={listOf[0].length} total={listOf[1].length} noun={listOf[2]} active={filtered}
              onClear={() => { setF(NO_F); setSearch(""); }}>
              {!single && <FilterSelect label="Executive" value={f.executive} onChange={setFilter("executive")} options={execOptions} />}
              {tab === "meetings" && (
                <>
                  <FilterSelect label="Status" value={f.status} onChange={setFilter("status")} options={Object.entries(MEETING_STATUS).map(([k, [l]]) => [k, l])} />
                  <FilterSelect label="Type" value={f.type} onChange={setFilter("type")}
                    options={uniqSorted(allMeetings.map((m) => m.meeting_type)).map((t) => [t, MEETING_TYPE[t] || pretty(t)])} />
                </>
              )}
              {tab === "conversions" && (
                <FilterSelect label="Contract" value={f.contract} onChange={setFilter("contract")} options={[["AMC", "AMC"], ["ONE_TIME", "One time"], ["NONE", "Not set"]]} />
              )}
            </FilterBar>
          )}

          {tab === "executives" && (
            <Table
              empty="No sales executives"
              head={["Sales executive", "Leads", "Genuine", "Follow-ups", "Visits", "Quotations", "Converted", "Value won", "Lost", "Call Backs", "Target", "Achieved", "Open leads"]}
              num={[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]}
              rows={execs.map((e) => [
                <span key="n" className="rp-name"><b>{e.name}</b><small>{e.quotations ? `${pct(e.converted, e.quotations)}% of quotes won` : "no quotations"}</small></span>,
                e.leads_generated, e.genuine, e.meetings_scheduled, e.visits_completed,
                <span key="q" className="rp-name"><span>{e.quotations}</span><small>{money(e.quotation_value)}</small></span>,
                e.converted,
                <b key="v">{money(e.converted_value)}</b>,
                <span key="l" className={e.lost ? "rp-bad" : ""}>{e.lost}</span>,
                <span key="f" className="rp-name"><span>{e.followups_done}/{e.followups_due}</span>{e.followups_overdue > 0 && <small className="rp-warn">{e.followups_overdue} overdue</small>}</span>,
                e.target ? money(e.target) : "—",
                e.achievement === null ? "—" : <span key="a" className={e.achievement >= 80 ? "rp-good" : e.achievement < 40 ? "rp-bad" : "rp-warn"}>{e.achievement}%</span>,
                e.open_leads,
              ])}
            />
          )}
          {tab === "meetings" && (
            <Table
              empty="No follow-ups in this period"
              head={["Scheduled", "Lead", "Sales executive", "Type", "Status", "Checked in", "Outcome"]}
              rows={meetings.map((m) => [
                showDateTime(m.scheduled_at),
                <span key="l" className="rp-name"><b>{m.lead_name}</b><small>{m.lead_number}{m.location ? ` · ${m.location}` : ""}</small></span>,
                m.executive || "—",
                MEETING_TYPE[m.meeting_type] || pretty(m.meeting_type),
                <Pill key="s" map={MEETING_STATUS} value={m.status} />,
                m.check_in_at ? showDateTime(m.check_in_at) : <span key="c" className="rp-muted">—</span>,
                m.outcome_notes ? <span key="o" className="rp-oneline" title={m.outcome_notes}>{m.outcome_notes}</span> : <span key="o" className="rp-muted">—</span>,
              ])}
            />
          )}
          {tab === "quotations" && (
            <Table
              empty="No quotations sent in this period"
              head={["Quotation", "Sent", "Lead", "Sales executive", "Amount", "Lead stage"]}
              num={[4]}
              rows={quotes.map((x) => [
                <b key="n">{x.quotation_number}</b>,
                showDate(x.sent_at),
                <span key="l" className="rp-name"><b>{x.lead_name}</b><small>{x.lead_number}</small></span>,
                x.executive || "—",
                money(x.total_amount),
                <span key="st" className={`rp-pill ${x.pipeline_stage === "CONVERTED" ? "ok" : x.pipeline_stage === "LOST" ? "bad" : "info"}`}>{pretty(x.pipeline_stage) || "—"}</span>,
              ])}
            />
          )}
          {tab === "conversions" && (
            <Table
              empty="No leads converted in this period"
              head={["Converted", "Lead", "Sales executive", "Service", "Contract", "Value"]}
              num={[5]}
              rows={won.map((w) => [
                showDate(w.converted_at),
                <span key="l" className="rp-name"><b>{w.lead_name}</b><small>{w.lead_number}{w.location ? ` · ${w.location}` : ""}</small></span>,
                w.executive || "—",
                w.service_name || "—",
                w.contract_type ? <span key="c" className="rp-pill info">{w.contract_type === "ONE_TIME" ? "One time" : w.contract_type}</span> : <span key="c" className="rp-muted">—</span>,
                <b key="v">{money(w.value)}</b>,
              ])}
            />
          )}
          {tab === "lost" && (
            <Table
              empty="No leads lost in this period"
              head={["Lost on", "Lead", "Sales executive", "Competitor", "Note"]}
              rows={lost.map((x) => [
                showDate(x.lost_at),
                <span key="l" className="rp-name"><b>{x.lead_name}</b><small>{x.lead_number}</small></span>,
                x.executive || "—",
                x.competitor_name || <span key="c" className="rp-muted">—</span>,
                x.note ? <span key="n" className="rp-oneline" title={x.note}>{x.note}</span> : <span key="n" className="rp-muted">—</span>,
              ])}
            />
          )}
        </>
      ) : null}
    </div>
  );
}
