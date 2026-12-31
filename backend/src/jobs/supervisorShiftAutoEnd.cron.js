const cron = require("node-cron");
const { pool } = require("../../db");

/** A supervisor shift still running at 23:59 IST was forgotten - End shift was never pressed. It is
 * ended as AUTO_ENDED at its last GPS point (time and place), or at its start when no later point
 * arrived; an open site visit in it is closed as AUTO_CLOSED at the same moment. Runs at 23:59 IST
 * for today's shifts, and at start-up for any shift left running from an earlier day (server down
 * at 23:59). Same idea as salesShiftAutoEnd.cron.js. */
async function runSupervisorShiftAutoEnd({ includeToday = false } = {}) {
  try {
    const [shifts] = await pool.query(
      `SELECT s.id, s.started_at, s.start_lat, s.start_lng,
              (SELECT p.captured_at FROM supervisor_shift_points p WHERE p.shift_id = s.id ORDER BY p.captured_at DESC, p.id DESC LIMIT 1) AS last_at,
              (SELECT p.latitude FROM supervisor_shift_points p WHERE p.shift_id = s.id ORDER BY p.captured_at DESC, p.id DESC LIMIT 1) AS last_lat,
              (SELECT p.longitude FROM supervisor_shift_points p WHERE p.shift_id = s.id ORDER BY p.captured_at DESC, p.id DESC LIMIT 1) AS last_lng
         FROM supervisor_shifts s
        WHERE s.status = 'ACTIVE' AND (DATE(s.started_at) < CURDATE() OR ?)`,
      [includeToday ? 1 : 0]
    );
    for (const s of shifts) {
      const endAt = s.last_at && s.last_at > s.started_at ? s.last_at : s.started_at;
      const lat = s.last_lat ?? s.start_lat;
      const lng = s.last_lng ?? s.start_lng;
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.query(
          `UPDATE supervisor_site_visits SET status = 'AUTO_CLOSED', punch_out_at = GREATEST(punch_in_at, ?), punch_out_lat = ?, punch_out_lng = ?
            WHERE shift_id = ? AND status = 'OPEN'`,
          [endAt, lat, lng, s.id]
        );
        await conn.query(
          `UPDATE supervisor_shifts SET status = 'AUTO_ENDED', ended_at = ?, end_lat = ?, end_lng = ? WHERE id = ? AND status = 'ACTIVE'`,
          [endAt, lat, lng, s.id]
        );
        await conn.commit();
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
      } finally {
        conn.release();
      }
    }
    if (shifts.length) console.log(`Auto-ended ${shifts.length} supervisor shift(s)`);
  } catch (err) {
    // The tables may not exist yet (migration not run): log and carry on.
    console.error("Supervisor shift auto-end cron failed:", err?.message || err);
  }
}

function startSupervisorShiftAutoEndCron() {
  runSupervisorShiftAutoEnd(); // earlier days, at start-up
  cron.schedule("59 23 * * *", () => runSupervisorShiftAutoEnd({ includeToday: true }), { timezone: "Asia/Kolkata" });
}

module.exports = { startSupervisorShiftAutoEndCron, runSupervisorShiftAutoEnd };
