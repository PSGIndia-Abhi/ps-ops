import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  FiAlertCircle, FiArrowLeft, FiCheckCircle, FiFileText, FiLink, FiMail, FiMessageCircle, FiPrinter,
  FiSearch, FiSend, FiShare2, FiTrendingUp, FiUserCheck, FiUsers, FiX, FiXCircle, FiZap,
} from "react-icons/fi";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { BarList, Card, ExportButton, FilterBar, FilterSelect, PeriodPicker, PersonPicker, Pill, StatTile, Table } from "./reportParts";
import { kpiLink } from "./kpiLink";
import { showDate, showDateTime, usePeriod, usePeriodReport } from "./reportUtils";
import "./ReportsHub.css";
import BrandLoader from "../../components/BrandLoader";

// Reports > Accounts Executive (/admin/reports/accounts-executives).
// Bills generated in the month and how each reached the customer (mailed, WhatsApp, printed, link,
// other), bills not sent yet, every delivery done, and customer billing profiles created.
// Dashboard + tabs: By executive, Bills, Deliveries, Profiles. Person picker, filters, Excel.
// API: GET /api/reports/accounts-executive?from=YYYY-MM-DD&to=YYYY-MM-DD[&user_id=][&format=xlsx][&sheet=]
const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const money = (n) => inr.format(Number(n) || 0);
const pct = (a, b) => (b ? Math.round((a * 100) / b) : 0);
const CH = {
  EMAIL: ["Mailed", "info", <FiMail key="i" />],
  WHATSAPP: ["WhatsApp", "ok", <FiMessageCircle key="i" />],
  PRINT: ["Printed", "muted", <FiPrinter key="i" />],
  LINK: ["Link", "info", <FiLink key="i" />],
  OTHER: ["Other", "muted", <FiShare2 key="i" />],
};
const CH_PILL = Object.fromEntries(Object.entries(CH).map(([k, [l, t]]) => [k, [l, t]]));
const SEND_STATUS = { SENT: ["Sent", "ok"], LOGGED: ["Done", "ok"], FAILED: ["Failed", "bad"] };
const BILL_STATE = { DELIVERED: ["Sent", "ok"], NOT_SENT: ["Not sent yet", "warn"], FAILED: ["Email failed", "bad"], CANCELLED: ["Cancelled", "muted"] };
const billState = (b) => (b.status === "CANCELLED" ? "CANCELLED" : b.delivered ? "DELIVERED" : b.email_failed ? "FAILED" : "NOT_SENT");
const uniqSorted = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b));

// mine: the Accounts Executive's own report (Billing > My report) - the server limits it to them.
export default function AccountsReport({ mine = false }) {
  const navigate = useNavigate();
  const period = usePeriod();
  const [tab, setTab] = useState("dashboard");
  const [search, setSearch] = useState("");
  const [person, setPerson] = useState(null);
  const { data, loading, error, startLoading } = usePeriodReport("/api/reports/accounts-executive", period, person);
  const personName = data?.person?.name;
  const single = Boolean(person) || mine;

  const NO_F = { by: "", state: "", channel: "", customer: "", status: "" };
  const [f, setF] = useState(NO_F);
  const setFilter = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const q = search.trim().toLowerCase();
  const match = (...vals) => !q || vals.flat().some((v) => String(v || "").toLowerCase().includes(q));

  const allExecs = data?.executives || [];
  const allBills = data?.bills || [];
  const allDeliveries = data?.deliveries || [];
  const allProfiles = data?.profiles || [];
  const execs = allExecs.filter((e) => match(e.name));
  const bills = allBills.filter((b) => match(b.invoice_number, b.customer, b.site, b.issued_by)
    && (!f.by || b.issued_by === f.by) && (!f.state || billState(b) === f.state)
    && (!f.channel || b.channels.includes(f.channel)) && (!f.customer || b.customer === f.customer));
  const deliveries = allDeliveries.filter((d) => match(d.invoice_number, d.customer, d.to, d.note, d.by)
    && (!f.by || d.by === f.by) && (!f.channel || d.channel === f.channel) && (!f.status || d.status === f.status));
  const profiles = allProfiles.filter((p) => match(p.customer, p.billing_name, p.by) && (!f.by || p.by === f.by));
  const filtered = Object.values(f).some(Boolean) || Boolean(q);
  const s = data?.summary;

  const count = (shown, all) => (data ? (filtered && tab !== "dashboard" ? `${shown} of ${all}` : all) : undefined);
  const tabs = [
    ["dashboard", "Dashboard"],
    ...(single ? [] : [["executives", "By executive", data ? allExecs.length : undefined]]),
    ["bills", "Bills", count(bills.length, allBills.length)],
    ["deliveries", "Deliveries", count(deliveries.length, allDeliveries.length)],
    ["profiles", "Profiles", count(profiles.length, allProfiles.length)],
  ];
  const listOf = { bills: [bills, allBills, "bills"], deliveries: [deliveries, allDeliveries, "deliveries"], profiles: [profiles, allProfiles, "profiles"] }[tab];
  const byOptions = uniqSorted((tab === "bills" ? allBills.map((b) => b.issued_by) : (listOf ? listOf[1] : []).map((r) => r.by))).map((n) => [n, n]);
  const openTab = (t, preset = {}) => { setSearch(""); setF({ ...NO_F, ...preset }); setTab(t); };

  return (
    <div className="rh-page rp-page">
      <div className="rh-head rp-head">
        <div>
          {!mine && (
            <button type="button" className="rh-back" onClick={() => navigate("/admin/reports")}>
              <FiArrowLeft aria-hidden="true" /> All reports
            </button>
          )}
          <h2>{mine ? "My report" : personName ? `Accounts Executive report · ${personName}` : "Accounts Executive report"}</h2>
          <p className="rh-sub">
            {period.label} · {personName ? `${personName}'s bills and how they reached customers` : "All accounts executives: bills generated, how they reached customers, and profiles created"}
          </p>
        </div>
        <ExportButton path="/api/reports/accounts-executive" period={period} userId={person} name={mine ? "My accounts report" : "Accounts Executive report"}
          sheet={{ executives: "By executive", bills: "Bills", deliveries: "Deliveries", profiles: "Profiles" }[tab] || null} />
      </div>

      <div className="rp-toolbar">
        <PeriodPicker period={period} />
        {!mine && (
          <PersonPicker people={data?.people || []} value={person} allLabel="All accounts executives"
            onChange={(id) => { startLoading(); setPerson(id); setF(NO_F); if (id && tab === "executives") setTab("dashboard"); }} />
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
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search invoice, customer, executive…" aria-label="Search" />
            {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear search"><FiX /></button>}
          </label>
        )}
      </div>

      {error && <div className="rp-error">{error}</div>}

      {loading && !data ? (
        <BrandLoader label="Loading report" />
      ) : data && tab === "dashboard" ? (
        <AccountsDashboard data={data} single={single} onOpenTab={openTab} />
      ) : data ? (
        <>
          <div className="rp-tiles six">
            <StatTile onClick={() => openTab("bills")} tone="blue" icon={FiFileText} label="Bills generated" value={s.generated} note={`${money(s.value)} · ${s.customers} customer${s.customers === 1 ? "" : "s"}`} />
            <StatTile onClick={() => openTab("deliveries")} tone="violet" icon={FiMail} label="Mailed" value={s.emailed} share={pct(s.emailed, s.generated)} note={`${s.emailed_auto} sent automatically`} />
            <StatTile onClick={() => openTab("deliveries")} tone="green" icon={FiMessageCircle} label="WhatsApp" value={s.whatsapp} share={pct(s.whatsapp, s.generated)} note="bills sent on WhatsApp" />
            <StatTile onClick={() => openTab("deliveries")} tone="teal" icon={FiPrinter} label="Printed" value={s.printed} share={pct(s.printed, s.generated)} note={`${s.link} link · ${s.other} other`} />
            <StatTile onClick={() => openTab("deliveries")} tone="amber" icon={FiAlertCircle} label="Not sent yet" value={s.not_sent} share={pct(s.not_sent, s.generated)} note={s.not_sent ? money(s.not_sent_value) : "every bill sent"} />
            <StatTile onClick={() => openTab("profiles")} tone="rose" icon={FiUserCheck} label="Profiles created" value={s.profiles} note={`${s.cancelled} bill${s.cancelled === 1 ? "" : "s"} cancelled`} />
          </div>

          {listOf && (
            <FilterBar shown={listOf[0].length} total={listOf[1].length} noun={listOf[2]} active={filtered} onClear={() => { setF(NO_F); setSearch(""); }}>
              {!single && <FilterSelect label={tab === "bills" ? "Issued by" : "By"} value={f.by} onChange={setFilter("by")} options={byOptions} />}
              {tab === "bills" && (
                <>
                  <FilterSelect label="Status" value={f.state} onChange={setFilter("state")} options={Object.entries(BILL_STATE).map(([k, [l]]) => [k, l])} />
                  <FilterSelect label="Sent as" value={f.channel} onChange={setFilter("channel")} options={Object.entries(CH).map(([k, [l]]) => [k, l])} />
                  <FilterSelect label="Customer" value={f.customer} onChange={setFilter("customer")} options={uniqSorted(allBills.map((b) => b.customer)).map((c) => [c, c])} />
                </>
              )}
              {tab === "deliveries" && (
                <>
                  <FilterSelect label="Sent as" value={f.channel} onChange={setFilter("channel")} options={Object.entries(CH).map(([k, [l]]) => [k, l])} />
                  <FilterSelect label="Status" value={f.status} onChange={setFilter("status")} options={Object.entries(SEND_STATUS).map(([k, [l]]) => [k, l])} />
                </>
              )}
            </FilterBar>
          )}

          {tab === "executives" && (
            <Table
              head={["Accounts executive", "Bills", "Value", "Mailed", "WhatsApp", "Printed", "Link / other", "Not sent", "Email failed", "Cancelled", "Profiles"]}
              num={[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]}
              empty="No accounts executives"
              rows={execs.map((e) => [
                <b key="n">{e.name}</b>, e.issued, money(e.value), e.emailed, e.whatsapp, e.printed, e.link + e.other,
                <b key="ns" className={e.not_sent ? "tk-warn" : "tk-zero"}>{e.not_sent}</b>,
                <b key="ef" className={e.email_failed ? "tk-bad" : "tk-zero"}>{e.email_failed}</b>,
                e.cancelled, e.profiles,
              ])}
            />
          )}

          {tab === "bills" && (
            <Table
              head={["Invoice", "Customer", "Amount", "Issued by", "Sent as", "Status"]}
              num={[2]}
              empty="No bills generated in this period"
              rows={bills.map((b) => [
                <span key="i" className="tk-job"><b>{b.invoice_number || "—"}</b><small>{showDate(b.invoice_date)}{b.manual ? " · manual" : ""}</small></span>,
                <span key="c" className="tk-job"><b>{b.customer || "—"}</b>{b.site && <small>{b.site}</small>}</span>,
                money(b.total),
                <span key="w" className="tk-job">{b.issued_by}<small>{showDateTime(b.issued_at)}</small></span>,
                b.channels.length ? <span key="s" className="rp-chips">{b.channels.map((c) => <Pill key={c} map={CH_PILL} value={c} />)}{b.email_auto && <span className="rp-chip">auto</span>}</span> : <span key="s" className="rp-muted">—</span>,
                <Pill key="st" map={BILL_STATE} value={billState(b)} />,
              ])}
            />
          )}

          {tab === "deliveries" && (
            <Table
              head={["When", "Sent as", "Invoice", "Customer", "To", "By", "Status"]}
              empty="No bills sent in this period"
              rows={deliveries.map((d) => [
                showDateTime(d.at),
                <span key="c" className="rp-chips"><Pill map={CH_PILL} value={d.channel} />{d.auto && <span className="rp-chip">auto</span>}</span>,
                <b key="i">{d.invoice_number}</b>,
                d.customer || "—",
                d.to.length ? <span key="t" className="ac-to" title={d.to.join(", ")}>{d.to.join(", ")}</span> : d.copies ? `${d.copies} cop${d.copies === 1 ? "y" : "ies"}` : d.note || "—",
                d.by,
                <Pill key="s" map={SEND_STATUS} value={d.status} />,
              ])}
            />
          )}

          {tab === "profiles" && (
            <Table
              head={["Customer", "Bill to name", "State", "Payment terms", "Created", "By", "Active"]}
              empty="No customer profiles created in this period"
              rows={profiles.map((p) => [
                <b key="c">{p.customer || "—"}</b>, p.billing_name || "—", p.state || "—",
                p.payment_terms_days ? `${p.payment_terms_days} days` : "—", showDateTime(p.created_at), p.by,
                <Pill key="a" map={{ Y: ["Active", "ok"], N: ["Inactive", "muted"] }} value={p.active ? "Y" : "N"} />,
              ])}
            />
          )}
        </>
      ) : null}
    </div>
  );
}

/** Dashboard: headline, how the bills reached customers (like the monthly sheet), bills per day, not sent, by executive. */
function AccountsDashboard({ data, single, onOpenTab }) {
  const s = data.summary;
  const [allNotSent, setAllNotSent] = useState(false);
  const notSent = data.bills.filter((b) => b.status === "ISSUED" && !b.delivered);
  const shownNotSent = allNotSent ? notSent : notSent.slice(0, 5);
  const rows = [
    ["EMAIL", "Bills mailed to the customer", s.emailed, s.emailed_auto ? `${s.emailed_auto} sent automatically on issue` : "sent by email", "violet"],
    ["WHATSAPP", "Bills sent on WhatsApp", s.whatsapp, "shared from the invoice", "green"],
    ["PRINT", "Bills printed", s.printed, "printed copies", "teal"],
    ["LINK", "Bills shared as a link", s.link, "secure invoice link", "blue"],
    ["OTHER", "Bills shared another way", s.other, "logged with a note", "slate"],
  ];
  const execRows = data.executives.filter((e) => e.issued || e.deliveries || e.profiles);
  const days = data.per_day.map((d) => ({ ...d, label: String(Number(d.date.slice(8, 10))) }));

  return (
    <div className="fd-grid sd-dash ac-dash">
      <section className="fd-card sd-hero">
        <AcRing value={pct(s.delivered, s.generated)} />
        <div className="sd-hero-main">
          <span className="fd-hero-label">Bills generated in this period</span>
          <b>{s.generated}<small> bill{s.generated === 1 ? "" : "s"} · {money(s.value)}</small></b>
          <div className="sd-kpis">
            <div className="green sd-kpi-link" {...kpiLink(() => onOpenTab("deliveries"), "deliveries")}><i aria-hidden="true"><FiCheckCircle /></i><b>{s.delivered}</b><span>sent to the customer</span></div>
            <div className="amber sd-kpi-link" {...kpiLink(() => onOpenTab("deliveries"), "deliveries")}><i aria-hidden="true"><FiAlertCircle /></i><b>{s.not_sent}</b><span>not sent yet</span></div>
            <div className="blue sd-kpi-link" {...kpiLink(() => onOpenTab("bills"), "bills")}><i aria-hidden="true"><FiUsers /></i><b>{s.customers}</b><span>customers billed</span></div>
            <div className="violet sd-kpi-link" {...kpiLink(() => onOpenTab("profiles"), "profiles")}><i aria-hidden="true"><FiUserCheck /></i><b>{s.profiles}</b><span>profiles created</span></div>
          </div>
        </div>
      </section>

      <Card title="How bills reached customers" sub={`${s.generated} bills generated · one bill can go several ways`} icon={FiSend} tone="violet" className="wide"
        actions={[{ label: "Open bills", onClick: () => onOpenTab("bills") }, { label: "Open deliveries", onClick: () => onOpenTab("deliveries") }]}>
        <div className="ac-ways">
          <div className="ac-way total">
            <span className="ac-way-ico" aria-hidden="true"><FiFileText /></span>
            <span className="ac-way-txt"><b>{s.generated}</b><span>Bills generated in this period</span><small>{money(s.value)}</small></span>
          </div>
          {rows.map(([k, label, n, note, tone]) => (
            <button key={k} type="button" className={`ac-way ${tone} ${n ? "" : "zero"}`} onClick={() => onOpenTab("bills", { channel: k })}>
              <span className="ac-way-ico" aria-hidden="true">{CH[k][2]}</span>
              <span className="ac-way-txt"><b>{n}</b><span>{label}</span><small>{note}</small></span>
              <span className="ac-way-bar"><i style={{ width: `${pct(n, s.generated)}%` }} /></span>
              <em>{pct(n, s.generated)}%</em>
            </button>
          ))}
          <button type="button" className={`ac-way amber ${s.not_sent ? "" : "zero"}`} onClick={() => onOpenTab("bills", { state: "NOT_SENT" })}>
            <span className="ac-way-ico" aria-hidden="true"><FiAlertCircle /></span>
            <span className="ac-way-txt"><b>{s.not_sent}</b><span>Bills not sent yet</span><small>{s.not_sent ? money(s.not_sent_value) : "every bill has gone out"}</small></span>
            <span className="ac-way-bar"><i style={{ width: `${pct(s.not_sent, s.generated)}%` }} /></span>
            <em>{pct(s.not_sent, s.generated)}%</em>
          </button>
        </div>
        <p className="acr-note">Bill handovers to a person, couriers and VMS portal uploads are not recorded in Billing yet, so they are not counted here.</p>
      </Card>

      <Card title="Bills generated per day" sub="By invoice date" icon={FiTrendingUp} tone="blue">
        {!days.length ? <div className="fd-empty">No bills generated in this period</div> : (
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={days} margin={{ top: 10, right: 8, bottom: 0, left: 8 }}>
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
              <Tooltip formatter={(v) => [v, "Bills"]} labelFormatter={(l, p) => showDate(p?.[0]?.payload?.date)} cursor={{ fill: "rgba(99,102,241,.07)" }} />
              <Bar dataKey="n" fill="#818cf8" radius={[6, 6, 0, 0]} maxBarSize={28} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </Card>

      <Card title="Not sent yet" sub="Issued bills with no email, WhatsApp, print or link" icon={FiXCircle} tone="amber"
        actions={[notSent.length > 5 && { label: allNotSent ? "Show fewer" : `View all ${notSent.length}`, onClick: () => setAllNotSent((v) => !v), expanded: allNotSent, primary: true },
          notSent.length > 0 && { label: "Open in bills", onClick: () => onOpenTab("bills", { state: "NOT_SENT" }) }]}>
        {!notSent.length ? <div className="fd-empty">Every bill has been sent to the customer</div> : (
          <ul className="tk-feed">
            {shownNotSent.map((b) => (
              <li key={b.id} className={b.email_failed ? "bad" : "warn"}>
                <span className="tk-feed-top"><b>{b.invoice_number}</b><small>{showDate(b.invoice_date)}</small></span>
                <span>{b.customer}{b.site ? ` · ${b.site}` : ""}</span>
                <em>{money(b.total)} · issued by {b.issued_by}{b.email_failed ? " · email failed" : ""}</em>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {!single && (
        <Card title="By accounts executive" sub="Bills generated in this period" icon={FiUsers} tone="teal" className="wide"
          actions={[{ label: "Open executive table", onClick: () => onOpenTab("executives") }]}>
          {!execRows.length ? <div className="fd-empty">No activity in this period</div> : (
            <div className="ac-execs">
              {execRows.map((e) => (
                <div key={e.id || e.name} className="ac-exec">
                  <span className="ac-exec-top">
                    <span className="tk-av" aria-hidden="true">{String(e.name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("")}</span>
                    <span className="tk-card-who"><b title={e.name}>{e.name}</b><small>{money(e.value)}</small></span>
                    <em>{e.issued} bill{e.issued === 1 ? "" : "s"}</em>
                  </span>
                  <BarList rows={[
                    { label: "Mailed", value: e.emailed, text: e.emailed },
                    { label: "WhatsApp", value: e.whatsapp, text: e.whatsapp, tone: "good" },
                    { label: "Printed", value: e.printed, text: e.printed, tone: "muted" },
                    { label: "Not sent", value: e.not_sent, text: e.not_sent, tone: "warn" },
                  ]} empty={e.profiles ? `${e.profiles} profile${e.profiles === 1 ? "" : "s"} created, no bills` : "No bills"} />
                  <span className="ac-exec-foot"><FiZap aria-hidden="true" /> {e.deliveries} deliveries done · {e.profiles} profiles created</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function AcRing({ value }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(value, 100));
  return (
    <svg className="sd-ring" viewBox="0 0 132 132" role="img" aria-label={`${v}% sent`}>
      <circle cx="66" cy="66" r={r} fill="none" stroke="#e8eef8" strokeWidth="14" />
      {v > 0 && (
        <circle cx="66" cy="66" r={r} fill="none" stroke="url(#acRing)" strokeWidth="14" strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`} transform="rotate(-90 66 66)" />
      )}
      <defs>
        <linearGradient id="acRing" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#a78bfa" /><stop offset="100%" stopColor="#4f46e5" /></linearGradient>
      </defs>
      <text x="66" y="66" textAnchor="middle" className="sd-ring-v">{v}%</text>
      <text x="66" y="86" textAnchor="middle" className="sd-ring-l">sent</text>
    </svg>
  );
}
