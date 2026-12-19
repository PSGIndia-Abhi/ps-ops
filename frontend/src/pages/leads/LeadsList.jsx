import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FiCalendar, FiCheckSquare, FiChevronRight, FiMail, FiMapPin, FiPhone, FiPlus, FiSearch, FiUser, FiX } from "react-icons/fi";
import { LEADS_HOME } from "./access";
import { AddLeadModal, CallVerifyModal, ScheduleMeetingModal } from "./dialogs";
import { TEMPERATURE_KEYS, TEMPERATURE_LABEL, needsQuotation, providerName, providerSources, useLeadData, userName } from "./leadsApi";
import { NeedsQuotationChip, TemperatureChip } from "./temperature";
import { compactMoney, dayLabel, nextAction, timeLabel } from "./format";
import { industryLabel } from "./constants";
import { useLoaded, usePaged } from "./hooks";
import { Badge, Button, Card, Empty, ExistingCheckChip, Pager, SkeletonRows, StageBadge, Tabs } from "./ui";
import { useViewer, visibleLeads } from "./viewer";

const QUEUE = ["NEW", "TO_CALL", "NEED_MORE_INFO"];

/** The tabs each persona gets above the list. */
function tabsFor(persona, leads) {
  // The provider never learns a lead's status, so they get one list with no status tabs.
  if (persona === "lead_provider") return [{ key: "all", label: "All", match: () => true }];
  // The calling-queue tabs (New / To Call) are the telecaller's: a sales executive's and a manager's
  // leads come to them verified, so they only see these while an older lead still waits there.
  const queue = persona === "telecaller" || leads.some((l) => QUEUE.includes(l.stage));
  return [
    { key: "all", label: "All Leads", match: () => true },
    ...(queue ? [{ key: "new", label: "New", match: (l) => l.stage === "NEW" }] : []),
    ...(queue ? [{ key: "call", label: "To Call", match: (l) => l.stage === "TO_CALL" || l.stage === "NEED_MORE_INFO" }] : []),
    { key: "qualified", label: "Qualified", match: (l) => l.stage === "QUALIFIED" },
    { key: "meeting", label: "Meeting Scheduled", match: (l) => l.stage === "MEETING_SCHEDULED" },
    { key: "progress", label: "In Progress", match: (l) => l.stage === "VISIT_COMPLETED" || l.stage === "QUOTATION_SENT" },
    { key: "closed", label: "Converted", match: (l) => l.stage === "WON" },
    { key: "rejected", label: "Deal Lost", match: (l) => l.stage === "NOT_GENUINE" || l.stage === "LOST" },
  ];
}

/**
 * The leads table. `persona` decides the columns: a provider sees only what they
 * submitted (never the status); staff see status, source, owner and the next action.
 * `onCall` / `onSchedule` add the quick action button for telecallers.
 * `compact` drops the secondary columns, for the narrower cards on a dashboard.
 */
export function LeadTable({ leads, persona, onCall, onSchedule, compact = false, showConverted = false }) {
  const navigate = useNavigate();
  const provider = persona === "lead_provider";
  const full = !provider && !compact;
  const open = (lead) => navigate(`${LEADS_HOME}/${lead.id}`);

  // The provider's own table: what they submitted, laid out to scan - never the status.
  if (provider) {
    return (
      <div className="lm-table-wrap">
        <table className="lm-table lm-provider-table">
          <thead>
            <tr>
              <th>Submitted</th>
              <th>Company</th>
              <th>Contact</th>
              <th>Location</th>
              <th>Requirement</th>
              <th>Status</th>
              <th aria-label="Open" />
            </tr>
          </thead>
          <tbody>
            {leads.map((lead, i) => (
              <tr key={lead.id} style={{ "--i": i }} onClick={() => open(lead)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && open(lead)}>
                <td>
                  <span className="lm-cell-stack">
                    <b className="num">{dayLabel(lead.createdAt)}</b>
                    <small className="num">{timeLabel(lead.createdAt)}</small>
                  </span>
                </td>
                <td>
                  <span className="lm-cell-stack">
                    <b>
                      {lead.company}
                      {lead.propertyType && <i className={`lm-type-tag ${lead.propertyType === "RESIDENTIAL" ? "res" : "com"}`}>{lead.propertyType === "RESIDENTIAL" ? "Residential" : "Commercial"}</i>}
                    </b>
                    <small>
                      <FiUser /> {lead.contact || "-"}
                      {lead.industry && industryLabel(lead.industry) ? ` · ${industryLabel(lead.industry)}` : ""}
                    </small>
                  </span>
                </td>
                <td>
                  <span className="lm-cell-stack">
                    <span className="num">
                      <FiPhone /> {lead.phone}
                    </span>
                    {lead.email ? (
                      <small title={lead.email}>
                        <FiMail /> {lead.email}
                      </small>
                    ) : lead.altPhone ? (
                      <small className="num">
                        <FiPhone /> {lead.altPhone}
                      </small>
                    ) : null}
                  </span>
                </td>
                <td>
                  <span className="lm-cell-stack">
                    <span title={lead.address}>
                      <FiMapPin /> {lead.area || lead.address || "-"}
                    </span>
                    {lead.pincode && <small className="num">{lead.pincode}</small>}
                  </span>
                </td>
                <td>
                  <span className={`lm-cell-clamp${lead.requirement ? "" : " muted"}`} title={lead.requirement}>
                    {lead.requirement || "Not added"}
                  </span>
                </td>
                {/* Only the existing-customer check - the provider never sees how the lead is progressing. */}
                <td>{lead.existingCheck ? <ExistingCheckChip value={lead.existingCheck} /> : <Badge tone="info">Submitted</Badge>}</td>
                <td onClick={(e) => e.stopPropagation()}>
                  <button type="button" className="lm-row-go" aria-label={`Open ${lead.company}`} onClick={() => open(lead)}>
                    <FiChevronRight />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="lm-table-wrap">
      <table className="lm-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Company</th>
            <th>Phone</th>
            {full && <th>Source</th>}
            {!provider && <th>Status</th>}
            {full && showConverted && <th>Converted On</th>}
            {full && <th>Next Action</th>}
            {full && <th>Deal Value</th>}
            <th aria-label="Open" />
          </tr>
        </thead>
        <tbody>
          {leads.map((lead, i) => (
            <tr key={lead.id} style={{ "--i": i }} onClick={() => open(lead)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && open(lead)}>
              <td className="num muted">{dayLabel(lead.createdAt)}</td>
              <td>
                <span className="lm-who-text">
                  <strong>
                    {lead.company}
                    {!provider && lead.propertyType === "RESIDENTIAL" && <i className="lm-type-tag res">Residential</i>}
                  </strong>
                  {/* The provider is not shown lead numbers - just who to speak to. */}
                  <small>{provider ? lead.contact : `${lead.contact} · ${lead.number}`}</small>
                </span>
              </td>
              <td className="num">{lead.phone}</td>
              {full && <td className="muted">{lead.providerId ? providerName(lead.providerId) : lead.source}</td>}
              {/* The provider never sees how their lead is progressing. */}
              {!provider && (
                <td>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    {lead.residentialLeadId ? <Badge tone="violet">Moved to Residential</Badge> : <StageBadge stage={lead.stage} />}
                    <TemperatureChip value={lead.temperature} />
                    <NeedsQuotationChip lead={lead} />
                    <ExistingCheckChip value={lead.existingCheck} short />
                  </span>
                </td>
              )}
              {full && showConverted && <td className="num muted">{lead.convertedOn ? dayLabel(`${lead.convertedOn}T12:00:00`) : "-"}</td>}
              {full && <td className="muted">{nextAction(lead)}</td>}
              {full && <td className="num">{lead.stage === "WON" && lead.quote > 0 ? compactMoney(lead.quote) : "-"}</td>}
              <td onClick={(e) => e.stopPropagation()}>
                {onCall && QUEUE.includes(lead.stage) ? (
                  // Opens the verification form (record the call's result), so it says so.
                  <Button size="sm" icon={<FiCheckSquare />} onClick={() => onCall(lead)}>
                    Verify Lead
                  </Button>
                ) : onSchedule && lead.stage === "QUALIFIED" ? (
                  <Button size="sm" variant="ghost" onClick={() => onSchedule(lead)}>
                    Schedule
                  </Button>
                ) : (
                  <button type="button" className="lm-row-go" aria-label={`Open ${lead.company}`} onClick={() => open(lead)}>
                    <FiChevronRight />
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "Created" choices on the manager's list: how far back a lead's creation date may be. */
const CREATED_RANGES = [
  { key: "", label: "Any date" },
  { key: "today", label: "Created today" },
  { key: "week", label: "Last 7 days" },
  { key: "month", label: "This month" },
];

/** The provider's date choices: the same, plus a custom From / To range. */
const PROVIDER_RANGES = [...CREATED_RANGES.map((r) => (r.key === "today" ? { ...r, label: "Today" } : r)), { key: "custom", label: "Custom range" }];

/** "YYYY-MM-DD" of a date in local time. */
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function createdIn(range, createdAt, from = "", to = "") {
  if (!range) return true;
  const d = new Date(String(createdAt).replace(" ", "T"));
  if (range === "custom") {
    const key = dayKey(d);
    return (!from || key >= from) && (!to || key <= to);
  }
  const now = new Date();
  if (range === "today") return d.toDateString() === now.toDateString();
  if (range === "week") return now - d <= 7 * 86400000;
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
}

/** The people a list of leads mentions in one field (who created it, its telecaller, its sales person), by name. */
function peopleIn(leads, field) {
  const ids = [...new Set(leads.map((l) => l[field]).filter(Boolean).map(String))];
  return ids.map((id) => ({ id, name: userName(id) || providerName(id) || `User ${id}` })).sort((a, b) => a.name.localeCompare(b.name));
}

export default function LeadsList() {
  const viewer = useViewer();
  const { persona } = viewer;
  const { leads } = useLeadData();
  const ready = useLoaded();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState(params.get("tab") || "all");
  // The search text lives in the address bar (?q=...), so the top-bar search and this box are one thing.
  const query = params.get("q") || "";
  const setQuery = (text) => setParams(text ? { q: text } : {}, { replace: true });
  const [source, setSource] = useState("");
  // The sales manager's extra filters: who created the lead, its telecaller, its sales executive, when it was created.
  const [creator, setCreator] = useState("");
  const [telecaller, setTelecaller] = useState("");
  // Pre-set when opened from a card on the sales manager's dashboard with a person picked (?sales=<id>).
  const [salesPerson, setSalesPerson] = useState(params.get("sales") || "");
  const [created, setCreated] = useState("");
  // The provider's custom date range ("YYYY-MM-DD") and area filter.
  const [fromDay, setFromDay] = useState("");
  const [toDay, setToDay] = useState("");
  const [area, setArea] = useState("");
  // Staff: Commercial / Residential, as marked by the provider or set when sent to the residential team.
  const [leadKind, setLeadKind] = useState("");
  // Hot / Warm / Cold ("" = any, "NONE" = not marked, "NEEDS_QUOTE" = Hot with no quotation yet).
  const [temperature, setTemperature] = useState("");
  const [adding, setAdding] = useState(false);
  const [calling, setCalling] = useState(null);
  const [scheduling, setScheduling] = useState(null);

  const mine = useMemo(() => visibleLeads(leads, viewer), [leads, viewer]);
  // The master list plus any source an older lead still carries (an old code, or a source since switched off).
  const sourceOptions = useMemo(() => [...new Set([...providerSources(), ...mine.map((l) => l.source).filter(Boolean)])].sort(), [mine]);
  const tabs = useMemo(() => tabsFor(persona, mine).map((t) => ({ ...t, count: mine.filter(t.match).length })), [persona, mine]);
  const active = tabs.find((t) => t.key === tab) || tabs[0];
  const manager = persona === "sales_manager";
  const people = useMemo(
    () => (manager ? { creators: peopleIn(mine, "createdBy"), telecallers: peopleIn(mine, "telecallerId"), sales: peopleIn(mine, "salesId") } : null),
    [manager, mine],
  );
  const provider = persona === "lead_provider";
  const areaOptions = useMemo(() => (provider ? [...new Set(mine.map((l) => l.area).filter(Boolean))].sort((a, b) => a.localeCompare(b)) : []), [provider, mine]);
  const filtered = !!(source || creator || telecaller || salesPerson || created || temperature || area || leadKind);
  const clearFilters = () => {
    setLeadKind("");
    setFromDay("");
    setToDay("");
    setArea("");
    setSource("");
    setCreator("");
    setTelecaller("");
    setSalesPerson("");
    setCreated("");
    setTemperature("");
    paged.onPage(1);
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mine
      .filter(active.match)
      .filter((l) => !source || l.source === source)
      .filter((l) => !creator || String(l.createdBy) === creator)
      .filter((l) => !telecaller || String(l.telecallerId) === telecaller)
      .filter((l) => !salesPerson || String(l.salesId) === salesPerson)
      .filter((l) => createdIn(created, l.createdAt, fromDay, toDay))
      .filter((l) => !area || l.area === area)
      .filter((l) => !leadKind || (leadKind === "RESIDENTIAL" ? l.propertyType === "RESIDENTIAL" : l.propertyType !== "RESIDENTIAL"))
      .filter((l) => !temperature || (temperature === "NONE" ? !l.temperature : temperature === "NEEDS_QUOTE" ? needsQuotation(l) : l.temperature === temperature))
      .filter((l) => !q || (provider ? [l.company, l.contact, l.phone] : [l.company, l.contact, l.phone, l.number, l.area, l.pincode]).some((v) => String(v).toLowerCase().includes(q)))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }, [mine, active, source, creator, telecaller, salesPerson, created, fromDay, toDay, area, leadKind, temperature, query, provider]);

  const paged = usePaged(shown, 8);
  const staff = persona !== "lead_provider";
  // A dialog always shows the lead as it is now, not as it was when its button was pressed.
  const fresh = (lead) => leads.find((l) => l.id === lead.id) || lead;
  const canVerify = persona === "telecaller" || persona === "sales_manager";

  return (
    <>
      <div className="lm-head">
        <div>
          <h1>{persona === "sales_manager" ? "All Leads" : persona === "telecaller" ? "Leads" : "My Leads"}</h1>
          <p>
            {persona === "lead_provider"
              ? "Every lead you have submitted."
              : persona === "telecaller"
                ? "The shared queue - call new leads and verify them."
                : persona === "sales"
                  ? "Leads you brought in or were assigned."
                  : "Every commercial lead across the team."}
          </p>
        </div>
        {/* Telecallers verify leads; they do not add them (the Android app and the server agree). */}
        {persona !== "telecaller" && (
          <div className="lm-head-actions">
            <Button icon={<FiPlus />} onClick={() => setAdding(true)}>
              {persona === "lead_provider" ? "New Lead" : "Add Lead"}
            </Button>
          </div>
        )}
      </div>

      <Card flush>
        {staff && (
          <Tabs
            tabs={tabs}
            value={active.key}
            onChange={(key) => {
              setTab(key);
              paged.onPage(1);
            }}
          />
        )}
        <div className="lm-tools">
          <label className="lm-search">
            <FiSearch />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={provider ? "Search by company, contact or phone..." : "Search by company, phone, lead number..."}
              aria-label="Search leads"
            />
          </label>
          {staff && (
            <select
              className="lm-select"
              value={leadKind}
              onChange={(e) => {
                setLeadKind(e.target.value);
                paged.onPage(1);
              }}
              aria-label="Filter by commercial or residential"
            >
              <option value="">Commercial &amp; Residential</option>
              <option value="COMMERCIAL">Commercial</option>
              <option value="RESIDENTIAL">Residential</option>
            </select>
          )}
          {staff && (
            <select className="lm-select" value={source} onChange={(e) => setSource(e.target.value)} aria-label="Filter by source">
              <option value="">All sources</option>
              {sourceOptions.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          )}
          {staff && (
            <select
              className="lm-select"
              value={temperature}
              onChange={(e) => {
                setTemperature(e.target.value);
                paged.onPage(1);
              }}
              aria-label="Filter by hot, warm or cold"
            >
              <option value="">Hot / Warm / Cold: all</option>
              {TEMPERATURE_KEYS.map((k) => (
                <option key={k} value={k}>
                  {TEMPERATURE_LABEL[k]}
                </option>
              ))}
              <option value="NEEDS_QUOTE">Hot - quotation not sent</option>
              <option value="NONE">Not marked</option>
            </select>
          )}
          {manager && (
            <>
              {[
                ["Filter by who created the lead", "Created by anyone", creator, setCreator, people.creators],
                ["Filter by telecaller", "Any telecaller", telecaller, setTelecaller, people.telecallers],
                ["Filter by sales executive", "Any sales executive", salesPerson, setSalesPerson, people.sales],
              ].map(([label, all, value, set, options]) => (
                <select key={label} className="lm-select" value={value} onChange={(e) => {
                    set(e.target.value);
                    paged.onPage(1);
                  }} aria-label={label}>
                  <option value="">{all}</option>
                  {options.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              ))}
              <select className="lm-select" value={created} onChange={(e) => {
                  setCreated(e.target.value);
                  paged.onPage(1);
                }} aria-label="Filter by date created">
                {CREATED_RANGES.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.label}
                  </option>
                ))}
              </select>
            </>
          )}
          {provider && (
            <>
              <label className="lm-filter">
                <FiCalendar />
                <select
                  className="lm-select"
                  value={created}
                  onChange={(e) => {
                    setCreated(e.target.value);
                    paged.onPage(1);
                  }}
                  aria-label="Filter by date submitted"
                >
                  {PROVIDER_RANGES.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
              {created === "custom" && (
                <>
                  <input
                    className="lm-input lm-date-filter"
                    type="date"
                    value={fromDay}
                    max={toDay || undefined}
                    onChange={(e) => {
                      setFromDay(e.target.value);
                      paged.onPage(1);
                    }}
                    aria-label="From date"
                  />
                  <span className="muted">to</span>
                  <input
                    className="lm-input lm-date-filter"
                    type="date"
                    value={toDay}
                    min={fromDay || undefined}
                    onChange={(e) => {
                      setToDay(e.target.value);
                      paged.onPage(1);
                    }}
                    aria-label="To date"
                  />
                </>
              )}
              {areaOptions.length > 0 && (
                <label className="lm-filter">
                  <FiMapPin />
                  <select
                    className="lm-select"
                    value={area}
                    onChange={(e) => {
                      setArea(e.target.value);
                      paged.onPage(1);
                    }}
                    aria-label="Filter by area"
                  >
                    <option value="">All areas</option>
                    {areaOptions.map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
          {filtered && (
            <Button variant="ghost" size="sm" icon={<FiX />} onClick={clearFilters}>
              Clear filters
            </Button>
          )}
        </div>

        {!ready ? (
          <SkeletonRows rows={6} />
        ) : shown.length === 0 ? (
          <Empty
            title={query || filtered || active.key !== "all" ? "No matching leads" : "No leads yet"}
            text={query || filtered || active.key !== "all" ? "Try a different search, filter or tab." : "Leads appear here as soon as they are added."}
          />
        ) : (
          <>
            {/* `key` replays the row entrance when the tab or page changes. */}
            <div key={`${active.key}:${paged.page}`}>
              <LeadTable leads={paged.rows} persona={persona} onCall={canVerify ? setCalling : undefined} onSchedule={canVerify ? setScheduling : undefined} showConverted={active.key === "closed"} />
            </div>
            <Pager {...paged} />
          </>
        )}
      </Card>

      {adding && <AddLeadModal onClose={() => setAdding(false)} />}
      {calling && <CallVerifyModal lead={fresh(calling)} onClose={() => setCalling(null)} onScheduleMeeting={setScheduling} />}
      {scheduling && <ScheduleMeetingModal lead={fresh(scheduling)} onClose={() => setScheduling(null)} />}
    </>
  );
}
