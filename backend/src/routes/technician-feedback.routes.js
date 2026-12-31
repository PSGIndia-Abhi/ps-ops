// Technician feedback - /api/technician-feedback (supervisor app; read also on the web)
//
// A supervisor rates a technician of their team out of 10 with a comment (both required).
// The supervisor sees the feedback they gave; the operations team (Service Coordinator, Operations
// Manager - own branch) and admin see all. Technicians do not see it.
//
//   GET  /technicians                 supervisor: the team, each with feedback count, average and last
//   POST /  { technician_id, rating, comment }
//   GET  /?technician_id=&supervisor_id=&from=&to=   entries, newest first
//   GET  /summary?from=&to=           per technician: count and average (operations team / admin)

const express = require("express");
const crypto = require("crypto");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const C = require("../services/supervisorApp.common");
const team = require("../services/supervisorTeam.service");

const router = express.Router();
router.use(auth);

const canReadAll = (req) => C.isAdmin(req) || C.isOps(req);
const needSupervisor = C.needRole(C.isSupervisor, "Only a supervisor gives technician feedback");
const needViewer = C.needRole((req) => C.isSupervisor(req) || canReadAll(req));

async function scope(req) {
  if (C.isAdmin(req)) return { sql: "1 = 1", params: [] };
  if (C.isOps(req)) {
    const branch = await C.opsBranchScope(req);
    return branch ? { sql: "(tu.branch_id = ? OR tu.branch_id IS NULL)", params: [branch] } : { sql: "1 = 1", params: [] };
  }
  return { sql: "f.supervisor_id = ?", params: [req.user.id] };
}

router.get("/technicians", needSupervisor, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.name, COUNT(f.id) AS count, ROUND(AVG(f.rating), 1) AS average,
              DATE_FORMAT(MAX(f.created_at), '%Y-%m-%d %H:%i:%s') AS last_at
         FROM supervisor_technicians st JOIN users u ON u.id = st.technician_id
         LEFT JOIN technician_feedback f ON f.technician_id = u.id AND f.supervisor_id = st.supervisor_id
        WHERE st.supervisor_id = ? AND COALESCE(u.is_active, 1) = 1
        GROUP BY u.id, u.name ORDER BY u.name`,
      [req.user.id]
    );
    res.json({
      technicians: rows.map((r) => ({ id: String(r.id), name: r.name, count: Number(r.count), average: r.average === null ? null : Number(r.average), last_at: r.last_at })),
    });
  } catch (err) {
    C.sendError(res, err, "load your technicians");
  }
});

router.post("/", needSupervisor, async (req, res) => {
  try {
    const techId = String(req.body?.technician_id || "").trim();
    if (!techId) throw new C.HttpError(400, "Choose the technician");
    if (!(await team.isTeamTechnician(req.user.id, techId))) throw new C.HttpError(404, "This technician is not in your team");
    const rating = Number(req.body?.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 10) throw new C.HttpError(400, "Give a rating from 1 to 10");
    const comment = C.readText(req.body?.comment, "Feedback", { required: true, min: 3, max: 2000 });
    const id = crypto.randomUUID();
    await pool.query(
      "INSERT INTO technician_feedback (id, supervisor_id, technician_id, rating, comment) VALUES (?, ?, ?, ?, ?)",
      [id, req.user.id, techId, rating, comment]
    );
    res.status(201).json({ feedback: { id, technician_id: techId, rating, comment } });
  } catch (err) {
    C.sendError(res, err, "save the feedback");
  }
});

function filters(req, sc) {
  const where = [sc.sql];
  const params = [...sc.params];
  for (const [key, col] of [["technician_id", "f.technician_id"], ["supervisor_id", "f.supervisor_id"]]) {
    const v = typeof req.query[key] === "string" ? req.query[key].trim() : "";
    if (v) {
      where.push(`${col} = ?`);
      params.push(v);
    }
  }
  const from = C.readDate(req.query.from);
  const to = C.readDate(req.query.to);
  if (from) {
    where.push("f.created_at >= ?");
    params.push(`${from} 00:00:00`);
  }
  if (to) {
    where.push("f.created_at < DATE_ADD(?, INTERVAL 1 DAY)");
    params.push(to);
  }
  return { where, params };
}

router.get("/", needViewer, async (req, res) => {
  try {
    const { where, params } = filters(req, await scope(req));
    const [rows] = await pool.query(
      `SELECT f.id, f.rating, f.comment, DATE_FORMAT(f.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
              f.technician_id, tu.name AS technician_name, f.supervisor_id, su.name AS supervisor_name
         FROM technician_feedback f JOIN users tu ON tu.id = f.technician_id JOIN users su ON su.id = f.supervisor_id
        WHERE ${where.join(" AND ")} ORDER BY f.created_at DESC LIMIT 500`,
      params
    );
    res.json({
      feedback: rows.map((r) => ({
        id: r.id,
        rating: Number(r.rating),
        comment: r.comment,
        created_at: r.created_at,
        technician: { id: String(r.technician_id), name: r.technician_name },
        supervisor: { id: String(r.supervisor_id), name: r.supervisor_name },
      })),
    });
  } catch (err) {
    C.sendError(res, err, "load the feedback");
  }
});

router.get("/summary", C.needRole(canReadAll), async (req, res) => {
  try {
    const { where, params } = filters(req, await scope(req));
    const [rows] = await pool.query(
      `SELECT f.technician_id, tu.name AS technician_name, COUNT(*) AS count, ROUND(AVG(f.rating), 1) AS average,
              MIN(f.rating) AS lowest, MAX(f.rating) AS highest
         FROM technician_feedback f JOIN users tu ON tu.id = f.technician_id
        WHERE ${where.join(" AND ")} GROUP BY f.technician_id, tu.name ORDER BY average ASC, tu.name`,
      params
    );
    res.json({
      technicians: rows.map((r) => ({
        id: String(r.technician_id),
        name: r.technician_name,
        count: Number(r.count),
        average: Number(r.average),
        lowest: Number(r.lowest),
        highest: Number(r.highest),
      })),
    });
  } catch (err) {
    C.sendError(res, err, "load the feedback summary");
  }
});

module.exports = router;
