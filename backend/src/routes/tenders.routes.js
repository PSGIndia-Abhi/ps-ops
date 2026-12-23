// Tender module (v1) - used by the staff mobile app.
//
// Flow (see migration 20261205_tenders.sql):
//   Tender Executive (TENDER_CREATE) enters a tender (DRAFT) and taps "Send to PA" -> WITH_PA.
//   The PA (TENDER_MANAGE) uploads the documents (-> PREPARING), marks it SUBMITTED, then moves it
//   to IN_REVIEW and records the result: WON / LOST (or NOT_BIDDING / CANCELLED).
//   The MD (TENDER_VIEW_ALL) sees every tender and changes nothing.
//   After sending, the tender person still sees their own tenders, read-only.
const express = require("express");
const router = express.Router();
const { v4: uuid } = require("uuid");
const multer = require("multer");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const PERMISSIONS = require("../access/permissions");
const minioClient = require("../lib/minio");
const { FINAL_STAGES, STAGE_LABEL, notifyTenderEvent } = require("../utils/tenders");

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function sendError(res, err, fallback) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  console.error(fallback, err);
  return res.status(500).json({ error: fallback });
}

// ---------------------------------------------------------------------------
// Who may do what
// ---------------------------------------------------------------------------
const hasPerm = (req, p) => req.user.role === "admin" || Boolean(req.user.permissions?.includes(p));
const canCreate = (req) => hasPerm(req, PERMISSIONS.TENDER_CREATE);
const canManage = (req) => hasPerm(req, PERMISSIONS.TENDER_MANAGE);
const canViewAll = (req) => canManage(req) || hasPerm(req, PERMISSIONS.TENDER_VIEW_ALL);
const isFinal = (stage) => FINAL_STAGES.includes(stage);

// Only real users with some tender permission get anywhere in this module.
function requireTenderUser(req, res, next) {
  if (!req.user?.id) return res.status(403).json({ error: "Not available for this account" });
  if (!canCreate(req) && !canViewAll(req)) return res.status(403).json({ error: "You do not have access to tenders" });
  next();
}

/** The SQL condition for the tenders this person may see. A draft is only its author's. */
function visibleWhere(req) {
  if (canViewAll(req)) return { sql: "(t.stage <> 'DRAFT' OR t.created_by = ?)", params: [req.user.id] };
  return { sql: "t.created_by = ?", params: [req.user.id] };
}

/** What this person may do with this tender (the app shows only these buttons). */
function permissionsFor(req, t) {
  const mine = Number(t.created_by) === Number(req.user.id);
  const draft = t.stage === "DRAFT";
  const manage = canManage(req) && !draft;
  return {
    edit: (mine && draft && canCreate(req)) || (manage && !isFinal(t.stage)),
    sendToPa: mine && draft && canCreate(req),
    deleteDraft: mine && draft,
    upload: (mine && draft && canCreate(req)) || manage,
    submit: manage && ["WITH_PA", "PREPARING"].includes(t.stage),
    changeStage: manage && !isFinal(t.stage),
  };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------
const dt = (col, as = col) => `DATE_FORMAT(t.${col}, '%Y-%m-%d %H:%i') AS ${as}`;
// Checklist items = the documents the bid needs (not the notice, receipt or award letter).
const CHECKLIST = "('TECHNICAL','FINANCIAL','EMD','OTHER')";
const TENDER_SELECT = `
  SELECT t.id, t.tender_no, t.title, t.source, t.company_id, t.organisation_name, t.description,
         t.estimated_value, t.emd_amount, t.tender_fee,
         ${dt("submission_deadline")}, ${dt("prebid_at")}, ${dt("tech_opening_at")},
         t.portal_link, t.stage, t.created_by, cu.name AS created_by_name,
         ${dt("sent_to_pa_at")}, ${dt("submitted_at")}, t.submitted_by, su.name AS submitted_by_name,
         t.bid_ack_no, t.result_value, t.result_rank, t.winner_name, t.winner_price, t.result_note,
         ${dt("closed_at")}, ${dt("created_at")}, ${dt("updated_at")},
         (SELECT COUNT(*) FROM tender_documents d WHERE d.tender_id = t.id AND d.category IN ${CHECKLIST}) AS doc_total,
         (SELECT COUNT(*) FROM tender_documents d WHERE d.tender_id = t.id AND d.category IN ${CHECKLIST}
             AND d.object_key IS NOT NULL) AS doc_ready
    FROM tenders t
    LEFT JOIN users cu ON cu.id = t.created_by
    LEFT JOIN users su ON su.id = t.submitted_by`;

const num = (v) => (v === null || v === undefined ? null : Number(v));
function shapeTender(row) {
  return {
    ...row,
    estimated_value: num(row.estimated_value),
    emd_amount: num(row.emd_amount),
    tender_fee: num(row.tender_fee),
    result_value: num(row.result_value),
    winner_price: num(row.winner_price),
    doc_total: Number(row.doc_total || 0),
    doc_ready: Number(row.doc_ready || 0),
    stage_label: STAGE_LABEL[row.stage] || row.stage,
  };
}

/** Loads a tender this person may see; 404 (never 403) so nobody learns what exists. */
async function loadVisibleTender(req, id, executor = pool) {
  const v = visibleWhere(req);
  const [[row]] = await executor.query(`${TENDER_SELECT} WHERE t.id = ? AND ${v.sql}`, [id, ...v.params]);
  if (!row) throw new HttpError(404, "Tender not found");
  return shapeTender(row);
}

async function logHistory(executor, tenderId, userId, action, { from = null, to = null, note = null } = {}) {
  await executor.query(
    "INSERT INTO tender_history (id, tender_id, user_id, action, from_stage, to_stage, note) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [uuid(), tenderId, userId, action, from, to, note ? String(note).slice(0, 2000) : null]
  );
}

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

async function actorName(req) {
  const [[u]] = await pool.query("SELECT name FROM users WHERE id = ?", [req.user.id]);
  return u?.name || null;
}

// ---------------------------------------------------------------------------
// Input checks
// ---------------------------------------------------------------------------
function text(value, max) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s ? s.slice(0, max) : null;
}
/** "YYYY-MM-DD HH:mm" (or with a T) that is a real date and time; null when empty. */
function dateTime(value, field) {
  if (value === null || value === undefined || value === "") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(value));
  if (!m) throw new HttpError(400, `${field} must be a date and time (YYYY-MM-DD HH:mm)`);
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const probe = new Date(Date.UTC(y, mo - 1, d, h, mi));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d || h > 23 || mi > 59) {
    throw new HttpError(400, `${field} is not a real date`);
  }
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:00`;
}
/** A rupee amount (commas allowed); null when empty. */
function money(value, field) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(String(value).replace(/,/g, "").trim());
  if (!Number.isFinite(n) || n < 0 || n > 9999999999999) throw new HttpError(400, `${field} must be a positive amount`);
  return Math.round(n * 100) / 100;
}
function link(value) {
  const s = text(value, 500);
  if (!s) return null;
  if (!/^https?:\/\/\S+$/i.test(s)) throw new HttpError(400, "Portal link must start with http:// or https://");
  return s;
}

/**
 * The tender's own fields from a request body. `partial` (an edit): only what was sent.
 * Returns the columns to write.
 */
async function readTenderFields(body, { partial }) {
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  const want = (k) => !partial || has(k);

  if (want("title")) {
    out.title = text(body.title, 255);
    if (!out.title) throw new HttpError(400, "Tender title is required");
  }
  if (want("tender_no")) {
    out.tender_no = text(body.tender_no, 100);
    if (!out.tender_no) throw new HttpError(400, "Tender / reference number is required");
  }
  if (want("source")) {
    const s = String(body.source || "").toUpperCase();
    if (!["GOVT", "PRIVATE"].includes(s)) throw new HttpError(400, "Source must be GOVT or PRIVATE");
    out.source = s;
  }
  if (want("company_id") || want("organisation_name")) {
    const companyId = text(body.company_id, 36);
    if (companyId) {
      const [[c]] = await pool.query("SELECT id, name FROM companies WHERE id = ?", [companyId]);
      if (!c) throw new HttpError(400, "That company was not found");
      out.company_id = c.id;
      out.organisation_name = c.name.slice(0, 255);
    } else {
      out.company_id = null;
      out.organisation_name = text(body.organisation_name, 255);
      if (!out.organisation_name) throw new HttpError(400, "Issuing organisation is required");
    }
  }
  if (want("description")) out.description = text(body.description, 5000);
  if (want("estimated_value")) out.estimated_value = money(body.estimated_value, "Estimated value");
  if (want("emd_amount")) out.emd_amount = money(body.emd_amount, "EMD amount");
  if (want("tender_fee")) out.tender_fee = money(body.tender_fee, "Tender fee");
  if (want("submission_deadline")) {
    out.submission_deadline = dateTime(body.submission_deadline, "Submission deadline");
    if (!out.submission_deadline) throw new HttpError(400, "Submission deadline is required");
  }
  if (want("prebid_at")) out.prebid_at = dateTime(body.prebid_at, "Pre-bid meeting");
  if (want("tech_opening_at")) out.tech_opening_at = dateTime(body.tech_opening_at, "Technical opening");
  if (want("portal_link")) out.portal_link = link(body.portal_link);
  return out;
}

// The documents every tender starts with; the PA can add or remove items.
const DEFAULT_CHECKLIST = [
  ["TECHNICAL", "GST certificate"],
  ["TECHNICAL", "Company PAN"],
  ["TECHNICAL", "Pest control licence"],
  ["TECHNICAL", "Experience certificate"],
  ["FINANCIAL", "Price bid (BOQ)"],
  ["EMD", "EMD payment receipt"],
];
const DOC_CATEGORIES = ["TECHNICAL", "FINANCIAL", "EMD", "NOTICE", "RECEIPT", "AWARD", "OTHER"];

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

// GET /api/tenders/me -- what this person may do in the Tender app.
router.get("/me", auth, requireTenderUser, (req, res) => {
  res.json({ canCreate: canCreate(req), canManage: canManage(req), canViewAll: canViewAll(req) });
});

// GET /api/tenders/organisations?q= -- companies to pick the issuing organisation from.
router.get("/organisations", auth, requireTenderUser, async (req, res) => {
  try {
    const q = text(req.query.q, 100);
    const [rows] = await pool.query(
      `SELECT id, name FROM companies
        WHERE (is_active IS NULL OR is_active = 1) ${q ? "AND name LIKE ?" : ""}
        ORDER BY name ASC LIMIT 20`,
      q ? [`%${q}%`] : []
    );
    res.json(rows);
  } catch (err) {
    sendError(res, err, "Failed to load organisations");
  }
});

// GET /api/tenders/dashboard -- the Home screen: counts by stage, deadlines, recent activity.
router.get("/dashboard", auth, requireTenderUser, async (req, res) => {
  try {
    const v = visibleWhere(req);
    const [stageRows] = await pool.query(`SELECT t.stage, COUNT(*) AS n FROM tenders t WHERE ${v.sql} GROUP BY t.stage`, v.params);
    const byStage = {};
    for (const r of stageRows) byStage[r.stage] = Number(r.n);

    const [[totals]] = await pool.query(
      `SELECT
         SUM(t.stage IN ('WITH_PA','PREPARING') AND t.submission_deadline >= NOW()
             AND t.submission_deadline < NOW() + INTERVAL 7 DAY) AS due_week,
         SUM(t.stage IN ('WITH_PA','PREPARING') AND t.submission_deadline < NOW()) AS missed,
         COALESCE(SUM(CASE WHEN t.stage = 'WON' THEN t.result_value END), 0) AS won_value
         FROM tenders t WHERE ${v.sql}`,
      v.params
    );

    // Not submitted yet, closing soonest first (a draft only shows to its author).
    const [upcoming] = await pool.query(
      `${TENDER_SELECT}
        WHERE ${v.sql} AND t.stage IN ('DRAFT','WITH_PA','PREPARING') AND t.submission_deadline >= NOW() - INTERVAL 1 DAY
        ORDER BY t.submission_deadline ASC LIMIT 5`,
      v.params
    );

    const [activity] = await pool.query(
      `SELECT h.id, h.action, h.from_stage, h.to_stage, h.note,
              DATE_FORMAT(h.created_at, '%Y-%m-%d %H:%i') AS created_at,
              t.id AS tender_id, t.title AS tender_title, u.name AS user_name
         FROM tender_history h
         JOIN tenders t ON t.id = h.tender_id
         LEFT JOIN users u ON u.id = h.user_id
        WHERE ${v.sql} AND h.action IN ('SENT_TO_PA','SUBMITTED','STAGE','CREATED')
        ORDER BY h.created_at DESC LIMIT 8`,
      v.params
    );

    const won = byStage.WON || 0;
    const lost = byStage.LOST || 0;
    res.json({
      byStage,
      active: ["WITH_PA", "PREPARING", "SUBMITTED", "IN_REVIEW"].reduce((s, k) => s + (byStage[k] || 0), 0),
      drafts: byStage.DRAFT || 0,
      dueThisWeek: Number(totals.due_week || 0),
      missed: Number(totals.missed || 0),
      inReview: (byStage.SUBMITTED || 0) + (byStage.IN_REVIEW || 0),
      won,
      lost,
      winRate: won + lost > 0 ? Math.round((won / (won + lost)) * 100) : null,
      wonValue: Number(totals.won_value || 0),
      upcoming: upcoming.map(shapeTender),
      activity: activity.map((a) => ({ ...a, to_stage_label: a.to_stage ? STAGE_LABEL[a.to_stage] || a.to_stage : null })),
    });
  } catch (err) {
    sendError(res, err, "Failed to load the tender dashboard");
  }
});

// GET /api/tenders?stage=WITH_PA|active|closed&q= -- the list.
router.get("/", auth, requireTenderUser, async (req, res) => {
  try {
    const v = visibleWhere(req);
    const where = [v.sql];
    const params = [...v.params];
    const stage = String(req.query.stage || "").toUpperCase();
    if (stage === "ACTIVE") where.push("t.stage IN ('DRAFT','WITH_PA','PREPARING','SUBMITTED','IN_REVIEW')");
    else if (stage === "CLOSED") where.push("t.stage IN ('WON','LOST','NOT_BIDDING','CANCELLED')");
    else if (STAGE_LABEL[stage]) {
      where.push("t.stage = ?");
      params.push(stage);
    }
    const q = text(req.query.q, 100);
    if (q) {
      where.push("(t.title LIKE ? OR t.tender_no LIKE ? OR t.organisation_name LIKE ?)");
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    const [rows] = await pool.query(
      `${TENDER_SELECT} WHERE ${where.join(" AND ")}
        ORDER BY (t.stage IN ('WON','LOST','NOT_BIDDING','CANCELLED')) ASC,
                 CASE WHEN t.stage IN ('WON','LOST','NOT_BIDDING','CANCELLED') THEN NULL ELSE t.submission_deadline END ASC,
                 t.updated_at DESC
        LIMIT 300`,
      params
    );
    res.json(rows.map(shapeTender));
  } catch (err) {
    sendError(res, err, "Failed to load tenders");
  }
});

// POST /api/tenders -- the tender person enters a tender (saved as a draft).
router.post("/", auth, requireTenderUser, async (req, res) => {
  try {
    if (!canCreate(req)) throw new HttpError(403, "Only the tender person can add tenders");
    const fields = await readTenderFields(req.body || {}, { partial: false });
    const id = uuid();
    await inTransaction(async (conn) => {
      const cols = Object.keys(fields);
      await conn.query(
        `INSERT INTO tenders (id, stage, created_by, ${cols.join(", ")}) VALUES (?, 'DRAFT', ?, ${cols.map(() => "?").join(", ")})`,
        [id, req.user.id, ...cols.map((c) => fields[c])]
      );
      let order = 0;
      for (const [category, label] of DEFAULT_CHECKLIST) {
        await conn.query("INSERT INTO tender_documents (id, tender_id, category, label, sort_order) VALUES (?, ?, ?, ?, ?)", [
          uuid(),
          id,
          category,
          label,
          (order += 10),
        ]);
      }
      await logHistory(conn, id, req.user.id, "CREATED", { to: "DRAFT" });
    });
    res.status(201).json(await loadVisibleTender(req, id));
  } catch (err) {
    sendError(res, err, "Failed to add tender");
  }
});

// GET /api/tenders/:id -- detail: the tender, its documents, its history, what I may do.
router.get("/:id", auth, requireTenderUser, async (req, res) => {
  try {
    const tender = await loadVisibleTender(req, req.params.id);
    const [documents] = await pool.query(
      `SELECT d.id, d.category, d.label, d.sort_order, d.file_name, d.file_type, d.file_size,
              d.object_key IS NOT NULL AS has_file, d.uploaded_by, u.name AS uploaded_by_name,
              DATE_FORMAT(d.uploaded_at, '%Y-%m-%d %H:%i') AS uploaded_at
         FROM tender_documents d LEFT JOIN users u ON u.id = d.uploaded_by
        WHERE d.tender_id = ? ORDER BY d.sort_order ASC, d.created_at ASC`,
      [tender.id]
    );
    const [history] = await pool.query(
      `SELECT h.id, h.action, h.from_stage, h.to_stage, h.note, u.name AS user_name,
              DATE_FORMAT(h.created_at, '%Y-%m-%d %H:%i') AS created_at
         FROM tender_history h LEFT JOIN users u ON u.id = h.user_id
        WHERE h.tender_id = ? ORDER BY h.created_at DESC, h.id DESC`,
      [tender.id]
    );
    res.json({
      ...tender,
      documents: documents.map((d) => ({ ...d, has_file: Boolean(d.has_file) })),
      history: history.map((h) => ({ ...h, to_stage_label: h.to_stage ? STAGE_LABEL[h.to_stage] || h.to_stage : null })),
      can: permissionsFor(req, tender),
    });
  } catch (err) {
    sendError(res, err, "Failed to load tender");
  }
});

// PATCH /api/tenders/:id -- edit: the author while it is a draft; the PA until it is closed.
router.patch("/:id", auth, requireTenderUser, async (req, res) => {
  try {
    const tender = await loadVisibleTender(req, req.params.id);
    if (!permissionsFor(req, tender).edit) throw new HttpError(403, "You cannot edit this tender");
    const fields = await readTenderFields(req.body || {}, { partial: true });
    const cols = Object.keys(fields);
    if (!cols.length) throw new HttpError(400, "Nothing to change");
    const deadlineMoved = fields.submission_deadline && `${fields.submission_deadline}`.slice(0, 16) !== tender.submission_deadline;
    await inTransaction(async (conn) => {
      await conn.query(
        `UPDATE tenders SET ${cols.map((c) => `${c} = ?`).join(", ")}
           ${deadlineMoved ? ", alert_3d_sent_at = NULL, alert_1d_sent_at = NULL" : ""}
         WHERE id = ?`,
        [...cols.map((c) => fields[c]), tender.id]
      );
      await logHistory(conn, tender.id, req.user.id, "EDITED", {
        note: deadlineMoved ? `Deadline changed to ${fields.submission_deadline.slice(0, 16)}` : null,
      });
    });
    res.json(await loadVisibleTender(req, tender.id));
  } catch (err) {
    sendError(res, err, "Failed to update tender");
  }
});

// DELETE /api/tenders/:id -- the author may throw away a draft that was never sent.
router.delete("/:id", auth, requireTenderUser, async (req, res) => {
  try {
    const tender = await loadVisibleTender(req, req.params.id);
    if (!permissionsFor(req, tender).deleteDraft) throw new HttpError(403, "Only an unsent draft can be deleted, by its author");
    const [files] = await pool.query("SELECT object_key FROM tender_documents WHERE tender_id = ? AND object_key IS NOT NULL", [tender.id]);
    await pool.query("DELETE FROM tenders WHERE id = ? AND stage = 'DRAFT'", [tender.id]);
    for (const f of files) minioClient.removeObject(process.env.MINIO_BUCKET, f.object_key).catch(() => {});
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, "Failed to delete tender");
  }
});

// POST /api/tenders/:id/send-to-pa -- the tender person hands it over; the PA and MD are told.
router.post("/:id/send-to-pa", auth, requireTenderUser, async (req, res) => {
  try {
    const tender = await loadVisibleTender(req, req.params.id);
    if (!permissionsFor(req, tender).sendToPa) throw new HttpError(403, "This tender cannot be sent");
    // Description / scope is optional (the app no longer asks for it).
    await inTransaction(async (conn) => {
      const [r] = await conn.query("UPDATE tenders SET stage = 'WITH_PA', sent_to_pa_at = NOW() WHERE id = ? AND stage = 'DRAFT'", [
        tender.id,
      ]);
      if (!r.affectedRows) throw new HttpError(409, "This tender was already sent");
      await logHistory(conn, tender.id, req.user.id, "SENT_TO_PA", { from: "DRAFT", to: "WITH_PA" });
    });
    const fresh = await loadVisibleTender(req, tender.id);
    notifyTenderEvent("SENT_TO_PA", fresh, { actorId: req.user.id, actorName: await actorName(req) });
    res.json(fresh);
  } catch (err) {
    sendError(res, err, "Failed to send tender to the PA");
  }
});

// ---------------------------------------------------------------------------
// Documents -- files in MinIO (same bucket as task attachments); rows are the checklist.
// ---------------------------------------------------------------------------
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: 1 } });
const INLINE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"]);

// Checks the tender and the right to upload BEFORE the file is read.
async function precheckUpload(req, res, next) {
  try {
    req.tender = await loadVisibleTender(req, req.params.id);
    if (!permissionsFor(req, req.tender).upload) throw new HttpError(403, "You cannot change documents on this tender");
    next();
  } catch (err) {
    sendError(res, err, "Failed to check tender");
  }
}
function acceptFile(req, res, next) {
  upload.single("file")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "File is too large (max 15 MB)" });
    return res.status(400).json({ error: "Invalid upload. Send one file in the 'file' field." });
  });
}

/** The PA's first upload on a tender that just arrived moves it to Preparing. */
async function startPreparing(conn, req, tender) {
  if (tender.stage !== "WITH_PA" || !canManage(req)) return false;
  const [r] = await conn.query("UPDATE tenders SET stage = 'PREPARING' WHERE id = ? AND stage = 'WITH_PA'", [tender.id]);
  if (r.affectedRows) await logHistory(conn, tender.id, req.user.id, "STAGE", { from: "WITH_PA", to: "PREPARING" });
  return Boolean(r.affectedRows);
}

// POST /api/tenders/:id/checklist {label, category} -- adds a checklist item (no file yet).
router.post("/:id/checklist", auth, requireTenderUser, precheckUpload, async (req, res) => {
  try {
    const label = text(req.body?.label, 150);
    if (!label) throw new HttpError(400, "Document name is required");
    const category = String(req.body?.category || "OTHER").toUpperCase();
    if (!["TECHNICAL", "FINANCIAL", "EMD", "OTHER"].includes(category)) throw new HttpError(400, "Unknown document type");
    const [[{ next_order }]] = await pool.query(
      "SELECT COALESCE(MAX(sort_order), 0) + 10 AS next_order FROM tender_documents WHERE tender_id = ?",
      [req.tender.id]
    );
    const id = uuid();
    await pool.query("INSERT INTO tender_documents (id, tender_id, category, label, sort_order) VALUES (?, ?, ?, ?, ?)", [
      id,
      req.tender.id,
      category,
      label,
      next_order,
    ]);
    res.status(201).json({ id, category, label, has_file: false });
  } catch (err) {
    sendError(res, err, "Failed to add document");
  }
});

// POST /api/tenders/:id/documents -- multipart: "file", plus either "documentId" (fills that
// checklist item, replacing any earlier file) or "category" + "label" (a new document).
router.post("/:id/documents", auth, requireTenderUser, precheckUpload, acceptFile, async (req, res) => {
  const tender = req.tender;
  let objectKey = null;
  let oldKey = null;
  try {
    if (!req.file) throw new HttpError(400, "file is required");
    const fileName = Buffer.from(req.file.originalname, "latin1").toString("utf8").slice(0, 255);
    const rawExt = (fileName.split(".").pop() || "").toLowerCase();
    const ext = /^[a-z0-9]{1,10}$/.test(rawExt) ? rawExt : "bin";
    const fileType = (req.file.mimetype || "application/octet-stream").slice(0, 100);

    let doc = null;
    const documentId = text(req.body?.documentId, 36);
    if (documentId) {
      [[doc]] = await pool.query("SELECT id, label, object_key FROM tender_documents WHERE id = ? AND tender_id = ?", [
        documentId,
        tender.id,
      ]);
      if (!doc) throw new HttpError(404, "Document not found");
      oldKey = doc.object_key;
    }
    const category = String(req.body?.category || "OTHER").toUpperCase();
    if (!doc && !DOC_CATEGORIES.includes(category)) throw new HttpError(400, "Unknown document type");
    // The tender person may only attach the tender notice to their draft.
    if (!canManage(req) && (doc || category !== "NOTICE")) throw new HttpError(403, "You can only attach the tender notice");
    const label = doc ? doc.label : text(req.body?.label, 150) || fileName.slice(0, 150);

    objectKey = `tenders/${tender.id}/${uuid()}.${ext}`;
    if (!(await minioClient.bucketExists(process.env.MINIO_BUCKET))) {
      await minioClient.makeBucket(process.env.MINIO_BUCKET, process.env.MINIO_REGION || "us-east-1");
    }
    await minioClient.putObject(process.env.MINIO_BUCKET, objectKey, req.file.buffer, req.file.buffer.length, {
      "Content-Type": fileType,
    });

    const id = doc ? doc.id : uuid();
    await inTransaction(async (conn) => {
      if (doc) {
        await conn.query(
          `UPDATE tender_documents SET object_key = ?, file_name = ?, file_type = ?, file_size = ?, uploaded_by = ?, uploaded_at = NOW()
            WHERE id = ?`,
          [objectKey, fileName, fileType, req.file.buffer.length, req.user.id, id]
        );
      } else {
        const [[{ next_order }]] = await conn.query(
          "SELECT COALESCE(MAX(sort_order), 0) + 10 AS next_order FROM tender_documents WHERE tender_id = ?",
          [tender.id]
        );
        await conn.query(
          `INSERT INTO tender_documents (id, tender_id, category, label, sort_order, object_key, file_name, file_type, file_size, uploaded_by, uploaded_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
          [id, tender.id, category, label, next_order, objectKey, fileName, fileType, req.file.buffer.length, req.user.id]
        );
      }
      await logHistory(conn, tender.id, req.user.id, "UPLOADED", { note: label });
      await startPreparing(conn, req, tender);
    });
    if (oldKey) minioClient.removeObject(process.env.MINIO_BUCKET, oldKey).catch(() => {});
    res.status(201).json({ id, label, file_name: fileName, has_file: true });
  } catch (err) {
    if (objectKey) minioClient.removeObject(process.env.MINIO_BUCKET, objectKey).catch(() => {});
    sendError(res, err, "Failed to upload document");
  }
});

// GET /api/tenders/:id/documents/:docId/file -- streams the file (anyone who can see the tender).
router.get("/:id/documents/:docId/file", auth, requireTenderUser, async (req, res) => {
  try {
    const tender = await loadVisibleTender(req, req.params.id);
    const [[doc]] = await pool.query(
      "SELECT object_key, file_type, file_name FROM tender_documents WHERE id = ? AND tender_id = ? AND object_key IS NOT NULL",
      [req.params.docId, tender.id]
    );
    if (!doc) throw new HttpError(404, "File not found");
    const stream = await minioClient.getObject(process.env.MINIO_BUCKET, doc.object_key);
    const inline = INLINE_TYPES.has(doc.file_type);
    res.setHeader("Content-Type", inline ? doc.file_type : "application/octet-stream");
    res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(doc.file_name || "file")}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    stream.on("error", (err) => {
      console.error("Tender document stream failed:", err.message);
      res.destroy(err);
    });
    stream.pipe(res);
  } catch (err) {
    sendError(res, err, "Failed to load document");
  }
});

// DELETE /api/tenders/:id/documents/:docId -- removes the item and its file.
router.delete("/:id/documents/:docId", auth, requireTenderUser, precheckUpload, async (req, res) => {
  try {
    const [[doc]] = await pool.query("SELECT id, label, category, object_key FROM tender_documents WHERE id = ? AND tender_id = ?", [
      req.params.docId,
      req.tender.id,
    ]);
    if (!doc) throw new HttpError(404, "Document not found");
    if (!canManage(req) && doc.category !== "NOTICE") throw new HttpError(403, "You can only remove the tender notice");
    await inTransaction(async (conn) => {
      await conn.query("DELETE FROM tender_documents WHERE id = ?", [doc.id]);
      await logHistory(conn, req.tender.id, req.user.id, "REMOVED", { note: doc.label });
    });
    if (doc.object_key) minioClient.removeObject(process.env.MINIO_BUCKET, doc.object_key).catch(() => {});
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, "Failed to remove document");
  }
});

// ---------------------------------------------------------------------------
// Submit and stages (the PA)
// ---------------------------------------------------------------------------

// POST /api/tenders/:id/submit {submitted_at?, bid_ack_no?} -- needs the portal receipt uploaded
// first (a RECEIPT document).
router.post("/:id/submit", auth, requireTenderUser, async (req, res) => {
  try {
    const tender = await loadVisibleTender(req, req.params.id);
    if (!permissionsFor(req, tender).submit) throw new HttpError(403, "This tender cannot be marked submitted now");
    const [[receipt]] = await pool.query(
      "SELECT id FROM tender_documents WHERE tender_id = ? AND category = 'RECEIPT' AND object_key IS NOT NULL LIMIT 1",
      [tender.id]
    );
    if (!receipt) throw new HttpError(400, "Upload the portal submission receipt first");
    const submittedAt = dateTime(req.body?.submitted_at, "Submitted on");
    const bidAckNo = text(req.body?.bid_ack_no, 100);
    await inTransaction(async (conn) => {
      const [r] = await conn.query(
        `UPDATE tenders SET stage = 'SUBMITTED', submitted_at = COALESCE(?, NOW()), submitted_by = ?, bid_ack_no = ?
          WHERE id = ? AND stage IN ('WITH_PA','PREPARING')`,
        [submittedAt, req.user.id, bidAckNo, tender.id]
      );
      if (!r.affectedRows) throw new HttpError(409, "This tender changed meanwhile - reload it");
      await logHistory(conn, tender.id, req.user.id, "SUBMITTED", {
        from: tender.stage,
        to: "SUBMITTED",
        note: bidAckNo ? `Bid no. ${bidAckNo}` : null,
      });
    });
    const fresh = await loadVisibleTender(req, tender.id);
    notifyTenderEvent("SUBMITTED", fresh, { actorId: req.user.id, actorName: await actorName(req), extra: { bidAckNo } });
    res.json(fresh);
  } catch (err) {
    sendError(res, err, "Failed to mark tender submitted");
  }
});

// Where a tender may go from each stage by "Change Stage" (Submitted has its own route above).
const NEXT_STAGES = {
  WITH_PA: ["PREPARING", "NOT_BIDDING", "CANCELLED"],
  PREPARING: ["NOT_BIDDING", "CANCELLED"],
  SUBMITTED: ["IN_REVIEW", "WON", "LOST", "CANCELLED"],
  IN_REVIEW: ["WON", "LOST", "CANCELLED"],
};

// POST /api/tenders/:id/stage {stage, note?, result_value?, result_rank?, winner_name?, winner_price?}
router.post("/:id/stage", auth, requireTenderUser, async (req, res) => {
  try {
    const tender = await loadVisibleTender(req, req.params.id);
    if (!permissionsFor(req, tender).changeStage) throw new HttpError(403, "You cannot change this tender's stage");
    const to = String(req.body?.stage || "").toUpperCase();
    if (!(NEXT_STAGES[tender.stage] || []).includes(to)) {
      throw new HttpError(400, `A tender in ${STAGE_LABEL[tender.stage]} cannot move to ${STAGE_LABEL[to] || to}`);
    }
    const note = text(req.body?.note, 2000);
    if (["NOT_BIDDING", "CANCELLED"].includes(to) && !note) throw new HttpError(400, "Please give the reason");

    const set = { stage: to };
    if (to === "WON") {
      set.result_value = money(req.body?.result_value, "Order value");
      set.result_rank = text(req.body?.result_rank, 20);
    }
    if (to === "LOST") {
      set.result_rank = text(req.body?.result_rank, 20);
      set.winner_name = text(req.body?.winner_name, 255);
      set.winner_price = money(req.body?.winner_price, "Winner's price");
    }
    if (isFinal(to)) set.result_note = note;
    const cols = Object.keys(set);
    await inTransaction(async (conn) => {
      const [r] = await conn.query(
        `UPDATE tenders SET ${cols.map((c) => `${c} = ?`).join(", ")}${isFinal(to) ? ", closed_at = NOW()" : ""}
          WHERE id = ? AND stage = ?`,
        [...cols.map((c) => set[c]), tender.id, tender.stage]
      );
      if (!r.affectedRows) throw new HttpError(409, "This tender changed meanwhile - reload it");
      await logHistory(conn, tender.id, req.user.id, "STAGE", { from: tender.stage, to, note });
    });
    const fresh = await loadVisibleTender(req, tender.id);
    notifyTenderEvent("STAGE_CHANGED", fresh, { actorId: req.user.id, actorName: await actorName(req), extra: { note } });
    res.json(fresh);
  } catch (err) {
    sendError(res, err, "Failed to change stage");
  }
});

module.exports = router;
