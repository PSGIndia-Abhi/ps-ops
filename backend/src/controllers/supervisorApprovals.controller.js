// Supervisor app: the Approvals list (team visits awaiting approval) and Send back.
//   GET   /api/visits/approvals             visits awaiting approval that are the supervisor's, oldest first
//   PATCH /api/visits/:visitId/send-back    { reason } AWAITING_APPROVAL -> IN_PROGRESS, job history, push
// "The supervisor's" = a technician on the visit is mapped to them (supervisor_technicians), or they
// supervise the job (jobs.supervisor_id). Approve stays PATCH /api/visits/:visitId/approve.

const { pool } = require("../../db");
const { v4: uuid } = require("uuid");
const team = require("../services/supervisorTeam.service");
const { notifyUsers } = require("../services/notifications.service");

const MAX_REASON = 500;

async function getApprovals(req, res) {
  try {
    if (!team.isSupervisor(req) || !req.user.id) return res.status(403).json({ error: "Only a supervisor has an Approvals list" });
    const me = req.user.id;
    const [rows] = await pool.query(
      `SELECT v.id, v.visit_number, v.job_id, j.code AS job_code, j.sub_service AS service,
              s.name AS site_name, s.city, co.name AS company_name,
              DATE_FORMAT(v.scheduled_date, '%Y-%m-%d %H:%i:%s') AS scheduled_date,
              DATE_FORMAT(v.started_at, '%Y-%m-%d %H:%i:%s') AS started_at,
              DATE_FORMAT(v.updated_at, '%Y-%m-%d %H:%i:%s') AS submitted_at,
              (SELECT GROUP_CONCAT(DISTINCT u.name ORDER BY u.name SEPARATOR ', ')
                 FROM visit_technicians vt JOIN users u ON u.id = vt.technician_id WHERE vt.visit_id = v.id) AS technicians
         FROM job_visits v
         JOIN jobs j ON j.id = v.job_id
         LEFT JOIN sites s ON s.id = j.company_id
         LEFT JOIN companies co ON co.id = s.company_id
        WHERE v.status = 'AWAITING_APPROVAL'
          AND COALESCE(j.is_archived, 0) = 0
          AND (j.supervisor_id = ?
               OR EXISTS (SELECT 1 FROM visit_technicians vt JOIN supervisor_technicians st ON st.technician_id = vt.technician_id
                           WHERE vt.visit_id = v.id AND st.supervisor_id = ?))
        ORDER BY v.updated_at ASC, v.id
        LIMIT 200`,
      [me, me]
    );
    res.json({ count: rows.length, visits: rows });
  } catch (err) {
    console.error("Approvals list failed:", err);
    res.status(500).json({ error: "Failed to load the approvals" });
  }
}

async function sendBackVisit(req, res) {
  const visitId = String(req.params.visitId || "").trim();
  try {
    if (!team.isSupervisor(req) || !req.user.id) return res.status(403).json({ error: "Only a supervisor can send a visit back" });
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (!reason) return res.status(400).json({ error: "Write why the visit is sent back" });
    if (reason.length > MAX_REASON) return res.status(400).json({ error: `The reason can be at most ${MAX_REASON} characters` });
    if (!(await team.canActOnVisit(req.user.id, visitId))) return res.status(404).json({ error: "Visit not found" });

    const conn = await pool.getConnection();
    let visit;
    try {
      await conn.beginTransaction();
      [[visit]] = await conn.query("SELECT id, job_id, visit_number, status FROM job_visits WHERE id = ? FOR UPDATE", [visitId]);
      if (!visit) {
        await conn.rollback();
        return res.status(404).json({ error: "Visit not found" });
      }
      if (visit.status !== "AWAITING_APPROVAL") {
        await conn.rollback();
        return res.status(409).json({ error: "Only a visit waiting for approval can be sent back" });
      }
      await conn.query("UPDATE job_visits SET status = 'IN_PROGRESS', updated_at = NOW() WHERE id = ?", [visitId]);
      await conn.query(
        `INSERT INTO job_history (id, job_id, action, message, metadata, created_by_user_id, visible_to_client, created_at)
         VALUES (?, ?, 'VISIT_SENT_BACK', ?, ?, ?, 0, NOW())`,
        [uuid(), visit.job_id, reason, JSON.stringify({ visit_id: visitId, visit_number: visit.visit_number }), req.user.id]
      );
      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }

    res.json({ success: true });

    (async () => {
      const [techs] = await pool.query("SELECT technician_id FROM visit_technicians WHERE visit_id = ?", [visitId]);
      const [[job]] = await pool.query("SELECT code FROM jobs WHERE id = ?", [visit.job_id]);
      await notifyUsers(techs.map((t) => t.technician_id), {
        type: "VISIT_SENT_BACK",
        title: `Visit sent back: ${job?.code || visit.job_id}`,
        message: `Visit #${visit.visit_number}: ${reason}`,
        entityType: "job",
        entityId: visit.job_id,
      }, { exceptUserId: req.user.id });
    })().catch((err) => console.error("Visit send-back notification failed:", err?.message || err));
  } catch (err) {
    console.error("Send back visit failed:", err);
    if (!res.headersSent) res.status(500).json({ error: "Failed to send the visit back" });
  }
}

// The latest send-back reason per visit of a job, for visits that are IN_PROGRESS again
// (the technician's yellow note until they end the visit again). { [visitId]: { reason, at, by } }
async function sentBackReasons(jobId) {
  const [rows] = await pool.query(
    `SELECT JSON_UNQUOTE(JSON_EXTRACT(h.metadata, '$.visit_id')) AS visit_id, h.message AS reason,
            DATE_FORMAT(h.created_at, '%Y-%m-%d %H:%i:%s') AS at, u.name AS by_name
       FROM job_history h
       JOIN job_visits v ON v.id = JSON_UNQUOTE(JSON_EXTRACT(h.metadata, '$.visit_id')) AND v.status = 'IN_PROGRESS'
       LEFT JOIN users u ON u.id = h.created_by_user_id
      WHERE h.job_id = ? AND h.action = 'VISIT_SENT_BACK'
      ORDER BY h.created_at`,
    [jobId]
  );
  const map = {};
  for (const r of rows) map[r.visit_id] = { reason: r.reason, at: r.at, by: r.by_name };
  return map;
}

module.exports = { getApprovals, sendBackVisit, sentBackReasons };
