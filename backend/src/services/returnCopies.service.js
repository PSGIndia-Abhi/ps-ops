// Invoice return copies: shared rules for routes/return-copies.routes.js.
//
// A return copy is the customer's signed or stamped copy of one or more invoices, photographed
// by the Collection Executive (1-3 photos) and attached to those invoices. Phase 1: optional, it
// never blocks a payment. An invoice has at most one ACTIVE copy (unique active_invoice_id);
// removing a copy hides it (status REMOVED) and frees its invoices for a new upload.
//
// Timestamps are written as IST wall-clock DATETIMEs (worked out in Node, so they do not depend
// on the database server's time zone) and returned as ISO 8601 with +05:30.
//
// Branch rule: a non-admin may see and upload copies only for customers they could record a
// payment for - the same check as payments.controller.createPayment (a site of the customer in
// the user's branch, or an imported invoice of the customer with no site).

const crypto = require("crypto");
const sharp = require("sharp");
const { pool } = require("../../db");
const { liveCustomer } = require("../utils/softDeleted");
const minioClient = require("../lib/minio");

// No limit on how many photos one return copy has (each is still 10 MB at most).
const MAX_INVOICES = 20; // per upload
const MAX_STATUS_IDS = 500; // per /status call
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT = 300; // note and reasons
const IMAGE_TYPES = {
  jpeg: { mime: "image/jpeg", ext: "jpg" },
  png: { mime: "image/png", ext: "png" },
  webp: { mime: "image/webp", ext: "webp" },
};

// ---------- errors ----------

class RcError extends Error {
  constructor(status, code, message, extra = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra; // merged into the JSON body, e.g. { invoices: [...] }
  }
}

function sendError(res, err, label) {
  if (err instanceof RcError) return res.status(err.status).json({ error: err.message, code: err.code, ...(err.extra || {}) });
  console.error(`return-copies ${label} failed:`, err);
  return res.status(500).json({ error: `Failed to ${label}`, code: "SERVER_ERROR" });
}

// ---------- permissions ----------

// Same rule as middleware/permission.middleware.js (admin always passes), but the refusal
// carries the FORBIDDEN code the screens branch on.
function can(req, permission) {
  if (!req.user) return false;
  if (req.user.role === "admin") return true;
  return Array.isArray(req.user.permissions) && req.user.permissions.includes(permission);
}

function need(...permissions) {
  return (req, res, next) => {
    if (permissions.some((p) => can(req, p))) return next();
    return res.status(403).json({ error: "You do not have access to this", code: "FORBIDDEN" });
  };
}

const isAdmin = (req) => req.user?.role === "admin";

// ---------- IST time ----------

function istParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t).value;
  return { y: get("year"), m: get("month"), d: get("day"), H: get("hour"), M: get("minute"), S: get("second") };
}

// "YYYY-MM-DD HH:MM:SS" in IST, for DATETIME columns.
function istDateTime(date = new Date()) {
  const p = istParts(date);
  return `${p.y}-${p.m}-${p.d} ${p.H}:${p.M}:${p.S}`;
}

function istToday() {
  const p = istParts();
  return `${p.y}-${p.m}-${p.d}`;
}

// SQL: a DATETIME column as ISO 8601 text (IST wall-clock; +05:30 is added in JS).
const isoSql = (col) => `DATE_FORMAT(${col}, '%Y-%m-%dT%H:%i:%s')`;
const iso = (text) => (text ? `${text}+05:30` : null);
const ymdSql = (col) => `DATE_FORMAT(${col}, '%Y-%m-%d')`;

// ---------- request fields ----------

// invoice_ids: a JSON array (multipart text) or an array; 1-20 distinct ids.
function parseInvoiceIds(value) {
  let list = value;
  if (typeof value === "string") {
    try {
      list = JSON.parse(value);
    } catch {
      list = null;
    }
  }
  if (!Array.isArray(list)) throw new RcError(400, "NO_INVOICES", "Pick at least one invoice");
  const ids = [...new Set(list.map((v) => String(v ?? "").trim()).filter(Boolean))];
  if (!ids.length) throw new RcError(400, "NO_INVOICES", "Pick at least one invoice");
  if (ids.length > MAX_INVOICES) throw new RcError(400, "TOO_MANY_INVOICES", `One return copy can cover up to ${MAX_INVOICES} invoices`);
  return ids;
}

// received_on: a real YYYY-MM-DD date, not after today (IST).
function parseReceivedOn(value) {
  const text = typeof value === "string" ? value.trim() : "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
  const real = d && d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  if (!real) throw new RcError(400, "INVALID_DATE", "Received on must be a date (YYYY-MM-DD)");
  if (text > istToday()) throw new RcError(400, "INVALID_DATE", "Received on cannot be in the future");
  return text;
}

function parseNote(value) {
  const note = typeof value === "string" ? value.trim() : "";
  if (note.length > MAX_TEXT) throw new RcError(400, "NOTE_TOO_LONG", `The note can be up to ${MAX_TEXT} characters`);
  return note || null;
}

function parseReason(value) {
  const reason = typeof value === "string" ? value.trim() : "";
  if (reason.length < 3 || reason.length > MAX_TEXT) {
    throw new RcError(400, "REASON_REQUIRED", `Give a reason (3 to ${MAX_TEXT} characters)`);
  }
  return reason;
}

// ?at= for /status: any date-time JS can read (ISO 8601 with Z or an offset). Returns the IST
// wall-clock DATETIME text to compare with created_at / removed_at, or null when not given.
function parseAt(value) {
  if (value === undefined || value === null || value === "") return null;
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) throw new RcError(400, "INVALID_DATE", "at must be a date-time (ISO 8601)");
  return istDateTime(d);
}

// ---------- branch rule ----------

async function userBranchId(conn, userId) {
  if (!userId) return null;
  const [[row]] = await conn.query("SELECT branch_id FROM users WHERE id = ?", [userId]);
  return row?.branch_id || null;
}

// Can this user see / upload return copies for this customer?
async function canSeeCustomer(conn, req, customerId) {
  if (isAdmin(req)) return true;
  const branchId = await userBranchId(conn, req.user?.id);
  if (!branchId) return false;
  const [[ok]] = await conn.query(
    `SELECT 1 AS ok FROM DUAL WHERE EXISTS (SELECT 1 FROM sites WHERE is_active = 1 AND company_id = ? AND branch_id = ?)
       OR EXISTS (SELECT 1 FROM invoices WHERE customer_id = ? AND site_id IS NULL)`,
    [customerId, branchId, customerId]
  );
  return !!ok;
}

// SQL condition (alias i = invoices) limiting rows to customers the user may see, with its
// params. Admins: no limit. Non-admins without a branch see nothing.
async function visibleInvoiceSql(conn, req) {
  if (isAdmin(req)) return { sql: "1 = 1", params: [] };
  const branchId = await userBranchId(conn, req.user?.id);
  if (!branchId) return { sql: "1 = 0", params: [] };
  return {
    sql: `(EXISTS (SELECT 1 FROM sites s WHERE s.is_active = 1 AND s.company_id = i.customer_id AND s.branch_id = ?)
           OR EXISTS (SELECT 1 FROM invoices ni WHERE ni.customer_id = i.customer_id AND ni.site_id IS NULL))`,
    params: [branchId],
  };
}

// ---------- photos ----------

// Checks count, size and real type (from the content, with sharp). Returns
// [{ buffer, mime, ext, fileName, size }]. Throws NO_PHOTOS / FILE_TOO_LARGE / BAD_FILE_TYPE.
async function checkPhotos(files) {
  const list = Array.isArray(files) ? files : [];
  if (!list.length) throw new RcError(400, "NO_PHOTOS", "Add at least one photo of the return copy");
  const out = [];
  for (const f of list) {
    if (f.size > MAX_FILE_BYTES) throw new RcError(413, "FILE_TOO_LARGE", "Each photo must be 10 MB or less");
    let format = null;
    try {
      format = (await sharp(f.buffer).metadata()).format;
    } catch {
      format = null;
    }
    const type = IMAGE_TYPES[format];
    if (!type) throw new RcError(400, "BAD_FILE_TYPE", "Only JPEG, PNG or WebP photos can be uploaded");
    const base = String(f.originalname || "return-copy").replace(/[\\/"]/g, "_").slice(0, 200) || "return-copy";
    out.push({ buffer: f.buffer, mime: type.mime, ext: type.ext, fileName: base, size: f.size });
  }
  return out;
}

// Stores the photos in MinIO under return-copies/<customer id>/. All or nothing: on a failure the
// ones already stored are removed and STORAGE_FAILED is thrown.
async function storePhotos(photos, customerId) {
  const stored = [];
  try {
    for (const p of photos) {
      const id = crypto.randomUUID();
      const key = `return-copies/${customerId}/${id}.${p.ext}`;
      await minioClient.putObject(process.env.MINIO_BUCKET, key, p.buffer, p.size, { "Content-Type": p.mime });
      stored.push({ ...p, id, key });
    }
    return stored;
  } catch (err) {
    console.error("return-copies MinIO upload failed:", err);
    await removeObjects(stored.map((p) => p.key));
    throw new RcError(500, "STORAGE_FAILED", "Could not save the photos. Nothing was saved, please try again.");
  }
}

async function removeObjects(keys) {
  for (const key of keys) {
    try {
      await minioClient.removeObject(process.env.MINIO_BUCKET, key);
    } catch (err) {
      console.error("return-copies MinIO remove failed:", key, err.message);
    }
  }
}

async function streamPhoto(res, file) {
  const stream = await minioClient.getObject(process.env.MINIO_BUCKET, file.object_key);
  res.setHeader("Content-Type", file.file_type || "application/octet-stream");
  res.setHeader("Content-Disposition", `inline; filename="${String(file.file_name || "return-copy").replace(/"/g, "")}"`);
  res.setHeader("Cache-Control", "private, max-age=3600");
  stream.on("error", (err) => {
    console.error("return-copies photo stream failed:", err);
    if (!res.headersSent) res.status(500).end();
    else res.destroy();
  });
  stream.pipe(res);
}

// ---------- loading copies ----------

const filePath = (id) => `/api/return-copies/files/${encodeURIComponent(id)}`;

// Full objects for these return copy ids, in the order given. With { detail: true } each also
// carries status, removed_reason, removed_by / removed_at and history.
async function loadCopies(conn, ids, { detail = false } = {}) {
  if (!ids.length) return [];
  const [rows] = await conn.query(
    `SELECT rc.id, rc.customer_id, co.name AS customer_name, ${ymdSql("rc.received_on")} AS received_on, rc.note,
            rc.status, rc.removed_reason, ${isoSql("rc.removed_at")} AS removed_at,
            rc.uploaded_by, up.name AS uploaded_by_name, ${isoSql("rc.created_at")} AS created_at,
            rc.removed_by, rm.name AS removed_by_name
       FROM invoice_return_copies rc
       LEFT JOIN companies co ON co.id = rc.customer_id
       LEFT JOIN users up ON up.id = rc.uploaded_by
       LEFT JOIN users rm ON rm.id = rc.removed_by
      WHERE rc.id IN (?) AND ${liveCustomer("rc.customer_id")}`,
    [ids]
  );
  const [invoices] = await conn.query(
    `SELECT l.return_copy_id, i.id, i.invoice_number
       FROM invoice_return_copy_invoices l
       JOIN invoices i ON i.id = l.invoice_id
      WHERE l.return_copy_id IN (?)
      ORDER BY i.invoice_date, i.invoice_number`,
    [ids]
  );
  const [files] = await conn.query(
    `SELECT id, return_copy_id, file_name, file_type FROM invoice_return_copy_files
      WHERE return_copy_id IN (?) ORDER BY sort_order`,
    [ids]
  );
  let history = [];
  if (detail) {
    [history] = await conn.query(
      `SELECT h.return_copy_id, h.action, u.name AS by_name, ${isoSql("h.created_at")} AS at, h.reason
         FROM invoice_return_copy_history h
         LEFT JOIN users u ON u.id = h.actor_id
        WHERE h.return_copy_id IN (?)
        ORDER BY h.created_at, h.id`,
      [ids]
    );
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.filter((id) => byId.has(id)).map((id) => {
    const r = byId.get(id);
    const out = {
      id: r.id,
      customer_id: r.customer_id,
      customer_name: r.customer_name,
      received_on: r.received_on,
      note: r.note,
      uploaded_by: { id: r.uploaded_by != null ? Number(r.uploaded_by) : null, name: r.uploaded_by_name || null },
      uploaded_at: iso(r.created_at),
      invoices: invoices.filter((x) => x.return_copy_id === id).map((x) => ({ id: x.id, invoice_number: x.invoice_number })),
      photos: files.filter((f) => f.return_copy_id === id).map((f) => ({ id: f.id, file_name: f.file_name, file_type: f.file_type, path: filePath(f.id) })),
    };
    if (detail) {
      out.status = r.status;
      out.removed_reason = r.removed_reason;
      out.removed_by = r.removed_by != null ? { id: Number(r.removed_by), name: r.removed_by_name || null } : null;
      out.removed_at = iso(r.removed_at);
      out.history = history
        .filter((h) => h.return_copy_id === id)
        .map((h) => ({ action: h.action, by: h.by_name || null, at: iso(h.at), reason: h.reason }));
    }
    return out;
  });
}

// ---------- history and transactions ----------

async function addHistory(conn, copyId, action, actorId, reason = null) {
  await conn.query(
    "INSERT INTO invoice_return_copy_history (return_copy_id, action, reason, actor_id, created_at) VALUES (?, ?, ?, ?, ?)",
    [copyId, action, reason, actorId || null, istDateTime()]
  );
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

module.exports = {
  MAX_STATUS_IDS,
  MAX_FILE_BYTES,
  RcError,
  sendError,
  can,
  need,
  isAdmin,
  istDateTime,
  istToday,
  parseInvoiceIds,
  parseReceivedOn,
  parseNote,
  parseReason,
  parseAt,
  canSeeCustomer,
  visibleInvoiceSql,
  checkPhotos,
  storePhotos,
  removeObjects,
  streamPhoto,
  loadCopies,
  addHistory,
  inTransaction,
};
