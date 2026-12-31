// Shared helpers for the Lead Management module (commercial crm_leads +
// crm_lead_* tables). Separate concern from the consumer-lead/Razorpay code
// already in crm.routes.js, which this never touches.

const { v4: uuid } = require("uuid");
const { getTeamUserIds } = require("./hierarchy");

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function isValidDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

// Appends to the lead's single audit trail. Call activities, qualify, reject,
// assignment and edits all land here, so GET /leads/:id/timeline is one
// unified, chronological feed -- not several lists the UI has to merge itself.
async function logLeadHistory(executor, leadId, action, { note = null, changedBy = null } = {}) {
  await executor.query(
    `INSERT INTO crm_lead_history (lead_id, action, note, changed_by) VALUES (?, ?, ?, ?)`,
    [leadId, action, note, changedBy]
  );
}

// Reuses the same counter-table pattern already used for job codes
// (`sequences`), locked for the duration of the caller's transaction.
async function nextSequenceNumber(conn, sequenceName, prefix) {
  const [[locked]] = await conn.query("SELECT value FROM sequences WHERE name = ? FOR UPDATE", [sequenceName]);
  const next = Number(locked.value) + 1;
  await conn.query("UPDATE sequences SET value = ? WHERE name = ?", [next, sequenceName]);
  const year = new Date().getFullYear();
  return `${prefix}-${year}-${String(next).padStart(6, "0")}`;
}
const nextLeadNumber = (conn) => nextSequenceNumber(conn, "crm_lead_number", "LD");
const nextQuotationNumber = (conn) => nextSequenceNumber(conn, "crm_quotation_number", "QT");

function hasPerm(req, permission) {
  return req.user.role === "admin" || Boolean(req.user.permissions?.includes(permission));
}

// The heads of sales: admin, a lead manager (MANAGE_LEADS), the sales manager, the Managing Director
// and their Personal Assistant. Only they may still quote for, and edit, a lead once it is a customer.
const LEAD_HEAD_ROLES = ["sales_manager", "Managing Director", "Personal Assistant"];
function isLeadHead(req) {
  return LEAD_HEAD_ROLES.includes(req.user.role) || hasPerm(req, "MANAGE_LEADS");
}
// A lead that became a customer (WON is the older name of the same stage).
function isConvertedLead(lead) {
  return ["WON", "CONVERTED"].includes(lead.pipeline_stage) || lead.lead_status === "converted";
}

// Which user ids' leads the requester may see: own always; + team with
// VIEW_TEAM_LEADS/MANAGE_LEADS; or null (no filter) with VIEW_ALL_LEADS/admin.
// "Own" covers all three relationships a commercial lead can have to a user:
// who created it, who's calling it, who's visiting it.
async function resolveVisibleUserIds(executor, req) {
  if (hasPerm(req, "VIEW_ALL_LEADS")) return null;
  const ids = new Set([Number(req.user.id)]);
  if (hasPerm(req, "VIEW_TEAM_LEADS") || hasPerm(req, "MANAGE_LEADS")) {
    for (const id of await getTeamUserIds(executor, req.user.id)) ids.add(id);
  }
  return [...ids];
}

// True if `userId` is involved with this lead (creator, telecaller, or sales
// rep) -- i.e. it's "their own" regardless of any permission.
function isOwnLead(lead, userId) {
  const id = Number(userId);
  return (
    Number(lead.created_by_user_id) === id ||
    Number(lead.assigned_telecaller_id) === id ||
    Number(lead.assigned_sales_employee_id) === id
  );
}

// A commercial lead a sales executive added themselves stays with them and with whoever manages
// leads (sales manager, admin). Everyone else - a telecaller, even with VIEW_ALL_LEADS, or a lead
// provider - never sees it unless they are on the lead (creator, telecaller or sales rep).
// The commercial sales executive's role is "Sales Executive" (the org-hierarchy role, which also
// works in Task Management). "sales" is the residential CRM role, and the commercial leads it
// created earlier are not a sales executive's own. The Tender Executive also works leads exactly as
// a Sales Executive (their Leads app sits beside Tenders).
const SALES_EXECUTIVE_ROLES = ["Sales Executive", "Tender Executive"];
const SALES_EXECUTIVE_USER_IDS_SQL =
  "SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name IN (?)";

function seesSalesOwnLeads(req) {
  return req.user.role === "admin" || hasPerm(req, "MANAGE_LEADS");
}

// A telecaller works the leads that lead providers send in: their queue holds only those, plus any
// lead already on them (one they were assigned or took for verification). Leads added elsewhere
// (the old CRM app, an admin) go to the sales manager, who sees everything.
function isTelecaller(req) {
  return req.user.role === "telecaller" && !seesSalesOwnLeads(req);
}

// SQL for a crm_leads alias that drops what this requester must not see -> { sql, params }, or
// null when they see everything: other people's sales-own leads, and for a telecaller any lead
// that did not come from a lead provider.
function salesOwnLeadFilter(req, alias = "l") {
  if (seesSalesOwnLeads(req)) return null;
  const me = Number(req.user.id);
  const parts = [
    `(${alias}.created_by_user_id = ? OR ${alias}.assigned_telecaller_id = ? OR ${alias}.assigned_sales_employee_id = ?
      OR ${alias}.created_by_user_id NOT IN (${SALES_EXECUTIVE_USER_IDS_SQL}))`,
  ];
  const params = [me, me, me, SALES_EXECUTIVE_ROLES];
  if (isTelecaller(req)) {
    parts.push(`(${alias}.provider_id IS NOT NULL OR ${alias}.assigned_telecaller_id = ? OR ${alias}.created_by_user_id = ?)`);
    params.push(me, me);
  }
  return { sql: parts.join(" AND "), params };
}

// True if this lead is one the requester must not see: another person's sales-own lead, or for a
// telecaller a lead that did not come from a lead provider and is not on them.
async function isHiddenSalesOwnLead(executor, req, lead) {
  if (!lead || seesSalesOwnLeads(req)) return false;
  const me = Number(req.user.id);
  if (isTelecaller(req) && !lead.provider_id && Number(lead.assigned_telecaller_id) !== me && Number(lead.created_by_user_id) !== me) {
    return true;
  }
  if (isOwnLead(lead, req.user.id)) return false;
  const [[creator]] = await executor.query(
    "SELECT r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?",
    [lead.created_by_user_id]
  );
  return !!creator && SALES_EXECUTIVE_ROLES.includes(creator.role);
}

// ---------------------------------------------------------------------------
// The sales manager handing a commercial lead to someone (on the new lead form, or later with
// "Assign"): a telecaller to verify it, or a sales person (a sales executive, the manager themselves)
// to work it. Only that person - and the managers, who see everything - then see it.
// ---------------------------------------------------------------------------
const UNVERIFIED_STAGES = ["NEW", "TO_CALL", "NEED_MORE_INFO"];
// The only roles a lead (or a meeting, or a follow-up picked from a list) is given to.
const LEAD_ASSIGNEE_ROLES = [...SALES_EXECUTIVE_ROLES, "sales_manager"];
// Managing Director / Personal Assistant work Lead Management as sales managers, each with their
// own leads: a lead can be given to them, and a manager can filter by them. Kept out of
// LEAD_ASSIGNEE_ROLES so they are NOT on the team report / targets, meeting picker or site visits.
const LEAD_MANAGER_ROLES = ["Managing Director", "Personal Assistant"];
// Who a lead can be assigned to (and who appears in the assign / filter list).
const LEAD_OWNER_ROLES = [...LEAD_ASSIGNEE_ROLES, ...LEAD_MANAGER_ROLES];
const CLOSED_STAGES = ["WON", "CONVERTED", "NOT_GENUINE", "LOST", "CANCELLED"];

/**
 * An active user who works leads (CRM_VIEW_LEAD), with their role - or null.
 * `selfId` = the person assigning: they may always take a lead themselves, whatever their role
 * (e.g. a Managing Director / Personal Assistant working as a sales manager), without appearing in
 * anyone else's list of assignees.
 */
async function findLeadAssignee(executor, userId, selfId = null) {
  const id = Number(userId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const self = selfId !== null && Number(selfId) === id;
  const [[user]] = await executor.query(
    `SELECT DISTINCT u.id, u.name, r.name AS role
       FROM users u JOIN roles r ON r.id = u.role_id
       JOIN role_permissions rp ON rp.role_id = r.id JOIN permissions p ON p.id = rp.permission_id
      WHERE u.id = ? AND u.is_active = 1 AND p.name = 'CRM_VIEW_LEAD'${self ? "" : " AND r.name IN (?)"}`,
    self ? [id] : [id, LEAD_OWNER_ROLES]
  );
  return user || null;
}

/**
 * Where a lead goes for this assignee: { stage, telecallerId, salesId } from the lead's current
 * stage. A telecaller gets it to verify (only before it is verified). A sales person gets it to work:
 * a lead not verified yet is taken as verified - the manager vouches for it - and leaves the calling queue.
 * Returns { error } when it cannot be given to them.
 */
function assignmentFor(lead, assignee) {
  const stage = lead.pipeline_stage || "NEW";
  if (CLOSED_STAGES.includes(stage)) return { error: "This lead is closed, so it cannot be reassigned" };
  if (String(assignee.role).toLowerCase() === "telecaller") {
    if (!UNVERIFIED_STAGES.includes(stage)) return { error: "This lead is already verified - assign it to a sales person instead" };
    return { stage: stage === "NEW" ? "TO_CALL" : stage, telecallerId: assignee.id, salesId: null };
  }
  const unverified = UNVERIFIED_STAGES.includes(stage);
  return {
    stage: unverified ? "QUALIFIED" : stage,
    telecallerId: unverified ? null : lead.assigned_telecaller_id || null,
    salesId: assignee.id,
  };
}

// ---------------------------------------------------------------------------
// Competitor details on a commercial lead (all optional): who serves the customer now, their price,
// when their contract ends, and notes. -> { present, values: [name, amount, contractEnd, notes] } or { error }.
// `present` is false when the request sends none of the fields (an older app): leave them as they are.
// ---------------------------------------------------------------------------
const COMPETITOR_KEYS = ["competitor_name", "competitor_amount", "competitor_contract_end", "competitor_notes"];
function readCompetitor(body = {}) {
  const present = COMPETITOR_KEYS.some((k) => body[k] !== undefined);
  const text = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  const name = text(body.competitor_name, 150);
  const notes = text(body.competitor_notes, 500);
  let amount = null;
  if (body.competitor_amount !== undefined && body.competitor_amount !== null && body.competitor_amount !== "") {
    amount = Number(body.competitor_amount);
    if (!Number.isFinite(amount) || amount < 0 || amount > 99999999) return { error: "Enter a valid competitor price" };
  }
  let contractEnd = null;
  if (body.competitor_contract_end) {
    contractEnd = String(body.competitor_contract_end).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(contractEnd) || Number.isNaN(new Date(`${contractEnd}T00:00:00Z`).getTime())) {
      return { error: "Enter a valid contract end date" };
    }
  }
  return { present, values: [name, amount, contractEnd, notes] };
}
const COMPETITOR_SET_SQL = "competitor_name = ?, competitor_amount = ?, competitor_contract_end = ?, competitor_notes = ?";

const PIPELINE_STAGES = [
  "NEW", "TO_CALL", "QUALIFIED", "MEETING_SCHEDULED", "VISIT_COMPLETED",
  "QUOTATION_SENT", "WON", "CONVERTED", "NEED_MORE_INFO", "NOT_GENUINE", "LOST", "CANCELLED",
];

// ---------------------------------------------------------------------------
// A commercial lead's industry comes from the Industry Types master (crm_industry_types):
// crm_leads.industry_type holds its `code`. The seven types below are what the apps had built in;
// they are only used if the master table is not there yet (the migration not run).
// ---------------------------------------------------------------------------
const BUILT_IN_INDUSTRY_TYPES = [
  { code: "restaurant", name: "Restaurant", agreement_word: "Restaurant", sort_order: 10, is_active: true },
  { code: "apartment", name: "Apartment", agreement_word: "Apartment", sort_order: 20, is_active: true },
  { code: "hospital", name: "Hospital", agreement_word: "Hospital", sort_order: 30, is_active: true },
  { code: "it", name: "IT", agreement_word: "IT", sort_order: 40, is_active: true },
  { code: "qsr", name: "QSR", agreement_word: "QSR", sort_order: 50, is_active: true },
  { code: "builder", name: "Builder", agreement_word: "Builder", sort_order: 60, is_active: true },
  { code: "residential", name: "Residence", agreement_word: "Residence", sort_order: 990, is_active: true },
  { code: "other", name: "Other", agreement_word: "Company", sort_order: 999, is_active: true },
];

// "Residence": a fixed row of the master. On the app's New Lead form it opens the residential
// (home-service) form instead, so it is never a commercial lead's industry. It can be moved and
// switched off, not renamed (migration 20261220_industry_type_residence).
const RESIDENCE_INDUSTRY = "residential";

/** Every industry type (switched-off ones too), in dropdown order: [{ id, code, name, agreement_word, sort_order, is_active }]. */
async function loadIndustryTypes(executor) {
  try {
    const [rows] = await executor.query(
      "SELECT id, code, name, agreement_word, sort_order, is_active FROM crm_industry_types ORDER BY sort_order ASC, name ASC"
    );
    return rows.map((r) => ({ ...r, sort_order: Number(r.sort_order), is_active: Number(r.is_active) === 1 }));
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return BUILT_IN_INDUSTRY_TYPES.map((t) => ({ id: t.code, ...t }));
    throw err;
  }
}

/**
 * Whether a lead may be saved with this industry code: an active type from the master, or the
 * code the lead already has (so a lead whose type was switched off can still be edited).
 */
async function isAllowedIndustryType(executor, code, currentCode = null) {
  if (code === null || code === undefined || code === "") return true;
  if (code === RESIDENCE_INDUSTRY) return false;
  if (currentCode && code === currentCode) return true;
  const types = await loadIndustryTypes(executor);
  return types.some((t) => t.code === code && t.is_active);
}

// ---------------------------------------------------------------------------
// The services a commercial lead asks for are the Quotation Master's services (crm_quote_services):
// crm_leads.services_requested holds their ids, comma-separated, so a quotation can start from them.
// Apps up to v1.20 still send the old fixed codes - each is taken as the master service it became.
// The names are cached for a minute (the master changes rarely) so toLead() can stay synchronous.
// ---------------------------------------------------------------------------
const LEGACY_SERVICE_NAMES = {
  gpc: "GPC",
  rodent_control: "Rat Control",
  cockroach_control: "Cockroach Control",
  ant_treatment: "Ant Treatment",
  honeybee_control: "Honey Bee Removal",
  snake_control: "Snake Control",
  fly_control: "Fly Control",
};
const SERVICE_CACHE_MS = 60 * 1000;
let serviceCache = { at: 0, byId: new Map() };

/** Loads every quote service (on or off) into the cache; reuses it for a minute unless `fresh`. */
async function loadQuoteServices(executor, { fresh = false } = {}) {
  if (!fresh && Date.now() - serviceCache.at < SERVICE_CACHE_MS) return serviceCache.byId;
  const [rows] = await executor.query("SELECT id, name, is_active FROM crm_quote_services");
  serviceCache = { at: Date.now(), byId: new Map(rows.map((r) => [String(r.id), { name: r.name, active: !!r.is_active }])) };
  return serviceCache.byId;
}

/** Drops the cache - the Quotation Master calls this after adding or renaming a service. */
function forgetQuoteServices() {
  serviceCache = { at: 0, byId: new Map() };
}

/** The names of these service ids, from the cache (an unknown id gives no name). */
function quoteServiceNames(ids) {
  return (ids || []).map((id) => serviceCache.byId.get(String(id))?.name).filter(Boolean);
}

/**
 * Checks the services sent for a lead -> { ids } or { error }. Each entry is a quote service id or
 * an old code (older apps). Services switched off in the master are still accepted, so editing an
 * older lead does not fail; the forms only offer the active ones.
 */
async function resolveLeadServices(executor, list) {
  const wanted = [...new Set((Array.isArray(list) ? list : []).map((s) => String(s || "").trim()).filter(Boolean))];
  if (!wanted.length) return { ids: [] };
  let byId = await loadQuoteServices(executor);
  if (wanted.some((s) => !byId.has(s) && !LEGACY_SERVICE_NAMES[s])) byId = await loadQuoteServices(executor, { fresh: true });
  const byName = new Map([...byId].map(([id, s]) => [s.name.toLowerCase(), id]));
  const ids = [];
  for (const s of wanted) {
    const id = byId.has(s) ? s : byName.get(String(LEGACY_SERVICE_NAMES[s] || "").toLowerCase());
    if (!id) return { error: "Invalid service requested" };
    if (!ids.includes(id)) ids.push(id);
  }
  if (ids.join(",").length > 1000) return { error: "Too many services requested" };
  return { ids };
}

// ---- Hot / Warm / Cold (migrations 20261118_lead_temperature.sql, 20261229_crm_lead_closing_date.sql) ----
// Worked out from the expected closing date given on the lead form, with the days kept in Leads >
// Pricing Master > Hot / Warm / Cold (4 and 10 to start with). Every calendar day counts, in IST.
//   closing within hot_days          -> Hot
//   closing within cold_days         -> Warm
//   closing later than cold_days     -> Cold: no quotation until a nearer closing date is given
// Then, not converted, it cools down by itself from the day the date was given (day 0):
//   Hot  -> Warm after hot_days, Cold after cold_days
//   Warm -> Cold after cold_days
// Giving a new closing date starts it again. Closed leads (converted, lost, not genuine) show none.
// Worked out on every read from lead_temperature (what it started as) and temperature_set_at (when).
const LEAD_TEMPERATURES = ["HOT", "WARM", "COLD"];
const TEMPERATURE_LABEL = { HOT: "Hot", WARM: "Warm", COLD: "Cold" };
const TEMPERATURE_CLOSED_STAGES = ["WON", "CONVERTED", "NOT_GENUINE", "LOST", "CANCELLED"];

const IST_PARTS = { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" };
/** Today in India, YYYY-MM-DD. */
const istTodayYmd = () => new Intl.DateTimeFormat("en-CA", IST_PARTS).format(new Date());
/** Now in India, "YYYY-MM-DD HH:MM:SS" - stored as the time it was picked, so the day is the IST day. */
const istNowSql = () => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { ...IST_PARTS, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date())
      .map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
};
/** Days from `from` to `to` (both YYYY-MM-DD). */
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
/** YYYY-MM-DD plus `n` days. */
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** True when YYYY-MM-DD is a Sunday. */
const isSunday = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay() === 0;

/** The days in use when the master is not set up yet. */
const DEFAULT_TEMPERATURE_DAYS = { hot_days: 4, cold_days: 10 };
/** The Hot / Warm / Cold master: { hot_days, cold_days }. */
async function loadTemperatureDays(executor) {
  try {
    const [[row]] = await executor.query("SELECT hot_days, cold_days FROM crm_temperature_settings WHERE id = 1");
    if (row) return { hot_days: Number(row.hot_days), cold_days: Number(row.cold_days) };
  } catch (err) {
    if (err?.code !== "ER_NO_SUCH_TABLE") throw err;
  }
  return DEFAULT_TEMPERATURE_DAYS;
}

/** What a lead starts as when its closing date (YYYY-MM-DD) is given today. */
function temperatureForClosing(closingDate, days, today = istTodayYmd()) {
  const left = daysBetween(today, closingDate);
  if (left <= days.hot_days) return "HOT";
  return left <= days.cold_days ? "WARM" : "COLD";
}

/**
 * What a lead has become today: { temperature, changesOn, warmOn, coldOn } - `changesOn` is the day
 * it cools to the next one (null once Cold). Without a start date it stays as it was.
 */
function temperatureToday(picked, pickedOn, days, today = istTodayYmd()) {
  if (!LEAD_TEMPERATURES.includes(picked)) return { temperature: null, changesOn: null, warmOn: null, coldOn: null };
  if (!pickedOn || picked === "COLD") return { temperature: picked, changesOn: null, warmOn: null, coldOn: null };
  const warmOn = picked === "HOT" ? addDays(pickedOn, days.hot_days) : null;
  const coldOn = addDays(pickedOn, days.cold_days);
  if (today >= coldOn) return { temperature: "COLD", changesOn: null, warmOn, coldOn };
  if (picked === "HOT" && today < warmOn) return { temperature: "HOT", changesOn: warmOn, warmOn, coldOn };
  return { temperature: "WARM", changesOn: coldOn, warmOn, coldOn };
}

/**
 * SQL for a lead's Hot / Warm / Cold today ('HOT' | 'WARM' | 'COLD' | NULL) - the same rule as
 * temperatureToday - for queries that filter or count by it. Needs the lead as `alias` and the
 * master's days (loadTemperatureDays). Does not look at the stage: the caller limits itself to open leads.
 */
function temperatureSql(alias, days) {
  const gone = `DATEDIFF('${istTodayYmd()}', DATE(${alias}.temperature_set_at))`; // the date is from Intl, safe in SQL
  const hot = Number(days.hot_days);
  const cold = Number(days.cold_days);
  return `(CASE ${alias}.lead_temperature
      WHEN 'HOT' THEN (CASE WHEN ${alias}.temperature_set_at IS NULL THEN 'HOT' WHEN ${gone} >= ${cold} THEN 'COLD'
                            WHEN ${gone} >= ${hot} THEN 'WARM' ELSE 'HOT' END)
      WHEN 'WARM' THEN (CASE WHEN ${alias}.temperature_set_at IS NOT NULL AND ${gone} >= ${cold} THEN 'COLD' ELSE 'WARM' END)
      WHEN 'COLD' THEN 'COLD'
      ELSE NULL END)`;
}

/** A closing date from a request: undefined when not sent, false when not a date from today to 5 years on. */
function readClosingDate(value) {
  if (value === undefined || value === null || value === "") return undefined;
  const v = String(value).slice(0, 10);
  const today = istTodayYmd();
  return isValidDate(v) && v >= today && daysBetween(today, v) <= 1830 ? v : false;
}

// ---- Hot / Warm / Cold audit (migration 20261229b_crm_lead_temperature_audit.sql) ----
// One row per change. The changes a lead makes by itself are worked out, not stored on the lead, so
// they are written here by the nightly job (jobs/leadTemperature.cron.js), or just before the next
// change by hand if that comes first.

/** Adds one audit row. Nothing before the migration is run; an automatic change already there is kept. */
async function addTemperatureAudit(conn, leadId, row) {
  try {
    await conn.query(
      `INSERT INTO crm_lead_temperature_audit
         (lead_id, previous_temperature, new_temperature, previous_closing_date, new_closing_date,
          change_type, change_reason, changed_by, changed_on, cycle_start)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE id = id`,
      [leadId, row.from || null, row.to || null, row.closingFrom || null, row.closingTo || null,
        row.type, row.reason || null, row.by ?? null, row.on, row.cycleStart || null]
    );
  } catch (err) {
    if (err?.code !== "ER_NO_SUCH_TABLE") throw err;
  }
}

/** The automatic changes a lead has made up to today, oldest first: [{ from, to, type, reason, on }]. */
function dueTemperatureChanges(picked, pickedOn, days, today = istTodayYmd()) {
  if (!pickedOn) return [];
  const { warmOn, coldOn } = temperatureToday(picked, pickedOn, days, today);
  const out = [];
  if (warmOn && today >= warmOn) {
    out.push({ from: "HOT", to: "WARM", type: "AUTO_HOT_TO_WARM", reason: `Not converted in ${days.hot_days} days`, on: `${warmOn} 00:00:00` });
  }
  if (coldOn && today >= coldOn) {
    out.push({ from: "WARM", to: "COLD", type: "AUTO_WARM_TO_COLD", reason: `Not converted in ${days.cold_days} days`, on: `${coldOn} 00:00:00` });
  }
  return out;
}

/**
 * Locks an open lead and writes the automatic changes it has made so far (each only once). Returns
 * what it shows now: { temperature, closingDate }. Call it inside a transaction, before changing the lead.
 */
async function syncTemperatureAudit(conn, leadId) {
  const [[lead]] = await conn.query(
    `SELECT pipeline_stage, lead_status, lead_temperature, DATE_FORMAT(temperature_set_at, '%Y-%m-%d %H:%i:%s') AS set_at
       FROM crm_leads WHERE id = ? FOR UPDATE`,
    [leadId]
  );
  if (!lead || TEMPERATURE_CLOSED_STAGES.includes(lead.pipeline_stage) || lead.lead_status === "converted") {
    return { temperature: null, closingDate: null };
  }
  const days = await loadTemperatureDays(conn);
  const closingDate = (await leadClosingDates(conn, [leadId])).get(leadId) || null;
  const pickedOn = lead.set_at ? lead.set_at.slice(0, 10) : null;
  const today = istTodayYmd();
  for (const change of dueTemperatureChanges(lead.lead_temperature, pickedOn, days, today)) {
    await addTemperatureAudit(conn, leadId, { ...change, closingFrom: closingDate, closingTo: closingDate, cycleStart: lead.set_at });
  }
  return { temperature: temperatureToday(lead.lead_temperature, pickedOn, days, today).temperature, closingDate };
}

/**
 * Saves a lead's expected closing date, starts its Hot / Warm / Cold again from today and notes both
 * in the lead's history and the temperature audit. `before` = what it showed until now (HOT / WARM /
 * COLD / null). Returns the new one. Call it inside the caller's transaction.
 */
async function saveLeadClosingDate(conn, leadId, closingDate, { userId, before = null } = {}) {
  const next = temperatureForClosing(closingDate, await loadTemperatureDays(conn));
  const was = await syncTemperatureAudit(conn, leadId);
  const now = istNowSql();
  await conn.query(
    "UPDATE crm_leads SET expected_closing_date = ?, lead_temperature = ?, temperature_set_by = ?, temperature_set_at = ? WHERE id = ?",
    [closingDate, next, userId, now, leadId]
  );
  const reopened = was.temperature === "COLD" && next !== "COLD";
  await addTemperatureAudit(conn, leadId, {
    from: was.temperature, to: next, closingFrom: was.closingDate, closingTo: closingDate,
    type: reopened ? "MANUAL_REACTIVATION" : "CLOSING_DATE_SET",
    reason: reopened ? "Opened again with a new closing date" : was.closingDate ? "Closing date changed" : "Closing date given",
    by: userId, on: now,
  });
  const pretty = new Date(`${closingDate}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
  await logLeadHistory(conn, leadId, "CLOSING_DATE_SET", { note: `Expected closing date ${pretty}`, changedBy: userId });
  await logLeadHistory(conn, leadId, "TEMPERATURE_SET", {
    note: `${TEMPERATURE_LABEL[next]}${before && before !== next ? ` (was ${TEMPERATURE_LABEL[before]})` : ""}`,
    changedBy: userId,
  });
  return next;
}

/** lead id -> its expected closing date, "YYYY-MM-DD" (empty before migration 20261229). */
async function leadClosingDates(executor, leadIds) {
  try {
    const [rows] = await executor.query(
      "SELECT id, DATE_FORMAT(expected_closing_date, '%Y-%m-%d') AS d FROM crm_leads WHERE id IN (?) AND expected_closing_date IS NOT NULL",
      [leadIds]
    );
    return new Map(rows.map((r) => [r.id, r.d]));
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") return new Map();
    throw err;
  }
}

/**
 * lead id -> { lead_temperature (today's, after cooling), temperature_picked, temperature_changes_on,
 * temperature_warm_on, temperature_cold_on, temperature_set_by, temperature_set_by_name,
 * temperature_set_at, expected_closing_date } for the open leads that have one.
 * Empty when migration 20261118 has not been run.
 */
async function leadTemperatures(executor, leadIds) {
  if (!leadIds.length) return new Map();
  const [days, closing] = await Promise.all([loadTemperatureDays(executor), leadClosingDates(executor, leadIds)]);
  let rows;
  try {
    [rows] = await executor.query(
      `SELECT l.id, l.pipeline_stage, l.lead_temperature, l.temperature_set_by, u.name AS temperature_set_by_name,
              DATE_FORMAT(l.temperature_set_at, '%Y-%m-%d %H:%i:%s') AS temperature_set_at
         FROM crm_leads l LEFT JOIN users u ON u.id = l.temperature_set_by
        WHERE l.id IN (?) AND l.lead_temperature IS NOT NULL`,
      [leadIds]
    );
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") return new Map();
    throw err;
  }
  const today = istTodayYmd();
  const out = new Map();
  for (const r of rows) {
    if (TEMPERATURE_CLOSED_STAGES.includes(r.pipeline_stage)) continue;
    const now = temperatureToday(r.lead_temperature, r.temperature_set_at ? r.temperature_set_at.slice(0, 10) : null, days, today);
    if (!now.temperature) continue;
    out.set(r.id, {
      lead_temperature: now.temperature,
      temperature_picked: r.lead_temperature,
      temperature_changes_on: now.changesOn,
      temperature_warm_on: now.warmOn,
      temperature_cold_on: now.coldOn,
      expected_closing_date: closing.get(r.id) || null,
      temperature_set_by: r.temperature_set_by === null ? null : String(r.temperature_set_by),
      temperature_set_by_name: r.temperature_set_by_name || "",
      temperature_set_at: r.temperature_set_at || null,
    });
  }
  return out;
}
/** The fields a lead row carries for its temperature (all null when not set). */
const temperatureFields = (map, leadId) =>
  map.get(leadId) || {
    lead_temperature: null, temperature_picked: null, temperature_changes_on: null,
    temperature_warm_on: null, temperature_cold_on: null, expected_closing_date: null,
    temperature_set_by: null, temperature_set_by_name: "", temperature_set_at: null,
  };

// ---- Quotation settings (migration 20261203_quote_settings.sql) -----------------------------

/**
 * { max_discount: number | null } - the most a Sales Executive may give as a special discount, in
 * rupees (null = no limit). No limit before the migration has been run.
 */
async function loadQuoteSettings(executor) {
  try {
    const [rows] = await executor.query("SELECT setting_key, setting_value FROM crm_quote_settings");
    const raw = rows.find((r) => r.setting_key === "max_discount")?.setting_value;
    const n = raw === null || raw === undefined || raw === "" ? NaN : Number(raw);
    return { max_discount: Number.isFinite(n) && n >= 0 ? n : null };
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return { max_discount: null };
    throw err;
  }
}

/** The error for a discount above the Sales Executive's limit, or null when it is allowed. */
async function discountLimitProblem(executor, req, discount) {
  if (!SALES_EXECUTIVE_ROLES.includes(req.user?.role) || !(Number(discount) > 0)) return null;
  const { max_discount: max } = await loadQuoteSettings(executor);
  if (max === null || Number(discount) <= max) return null;
  return `The most you can give as a discount is Rs. ${max.toLocaleString("en-IN")} (set by the sales manager).`;
}

// ---- Pincode (migration 20261202_lead_pincode_and_source_team.sql) ---------------------------

/** A pincode from a request: null when not given, false when not 6 digits, else the 6 digits. */
function readPincode(value) {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const v = String(value).trim();
  return /^[1-9]\d{5}$/.test(v) ? v : false;
}
/**
 * Saves a lead's pincode (null clears it). Before the migration there is no column: the pincode
 * is then not kept, and the lead itself still saves.
 */
async function saveLeadPincode(executor, leadId, pincode) {
  try {
    await executor.query("UPDATE crm_leads SET pincode = ? WHERE id = ?", [pincode || null, leadId]);
  } catch (err) {
    if (err?.code !== "ER_BAD_FIELD_ERROR") throw err;
    console.warn("crm_leads.pincode is missing - run migration 20261202_lead_pincode_and_source_team.sql");
  }
}
/** lead id -> pincode, for the leads that have one (empty before the migration). */
/**
 * Leads whose customer has accepted a quotation (one that still stands) and that have no
 * agreement yet - the lead list's blinking "Send agreement" tag. A Set of lead ids. Read-only;
 * before the acceptance / agreement tables exist it is simply empty.
 */
async function leadsAwaitingAgreement(executor, leadIds) {
  if (!leadIds.length) return new Set();
  try {
    const [rows] = await executor.query(
      `SELECT DISTINCT q.lead_id FROM crm_lead_quotations q
        WHERE q.lead_id IN (?) AND q.status <> 'CANCELLED' AND q.accepted_at IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM crm_lead_agreements a WHERE a.lead_id = q.lead_id AND a.status <> 'CANCELLED')`,
      [leadIds]
    );
    return new Set(rows.map((r) => r.lead_id));
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR" || err?.code === "ER_NO_SUCH_TABLE") return new Set();
    throw err;
  }
}
/**
 * The leads whose customer accepted a quotation online (one still standing): a Set of lead ids.
 * Shown as "Quotation accepted" until the agreement is emailed. Read-only.
 */
async function leadsWithAcceptedQuotation(executor, leadIds) {
  if (!leadIds.length) return new Set();
  try {
    const [rows] = await executor.query(
      "SELECT DISTINCT lead_id FROM crm_lead_quotations WHERE lead_id IN (?) AND status <> 'CANCELLED' AND accepted_at IS NOT NULL",
      [leadIds]
    );
    return new Set(rows.map((r) => r.lead_id));
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR" || err?.code === "ER_NO_SUCH_TABLE") return new Set();
    throw err;
  }
}
/**
 * Where each lead's online service agreement stands - its newest agreement that still stands:
 * "ACCEPTED" (the customer accepted it online), "INFO" (they asked for more information) or "SENT"
 * (emailed for online acceptance, no answer yet). A Map of lead id -> status; leads with none are
 * left out. Read-only; before the online-acceptance columns exist it is simply empty.
 */
async function leadAgreementStatuses(executor, leadIds) {
  if (!leadIds.length) return new Map();
  try {
    const [rows] = await executor.query(
      `SELECT a.lead_id, a.accepted_at, a.info_requested_at, a.sent_to
         FROM crm_lead_agreements a
        WHERE a.lead_id IN (?) AND a.status <> 'CANCELLED'
        ORDER BY a.created_at DESC`,
      [leadIds]
    );
    const out = new Map();
    for (const r of rows) {
      if (out.has(r.lead_id)) continue; // the newest one only
      const status = r.accepted_at ? "ACCEPTED" : r.info_requested_at ? "INFO" : r.sent_to ? "SENT" : null;
      if (status) out.set(r.lead_id, status);
    }
    return out;
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR" || err?.code === "ER_NO_SUCH_TABLE") return new Map();
    throw err;
  }
}
async function leadPincodes(executor, leadIds) {
  if (!leadIds.length) return new Map();
  try {
    const [rows] = await executor.query("SELECT id, pincode FROM crm_leads WHERE id IN (?) AND pincode IS NOT NULL", [leadIds]);
    return new Map(rows.map((r) => [r.id, r.pincode]));
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") return new Map();
    throw err;
  }
}
/**
 * Saves where the sales executive was when they added the lead (their fetched address; null
 * clears it). Before migration 20261222 there is no column: it is then not kept, and the lead
 * itself still saves.
 */
async function saveLeadExecLocation(executor, leadId, execLocation) {
  try {
    await executor.query("UPDATE crm_leads SET exec_location = ? WHERE id = ?", [execLocation || null, leadId]);
  } catch (err) {
    if (err?.code !== "ER_BAD_FIELD_ERROR") throw err;
    console.warn("crm_leads.exec_location is missing - run migration 20261222_crm_lead_exec_location.sql");
  }
}

// ---- GST number (migration 20261228_crm_gst_number.sql) --------------------------------------

const GST_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** True for a correct GST number: 15 characters in the GST layout, with the right check character at the end. */
function isGstNumber(v) {
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][0-9A-Z][0-9A-Z]$/.test(v)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const n = GST_CHARS.indexOf(v[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(n / 36) + (n % 36);
  }
  return GST_CHARS[(36 - (sum % 36)) % 36] === v[14];
}
/** A GST number from a request: null when not given, false when not a correct one, else in capitals without spaces. */
function readGstNumber(value) {
  const v = String(value ?? "").replace(/\s+/g, "").toUpperCase();
  if (!v) return null;
  return isGstNumber(v) ? v : false;
}
/** Saves a lead's GST number (null clears it); not kept before the migration, the lead itself still saves. */
async function saveLeadGstNumber(executor, leadId, gstNumber) {
  try {
    await executor.query("UPDATE crm_leads SET gst_number = ? WHERE id = ?", [gstNumber || null, leadId]);
  } catch (err) {
    if (err?.code !== "ER_BAD_FIELD_ERROR") throw err;
    console.warn("crm_leads.gst_number is missing - run migration 20261228_crm_gst_number.sql");
  }
}
/** lead id -> its GST number, for the leads that have one (empty before the migration). */
async function leadGstNumbers(executor, leadIds) {
  if (!leadIds.length) return new Map();
  try {
    const [rows] = await executor.query("SELECT id, gst_number FROM crm_leads WHERE id IN (?) AND gst_number IS NOT NULL", [leadIds]);
    return new Map(rows.map((r) => [r.id, r.gst_number]));
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") return new Map();
    throw err;
  }
}

// ---- a lead for a customer we already have ("Existing? > Customer" on the new-lead form)
// Only the heads of sales (sales manager / MD / PA / MANAGE_LEADS) and admin pick a customer.
const canPickCustomer = (req) => req.user.role === "admin" || isLeadHead(req);

/** The id of an active company in `companies`, or null when there is none with that id. */
async function activeCompanyId(executor, companyId) {
  const id = typeof companyId === "string" || typeof companyId === "number" ? String(companyId).trim() : "";
  if (!id || id.length > 20) return null;
  const [[row]] = await executor.query("SELECT id FROM companies WHERE id = ? AND is_active = 1", [id]);
  return row ? row.id : null;
}

/** Links a lead to an existing customer (migration 20261223b; a no-op before it is run). */
async function saveLeadCustomerCompany(executor, leadId, companyId) {
  try {
    await executor.query("UPDATE crm_leads SET customer_company_id = ? WHERE id = ?", [companyId || null, leadId]);
  } catch (err) {
    if (err?.code !== "ER_BAD_FIELD_ERROR") throw err;
    console.warn("crm_leads.customer_company_id is missing - run migration 20261223b_crm_lead_customer_company.sql");
  }
}

/** The existing customer a lead is linked to, or null (none, or before migration 20261223b). */
async function leadCustomerCompanyId(executor, leadId) {
  try {
    const [[row]] = await executor.query("SELECT customer_company_id FROM crm_leads WHERE id = ?", [leadId]);
    return row?.customer_company_id || null;
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") return null;
    throw err;
  }
}

/** lead id -> the executive's location, for the leads that have one (empty before migration 20261222). */
async function leadExecLocations(executor, leadIds) {
  if (!leadIds.length) return new Map();
  try {
    const [rows] = await executor.query(
      "SELECT id, exec_location FROM crm_leads WHERE id IN (?) AND exec_location IS NOT NULL AND exec_location <> ''",
      [leadIds]
    );
    return new Map(rows.map((r) => [r.id, r.exec_location]));
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") return new Map();
    throw err;
  }
}

/**
 * SQL: the lead (alias `alias`) is NOT one added as an existing customer ("Existing > Customer" for a
 * customer we had before the Lead app - saved already converted, see crm.routes.js). Those are not
 * new sales: every report and dashboard leaves them out of leads added, conversions and targets.
 * Needs migration 20261224_crm_conversion_existing_customer.sql.
 */
const notExistingCustomerSql = (alias = "l") =>
  `NOT EXISTS (SELECT 1 FROM crm_lead_conversions xc WHERE xc.lead_id = ${alias}.id AND xc.is_existing_customer = 1)`;

module.exports = {
  notExistingCustomerSql,
  readPincode, saveLeadPincode, leadPincodes, leadsAwaitingAgreement, leadAgreementStatuses, leadsWithAcceptedQuotation, saveLeadExecLocation, leadExecLocations, readGstNumber, saveLeadGstNumber, leadGstNumbers, loadQuoteSettings, discountLimitProblem,
  canPickCustomer, activeCompanyId, saveLeadCustomerCompany, leadCustomerCompanyId,
  LEAD_TEMPERATURES, TEMPERATURE_LABEL, leadTemperatures, temperatureFields, temperatureSql, istNowSql,
  loadTemperatureDays, temperatureForClosing, temperatureToday, readClosingDate, saveLeadClosingDate,
  TEMPERATURE_CLOSED_STAGES, istTodayYmd, daysBetween, addDays,
  addTemperatureAudit, dueTemperatureChanges, syncTemperatureAudit,
  loadIndustryTypes, isAllowedIndustryType, RESIDENCE_INDUSTRY, loadQuoteServices, forgetQuoteServices, quoteServiceNames, resolveLeadServices,
  uuid, isValidDate, logLeadHistory, nextLeadNumber, nextQuotationNumber, hasPerm, isLeadHead, isConvertedLead, resolveVisibleUserIds, isOwnLead,
  SALES_EXECUTIVE_ROLES, salesOwnLeadFilter, isHiddenSalesOwnLead, PIPELINE_STAGES,
  findLeadAssignee, assignmentFor, LEAD_ASSIGNEE_ROLES, LEAD_OWNER_ROLES, readCompetitor, COMPETITOR_SET_SQL,
};
