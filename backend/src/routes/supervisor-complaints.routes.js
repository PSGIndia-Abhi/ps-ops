// Supervisor complaints - /api/supervisor-complaints (web and app)
//
// Raised by a supervisor on a site visit (POST /api/supervisor-site-visits/:id/visit or /complaints).
// Worked by the operations team: Service Coordinator and Operations Manager, each for their own
// branch (no branch set = every branch). Admin sees all. The supervisor sees the ones they raised.
//
//   GET   /count                       open (OPEN + IN_PROGRESS) complaints the caller can see
//   GET   /?status=OPEN|IN_PROGRESS|RESOLVED|CLOSED|ACTIVE|ALL&from=&to=&q=
//   GET   /:id                         one complaint with its history, the visit and the service
//   PATCH /:id  { status, note }       operations team / admin: take the action
//                                      (IN_PROGRESS, RESOLVED and CLOSED need a note; REOPENED -> OPEN)
//   POST  /:id/notes { note }          operations team / admin: a note without changing the status

const express = require("express");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const C = require("../services/supervisorApp.common");
const { notifyUsers } = require("../services/notifications.service");

const router = express.Router();
router.use(auth);

const STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"];
const canWork = (req) => C.isOps(req) || C.isAdmin(req);
const needViewer = C.needRole((req) => canWork(req) || C.isSupervisor(req));
const needWorker = C.needRole(canWork, "Only the operations team can act on complaints");

// Who may see which complaints: { sql, params } for a WHERE part on alias c.
async function scope(req) {
  if (C.isAdmin(req)) return { sql: "1 = 1", params: [] };
  if (C.isOps(req)) {
    const branch = await C.opsBranchScope(req);
    return branch ? { sql: "(c.branch_id = ? OR c.branch_id IS NULL)", params: [branch] } : { sql: "1 = 1", params: [] };
  }
  return { sql: "c.raised_by = ?", params: [req.user.id] };
}

const SELECT = `
  SELECT c.id, c.complaint_number, c.status, c.description, c.action_taken,
         DATE_FORMAT(c.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
         DATE_FORMAT(c.handled_at, '%Y-%m-%d %H:%i:%s') AS handled_at,
         DATE_FORMAT(c.resolved_at, '%Y-%m-%d %H:%i:%s') AS resolved_at,
         c.raised_by, ru.name AS raised_by_name, c.technician_id, tu.name AS technician_name,
         c.handled_by, hu.name AS handled_by_name, c.site_visit_id, c.job_id, j.code AS job_code, j.sub_service AS service,
         c.job_visit_id, jv.visit_number, c.site_id, s.name AS site_name, s.city, co.name AS company_name,
         c.branch_id, b.name AS branch_name
    FROM supervisor_complaints c
    JOIN users ru ON ru.id = c.raised_by
    JOIN users tu ON tu.id = c.technician_id
    LEFT JOIN users hu ON hu.id = c.handled_by
    JOIN jobs j ON j.id = c.job_id
    JOIN job_visits jv ON jv.id = c.job_visit_id
    JOIN sites s ON s.id = c.site_id
    LEFT JOIN companies co ON co.id = s.company_id
    LEFT JOIN branches b ON b.id = c.branch_id`;

function shape(r) {
  return {
    id: r.id,
    complaint_number: r.complaint_number,
    status: r.status,
    description: r.description,
    action_taken: r.action_taken,
    created_at: r.created_at,
    handled_at: r.handled_at,
    resolved_at: r.resolved_at,
    raised_by: { id: String(r.raised_by), name: r.raised_by_name },
    technician: { id: String(r.technician_id), name: r.technician_name },
    handled_by: r.handled_by ? { id: String(r.handled_by), name: r.handled_by_name } : null,
    site_visit_id: r.site_visit_id,
    job: { id: r.job_id, code: r.job_code, service: r.service, visit_id: r.job_visit_id, visit_number: r.visit_number },
    site: { id: r.site_id, name: r.site_name, city: r.city, company_name: r.company_name },
    branch: r.branch_id ? { id: r.branch_id, name: r.branch_name } : null,
  };
}

async function visible(req, id) {
  const sc = await scope(req);
  const [[row]] = await pool.query(`${SELECT} WHERE c.id = ? AND ${sc.sql}`, [id, ...sc.params]);
  if (!row) throw new C.HttpError(404, "Complaint not found");
  return row;
}

router.get("/count", needViewer, async (req, res) => {
  try {
    const sc = await scope(req);
    const [[{ n }]] = await pool.query(
      `SELECT COUNT(*) AS n FROM supervisor_complaints c WHERE c.status IN ('OPEN','IN_PROGRESS') AND ${sc.sql}`,
      sc.params
    );
    res.json({ open: Number(n) });
  } catch (err) {
    C.sendError(res, err, "count the complaints");
  }
});

router.get("/", needViewer, async (req, res) => {
  try {
    const sc = await scope(req);
    const where = [sc.sql];
    const params = [...sc.params];
    const status = String(req.query.status || "ACTIVE").toUpperCase();
    if (status === "ACTIVE") where.push("c.status IN ('OPEN','IN_PROGRESS')");
    else if (STATUSES.includes(status)) {
      where.push("c.status = ?");
      params.push(status);
    } else if (status !== "ALL") throw new C.HttpError(400, "Unknown status");
    const from = C.readDate(req.query.from);
    const to = C.readDate(req.query.to);
    if (from) {
      where.push("c.created_at >= ?");
      params.push(`${from} 00:00:00`);
    }
    if (to) {
      where.push("c.created_at < DATE_ADD(?, INTERVAL 1 DAY)");
      params.push(to);
    }
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (q) {
      where.push("(c.complaint_number LIKE ? OR s.name LIKE ? OR co.name LIKE ? OR tu.name LIKE ? OR ru.name LIKE ? OR j.code LIKE ?)");
      const like = `%${q}%`;
      params.push(like, like, like, like, like, like);
    }
    const [countRows] = await pool.query(
      `SELECT c.status, COUNT(*) AS n FROM supervisor_complaints c WHERE ${sc.sql} GROUP BY c.status`,
      sc.params
    );
    const counts = { OPEN: 0, IN_PROGRESS: 0, RESOLVED: 0, CLOSED: 0 };
    for (const r of countRows) counts[r.status] = Number(r.n);
    // Open work oldest first; the rest newest first.
    const order = status === "ACTIVE" || status === "OPEN" || status === "IN_PROGRESS" ? "c.created_at ASC" : "c.created_at DESC";
    const [rows] = await pool.query(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT 500`, params);
    res.json({ counts, complaints: rows.map(shape) });
  } catch (err) {
    C.sendError(res, err, "load the complaints");
  }
});

router.get("/:id", needViewer, async (req, res) => {
  try {
    const row = await visible(req, req.params.id);
    const [history] = await pool.query(
      `SELECT h.action, h.note, u.name AS by_name, DATE_FORMAT(h.created_at, '%Y-%m-%d %H:%i:%s') AS at
         FROM supervisor_complaint_history h JOIN users u ON u.id = h.actor_id
        WHERE h.complaint_id = ? ORDER BY h.created_at, h.id`,
      [row.id]
    );
    const [[visit]] = await pool.query(
      `SELECT v.visit_reason, v.purpose, DATE_FORMAT(v.punch_in_at, '%Y-%m-%d %H:%i:%s') AS punch_in_at,
              v.distance_m, v.away_from_site
         FROM supervisor_site_visits v WHERE v.id = ?`,
      [row.site_visit_id]
    );
    res.json({
      complaint: {
        ...shape(row),
        site_visit: visit ? { ...visit, away_from_site: !!Number(visit.away_from_site) } : null,
        history: history.map((h) => ({ action: h.action, note: h.note, by: h.by_name, at: h.at })),
        can_act: canWork(req),
      },
    });
  } catch (err) {
    C.sendError(res, err, "load the complaint");
  }
});

// What a status change writes to the history, and whether it needs a note.
const TRANSITIONS = {
  IN_PROGRESS: { from: ["OPEN"], action: "IN_PROGRESS", note: true },
  RESOLVED: { from: ["OPEN", "IN_PROGRESS"], action: "RESOLVED", note: true },
  CLOSED: { from: ["OPEN", "IN_PROGRESS", "RESOLVED"], action: "CLOSED", note: true },
  OPEN: { from: ["RESOLVED", "CLOSED"], action: "REOPENED", note: true },
};

router.patch("/:id", needWorker, async (req, res) => {
  try {
    const row = await visible(req, req.params.id);
    const status = String(req.body?.status || "").toUpperCase();
    const t = TRANSITIONS[status];
    if (!t) throw new C.HttpError(400, "status must be IN_PROGRESS, RESOLVED, CLOSED or OPEN");
    const note = C.readText(req.body?.note, "Action taken", { required: t.note, min: 3, max: 2000 });
    await C.inTransaction(async (conn) => {
      const [[cur]] = await conn.query("SELECT status FROM supervisor_complaints WHERE id = ? FOR UPDATE", [row.id]);
      if (!t.from.includes(cur.status)) {
        throw new C.HttpError(409, `A complaint that is ${cur.status.replace("_", " ").toLowerCase()} cannot be set to ${status.replace("_", " ").toLowerCase()}`);
      }
      await conn.query(
        `UPDATE supervisor_complaints
            SET status = ?, action_taken = COALESCE(?, action_taken), handled_by = ?, handled_at = NOW(),
                resolved_at = CASE WHEN ? IN ('RESOLVED','CLOSED') THEN COALESCE(resolved_at, NOW()) WHEN ? = 'OPEN' THEN NULL ELSE resolved_at END
          WHERE id = ?`,
        [status, note, req.user.id, status, status, row.id]
      );
      await conn.query("INSERT INTO supervisor_complaint_history (complaint_id, action, note, actor_id) VALUES (?, ?, ?, ?)", [row.id, t.action, note, req.user.id]);
    });
    res.json({ complaint: shape(await visible(req, row.id)) });
    // The supervisor who raised it hears what was done.
    notifyUsers([row.raised_by], {
      type: "SUPERVISOR_COMPLAINT_UPDATE",
      title: `Complaint ${row.complaint_number}: ${status === "OPEN" ? "reopened" : status.replace("_", " ").toLowerCase()}`,
      message: note || "",
      entityType: "supervisor_complaint",
      entityId: row.id,
    }, { exceptUserId: req.user.id }).catch(() => {});
  } catch (err) {
    C.sendError(res, err, "update the complaint");
  }
});

router.post("/:id/notes", needWorker, async (req, res) => {
  try {
    const row = await visible(req, req.params.id);
    const note = C.readText(req.body?.note, "Note", { required: true, min: 2, max: 2000 });
    await pool.query("INSERT INTO supervisor_complaint_history (complaint_id, action, note, actor_id) VALUES (?, 'NOTE', ?, ?)", [row.id, note, req.user.id]);
    res.status(201).json({ ok: true });
  } catch (err) {
    C.sendError(res, err, "add the note");
  }
});

module.exports = router;
