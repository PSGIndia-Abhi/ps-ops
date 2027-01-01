// Department requests - /api/department-requests (website: Feedback Desk > Requests, "Send request")
//
// Any staff login sends a request to a department (Admin > Departments, org_units): subject, message,
// priority (NORMAL / URGENT) and an optional file or photo. The department's current members
// (user_org_units) get a notification, see it under Requests, reply and mark it Done; the sender gets a
// notification and sees the status and the reply. The sender may cancel it while it is open.
// Migration: data/migrations/20270102_department_requests.sql.
//
//   GET  /departments            [{ id, name }] - active departments to send to
//   GET  /                       { received: [...], sent: [...], my_departments: [{ id, name }] }
//                                received = sent to my departments (admin: every request); sent = mine
//   GET  /counts                 { received_open, sent_open }
//   POST /                       multipart: org_unit_id, subject, message, priority?, attachment? (file)
//   POST /:id/done   { reply? }  a member of the department (or admin), while OPEN
//   POST /:id/cancel             the sender, while OPEN
//   GET  /:id/attachment         the file (the sender, the department's members, admin)

const express = require("express");
const crypto = require("crypto");
const multer = require("multer");
const auth = require("../middleware/auth.middleware");
const { pool } = require("../../db");
const minioClient = require("../lib/minio");
const { notifyUsers } = require("../services/notifications.service");

const router = express.Router();
router.use(auth);

const NOT_STAFF = ["client", "temporary_worker"];
const PRIORITIES = ["NORMAL", "URGENT"];
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const FILE_TYPES = {
  "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/webp": "webp",
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "text/plain": "txt",
};
// Members on the date: the same rule as utils/hierarchy.js.
const MEMBER_NOW = "m.effective_from <= CURDATE() AND (m.effective_to IS NULL OR m.effective_to >= CURDATE())";

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendError(res, err, what) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  console.error(`department-requests: failed to ${what}:`, err);
  return res.status(500).json({ error: `Failed to ${what}` });
}

const roleOf = (req) => req.user?.role_name || req.user?.role || "";
const isAdmin = (req) => req.user?.role === "admin" || roleOf(req) === "admin";

function needStaff(req, res, next) {
  if (!req.user?.id || NOT_STAFF.includes(roleOf(req)) || NOT_STAFF.includes(req.user?.role)) {
    return res.status(403).json({ error: "Only staff can send requests" });
  }
  return next();
}
router.use(needStaff);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 10 } });
function acceptFile(req, res, next) {
  upload.single("attachment")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "The file must be 10 MB or less" });
    return res.status(400).json({ error: "Send the file in the 'attachment' field" });
  });
}

function text(value, label, { max = 200, required = false } = {}) {
  const v = value === null || value === undefined ? "" : String(value).trim();
  if (required && !v) throw new HttpError(400, `${label} is required`);
  if (v.length > max) throw new HttpError(400, `${label} can be at most ${max} characters`);
  return v || null;
}

async function myDepartments(userId) {
  const [rows] = await pool.query(
    `SELECT DISTINCT o.id, o.name FROM user_org_units m JOIN org_units o ON o.id = m.org_unit_id
      WHERE m.user_id = ? AND o.is_active = 1 AND ${MEMBER_NOW} ORDER BY o.name`,
    [userId]
  );
  return rows;
}

async function membersOf(orgUnitId) {
  const [rows] = await pool.query(
    `SELECT DISTINCT m.user_id FROM user_org_units m JOIN users u ON u.id = m.user_id
      WHERE m.org_unit_id = ? AND u.is_active = 1 AND ${MEMBER_NOW}`,
    [orgUnitId]
  );
  return rows.map((r) => String(r.user_id));
}

const SELECT = `
  SELECT r.id, r.subject, r.message, r.priority, r.status, r.reply,
         r.attachment_name, r.attachment_type, r.attachment_size_bytes, (r.attachment_object_key IS NOT NULL) AS has_file,
         r.org_unit_id, o.name AS department_name,
         r.from_user_id, fu.name AS from_name, fr.name AS from_role,
         r.done_by, du.name AS done_by_name,
         DATE_FORMAT(r.done_at, '%Y-%m-%d %H:%i:%s') AS done_at,
         DATE_FORMAT(r.created_at, '%Y-%m-%d %H:%i:%s') AS created_at
    FROM department_requests r
    JOIN org_units o ON o.id = r.org_unit_id
    JOIN users fu ON fu.id = r.from_user_id
    LEFT JOIN roles fr ON fr.id = fu.role_id
    LEFT JOIN users du ON du.id = r.done_by`;

function shape(r) {
  return {
    id: r.id,
    subject: r.subject,
    message: r.message,
    priority: r.priority,
    status: r.status,
    reply: r.reply,
    department: { id: r.org_unit_id, name: r.department_name },
    from: { id: String(r.from_user_id), name: r.from_name, role: r.from_role || null },
    attachment: Number(r.has_file)
      ? { name: r.attachment_name, type: r.attachment_type, size: r.attachment_size_bytes, path: `/api/department-requests/${encodeURIComponent(r.id)}/attachment` }
      : null,
    done_by: r.done_by ? { id: String(r.done_by), name: r.done_by_name } : null,
    done_at: r.done_at,
    created_at: r.created_at,
  };
}

// Open first, urgent first, newest first.
const ORDER = "ORDER BY (r.status = 'OPEN') DESC, (r.priority = 'URGENT') DESC, r.created_at DESC";

function notify(userIds, title, message, id, exceptUserId) {
  notifyUsers(userIds, { type: "DEPARTMENT_REQUEST", title, message, entityType: "department_request", entityId: id }, { exceptUserId })
    .catch((err) => console.error("Department request notification failed:", err?.message || err));
}

async function loadRow(id) {
  const [[row]] = await pool.query(`${SELECT} WHERE r.id = ?`, [id]);
  if (!row) throw new HttpError(404, "Request not found");
  return row;
}

async function isMemberOf(userId, orgUnitId) {
  const [[hit]] = await pool.query(`SELECT 1 AS ok FROM user_org_units m WHERE m.user_id = ? AND m.org_unit_id = ? AND ${MEMBER_NOW} LIMIT 1`, [userId, orgUnitId]);
  return !!hit;
}

// ---------- routes ----------

router.get("/departments", async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT id, name FROM org_units WHERE is_active = 1 ORDER BY sort_order, name");
    res.json(rows);
  } catch (err) {
    sendError(res, err, "load the departments");
  }
});

router.get("/", async (req, res) => {
  try {
    const mine = await myDepartments(req.user.id);
    const ids = mine.map((d) => d.id);
    let received = [];
    if (isAdmin(req)) {
      [received] = await pool.query(`${SELECT} WHERE r.from_user_id <> ? ${ORDER} LIMIT 300`, [req.user.id]);
    } else if (ids.length) {
      [received] = await pool.query(`${SELECT} WHERE r.org_unit_id IN (?) AND r.from_user_id <> ? ${ORDER} LIMIT 300`, [ids, req.user.id]);
    }
    const [sent] = await pool.query(`${SELECT} WHERE r.from_user_id = ? ${ORDER} LIMIT 300`, [req.user.id]);
    res.json({ received: received.map(shape), sent: sent.map(shape), my_departments: mine });
  } catch (err) {
    sendError(res, err, "load the requests");
  }
});

router.get("/counts", async (req, res) => {
  try {
    let receivedOpen = 0;
    if (isAdmin(req)) {
      const [[c]] = await pool.query("SELECT COUNT(*) AS n FROM department_requests WHERE status = 'OPEN' AND from_user_id <> ?", [req.user.id]);
      receivedOpen = Number(c.n);
    } else {
      const ids = (await myDepartments(req.user.id)).map((d) => d.id);
      if (ids.length) {
        const [[c]] = await pool.query(
          "SELECT COUNT(*) AS n FROM department_requests WHERE status = 'OPEN' AND org_unit_id IN (?) AND from_user_id <> ?",
          [ids, req.user.id]
        );
        receivedOpen = Number(c.n);
      }
    }
    const [[s]] = await pool.query("SELECT COUNT(*) AS n FROM department_requests WHERE status = 'OPEN' AND from_user_id = ?", [req.user.id]);
    res.json({ received_open: receivedOpen, sent_open: Number(s.n) });
  } catch (err) {
    sendError(res, err, "count the requests");
  }
});

router.post("/", acceptFile, async (req, res) => {
  let fileKey = null;
  try {
    const b = req.body || {};
    const orgUnitId = text(b.org_unit_id, "Department", { max: 36, required: true });
    const [[unit]] = await pool.query("SELECT id, name FROM org_units WHERE id = ? AND is_active = 1", [orgUnitId]);
    if (!unit) throw new HttpError(400, "Choose a department from the list");
    const subject = text(b.subject, "Subject", { max: 160, required: true });
    const message = text(b.message, "Message", { max: 4000, required: true });
    const priority = String(b.priority || "NORMAL").trim().toUpperCase();
    if (!PRIORITIES.includes(priority)) throw new HttpError(400, "Priority must be Normal or Urgent");

    const file = req.file || null;
    const fileType = file ? String(file.mimetype || "").toLowerCase() : null;
    if (file && !FILE_TYPES[fileType]) throw new HttpError(400, "The file must be a photo, PDF, Word, Excel or text file");
    if (file && !file.size) throw new HttpError(400, "The file is empty");

    const id = crypto.randomUUID();
    if (file) {
      fileKey = `department-requests/${new Date().toISOString().slice(0, 7)}/${id}.${FILE_TYPES[fileType]}`;
      await minioClient.putObject(process.env.MINIO_BUCKET, fileKey, file.buffer, file.size, { "Content-Type": fileType });
    }
    const fileName = file ? String(file.originalname || `attachment.${FILE_TYPES[fileType]}`).slice(0, 255) : null;
    await pool.query(
      `INSERT INTO department_requests
         (id, from_user_id, org_unit_id, subject, message, priority, attachment_object_key, attachment_name, attachment_type, attachment_size_bytes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, req.user.id, orgUnitId, subject, message, priority, fileKey, fileName, fileType, file ? file.size : null]
    );
    const row = await loadRow(id);
    notify(
      await membersOf(orgUnitId),
      `${priority === "URGENT" ? "Urgent request" : "New request"} for ${unit.name}`,
      `${row.from_name}: ${subject}`,
      id,
      req.user.id
    );
    res.status(201).json({ request: shape(row) });
  } catch (err) {
    if (fileKey && !res.headersSent) await minioClient.removeObject(process.env.MINIO_BUCKET, fileKey).catch(() => {});
    sendError(res, err, "send the request");
  }
});

router.post("/:id/done", async (req, res) => {
  try {
    const row = await loadRow(req.params.id);
    if (!isAdmin(req) && !(await isMemberOf(req.user.id, row.org_unit_id))) throw new HttpError(403, "Only the department can answer this request");
    if (row.status !== "OPEN") throw new HttpError(409, "This request is already closed");
    const reply = text(req.body?.reply, "Reply", { max: 4000 });
    const [result] = await pool.query(
      "UPDATE department_requests SET status = 'DONE', reply = ?, done_by = ?, done_at = NOW() WHERE id = ? AND status = 'OPEN'",
      [reply, req.user.id, row.id]
    );
    if (!result.affectedRows) throw new HttpError(409, "This request is already closed");
    const done = await loadRow(row.id);
    notify([String(row.from_user_id)], `Request done: ${row.subject}`, `${done.done_by_name} (${row.department_name})${reply ? `: ${reply}` : ""}`, row.id, req.user.id);
    res.json({ request: shape(done) });
  } catch (err) {
    sendError(res, err, "close the request");
  }
});

router.post("/:id/cancel", async (req, res) => {
  try {
    const row = await loadRow(req.params.id);
    if (String(row.from_user_id) !== String(req.user.id)) throw new HttpError(404, "Request not found");
    if (row.status !== "OPEN") throw new HttpError(409, "This request is already closed");
    await pool.query("UPDATE department_requests SET status = 'CANCELLED' WHERE id = ? AND status = 'OPEN'", [row.id]);
    res.json({ request: shape(await loadRow(row.id)) });
  } catch (err) {
    sendError(res, err, "cancel the request");
  }
});

router.get("/:id/attachment", async (req, res) => {
  try {
    const [[row]] = await pool.query(
      "SELECT from_user_id, org_unit_id, attachment_object_key, attachment_type, attachment_name FROM department_requests WHERE id = ?",
      [req.params.id]
    );
    const allowed =
      row && row.attachment_object_key &&
      (isAdmin(req) || String(row.from_user_id) === String(req.user.id) || (await isMemberOf(req.user.id, row.org_unit_id)));
    if (!allowed) throw new HttpError(404, "File not found");
    const stream = await minioClient.getObject(process.env.MINIO_BUCKET, row.attachment_object_key);
    res.setHeader("Content-Type", row.attachment_type || "application/octet-stream");
    res.setHeader("Content-Disposition", `inline; filename="${String(row.attachment_name || "attachment").replace(/["\r\n]/g, "")}"`);
    res.setHeader("Cache-Control", "private, max-age=3600");
    stream.on("error", () => (res.headersSent ? res.destroy() : res.status(500).end()));
    stream.pipe(res);
  } catch (err) {
    sendError(res, err, "load the file");
  }
});

module.exports = router;
