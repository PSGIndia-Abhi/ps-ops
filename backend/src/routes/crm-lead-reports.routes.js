const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const { isValidDate, hasPerm, resolveVisibleUserIds, LEAD_ASSIGNEE_ROLES, temperatureSql, loadTemperatureDays, notExistingCustomerSql } = require("../utils/crmLeadManagement");
const { buildLeadsReport } = require("../services/crmLeadsReport.service");

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function sendError(res, err, fallback) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  console.error(fallback, err);
  return res.status(500).json({ error: fallback });
}
function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}
function firstDayOfThisMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}
// The server's own date (the container runs in IST). toISOString() would give the UTC date,
// which is still "yesterday" until 5:30 in the morning and would cut today out of the report.
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// The period a report covers: ?from / ?to (YYYY-MM-DD, both days included; this month by default).
function reportPeriod(req) {
  const from = req.query.from || firstDayOfThisMonth();
  const to = req.query.to || today();
  if (!isValidDate(from)) throw new HttpError(400, "from must be a valid date (YYYY-MM-DD)");
  if (!isValidDate(to)) throw new HttpError(400, "to must be a valid date (YYYY-MM-DD)");
  if (to < from) throw new HttpError(400, "to cannot be before from");
  return { from, to };
}

// Whose numbers a report is for: the signed-in person, or ?employeeId. Someone else's needs
// VIEW_TEAM_LEADS / MANAGE_LEADS (and that person in the requester's team), or VIEW_ALL_LEADS /
// admin for anyone company-wide.
async function reportSubject(req) {
  const employeeId = parseId(req.query.employeeId);
  if (employeeId === null || employeeId === Number(req.user.id) || req.user.role === "admin") {
    return employeeId ?? Number(req.user.id);
  }
  if (!hasPerm(req, "VIEW_TEAM_LEADS") && !hasPerm(req, "MANAGE_LEADS") && !hasPerm(req, "VIEW_ALL_LEADS")) {
    throw new HttpError(403, "You cannot view this person's performance");
  }
  if (!hasPerm(req, "VIEW_ALL_LEADS")) {
    const visibleIds = await resolveVisibleUserIds(pool, req);
    if (visibleIds !== null && !visibleIds.includes(employeeId)) {
      throw new HttpError(403, "You cannot view this person's performance");
    }
  }
  return employeeId;
}

// What a converted lead is worth: its closure amount - the deal amount entered when it was
// converted, which convert-to-customer saves as the lead's amount (crm-lead-quotations.routes.js).
// Only when that is empty does it fall back to the latest quotation's final total. Needs the lead as `l`.
const LEAD_VALUE_SQL = `COALESCE(NULLIF(l.amount, 0), (SELECT q.total_amount FROM crm_lead_quotations q
  WHERE q.lead_id = l.id AND q.status <> 'CANCELLED' ORDER BY q.sent_at DESC, q.created_at DESC LIMIT 1), 0)`;
// One row per converted lead: who it counts for (the lead's sales person, or whoever converted it
// when it had none), when it was converted and what it is worth. Targets, the Converted number and
// the achievement history all read this, so they always agree.
const CONVERTED_LEADS_SQL = `SELECT c.lead_id, COALESCE(l.assigned_sales_employee_id, c.converted_by) AS user_id,
    MAX(c.converted_at) AS converted_at, MAX(${LEAD_VALUE_SQL}) AS value
  FROM crm_lead_conversions c JOIN crm_leads l ON l.id = c.lead_id
  WHERE c.is_existing_customer = 0
  GROUP BY c.lead_id, COALESCE(l.assigned_sales_employee_id, c.converted_by)`;

// Hot / Warm / Cold counts for a person: open commercial leads they own (their sales executive,
// else who added it) by the tag they carry today - what was picked, cooled by the days since
// (temperatureSql). Not limited to the chosen dates.
// Needs the lead as `l`; the params are [employeeId].
const OPEN_OWNED_LEADS_SQL = `l.lead_type = 'commercial'
  AND COALESCE(l.assigned_sales_employee_id, l.created_by_user_id) = ?
  AND COALESCE(l.pipeline_stage, 'NEW') NOT IN ('WON','CONVERTED','NOT_GENUINE','LOST','CANCELLED')`;
async function temperatureCounts(employeeId) {
  const out = { hotLeads: 0, warmLeads: 0, coldLeads: 0 };
  try {
    const [rows] = await pool.query(
      `SELECT x.t, COUNT(*) AS n FROM (SELECT ${temperatureSql("l", await loadTemperatureDays(pool))} AS t FROM crm_leads l WHERE ${OPEN_OWNED_LEADS_SQL}) x
        WHERE x.t IS NOT NULL GROUP BY x.t`,
      [employeeId]
    );
    for (const r of rows) {
      if (r.t === "HOT") out.hotLeads = Number(r.n);
      if (r.t === "WARM") out.warmLeads = Number(r.n);
      if (r.t === "COLD") out.coldLeads = Number(r.n);
    }
  } catch (err) {
    if (err?.code !== "ER_BAD_FIELD_ERROR") throw err; // migration 20261118 not run yet: all zero
  }
  return out;
}

// ---------------------------------------------------------------------------
// GET /api/crm/reports/sales-performance?from=YYYY-MM-DD&to=YYYY-MM-DD&employeeId=102
//
// Own numbers need no permission (same "acting on yourself" convention as
// everywhere else). Looking at someone else's needs VIEW_TEAM_LEADS /
// MANAGE_LEADS (and that person must actually be in the requester's team) or
// VIEW_ALL_LEADS / admin for anyone company-wide.
// ---------------------------------------------------------------------------
router.get("/reports/sales-performance", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const { from, to } = reportPeriod(req);
    const employeeId = await reportSubject(req);
    // Leads generated: created by this employee in the period (their own
    // submissions, as telecaller or sales-generated -- not leads merely
    // assigned to them).
    const [[{ leadsGenerated }]] = await pool.query(
      `SELECT COUNT(*) AS leadsGenerated FROM crm_leads l
        WHERE l.lead_type = 'commercial' AND l.created_by_user_id = ? AND DATE(l.created_at) BETWEEN ? AND ? AND ${notExistingCustomerSql("l")}`,
      [employeeId, from, to]
    );

    // Genuine leads: distinct leads this employee marked GENUINE in the period.
    const [[{ genuineLeads }]] = await pool.query(
      `SELECT COUNT(DISTINCT lead_id) AS genuineLeads FROM crm_lead_history
        WHERE action = 'QUALIFY' AND note LIKE 'Marked GENUINE%' AND changed_by = ? AND DATE(changed_at) BETWEEN ? AND ?`,
      [employeeId, from, to]
    );

    const [[{ meetingsScheduled }]] = await pool.query(
      `SELECT COUNT(*) AS meetingsScheduled FROM crm_lead_meetings
        WHERE sales_employee_id = ? AND DATE(created_at) BETWEEN ? AND ?`,
      [employeeId, from, to]
    );

    // Visits completed: from completed meeting records, not merely scheduled ones - in the period the
    // visit finished (check-out), not when the record was last edited.
    const [[{ visitsCompleted }]] = await pool.query(
      `SELECT COUNT(*) AS visitsCompleted FROM crm_lead_meetings
        WHERE sales_employee_id = ? AND status = 'COMPLETED' AND DATE(COALESCE(check_out_at, updated_at)) BETWEEN ? AND ?`,
      [employeeId, from, to]
    );

    const [[{ locationsVisited }]] = await pool.query(
      `SELECT COUNT(*) AS locationsVisited FROM crm_lead_meetings
        WHERE sales_employee_id = ? AND check_in_at IS NOT NULL AND DATE(check_in_at) BETWEEN ? AND ?`,
      [employeeId, from, to]
    );

    const [[{ quotationsSent }]] = await pool.query(
      `SELECT COUNT(*) AS quotationsSent FROM crm_lead_quotations
        WHERE created_by = ? AND status <> 'CANCELLED' AND DATE(sent_at) BETWEEN ? AND ?`,
      [employeeId, from, to]
    );

    // Converted: the leads that count for them (the same rule as their target).
    const [[{ leadsConverted }]] = await pool.query(
      `SELECT COUNT(*) AS leadsConverted FROM (${CONVERTED_LEADS_SQL}) w
        WHERE w.user_id = ? AND DATE(w.converted_at) BETWEEN ? AND ?`,
      [employeeId, from, to]
    );

    const [[{ leadsLost }]] = await pool.query(
      `SELECT COUNT(DISTINCT lead_id) AS leadsLost FROM crm_lead_history
        WHERE action = 'MARK_LOST' AND changed_by = ? AND DATE(changed_at) BETWEEN ? AND ?`,
      [employeeId, from, to]
    );

    // Follow-ups due: Task Management tasks created from this module
    // (source_module='LEAD', task_type='LEAD_FOLLOW_UP') due in the period.
    const [[{ followUpsDue }]] = await pool.query(
      `SELECT COUNT(*) AS followUpsDue FROM work_tasks
        WHERE assigned_to = ? AND source_module = 'LEAD' AND task_type = 'LEAD_FOLLOW_UP' AND due_date BETWEEN ? AND ?`,
      [employeeId, from, to]
    );

    // Hot / Warm / Cold: their open leads by today's tag (a snapshot - the dates do not apply).
    const temps = await temperatureCounts(employeeId);

    res.json({
      employeeId,
      from,
      to,
      ...temps,
      leadsGenerated: Number(leadsGenerated),
      genuineLeads: Number(genuineLeads),
      meetingsScheduled: Number(meetingsScheduled),
      visitsCompleted: Number(visitsCompleted),
      locationsVisited: Number(locationsVisited),
      quotationsSent: Number(quotationsSent),
      leadsConverted: Number(leadsConverted),
      leadsLost: Number(leadsLost),
      followUpsDue: Number(followUpsDue),
    });
  } catch (err) {
    sendError(res, err, "Failed to load sales performance report");
  }
});

// ---------------------------------------------------------------------------
// GET /api/crm/reports/sales-performance/items?metric=leadsConverted&from=&to=&employeeId=
//   -> { metric, items: [{ lead_id, lead_number, company, contact, stage, at, detail, amount }] }
//      (leadsConverted items also carry contract_type: ONE_TIME | AMC | null)
// The records behind one number of the report above, by the same rules, so a list always matches
// its number. Same period and permission rules as the report. Newest first, at most 500.
// ---------------------------------------------------------------------------
const MEETING_TYPES = { SITE_VISIT: "Site visit", OFFICE_MEETING: "Office follow-up", OFFICE: "Office follow-up", CALL: "Call" };
const pretty = (code) => String(code || "").toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const PERFORMANCE_ITEMS = {
  leadsGenerated: `SELECT l.id AS lead_id, l.created_at AS at, NULL AS a, NULL AS b, l.amount AS amount
      FROM crm_leads l WHERE l.lead_type = 'commercial' AND l.created_by_user_id = ? AND DATE(l.created_at) BETWEEN ? AND ? AND ${notExistingCustomerSql("l")}`,
  genuineLeads: `SELECT h.lead_id, MAX(h.changed_at) AS at, NULL AS a, NULL AS b, NULL AS amount
      FROM crm_lead_history h WHERE h.action = 'QUALIFY' AND h.note LIKE 'Marked GENUINE%' AND h.changed_by = ? AND DATE(h.changed_at) BETWEEN ? AND ?
      GROUP BY h.lead_id`,
  meetingsScheduled: `SELECT m.lead_id, m.scheduled_at AS at, m.meeting_type AS a, m.status AS b, NULL AS amount
      FROM crm_lead_meetings m WHERE m.sales_employee_id = ? AND DATE(m.created_at) BETWEEN ? AND ?`,
  visitsCompleted: `SELECT m.lead_id, COALESCE(m.check_out_at, m.updated_at) AS at, m.meeting_type AS a, m.outcome_notes AS b, NULL AS amount
      FROM crm_lead_meetings m WHERE m.sales_employee_id = ? AND m.status = 'COMPLETED' AND DATE(COALESCE(m.check_out_at, m.updated_at)) BETWEEN ? AND ?`,
  quotationsSent: `SELECT q.lead_id, q.sent_at AS at, q.quotation_number AS a, NULL AS b, q.total_amount AS amount
      FROM crm_lead_quotations q WHERE q.created_by = ? AND q.status <> 'CANCELLED' AND DATE(q.sent_at) BETWEEN ? AND ?`,
  followUpsDue: `SELECT t.source_id AS lead_id, TIMESTAMP(t.due_date, COALESCE(t.due_time, '00:00:00')) AS at, t.status AS a, NULL AS b, NULL AS amount
      FROM work_tasks t WHERE t.assigned_to = ? AND t.source_module = 'LEAD' AND t.task_type = 'LEAD_FOLLOW_UP' AND t.due_date BETWEEN ? AND ?`,
  // a = One-time or AMC: chosen at conversion, else the latest standing quotation's choice, else NULL
  leadsConverted: `SELECT w.lead_id, w.converted_at AS at,
        COALESCE((SELECT c2.contract_type FROM crm_lead_conversions c2 WHERE c2.lead_id = w.lead_id),
          (SELECT JSON_UNQUOTE(JSON_EXTRACT(d.content, '$.contractType'))
             FROM crm_lead_quotations q JOIN crm_lead_quotation_documents d ON d.quotation_id = q.id
            WHERE q.lead_id = w.lead_id AND q.status <> 'CANCELLED'
              AND JSON_UNQUOTE(JSON_EXTRACT(d.content, '$.contractType')) IN ('ONE_TIME', 'AMC')
            ORDER BY q.created_at DESC LIMIT 1)) AS a,
        NULL AS b, w.value AS amount
      FROM (${CONVERTED_LEADS_SQL}) w WHERE w.user_id = ? AND DATE(w.converted_at) BETWEEN ? AND ?`,
  leadsLost: `SELECT h.lead_id, MAX(h.changed_at) AS at, NULL AS a, NULL AS b, NULL AS amount
      FROM crm_lead_history h WHERE h.action = 'MARK_LOST' AND h.changed_by = ? AND DATE(h.changed_at) BETWEEN ? AND ?
      GROUP BY h.lead_id`,
  // Hot / Warm / Cold: a snapshot of today (see temperatureCounts), so the two dates are not used.
  // Built on each request: the SQL carries today's date and the master's days.
  hotLeads: (days) => temperatureItemsSql("HOT", days),
  warmLeads: (days) => temperatureItemsSql("WARM", days),
  coldLeads: (days) => temperatureItemsSql("COLD", days),
};
// `at` = when it was picked, `a` = who picked it; the kind is what it is today (after cooling).
function temperatureItemsSql(kind, days) {
  return `SELECT l.id AS lead_id, l.temperature_set_at AS at, su.name AS a, NULL AS b, l.amount AS amount
      FROM crm_leads l LEFT JOIN users su ON su.id = l.temperature_set_by
      WHERE ${OPEN_OWNED_LEADS_SQL} AND ${temperatureSql("l", days)} = '${kind}' AND ? IS NOT NULL AND ? IS NOT NULL`;
}
// The short line under each record.
function itemDetail(metric, row) {
  if (metric === "meetingsScheduled") return [MEETING_TYPES[row.a] || pretty(row.a), pretty(row.b)].filter(Boolean).join(" · ");
  if (metric === "visitsCompleted") return [MEETING_TYPES[row.a] || pretty(row.a), row.b].filter(Boolean).join(" · ");
  if (metric === "quotationsSent") return row.a || "";
  if (metric === "followUpsDue") return row.a === "COMPLETED" ? "Done" : "Open";
  if (metric === "leadsLost") return row.loss_reason || "";
  if (metric === "hotLeads" || metric === "warmLeads" || metric === "coldLeads") return row.a ? `Set by ${row.a}` : "";
  return "";
}

router.get("/reports/sales-performance/items", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const metric = String(req.query.metric || "");
    const entry = PERFORMANCE_ITEMS[metric];
    if (!entry) throw new HttpError(400, "Unknown metric");
    const sql = typeof entry === "function" ? entry(await loadTemperatureDays(pool)) : entry;
    const { from, to } = reportPeriod(req);
    const employeeId = await reportSubject(req);
    const [rows] = await pool.query(
      `SELECT x.lead_id, x.at, x.a, x.b, x.amount, ld.lead_number, ld.company_name, ld.customer_name, ld.pipeline_stage,
              lr.name AS loss_reason
         FROM (${sql}) x
         JOIN crm_leads ld ON ld.id = x.lead_id
         LEFT JOIN crm_lead_loss_reasons lr ON lr.id = ld.loss_reason_id
        ORDER BY x.at DESC LIMIT 500`,
      [employeeId, from, to]
    );
    res.json({
      metric,
      items: rows.map((r) => ({
        lead_id: r.lead_id,
        lead_number: r.lead_number || null,
        company: r.company_name || r.customer_name || "",
        contact: r.customer_name || "",
        stage: r.pipeline_stage || null,
        at: r.at,
        detail: itemDetail(metric, r),
        amount: r.amount === null || r.amount === undefined ? null : Number(r.amount),
        // converted leads only: "ONE_TIME" | "AMC" | null (not known)
        ...(metric === "leadsConverted" ? { contract_type: r.a === "ONE_TIME" || r.a === "AMC" ? r.a : null } : {}),
      })),
    });
  } catch (err) {
    sendError(res, err, "Failed to load the records");
  }
});

// ---------------------------------------------------------------------------
// Monthly sales targets (crm_sales_targets). The sales manager sets what each sales executive should
// convert in a month; achieved = what the commercial leads that person converted that month are
// worth (see CONVERTED_LEADS_SQL: the final quotation amount, else the approximate quote).
//
// GET /api/crm/targets?month=YYYY-MM -> [{ user_id, name, role, target, achieved, converted,
//                                         residential_target, residential_achieved, residential_paid, can_set }]
//   the sales manager / admin: every sales executive, sales manager and Personal Assistant; anyone
//   else: themselves. `can_set` says whether this viewer may set that person's target.
// PUT /api/crm/targets/:userId { month, target_amount?, residential_target_amount? } -- sales manager /
//   admin only; 0 or empty removes that target, a field left out keeps what was saved (the row goes
//   when neither target is left).
//   Residential (home-service) targets are their own: achieved = the amount of the residential leads
//   the person added that were marked paid in the month (by the paid date; older leads without one:
//   the day they were added) - the "Collected" figure on the app's Performance page. A Personal Assistant's target is set by the Managing Director
//   (or admin) only - she works leads as a sales manager, so it isn't hers or a sales manager's to set.
// ---------------------------------------------------------------------------
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
// Residential leads paid in a month, per person who added them: [month, userIds] -> user_id, paid, collected.
const RESIDENTIAL_COLLECTED_SQL = `
  SELECT created_by_user_id AS user_id, COUNT(*) AS paid, COALESCE(SUM(amount), 0) AS collected
    FROM crm_leads
   WHERE lead_type = 'consumer' AND payment_status = 'paid'
     AND DATE_FORMAT(COALESCE(paid_at, created_at), '%Y-%m') = ? AND created_by_user_id IN (?)
   GROUP BY created_by_user_id`;
/** A saved target amount as the API gives it: null when there is none (NULL or 0). */
const targetValue = (v) => (v === null || v === undefined || Number(v) <= 0 ? null : Number(v));
/** A target amount from a request body: undefined = not sent (keep), else a number (0 = remove). */
function readTargetAmount(body, key) {
  if (!body || !Object.prototype.hasOwnProperty.call(body, key)) return undefined;
  const raw = body[key];
  const amount = raw === null || raw === "" ? 0 : Number(raw);
  if (!Number.isFinite(amount) || amount < 0 || amount > 9999999999) throw new HttpError(400, "Enter a valid target amount");
  return amount;
}
const thisMonth = () => today().slice(0, 7);
const canSetTargets = (req) => req.user.role === "admin" || hasPerm(req, "MANAGE_LEADS");
const PA_ROLE = "Personal Assistant";
// Who can have a target: the people leads are assigned to, and the Personal Assistant.
const TARGET_ROLES = [...LEAD_ASSIGNEE_ROLES, PA_ROLE];
/** May this viewer set the target of someone with `role`? */
const canSetTargetOf = (req, role) =>
  canSetTargets(req) && (role !== PA_ROLE || req.user.role === "Managing Director" || req.user.role === "admin");

router.get("/targets", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const month = req.query.month ? String(req.query.month) : thisMonth();
    if (!MONTH_RE.test(month)) throw new HttpError(400, "month must be YYYY-MM");
    const everyone = canSetTargets(req);
    const [people] = await pool.query(
      `SELECT DISTINCT u.id, u.name, r.name AS role
         FROM users u JOIN roles r ON r.id = u.role_id
        WHERE ${everyone ? "u.is_active = 1 AND r.name IN (?)" : "u.id = ?"}
        ORDER BY u.name ASC`,
      [everyone ? TARGET_ROLES : Number(req.user.id)]
    );
    if (people.length === 0) return res.json([]);
    const ids = people.map((p) => p.id);
    const [targets] = await pool.query(
      "SELECT user_id, target_amount, residential_target_amount FROM crm_sales_targets WHERE month = ? AND user_id IN (?)",
      [month, ids]
    );
    const [paid] = await pool.query(RESIDENTIAL_COLLECTED_SQL, [month, ids]);
    const [won] = await pool.query(
      `SELECT w.user_id, COUNT(*) AS converted, COALESCE(SUM(w.value), 0) AS achieved
         FROM (${CONVERTED_LEADS_SQL}) w
        WHERE DATE_FORMAT(w.converted_at, '%Y-%m') = ? AND w.user_id IN (?)
        GROUP BY w.user_id`,
      [month, ids]
    );
    const targetOf = new Map(targets.map((t) => [Number(t.user_id), t]));
    const wonOf = new Map(won.map((w) => [Number(w.user_id), w]));
    const paidOf = new Map(paid.map((r) => [Number(r.user_id), r]));
    res.json(
      people.map((p) => ({
        user_id: p.id,
        name: p.name,
        role: p.role,
        month,
        target: targetValue(targetOf.get(Number(p.id))?.target_amount),
        achieved: Number(wonOf.get(Number(p.id))?.achieved || 0),
        converted: Number(wonOf.get(Number(p.id))?.converted || 0),
        residential_target: targetValue(targetOf.get(Number(p.id))?.residential_target_amount),
        residential_achieved: Number(paidOf.get(Number(p.id))?.collected || 0),
        residential_paid: Number(paidOf.get(Number(p.id))?.paid || 0),
        can_set: canSetTargetOf(req, p.role),
      }))
    );
  } catch (err) {
    sendError(res, err, "Failed to load targets");
  }
});

router.put("/targets/:userId", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    if (!canSetTargets(req)) throw new HttpError(403, "Only the sales manager can set targets");
    const userId = parseId(req.params.userId);
    const month = String(req.body?.month || "");
    if (!userId) throw new HttpError(400, "Invalid person");
    if (!MONTH_RE.test(month)) throw new HttpError(400, "month must be YYYY-MM");
    const sentCommercial = readTargetAmount(req.body, "target_amount");
    const sentResidential = readTargetAmount(req.body, "residential_target_amount");
    if (sentCommercial === undefined && sentResidential === undefined) throw new HttpError(400, "Enter a target amount");
    const [[person]] = await pool.query(
      "SELECT u.id, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? AND u.is_active = 1 AND r.name IN (?)",
      [userId, TARGET_ROLES]
    );
    if (!person) throw new HttpError(400, "Targets are set for sales executives, sales managers and the Personal Assistant");
    if (!canSetTargetOf(req, person.role)) throw new HttpError(403, "Only the Managing Director can set the Personal Assistant's target");
    // What is not sent stays as saved.
    const [[saved]] = await pool.query(
      "SELECT target_amount, residential_target_amount FROM crm_sales_targets WHERE user_id = ? AND month = ?",
      [userId, month]
    );
    const commercial = sentCommercial ?? (targetValue(saved?.target_amount) || 0);
    const residential = sentResidential ?? (targetValue(saved?.residential_target_amount) || 0);
    if (commercial === 0 && residential === 0) {
      await pool.query("DELETE FROM crm_sales_targets WHERE user_id = ? AND month = ?", [userId, month]);
    } else {
      await pool.query(
        `INSERT INTO crm_sales_targets (user_id, month, target_amount, residential_target_amount, set_by) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE target_amount = VALUES(target_amount),
                                 residential_target_amount = VALUES(residential_target_amount), set_by = VALUES(set_by)`,
        [userId, month, commercial, residential || null, req.user.id]
      );
    }
    res.json({ user_id: userId, month, target: commercial || null, residential_target: residential || null });
  } catch (err) {
    sendError(res, err, "Failed to save the target");
  }
});

// ---------------------------------------------------------------------------
// GET /api/crm/targets/history?userId=102&months=6
//   -> { months: [{ month, target, achieved, converted }], lifetime: { achieved, converted, since } }
// One sales person's achievement: the last few months (oldest first, this month last) against
// their targets, and everything they have converted so far. The sales manager / admin may read
// anyone's; everyone else only their own.
// ---------------------------------------------------------------------------
router.get("/targets/history", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const userId = parseId(req.query.userId) ?? Number(req.user.id);
    if (userId !== Number(req.user.id) && !canSetTargets(req)) throw new HttpError(403, "You cannot view this person's achievement");
    const count = Math.min(24, Math.max(1, Number(req.query.months) || 6));
    const [y, m] = thisMonth().split("-").map(Number);
    const months = [];
    for (let i = count - 1; i >= 0; i -= 1) {
      const d = new Date(y, m - 1 - i, 1);
      months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
    const [targets] = await pool.query(
      "SELECT month, target_amount FROM crm_sales_targets WHERE user_id = ? AND month IN (?)",
      [userId, months]
    );
    const [won] = await pool.query(
      `SELECT DATE_FORMAT(w.converted_at, '%Y-%m') AS month, COUNT(*) AS converted, COALESCE(SUM(w.value), 0) AS achieved
         FROM (${CONVERTED_LEADS_SQL}) w
        WHERE w.user_id = ? AND DATE_FORMAT(w.converted_at, '%Y-%m') IN (?)
        GROUP BY DATE_FORMAT(w.converted_at, '%Y-%m')`,
      [userId, months]
    );
    const [[life]] = await pool.query(
      `SELECT COUNT(*) AS converted, COALESCE(SUM(w.value), 0) AS achieved, MIN(w.converted_at) AS since
         FROM (${CONVERTED_LEADS_SQL}) w WHERE w.user_id = ?`,
      [userId]
    );
    const targetOf = new Map(targets.map((t) => [t.month, targetValue(t.target_amount)]));
    const wonOf = new Map(won.map((w) => [w.month, w]));
    res.json({
      user_id: userId,
      months: months.map((month) => ({
        month,
        target: targetOf.get(month) ?? null,
        achieved: Number(wonOf.get(month)?.achieved || 0),
        converted: Number(wonOf.get(month)?.converted || 0),
      })),
      lifetime: { achieved: Number(life.achieved || 0), converted: Number(life.converted || 0), since: life.since || null },
    });
  } catch (err) {
    sendError(res, err, "Failed to load the achievement");
  }
});

// ---------------------------------------------------------------------------
// GET /api/crm/reports/leads-export?from=&to=&employeeId=102     -> one person's leads (.xlsx)
// GET /api/crm/reports/leads-export?from=&to=&scope=team          -> the whole visible team (.xlsx)
//
// Commercial leads ADDED in the period, with their current status, follow-ups, visits, quotations
// and history (services/crmLeadsReport.service.js). One person: same access as the report above
// (yourself, or someone in your team). Team: needs VIEW_TEAM_LEADS / MANAGE_LEADS / VIEW_ALL_LEADS.
// ---------------------------------------------------------------------------
router.get("/reports/leads-export", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const { from, to } = reportPeriod(req);
    const label = from <= "2020-01-01" ? `All time (to ${to})` : from === to ? from : `${from} to ${to}`;
    let subject;
    if (req.query.scope === "team") {
      const manager = req.user.role === "admin" || ["VIEW_TEAM_LEADS", "MANAGE_LEADS", "VIEW_ALL_LEADS"].some((p) => hasPerm(req, p));
      if (!manager) throw new HttpError(403, "You cannot download the team's leads");
      const visibleIds = await resolveVisibleUserIds(pool, req);
      const where = ["u.is_active = 1", "p.name = 'CRM_VIEW_LEAD'"];
      const params = [];
      if (visibleIds !== null) {
        where.push("u.id IN (?)");
        params.push(visibleIds);
      }
      const [team] = await pool.query(
        `SELECT DISTINCT u.id, u.name, r.name AS role
           FROM users u JOIN roles r ON r.id = u.role_id
           JOIN role_permissions rp ON rp.role_id = r.id JOIN permissions p ON p.id = rp.permission_id
          WHERE ${where.join(" AND ")} ORDER BY u.name`,
        params
      );
      subject = { title: "Whole team", people: visibleIds === null ? null : visibleIds, perPerson: team };
    } else {
      const employeeId = await reportSubject(req);
      const [[user]] = await pool.query("SELECT name FROM users WHERE id = ?", [employeeId]);
      if (!user) throw new HttpError(404, "Person not found");
      subject = { title: user.name, people: [employeeId], perPerson: null };
    }

    const { buffer } = await buildLeadsReport(pool, { subject, period: { from, to, label } });
    const safe = subject.title.replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "-") || "leads";
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="Lead-Report-${safe}-${from}-to-${to}.xlsx"`);
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    res.send(buffer);
  } catch (err) {
    sendError(res, err, "Failed to build the lead report");
  }
});

module.exports = router;
