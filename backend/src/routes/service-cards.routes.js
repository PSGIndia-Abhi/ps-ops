// Monthly service cards - staff API (/api/service-cards).
//
// Technician (mobile app, UPLOAD_SERVICE_CARD, own cards only):
//   GET    /months                  months they can upload for, with progress
//   GET    /customers?month=YYYY-MM outlets they served that month, with each card's status
//   POST   /                        upload a new card (multipart: month, site_id, note, photos, any number)
//   PUT    /:id                     replace the photos of a PENDING or REJECTED card
//   DELETE /:id                     delete a PENDING card
//   GET    /reminder                what the reminder pop-up should show
//
// Admin (web admin panel; reading needs VIEW_SERVICE_CARD, every change APPROVE_SERVICE_CARD;
// the Admin Assistant has both, limited to the outlets of its own branch - sc.branchScope):
//   GET    /admin                   review list with filters and counts
//   GET    /admin/missing?month=    technician x outlet pairs with no card or a rejected one
//   GET    /admin/:id               one card: photos, that month's visits, history
//   POST   /admin/:id/approve | /admin/:id/reject | /admin/:id/withdraw
//   POST   /admin/approve-bulk      up to 50 cards
//   POST   /admin/upload            upload a Missing card for a technician; APPROVED at once
//
// Service Coordinator / Accounts (Monthly SOS screens; view and download only, see the section below):
//   GET    /sos?month=&company_ids= approved outlets per customer
//   GET    /sos/:companyId?month=   the customer's outlets with their cards
//
// All:   GET /photos/:photoId/file  (VIEW_SERVICE_CARD / SOS viewers, or the card's own technician)
//
// Rules and helpers: services/serviceCards.service.js. Client portal: service-cards.client.routes.js.

const express = require("express");
const crypto = require("crypto");
const multer = require("multer");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const PERMISSIONS = require("../access/permissions");
const sc = require("../services/serviceCards.service");

const router = express.Router();
const { CardError } = sc;
const VIEW = PERMISSIONS.VIEW_SERVICE_CARD;
const APPROVE = PERMISSIONS.APPROVE_SERVICE_CARD;

router.use(auth);

// ---------- upload parsing ----------

const upload = multer({
  storage: multer.memoryStorage(),
  // Any number of photos per card; each up to MAX_FILE_BYTES.
  limits: { fileSize: sc.MAX_FILE_BYTES, fields: 10 },
});

// multer errors -> the documented codes.
function acceptPhotos(req, res, next) {
  upload.array("photos")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: "Each photo must be 10 MB or less", code: "FILE_TOO_LARGE" });
    }
    return res.status(400).json({ error: "Send the card photos in the 'photos' field", code: "BAD_REQUEST" });
  });
}

// ---------- shared loaders ----------

const cardPhotoPath = (id) => `/api/service-cards/photos/${encodeURIComponent(id)}/file`;

async function activePhotos(cardIds) {
  if (!cardIds.length) return new Map();
  const [rows] = await pool.query(
    `SELECT id, card_id, file_name FROM service_card_photos
     WHERE card_id IN (${sc.placeholders(cardIds)}) AND is_active = 1
     ORDER BY card_id, sort_order`,
    cardIds
  );
  const map = new Map(cardIds.map((id) => [id, []]));
  for (const r of rows) map.get(r.card_id)?.push({ id: r.id, file_name: r.file_name, path: cardPhotoPath(r.id) });
  return map;
}

// The card object returned by POST / PUT.
async function cardObject(id) {
  const [[c]] = await pool.query(
    `SELECT id, ${sc.ymSql("period_month")} AS month, site_id, company_id, status, note, reject_reason,
            ${sc.isoSql("uploaded_at")} AS uploaded_at
     FROM service_cards WHERE id = ?`,
    [id]
  );
  if (!c) return null;
  const photos = await activePhotos([id]);
  return { ...c, uploaded_at: sc.iso(c.uploaded_at), photos: photos.get(id) || [] };
}

// A technician's own card, or NOT_FOUND / FORBIDDEN. `conn` + `lock` for use inside a transaction.
async function ownCard(req, id, conn = pool, lock = false) {
  const [[card]] = await conn.query(
    `SELECT id, technician_id, site_id, ${sc.ymSql("period_month")} AS month, status, note
     FROM service_cards WHERE id = ? ${lock ? "FOR UPDATE" : ""}`,
    [id]
  );
  if (!card) throw new CardError(404, "NOT_FOUND", "Service card not found");
  if (String(card.technician_id) !== String(req.user.id)) {
    throw new CardError(403, "FORBIDDEN", "This is another technician's card");
  }
  return card;
}

// =====================================================================================
// Technician
// =====================================================================================

// GET /months -> months (newest first) where the technician served at least one outlet.
router.get("/months", sc.needTechnician, async (req, res) => {
  try {
    const months = sc.uploadableMonths();
    if (!months.length) return res.json({ months: [] });
    const oldest = months[months.length - 1];
    const [rows] = await pool.query(
      `SELECT served.m, served.site_id, c.status
       FROM (SELECT DISTINCT j.company_id AS site_id, DATE_FORMAT(${sc.VISIT_DATE}, '%Y-%m') AS m
             ${sc.SERVED_FROM}
             JOIN sites s ON s.id = j.company_id
             WHERE vt.technician_id = ? AND ${sc.SERVED_WHERE}) served
       LEFT JOIN service_cards c
         ON c.technician_id = ? AND c.site_id = served.site_id AND c.period_month = CONCAT(served.m, '-01')`,
      [req.user.id, ...sc.servedParams(sc.monthStart(oldest), sc.nextMonthStart(months[0])), req.user.id]
    );
    const now = sc.currentMonth();
    const byMonth = new Map();
    for (const r of rows) {
      if (!byMonth.has(r.m)) byMonth.set(r.m, { customers: 0, uploaded: 0, approved: 0, rejected: 0, missing: 0 });
      const t = byMonth.get(r.m);
      t.customers += 1;
      if (r.status === "PENDING" || r.status === "APPROVED") t.uploaded += 1;
      if (r.status === "APPROVED") t.approved += 1;
      if (r.status === "REJECTED") t.rejected += 1;
      if (!r.status || r.status === "REJECTED") t.missing += 1;
    }
    res.json({
      months: months
        .filter((m) => byMonth.has(m))
        .map((m) => ({ month: m, label: sc.monthLabel(m), ended: m < now, ...byMonth.get(m) })),
    });
  } catch (err) {
    sc.sendError(res, err, "load the months");
  }
});

// GET /customers?month=YYYY-MM -> outlets served that month, with each card's status.
router.get("/customers", sc.needTechnician, async (req, res) => {
  try {
    const month = sc.parseMonth(req.query.month);
    const [rows] = await pool.query(
      `SELECT s.id AS site_id, s.name AS site_name, s.city,
              co.id AS company_id, COALESCE(co.display_name, co.name) AS company_name,
              COUNT(DISTINCT v.id) AS visits,
              DATE_FORMAT(MAX(${sc.VISIT_DATE}), '%Y-%m-%d') AS last_visit_date,
              c.id AS card_id, c.status, c.reject_reason, c.note, ${sc.isoSql("c.uploaded_at")} AS uploaded_at,
              ${sc.isoSql("c.reviewed_at")} AS reviewed_at,
              (SELECT COUNT(*) FROM service_card_photos p WHERE p.card_id = c.id AND p.is_active = 1) AS photo_count
       ${sc.SERVED_FROM}
       JOIN sites s ON s.id = j.company_id
       JOIN companies co ON co.id = s.company_id
       LEFT JOIN service_cards c
         ON c.technician_id = vt.technician_id AND c.site_id = s.id AND c.period_month = ?
       WHERE vt.technician_id = ? AND ${sc.SERVED_WHERE}
       GROUP BY s.id, s.name, s.city, co.id, co.display_name, co.name, c.id, c.status, c.reject_reason, c.note,
                c.uploaded_at, c.reviewed_at
       ORDER BY company_name, s.name`,
      [sc.monthStart(month), req.user.id, ...sc.servedParams(sc.monthStart(month), sc.nextMonthStart(month))]
    );
    // The photos of each card, so the technician can view what was sent.
    const photos = await activePhotos(rows.filter((r) => r.card_id).map((r) => r.card_id));
    res.json({
      month,
      customers: rows.map((r) => ({
        site_id: r.site_id,
        site_name: r.site_name,
        city: r.city,
        company_id: r.company_id,
        company_name: r.company_name,
        visits: Number(r.visits),
        last_visit_date: r.last_visit_date,
        card: r.card_id
          ? {
              id: r.card_id,
              status: r.status,
              reject_reason: r.reject_reason,
              note: r.note,
              photo_count: Number(r.photo_count),
              uploaded_at: sc.iso(r.uploaded_at),
              reviewed_at: sc.iso(r.reviewed_at),
              photos: photos.get(r.card_id) || [],
            }
          : null,
      })),
    });
  } catch (err) {
    sc.sendError(res, err, "load the customers");
  }
});

// POST / -> upload a new card.
// Checks, in order: login -> permission -> month -> files -> outlet served -> no card yet ->
// store files -> insert rows in one transaction (stored files are removed if it fails).
router.post("/", sc.needTechnician, acceptPhotos, async (req, res) => {
  let stored = [];
  try {
    const month = sc.parseMonth(req.body.month);
    const photos = await sc.checkPhotos(req.files);
    const note = sc.parseNote(req.body.note);
    const siteId = typeof req.body.site_id === "string" ? req.body.site_id.trim() : "";
    if (!siteId || !(await sc.wasServed(req.user.id, siteId, month))) {
      throw new CardError(403, "NOT_SERVED", "You have no completed visit at this outlet in that month");
    }
    const [[existing]] = await pool.query(
      "SELECT id FROM service_cards WHERE technician_id = ? AND site_id = ? AND period_month = ?",
      [req.user.id, siteId, sc.monthStart(month)]
    );
    if (existing) throw new CardError(409, "ALREADY_UPLOADED", "A card for this outlet and month is already uploaded");

    const [[site]] = await pool.query("SELECT company_id FROM sites WHERE id = ?", [siteId]);
    stored = await sc.storePhotos(photos, month, siteId);
    const id = crypto.randomUUID();
    const now = sc.istNow();
    try {
      await sc.inTransaction(async (conn) => {
        await conn.query(
          `INSERT INTO service_cards (id, technician_id, company_id, site_id, period_month, status, note, uploaded_at)
           VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
          [id, req.user.id, site.company_id, siteId, sc.monthStart(month), note, now]
        );
        await sc.insertPhotos(conn, id, stored, req.user.id);
        await sc.addHistory(conn, id, "UPLOADED", req.user.id);
      });
    } catch (err) {
      await sc.removeObjects(stored.map((p) => p.key));
      if (err.code === "ER_DUP_ENTRY") {
        throw new CardError(409, "ALREADY_UPLOADED", "A card for this outlet and month is already uploaded");
      }
      throw err;
    }
    res.status(201).json({ card: await cardObject(id) });
  } catch (err) {
    sc.sendError(res, err, "upload the card");
  }
});

// PUT /:id -> replace the photos of a PENDING or REJECTED card; it goes back to PENDING.
// Old photos are kept (is_active = 0) for the history.
router.put("/:id", sc.needTechnician, acceptPhotos, async (req, res) => {
  try {
    const card = await ownCard(req, req.params.id);
    if (card.status === "APPROVED") {
      throw new CardError(409, "WRONG_STATUS", "An approved card cannot be changed");
    }
    const photos = await sc.checkPhotos(req.files);
    const note = Object.prototype.hasOwnProperty.call(req.body, "note") ? sc.parseNote(req.body.note) : card.note;
    const stored = await sc.storePhotos(photos, card.month, card.site_id);
    try {
      await sc.inTransaction(async (conn) => {
        const locked = await ownCard(req, card.id, conn, true);
        if (locked.status === "APPROVED") throw new CardError(409, "WRONG_STATUS", "An approved card cannot be changed");
        await conn.query("UPDATE service_card_photos SET is_active = 0 WHERE card_id = ? AND is_active = 1", [card.id]);
        await sc.insertPhotos(conn, card.id, stored, req.user.id);
        await conn.query(
          `UPDATE service_cards
           SET status = 'PENDING', note = ?, reject_reason = NULL, uploaded_at = ?, reviewed_by = NULL, reviewed_at = NULL
           WHERE id = ?`,
          [note, sc.istNow(), card.id]
        );
        await sc.addHistory(conn, card.id, "REPLACED", req.user.id);
      });
    } catch (err) {
      await sc.removeObjects(stored.map((p) => p.key));
      throw err;
    }
    res.json({ card: await cardObject(card.id) });
  } catch (err) {
    sc.sendError(res, err, "replace the photos");
  }
});

// DELETE /:id -> delete a PENDING card (photos go with it; their files are removed).
router.delete("/:id", sc.needTechnician, async (req, res) => {
  try {
    const keys = await sc.inTransaction(async (conn) => {
      const card = await ownCard(req, req.params.id, conn, true);
      if (card.status !== "PENDING") {
        throw new CardError(409, "WRONG_STATUS", "Only a card waiting for approval can be deleted");
      }
      const [photos] = await conn.query("SELECT object_key FROM service_card_photos WHERE card_id = ?", [card.id]);
      await conn.query("DELETE FROM service_cards WHERE id = ?", [card.id]);
      await sc.addHistory(conn, card.id, "DELETED", req.user.id);
      return photos.map((p) => p.object_key);
    });
    await sc.removeObjects(keys);
    res.json({ deleted: true });
  } catch (err) {
    sc.sendError(res, err, "delete the card");
  }
});

// GET /reminder -> ended months (from the feature start, up to 6 back) that still have an
// outlet with no card or a REJECTED one. A PENDING card counts as uploaded.
router.get("/reminder", sc.needTechnician, async (req, res) => {
  try {
    const now = sc.currentMonth();
    const back = sc.addMonths(now, -6);
    const from = back > sc.START_MONTH ? back : sc.START_MONTH;
    if (from >= now) return res.json({ show: false, months: [], total: 0 });
    const [rows] = await pool.query(
      `SELECT served.m,
              SUM(c.id IS NULL) AS missing,
              SUM(c.status = 'REJECTED') AS rejected
       FROM (SELECT DISTINCT j.company_id AS site_id, DATE_FORMAT(${sc.VISIT_DATE}, '%Y-%m') AS m
             ${sc.SERVED_FROM}
             JOIN sites s ON s.id = j.company_id
             WHERE vt.technician_id = ? AND ${sc.SERVED_WHERE}) served
       LEFT JOIN service_cards c
         ON c.technician_id = ? AND c.site_id = served.site_id AND c.period_month = CONCAT(served.m, '-01')
       GROUP BY served.m
       HAVING missing + rejected > 0
       ORDER BY served.m`,
      [req.user.id, ...sc.servedParams(sc.monthStart(from), sc.monthStart(now)), req.user.id]
    );
    const months = rows.map((r) => ({
      month: r.m,
      label: sc.monthLabel(r.m),
      missing: Number(r.missing),
      rejected: Number(r.rejected),
    }));
    res.json({ show: months.length > 0, months, total: months.reduce((n, m) => n + m.missing + m.rejected, 0) });
  } catch (err) {
    sc.sendError(res, err, "load the reminder");
  }
});

// =====================================================================================
// Admin
// =====================================================================================

const STATUSES = ["PENDING", "APPROVED", "REJECTED"];

// Filters shared by the review list and its counts (everything but status).
// branchId: the Admin Assistant's branch (only its outlets), or null for every branch.
function adminFilters(query, branchId = null) {
  const where = [];
  const params = [];
  if (branchId) {
    where.push("s.branch_id = ?");
    params.push(branchId);
  }
  if (query.month) {
    where.push("c.period_month = ?");
    params.push(sc.monthStart(sc.parseAnyMonth(query.month)));
  }
  for (const [key, col] of [["company_id", "c.company_id"], ["site_id", "c.site_id"], ["technician_id", "c.technician_id"]]) {
    const v = typeof query[key] === "string" ? query[key].trim() : "";
    if (v) {
      where.push(`${col} = ?`);
      params.push(v);
    }
  }
  const search = typeof query.search === "string" ? query.search.trim() : "";
  if (search) {
    where.push("(co.name LIKE ? OR co.display_name LIKE ? OR s.name LIKE ? OR s.city LIKE ? OR u.name LIKE ?)");
    const like = `%${search}%`;
    params.push(like, like, like, like, like);
  }
  return { where, params };
}

const ADMIN_FROM = `
  FROM service_cards c
  JOIN sites s ON s.id = c.site_id
  JOIN companies co ON co.id = c.company_id
  JOIN users u ON u.id = c.technician_id`;

// GET /admin/count -> cards waiting for approval (the admin sidebar badge).
router.get("/admin/count", sc.need(VIEW), async (req, res) => {
  try {
    const branchId = await sc.branchScope(req);
    const [[{ pending }]] = await pool.query(
      `SELECT COUNT(*) AS pending FROM service_cards c JOIN sites s ON s.id = c.site_id
       WHERE c.status = 'PENDING' AND (? IS NULL OR s.branch_id = ?)`,
      [branchId, branchId]
    );
    res.json({ pending: Number(pending) });
  } catch (err) {
    sc.sendError(res, err, "count the cards");
  }
});

// GET /admin?status=PENDING|APPROVED|REJECTED|ALL&month=&company_id=&site_id=&technician_id=&search=&page=&page_size=
router.get("/admin", sc.need(VIEW), async (req, res) => {
  try {
    const status = String(req.query.status || "PENDING").toUpperCase();
    if (![...STATUSES, "ALL"].includes(status)) throw new CardError(400, "BAD_REQUEST", "Unknown status");
    const { page, size, offset } = sc.parsePaging(req.query, 15);
    const { where, params } = adminFilters(req.query, await sc.branchScope(req));
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

    const [countRows] = await pool.query(`SELECT c.status, COUNT(*) AS n ${ADMIN_FROM} ${whereSql} GROUP BY c.status`, params);
    const counts = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
    for (const r of countRows) counts[r.status] = Number(r.n);

    const listWhere = [...where];
    const listParams = [...params];
    if (status !== "ALL") {
      listWhere.push("c.status = ?");
      listParams.push(status);
    }
    const listSql = listWhere.length ? `WHERE ${listWhere.join(" AND ")}` : "";
    const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total ${ADMIN_FROM} ${listSql}`, listParams);
    // The waiting queue is worked oldest first; the other tabs show the newest first.
    const order = status === "PENDING" ? "c.uploaded_at ASC" : "c.uploaded_at DESC";
    const [rows] = await pool.query(
      `SELECT c.id, ${sc.ymSql("c.period_month")} AS month, c.status, c.company_id,
              COALESCE(co.display_name, co.name) AS company_name, c.site_id, s.name AS site_name, s.city,
              u.id AS technician_id, u.name AS technician_name, c.reject_reason,
              rv.name AS reviewed_by, ${sc.isoSql("c.reviewed_at")} AS reviewed_at,
              ${sc.isoSql("c.uploaded_at")} AS uploaded_at,
              (SELECT COUNT(*) FROM service_card_photos p WHERE p.card_id = c.id AND p.is_active = 1) AS photo_count,
              (SELECT p.id FROM service_card_photos p WHERE p.card_id = c.id AND p.is_active = 1 ORDER BY p.sort_order LIMIT 1) AS thumb_id
       ${ADMIN_FROM}
       LEFT JOIN users rv ON rv.id = c.reviewed_by
       ${listSql}
       ORDER BY ${order}, c.id
       LIMIT ? OFFSET ?`,
      [...listParams, size, offset]
    );
    res.json({
      page,
      page_size: size,
      total: Number(total),
      counts,
      cards: rows.map((r) => ({
        id: r.id,
        month: r.month,
        status: r.status,
        company_id: r.company_id,
        company_name: r.company_name,
        site_id: r.site_id,
        site_name: r.site_name,
        city: r.city,
        technician: { id: r.technician_id, name: r.technician_name },
        photo_count: Number(r.photo_count),
        thumb_path: r.thumb_id ? cardPhotoPath(r.thumb_id) : null,
        reject_reason: r.reject_reason,
        reviewed_by: r.reviewed_by,
        reviewed_at: sc.iso(r.reviewed_at),
        uploaded_at: sc.iso(r.uploaded_at),
      })),
    });
  } catch (err) {
    sc.sendError(res, err, "load the service cards");
  }
});

// GET /admin/missing?month=YYYY-MM -> every technician x outlet with completed visits that
// month but no card, or a rejected one. Optional company_id, technician_id, search.
router.get("/admin/missing", sc.need(VIEW), async (req, res) => {
  try {
    if (!req.query.month) throw new CardError(400, "INVALID_MONTH", "Choose a month");
    const month = sc.parseAnyMonth(req.query.month);
    const where = ["(c.id IS NULL OR c.status = 'REJECTED')"];
    const params = [];
    const branchId = await sc.branchScope(req);
    if (branchId) {
      where.push("s.branch_id = ?");
      params.push(branchId);
    }
    const companyId = typeof req.query.company_id === "string" ? req.query.company_id.trim() : "";
    if (companyId) {
      where.push("co.id = ?");
      params.push(companyId);
    }
    const technicianId = typeof req.query.technician_id === "string" ? req.query.technician_id.trim() : "";
    if (technicianId) {
      where.push("served.technician_id = ?");
      params.push(technicianId);
    }
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    if (search) {
      where.push("(co.name LIKE ? OR co.display_name LIKE ? OR s.name LIKE ? OR s.city LIKE ? OR u.name LIKE ?)");
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    const [rows] = await pool.query(
      `SELECT served.technician_id, u.name AS technician_name, co.id AS company_id,
              COALESCE(co.display_name, co.name) AS company_name,
              served.site_id, s.name AS site_name, s.city, served.visits, c.id AS card_id, c.status AS card_status
       FROM (SELECT vt.technician_id, j.company_id AS site_id, COUNT(DISTINCT v.id) AS visits
             ${sc.SERVED_FROM}
             WHERE ${sc.SERVED_WHERE}
             GROUP BY vt.technician_id, j.company_id) served
       JOIN users u ON u.id = served.technician_id
       JOIN sites s ON s.id = served.site_id
       JOIN companies co ON co.id = s.company_id
       LEFT JOIN service_cards c
         ON c.technician_id = served.technician_id AND c.site_id = served.site_id AND c.period_month = ?
       WHERE ${where.join(" AND ")}
       ORDER BY u.name, company_name, s.name`,
      [...sc.servedParams(sc.monthStart(month), sc.nextMonthStart(month)), sc.monthStart(month), ...params]
    );
    res.json({
      month,
      total: rows.length,
      rows: rows.map((r) => ({
        technician: { id: r.technician_id, name: r.technician_name },
        company_id: r.company_id,
        company_name: r.company_name,
        site_id: r.site_id,
        site_name: r.site_name,
        city: r.city,
        visits: Number(r.visits),
        card_id: r.card_id,
        card_status: r.card_status,
      })),
    });
  } catch (err) {
    sc.sendError(res, err, "load the missing cards");
  }
});

// GET /admin/:id -> one card with its photos, the outlet's visits that month and the history.
router.get("/admin/:id", sc.need(VIEW), async (req, res) => {
  try {
    const branchId = await sc.branchScope(req);
    const [[c]] = await pool.query(
      `SELECT c.id, ${sc.ymSql("c.period_month")} AS month, c.status, c.note, c.reject_reason,
              c.company_id, COALESCE(co.display_name, co.name) AS company_name, c.site_id, s.name AS site_name, s.city,
              u.id AS technician_id, u.name AS technician_name,
              ${sc.isoSql("c.uploaded_at")} AS uploaded_at, rv.name AS reviewed_by, ${sc.isoSql("c.reviewed_at")} AS reviewed_at
       ${ADMIN_FROM}
       LEFT JOIN users rv ON rv.id = c.reviewed_by
       WHERE c.id = ? AND (? IS NULL OR s.branch_id = ?)`,
      [req.params.id, branchId, branchId]
    );
    if (!c) throw new CardError(404, "NOT_FOUND", "Service card not found");

    const photos = await activePhotos([c.id]);
    const [visits] = await pool.query(
      `SELECT v.id AS visit_id, j.code AS job_code, j.sub_service AS service, v.visit_number,
              DATE_FORMAT(${sc.VISIT_DATE}, '%Y-%m-%d') AS date,
              MAX(vt.technician_id = ?) AS by_this_technician,
              GROUP_CONCAT(DISTINCT tu.name ORDER BY tu.name SEPARATOR ', ') AS technicians
       ${sc.SERVED_FROM}
       LEFT JOIN users tu ON tu.id = vt.technician_id
       WHERE j.company_id = ? AND ${sc.SERVED_WHERE}
       GROUP BY v.id, j.code, j.sub_service, v.visit_number, date
       ORDER BY date, v.id`,
      [c.technician_id, c.site_id, ...sc.servedParams(sc.monthStart(c.month), sc.nextMonthStart(c.month))]
    );
    const [history] = await pool.query(
      `SELECT h.action, u.name AS by_name, ${sc.isoSql("h.created_at")} AS at, h.reason
       FROM service_card_history h LEFT JOIN users u ON u.id = h.actor_id
       WHERE h.card_id = ? ORDER BY h.created_at, h.id`,
      [c.id]
    );
    res.json({
      card: {
        id: c.id,
        month: c.month,
        label: sc.monthLabel(c.month),
        status: c.status,
        note: c.note,
        reject_reason: c.reject_reason,
        company_id: c.company_id,
        company_name: c.company_name,
        site_id: c.site_id,
        site_name: c.site_name,
        city: c.city,
        technician: { id: c.technician_id, name: c.technician_name },
        uploaded_at: sc.iso(c.uploaded_at),
        reviewed_by: c.reviewed_by,
        reviewed_at: sc.iso(c.reviewed_at),
        photos: photos.get(c.id) || [],
        visits: visits.map((v) => ({
          visit_id: v.visit_id,
          job_code: v.job_code,
          service: v.service,
          visit_number: v.visit_number,
          date: v.date,
          technicians: v.technicians,
          by_this_technician: !!Number(v.by_this_technician),
        })),
        history: history.map((h) => ({ action: h.action, by: h.by_name, at: sc.iso(h.at), reason: h.reason })),
      },
    });
  } catch (err) {
    sc.sendError(res, err, "load the card");
  }
});

// One status change: from -> to, with a history row, in one transaction.
// branchId: the Admin Assistant's branch - a card of another branch's outlet is NOT_FOUND.
async function review(id, from, to, action, reviewerId, reason = null, branchId = null) {
  return sc.inTransaction(async (conn) => {
    const [[card]] = await conn.query(
      `SELECT c.id, c.status, s.branch_id FROM service_cards c JOIN sites s ON s.id = c.site_id
       WHERE c.id = ? FOR UPDATE`,
      [id]
    );
    if (!card || (branchId && String(card.branch_id) !== String(branchId))) {
      throw new CardError(404, "NOT_FOUND", "Service card not found");
    }
    if (card.status !== from) throw new CardError(409, "WRONG_STATUS", wrongStatusMessage(card.status, action));
    await conn.query(
      "UPDATE service_cards SET status = ?, reject_reason = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?",
      [to, to === "REJECTED" ? reason : null, reviewerId, sc.istNow(), id]
    );
    await sc.addHistory(conn, id, action, reviewerId, reason);
  });
}

function wrongStatusMessage(status, action) {
  if (action === "WITHDRAWN") return "Only an approved card can be withdrawn";
  return status === "APPROVED" ? "This card is already approved" : "This card is not waiting for approval";
}

async function reviewedCard(id) {
  const [[c]] = await pool.query(
    `SELECT c.id, c.status, c.reject_reason, u.name AS reviewed_by, ${sc.isoSql("c.reviewed_at")} AS reviewed_at
     FROM service_cards c LEFT JOIN users u ON u.id = c.reviewed_by WHERE c.id = ?`,
    [id]
  );
  return { ...c, reviewed_at: sc.iso(c.reviewed_at) };
}

// POST /admin/upload -> an admin uploads the card for a technician x outlet x month on the
// Missing list (multipart: month, technician_id, site_id, note, photos); it is APPROVED at once.
// No card yet -> a new card under that technician. A REJECTED card -> its photos are replaced
// (the old ones kept, is_active = 0) and it becomes APPROVED. A PENDING or APPROVED card -> 409.
// The technician must have served the outlet that month (the Missing list's rule).
router.post("/admin/upload", sc.need(APPROVE), acceptPhotos, async (req, res) => {
  let stored = [];
  try {
    if (!req.user.id) throw new CardError(403, "FORBIDDEN", "You do not have access to this");
    const month = sc.parseAnyMonth(req.body.month);
    const technicianId = typeof req.body.technician_id === "string" ? req.body.technician_id.trim() : "";
    const siteId = typeof req.body.site_id === "string" ? req.body.site_id.trim() : "";
    const photos = await sc.checkPhotos(req.files);
    const note = sc.parseNote(req.body.note);
    if (!technicianId || !siteId || !(await sc.wasServed(technicianId, siteId, month))) {
      throw new CardError(400, "NOT_SERVED", "This technician has no completed visit at this outlet in that month");
    }
    const branchId = await sc.branchScope(req);
    const [[site]] = await pool.query("SELECT company_id, branch_id FROM sites WHERE id = ?", [siteId]);
    if (!site || (branchId && String(site.branch_id) !== String(branchId))) {
      throw new CardError(404, "NOT_FOUND", "Outlet not found");
    }
    const busyError = (status) =>
      new CardError(409, "WRONG_STATUS", status === "APPROVED" ? "This card is already approved" : "A card is already waiting for approval; review it in Waiting for approval");
    const [[existing]] = await pool.query(
      "SELECT id, status FROM service_cards WHERE technician_id = ? AND site_id = ? AND period_month = ?",
      [technicianId, siteId, sc.monthStart(month)]
    );
    if (existing && existing.status !== "REJECTED") throw busyError(existing.status);

    stored = await sc.storePhotos(photos, month, siteId);
    const now = sc.istNow();
    let id = null; // set in the transaction: the rejected card's id, or a new one
    try {
      await sc.inTransaction(async (conn) => {
        const [[card]] = await conn.query(
          "SELECT id, status FROM service_cards WHERE technician_id = ? AND site_id = ? AND period_month = ? FOR UPDATE",
          [technicianId, siteId, sc.monthStart(month)]
        );
        if (card && card.status !== "REJECTED") throw busyError(card.status);
        if (card) {
          id = card.id;
          await conn.query("UPDATE service_card_photos SET is_active = 0 WHERE card_id = ? AND is_active = 1", [id]);
          await sc.insertPhotos(conn, id, stored, req.user.id);
          await conn.query(
            `UPDATE service_cards
             SET status = 'APPROVED', note = ?, reject_reason = NULL, uploaded_at = ?, reviewed_by = ?, reviewed_at = ?
             WHERE id = ?`,
            [note, now, req.user.id, now, id]
          );
          await sc.addHistory(conn, id, "REPLACED", req.user.id, "Uploaded by an admin");
        } else {
          id = crypto.randomUUID();
          await conn.query(
            `INSERT INTO service_cards (id, technician_id, company_id, site_id, period_month, status, note, uploaded_at, reviewed_by, reviewed_at)
             VALUES (?, ?, ?, ?, ?, 'APPROVED', ?, ?, ?, ?)`,
            [id, technicianId, site.company_id, siteId, sc.monthStart(month), note, now, req.user.id, now]
          );
          await sc.insertPhotos(conn, id, stored, req.user.id);
          await sc.addHistory(conn, id, "UPLOADED", req.user.id, "Uploaded by an admin");
        }
        await sc.addHistory(conn, id, "APPROVED", req.user.id);
      });
    } catch (err) {
      await sc.removeObjects(stored.map((p) => p.key));
      if (err.code === "ER_DUP_ENTRY") throw busyError("PENDING");
      throw err;
    }
    res.status(201).json({ card: await cardObject(id) });
  } catch (err) {
    sc.sendError(res, err, "upload the card");
  }
});

// POST /admin/approve-bulk { ids: [...] } -> approves up to 50 PENDING cards; others are skipped.
// (Declared before /admin/:id/... so "approve-bulk" is never read as an id.)
router.post("/admin/approve-bulk", sc.need(APPROVE), async (req, res) => {
  try {
    const branchId = await sc.branchScope(req);
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
    if (!ids.length || ids.length > 50) throw new CardError(400, "TOO_MANY_IDS", "Choose 1 to 50 cards");
    const approved = [];
    const skipped = [];
    for (const id of ids) {
      try {
        await review(id, "PENDING", "APPROVED", "APPROVED", req.user.id, null, branchId);
        approved.push(id);
      } catch (err) {
        if (!(err instanceof CardError)) throw err;
        skipped.push({ id, reason: err.code === "NOT_FOUND" ? "Card not found" : "Card is not waiting for approval" });
      }
    }
    res.json({ approved, skipped });
  } catch (err) {
    sc.sendError(res, err, "approve the cards");
  }
});

// POST /admin/:id/approve -> PENDING -> APPROVED (shown in the client portal at once).
router.post("/admin/:id/approve", sc.need(APPROVE), async (req, res) => {
  try {
    await review(req.params.id, "PENDING", "APPROVED", "APPROVED", req.user.id, null, await sc.branchScope(req));
    res.json({ card: await reviewedCard(req.params.id) });
  } catch (err) {
    sc.sendError(res, err, "approve the card");
  }
});

// POST /admin/:id/reject { reason } -> PENDING -> REJECTED; the technician sees the reason.
router.post("/admin/:id/reject", sc.need(APPROVE), async (req, res) => {
  try {
    const reason = sc.parseReason(req.body?.reason);
    await review(req.params.id, "PENDING", "REJECTED", "REJECTED", req.user.id, reason, await sc.branchScope(req));
    res.json({ card: await reviewedCard(req.params.id) });
  } catch (err) {
    sc.sendError(res, err, "reject the card");
  }
});

// POST /admin/:id/withdraw { reason } -> APPROVED -> REJECTED; it leaves the client portal.
router.post("/admin/:id/withdraw", sc.need(APPROVE), async (req, res) => {
  try {
    const reason = sc.parseReason(req.body?.reason);
    await review(req.params.id, "APPROVED", "REJECTED", "WITHDRAWN", req.user.id, reason, await sc.branchScope(req));
    res.json({ card: await reviewedCard(req.params.id) });
  } catch (err) {
    sc.sendError(res, err, "withdraw the approval");
  }
});

// =====================================================================================
// Service Coordinator / Accounts (web, Monthly SOS screens): view and download only
//   GET  /sos?month=YYYY-MM&company_ids=a,b     per customer: outlets, and outlets with an approved card
//   GET  /sos/:companyId?month=YYYY-MM          the customer's outlets with their cards that month
// Needs VIEW_SERVICE_TRACKER, VIEW_BILLING or VIEW_SERVICE_CARD.
// A customer's outlets for a month: the outlets of its active contract lines that month (all its
// outlets, as on the SOS page, when a line is for the whole customer or there is none), plus any
// outlet that has a card that month.
// =====================================================================================

const SOS_VIEW = [PERMISSIONS.VIEW_SERVICE_TRACKER, PERMISSIONS.VIEW_BILLING, VIEW];

// Map companyId -> [{ site_id, name, city }] (sorted by name).
async function sosOutlets(companyIds, month) {
  const map = new Map(companyIds.map((id) => [id, new Set()]));
  if (!companyIds.length) return new Map();
  const from = sc.monthStart(month);
  const to = sc.nextMonthStart(month);
  const [lines] = await pool.query(
    `SELECT DISTINCT bc.company_id, l.site_id
     FROM billing_contract_lines l JOIN billing_contracts bc ON bc.id = l.contract_id
     WHERE bc.company_id IN (?) AND bc.status = 'ACTIVE' AND bc.start_date < ? AND (bc.end_date IS NULL OR bc.end_date >= ?)
       AND l.is_active = 1 AND l.item_kind = 'SERVICE' AND l.effective_from < ? AND (l.effective_to IS NULL OR l.effective_to >= ?)`,
    [companyIds, to, from, to, from]
  );
  const whole = new Set(companyIds);
  for (const l of lines) {
    if (l.site_id) {
      map.get(l.company_id)?.add(l.site_id);
      if (!lines.some((x) => x.company_id === l.company_id && !x.site_id)) whole.delete(l.company_id);
    }
  }
  if (whole.size) {
    // The SOS page's outlet list: the customer's own outlets and those of its group contracts.
    const [sites] = await pool.query(
      `SELECT k.id AS company_id, s.id AS site_id
       FROM companies k JOIN sites s
         ON s.company_id = k.id
         OR s.company_id IN (SELECT cc.company_id FROM billing_contract_companies cc JOIN billing_contracts bc ON bc.id = cc.contract_id
                              WHERE bc.company_id = k.id AND bc.status = 'ACTIVE')
       WHERE k.id IN (?)`,
      [[...whole]]
    );
    for (const s of sites) map.get(s.company_id)?.add(s.site_id);
  }
  const [cards] = await pool.query(
    "SELECT DISTINCT company_id, site_id FROM service_cards WHERE company_id IN (?) AND period_month = ?",
    [companyIds, from]
  );
  for (const c of cards) map.get(c.company_id)?.add(c.site_id);

  const allSites = [...new Set([...map.values()].flatMap((s) => [...s]))];
  const info = new Map();
  if (allSites.length) {
    // customer_name: the name of the customer the outlet belongs to (companies.name), shown as the outlet's title.
    const [rows] = await pool.query(
      "SELECT s.id, s.name, s.city, co.name AS customer_name FROM sites s LEFT JOIN companies co ON co.id = s.company_id WHERE s.id IN (?)",
      [allSites]
    );
    for (const r of rows) info.set(r.id, r);
  }
  const title = (o) => String(o.customer_name || o.name || "");
  const out = new Map();
  for (const [companyId, set] of map) {
    out.set(
      companyId,
      [...set]
        .filter((id) => info.has(id))
        .map((id) => ({ site_id: id, name: info.get(id).name, customer_name: info.get(id).customer_name || null, city: info.get(id).city }))
        .sort((a, b) => title(a).localeCompare(title(b)))
    );
  }
  return out;
}

const companyParam = (value) => {
  const id = typeof value === "string" ? value.trim() : "";
  if (!id || id.length > 20) throw new CardError(400, "BAD_REQUEST", "Unknown customer");
  return id;
};

// GET /sos?month=&company_ids= -> { month, counts: { [company_id]: { outlets, approved } } }
router.get("/sos", sc.need(...SOS_VIEW), async (req, res) => {
  try {
    const month = sc.parseAnyMonth(req.query.month);
    const ids = [...new Set(String(req.query.company_ids || "").split(",").map((s) => s.trim()).filter(Boolean))].slice(0, 300);
    const outlets = await sosOutlets(ids, month);
    const allSites = [...new Set([...outlets.values()].flatMap((list) => list.map((o) => o.site_id)))];
    const approved = new Set();
    if (allSites.length) {
      const [rows] = await pool.query(
        "SELECT DISTINCT site_id FROM service_cards WHERE status = 'APPROVED' AND period_month = ? AND site_id IN (?)",
        [sc.monthStart(month), allSites]
      );
      for (const r of rows) approved.add(r.site_id);
    }
    const counts = {};
    for (const [companyId, list] of outlets) {
      counts[companyId] = { outlets: list.length, approved: list.filter((o) => approved.has(o.site_id)).length };
    }
    res.json({ month, counts });
  } catch (err) {
    sc.sendError(res, err, "load the service cards");
  }
});

// GET /sos/:companyId?month= -> the customer's outlets, each with its cards that month.
// Photos only for APPROVED cards (the others are shown by status).
router.get("/sos/:companyId", sc.need(...SOS_VIEW), async (req, res) => {
  try {
    const companyId = companyParam(req.params.companyId);
    const month = sc.parseAnyMonth(req.query.month);
    const [[company]] = await pool.query("SELECT id, COALESCE(display_name, name) AS name FROM companies WHERE id = ?", [companyId]);
    if (!company) throw new CardError(404, "NOT_FOUND", "Customer not found");
    const outlets = (await sosOutlets([companyId], month)).get(companyId) || [];
    const siteIds = outlets.map((o) => o.site_id);
    let cards = [];
    if (siteIds.length) {
      [cards] = await pool.query(
        `SELECT c.id, c.site_id, c.status, c.note, c.reject_reason, u.name AS uploaded_by,
                ${sc.isoSql("c.uploaded_at")} AS uploaded_at, rv.name AS reviewed_by, ${sc.isoSql("c.reviewed_at")} AS reviewed_at
         FROM service_cards c
         LEFT JOIN users u ON u.id = c.technician_id
         LEFT JOIN users rv ON rv.id = c.reviewed_by
         WHERE c.period_month = ? AND c.site_id IN (?)
         ORDER BY FIELD(c.status, 'APPROVED', 'PENDING', 'REJECTED'), c.uploaded_at DESC`,
        [sc.monthStart(month), siteIds]
      );
    }
    const photos = await activePhotos(cards.filter((c) => c.status === "APPROVED").map((c) => c.id));
    const bySite = new Map(siteIds.map((id) => [id, []]));
    for (const c of cards) {
      bySite.get(c.site_id)?.push({
        id: c.id,
        status: c.status,
        uploaded_by: c.uploaded_by,
        uploaded_at: sc.iso(c.uploaded_at),
        reviewed_by: c.reviewed_by,
        reviewed_at: sc.iso(c.reviewed_at),
        note: c.note,
        reject_reason: c.reject_reason,
        photos: photos.get(c.id) || [],
      });
    }
    const list = outlets.map((o) => ({ ...o, cards: bySite.get(o.site_id) || [] }));
    res.json({
      month,
      label: sc.monthLabel(month),
      company_id: company.id,
      company_name: company.name,
      outlets: list,
      approved: list.filter((o) => o.cards.some((c) => c.status === "APPROVED")).length,
    });
  } catch (err) {
    sc.sendError(res, err, "load the service cards");
  }
});

// =====================================================================================
// Photo stream: admin (VIEW_SERVICE_CARD; the Admin Assistant for its own branch), the SOS screens
// (VIEW_SERVICE_TRACKER, VIEW_BILLING),
// or the card's own technician
// =====================================================================================

router.get("/photos/:photoId/file", async (req, res) => {
  try {
    const [[photo]] = await pool.query(
      `SELECT p.object_key, p.file_name, p.file_type, c.technician_id, s.branch_id
       FROM service_card_photos p JOIN service_cards c ON c.id = p.card_id JOIN sites s ON s.id = c.site_id
       WHERE p.id = ?`,
      [req.params.photoId]
    );
    if (!photo) throw new CardError(404, "NOT_FOUND", "Photo not found");
    const own = req.user.id && String(photo.technician_id) === String(req.user.id);
    if (!SOS_VIEW.some((p) => sc.can(req, p)) && !own) throw new CardError(403, "FORBIDDEN", "You do not have access to this photo");
    // The Admin Assistant (and the Service Coordinator on the Service cards page): only photos of its
    // own branch's outlets. The Monthly SOS screens (VIEW_SERVICE_TRACKER / VIEW_BILLING) show every
    // branch's customers, so their viewers see every photo, as before.
    const sosViewer = sc.can(req, PERMISSIONS.VIEW_SERVICE_TRACKER) || sc.can(req, PERMISSIONS.VIEW_BILLING);
    const branchId = own || sosViewer ? null : await sc.branchScope(req);
    if (branchId && String(photo.branch_id) !== String(branchId)) throw new CardError(404, "NOT_FOUND", "Photo not found");
    await sc.streamPhoto(res, photo);
  } catch (err) {
    sc.sendError(res, err, "load the photo");
  }
});

module.exports = router;
