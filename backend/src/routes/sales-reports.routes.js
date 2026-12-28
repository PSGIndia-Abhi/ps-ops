// Reports > Sales Executive (Admin panel). Read-only.
//
// GET /api/reports/sales?month=YYYY-MM[&user_id=][&format=xlsx]
//   summary    - the month's totals: leads generated, genuine leads, meetings scheduled, visits
//                completed, quotations sent (count, value), conversions (count, value), leads lost,
//                follow-ups (due, done, overdue), target and achievement.
//   executives - the same per Sales Executive, plus their open pipeline today by stage.
//   meetings / quotations / conversions / lost - the records behind the numbers.
//
// The numbers follow the CRM's own Sales Performance report (crm-lead-reports.routes.js): leads
// generated = commercial leads they created; genuine = leads they marked GENUINE; converted = the
// lead's sales person (else who converted it), valued at the closure amount, else the latest
// quotation; targets from crm_sales_targets (YYYY-MM).
//
// Access: admin (all) and admin assistant (Sales Executives of their branch), like the other reports.

const express = require("express");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const { sendReportWorkbook, fmtDate, fmtDateTime, label } = require("../utils/reportExcel");
const { reportPeriod } = require("../utils/reportPeriod");

const router = express.Router();
// Admin only (the admin assistant sees just the Technician and Supervisor reports).
const ALLOWED = ["admin"];
// The Tender Executive also works leads as a Sales Executive, so they are on this report too.
const EXEC_ROLES = ["Sales Executive", "Tender Executive"];
const MINE_ROLES = [...EXEC_ROLES, "sales"]; // see their own report in Lead Management > My report
const CLOSED_STAGES = ["WON", "CONVERTED", "NOT_GENUINE", "LOST", "CANCELLED"];

const todayIst = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const num = (v) => Number(v || 0);
const round2 = (v) => Math.round(num(v) * 100) / 100;

// Same rules as crm-lead-reports.routes.js (kept in step with it).
const { notExistingCustomerSql } = require("../utils/crmLeadManagement");
const LEAD_VALUE_SQL = `COALESCE(NULLIF(l.amount, 0), (SELECT q.total_amount FROM crm_lead_quotations q
  WHERE q.lead_id = l.id AND q.status <> 'CANCELLED' ORDER BY q.sent_at DESC, q.created_at DESC LIMIT 1), 0)`;
const CONVERTED_LEADS_SQL = `SELECT c.lead_id, COALESCE(l.assigned_sales_employee_id, c.converted_by) AS user_id,
    MAX(c.converted_at) AS converted_at, MAX(${LEAD_VALUE_SQL}) AS value, MAX(c.contract_type) AS contract_type
  FROM crm_lead_conversions c JOIN crm_leads l ON l.id = c.lead_id
  WHERE c.is_existing_customer = 0
  GROUP BY c.lead_id, COALESCE(l.assigned_sales_employee_id, c.converted_by)`;
const LEAD_NAME_SQL = "COALESCE(NULLIF(l.company_name, ''), NULLIF(l.customer_name, ''), l.lead_number)";

async function access(req, res) {
  const role = req.user?.role_name || req.user?.role;
  // The executive's own report (their panel's "My report"): only their own figures.
  if (MINE_ROLES.includes(role)) {
    const [[me]] = await pool.query("SELECT id, name FROM users WHERE id = ?", [req.user.id]);
    return { branchId: null, mine: { id: Number(req.user.id), name: String(me?.name || "Me").trim() } };
  }
  if (!ALLOWED.includes(role)) {
    res.status(403).json({ error: "This report is for admin" });
    return null;
  }
  if (role === "admin") return { branchId: null };
  const [[me]] = await pool.query("SELECT branch_id FROM users WHERE id = ?", [req.user.id]);
  if (!me?.branch_id) {
    res.status(403).json({ error: "Branch not assigned" });
    return null;
  }
  return { branchId: me.branch_id };
}

async function executivesFor(branchId) {
  const [rows] = await pool.query(
    `SELECT u.id, u.name FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.name IN (?) AND COALESCE(u.is_active, 1) = 1 ${branchId ? "AND u.branch_id = ?" : ""}
      ORDER BY u.name`,
    branchId ? [EXEC_ROLES, branchId] : [EXEC_ROLES]
  );
  return rows.map((r) => ({ id: Number(r.id), name: String(r.name || "").trim() }));
}

/** { userId: number } from a "SELECT user_id, COUNT(*) n ... GROUP BY user_id" style query. */
async function countBy(sql, params, valueKey = "n") {
  const [rows] = await pool.query(sql, params);
  const out = new Map();
  for (const r of rows) out.set(Number(r.user_id), r);
  return { get: (id, key = valueKey) => num(out.get(Number(id))?.[key]) };
}

router.get("/sales", auth, async (req, res) => {
  try {
    const scope = await access(req, res);
    if (!scope) return;
    const period = reportPeriod(req.query);
    const { start, next, month } = period;
    const today = todayIst();

    const people = scope.mine ? [] : await executivesFor(scope.branchId);
    const pick = Number(req.query.user_id);
    let person = scope.mine || null;
    if (pick && !scope.mine) {
      person = people.find((p) => p.id === pick) || null;
      if (!person) return res.status(404).json({ error: "That sales executive was not found" });
    }
    const team = person ? [person] : people;
    const ids = team.length ? team.map((p) => p.id) : [0];
    const R = [start, next, ids];

    // ---- per executive counts (same rules as the CRM Sales Performance report) ----
    const generated = await countBy(
      `SELECT l.created_by_user_id AS user_id, COUNT(*) AS n FROM crm_leads l
        WHERE l.lead_type = 'commercial' AND l.created_at >= ? AND l.created_at < ? AND l.created_by_user_id IN (?) AND ${notExistingCustomerSql("l")}
        GROUP BY l.created_by_user_id`, R);
    const genuine = await countBy(
      `SELECT changed_by AS user_id, COUNT(DISTINCT lead_id) AS n FROM crm_lead_history
        WHERE action = 'QUALIFY' AND note LIKE 'Marked GENUINE%' AND changed_at >= ? AND changed_at < ? AND changed_by IN (?) GROUP BY changed_by`, R);
    const meetings = await countBy(
      `SELECT sales_employee_id AS user_id, COUNT(*) AS n FROM crm_lead_meetings
        WHERE created_at >= ? AND created_at < ? AND sales_employee_id IN (?) GROUP BY sales_employee_id`, R);
    const visits = await countBy(
      `SELECT sales_employee_id AS user_id, COUNT(*) AS n FROM crm_lead_meetings
        WHERE status = 'COMPLETED' AND COALESCE(check_out_at, updated_at) >= ? AND COALESCE(check_out_at, updated_at) < ? AND sales_employee_id IN (?) GROUP BY sales_employee_id`, R);
    const quotes = await countBy(
      `SELECT created_by AS user_id, COUNT(*) AS n, COALESCE(SUM(total_amount), 0) AS v FROM crm_lead_quotations
        WHERE status <> 'CANCELLED' AND sent_at >= ? AND sent_at < ? AND created_by IN (?) GROUP BY created_by`, R);
    const won = await countBy(
      `SELECT w.user_id, COUNT(*) AS n, COALESCE(SUM(w.value), 0) AS v FROM (${CONVERTED_LEADS_SQL}) w
        WHERE w.converted_at >= ? AND w.converted_at < ? AND w.user_id IN (?) GROUP BY w.user_id`, R);
    const lost = await countBy(
      `SELECT changed_by AS user_id, COUNT(DISTINCT lead_id) AS n FROM crm_lead_history
        WHERE action = 'MARK_LOST' AND changed_at >= ? AND changed_at < ? AND changed_by IN (?) GROUP BY changed_by`, R);
    const follow = await countBy(
      `SELECT assigned_to AS user_id, COUNT(*) AS n,
              SUM(status = 'COMPLETED') AS done,
              SUM(status <> 'COMPLETED' AND due_date < ?) AS overdue
         FROM work_tasks
        WHERE source_module = 'LEAD' AND task_type = 'LEAD_FOLLOW_UP' AND due_date >= ? AND due_date < ? AND assigned_to IN (?)
        GROUP BY assigned_to`, [today, start, next, ids]);
    // Targets are set per month: a date range counts the targets of every month it touches.
    const [targetRows] = await pool.query(
      "SELECT user_id, SUM(target_amount) AS target_amount FROM crm_sales_targets WHERE month IN (?) AND user_id IN (?) GROUP BY user_id",
      [period.months, ids]
    );
    const targetOf = new Map(targetRows.map((t) => [Number(t.user_id), num(t.target_amount)]));

    // Open pipeline today (not limited to the month): leads they own by stage.
    const [pipeRows] = await pool.query(
      `SELECT COALESCE(assigned_sales_employee_id, created_by_user_id) AS user_id, COALESCE(NULLIF(pipeline_stage, ''), 'NEW') AS stage, COUNT(*) AS n
         FROM crm_leads
        WHERE lead_type = 'commercial' AND COALESCE(NULLIF(pipeline_stage, ''), 'NEW') NOT IN (?)
          AND COALESCE(assigned_sales_employee_id, created_by_user_id) IN (?)
        GROUP BY user_id, stage`,
      [CLOSED_STAGES, ids]
    );

    const executives = team.map((p) => {
      const target = targetOf.has(p.id) ? targetOf.get(p.id) : null;
      const achieved = round2(won.get(p.id, "v"));
      const pipeline = {};
      for (const r of pipeRows.filter((x) => Number(x.user_id) === p.id)) pipeline[r.stage] = num(r.n);
      return {
        id: p.id,
        name: p.name,
        leads_generated: generated.get(p.id),
        genuine: genuine.get(p.id),
        meetings_scheduled: meetings.get(p.id),
        visits_completed: visits.get(p.id),
        quotations: quotes.get(p.id),
        quotation_value: round2(quotes.get(p.id, "v")),
        converted: won.get(p.id),
        converted_value: achieved,
        lost: lost.get(p.id),
        followups_due: follow.get(p.id),
        followups_done: follow.get(p.id, "done"),
        followups_overdue: follow.get(p.id, "overdue"),
        target,
        achievement: target ? Math.round((achieved * 100) / target) : null,
        open_leads: Object.values(pipeline).reduce((t, n) => t + n, 0),
        pipeline,
      };
    }).sort((a, b) => b.converted_value - a.converted_value || b.converted - a.converted || a.name.localeCompare(b.name));

    // ---- Funnel: ONE group of leads - the commercial leads created this month by these executives -
    // and how many of THOSE have, so far, been marked genuine, had a meeting, got a quotation and been
    // won. Every step is out of the same leads, so it can never pass 100%. (The activity counts above
    // are different: e.g. quotations sent this month are mostly for leads from earlier months.)
    const [[funnel]] = await pool.query(
      `SELECT COUNT(*) AS leads,
              SUM(EXISTS (SELECT 1 FROM crm_lead_history h WHERE h.lead_id = l.id AND h.action = 'QUALIFY' AND h.note LIKE 'Marked GENUINE%')) AS genuine,
              SUM(EXISTS (SELECT 1 FROM crm_lead_meetings m WHERE m.lead_id = l.id)) AS met,
              SUM(EXISTS (SELECT 1 FROM crm_lead_quotations q WHERE q.lead_id = l.id AND q.status <> 'CANCELLED')) AS quoted,
              SUM(EXISTS (SELECT 1 FROM crm_lead_conversions c WHERE c.lead_id = l.id)) AS won
         FROM crm_leads l
        WHERE l.lead_type = 'commercial' AND l.created_at >= ? AND l.created_at < ? AND l.created_by_user_id IN (?) AND ${notExistingCustomerSql("l")}`,
      R
    );
    // Quote win rate: of the quotations sent this month, how many are for leads that have been converted.
    const [[quoteWin]] = await pool.query(
      `SELECT COUNT(*) AS sent, SUM(EXISTS (SELECT 1 FROM crm_lead_conversions c WHERE c.lead_id = q.lead_id AND c.is_existing_customer = 0)) AS won
         FROM crm_lead_quotations q
        WHERE q.status <> 'CANCELLED' AND q.sent_at >= ? AND q.sent_at < ? AND q.created_by IN (?)`,
      R
    );

    const sum = (k) => executives.reduce((t, e) => t + num(e[k]), 0);
    const targetTotal = executives.reduce((t, e) => t + (e.target || 0), 0);
    const summary = {
      executives: executives.length,
      leads_generated: sum("leads_generated"),
      genuine: sum("genuine"),
      meetings_scheduled: sum("meetings_scheduled"),
      visits_completed: sum("visits_completed"),
      quotations: sum("quotations"),
      quotation_value: round2(sum("quotation_value")),
      converted: sum("converted"),
      converted_value: round2(sum("converted_value")),
      lost: sum("lost"),
      followups_due: sum("followups_due"),
      followups_done: sum("followups_done"),
      followups_overdue: sum("followups_overdue"),
      open_leads: sum("open_leads"),
      target: targetTotal || null,
      achievement: targetTotal ? Math.round((sum("converted_value") * 100) / targetTotal) : null,
      // of this month's quotations, the share whose lead has been converted
      win_rate: num(quoteWin.sent) ? Math.round((num(quoteWin.won) * 100) / num(quoteWin.sent)) : null,
      quotes_won: num(quoteWin.won),
    };
    const funnelOut = {
      leads: num(funnel.leads),
      genuine: num(funnel.genuine),
      met: num(funnel.met),
      quoted: num(funnel.quoted),
      won: num(funnel.won),
    };
    const pipelineTotals = {};
    for (const e of executives) for (const [k, n] of Object.entries(e.pipeline)) pipelineTotals[k] = (pipelineTotals[k] || 0) + n;

    // ---- the records behind the numbers ----
    const [meetingList] = await pool.query(
      `SELECT m.id, m.scheduled_at, m.meeting_type, m.status, m.check_in_at, m.outcome_notes, m.meeting_address,
              u.name AS executive, l.lead_number, ${LEAD_NAME_SQL} AS lead_name, l.location
         FROM crm_lead_meetings m
         JOIN crm_leads l ON l.id = m.lead_id
         LEFT JOIN users u ON u.id = m.sales_employee_id
        WHERE m.created_at >= ? AND m.created_at < ? AND m.sales_employee_id IN (?)
        ORDER BY m.scheduled_at DESC LIMIT 500`, R);
    const [quoteList] = await pool.query(
      `SELECT q.id, q.quotation_number, q.sent_at, q.total_amount, q.status, q.responded_at,
              u.name AS executive, l.lead_number, ${LEAD_NAME_SQL} AS lead_name, l.pipeline_stage
         FROM crm_lead_quotations q
         JOIN crm_leads l ON l.id = q.lead_id
         LEFT JOIN users u ON u.id = q.created_by
        WHERE q.status <> 'CANCELLED' AND q.sent_at >= ? AND q.sent_at < ? AND q.created_by IN (?)
        ORDER BY q.sent_at DESC LIMIT 500`, R);
    const [wonList] = await pool.query(
      `SELECT w.lead_id, w.converted_at, w.value, w.contract_type, u.name AS executive,
              l.lead_number, ${LEAD_NAME_SQL} AS lead_name, l.service_name, l.location
         FROM (${CONVERTED_LEADS_SQL}) w
         JOIN crm_leads l ON l.id = w.lead_id
         LEFT JOIN users u ON u.id = w.user_id
        WHERE w.converted_at >= ? AND w.converted_at < ? AND w.user_id IN (?)
        ORDER BY w.converted_at DESC LIMIT 500`, R);
    const [lostList] = await pool.query(
      `SELECT h.lead_id, MAX(h.changed_at) AS lost_at, MAX(h.note) AS note, u.name AS executive,
              l.lead_number, ${LEAD_NAME_SQL} AS lead_name, l.competitor_name
         FROM crm_lead_history h
         JOIN crm_leads l ON l.id = h.lead_id
         LEFT JOIN users u ON u.id = h.changed_by
        WHERE h.action = 'MARK_LOST' AND h.changed_at >= ? AND h.changed_at < ? AND h.changed_by IN (?)
        GROUP BY h.lead_id, u.name, l.lead_number, lead_name, l.competitor_name
        ORDER BY lost_at DESC LIMIT 500`, R);

    const clean = (s) => String(s || "").trim();
    const payload = {
      month,
      from: period.from,
      to: period.to,
      period: period.label,
      file_label: period.fileLabel,
      as_of: today,
      person,
      people,
      summary,
      funnel: funnelOut,
      pipeline: pipelineTotals,
      executives,
      meetings: meetingList.map((m) => ({ ...m, lead_name: clean(m.lead_name) })),
      quotations: quoteList.map((q) => ({ ...q, total_amount: round2(q.total_amount), lead_name: clean(q.lead_name) })),
      conversions: wonList.map((w) => ({ ...w, value: round2(w.value), lead_name: clean(w.lead_name) })),
      lost: lostList.map((x) => ({ ...x, lead_name: clean(x.lead_name) })),
    };
    if (["xlsx", "pdf"].includes(req.query.format)) return sendSalesExcel(res, payload, req.query.sheet);
    res.json(payload);
  } catch (err) {
    console.error("Sales report error:", err);
    res.status(500).json({ error: "Failed to load the sales report" });
  }
});

function sendSalesExcel(res, d, only = null) {
  const s = d.summary;
  const who = d.person ? ` - ${d.person.name.replace(/[\\/:*?"<>|]/g, "")}` : "";
  return sendReportWorkbook(res, `Sales Executive report ${d.file_label}${who}.xlsx`, [
    {
      name: "Summary",
      columns: [{ header: "Figure", key: "k", width: 30 }, { header: "Value", key: "v", width: 18 }],
      rows: [
        { k: "Period", v: d.period },
        { k: "Sales executive", v: d.person ? d.person.name : "All sales executives" },
        { k: "Leads generated", v: s.leads_generated },
        { k: "Genuine leads", v: s.genuine },
        { k: "Follow-ups scheduled", v: s.meetings_scheduled },
        { k: "Visits completed", v: s.visits_completed },
        { k: "Quotations sent", v: s.quotations },
        { k: "Quotation value", v: s.quotation_value },
        { k: "Converted", v: s.converted },
        { k: "Converted value", v: s.converted_value },
        { k: "Lost", v: s.lost },
        { k: "Follow-ups due / done / overdue", v: `${s.followups_due} / ${s.followups_done} / ${s.followups_overdue}` },
        { k: "Target", v: s.target ?? "" },
        { k: "Achievement %", v: s.achievement ?? "" },
        { k: "Open leads today", v: s.open_leads },
        { k: "Quotations sent whose lead was won", v: `${s.quotes_won} of ${s.quotations}${s.win_rate === null ? "" : ` (${s.win_rate}%)`}` },
        { k: "Leads created in the period - marked genuine", v: `${d.funnel.genuine} of ${d.funnel.leads}` },
        { k: "Leads created in the period - had a follow-up", v: `${d.funnel.met} of ${d.funnel.leads}` },
        { k: "Leads created in the period - got a quotation", v: `${d.funnel.quoted} of ${d.funnel.leads}` },
        { k: "Leads created in the period - won", v: `${d.funnel.won} of ${d.funnel.leads}` },
      ],
    },
    {
      name: "By executive",
      columns: [
        { header: "Sales executive", key: "name", width: 24 }, { header: "Leads", key: "leads_generated", width: 8 },
        { header: "Genuine", key: "genuine", width: 9 }, { header: "Follow-ups", key: "meetings_scheduled", width: 10 },
        { header: "Visits done", key: "visits_completed", width: 11 }, { header: "Quotations", key: "quotations", width: 11 },
        { header: "Quotation value", key: "quotation_value", width: 15 }, { header: "Converted", key: "converted", width: 10 },
        { header: "Converted value", key: "converted_value", width: 15 }, { header: "Lost", key: "lost", width: 7 },
        { header: "Follow-ups due", key: "followups_due", width: 13 }, { header: "Follow-ups overdue", key: "followups_overdue", width: 17 },
        { header: "Target", key: "target", width: 12 }, { header: "Achievement %", key: "achievement", width: 14 },
        { header: "Open leads", key: "open_leads", width: 11 },
      ],
      rows: d.executives.map((e) => ({ ...e, target: e.target ?? "", achievement: e.achievement ?? "" })),
    },
    {
      name: "Follow-ups",
      columns: [
        { header: "Scheduled", key: "at", width: 20 }, { header: "Sales executive", key: "executive", width: 20 },
        { header: "Lead", key: "lead", width: 14 }, { header: "Customer", key: "lead_name", width: 30 },
        { header: "Type", key: "type", width: 16 }, { header: "Status", key: "status", width: 12 },
        { header: "Checked in", key: "checkin", width: 20 }, { header: "Outcome", key: "outcome", width: 40 },
      ],
      rows: d.meetings.map((m) => ({ at: fmtDateTime(m.scheduled_at), executive: m.executive, lead: m.lead_number, lead_name: m.lead_name,
        type: label(m.meeting_type), status: label(m.status), checkin: fmtDateTime(m.check_in_at), outcome: m.outcome_notes || "" })),
    },
    {
      name: "Quotations",
      columns: [
        { header: "Quotation", key: "quotation_number", width: 16 }, { header: "Sent", key: "sent", width: 14 },
        { header: "Sales executive", key: "executive", width: 20 }, { header: "Lead", key: "lead_number", width: 14 },
        { header: "Customer", key: "lead_name", width: 30 }, { header: "Amount", key: "total_amount", width: 14 },
        { header: "Lead stage", key: "stage", width: 18 },
      ],
      rows: d.quotations.map((q) => ({ ...q, sent: fmtDate(q.sent_at), stage: label(q.pipeline_stage) })),
    },
    {
      name: "Conversions",
      columns: [
        { header: "Converted", key: "at", width: 14 }, { header: "Sales executive", key: "executive", width: 20 },
        { header: "Lead", key: "lead_number", width: 14 }, { header: "Customer", key: "lead_name", width: 30 },
        { header: "Service", key: "service_name", width: 24 }, { header: "Contract", key: "contract", width: 11 },
        { header: "Value", key: "value", width: 14 },
      ],
      rows: d.conversions.map((w) => ({ ...w, at: fmtDate(w.converted_at), contract: w.contract_type === "ONE_TIME" ? "One time" : w.contract_type || "" })),
    },
    {
      name: "Lost",
      columns: [
        { header: "Lost on", key: "at", width: 14 }, { header: "Sales executive", key: "executive", width: 20 },
        { header: "Lead", key: "lead_number", width: 14 }, { header: "Customer", key: "lead_name", width: 30 },
        { header: "Competitor", key: "competitor_name", width: 20 }, { header: "Note", key: "note", width: 40 },
      ],
      rows: d.lost.map((x) => ({ ...x, at: fmtDate(x.lost_at), competitor_name: x.competitor_name || "", note: x.note || "" })),
    },
  ], only);
}

module.exports = router;
