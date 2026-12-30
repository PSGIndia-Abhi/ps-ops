const crypto = require("crypto");
const { pool } = require("../../db");
const { HttpError, inTransaction, addHistory, optionalDate, callList, openCall } = require("./feedback.service");

// ---------------------------------------------------------------------------
// Customer Feedback - call schedules (Feedback Desk > Masters > Call schedule).
//
// A site gets feedback calls only when a schedule covers it: its own rule, else its customer's
// rule (all the customer's sites). Sites without one get no calls.
//   EVERY_N_DAYS        a call every N days from the start date (with or without a service since
//                       the last call; the call page then shows the last earlier service).
//   AFTER_EACH_SERVICE  a call the day after each service; first_services = only the customer's /
//                       site's first N services from the start date (e.g. a new customer's first 3),
//                       then a call every then_every_days days (or none when it is empty).
// service_types limits the services that count (empty = all).
//
// Calls are made by generateDueCalls (the feedback cron, saving a schedule, opening the call
// list): on its due date a call is added as TO_CALL. A site with a call not done yet gets no new
// one (they don't pile up); a call not done on its day stays on the list as overdue.
// Each call asks about the services from period_start (where the last call stopped) to its due date.
// ---------------------------------------------------------------------------

//   MONTH_DAYS          a call on given days of every month (month_days: [1] = the 1st, [1, 15]...; a
//                       day past the month's end = its last day) - with or without a service since
//                       the last call.
const MODES = ["EVERY_N_DAYS", "MONTH_DAYS", "AFTER_EACH_SERVICE"];
const DAY = 86400000;
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const maxDate = (...dates) => dates.filter(Boolean).sort().at(-1);
// SQL: where a call's services stop (the next call asks about the services after it).
//  - not done: its period end;
//  - done early (before its period ended): the day after it was done - services after that
//    weren't asked about (e.g. an old monthly call done on the 3rd);
//  - done late (after its period ended): the day it was done - the schedule dates that passed
//    while it waited are skipped, so the customer isn't called again the next day for a missed
//    date (already overdue); the next call is the next schedule date after it.
const coveredSql = (a) => `DATE_FORMAT(IF(${a}.done_at IS NULL, ${a}.period_end,
    IF(DATE(${a}.done_at) > ${a}.period_end, DATE(${a}.done_at), LEAST(${a}.period_end, DATE(${a}.done_at) + INTERVAL 1 DAY))), '%Y-%m-%d')`;
// No calls on Sundays: a call that falls on a Sunday is made on the Monday. Its period still ends
// on the Sunday, so the dates after it keep counting from the schedule (they don't move a day).
const isSunday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;
const workDay = (d) => (isSunday(d) ? addDays(d, 1) : d);
const sundayNote = (d) => (isSunday(d) ? ` (${dayText(d)} is a Sunday - the call is made on Monday ${dayText(addDays(d, 1))})` : "");
// The day a call is made for a schedule date: never before today, so a call that is new or moved by
// a schedule change (a start date in the past) is due today, not already overdue - "Overdue" means a
// collector had the call and did not make it. Its period (what it asks about) still ends on `due`,
// so the calls after it keep the schedule's own dates. A Sunday becomes the Monday.
const callDayFor = (due, today) => workDay(maxDate(due, today));
// History note for a call made later than its schedule date: why.
const callDayNote = (due, callDay) =>
  workDay(due) === callDay ? sundayNote(due) : ` (its schedule date ${dayText(due)} had passed - the call is made on ${dayText(callDay)})`;

// A call (r) someone has started on: taken by a collector, tried, a form sent, the right number
// asked for, or any other action a person saved on it (a contact added or corrected, a change...) -
// only opening it doesn't count. A schedule whose open call is started can't have its start date
// changed until it is done, and deleting the schedule leaves the call in place.
const CALL_STARTED = `(r.collector_user_id IS NOT NULL OR r.status <> 'TO_CALL'
  OR EXISTS (SELECT 1 FROM feedback_call_attempts a WHERE a.request_id = r.id)
  OR EXISTS (SELECT 1 FROM feedback_form_links l WHERE l.request_id = r.id)
  OR EXISTS (SELECT 1 FROM feedback_number_requests n WHERE n.request_id = r.id)
  OR EXISTS (SELECT 1 FROM feedback_history h WHERE h.request_id = r.id AND h.changed_by IS NOT NULL
             AND h.event NOT IN ('SCHEDULED', 'OPENED')))`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// The schedule's first open call someone has started, as "YYYY-MM-DD|collector name" (or null).
const startedCallSql = (scheduleId) => `(SELECT CONCAT(DATE_FORMAT(r.due_date, '%Y-%m-%d'), '|', COALESCE(cu.name, ''))
     FROM feedback_requests r LEFT JOIN users cu ON cu.id = r.collector_user_id
     WHERE r.schedule_id = ${scheduleId} AND r.status <> 'DONE' AND ${CALL_STARTED}
     ORDER BY r.due_date LIMIT 1)`;
// The schedule's first call someone has acted on (taken, tried, form sent, number asked for, or done),
// as "YYYY-MM-DD|STATUS|collector name" (or null). Once its first call is acted on, a schedule's start
// date is locked for good.
const lockedCallSql = (scheduleId) => `(SELECT CONCAT(DATE_FORMAT(r.due_date, '%Y-%m-%d'), '|', r.status, '|', COALESCE(cu.name, ''))
     FROM feedback_requests r LEFT JOIN users cu ON cu.id = r.collector_user_id
     WHERE r.schedule_id = ${scheduleId} AND ${CALL_STARTED}
     ORDER BY r.due_date LIMIT 1)`;
function lockedCall(value) {
  if (!value) return null;
  const [due, status, ...by] = value.split("|");
  return { due_date: due, done: status === "DONE", by: by.join("|") || null };
}
const lockedText = (c) =>
  `The first call (due ${dayText(c.due_date)}) is already ${c.done ? "done" : c.by ? `taken by ${c.by}` : "started"} - the start date can't be changed now`;
const dayText = (d) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

const VISIT_DATE = "COALESCE(v.completed_at, v.scheduled_date)";
const SERVICE_NAME = "COALESCE(NULLIF(j.sub_service, ''), j.service_type)";

function jsonList(value) {
  let v = value;
  if (typeof v === "string") {
    try { v = JSON.parse(v); } catch { v = null; }
  }
  return Array.isArray(v) ? v.map(String).filter(Boolean) : [];
}

// The days of the month of a MONTH_DAYS rule, as numbers.
const monthDaysOf = (value) => [...new Set(jsonList(value).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 31))].sort((a, b) => a - b);
const ordinal = (n) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const listText = (items) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0] || "");

/** "Every 7 days", "On the 1st and 15th of every month", "After each service (first 3), then every 15 days" ... */
function ruleText(r) {
  const services = jsonList(r.service_types);
  const only = services.length ? ` · only ${services.join(", ")}` : "";
  if (r.mode === "EVERY_N_DAYS") return `Every ${r.every_days} day${r.every_days === 1 ? "" : "s"}${only}`;
  if (r.mode === "MONTH_DAYS") return `On the ${listText(monthDaysOf(r.month_days).map(ordinal))} of every month${only}`;
  const first = r.first_services ? ` (first ${r.first_services})` : "";
  const then = r.first_services ? (r.then_every_days ? `, then every ${r.then_every_days} days` : ", then no more calls") : "";
  return `After each service${first}${then}${only}`;
}

function scheduleRow(r) {
  return {
    id: r.id,
    // A group head schedule (group set) has no customer: customer carries the group's name so lists
    // that show customer.name show the group.
    group: r.group_id ? { id: r.group_id, name: (r.group_name || "").trim() } : null,
    customer: r.group_id ? { id: null, name: (r.group_name || "").trim() } : { id: r.company_id, name: r.company_name },
    site: r.site_id ? { id: r.site_id, name: r.site_name, city: r.site_city } : null,
    mode: r.mode,
    every_days: r.every_days,
    first_services: r.first_services,
    then_every_days: r.then_every_days,
    month_days: monthDaysOf(r.month_days),
    service_types: jsonList(r.service_types),
    start_date: r.start_date,
    end_date: r.end_date,
    note: r.note,
    is_active: Boolean(r.is_active),
    // Its end date has passed while it is still on: someone should schedule it again or close it.
    ended: Boolean(r.is_active) && Boolean(r.end_date) && Boolean(r.ended),
    text: ruleText(r),
    calls_made: Number(r.calls_made || 0),
    last_due_date: r.last_due_date,
    // Its calls on the Home list now (not done): the ones nobody has started (they move with a new
    // start date) and the first one someone has started (the start date is locked until it is done).
    waiting_calls: Number(r.waiting_calls || 0),
    waiting_due_date: r.waiting_due_date || null,
    started_call: r.started_call ? { due_date: r.started_call.slice(0, 10), by: r.started_call.slice(11) || null } : null,
    // The sites whose open call someone has acted on: the schedule can't be deleted for them.
    started_sites: r.started_sites ? String(r.started_sites).split(",") : [],
    // The start date can be changed only until the first call is acted on (then this is set).
    locked_call: lockedCall(r.locked_call),
    updated_at: r.updated_at,
    updated_by: r.updated_by_name || null,
  };
}

// GET /schedules - every schedule, customer rules first, then their sites' own rules.
async function listSchedules() {
  const [rows] = await pool.query(
    `SELECT fs.*, DATE_FORMAT(fs.start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(fs.end_date, '%Y-%m-%d') AS end_date,
            co.name AS company_name, g.name AS group_name, s.name AS site_name, s.city AS site_city, u.name AS updated_by_name,
            (fs.end_date IS NOT NULL AND fs.end_date < CURDATE()) AS ended,
            (SELECT COUNT(*) FROM feedback_requests r WHERE r.schedule_id = fs.id) AS calls_made,
            (SELECT DATE_FORMAT(MAX(r.due_date), '%Y-%m-%d') FROM feedback_requests r WHERE r.schedule_id = fs.id) AS last_due_date,
            (SELECT COUNT(*) FROM feedback_requests r WHERE r.schedule_id = fs.id AND r.status <> 'DONE' AND NOT ${CALL_STARTED}) AS waiting_calls,
            (SELECT DATE_FORMAT(MIN(r.due_date), '%Y-%m-%d') FROM feedback_requests r WHERE r.schedule_id = fs.id AND r.status <> 'DONE' AND NOT ${CALL_STARTED}) AS waiting_due_date,
            ${startedCallSql("fs.id")} AS started_call,
            (SELECT GROUP_CONCAT(DISTINCT r.site_id) FROM feedback_requests r WHERE r.schedule_id = fs.id AND r.status <> 'DONE' AND ${CALL_STARTED}) AS started_sites,
            ${lockedCallSql("fs.id")} AS locked_call
     FROM feedback_schedules fs
     LEFT JOIN companies co ON co.id = fs.company_id
     LEFT JOIN group_name g ON g.id = fs.group_id
     LEFT JOIN sites s ON s.id = fs.site_id
     LEFT JOIN users u ON u.id = COALESCE(fs.updated_by, fs.created_by)
     WHERE (fs.group_id IS NOT NULL AND g.id IS NOT NULL) OR (fs.group_id IS NULL AND co.is_active = 1)
     ORDER BY fs.is_active DESC, COALESCE(co.name, g.name), fs.site_id IS NOT NULL, s.name`
  );
  return rows.map(scheduleRow);
}

// GET /schedules/options - customers with their sites, and the service names, for the form.
async function scheduleOptions() {
  const [rows] = await pool.query(
    `SELECT co.id AS company_id, co.name AS company_name, g.id AS group_id, g.name AS group_name,
            s.id AS site_id, s.name AS site_name, s.city AS site_city
     FROM companies co JOIN sites s ON s.is_active = 1 AND s.company_id = co.id
     LEFT JOIN group_name g ON g.id = co.group_id
     ORDER BY co.name, s.name`
  );
  const customers = new Map();
  for (const r of rows) {
    // group: the customer's group (Admin > Groups), shown as the heading over its customers when scheduling
    if (!customers.has(r.company_id)) {
      customers.set(r.company_id, { id: r.company_id, name: r.company_name, group: r.group_name ? r.group_name.trim() : null, group_id: r.group_id || null, sites: [] });
    }
    customers.get(r.company_id).sites.push({ id: r.site_id, name: r.site_name, city: r.site_city });
  }
  const [services] = await pool.query(
    `SELECT DISTINCT ${SERVICE_NAME} AS name FROM jobs j WHERE ${SERVICE_NAME} IS NOT NULL AND ${SERVICE_NAME} <> '' ORDER BY name`
  );
  // The customer groups, for group head schedules (one call for the group).
  const [groups] = await pool.query("SELECT id, TRIM(name) AS name FROM group_name WHERE is_active = 1 ORDER BY name");
  return { customers: [...customers.values()], groups, services: services.map((s) => s.name) };
}

function wholeNumber(value, label, { min = 1, max = 365, required = false } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) throw new HttpError(400, `Enter ${label}`);
    return null;
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${label[0].toUpperCase()}${label.slice(1)} must be a whole number from ${min} to ${max}`);
  return n;
}

// Who a schedule is for: a customer (all its sites, site_id null), one of its sites, or a customer
// group's head (group_id; no customer or site - one call for the group).
async function cleanTarget(conn, t) {
  const groupId = typeof t?.group_id === "string" ? t.group_id.trim() : "";
  if (groupId) {
    const [[group]] = await conn.query("SELECT id FROM group_name WHERE id = ?", [groupId]);
    if (!group) throw new HttpError(400, "Group not found");
    return { company_id: null, site_id: null, group_id: groupId };
  }
  const companyId = typeof t?.company_id === "string" ? t.company_id.trim() : "";
  if (!companyId) throw new HttpError(400, "Choose the customer");
  const [[company]] = await conn.query("SELECT id, name FROM companies WHERE id = ?", [companyId]);
  if (!company) throw new HttpError(400, "Customer not found");
  const siteId = typeof t?.site_id === "string" && t.site_id.trim() ? t.site_id.trim() : null;
  if (siteId) {
    const [[site]] = await conn.query("SELECT id FROM sites WHERE id = ? AND company_id = ?", [siteId, companyId]);
    if (!site) throw new HttpError(400, `That site is not one of ${company.name}'s sites`);
  }
  return { company_id: companyId, site_id: siteId, group_id: null };
}

// The rule fields from a request body, checked.
function cleanRule(body) {
  const mode = String(body?.mode || "").toUpperCase();
  if (!MODES.includes(mode)) throw new HttpError(400, "Choose when to call: every few days, on dates of the month, or after each service");
  const everyDays = mode === "EVERY_N_DAYS" ? wholeNumber(body.every_days, "the number of days", { required: true }) : null;
  let monthDays = null;
  if (mode === "MONTH_DAYS") {
    const raw = Array.isArray(body?.month_days) ? body.month_days : [];
    if (raw.some((n) => !Number.isInteger(Number(n)) || Number(n) < 1 || Number(n) > 31)) throw new HttpError(400, "A day of the month must be from 1 to 31");
    const days = monthDaysOf(raw);
    if (!days.length) throw new HttpError(400, "Pick at least one date of the month");
    monthDays = JSON.stringify(days);
  }
  const firstServices = mode === "AFTER_EACH_SERVICE" ? wholeNumber(body.first_services, "the number of services", { max: 100 }) : null;
  const thenEvery = mode === "AFTER_EACH_SERVICE" && firstServices ? wholeNumber(body.then_every_days, "the number of days after that") : null;
  const services = Array.isArray(body?.service_types) ? [...new Set(body.service_types.map((x) => String(x || "").trim()).filter(Boolean))] : [];
  if (services.length > 50) throw new HttpError(400, "Pick at most 50 services");
  if (services.some((x) => x.length > 150)) throw new HttpError(400, "A service name is too long");
  const startDate = optionalDate(body?.start_date, "Start date");
  if (!startDate) throw new HttpError(400, "Choose the start date");
  const endDate = optionalDate(body?.end_date, "End date");
  if (endDate && endDate < startDate) throw new HttpError(400, "The end date must be on or after the start date");
  const note = typeof body?.note === "string" ? body.note.trim().slice(0, 300) || null : null;
  const isActive = body?.is_active === undefined ? true : Boolean(body.is_active);
  return {
    mode, every_days: everyDays, first_services: firstServices, then_every_days: thenEvery, month_days: monthDays,
    service_types: services.length ? JSON.stringify(services) : null, start_date: startDate, end_date: endDate, note, is_active: isActive ? 1 : 0,
  };
}

// The rules from a request body: body.rules = [{ mode, every_days, month_days, first_services,
// then_every_days }] (several "when to call" options at once), sharing the body's dates, note and
// services. Older form: one rule in the body itself.
function cleanRules(body) {
  const raw = Array.isArray(body?.rules) && body.rules.length ? body.rules : [body];
  if (raw.length > MODES.length) throw new HttpError(400, "Pick each way of calling once");
  const rules = raw.map((r) => cleanRule({ ...body, ...r }));
  if (new Set(rules.map((r) => r.mode)).size !== rules.length) throw new HttpError(400, "Pick each way of calling once");
  return rules;
}

// One switched-on rule per way of calling (mode), per customer (all sites) and per site.
async function checkOneRule(conn, s, exceptId) {
  if (!s.is_active) return;
  if (s.group_id) {
    const [[same]] = await conn.query(
      `SELECT fs.id, g.name FROM feedback_schedules fs JOIN group_name g ON g.id = fs.group_id
       WHERE fs.is_active = 1 AND fs.group_id = ? AND fs.mode = ? ${exceptId ? "AND fs.id <> ?" : ""} LIMIT 1`,
      [s.group_id, s.mode, ...(exceptId ? [exceptId] : [])]
    );
    if (same) throw new HttpError(409, `${String(same.name).trim()} (group head) already has a schedule of this kind (${ruleText(s).toLowerCase()}) - edit that one`);
    return;
  }
  const [[other]] = await conn.query(
    `SELECT id FROM feedback_schedules WHERE is_active = 1 AND company_id = ? AND ${s.site_id ? "site_id = ?" : "site_id IS NULL"} AND mode = ? ${exceptId ? "AND id <> ?" : ""} LIMIT 1`,
    [s.company_id, ...(s.site_id ? [s.site_id] : []), s.mode, ...(exceptId ? [exceptId] : [])]
  );
  if (!other) return;
  const [[n]] = await conn.query("SELECT co.name AS customer, s.name AS site FROM companies co LEFT JOIN sites s ON s.id = ? WHERE co.id = ?", [s.site_id, s.company_id]);
  const how = ruleText(s).toLowerCase();
  throw new HttpError(
    409,
    s.site_id
      ? `${n?.site || "This site"} (${n?.customer || "customer"}) already has a schedule of this kind (${how}) - edit that one`
      : `${n?.customer || "This customer"} already has a schedule of this kind (${how}) for all its sites - edit that one`
  );
}

// A schedule's start date was changed: its call not acted on yet (the first call - the date is locked
// after that) moves to the first day the changed schedule calls on, earlier or later, so the calls
// after it follow the new date (1 Dec -> 5 Dec, every 15 days: the next is 20 Dec). A Sunday becomes
// the Monday. Left alone: calls someone has started (CALL_STARTED: taken, tried, form sent, number
// asked for); "after each service" calls (their day comes from a service); a site that already has a
// call on the new day.
async function moveWaitingCalls(conn, scheduleId, s, userId) {
  if (!s.is_active) return;
  let due = null;
  if (s.mode === "EVERY_N_DAYS") due = s.start_date;
  if (s.mode === "MONTH_DAYS") {
    const days = monthDaysOf(s.month_days);
    for (let d = s.start_date, i = 0; i < 62 && !due; d = addDays(d, 1), i += 1) if (onMonthDay(d, days)) due = d;
  }
  if (!due || (s.end_date && due > s.end_date)) return;
  // Moved to a past start date: the call is due today (see callDayFor), not overdue at once.
  const [[{ today }]] = await conn.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS today");
  const callDay = callDayFor(due, today);
  // The new period: the frequency's days before the new due date (every 1 day, due 30 Dec: 29 Dec).
  const periodFrom = addDays(due, -(s.every_days || 30));
  // A call already on the new call day (e.g. due today, start moved to a past date) keeps its day but
  // takes the new schedule date as its period end, so the calls after it follow the new start date.
  const [calls] = await conn.query(
    `SELECT r.id, DATE_FORMAT(r.due_date, '%Y-%m-%d') AS due_date
     FROM feedback_requests r
     WHERE r.schedule_id = ? AND (r.due_date <> ? OR r.period_end <> ?) AND r.status <> 'DONE' AND NOT ${CALL_STARTED}
       AND NOT EXISTS (SELECT 1 FROM feedback_requests o
                       WHERE o.due_date = ? AND o.id <> r.id AND (o.site_id = r.site_id OR o.group_id = r.group_id))
     ORDER BY r.due_date DESC
     FOR UPDATE`,
    [scheduleId, callDay, due, callDay]
  );
  for (const c of calls) {
    // IGNORE: a site has one call per day, so a second old call of the same site keeps its date
    const [moved] = await conn.query(
      // the period follows the frequency: its days up to the day before the new due date
      `UPDATE IGNORE feedback_requests SET due_date = ?, period_end = ?, period_month = ?,
              period_start = ?, row_version = row_version + 1 WHERE id = ?`,
      [callDay, due, `${callDay.slice(0, 7)}-01`, periodFrom, c.id]
    );
    if (!moved.affectedRows) continue;
    await addHistory(conn, {
      requestId: c.id, event: "SCHEDULED", from: "TO_CALL", to: "TO_CALL",
      note: c.due_date === callDay
        ? `The schedule's start date was changed - the call stays on ${dayText(callDay)}, for the schedule date ${dayText(due)}`
        : `Due date moved from ${dayText(c.due_date)} to ${dayText(callDay)} - the schedule's start date was changed${callDayNote(due, callDay)}`,
      userId,
    });
  }
}

// POST /schedules (new) and PUT /schedules/:id (change). Then the calls due today are added.
// The rule goes to each of body.targets: [{ company_id, site_id? }] - one schedule each (customers
// with all their sites, and single sites, picked together). Older form: body.company_id / site_id.
// A change (PUT) has one target.
async function saveSchedule(req, id, body) {
  const raw = Array.isArray(body?.targets) && body.targets.length ? body.targets : [{ company_id: body?.company_id, site_id: body?.site_id, group_id: body?.group_id }];
  if (raw.length > 200) throw new HttpError(400, "Pick at most 200 customers and sites at once");
  // A change is for one target - or several sites of the schedule's own customer: an "all sites"
  // schedule cut down to some of its sites, split into one schedule per kept site.
  const split = id && raw.length > 1;
  if (split && (raw.some((t) => t?.group_id || !t?.site_id) || new Set(raw.map((t) => t?.company_id)).size !== 1))
    throw new HttpError(400, "A schedule is for one customer, site or group - add the others as new schedules");
  return inTransaction(async (conn) => {
    let before = null;
    if (id) {
      [[before]] = await conn.query("SELECT company_id, site_id, group_id FROM feedback_schedules WHERE id = ?", [id]);
      if (!before) throw new HttpError(404, "Schedule not found");
      if (split && (before.company_id !== raw[0].company_id || before.site_id))
        throw new HttpError(400, "Only a schedule for all of a customer's sites can be split into its sites");
    }
    // An "all sites" schedule cut down to some sites: not for a left-out site whose call is being worked on.
    if (before && before.company_id && !before.site_id && raw.every((t) => t?.site_id && t.company_id === before.company_id)) {
      const kept = raw.map((t) => t.site_id);
      const [dropped] = await conn.query("SELECT id FROM sites WHERE company_id = ? AND id NOT IN (?)", [before.company_id, kept]);
      await refuseIfStarted(conn, Number(id), dropped.map((x) => x.id), "That site can't be taken off the schedule");
    }
    const newBySite = new Map(); // a kept site's new schedule (its first rule), for its calls
    const rules = cleanRules(body);
    const targets = [];
    const seen = new Set();
    for (const t of raw) {
      const target = await cleanTarget(conn, t);
      const key = target.group_id ? `g:${target.group_id}` : `${target.company_id}|${target.site_id || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push(target);
    }
    // Each target gets one schedule per way of calling. A change (PUT) keeps its schedule for the
    // first rule; any other rules picked while editing are added as new schedules for the same target.
    for (const [ti, target] of targets.entries()) for (const [n, rule] of rules.entries()) {
      const s = { ...target, ...rule };
      const keys = Object.keys(s);
      if (id && ti === 0 && n === 0) {
        const [[found]] = await conn.query(
          `SELECT id, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, (end_date IS NOT NULL AND end_date < CURDATE()) AS ended
           FROM feedback_schedules WHERE id = ? FOR UPDATE`,
          [id]
        );
        if (!found) throw new HttpError(404, "Schedule not found");
        // The start date can be changed only until the schedule's first call is acted on (taken,
        // tried, form sent, number asked for or done). An ended schedule can be scheduled again.
        if (found.start_date !== s.start_date && !Number(found.ended)) {
          const [[{ locked }]] = await conn.query(`SELECT ${lockedCallSql("?")} AS locked`, [Number(id)]);
          if (locked) throw new HttpError(409, lockedText(lockedCall(locked)));
        }
        await checkOneRule(conn, s, Number(id));
        await conn.query(`UPDATE feedback_schedules SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_by = ? WHERE id = ?`, [...keys.map((k) => s[k]), req.user.id, id]);
        if (found.start_date !== s.start_date) await moveWaitingCalls(conn, Number(id), s, req.user.id);
      } else {
        await checkOneRule(conn, s, null);
        const [ins] = await conn.query(
          `INSERT INTO feedback_schedules (${keys.join(", ")}, created_by, updated_by) VALUES (${keys.map(() => "?").join(", ")}, ?, ?)`,
          [...keys.map((k) => s[k]), req.user.id, req.user.id]
        );
        if (id && n === 0 && s.site_id) newBySite.set(s.site_id, ins.insertId);
      }
    }
    // An "all sites" schedule changed to some of its sites: the kept sites' calls go with their own
    // schedule; the left-out sites' calls nobody has started are removed (as on delete), the started
    // ones stay.
    let removed = 0;
    if (before && before.company_id && !before.site_id && targets[0].company_id === before.company_id && targets[0].site_id) {
      for (const [siteId, newId] of newBySite) {
        await conn.query("UPDATE feedback_requests SET schedule_id = ? WHERE schedule_id = ? AND site_id = ?", [newId, id, siteId]);
      }
      const kept = targets.map((t) => t.site_id);
      const [calls] = await conn.query(
        `DELETE r FROM feedback_requests r
         WHERE r.schedule_id = ? AND r.site_id NOT IN (?) AND r.status = 'TO_CALL' AND NOT ${CALL_STARTED}
           AND NOT EXISTS (SELECT 1 FROM feedback_tickets t WHERE t.request_id = r.id)
           AND NOT EXISTS (SELECT 1 FROM feedback_submissions s WHERE s.request_id = r.id)`,
        [id, kept]
      );
      removed = calls.affectedRows;
    }
    return { removed_calls: removed };
  }).then(async (out) => {
    await generateDueCalls();
    return out;
  });
}

// A schedule's open calls someone has acted on (optionally only these sites'): while one is open the
// schedule can't be deleted (for that site). Throws 409 naming the call.
async function refuseIfStarted(conn, id, siteIds = null, what = "This schedule can't be deleted") {
  if (siteIds && !siteIds.length) return;
  const [[r]] = await conn.query(
    `SELECT DATE_FORMAT(r.due_date, '%Y-%m-%d') AS due, COALESCE(s.name, 'Group head') AS site, cu.name AS by_name,
            (SELECT COUNT(*) FROM feedback_requests r2 WHERE r2.schedule_id = r.schedule_id AND r2.status <> 'DONE'
               AND ${CALL_STARTED.replace(/\br\./g, "r2.")} ${siteIds ? "AND r2.site_id IN (?)" : ""}) AS n
     FROM feedback_requests r LEFT JOIN sites s ON s.id = r.site_id LEFT JOIN users cu ON cu.id = r.collector_user_id
     WHERE r.schedule_id = ? AND r.status <> 'DONE' AND ${CALL_STARTED} ${siteIds ? "AND r.site_id IN (?)" : ""}
     ORDER BY r.due_date LIMIT 1`,
    siteIds ? [siteIds, id, siteIds] : [id]
  );
  if (!r) return;
  const more = Number(r.n) > 1 ? ` and ${Number(r.n) - 1} more` : "";
  throw new HttpError(409, `${what}: someone has already acted on its call for ${r.site} (due ${dayText(r.due)}${r.by_name ? `, with ${r.by_name}` : ""})${more}. Delete it after that call is done.`);
}

// DELETE /schedules/:id - the calls it made stay.
// Deleting a schedule also removes its calls nobody has acted on yet (still To call: not taken, no
// call tried, no form link, no number asked for) - they would otherwise stay on the Home page with
// no schedule. Calls someone has started stay, as before. Returns how many calls were removed.
async function deleteSchedule(id) {
  return inTransaction(async (conn) => {
    const [[found]] = await conn.query("SELECT id FROM feedback_schedules WHERE id = ? FOR UPDATE", [id]);
    if (!found) throw new HttpError(404, "Schedule not found");
    // Not while a call of it is being worked on (taken, tried, form sent, number asked for...).
    await refuseIfStarted(conn, id);
    // (their history, attempts, links... go with them: ON DELETE CASCADE)
    const [calls] = await conn.query(
      `DELETE r FROM feedback_requests r
       WHERE r.schedule_id = ? AND r.status = 'TO_CALL' AND NOT ${CALL_STARTED}
         AND NOT EXISTS (SELECT 1 FROM feedback_tickets t WHERE t.request_id = r.id)
         AND NOT EXISTS (SELECT 1 FROM feedback_submissions s WHERE s.request_id = r.id)`,
      [id]
    );
    await conn.query("DELETE FROM feedback_schedules WHERE id = ?", [id]);
    return calls.affectedRows;
  });
}

/* ------------------------------------------------------------ making the calls */

// Who gets the calls, as a key: a site id, or "g:" + group id for a group head (one call for the
// group, about all its customers' sites - feedback_requests.group_id, no customer or site).
const isGroupKey = (key) => String(key).startsWith("g:");
const groupOfKey = (key) => String(key).slice(2);
// SQL for "the calls of this key": [condition on feedback_requests (alias r or none), param].
const keyCalls = (key, alias = "") => (isGroupKey(key)
  ? [`${alias}group_id = ? AND ${alias}site_id IS NULL`, groupOfKey(key)]
  : [`${alias}site_id = ?`, key]);
// The sites a key's services come from: the site, or every site of the group's customers.
async function keySites(key) {
  if (!isGroupKey(key)) return [key];
  const [rows] = await pool.query("SELECT s.id FROM sites s JOIN companies co ON co.id = s.company_id WHERE co.group_id = ?", [groupOfKey(key)]);
  return rows.length ? rows.map((x) => x.id) : ["-"];
}

// The site's (or a group head's sites') services from `from` up to today, oldest first (the rule's
// services only).
async function siteServices(key, from, rule) {
  const [rows] = await pool.query(
    `SELECT DATE_FORMAT(${VISIT_DATE}, '%Y-%m-%d') AS d, ${SERVICE_NAME} AS service
     FROM job_visits v JOIN jobs j ON j.id = v.job_id
     WHERE j.company_id IN (?) AND COALESCE(v.status, '') <> 'CANCELED'
       AND ${VISIT_DATE} >= ? AND ${VISIT_DATE} < CURDATE() + INTERVAL 1 DAY
     ORDER BY ${VISIT_DATE}, v.id`,
    [await keySites(key), from]
  );
  const only = new Set(jsonList(rule.service_types).map((x) => x.toLowerCase()));
  return rows.filter((r) => !only.size || only.has(String(r.service || "").toLowerCase()));
}

// Every N days from `anchor`: the latest due date up to `until` (a call is made whether or not the
// site had a service; the call page shows the last earlier service when there was none).
// covered = where the last call's period stopped.
// onAnchor: the first call is ON the anchor day itself (a schedule starting 7 Nov, every 15 days, calls
// 7 Nov, 22 Nov, 7 Dec...); that first call asks about the N days before it. Without it the first call
// is one period after the anchor (used after the first N services, whose own call is on the anchor day).
function everyDaysCall(anchor, days, until, covered, ruleStart, { onAnchor = false } = {}) {
  const passed = daysBetween(anchor, until);
  if (passed < 0) return null;
  const k = Math.floor(passed / days);
  if (k < 1 && !onAnchor) return null;
  const due = addDays(anchor, k * days);
  if (covered && due <= covered) return null;
  const start = onAnchor ? maxDate(covered, addDays(due, -days)) : maxDate(covered || addDays(due, -days), ruleStart);
  return { due, start };
}

// Whether a date is one of the days of the month (a day past the month's end = its last day).
function onMonthDay(date, days) {
  const [y, m, d] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return days.some((n) => Math.min(n, last) === d);
}

// The latest matching day on or before `from`, not before `notBefore` (looks back ~2 months).
function lastMonthDay(days, from, notBefore) {
  for (let d = from, i = 0; i < 62 && d >= notBefore; d = addDays(d, -1), i += 1) {
    if (onMonthDay(d, days)) return d;
  }
  return null;
}

// On days of the month: the latest such day up to `until` (with or without a service since the
// last call). Its period: since the last call, or for the first call since the matching day before it.
function monthDaysCall(days, until, covered, ruleStart) {
  if (!days.length) return null;
  const due = lastMonthDay(days, until, ruleStart);
  if (!due || (covered && due <= covered)) return null;
  // The services since the last call - or, for the first one, since the matching day before it
  // (the 5th asks about 5th - 4th), even when that is before the start date: the start date is when
  // the calls begin, so a schedule starting on the 5th still calls on the 5th.
  const previous = lastMonthDay(days, addDays(due, -1), "2000-01-01") || addDays(due, -31);
  const start = covered && covered > previous ? covered : previous;
  return { due, start };
}

// The call a site (or a group head: key "g:" + group) should have now under its rule, or null.
async function dueCallFor(siteId, rule, today) {
  const [where, param] = keyCalls(siteId);
  const [[last]] = await pool.query(
    // covered: where the last call's services stop (see coveredSql - a call done late skips the
    // schedule dates that passed while it waited).
    `SELECT r.status, ${coveredSql("r")} AS covered
     FROM feedback_requests r WHERE ${where} ORDER BY r.due_date DESC LIMIT 1`,
    [param]
  );
  if (last && last.status !== "DONE") return null; // the last call isn't done yet
  const until = rule.end_date && rule.end_date < today ? rule.end_date : today;
  const covered = last?.covered || null;

  if (rule.mode === "EVERY_N_DAYS") return everyDaysCall(rule.start_date, rule.every_days, until, covered, rule.start_date, { onAnchor: true });
  if (rule.mode === "MONTH_DAYS") return monthDaysCall(monthDaysOf(rule.month_days), until, covered, rule.start_date);

  // After each service: the site's services since the start date.
  const services = await siteServices(siteId, rule.start_date, rule);

  // After each service: a call the day after it (one call covers the services since the last call).
  const counted = rule.first_services ? services.slice(0, rule.first_services) : services;
  const waiting = counted.filter((v) => (!covered || v.d >= covered) && addDays(v.d, 1) <= until);
  if (waiting.length) {
    const due = addDays(waiting.at(-1).d, 1);
    return { due, start: maxDate(covered, rule.start_date) };
  }
  // After the first N services: every N days from the day after the Nth service.
  if (rule.first_services && rule.then_every_days && services.length >= rule.first_services) {
    const anchor = addDays(services[rule.first_services - 1].d, 1);
    return everyDaysCall(anchor, rule.then_every_days, until, covered, anchor);
  }
  return null;
}

// Each site's rules: its own (one per way of calling), else its customer's. A group head's rules
// are under "g:" + group id (companyId null).
// site id -> { rules, companyId, own }.
async function rulesBySite(rules) {
  const bySite = new Map();
  const customerRules = new Map();
  for (const r of rules.filter((x) => !x.site_id && x.company_id)) customerRules.set(r.company_id, [...(customerRules.get(r.company_id) || []), r]);
  if (customerRules.size) {
    const [sites] = await pool.query("SELECT id, company_id FROM sites WHERE is_active = 1 AND company_id IN (?)", [[...customerRules.keys()]]);
    for (const s of sites) bySite.set(s.id, { rules: customerRules.get(s.company_id), companyId: s.company_id, own: false });
  }
  for (const r of rules.filter((x) => x.site_id)) {
    const cur = bySite.get(r.site_id);
    bySite.set(r.site_id, { rules: cur?.own ? [...cur.rules, r] : [r], companyId: r.company_id, own: true });
  }
  for (const r of rules.filter((x) => x.group_id && !x.site_id && !x.company_id)) {
    const key = `g:${r.group_id}`;
    bySite.set(key, { rules: [...(bySite.get(key)?.rules || []), r], companyId: null, own: true });
  }
  return bySite;
}

// A new call's owner columns for a key: [company_id, site_id, group_id].
const ownerOfKey = (key, companyId) => (isGroupKey(key) ? [null, null, groupOfKey(key)] : [companyId, key, null]);

// Adds the calls that are due today (or were due and not made yet). Returns how many it added.
async function generateDueCalls() {
  const [[{ today }]] = await pool.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS today");
  const [rules] = await pool.query(
    `SELECT id, company_id, site_id, group_id, mode, every_days, first_services, then_every_days, month_days, service_types,
            DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
     FROM feedback_schedules WHERE is_active = 1 AND start_date <= ?`,
    [today]
  );
  if (!rules.length) return 0;
  const bySite = await rulesBySite(rules);

  let added = 0;
  for (const [siteId, { rules: siteRules, companyId }] of bySite) {
    // Several rules can be due: one call, for the latest due date (calls never pile up).
    let call = null;
    let rule = null;
    for (const r of siteRules) {
      const c = await dueCallFor(siteId, r, today);
      if (c && (!call || c.due > call.due)) [call, rule] = [c, r];
    }
    if (!call) continue;
    const id = crypto.randomUUID();
    // Never before today (a schedule started in the past), and a Sunday call is made on the Monday;
    // its period still ends on the schedule date either way.
    const callDay = callDayFor(call.due, today);
    const [result] = await pool.query(
      `INSERT IGNORE INTO feedback_requests (id, period_month, due_date, period_start, period_end, schedule_id, company_id, site_id, group_id, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'TO_CALL')`,
      [id, `${callDay.slice(0, 7)}-01`, callDay, call.start, call.due, rule.id, ...ownerOfKey(siteId, companyId)]
    );
    if (!result.affectedRows) continue;
    added += 1;
    await addHistory(pool, { requestId: id, event: "SCHEDULED", to: "TO_CALL", note: `Due ${callDay} - ${ruleText(rule)}${callDayNote(call.due, callDay)}` });
    const skipped = await skippedCallsNote(siteId, rule, id, call.due);
    if (skipped) await addHistory(pool, { requestId: id, event: "CALLS_SKIPPED", note: skipped });
  }
  return added;
}

// The rule's call days between the site's last call and this new one: no call was made on them
// because the last call was still open then (calls never pile up). A note for the new call's
// history, or null. ("Every 1 day": the 29 Dec call done on 31 Dec - 30 Dec was skipped.)
async function skippedCallsNote(siteId, rule, newId, due) {
  const [where, param] = keyCalls(siteId);
  const [[last]] = await pool.query(
    `SELECT DATE_FORMAT(period_end, '%Y-%m-%d') AS day, DATE_FORMAT(due_date, '%Y-%m-%d') AS due_date, DATE_FORMAT(done_at, '%Y-%m-%d') AS done_day
     FROM feedback_requests WHERE ${where} AND id <> ? AND due_date < ? ORDER BY due_date DESC LIMIT 1`,
    [param, newId, due]
  );
  if (!last?.day) return null;
  const days = [];
  for (let d = addDays(last.day, 1), i = 0; d < due && i < 62; d = addDays(d, 1), i += 1) {
    if (await ruleCallsOn(siteId, rule, d)) days.push(d);
  }
  if (!days.length) return null;
  const shown = days.length > 5 ? `${days.slice(0, 5).map(dayText).join(", ")} and ${days.length - 5} more` : days.map(dayText).join(", ");
  return `Call${days.length === 1 ? "" : "s"} for ${shown} skipped - the earlier call (due ${dayText(last.due_date)}) was still open${last.done_day ? ` until ${dayText(last.done_day)}` : ""}`;
}

/* ------------------------------------------------------------ upcoming calls (forecast) */

// The site's (or a group head's sites') services (booked ones too) from `from` up to and including
// `until`, oldest first.
async function bookedServices(siteId, from, until, rule) {
  const [rows] = await pool.query(
    `SELECT DATE_FORMAT(${VISIT_DATE}, '%Y-%m-%d') AS d, ${SERVICE_NAME} AS service
     FROM job_visits v JOIN jobs j ON j.id = v.job_id
     WHERE j.company_id IN (?) AND COALESCE(v.status, '') <> 'CANCELED'
       AND ${VISIT_DATE} >= ? AND ${VISIT_DATE} < ? + INTERVAL 1 DAY
     ORDER BY ${VISIT_DATE}, v.id`,
    [await keySites(siteId), from, until]
  );
  const only = new Set(jsonList(rule.service_types).map((x) => x.toLowerCase()));
  return rows.filter((r) => !only.size || only.has(String(r.service || "").toLowerCase()));
}

// Whether the rule calls on `day`. For "after each service" this uses the services booked so far,
// so it can change if visits are booked or moved.
async function ruleCallsOn(siteId, rule, day) {
  if (day < rule.start_date || (rule.end_date && day > rule.end_date)) return false;
  if (rule.mode === "EVERY_N_DAYS") return daysBetween(rule.start_date, day) % rule.every_days === 0;
  if (rule.mode === "MONTH_DAYS") return onMonthDay(day, monthDaysOf(rule.month_days));

  const dayBefore = addDays(day, -1);
  const services = await bookedServices(siteId, rule.start_date, dayBefore, rule);
  const counted = rule.first_services ? services.slice(0, rule.first_services) : services;
  if (counted.some((v) => v.d === dayBefore)) return true;
  if (rule.first_services && rule.then_every_days && services.length >= rule.first_services) {
    const passed = daysBetween(addDays(services[rule.first_services - 1].d, 1), day);
    return passed > 0 && passed % rule.then_every_days === 0;
  }
  return false;
}

// The day the rule's call made on `day` is for: `day` itself, or on a Monday the Sunday before (Sunday
// calls are made on the Monday). Null when there is none - never on a Sunday.
async function ruleCallDay(siteId, rule, day) {
  if (isSunday(day)) return null;
  if (await ruleCallsOn(siteId, rule, day)) return day;
  const sunday = addDays(day, -1);
  if (isSunday(sunday) && (await ruleCallsOn(siteId, rule, sunday))) return sunday;
  return null;
}

// Where the services the call asks about start, as the call made on `day` would have it
// (the same periods as dueCallFor). covered = where the site's last call stopped.
function forecastStart(rule, day, covered) {
  if (rule.mode === "EVERY_N_DAYS") return maxDate(covered, addDays(day, -rule.every_days));
  if (rule.mode === "MONTH_DAYS") {
    const previous = lastMonthDay(monthDaysOf(rule.month_days), addDays(day, -1), "2000-01-01") || addDays(day, -31);
    return covered && covered > previous ? covered : previous;
  }
  return maxDate(covered, rule.start_date);
}

function aheadDays(value) {
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1 || days > 7) throw new HttpError(400, "Pick 1 to 7 days ahead");
  return days;
}

// The calls the schedules will make on one day ahead (today + days) that are not made yet.
// Nothing is saved. A site whose last call is still open gets no new call until it is done (waiting).
// [{ siteId, companyId, rule, start, waiting }]; onlySite limits it to one site.
async function forecastCalls(day, onlySite = null) {
  const [rules] = await pool.query(
    `SELECT id, company_id, site_id, group_id, mode, every_days, first_services, then_every_days, month_days, service_types,
            DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
     FROM feedback_schedules WHERE is_active = 1 AND start_date <= ? AND (end_date IS NULL OR end_date >= ?)`,
    [day, day]
  );
  if (!rules.length) return [];

  const due = [];
  for (const [siteId, { rules: siteRules, companyId }] of await rulesBySite(rules)) {
    if (onlySite && siteId !== onlySite) continue;
    for (const r of siteRules) {
      const ruleDay = await ruleCallDay(siteId, r, day);
      if (ruleDay) {
        due.push({ siteId, companyId, rule: r, ruleDay });
        break;
      }
    }
  }
  if (!due.length) return [];

  // Each site's latest call: none on that day yet (else it is a real call on the list), and
  // whether one is still open.
  const ids = due.map((d) => d.siteId).filter((k) => !isGroupKey(k));
  const groups = due.map((d) => d.siteId).filter(isGroupKey).map(groupOfKey);
  const [last] = ids.length
    ? await pool.query(
        `SELECT r.site_id, r.status, DATE_FORMAT(r.due_date, '%Y-%m-%d') AS due_date,
                ${coveredSql("r")} AS covered
         FROM feedback_requests r
         JOIN (SELECT site_id, MAX(due_date) AS d FROM feedback_requests WHERE site_id IN (?) GROUP BY site_id) m
           ON m.site_id = r.site_id AND m.d = r.due_date`,
        [ids]
      )
    : [[]];
  // A group head's latest call (key "g:" + group).
  const [lastHead] = groups.length
    ? await pool.query(
        `SELECT CONCAT('g:', r.group_id) AS site_id, r.status, DATE_FORMAT(r.due_date, '%Y-%m-%d') AS due_date,
                ${coveredSql("r")} AS covered
         FROM feedback_requests r
         JOIN (SELECT group_id, MAX(due_date) AS d FROM feedback_requests WHERE site_id IS NULL AND group_id IN (?) GROUP BY group_id) m
           ON m.group_id = r.group_id AND m.d = r.due_date AND r.site_id IS NULL`,
        [groups]
      )
    : [[]];
  const lastBySite = new Map([...last, ...lastHead].map((l) => [l.site_id, l]));
  return due
    .filter((d) => !(lastBySite.get(d.siteId)?.due_date >= day))
    .map((d) => {
      const l = lastBySite.get(d.siteId);
      return {
        ...d,
        start: forecastStart(d.rule, d.ruleDay, l?.status === "DONE" ? l.covered : null),
        waiting: l && l.status !== "DONE" ? { status: l.status, due_date: l.due_date } : null,
      };
    });
}

// GET /calls?ahead=1..7: the calls due on that day ahead - the ones taken early (real calls, as the
// call list has them) plus the ones the schedules will make (status TO_CALL, request_id null,
// forecast: true; "Take call" makes them now).
async function upcomingCallList(req) {
  const query = req.query || {};
  const days = aheadDays(query.ahead);
  const list = await callList(req);
  const mine = query.mine === "1" || query.mine === "true";
  const statuses = String(query.status || "").split(",").map((s) => s.trim()).filter(Boolean);
  const showToCall = !statuses.length || statuses.includes("TO_CALL") || statuses.includes("OPEN");
  if (mine) return list; // nobody has the upcoming ones yet

  const [[{ day }]] = await pool.query("SELECT DATE_FORMAT(CURDATE() + INTERVAL ? DAY, '%Y-%m-%d') AS day", [days]);
  let forecast = await forecastCalls(day);
  if (query.company_id) forecast = forecast.filter((f) => f.companyId === String(query.company_id));
  if (!forecast.length) return list;

  // Each site's names and its services in the period so far (up to today), else its last earlier one.
  // A group head (key "g:" + group): the group as the customer, "Group head" as the site.
  const siteKeys = forecast.map((f) => f.siteId).filter((k) => !isGroupKey(k));
  const groupKeys = forecast.map((f) => f.siteId).filter(isGroupKey).map(groupOfKey);
  const [sites] = siteKeys.length
    ? await pool.query(
        `SELECT s.id, s.name, s.city, co.id AS company_id, co.name AS company_name, NULLIF(TRIM(cg.name), '') AS group_name
         FROM sites s JOIN companies co ON co.is_active = 1 AND co.id = s.company_id
         LEFT JOIN group_name cg ON cg.id = co.group_id
         WHERE s.id IN (?)`,
        [siteKeys]
      )
    : [[]];
  const [heads] = groupKeys.length
    ? await pool.query(
        `SELECT CONCAT('g:', id) AS id, 'Group head' AS name, NULL AS city, NULL AS company_id, TRIM(name) AS company_name, id AS group_id,
                TRIM(name) AS group_name
         FROM group_name WHERE id IN (?)`,
        [groupKeys]
      )
    : [[]];
  const siteById = new Map([...sites, ...heads].map((s) => [s.id, s]));
  const q = typeof query.q === "string" ? query.q.trim().toLowerCase() : "";
  forecast = forecast.filter((f) => {
    const s = siteById.get(f.siteId);
    return s && (!q || `${s.company_name} ${s.name}`.toLowerCase().includes(q));
  });

  const rows = [];
  for (const f of forecast) {
    const s = siteById.get(f.siteId);
    const [[v]] = await pool.query(
      `SELECT COUNT(DISTINCT v.id) AS n, DATE_FORMAT(MAX(${VISIT_DATE}), '%Y-%m-%d') AS last_date,
              GROUP_CONCAT(DISTINCT ${SERVICE_NAME} SEPARATOR ', ') AS services
       FROM job_visits v JOIN jobs j ON j.id = v.job_id
       WHERE j.company_id IN (?) AND COALESCE(v.status, '') <> 'CANCELED'
         AND ${VISIT_DATE} >= ? AND ${VISIT_DATE} < LEAST(?, CURDATE() + INTERVAL 1 DAY)`,
      [await keySites(f.siteId), f.start, day]
    );
    let earlier = null;
    if (!Number(v.n)) {
      [[earlier]] = await pool.query(
        `SELECT DATE_FORMAT(${VISIT_DATE}, '%Y-%m-%d') AS date, ${SERVICE_NAME} AS service
         FROM job_visits v JOIN jobs j ON j.id = v.job_id
         WHERE j.company_id IN (?) AND COALESCE(v.status, '') <> 'CANCELED' AND ${VISIT_DATE} < ?
         ORDER BY ${VISIT_DATE} DESC, v.id DESC LIMIT 1`,
        [await keySites(f.siteId), f.start]
      );
    }
    rows.push({
      forecast: true,
      ahead: days,
      month: day.slice(0, 7),
      request_id: null,
      due_date: day,
      period_start: f.start,
      period_end: addDays(day, -1),
      overdue: false,
      status: "TO_CALL",
      result: null,
      group: s.group_id ? { id: s.group_id, name: s.company_name } : null,
      customer: { id: s.company_id, name: s.company_name },
      site: { id: s.id, name: s.name, city: s.city },
      group_name: s.group_name || null,
      visit_count: Number(v.n || 0),
      last_visit_date: v.last_date,
      services: v.services,
      earlier_visit: earlier ? { date: earlier.date, service: earlier.service } : null,
      collector: null,
      next_call_at: null,
      last_activity_at: null,
      schedule: ruleText(f.rule),
      waiting: f.waiting,
    });
  }
  rows.sort((a, b) => a.customer.name.localeCompare(b.customer.name) || a.site.name.localeCompare(b.site.name));

  // Counted under To call; listed after the real calls when To call is shown.
  const status_counts = { ...list.status_counts, TO_CALL: (list.status_counts.TO_CALL || 0) + rows.length };
  if (!showToCall) return { ...list, status_counts };
  return { ...list, status_counts, total: list.total + rows.length, sites: list.page > 1 ? list.sites : [...list.sites, ...rows] };
}

// POST /calls/upcoming/take { site_id, ahead }: makes an upcoming call now (due on its own day, with
// the period it would have) and gives it to this collector. On its day the schedule makes no second
// one (one call per site per due date). Returns the call id.
async function takeUpcomingCall(req, body) {
  const days = aheadDays(body?.ahead);
  const siteId = typeof body?.site_id === "string" ? body.site_id.trim() : "";
  if (!siteId) throw new HttpError(400, "Choose the call");
  const [[{ day }]] = await pool.query("SELECT DATE_FORMAT(CURDATE() + INTERVAL ? DAY, '%Y-%m-%d') AS day", [days]);

  const [where, param] = keyCalls(siteId);
  const [[made]] = await pool.query(`SELECT id FROM feedback_requests WHERE ${where} AND due_date = ?`, [param, day]);
  let id = made?.id;
  if (!id) {
    const [f] = await forecastCalls(day, siteId);
    if (!f) throw new HttpError(404, "No call is scheduled for this site on that day any more - refresh the list");
    if (f.waiting) throw new HttpError(409, `This site's earlier call (due ${f.waiting.due_date}) is still open - finish it first`);
    id = crypto.randomUUID();
    const [result] = await pool.query(
      `INSERT IGNORE INTO feedback_requests (id, period_month, due_date, period_start, period_end, schedule_id, company_id, site_id, group_id, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'TO_CALL')`,
      [id, `${day.slice(0, 7)}-01`, day, f.start, f.ruleDay, f.rule.id, ...ownerOfKey(siteId, f.companyId)]
    );
    if (result.affectedRows) {
      await addHistory(pool, { requestId: id, event: "SCHEDULED", to: "TO_CALL", note: `Due ${day} - ${ruleText(f.rule)} (taken early)${sundayNote(f.ruleDay)}`, userId: req.user.id });
    } else {
      [[{ id }]] = await pool.query(`SELECT id FROM feedback_requests WHERE ${where} AND due_date = ?`, [param, day]);
    }
  }
  return inTransaction((conn) => openCall(conn, req, { request_id: id }, { assign: true }));
}

// The same, at most every few minutes (the call list asks each time it opens).
let lastRun = 0;
let running = null;
async function ensureDueCalls(maxAgeMs = 5 * 60000) {
  if (Date.now() - lastRun < maxAgeMs) return 0;
  if (running) return running;
  running = generateDueCalls()
    .then((n) => {
      lastRun = Date.now();
      return n;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

module.exports = { listSchedules, scheduleOptions, saveSchedule, deleteSchedule, generateDueCalls, ensureDueCalls, upcomingCallList, takeUpcomingCall, ruleText, MODES };
