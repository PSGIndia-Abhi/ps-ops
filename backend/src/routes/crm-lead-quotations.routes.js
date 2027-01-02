const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const {
  uuid, logLeadHistory, nextQuotationNumber, hasPerm, isLeadHead, isConvertedLead, resolveVisibleUserIds, isOwnLead, isHiddenSalesOwnLead,
  findLeadAssignee, isValidDate, discountLimitProblem, leadCustomerCompanyId, activeCompanyId, readGstNumber, leadTemperatures,
} = require("../utils/crmLeadManagement");
const { notifyLead } = require("../utils/crmLeadNotifications");
const multer = require("multer");
const minioClient = require("../lib/minio");
const { normalizeQuotationContent, renderQuotationPdf, QuotationInputError } = require("../utils/crmQuotationDocument");
const { MAX_SIGNATURE_BYTES, signatureImageType, streamToBuffer, findSignature, loadSignatureImage } = require("../utils/userSignature");
const { buildQuotationEmail, buildAcceptanceEmail, buildInfoRequestEmail, verifyQuotationLink, PROFILE_URL } = require("../utils/quotationEmail");
const { quotationAcceptUrl, verifyAcceptLink, quotationInfoUrl, verifyInfoLink } = require("../utils/quotationAccept");
const { Readable } = require("stream");
const { calculatePrice, discountLimitPct, loadPricingSettings, loadServiceRates, pricingMasterOn, PricingInputError } = require("../utils/crmPricing");
const { sendQuotationEmail } = require("../utils/mailer");
// The service agreement made and emailed by itself once a quotation is accepted online.
const { sendAgreementForAcceptedQuotation } = require("./crm-lead-agreements.routes");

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
function optionalText(value, max) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (max && trimmed.length > max) return false;
  return trimmed || null;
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

const TERMINAL_STAGES = ["WON", "CONVERTED", "NOT_GENUINE", "LOST", "CANCELLED"];
// A new quotation moves the lead to QUOTATION_SENT - except a lead that is already a customer, which stays one.
const LEAD_TO_QUOTATION_SENT_SQL =
  "UPDATE crm_leads SET pipeline_stage = IF(pipeline_stage IN ('WON', 'CONVERTED'), pipeline_stage, 'QUOTATION_SENT'), row_version = row_version + 1 WHERE id = ?";
// Still with the telecaller (null = a lead from before pipeline stages existed).
const UNVERIFIED_STAGES = [null, "NEW", "TO_CALL", "NEED_MORE_INFO"];

// Same mysql2 timezone-shift gotcha as everywhere else in this codebase --
// DATETIME columns are always read back as plain strings, never raw Date objects.
const QUOTATION_COLUMNS = `
  id, lead_id, quotation_number, total_amount, status, pdf_object_key,
  DATE_FORMAT(sent_at, '%Y-%m-%d %H:%i:%s') AS sent_at,
  DATE_FORMAT(responded_at, '%Y-%m-%d %H:%i:%s') AS responded_at,
  DATE_FORMAT(accepted_at, '%Y-%m-%d %H:%i:%s') AS accepted_at, accepted_name, accepted_designation,
  DATE_FORMAT(info_requested_at, '%Y-%m-%d %H:%i:%s') AS info_requested_at, info_request_name, info_request_message,
  created_by, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
`;

// Who a quotation is for when it carries no name of its own (an uploaded PDF).
const leadClientName = (lead) => lead.company_name || lead.customer_name || "Customer";

// The file a quotation PDF downloads as: CLIENTNAME_PROPOSAL_YEAR.pdf, e.g.
// ABC_Foods_Pvt_Ltd_PROPOSAL_2026.pdf (the year the quotation was made).
function proposalFileName(clientName, createdAt) {
  const name = String(clientName || "Customer").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "Customer";
  const year = /^\d{4}/.test(String(createdAt || "")) ? String(createdAt).slice(0, 4) : String(new Date().getFullYear());
  return `${name}_PROPOSAL_${year}.pdf`;
}

async function loadVisibleLead(req, leadId) {
  const [[lead]] = await pool.query("SELECT * FROM crm_leads WHERE id = ? AND lead_type = 'commercial'", [leadId]);
  if (!lead) throw new HttpError(404, "Lead not found");
  const visibleIds = await resolveVisibleUserIds(pool, req);
  if (visibleIds !== null && !isOwnLead(lead, req.user.id) && !visibleIds.some((id) => isOwnLead(lead, id))) {
    throw new HttpError(404, "Lead not found");
  }
  // A sales executive's own lead stays with them and lead managers.
  if (await isHiddenSalesOwnLead(pool, req, lead)) throw new HttpError(404, "Lead not found");
  return lead;
}
function canManageLead(req, lead) {
  return req.user.role === "admin" || isOwnLead(lead, req.user.id) || hasPerm(req, "MANAGE_LEADS");
}

// ---------------------------------------------------------------------------
// Quotation -- a narrow, lead-scoped record (not a general invoicing/quotation
// module -- none exists in this codebase to reuse). POST creates it already
// SENT: the API has no separate draft/send step, matching the endpoint list
// this was scoped against.
//
// Two ways to send one:
//   - JSON line items ({ items: [{ description, quantity, unitPrice }] }) --
//     the total is worked out from them.
//   - multipart/form-data with the quotation as a PDF: "file" (PDF, max 10 MB),
//     "totalAmount", optional "notes". The file goes to MinIO (same bucket as
//     every other upload) and its key into pdf_object_key; there are no line
//     items, the PDF is the quotation.
// ---------------------------------------------------------------------------
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const pdfUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PDF_BYTES, files: 1 } });

// Checks the lead and the caller's rights BEFORE any upload body is read.
async function precheckQuotationWrite(req, res, next) {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    if (isConvertedLead(lead)) {
      // A customer can still get a (revised) quotation, but only from the heads of sales.
      if (!isLeadHead(req)) {
        throw new HttpError(403, "Only a sales manager, the Managing Director or the Personal Assistant can create a quotation for a converted lead");
      }
    } else {
      if (!canManageLead(req, lead)) throw new HttpError(403, "You cannot create a quotation for this lead");
      if (TERMINAL_STAGES.includes(lead.pipeline_stage)) {
        throw new HttpError(400, `Cannot create a quotation for a lead that is ${lead.pipeline_stage}`);
      }
      // Cold: closing too far away, or not closed in time. A new closing date opens it again.
      if ((await leadTemperatures(pool, [lead.id])).get(lead.id)?.lead_temperature === "COLD") {
        throw new HttpError(409, "This lead is Cold. Give a nearer expected closing date first, then make the quotation.");
      }
    }
    req.lead = lead;
    next();
  } catch (err) {
    sendError(res, err, "Failed to create quotation");
  }
}

// multer only reads multipart bodies; a JSON request passes straight through.
function acceptPdf(req, res, next) {
  pdfUpload.single("file")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "File is too large (max 10 MB)" });
    return res.status(400).json({ error: "Invalid upload. Send one PDF in the 'file' field." });
  });
}

async function createPdfQuotation(req, res) {
  const lead = req.lead;
  let objectKey = null;
  try {
    if (!req.file) throw new HttpError(400, "file is required");
    // Trust the content, not the label: a real PDF starts with "%PDF-".
    const isPdf = req.file.mimetype === "application/pdf" && req.file.buffer.subarray(0, 5).toString("latin1") === "%PDF-";
    if (!isPdf) throw new HttpError(400, "The quotation must be a PDF file");

    const totalAmount = Number(req.body?.totalAmount);
    if (!Number.isFinite(totalAmount) || totalAmount <= 0 || totalAmount > 99999999) {
      throw new HttpError(400, "A valid totalAmount is required");
    }
    const notes = optionalText(req.body?.notes, 300);
    if (notes === false) throw new HttpError(400, "notes is too long (max 300 characters)");

    const quotationId = uuid();
    objectKey = `crm-quotations/${lead.id}/${quotationId}.pdf`;
    // Same lazy bucket creation the other uploads already do.
    if (!(await minioClient.bucketExists(process.env.MINIO_BUCKET))) {
      await minioClient.makeBucket(process.env.MINIO_BUCKET, process.env.MINIO_REGION || "us-east-1");
    }
    await minioClient.putObject(process.env.MINIO_BUCKET, objectKey, req.file.buffer, req.file.buffer.length, { "Content-Type": "application/pdf" });

    await inTransaction(async (conn) => {
      const quotationNumber = await nextQuotationNumber(conn);
      await conn.query(
        `INSERT INTO crm_lead_quotations (id, lead_id, quotation_number, total_amount, status, pdf_object_key, sent_at, created_by)
         VALUES (?, ?, ?, ?, 'SENT', ?, NOW(), ?)`,
        [quotationId, lead.id, quotationNumber, totalAmount, objectKey, req.user.id]
      );
      await conn.query(LEAD_TO_QUOTATION_SENT_SQL, [lead.id]);
      await logLeadHistory(conn, lead.id, "QUOTATION_SENT", {
        note: `${quotationNumber} for Rs. ${totalAmount} (PDF)${notes ? `: ${notes}` : ""}`.slice(0, 500),
        changedBy: req.user.id,
      });
    });

    const [[quotation]] = await pool.query(`SELECT ${QUOTATION_COLUMNS} FROM crm_lead_quotations WHERE id = ?`, [quotationId]);
    notifyLead(lead.id, "QUOTATION_SENT", { actorId: req.user.id, extra: { reason: quotation.quotation_number } });
    res.status(201).json({ ...quotation, total_amount: Number(quotation.total_amount), items: [] });
  } catch (err) {
    // DB failed after the file was stored: don't leave an orphan file behind.
    if (objectKey) minioClient.removeObject(process.env.MINIO_BUCKET, objectKey).catch(() => {});
    sendError(res, err, "Failed to create quotation");
  }
}

router.post("/leads/:id/quotations", auth, requirePermission("CRM_VIEW_LEAD"), precheckQuotationWrite, acceptPdf, async (req, res) => {
  if (req.file || req.is("multipart/form-data")) return createPdfQuotation(req, res);
  try {
    const lead = req.lead;

    const body = req.body || {};
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) throw new HttpError(400, "At least one item is required");
    const cleanItems = [];
    for (const raw of items) {
      const description = optionalText(raw?.description, 255);
      if (!description) throw new HttpError(400, "Each item needs a description");
      const quantity = raw?.quantity === undefined ? 1 : Number(raw.quantity);
      if (!Number.isInteger(quantity) || quantity < 1) throw new HttpError(400, "Each item's quantity must be a whole number of at least 1");
      const unitPrice = Number(raw?.unitPrice);
      if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new HttpError(400, "Each item needs a valid unitPrice");
      cleanItems.push({ description, quantity, unitPrice });
    }
    const totalAmount = cleanItems.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
    if (totalAmount <= 0) throw new HttpError(400, "The quotation total must be greater than 0");

    const quotationId = uuid();
    await inTransaction(async (conn) => {
      const quotationNumber = await nextQuotationNumber(conn);
      await conn.query(
        `INSERT INTO crm_lead_quotations (id, lead_id, quotation_number, total_amount, status, sent_at, created_by)
         VALUES (?, ?, ?, ?, 'SENT', NOW(), ?)`,
        [quotationId, lead.id, quotationNumber, totalAmount, req.user.id]
      );
      for (const item of cleanItems) {
        await conn.query(
          `INSERT INTO crm_lead_quotation_items (id, quotation_id, description, quantity, unit_price) VALUES (?, ?, ?, ?, ?)`,
          [uuid(), quotationId, item.description, item.quantity, item.unitPrice]
        );
      }
      await conn.query(LEAD_TO_QUOTATION_SENT_SQL, [lead.id]);
      await logLeadHistory(conn, lead.id, "QUOTATION_SENT", { note: `${quotationNumber} for Rs. ${totalAmount}`, changedBy: req.user.id });
    });

    const [[quotation]] = await pool.query(`SELECT ${QUOTATION_COLUMNS} FROM crm_lead_quotations WHERE id = ?`, [quotationId]);
    const [lineItems] = await pool.query("SELECT id, description, quantity, unit_price FROM crm_lead_quotation_items WHERE quotation_id = ?", [quotationId]);
    notifyLead(lead.id, "QUOTATION_SENT", { actorId: req.user.id, extra: { reason: quotation.quotation_number } });
    res.status(201).json({ ...quotation, total_amount: Number(quotation.total_amount), items: lineItems.map((i) => ({ ...i, unit_price: Number(i.unit_price) })) });
  } catch (err) {
    sendError(res, err, "Failed to create quotation");
  }
});

// ---------------------------------------------------------------------------
// Quotations built from the quotation master (the web / app quotation builder).
// The body is the quotation's content -- customer block, subject, services with
// their treatment rows and prices, pricing mode, clauses; see
// utils/crmQuotationDocument.js for the exact shape and limits.
//
// POST /api/crm/leads/:id/quotations/preview  -> the PDF (marked DRAFT), nothing saved
// POST /api/crm/leads/:id/quotations/generate -> numbers it, stores the PDF in MinIO
//   and the content in crm_lead_quotation_documents, and moves the lead to
//   QUOTATION_SENT -- the same outcome as uploading a PDF.
// Same rights as uploading one (precheckQuotationWrite).
// ---------------------------------------------------------------------------
// The checked content, with the master's locked clauses (is_default = "always included")
// put first in their list if the request left any out -- they go on every quotation.
async function readContent(req) {
  let content;
  try {
    content = normalizeQuotationContent(req.body);
  } catch (err) {
    if (err instanceof QuotationInputError) throw new HttpError(400, err.message);
    throw err;
  }
  // A Sales Executive's discount may not go above the maximum the sales manager set (in rupees).
  const tooMuch = await discountLimitProblem(pool, req, content.totals.discount);
  if (tooMuch) throw new HttpError(400, tooMuch);
  const [locked] = await pool.query(
    "SELECT kind, text FROM crm_quote_clauses WHERE is_active = 1 AND is_default = 1 ORDER BY sort_order, created_at"
  );
  for (const [kind, key] of [["VALUE_ADDED", "valueAdded"], ["TERMS", "terms"]]) {
    const missing = locked.filter((c) => c.kind === kind && !content[key].includes(c.text)).map((c) => c.text);
    content[key] = [...missing, ...content[key]];
  }
  const calculator = await readCalculator(req, content);
  if (calculator) content.calculator = calculator;
  return content;
}

// The Pricing Master calculation behind the prices (optional; older builders send none): the inputs
// - the site type (whose Price Table), dedicated manpower and, per priced service, its area, number of services and billing -
// worked out again here, so what is kept is the server's own result and approval level (Sales /
// Sales manager / MD) for the person saving it. Kept with the quotation, never printed.
async function readCalculator(req, content) {
  const c = req.body?.calculator;
  if (!c || typeof c !== "object" || !Array.isArray(c.lines) || !c.lines.length) return null;
  const [rows] = await pool.query("SELECT id, name FROM crm_quote_services");
  const settings = await loadPricingSettings(pool);
  // Switched to Manual: quotations are priced by hand, as before - nothing is calculated or kept.
  if (!pricingMasterOn(settings)) return null;
  const services = Object.fromEntries(rows.map((s) => [s.id, { name: s.name }]));
  const main = content.totals.primary;
  // The discount (rupees, off the main total) as a percentage, for the approval check.
  const discountPct = main > 0 ? Math.round((content.totals.discount / main) * 10000) / 100 : 0;
  let result;
  try {
    result = calculatePrice({
      settings,
      rates: await loadServiceRates(pool),
      services,
      salesLimitPct: await discountLimitPct(pool, req.user.id, settings),
      input: { technicians: c.technicians ?? 0, discount_pct: discountPct, site_type: c.site_type, lines: c.lines },
    });
  } catch (err) {
    if (err instanceof PricingInputError) throw new HttpError(400, `Price calculator: ${err.message}`);
    throw err;
  }
  return {
    site_type: result.site_type,
    technicians: result.technicians,
    manpower_month: result.manpower_month,
    discount_pct: discountPct,
    lines: result.lines.map((l) => ({
      service_id: l.service_id, name: l.name, area: l.area, visits: l.visits, billing: l.billing, is_termite: l.is_termite,
      price_per_visit: l.price_per_visit, price: l.price,
    })),
    monthly_billing: result.monthly.billing,
    termite_price: result.termite.price,
    contract_value_12m: result.contract_value_12m,
    approval: result.approval,
    reasons: result.reasons,
    calculated_at: new Date().toISOString(),
  };
}

// Who is making the quotation -- they sign it: name, designation (their org designation, else
// their role, e.g. "Sales Executive") and phone.
async function preparedBy(userId) {
  const [[u]] = await pool.query(
    `SELECT u.name, u.phone, r.name AS role,
            (SELECT d.name FROM user_org_units uo JOIN designations d ON d.id = uo.designation_id
              WHERE uo.user_id = u.id AND (uo.effective_to IS NULL OR uo.effective_to >= CURDATE())
              ORDER BY uo.is_primary DESC, uo.effective_from DESC LIMIT 1) AS designation
       FROM users u LEFT JOIN roles r ON r.id = u.role_id
      WHERE u.id = ?`,
    [userId]
  );
  if (!u) return null;
  const roleLabel = (u.role || "").replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
  return { name: u.name || "", designation: u.designation || roleLabel, phone: u.phone || "" };
}

router.post("/leads/:id/quotations/preview", auth, requirePermission("CRM_VIEW_LEAD"), precheckQuotationWrite, async (req, res) => {
  try {
    const content = await readContent(req);
    const by = await preparedBy(req.user.id);
    const signature = await loadSignatureImage(req.user.id); // their own, printed above their name
    const pdf = await renderQuotationPdf(content, { number: "", date: new Date(), leadNumber: req.lead.lead_number, draft: true, preparedBy: { ...by, signature } });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "inline; filename=\"quotation-preview.pdf\"");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(pdf);
  } catch (err) {
    sendError(res, err, "Failed to preview the quotation");
  }
});

// Body: the quotation content, plus optional replacesQuotationId when it is an edit of an existing
// quotation. An edit never changes the old one: the new quotation gets its own number and the old
// one is marked CANCELLED ("replaced by QT-..."), in the same transaction. Replacing needs the same
// right as cancelling (whoever sent it, a lead manager or admin).
router.post("/leads/:id/quotations/generate", auth, requirePermission("CRM_VIEW_LEAD"), precheckQuotationWrite, async (req, res) => {
  const lead = req.lead;
  let objectKey = null;
  try {
    let replaces = null;
    if (req.body?.replacesQuotationId) {
      const [[old]] = await pool.query(
        "SELECT id, quotation_number, status, created_by FROM crm_lead_quotations WHERE id = ? AND lead_id = ?",
        [String(req.body.replacesQuotationId), lead.id]
      );
      if (!old) throw new HttpError(404, "The quotation being edited was not found");
      if (old.status === "CANCELLED") throw new HttpError(400, "A cancelled quotation cannot be edited");
      const uploader = Number(old.created_by) === Number(req.user.id);
      if (!uploader && req.user.role !== "admin" && !hasPerm(req, "MANAGE_LEADS") && !(isConvertedLead(lead) && isLeadHead(req))) {
        throw new HttpError(403, "Only the person who sent this quotation or a sales manager can edit it");
      }
      replaces = old;
    }
    const content = await readContent(req);
    content.preparedBy = await preparedBy(req.user.id); // saved with the quotation's content
    // Their own signature image, printed above their name - drawn into the PDF only, not saved in the content.
    const signature = await loadSignatureImage(req.user.id);
    const quotationId = uuid();
    objectKey = `crm-quotations/${lead.id}/${quotationId}.pdf`;
    if (!(await minioClient.bucketExists(process.env.MINIO_BUCKET))) {
      await minioClient.makeBucket(process.env.MINIO_BUCKET, process.env.MINIO_REGION || "us-east-1");
    }

    const total = content.totals.final; // after any special discount
    const quotationNumber = await inTransaction(async (conn) => {
      const number = await nextQuotationNumber(conn);
      const pdf = await renderQuotationPdf(content, {
        number, date: new Date(), leadNumber: lead.lead_number, draft: false, preparedBy: { ...content.preparedBy, signature },
        acceptUrl: quotationAcceptUrl(quotationId), // the LET'S GO AHEAD button in the PDF
        infoUrl: quotationInfoUrl(quotationId), // the NEED MORE INFO button in the PDF
      });
      await minioClient.putObject(process.env.MINIO_BUCKET, objectKey, pdf, pdf.length, { "Content-Type": "application/pdf" });
      await conn.query(
        `INSERT INTO crm_lead_quotations (id, lead_id, quotation_number, total_amount, status, pdf_object_key, sent_at, created_by)
         VALUES (?, ?, ?, ?, 'SENT', ?, NOW(), ?)`,
        [quotationId, lead.id, number, total, objectKey, req.user.id]
      );
      await conn.query("INSERT INTO crm_lead_quotation_documents (quotation_id, content) VALUES (?, ?)", [quotationId, JSON.stringify(content)]);
      await conn.query(LEAD_TO_QUOTATION_SENT_SQL, [lead.id]);
      const per = { MONTHLY: " per month", YEARLY: " per year", ONE_TIME: "" }[content.totals.primaryBilling];
      await logLeadHistory(conn, lead.id, "QUOTATION_SENT", {
        note: `${number}${replaces ? ` (revised, replaces ${replaces.quotation_number})` : ""} for Rs. ${total}${per}${content.totals.discount ? ` (after Rs. ${content.totals.discount} discount)` : ""}: ${content.services.map((s) => s.name).join(", ")}`.slice(0, 500),
        changedBy: req.user.id,
      });
      if (replaces) {
        const [done] = await conn.query("UPDATE crm_lead_quotations SET status = 'CANCELLED' WHERE id = ? AND status <> 'CANCELLED'", [replaces.id]);
        if (done.affectedRows === 0) throw new HttpError(409, "The quotation being edited was cancelled meanwhile");
        await logLeadHistory(conn, lead.id, "QUOTATION_CANCELLED", {
          note: `${replaces.quotation_number} cancelled: replaced by ${number}`,
          changedBy: req.user.id,
        });
      }
      return number;
    });

    const [[quotation]] = await pool.query(`SELECT ${QUOTATION_COLUMNS} FROM crm_lead_quotations WHERE id = ?`, [quotationId]);
    notifyLead(lead.id, "QUOTATION_SENT", { actorId: req.user.id, extra: { reason: quotationNumber } });
    res.status(201).json({ ...quotation, total_amount: Number(quotation.total_amount), items: [] });
  } catch (err) {
    // Anything failed after the file was stored: don't leave an orphan file behind.
    if (objectKey) minioClient.removeObject(process.env.MINIO_BUCKET, objectKey).catch(() => {});
    sendError(res, err, "Failed to create quotation");
  }
});

// When each quotation was last emailed and by whom: read from the lead's history, where every send
// is logged as QUOTATION_EMAILED with a note starting "<quotation number> emailed to ...".
const EMAILED_HISTORY_MATCH = `h.lead_id = crm_lead_quotations.lead_id AND h.action = 'QUOTATION_EMAILED'
                  AND h.note LIKE CONCAT(crm_lead_quotations.quotation_number, ' emailed to %')`;
const LAST_EMAILED_COLUMNS = `
              (SELECT DATE_FORMAT(MAX(h.changed_at), '%Y-%m-%d %H:%i:%s') FROM crm_lead_history h
                WHERE ${EMAILED_HISTORY_MATCH}) AS last_emailed_at,
              (SELECT u.name FROM crm_lead_history h LEFT JOIN users u ON u.id = h.changed_by
                WHERE ${EMAILED_HISTORY_MATCH} ORDER BY h.changed_at DESC, h.id DESC LIMIT 1) AS last_emailed_by`;

/** quotation id -> the GST number given when it was accepted, for a lead (empty before migration 20261228). */
async function acceptedGstNumbers(leadId) {
  try {
    const [rows] = await pool.query("SELECT id, accepted_gst_number FROM crm_lead_quotations WHERE lead_id = ? AND accepted_gst_number IS NOT NULL", [leadId]);
    return new Map(rows.map((r) => [r.id, r.accepted_gst_number]));
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") return new Map();
    throw err;
  }
}

// GET /api/crm/leads/:id/quotations
router.get("/leads/:id/quotations", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    // has_content: built with Create Quotation, so it can be opened again to edit or duplicate.
    // client_name: the name on the quotation (else the lead's), shown in place of the number.
    const [rows] = await pool.query(
      `SELECT ${QUOTATION_COLUMNS},
              (SELECT JSON_UNQUOTE(JSON_EXTRACT(d.content, '$.customer.name')) FROM crm_lead_quotation_documents d
                WHERE d.quotation_id = crm_lead_quotations.id) AS client_name,
              (SELECT JSON_UNQUOTE(JSON_EXTRACT(d.content, '$.contractType')) FROM crm_lead_quotation_documents d
                WHERE d.quotation_id = crm_lead_quotations.id) AS contract_type,
              (SELECT JSON_UNQUOTE(JSON_EXTRACT(d.content, '$.revised')) FROM crm_lead_quotation_documents d
                WHERE d.quotation_id = crm_lead_quotations.id) AS revised_flag,
              ${LAST_EMAILED_COLUMNS}
       FROM crm_lead_quotations WHERE lead_id = ? ORDER BY created_at DESC`,
      [lead.id]
    );
    const acceptedGst = await acceptedGstNumbers(lead.id);
    res.json(
      rows.map(({ client_name: name, contract_type: kind, revised_flag: revisedFlag, ...r }) => ({
        ...r,
        revised: revisedFlag === "true", // a revised quotation (REVISED QUOTATION on the PDF)
        accepted_gst_number: acceptedGst.get(r.id) || null, // confirmed by the customer when accepting
        // One-time or AMC, chosen when it was saved (null for older and uploaded quotations).
        contract_type: kind === "ONE_TIME" || kind === "AMC" ? kind : null,
        total_amount: Number(r.total_amount),
        has_content: name !== null,
        client_name: name || leadClientName(lead),
        file_name: proposalFileName(name || leadClientName(lead), r.created_at),
        // The customer's online Accept link (the button in the PDF / email / Word file); none once
        // it is accepted or cancelled.
        accept_url: r.accepted_at || r.status === "CANCELLED" ? null : quotationAcceptUrl(r.id),
        // The customer's "Need more info" link (the second button), on the same terms.
        info_url: r.accepted_at || r.status === "CANCELLED" ? null : quotationInfoUrl(r.id),
      }))
    );
  } catch (err) {
    sendError(res, err, "Failed to load quotations");
  }
});

// GET /api/crm/leads/:id/quotations/:quotationId/content -- what went into a quotation built
// with Create Quotation (customer, services, prices, clauses), to open it again in the builder.
// Uploaded-PDF quotations have none (404).
router.get("/leads/:id/quotations/:quotationId/content", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    const [[row]] = await pool.query(
      `SELECT d.content FROM crm_lead_quotation_documents d
       JOIN crm_lead_quotations q ON q.id = d.quotation_id
       WHERE q.id = ? AND q.lead_id = ?`,
      [req.params.quotationId, lead.id]
    );
    if (!row) throw new HttpError(404, "This quotation has no saved details to open");
    res.json(typeof row.content === "string" ? JSON.parse(row.content) : row.content);
  } catch (err) {
    sendError(res, err, "Failed to load the quotation");
  }
});

// ---------------------------------------------------------------------------
// POST /api/crm/leads/:id/quotations/:quotationId/cancel { reason } -- takes a
// quotation back (sent by mistake, or replaced). Nothing is deleted: the row is
// marked CANCELLED and keeps its number and PDF, the lead's history records
// it, and reports stop counting it. If no other quotation on the lead is still
// standing, the lead steps back from QUOTATION_SENT to where it was before.
// Allowed for whoever uploaded it, a lead manager or admin, while the lead is open.
// ---------------------------------------------------------------------------
router.post("/leads/:id/quotations/:quotationId/cancel", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    const [[quotation]] = await pool.query(
      "SELECT id, quotation_number, status, created_by FROM crm_lead_quotations WHERE id = ? AND lead_id = ?",
      [req.params.quotationId, lead.id]
    );
    if (!quotation) throw new HttpError(404, "Quotation not found");
    const uploader = Number(quotation.created_by) === Number(req.user.id);
    if (!uploader && req.user.role !== "admin" && !hasPerm(req, "MANAGE_LEADS")) {
      throw new HttpError(403, "Only the person who sent this quotation or a sales manager can cancel it");
    }
    if (TERMINAL_STAGES.includes(lead.pipeline_stage)) throw new HttpError(400, `Cannot change a quotation on a lead that is ${lead.pipeline_stage}`);
    if (quotation.status === "CANCELLED") throw new HttpError(400, "This quotation is already cancelled");
    const reason = optionalText(req.body?.reason, 300);
    if (reason === false) throw new HttpError(400, "reason is too long (max 300 characters)");
    if (!reason) throw new HttpError(400, "reason is required");

    await inTransaction(async (conn) => {
      await conn.query("UPDATE crm_lead_quotations SET status = 'CANCELLED' WHERE id = ? AND status <> 'CANCELLED'", [quotation.id]);
      await logLeadHistory(conn, lead.id, "QUOTATION_CANCELLED", { note: `${quotation.quotation_number} cancelled: ${reason}`.slice(0, 500), changedBy: req.user.id });

      // No quotation left standing: the lead goes back to the step it had reached before one was sent.
      const [[{ standing }]] = await conn.query(
        "SELECT COUNT(*) AS standing FROM crm_lead_quotations WHERE lead_id = ? AND status <> 'CANCELLED'",
        [lead.id]
      );
      if (Number(standing) === 0 && lead.pipeline_stage === "QUOTATION_SENT") {
        const [[m]] = await conn.query(
          `SELECT SUM(status = 'COMPLETED') AS done, SUM(status = 'SCHEDULED') AS open FROM crm_lead_meetings WHERE lead_id = ?`,
          [lead.id]
        );
        const back = Number(m?.done) > 0 ? "VISIT_COMPLETED" : Number(m?.open) > 0 ? "MEETING_SCHEDULED" : "QUALIFIED";
        await conn.query("UPDATE crm_leads SET pipeline_stage = ?, row_version = row_version + 1 WHERE id = ?", [back, lead.id]);
      }
    });

    const [[row]] = await pool.query(`SELECT ${QUOTATION_COLUMNS} FROM crm_lead_quotations WHERE id = ?`, [quotation.id]);
    res.json({ ...row, total_amount: Number(row.total_amount) });
  } catch (err) {
    sendError(res, err, "Failed to cancel quotation");
  }
});

// GET /api/crm/leads/:id/quotations/:quotationId/pdf -- streams the uploaded
// quotation PDF to anyone who can see the lead.
router.get("/leads/:id/quotations/:quotationId/pdf", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    const [[row]] = await pool.query(
      `SELECT q.pdf_object_key, DATE_FORMAT(q.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
              JSON_UNQUOTE(JSON_EXTRACT(d.content, '$.customer.name')) AS client_name
       FROM crm_lead_quotations q
       LEFT JOIN crm_lead_quotation_documents d ON d.quotation_id = q.id
       WHERE q.id = ? AND q.lead_id = ?`,
      [req.params.quotationId, lead.id]
    );
    if (!row) throw new HttpError(404, "Quotation not found");
    if (!row.pdf_object_key) throw new HttpError(404, "This quotation has no PDF");

    const stream = await minioClient.getObject(process.env.MINIO_BUCKET, row.pdf_object_key);
    const fileName = proposalFileName(row.client_name || leadClientName(lead), row.created_at);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    res.setHeader("X-Content-Type-Options", "nosniff");
    stream.on("error", (err) => {
      console.error("Quotation PDF stream failed:", err.message);
      res.destroy(err);
    });
    stream.pipe(res);
  } catch (err) {
    sendError(res, err, "Failed to load quotation PDF");
  }
});

// ---------------------------------------------------------------------------
// POST /api/crm/leads/:id/quotations/:quotationId/send-email -- emails the quotation to the lead
// straight from the company mailbox (SMTP_USER, info@bestserve.in): the designed email
// (utils/quotationEmail.js) with the quotation PDF attached (the company profile is a link in it), signed with
// the sender's name, designation and phone, and the sender's login email in CC. Anyone who can
// see the lead and its PDF can send it; a cancelled quotation cannot be sent. Each send is logged in
// the lead's history (QUOTATION_EMAILED), which is where everyone's "Emailed on ..." comes from.
// Returns { to, cc, emailed_at, emailed_by }.
// ---------------------------------------------------------------------------
const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
router.post("/leads/:id/quotations/:quotationId/send-email", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    const [[row]] = await pool.query(
      `SELECT q.status, q.quotation_number, q.pdf_object_key, DATE_FORMAT(q.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
              q.accepted_at, JSON_UNQUOTE(JSON_EXTRACT(d.content, '$.customer.name')) AS client_name
       FROM crm_lead_quotations q
       LEFT JOIN crm_lead_quotation_documents d ON d.quotation_id = q.id
       WHERE q.id = ? AND q.lead_id = ?`,
      [req.params.quotationId, lead.id]
    );
    if (!row) throw new HttpError(404, "Quotation not found");
    if (row.status === "CANCELLED") throw new HttpError(400, "A cancelled quotation cannot be emailed");
    if (!row.pdf_object_key) throw new HttpError(404, "This quotation has no PDF");

    // The lead's email (one, or several separated by commas / semicolons).
    const to = String(lead.customer_email || "").split(/[,;\s]+/).map((e) => e.trim()).filter(Boolean);
    if (!to.length) throw new HttpError(400, "This lead has no email address. Add it on the lead first.");
    const bad = to.find((e) => !EMAIL_RE.test(e));
    if (bad) throw new HttpError(400, `The lead's email address "${bad}" is not valid. Correct it on the lead first.`);

    const [[me]] = await pool.query("SELECT email FROM users WHERE id = ?", [req.user.id]);
    const myEmail = String(me?.email || "").trim();
    const cc = EMAIL_RE.test(myEmail) && !to.some((e) => e.toLowerCase() === myEmail.toLowerCase()) ? [myEmail] : [];

    const clientName = row.client_name || leadClientName(lead);
    const fileName = proposalFileName(clientName, row.created_at);
    const pdf = await minioClient
      .getObject(process.env.MINIO_BUCKET, row.pdf_object_key)
      .then(streamToBuffer)
      .catch((err) => {
        if (err?.code === "NoSuchKey") throw new HttpError(404, "This quotation's PDF file could not be found, so it cannot be emailed. Create the quotation again.");
        throw err;
      });
    const sender = await preparedBy(req.user.id);
    // The Accept and Need More Info buttons - not once the customer has accepted it.
    const acceptUrl = row.accepted_at ? null : quotationAcceptUrl(req.params.quotationId);
    const infoUrl = row.accepted_at ? null : quotationInfoUrl(req.params.quotationId);
    const { subject, html, text } = buildQuotationEmail({ quotationId: req.params.quotationId, clientName, fileName, sender, acceptUrl, infoUrl });

    const attachments = [{ filename: fileName, content: pdf, contentType: "application/pdf" }];
    try {
      await sendQuotationEmail({ to, cc, subject, html, text, attachments });
    } catch (err) {
      console.error("Quotation email failed:", err.message);
      throw new HttpError(502, "The email could not be sent. Try again in a minute.");
    }

    // The email is gone; a history problem must not make it look as if it failed.
    const [[{ now }]] = await pool.query("SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS now");
    try {
      await logLeadHistory(pool, lead.id, "QUOTATION_EMAILED", {
        note: `${row.quotation_number} emailed to ${to.join(", ")}${cc.length ? ` (CC ${cc.join(", ")})` : ""}`.slice(0, 500),
        changedBy: req.user.id,
      });
    } catch (err) {
      console.error("Quotation email history failed:", err.message);
    }
    res.json({ to, cc, emailed_at: now, emailed_by: sender?.name || "" });
  } catch (err) {
    sendError(res, err, "Failed to send the quotation email");
  }
});

// ---------------------------------------------------------------------------
// The download links inside the quotation email - PUBLIC (the client has no login). Both send the
// file as a download (Content-Disposition: attachment) rather than opening it in the browser.
//
// GET /api/crm/public/quotations/:quotationId/pdf?e=<expiry>&s=<signature> -- the quotation's PDF.
// The link is signed (utils/quotationEmail.js): it works only for that quotation, until it expires,
// and never for a cancelled one.
// ---------------------------------------------------------------------------
function publicLinkError(res, status, message) {
  res.status(status).type("text/plain").send(message);
}
router.get("/public/quotations/:quotationId/pdf", async (req, res) => {
  try {
    if (!verifyQuotationLink(req.params.quotationId, req.query.e, req.query.s)) {
      return publicLinkError(res, 403, "This download link is not valid or has expired. Please ask Bestserve to send the quotation again.");
    }
    const [[row]] = await pool.query(
      `SELECT q.status, q.pdf_object_key, DATE_FORMAT(q.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
              l.company_name, l.customer_name,
              JSON_UNQUOTE(JSON_EXTRACT(d.content, '$.customer.name')) AS client_name
       FROM crm_lead_quotations q
       JOIN crm_leads l ON l.id = q.lead_id
       LEFT JOIN crm_lead_quotation_documents d ON d.quotation_id = q.id
       WHERE q.id = ?`,
      [req.params.quotationId]
    );
    if (!row || !row.pdf_object_key) return publicLinkError(res, 404, "This quotation is no longer available.");
    if (row.status === "CANCELLED") return publicLinkError(res, 410, "This quotation has been withdrawn. Please contact Bestserve for the latest one.");

    const stream = await minioClient.getObject(process.env.MINIO_BUCKET, row.pdf_object_key);
    const fileName = proposalFileName(row.client_name || leadClientName(row), row.created_at);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    stream.on("error", (err) => {
      console.error("Public quotation PDF stream failed:", err.message);
      res.destroy(err);
    });
    stream.pipe(res);
  } catch (err) {
    if (err?.code === "NoSuchKey") return publicLinkError(res, 404, "This quotation is no longer available.");
    console.error("Public quotation download failed:", err);
    publicLinkError(res, 500, "The quotation could not be downloaded. Please try again.");
  }
});

// ---------------------------------------------------------------------------
// Accepting a quotation online - PUBLIC (the customer has no login). The Accept button in the PDF
// and the email opens the web page /quotation/accept/<id>?s=<signature>, which calls these. The
// signature (utils/quotationAccept.js) proves the link is genuine.
//
// GET  /api/crm/public/quotations/:quotationId/accept?s=   -> the quotation's summary and its state
// POST /api/crm/public/quotations/:quotationId/accept?s=   { name, phone, email } -> accepts it
//
// state: OPEN (can be accepted) | ACCEPTED | WITHDRAWN (cancelled or replaced) | EXPIRED (past
// "Valid Until"). Accepting records the name, time and IP on the quotation (status stays as it
// is), logs QUOTATION_ACCEPTED in the lead's history and notifies the sales team. Accepting twice
// changes nothing.
// ---------------------------------------------------------------------------
async function loadAcceptable(quotationId) {
  const [[row]] = await pool.query(
    `SELECT q.id, q.lead_id, q.quotation_number, q.total_amount, q.status, q.created_by,
            DATE_FORMAT(q.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
            DATE_FORMAT(q.accepted_at, '%Y-%m-%d %H:%i:%s') AS accepted_at, q.accepted_name, q.accepted_designation, q.accepted_email,
            DATE_FORMAT(q.info_requested_at, '%Y-%m-%d %H:%i:%s') AS info_requested_at,
            l.company_name, l.customer_name, l.contact_designation, l.phone AS lead_phone, d.content
       FROM crm_lead_quotations q
       JOIN crm_leads l ON l.id = q.lead_id
       LEFT JOIN crm_lead_quotation_documents d ON d.quotation_id = q.id
      WHERE q.id = ?`,
    [quotationId]
  );
  if (!row) return null;
  let content = null;
  try {
    content = typeof row.content === "string" ? JSON.parse(row.content) : row.content || null;
  } catch {
    content = null;
  }
  // "Valid Until" as printed on the PDF: the day it was made + the days it is valid for.
  const validDays = Number(content?.validDays) || 30;
  const made = new Date(`${row.created_at.slice(0, 10)}T00:00:00+05:30`);
  const validUntil = new Date(made.getTime() + validDays * 86400000);
  const validUntilYmd = new Date(validUntil.getTime() + 5.5 * 3600000).toISOString().slice(0, 10);
  const todayIst = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const state = row.accepted_at ? "ACCEPTED" : row.status === "CANCELLED" ? "WITHDRAWN" : todayIst > validUntilYmd ? "EXPIRED" : "OPEN";
  if (state === "OPEN") row.contact_gst_number = await contactGstNumber(row.lead_id);
  return { row, content, state, validUntilYmd };
}

/**
 * What the Accept page starts from besides the lead's contact (leadContact): the email the service
 * agreement goes to - where the quotation was emailed, else the lead's email. Editable on the page.
 */
async function acceptPrefill({ row }) {
  const { to } = await quotationConfirmationRecipients(row);
  return { email: to.join(", ") };
}

/** The lead's GST number, else the one on the existing customer it is linked to; "" when neither has a correct one. */
async function contactGstNumber(leadId) {
  try {
    const [[lead]] = await pool.query("SELECT gst_number, customer_company_id FROM crm_leads WHERE id = ?", [leadId]);
    if (lead?.gst_number) return readGstNumber(lead.gst_number) || "";
    if (!lead?.customer_company_id) return "";
    const [[company]] = await pool.query("SELECT gst_number FROM companies WHERE id = ?", [lead.customer_company_id]);
    return readGstNumber(company?.gst_number) || "";
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") return ""; // before migration 20261228
    throw err;
  }
}

/**
 * Keeps the GST number given when accepting: on the quotation, and on the lead when it had none
 * (row_version goes up, so an edit form opened earlier cannot clear it). Not kept before migration 20261228.
 */
async function saveAcceptedGstNumber(conn, row, gstNumber) {
  try {
    await conn.query("UPDATE crm_lead_quotations SET accepted_gst_number = ? WHERE id = ?", [gstNumber, row.id]);
    await conn.query(
      "UPDATE crm_leads SET gst_number = ?, row_version = row_version + 1 WHERE id = ? AND (gst_number IS NULL OR gst_number = '')",
      [gstNumber, row.lead_id]
    );
  } catch (err) {
    if (err?.code !== "ER_BAD_FIELD_ERROR") throw err;
    console.warn("The GST number columns are missing - run migration 20261228_crm_gst_number.sql");
  }
}

// The lead's contact person: the name, designation and GST number the Accept step starts with. One that
// is missing on the lead comes back empty.
function leadContact(row) {
  const tidy = (v) => String(v || "").trim().replace(/\s+/g, " ").slice(0, 120);
  const name = tidy(row.customer_name);
  // phone: the lead's number, filled in on the Need More Info page (the customer may change it)
  return { name: name.length >= 2 ? name : "", designation: tidy(row.contact_designation), gst_number: row.contact_gst_number || "", phone: tidy(row.lead_phone) };
}

// The phone a customer gives on a Need More Info page: 10 digits (a +91 / 0 in front is dropped).
// "" when left empty, false when it is not a phone number.
function readInfoPhone(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  const ten = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits.length === 11 && digits.startsWith("0") ? digits.slice(1) : digits;
  return /^[6-9]\d{9}$/.test(ten) ? ten : false;
}


function acceptSummary({ row, content, state, validUntilYmd }) {
  const totals = content?.totals || {};
  return {
    state,
    quotation_number: row.quotation_number,
    client_name: content?.customer?.name || leadClientName(row),
    quotation_date: content?.quotationDate || row.created_at.slice(0, 10),
    valid_until: validUntilYmd,
    contract_type: content?.contractType === "AMC" || content?.contractType === "ONE_TIME" ? content.contractType : null,
    services: (content?.services || []).map((s) => ({ name: s.name, plan: s.plan || "", billing: s.billing || null, price: s.price ?? null })),
    package: content?.pricing?.mode === "PACKAGE",
    total: Number(totals.final ?? row.total_amount) || 0,
    billing: totals.primaryBilling || null,
    discount: Number(totals.discount) || 0,
    accepted_at: row.accepted_at,
    accepted_name: row.accepted_name,
    accepted_designation: row.accepted_designation,
    accepted_email: row.accepted_email || null,
    info_requested_at: row.info_requested_at || null,
    contact: { name: content?.preparedBy?.name || "", phone: content?.preparedBy?.phone || "" },
    // Filled in on the accept form; the customer can edit it there (only while it can still be accepted).
    ...(state === "OPEN" ? { customer_contact: leadContact(row) } : {}),
  };
}

/**
 * Who a quotation's confirmation emails go to: the address(es) the customer confirmed on the Accept
 * page, else where the quotation was last emailed, else the lead's email; the person who made the quotation in CC. `to` is empty when there is no address.
 */
async function quotationConfirmationRecipients(row) {
  const [[sent]] = await pool.query(
    `SELECT note FROM crm_lead_history
      WHERE lead_id = ? AND action = 'QUOTATION_EMAILED' AND note LIKE CONCAT(?, ' emailed to %')
      ORDER BY changed_at DESC, id DESC LIMIT 1`,
    [row.lead_id, row.quotation_number]
  );
  const [[lead]] = await pool.query("SELECT customer_email FROM crm_leads WHERE id = ?", [row.lead_id]);
  const fromNote = sent
    ? String(sent.note).slice(`${row.quotation_number} emailed to `.length).replace(/\s*\(CC [^)]*\)\s*$/, "")
    : "";
  const split = (v) => String(v || "").split(/[,;\s]+/).map((e) => e.trim()).filter((e) => EMAIL_RE.test(e));
  // The address the customer confirmed on the Accept page comes first.
  const picked = split(row.accepted_email).length ? split(row.accepted_email) : split(fromNote).length ? split(fromNote) : split(lead?.customer_email);
  const to = [...new Set(picked.map((e) => e.toLowerCase()))];
  const [[maker]] = await pool.query("SELECT email FROM users WHERE id = ?", [row.created_by]);
  const makerEmail = String(maker?.email || "").trim();
  const cc = EMAIL_RE.test(makerEmail) && !to.includes(makerEmail.toLowerCase()) ? [makerEmail] : [];
  return { to, cc };
}

/**
 * Emails the customer that their acceptance was received (utils/quotationEmail.js buildAcceptanceEmail),
 * to quotationConfirmationRecipients. Logged in the lead's history as ACCEPTANCE_CONFIRMATION_EMAILED.
 * Throws on failure.
 */
async function emailAcceptanceConfirmation(quotationId) {
  const q = await loadAcceptable(quotationId);
  if (!q || q.state !== "ACCEPTED") return;
  const { row, content } = q;
  const { to, cc } = await quotationConfirmationRecipients(row);
  if (!to.length) {
    console.warn(`Quotation ${row.quotation_number} accepted: no customer email, confirmation not sent`);
    return;
  }

  const summary = acceptSummary(q);
  const sender = (await preparedBy(row.created_by)) || content?.preparedBy || null;
  const { subject, html, text } = buildAcceptanceEmail({
    quotationId: row.id,
    quotationNumber: row.quotation_number,
    clientName: summary.client_name,
    total: summary.total,
    billing: summary.billing,
    services: summary.services,
    acceptedName: row.accepted_name,
    acceptedDesignation: row.accepted_designation,
    acceptedAt: row.accepted_at,
    sender,
  });
  await sendQuotationEmail({ to, cc, subject, html, text });

  try {
    await logLeadHistory(pool, row.lead_id, "ACCEPTANCE_CONFIRMATION_EMAILED", {
      note: `${row.quotation_number} acceptance confirmation emailed to ${to.join(", ")}${cc.length ? ` (CC ${cc.join(", ")})` : ""}`.slice(0, 500),
      changedBy: null,
    });
  } catch (err) {
    console.error("Acceptance email history failed:", err.message);
  }
}

/**
 * Emails the customer that their NEED MORE INFO request was received (buildInfoRequestEmail), to
 * quotationConfirmationRecipients. Logged as INFO_REQUEST_CONFIRMATION_EMAILED. Throws on failure.
 */
async function emailInfoRequestConfirmation(quotationId) {
  const q = await loadAcceptable(quotationId);
  if (!q) return;
  const { row, content } = q;
  const [[ask]] = await pool.query(
    `SELECT info_request_name, info_request_message, DATE_FORMAT(info_requested_at, '%Y-%m-%d %H:%i:%s') AS info_requested_at
       FROM crm_lead_quotations WHERE id = ?`,
    [row.id]
  );
  if (!ask?.info_requested_at) return;
  const { to, cc } = await quotationConfirmationRecipients(row);
  if (!to.length) {
    console.warn(`Quotation ${row.quotation_number} more info asked: no customer email, confirmation not sent`);
    return;
  }

  const summary = acceptSummary(q);
  const sender = (await preparedBy(row.created_by)) || content?.preparedBy || null;
  const { subject, html, text } = buildInfoRequestEmail({
    quotationId: row.id,
    quotationNumber: row.quotation_number,
    clientName: summary.client_name,
    askedName: ask.info_request_name,
    question: ask.info_request_message,
    askedAt: ask.info_requested_at,
    sender,
  });
  await sendQuotationEmail({ to, cc, subject, html, text });

  try {
    await logLeadHistory(pool, row.lead_id, "INFO_REQUEST_CONFIRMATION_EMAILED", {
      note: `${row.quotation_number} more-info confirmation emailed to ${to.join(", ")}${cc.length ? ` (CC ${cc.join(", ")})` : ""}`.slice(0, 500),
      changedBy: null,
    });
  } catch (err) {
    console.error("More-info email history failed:", err.message);
  }
}

router.get("/public/quotations/:quotationId/accept", async (req, res) => {
  try {
    if (!verifyAcceptLink(req.params.quotationId, req.query.s)) {
      return res.status(403).json({ error: "This link is not valid. Please use the Accept button in the quotation we sent you." });
    }
    const q = await loadAcceptable(req.params.quotationId);
    if (!q) return res.status(404).json({ error: "This quotation is no longer available." });
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ ...acceptSummary(q), ...(q.state === "OPEN" ? { prefill: await acceptPrefill(q) } : {}) });
  } catch (err) {
    console.error("Public quotation accept (load) failed:", err);
    res.status(500).json({ error: "The quotation could not be opened. Please try again." });
  }
});

router.post("/public/quotations/:quotationId/accept", async (req, res) => {
  try {
    if (!verifyAcceptLink(req.params.quotationId, req.query.s)) {
      return res.status(403).json({ error: "This link is not valid. Please use the Accept button in the quotation we sent you." });
    }
    const q = await loadAcceptable(req.params.quotationId);
    if (!q) return res.status(404).json({ error: "This quotation is no longer available." });
    if (q.state === "WITHDRAWN") return res.status(410).json({ error: "This quotation has been withdrawn. Please contact us for the latest one." });
    if (q.state === "EXPIRED") return res.status(410).json({ error: "This quotation has expired. Please contact us for an updated quotation." });
    if (q.state === "ACCEPTED") return res.json(acceptSummary(q)); // already accepted - nothing changes

    // As sent by the page (the lead's, or edited by the customer); the lead's when not sent.
    const contact = leadContact(q.row);
    const sent = (v, fallback) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : fallback);
    // Only who is accepting (name, phone) and where the agreement goes. The authorised signatory,
    // their designation and the GST number are asked when the customer accepts the agreement.
    const name = sent(req.body?.name, contact.name);
    if (name.length < 2) return res.status(400).json({ error: "Please enter your name." });
    if (name.length > 120) return res.status(400).json({ error: "The name is too long." });
    const phone = readInfoPhone(sent(req.body?.phone, contact.phone));
    if (!phone) return res.status(400).json({ error: "Please enter a valid 10-digit phone number." });
    // An older page may still send these; kept when they are there, never required.
    const designation = sent(req.body?.designation, "").slice(0, 120);
    const gstNumber = readGstNumber(sent(req.body?.gst_number, ""));
    if (gstNumber === false) return res.status(400).json({ error: "Please enter a correct 15-character GST number." });
    // Where the service agreement is sent (one address, or several separated by commas).
    const emails = [...new Set(String(req.body?.email || "").split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
    if (!emails.length) return res.status(400).json({ error: "Please enter your email address." });
    const badEmail = emails.find((e) => !EMAIL_RE.test(e));
    if (badEmail) return res.status(400).json({ error: `"${badEmail}" is not a valid email address.` });
    if (emails.length > 5 || emails.join(", ").length > 320) return res.status(400).json({ error: "Please enter at most 5 email addresses." });

    const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim().slice(0, 45) || null;
    const accepted = await inTransaction(async (conn) => {
      const [upd] = await conn.query(
        `UPDATE crm_lead_quotations
            SET accepted_at = NOW(), accepted_name = ?, accepted_designation = ?, accepted_ip = ?, accepted_email = ?, responded_at = NOW()
          WHERE id = ? AND accepted_at IS NULL AND status <> 'CANCELLED'`,
        [name, designation || null, ip, emails.join(", "), q.row.id]
      );
      if (!upd.affectedRows) return false;
      if (gstNumber) await saveAcceptedGstNumber(conn, q.row, gstNumber);
      await logLeadHistory(conn, q.row.lead_id, "QUOTATION_ACCEPTED", {
        note: `${q.row.quotation_number} accepted online by ${name}${designation ? ` (${designation})` : ""}, phone ${phone}`.slice(0, 500),
        changedBy: null,
      });
      return true;
    });
    if (accepted) {
      notifyLead(q.row.lead_id, "QUOTATION_ACCEPTED", { extra: { reason: q.row.quotation_number, name, salesId: q.row.created_by } });
      // The service agreement, made from this quotation and emailed to the address they confirmed - in
      // the background, so the page does not wait for it and a mail problem never undoes the
      // acceptance. Only on the first acceptance (accepting again changes nothing above), so it is sent
      // once. When no agreement can be made (one already stands, details missing), the plain
      // acceptance confirmation goes instead.
      (async () => {
        let sent = false;
        try {
          sent = await sendAgreementForAcceptedQuotation(q.row.id);
        } catch (err) {
          console.error("Automatic agreement failed:", err?.message || err);
        }
        if (!sent) await emailAcceptanceConfirmation(q.row.id);
      })().catch((err) => console.error("Quotation acceptance email failed:", err?.message || err));
    }
    res.json(acceptSummary(await loadAcceptable(req.params.quotationId)));
  } catch (err) {
    console.error("Public quotation accept failed:", err);
    res.status(500).json({ error: "The quotation could not be accepted. Please try again." });
  }
});

// ---------------------------------------------------------------------------
// "Need more info" on a quotation - PUBLIC, like Accept. The NEED MORE INFO button in the PDF opens
// the web page /quotation/more-info/<id>?s=<signature>, which calls these.
//
// GET  /api/crm/public/quotations/:quotationId/more-info?s=   -> the same summary as Accept
// POST /api/crm/public/quotations/:quotationId/more-info?s=   { name, message? } -> records the request
//
// Records the name, message and time on the quotation (asking again replaces them), logs
// QUOTATION_INFO_REQUESTED in the lead's history and notifies the sales team. The lead's stage is not
// changed - the sales person calls the customer and decides. Refused once the quotation is accepted,
// withdrawn or past its validity, like Accept.
// ---------------------------------------------------------------------------
router.get("/public/quotations/:quotationId/more-info", async (req, res) => {
  try {
    if (!verifyInfoLink(req.params.quotationId, req.query.s)) {
      return res.status(403).json({ error: "This link is not valid. Please use the Need More Info button in the quotation we sent you." });
    }
    const q = await loadAcceptable(req.params.quotationId);
    if (!q) return res.status(404).json({ error: "This quotation is no longer available." });
    res.setHeader("Cache-Control", "private, no-store");
    res.json(acceptSummary(q));
  } catch (err) {
    console.error("Public quotation more-info (load) failed:", err);
    res.status(500).json({ error: "The quotation could not be opened. Please try again." });
  }
});

router.post("/public/quotations/:quotationId/more-info", async (req, res) => {
  try {
    if (!verifyInfoLink(req.params.quotationId, req.query.s)) {
      return res.status(403).json({ error: "This link is not valid. Please use the Need More Info button in the quotation we sent you." });
    }
    const name = typeof req.body?.name === "string" ? req.body.name.trim().replace(/\s+/g, " ") : "";
    const message = typeof req.body?.message === "string" ? req.body.message.trim().replace(/\r\n/g, "\n") : "";
    if (name.length < 2) return res.status(400).json({ error: "Please enter your name." });
    if (name.length > 120) return res.status(400).json({ error: "The name is too long." });
    if (message.length > 1000) return res.status(400).json({ error: "The message is too long (max 1000 characters)." });
    const phone = readInfoPhone(req.body?.phone);
    if (phone === false) return res.status(400).json({ error: "Please enter a valid 10-digit phone number." });
    // Who asked, as the sales team sees it: the name and the number to call back.
    const who = phone ? `${name} (${phone})` : name;

    const q = await loadAcceptable(req.params.quotationId);
    if (!q) return res.status(404).json({ error: "This quotation is no longer available." });
    if (q.state === "WITHDRAWN") return res.status(410).json({ error: "This quotation has been withdrawn. Please contact us for the latest one." });
    if (q.state === "EXPIRED") return res.status(410).json({ error: "This quotation has expired. Please contact us for an updated quotation." });
    if (q.state === "ACCEPTED") return res.status(409).json({ error: "This quotation is already accepted. Our team will be in touch with you." });

    const saved = await inTransaction(async (conn) => {
      const [upd] = await conn.query(
        `UPDATE crm_lead_quotations
            SET info_requested_at = NOW(), info_request_name = ?, info_request_message = ?, responded_at = NOW()
          WHERE id = ? AND accepted_at IS NULL AND status <> 'CANCELLED'`,
        [name, message || null, q.row.id]
      );
      if (!upd.affectedRows) return false;
      await logLeadHistory(conn, q.row.lead_id, "QUOTATION_INFO_REQUESTED", {
        note: `${q.row.quotation_number} more info asked by ${who}${message ? `: ${message}` : ""}`.slice(0, 500),
        changedBy: null,
      });
      return true;
    });
    if (saved) {
      notifyLead(q.row.lead_id, "QUOTATION_INFO_REQUESTED", { extra: { reason: q.row.quotation_number, name: who, message, salesId: q.row.created_by } });
      // The customer's confirmation email, in the background (never fails the request). Sent each time
      // they ask - asking again replaces the earlier question.
      emailInfoRequestConfirmation(q.row.id).catch((err) => console.error("Quotation more-info email failed:", err?.message || err));
    }
    res.json(acceptSummary(await loadAcceptable(req.params.quotationId)));
  } catch (err) {
    console.error("Public quotation more-info failed:", err);
    res.status(500).json({ error: "Your request could not be sent. Please try again." });
  }
});

// GET /api/crm/public/company-profile -- the company profile from the website, passed through as a
// download.
router.get("/public/company-profile", async (req, res) => {
  try {
    const upstream = await fetch(PROFILE_URL, { signal: AbortSignal.timeout(60000) });
    const type = upstream.headers.get("content-type") || "";
    if (!upstream.ok || !type.includes("pdf") || !upstream.body) {
      console.error("Company profile fetch failed:", upstream.status, type);
      return publicLinkError(res, 502, "The company profile could not be downloaded. Please try again.");
    }
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", 'attachment; filename="BestServe_Company_Profile.pdf"');
    const length = upstream.headers.get("content-length");
    if (length) res.setHeader("Content-Length", length);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=3600");
    Readable.fromWeb(upstream.body)
      .on("error", (err) => {
        console.error("Company profile stream failed:", err.message);
        res.destroy(err);
      })
      .pipe(res);
  } catch (err) {
    console.error("Company profile download failed:", err.message);
    publicLinkError(res, 502, "The company profile could not be downloaded. Please try again.");
  }
});

// ---------------------------------------------------------------------------
// POST /api/crm/leads/:id/mark-lost -- a genuine opportunity that doesn't
// close. Separate from /reject (telecaller-side, NOT_GENUINE) -- this is for
// a lead that was real but fell through later in the pipeline.
// ---------------------------------------------------------------------------
router.post("/leads/:id/mark-lost", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    if (!canManageLead(req, lead)) throw new HttpError(403, "You cannot close this lead");
    if (TERMINAL_STAGES.includes(lead.pipeline_stage)) throw new HttpError(400, `Cannot close a lead that is already ${lead.pipeline_stage}`);

    const reason = optionalText(req.body?.reason, 500);
    if (!reason) throw new HttpError(400, "reason is required");
    let lossReasonId = null;
    if (req.body?.loss_reason_id) {
      const [[lr]] = await pool.query("SELECT id FROM crm_lead_loss_reasons WHERE id = ? AND is_active = 1", [req.body.loss_reason_id]);
      if (!lr) throw new HttpError(400, "Invalid loss_reason_id");
      lossReasonId = lr.id;
    }

    await inTransaction(async (conn) => {
      const [upd] = await conn.query(
        "UPDATE crm_leads SET pipeline_stage = 'LOST', loss_reason_id = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?",
        [lossReasonId, lead.id, lead.row_version]
      );
      if (!upd.affectedRows) throw new HttpError(409, "This lead was just changed by someone else. Reload and try again.");
      await logLeadHistory(conn, lead.id, "MARK_LOST", { note: reason, changedBy: req.user.id });
    });
    notifyLead(lead.id, "LOST", { actorId: req.user.id, extra: { reason } });
    const [[updated]] = await pool.query("SELECT * FROM crm_leads WHERE id = ?", [lead.id]);
    res.json(updated);
  } catch (err) {
    sendError(res, err, "Failed to close lead");
  }
});

// ---------------------------------------------------------------------------
// Conversion date. converted_at is the business date a conversion counts on (targets, reports,
// Excel); recorded_at is when it was really entered and never changes. Only the Managing Director /
// Personal Assistant (and admin) may choose a date other than today - for customers converted
// before the app was in use. Any past date is allowed, never a future one. A chosen date is stored
// at noon, so it never slips into the day before.
// ---------------------------------------------------------------------------
const CONVERSION_DATE_ROLES = ["Managing Director", "Personal Assistant"];
const canSetConversionDate = (req) => req.user.role === "admin" || CONVERSION_DATE_ROLES.includes(req.user.role);
const istToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const prettyDate = (ymd) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

/** "YYYY-MM-DD" from the request, or null when not given. Throws 400 for a bad or future date. */
function readConversionDate(value) {
  if (value === undefined || value === null || value === "") return null;
  const ymd = String(value).slice(0, 10);
  if (!isValidDate(ymd)) throw new HttpError(400, "Enter a valid conversion date");
  if (ymd > istToday()) throw new HttpError(400, "The conversion date cannot be in the future");
  return ymd;
}

const CONVERSION_SELECT = `
  SELECT c.id, c.lead_id, c.company_id, c.converted_by, u.name AS converted_by_name,
         DATE_FORMAT(c.converted_at, '%Y-%m-%d %H:%i:%s') AS converted_at,
         DATE_FORMAT(c.recorded_at, '%Y-%m-%d %H:%i:%s') AS recorded_at,
         c.notes, c.contract_type, c.is_existing_customer,
         -- no company since conversions stopped making one: the lead's own name
         COALESCE(co.name, l.company_name, l.customer_name) AS company_name,
         l.assigned_sales_employee_id AS credited_to, cu.name AS credited_to_name
    FROM crm_lead_conversions c
    LEFT JOIN users u ON u.id = c.converted_by
    LEFT JOIN companies co ON co.id = c.company_id
    LEFT JOIN crm_leads l ON l.id = c.lead_id
    LEFT JOIN users cu ON cu.id = l.assigned_sales_employee_id`;

// ---------------------------------------------------------------------------
// POST /api/crm/leads/:id/convert-to-customer -- the deliberate conversion
// action. Records it in crm_lead_conversions (UNIQUE on lead_id enforces one
// conversion per lead) and moves the lead to CONVERTED. It does NOT create a
// companies row (that made duplicates; customers are set up by billing): the
// conversion has no company, except a lead made with "Existing customer", which
// converts into that company (migration 20261231_crm_conversion_company_optional.sql).
// Gated by CONVERT_LEAD specifically -- a step up from ordinary lead management.
//
// credit_to (optional): who the conversion counts for - the sales manager converting a sales
// executive's lead picks them or themselves. The lead's sales person becomes that person, so their
// target, Converted count and achievement show it (see CONVERTED_LEADS_SQL in the reports).
// ---------------------------------------------------------------------------
router.post("/leads/:id/convert-to-customer", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    if (req.user.role !== "admin" && !hasPerm(req, "CONVERT_LEAD")) throw new HttpError(403, "You do not have permission to convert leads");
    if (TERMINAL_STAGES.includes(lead.pipeline_stage)) throw new HttpError(400, `Cannot convert a lead that is ${lead.pipeline_stage}`);
    // Every lead is verified by a telecaller first - one still waiting for that is not a customer yet.
    if (UNVERIFIED_STAGES.includes(lead.pipeline_stage)) {
      throw new HttpError(400, "This lead has not been verified yet. It can be converted once it is qualified.");
    }

    const [[already]] = await pool.query("SELECT id FROM crm_lead_conversions WHERE lead_id = ?", [lead.id]);
    if (already) throw new HttpError(409, "This lead has already been converted");
    const notes = optionalText(req.body?.notes, 500);
    // One-time service or AMC. It is asked when a quotation is saved; older app builds still send it
    // at conversion. Not sent = the latest standing quotation's choice, so reports that read the
    // conversion still see it.
    let contractType = null;
    if (req.body?.contract_type !== undefined && req.body?.contract_type !== null && req.body?.contract_type !== "") {
      if (!["ONE_TIME", "AMC"].includes(req.body.contract_type)) throw new HttpError(400, "contract_type must be ONE_TIME or AMC");
      contractType = req.body.contract_type;
    } else {
      const [[quoted]] = await pool.query(
        `SELECT JSON_UNQUOTE(JSON_EXTRACT(d.content, '$.contractType')) AS kind
           FROM crm_lead_quotations q JOIN crm_lead_quotation_documents d ON d.quotation_id = q.id
          WHERE q.lead_id = ? AND q.status <> 'CANCELLED'
            AND JSON_UNQUOTE(JSON_EXTRACT(d.content, '$.contractType')) IN ('ONE_TIME', 'AMC')
          ORDER BY q.created_at DESC LIMIT 1`,
        [lead.id]
      );
      if (quoted) contractType = quoted.kind;
    }
    // The closure amount: the deal's final amount, agreed at conversion - it replaces the lead's
    // approximate quote and is what the conversion counts for in targets / reports. Not given (the
    // web form) = the latest quotation's total, when a quotation was sent; else the lead keeps its amount.
    let amount = null;
    if (req.body?.amount !== undefined && req.body?.amount !== null && req.body?.amount !== "") {
      amount = Number(req.body.amount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000) throw new HttpError(400, "Enter a valid amount");
      amount = Math.round(amount * 100) / 100;
    } else {
      const [[latest]] = await pool.query(
        `SELECT total_amount FROM crm_lead_quotations
          WHERE lead_id = ? AND status <> 'CANCELLED' ORDER BY sent_at DESC, created_at DESC LIMIT 1`,
        [lead.id]
      );
      if (latest && Number(latest.total_amount) > 0) amount = Number(latest.total_amount);
    }

    // Who it counts for. Only someone who manages leads may credit another person.
    let creditTo = null;
    if (req.body?.credit_to !== undefined && req.body?.credit_to !== null && req.body?.credit_to !== "") {
      const wanted = Number(req.body.credit_to);
      if (wanted !== Number(req.user.id) && req.user.role !== "admin" && !hasPerm(req, "MANAGE_LEADS")) {
        throw new HttpError(403, "You cannot count this conversion for someone else");
      }
      creditTo = await findLeadAssignee(pool, wanted, req.user.id);
      if (!creditTo) throw new HttpError(400, "Choose who this conversion counts for");
    }

    // converted_on (optional): the date the customer really converted. Today (or not given) = now,
    // as before; another date only from the Managing Director / Personal Assistant.
    let convertedOn = readConversionDate(req.body?.converted_on);
    if (convertedOn === istToday()) convertedOn = null;
    if (convertedOn && !canSetConversionDate(req)) {
      throw new HttpError(403, "Only the Managing Director or Personal Assistant can choose the conversion date");
    }

    const conversionId = uuid();
    // A lead for a customer we already have ("Existing? > Customer"): it converts into that company.
    // Else no company at all - the companies table is left alone (billing sets customers up).
    const existingCompanyId = await activeCompanyId(pool, await leadCustomerCompanyId(pool, lead.id));
    let companyName = (lead.company_name || lead.customer_name || "Customer").slice(0, 150);
    if (existingCompanyId) {
      const [[co]] = await pool.query("SELECT name, display_name FROM companies WHERE id = ?", [existingCompanyId]);
      companyName = (co?.display_name || co?.name || companyName).slice(0, 150);
    }

    await inTransaction(async (conn) => {
      const newCompanyId = existingCompanyId || null;
      if (convertedOn) {
        await conn.query(
          "INSERT INTO crm_lead_conversions (id, lead_id, company_id, converted_by, converted_at, notes, contract_type) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [conversionId, lead.id, newCompanyId, req.user.id, `${convertedOn} 12:00:00`, notes, contractType]
        );
      } else {
        await conn.query(
          "INSERT INTO crm_lead_conversions (id, lead_id, company_id, converted_by, notes, contract_type) VALUES (?, ?, ?, ?, ?, ?)",
          [conversionId, lead.id, newCompanyId, req.user.id, notes, contractType]
        );
      }
      const [upd] = await conn.query(
        "UPDATE crm_leads SET pipeline_stage = 'CONVERTED', lead_status = 'converted', row_version = row_version + 1 WHERE id = ? AND row_version = ?",
        [lead.id, lead.row_version]
      );
      if (!upd.affectedRows) throw new HttpError(409, "This lead was just changed by someone else. Reload and try again.");
      if (amount !== null && amount !== Number(lead.amount)) {
        await conn.query("UPDATE crm_leads SET amount = ? WHERE id = ?", [amount, lead.id]);
      }
      if (creditTo && Number(lead.assigned_sales_employee_id) !== creditTo.id) {
        await conn.query("UPDATE crm_leads SET assigned_sales_employee_id = ? WHERE id = ?", [creditTo.id, lead.id]);
      }
      const amountNote = amount !== null && amount !== Number(lead.amount) ? ` (amount ${Number(lead.amount) || 0} -> ${amount})` : "";
      const creditNote = creditTo && creditTo.id !== Number(req.user.id) ? ` - counted for ${creditTo.name}` : "";
      const kindNote = contractType ? ` (${contractType === "AMC" ? "AMC" : "one-time"})` : "";
      const dateNote = convertedOn ? ` - converted on ${prettyDate(convertedOn)}` : "";
      await logLeadHistory(conn, lead.id, "CONVERTED", {
        note: `${existingCompanyId ? "Converted - existing customer" : "Converted to customer"} "${companyName}"${kindNote}${amountNote}${creditNote}${dateNote}${notes ? `: ${notes}` : ""}`.slice(0, 500),
        changedBy: req.user.id,
      });
    });

    const [[conversion]] = await pool.query(`${CONVERSION_SELECT} WHERE c.id = ?`, [conversionId]);
    notifyLead(lead.id, "CONVERTED", { actorId: req.user.id });
    res.status(201).json(conversion);
  } catch (err) {
    sendError(res, err, "Failed to convert lead");
  }
});

// PUT /api/crm/leads/:id/conversion/contract-type { contract_type: ONE_TIME | AMC } -- for a customer
// converted before One-time / AMC was asked at conversion: the sales manager sets it once. Only an
// empty one is filled; a type already chosen is never changed here.
router.put("/leads/:id/conversion/contract-type", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    if (req.user.role !== "admin" && !hasPerm(req, "MANAGE_LEADS")) throw new HttpError(403, "Only a sales manager can set this");
    const kind = req.body?.contract_type;
    if (!["ONE_TIME", "AMC"].includes(kind)) throw new HttpError(400, "contract_type must be ONE_TIME or AMC");
    const [[conversion]] = await pool.query("SELECT id, contract_type FROM crm_lead_conversions WHERE lead_id = ?", [lead.id]);
    if (!conversion) throw new HttpError(400, "This lead has not been converted");
    if (conversion.contract_type) throw new HttpError(409, "One-time / AMC is already set for this customer");

    await inTransaction(async (conn) => {
      const [upd] = await conn.query("UPDATE crm_lead_conversions SET contract_type = ? WHERE id = ? AND contract_type IS NULL", [kind, conversion.id]);
      if (!upd.affectedRows) throw new HttpError(409, "One-time / AMC is already set for this customer");
      await logLeadHistory(conn, lead.id, "CONTRACT_TYPE_SET", {
        note: `Service type set: ${kind === "AMC" ? "AMC" : "One-time"}`,
        changedBy: req.user.id,
      });
    });
    res.json({ lead_id: lead.id, contract_type: kind });
  } catch (err) {
    sendError(res, err, "Failed to set One-time / AMC");
  }
});

// GET /api/crm/leads/:id/conversion
router.get("/leads/:id/conversion", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    const [[conversion]] = await pool.query(`${CONVERSION_SELECT} WHERE c.lead_id = ?`, [lead.id]);
    if (!conversion) throw new HttpError(404, "This lead has not been converted");
    res.json(conversion);
  } catch (err) {
    sendError(res, err, "Failed to load conversion");
  }
});

// ---------------------------------------------------------------------------
// PUT /api/crm/leads/:id/conversion { converted_on?, credit_to? } -- corrects a conversion that is
// already saved (e.g. converted in the app last month, but the customer really converted earlier).
//   converted_on: the conversion date - Managing Director / Personal Assistant / admin only; never
//                 in the future. Moves the conversion into that day's month in targets and reports.
//   credit_to:    who the conversion counts for (the lead's sales person) - the heads of sales
//                 (sales manager, MD, PA, admin), as at conversion.
// Each change is written to the lead's history. recorded_at is never changed.
// ---------------------------------------------------------------------------
router.put("/leads/:id/conversion", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    const [[conversion]] = await pool.query(
      "SELECT id, DATE_FORMAT(converted_at, '%Y-%m-%d') AS converted_on FROM crm_lead_conversions WHERE lead_id = ?",
      [lead.id]
    );
    if (!conversion) throw new HttpError(400, "This lead has not been converted");

    const wantsDate = req.body?.converted_on !== undefined && req.body?.converted_on !== null && req.body?.converted_on !== "";
    const wantsPerson = req.body?.credit_to !== undefined && req.body?.credit_to !== null && req.body?.credit_to !== "";
    if (!wantsDate && !wantsPerson) throw new HttpError(400, "Nothing to change");

    let newDate = null;
    if (wantsDate) {
      if (!canSetConversionDate(req)) throw new HttpError(403, "Only the Managing Director or Personal Assistant can change the conversion date");
      newDate = readConversionDate(req.body.converted_on);
      if (newDate === conversion.converted_on) newDate = null;
    }

    let creditTo = null;
    if (wantsPerson) {
      if (!isLeadHead(req)) throw new HttpError(403, "Only a sales manager, the Managing Director or the Personal Assistant can change who this conversion counts for");
      creditTo = await findLeadAssignee(pool, Number(req.body.credit_to), req.user.id);
      if (!creditTo) throw new HttpError(400, "Choose who this conversion counts for");
      if (Number(lead.assigned_sales_employee_id) === creditTo.id) creditTo = null;
    }

    if (!newDate && !creditTo) throw new HttpError(400, "Nothing has changed");

    await inTransaction(async (conn) => {
      if (newDate) {
        await conn.query("UPDATE crm_lead_conversions SET converted_at = ? WHERE id = ?", [`${newDate} 12:00:00`, conversion.id]);
        await logLeadHistory(conn, lead.id, "CONVERSION_DATE_CHANGED", {
          note: `Conversion date changed from ${prettyDate(conversion.converted_on)} to ${prettyDate(newDate)}`,
          changedBy: req.user.id,
        });
      }
      if (creditTo) {
        const [upd] = await conn.query(
          "UPDATE crm_leads SET assigned_sales_employee_id = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?",
          [creditTo.id, lead.id, lead.row_version]
        );
        if (!upd.affectedRows) throw new HttpError(409, "This lead was just changed by someone else. Reload and try again.");
        const [[before]] = lead.assigned_sales_employee_id
          ? await conn.query("SELECT name FROM users WHERE id = ?", [lead.assigned_sales_employee_id])
          : [[null]];
        await logLeadHistory(conn, lead.id, "CONVERSION_CREDIT_CHANGED", {
          note: `Conversion now counts for ${creditTo.name}${before?.name ? ` (was ${before.name})` : ""}`.slice(0, 500),
          changedBy: req.user.id,
        });
      }
    });

    const [[updated]] = await pool.query(`${CONVERSION_SELECT} WHERE c.lead_id = ?`, [lead.id]);
    res.json(updated);
  } catch (err) {
    sendError(res, err, "Failed to update the conversion");
  }
});

// ---------------------------------------------------------------------------
// GET / PUT / DELETE /api/crm/my-signature -- the caller's OWN signature image, printed above
// their name on the quotations they generate. Nobody can see or change anyone else's.
// PUT: multipart field "file", a PNG or JPG photo up to 2 MB.
// ---------------------------------------------------------------------------
const signatureUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_SIGNATURE_BYTES, files: 1 } });

router.get("/my-signature", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const row = await findSignature(req.user.id);
    if (!row) throw new HttpError(404, "No signature uploaded yet");
    const buffer = await streamToBuffer(await minioClient.getObject(process.env.MINIO_BUCKET, row.object_key));
    res.setHeader("Content-Type", signatureImageType(buffer) || "application/octet-stream");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Uploaded-At", new Date(row.uploaded_at).toISOString());
    res.setHeader("Access-Control-Expose-Headers", "X-Uploaded-At");
    res.send(buffer);
  } catch (err) {
    sendError(res, err, "Failed to load your signature");
  }
});

router.put("/my-signature", auth, requirePermission("CRM_VIEW_LEAD"), (req, res) => {
  signatureUpload.single("file")(req, res, async (uploadErr) => {
    try {
      if (uploadErr) {
        throw new HttpError(400, uploadErr.code === "LIMIT_FILE_SIZE" ? "The photo is too large (max 2 MB)" : "Could not read the uploaded photo");
      }
      const buffer = req.file?.buffer;
      if (!buffer?.length) throw new HttpError(400, "Choose a photo of your signature");
      const type = signatureImageType(buffer);
      if (!type) throw new HttpError(400, "Upload a PNG or JPG photo");
      if (!(await minioClient.bucketExists(process.env.MINIO_BUCKET))) {
        await minioClient.makeBucket(process.env.MINIO_BUCKET, process.env.MINIO_REGION || "us-east-1");
      }
      const objectKey = `user-signatures/${req.user.id}/${uuid()}.${type === "image/png" ? "png" : "jpg"}`;
      await minioClient.putObject(process.env.MINIO_BUCKET, objectKey, buffer, buffer.length, { "Content-Type": type });
      const old = await findSignature(req.user.id);
      await pool.query(
        `INSERT INTO user_signatures (user_id, object_key, content_type) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE object_key = VALUES(object_key), content_type = VALUES(content_type), uploaded_at = CURRENT_TIMESTAMP`,
        [req.user.id, objectKey, type]
      );
      // The replaced image is no longer used anywhere (generated PDFs carry their own copy).
      if (old?.object_key) await minioClient.removeObject(process.env.MINIO_BUCKET, old.object_key).catch(() => {});
      res.json({ ok: true, uploaded_at: new Date().toISOString() });
    } catch (err) {
      sendError(res, err, "Failed to save your signature");
    }
  });
});

router.delete("/my-signature", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const old = await findSignature(req.user.id);
    if (old) {
      await pool.query("DELETE FROM user_signatures WHERE user_id = ?", [req.user.id]);
      await minioClient.removeObject(process.env.MINIO_BUCKET, old.object_key).catch(() => {});
    }
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err, "Failed to remove your signature");
  }
});

module.exports = router;
