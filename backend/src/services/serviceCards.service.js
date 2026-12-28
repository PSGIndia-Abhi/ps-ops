// Monthly service cards: shared rules for the technician, admin and client routes
// (routes/service-cards.routes.js, routes/service-cards.client.routes.js).
//
// A card is one technician's upload of the signed service card for one outlet (site) and one
// month. PENDING -> APPROVED / REJECTED; a rejected card goes back to PENDING when re-uploaded,
// and an approved one back to REJECTED when an admin withdraws the approval. Only APPROVED
// cards reach the client portal.
//
// "Served in a month": the technician is on the visit (visit_technicians), the visit is
// COMPLETED or AWAITING_APPROVAL, the job is not archived, and the visit's completion date
// (else its scheduled date) falls in that month.
//
// Months and timestamps are worked out in IST here, in Node, so they do not depend on the
// database server's time zone. Timestamps are written as IST wall-clock DATETIMEs and returned
// as ISO 8601 with +05:30.

const crypto = require("crypto");
const sharp = require("sharp");
const { pool } = require("../../db");
const minioClient = require("../lib/minio");
const PERMISSIONS = require("../access/permissions");

// First month the feature covers ("YYYY-MM"). Months before it are never offered or reminded.
const START_MONTH = /^\d{4}-\d{2}$/.test(process.env.SERVICE_CARDS_START_MONTH || "")
  ? process.env.SERVICE_CARDS_START_MONTH
  : "2026-11";
const MONTHS_BACK = 6; // the current month and the 6 before it can be uploaded
// No limit on the number of photos per card; each photo is checked for size and type.
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT = 300; // note and reasons
const SERVED_STATUSES = ["COMPLETED", "AWAITING_APPROVAL"];
const IMAGE_TYPES = {
  jpeg: { mime: "image/jpeg", ext: "jpg" },
  png: { mime: "image/png", ext: "png" },
  webp: { mime: "image/webp", ext: "webp" },
};
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// ---------- errors ----------

class CardError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function sendError(res, err, label) {
  if (err instanceof CardError) return res.status(err.status).json({ error: err.message, code: err.code });
  console.error(`service-cards ${label} failed:`, err);
  return res.status(500).json({ error: `Failed to ${label}`, code: "SERVER_ERROR" });
}

// ---------- permissions ----------

// Same rule as middleware/permission.middleware.js (admin always passes), but the refusal
// carries the FORBIDDEN code the app branches on.
function can(req, permission) {
  if (!req.user) return false;
  if (req.user.role === "admin") return true;
  // The Admin Assistant has the admin Service cards page (view and review), for its own branch only
  // (see branchScope); by role, like the Technician and Supervisor reports. The Service Coordinator
  // has the same page (Billing > Service Cards), with the same rules, to finish what the assistant has not.
  if (isBranchReviewer(req) && (permission === PERMISSIONS.VIEW_SERVICE_CARD || permission === PERMISSIONS.APPROVE_SERVICE_CARD)) return true;
  return Array.isArray(req.user.permissions) && req.user.permissions.includes(permission);
}

const isAssistant = (req) => req.user?.role_name === "admin_assistant";
// Roles that review service cards for their own branch only: the Admin Assistant and the Service Coordinator.
const BRANCH_REVIEWER_ROLES = ["admin_assistant", "Service Coordinator"];
const isBranchReviewer = (req) => BRANCH_REVIEWER_ROLES.includes(req.user?.role_name);

// The branch an admin-page user is limited to: the Admin Assistant's / Service Coordinator's own
// branch; null = every branch (admin and the others). Throws NO_BRANCH when they have no branch set.
async function branchScope(req) {
  if (!isBranchReviewer(req)) return null;
  const [[me]] = await pool.query("SELECT branch_id FROM users WHERE id = ?", [req.user.id]);
  if (!me?.branch_id) throw new CardError(403, "NO_BRANCH", "Your user has no branch set. Ask an admin to set it.");
  return me.branch_id;
}

function need(...permissions) {
  return (req, res, next) => {
    if (permissions.some((p) => can(req, p))) return next();
    return res.status(403).json({ error: "You do not have access to this", code: "FORBIDDEN" });
  };
}

// Technician routes act on the signed-in user's own cards, so they need a real user id
// (temporary-access workers have none).
function needTechnician(req, res, next) {
  if (!can(req, PERMISSIONS.UPLOAD_SERVICE_CARD) || !req.user.id) {
    return res.status(403).json({ error: "You do not have access to this", code: "FORBIDDEN" });
  }
  return next();
}

// ---------- IST time and months ----------

function istParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t).value;
  return { y: get("year"), m: get("month"), d: get("day"), H: get("hour"), M: get("minute"), S: get("second") };
}

// "YYYY-MM-DD HH:MM:SS" in IST, for DATETIME columns.
function istNow() {
  const p = istParts();
  return `${p.y}-${p.m}-${p.d} ${p.H}:${p.M}:${p.S}`;
}

function currentMonth() {
  const p = istParts();
  return `${p.y}-${p.m}`;
}

function addMonths(month, n) {
  const [y, m] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

const monthStart = (month) => `${month}-01`;
const nextMonthStart = (month) => `${addMonths(month, 1)}-01`;

function monthLabel(month) {
  const [y, m] = month.split("-").map(Number);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

// Months a card can be uploaded for, newest first: the current month and the 6 before it,
// never before START_MONTH.
function uploadableMonths() {
  const now = currentMonth();
  const list = [];
  for (let i = 0; i <= MONTHS_BACK; i += 1) {
    const m = addMonths(now, -i);
    if (m >= START_MONTH) list.push(m);
  }
  return list;
}

// Throws INVALID_MONTH unless `value` is one of uploadableMonths().
function parseMonth(value) {
  const month = typeof value === "string" ? value.trim() : "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !uploadableMonths().includes(month)) {
    throw new CardError(400, "INVALID_MONTH", "Choose a month from the list (this month or up to 6 months back)");
  }
  return month;
}

// Any valid YYYY-MM (admin filters may look at any month, also older ones).
function parseAnyMonth(value) {
  const month = typeof value === "string" ? value.trim() : "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new CardError(400, "INVALID_MONTH", "Month must be YYYY-MM");
  return month;
}

// SQL: a DATETIME column as ISO 8601 text (the value is IST wall-clock; +05:30 is added in JS).
const isoSql = (col) => `DATE_FORMAT(${col}, '%Y-%m-%dT%H:%i:%s')`;
const iso = (text) => (text ? `${text}+05:30` : null);
const ymSql = (col) => `DATE_FORMAT(${col}, '%Y-%m')`;

// ---------- "served" rule ----------

// FROM/WHERE for visits a technician served. Bind: ...SERVED_STATUSES, from, to.
// Alias v = job_visits, j = jobs, vt = visit_technicians; j.company_id is the site id.
const VISIT_DATE = "COALESCE(v.completed_at, v.scheduled_date)";
const SERVED_FROM = `
  FROM visit_technicians vt
  JOIN job_visits v ON v.id = vt.visit_id
  JOIN jobs j ON j.id = v.job_id`;
const SERVED_WHERE = `
  v.status IN (?, ?)
  AND COALESCE(j.is_archived, 0) = 0
  AND ${VISIT_DATE} >= ? AND ${VISIT_DATE} < ?`;
const servedParams = (from, to) => [...SERVED_STATUSES, from, to];

// Did this technician serve this outlet in this month?
async function wasServed(technicianId, siteId, month) {
  const [[row]] = await pool.query(
    `SELECT 1 AS ok ${SERVED_FROM}
     WHERE vt.technician_id = ? AND j.company_id = ? AND ${SERVED_WHERE}
     LIMIT 1`,
    [technicianId, siteId, ...servedParams(monthStart(month), nextMonthStart(month))]
  );
  return !!row;
}

// ---------- files ----------

// Checks there is at least one photo, and each one's size and real type (from the content, with sharp). Returns
// [{ buffer, mime, ext, fileName, size }]. Throws NO_PHOTOS / FILE_TOO_LARGE / BAD_FILE_TYPE.
async function checkPhotos(files) {
  const list = Array.isArray(files) ? files : [];
  if (!list.length) throw new CardError(400, "NO_PHOTOS", "Add at least one photo of the service card");
  const out = [];
  for (const f of list) {
    if (f.size > MAX_FILE_BYTES) throw new CardError(413, "FILE_TOO_LARGE", "Each photo must be 10 MB or less");
    let format = null;
    try {
      format = (await sharp(f.buffer).metadata()).format;
    } catch {
      format = null;
    }
    const type = IMAGE_TYPES[format];
    if (!type) throw new CardError(400, "BAD_FILE_TYPE", "Only JPEG, PNG or WebP photos can be uploaded");
    const base = String(f.originalname || "card").replace(/[\\/]/g, "_").slice(0, 200) || "card";
    out.push({ buffer: f.buffer, mime: type.mime, ext: type.ext, fileName: base, size: f.size });
  }
  return out;
}

// Stores the photos in MinIO. All or nothing: on a failure the ones already stored are removed
// and STORAGE_FAILED is thrown. Returns the photos with their new id and object key.
async function storePhotos(photos, month, siteId) {
  const stored = [];
  try {
    for (const p of photos) {
      const id = crypto.randomUUID();
      const key = `service-cards/${month}/${siteId}/${id}.${p.ext}`;
      await minioClient.putObject(process.env.MINIO_BUCKET, key, p.buffer, p.size, { "Content-Type": p.mime });
      stored.push({ ...p, id, key });
    }
    return stored;
  } catch (err) {
    console.error("service-cards MinIO upload failed:", err);
    await removeObjects(stored.map((p) => p.key));
    throw new CardError(500, "STORAGE_FAILED", "Could not save the photos. Nothing was saved, please try again.");
  }
}

async function removeObjects(keys) {
  for (const key of keys) {
    try {
      await minioClient.removeObject(process.env.MINIO_BUCKET, key);
    } catch (err) {
      console.error("service-cards MinIO remove failed:", key, err.message);
    }
  }
}

async function insertPhotos(conn, cardId, stored, userId) {
  let order = 1;
  for (const p of stored) {
    // sort_order is TINYINT UNSIGNED: photos past the 255th keep 255 (still listed, after the others).
    await conn.query(
      `INSERT INTO service_card_photos (id, card_id, object_key, file_name, file_type, size_bytes, sort_order, is_active, uploaded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [p.id, cardId, p.key, p.fileName, p.mime, p.size, Math.min(order, 255), userId, istNow()]
    );
    order += 1;
  }
}

// Streams one stored photo with the same headers as the client portal's /attachments/:id.
async function streamPhoto(res, photo) {
  const stream = await minioClient.getObject(process.env.MINIO_BUCKET, photo.object_key);
  res.setHeader("Content-Type", photo.file_type || "application/octet-stream");
  res.setHeader("Content-Disposition", `inline; filename="${String(photo.file_name || "service-card").replace(/"/g, "")}"`);
  res.setHeader("Cache-Control", "private, max-age=3600");
  stream.on("error", (err) => {
    console.error("service-cards photo stream failed:", err);
    if (!res.headersSent) res.status(500).end();
    else res.destroy();
  });
  stream.pipe(res);
}

// ---------- text ----------

function parseNote(value) {
  const note = typeof value === "string" ? value.trim() : "";
  if (note.length > MAX_TEXT) throw new CardError(400, "NOTE_TOO_LONG", `The note can be up to ${MAX_TEXT} characters`);
  return note || null;
}

function parseReason(value) {
  const reason = typeof value === "string" ? value.trim() : "";
  if (reason.length < 3 || reason.length > MAX_TEXT) {
    throw new CardError(400, "REASON_REQUIRED", `Give a reason (3 to ${MAX_TEXT} characters)`);
  }
  return reason;
}

// ---------- history ----------

async function addHistory(conn, cardId, action, actorId, reason = null) {
  await conn.query(
    "INSERT INTO service_card_history (card_id, action, reason, actor_id, created_at) VALUES (?, ?, ?, ?, ?)",
    [cardId, action, reason, actorId || null, istNow()]
  );
}

// A customer's cards saved with no outlet (site_id NULL: uploaded while it had none) move to an
// outlet of that customer - called when an outlet is added (POST /api/sites). Returns how many moved.
async function moveOutletlessCards(siteId, companyId, actorId = null) {
  return inTransaction(async (conn) => {
    const [[site]] = await conn.query("SELECT name, city FROM sites WHERE id = ? AND company_id = ?", [siteId, companyId]);
    if (!site) return 0;
    const [cards] = await conn.query("SELECT id FROM service_cards WHERE company_id = ? AND site_id IS NULL FOR UPDATE", [companyId]);
    for (const c of cards) {
      await conn.query("UPDATE service_cards SET site_id = ? WHERE id = ?", [siteId, c.id]);
      await addHistory(conn, c.id, "MOVED", actorId, `Moved to the outlet ${site.name}${site.city ? `, ${site.city}` : ""} when it was added`);
    }
    return cards.length;
  });
}

// Runs fn(conn) in one transaction.
async function inTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

// ---------- paging ----------

function parsePaging(query, defSize = 15) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const size = Math.min(50, Math.max(1, parseInt(query.page_size, 10) || defSize));
  return { page, size, offset: (page - 1) * size };
}

const placeholders = (list) => list.map(() => "?").join(",");

module.exports = {
  START_MONTH,
  MAX_FILE_BYTES,
  SERVED_FROM,
  SERVED_WHERE,
  VISIT_DATE,
  CardError,
  sendError,
  can,
  need,
  needTechnician,
  isAssistant,
  branchScope,
  istNow,
  currentMonth,
  addMonths,
  monthStart,
  nextMonthStart,
  monthLabel,
  uploadableMonths,
  parseMonth,
  parseAnyMonth,
  isoSql,
  iso,
  ymSql,
  servedParams,
  wasServed,
  checkPhotos,
  storePhotos,
  removeObjects,
  insertPhotos,
  streamPhoto,
  parseNote,
  parseReason,
  addHistory,
  inTransaction,
  moveOutletlessCards,
  parsePaging,
  placeholders,
};
