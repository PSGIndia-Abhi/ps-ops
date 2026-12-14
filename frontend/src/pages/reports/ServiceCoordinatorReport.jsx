import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiAlertCircle, FiArrowLeft, FiCalendar, FiCheckCircle, FiClipboard, FiClock, FiSearch, FiX } from "react-icons/fi";
import { ExportButton, FilterBar, FilterSelect, People, PersonPicker, Pill, StatTile, Table } from "./reportParts";
import ServiceCoordinatorDashboard from "./ServiceCoordinatorDashboard";
import { monthLabel, showDate, thisMonth, useMonthReport } from "./reportUtils";
import "./ReportsHub.css";
import BrandLoader from "../../components/BrandLoader";

// Reports > Service Coordinator (/admin/reports/service-coordinators), and a coordinator's own
// report (Billing > My report, mine): the server limits it to their branch's customers.
// Tabs: SOS (planned / scheduled / done per customer + service), Service start, Service stop.
// Admin: everyone or one coordinator (person picker, ?user_id=).
// API: GET /api/reports/service-coordinator?month=YYYY-MM[&user_id=][&format=xlsx]
const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const money = (n) => (n === null || n === undefined ? "—" : inr.format(n));
const share = (part, whole) => (whole ? (part * 100) / whole : 0);
const SOS_STATUS = { SUBMITTED: ["Submitted", "ok"], DRAFT: ["Draft", "warn"], NOT_STARTED: ["Not started", "muted"] };
const CONTRACT_STATUS = { ACTIVE: ["Active", "ok"], PAUSED: ["Paused", "warn"], ENDED: ["Stopped", "bad"] };

export default function ServiceCoordinatorReport({ mine = false }) {
  const navigate = useNavigate();
  const [month, setMonth] = useState(thisMonth());
  const [tab, setTab] = useState("dashboard");
  const [search, setSearch] = useState("");
  const [person, setPerson] = useState(null); // admin: null = all coordinators
  const { data, loading, error, startLoading } = useMonthReport("/api/reports/service-coordinator", month, mine ? null : person);
  const personName = data?.person?.name;

  // Filters for the list tabs ("" = all); they combine with the search box.
  const NO_SOS_FILTERS = { customer: "", service: "", sos: "", schedule: "", technician: "" };
  const NO_CONTRACT_FILTERS = { customer: "", sales: "", service: "", type: "", status: "" };
  const [sosF, setSosF] = useState(NO_SOS_FILTERS);
  const [conF, setConF] = useState(NO_CONTRACT_FILTERS);
  const setSos = (k) => (v) => setSosF((f) => ({ ...f, [k]: v }));
  const setCon = (k) => (v) => setConF((f) => ({ ...f, [k]: v }));

  const q = search.trim().toLowerCase();
  const match = (...vals) => !q || vals.flat().some((v) => String(v || "").toLowerCase().includes(q));
  const allSos = data?.sos.rows || [];
  const allStarts = data?.starts || [];
  const allStops = data?.stops || [];
  const sosRows = allSos.filter((r) =>
    match(r.customer, r.site, r.service, r.technicians) &&
    (!sosF.customer || r.customer === sosF.customer) &&
    (!sosF.service || r.service === sosF.service) &&
    (!sosF.sos || r.sos_status === sosF.sos) &&
    (!sosF.schedule || (sosF.schedule === "NOT" ? r.not_scheduled > 0 : sosF.schedule === "PENDING" ? r.pending > 0 : r.pending === 0)) &&
    (!sosF.technician || (sosF.technician === "NONE" ? !r.technicians.length : r.technicians.includes(sosF.technician))));
  // Status (stopped / paused) only applies to the stop list.
  const contractOk = (r, stopList) =>
    (!conF.customer || r.customer === conF.customer) &&
    (!conF.sales || (conF.sales === "NONE" ? !r.sales_person : r.sales_person === conF.sales)) &&
    (!conF.service || r.services.includes(conF.service)) &&
    (!conF.type || r.billing_type === conF.type) &&
    (!stopList || !conF.status || r.status === conF.status);
  const starts = allStarts.filter((r) => match(r.customer, r.sales_person, r.services, r.technicians, r.area, r.outlets) && contractOk(r, false));
  const stops = allStops.filter((r) => match(r.customer, r.sales_person, r.services, r.technicians, r.area, r.outlets, r.reason) && contractOk(r, true));
  const sosFiltered = Object.values(sosF).some(Boolean) || Boolean(q);
  const conFiltered = Object.entries(conF).some(([k, v]) => v && (k !== "status" || tab === "stops")) || Boolean(q);
  const s = data?.sos.summary;

  // Choices from the data on screen.
  const uniqSorted = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const contractList = tab === "stops" ? allStops : allStarts;
  const count = (shown, all, filtered) => (data ? (filtered ? `${shown} of ${all}` : all) : undefined);

  const tabs = [
    ["dashboard", "Dashboard"],
    ["sos", "SOS", count(sosRows.length, allSos.length, sosFiltered)],
    ["starts", "Service start", count(starts.length, allStarts.length, conFiltered)],
    ["stops", "Service stop", count(stops.length, allStops.length, conFiltered)],
  ];

  return (
    <div className="rh-page rp-page">
      <div className="rh-head rp-head">
        <div>
          {!mine && (
            <button type="button" className="rh-back" onClick={() => navigate("/admin/reports")}>
              <FiArrowLeft aria-hidden="true" /> All reports
            </button>
          )}
          <h2>{mine ? "My report" : personName ? `Service Coordinator report · ${personName}` : "Service Coordinator report"}</h2>
          <p className="rh-sub">
            {monthLabel(month)} · {mine ? "SOS, services started and services stopped" : personName ? `${personName}'s activity: customers whose SOS or services they worked on` : "All coordinators' activity: SOS, services started and services stopped"}
          </p>
        </div>
        <ExportButton path="/api/reports/service-coordinator" month={month} userId={mine ? null : person} sheet={{ sos: "SOS", starts: "Service start", stops: "Service stop" }[tab] || null} name={mine ? "My service report" : "Service Coordinator report"} />
      </div>

      <div className="rp-toolbar">
        <label className="rp-month">
          <FiCalendar aria-hidden="true" />
          <input type="month" value={month} max={thisMonth()} onChange={(e) => { if (!e.target.value) return; startLoading(); setMonth(e.target.value); }} aria-label="Month" />
        </label>
        {!mine && (
          <PersonPicker people={data?.people || []} value={person} allLabel="All coordinators"
            onChange={(id) => { startLoading(); setPerson(id); }} />
        )}
        <div className="rp-tabs" role="tablist">
          {tabs.map(([k, l, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
              {l} {n !== undefined && <b>{n}</b>}
            </button>
          ))}
        </div>
        {tab !== "dashboard" && (
          <label className="rp-search">
            <FiSearch aria-hidden="true" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customer, service, technician…" aria-label="Search" />
            {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear search"><FiX /></button>}
          </label>
        )}
      </div>

      {data && (tab === "starts" || tab === "stops") && (
        <FilterBar shown={(tab === "stops" ? stops : starts).length} total={contractList.length} noun="contracts" active={conFiltered}
          onClear={() => { setConF(NO_CONTRACT_FILTERS); setSearch(""); }}>
          <FilterSelect label="Customer" value={conF.customer} onChange={setCon("customer")} options={uniqSorted(contractList.map((r) => r.customer)).map((n) => [n, n])} />
          <FilterSelect label="Sales person" value={conF.sales} onChange={setCon("sales")}
            options={[...uniqSorted(contractList.map((r) => r.sales_person)).map((n) => [n, n]), ["NONE", "No sales person"]]} />
          <FilterSelect label="Service" value={conF.service} onChange={setCon("service")} options={uniqSorted(contractList.flatMap((r) => r.services)).map((n) => [n, n])} />
          <FilterSelect label="Type" value={conF.type} onChange={setCon("type")} options={uniqSorted(contractList.map((r) => r.billing_type)).map((n) => [n, n])} />
          {tab === "stops" && (
            <FilterSelect label="Status" value={conF.status} onChange={setCon("status")} options={[["ENDED", "Stopped"], ["PAUSED", "Paused"]]} />
          )}
        </FilterBar>
      )}

      {error && <div className="rp-error">{error}</div>}

      {loading && !data ? (
        <BrandLoader label="Loading report" />
      ) : data && tab === "dashboard" ? (
        <ServiceCoordinatorDashboard data={data} onOpenTab={(t) => { setSearch(""); setTab(t); }} />
      ) : data && tab === "sos" ? (
        <>
          <div className="rp-tiles">
            <StatTile tone="blue" icon={FiClipboard} label="Services planned" value={s.planned} note={`${s.customers} customer${s.customers === 1 ? "" : "s"} this month`} />
            <StatTile tone="teal" icon={FiCalendar} label="Scheduled" value={s.scheduled} share={share(s.scheduled, s.planned)} note="visits booked this month" />
            <StatTile tone="rose" icon={FiAlertCircle} label="Not scheduled" value={s.not_scheduled} share={share(s.not_scheduled, s.planned)} note="still to be booked" />
            <StatTile tone="green" icon={FiCheckCircle} label="Services done" value={s.done} share={share(Math.min(s.done, s.planned), s.planned)} note="of planned services" />
            <StatTile tone="amber" icon={FiClock} label="Services pending" value={s.pending} share={share(s.pending, s.planned)} note={`${s.sos_submitted} SOS submitted`} />
          </div>
          {/* filters sit under the summary tiles */}
          <FilterBar shown={sosRows.length} total={allSos.length} noun="rows" active={sosFiltered}
            onClear={() => { setSosF(NO_SOS_FILTERS); setSearch(""); }}>
            <FilterSelect label="Customer" value={sosF.customer} onChange={setSos("customer")} options={uniqSorted(allSos.map((r) => r.customer)).map((n) => [n, n])} />
            <FilterSelect label="Service" value={sosF.service} onChange={setSos("service")} options={uniqSorted(allSos.map((r) => r.service)).map((n) => [n, n])} />
            <FilterSelect label="SOS" value={sosF.sos} onChange={setSos("sos")} options={Object.entries(SOS_STATUS).map(([k, [l]]) => [k, l])} />
            <FilterSelect label="Progress" value={sosF.schedule} onChange={setSos("schedule")}
              options={[["NOT", "Has services not scheduled"], ["PENDING", "Has services pending"], ["DONE", "All services done"]]} />
            <FilterSelect label="Technician" value={sosF.technician} onChange={setSos("technician")}
              options={[...uniqSorted(allSos.flatMap((r) => r.technicians)).map((n) => [n, n]), ["NONE", "No technician"]]} />
          </FilterBar>
          <Table
            empty="No service plans for this month"
            head={["Client", "Service", "Frequency", "Technicians", "Scheduled", "Not scheduled", "Done", "Pending", "SOS"]}
            num={[4, 5, 6, 7]}
            rows={sosRows.map((r) => [
              <span key="c" className="rp-name"><b>{r.customer}</b>{r.site && <small>{r.site}</small>}</span>,
              r.service,
              r.frequency,
              <People key="t" list={r.technicians} />,
              r.scheduled,
              <span key="n" className={r.not_scheduled ? "rp-bad" : ""}>{r.not_scheduled}</span>,
              r.done,
              <span key="p" className={r.pending ? "rp-warn" : ""}>{r.pending}</span>,
              <span key="s" className="rp-name">
                <Pill map={SOS_STATUS} value={r.sos_status} />
                {r.sos_by && <small>by {r.sos_by}</small>}
              </span>,
            ])}
          />
        </>
      ) : data ? (
        <ContractList rows={tab === "starts" ? starts : stops} stop={tab === "stops"} />
      ) : null}
    </div>
  );
}

/**
 * One line per service on the contract: name, frequency and rate. The frequency comes from the
 * report's "Name: N/month · …" text (the plan in force on the start date); the rate from the
 * contract lines. A contract with only a billing frequency (no plan) shows it on every line.
 */
function serviceLines(r) {
  // Newer API: one entry per service already worked out on the server.
  if (Array.isArray(r.service_lines)) {
    return r.service_lines.map((l) => ({
      name: l.service,
      frequency: l.frequency,
      rate: l.rate,
      basis: l.basis ? l.basis.toLowerCase().replace("_", " ") : null,
    }));
  }
  const perMonth = new Map();
  const parts = String(r.frequency || "").split(" · ");
  for (const p of parts) {
    const m = p.match(/^(.*):\s*(\d+)\/month$/);
    if (m) perMonth.set(m[1].trim(), `${m[2]} / month`);
  }
  const fallback = perMonth.size ? null : r.frequency || null;
  const rateOf = new Map((r.lines || []).map((l) => [l.service, l]));
  const names = r.services.length ? r.services : (r.lines || []).map((l) => l.service);
  return names.map((name) => {
    const line = rateOf.get(name);
    return {
      name,
      frequency: perMonth.get(name) || fallback,
      rate: line ? line.rate : null,
      basis: line ? line.basis.toLowerCase().replace("_", " ") : null,
    };
  });
}

/**
 * The services of a contract on one line ("GPC, Mosquito Fogging…"); the rest is cut with "…".
 * Hover shows every service with its frequency and rate (the Excel download has them all too).
 */
function ServiceLines({ r }) {
  const lines = serviceLines(r);
  if (!lines.length) return <span className="rp-muted">—</span>;
  const detail = lines
    .map((l) => [l.name, l.frequency, l.rate === null ? null : `${money(l.rate)}${l.basis ? ` (${l.basis})` : ""}`].filter(Boolean).join(" · "))
    .join("\n");
  return (
    <span className="rp-oneline rp-svc-line" title={detail}>
      {lines.map((l, i) => (
        <span key={l.name}>
          {i > 0 && ", "}
          {l.name}
          {l.frequency && <em className="rp-svc-freq-inline"> – {l.frequency}</em>}
        </span>
      ))}
    </span>
  );
}

/** Long text on one line, cut with "…", full text on hover. */
function OneLine({ text, empty = "—" }) {
  if (!text) return <span className="rp-muted">{empty}</span>;
  return <span className="rp-oneline" title={text}>{text}</span>;
}

/** Sites of the contract (area), first two then "+N more"; the city under them. */
function Sites({ r }) {
  const [open, setOpen] = useState(false);
  const sites = r.outlets || [];
  if (!sites.length) return r.area ? <span className="rp-name"><span>{r.area}</span></span> : <span className="rp-muted">—</span>;
  const shown = open ? sites : sites.slice(0, 2);
  return (
    <span className="rp-name">
      <span className="rp-sites">
        {shown.map((s) => <span key={s} className="rp-site">{s}</span>)}
        {sites.length > 2 && (
          <button type="button" className="rp-more-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? "fewer" : `+${sites.length - 2} more`}
          </button>
        )}
      </span>
      {r.area && <small>{r.area}</small>}
    </span>
  );
}

function ContractList({ rows, stop }) {
  const head = ["Customer", "Site / area", stop ? "Start / stop date" : "Start date", "Sales person", "Services & frequency", "Technicians", "Amount"];
  if (stop) head.push("Reason for stop");
  return (
    <Table
      empty={stop ? "No services stopped this month" : "No services started this month"}
      head={head}
      num={[6]}
      rows={rows.map((r) => {
        const cells = [
          <span key="c" className="rp-name"><b>{r.customer}</b><small>{r.contract_code} · {r.billing_type}</small></span>,
          <Sites key="site" r={r} />,
          stop ? (
            <span key="d" className="rp-name"><span>{showDate(r.start_date)}</span><small>Stopped {showDate(r.end_date)}</small></span>
          ) : showDate(r.start_date),
          r.sales_person || <span key="s" className="rp-muted">—</span>,
          <ServiceLines key="v" r={r} />,
          <People key="t" list={r.technicians} />,
          <span key="a" className="rp-name"><b>{money(r.amount)}</b><small>excl. GST</small></span>,
        ];
        if (stop) cells.push(
          <span key="x" className="rp-name rp-reason">
            <Pill map={CONTRACT_STATUS} value={r.status} />
            <OneLine text={r.reason} empty="No reason given" />
          </span>
        );
        return cells;
      })}
    />
  );
}
