// A supervisor's team: the technicians mapped to them in supervisor_technicians (Team screen, set by
// admin). Used by the supervisor app's service card approval, visit Approvals list / Send back and
// site visits, so a supervisor only ever sees and acts on their own team's work.

const { pool } = require("../../db");

// The real role (req.user.role is the data-scope role; role_name is the role itself).
const isSupervisor = (req) => (req.user?.role_name || req.user?.role) === "supervisor";

async function teamTechnicianIds(supervisorId, conn = pool) {
  const [rows] = await conn.query("SELECT technician_id FROM supervisor_technicians WHERE supervisor_id = ?", [supervisorId]);
  return rows.map((r) => String(r.technician_id));
}

async function isTeamTechnician(supervisorId, technicianId, conn = pool) {
  const [[row]] = await conn.query(
    "SELECT 1 AS ok FROM supervisor_technicians WHERE supervisor_id = ? AND technician_id = ? LIMIT 1",
    [supervisorId, technicianId]
  );
  return !!row;
}

// A visit is the supervisor's when a technician on it is in their team, or they supervise the job
// (jobs.supervisor_id - the supervisor approving from the job detail screen, as before).
async function canActOnVisit(supervisorId, visitId, conn = pool) {
  const [[row]] = await conn.query(
    `SELECT 1 AS ok FROM job_visits v JOIN jobs j ON j.id = v.job_id
      WHERE v.id = ? AND (
        j.supervisor_id = ?
        OR EXISTS (SELECT 1 FROM visit_technicians vt JOIN supervisor_technicians st ON st.technician_id = vt.technician_id
                    WHERE vt.visit_id = v.id AND st.supervisor_id = ?))
      LIMIT 1`,
    [visitId, supervisorId, supervisorId]
  );
  return !!row;
}

// The supervisor(s) a technician is mapped to (one today: technician_id is unique).
async function supervisorsOfTechnicians(technicianIds, conn = pool) {
  const ids = (technicianIds || []).filter(Boolean);
  if (!ids.length) return [];
  const [rows] = await conn.query(
    `SELECT DISTINCT supervisor_id FROM supervisor_technicians WHERE technician_id IN (${ids.map(() => "?").join(",")})`,
    ids
  );
  return rows.map((r) => String(r.supervisor_id));
}

module.exports = { isSupervisor, teamTechnicianIds, isTeamTechnician, canActOnVisit, supervisorsOfTechnicians };
