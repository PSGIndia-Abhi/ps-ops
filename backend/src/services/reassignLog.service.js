// Reassign / reschedule audit records (job_history, internal: visible_to_client = 0).
// Each record keeps people's NAMES as well as their ids, so Admin > Reassign Log and the job
// timeline can show "Ravi -> Kumar" even if a user is later renamed or removed.
//   REASSIGNED : POST /api/jobs/assign (Reassign / Reschedule dialog and bulk Assign)
//   RESCHEDULED: PATCH /api/visits/:id/reschedule (visits.controller.js)
// Read by routes/reassign-log.routes.js, technician-reports, supervisor-reports, company-dashboard.

const { v4: uuid } = require("uuid");

const toIds = (list) => [...new Set((list || []).map(Number).filter(Boolean))];

// { id: name } for the given user ids.
async function userNameMap(executor, ids) {
  const list = toIds(ids);
  if (!list.length) return new Map();
  const [rows] = await executor.query("SELECT id, name FROM users WHERE id IN (?)", [list]);
  return new Map(rows.map((r) => [Number(r.id), r.name || ""]));
}

const namesOf = (map, ids) => toIds(ids).map((id) => map.get(id) || "Unknown user");
const listText = (names) => (names.length ? names.join(", ") : "None");

async function writeReassignedHistory(executor, {
  jobId,
  oldSupervisorId,
  newSupervisorId,
  oldTechnicianIds,
  newTechnicianIds,
  reason,
  actorUserId,
}) {
  const oldSup = oldSupervisorId ? Number(oldSupervisorId) : null;
  const newSup = newSupervisorId ? Number(newSupervisorId) : null;
  const oldTechs = toIds(oldTechnicianIds);
  const newTechs = toIds(newTechnicianIds);
  const names = await userNameMap(executor, [oldSup, newSup, ...oldTechs, ...newTechs]);

  const oldSupName = oldSup ? names.get(oldSup) || "Unknown user" : null;
  const newSupName = newSup ? names.get(newSup) || "Unknown user" : null;
  const oldTechNames = namesOf(names, oldTechs);
  const newTechNames = namesOf(names, newTechs);

  const parts = [];
  if (oldSup !== newSup) parts.push(`Supervisor: ${oldSupName || "None"} → ${newSupName || "None"}`);
  const sameTeam = oldTechs.length === newTechs.length && oldTechs.every((id) => newTechs.includes(id));
  if (!sameTeam) parts.push(`Technicians: ${listText(oldTechNames)} → ${listText(newTechNames)}`);
  if (reason) parts.push(`Reason: ${reason}`);
  const message = `Team changed${parts.length ? `. ${parts.join(" · ")}` : ""}`;

  // The visit the team was changed for: the job's next open visit, else the job's scheduled date.
  const [[openVisit]] = await executor.query(
    `SELECT scheduled_date FROM job_visits
     WHERE job_id = ? AND status NOT IN ('COMPLETED', 'CANCELED') AND scheduled_date IS NOT NULL
     ORDER BY scheduled_date ASC LIMIT 1`,
    [jobId]
  );
  let visitDate = openVisit?.scheduled_date || null;
  if (!visitDate) {
    const [[jobRow]] = await executor.query("SELECT start_date FROM jobs WHERE id = ?", [jobId]);
    visitDate = jobRow?.start_date || null;
  }

  await executor.query(
    `INSERT INTO job_history
     (id, job_id, action, message, metadata, created_by_user_id, visible_to_client, created_at)
     VALUES (?, ?, 'REASSIGNED', ?, ?, ?, 0, NOW())`,
    [
      uuid(),
      jobId,
      message,
      JSON.stringify({
        reason: reason || null,
        old_supervisor_id: oldSup,
        old_supervisor_name: oldSupName,
        new_supervisor_id: newSup,
        new_supervisor_name: newSupName,
        old_technician_ids: oldTechs,
        old_technician_names: oldTechNames,
        new_technician_ids: newTechs,
        new_technician_names: newTechNames,
        visit_date: visitDate,
        // Everyone involved: what Reports > Technicians filters on.
        technician_ids: [...new Set([...oldTechs, ...newTechs])],
      }),
      actorUserId || null,
    ]
  );
}

module.exports = { userNameMap, writeReassignedHistory };
