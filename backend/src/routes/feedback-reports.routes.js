// Reports > Feedback Module (Admin panel). Read-only.
//
// GET /api/reports/feedback?from=YYYY-MM-DD&to=YYYY-MM-DD (or ?month=YYYY-MM)  - "the month" below = the period
//   summary    - calls scheduled in the month (by due date), done, pending, overdue, not answered,
//                wrong number, forms sent / received, results (good / issue / no response),
//                call attempts, satisfaction % and complaints raised / closed.
//   collectors - the same per feedback collector (calls without a collector: "Not assigned").
//   calls      - every call due in the month: customer, outlet, due date, collector, status,
//                result, attempts, last attempt, done by / at.
//   complaints - complaints raised in the month: number, customer, outlet, service, technician,
//                priority, action, status, raised by / at, closed at.
//
// Access: admin (all branches) and admin assistant (own branch), like the other reports.

const express = require("express");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const { sendReportWorkbook, fmtDate, fmtDateTime, label } = require("../utils/reportExcel");
const { reportPeriod } = require("../utils/reportPeriod");

const router = express.Router();
// Admin only (the admin assistant sees just the Technician and Supervisor reports).
const ALLOWED = ["admin"];

const todayIst = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

// Admin: everything. Admin assistant: own branch. A feedback collector (FEEDBACK_COLLECT): only
// their own calls (assigned to them or done by them), their answers and the tickets they raised.
async function access(req, res) {
  const role = req.user?.role_name || req.user?.role;
  if (!ALLOWED.includes(role)) {
    const perms = req.user?.permissions || [];
    if (role === "feedback_collector" || perms.includes("FEEDBACK_COLLECT")) return { branchId: null, mine: req.user.id };
    res.status(403).json({ error: "This report is for admin and feedback collectors" });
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

const NOT_DONE = ["TO_CALL", "NOT_ANSWERED", "WRONG_NUMBER", "FORM_SENT", "FORM_RECEIVED"];

// Only users whose ROLE is feedback collector count as collectors. Service Coordinators and
// Operations Managers also hold FEEDBACK_* permissions, but they are the next level that resolves
// tickets - they are not listed as collectors.
const COLLECTOR_ROLE = "feedback_collector";

/** The feedback collectors the viewer may pick (admin: all; admin assistant: their branch). */
async function collectorsFor(branchId) {
  const [rows] = await pool.query(
    `SELECT u.id, u.name
       FROM users u
       JOIN roles r ON r.id = u.role_id
      WHERE r.name = ? AND COALESCE(u.is_active, 1) = 1
        ${branchId ? "AND u.branch_id = ?" : ""}
      ORDER BY u.name`,
    branchId ? [COLLECTOR_ROLE, branchId] : [COLLECTOR_ROLE]
  );
  return rows.map((r) => ({ id: r.id, name: String(r.name || "").trim() }));
}

/** Ids of every user with the feedback collector role (active or not). */
async function collectorIds() {
  const [rows] = await pool.query("SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = ?", [COLLECTOR_ROLE]);
  return new Set(rows.map((r) => String(r.id)));
}

router.get("/feedback", auth, async (req, res) => {
  try {
    const scope = await access(req, res);
    if (!scope) return;
    const period = reportPeriod(req.query);
    const { start, next, month } = period;
    const today = todayIst();
    const branchSql = scope.branchId ? " AND s.branch_id = ?" : "";
    const branchArg = scope.branchId ? [scope.branchId] : [];
    // Admin / admin assistant: everyone (default) or one collector (?user_id=) - the same rows
    // that collector sees in their own report.
    const people = scope.mine ? [] : await collectorsFor(scope.branchId);
    const pick = Number(req.query.user_id);
    let person = null;
    if (!scope.mine && pick) {
      person = people.find((p) => p.id === pick) || null;
      if (!person) return res.status(404).json({ error: "That collector was not found" });
    }
    const me = scope.mine || (person ? person.id : null);
    const mineCalls = me ? " AND (r.collector_user_id = ? OR r.done_by = ?)" : "";
    const mineAnswers = me ? " AND (r.collector_user_id = ? OR fs.collected_by_user_id = ?)" : "";
    const mineTickets = me ? " AND (t.raised_by = ? OR r.collector_user_id = ?)" : "";
    const meArgs = me ? [me, me] : [];

    // Calls due in the month, with their attempts.
    const [calls] = await pool.query(
      `SELECT r.id, r.status, r.result, DATE_FORMAT(r.due_date, '%Y-%m-%d') AS due_date,
              r.collector_user_id, cu.name AS collector, du.name AS done_by, r.done_at,
              COALESCE(NULLIF(c.display_name, ''), c.name, TRIM(g.name)) AS customer, COALESCE(s.name, 'Group head') AS site,
              (SELECT COUNT(*) FROM feedback_call_attempts a WHERE a.request_id = r.id) AS attempts,
              (SELECT MAX(a.called_at) FROM feedback_call_attempts a WHERE a.request_id = r.id) AS last_call_at
         FROM feedback_requests r
         LEFT JOIN companies c ON c.is_active = 1 AND c.id = r.company_id
         LEFT JOIN sites s ON s.is_active = 1 AND s.id = r.site_id
         LEFT JOIN group_name g ON g.id = r.group_id
         LEFT JOIN users cu ON cu.id = r.collector_user_id
         LEFT JOIN users du ON du.id = r.done_by
        WHERE IF(r.site_id IS NULL, g.id IS NOT NULL, s.id IS NOT NULL AND c.id IS NOT NULL)
          AND r.due_date >= ? AND r.due_date < ?${branchSql}${mineCalls}
        ORDER BY r.due_date, customer, site`,
      [start, next, ...branchArg, ...meArgs]
    );

    // Answers given in the month (satisfaction = share of answers not marked bad).
    const [answers] = await pool.query(
      `SELECT r.collector_user_id, SUM(fr.is_bad = 0) AS good, COUNT(*) AS total
         FROM feedback_responses fr
         JOIN feedback_submissions fs ON fs.id = fr.submission_id
         JOIN feedback_requests r ON r.id = fs.request_id
         LEFT JOIN sites s ON s.is_active = 1 AND s.id = r.site_id
        WHERE (r.site_id IS NULL OR s.id IS NOT NULL)
          AND fs.submitted_at >= ? AND fs.submitted_at < ?${branchSql}${mineAnswers}
        GROUP BY r.collector_user_id`,
      [start, next, ...branchArg, ...meArgs]
    );

    // Complaints raised in the month.
    const [complaints] = await pool.query(
      `SELECT t.id, COALESCE(t.ticket_number, CONCAT('#', t.seq)) AS ticket, t.status, t.priority, t.action,
              t.service_label, t.issue_summary, t.created_at, t.closed_at,
              COALESCE(NULLIF(c.display_name, ''), c.name, TRIM(g.name)) AS customer, COALESCE(s.name, 'Group head') AS site,
              tu.name AS technician, ru.name AS raised_by, r.collector_user_id
         FROM feedback_tickets t
         JOIN feedback_requests r ON r.id = t.request_id
         LEFT JOIN companies c ON c.is_active = 1 AND c.id = t.company_id
         LEFT JOIN sites s ON s.is_active = 1 AND s.id = t.site_id
         LEFT JOIN group_name g ON g.id = t.group_id
         LEFT JOIN users tu ON tu.id = t.technician_user_id
         LEFT JOIN users ru ON ru.id = t.raised_by
        WHERE IF(t.site_id IS NULL, g.id IS NOT NULL, s.id IS NOT NULL AND c.id IS NOT NULL)
          AND t.created_at >= ? AND t.created_at < ?${branchSql}${mineTickets}
        ORDER BY t.created_at DESC`,
      [start, next, ...branchArg, ...meArgs]
    );

    // Departments the tickets were sent to (one ticket part per department: Operations, Accounts,
    // Sales …), each with its own status. Department names come from Masters (org units).
    const ticketIds = complaints.map((t) => t.id);
    let parts = [];
    if (ticketIds.length) {
      [parts] = await pool.query(
        `SELECT p.ticket_id, p.kind, p.status, p.priority, p.created_at, p.done_at, du.name AS done_by,
                COALESCE(o.name, p.kind) AS department
           FROM feedback_ticket_parts p
           LEFT JOIN feedback_departments d ON d.kind = p.kind
           LEFT JOIN org_units o ON o.id = d.org_unit_id
           LEFT JOIN users du ON du.id = p.done_by
          WHERE p.ticket_id IN (?)
          ORDER BY p.created_at`,
        [ticketIds]
      );
    }
    const days = (a, b) => (a && b ? Math.max((new Date(b) - new Date(a)) / 86400000, 0) : null);
    const avg = (list) => (list.length ? Math.round((list.reduce((t, x) => t + x, 0) / list.length) * 10) / 10 : null);
    const deptMap = new Map();
    for (const p of parts) {
      if (!deptMap.has(p.kind)) deptMap.set(p.kind, { kind: p.kind, name: p.department, parts: [] });
      deptMap.get(p.kind).parts.push(p);
    }
    const departments = [...deptMap.values()]
      .map((d) => {
        const done = d.parts.filter((p) => p.status === "DONE");
        return {
          kind: d.kind,
          name: d.name,
          sent: d.parts.length,
          pending: d.parts.length - done.length,
          done: done.length,
          avg_days_to_close: avg(done.map((p) => days(p.created_at, p.done_at)).filter((x) => x !== null)),
        };
      })
      .sort((a, b) => b.sent - a.sent || a.name.localeCompare(b.name));
    const deptsOf = (ticketId) => parts.filter((p) => p.ticket_id === ticketId)
      .map((p) => ({ kind: p.kind, name: p.department, status: p.status, done_by: p.done_by || null, done_at: p.done_at || null }));
    const closedDays = complaints.filter((t) => t.status === "CLOSED").map((t) => days(t.created_at, t.closed_at)).filter((x) => x !== null);

    const isOverdue = (c) => NOT_DONE.includes(c.status) && c.due_date < today;
    const tally = (list, ans = [], comp = []) => {
      const good = ans.reduce((t, a) => t + Number(a.good || 0), 0);
      const total = ans.reduce((t, a) => t + Number(a.total || 0), 0);
      return {
        scheduled: list.length,
        done: list.filter((c) => c.status === "DONE").length,
        pending: list.filter((c) => NOT_DONE.includes(c.status) && c.due_date >= today).length,
        overdue: list.filter(isOverdue).length,
        not_answered: list.filter((c) => c.status === "NOT_ANSWERED").length,
        wrong_number: list.filter((c) => c.status === "WRONG_NUMBER").length,
        form_sent: list.filter((c) => c.status === "FORM_SENT").length,
        form_received: list.filter((c) => c.status === "FORM_RECEIVED").length,
        good: list.filter((c) => c.result === "GOOD").length,
        issue: list.filter((c) => c.result === "ISSUE").length,
        no_response: list.filter((c) => c.result === "NO_RESPONSE").length,
        attempts: list.reduce((t, c) => t + Number(c.attempts || 0), 0),
        satisfaction: total ? Math.round((good * 100) / total) : null,
        complaints: comp.length,
        complaints_open: comp.filter((t) => t.status !== "CLOSED").length,
        complaints_closed: comp.filter((t) => t.status === "CLOSED").length,
      };
    };

    // Per collector. Calls with nobody assigned: "Not assigned". Calls assigned to someone who is
    // not a feedback collector (e.g. a coordinator): "Other staff".
    const collectorSet = await collectorIds();
    const keyOf = (id) => (id === null || id === undefined ? "none" : collectorSet.has(String(id)) ? String(id) : "other");
    const groups = new Map();
    for (const c of calls) {
      const k = keyOf(c.collector_user_id);
      if (!groups.has(k)) {
        groups.set(k, k === "none" ? { id: null, name: "Not assigned", calls: [] }
          : k === "other" ? { id: "other", name: "Other staff", calls: [] }
            : { id: c.collector_user_id, name: c.collector, calls: [] });
      }
      groups.get(k).calls.push(c);
    }
    const collectors = [...groups.entries()]
      .map(([k, g]) => ({
        id: g.id,
        name: g.name,
        ...tally(
          g.calls,
          answers.filter((a) => keyOf(a.collector_user_id) === k),
          complaints.filter((t) => keyOf(t.collector_user_id) === k)
        ),
      }))
      .sort((a, b) => {
        const rank = (x) => (x.id === null ? 2 : x.id === "other" ? 1 : 0); // real collectors first
        return rank(a) - rank(b) || b.scheduled - a.scheduled || a.name.localeCompare(b.name);
      });

    const payload = {
      month,
      from: period.from,
      to: period.to,
      period: period.label,
      file_label: period.fileLabel,
      as_of: today,
      mine: Boolean(scope.mine),
      person,
      people,
      summary: tally(calls, answers, complaints),
      collectors,
      calls: calls.map((c) => ({
        id: c.id,
        customer: String(c.customer || "").trim(),
        site: c.site,
        due_date: c.due_date,
        collector: c.collector || null,
        status: isOverdue(c) ? "OVERDUE" : c.status,
        raw_status: c.status,
        result: c.result,
        attempts: Number(c.attempts || 0),
        last_call_at: c.last_call_at,
        done_by: c.done_by,
        done_at: c.done_at,
      })),
      complaints: complaints.map(({ collector_user_id: _c, ...t }) => ({ ...t, customer: String(t.customer || "").trim(), departments: deptsOf(t.id) })),
      departments,
      tickets_avg_days_to_close: avg(closedDays),
    };
    if (["xlsx", "pdf"].includes(req.query.format)) return sendFeedbackExcel(res, payload, req.query.sheet);
    res.json(payload);
  } catch (err) {
    console.error("Feedback report error:", err);
    res.status(500).json({ error: "Failed to load the feedback report" });
  }
});

// Excel: summary, per collector (not for a collector's own report), calls and tickets.
function sendFeedbackExcel(res, d, only = null) {
  const s = d.summary;
  const pending = (x) => x.pending + x.overdue;
  const sheets = [
    {
      name: "Summary",
      columns: [{ header: "Figure", key: "k", width: 30 }, { header: "Value", key: "v", width: 18 }],
      rows: [
        { k: "Period", v: d.period },
        { k: "Collector", v: d.mine ? "Me" : d.person ? d.person.name : "All collectors" },
        { k: "Calls scheduled", v: s.scheduled },
        { k: "Calls done", v: s.done },
        { k: "Pending", v: pending(s) },
        { k: "Not answered", v: s.not_answered },
        { k: "Wrong number", v: s.wrong_number },
        { k: "Call attempts", v: s.attempts },
        { k: "Good", v: s.good },
        { k: "With issue", v: s.issue },
        { k: "Satisfaction %", v: s.satisfaction === null ? "" : s.satisfaction },
        { k: "Tickets raised", v: s.complaints },
        { k: "Tickets closed", v: s.complaints_closed },
      ],
    },
  ];
  if (!d.mine && !d.person) {
    sheets.push({
      name: "By collector",
      columns: [
        { header: "Collector", key: "name", width: 24 }, { header: "Scheduled", key: "scheduled", width: 11 },
        { header: "Done", key: "done", width: 9 }, { header: "Pending", key: "pending", width: 10 },
        { header: "Not answered", key: "not_answered", width: 13 }, { header: "Attempts", key: "attempts", width: 10 },
        { header: "Good", key: "good", width: 8 }, { header: "Issue", key: "issue", width: 8 },
        { header: "Satisfaction %", key: "satisfaction", width: 14 }, { header: "Tickets raised", key: "complaints", width: 14 },
        { header: "Tickets closed", key: "complaints_closed", width: 14 },
      ],
      rows: d.collectors.map((c) => ({ ...c, pending: pending(c), satisfaction: c.satisfaction === null ? "" : c.satisfaction })),
    });
  }
  sheets.push(
    {
      name: "Calls",
      columns: [
        { header: "Customer", key: "customer", width: 28 }, { header: "Outlet", key: "site", width: 24 },
        { header: "Due date", key: "due", width: 14 }, { header: "Collector", key: "collector", width: 20 },
        { header: "Status", key: "status", width: 15 }, { header: "Result", key: "result", width: 12 },
        { header: "Attempts", key: "attempts", width: 10 }, { header: "Last call", key: "last", width: 20 },
        { header: "Done by", key: "done_by", width: 20 }, { header: "Done at", key: "done_at", width: 20 },
      ],
      rows: d.calls.map((c) => ({
        customer: c.customer, site: c.site, due: fmtDate(c.due_date), collector: c.collector || "Not assigned",
        status: label(c.raw_status), result: label(c.result), attempts: c.attempts, last: fmtDateTime(c.last_call_at),
        done_by: c.done_by || "", done_at: fmtDateTime(c.done_at),
      })),
    },
    {
      name: "Tickets",
      columns: [
        { header: "Ticket", key: "ticket", width: 14 }, { header: "Customer", key: "customer", width: 28 },
        { header: "Outlet", key: "site", width: 22 }, { header: "Service", key: "service", width: 22 },
        { header: "Technician", key: "technician", width: 20 }, { header: "Issue", key: "issue", width: 40 },
        { header: "Priority", key: "priority", width: 11 }, { header: "Action", key: "action", width: 22 },
        { header: "Status", key: "status", width: 15 }, { header: "Departments", key: "departments", width: 34 },
        { header: "Raised by", key: "raised_by", width: 20 },
        { header: "Raised on", key: "raised_on", width: 14 }, { header: "Closed on", key: "closed_on", width: 14 },
      ],
      rows: d.complaints.map((t) => ({
        ticket: t.ticket, customer: t.customer, site: t.site, service: t.service_label || "", technician: t.technician || "",
        issue: t.issue_summary || "", priority: label(t.priority), action: label(t.action), status: label(t.status),
        raised_by: t.raised_by || "", raised_on: fmtDate(t.created_at), closed_on: fmtDate(t.closed_at),
        departments: (t.departments || []).map((x) => `${x.name} (${x.status === "DONE" ? "done" : "pending"})`).join("\n"),
      })),
    },
    {
      name: "Departments",
      columns: [
        { header: "Department", key: "name", width: 26 }, { header: "Sent", key: "sent", width: 9 },
        { header: "Pending", key: "pending", width: 10 }, { header: "Done", key: "done", width: 9 },
        { header: "Done %", key: "pct", width: 9 }, { header: "Avg days to close", key: "avg", width: 18 },
      ],
      rows: (d.departments || []).map((x) => ({
        ...x, pct: x.sent ? Math.round((x.done * 100) / x.sent) : 0, avg: x.avg_days_to_close === null ? "" : x.avg_days_to_close,
      })),
    }
  );
  const who = d.mine ? " (mine)" : d.person ? ` - ${d.person.name.replace(/[\\/:*?"<>|]/g, "")}` : "";
  return sendReportWorkbook(res, `Feedback report ${d.file_label}${who}.xlsx`, sheets, only);
}

module.exports = router;
