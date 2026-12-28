// Reports > Supervisor (admin and Managing Director: every supervisor; admin assistant: the
// supervisors of their own branch, like the Technician report).
//
// GET /api/reports/supervisors?from=YYYY-MM-DD&to=YYYY-MM-DD[&user_id=<supervisor>][&format=xlsx]
//   For each supervisor (or the one picked), for the period:
//   1. Overview      team size (supervisor_technicians), jobs supervised, visits scheduled in the period
//                    on their jobs: done / missed / awaiting approval / pending, and % done on time
//                    (completed on or before the scheduled day)
//   2. Approvals     visits waiting for their approval now (since when), and visits approved in the
//                    period with the time taken - from job_history VISIT_SUBMITTED / VISIT_APPROVED,
//                    written from 05 Dec 2026 on (visits.controller), so older approvals have no time
//   3. Site audits   audits done by them (audits.auditor_user_id) dated in the period
//   4. Complaints    complaint tickets (job_tickets) raised in the period on their jobs (linked job), or
//                    at a site where they supervise jobs: raised / closed / open, time to close
//   5. Feedback      site audits / supervisor visits assigned to them from feedback calls
//                    (feedback_tickets.action_owner_user_id) created in the period: done / pending / overdue
//   6. Reschedules   visits rescheduled and jobs reassigned (job_history) in the period on their jobs,
//                    with the reason and who did it
//   ?format=xlsx downloads the same as Excel.

const express = require("express");
const { pool } = require("../../db");
const { liveSite, liveCustomer } = require("../utils/softDeleted");
const auth = require("../middleware/auth.middleware");
const { sendReportWorkbook, fmtDate, fmtDateTime } = require("../utils/reportExcel");

const router = express.Router();
const ALLOWED = ["admin", "Managing Director", "admin_assistant"];
const CLOSED_TICKET = ["RESOLVED", "CLOSED"];

const isYmd = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const istToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const parseJson = (v) => {
  if (!v) return {};
  if (typeof v === "object") return v;
  try {
    return JSON.parse(v);
  } catch {
    return {};
  }
};
const hoursBetween = (a, b) => (a && b ? Math.max(0, (new Date(b) - new Date(a)) / 3600000) : null);
const avg = (list) => (list.length ? Math.round((list.reduce((s, n) => s + n, 0) / list.length) * 10) / 10 : null);
const customerOf = (r) => [r.company_name, r.site_name].filter(Boolean).join(" – ") || "—";

// ---- Performance: a score out of 100 per supervisor, from what they control ----------------------
//   visits done        40   done / visits scheduled
//   on time            20   done on or before the scheduled day / done
//   complaints closed  15   closed / raised
//   follow-ups done    15   done / assigned from feedback calls
//   approvals cleared  10   full marks when nothing has waited more than STALE_DAYS; -25% for each that has
// A part with nothing to measure (no complaints, say) is left out and the score comes from the rest.
// No visits in the period = "No activity", not scored. Good 80+, Average 60-79, Needs attention below 60.
const STALE_DAYS = 2;
const WEIGHTS = { visits: 40, on_time: 20, complaints: 15, followups: 15, approvals: 10 };
function performanceOf(r) {
  if (!r.visits) return { score: null, rating: "NO_ACTIVITY", parts: {} };
  const parts = {
    visits: r.done / r.visits,
    on_time: r.done ? (r.on_time_pct || 0) / 100 : null,
    complaints: r.complaints ? r.complaints_closed / r.complaints : null,
    followups: r.followups ? r.followups_done / r.followups : null,
    approvals: Math.max(0, 1 - r.stale_waiting * 0.25),
  };
  let got = 0;
  let max = 0;
  for (const [k, w] of Object.entries(WEIGHTS)) {
    if (parts[k] === null) continue;
    got += w * parts[k];
    max += w;
  }
  const score = max ? Math.round((got * 100) / max) : null;
  const pct = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v === null ? null : Math.round(v * 100)]));
  return { score, rating: score === null ? "NO_ACTIVITY" : score >= 80 ? "GOOD" : score >= 60 ? "AVERAGE" : "NEEDS_ATTENTION", parts: pct };
}
const RATING_WORD = { GOOD: "Good", AVERAGE: "Average", NEEDS_ATTENTION: "Needs attention", NO_ACTIVITY: "No activity" };

function periodOf(req) {
  const today = istToday();
  const from = isYmd(req.query.from) ? req.query.from : `${today.slice(0, 7)}-01`;
  const to = isYmd(req.query.to) ? req.query.to : today;
  return from <= to ? { from, to } : { from: to, to: from };
}

/**
 * Who may open it (both branches' rules, merged):
 *  - admin and the Managing Director: everyone, or one supervisor
 *  - admin assistant: the supervisors of their own branch only
 *  - a supervisor: their own report only ("My Report" in the Supervisor Panel; ?user_id= is ignored)
 * -> { mine, branchId } (branchId null = every branch) or null (a 403 has been sent).
 */
async function access(req, res) {
  const role = req.user?.role_name || req.user?.role;
  if (String(role || "").toLowerCase() === "supervisor") return { mine: true, branchId: null };
  if (!ALLOWED.includes(role)) {
    res.status(403).json({ error: "The Supervisor report is for admin, admin assistant, the Managing Director and supervisors" });
    return null;
  }
  if (role !== "admin_assistant") return { mine: false, branchId: null };
  const [[me]] = await pool.query("SELECT branch_id FROM users WHERE id = ?", [req.user.id]);
  if (!me?.branch_id) {
    res.status(403).json({ error: "Branch not assigned" });
    return null;
  }
  return { mine: false, branchId: me.branch_id };
}

async function loadReport(req, scope = { mine: false, branchId: null }) {
  const branchId = scope.branchId || null;
  const { from, to } = periodOf(req);
  const today = istToday();

  const [allPeople] = await pool.query(
    `SELECT u.id, u.name, b.name AS branch
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       LEFT JOIN branches b ON b.id = u.branch_id
      WHERE LOWER(COALESCE(r.name, u.role, '')) = 'supervisor' AND COALESCE(u.is_active, 1) = 1
        ${branchId ? "AND u.branch_id = ?" : ""}
      ORDER BY u.name`,
    branchId ? [branchId] : []
  );
  // A supervisor sees only themselves: the list holds just them and the pick is always them.
  const people = scope.mine ? allPeople.filter((p) => Number(p.id) === Number(req.user.id)) : allPeople;
  const pick = scope.mine ? Number(req.user.id) : Number(req.query.user_id) || null;
  const sups = pick ? people.filter((p) => Number(p.id) === pick) : people;
  const supIds = sups.map((p) => Number(p.id));
  const nameOf = new Map(people.map((p) => [Number(p.id), p.name]));
  const base = { from, to, people, mine: !!scope.mine, person: pick ? sups[0] || null : null };
  if (!supIds.length) {
    return { ...base, rows: [], totals: {}, approvals: { waiting: [], approved: [] }, audits: [], complaints: [], followups: [], changes: [] };
  }

  // Team size
  const [team] = await pool.query(
    "SELECT supervisor_id, COUNT(*) AS n FROM supervisor_technicians WHERE supervisor_id IN (?) GROUP BY supervisor_id",
    [supIds]
  );
  const teamOf = new Map(team.map((t) => [Number(t.supervisor_id), Number(t.n)]));

  // 1. Visits scheduled in the period on their jobs
  const [visits] = await pool.query(
    `SELECT j.supervisor_id, v.id AS visit_id, v.visit_number, v.status,
            DATE_FORMAT(v.scheduled_date, '%Y-%m-%d') AS scheduled_on, DATE_FORMAT(v.completed_at, '%Y-%m-%d') AS completed_on,
            j.id AS job_id, j.code AS job_code, j.sub_service,
            s.name AS site_name, COALESCE(NULLIF(c.display_name, ''), c.name) AS company_name
       FROM job_visits v
       JOIN jobs j ON j.id = v.job_id
       LEFT JOIN sites s ON s.id = j.company_id
       LEFT JOIN companies c ON c.id = s.company_id
      WHERE j.supervisor_id IN (?) AND v.status <> 'CANCELED'
        AND v.scheduled_date >= ? AND v.scheduled_date < DATE_ADD(?, INTERVAL 1 DAY)`,
    [supIds, from, to]
  );
  const missed = (v) => v.status === "MISSED" || (v.status === "SCHEDULED" && v.scheduled_on < today);

  // 2a. Waiting for approval now (any date), since they were sent
  const [waitingRows] = await pool.query(
    `SELECT j.supervisor_id, v.id AS visit_id, v.visit_number, DATE_FORMAT(v.scheduled_date, '%Y-%m-%d') AS scheduled_on,
            v.updated_at AS waiting_since, j.code AS job_code, j.sub_service,
            s.name AS site_name, COALESCE(NULLIF(c.display_name, ''), c.name) AS company_name
       FROM job_visits v
       JOIN jobs j ON j.id = v.job_id
       LEFT JOIN sites s ON s.id = j.company_id
       LEFT JOIN companies c ON c.id = s.company_id
      WHERE j.supervisor_id IN (?) AND v.status = 'AWAITING_APPROVAL'
      ORDER BY v.updated_at ASC`,
    [supIds]
  );
  const waiting = waitingRows.map((w) => ({
    supervisor_id: Number(w.supervisor_id),
    supervisor: nameOf.get(Number(w.supervisor_id)) || "",
    visit: w.visit_number ? `Visit ${w.visit_number}` : "",
    job_code: w.job_code || "",
    service: w.sub_service || "",
    customer: customerOf(w),
    scheduled_on: w.scheduled_on,
    waiting_since: w.waiting_since,
    waiting_days: Math.floor((Date.now() - new Date(w.waiting_since)) / 86400000),
  }));

  // 2b. Approved in the period, with the time taken since it was sent for approval
  const [steps] = await pool.query(
    `SELECT h.action, h.metadata, h.created_at, h.created_by_user_id, u.name AS by_name, j.supervisor_id,
            j.code AS job_code, j.sub_service, s.name AS site_name, COALESCE(NULLIF(c.display_name, ''), c.name) AS company_name
       FROM job_history h
       JOIN jobs j ON j.id = h.job_id
       LEFT JOIN users u ON u.id = h.created_by_user_id
       LEFT JOIN sites s ON s.id = j.company_id
       LEFT JOIN companies c ON c.id = s.company_id
      WHERE j.supervisor_id IN (?) AND h.action IN ('VISIT_SUBMITTED', 'VISIT_APPROVED')
        AND h.created_at < DATE_ADD(?, INTERVAL 1 DAY)
      ORDER BY h.created_at ASC`,
    [supIds, to]
  );
  // From the approval history (recorded from 05 Dec 2026): who approved each visit and how long it took.
  const sentAt = new Map(); // visit id -> last "sent for approval" time
  const approvalOf = new Map(); // visit id -> { by, hours }
  for (const st of steps) {
    const visitId = parseJson(st.metadata).visit_id;
    if (st.action === "VISIT_SUBMITTED") {
      sentAt.set(visitId, st.created_at);
      continue;
    }
    approvalOf.set(visitId, { by: st.by_name || "", hours: hoursBetween(sentAt.get(visitId), st.created_at) });
  }
  // Approved = every visit on their jobs completed (approved) in the period; the time taken and who
  // approved it only where the history has them.
  const [completedRows] = await pool.query(
    `SELECT j.supervisor_id, v.id AS visit_id, v.completed_at, j.code AS job_code, j.sub_service,
            s.name AS site_name, COALESCE(NULLIF(c.display_name, ''), c.name) AS company_name
       FROM job_visits v
       JOIN jobs j ON j.id = v.job_id
       LEFT JOIN sites s ON s.id = j.company_id
       LEFT JOIN companies c ON c.id = s.company_id
      WHERE j.supervisor_id IN (?) AND v.status = 'COMPLETED'
        AND v.completed_at >= ? AND v.completed_at < DATE_ADD(?, INTERVAL 1 DAY)
      ORDER BY v.completed_at DESC`,
    [supIds, from, to]
  );
  const approved = completedRows.map((v) => {
    const h = approvalOf.get(v.visit_id);
    return {
      supervisor_id: Number(v.supervisor_id),
      supervisor: nameOf.get(Number(v.supervisor_id)) || "",
      approved_by: h?.by || "",
      job_code: v.job_code || "",
      service: v.sub_service || "",
      customer: customerOf(v),
      approved_at: v.completed_at,
      hours: h ? h.hours : null,
    };
  });

  // 3. Site audits they did
  const [auditRows] = await pool.query(
    `SELECT a.id, a.auditor_user_id, a.audit_number, COALESCE(NULLIF(c.display_name, ''), c.name) AS company_only, DATE_FORMAT(a.audit_date, '%Y-%m-%d') AS audit_date, a.audit_type, a.status, a.overall_risk,
            s.name AS site_name, COALESCE(NULLIF(c.display_name, ''), c.name) AS company_name
       FROM audits a
       LEFT JOIN sites s ON s.id = a.site_id
       LEFT JOIN companies c ON c.id = a.company_id
      WHERE ${liveCustomer("a.company_id")} AND ${liveSite("a.site_id")} AND (a.auditor_user_id IN (?) AND a.audit_date BETWEEN ? AND ?)
      ORDER BY a.audit_date ASC`,
    [supIds, from, to]
  );
  const audits = auditRows.map((a) => ({
    supervisor_id: Number(a.auditor_user_id),
    supervisor: nameOf.get(Number(a.auditor_user_id)) || "",
    id: a.id, // for the PDF (GET /api/audits/:id/reports, .../report-preview)
    company: a.company_only || "",
    audit_number: a.audit_number || "",
    audit_date: a.audit_date,
    type: a.audit_type || "",
    status: a.status,
    risk: a.overall_risk || "",
    customer: customerOf(a),
  }));

  // 4. Complaint tickets raised in the period: on their job (linked), else at a site where they supervise jobs
  const [ticketRows] = await pool.query(
    `SELECT t.id, t.subject, t.status, t.priority, t.category, t.created_at, t.updated_at, t.site_id,
            (SELECT j.supervisor_id FROM job_ticket_links l JOIN jobs j ON j.id = l.job_id WHERE l.ticket_id = t.id AND j.supervisor_id IS NOT NULL LIMIT 1) AS linked_supervisor,
            s.name AS site_name, COALESCE(NULLIF(c.display_name, ''), c.name) AS company_name
       FROM job_tickets t
       LEFT JOIN sites s ON s.id = t.site_id
       LEFT JOIN companies c ON c.id = s.company_id
      WHERE ${liveSite("t.site_id")} AND (t.created_at >= ? AND t.created_at < DATE_ADD(?, INTERVAL 1 DAY))`,
    [from, to]
  );
  const siteSups = new Map(); // site id -> supervisors with jobs there
  const ticketSites = [...new Set(ticketRows.filter((t) => !t.linked_supervisor && t.site_id).map((t) => t.site_id))];
  if (ticketSites.length) {
    const [rows] = await pool.query(
      "SELECT DISTINCT company_id AS site_id, supervisor_id FROM jobs WHERE company_id IN (?) AND supervisor_id IN (?)",
      [ticketSites, supIds]
    );
    for (const r of rows) {
      if (!siteSups.has(String(r.site_id))) siteSups.set(String(r.site_id), []);
      siteSups.get(String(r.site_id)).push(Number(r.supervisor_id));
    }
  }
  const complaints = [];
  for (const t of ticketRows) {
    const owners = t.linked_supervisor ? [Number(t.linked_supervisor)] : siteSups.get(String(t.site_id)) || [];
    for (const supId of owners.filter((id) => supIds.includes(id))) {
      const closed = CLOSED_TICKET.includes(t.status);
      complaints.push({
        supervisor_id: supId,
        supervisor: nameOf.get(supId) || "",
        subject: t.subject || "",
        category: t.category || "",
        priority: t.priority || "",
        status: t.status,
        closed,
        customer: customerOf(t),
        raised_at: t.created_at,
        closed_at: closed ? t.updated_at : null,
        hours_to_close: closed ? hoursBetween(t.created_at, t.updated_at) : null,
        days_open: closed ? null : Math.max(0, Math.floor((Date.now() - new Date(t.created_at)) / 86400000)),
      });
    }
  }

  // 5. Feedback follow-ups assigned to them
  let followups = [];
  try {
    const [rows] = await pool.query(
      `SELECT f.action_owner_user_id, f.ticket_number, f.action, f.status, f.issue_summary, f.action_due_at, f.action_done_at, f.created_at,
              s.name AS site_name, COALESCE(NULLIF(c.display_name, ''), c.name) AS company_name
         FROM feedback_tickets f
         LEFT JOIN sites s ON s.id = f.site_id
         LEFT JOIN companies c ON c.id = f.company_id
        WHERE ${liveCustomer("f.company_id")} AND ${liveSite("f.site_id")} AND (f.action IN ('SITE_AUDIT', 'SUPERVISOR_VISIT') AND f.action_owner_user_id IN (?)
          AND f.created_at >= ? AND f.created_at < DATE_ADD(?, INTERVAL 1 DAY))
        ORDER BY f.created_at ASC`,
      [supIds, from, to]
    );
    followups = rows.map((f) => {
      const done = !!f.action_done_at || f.status === "CLOSED";
      return {
        supervisor_id: Number(f.action_owner_user_id),
        supervisor: nameOf.get(Number(f.action_owner_user_id)) || "",
        ticket_number: f.ticket_number || "",
        action: f.action === "SITE_AUDIT" ? "Site audit" : "Supervisor visit",
        issue: f.issue_summary || "",
        customer: customerOf(f),
        due_at: f.action_due_at,
        done_at: f.action_done_at,
        state: done ? "DONE" : f.action_due_at && new Date(f.action_due_at) < new Date() ? "OVERDUE" : "PENDING",
      };
    });
  } catch (err) {
    if (err?.code !== "ER_NO_SUCH_TABLE") throw err;
  }

  // 6. Reschedules and reassignments in the period on their jobs
  const [changeRows] = await pool.query(
    `SELECT h.action, h.metadata, h.created_at, u.name AS by_name, j.supervisor_id, j.code AS job_code, j.sub_service,
            s.name AS site_name, COALESCE(NULLIF(c.display_name, ''), c.name) AS company_name
       FROM job_history h
       JOIN jobs j ON j.id = h.job_id
       LEFT JOIN users u ON u.id = h.created_by_user_id
       LEFT JOIN sites s ON s.id = j.company_id
       LEFT JOIN companies c ON c.id = s.company_id
      WHERE j.supervisor_id IN (?) AND h.action IN ('RESCHEDULED', 'REASSIGNED')
        AND h.created_at >= ? AND h.created_at < DATE_ADD(?, INTERVAL 1 DAY)
      ORDER BY h.created_at DESC`,
    [supIds, from, to]
  );
  const changes = changeRows.map((h) => {
    const m = parseJson(h.metadata);
    return {
      supervisor_id: Number(h.supervisor_id),
      supervisor: nameOf.get(Number(h.supervisor_id)) || "",
      type: h.action === "RESCHEDULED" ? "Rescheduled" : "Reassigned",
      change: h.action === "RESCHEDULED" ? `${fmtDate(m.old_date)} → ${fmtDate(m.new_date)}` : "Technicians / supervisor changed",
      reason: m.reason || "",
      by: h.by_name || "",
      at: h.created_at,
      job_code: h.job_code || "",
      service: h.sub_service || "",
      customer: customerOf(h),
    };
  });

  // One summary row per supervisor, with its performance score
  const rows = sups.map((p) => {
    const id = Number(p.id);
    const mine = visits.filter((v) => Number(v.supervisor_id) === id);
    const done = mine.filter((v) => v.status === "COMPLETED");
    const onTime = done.filter((v) => v.completed_on && v.completed_on <= v.scheduled_on).length;
    const miss = mine.filter(missed).length;
    const awaiting = mine.filter((v) => v.status === "AWAITING_APPROVAL").length;
    const myApproved = approved.filter((a) => a.supervisor_id === id);
    const myComplaints = complaints.filter((c) => c.supervisor_id === id);
    const myFollow = followups.filter((f) => f.supervisor_id === id);
    return {
      id,
      name: p.name,
      branch: p.branch || "",
      team: teamOf.get(id) || 0,
      jobs: new Set(mine.map((v) => v.job_id)).size,
      visits: mine.length,
      done: done.length,
      missed: miss,
      awaiting,
      pending: mine.length - done.length - miss - awaiting,
      on_time_pct: done.length ? Math.round((onTime * 100) / done.length) : null,
      waiting_approval: waiting.filter((w) => w.supervisor_id === id).length,
      approved: myApproved.length,
      avg_approval_hours: avg(myApproved.map((a) => a.hours).filter((h) => h !== null)),
      audits: audits.filter((a) => a.supervisor_id === id).length,
      complaints: myComplaints.length,
      complaints_closed: myComplaints.filter((c) => c.closed).length,
      complaints_open: myComplaints.filter((c) => !c.closed).length,
      avg_close_hours: avg(myComplaints.map((c) => c.hours_to_close).filter((h) => h !== null)),
      followups: myFollow.length,
      followups_done: myFollow.filter((f) => f.state === "DONE").length,
      followups_overdue: myFollow.filter((f) => f.state === "OVERDUE").length,
      rescheduled: changes.filter((c) => c.supervisor_id === id && c.type === "Rescheduled").length,
      reassigned: changes.filter((c) => c.supervisor_id === id && c.type === "Reassigned").length,
      stale_waiting: waiting.filter((w) => w.supervisor_id === id && w.waiting_days > STALE_DAYS).length,
    };
  }).map((r) => ({ ...r, ...performanceOf(r) }));
  const sum = (k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const totals = {
    supervisors: rows.length,
    visits: sum("visits"),
    done: sum("done"),
    missed: sum("missed"),
    waiting_approval: waiting.length,
    oldest_waiting_days: waiting.length ? Math.max(...waiting.map((w) => w.waiting_days)) : 0,
    approved: approved.length,
    avg_approval_hours: avg(approved.map((a) => a.hours).filter((h) => h !== null)),
    audits: audits.length,
    complaints: complaints.length,
    complaints_open: complaints.filter((c) => !c.closed).length,
    followups: followups.length,
    followups_pending: followups.filter((f) => f.state !== "DONE").length,
    rescheduled: sum("rescheduled"),
    reassigned: sum("reassigned"),
  };

  return { ...base, rows, totals, approvals: { waiting, approved }, audits, complaints, followups, changes };
}

const hrs = (h) => (h === null || h === undefined ? "" : h < 24 ? `${Math.round(h)} h` : `${Math.round((h / 24) * 10) / 10} days`);

function sendExcel(res, d) {
  const who = d.person ? ` - ${String(d.person.name).replace(/[\\/:*?"<>|]/g, "")}` : "";
  return sendReportWorkbook(res, `Supervisor report ${d.from} to ${d.to}${who}.xlsx`, [
    {
      name: "Overview",
      columns: [
        { header: "Supervisor", key: "name", width: 22 }, { header: "Branch", key: "branch", width: 14 },
        { header: "Team", key: "team", width: 7 }, { header: "Jobs", key: "jobs", width: 7 },
        { header: "Visits", key: "visits", width: 8 }, { header: "Done", key: "done", width: 7 },
        { header: "Missed", key: "missed", width: 8 }, { header: "Awaiting approval", key: "awaiting", width: 10 },
        { header: "Pending", key: "pending", width: 9 }, { header: "On time %", key: "on_time", width: 10 },
        { header: "Waiting approval now", key: "waiting_approval", width: 11 }, { header: "Approved", key: "approved", width: 10 },
        { header: "Avg time to approve", key: "avg_appr", width: 12 }, { header: "Audits", key: "audits", width: 8 },
        { header: "Complaints", key: "complaints", width: 10 }, { header: "Open", key: "complaints_open", width: 7 },
        { header: "Avg time to close", key: "avg_close", width: 12 }, { header: "Follow-ups", key: "followups", width: 10 },
        { header: "Overdue", key: "followups_overdue", width: 9 }, { header: "Rescheduled", key: "rescheduled", width: 11 },
        { header: "Reassigned", key: "reassigned", width: 11 },
      ],
      rows: d.rows.map((r) => ({
        ...r,
        on_time: r.on_time_pct === null ? "" : `${r.on_time_pct}%`,
        avg_appr: hrs(r.avg_approval_hours),
        avg_close: hrs(r.avg_close_hours),
      })),
    },
    {
      name: "Performance",
      columns: [
        { header: "Rank", key: "rank", width: 7 }, { header: "Supervisor", key: "name", width: 22 },
        { header: "Score", key: "score", width: 8 }, { header: "Rating", key: "rating_word", width: 16 },
        { header: "Visits done %", key: "p_visits", width: 12 }, { header: "On time %", key: "p_on_time", width: 10 },
        { header: "Complaints closed %", key: "p_complaints", width: 14 }, { header: "Follow-ups done %", key: "p_followups", width: 14 },
        { header: "Approvals cleared %", key: "p_approvals", width: 14 },
      ],
      rows: [...d.rows]
        .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
        .map((r, i) => ({
          ...r,
          rank: r.score === null ? "" : i + 1,
          score: r.score ?? "",
          rating_word: RATING_WORD[r.rating],
          p_visits: r.parts.visits ?? "", p_on_time: r.parts.on_time ?? "", p_complaints: r.parts.complaints ?? "",
          p_followups: r.parts.followups ?? "", p_approvals: r.parts.approvals ?? "",
        })),
    },
    {
      name: "Waiting approval",
      columns: [
        { header: "Supervisor", key: "supervisor", width: 20 }, { header: "Customer", key: "customer", width: 30 },
        { header: "Job", key: "job_code", width: 12 }, { header: "Service", key: "service", width: 24 },
        { header: "Scheduled", key: "sch", width: 12 }, { header: "Waiting since", key: "since", width: 18 }, { header: "Days", key: "waiting_days", width: 7 },
      ],
      rows: d.approvals.waiting.map((w) => ({ ...w, sch: fmtDate(w.scheduled_on), since: fmtDateTime(w.waiting_since) })),
    },
    {
      name: "Approved",
      columns: [
        { header: "Supervisor", key: "supervisor", width: 20 }, { header: "Approved by", key: "approved_by", width: 18 },
        { header: "Customer", key: "customer", width: 30 }, { header: "Job", key: "job_code", width: 12 },
        { header: "Service", key: "service", width: 24 }, { header: "Approved at", key: "at", width: 18 }, { header: "Time taken", key: "took", width: 12 },
      ],
      rows: d.approvals.approved.map((a) => ({ ...a, at: fmtDateTime(a.approved_at), took: hrs(a.hours) })),
    },
    {
      name: "Site audits",
      columns: [
        { header: "Supervisor", key: "supervisor", width: 20 }, { header: "Audit", key: "audit_number", width: 14 },
        { header: "Date", key: "date", width: 12 }, { header: "Customer", key: "customer", width: 30 },
        { header: "Type", key: "type", width: 14 }, { header: "Status", key: "status", width: 12 }, { header: "Risk", key: "risk", width: 10 },
      ],
      rows: d.audits.map((a) => ({ ...a, date: fmtDate(a.audit_date) })),
    },
    {
      name: "Complaints",
      columns: [
        { header: "Supervisor", key: "supervisor", width: 20 }, { header: "Customer", key: "customer", width: 30 },
        { header: "Subject", key: "subject", width: 30 }, { header: "Priority", key: "priority", width: 10 },
        { header: "Status", key: "status", width: 14 }, { header: "Raised", key: "raised", width: 18 }, { header: "Time to close", key: "took", width: 12 },
      ],
      rows: d.complaints.map((c) => ({ ...c, raised: fmtDateTime(c.raised_at), took: hrs(c.hours_to_close) })),
    },
    {
      name: "Feedback follow-ups",
      columns: [
        { header: "Supervisor", key: "supervisor", width: 20 }, { header: "Ticket", key: "ticket_number", width: 14 },
        { header: "Action", key: "action", width: 16 }, { header: "Customer", key: "customer", width: 30 },
        { header: "Issue", key: "issue", width: 30 }, { header: "Due", key: "due", width: 12 },
        { header: "Done", key: "done", width: 12 }, { header: "State", key: "st", width: 10 },
      ],
      rows: d.followups.map((f) => ({ ...f, due: fmtDate(f.due_at), done: fmtDate(f.done_at), st: f.state === "DONE" ? "Done" : f.state === "OVERDUE" ? "Overdue" : "Pending" })),
    },
    {
      name: "Reschedules",
      columns: [
        { header: "Supervisor", key: "supervisor", width: 20 }, { header: "Type", key: "type", width: 12 },
        { header: "Change", key: "change", width: 28 }, { header: "Reason", key: "reason", width: 30 },
        { header: "By", key: "by", width: 18 }, { header: "When", key: "when", width: 18 },
        { header: "Customer", key: "customer", width: 30 }, { header: "Job", key: "job_code", width: 12 },
      ],
      rows: d.changes.map((c) => ({ ...c, when: fmtDateTime(c.at) })),
    },
  ]);
}

router.get("/supervisors", auth, async (req, res) => {
  try {
    const scope = await access(req, res);
    if (!scope) return;
    const data = await loadReport(req, scope);
    if (["xlsx", "pdf"].includes(req.query.format)) return sendExcel(res, data);
    res.json(data);
  } catch (err) {
    console.error("Supervisor report error:", err);
    res.status(500).json({ error: "Failed to load the Supervisor report" });
  }
});

module.exports = router;
