const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const PERMISSIONS = require("../access/permissions");
const { v4: uuid } = require("uuid");
const { redis } = require("../utils/redis");

async function getActiveVisitForTechnician(executor, technicianId) {
  const [[visit]] = await executor.query(
    `
    SELECT
      v.id,
      v.job_id,
      v.visit_number,
      v.status,
      v.started_at,
      j.sub_service AS job_title
    FROM job_visits v
    JOIN visit_technicians vt
      ON vt.visit_id = v.id
    JOIN jobs j
      ON j.id = v.job_id
    WHERE vt.technician_id = ?
      AND v.status = 'IN_PROGRESS'
    ORDER BY v.started_at DESC, v.updated_at DESC
    LIMIT 1
    `,
    [technicianId]
  );

  return visit || null;
}


// =====================================================
// START SHIFT
// POST /api/shifts/start
// =====================================================
router.post(
  "/start",
  auth,
  requirePermission(PERMISSIONS.START_SHIFT),
  async (req, res) => {
    const technicianId = req.user.id;
    const { latitude, longitude } = req.body || {};

    if (latitude == null || longitude == null) {
      return res.status(400).json({
        error: "Current location is required to start shift",
      });
    }

    try {
      // Check if an active shift already exists
      const [[existingShift]] = await pool.query(
        `
        SELECT *
        FROM technician_shifts
        WHERE technician_id = ?
          AND status = 'ACTIVE'
        LIMIT 1
        `,
        [technicianId]
      );

      if (existingShift) {
        return res.json({
          active: true,
          shift: existingShift,
        });
      }

      const shiftId = uuid();

      await pool.query(
        `
        INSERT INTO technician_shifts (
          id,
          technician_id,
          started_at,
          start_latitude,
          start_longitude,
          status
        )
        VALUES (?, ?, NOW(), ?, ?, 'ACTIVE')
        `,
        [shiftId, technicianId, latitude, longitude]
      );

      const [[shift]] = await pool.query(
        `
        SELECT *
        FROM technician_shifts
        WHERE id = ?
        `,
        [shiftId]
      );

      return res.status(201).json({
        active: true,
        shift,
      });

    } catch (err) {
      console.error("Error starting shift:", err);

      return res.status(500).json({
        error: "Failed to start shift",
      });
    }
  }
);


// =====================================================
// CURRENT SHIFT
// GET /api/shifts/current
// =====================================================
router.get(
  "/current",
  auth,
  requirePermission(PERMISSIONS.VIEW_OWN_SHIFT),
  async (req, res) => {
    const technicianId = req.user.id;

    try {
      const [[shift]] = await pool.query(
        `
        SELECT *
        FROM technician_shifts
        WHERE technician_id = ?
          AND status = 'ACTIVE'
        ORDER BY started_at DESC
        LIMIT 1
        `,
        [technicianId]
      );

      if (!shift) {
        return res.json({
          active: false,
          shift: null,
          activeVisit: null,
        });
      }

      const activeVisit = await getActiveVisitForTechnician(
        pool,
        technicianId
      );

      return res.json({
        active: true,
        shift,
        activeVisit,
      });

    } catch (err) {
      console.error("Error fetching current shift:", err);

      return res.status(500).json({
        error: "Failed to fetch current shift",
      });
    }
  }
);


// =====================================================
// END SHIFT
// POST /api/shifts/end
// =====================================================
router.post(
  "/end",
  auth,
  requirePermission(PERMISSIONS.END_SHIFT),
  async (req, res) => {
    const technicianId = req.user.id;
    const { latitude, longitude } = req.body || {};

    if (latitude == null || longitude == null) {
      return res.status(400).json({
        error: "Current location is required to end shift",
      });
    }

    try {
      // Find active shift
      const [[shift]] = await pool.query(
        `
        SELECT *
        FROM technician_shifts
        WHERE technician_id = ?
          AND status = 'ACTIVE'
        ORDER BY started_at DESC
        LIMIT 1
        `,
        [technicianId]
      );

      if (!shift) {
        return res.status(404).json({
          error: "No active shift found",
        });
      }

      await pool.query(
        `
        UPDATE technician_shifts
        SET
          ended_at = NOW(),
          end_latitude = ?,
          end_longitude = ?,
          status = 'ENDED'
        WHERE id = ?
        `,
        [latitude, longitude, shift.id]
      );

      const [[endedShift]] = await pool.query(
        `
        SELECT *
        FROM technician_shifts
        WHERE id = ?
        `,
        [shift.id]
      );

      return res.json({
        active: false,
        shift: endedShift,
      });

    } catch (err) {
      console.error("Error ending shift:", err);

      return res.status(500).json({
        error: "Failed to end shift",
      });
    }
  }
);

// =====================================================
// UPDATE TECHNICIAN LOCATION
// POST /api/shifts/location
// =====================================================
function getDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000; // metres

  const toRad = (deg) => (deg * Math.PI) / 180;

  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);

  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

router.post(
  "/location",
  auth,
  requirePermission(PERMISSIONS.VIEW_OWN_SHIFT),
  async (req, res) => {
    const technicianId = req.user.id;
    const {
      latitude,
      longitude,
      accuracy,
      speed,
      heading,
    } = req.body || {};


    if (latitude == null || longitude == null) {
      return res.status(400).json({
        error: "Latitude and longitude are required",
      });
    }

    try {
      // Make sure technician has an active shift
      const [[shift]] = await pool.query(
        `
        SELECT id
        FROM technician_shifts
        WHERE technician_id = ?
          AND status = 'ACTIVE'
        ORDER BY started_at DESC
        LIMIT 1
        `,
        [technicianId]
      );

      if (!shift) {
        return res.status(403).json({
          error: "No active shift",
        });
      }

      const activeVisit = await getActiveVisitForTechnician(
        pool,
        technicianId
      );

      // Store latest location in Redis (always)
      const key = `technician:location:${technicianId}`;

      const locationData = {
        technicianId,
        shiftId: shift.id,
        activeVisitId: activeVisit?.id || null,
        latitude: Number(latitude),
        longitude: Number(longitude),
        accuracy: accuracy != null ? Number(accuracy) : null,
        speed: speed != null ? Number(speed) : null,
        heading: heading != null ? Number(heading) : null,
        updatedAt: new Date().toISOString(),
      };

      await redis.set(
        key,
        JSON.stringify(locationData),
        {
          EX: 3600,
        }
      );

      let shouldStore = false;

      if (activeVisit) {
        const [[lastPoint]] = await pool.query(
          `
          SELECT
            latitude,
            longitude
          FROM technician_location_history
          WHERE shift_id = ?
            AND technician_id = ?
          ORDER BY recorded_at DESC
          LIMIT 1
          `,
          [shift.id, technicianId]
        );

        if (!lastPoint) {
          shouldStore = true;
        } else {
          const distance = getDistanceMeters(
            Number(lastPoint.latitude),
            Number(lastPoint.longitude),
            Number(latitude),
            Number(longitude)
          );

          if (distance >= 30) {
            shouldStore = true;
          }
        }
      }

      if (shouldStore) {
        await pool.query(
          `
          INSERT INTO technician_location_history (
            shift_id,
            technician_id,
            latitude,
            longitude,
            accuracy,
            speed,
            heading
          )
          VALUES (?, ?, ?, ?, ?, ?, ?)
          `,
          [
            shift.id,
            technicianId,
            Number(latitude),
            Number(longitude),
            accuracy ?? null,
            speed ?? null,
            heading ?? null,
          ]
        );
      }

      return res.json({
        success: true,
        stored: shouldStore,
        trackingActive: Boolean(activeVisit),
        activeVisitId: activeVisit?.id || null,
        location: locationData,
      });



    } catch (err) {
      console.error("Error updating technician location:", err);

      return res.status(500).json({
        error: "Failed to update technician location",
      });
    }
  }
);


// =====================================================
// GET ALL TECHNICIANS (ONLINE + OFFLINE)
// GET /api/shifts/technicians
// =====================================================
router.get(
  "/technicians",
  auth,
  async (req, res) => {
    try {
      const [technicians] = await pool.query(`
        SELECT
          u.id,
          u.name
        FROM users u
        LEFT JOIN roles r
          ON r.id = u.role_id
        WHERE u.is_active = 1
          AND (
            LOWER(r.name) = 'technician'
            OR LOWER(u.role) = 'technician'
          )
        ORDER BY u.name ASC
      `);

      const results = await Promise.all(
        technicians.map(async (tech) => {
          // Active Shift
          const [[shift]] = await pool.query(
            `
            SELECT
              id,
              started_at
            FROM technician_shifts
            WHERE technician_id = ?
              AND status = 'ACTIVE'
            LIMIT 1
            `,
            [tech.id]
          );

          if (shift) {
            const key = `technician:location:${tech.id}`;

            const rawLocation = await redis.get(key);

            return {
              technician_id: tech.id,
              name: tech.name,
              online: true,
              started_at: shift.started_at,
              location: rawLocation
                ? JSON.parse(rawLocation)
                : null,
            };
          }

          // Last Shift
          const [[lastShift]] = await pool.query(
            `
            SELECT
              ended_at
            FROM technician_shifts
            WHERE technician_id = ?
            ORDER BY ended_at DESC
            LIMIT 1
            `,
            [tech.id]
          );

          return {
            technician_id: tech.id,
            name: tech.name,
            online: false,
            last_shift_end: lastShift?.ended_at || null,
          };
        })
      );

      return res.json({
        online: results.filter((t) => t.online),
        offline: results.filter((t) => !t.online),
      });

    } catch (err) {
      console.error("Error fetching technicians:", err);

      return res.status(500).json({
        error: "Failed to fetch technicians",
      });
    }
  }
);

// =====================================================
// TECHNICIAN HISTORY
// GET /api/shifts/history/:technicianId?date=2026-08-06
// =====================================================
router.get(
  "/history/:technicianId",
  auth,
  async (req, res) => {
    const { technicianId } = req.params;
    const { date } = req.query;

    if (!date) {
      return res.status(400).json({
        error: "date query parameter is required (YYYY-MM-DD)",
      });
    }

    try {
      // Build date range
      const startDate = `${date} 00:00:00`;
      const endDate = `${date} 23:59:59`;

      // -------------------------------------------------
      // Technician
      // -------------------------------------------------
      const [[technician]] = await pool.query(
        `
        SELECT
          id,
          name,
          email
        FROM users
        WHERE id = ?
        LIMIT 1
        `,
        [technicianId]
      );

      if (!technician) {
        return res.status(404).json({
          error: "Technician not found",
        });
      }

      // -------------------------------------------------
      // Shift
      // -------------------------------------------------
      const [[shift]] = await pool.query(
        `
        SELECT *
        FROM technician_shifts
        WHERE technician_id = ?
          AND started_at BETWEEN ? AND ?
        ORDER BY started_at DESC
        LIMIT 1
        `,
        [
          technicianId,
          startDate,
          endDate,
        ]
      );

      if (!shift) {
        return res.json({
          technician,
          shift: null,
          locations: [],
          visits: [],
        });
      }

      // -------------------------------------------------
      // GPS History
      // -------------------------------------------------
      const [locations] = await pool.query(
        `
        SELECT
          latitude,
          longitude,
          accuracy,
          speed,
          heading,
          source,
          recorded_at
        FROM technician_location_history
        WHERE shift_id = ?
        ORDER BY recorded_at ASC
        `,
        [shift.id]
      );

      const trackingEnd = shift.ended_at || endDate;
      const [visits] = await pool.query(
        `
        SELECT
          v.id,
          v.job_id,
          v.visit_number,
          v.status,
          v.started_at,
          v.completed_at,
          v.updated_at,
          v.scheduled_date,
          j.sub_service AS job_title,
          j.code AS job_code,
          s.name AS site_name
        FROM job_visits v
        JOIN visit_technicians vt
          ON vt.visit_id = v.id
        JOIN jobs j
          ON j.id = v.job_id
        LEFT JOIN sites s
          ON s.id = j.company_id
        WHERE vt.technician_id = ?
          AND (
            v.scheduled_date BETWEEN ? AND ?
            OR v.started_at BETWEEN ? AND ?
            OR (
              v.started_at <= ?
              AND COALESCE(v.completed_at, v.updated_at, ?) >= ?
            )
          )
        ORDER BY COALESCE(v.started_at, v.scheduled_date) ASC, v.visit_number ASC
        `,
        [
          technicianId,
          startDate,
          endDate,
          startDate,
          endDate,
          trackingEnd,
          trackingEnd,
          startDate,
        ]
      );

      return res.json({
        technician,
        shift,
        locations,
        visits,
      });

    } catch (err) {
      console.error("Error fetching technician history:", err);

      return res.status(500).json({
        error: "Failed to fetch technician history",
      });
    }
  }
);


// =====================================================
// GET ACTIVE TECHNICIAN LOCATIONS
// GET /api/shifts/active
// =====================================================
router.get(
  "/active",
  auth,
  async (req, res) => {
    try {
      const [shifts] = await pool.query(`
        SELECT
          ts.id AS shift_id,
          ts.technician_id,
          ts.started_at,
          u.name AS technician_name
        FROM technician_shifts ts
        JOIN users u ON u.id = ts.technician_id
        WHERE ts.status = 'ACTIVE'
        ORDER BY ts.started_at ASC
      `);

      const technicians = await Promise.all(
        shifts.map(async (shift) => {
          const key = `technician:location:${shift.technician_id}`;

          const rawLocation = await redis.get(key);

          return {
            ...shift,
            location: rawLocation
              ? JSON.parse(rawLocation)
              : null,
          };
        })
      );

      return res.json({
        technicians,
      });
    } catch (err) {
      console.error(
        "Error fetching active technician locations:",
        err
      );

      return res.status(500).json({
        error: "Failed to fetch active technician locations",
      });
    }
  }
);


// =====================================================
// TECHNICIAN SHIFT TRACKING (technician app)
// Background GPS points, home location (the shift start point) and the admin petrol report.
// See docs: "Technician shift and location tracking" design / database / API payloads.
// =====================================================
const { distanceMeters } = require("../utils/salesFieldTracking");

class ShiftHttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function sendShiftError(res, err, fallback) {
  if (err instanceof ShiftHttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error(fallback, err);
  return res.status(500).json({ error: fallback });
}
function isAdmin(req) {
  return req.user?.role === "admin";
}
function optionalNumber(value, min, max) {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}
function isValidLatLng(lat, lng) {
  return (
    Number.isFinite(lat) && Math.abs(lat) <= 90 &&
    Number.isFinite(lng) && Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

// -----------------------------------------------------
// POST /api/shifts/points
// Batch upload from the app's background location service (same shape as the leads app's
// /api/field-tracking/points). Every valid point is saved in technician_location_history; the
// newest one also updates the Redis live location while the shift is open. Points may arrive
// after the shift ended (offline queue).
// capturedAtMs is epoch ms; FROM_UNIXTIME keeps it on the same DB clock as NOW() (shift start/end).
// -----------------------------------------------------
const POINTS_MAX_BATCH = 500;
const POINTS_WINDOW_SLACK_SEC = 10 * 60;

router.post(
  "/points",
  auth,
  requirePermission(PERMISSIONS.VIEW_OWN_SHIFT),
  async (req, res) => {
    const technicianId = req.user.id;

    try {
      const body = req.body || {};
      const shiftId = typeof body.shiftId === "string" ? body.shiftId.trim() : "";
      if (!shiftId) throw new ShiftHttpError(400, "shiftId is required");
      if (!Array.isArray(body.points)) throw new ShiftHttpError(400, "points must be an array");
      if (body.points.length > POINTS_MAX_BATCH) {
        throw new ShiftHttpError(400, `At most ${POINTS_MAX_BATCH} points per batch`);
      }

      const [[shift]] = await pool.query(
        `
        SELECT
          id,
          technician_id,
          status,
          UNIX_TIMESTAMP(started_at) AS start_ts,
          UNIX_TIMESTAMP(COALESCE(ended_at, NOW())) AS end_ts
        FROM technician_shifts
        WHERE id = ?
        `,
        [shiftId]
      );
      if (!shift || Number(shift.technician_id) !== Number(technicianId)) {
        throw new ShiftHttpError(404, "Shift not found");
      }

      const minTs = Number(shift.start_ts) - POINTS_WINDOW_SLACK_SEC;
      const maxTs = Number(shift.end_ts) + POINTS_WINDOW_SLACK_SEC;

      // Valid points, whole seconds (recorded_at is DATETIME without fractions).
      const valid = [];
      let rejected = 0;
      for (const p of body.points) {
        const ts = Math.floor(Number(p?.capturedAtMs) / 1000);
        const lat = Number(p?.latitude);
        const lng = Number(p?.longitude);
        if (!Number.isFinite(ts) || ts < minTs || ts > maxTs || !isValidLatLng(lat, lng)) {
          rejected += 1;
          continue;
        }
        const speedKmph = optionalNumber(p.speedKmph, 0, 999999);
        valid.push({
          ts,
          lat: Number(lat.toFixed(7)),
          lng: Number(lng.toFixed(7)),
          accuracy: optionalNumber(p.accuracy, 0, 999999),
          // speed is stored in m/s, as the web layout's browser GPS sends it today.
          speed: speedKmph === null ? null : Number((speedKmph / 3.6).toFixed(2)),
          heading: optionalNumber(p.bearing, 0, 360),
        });
      }

      // Duplicates: same shift, time and coordinates already saved (or twice in this batch).
      const keyOf = (ts, lat, lng) => `${ts}|${Number(lat).toFixed(7)}|${Number(lng).toFixed(7)}`;
      const seen = new Set();
      if (valid.length) {
        const tsList = valid.map((p) => p.ts);
        const [existing] = await pool.query(
          `
          SELECT UNIX_TIMESTAMP(recorded_at) AS ts, latitude, longitude
          FROM technician_location_history
          WHERE shift_id = ?
            AND recorded_at BETWEEN FROM_UNIXTIME(?) AND FROM_UNIXTIME(?)
          `,
          [shift.id, Math.min(...tsList), Math.max(...tsList)]
        );
        for (const row of existing) {
          seen.add(keyOf(Number(row.ts), row.latitude, row.longitude));
        }
      }

      const fresh = [];
      for (const p of valid) {
        const key = keyOf(p.ts, p.lat, p.lng);
        if (seen.has(key)) continue;
        seen.add(key);
        fresh.push(p);
      }

      // source: VISIT when one of the technician's visits was in progress at that moment.
      let visitWindows = [];
      if (fresh.length) {
        const tsList = fresh.map((p) => p.ts);
        const [visits] = await pool.query(
          `
          SELECT
            UNIX_TIMESTAMP(v.started_at) AS from_ts,
            CASE
              WHEN v.status = 'IN_PROGRESS' THEN UNIX_TIMESTAMP(NOW())
              ELSE UNIX_TIMESTAMP(COALESCE(v.completed_at, v.updated_at, v.started_at))
            END AS to_ts
          FROM job_visits v
          JOIN visit_technicians vt ON vt.visit_id = v.id
          WHERE vt.technician_id = ?
            AND v.started_at IS NOT NULL
            AND v.started_at <= FROM_UNIXTIME(?)
            AND (v.status = 'IN_PROGRESS' OR COALESCE(v.completed_at, v.updated_at) >= FROM_UNIXTIME(?))
          `,
          [technicianId, Math.max(...tsList), Math.min(...tsList)]
        );
        visitWindows = visits.map((v) => ({ from: Number(v.from_ts), to: Number(v.to_ts) }));
      }
      const inVisit = (ts) => visitWindows.some((w) => ts >= w.from && ts <= w.to);

      let stored = 0;
      if (fresh.length) {
        const placeholders = fresh.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, FROM_UNIXTIME(?))").join(", ");
        const params = [];
        for (const p of fresh) {
          params.push(
            shift.id, technicianId, p.lat, p.lng, p.accuracy, p.speed, p.heading,
            inVisit(p.ts) ? "VISIT" : "SHIFT", p.ts
          );
        }
        const [result] = await pool.query(
          `
          INSERT INTO technician_location_history
            (shift_id, technician_id, latitude, longitude, accuracy, speed, heading, source, recorded_at)
          VALUES ${placeholders}
          `,
          params
        );
        stored = result.affectedRows;
      }

      // Live map: newest point of an open shift, only when it is newer than what Redis holds.
      if (shift.status === "ACTIVE" && valid.length) {
        const newest = valid.reduce((a, b) => (b.ts > a.ts ? b : a));
        const key = `technician:location:${technicianId}`;
        let current = null;
        try {
          const raw = await redis.get(key);
          current = raw ? JSON.parse(raw) : null;
        } catch (e) {
          current = null;
        }
        const currentTs = current?.updatedAt ? Date.parse(current.updatedAt) / 1000 : 0;
        if (!(currentTs > newest.ts)) {
          const activeVisit = await getActiveVisitForTechnician(pool, technicianId);
          await redis.set(
            key,
            JSON.stringify({
              technicianId,
              shiftId: shift.id,
              activeVisitId: activeVisit?.id || null,
              latitude: newest.lat,
              longitude: newest.lng,
              accuracy: newest.accuracy,
              speed: newest.speed,
              heading: newest.heading,
              updatedAt: new Date(newest.ts * 1000).toISOString(),
            }),
            { EX: 3600 }
          );
        }
      }

      // accepted = valid points (new + already saved): the phone may delete all of them locally.
      return res.json({
        accepted: valid.length,
        stored,
        duplicates: valid.length - stored,
        rejected,
      });
    } catch (err) {
      return sendShiftError(res, err, "Failed to save location points");
    }
  }
);

// -----------------------------------------------------
// HOME LOCATION
// GET/PUT /api/shifts/home-location                 technician's own
// GET/PUT /api/shifts/home-location/:technicianId   admin, any technician
// A change applies from the next shift; past shifts keep their own start point.
// -----------------------------------------------------
async function loadHomeLocation(technicianId) {
  const [[row]] = await pool.query(
    `
    SELECT
      latitude,
      longitude,
      address,
      DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
    FROM technician_home_locations
    WHERE technician_id = ?
    `,
    [technicianId]
  );
  if (!row) return null;
  return {
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    address: row.address,
    updatedAt: row.updated_at,
  };
}

async function saveHomeLocation(technicianId, body, updatedBy) {
  const lat = Number(body?.latitude);
  const lng = Number(body?.longitude);
  if (
    body?.latitude === undefined || body?.latitude === null || body?.latitude === "" ||
    body?.longitude === undefined || body?.longitude === null || body?.longitude === "" ||
    !isValidLatLng(lat, lng)
  ) {
    throw new ShiftHttpError(400, "Home location must be valid coordinates");
  }
  let address = typeof body?.address === "string" ? body.address.trim() : "";
  if (address.length > 500) address = address.slice(0, 500);

  await pool.query(
    `
    INSERT INTO technician_home_locations (technician_id, latitude, longitude, address, updated_by)
    VALUES (?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      latitude = VALUES(latitude),
      longitude = VALUES(longitude),
      address = VALUES(address),
      updated_by = VALUES(updated_by),
      updated_at = CURRENT_TIMESTAMP
    `,
    [technicianId, lat.toFixed(7), lng.toFixed(7), address || null, updatedBy]
  );
  return loadHomeLocation(technicianId);
}

async function assertTechnician(technicianId) {
  const id = Number(technicianId);
  if (!Number.isInteger(id) || id <= 0) throw new ShiftHttpError(404, "Technician not found");
  const [[tech]] = await pool.query(
    `
    SELECT u.id
    FROM users u
    LEFT JOIN roles r ON r.id = u.role_id
    WHERE u.id = ?
      AND (LOWER(r.name) = 'technician' OR LOWER(u.role) = 'technician')
    LIMIT 1
    `,
    [id]
  );
  if (!tech) throw new ShiftHttpError(404, "Technician not found");
  return id;
}

router.get(
  "/home-location",
  auth,
  requirePermission(PERMISSIONS.VIEW_OWN_SHIFT),
  async (req, res) => {
    try {
      return res.json({ homeLocation: await loadHomeLocation(req.user.id) });
    } catch (err) {
      return sendShiftError(res, err, "Failed to load home location");
    }
  }
);

router.put(
  "/home-location",
  auth,
  requirePermission(PERMISSIONS.VIEW_OWN_SHIFT),
  async (req, res) => {
    try {
      const homeLocation = await saveHomeLocation(req.user.id, req.body, req.user.id);
      return res.json({ homeLocation });
    } catch (err) {
      return sendShiftError(res, err, "Failed to save home location");
    }
  }
);

router.get("/home-location/:technicianId", auth, async (req, res) => {
  try {
    if (!isAdmin(req)) throw new ShiftHttpError(403, "Only admin can see another technician's home location");
    const technicianId = await assertTechnician(req.params.technicianId);
    return res.json({ homeLocation: await loadHomeLocation(technicianId) });
  } catch (err) {
    return sendShiftError(res, err, "Failed to load home location");
  }
});

router.put("/home-location/:technicianId", auth, async (req, res) => {
  try {
    if (!isAdmin(req)) throw new ShiftHttpError(403, "Only admin can change another technician's home location");
    const technicianId = await assertTechnician(req.params.technicianId);
    const homeLocation = await saveHomeLocation(technicianId, req.body, req.user.id);
    return res.json({ homeLocation });
  } catch (err) {
    return sendShiftError(res, err, "Failed to save home location");
  }
});

// -----------------------------------------------------
// PETROL REPORT
// GET /api/shifts/petrol-report?from=YYYY-MM-DD&to=YYYY-MM-DD[&technicianId=][&format=xlsx&rate=]
// Admin only, at most 31 days. Km per technician per day from the saved route:
//   start point (home) -> saved points in time order -> end point -> back to home.
// The return-to-home leg is added only when a home location is saved, so the figure is a
// full round trip even when the shift is ended at the site rather than back at home.
// Points with accuracy over 100 m, or a jump faster than 120 km/h from the last kept point, are
// left out. The page multiplies km by the rate typed on it; format=xlsx downloads the same report
// (with the rate when given).
// -----------------------------------------------------
const PETROL_MAX_DAYS = 31;
const PETROL_MAX_ACCURACY_M = 100;
const PETROL_MAX_SPEED_KMPH = 120;
// The start point counts as "from home" when it is within this distance of the saved home.
const HOME_MATCH_M = 25;

function readReportDate(value) {
  const s = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : s;
}

// Km of one shift and how many points were left out.
function shiftKm(shift, points) {
  let meters = 0;
  let dropped = 0;
  let prev = null; // last point the route went through: { lat, lng, ts, gps }

  if (shift.start_latitude !== null && shift.start_longitude !== null) {
    prev = { lat: Number(shift.start_latitude), lng: Number(shift.start_longitude), ts: Number(shift.start_ts), gps: false };
  }

  for (const p of points) {
    const lat = Number(p.latitude);
    const lng = Number(p.longitude);
    const ts = Number(p.ts);
    if (p.accuracy !== null && Number(p.accuracy) > PETROL_MAX_ACCURACY_M) {
      dropped += 1;
      continue;
    }
    if (prev) {
      const d = distanceMeters(prev.lat, prev.lng, lat, lng);
      // The speed rule is between GPS points only: the start point is the home pin, so the
      // first leg (home -> where Start was pressed) is counted as it is.
      if (prev.gps) {
        const sec = ts - prev.ts;
        const kmph = sec > 0 ? (d / 1000) / (sec / 3600) : (d > 50 ? Infinity : 0);
        if (kmph > PETROL_MAX_SPEED_KMPH) {
          dropped += 1;
          continue;
        }
      }
      meters += d;
    }
    prev = { lat, lng, ts, gps: true };
  }

  // Final legs: extend to where End was pressed, then back to the saved home, so a full
  // round trip home -> site -> home is counted even when the shift is ended at the site.
  // No home saved -> no return leg (falls back to home -> points -> end).
  let last = prev;
  if (prev && shift.end_latitude !== null && shift.end_longitude !== null) {
    last = { lat: Number(shift.end_latitude), lng: Number(shift.end_longitude) };
    meters += distanceMeters(prev.lat, prev.lng, last.lat, last.lng);
  }
  if (last && shift.home_latitude !== null && shift.home_longitude !== null) {
    meters += distanceMeters(last.lat, last.lng, Number(shift.home_latitude), Number(shift.home_longitude));
  }

  return { km: meters / 1000, points: points.length, dropped };
}

// Who may open the petrol report and whose shifts they see: admin (every branch) and admin_assistant
// (own branch only), like Reports > Technicians (technician-reports.routes.js). branchId null = all.
const PETROL_ALLOWED = ["admin", "admin_assistant"];
async function resolvePetrolScope(req) {
  const role = req.user?.role_name || req.user?.role;
  if (!PETROL_ALLOWED.includes(role)) {
    throw new ShiftHttpError(403, "Only admin or admin assistant can see the petrol report");
  }
  if (role === "admin") return { branchId: null };
  const [[me]] = await pool.query("SELECT branch_id FROM users WHERE id = ?", [req.user.id]);
  if (!me?.branch_id) throw new ShiftHttpError(403, "No branch is set for your account");
  return { branchId: me.branch_id };
}

async function buildPetrolReport(from, to, technicianId, branchId = null) {
  const where = ["ts.started_at BETWEEN ? AND ?"];
  const params = [`${from} 00:00:00`, `${to} 23:59:59`];
  if (technicianId) {
    where.push("ts.technician_id = ?");
    params.push(technicianId);
  }
  if (branchId) {
    where.push("u.branch_id = ?");
    params.push(branchId);
  }

  const [shifts] = await pool.query(
    `
    SELECT
      ts.id,
      ts.technician_id,
      u.name AS technician_name,
      ts.status,
      DATE_FORMAT(ts.started_at, '%Y-%m-%d') AS day,
      DATE_FORMAT(ts.started_at, '%H:%i') AS start_time,
      DATE_FORMAT(ts.ended_at, '%H:%i') AS end_time,
      UNIX_TIMESTAMP(ts.started_at) AS start_ts,
      ts.start_latitude,
      ts.start_longitude,
      ts.end_latitude,
      ts.end_longitude,
      h.latitude AS home_latitude,
      h.longitude AS home_longitude
    FROM technician_shifts ts
    JOIN users u ON u.id = ts.technician_id
    LEFT JOIN technician_home_locations h ON h.technician_id = ts.technician_id
    WHERE ${where.join(" AND ")}
    ORDER BY u.name ASC, ts.technician_id ASC, ts.started_at ASC
    `,
    params
  );

  // Points of all these shifts, in chunks so one query does not get too large.
  const pointsByShift = new Map();
  const ids = shifts.map((s) => s.id);
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const [rows] = await pool.query(
      `
      SELECT shift_id, latitude, longitude, accuracy, UNIX_TIMESTAMP(recorded_at) AS ts
      FROM technician_location_history
      WHERE shift_id IN (?)
      ORDER BY shift_id ASC, recorded_at ASC, id ASC
      `,
      [chunk]
    );
    for (const row of rows) {
      if (!pointsByShift.has(row.shift_id)) pointsByShift.set(row.shift_id, []);
      pointsByShift.get(row.shift_id).push(row);
    }
  }

  const dayMap = new Map();
  for (const s of shifts) {
    const key = `${s.technician_id}|${s.day}`;
    const r = shiftKm(s, pointsByShift.get(s.id) || []);
    const fromHome =
      s.home_latitude !== null && s.start_latitude !== null &&
      distanceMeters(Number(s.home_latitude), Number(s.home_longitude), Number(s.start_latitude), Number(s.start_longitude)) <= HOME_MATCH_M;
    const autoClosed = s.status === "ENDED" && s.end_latitude === null;

    let d = dayMap.get(key);
    if (!d) {
      d = {
        technicianId: Number(s.technician_id),
        technicianName: s.technician_name,
        date: s.day,
        shifts: 0,
        firstStart: s.start_time,
        lastEnd: null,
        startFromHome: fromHome,
        km: 0,
        points: 0,
        droppedPoints: 0,
        autoClosed: false,
        open: false,
      };
      dayMap.set(key, d);
    }
    d.shifts += 1;
    d.lastEnd = s.status === "ACTIVE" ? null : s.end_time;
    d.open = s.status === "ACTIVE";
    d.km += r.km;
    d.points += r.points;
    d.droppedPoints += r.dropped;
    d.autoClosed = d.autoClosed || autoClosed;
  }

  const days = [...dayMap.values()].map((d) => ({ ...d, km: Math.round(d.km * 10) / 10 }));

  const totalsMap = new Map();
  for (const d of days) {
    const t = totalsMap.get(d.technicianId) || {
      technicianId: d.technicianId,
      technicianName: d.technicianName,
      days: 0,
      km: 0,
    };
    t.days += 1;
    t.km += d.km;
    totalsMap.set(d.technicianId, t);
  }
  const totals = [...totalsMap.values()].map((t) => ({ ...t, km: Math.round(t.km * 10) / 10 }));

  return { from, to, days, totals };
}

async function petrolReportWorkbook(report, rate) {
  const ExcelJS = require("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "BestServe";
  const withRate = rate !== null;

  const addSheet = (name, columns, rows) => {
    const ws = wb.addWorksheet(name);
    ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width }));
    ws.getRow(1).font = { bold: true };
    for (const row of rows) ws.addRow(row);
    ws.views = [{ state: "frozen", ySplit: 1 }];
    return ws;
  };

  addSheet(
    "Summary",
    [
      { key: "technicianName", header: "Technician", width: 26 },
      { key: "days", header: "Days", width: 8 },
      { key: "km", header: "Km", width: 10 },
      ...(withRate ? [{ key: "amount", header: `Petrol ₹ (@ ${rate}/km)`, width: 18 }] : []),
    ],
    report.totals.map((t) => ({ ...t, amount: withRate ? Math.round(t.km * rate * 100) / 100 : undefined }))
  );

  addSheet(
    "Daily",
    [
      { key: "technicianName", header: "Technician", width: 26 },
      { key: "date", header: "Date", width: 12 },
      { key: "shifts", header: "Shifts", width: 8 },
      { key: "firstStart", header: "First start", width: 11 },
      { key: "lastEnd", header: "Last end", width: 11 },
      { key: "fromHome", header: "Started from home", width: 16 },
      { key: "km", header: "Km", width: 10 },
      ...(withRate ? [{ key: "amount", header: "Petrol ₹", width: 12 }] : []),
      { key: "points", header: "GPS points", width: 11 },
      { key: "droppedPoints", header: "Points left out", width: 14 },
      { key: "note", header: "Note", width: 34 },
    ],
    report.days.map((d) => ({
      ...d,
      lastEnd: d.lastEnd || "",
      fromHome: d.startFromHome ? "Yes" : "No",
      amount: withRate ? Math.round(d.km * rate * 100) / 100 : undefined,
      note: d.open
        ? "Shift still open"
        : d.autoClosed
          ? "Closed by nightly job (km to last point)"
          : "",
    }))
  );

  return wb;
}

router.get("/petrol-report", auth, async (req, res) => {
  try {
    const { branchId } = await resolvePetrolScope(req);

    const from = readReportDate(req.query.from);
    const to = readReportDate(req.query.to);
    if (!from || !to) throw new ShiftHttpError(400, "from and to are required (YYYY-MM-DD)");
    if (from > to) throw new ShiftHttpError(400, "from must be on or before to");
    const spanDays = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 + 1;
    if (spanDays > PETROL_MAX_DAYS) throw new ShiftHttpError(400, `Choose a period of at most ${PETROL_MAX_DAYS} days`);

    let technicianId = null;
    if (req.query.technicianId !== undefined && req.query.technicianId !== "") {
      technicianId = Number(req.query.technicianId);
      if (!Number.isInteger(technicianId) || technicianId <= 0) throw new ShiftHttpError(400, "Invalid technicianId");
    }

    const report = await buildPetrolReport(from, to, technicianId, branchId);
    if (req.query.format !== "xlsx") return res.json(report);

    const rate = optionalNumber(req.query.rate, 0, 100000);
    const wb = await petrolReportWorkbook(report, rate);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="Technician-Petrol-${from}-to-${to}.xlsx"`);
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    await wb.xlsx.write(res);
    return res.end();
  } catch (err) {
    return sendShiftError(res, err, "Failed to build the petrol report");
  }
});


module.exports = router;
