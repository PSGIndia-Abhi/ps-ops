// Supervisor shifts - /api/supervisor-shifts (attendance; staff app)
//
// Start and End shift are the supervisor's attendance. While the shift runs the phone saves a GPS
// point every 15 minutes (the native tracker, tracking id "ssh:<shiftId>"). Site visits happen
// inside a shift (supervisor-site-visits.routes.js). Ending the shift closes an open site visit.
// A shift left running is ended at 23:59 IST (jobs/supervisorShiftAutoEnd.cron.js).
//
// Supervisor (own):
//   GET  /current          { shift, open_visit } - shift null when not on shift
//   POST /start            { latitude, longitude, accuracy_m } -> { shift, tracking_id }
//   POST /end              { latitude, longitude, accuracy_m }
//   POST /points           { shiftId: "ssh:<id>", points: [{ clientPointId, capturedAtMs, latitude,
//                          longitude, accuracy, batteryPercent }] } - same body as /api/field-tracking/points
// Supervisor (own) and the report (VIEW_SUPERVISOR_SITE_VISIT / admin, every supervisor):
//   GET  /?from=&to=&supervisor_id=   shifts with hours worked, points and visits counts
//   GET  /:id                         one shift: its GPS points and site visits

const express = require("express");
const crypto = require("crypto");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const PERMISSIONS = require("../access/permissions");
const C = require("../services/supervisorApp.common");

const router = express.Router();
router.use(auth);

const TRACK_PREFIX = "ssh:";
const MAX_BATCH = 500;
const WINDOW_SLACK_SEC = 10 * 60;

const canReport = (req) =>
  C.isAdmin(req) || (Array.isArray(req.user?.permissions) && req.user.permissions.includes(PERMISSIONS.VIEW_SUPERVISOR_SITE_VISIT));
const needSupervisor = C.needRole(C.isSupervisor, "Only a supervisor has shifts here");
const needAny = C.needRole((req) => C.isSupervisor(req) || canReport(req));

const SHIFT_SELECT = `
  SELECT s.id, s.supervisor_id, u.name AS supervisor_name, s.status,
         DATE_FORMAT(s.started_at, '%Y-%m-%d %H:%i:%s') AS started_at, s.start_lat, s.start_lng,
         DATE_FORMAT(s.ended_at, '%Y-%m-%d %H:%i:%s') AS ended_at, s.end_lat, s.end_lng,
         TIMESTAMPDIFF(MINUTE, s.started_at, COALESCE(s.ended_at, NOW())) AS minutes,
         (SELECT COUNT(*) FROM supervisor_shift_points p WHERE p.shift_id = s.id) AS point_count,
         (SELECT COUNT(*) FROM supervisor_site_visits v WHERE v.shift_id = s.id) AS visit_count
    FROM supervisor_shifts s JOIN users u ON u.id = s.supervisor_id`;

function shapeShift(r) {
  if (!r) return null;
  return {
    id: r.id,
    supervisor: { id: String(r.supervisor_id), name: r.supervisor_name },
    status: r.status,
    started_at: r.started_at,
    start: { latitude: C.num(r.start_lat), longitude: C.num(r.start_lng) },
    ended_at: r.ended_at,
    end: r.end_lat === null || r.end_lat === undefined ? null : { latitude: C.num(r.end_lat), longitude: C.num(r.end_lng) },
    minutes: Number(r.minutes || 0),
    point_count: Number(r.point_count || 0),
    visit_count: Number(r.visit_count || 0),
    tracking_id: `${TRACK_PREFIX}${r.id}`,
  };
}

async function activeShift(supervisorId, conn = pool) {
  const [[row]] = await conn.query(`${SHIFT_SELECT} WHERE s.supervisor_id = ? AND s.status = 'ACTIVE' LIMIT 1`, [supervisorId]);
  return row || null;
}

router.get("/current", needSupervisor, async (req, res) => {
  try {
    const shift = await activeShift(req.user.id);
    let openVisit = null;
    if (shift) {
      const [[v]] = await pool.query(
        `SELECT v.id, v.purpose, DATE_FORMAT(v.punch_in_at, '%Y-%m-%d %H:%i:%s') AS punch_in_at,
                s.name AS site_name, u.name AS technician_name
           FROM supervisor_site_visits v JOIN sites s ON s.id = v.site_id JOIN users u ON u.id = v.technician_id
          WHERE v.supervisor_id = ? AND v.status = 'OPEN' LIMIT 1`,
        [req.user.id]
      );
      openVisit = v || null;
    }
    res.json({ shift: shapeShift(shift), open_visit: openVisit });
  } catch (err) {
    C.sendError(res, err, "load the shift");
  }
});

router.post("/start", needSupervisor, async (req, res) => {
  try {
    const { lat, lng, accuracy } = C.readCoords(req.body);
    const existing = await activeShift(req.user.id);
    if (existing) return res.json({ shift: shapeShift(existing), tracking_id: `${TRACK_PREFIX}${existing.id}`, already_started: true });
    const id = crypto.randomUUID();
    try {
      await C.inTransaction(async (conn) => {
        await conn.query(
          `INSERT INTO supervisor_shifts (id, supervisor_id, status, started_at, start_lat, start_lng, start_accuracy_m)
           VALUES (?, ?, 'ACTIVE', NOW(), ?, ?, ?)`,
          [id, req.user.id, lat, lng, accuracy]
        );
        await conn.query(
          `INSERT INTO supervisor_shift_points (shift_id, supervisor_id, point_type, client_point_id, captured_at, latitude, longitude, accuracy_m)
           VALUES (?, ?, 'START', 'start', NOW(), ?, ?, ?)`,
          [id, req.user.id, lat, lng, accuracy]
        );
      });
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") {
        const again = await activeShift(req.user.id);
        return res.json({ shift: shapeShift(again), tracking_id: `${TRACK_PREFIX}${again.id}`, already_started: true });
      }
      throw err;
    }
    const [[row]] = await pool.query(`${SHIFT_SELECT} WHERE s.id = ?`, [id]);
    res.status(201).json({ shift: shapeShift(row), tracking_id: `${TRACK_PREFIX}${id}` });
  } catch (err) {
    C.sendError(res, err, "start the shift");
  }
});

router.post("/end", needSupervisor, async (req, res) => {
  try {
    const { lat, lng, accuracy } = C.readCoords(req.body);
    const shift = await activeShift(req.user.id);
    if (!shift) throw new C.HttpError(409, "You are not on shift");
    let closedVisit = null;
    await C.inTransaction(async (conn) => {
      // An open site visit ends with the shift, at the same time and place.
      const [[open]] = await conn.query(
        "SELECT id FROM supervisor_site_visits WHERE supervisor_id = ? AND status = 'OPEN' FOR UPDATE",
        [req.user.id]
      );
      if (open) {
        await conn.query(
          `UPDATE supervisor_site_visits SET status = 'CLOSED', punch_out_at = NOW(), punch_out_lat = ?, punch_out_lng = ? WHERE id = ?`,
          [lat, lng, open.id]
        );
        closedVisit = open.id;
      }
      const [r] = await conn.query(
        `UPDATE supervisor_shifts SET status = 'ENDED', ended_at = NOW(), end_lat = ?, end_lng = ? WHERE id = ? AND status = 'ACTIVE'`,
        [lat, lng, shift.id]
      );
      if (!r.affectedRows) throw new C.HttpError(409, "This shift has already ended");
      await conn.query(
        `INSERT IGNORE INTO supervisor_shift_points (shift_id, supervisor_id, point_type, client_point_id, captured_at, latitude, longitude, accuracy_m)
         VALUES (?, ?, 'END', 'end', NOW(), ?, ?, ?)`,
        [shift.id, req.user.id, lat, lng, accuracy]
      );
    });
    const [[row]] = await pool.query(`${SHIFT_SELECT} WHERE s.id = ?`, [shift.id]);
    res.json({ shift: shapeShift(row), closed_visit_id: closedVisit });
  } catch (err) {
    C.sendError(res, err, "end the shift");
  }
});

// The native tracker's upload. 400 / 404 tell the phone to drop the batch (it never will be taken).
router.post("/points", needSupervisor, async (req, res) => {
  try {
    const body = req.body || {};
    const raw = typeof body.shiftId === "string" ? body.shiftId : "";
    if (!raw.startsWith(TRACK_PREFIX)) throw new C.HttpError(400, "shiftId must be the shift's tracking id");
    if (!Array.isArray(body.points)) throw new C.HttpError(400, "points must be an array");
    if (body.points.length > MAX_BATCH) throw new C.HttpError(400, `At most ${MAX_BATCH} points per batch`);
    const [[shift]] = await pool.query(
      `SELECT id, supervisor_id, UNIX_TIMESTAMP(started_at) AS start_ts, UNIX_TIMESTAMP(COALESCE(ended_at, NOW())) AS end_ts
         FROM supervisor_shifts WHERE id = ?`,
      [raw.slice(TRACK_PREFIX.length)]
    );
    if (!shift || String(shift.supervisor_id) !== String(req.user.id)) throw new C.HttpError(404, "Shift not found");
    const minTs = Number(shift.start_ts) - WINDOW_SLACK_SEC;
    const maxTs = Number(shift.end_ts) + WINDOW_SLACK_SEC;
    const rows = [];
    let rejected = 0;
    for (const p of body.points) {
      const clientPointId = typeof p?.clientPointId === "string" ? p.clientPointId.trim().slice(0, 64) : "";
      const ts = Number(p?.capturedAtMs) / 1000;
      const lat = Number(p?.latitude);
      const lng = Number(p?.longitude);
      if (!clientPointId || !Number.isFinite(ts) || ts < minTs || ts > maxTs ||
          !Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) {
        rejected += 1;
        continue;
      }
      rows.push([shift.id, req.user.id, "TRACK", clientPointId, ts, lat, lng,
        C.optionalNumber(p.accuracy, 0, 999999), C.optionalNumber(p.batteryPercent, 0, 100)]);
    }
    let stored = 0;
    if (rows.length) {
      const [result] = await pool.query(
        `INSERT IGNORE INTO supervisor_shift_points
           (shift_id, supervisor_id, point_type, client_point_id, captured_at, latitude, longitude, accuracy_m, battery_percent)
         VALUES ${rows.map(() => "(?, ?, ?, ?, FROM_UNIXTIME(?), ?, ?, ?, ?)").join(", ")}`,
        rows.flat()
      );
      stored = result.affectedRows;
    }
    res.json({ accepted: rows.length, stored, duplicates: rows.length - stored, rejected });
  } catch (err) {
    C.sendError(res, err, "save the location points");
  }
});

router.get("/", needAny, async (req, res) => {
  try {
    const where = [];
    const params = [];
    if (canReport(req)) {
      const sup = typeof req.query.supervisor_id === "string" ? req.query.supervisor_id.trim() : "";
      if (sup) {
        where.push("s.supervisor_id = ?");
        params.push(sup);
      }
    } else {
      where.push("s.supervisor_id = ?");
      params.push(req.user.id);
    }
    const from = C.readDate(req.query.from);
    const to = C.readDate(req.query.to);
    if (from) {
      where.push("s.started_at >= ?");
      params.push(`${from} 00:00:00`);
    }
    if (to) {
      where.push("s.started_at < DATE_ADD(?, INTERVAL 1 DAY)");
      params.push(to);
    }
    const [rows] = await pool.query(
      `${SHIFT_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY s.started_at DESC LIMIT 500`,
      params
    );
    res.json({ shifts: rows.map(shapeShift) });
  } catch (err) {
    C.sendError(res, err, "load the shifts");
  }
});

router.get("/:id", needAny, async (req, res) => {
  try {
    const [[row]] = await pool.query(`${SHIFT_SELECT} WHERE s.id = ?`, [req.params.id]);
    if (!row || (String(row.supervisor_id) !== String(req.user.id) && !canReport(req))) throw new C.HttpError(404, "Shift not found");
    const [points] = await pool.query(
      `SELECT point_type, DATE_FORMAT(captured_at, '%Y-%m-%d %H:%i:%s') AS captured_at, latitude, longitude, accuracy_m, battery_percent
         FROM supervisor_shift_points WHERE shift_id = ? ORDER BY captured_at, id`,
      [row.id]
    );
    const [visits] = await pool.query(
      `SELECT v.id, v.status, v.purpose, s.name AS site_name, u.name AS technician_name,
              DATE_FORMAT(v.punch_in_at, '%Y-%m-%d %H:%i:%s') AS punch_in_at,
              DATE_FORMAT(v.punch_out_at, '%Y-%m-%d %H:%i:%s') AS punch_out_at
         FROM supervisor_site_visits v JOIN sites s ON s.id = v.site_id JOIN users u ON u.id = v.technician_id
        WHERE v.shift_id = ? ORDER BY v.punch_in_at`,
      [row.id]
    );
    res.json({
      shift: {
        ...shapeShift(row),
        points: points.map((p) => ({
          type: p.point_type,
          captured_at: p.captured_at,
          latitude: Number(p.latitude),
          longitude: Number(p.longitude),
          accuracy_m: C.num(p.accuracy_m),
          battery_percent: C.num(p.battery_percent),
        })),
        visits,
      },
    });
  } catch (err) {
    C.sendError(res, err, "load the shift");
  }
});

module.exports = router;
module.exports.activeShift = activeShift;
