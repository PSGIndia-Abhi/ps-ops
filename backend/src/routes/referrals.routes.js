// Refer & Earn - /api/referrals (website; every staff panel has the tab)
//
// Any staff login refers:
//   - a person for a job (employee referral): name, phone, job, experience, area, photo (optional)
//   - a business that may need our services (business referral): business, contact person, phone,
//     address, what they need
// MANAGE_REFERRALS (admin) sees every referral and sets its status. Rewards come later.
// Migration: data/migrations/20270101_refer_and_earn.sql.
//
// Staff (not client / temporary worker):
//   POST /employee            multipart: full_name, phone, email?, job_role, job_role_other (when job_role = other),
//                             experience_years?, city, relation?, notes?, photo? (image)
//   POST /business            { business_name, business_type?, contact_person, phone, email?, address,
//                               city, pincode?, service_needed?, notes? }   business_type: an industry type code
//   GET  /business-types      [{ value, label }] - the Leads industry type master (Residence left out)
//   GET  /mine                { employee: [...], business: [...] } - what the caller referred
//   GET  /employee/:id/photo  the photo (the referrer or a manager)
// Manager (MANAGE_REFERRALS / admin):
//   GET   /counts                              { employee: {NEW,...}, business: {NEW,...} }
//   GET   /employee?status=&q=&from=&to=       every employee referral
//   GET   /business?status=&q=&from=&to=       every business referral
//   PATCH /employee/:id  { status, note? }     NEW | CONTACTED | JOINED | NOT_SUITABLE
//   PATCH /business/:id  { status, note? }     NEW | CONTACTED | WON | LOST

const express = require("express");
const crypto = require("crypto");
const multer = require("multer");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const minioClient = require("../lib/minio");
const PERMISSIONS = require("../access/permissions");

const router = express.Router();
router.use(auth);

const JOB_ROLES = ["technician", "supervisor", "accounts", "admin", "sales", "other"];
const RELATIONS = ["friend", "relative", "colleague", "other"];
// The business type is a Leads industry type (crm_industry_types, managed in the Leads app), Residence left out.
const { loadIndustryTypes, RESIDENCE_INDUSTRY } = require("../utils/crmLeadManagement");
async function businessTypes() {
  return (await loadIndustryTypes(pool)).filter((t) => t.code !== RESIDENCE_INDUSTRY);
}
const EMPLOYEE_STATUSES = ["NEW", "CONTACTED", "JOINED", "NOT_SUITABLE"];
const BUSINESS_STATUSES = ["NEW", "CONTACTED", "WON", "LOST"];
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_EXT = { "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/webp": "webp" };
const NOT_STAFF = ["client", "temporary_worker"];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendError(res, err, what) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  console.error(`referrals: failed to ${what}:`, err);
  return res.status(500).json({ error: `Failed to ${what}` });
}

const roleOf = (req) => req.user?.role_name || req.user?.role || "";
const isAdmin = (req) => req.user?.role === "admin" || roleOf(req) === "admin";
const canManage = (req) =>
  isAdmin(req) || (Array.isArray(req.user?.permissions) && req.user.permissions.includes(PERMISSIONS.MANAGE_REFERRALS));

function needStaff(req, res, next) {
  if (!req.user?.id || NOT_STAFF.includes(roleOf(req)) || NOT_STAFF.includes(req.user?.role)) {
    return res.status(403).json({ error: "Only staff can refer" });
  }
  return next();
}
function needManager(req, res, next) {
  if (!req.user?.id || !canManage(req)) return res.status(403).json({ error: "You do not have access to this" });
  return next();
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_BYTES, files: 1, fields: 20 } });
function acceptPhoto(req, res, next) {
  upload.single("photo")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "The photo must be 5 MB or less" });
    return res.status(400).json({ error: "Send the photo in the 'photo' field" });
  });
}

// ---------- input ----------

function text(value, label, { max = 200, required = false } = {}) {
  const v = value === null || value === undefined ? "" : String(value).trim();
  if (required && !v) throw new HttpError(400, `${label} is required`);
  if (v.length > max) throw new HttpError(400, `${label} can be at most ${max} characters`);
  return v || null;
}

/** An Indian mobile / landline number: 10 digits (a leading +91 / 91 / 0 is dropped). */
function phone(value, label = "Phone number") {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length !== 10) throw new HttpError(400, `${label}: enter a 10-digit number`);
  return digits;
}

function email(value) {
  const v = text(value, "Email", { max: 160 });
  if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new HttpError(400, "Email is not valid");
  return v ? v.toLowerCase() : null;
}

function oneOf(value, list, label, { required = false } = {}) {
  const v = value === null || value === undefined ? "" : String(value).trim().toLowerCase();
  if (!v) {
    if (required) throw new HttpError(400, `Choose the ${label}`);
    return null;
  }
  if (!list.includes(v)) throw new HttpError(400, `Unknown ${label}`);
  return v;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const readDate = (v) => (typeof v === "string" && DATE_RE.test(v) ? v : null);

function listWhere(req, alias, statuses, searchCols) {
  const where = [];
  const params = [];
  const status = String(req.query.status || "").toUpperCase();
  if (status) {
    if (!statuses.includes(status)) throw new HttpError(400, "Unknown status");
    where.push(`${alias}.status = ?`);
    params.push(status);
  }
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (q) {
    where.push(`(${searchCols.map((c) => `${c} LIKE ?`).join(" OR ")})`);
    searchCols.forEach(() => params.push(`%${q}%`));
  }
  const from = readDate(req.query.from);
  const to = readDate(req.query.to);
  if (from) {
    where.push(`${alias}.created_at >= ?`);
    params.push(`${from} 00:00:00`);
  }
  if (to) {
    where.push(`${alias}.created_at < DATE_ADD(?, INTERVAL 1 DAY)`);
    params.push(to);
  }
  return { sql: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
}

// ---------- shape ----------

const EMPLOYEE_SELECT = `
  SELECT e.id, e.full_name, e.phone, e.email, e.job_role, e.job_role_other, e.experience_years, (e.photo_object_key IS NOT NULL) AS has_photo, e.city, e.relation, e.notes,
         e.status, e.status_note, DATE_FORMAT(e.handled_at, '%Y-%m-%d %H:%i:%s') AS handled_at,
         DATE_FORMAT(e.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
         e.referred_by, ru.name AS referred_by_name, rr.name AS referred_by_role,
         e.handled_by, hu.name AS handled_by_name
    FROM employee_referrals e
    JOIN users ru ON ru.id = e.referred_by
    LEFT JOIN roles rr ON rr.id = ru.role_id
    LEFT JOIN users hu ON hu.id = e.handled_by`;

const BUSINESS_SELECT = `
  SELECT b.id, b.business_name, b.business_type, b.contact_person, b.phone, b.email, b.address, b.city, b.pincode,
         b.service_needed, b.notes, b.status, b.status_note, DATE_FORMAT(b.handled_at, '%Y-%m-%d %H:%i:%s') AS handled_at,
         DATE_FORMAT(b.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
         b.referred_by, ru.name AS referred_by_name, rr.name AS referred_by_role,
         b.handled_by, hu.name AS handled_by_name
    FROM business_referrals b
    JOIN users ru ON ru.id = b.referred_by
    LEFT JOIN roles rr ON rr.id = ru.role_id
    LEFT JOIN users hu ON hu.id = b.handled_by`;

const person = (id, name, role) => (id ? { id: String(id), name, ...(role !== undefined ? { role } : {}) } : null);

function shapeEmployee(r) {
  return {
    id: r.id,
    full_name: r.full_name,
    phone: r.phone,
    email: r.email,
    job_role: r.job_role,
    job_role_other: r.job_role_other || null,
    experience_years: r.experience_years === null ? null : Number(r.experience_years),
    city: r.city,
    relation: r.relation,
    notes: r.notes,
    photo_path: Number(r.has_photo) ? `/api/referrals/employee/${encodeURIComponent(r.id)}/photo` : null,
    status: r.status,
    status_note: r.status_note,
    referred_by: person(r.referred_by, r.referred_by_name, r.referred_by_role || null),
    handled_by: person(r.handled_by, r.handled_by_name),
    handled_at: r.handled_at,
    created_at: r.created_at,
  };
}

function shapeBusiness(r, typeNames = new Map()) {
  return {
    id: r.id,
    business_name: r.business_name,
    business_type: r.business_type,
    business_type_name: r.business_type ? typeNames.get(r.business_type) || r.business_type : null,
    contact_person: r.contact_person,
    phone: r.phone,
    email: r.email,
    address: r.address,
    city: r.city,
    pincode: r.pincode,
    service_needed: r.service_needed,
    notes: r.notes,
    status: r.status,
    status_note: r.status_note,
    referred_by: person(r.referred_by, r.referred_by_name, r.referred_by_role || null),
    handled_by: person(r.handled_by, r.handled_by_name),
    handled_at: r.handled_at,
    created_at: r.created_at,
  };
}

// A phone already referred (not turned away) is not taken twice: the first referrer keeps it.
async function alreadyReferred(table, phoneNumber, closedStatus) {
  const [[row]] = await pool.query(
    `SELECT t.id, u.name, DATE_FORMAT(t.created_at, '%d %b %Y') AS day
       FROM ${table} t JOIN users u ON u.id = t.referred_by
      WHERE t.phone = ? AND t.status <> ? ORDER BY t.created_at LIMIT 1`,
    [phoneNumber, closedStatus]
  );
  return row || null;
}

// ---------- staff ----------

router.post("/employee", needStaff, acceptPhoto, async (req, res) => {
  let photoKey = null;
  try {
    const b = req.body || {};
    const fullName = text(b.full_name, "Name", { max: 120, required: true });
    const phoneNumber = phone(b.phone);
    const mail = email(b.email);
    const jobRole = oneOf(b.job_role, JOB_ROLES, "work they are looking for", { required: true });
    const jobRoleOther = jobRole === "other" ? text(b.job_role_other, "The work they are looking for", { max: 80, required: true }) : null;
    let experience = null;
    if (b.experience_years !== undefined && b.experience_years !== null && String(b.experience_years).trim() !== "") {
      experience = Number(b.experience_years);
      if (!Number.isFinite(experience) || experience < 0 || experience > 60) throw new HttpError(400, "Experience must be 0 to 60 years");
      experience = Math.round(experience * 10) / 10;
    }
    const city = text(b.city, "Area / city", { max: 120, required: true });
    const relation = oneOf(b.relation, RELATIONS, "relation");
    const notes = text(b.notes, "Notes", { max: 1000 });

    // The photo is optional.
    const file = req.file || null;
    const fileType = file ? String(file.mimetype || "").toLowerCase() : null;
    if (file && !PHOTO_EXT[fileType]) throw new HttpError(400, "The photo must be a JPG, PNG or WEBP image");
    if (file && !file.size) throw new HttpError(400, "The photo is empty");

    const dup = await alreadyReferred("employee_referrals", phoneNumber, "NOT_SUITABLE");
    if (dup) throw new HttpError(409, `This number was already referred by ${dup.name} on ${dup.day}`);

    const id = crypto.randomUUID();
    if (file) {
      photoKey = `referrals/employee/${new Date().toISOString().slice(0, 7)}/${id}.${PHOTO_EXT[fileType]}`;
      await minioClient.putObject(process.env.MINIO_BUCKET, photoKey, file.buffer, file.size, { "Content-Type": fileType });
    }
    await pool.query(
      `INSERT INTO employee_referrals
         (id, referred_by, full_name, phone, email, job_role, job_role_other, experience_years, city, relation, notes,
          photo_object_key, photo_file_type, photo_size_bytes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, req.user.id, fullName, phoneNumber, mail, jobRole, jobRoleOther, experience, city, relation, notes, photoKey, fileType, file ? file.size : null]
    );
    const [[row]] = await pool.query(`${EMPLOYEE_SELECT} WHERE e.id = ?`, [id]);
    res.status(201).json({ referral: shapeEmployee(row) });
  } catch (err) {
    if (photoKey && !res.headersSent) await minioClient.removeObject(process.env.MINIO_BUCKET, photoKey).catch(() => {});
    sendError(res, err, "save the referral");
  }
});

router.post("/business", needStaff, async (req, res) => {
  try {
    const b = req.body || {};
    const businessName = text(b.business_name, "Business name", { max: 160, required: true });
    let businessType = text(b.business_type, "Type of business", { max: 40 });
    const types = await businessTypes();
    if (businessType && !types.some((t) => t.code === businessType && t.is_active)) throw new HttpError(400, "Choose a type of business from the list");
    businessType = businessType || null;
    const contactPerson = text(b.contact_person, "Contact person", { max: 120, required: true });
    const phoneNumber = phone(b.phone);
    const mail = email(b.email);
    const address = text(b.address, "Address", { max: 500, required: true });
    const city = text(b.city, "City", { max: 120, required: true });
    const pincode = text(b.pincode, "Pincode", { max: 10 });
    if (pincode && !/^\d{6}$/.test(pincode)) throw new HttpError(400, "Pincode must be 6 digits");
    const serviceNeeded = text(b.service_needed, "What they need", { max: 300 });
    const notes = text(b.notes, "Notes", { max: 1000 });

    const dup = await alreadyReferred("business_referrals", phoneNumber, "LOST");
    if (dup) throw new HttpError(409, `This number was already referred by ${dup.name} on ${dup.day}`);

    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO business_referrals
         (id, referred_by, business_name, business_type, contact_person, phone, email, address, city, pincode, service_needed, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, req.user.id, businessName, businessType, contactPerson, phoneNumber, mail, address, city, pincode, serviceNeeded, notes]
    );
    const [[row]] = await pool.query(`${BUSINESS_SELECT} WHERE b.id = ?`, [id]);
    res.status(201).json({ referral: shapeBusiness(row, new Map(types.map((t) => [t.code, t.name]))) });
  } catch (err) {
    sendError(res, err, "save the referral");
  }
});

// The "Type of business" choices: the Leads industry type master (active types, Residence left out).
router.get("/business-types", needStaff, async (req, res) => {
  try {
    res.json((await businessTypes()).filter((t) => t.is_active).map((t) => ({ value: t.code, label: t.name })));
  } catch (err) {
    sendError(res, err, "load the business types");
  }
});

router.get("/mine", needStaff, async (req, res) => {
  try {
    const [employee] = await pool.query(`${EMPLOYEE_SELECT} WHERE e.referred_by = ? ORDER BY e.created_at DESC LIMIT 200`, [req.user.id]);
    const [business] = await pool.query(`${BUSINESS_SELECT} WHERE b.referred_by = ? ORDER BY b.created_at DESC LIMIT 200`, [req.user.id]);
    const names = new Map((await businessTypes()).map((t) => [t.code, t.name]));
    res.json({ employee: employee.map(shapeEmployee), business: business.map((r) => shapeBusiness(r, names)), can_manage: canManage(req) });
  } catch (err) {
    sendError(res, err, "load your referrals");
  }
});

router.get("/employee/:id/photo", async (req, res) => {
  try {
    if (!req.user?.id) throw new HttpError(403, "You do not have access to this");
    const [[row]] = await pool.query("SELECT referred_by, photo_object_key, photo_file_type FROM employee_referrals WHERE id = ?", [req.params.id]);
    if (!row || !row.photo_object_key || (String(row.referred_by) !== String(req.user.id) && !canManage(req))) throw new HttpError(404, "Photo not found");
    const stream = await minioClient.getObject(process.env.MINIO_BUCKET, row.photo_object_key);
    res.setHeader("Content-Type", row.photo_file_type || "image/jpeg");
    res.setHeader("Cache-Control", "private, max-age=3600");
    stream.on("error", () => (res.headersSent ? res.destroy() : res.status(500).end()));
    stream.pipe(res);
  } catch (err) {
    sendError(res, err, "load the photo");
  }
});

// ---------- manager ----------

router.get("/counts", needManager, async (req, res) => {
  try {
    const count = async (table, statuses) => {
      const [rows] = await pool.query(`SELECT status, COUNT(*) AS n FROM ${table} GROUP BY status`);
      const out = Object.fromEntries(statuses.map((s) => [s, 0]));
      for (const r of rows) out[r.status] = Number(r.n);
      return out;
    };
    res.json({
      employee: await count("employee_referrals", EMPLOYEE_STATUSES),
      business: await count("business_referrals", BUSINESS_STATUSES),
    });
  } catch (err) {
    sendError(res, err, "count the referrals");
  }
});

router.get("/employee", needManager, async (req, res) => {
  try {
    const w = listWhere(req, "e", EMPLOYEE_STATUSES, ["e.full_name", "e.phone", "e.city", "ru.name"]);
    const [rows] = await pool.query(`${EMPLOYEE_SELECT} ${w.sql} ORDER BY e.created_at DESC LIMIT 500`, w.params);
    res.json({ referrals: rows.map(shapeEmployee) });
  } catch (err) {
    sendError(res, err, "load the referrals");
  }
});

router.get("/business", needManager, async (req, res) => {
  try {
    const w = listWhere(req, "b", BUSINESS_STATUSES, ["b.business_name", "b.contact_person", "b.phone", "b.city", "ru.name"]);
    const [rows] = await pool.query(`${BUSINESS_SELECT} ${w.sql} ORDER BY b.created_at DESC LIMIT 500`, w.params);
    const names = new Map((await businessTypes()).map((t) => [t.code, t.name]));
    res.json({ referrals: rows.map((r) => shapeBusiness(r, names)) });
  } catch (err) {
    sendError(res, err, "load the referrals");
  }
});

async function setStatus(req, res, { table, alias, select, statuses, shape }) {
  try {
    const status = String(req.body?.status || "").toUpperCase();
    if (!statuses.includes(status)) throw new HttpError(400, `status must be ${statuses.join(", ")}`);
    const note = text(req.body?.note, "Note", { max: 1000 });
    const [r] = await pool.query(
      `UPDATE ${table} SET status = ?, status_note = ?, handled_by = ?, handled_at = NOW() WHERE id = ?`,
      [status, note, req.user.id, req.params.id]
    );
    if (!r.affectedRows) throw new HttpError(404, "Referral not found");
    const [[row]] = await pool.query(`${select} WHERE ${alias}.id = ?`, [req.params.id]);
    res.json({ referral: await shape(row) });
  } catch (err) {
    sendError(res, err, "update the referral");
  }
}

router.patch("/employee/:id", needManager, (req, res) =>
  setStatus(req, res, { table: "employee_referrals", alias: "e", select: EMPLOYEE_SELECT, statuses: EMPLOYEE_STATUSES, shape: shapeEmployee })
);
router.patch("/business/:id", needManager, (req, res) =>
  setStatus(req, res, { table: "business_referrals", alias: "b", select: BUSINESS_SELECT, statuses: BUSINESS_STATUSES, shape: async (row) => shapeBusiness(row, new Map((await businessTypes()).map((t) => [t.code, t.name]))) })
);

module.exports = router;
