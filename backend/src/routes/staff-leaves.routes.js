// Staff leave - /api/staff-leaves (website: every staff panel's "Leave" link; Service Coordinator and
// Operations Manager also in Feedback Desk > Requests > Leaves)
//
// A login applies for leave; it goes to their reporting manager in the user hierarchy (user_hierarchy,
// primary line first). That manager approves, rejects, or forwards it to their own reporting manager;
// the top of the chain (nobody above) approves or rejects. Admin may act on any pending request.
// Without a reporting manager a login cannot apply (admin sets it in the hierarchy).
// Technicians and supervisors are not here: their leave is /api/technician-leaves (app).
// Who forwarded a request may take it back until the next manager acts on it; then it waits for them again.
// Migration: data/migrations/20270103_staff_leaves.sql.
//
//   GET  /me                  { manager: {id,name} | null, can_apply, reason?, has_team } - who my leave goes to
//   POST /                    { from_date, to_date, reason }
//   GET  /mine                my requests, newest first
//   POST /:id/cancel          mine, while pending
//   GET  /inbox               pending requests waiting for me (admin: every pending one), oldest first
//   GET  /count               { pending } - the inbox size
//   GET  /team?status=&from=&to=   requests waiting for me or that passed through me (admin: all)
//   GET  /:id                 one request + history + what I may do
//   POST /:id/approve|reject|forward   { note? } - reject needs a note
//   POST /:id/take-back       mine to take back: I forwarded it and nobody has acted since

const express = require("express");
const crypto = require("crypto");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const C = require("../services/supervisorApp.common");
const { notifyUsers } = require("../services/notifications.service");

const router = express.Router();
router.use(auth);

const MAX_DAYS = 60;
const NOT_HERE = ["client", "temporary_worker", "technician", "supervisor"];
const STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"];
const LINE_NOW = "h.effective_from <= CURDATE() AND (h.effective_to IS NULL OR h.effective_to >= CURDATE())";

// Technicians and supervisors have their own leave in the app; clients / temporary workers none.
function needStaff(req, res, next) {
  const role = C.roleOf(req);
  if (!req.user?.id || NOT_HERE.includes(role) || NOT_HERE.includes(req.user?.role)) {
    return res.status(403).json({ error: "Leave for your login is in the app" });
  }
  return next();
}

/** The user's reporting manager today (primary line first, then the oldest), or null. */
async function reportingManager(userId, conn = pool) {
  const [[row]] = await conn.query(
    `SELECT u.id, u.name FROM user_hierarchy h JOIN users u ON u.id = h.manager_user_id
      WHERE h.user_id = ? AND u.is_active = 1 AND h.manager_user_id <> h.user_id AND ${LINE_NOW}
      ORDER BY h.is_primary DESC, h.effective_from ASC, h.id ASC LIMIT 1`,
    [userId]
  );
  return row ? { id: String(row.id), name: row.name } : null;
}

const SELECT = `
  SELECT l.id, l.user_id, au.name AS applicant_name, au.phone AS applicant_phone, ar.name AS applicant_role,
         DATE_FORMAT(l.from_date, '%Y-%m-%d') AS from_date, DATE_FORMAT(l.to_date, '%Y-%m-%d') AS to_date, l.days,
         l.reason, l.status, l.current_approver_id, cu.name AS approver_name,
         l.decided_by, du.name AS decided_by_name, DATE_FORMAT(l.decided_at, '%Y-%m-%d %H:%i:%s') AS decided_at, l.decision_note,
         DATE_FORMAT(l.created_at, '%Y-%m-%d %H:%i:%s') AS created_at
    FROM staff_leave_requests l
    JOIN users au ON au.id = l.user_id
    LEFT JOIN roles ar ON ar.id = au.role_id
    JOIN users cu ON cu.id = l.current_approver_id
    LEFT JOIN users du ON du.id = l.decided_by`;

function shape(r) {
  return {
    id: r.id,
    applicant: { id: String(r.user_id), name: r.applicant_name, phone: r.applicant_phone, role: r.applicant_role || null },
    from_date: r.from_date,
    to_date: r.to_date,
    days: Number(r.days),
    reason: r.reason,
    status: r.status,
    approver: { id: String(r.current_approver_id), name: r.approver_name },
    decided_by: r.decided_by ? { id: String(r.decided_by), name: r.decided_by_name } : null,
    decided_at: r.decided_at,
    decision_note: r.decision_note,
    created_at: r.created_at,
  };
}

// A take-back is kept as a FORWARDED step to oneself (a real forward never is); the API calls it TAKEN_BACK.
const isTakeBack = (h) => h.action === "FORWARDED" && h.to_user_id !== null && String(h.actor_id) === String(h.to_user_id);

// Step x was taken back: the very next step of that request is a take-back.
const TAKEN_BACK_X = `EXISTS (SELECT 1 FROM staff_leave_history b
   WHERE b.leave_id = x.leave_id AND b.action = 'FORWARDED' AND b.actor_id = b.to_user_id
     AND b.id = (SELECT MIN(n.id) FROM staff_leave_history n WHERE n.leave_id = x.leave_id AND n.id > x.id))`;

const range = (r) => (r.from_date === r.to_date ? r.from_date : `${r.from_date} to ${r.to_date}`);

function notify(userIds, title, message, leaveId, exceptUserId) {
  notifyUsers(userIds, { type: "STAFF_LEAVE", title, message, entityType: "staff_leave", entityId: leaveId }, { exceptUserId })
    .catch((err) => console.error("Staff leave notification failed:", err?.message || err));
}

// Requests the caller may see: own, waiting for them, or that passed through them (admin: all). One that
// was taken back from them before they acted is no longer theirs to see.
function visibleSql(req) {
  if (C.isAdmin(req)) return { sql: "1 = 1", params: [] };
  return {
    sql: `(l.user_id = ? OR l.current_approver_id = ? OR EXISTS (SELECT 1 FROM staff_leave_history x WHERE x.leave_id = l.id AND (x.actor_id = ? OR (x.to_user_id = ? AND NOT ${TAKEN_BACK_X}))))`,
    params: [req.user.id, req.user.id, req.user.id, req.user.id],
  };
}

async function visible(req, id) {
  const v = visibleSql(req);
  const [[row]] = await pool.query(`${SELECT} WHERE l.id = ? AND ${v.sql}`, [id, ...v.params]);
  if (!row) throw new C.HttpError(404, "Leave request not found");
  return row;
}

const canAct = (req, row) =>
  row.status === "PENDING" && (C.isAdmin(req) || String(row.current_approver_id) === String(req.user.id)) && String(row.user_id) !== String(req.user.id);

// Where a forward goes: the current approver's reporting manager - not the applicant, nor someone it
// already passed (reporting loops exist in the hierarchy). One it was taken back from may get it again.
async function forwardTarget(row, conn = pool) {
  const next = await reportingManager(row.current_approver_id, conn);
  if (!next) return null;
  if (next.id === String(row.user_id)) return null;
  const [[seen]] = await conn.query(`SELECT 1 AS hit FROM staff_leave_history x WHERE x.leave_id = ? AND x.to_user_id = ? AND NOT ${TAKEN_BACK_X} LIMIT 1`, [row.id, next.id]);
  return seen ? null : next;
}

// May the caller take it back: the last step is their own forward, so nobody has acted since.
async function canTakeBack(req, row, conn = pool) {
  if (row.status !== "PENDING" || C.isAdmin(req)) return false;
  const [[last]] = await conn.query("SELECT action, actor_id, to_user_id FROM staff_leave_history WHERE leave_id = ? ORDER BY id DESC LIMIT 1", [row.id]);
  return !!last && last.action === "FORWARDED" && !isTakeBack(last) && String(last.actor_id) === String(req.user.id);
}

// ---------- applicant ----------

router.get("/me", needStaff, async (req, res) => {
  try {
    const manager = await reportingManager(req.user.id);
    // Does anyone report to them (the Team requests tab)?
    const [[report]] = await pool.query(
      `SELECT 1 AS hit FROM user_hierarchy h JOIN users u ON u.id = h.user_id
        WHERE h.manager_user_id = ? AND h.user_id <> h.manager_user_id AND u.is_active = 1 AND ${LINE_NOW} LIMIT 1`,
      [req.user.id]
    );
    res.json({
      has_team: !!report,
      manager,
      can_apply: !!manager,
      reason: manager ? null : "You have no reporting manager in the hierarchy yet. Ask admin to set it, then apply.",
    });
  } catch (err) {
    C.sendError(res, err, "load your leave details", "staff-leaves");
  }
});

router.post("/", needStaff, async (req, res) => {
  try {
    const from = C.readDate(req.body?.from_date);
    const to = C.readDate(req.body?.to_date);
    if (!from || !to) throw new C.HttpError(400, "Choose the leave dates (YYYY-MM-DD)");
    if (to < from) throw new C.HttpError(400, "The last day cannot be before the first day");
    const [[{ days, back }]] = await pool.query("SELECT DATEDIFF(?, ?) + 1 AS days, DATEDIFF(CURDATE(), ?) AS back", [to, from, from]);
    if (Number(days) > MAX_DAYS) throw new C.HttpError(400, `At most ${MAX_DAYS} days in one request`);
    if (Number(back) > 0) throw new C.HttpError(400, "Leave cannot start on a past date");
    const reason = C.readText(req.body?.reason, "Reason", { required: true, min: 3, max: 2000 });

    const manager = await reportingManager(req.user.id);
    if (!manager) throw new C.HttpError(400, "You have no reporting manager in the hierarchy yet. Ask admin to set it, then apply.");
    const [[overlap]] = await pool.query(
      "SELECT id FROM staff_leave_requests WHERE user_id = ? AND status IN ('PENDING','APPROVED') AND from_date <= ? AND to_date >= ? LIMIT 1",
      [req.user.id, to, from]
    );
    if (overlap) throw new C.HttpError(409, "You already have leave applied for some of these days");

    const id = crypto.randomUUID();
    await C.inTransaction(async (conn) => {
      await conn.query(
        "INSERT INTO staff_leave_requests (id, user_id, from_date, to_date, days, reason, current_approver_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [id, req.user.id, from, to, Number(days), reason, manager.id]
      );
      await conn.query("INSERT INTO staff_leave_history (leave_id, action, actor_id, to_user_id) VALUES (?, 'APPLIED', ?, ?)", [id, req.user.id, manager.id]);
    });
    const [[row]] = await pool.query(`${SELECT} WHERE l.id = ?`, [id]);
    res.status(201).json({ leave: shape(row) });
    notify([manager.id], `Leave request: ${row.applicant_name}`, `${row.days} day(s), ${range(row)}`, id, req.user.id);
  } catch (err) {
    C.sendError(res, err, "send the leave request", "staff-leaves");
  }
});

router.get("/mine", needStaff, async (req, res) => {
  try {
    const [rows] = await pool.query(`${SELECT} WHERE l.user_id = ? ORDER BY l.created_at DESC LIMIT 200`, [req.user.id]);
    res.json({ leaves: rows.map(shape) });
  } catch (err) {
    C.sendError(res, err, "load your leave requests", "staff-leaves");
  }
});

router.post("/:id/cancel", async (req, res) => {
  try {
    let row;
    await C.inTransaction(async (conn) => {
      const [[cur]] = await conn.query("SELECT id, user_id, status, current_approver_id FROM staff_leave_requests WHERE id = ? FOR UPDATE", [req.params.id]);
      if (!cur || String(cur.user_id) !== String(req.user.id)) throw new C.HttpError(404, "Leave request not found");
      if (cur.status !== "PENDING") throw new C.HttpError(409, `This request is already ${cur.status.toLowerCase()}`);
      await conn.query("UPDATE staff_leave_requests SET status = 'CANCELLED' WHERE id = ?", [cur.id]);
      await conn.query("INSERT INTO staff_leave_history (leave_id, action, actor_id) VALUES (?, 'CANCELLED', ?)", [cur.id, req.user.id]);
      row = cur;
    });
    const [[after]] = await pool.query(`${SELECT} WHERE l.id = ?`, [row.id]);
    res.json({ leave: shape(after) });
    notify([row.current_approver_id], `Leave cancelled: ${after.applicant_name}`, range(after), row.id, req.user.id);
  } catch (err) {
    C.sendError(res, err, "cancel the leave request", "staff-leaves");
  }
});

// ---------- approvers ----------

function inboxSql(req) {
  return C.isAdmin(req)
    ? { sql: "l.status = 'PENDING' AND l.user_id <> ?", params: [req.user.id] }
    : { sql: "l.status = 'PENDING' AND l.current_approver_id = ?", params: [req.user.id] };
}

router.get("/inbox", async (req, res) => {
  try {
    const w = inboxSql(req);
    const [rows] = await pool.query(`${SELECT} WHERE ${w.sql} ORDER BY l.created_at ASC LIMIT 500`, w.params);
    res.json({ leaves: rows.map(shape) });
  } catch (err) {
    C.sendError(res, err, "load the leave requests", "staff-leaves");
  }
});

router.get("/count", async (req, res) => {
  try {
    const w = inboxSql(req);
    const [[{ n }]] = await pool.query(`SELECT COUNT(*) AS n FROM staff_leave_requests l WHERE ${w.sql}`, w.params);
    res.json({ pending: Number(n) });
  } catch (err) {
    C.sendError(res, err, "count the leave requests", "staff-leaves");
  }
});

// The team's requests: waiting for me or that passed through me (not my own).
router.get("/team", async (req, res) => {
  try {
    const v = visibleSql(req);
    const where = [v.sql, "l.user_id <> ?"];
    const params = [...v.params, req.user.id];
    const status = String(req.query.status || "ALL").toUpperCase();
    if (STATUSES.includes(status)) {
      where.push("l.status = ?");
      params.push(status);
    } else if (status !== "ALL") throw new C.HttpError(400, "Unknown status");
    const from = C.readDate(req.query.from);
    const to = C.readDate(req.query.to);
    if (from) {
      where.push("l.to_date >= ?");
      params.push(from);
    }
    if (to) {
      where.push("l.from_date <= ?");
      params.push(to);
    }
    const [rows] = await pool.query(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY l.from_date DESC, l.created_at DESC LIMIT 500`, params);
    res.json({ leaves: rows.map(shape) });
  } catch (err) {
    C.sendError(res, err, "load the leave requests", "staff-leaves");
  }
});

router.get("/:id", async (req, res) => {
  try {
    const row = await visible(req, req.params.id);
    const [history] = await pool.query(
      `SELECT h.action, h.actor_id, h.to_user_id, h.note, u.name AS by_name, t.name AS to_name, DATE_FORMAT(h.created_at, '%Y-%m-%d %H:%i:%s') AS at
         FROM staff_leave_history h JOIN users u ON u.id = h.actor_id LEFT JOIN users t ON t.id = h.to_user_id
        WHERE h.leave_id = ? ORDER BY h.created_at, h.id`,
      [row.id]
    );
    const act = canAct(req, row);
    const next = act ? await forwardTarget(row) : null;
    res.json({
      leave: {
        ...shape(row),
        history: history.map((h) =>
          isTakeBack(h)
            ? { action: "TAKEN_BACK", note: h.note, by: h.by_name, to: null, at: h.at }
            : { action: h.action, note: h.note, by: h.by_name, to: h.to_name || null, at: h.at }
        ),
        can_approve: act,
        can_reject: act,
        can_forward: !!next,
        forward_to: next,
        can_take_back: await canTakeBack(req, row),
        can_cancel: row.status === "PENDING" && String(row.user_id) === String(req.user.id),
      },
    });
  } catch (err) {
    C.sendError(res, err, "load the leave request", "staff-leaves");
  }
});

async function act(req, res, action) {
  try {
    const row = await visible(req, req.params.id);
    const note = C.readText(req.body?.note, action === "REJECTED" ? "Reason for rejecting" : "Note", { required: action === "REJECTED", min: 3, max: 1000 });
    let next = null;
    await C.inTransaction(async (conn) => {
      const [[cur]] = await conn.query("SELECT id, user_id, status, current_approver_id FROM staff_leave_requests WHERE id = ? FOR UPDATE", [row.id]);
      if (cur.status !== "PENDING") throw new C.HttpError(409, `This request is already ${cur.status.toLowerCase()}`);
      if (!canAct(req, cur)) throw new C.HttpError(403, "This request is not waiting for you");
      if (action === "FORWARDED") {
        next = await forwardTarget(cur, conn);
        if (!next) throw new C.HttpError(400, "There is nobody above in the hierarchy to forward to: approve or reject it");
        await conn.query("UPDATE staff_leave_requests SET current_approver_id = ? WHERE id = ?", [next.id, cur.id]);
      } else {
        await conn.query("UPDATE staff_leave_requests SET status = ?, decided_by = ?, decided_at = NOW(), decision_note = ? WHERE id = ?", [action, req.user.id, note, cur.id]);
      }
      await conn.query("INSERT INTO staff_leave_history (leave_id, action, actor_id, to_user_id, note) VALUES (?, ?, ?, ?, ?)", [
        cur.id,
        action,
        req.user.id,
        next ? next.id : null,
        note,
      ]);
    });
    const [[after]] = await pool.query(`${SELECT} WHERE l.id = ?`, [row.id]);
    res.json({ leave: shape(after) });
    if (action === "FORWARDED") {
      notify([next.id], `Leave request: ${row.applicant_name}`, `Forwarded by ${row.approver_name} - ${row.days} day(s), ${range(row)}`, row.id, req.user.id);
      notify([row.user_id], "Leave request forwarded", `Your leave (${range(row)}) is now with ${next.name}`, row.id, req.user.id);
    } else {
      notify([row.user_id], `Leave ${action === "APPROVED" ? "approved" : "rejected"}`, `${range(row)}${note ? ` - ${note}` : ""}`, row.id, req.user.id);
    }
  } catch (err) {
    C.sendError(res, err, "update the leave request", "staff-leaves");
  }
}

router.post("/:id/take-back", async (req, res) => {
  try {
    const row = await visible(req, req.params.id);
    let from = null;
    await C.inTransaction(async (conn) => {
      const [[cur]] = await conn.query("SELECT id, user_id, status, current_approver_id FROM staff_leave_requests WHERE id = ? FOR UPDATE", [row.id]);
      if (cur.status !== "PENDING") throw new C.HttpError(409, `This request is already ${cur.status.toLowerCase()}`);
      if (!(await canTakeBack(req, cur, conn))) throw new C.HttpError(409, "It can no longer be taken back");
      from = cur.current_approver_id;
      await conn.query("UPDATE staff_leave_requests SET current_approver_id = ? WHERE id = ?", [req.user.id, cur.id]);
      await conn.query("INSERT INTO staff_leave_history (leave_id, action, actor_id, to_user_id) VALUES (?, 'FORWARDED', ?, ?)", [cur.id, req.user.id, req.user.id]);
    });
    const [[after]] = await pool.query(`${SELECT} WHERE l.id = ?`, [row.id]);
    res.json({ leave: shape(after) });
    notify([from], `Leave request taken back: ${after.applicant_name}`, `${after.approver_name} will answer it - ${range(after)}`, row.id, req.user.id);
    notify([row.user_id], "Leave request update", `Your leave (${range(after)}) is with ${after.approver_name} again`, row.id, req.user.id);
  } catch (err) {
    C.sendError(res, err, "take back the leave request", "staff-leaves");
  }
});

router.post("/:id/approve", (req, res) => act(req, res, "APPROVED"));
router.post("/:id/reject", (req, res) => act(req, res, "REJECTED"));
router.post("/:id/forward", (req, res) => act(req, res, "FORWARDED"));

module.exports = router;
