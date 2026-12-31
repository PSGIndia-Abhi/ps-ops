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
// Supervisor (staff app, their team's cards only - see the "Supervisor" section):
//   GET /team/count, GET /team, GET /team/:id, POST /team/approve-bulk, POST /team/:id/approve | reject
//
// All:   GET /photos/:photoId/file  (VIEW_SERVICE_CARD / SOS viewers, or the card's own technician)
//
// Rules and helpers: services/serviceCards.service.js. Client portal: service-cards.client.routes.js.

const express = require("express");
const crypto = require("crypto");
const multer = require("multer");
const { pool } = require("../../db");
const { liveSite, liveCustomer } = require("../utils/softDeleted");
const auth = require("../middleware/auth.middleware");
const PERMISSIONS = require("../access/permissions");
const sc = require("../services/serviceCards.service");
const team = require("../services/supervisorTeam.service");
const { notifyUsers } = require("../services/notifications.service");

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

// ---------- notifications (best effort; never affect the request) ----------

// A team technician uploaded (or re-uploaded) a card: their supervisor reviews it in the app.
function notifyCardUploaded(cardId, technicianId) {
  (async () => {
    const supervisors = await team.supervisorsOfTechnicians([technicianId]);
    if (!supervisors.length) return;
    const [[c]] = await pool.query(
      `SELECT s.name AS site_name, u.name AS technician_name, ${sc.ymSql("c.period_month")} AS month
       FROM service_cards c LEFT JOIN sites s ON s.id = c.site_id JOIN users u ON u.id = c.technician_id WHERE c.id = ?`,
      [cardId]
    );
    if (!c) return;
    await notifyUsers(supervisors, {
      type: "SERVICE_CARD_UPLOADED",
      title: "Service card waiting for approval",
      message: `${c.technician_name}: ${c.site_name || "outlet"}, ${sc.monthLabel(c.month)}`,
      entityType: "service_card",
      entityId: cardId,
    });
  })().catch((err) => console.error("Service card upload notification failed:", err?.message || err));
}

// A card was rejected (web or supervisor app): the technician sees the reason and uploads again.
function notifyCardRejected(cardId, reason) {
  (async () => {
    const [[c]] = await pool.query(
      `SELECT c.technician_id, s.name AS site_name, ${sc.ymSql("c.period_month")} AS month
       FROM service_cards c LEFT JOIN sites s ON s.id = c.site_id WHERE c.id = ?`,
      [cardId]
    );
    if (!c) return;
    await notifyUsers([c.technician_id], {
      type: "SERVICE_CARD_REJECTED",
      title: "Service card rejected",
      message: `${c.site_name || "Outlet"}, ${sc.monthLabel(c.month)}: ${reason}`,
      entityType: "service_card",
      entityId: cardId,
    });
  })().catch((err) => console.error("Service card reject notification failed:", err?.message || err));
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
             JOIN sites s ON s.is_active = 1 AND s.id = j.company_id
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
              co.id AS company_id, co.name AS company_name,
              COUNT(DISTINCT v.id) AS visits,
              DATE_FORMAT(MAX(${sc.VISIT_DATE}), '%Y-%m-%d') AS last_visit_date,
              c.id AS card_id, c.status, c.reject_reason, c.note, ${sc.isoSql("c.uploaded_at")} AS uploaded_at,
              ${sc.isoSql("c.reviewed_at")} AS reviewed_at,
              (SELECT COUNT(*) FROM service_card_photos p WHERE p.card_id = c.id AND p.is_active = 1) AS photo_count
       ${sc.SERVED_FROM}
       JOIN sites s ON s.is_active = 1 AND s.id = j.company_id
       JOIN companies co ON co.is_active = 1 AND co.id = s.company_id
       LEFT JOIN service_cards c
         ON c.technician_id = vt.technician_id AND c.site_id = s.id AND c.period_month = ?
       WHERE vt.technician_id = ? AND ${sc.SERVED_WHERE}
       GROUP BY s.id, s.name, s.city, co.id, co.name, c.id, c.status, c.reject_reason, c.note,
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
    notifyCardUploaded(id, req.user.id);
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
    notifyCardUploaded(card.id, req.user.id);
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
             JOIN sites s ON s.is_active = 1 AND s.id = j.company_id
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
    // A card of a customer with no outlet yet (site_id NULL) has no branch: every reviewer sees it.
    where.push("(s.branch_id = ? OR c.site_id IS NULL)");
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
  LEFT JOIN sites s ON s.id = c.site_id
  JOIN companies co ON co.is_active = 1 AND co.id = c.company_id
  JOIN users u ON u.id = c.technician_id`;

// GET /admin/months -> { months: ["2026-12", ..., "2026-02"] } newest first: the months the Month
// filter offers, from the first month with service data (a completed visit, or a card) up to this month.
router.get("/admin/months", sc.need(VIEW), async (req, res) => {
  try {
    const [[{ first }]] = await pool.query(
      `SELECT DATE_FORMAT(LEAST(
                COALESCE((SELECT MIN(${sc.VISIT_DATE}) ${sc.SERVED_FROM} WHERE v.status IN (?, ?) AND COALESCE(j.is_archived, 0) = 0 AND ${sc.VISIT_DATE} >= '2000-01-01'), '9999-12-31'),
                COALESCE((SELECT MIN(period_month) FROM service_cards), '9999-12-31')), '%Y-%m') AS first`,
      [...sc.servedParams("2000-01-01", "2000-01-01").slice(0, 2)]
    );
    const [[{ now }]] = await pool.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m') AS now");
    const months = [];
    if (first && first !== "9999-12") {
      let [y, m] = now.split("-").map(Number);
      for (let i = 0; i < 240; i += 1) {
        const ym = `${y}-${String(m).padStart(2, "0")}`;
        if (ym < first) break;
        months.push(ym);
        m -= 1;
        if (!m) [y, m] = [y - 1, 12];
      }
    }
    res.json({ months: months.length ? months : [now] });
  } catch (err) {
    sc.sendError(res, err, "list the months");
  }
});

// GET /admin/count -> cards waiting for approval (the admin sidebar badge).
router.get("/admin/count", sc.need(VIEW), async (req, res) => {
  try {
    const branchId = await sc.branchScope(req);
    const [[{ pending }]] = await pool.query(
      `SELECT COUNT(*) AS pending FROM service_cards c LEFT JOIN sites s ON s.id = c.site_id
       WHERE ${liveCustomer("c.company_id")} AND ${liveSite("c.site_id")} AND (c.status = 'PENDING' AND (? IS NULL OR s.branch_id = ? OR c.site_id IS NULL))`,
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
              co.name AS company_name, c.site_id, s.name AS site_name, s.city,
              u.id AS technician_id, u.name AS technician_name, c.reject_reason, c.visits AS visits_entered,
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
        visits_entered: r.visits_entered === null || r.visits_entered === undefined ? null : Number(r.visits_entered),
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
              co.name AS company_name,
              served.site_id, s.name AS site_name, s.city, served.visits, c.id AS card_id, c.status AS card_status
       FROM (SELECT vt.technician_id, j.company_id AS site_id, COUNT(DISTINCT v.id) AS visits
             ${sc.SERVED_FROM}
             WHERE ${sc.SERVED_WHERE}
             GROUP BY vt.technician_id, j.company_id) served
       JOIN users u ON u.id = served.technician_id
       JOIN sites s ON s.is_active = 1 AND s.id = served.site_id
       JOIN companies co ON co.is_active = 1 AND co.id = s.company_id
       LEFT JOIN service_cards c
         ON c.technician_id = served.technician_id AND c.site_id = served.site_id AND c.period_month = ?
       WHERE ${where.join(" AND ")}
       ORDER BY u.name, company_name, s.name`,
      [...sc.servedParams(sc.monthStart(month), sc.nextMonthStart(month)), sc.monthStart(month), ...params]
    );
    const out = rows.map((r) => ({
      kind: "SERVED",
      technician: { id: r.technician_id, name: r.technician_name },
      company_id: r.company_id,
      company_name: r.company_name,
      site_id: r.site_id,
      site_name: r.site_name,
      city: r.city,
      visits: Number(r.visits),
      card_id: r.card_id,
      card_status: r.card_status,
    }));

    // Every other billing customer too, so the list is complete (not when filtering by technician):
    //   NO_COMPLETED_VISIT  an outlet nobody completed a visit at this month, with no card yet -
    //                       Upload asks which technician the card is for
    //   NO_OUTLET           a customer with no outlet set up - a card needs an outlet, so add it first
    if (!technicianId) {
      const from = sc.monthStart(month);
      const { contracts, links } = await billingCustomerOutlets();
      const siteIds = [...new Set(links.map((l) => l.site_id))];
      const served = new Set(), carded = new Set(), booked = new Map();
      if (siteIds.length) {
        const [sv] = await pool.query(
          `SELECT DISTINCT j.company_id AS site_id ${sc.SERVED_FROM} WHERE j.company_id IN (?) AND ${sc.SERVED_WHERE}`,
          [siteIds, ...sc.servedParams(from, sc.nextMonthStart(month))]
        );
        sv.forEach((r) => served.add(r.site_id));
        const [cd] = await pool.query("SELECT DISTINCT site_id FROM service_cards WHERE site_id IN (?) AND period_month = ? AND status <> 'REJECTED'", [siteIds, from]);
        cd.forEach((r) => carded.add(r.site_id));
        const [bk] = await pool.query(
          `SELECT j.company_id AS site_id, COUNT(DISTINCT v.id) AS n FROM job_visits v JOIN jobs j ON j.id = v.job_id
           WHERE j.company_id IN (?) AND COALESCE(v.status, '') NOT IN ('CANCELED', 'MISSED') AND COALESCE(j.is_archived, 0) = 0
             AND ${sc.VISIT_DATE} >= ? AND ${sc.VISIT_DATE} < ?
           GROUP BY j.company_id`,
          [siteIds, from, sc.nextMonthStart(month)]
        );
        bk.forEach((r) => booked.set(r.site_id, Number(r.n)));
      }
      const seen = new Set();
      const hit = (...texts) => !search || texts.join(" ").toLowerCase().includes(search.toLowerCase());
      const hasOutlets = new Set(links.map((l) => l.contract_id));
      const customerOf = new Map(contracts.map((c) => [c.id, c]));
      for (const l of links) {
        const c = customerOf.get(l.contract_id);
        if (!c || seen.has(l.site_id) || served.has(l.site_id) || carded.has(l.site_id)) continue;
        if (branchId && String(l.branch_id) !== String(branchId)) continue;
        if (companyId && c.company_id !== companyId) continue;
        if (!hit(c.customer, l.site_name, l.city || "")) continue;
        seen.add(l.site_id);
        out.push({
          kind: "NO_COMPLETED_VISIT", technician: null, company_id: c.company_id, company_name: c.customer,
          site_id: l.site_id, site_name: l.site_name, city: l.city, visits: 0, booked: booked.get(l.site_id) || 0,
          card_id: null, card_status: null,
        });
      }
      const [loose] = await pool.query(
        "SELECT company_id, status FROM service_cards WHERE site_id IS NULL AND period_month = ?",
        [from]
      );
      const looseStatus = new Map();
      for (const l of loose) if (looseStatus.get(l.company_id) !== "IN") looseStatus.set(l.company_id, l.status === "REJECTED" ? "REJECTED" : "IN");
      for (const c of contracts) {
        if (hasOutlets.has(c.id) || looseStatus.get(c.company_id) === "IN") continue;
        if (companyId && c.company_id !== companyId) continue;
        if (!hit(c.customer, c.contract_code)) continue;
        out.push({
          kind: "NO_OUTLET", technician: null, company_id: c.company_id, company_name: c.customer, contract_code: c.contract_code,
          site_id: null, site_name: null, city: null, visits: 0, booked: 0, card_id: null, card_status: looseStatus.get(c.company_id) || null,
        });
      }
    }
    const kindOrder = { SERVED: 0, NO_COMPLETED_VISIT: 1, NO_OUTLET: 2 };
    out.sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind] || (a.kind === "SERVED" ? 0 : a.company_name.localeCompare(b.company_name)));
    res.json({
      month,
      total: out.length,
      counts: { SERVED: out.filter((r) => r.kind === "SERVED").length, NO_COMPLETED_VISIT: out.filter((r) => r.kind === "NO_COMPLETED_VISIT").length, NO_OUTLET: out.filter((r) => r.kind === "NO_OUTLET").length },
      rows: out,
    });
  } catch (err) {
    sc.sendError(res, err, "load the missing cards");
  }
});

// GET /admin/customers?month=YYYY-MM -> every billing customer (active billing contract) with each of
// its outlets: the month's visits (booked, completed, pending, missed), the technicians and the
// service cards (approved, waiting, rejected, missing). Customers with no visit are listed too.
// Optional company_id, search. Read only.
const DONE_VISIT = ["COMPLETED", "AWAITING_APPROVAL"];
const OUTLET_STATE_ORDER = ["NO_VISIT", "NOT_DONE", "PARTLY_DONE", "CARD_MISSING", "CARD_WAITING", "DONE"];
function outletState(o) {
  if (!o.booked) return "NO_VISIT";
  if (!o.completed) return "NOT_DONE";
  if (o.pending) return "PARTLY_DONE";
  if (o.cards.missing || o.cards.rejected) return "CARD_MISSING";
  if (o.cards.waiting) return "CARD_WAITING";
  return "DONE";
}
// The billing customers (one per active contract, by the customer name in Admin > Companies) and each
// contract's outlets: the sites on its price lines, its customer's sites and, for a group, the sites
// of the group's companies. Shared by the Missing and All customers tabs.
async function billingCustomerOutlets() {
  const [contracts] = await pool.query(
    `SELECT bc.id, bc.company_id, bc.contract_code, co.name AS customer
     FROM billing_contracts bc
     JOIN companies co ON co.is_active = 1 AND co.id = bc.company_id
     WHERE bc.status = 'ACTIVE'`
  );
  if (!contracts.length) return { contracts, links: [] };
  const ids = contracts.map((c) => c.id);
  const [links] = await pool.query(
    `SELECT x.contract_id, s.id AS site_id, s.name AS site_name, s.city, s.branch_id
     FROM (SELECT l.contract_id, l.site_id FROM billing_contract_lines l WHERE l.contract_id IN (?) AND l.site_id IS NOT NULL AND l.is_active = 1
           UNION SELECT bc.id, s2.id FROM billing_contracts bc JOIN sites s2 ON s2.is_active = 1 AND s2.company_id = bc.company_id WHERE bc.id IN (?)
           UNION SELECT m.contract_id, s3.id FROM billing_contract_companies m JOIN sites s3 ON s3.is_active = 1 AND s3.company_id = m.company_id WHERE m.contract_id IN (?)) x
     JOIN sites s ON s.is_active = 1 AND s.id = x.site_id`,
    [ids, ids, ids]
  );
  return { contracts, links };
}

router.get("/admin/customers", sc.need(VIEW), async (req, res) => {
  try {
    if (!req.query.month) throw new CardError(400, "INVALID_MONTH", "Choose a month");
    const month = sc.parseAnyMonth(req.query.month);
    const from = sc.monthStart(month);
    const to = sc.nextMonthStart(month);
    const branchId = await sc.branchScope(req);

    const { contracts, links } = await billingCustomerOutlets();
    if (!contracts.length) return res.json({ month, total: 0, counts: {}, customers: [] });
    const siteIds = [...new Set(links.map((l) => l.site_id))];

    // The month's visits per outlet (cancelled ones left out), and who did them.
    const visitsBySite = new Map();
    const cardsBySite = new Map();
    if (siteIds.length) {
      const [visits] = await pool.query(
        `SELECT j.company_id AS site_id,
                COUNT(DISTINCT v.id) AS booked,
                COUNT(DISTINCT CASE WHEN v.status IN (?) THEN v.id END) AS completed,
                COUNT(DISTINCT CASE WHEN v.status = 'MISSED' THEN v.id END) AS missed,
                GROUP_CONCAT(DISTINCT u.name ORDER BY u.name SEPARATOR ', ') AS technicians
         FROM job_visits v
         JOIN jobs j ON j.id = v.job_id
         LEFT JOIN visit_technicians vt ON vt.visit_id = v.id
         LEFT JOIN users u ON u.id = vt.technician_id
         WHERE j.company_id IN (?) AND COALESCE(v.status, '') <> 'CANCELED' AND COALESCE(j.is_archived, 0) = 0
           AND ${sc.VISIT_DATE} >= ? AND ${sc.VISIT_DATE} < ?
         GROUP BY j.company_id`,
        [DONE_VISIT, siteIds, from, to]
      );
      for (const v of visits) visitsBySite.set(v.site_id, v);

      // Cards: each technician who completed a visit at the outlet owes one; its status, or missing.
      const [cards] = await pool.query(
        `SELECT served.site_id, c.status
         FROM (SELECT DISTINCT vt.technician_id, j.company_id AS site_id
               ${sc.SERVED_FROM}
               WHERE j.company_id IN (?) AND ${sc.SERVED_WHERE}) served
         LEFT JOIN service_cards c ON c.technician_id = served.technician_id AND c.site_id = served.site_id AND c.period_month = ?`,
        [siteIds, ...sc.servedParams(from, to), from]
      );
      for (const c of cards) {
        const t = cardsBySite.get(c.site_id) || { approved: 0, waiting: 0, rejected: 0, missing: 0 };
        if (c.status === "APPROVED") t.approved += 1;
        else if (c.status === "PENDING") t.waiting += 1;
        else if (c.status === "REJECTED") t.rejected += 1;
        else t.missing += 1;
        cardsBySite.set(c.site_id, t);
      }
    }

    // Cards saved under a customer with no outlet yet (site_id NULL), per customer.
    const [looseCards] = await pool.query("SELECT company_id, status FROM service_cards WHERE site_id IS NULL AND period_month = ?", [from]);
    const looseOf = new Map();
    for (const l of looseCards) {
      const t = looseOf.get(l.company_id) || { approved: 0, waiting: 0, rejected: 0, missing: 0 };
      if (l.status === "APPROVED") t.approved += 1;
      else if (l.status === "PENDING") t.waiting += 1;
      else t.rejected += 1;
      looseOf.set(l.company_id, t);
    }
    const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
    const companyId = typeof req.query.company_id === "string" ? req.query.company_id.trim() : "";
    const outletsOf = new Map();
    const hasOutlets = new Set(links.map((l) => l.contract_id));
    for (const l of links) {
      if (branchId && String(l.branch_id) !== String(branchId)) continue;
      const list = outletsOf.get(l.contract_id) || [];
      if (!list.some((o) => o.site_id === l.site_id)) list.push(l);
      outletsOf.set(l.contract_id, list);
    }
    const customers = [];
    for (const c of contracts) {
      if (companyId && c.company_id !== companyId) continue;
      const outlets = (outletsOf.get(c.id) || []).map((l) => {
        const v = visitsBySite.get(l.site_id) || {};
        const booked = Number(v.booked || 0), completed = Number(v.completed || 0), missed = Number(v.missed || 0);
        const o = {
          site_id: l.site_id, site_name: l.site_name, city: l.city,
          booked, completed, missed, pending: Math.max(0, booked - completed - missed),
          technicians: v.technicians || "",
          cards: cardsBySite.get(l.site_id) || { approved: 0, waiting: 0, rejected: 0, missing: 0 },
        };
        return { ...o, state: outletState(o) };
      }).sort((a, b) => OUTLET_STATE_ORDER.indexOf(a.state) - OUTLET_STATE_ORDER.indexOf(b.state) || a.site_name.localeCompare(b.site_name));
      // A branch-limited user skips customers whose outlets are all in other branches. Customers with
      // no outlet set up at all are shown to everyone (marked "no outlets"), so none goes unseen.
      if (branchId && !outlets.length && hasOutlets.has(c.id)) continue;
      const hay = `${c.customer} ${c.contract_code} ${outlets.map((o) => `${o.site_name} ${o.city || ""} ${o.technicians}`).join(" ")}`.toLowerCase();
      if (search && !hay.includes(search)) continue;
      const sum = (k) => outlets.reduce((n, o) => n + o[k], 0);
      const cardSum = (k) => outlets.reduce((n, o) => n + o.cards[k], 0);
      const loose = !outlets.length ? looseOf.get(c.company_id) : null;
      const total = {
        booked: sum("booked"), completed: sum("completed"), pending: sum("pending"), missed: sum("missed"),
        cards: loose || { approved: cardSum("approved"), waiting: cardSum("waiting"), rejected: cardSum("rejected"), missing: cardSum("missing") },
      };
      customers.push({
        contract_id: c.id, contract_code: c.contract_code, company_id: c.company_id, customer: c.customer,
        // The customer's state from its totals; outlets with no visit this month are counted apart.
        state: outletState(total),
        outlets_count: outlets.length,
        outlets_no_visit: outlets.filter((o) => !o.booked).length,
        ...total,
        outlets,
      });
    }
    customers.sort((a, b) => OUTLET_STATE_ORDER.indexOf(a.state) - OUTLET_STATE_ORDER.indexOf(b.state) || a.customer.localeCompare(b.customer));
    const counts = Object.fromEntries(OUTLET_STATE_ORDER.map((k) => [k, customers.filter((x) => x.state === k).length]));
    res.json({ month, total: customers.length, counts, customers });
  } catch (err) {
    sc.sendError(res, err, "load the customers");
  }
});

// GET /admin/:id -> one card with its photos, the outlet's visits that month and the history.
// GET /admin/assigned-visits?site_id=&month=YYYY-MM -> { counts: { [technician_id]: visits } }
// The visits each technician is assigned to at the outlet that month (any status but cancelled or
// missed, job not archived): the Upload dialog's default for Visits. Read only.
router.get("/admin/assigned-visits", sc.need(VIEW), async (req, res) => {
  try {
    const month = sc.parseAnyMonth(req.query.month);
    const siteId = typeof req.query.site_id === "string" ? req.query.site_id.trim() : "";
    if (!siteId || siteId.length > 20) throw new CardError(400, "BAD_REQUEST", "Unknown outlet");
    const branchId = await sc.branchScope(req);
    const [[site]] = await pool.query("SELECT id, branch_id FROM sites WHERE id = ?", [siteId]);
    if (!site || (branchId && String(site.branch_id) !== String(branchId))) throw new CardError(404, "NOT_FOUND", "Outlet not found");
    const [rows] = await pool.query(
      `SELECT vt.technician_id, COUNT(DISTINCT v.id) AS n
       ${sc.SERVED_FROM}
       WHERE j.company_id = ? AND COALESCE(v.status, '') NOT IN ('CANCELED', 'MISSED') AND COALESCE(j.is_archived, 0) = 0
         AND ${sc.VISIT_DATE} >= ? AND ${sc.VISIT_DATE} < ?
       GROUP BY vt.technician_id`,
      [siteId, sc.monthStart(month), sc.nextMonthStart(month)]
    );
    res.json({ month, site_id: siteId, counts: Object.fromEntries(rows.map((r) => [String(r.technician_id), Number(r.n)])) });
  } catch (err) {
    sc.sendError(res, err, "load the assigned visits");
  }
});

router.get("/admin/:id", sc.need(VIEW), async (req, res) => {
  try {
    const branchId = await sc.branchScope(req);
    const [[c]] = await pool.query(
      `SELECT c.id, ${sc.ymSql("c.period_month")} AS month, c.status, c.note, c.reject_reason, c.visits AS visits_entered,
              c.company_id, co.name AS company_name, c.site_id, s.name AS site_name, s.city,
              u.id AS technician_id, u.name AS technician_name,
              ${sc.isoSql("c.uploaded_at")} AS uploaded_at, rv.name AS reviewed_by, ${sc.isoSql("c.reviewed_at")} AS reviewed_at
       ${ADMIN_FROM}
       LEFT JOIN users rv ON rv.id = c.reviewed_by
       WHERE c.id = ? AND (? IS NULL OR s.branch_id = ? OR c.site_id IS NULL)`,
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
        // Visits entered by the admin when uploading (null when not entered); "visits" below is the app's list
        visits_entered: c.visits_entered === null || c.visits_entered === undefined ? null : Number(c.visits_entered),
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
// supervisorId: the supervisor app - only a card of a technician in their team (others NOT_FOUND).
async function review(id, from, to, action, reviewerId, reason = null, branchId = null, supervisorId = null) {
  return sc.inTransaction(async (conn) => {
    const [[card]] = await conn.query(
      `SELECT c.id, c.status, c.site_id, c.technician_id, s.branch_id FROM service_cards c LEFT JOIN sites s ON s.id = c.site_id
       WHERE c.id = ? FOR UPDATE`,
      [id]
    );
    if (!card || (branchId && card.site_id && String(card.branch_id) !== String(branchId))) {
      throw new CardError(404, "NOT_FOUND", "Service card not found");
    }
    if (supervisorId && !(await team.isTeamTechnician(supervisorId, card.technician_id, conn))) {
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
// The technician is the one who served the outlet that month; for an outlet nobody completed a visit
// at (the Missing list's "No completed visit" rows), any active technician the admin picks.
router.post("/admin/upload", sc.need(APPROVE), acceptPhotos, async (req, res) => {
  let stored = [];
  try {
    if (!req.user.id) throw new CardError(403, "FORBIDDEN", "You do not have access to this");
    const month = sc.parseAnyMonth(req.body.month);
    const technicianId = typeof req.body.technician_id === "string" ? req.body.technician_id.trim() : "";
    const siteId = typeof req.body.site_id === "string" ? req.body.site_id.trim() : "";
    const customerId = typeof req.body.company_id === "string" ? req.body.company_id.trim() : "";
    // Visits the technician made that month, as entered by the admin (optional, 0-999).
    const visitsRaw = typeof req.body.visits === "string" ? req.body.visits.trim() : "";
    const visits = visitsRaw === "" ? null : Number(visitsRaw);
    if (visits !== null && (!Number.isInteger(visits) || visits < 0 || visits > 999)) throw new CardError(400, "BAD_VISITS", "Visits must be a whole number from 0 to 999");
    const photos = await sc.checkPhotos(req.files);
    const note = sc.parseNote(req.body.note);
    if (!technicianId) throw new CardError(400, "NO_TECHNICIAN", "Choose the technician");
    // No outlet: only for a billing customer that has no outlet set up at all. The card waits under
    // the customer (site_id NULL) and moves to the first outlet added (POST /api/sites).
    if (!siteId) {
      if (!customerId) throw new CardError(400, "NO_OUTLET", "Choose the outlet");
      const [[ok]] = await pool.query(
        `SELECT 1 AS ok FROM billing_contracts bc WHERE bc.company_id = ? AND bc.status = 'ACTIVE'
           AND NOT EXISTS (SELECT 1 FROM sites s WHERE s.is_active = 1 AND s.company_id = bc.company_id) LIMIT 1`,
        [customerId]
      );
      if (!ok) throw new CardError(400, "HAS_OUTLET", "This customer has outlets - choose the outlet the card is for");
    }
    if (!siteId || !(await sc.wasServed(technicianId, siteId, month))) {
      const [[tech]] = await pool.query(
        "SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? AND r.name = 'technician' AND COALESCE(u.is_active, 1) = 1",
        [technicianId]
      );
      if (!tech) throw new CardError(400, "NOT_TECHNICIAN", "Choose an active technician");
    }
    const branchId = await sc.branchScope(req);
    const [[site]] = siteId
      ? await pool.query("SELECT company_id, branch_id FROM sites WHERE id = ?", [siteId])
      : [[{ company_id: customerId, branch_id: null }]];
    if (!site || (siteId && branchId && String(site.branch_id) !== String(branchId))) {
      throw new CardError(404, "NOT_FOUND", "Outlet not found");
    }
    // The card's key: technician + outlet + month, or + customer + month when there is no outlet.
    const cardWhere = siteId
      ? ["technician_id = ? AND site_id = ? AND period_month = ?", [technicianId, siteId, sc.monthStart(month)]]
      : ["technician_id = ? AND site_id IS NULL AND company_id = ? AND period_month = ?", [technicianId, customerId, sc.monthStart(month)]];
    const busyError = (status) =>
      new CardError(409, "WRONG_STATUS", status === "APPROVED" ? "This card is already approved" : "A card is already waiting for approval; review it in Waiting for approval");
    const [[existing]] = await pool.query(`SELECT id, status FROM service_cards WHERE ${cardWhere[0]}`, cardWhere[1]);
    if (existing && existing.status !== "REJECTED") throw busyError(existing.status);

    stored = await sc.storePhotos(photos, month, siteId || `customer-${customerId}`);
    const now = sc.istNow();
    let id = null; // set in the transaction: the rejected card's id, or a new one
    try {
      await sc.inTransaction(async (conn) => {
        const [[card]] = await conn.query(`SELECT id, status FROM service_cards WHERE ${cardWhere[0]} FOR UPDATE`, cardWhere[1]);
        if (card && card.status !== "REJECTED") throw busyError(card.status);
        if (card) {
          id = card.id;
          await conn.query("UPDATE service_card_photos SET is_active = 0 WHERE card_id = ? AND is_active = 1", [id]);
          await sc.insertPhotos(conn, id, stored, req.user.id);
          await conn.query(
            `UPDATE service_cards
             SET status = 'APPROVED', note = ?, visits = ?, reject_reason = NULL, uploaded_at = ?, reviewed_by = ?, reviewed_at = ?
             WHERE id = ?`,
            [note, visits, now, req.user.id, now, id]
          );
          await sc.addHistory(conn, id, "REPLACED", req.user.id, "Uploaded by an admin");
        } else {
          id = crypto.randomUUID();
          await conn.query(
            `INSERT INTO service_cards (id, technician_id, company_id, site_id, period_month, status, note, visits, uploaded_at, reviewed_by, reviewed_at)
             VALUES (?, ?, ?, ?, ?, 'APPROVED', ?, ?, ?, ?, ?)`,
            [id, technicianId, site.company_id, siteId || null, sc.monthStart(month), note, visits, now, req.user.id, now]
          );
          await sc.insertPhotos(conn, id, stored, req.user.id);
          await sc.addHistory(conn, id, "UPLOADED", req.user.id, siteId ? "Uploaded by an admin" : "Uploaded by an admin - the customer has no outlet yet; it moves to the first outlet added");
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
    notifyCardRejected(req.params.id, reason);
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
// Supervisor (staff app): their team's cards only - technicians mapped to them in
// supervisor_technicians. Approve / reject / approve all, as on the web; no withdraw or upload.
//   GET  /team/count                      pending cards of the team (Home badge)
//   GET  /team?status=PENDING|APPROVED|REJECTED|ALL&month=YYYY-MM
//   GET  /team/:id                        one card: photos, that month's visits, history
//   POST /team/approve-bulk { ids }       up to 50
//   POST /team/:id/approve | /team/:id/reject { reason }
// =====================================================================================

function needSupervisor(req, res, next) {
  if (!team.isSupervisor(req) || !req.user.id) {
    return res.status(403).json({ error: "You do not have access to this", code: "FORBIDDEN" });
  }
  return next();
}

const TEAM_JOIN = "JOIN supervisor_technicians st ON st.technician_id = c.technician_id AND st.supervisor_id = ?";

router.get("/team/count", needSupervisor, async (req, res) => {
  try {
    const [[{ pending }]] = await pool.query(
      `SELECT COUNT(*) AS pending FROM service_cards c ${TEAM_JOIN}
       WHERE c.status = 'PENDING' AND ${liveCustomer("c.company_id")} AND ${liveSite("c.site_id")}`,
      [req.user.id]
    );
    res.json({ pending: Number(pending) });
  } catch (err) {
    sc.sendError(res, err, "count the cards");
  }
});

router.get("/team", needSupervisor, async (req, res) => {
  try {
    const status = String(req.query.status || "PENDING").toUpperCase();
    if (![...STATUSES, "ALL"].includes(status)) throw new CardError(400, "BAD_REQUEST", "Unknown status");
    const where = [`${liveCustomer("c.company_id")}`, `${liveSite("c.site_id")}`];
    const params = [req.user.id];
    if (req.query.month) {
      where.push("c.period_month = ?");
      params.push(sc.monthStart(sc.parseAnyMonth(req.query.month)));
    }
    const [countRows] = await pool.query(
      `SELECT c.status, COUNT(*) AS n FROM service_cards c ${TEAM_JOIN} WHERE ${where.join(" AND ")} GROUP BY c.status`,
      params
    );
    const counts = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
    for (const r of countRows) counts[r.status] = Number(r.n);
    if (status !== "ALL") {
      where.push("c.status = ?");
      params.push(status);
    }
    const order = status === "PENDING" ? "c.uploaded_at ASC" : "c.uploaded_at DESC";
    const [rows] = await pool.query(
      `SELECT c.id, ${sc.ymSql("c.period_month")} AS month, c.status, c.company_id, co.name AS company_name,
              c.site_id, s.name AS site_name, s.city, u.id AS technician_id, u.name AS technician_name,
              c.reject_reason, ${sc.isoSql("c.uploaded_at")} AS uploaded_at,
              (SELECT COUNT(*) FROM service_card_photos p WHERE p.card_id = c.id AND p.is_active = 1) AS photo_count,
              (SELECT p.id FROM service_card_photos p WHERE p.card_id = c.id AND p.is_active = 1 ORDER BY p.sort_order LIMIT 1) AS thumb_id
       FROM service_cards c ${TEAM_JOIN}
       LEFT JOIN sites s ON s.id = c.site_id
       JOIN companies co ON co.id = c.company_id
       JOIN users u ON u.id = c.technician_id
       WHERE ${where.join(" AND ")}
       ORDER BY ${order}, c.id
       LIMIT 200`,
      params
    );
    res.json({
      counts,
      cards: rows.map((r) => ({
        id: r.id,
        month: r.month,
        label: sc.monthLabel(r.month),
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
        uploaded_at: sc.iso(r.uploaded_at),
      })),
    });
  } catch (err) {
    sc.sendError(res, err, "load the service cards");
  }
});

router.post("/team/approve-bulk", needSupervisor, async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
    if (!ids.length || ids.length > 50) throw new CardError(400, "TOO_MANY_IDS", "Choose 1 to 50 cards");
    const approved = [];
    const skipped = [];
    for (const id of ids) {
      try {
        await review(id, "PENDING", "APPROVED", "APPROVED", req.user.id, null, null, req.user.id);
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

router.get("/team/:id", needSupervisor, async (req, res) => {
  try {
    const [[c]] = await pool.query(
      `SELECT c.id, ${sc.ymSql("c.period_month")} AS month, c.status, c.note, c.reject_reason,
              c.company_id, co.name AS company_name, c.site_id, s.name AS site_name, s.city,
              u.id AS technician_id, u.name AS technician_name,
              ${sc.isoSql("c.uploaded_at")} AS uploaded_at, rv.name AS reviewed_by, ${sc.isoSql("c.reviewed_at")} AS reviewed_at
       FROM service_cards c ${TEAM_JOIN}
       LEFT JOIN sites s ON s.id = c.site_id
       JOIN companies co ON co.id = c.company_id
       JOIN users u ON u.id = c.technician_id
       LEFT JOIN users rv ON rv.id = c.reviewed_by
       WHERE c.id = ?`,
      [req.user.id, req.params.id]
    );
    if (!c) throw new CardError(404, "NOT_FOUND", "Service card not found");
    const photos = await activePhotos([c.id]);
    const [visits] = c.site_id
      ? await pool.query(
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
        )
      : [[]];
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

router.post("/team/:id/approve", needSupervisor, async (req, res) => {
  try {
    await review(req.params.id, "PENDING", "APPROVED", "APPROVED", req.user.id, null, null, req.user.id);
    res.json({ card: await reviewedCard(req.params.id) });
  } catch (err) {
    sc.sendError(res, err, "approve the card");
  }
});

router.post("/team/:id/reject", needSupervisor, async (req, res) => {
  try {
    const reason = sc.parseReason(req.body?.reason);
    await review(req.params.id, "PENDING", "REJECTED", "REJECTED", req.user.id, reason, null, req.user.id);
    res.json({ card: await reviewedCard(req.params.id) });
    notifyCardRejected(req.params.id, reason);
  } catch (err) {
    sc.sendError(res, err, "reject the card");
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
         ON s.is_active = 1 AND (s.company_id = k.id
         OR s.company_id IN (SELECT cc.company_id FROM billing_contract_companies cc JOIN billing_contracts bc ON bc.id = cc.contract_id
                              WHERE bc.company_id = k.id AND bc.status = 'ACTIVE'))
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
         WHERE ${liveCustomer("c.company_id")} AND ${liveSite("c.site_id")} AND (c.period_month = ? AND c.site_id IN (?))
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
      `SELECT p.object_key, p.file_name, p.file_type, c.technician_id, c.site_id, s.branch_id
       FROM service_card_photos p JOIN service_cards c ON c.id = p.card_id LEFT JOIN sites s ON s.id = c.site_id
       WHERE p.id = ?`,
      [req.params.photoId]
    );
    if (!photo) throw new CardError(404, "NOT_FOUND", "Photo not found");
    const own = req.user.id && String(photo.technician_id) === String(req.user.id);
    // The technician's supervisor (staff app card review) sees the team's card photos.
    if (!own && team.isSupervisor(req) && req.user.id && (await team.isTeamTechnician(req.user.id, photo.technician_id))) {
      return await sc.streamPhoto(res, photo);
    }
    if (!SOS_VIEW.some((p) => sc.can(req, p)) && !own) throw new CardError(403, "FORBIDDEN", "You do not have access to this photo");
    // The Admin Assistant (and the Service Coordinator on the Service cards page): only photos of its
    // own branch's outlets. The Monthly SOS screens (VIEW_SERVICE_TRACKER / VIEW_BILLING) show every
    // branch's customers, so their viewers see every photo, as before.
    const sosViewer = sc.can(req, PERMISSIONS.VIEW_SERVICE_TRACKER) || sc.can(req, PERMISSIONS.VIEW_BILLING);
    const branchId = own || sosViewer ? null : await sc.branchScope(req);
    if (branchId && photo.site_id && String(photo.branch_id) !== String(branchId)) throw new CardError(404, "NOT_FOUND", "Photo not found");
    await sc.streamPhoto(res, photo);
  } catch (err) {
    sc.sendError(res, err, "load the photo");
  }
});

module.exports = router;
