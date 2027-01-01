// Monthly service cards - client portal API (/api/client-portal/service-cards).
//
//   GET /                      approved cards for the client's outlets (Service photos page)
//   GET /photos/:photoId/file  one photo of an approved card
//
// Behind the same auth + requireClientAccess as the rest of the portal, so a client only ever
// gets their own outlets. Only APPROVED cards and their current (active) photos are returned;
// never the technician, note, reject reasons, history, or PENDING / REJECTED cards.
// The existing GET /api/client-portal/photos is not changed.

const express = require("express");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const { requireClientAccess } = require("../services/clientPortal.service");
const sc = require("../services/serviceCards.service");

const router = express.Router();
router.use(auth, requireClientAccess);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const photoPath = (id) => `/api/client-portal/service-cards/photos/${encodeURIComponent(id)}/file`;

// GET /?site_id=&from=YYYY-MM-DD&to=YYYY-MM-DD&search=&page=&page_size=
// from / to match the card's month: a card is in range when its month overlaps the dates.
router.get("/", async (req, res) => {
  try {
    const { siteIds } = req.clientAccess;
    const requested = typeof req.query.site_id === "string" ? req.query.site_id.trim() : "";
    if (requested && !siteIds.includes(requested)) {
      return res.status(404).json({ error: "Outlet not found", code: "NOT_FOUND" });
    }
    const sites = requested ? [requested] : siteIds;
    const { page, size, offset } = sc.parsePaging(req.query, 12);

    const where = ["c.status = 'APPROVED'", `c.site_id IN (${sc.placeholders(sites)})`];
    const params = [...sites];
    const from = DATE_RE.test(req.query.from || "") ? req.query.from : null;
    const to = DATE_RE.test(req.query.to || "") ? req.query.to : null;
    if (from) {
      where.push("LAST_DAY(c.period_month) >= ?");
      params.push(from);
    }
    if (to) {
      where.push("c.period_month <= ?");
      params.push(to);
    }
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    if (search) {
      where.push("(s.name LIKE ? OR s.city LIKE ?)");
      params.push(`%${search}%`, `%${search}%`);
    }

    const fromSql = `FROM service_cards c JOIN sites s ON s.is_active = 1 AND s.id = c.site_id WHERE ${where.join(" AND ")}`;
    const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total ${fromSql}`, params);
    const [cards] = await pool.query(
      `SELECT c.id, ${sc.ymSql("c.period_month")} AS month, c.site_id, s.name AS site_name, s.city,
              ${sc.isoSql("c.reviewed_at")} AS approved_at
       ${fromSql}
       ORDER BY c.period_month DESC, s.name, c.reviewed_at DESC
       LIMIT ? OFFSET ?`,
      [...params, size, offset]
    );

    const byCard = new Map(cards.map((c) => [c.id, []]));
    if (cards.length) {
      const ids = cards.map((c) => c.id);
      const [photos] = await pool.query(
        `SELECT id, card_id, file_name, file_type FROM service_card_photos
         WHERE card_id IN (${sc.placeholders(ids)}) AND is_active = 1
         ORDER BY card_id, sort_order`,
        ids
      );
      for (const p of photos) {
        byCard.get(p.card_id)?.push({ id: p.id, file_name: p.file_name, file_type: p.file_type, path: photoPath(p.id) });
      }
    }

    res.json({
      page,
      page_size: size,
      total: Number(total),
      cards: cards.map((c) => ({
        id: c.id,
        month: c.month,
        label: sc.monthLabel(c.month),
        site_id: c.site_id,
        site_name: c.site_name,
        city: c.city,
        approved_at: sc.iso(c.approved_at),
        photos: byCard.get(c.id) || [],
      })),
    });
  } catch (err) {
    sc.sendError(res, err, "load the service cards");
  }
});

// GET /photos/:photoId/file -> 404 when the photo does not exist, was replaced, its card is
// not approved, or its outlet is not the client's; the response never says which.
router.get("/photos/:photoId/file", async (req, res) => {
  try {
    const { siteIds } = req.clientAccess;
    const [[photo]] = await pool.query(
      `SELECT p.object_key, p.file_name, p.file_type
       FROM service_card_photos p JOIN service_cards c ON c.id = p.card_id
       WHERE p.id = ? AND p.is_active = 1 AND c.status = 'APPROVED'
         AND c.site_id IN (${sc.placeholders(siteIds)})`,
      [req.params.photoId, ...siteIds]
    );
    if (!photo) return res.status(404).json({ error: "Photo not found", code: "NOT_FOUND" });
    await sc.streamPhoto(res, photo);
  } catch (err) {
    sc.sendError(res, err, "load the photo");
  }
});

module.exports = router;
