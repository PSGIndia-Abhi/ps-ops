// Complaints a supervisor raises on a site visit (Visit purpose). They go to the operations team -
// the Service Coordinator(s) and Operations Manager(s) of the site's branch - who take the action
// (routes/supervisor-complaints.routes.js).

const crypto = require("crypto");
const { pool } = require("../../db");
const C = require("./supervisorApp.common");
const { notifyUsers } = require("./notifications.service");

// "SC-2026-00001": the next number of the year. The unique key makes a clash fail; retried.
async function nextNumber(conn) {
  const year = new Date().getFullYear();
  const prefix = `SC-${year}-`;
  const [[row]] = await conn.query(
    "SELECT MAX(CAST(SUBSTRING(complaint_number, ?) AS UNSIGNED)) AS n FROM supervisor_complaints WHERE complaint_number LIKE ? FOR UPDATE",
    [prefix.length + 1, `${prefix}%`]
  );
  return `${prefix}${String(Number(row?.n || 0) + 1).padStart(5, "0")}`;
}

/** visit: a row of supervisor_site_visits joined as in supervisor-site-visits.routes.js. */
async function raiseComplaint(visit, description, supervisorId) {
  const [[site]] = await pool.query("SELECT branch_id, name FROM sites WHERE id = ?", [visit.site_id]);
  const id = crypto.randomUUID();
  let number = null;
  for (let attempt = 0; attempt < 3 && !number; attempt += 1) {
    try {
      number = await C.inTransaction(async (conn) => {
        const n = await nextNumber(conn);
        await conn.query(
          `INSERT INTO supervisor_complaints
             (id, complaint_number, site_visit_id, raised_by, technician_id, job_visit_id, job_id, site_id, branch_id, description, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')`,
          [id, n, visit.id, supervisorId, visit.technician_id, visit.job_visit_id, visit.job_id, visit.site_id, site?.branch_id || null, description]
        );
        await conn.query(
          "INSERT INTO supervisor_complaint_history (complaint_id, action, note, actor_id) VALUES (?, 'RAISED', ?, ?)",
          [id, description, supervisorId]
        );
        return n;
      });
    } catch (err) {
      if (err.code !== "ER_DUP_ENTRY") throw err;
    }
  }
  if (!number) throw new C.HttpError(503, "Could not raise the complaint - please try again");

  // The operations team of the site's branch (and those with no branch set).
  (async () => {
    const recipients = await C.usersWithRoles(C.OPS_ROLES, site?.branch_id || null);
    await notifyUsers(recipients, {
      type: "SUPERVISOR_COMPLAINT",
      title: `Complaint ${number}: ${site?.name || "site"}`,
      message: `${visit.technician_name ? `${visit.technician_name} · ` : ""}${description.slice(0, 180)}`,
      entityType: "supervisor_complaint",
      entityId: id,
    }, { exceptUserId: supervisorId });
  })().catch((err) => console.error("Supervisor complaint notification failed:", err?.message || err));

  return { id, complaint_number: number, status: "OPEN", description };
}

module.exports = { raiseComplaint };
