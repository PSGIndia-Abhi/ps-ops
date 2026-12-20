const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const {
  uuid, logLeadHistory, hasPerm, resolveVisibleUserIds, isOwnLead, isHiddenSalesOwnLead, LEAD_ASSIGNEE_ROLES,
} = require("../utils/crmLeadManagement");
const { notifyLead } = require("../utils/crmLeadNotifications");
const { syncReminders } = require("../services/push.service");
const { logHistory: logTaskHistory } = require("../utils/workTasks");
const { readLeadReminder, applyLeadReminder, followTask } = require("../utils/taskReminders");
const multer = require("multer");
const minioClient = require("../lib/minio");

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
function optionalText(value, max) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (max && trimmed.length > max) return false;
  return trimmed || null;
}
async function inTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

// Reads a date-time the way the rest of this app does: the wall-clock value
// as written, never shifted by a timezone conversion. Any trailing offset
// (+05:30, Z, ...) is accepted and ignored -- what's stored is exactly the
// date and time the caller typed.
function parseLocalDateTime(value) {
  if (typeof value !== "string") return null;
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(:(\d{2}))?/);
  if (!m) return null;
  const [, y, mo, d, h, mi, , s] = m;
  const date = `${y}-${mo}-${d}`;
  const check = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== date) return null;
  if (Number(h) > 23 || Number(mi) > 59) return null;
  const time = `${h}:${mi}:${s || "00"}`;
  return { date, time, sql: `${date} ${time}` };
}

const MEETING_TYPES = ["SITE_VISIT", "OFFICE"];
const ACTIVE_MEETING_STAGES = ["NEW", "TO_CALL", "QUALIFIED", "NEED_MORE_INFO", "MEETING_SCHEDULED", "VISIT_COMPLETED", "QUOTATION_SENT"];

// A commercial lead the requester may act on (same visibility rule as crm-lead-management.routes.js).
async function loadVisibleLead(req, leadId) {
  const [[lead]] = await pool.query("SELECT * FROM crm_leads WHERE id = ? AND lead_type = 'commercial'", [leadId]);
  if (!lead) throw new HttpError(404, "Lead not found");
  const visibleIds = await resolveVisibleUserIds(pool, req);
  if (visibleIds !== null && !isOwnLead(lead, req.user.id) && !visibleIds.some((id) => isOwnLead(lead, id))) {
    throw new HttpError(404, "Lead not found");
  }
  // A sales executive's own lead stays with them and lead managers.
  if (await isHiddenSalesOwnLead(pool, req, lead)) throw new HttpError(404, "Lead not found");
  return lead;
}
function canManageLead(req, lead) {
  return req.user.role === "admin" || isOwnLead(lead, req.user.id) || hasPerm(req, "MANAGE_LEADS");
}

// mysql2 returns DATETIME columns as JS Date objects that shift by the
// server's timezone when serialised to JSON (the same gotcha documented in
// hierarchy.js/workTasks.js) -- every read formats them as plain strings instead.
const MEETING_COLUMNS = `
  id, lead_id, sales_employee_id,
  DATE_FORMAT(scheduled_at, '%Y-%m-%d %H:%i:%s') AS scheduled_at,
  meeting_type, meeting_address, notes, status,
  DATE_FORMAT(check_in_at, '%Y-%m-%d %H:%i:%s') AS check_in_at, check_in_lat, check_in_lng,
  DATE_FORMAT(check_out_at, '%Y-%m-%d %H:%i:%s') AS check_out_at, check_out_lat, check_out_lng,
  outcome_notes, task_id, created_at, updated_at
`;

async function loadMeeting(id) {
  const [[row]] = await pool.query(`SELECT ${MEETING_COLUMNS} FROM crm_lead_meetings WHERE id = ?`, [id]);
  return row || null;
}
// A meeting the requester may see: they're the sales rep on it, or they can
// see the lead it belongs to (own lead, team, or company-wide).
async function loadVisibleMeeting(req, meetingId) {
  const meeting = await loadMeeting(meetingId);
  if (!meeting) throw new HttpError(404, "Follow-up not found");
  if (Number(meeting.sales_employee_id) === Number(req.user.id) || req.user.role === "admin") return meeting;
  const [[lead]] = await pool.query("SELECT * FROM crm_leads WHERE id = ?", [meeting.lead_id]);
  const visibleIds = await resolveVisibleUserIds(pool, req);
  if (visibleIds !== null && lead && !isOwnLead(lead, req.user.id) && !visibleIds.some((id) => isOwnLead(lead, id))) {
    throw new HttpError(404, "Follow-up not found");
  }
  if (await isHiddenSalesOwnLead(pool, req, lead)) throw new HttpError(404, "Follow-up not found");
  return meeting;
}

// ---------------------------------------------------------------------------
// GET /api/crm/sales-employees -- who a meeting can be assigned to. Scheduling
// needs a salesEmployeeId, but a telecaller has no VIEW_USER (so no
// GET /api/users) and nobody below them in the hierarchy (so GET
// /api/users/me/team is empty). This returns only what the picker shows --
// id, name, role -- for active users whose role can work a lead
// (CRM_VIEW_LEAD, which check-in/complete require anyway). Telecallers are
// left out: they verify leads, they don't visit customers.
// ---------------------------------------------------------------------------
router.get("/sales-employees", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT DISTINCT u.id, u.name, r.name AS role
         FROM users u
         JOIN roles r ON r.id = u.role_id
         JOIN role_permissions rp ON rp.role_id = r.id
         JOIN permissions p ON p.id = rp.permission_id
        WHERE u.is_active = 1 AND p.name = 'CRM_VIEW_LEAD' AND r.name IN (?)
        ORDER BY u.name ASC`,
      [LEAD_ASSIGNEE_ROLES]
    );
    res.json(rows);
  } catch (err) {
    sendError(res, err, "Failed to load sales employees");
  }
});

// ---------------------------------------------------------------------------
// POST /api/crm/leads/:id/meetings -- schedule a sales meeting/site visit.
// Also creates the linked Task Management follow-up (source_module='LEAD',
// task_type='LEAD_MEETING'), in the same transaction as the meeting row.
// ---------------------------------------------------------------------------
// The lead's meeting that is still open (SCHEDULED - not yet completed or cancelled), with the
// sales person's name, or null. A lead has at most one: it must be completed, rescheduled or
// cancelled before another can be set.
async function findOpenMeeting(leadId) {
  const [[row]] = await pool.query(
    `SELECT m.id, DATE_FORMAT(m.scheduled_at, '%Y-%m-%d %H:%i:%s') AS scheduled_at, m.meeting_type,
            m.sales_employee_id, u.name AS sales_employee_name,
            DATE_FORMAT(m.check_in_at, '%Y-%m-%d %H:%i:%s') AS check_in_at
       FROM crm_lead_meetings m LEFT JOIN users u ON u.id = m.sales_employee_id
      WHERE m.lead_id = ? AND m.status = 'SCHEDULED'
      ORDER BY m.scheduled_at ASC LIMIT 1`,
    [leadId]
  );
  return row || null;
}

// GET /api/crm/team-visits?date=YYYY-MM-DD -- the sales manager's view of one day's visits by the
// team: who went where, when each visit was started and ended, the GPS point recorded at each,
// and the outcome. Lead managers (MANAGE_LEADS) and admin only; limited to the people they may see.
router.get("/team-visits", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    if (!hasPerm(req, "MANAGE_LEADS")) throw new HttpError(403, "Only sales managers can see team visits");
    const date = String(req.query.date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, "date is required (YYYY-MM-DD)");

    const where = ["DATE(m.scheduled_at) = ?", "l.lead_type = 'commercial'"];
    const params = [date];
    const visibleIds = await resolveVisibleUserIds(pool, req);
    if (visibleIds !== null) {
      where.push("m.sales_employee_id IN (?)");
      params.push(visibleIds);
    }

    const [rows] = await pool.query(
      `SELECT m.id, m.lead_id, m.sales_employee_id, u.name AS sales_employee_name,
              l.company_name, l.customer_name, l.lead_number, cu.name AS lead_created_by_name,
              DATE_FORMAT(m.scheduled_at, '%Y-%m-%d %H:%i:%s') AS scheduled_at,
              m.meeting_type, m.meeting_address, m.status,
              DATE_FORMAT(m.check_in_at, '%Y-%m-%d %H:%i:%s') AS check_in_at, m.check_in_lat, m.check_in_lng,
              DATE_FORMAT(m.check_out_at, '%Y-%m-%d %H:%i:%s') AS check_out_at, m.check_out_lat, m.check_out_lng,
              m.outcome_notes
         FROM crm_lead_meetings m
         JOIN crm_leads l ON l.id = m.lead_id
         LEFT JOIN users u ON u.id = m.sales_employee_id
         LEFT JOIN users cu ON cu.id = l.created_by_user_id
        WHERE ${where.join(" AND ")}
        ORDER BY m.scheduled_at ASC, u.name ASC
        LIMIT 500`,
      params
    );
    res.json(rows.map((r) => ({ ...r, sales_employee_id: String(r.sales_employee_id) })));
  } catch (err) {
    sendError(res, err, "Failed to load team visits");
  }
});

// GET /api/crm/leads/:id/meetings -- every meeting of one lead, newest first, with the sales
// person's name: the lead's visit history (when, who, where the visit started and ended, outcome).
router.get("/leads/:id/meetings", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    const [rows] = await pool.query(
      `SELECT ${MEETING_COLUMNS},
              (SELECT u.name FROM users u WHERE u.id = crm_lead_meetings.sales_employee_id) AS sales_employee_name
         FROM crm_lead_meetings
        WHERE lead_id = ?
        ORDER BY scheduled_at DESC
        LIMIT 50`,
      [lead.id]
    );
    res.json(rows);
  } catch (err) {
    sendError(res, err, "Failed to load the lead's follow-ups");
  }
});

// GET /api/crm/leads/:id/meetings/open -- { meeting } (or { meeting: null }): what the
// Schedule meeting form checks first, so it can say a meeting is already set.
router.get("/leads/:id/meetings/open", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    res.json({ meeting: await findOpenMeeting(lead.id) });
  } catch (err) {
    sendError(res, err, "Failed to load the open follow-up");
  }
});

router.post("/leads/:id/meetings", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    if (!canManageLead(req, lead)) throw new HttpError(403, "You cannot schedule a follow-up for this lead");
    if (!ACTIVE_MEETING_STAGES.includes(lead.pipeline_stage)) {
      throw new HttpError(400, `Cannot schedule a follow-up for a lead that is ${lead.pipeline_stage}`);
    }
    // One open meeting per lead: a second one would double-book the visit.
    const open = await findOpenMeeting(lead.id);
    if (open) {
      return res.status(409).json({
        error: `A follow-up is already scheduled for this lead${open.sales_employee_name ? ` with ${open.sales_employee_name}` : ""}. Reschedule or complete it first.`,
        meeting: open,
      });
    }

    const body = req.body || {};
    const salesEmployeeId = parseId(body.salesEmployeeId);
    if (!salesEmployeeId) throw new HttpError(400, "salesEmployeeId is required");
    const [[employee]] = await pool.query("SELECT id, name FROM users WHERE id = ? AND is_active = 1", [salesEmployeeId]);
    if (!employee) throw new HttpError(400, "Invalid salesEmployeeId");

    const scheduled = parseLocalDateTime(body.scheduledAt);
    if (!scheduled) throw new HttpError(400, "scheduledAt is required (YYYY-MM-DDTHH:MM)");
    const meetingType = body.meetingType ? String(body.meetingType).toUpperCase() : "SITE_VISIT";
    if (!MEETING_TYPES.includes(meetingType)) throw new HttpError(400, `meetingType must be one of ${MEETING_TYPES.join(", ")}`);
    const meetingAddress = optionalText(body.meetingAddress, 255);
    if (meetingAddress === false) throw new HttpError(400, "meetingAddress is too long (max 255 characters)");
    const notes = optionalText(body.notes, 2000);
    if (notes === false) throw new HttpError(400, "notes is too long (max 2000 characters)");
    // Optional: nothing rings for the meeting unless a reminder is set on it.
    const reminder = readLeadReminder(body);
    if (reminder?.error) throw new HttpError(400, reminder.error);

    const meetingId = uuid();
    const taskId = uuid();
    const taskTitle = `${meetingType === "SITE_VISIT" ? "Site visit" : "Meeting"} - ${lead.company_name || lead.customer_name}`.slice(0, 200);

    await inTransaction(async (conn) => {
      // work_tasks must exist before crm_lead_meetings.task_id can reference it.
      await conn.query(
        `INSERT INTO work_tasks (id, title, description, task_type, priority, source_module, source_id, assigned_to, created_by, due_date, due_time)
         VALUES (?, ?, ?, 'LEAD_MEETING', 'NORMAL', 'LEAD', ?, ?, ?, ?, ?)`,
        [taskId, taskTitle, notes, lead.id, salesEmployeeId, req.user.id, scheduled.date, scheduled.time]
      );
      await logTaskHistory(conn, taskId, "CREATE", { toStatus: "OPEN", changedBy: req.user.id, note: "Created from a scheduled lead follow-up" });
      if (reminder) await applyLeadReminder(conn, { id: taskId, title: taskTitle, assigned_to: salesEmployeeId }, req.user.id, reminder);

      await conn.query(
        `INSERT INTO crm_lead_meetings
           (id, lead_id, sales_employee_id, scheduled_at, meeting_type, meeting_address, notes, task_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [meetingId, lead.id, salesEmployeeId, scheduled.sql, meetingType, meetingAddress || lead.location, notes, taskId]
      );

      await conn.query(
        `UPDATE crm_leads SET pipeline_stage = 'MEETING_SCHEDULED', assigned_sales_employee_id = ?, row_version = row_version + 1 WHERE id = ?`,
        [salesEmployeeId, lead.id]
      );
      await logLeadHistory(conn, lead.id, "MEETING_SCHEDULED", {
        note: `Follow-up scheduled with ${employee.name} for ${scheduled.sql}`, changedBy: req.user.id,
      });
    });

    const meeting = await loadMeeting(meetingId);
    notifyLead(lead.id, "MEETING_SCHEDULED", { actorId: req.user.id, extra: { salesId: salesEmployeeId, scheduledAt: scheduled.sql } });
    syncReminders([salesEmployeeId]); // the meeting rings on the sales person's phone
    res.status(201).json(meeting);
  } catch (err) {
    sendError(res, err, "Failed to schedule follow-up");
  }
});

// GET /api/crm/meetings/today -- the logged-in sales employee's own meetings for today.
router.get("/meetings/today", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT ${MEETING_COLUMNS} FROM crm_lead_meetings WHERE sales_employee_id = ? AND DATE(scheduled_at) = CURDATE() AND status <> 'CANCELLED' ORDER BY scheduled_at ASC`,
      [req.user.id]
    );
    res.json(rows);
  } catch (err) {
    sendError(res, err, "Failed to load today's follow-ups");
  }
});

// GET /api/crm/meetings/upcoming -- the logged-in sales employee's own future, still-scheduled meetings.
router.get("/meetings/upcoming", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT ${MEETING_COLUMNS} FROM crm_lead_meetings WHERE sales_employee_id = ? AND scheduled_at > NOW() AND status = 'SCHEDULED' ORDER BY scheduled_at ASC LIMIT 50`,
      [req.user.id]
    );
    res.json(rows);
  } catch (err) {
    sendError(res, err, "Failed to load upcoming follow-ups");
  }
});

// GET /api/crm/meetings/:id
router.get("/meetings/:id", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const meeting = await loadVisibleMeeting(req, req.params.id);
    res.json(meeting);
  } catch (err) {
    sendError(res, err, "Failed to load follow-up");
  }
});

// PATCH /api/crm/meetings/:id/reschedule
router.patch("/meetings/:id/reschedule", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const meeting = await loadVisibleMeeting(req, req.params.id);
    const [[lead]] = await pool.query("SELECT * FROM crm_leads WHERE id = ?", [meeting.lead_id]);
    if (!canManageLead(req, lead)) throw new HttpError(403, "You cannot reschedule this follow-up");
    if (meeting.status !== "SCHEDULED") throw new HttpError(400, `Cannot reschedule a follow-up that is ${meeting.status}`);

    const scheduled = parseLocalDateTime(req.body?.scheduledAt);
    if (!scheduled) throw new HttpError(400, "scheduledAt is required (YYYY-MM-DDTHH:MM)");
    const reason = optionalText(req.body?.reason, 500);
    // The earlier reminder goes with the old time; a new one is set only if asked for.
    const rescheduleReminder = readLeadReminder(req.body || {});
    if (rescheduleReminder?.error) throw new HttpError(400, rescheduleReminder.error);

    await inTransaction(async (conn) => {
      await conn.query("UPDATE crm_lead_meetings SET scheduled_at = ?, status = 'RESCHEDULED' WHERE id = ?", [scheduled.sql, meeting.id]);
      await conn.query("UPDATE crm_lead_meetings SET status = 'SCHEDULED' WHERE id = ?", [meeting.id]);
      if (meeting.task_id) {
        await conn.query("UPDATE work_tasks SET due_date = ?, due_time = ? WHERE id = ?", [scheduled.date, scheduled.time, meeting.task_id]);
        const [[task]] = await conn.query("SELECT id, title, assigned_to FROM work_tasks WHERE id = ?", [meeting.task_id]);
        if (task) await applyLeadReminder(conn, task, req.user.id, rescheduleReminder);
        await logTaskHistory(conn, meeting.task_id, "RESCHEDULE", { note: `Follow-up moved to ${scheduled.sql}${reason ? `: ${reason}` : ""}`, changedBy: req.user.id });
      }
      await logLeadHistory(conn, meeting.lead_id, "MEETING_RESCHEDULED", { note: `Moved to ${scheduled.sql}${reason ? `: ${reason}` : ""}`, changedBy: req.user.id });
    });
    notifyLead(meeting.lead_id, "MEETING_RESCHEDULED", { actorId: req.user.id, extra: { scheduledAt: scheduled.sql, reason } });
    syncReminders([meeting.sales_employee_id]);
    res.json(await loadMeeting(meeting.id));
  } catch (err) {
    sendError(res, err, "Failed to reschedule follow-up");
  }
});

// POST /api/crm/meetings/:id/check-in -- only the assigned sales employee, like starting a task.
router.post("/meetings/:id/check-in", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const meeting = await loadVisibleMeeting(req, req.params.id);
    if (req.user.role !== "admin" && Number(meeting.sales_employee_id) !== Number(req.user.id)) {
      throw new HttpError(403, "Only the assigned sales employee can check in");
    }
    if (meeting.status !== "SCHEDULED") throw new HttpError(400, `Cannot check in to a follow-up that is ${meeting.status}`);
    if (meeting.check_in_at) throw new HttpError(400, "Already checked in");

    const lat = req.body?.lat !== undefined ? Number(req.body.lat) : null;
    const lng = req.body?.lng !== undefined ? Number(req.body.lng) : null;
    if ((lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) || (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180))) {
      throw new HttpError(400, "lat/lng must be valid coordinates");
    }

    await inTransaction(async (conn) => {
      await conn.query("UPDATE crm_lead_meetings SET check_in_at = NOW(), check_in_lat = ?, check_in_lng = ? WHERE id = ?", [lat, lng, meeting.id]);
      await logLeadHistory(conn, meeting.lead_id, "VISIT_CHECK_IN", { note: lat !== null ? `at ${lat},${lng}` : null, changedBy: req.user.id });
    });
    res.json(await loadMeeting(meeting.id));
  } catch (err) {
    sendError(res, err, "Failed to check in");
  }
});

// POST /api/crm/leads/:id/unplanned-visit -- the sales executive is at a client with no meeting
// booked: create the meeting and check in, in one step. Body: { lat?, lng?, notes? }.
// The visit is then closed with the normal POST /meetings/:id/complete (check-out).
// If the requester already has an open meeting on this lead, that one is checked in instead.
// scheduled_at and check_in_at get the same value - that is how an unplanned visit is told apart
// from a planned one (Field Tracking reads it that way).
router.post("/leads/:id/unplanned-visit", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    if (!canManageLead(req, lead)) throw new HttpError(403, "You cannot record a visit for this lead");
    if (!ACTIVE_MEETING_STAGES.includes(lead.pipeline_stage)) {
      throw new HttpError(400, `Cannot record a visit for a lead that is ${lead.pipeline_stage}`);
    }

    const lat = req.body?.lat !== undefined && req.body?.lat !== null ? Number(req.body.lat) : null;
    const lng = req.body?.lng !== undefined && req.body?.lng !== null ? Number(req.body.lng) : null;
    if ((lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) || (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180))) {
      throw new HttpError(400, "lat/lng must be valid coordinates");
    }
    const notes = optionalText(req.body?.notes, 2000);
    if (notes === false) throw new HttpError(400, "notes is too long (max 2000 characters)");

    const open = await findOpenMeeting(lead.id);
    if (open) {
      if (Number(open.sales_employee_id) !== Number(req.user.id)) {
        return res.status(409).json({
          error: `A follow-up is already scheduled for this lead${open.sales_employee_name ? ` with ${open.sales_employee_name}` : ""}.`,
          meeting: open,
        });
      }
      if (open.check_in_at) {
        return res.status(409).json({ error: "You are already checked in to this lead. Check out first.", meeting: await loadMeeting(open.id) });
      }
      // Their own booked meeting - check in to it rather than creating a duplicate.
      await inTransaction(async (conn) => {
        await conn.query("UPDATE crm_lead_meetings SET check_in_at = NOW(), check_in_lat = ?, check_in_lng = ? WHERE id = ?", [lat, lng, open.id]);
        await logLeadHistory(conn, lead.id, "VISIT_CHECK_IN", { note: lat !== null ? `at ${lat},${lng}` : null, changedBy: req.user.id });
      });
      return res.json(await loadMeeting(open.id));
    }

    const meetingId = uuid();
    const taskId = uuid();
    const taskTitle = `Site visit - ${lead.company_name || lead.customer_name}`.slice(0, 200);

    await inTransaction(async (conn) => {
      const [[{ now }]] = await conn.query("SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS now");
      const [dueDate, dueTime] = now.split(" ");
      await conn.query(
        `INSERT INTO work_tasks (id, title, description, task_type, priority, source_module, source_id, assigned_to, created_by, due_date, due_time)
         VALUES (?, ?, ?, 'LEAD_MEETING', 'NORMAL', 'LEAD', ?, ?, ?, ?, ?)`,
        [taskId, taskTitle, notes, lead.id, req.user.id, req.user.id, dueDate, dueTime]
      );
      await logTaskHistory(conn, taskId, "CREATE", { toStatus: "OPEN", changedBy: req.user.id, note: "Created from an unplanned lead visit" });

      await conn.query(
        `INSERT INTO crm_lead_meetings
           (id, lead_id, sales_employee_id, scheduled_at, meeting_type, meeting_address, notes, task_id, check_in_at, check_in_lat, check_in_lng)
         VALUES (?, ?, ?, ?, 'SITE_VISIT', ?, ?, ?, ?, ?, ?)`,
        [meetingId, lead.id, req.user.id, now, lead.location, notes, taskId, now, lat, lng]
      );
      // Same stage move as scheduling a meeting; an existing sales rep on the lead is kept.
      await conn.query(
        `UPDATE crm_leads SET pipeline_stage = 'MEETING_SCHEDULED',
                assigned_sales_employee_id = COALESCE(assigned_sales_employee_id, ?), row_version = row_version + 1
          WHERE id = ?`,
        [req.user.id, lead.id]
      );
      await logLeadHistory(conn, lead.id, "MEETING_SCHEDULED", { note: "Unplanned visit", changedBy: req.user.id });
      await logLeadHistory(conn, lead.id, "VISIT_CHECK_IN", { note: lat !== null ? `at ${lat},${lng}` : null, changedBy: req.user.id });
    });

    res.status(201).json(await loadMeeting(meetingId));
  } catch (err) {
    sendError(res, err, "Failed to record unplanned visit");
  }
});

// ---------------------------------------------------------------------------
// Site visit photos (crm_lead_meeting_photos). The assigned sales person adds them while the
// visit is open; a started site visit cannot be ended without at least one (see /complete).
//   GET    /api/crm/meetings/:id/photos                 -> [{ id, file_name, file_type, file_size, created_at }]
//   POST   /api/crm/meetings/:id/photos                 multipart: one image in "file", optional "client_ref"
//   GET    /api/crm/meetings/:id/photos/:photoId/view   streams the image
//   DELETE /api/crm/meetings/:id/photos/:photoId        while the visit is open
// ---------------------------------------------------------------------------
const MAX_VISIT_PHOTOS = 5;
const VISIT_PHOTO_TYPES = { "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/webp": "webp" };
const visitPhotoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
const VISIT_PHOTO_SQL = "SELECT id, file_name, file_type, file_size, created_at FROM crm_lead_meeting_photos";

/** The visit, if the requester is the one running it (or admin) and it is still open. */
async function loadOwnOpenMeeting(req) {
  const meeting = await loadVisibleMeeting(req, req.params.id);
  if (req.user.role !== "admin" && Number(meeting.sales_employee_id) !== Number(req.user.id)) {
    throw new HttpError(403, "Only the assigned sales employee can add photos to this visit");
  }
  if (meeting.status !== "SCHEDULED") throw new HttpError(400, "Photos can only be changed while the visit is open");
  return meeting;
}

/** How many photos a visit has; null when the photo table is not there yet (migration not run). */
async function visitPhotoCount(executor, meetingId) {
  try {
    const [[{ n }]] = await executor.query("SELECT COUNT(*) AS n FROM crm_lead_meeting_photos WHERE meeting_id = ?", [meetingId]);
    return Number(n);
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return null;
    throw err;
  }
}

router.get("/meetings/:id/photos", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const meeting = await loadVisibleMeeting(req, req.params.id);
    const [rows] = await pool.query(`${VISIT_PHOTO_SQL} WHERE meeting_id = ? ORDER BY created_at ASC`, [meeting.id]);
    res.json(rows);
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return res.json([]);
    sendError(res, err, "Failed to load photos");
  }
});

router.post(
  "/meetings/:id/photos",
  auth,
  requirePermission("CRM_VIEW_LEAD"),
  // The visit is checked before the upload body is read.
  async (req, res, next) => {
    try {
      req.visit = await loadOwnOpenMeeting(req);
      next();
    } catch (err) {
      sendError(res, err, "Failed to check the visit");
    }
  },
  (req, res, next) =>
    visitPhotoUpload.single("file")(req, res, (err) => {
      if (!err) return next();
      if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "Photo is too large (max 10 MB)" });
      return res.status(400).json({ error: "Invalid upload. Send one photo in the 'file' field." });
    }),
  async (req, res) => {
    const meeting = req.visit;
    let objectKey = null;
    try {
      if (!req.file) return res.status(400).json({ error: "file is required" });
      const ext = VISIT_PHOTO_TYPES[req.file.mimetype];
      if (!ext) return res.status(400).json({ error: "Only JPG, PNG or WEBP photos can be added" });

      // Sent with every photo, so a retried upload returns the photo already stored.
      const rawRef = req.body ? req.body.client_ref : null;
      const clientRef = typeof rawRef === "string" && /^[A-Za-z0-9-]{8,40}$/.test(rawRef) ? rawRef : null;
      if (clientRef) {
        const [[already]] = await pool.query(`${VISIT_PHOTO_SQL} WHERE meeting_id = ? AND client_ref = ? LIMIT 1`, [meeting.id, clientRef]);
        if (already) return res.status(200).json(already);
      }
      if ((await visitPhotoCount(pool, meeting.id)) >= MAX_VISIT_PHOTOS) {
        return res.status(400).json({ error: `A visit can have at most ${MAX_VISIT_PHOTOS} photos` });
      }

      const fileName = Buffer.from(req.file.originalname || `photo.${ext}`, "latin1").toString("utf8").slice(0, 255);
      const id = uuid();
      objectKey = `crm-visits/${meeting.id}/${uuid()}.${ext}`;
      if (!(await minioClient.bucketExists(process.env.MINIO_BUCKET))) {
        await minioClient.makeBucket(process.env.MINIO_BUCKET, process.env.MINIO_REGION || "us-east-1");
      }
      await minioClient.putObject(process.env.MINIO_BUCKET, objectKey, req.file.buffer, req.file.buffer.length, {
        "Content-Type": req.file.mimetype,
      });
      await pool.query(
        `INSERT INTO crm_lead_meeting_photos (id, meeting_id, lead_id, object_key, file_name, file_type, file_size, client_ref, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, meeting.id, meeting.lead_id, objectKey, fileName, req.file.mimetype, req.file.buffer.length, clientRef, req.user.id]
      );
      const [[row]] = await pool.query(`${VISIT_PHOTO_SQL} WHERE id = ?`, [id]);
      res.status(201).json(row);
    } catch (err) {
      // The file is stored but the row failed: don't leave the file behind.
      if (objectKey) minioClient.removeObject(process.env.MINIO_BUCKET, objectKey).catch(() => {});
      if (err?.code === "ER_DUP_ENTRY") {
        const [[winner]] = await pool
          .query(`${VISIT_PHOTO_SQL} WHERE meeting_id = ? AND client_ref = ? LIMIT 1`, [meeting.id, req.body && req.body.client_ref])
          .catch(() => [[null]]);
        if (winner) return res.status(200).json(winner);
      }
      sendError(res, err, "Failed to upload photo");
    }
  }
);

router.get("/meetings/:id/photos/:photoId/view", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const meeting = await loadVisibleMeeting(req, req.params.id);
    const [[photo]] = await pool.query("SELECT object_key, file_type FROM crm_lead_meeting_photos WHERE id = ? AND meeting_id = ? LIMIT 1", [
      req.params.photoId,
      meeting.id,
    ]);
    if (!photo) throw new HttpError(404, "Photo not found");
    const stream = await minioClient.getObject(process.env.MINIO_BUCKET, photo.object_key);
    res.setHeader("Content-Type", photo.file_type);
    res.setHeader("Content-Disposition", "inline");
    res.setHeader("X-Content-Type-Options", "nosniff");
    stream.on("error", (err) => {
      console.error("Visit photo stream failed:", err.message);
      res.destroy(err);
    });
    stream.pipe(res);
  } catch (err) {
    sendError(res, err, "Failed to load photo");
  }
});

router.delete("/meetings/:id/photos/:photoId", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const meeting = await loadOwnOpenMeeting(req);
    const [[photo]] = await pool.query("SELECT object_key FROM crm_lead_meeting_photos WHERE id = ? AND meeting_id = ? LIMIT 1", [
      req.params.photoId,
      meeting.id,
    ]);
    if (!photo) throw new HttpError(404, "Photo not found");
    await pool.query("DELETE FROM crm_lead_meeting_photos WHERE id = ? AND meeting_id = ?", [req.params.photoId, meeting.id]);
    minioClient.removeObject(process.env.MINIO_BUCKET, photo.object_key).catch((err) => console.error(`Failed to remove visit photo ${photo.object_key}:`, err.message));
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, "Failed to remove photo");
  }
});

// POST /api/crm/meetings/:id/complete -- save the visit outcome. Moves the
// lead's pipeline_stage to VISIT_COMPLETED.
router.post("/meetings/:id/complete", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const meeting = await loadVisibleMeeting(req, req.params.id);
    if (req.user.role !== "admin" && Number(meeting.sales_employee_id) !== Number(req.user.id)) {
      throw new HttpError(403, "Only the assigned sales employee can complete this follow-up");
    }
    if (meeting.status !== "SCHEDULED") throw new HttpError(400, `Cannot complete a follow-up that is ${meeting.status}`);
    // A site visit that was started needs at least one photo from the site (not "Could not visit",
    // which was never started, nor an office follow-up). Skipped until the photo table exists.
    if (meeting.meeting_type === "SITE_VISIT" && meeting.check_in_at) {
      const photos = await visitPhotoCount(pool, meeting.id);
      if (photos !== null && photos < 1) throw new HttpError(400, "Add at least one photo from the site before ending the visit");
    }

    const outcomeNotes = optionalText(req.body?.outcomeNotes, 2000);
    const lat = req.body?.checkOutLat !== undefined ? Number(req.body.checkOutLat) : null;
    const lng = req.body?.checkOutLng !== undefined ? Number(req.body.checkOutLng) : null;

    await inTransaction(async (conn) => {
      await conn.query(
        "UPDATE crm_lead_meetings SET status = 'COMPLETED', outcome_notes = ?, check_out_at = NOW(), check_out_lat = ?, check_out_lng = ? WHERE id = ? AND status = 'SCHEDULED'",
        [outcomeNotes, lat, lng, meeting.id]
      );
      if (meeting.task_id) await logTaskHistory(conn, meeting.task_id, "COMPLETE", { toStatus: "COMPLETED", changedBy: req.user.id, note: outcomeNotes });
      await conn.query("UPDATE work_tasks SET status = 'COMPLETED', completed_at = NOW(), completed_by = ?, completion_note = ? WHERE id = ? AND status IN ('OPEN','IN_PROGRESS')", [req.user.id, outcomeNotes, meeting.task_id]);
      if (meeting.task_id) await followTask(conn, meeting.task_id);
      await conn.query("UPDATE crm_leads SET pipeline_stage = 'VISIT_COMPLETED', row_version = row_version + 1 WHERE id = ?", [meeting.lead_id]);
      await logLeadHistory(conn, meeting.lead_id, "VISIT_COMPLETED", { note: outcomeNotes, changedBy: req.user.id });
    });
    notifyLead(meeting.lead_id, "VISIT_COMPLETED", { actorId: req.user.id, extra: { reason: outcomeNotes } });
    syncReminders([meeting.sales_employee_id]);
    res.json(await loadMeeting(meeting.id));
  } catch (err) {
    sendError(res, err, "Failed to complete follow-up");
  }
});

// POST /api/crm/meetings/:id/cancel
router.post("/meetings/:id/cancel", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const meeting = await loadVisibleMeeting(req, req.params.id);
    const [[lead]] = await pool.query("SELECT * FROM crm_leads WHERE id = ?", [meeting.lead_id]);
    if (!canManageLead(req, lead)) throw new HttpError(403, "You cannot cancel this follow-up");
    if (meeting.status !== "SCHEDULED") throw new HttpError(400, `Cannot cancel a follow-up that is ${meeting.status}`);
    const reason = optionalText(req.body?.reason, 500);
    if (!reason) throw new HttpError(400, "reason is required");

    await inTransaction(async (conn) => {
      await conn.query("UPDATE crm_lead_meetings SET status = 'CANCELLED' WHERE id = ? AND status = 'SCHEDULED'", [meeting.id]);
      if (meeting.task_id) {
        await conn.query("UPDATE work_tasks SET status = 'CANCELLED' WHERE id = ? AND status IN ('OPEN','IN_PROGRESS')", [meeting.task_id]);
        await followTask(conn, meeting.task_id);
        await logTaskHistory(conn, meeting.task_id, "CANCEL", { toStatus: "CANCELLED", note: reason, changedBy: req.user.id });
      }
      await logLeadHistory(conn, meeting.lead_id, "MEETING_CANCELLED", { note: reason, changedBy: req.user.id });
    });
    notifyLead(meeting.lead_id, "MEETING_CANCELLED", { actorId: req.user.id, extra: { reason } });
    syncReminders([meeting.sales_employee_id]);
    res.json(await loadMeeting(meeting.id));
  } catch (err) {
    sendError(res, err, "Failed to cancel follow-up");
  }
});

module.exports = router;
