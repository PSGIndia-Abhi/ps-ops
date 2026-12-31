// Supervisor site visits - /api/supervisor-site-visits (staff app)
//
// Inside a shift (supervisor-shifts.routes.js) the supervisor picks one of their technicians, then one
// service that technician completed, and punches in at its site. Then one of two:
//   Audit - the app opens the existing audit page for that site (POST /api/audits); the audit is
//           linked to the visit (PATCH /:id/audit).
//   Visit - a reason is required; any complaint is raised to the operations team
//           (Service Coordinator, Operations Manager of the site's branch) - supervisor-complaints.
// GPS: the shift's points (every 15 minutes) between punch in and punch out are the visit's route.
//
// Supervisor (SUPERVISOR_SITE_VISIT, own visits, own team only):
//   GET  /technicians                       the team, with services completed in the last 30 days
//   GET  /technicians/:technicianId/services?days=30   that technician's completed services
//   GET  /current                           the open visit, if any
//   POST /punch-in                          { job_visit_id, latitude, longitude, accuracy_m }
//   POST /:id/audit                         purpose Audit -> { company_id, site_id, ... } to open the audit page
//   PATCH /:id/audit                        { audit_id } - link the audit started for this visit
//   POST /:id/visit                         { reason, complaint? } - purpose Visit; complaint raises one
//   POST /:id/complaints                    { description } - another complaint on this visit
//   POST /:id/punch-out                     { latitude, longitude, accuracy_m }
// Supervisor (own) and the report (VIEW_SUPERVISOR_SITE_VISIT / admin, every supervisor):
//   GET  /?from=&to=&supervisor_id=&technician_id=   list
//   GET  /:id                               one visit: complaints, the audit, route points

const express = require("express");
const crypto = require("crypto");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const PERMISSIONS = require("../access/permissions");
const C = require("../services/supervisorApp.common");
const team = require("../services/supervisorTeam.service");
const { raiseComplaint } = require("../services/supervisorComplaints.service");

const router = express.Router();
router.use(auth);

const SITE_RADIUS_M = 500;
const SERVED = ["COMPLETED", "AWAITING_APPROVAL"];

const has = (req, perm) => C.isAdmin(req) || (Array.isArray(req.user?.permissions) && req.user.permissions.includes(perm));
const canReport = (req) => has(req, PERMISSIONS.VIEW_SUPERVISOR_SITE_VISIT);
const needVisitor = C.needRole((req) => has(req, PERMISSIONS.SUPERVISOR_SITE_VISIT) && C.isSupervisor(req), "Only a supervisor makes site visits");
const needAny = C.needRole((req) => (has(req, PERMISSIONS.SUPERVISOR_SITE_VISIT) && C.isSupervisor(req)) || canReport(req));

const VISIT_SELECT = `
  SELECT v.id, v.shift_id, v.supervisor_id, su.name AS supervisor_name, v.technician_id, tu.name AS technician_name,
         v.job_visit_id, jv.visit_number, v.job_id, j.code AS job_code, j.sub_service AS service,
         DATE_FORMAT(COALESCE(jv.completed_at, jv.scheduled_date), '%Y-%m-%d %H:%i:%s') AS service_date,
         v.site_id, s.name AS site_name, s.city, s.address, co.id AS company_id, co.name AS company_name,
         v.status, v.purpose, v.audit_id, a.audit_number, a.status AS audit_status, v.visit_reason,
         DATE_FORMAT(v.punch_in_at, '%Y-%m-%d %H:%i:%s') AS punch_in_at, v.punch_in_lat, v.punch_in_lng,
         v.punch_in_accuracy_m, v.distance_m, v.away_from_site,
         DATE_FORMAT(v.punch_out_at, '%Y-%m-%d %H:%i:%s') AS punch_out_at, v.punch_out_lat, v.punch_out_lng,
         (l.latitude IS NOT NULL) AS site_has_location,
         (SELECT COUNT(*) FROM supervisor_complaints c WHERE c.site_visit_id = v.id) AS complaint_count
    FROM supervisor_site_visits v
    JOIN users su ON su.id = v.supervisor_id
    JOIN users tu ON tu.id = v.technician_id
    JOIN job_visits jv ON jv.id = v.job_visit_id
    JOIN jobs j ON j.id = v.job_id
    JOIN sites s ON s.id = v.site_id
    LEFT JOIN companies co ON co.id = s.company_id
    LEFT JOIN locations l ON l.id = s.location_id
    LEFT JOIN audits a ON a.id = v.audit_id`;

function shapeVisit(r) {
  return {
    id: r.id,
    shift_id: r.shift_id,
    supervisor: { id: String(r.supervisor_id), name: r.supervisor_name },
    technician: { id: String(r.technician_id), name: r.technician_name },
    service: {
      job_visit_id: r.job_visit_id,
      visit_number: r.visit_number,
      job_id: r.job_id,
      job_code: r.job_code,
      name: r.service,
      date: r.service_date,
    },
    site_id: r.site_id,
    site_name: r.site_name,
    city: r.city,
    address: r.address,
    company_id: r.company_id,
    company_name: r.company_name,
    status: r.status,
    purpose: r.purpose,
    audit: r.audit_id ? { id: r.audit_id, audit_number: r.audit_number, status: r.audit_status } : null,
    visit_reason: r.visit_reason,
    punch_in_at: r.punch_in_at,
    punch_in: { latitude: C.num(r.punch_in_lat), longitude: C.num(r.punch_in_lng), accuracy_m: C.num(r.punch_in_accuracy_m) },
    distance_m: C.num(r.distance_m),
    away_from_site: !!Number(r.away_from_site),
    site_has_location: !!Number(r.site_has_location),
    punch_out_at: r.punch_out_at,
    punch_out: r.punch_out_lat === null || r.punch_out_lat === undefined ? null : { latitude: C.num(r.punch_out_lat), longitude: C.num(r.punch_out_lng) },
    complaint_count: Number(r.complaint_count || 0),
  };
}

async function loadVisit(id) {
  const [[row]] = await pool.query(`${VISIT_SELECT} WHERE v.id = ?`, [id]);
  return row || null;
}

async function ownVisit(req, id, { allowReport = false } = {}) {
  const row = await loadVisit(id);
  if (!row) throw new C.HttpError(404, "Site visit not found");
  if (String(row.supervisor_id) !== String(req.user.id) && !(allowReport && canReport(req))) {
    throw new C.HttpError(404, "Site visit not found");
  }
  return row;
}

async function ownOpenVisit(req, id) {
  const row = await ownVisit(req, id);
  if (row.status !== "OPEN") throw new C.HttpError(409, "This site visit is closed");
  return row;
}

// ---------- pick: technician -> service ----------

router.get("/technicians", needVisitor, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.name, u.phone,
              (SELECT COUNT(DISTINCT v.id) FROM visit_technicians vt JOIN job_visits v ON v.id = vt.visit_id
                WHERE vt.technician_id = u.id AND v.status IN (?, ?)
                  AND COALESCE(v.completed_at, v.scheduled_date) >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)) AS services_30d
         FROM supervisor_technicians st JOIN users u ON u.id = st.technician_id
        WHERE st.supervisor_id = ? AND COALESCE(u.is_active, 1) = 1
        ORDER BY u.name`,
      [...SERVED, req.user.id]
    );
    res.json({ technicians: rows.map((r) => ({ id: String(r.id), name: r.name, phone: r.phone, services_30d: Number(r.services_30d) })) });
  } catch (err) {
    C.sendError(res, err, "load your technicians");
  }
});

router.get("/technicians/:technicianId/services", needVisitor, async (req, res) => {
  try {
    const techId = String(req.params.technicianId);
    if (!(await team.isTeamTechnician(req.user.id, techId))) throw new C.HttpError(404, "This technician is not in your team");
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 90);
    const [rows] = await pool.query(
      `SELECT v.id AS job_visit_id, v.visit_number, v.status, j.id AS job_id, j.code AS job_code, j.sub_service AS service,
              DATE_FORMAT(COALESCE(v.completed_at, v.scheduled_date), '%Y-%m-%d %H:%i:%s') AS service_date,
              s.id AS site_id, s.name AS site_name, s.city, co.name AS company_name, (s.location_id IS NOT NULL) AS site_has_location,
              (SELECT COUNT(*) FROM supervisor_site_visits ssv WHERE ssv.job_visit_id = v.id) AS checked_count
         FROM visit_technicians vt
         JOIN job_visits v ON v.id = vt.visit_id
         JOIN jobs j ON j.id = v.job_id
         JOIN sites s ON s.id = j.company_id
         LEFT JOIN companies co ON co.id = s.company_id
        WHERE vt.technician_id = ? AND v.status IN (?, ?) AND COALESCE(j.is_archived, 0) = 0
          AND COALESCE(v.completed_at, v.scheduled_date) >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
        ORDER BY COALESCE(v.completed_at, v.scheduled_date) DESC
        LIMIT 200`,
      [techId, ...SERVED, days]
    );
    res.json({
      services: rows.map((r) => ({
        ...r,
        site_has_location: !!Number(r.site_has_location),
        checked_count: Number(r.checked_count),
      })),
    });
  } catch (err) {
    C.sendError(res, err, "load the technician's services");
  }
});

// ---------- the visit ----------

router.get("/current", needVisitor, async (req, res) => {
  try {
    const [[row]] = await pool.query(`${VISIT_SELECT} WHERE v.supervisor_id = ? AND v.status = 'OPEN' LIMIT 1`, [req.user.id]);
    res.json({ visit: row ? shapeVisit(row) : null });
  } catch (err) {
    C.sendError(res, err, "load the open site visit");
  }
});

router.post("/punch-in", needVisitor, async (req, res) => {
  try {
    const { lat, lng, accuracy } = C.readCoords(req.body);
    const jobVisitId = typeof req.body?.job_visit_id === "string" ? req.body.job_visit_id.trim() : "";
    if (!jobVisitId) throw new C.HttpError(400, "Choose the service");

    const [[shift]] = await pool.query("SELECT id FROM supervisor_shifts WHERE supervisor_id = ? AND status = 'ACTIVE' LIMIT 1", [req.user.id]);
    if (!shift) throw new C.HttpError(409, "Start your shift first", "NO_SHIFT");

    const [[svc]] = await pool.query(
      `SELECT v.id, v.job_id, v.status, j.company_id AS site_id, l.latitude, l.longitude
         FROM job_visits v JOIN jobs j ON j.id = v.job_id
         JOIN sites s ON s.id = j.company_id LEFT JOIN locations l ON l.id = s.location_id
        WHERE v.id = ?`,
      [jobVisitId]
    );
    if (!svc || !SERVED.includes(svc.status)) throw new C.HttpError(404, "Service not found");
    // The technician: one of the service's technicians who is in the supervisor's team.
    const [[tech]] = await pool.query(
      `SELECT vt.technician_id FROM visit_technicians vt
         JOIN supervisor_technicians st ON st.technician_id = vt.technician_id AND st.supervisor_id = ?
        WHERE vt.visit_id = ? ORDER BY (vt.technician_id = ?) DESC LIMIT 1`,
      [req.user.id, jobVisitId, String(req.body?.technician_id || "")]
    );
    if (!tech) throw new C.HttpError(404, "This service was not done by your team");

    let distance = null;
    if (svc.latitude !== null && svc.latitude !== undefined) {
      distance = Math.round(C.distanceMeters(lat, lng, Number(svc.latitude), Number(svc.longitude)));
    }
    const id = crypto.randomUUID();
    try {
      await pool.query(
        `INSERT INTO supervisor_site_visits
           (id, shift_id, supervisor_id, technician_id, job_visit_id, job_id, site_id, status,
            punch_in_at, punch_in_lat, punch_in_lng, punch_in_accuracy_m, distance_m, away_from_site)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', NOW(), ?, ?, ?, ?, ?)`,
        [id, shift.id, req.user.id, tech.technician_id, jobVisitId, svc.job_id, svc.site_id, lat, lng, accuracy, distance,
          distance !== null && distance > SITE_RADIUS_M ? 1 : 0]
      );
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") throw new C.HttpError(409, "You already have a site visit open. Punch out of it first.", "VISIT_OPEN");
      throw err;
    }
    res.status(201).json({ visit: shapeVisit(await loadVisit(id)) });
  } catch (err) {
    C.sendError(res, err, "punch in");
  }
});

// Purpose Audit: what the app needs to open the existing audit page for this site.
router.post("/:id/audit", needVisitor, async (req, res) => {
  try {
    const row = await ownOpenVisit(req, req.params.id);
    await pool.query("UPDATE supervisor_site_visits SET purpose = 'AUDIT' WHERE id = ? AND status = 'OPEN'", [row.id]);
    // An audit already started at this site today by this supervisor (not linked yet) is offered back.
    const [[existing]] = await pool.query(
      `SELECT id, audit_number, status FROM audits
        WHERE site_id = ? AND created_by = ? AND audit_date = CURDATE() AND status <> 'CANCELLED'
        ORDER BY created_at DESC LIMIT 1`,
      [row.site_id, req.user.id]
    );
    res.json({
      visit: shapeVisit(await loadVisit(row.id)),
      audit_page: {
        company_id: row.company_id,
        company_name: row.company_name,
        site_id: row.site_id,
        site_name: row.site_name,
        audit_date: null, // today, on the phone
        existing_audit: row.audit_id ? { id: row.audit_id, audit_number: row.audit_number } : existing || null,
      },
    });
  } catch (err) {
    C.sendError(res, err, "start the audit");
  }
});

router.patch("/:id/audit", needVisitor, async (req, res) => {
  try {
    const row = await ownOpenVisit(req, req.params.id);
    const auditId = typeof req.body?.audit_id === "string" ? req.body.audit_id.trim() : "";
    if (!auditId) throw new C.HttpError(400, "audit_id is required");
    const [[audit]] = await pool.query("SELECT id, site_id, status FROM audits WHERE id = ?", [auditId]);
    if (!audit) throw new C.HttpError(404, "Audit not found");
    if (audit.site_id !== row.site_id) throw new C.HttpError(400, "This audit is for another site");
    if (audit.status === "CANCELLED") throw new C.HttpError(400, "This audit was cancelled");
    await pool.query("UPDATE supervisor_site_visits SET purpose = 'AUDIT', audit_id = ? WHERE id = ? AND status = 'OPEN'", [auditId, row.id]);
    res.json({ visit: shapeVisit(await loadVisit(row.id)) });
  } catch (err) {
    C.sendError(res, err, "link the audit");
  }
});

// Purpose Visit: reason (required), and a complaint when there is one.
router.post("/:id/visit", needVisitor, async (req, res) => {
  try {
    const row = await ownOpenVisit(req, req.params.id);
    const reason = C.readText(req.body?.reason, "Reason", { required: true, min: 3, max: 2000 });
    const complaintText = C.readText(req.body?.complaint, "Complaint", { max: 2000 });
    await pool.query("UPDATE supervisor_site_visits SET purpose = 'VISIT', visit_reason = ? WHERE id = ? AND status = 'OPEN'", [reason, row.id]);
    const complaint = complaintText ? await raiseComplaint(row, complaintText, req.user.id) : null;
    res.json({ visit: shapeVisit(await loadVisit(row.id)), complaint });
  } catch (err) {
    C.sendError(res, err, "save the visit");
  }
});

router.post("/:id/complaints", needVisitor, async (req, res) => {
  try {
    const row = await ownOpenVisit(req, req.params.id);
    const description = C.readText(req.body?.description, "Complaint", { required: true, min: 3, max: 2000 });
    const complaint = await raiseComplaint(row, description, req.user.id);
    res.status(201).json({ complaint });
  } catch (err) {
    C.sendError(res, err, "raise the complaint");
  }
});

router.post("/:id/punch-out", needVisitor, async (req, res) => {
  try {
    const row = await ownOpenVisit(req, req.params.id);
    const { lat, lng } = C.readCoords(req.body);
    if (!row.purpose) throw new C.HttpError(400, "Choose Audit or Visit first", "NO_PURPOSE");
    if (row.purpose === "VISIT" && !row.visit_reason) throw new C.HttpError(400, "Write the reason for the visit first", "NO_REASON");
    if (row.purpose === "AUDIT" && !row.audit_id) throw new C.HttpError(400, "Start the audit first (or choose Visit)", "NO_AUDIT");
    const [r] = await pool.query(
      `UPDATE supervisor_site_visits SET status = 'CLOSED', punch_out_at = NOW(), punch_out_lat = ?, punch_out_lng = ?
        WHERE id = ? AND status = 'OPEN'`,
      [lat, lng, row.id]
    );
    if (!r.affectedRows) throw new C.HttpError(409, "This site visit is already closed");
    res.json({ visit: shapeVisit(await loadVisit(row.id)) });
  } catch (err) {
    C.sendError(res, err, "punch out");
  }
});

// ---------- list and detail ----------

router.get("/", needAny, async (req, res) => {
  try {
    const where = [];
    const params = [];
    if (canReport(req)) {
      const sup = typeof req.query.supervisor_id === "string" ? req.query.supervisor_id.trim() : "";
      if (sup) {
        where.push("v.supervisor_id = ?");
        params.push(sup);
      }
    } else {
      where.push("v.supervisor_id = ?");
      params.push(req.user.id);
    }
    const tech = typeof req.query.technician_id === "string" ? req.query.technician_id.trim() : "";
    if (tech) {
      where.push("v.technician_id = ?");
      params.push(tech);
    }
    const from = C.readDate(req.query.from);
    const to = C.readDate(req.query.to);
    if (from) {
      where.push("v.punch_in_at >= ?");
      params.push(`${from} 00:00:00`);
    }
    if (to) {
      where.push("v.punch_in_at < DATE_ADD(?, INTERVAL 1 DAY)");
      params.push(to);
    }
    const [rows] = await pool.query(
      `${VISIT_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY v.punch_in_at DESC LIMIT 500`,
      params
    );
    res.json({ visits: rows.map(shapeVisit) });
  } catch (err) {
    C.sendError(res, err, "load the site visits");
  }
});

router.get("/:id", needAny, async (req, res) => {
  try {
    const row = await ownVisit(req, req.params.id, { allowReport: true });
    const [complaints] = await pool.query(
      `SELECT id, complaint_number, description, status, action_taken,
              DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
         FROM supervisor_complaints WHERE site_visit_id = ? ORDER BY created_at`,
      [row.id]
    );
    // The route: the shift's GPS points while the visit was open.
    const [points] = await pool.query(
      `SELECT point_type, DATE_FORMAT(captured_at, '%Y-%m-%d %H:%i:%s') AS captured_at, latitude, longitude, accuracy_m
         FROM supervisor_shift_points
        WHERE shift_id = ? AND captured_at BETWEEN (SELECT punch_in_at FROM supervisor_site_visits WHERE id = ?)
                                               AND COALESCE((SELECT punch_out_at FROM supervisor_site_visits WHERE id = ?), NOW())
        ORDER BY captured_at, id`,
      [row.shift_id, row.id, row.id]
    );
    res.json({
      visit: {
        ...shapeVisit(row),
        complaints,
        points: points.map((p) => ({
          type: p.point_type,
          captured_at: p.captured_at,
          latitude: Number(p.latitude),
          longitude: Number(p.longitude),
          accuracy_m: C.num(p.accuracy_m),
        })),
      },
    });
  } catch (err) {
    C.sendError(res, err, "load the site visit");
  }
});

module.exports = router;
