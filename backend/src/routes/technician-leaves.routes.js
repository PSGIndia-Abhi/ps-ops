// Technician and supervisor leave - /api/technician-leaves
//
// The technician applies in the app with a text reason and/or a voice message. It goes up a chain:
//   1. SUPERVISOR           the supervisor the technician is mapped to (supervisor_technicians)
//   2. SERVICE_COORDINATOR  Service Coordinator(s) of the technician's branch
//   3. OPERATIONS_MANAGER   Operations Manager(s) of the technician's branch
// Each level approves or rejects; levels 1 and 2 may forward it to the next level instead. A level
// with nobody to act (no supervisor mapped, no one with that role in the branch) is skipped.
// A supervisor applies the same way for their own leave; it starts at level 2. Their request is kept
// in the same table: technician_id is the supervisor who applied, supervisor_id is NULL.
// Admin may act at any level. Supervisor and technician: app; Service Coordinator / Operations
// Manager: web and app.
//
// Technician, and a supervisor for their own leave:
//   POST /                 multipart: from_date, to_date (YYYY-MM-DD), reason?, voice? (audio file),
//                          voice_duration_seconds? - reason or voice is required
//   GET  /mine             own requests, newest first
//   POST /:id/cancel       a pending request
// Approvers (supervisor, Service Coordinator, Operations Manager, admin):
//   GET  /inbox            pending requests waiting at the caller's level
//   GET  /count            { pending } for the inbox badge
//   GET  /?status=PENDING|APPROVED|REJECTED|CANCELLED|ALL&from=&to=&technician_id=
//   POST /:id/approve      { note? }
//   POST /:id/reject       { note } (required)
//   POST /:id/forward      { note? } - supervisor -> Service Coordinator -> Operations Manager
//   POST /:id/take-back    who forwarded it, until the next level acts on it; then it waits for them again
// All who can see it (the technician, approvers in scope):
//   GET  /:id              one request with its history and what the caller can do
//   GET  /:id/voice        the voice message (audio stream)

const express = require("express");
const crypto = require("crypto");
const multer = require("multer");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const minioClient = require("../lib/minio");
const C = require("../services/supervisorApp.common");
const { notifyUsers } = require("../services/notifications.service");

const router = express.Router();
router.use(auth);

const LEVELS = ["SUPERVISOR", "SERVICE_COORDINATOR", "OPERATIONS_MANAGER"];
const LEVEL_LABEL = { SUPERVISOR: "Supervisor", SERVICE_COORDINATOR: "Service Coordinator", OPERATIONS_MANAGER: "Operations Manager" };
const LEVEL_ROLE = { SERVICE_COORDINATOR: C.SERVICE_COORDINATOR, OPERATIONS_MANAGER: C.OPERATIONS_MANAGER };
const MAX_DAYS = 60;
const MAX_BACKDATE_DAYS = 30;
const MAX_VOICE_BYTES = 10 * 1024 * 1024;
const AUDIO_EXT = {
  "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/m4a": "m4a", "audio/aac": "aac",
  "audio/ogg": "ogg", "audio/opus": "opus", "audio/webm": "webm", "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav",
  "audio/3gpp": "3gp", "audio/amr": "amr", "video/mp4": "m4a", "video/3gpp": "3gp",
};

// The caller's approver level (null = not an approver). Admin acts at any level ("ANY").
function levelOf(req) {
  if (C.isAdmin(req)) return "ANY";
  if (C.isSupervisor(req)) return "SUPERVISOR";
  const role = C.roleOf(req);
  if (role === C.SERVICE_COORDINATOR) return "SERVICE_COORDINATOR";
  if (role === C.OPERATIONS_MANAGER) return "OPERATIONS_MANAGER";
  return null;
}

const needApplicant = C.needRole((req) => C.isTechnician(req) || C.isSupervisor(req), "Only a technician or a supervisor applies for leave here");
const needApprover = C.needRole((req) => !!levelOf(req), "You do not approve leave");

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_VOICE_BYTES, files: 1, fields: 10 } });
function acceptVoice(req, res, next) {
  upload.single("voice")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "The voice message must be 10 MB or less" });
    return res.status(400).json({ error: "Send the voice message in the 'voice' field" });
  });
}

// Who acts at a level for a request: user ids (empty = nobody, the level is skipped).
async function approversAt(level, reqRow, conn = pool) {
  if (level === "SUPERVISOR") return reqRow.supervisor_id ? [String(reqRow.supervisor_id)] : [];
  return C.usersWithRoles([LEVEL_ROLE[level]], reqRow.branch_id || null, conn);
}

// The first level at or after `from` that has someone to act; the last level when none has.
async function firstStaffedLevel(from, reqRow, conn = pool) {
  for (let i = LEVELS.indexOf(from); i < LEVELS.length; i += 1) {
    if ((await approversAt(LEVELS[i], reqRow, conn)).length) return LEVELS[i];
  }
  return LEVELS[LEVELS.length - 1];
}

// Can this caller act on the request now (it waits at their level, in their scope)?
async function canAct(req, row) {
  if (row.status !== "PENDING") return false;
  const level = levelOf(req);
  if (level === "ANY") return true;
  if (level !== row.current_level) return false;
  if (level === "SUPERVISOR") return String(row.supervisor_id) === String(req.user.id);
  const branch = await C.userBranch(req.user.id);
  return !branch || !row.branch_id || String(branch) === String(row.branch_id);
}

// A take-back is kept as a FORWARDED step to the same level (a real forward always goes up); the API
// calls it TAKEN_BACK.
const isTakeBack = (h) => h.action === "FORWARDED" && !!h.level && h.level === h.to_level;

// May the caller take it back: the last step is their own forward, so nobody has acted since. Returns
// the level it goes back to, or null.
async function takeBackLevel(req, row, conn = pool) {
  if (row.status !== "PENDING") return null;
  const [[last]] = await conn.query("SELECT action, level, to_level, actor_id FROM technician_leave_history WHERE leave_id = ? ORDER BY id DESC LIMIT 1", [row.id]);
  if (!last || last.action !== "FORWARDED" || isTakeBack(last)) return null;
  return String(last.actor_id) === String(req.user.id) && levelOf(req) === last.level ? last.level : null;
}

// What requests the caller may see: { sql, params } on alias l.
async function scope(req) {
  const level = levelOf(req);
  if (level === "ANY") return { sql: "1 = 1", params: [] };
  if (level === "SUPERVISOR") return { sql: "l.supervisor_id = ?", params: [req.user.id] };
  if (level) {
    const branch = await C.userBranch(req.user.id);
    return branch ? { sql: "(l.branch_id = ? OR l.branch_id IS NULL)", params: [branch] } : { sql: "1 = 1", params: [] };
  }
  return { sql: "l.technician_id = ?", params: [req.user.id] };
}

const SELECT = `
  SELECT l.id, l.technician_id, tu.name AS technician_name, tu.phone AS technician_phone, tr.name AS applicant_role, l.branch_id, b.name AS branch_name,
         l.supervisor_id, su.name AS supervisor_name,
         DATE_FORMAT(l.from_date, '%Y-%m-%d') AS from_date, DATE_FORMAT(l.to_date, '%Y-%m-%d') AS to_date, l.days,
         l.reason, l.voice_object_key, l.voice_file_type, l.voice_duration_seconds,
         l.status, l.current_level, l.decided_by, du.name AS decided_by_name,
         DATE_FORMAT(l.decided_at, '%Y-%m-%d %H:%i:%s') AS decided_at, l.decision_note,
         DATE_FORMAT(l.created_at, '%Y-%m-%d %H:%i:%s') AS created_at
    FROM technician_leave_requests l
    JOIN users tu ON tu.id = l.technician_id
    LEFT JOIN roles tr ON tr.id = tu.role_id
    LEFT JOIN users su ON su.id = l.supervisor_id
    LEFT JOIN users du ON du.id = l.decided_by
    LEFT JOIN branches b ON b.id = l.branch_id`;

function shape(r) {
  return {
    id: r.id,
    technician: { id: String(r.technician_id), name: r.technician_name, phone: r.technician_phone },
    // "supervisor" when a supervisor applied for their own leave.
    applicant_role: r.applicant_role || null,
    branch: r.branch_id ? { id: r.branch_id, name: r.branch_name } : null,
    supervisor: r.supervisor_id ? { id: String(r.supervisor_id), name: r.supervisor_name } : null,
    from_date: r.from_date,
    to_date: r.to_date,
    days: Number(r.days),
    reason: r.reason,
    voice: r.voice_object_key
      ? { path: `/api/technician-leaves/${encodeURIComponent(r.id)}/voice`, file_type: r.voice_file_type, duration_seconds: C.num(r.voice_duration_seconds) }
      : null,
    status: r.status,
    current_level: r.current_level,
    current_level_label: LEVEL_LABEL[r.current_level],
    decided_by: r.decided_by ? { id: String(r.decided_by), name: r.decided_by_name } : null,
    decided_at: r.decided_at,
    decision_note: r.decision_note,
    created_at: r.created_at,
  };
}

async function visible(req, id) {
  const sc = await scope(req);
  const [[row]] = await pool.query(`${SELECT} WHERE l.id = ? AND (${sc.sql} OR l.technician_id = ?)`, [id, ...sc.params, req.user.id]);
  if (!row) throw new C.HttpError(404, "Leave request not found");
  return row;
}

function notify(userIds, title, message, leaveId, exceptUserId) {
  notifyUsers(userIds, { type: "TECHNICIAN_LEAVE", title, message, entityType: "technician_leave", entityId: leaveId }, { exceptUserId })
    .catch((err) => console.error("Leave notification failed:", err?.message || err));
}

const range = (r) => (r.from_date === r.to_date ? r.from_date : `${r.from_date} to ${r.to_date}`);

// ---------- technician, or a supervisor for their own leave ----------

router.post("/", needApplicant, acceptVoice, async (req, res) => {
  let voiceKey = null;
  try {
    const from = C.readDate(req.body?.from_date);
    const to = C.readDate(req.body?.to_date);
    if (!from || !to) throw new C.HttpError(400, "Choose the leave dates (YYYY-MM-DD)");
    if (to < from) throw new C.HttpError(400, "The last day cannot be before the first day");
    const [[{ days, back }]] = await pool.query("SELECT DATEDIFF(?, ?) + 1 AS days, DATEDIFF(CURDATE(), ?) AS back", [to, from, from]);
    if (Number(days) > MAX_DAYS) throw new C.HttpError(400, `At most ${MAX_DAYS} days in one request`);
    if (Number(back) > MAX_BACKDATE_DAYS) throw new C.HttpError(400, `Leave can start at most ${MAX_BACKDATE_DAYS} days ago`);
    const reason = C.readText(req.body?.reason, "Reason", { max: 2000 });
    const file = req.file || null;
    if (!reason && !file) throw new C.HttpError(400, "Write the reason or record a voice message");
    let fileType = null;
    if (file) {
      fileType = String(file.mimetype || "").toLowerCase().split(";")[0];
      if (!AUDIO_EXT[fileType]) throw new C.HttpError(400, "The voice message must be an audio file (m4a, mp3, aac, ogg, wav, 3gp)");
      if (!file.size) throw new C.HttpError(400, "The voice message is empty");
    }
    const duration = C.optionalNumber(req.body?.voice_duration_seconds, 0, 3600);

    const [[overlap]] = await pool.query(
      `SELECT id FROM technician_leave_requests
        WHERE technician_id = ? AND status IN ('PENDING','APPROVED') AND from_date <= ? AND to_date >= ? LIMIT 1`,
      [req.user.id, to, from]
    );
    if (overlap) throw new C.HttpError(409, "You already have leave applied for some of these days");

    const branchId = await C.userBranch(req.user.id);
    // A supervisor has no supervisor above them: theirs starts at the Service Coordinator.
    const [[map]] = C.isSupervisor(req)
      ? [[null]]
      : await pool.query("SELECT supervisor_id FROM supervisor_technicians WHERE technician_id = ? LIMIT 1", [req.user.id]);
    const draft = { supervisor_id: map?.supervisor_id || null, branch_id: branchId };
    const level = await firstStaffedLevel("SUPERVISOR", draft);

    const id = crypto.randomUUID();
    if (file) {
      voiceKey = `technician-leaves/${from.slice(0, 7)}/${id}.${AUDIO_EXT[fileType]}`;
      await minioClient.putObject(process.env.MINIO_BUCKET, voiceKey, file.buffer, file.size, { "Content-Type": fileType });
    }
    await C.inTransaction(async (conn) => {
      await conn.query(
        `INSERT INTO technician_leave_requests
           (id, technician_id, branch_id, supervisor_id, from_date, to_date, days, reason,
            voice_object_key, voice_file_type, voice_size_bytes, voice_duration_seconds, status, current_level)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
        [id, req.user.id, branchId, draft.supervisor_id, from, to, Number(days), reason,
          voiceKey, file ? fileType : null, file ? file.size : null, duration, level]
      );
      await conn.query(
        "INSERT INTO technician_leave_history (leave_id, action, level, to_level, note, actor_id) VALUES (?, 'APPLIED', NULL, ?, ?, ?)",
        [id, level, reason, req.user.id]
      );
    });
    const [[row]] = await pool.query(`${SELECT} WHERE l.id = ?`, [id]);
    res.status(201).json({ leave: shape(row) });
    notify(await approversAt(level, draft), `Leave request: ${row.technician_name}`, `${row.days} day(s), ${range(row)}${reason ? ` - ${reason.slice(0, 120)}` : " (voice message)"}`, id, req.user.id);
  } catch (err) {
    if (voiceKey && !res.headersSent) await minioClient.removeObject(process.env.MINIO_BUCKET, voiceKey).catch(() => {});
    C.sendError(res, err, "apply for leave", "technician-leaves");
  }
});

router.get("/mine", needApplicant, async (req, res) => {
  try {
    const [rows] = await pool.query(`${SELECT} WHERE l.technician_id = ? ORDER BY l.created_at DESC LIMIT 200`, [req.user.id]);
    res.json({ leaves: rows.map(shape) });
  } catch (err) {
    C.sendError(res, err, "load your leave requests", "technician-leaves");
  }
});

router.post("/:id/cancel", needApplicant, async (req, res) => {
  try {
    const [[row]] = await pool.query(`${SELECT} WHERE l.id = ? AND l.technician_id = ?`, [req.params.id, req.user.id]);
    if (!row) throw new C.HttpError(404, "Leave request not found");
    await C.inTransaction(async (conn) => {
      const [r] = await conn.query("UPDATE technician_leave_requests SET status = 'CANCELLED' WHERE id = ? AND status = 'PENDING'", [row.id]);
      if (!r.affectedRows) throw new C.HttpError(409, "Only a pending request can be cancelled");
      await conn.query(
        "INSERT INTO technician_leave_history (leave_id, action, level, note, actor_id) VALUES (?, 'CANCELLED', NULL, NULL, ?)",
        [row.id, req.user.id]
      );
    });
    const [[after]] = await pool.query(`${SELECT} WHERE l.id = ?`, [row.id]);
    res.json({ leave: shape(after) });
    notify(await approversAt(row.current_level, row), `Leave cancelled: ${row.technician_name}`, range(row), row.id, req.user.id);
  } catch (err) {
    C.sendError(res, err, "cancel the leave request", "technician-leaves");
  }
});

// ---------- approvers ----------

// Pending requests waiting at the caller's level, oldest first.
async function inboxWhere(req) {
  const level = levelOf(req);
  if (level === "ANY") return { sql: "l.status = 'PENDING'", params: [] };
  if (level === "SUPERVISOR") return { sql: "l.status = 'PENDING' AND l.current_level = 'SUPERVISOR' AND l.supervisor_id = ?", params: [req.user.id] };
  const branch = await C.userBranch(req.user.id);
  return branch
    ? { sql: "l.status = 'PENDING' AND l.current_level = ? AND (l.branch_id = ? OR l.branch_id IS NULL)", params: [level, branch] }
    : { sql: "l.status = 'PENDING' AND l.current_level = ?", params: [level] };
}

router.get("/inbox", needApprover, async (req, res) => {
  try {
    const w = await inboxWhere(req);
    const [rows] = await pool.query(`${SELECT} WHERE ${w.sql} ORDER BY l.created_at ASC LIMIT 500`, w.params);
    res.json({ level: levelOf(req), leaves: rows.map(shape) });
  } catch (err) {
    C.sendError(res, err, "load the leave requests", "technician-leaves");
  }
});

router.get("/count", needApprover, async (req, res) => {
  try {
    const w = await inboxWhere(req);
    const [[{ n }]] = await pool.query(`SELECT COUNT(*) AS n FROM technician_leave_requests l WHERE ${w.sql}`, w.params);
    res.json({ pending: Number(n) });
  } catch (err) {
    C.sendError(res, err, "count the leave requests", "technician-leaves");
  }
});

router.get("/", needApprover, async (req, res) => {
  try {
    const sc = await scope(req);
    const where = [sc.sql];
    const params = [...sc.params];
    const status = String(req.query.status || "ALL").toUpperCase();
    if (["PENDING", "APPROVED", "REJECTED", "CANCELLED"].includes(status)) {
      where.push("l.status = ?");
      params.push(status);
    } else if (status !== "ALL") throw new C.HttpError(400, "Unknown status");
    const tech = typeof req.query.technician_id === "string" ? req.query.technician_id.trim() : "";
    if (tech) {
      where.push("l.technician_id = ?");
      params.push(tech);
    }
    // Leave days that touch the period.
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
    C.sendError(res, err, "load the leave requests", "technician-leaves");
  }
});

router.get("/:id", async (req, res) => {
  try {
    if (!req.user?.id) throw new C.HttpError(403, "You do not have access to this");
    const row = await visible(req, req.params.id);
    const [history] = await pool.query(
      `SELECT h.action, h.level, h.to_level, h.note, u.name AS by_name, DATE_FORMAT(h.created_at, '%Y-%m-%d %H:%i:%s') AS at
         FROM technician_leave_history h JOIN users u ON u.id = h.actor_id
        WHERE h.leave_id = ? ORDER BY h.created_at, h.id`,
      [row.id]
    );
    const act = await canAct(req, row);
    const level = levelOf(req) === "ANY" ? row.current_level : levelOf(req);
    res.json({
      leave: {
        ...shape(row),
        history: history.map((h) => ({ action: isTakeBack(h) ? "TAKEN_BACK" : h.action, level: h.level, to_level: h.to_level, note: h.note, by: h.by_name, at: h.at })),
        can_approve: act,
        can_reject: act,
        can_forward: act && level !== "OPERATIONS_MANAGER",
        can_take_back: !!(await takeBackLevel(req, row)),
        can_cancel: row.status === "PENDING" && String(row.technician_id) === String(req.user.id),
      },
    });
  } catch (err) {
    C.sendError(res, err, "load the leave request", "technician-leaves");
  }
});

router.get("/:id/voice", async (req, res) => {
  try {
    if (!req.user?.id) throw new C.HttpError(403, "You do not have access to this");
    const row = await visible(req, req.params.id);
    if (!row.voice_object_key) throw new C.HttpError(404, "No voice message");
    const stream = await minioClient.getObject(process.env.MINIO_BUCKET, row.voice_object_key);
    res.setHeader("Content-Type", row.voice_file_type || "audio/mpeg");
    res.setHeader("Content-Disposition", `inline; filename="leave-${row.id}"`);
    res.setHeader("Cache-Control", "private, max-age=3600");
    stream.on("error", () => (res.headersSent ? res.destroy() : res.status(500).end()));
    stream.pipe(res);
  } catch (err) {
    C.sendError(res, err, "load the voice message", "technician-leaves");
  }
});

// Approve / reject / forward. Locks the row so two approvers acting at once cannot both win.
async function act(req, res, action) {
  try {
    const row = await visible(req, req.params.id);
    const note = C.readText(req.body?.note, action === "REJECTED" ? "Reason for rejecting" : "Note", { required: action === "REJECTED", min: 3, max: 1000 });
    let nextLevel = null;
    await C.inTransaction(async (conn) => {
      const [[cur]] = await conn.query("SELECT status, current_level, supervisor_id, branch_id FROM technician_leave_requests WHERE id = ? FOR UPDATE", [row.id]);
      if (cur.status !== "PENDING") throw new C.HttpError(409, `This request is already ${cur.status.toLowerCase()}`);
      if (!(await canAct(req, { ...row, ...cur }))) throw new C.HttpError(403, `This request is waiting for the ${LEVEL_LABEL[cur.current_level]}`);
      if (action === "FORWARDED") {
        const i = LEVELS.indexOf(cur.current_level);
        if (i >= LEVELS.length - 1) throw new C.HttpError(400, "The Operations Manager approves or rejects; it cannot be forwarded");
        nextLevel = await firstStaffedLevel(LEVELS[i + 1], cur, conn);
        await conn.query("UPDATE technician_leave_requests SET current_level = ? WHERE id = ?", [nextLevel, row.id]);
      } else {
        await conn.query(
          "UPDATE technician_leave_requests SET status = ?, decided_by = ?, decided_at = NOW(), decision_note = ? WHERE id = ?",
          [action, req.user.id, note, row.id]
        );
      }
      await conn.query(
        "INSERT INTO technician_leave_history (leave_id, action, level, to_level, note, actor_id) VALUES (?, ?, ?, ?, ?, ?)",
        [row.id, action, cur.current_level, nextLevel, note, req.user.id]
      );
    });
    const [[after]] = await pool.query(`${SELECT} WHERE l.id = ?`, [row.id]);
    res.json({ leave: shape(after) });

    if (action === "FORWARDED") {
      notify(await approversAt(nextLevel, row), `Leave request: ${row.technician_name}`, `Forwarded by the ${LEVEL_LABEL[row.current_level]} - ${row.days} day(s), ${range(row)}`, row.id, req.user.id);
      notify([row.technician_id], "Leave request forwarded", `Your leave (${range(row)}) is now with the ${LEVEL_LABEL[nextLevel]}`, row.id, req.user.id);
    } else {
      const word = action === "APPROVED" ? "approved" : "rejected";
      notify([row.technician_id], `Leave ${word}`, `${range(row)}${note ? ` - ${note}` : ""}`, row.id, req.user.id);
      // The supervisor hears the outcome when someone above them decided.
      if (row.supervisor_id && row.current_level !== "SUPERVISOR") {
        notify([row.supervisor_id], `Leave ${word}: ${row.technician_name}`, range(row), row.id, req.user.id);
      }
    }
  } catch (err) {
    C.sendError(res, err, "update the leave request", "technician-leaves");
  }
}

router.post("/:id/take-back", needApprover, async (req, res) => {
  try {
    const row = await visible(req, req.params.id);
    let from = null;
    let level = null;
    await C.inTransaction(async (conn) => {
      const [[cur]] = await conn.query("SELECT id, status, current_level FROM technician_leave_requests WHERE id = ? FOR UPDATE", [row.id]);
      if (cur.status !== "PENDING") throw new C.HttpError(409, `This request is already ${cur.status.toLowerCase()}`);
      level = await takeBackLevel(req, cur, conn);
      if (!level) throw new C.HttpError(409, "It can no longer be taken back");
      from = cur.current_level;
      await conn.query("UPDATE technician_leave_requests SET current_level = ? WHERE id = ?", [level, row.id]);
      await conn.query("INSERT INTO technician_leave_history (leave_id, action, level, to_level, actor_id) VALUES (?, 'FORWARDED', ?, ?, ?)", [row.id, level, level, req.user.id]);
    });
    const [[after]] = await pool.query(`${SELECT} WHERE l.id = ?`, [row.id]);
    res.json({ leave: shape(after) });
    notify(await approversAt(from, row), `Leave request taken back: ${row.technician_name}`, `The ${LEVEL_LABEL[level]} will answer it - ${range(row)}`, row.id, req.user.id);
    notify([row.technician_id], "Leave request update", `Your leave (${range(row)}) is with the ${LEVEL_LABEL[level]} again`, row.id, req.user.id);
  } catch (err) {
    C.sendError(res, err, "take back the leave request", "technician-leaves");
  }
});

router.post("/:id/approve", needApprover, (req, res) => act(req, res, "APPROVED"));
router.post("/:id/reject", needApprover, (req, res) => act(req, res, "REJECTED"));
router.post("/:id/forward", needApprover, (req, res) => act(req, res, "FORWARDED"));

module.exports = router;
