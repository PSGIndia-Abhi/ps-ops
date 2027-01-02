const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const multer = require("multer");
const minioClient = require("../lib/minio");
const {
  uuid, logLeadHistory, hasPerm, resolveVisibleUserIds, isOwnLead, isHiddenSalesOwnLead, loadIndustryTypes, readGstNumber,
} = require("../utils/crmLeadManagement");
const { normalizeAgreementContent, renderAgreementPdf, AgreementInputError } = require("../utils/crmAgreementDocument");
const { loadSignatureImage, streamToBuffer } = require("../utils/userSignature");
const { buildAgreementEmail, verifyAgreementLink } = require("../utils/quotationEmail");
const { sendQuotationEmail: sendClientEmail } = require("../utils/mailer");
const { agreementAcceptUrl, verifyAgreementAcceptLink, agreementInfoUrl, verifyAgreementInfoLink } = require("../utils/quotationAccept");
const { notifyLead } = require("../utils/crmLeadNotifications");

// ---------------------------------------------------------------------------
// Service agreements for converted commercial leads (customers).
//
//   GET  /api/crm/leads/:id/agreements                     -> the lead's agreements, newest first, and the final one
//   GET  /api/crm/leads/:id/agreements/prefill             -> form defaults (customer, quotation rows)
//   POST /api/crm/leads/:id/agreements/preview             -> the PDF, nothing saved
//   POST /api/crm/leads/:id/agreements                     -> numbers it (AG-YYYY-NNNNNN), stores the PDF
//   GET  /api/crm/leads/:id/agreements/:agreementId/pdf    -> the generated agreement
//   GET  /api/crm/leads/:id/agreements/:agreementId/content-> what went into it (to make another from it)
//   POST /api/crm/leads/:id/agreements/final               -> upload / replace THE final (signed) agreement
//   GET  /api/crm/leads/:id/agreements/:agreementId/signed -> a signed copy
//   POST /api/crm/leads/:id/agreements/:agreementId/send-email -> emails it to the customer (designed email)
//   GET  /api/crm/public/agreements/:agreementId/pdf       -> PUBLIC signed download link from that email
//   GET|POST /api/crm/public/agreements/:agreementId/accept    -> PUBLIC Accept Agreement page (signed link)
//   GET|POST /api/crm/public/agreements/:agreementId/more-info -> PUBLIC Need More Info page (signed link)
//
// Made by itself too: when the customer accepts a quotation online, sendAgreementForAcceptedQuotation()
// makes the agreement from that quotation (signed by whoever made the quotation) and emails it with
// ACCEPT AGREEMENT / NEED MORE INFO. Accepting it online stamps the final PDF and emails the final copy.
//
// Sales managers (MANAGE_LEADS) and admin only - making, seeing and uploading; sales executives
// never see agreements. Any number can be made; each new one cancels the older ones (only the
// newest is active). A customer has ONE final agreement: the uploaded signed copy, kept on the
// active agreement - uploading again replaces it.
// ---------------------------------------------------------------------------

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
const nextAgreementNumber = async (conn) => {
  const [[locked]] = await conn.query("SELECT value FROM sequences WHERE name = 'crm_agreement_number' FOR UPDATE");
  if (!locked) throw new Error("The crm_agreement_number sequence is missing - run the agreements migration");
  const next = Number(locked.value) + 1;
  await conn.query("UPDATE sequences SET value = ? WHERE name = 'crm_agreement_number'", [next]);
  return `AG-${new Date().getFullYear()}-${String(next).padStart(6, "0")}`;
};
async function ensureBucket() {
  if (!(await minioClient.bucketExists(process.env.MINIO_BUCKET))) {
    await minioClient.makeBucket(process.env.MINIO_BUCKET, process.env.MINIO_REGION || "us-east-1");
  }
}

const AGREEMENT_COLUMNS = `
  a.id, a.lead_id, a.agreement_number, a.status, a.monthly_amount,
  DATE_FORMAT(a.term_start, '%Y-%m-%d') AS term_start, DATE_FORMAT(a.term_end, '%Y-%m-%d') AS term_end,
  a.pdf_object_key IS NOT NULL AS has_pdf, a.signed_object_key IS NOT NULL AS has_signed,
  DATE_FORMAT(a.signed_uploaded_at, '%Y-%m-%d %H:%i:%s') AS signed_uploaded_at, su.name AS signed_uploaded_by_name,
  a.created_by, cu.name AS created_by_name, DATE_FORMAT(a.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
  JSON_UNQUOTE(JSON_EXTRACT(a.content, '$.customer.name')) AS client_name,
  a.quotation_id, a.sent_to,
  DATE_FORMAT(a.accepted_at, '%Y-%m-%d %H:%i:%s') AS accepted_at, a.accepted_name, a.accepted_designation,
  DATE_FORMAT(a.info_requested_at, '%Y-%m-%d %H:%i:%s') AS info_requested_at, a.info_request_name, a.info_request_message,
  (SELECT DATE_FORMAT(MAX(h.changed_at), '%Y-%m-%d %H:%i:%s') FROM crm_lead_history h
    WHERE h.lead_id = a.lead_id AND h.action = 'AGREEMENT_EMAILED' AND h.note LIKE CONCAT(a.agreement_number, ' %')) AS last_emailed_at,
  (SELECT u.name FROM crm_lead_history h LEFT JOIN users u ON u.id = h.changed_by
    WHERE h.lead_id = a.lead_id AND h.action = 'AGREEMENT_EMAILED' AND h.note LIKE CONCAT(a.agreement_number, ' %')
    ORDER BY h.changed_at DESC, h.id DESC LIMIT 1) AS last_emailed_by
`;
const AGREEMENT_FROM = `
  FROM crm_lead_agreements a
  LEFT JOIN users cu ON cu.id = a.created_by
  LEFT JOIN users su ON su.id = a.signed_uploaded_by
`;
const shape = (r) => ({
  ...r,
  monthly_amount: Number(r.monthly_amount),
  has_pdf: Boolean(r.has_pdf),
  has_signed: Boolean(r.has_signed),
  file_name: fileName(r.client_name, r.created_at, false),
  signed_file_name: fileName(r.client_name, r.created_at, true),
});

// CLIENTNAME_AGREEMENT_YEAR.pdf / CLIENTNAME_AGREEMENT_SIGNED_YEAR.pdf
function fileName(clientName, createdAt, signed) {
  const name = String(clientName || "Customer").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "Customer";
  const year = /^\d{4}/.test(String(createdAt || "")) ? String(createdAt).slice(0, 4) : String(new Date().getFullYear());
  return `${name}_AGREEMENT${signed ? "_SIGNED" : ""}_${year}.pdf`;
}

async function loadVisibleLead(req, leadId) {
  const [[lead]] = await pool.query("SELECT * FROM crm_leads WHERE id = ? AND lead_type = 'commercial'", [leadId]);
  if (!lead) throw new HttpError(404, "Lead not found");
  const visibleIds = await resolveVisibleUserIds(pool, req);
  if (visibleIds !== null && !isOwnLead(lead, req.user.id) && !visibleIds.some((id) => isOwnLead(lead, id))) {
    throw new HttpError(404, "Lead not found");
  }
  if (await isHiddenSalesOwnLead(pool, req, lead)) throw new HttpError(404, "Lead not found");
  return lead;
}
const isConverted = (lead) => lead.lead_status === "converted" || ["WON", "CONVERTED"].includes(lead.pipeline_stage);
const canManage = (req) => req.user.role === "admin" || hasPerm(req, "MANAGE_LEADS");

// Seeing agreements: sales managers and admin only.
function precheckRead(req, res, next) {
  if (!canManage(req)) return sendError(res, new HttpError(403, "Only a sales manager can see agreements"));
  next();
}

// Making an agreement / uploading the signed copy: a sales manager, on a customer.
async function precheckWrite(req, res, next) {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    if (!canManage(req)) throw new HttpError(403, "Only a sales manager can make agreements");
    if (!isConverted(lead)) throw new HttpError(400, "An agreement can be made once the lead is converted to a customer");
    req.lead = lead;
    next();
  } catch (err) {
    sendError(res, err, "Failed to save the agreement");
  }
}

function readContent(body) {
  try {
    return normalizeAgreementContent(body);
  } catch (err) {
    if (err instanceof AgreementInputError) throw new HttpError(400, err.message);
    throw err;
  }
}

// Who signs for BestServe by default: the manager making it (their org designation, else role).
async function signatoryFor(userId) {
  const [[u]] = await pool.query(
    `SELECT u.name, r.name AS role,
            (SELECT d.name FROM user_org_units uo JOIN designations d ON d.id = uo.designation_id
              WHERE uo.user_id = u.id AND (uo.effective_to IS NULL OR uo.effective_to >= CURDATE())
              ORDER BY uo.is_primary DESC, uo.effective_from DESC LIMIT 1) AS designation
       FROM users u LEFT JOIN roles r ON r.id = u.role_id
      WHERE u.id = ?`,
    [userId]
  );
  if (!u) return { name: "", designation: "" };
  // "sales_manager" / "sales manager" -> "Sales Manager" (a designation already in mixed case stays as it is)
  const title = (v) => {
    const t = String(v || "").replace(/_/g, " ").trim();
    return t === t.toLowerCase() ? t.replace(/\b\w/g, (ch) => ch.toUpperCase()) : t;
  };
  return { name: u.name || "", designation: title(u.designation || u.role) };
}

// The word used for the customer in the agreement text: the lead's industry type's agreement word,
// from the Industry Types master ("Company" when the lead has none).
async function agreementWordFor(industryCode) {
  if (!industryCode) return "Company";
  const type = (await loadIndustryTypes(pool)).find((t) => t.code === industryCode);
  return type?.agreement_word || "Company";
}
// "The Promont Tata Housing" -> "PROMONT"
function shortNameOf(name) {
  const words = String(name || "").replace(/[^A-Za-z0-9& ]+/g, " ").split(/\s+/).filter(Boolean);
  const first = words.find((w) => !/^(the|m\/s|ms|mr|mrs)$/i.test(w)) || words[0] || "Customer";
  return first.toUpperCase().slice(0, 40);
}
const joinAnd = (list) => (list.length <= 1 ? list[0] || "" : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);
const toIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// ---------------------------------------------------------------------------

router.get("/leads/:id/agreements", auth, requirePermission("CRM_VIEW_LEAD"), precheckRead, async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    const [rows] = await pool.query(`SELECT ${AGREEMENT_COLUMNS} ${AGREEMENT_FROM} WHERE a.lead_id = ? ORDER BY a.created_at DESC`, [lead.id]);
    const agreements = rows.map(shape);
    // The final agreement: the signed copy uploaded last (there is one).
    const held = agreements
      .filter((a) => a.has_signed)
      .sort((x, y) => String(y.signed_uploaded_at).localeCompare(String(x.signed_uploaded_at)))[0];
    const final = held
      ? {
          agreement_id: held.id,
          agreement_number: held.agreement_number,
          file_name: held.signed_file_name,
          uploaded_at: held.signed_uploaded_at,
          uploaded_by_name: held.signed_uploaded_by_name,
        }
      : null;
    res.json({ can_manage: isConverted(lead), agreements, final });
  } catch (err) {
    sendError(res, err, "Failed to load agreements");
  }
});

// Form defaults: the customer from the lead, the closure amount, and the latest quotation's
// address, contract period and treatment rows (Annexure-1). Everything stays editable on the form.
//
/**
 * The agreement's details from the lead and a quotation (the latest standing one, or `quotationId`):
 * { quotation: { id, number } | null, content } - what the form starts from, and what an agreement
 * made by itself is made of. `userId` signs for BestServe.
 */
async function buildPrefill(lead, userId, quotationId = null) {
  const [[conv]] = await pool.query(
    "SELECT co.name AS company_name FROM crm_lead_conversions c LEFT JOIN companies co ON co.id = c.company_id WHERE c.lead_id = ?",
    [lead.id]
  );
  const [[q]] = await pool.query(
    `SELECT q.id, q.quotation_number, d.content
       FROM crm_lead_quotations q JOIN crm_lead_quotation_documents d ON d.quotation_id = q.id
      WHERE q.lead_id = ? AND q.status <> 'CANCELLED' ${quotationId ? "AND q.id = ?" : ""}
      ORDER BY q.sent_at DESC, q.created_at DESC LIMIT 1`,
    quotationId ? [lead.id, quotationId] : [lead.id]
  );
  const content = q ? (typeof q.content === "string" ? JSON.parse(q.content) : q.content) : null;
  const services = (content?.services || []).map((s) => ({
    name: s.name,
    rows: (s.rows || []).map((r) => ({
      defense_area: r.defense_area || "", material_used: r.material_used || "", treatment_area: r.treatment_area || "", frequency: r.frequency || "",
    })),
  }));
  const name = content?.customer?.name || conv?.company_name || lead.company_name || lead.customer_name || "";
  const months = Number(content?.contractMonths) || 12;
  const start = new Date();
  const end = new Date(start.getFullYear(), start.getMonth() + months, start.getDate() - 1);
  // "Weekly Thrice Rat Control / Monitoring, Monthly Twice Cockroaches Control, ..."
  const frequencySummary = services
    .map((s) => `${[...new Set(s.rows.map((r) => r.frequency).filter(Boolean))].join(" / ")} ${s.name}`.trim())
    .join(", ");
  const amount = Number(lead.amount) > 0 ? Number(lead.amount) : Number(content?.totals?.final) || 0;
  // The customer's signatory, from "Represented by": "Ramesh (Facility Manager)" -> Ramesh / Facility Manager.
  const representative = content?.customer?.attention || lead.customer_name || "";
  const rep = /^(.+?)\s*\((.+)\)\s*$/.exec(representative);

  return {
    quotation: q ? { id: q.id, number: q.quotation_number } : null,
    content: {
      customer: {
        name,
        shortName: shortNameOf(name),
        industryWord: await agreementWordFor(lead.industry_type),
        address: content?.customer?.address || lead.location || "",
        representative,
        // For the Notice clause (editable on the form).
        email: splitEmails(lead.customer_email).join(", ").slice(0, 200),
        mobile: String(lead.phone || "").trim().slice(0, 40),
      },
      signatory: await signatoryFor(userId),
      customerSignatory: { name: rep ? rep[1] : representative, designation: rep ? rep[2] : "", date: toIso(start) },
      termStart: toIso(start),
      termEnd: toIso(end),
      signingDate: toIso(start),
      pestsCovered: joinAnd(services.map((s) => s.name)),
      frequencySummary,
      servicesPhrase: joinAnd(services.map((s) => s.name)),
      monthlyCharge: amount,
      months,
      total: Math.round(amount * months * 100) / 100,
      services,
      quotationId: q ? q.id : null,
    },
  };
}

router.get("/leads/:id/agreements/prefill", auth, requirePermission("CRM_VIEW_LEAD"), precheckWrite, async (req, res) => {
  try {
    res.json(await buildPrefill(req.lead, req.user.id));
  } catch (err) {
    sendError(res, err, "Failed to load the agreement details");
  }
});

router.post("/leads/:id/agreements/preview", auth, requirePermission("CRM_VIEW_LEAD"), precheckWrite, async (req, res) => {
  try {
    const content = readContent(req.body);
    // The creator's own signature goes in BestServe's "Signature with company seal" box.
    const signature = await loadSignatureImage(req.user.id);
    const pdf = await renderAgreementPdf(content, { number: "", draft: true, signature });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "inline; filename=\"agreement-preview.pdf\"");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(pdf);
  } catch (err) {
    sendError(res, err, "Failed to preview the agreement");
  }
});

router.post("/leads/:id/agreements", auth, requirePermission("CRM_VIEW_LEAD"), precheckWrite, async (req, res) => {
  const lead = req.lead;
  let objectKey = null;
  try {
    const content = readContent(req.body);
    const agreementId = uuid();
    objectKey = `crm-agreements/${lead.id}/${agreementId}.pdf`;
    await ensureBucket();
    // The creator's own signature, printed in BestServe's "Signature with company seal" box.
    const signature = await loadSignatureImage(req.user.id);

    const number = await inTransaction(async (conn) => {
      const n = await nextAgreementNumber(conn);
      const pdf = await renderAgreementPdf(content, { number: n, draft: false, signature });
      await minioClient.putObject(process.env.MINIO_BUCKET, objectKey, pdf, pdf.length, { "Content-Type": "application/pdf" });
      await conn.query(
        `INSERT INTO crm_lead_agreements (id, lead_id, agreement_number, status, term_start, term_end, monthly_amount, content, pdf_object_key, created_by)
         VALUES (?, ?, ?, 'CREATED', ?, ?, ?, ?, ?, ?)`,
        [agreementId, lead.id, n, content.termStart, content.termEnd, content.monthlyCharge, JSON.stringify(content), objectKey, req.user.id]
      );
      // Only the newest agreement is active - the older ones are cancelled (their PDFs stay viewable;
      // the final signed copy stays until a new one is uploaded).
      await conn.query(
        "UPDATE crm_lead_agreements SET status = 'CANCELLED' WHERE lead_id = ? AND id <> ? AND status <> 'CANCELLED'",
        [lead.id, agreementId]
      );
      await logLeadHistory(conn, lead.id, "AGREEMENT_CREATED", {
        note: `${n}: ${content.customer.name}, ${content.termStart} to ${content.termEnd}, Rs. ${content.monthlyCharge} per month`.slice(0, 500),
        changedBy: req.user.id,
      });
      return n;
    });

    const [[row]] = await pool.query(`SELECT ${AGREEMENT_COLUMNS} ${AGREEMENT_FROM} WHERE a.id = ?`, [agreementId]);
    res.status(201).json({ ...shape(row), agreement_number: number });
  } catch (err) {
    if (objectKey) minioClient.removeObject(process.env.MINIO_BUCKET, objectKey).catch(() => {});
    sendError(res, err, "Failed to create the agreement");
  }
});

async function loadAgreement(req) {
  const lead = await loadVisibleLead(req, req.params.id);
  const [[row]] = await pool.query(
    `SELECT a.*, DATE_FORMAT(a.created_at, '%Y-%m-%d %H:%i:%s') AS created_at_text,
            JSON_UNQUOTE(JSON_EXTRACT(a.content, '$.customer.name')) AS client_name
       FROM crm_lead_agreements a WHERE a.id = ? AND a.lead_id = ?`,
    [req.params.agreementId, lead.id]
  );
  if (!row) throw new HttpError(404, "Agreement not found");
  return { lead, row };
}

async function streamPdf(res, objectKey, name) {
  const stream = await minioClient.getObject(process.env.MINIO_BUCKET, objectKey);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
  res.setHeader("X-Content-Type-Options", "nosniff");
  stream.on("error", (err) => {
    console.error("Agreement PDF stream failed:", err.message);
    res.destroy(err);
  });
  stream.pipe(res);
}

// ?letterhead=1: the same agreement laid out for printing on the company letterhead (no header /
// footer of ours, room left for the printed ones), made fresh from the saved details.
router.get("/leads/:id/agreements/:agreementId/pdf", auth, requirePermission("CRM_VIEW_LEAD"), precheckRead, async (req, res) => {
  try {
    const { row } = await loadAgreement(req);
    if (req.query.letterhead === "1") {
      const content = typeof row.content === "string" ? JSON.parse(row.content) : row.content;
      // The signature of whoever created the agreement (not of the person opening it).
      const signature = row.created_by ? await loadSignatureImage(row.created_by) : null;
      const pdf = await renderAgreementPdf(content, { number: row.agreement_number, draft: false, letterhead: true, signature });
      const name = fileName(row.client_name, row.created_at_text, false).replace(/\.pdf$/i, "_LETTERHEAD.pdf");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`);
      res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(pdf);
    }
    if (!row.pdf_object_key) throw new HttpError(404, "This agreement has no PDF");
    await streamPdf(res, row.pdf_object_key, fileName(row.client_name, row.created_at_text, false));
  } catch (err) {
    sendError(res, err, "Failed to load the agreement");
  }
});

router.get("/leads/:id/agreements/:agreementId/content", auth, requirePermission("CRM_VIEW_LEAD"), precheckRead, async (req, res) => {
  try {
    const { row } = await loadAgreement(req);
    res.json(typeof row.content === "string" ? JSON.parse(row.content) : row.content);
  } catch (err) {
    sendError(res, err, "Failed to load the agreement");
  }
});

// The signed copy: one PDF (max 15 MB). Uploading again replaces the earlier signed copy.
const MAX_SIGNED_BYTES = 15 * 1024 * 1024;
const signedUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_SIGNED_BYTES, files: 1 } });
function acceptSignedPdf(req, res, next) {
  signedUpload.single("file")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "File is too large (max 15 MB)" });
    return res.status(400).json({ error: "Invalid upload. Send one PDF in the 'file' field." });
  });
}

// The final agreement: the signed copy, kept on the active (newest) agreement. Uploading again
// replaces it - wherever the earlier one was kept, it is removed.
router.post("/leads/:id/agreements/final", auth, requirePermission("CRM_VIEW_LEAD"), precheckWrite, acceptSignedPdf, async (req, res) => {
  const lead = req.lead;
  let objectKey = null;
  try {
    if (!req.file) throw new HttpError(400, "Choose the signed agreement (PDF)");
    const isPdf = req.file.mimetype === "application/pdf" && req.file.buffer.subarray(0, 5).toString("latin1") === "%PDF-";
    if (!isPdf) throw new HttpError(400, "The signed agreement must be a PDF file");
    const [[active]] = await pool.query(
      "SELECT id, agreement_number FROM crm_lead_agreements WHERE lead_id = ? AND status <> 'CANCELLED' ORDER BY created_at DESC LIMIT 1",
      [lead.id]
    );
    if (!active) throw new HttpError(400, "Create the agreement first, then upload its signed copy");
    const [earlier] = await pool.query("SELECT signed_object_key FROM crm_lead_agreements WHERE lead_id = ? AND signed_object_key IS NOT NULL", [lead.id]);

    objectKey = `crm-agreements/${lead.id}/${active.id}-signed-${Date.now()}.pdf`;
    await ensureBucket();
    await minioClient.putObject(process.env.MINIO_BUCKET, objectKey, req.file.buffer, req.file.buffer.length, { "Content-Type": "application/pdf" });
    await inTransaction(async (conn) => {
      // the earlier final copy goes (an agreement that held it falls back from SIGNED)
      await conn.query(
        `UPDATE crm_lead_agreements SET signed_object_key = NULL, signed_uploaded_by = NULL, signed_uploaded_at = NULL,
                status = IF(status = 'SIGNED', 'CREATED', status)
          WHERE lead_id = ? AND signed_object_key IS NOT NULL`,
        [lead.id]
      );
      await conn.query(
        "UPDATE crm_lead_agreements SET status = 'SIGNED', signed_object_key = ?, signed_uploaded_by = ?, signed_uploaded_at = NOW() WHERE id = ?",
        [objectKey, req.user.id, active.id]
      );
      await logLeadHistory(conn, lead.id, "AGREEMENT_SIGNED", {
        note: `${active.agreement_number}: final signed agreement ${earlier.length ? "replaced" : "uploaded"}`,
        changedBy: req.user.id,
      });
    });
    for (const e of earlier) minioClient.removeObject(process.env.MINIO_BUCKET, e.signed_object_key).catch(() => {});

    const [[updated]] = await pool.query(`SELECT ${AGREEMENT_COLUMNS} ${AGREEMENT_FROM} WHERE a.id = ?`, [active.id]);
    res.json(shape(updated));
  } catch (err) {
    if (objectKey) minioClient.removeObject(process.env.MINIO_BUCKET, objectKey).catch(() => {});
    sendError(res, err, "Failed to upload the signed agreement");
  }
});

router.get("/leads/:id/agreements/:agreementId/signed", auth, requirePermission("CRM_VIEW_LEAD"), precheckRead, async (req, res) => {
  try {
    const { row } = await loadAgreement(req);
    if (!row.signed_object_key) throw new HttpError(404, "The signed agreement has not been uploaded yet");
    await streamPdf(res, row.signed_object_key, fileName(row.client_name, row.created_at_text, true));
  } catch (err) {
    sendError(res, err, "Failed to load the signed agreement");
  }
});

// ---------------------------------------------------------------------------
// POST /api/crm/leads/:id/agreements/:agreementId/send-email -- emails the agreement to the customer
// straight from the company mailbox (info@bestserve.in), in the same designed email as the quotation
// (utils/quotationEmail.js) with its own wording, the PDF attached and the sender's login email in CC.
// When the signed copy is on this agreement, that is what goes (for the customer's records); else
// the agreement to sign. A cancelled (replaced) agreement cannot be sent. Each send is logged in the
// lead's history (AGREEMENT_EMAILED). Returns { to, cc, emailed_at, emailed_by, signed }.
// ---------------------------------------------------------------------------
const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

// Who is sending: name, designation (else role) and phone, for the email's signature.
async function senderOf(userId) {
  const [[u]] = await pool.query("SELECT phone FROM users WHERE id = ?", [userId]);
  const who = await signatoryFor(userId);
  return { name: who.name, designation: who.designation, phone: u?.phone || "" };
}

router.post("/leads/:id/agreements/:agreementId/send-email", auth, requirePermission("CRM_VIEW_LEAD"), precheckRead, async (req, res) => {
  try {
    const { lead, row } = await loadAgreement(req);
    if (row.status === "CANCELLED") throw new HttpError(400, "This agreement was replaced by a newer one - email the newest agreement");
    const signed = !!row.signed_object_key;
    const objectKey = signed ? row.signed_object_key : row.pdf_object_key;
    if (!objectKey) throw new HttpError(404, "This agreement has no PDF");

    // The customer's email (one, or several separated by commas / semicolons).
    const to = String(lead.customer_email || "").split(/[,;\s]+/).map((e) => e.trim()).filter(Boolean);
    if (!to.length) throw new HttpError(400, "This customer has no email address. Add it on the lead first.");
    const bad = to.find((e) => !EMAIL_RE.test(e));
    if (bad) throw new HttpError(400, `The customer's email address "${bad}" is not valid. Correct it on the lead first.`);

    const [[me]] = await pool.query("SELECT email FROM users WHERE id = ?", [req.user.id]);
    const myEmail = String(me?.email || "").trim();
    const cc = EMAIL_RE.test(myEmail) && !to.some((e) => e.toLowerCase() === myEmail.toLowerCase()) ? [myEmail] : [];

    const clientName = row.client_name || lead.company_name || lead.customer_name || "Customer";
    const name = fileName(row.client_name, row.created_at_text, signed);
    const pdf = await minioClient
      .getObject(process.env.MINIO_BUCKET, objectKey)
      .then(streamToBuffer)
      .catch((err) => {
        if (err?.code === "NoSuchKey") throw new HttpError(404, "This agreement's PDF file could not be found, so it cannot be emailed.");
        throw err;
      });
    const sender = await senderOf(req.user.id);
    const { subject, html, text } = buildAgreementEmail({ agreementId: row.id, clientName, fileName: name, sender, signed });
    try {
      await sendClientEmail({ to, cc, subject, html, text, attachments: [{ filename: name, content: pdf, contentType: "application/pdf" }] });
    } catch (err) {
      console.error("Agreement email failed:", err.message);
      throw new HttpError(502, "The email could not be sent. Try again in a minute.");
    }

    // The email is gone; a history problem must not make it look as if it failed.
    const [[{ now }]] = await pool.query("SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS now");
    try {
      await logLeadHistory(pool, lead.id, "AGREEMENT_EMAILED", {
        note: `${row.agreement_number} ${signed ? "signed copy " : ""}emailed to ${to.join(", ")}${cc.length ? ` (CC ${cc.join(", ")})` : ""}`.slice(0, 500),
        changedBy: req.user.id,
      });
    } catch (err) {
      console.error("Agreement email history failed:", err.message);
    }
    res.json({ to, cc, emailed_at: now, emailed_by: sender.name || "", signed });
  } catch (err) {
    sendError(res, err, "Failed to send the agreement email");
  }
});

// GET /api/crm/public/agreements/:agreementId/pdf?k=agreement|signed&e=<expiry>&s=<signature> -- PUBLIC:
// the Download button in the agreement email (the customer has no login). The link is signed for
// that agreement and kind, works until it expires, and never for a cancelled (replaced) agreement.
router.get("/public/agreements/:agreementId/pdf", async (req, res) => {
  const fail = (status, message) => res.status(status).type("text/plain").send(message);
  try {
    const kind = req.query.k === "signed" ? "signed" : "agreement";
    if (!verifyAgreementLink(req.params.agreementId, kind, req.query.e, req.query.s)) {
      return fail(403, "This download link is not valid or has expired. Please ask Bestserve to send the agreement again.");
    }
    const [[row]] = await pool.query(
      `SELECT status, pdf_object_key, signed_object_key, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at_text,
              JSON_UNQUOTE(JSON_EXTRACT(content, '$.customer.name')) AS client_name
         FROM crm_lead_agreements WHERE id = ?`,
      [req.params.agreementId]
    );
    const key = kind === "signed" ? row?.signed_object_key : row?.pdf_object_key;
    if (!row || !key) return fail(404, "This agreement is no longer available.");
    if (row.status === "CANCELLED") return fail(410, "This agreement has been replaced. Please contact Bestserve for the latest one.");
    const stream = await minioClient.getObject(process.env.MINIO_BUCKET, key);
    const name = fileName(row.client_name, row.created_at_text, kind === "signed");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    stream.on("error", (err) => {
      console.error("Public agreement PDF stream failed:", err.message);
      res.destroy(err);
    });
    stream.pipe(res);
  } catch (err) {
    console.error("Public agreement PDF failed:", err);
    if (!res.headersSent) fail(500, "The agreement could not be downloaded. Please try again later.");
  }
});

// ---------------------------------------------------------------------------
// Online: the agreement made and emailed by itself when the customer accepts a quotation, and the
// customer accepting it (or asking for more information) on the public pages from its email.
// ---------------------------------------------------------------------------

const splitEmails = (v) => [...new Set(String(v || "").split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter((e) => EMAIL_RE.test(e)))];
const todayIst = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2026-12-29 15:05:09" (India time, as stored) -> "29 December 2026, 3:05 pm". */
function istText(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(value || ""));
  if (!m) return "";
  const h = Number(m[4]);
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}, ${h % 12 || 12}:${m[5]} ${h < 12 ? "am" : "pm"}`;
}
/** The last day of a term of `months` from `startYmd`: 2026-12-29 + 12 -> 2027-12-28. */
function termEndOf(startYmd, months) {
  const [y, m, d] = startYmd.split("-").map(Number);
  return toIso(new Date(y, m - 1 + months, d - 1));
}

/** Emails an agreement's PDF; logs AGREEMENT_EMAILED ("AG-... emailed to ..."). Throws if the email fails. */
async function emailAgreement({ row, leadId, to, cc, pdf, stage, label = "" }) {
  const sender = row.created_by ? await senderOf(row.created_by) : null;
  const content = typeof row.content === "string" ? JSON.parse(row.content) : row.content;
  const clientName = content?.customer?.name || "Customer";
  const name = fileName(clientName, row.created_at_text, false);
  const { subject, html, text } = buildAgreementEmail({
    agreementId: row.id,
    clientName,
    fileName: name,
    sender,
    stage,
    acceptUrl: stage === "review" ? agreementAcceptUrl(row.id) : null,
    infoUrl: stage === "review" ? agreementInfoUrl(row.id) : null,
    acceptedName: row.accepted_name || "",
    acceptedAt: row.accepted_at_text || "",
  });
  await sendClientEmail({ to, cc, subject, html, text, attachments: [{ filename: name, content: pdf, contentType: "application/pdf" }] });
  try {
    await logLeadHistory(pool, leadId, "AGREEMENT_EMAILED", {
      note: `${row.agreement_number} ${label}emailed to ${to.join(", ")}${cc.length ? ` (CC ${cc.join(", ")})` : ""}`.slice(0, 500),
      changedBy: null,
    });
  } catch (err) {
    console.error("Agreement email history failed:", err.message);
  }
}

/** The person who made the agreement (or the quotation), in CC - unless they are already in `to`. */
async function ccOf(userId, to) {
  if (!userId) return [];
  const [[me]] = await pool.query("SELECT email FROM users WHERE id = ?", [userId]);
  const mine = String(me?.email || "").trim();
  return EMAIL_RE.test(mine) && !to.includes(mine.toLowerCase()) ? [mine] : [];
}

/**
 * Right after the customer accepts a quotation online: makes the service agreement from that
 * quotation (signed by whoever made it, the customer's signatory = who accepted), and emails it to
 * the address they confirmed with ACCEPT AGREEMENT / NEED MORE INFO, CC the quotation's maker.
 * Returns true when it was sent; false when it was not made (the lead already has an agreement, no
 * email, details missing for an agreement) - the caller then sends the plain acceptance confirmation.
 */
async function sendAgreementForAcceptedQuotation(quotationId) {
  const [[q]] = await pool.query(
    `SELECT id, lead_id, quotation_number, created_by, accepted_name, accepted_designation, accepted_email
       FROM crm_lead_quotations WHERE id = ? AND accepted_at IS NOT NULL AND status <> 'CANCELLED'`,
    [quotationId]
  );
  if (!q || !q.created_by) return false;
  const [[lead]] = await pool.query("SELECT * FROM crm_leads WHERE id = ?", [q.lead_id]);
  if (!lead) return false;
  // An agreement made by hand already stands: it is not replaced by itself.
  const [[standing]] = await pool.query("SELECT id FROM crm_lead_agreements WHERE lead_id = ? AND status <> 'CANCELLED' LIMIT 1", [lead.id]);
  if (standing) return false;
  const to = splitEmails(q.accepted_email).length ? splitEmails(q.accepted_email) : splitEmails(lead.customer_email);
  if (!to.length) return false;

  const { content: draft } = await buildPrefill(lead, q.created_by, q.id);
  draft.customer.representative = q.accepted_name || draft.customer.representative;
  draft.customer.representativeDesignation = q.accepted_designation || String(lead.contact_designation || "").trim().slice(0, 80);
  draft.customer.email = to.join(", ").slice(0, 200); // the address the customer confirmed
  // The customer's signatory is left blank: whoever accepted the quotation may not be the one
  // authorised to sign. The Accept Agreement page asks for the signatory, their designation and the
  // GST number, and the final copy is printed with them.
  draft.customerSignatory = { name: "", designation: "", date: "" };
  let content;
  try {
    content = normalizeAgreementContent(draft);
  } catch (err) {
    if (err instanceof AgreementInputError) {
      console.warn(`Agreement not made for ${q.quotation_number}: ${err.message}`);
      return false;
    }
    throw err;
  }

  const agreementId = uuid();
  const objectKey = `crm-agreements/${lead.id}/${agreementId}.pdf`;
  await ensureBucket();
  const signature = await loadSignatureImage(q.created_by);
  let pdf;
  try {
    await inTransaction(async (conn) => {
      const n = await nextAgreementNumber(conn);
      pdf = await renderAgreementPdf(content, { number: n, draft: false, signature });
      await minioClient.putObject(process.env.MINIO_BUCKET, objectKey, pdf, pdf.length, { "Content-Type": "application/pdf" });
      await conn.query(
        `INSERT INTO crm_lead_agreements (id, lead_id, quotation_id, agreement_number, status, term_start, term_end, monthly_amount, content, pdf_object_key, sent_to, created_by)
         VALUES (?, ?, ?, ?, 'CREATED', ?, ?, ?, ?, ?, ?, ?)`,
        [agreementId, lead.id, q.id, n, content.termStart, content.termEnd, content.monthlyCharge, JSON.stringify(content), objectKey, to.join(", ").slice(0, 500), q.created_by]
      );
      await logLeadHistory(conn, lead.id, "AGREEMENT_CREATED", {
        note: `${n}: made from ${q.quotation_number} when the customer accepted it, Rs. ${content.monthlyCharge} per month`.slice(0, 500),
        changedBy: null,
      });
    });
  } catch (err) {
    minioClient.removeObject(process.env.MINIO_BUCKET, objectKey).catch(() => {});
    throw err;
  }
  const [[row]] = await pool.query(
    "SELECT a.*, DATE_FORMAT(a.created_at, '%Y-%m-%d %H:%i:%s') AS created_at_text FROM crm_lead_agreements a WHERE a.id = ?",
    [agreementId]
  );
  await emailAgreement({ row, leadId: lead.id, to, cc: await ccOf(q.created_by, to), pdf, stage: "review" });
  return true;
}

// The phone a customer gives on a Need More Info page: 10 digits (a +91 / 0 in front is dropped).
// "" when left empty, false when it is not a phone number.
function readInfoPhone(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  const ten = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits.length === 11 && digits.startsWith("0") ? digits.slice(1) : digits;
  return /^[6-9]\d{9}$/.test(ten) ? ten : false;
}

/** An agreement as the public pages see it, with its state: OPEN | ACCEPTED | WITHDRAWN. */
async function loadPublicAgreement(agreementId) {
  const [[row]] = await pool.query(
    `SELECT a.*, DATE_FORMAT(a.created_at, '%Y-%m-%d %H:%i:%s') AS created_at_text,
            DATE_FORMAT(a.accepted_at, '%Y-%m-%d %H:%i:%s') AS accepted_at_text,
            DATE_FORMAT(a.info_requested_at, '%Y-%m-%d %H:%i:%s') AS info_requested_at_text,
            l.customer_email, l.customer_name AS lead_customer_name, l.phone AS lead_phone, l.contact_designation AS lead_designation
       FROM crm_lead_agreements a JOIN crm_leads l ON l.id = a.lead_id
      WHERE a.id = ?`,
    [agreementId]
  );
  if (!row) return null;
  const content = typeof row.content === "string" ? JSON.parse(row.content) : row.content;
  const state = row.accepted_at ? "ACCEPTED" : row.status === "CANCELLED" ? "WITHDRAWN" : "OPEN";
  return { row, content, state };
}

/**
 * The GST number the Accept Agreement page starts with: the one confirmed on the quotation, else the
 * lead's, else the linked customer's; "" when none is correct (or before migration 20261228).
 */
async function agreementGstNumber(row) {
  try {
    if (row.quotation_id) {
      const [[q]] = await pool.query("SELECT accepted_gst_number FROM crm_lead_quotations WHERE id = ?", [row.quotation_id]);
      if (q?.accepted_gst_number) return readGstNumber(q.accepted_gst_number) || "";
    }
    const [[lead]] = await pool.query("SELECT gst_number, customer_company_id FROM crm_leads WHERE id = ?", [row.lead_id]);
    if (lead?.gst_number) return readGstNumber(lead.gst_number) || "";
    if (!lead?.customer_company_id) return "";
    const [[company]] = await pool.query("SELECT gst_number FROM companies WHERE id = ?", [lead.customer_company_id]);
    return readGstNumber(company?.gst_number) || "";
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") return "";
    throw err;
  }
}

/** Keeps the GST number given when accepting the agreement: on its quotation, and on the lead when it had none. */
async function saveAgreementGstNumber(conn, row, gstNumber) {
  try {
    if (row.quotation_id) await conn.query("UPDATE crm_lead_quotations SET accepted_gst_number = ? WHERE id = ?", [gstNumber, row.quotation_id]);
    await conn.query(
      "UPDATE crm_leads SET gst_number = ?, row_version = row_version + 1 WHERE id = ? AND (gst_number IS NULL OR gst_number = '')",
      [gstNumber, row.lead_id]
    );
  } catch (err) {
    if (err?.code !== "ER_BAD_FIELD_ERROR") throw err;
    console.warn("The GST number columns are missing - run migration 20261228_crm_gst_number.sql");
  }
}

async function publicSummary({ row, content, state }) {
  const sender = row.created_by ? await senderOf(row.created_by) : null;
  const today = todayIst();
  const tidy = (v, max) => String(v || "").trim().replace(/\s+/g, " ").slice(0, max);
  return {
    state,
    agreement_number: row.agreement_number,
    client_name: content.customer.name,
    address: content.customer.address,
    term_start: content.termStart,
    term_end: content.termEnd,
    months: content.months,
    monthly_charge: Number(content.monthlyCharge) || 0,
    total: Number(content.total) || 0,
    services: (content.services || []).map((s) => s.name),
    signer: { name: content.customerSignatory?.name || content.customer.representative || "", designation: content.customerSignatory?.designation || "" },
    // What the Accept page starts from: the agreement's name and address, and a start date no earlier than today.
    prefill: {
      company_name: content.customer.name,
      address: content.customer.address,
      start_date: content.termStart > today ? content.termStart : today,
      // The service site, when it is not the address above (blank = the service is at that address).
      site_name: content.customer.siteName || "",
      site_address: content.customer.siteAddress || "",
      // Who signs for the customer (printed in the agreement) and the GST number - asked here, not on
      // the quotation. Start from the agreement's representative and the lead's details.
      ...(state === "OPEN"
        ? {
            signatory_name: tidy(content.customerSignatory?.name || content.customer.representative || row.lead_customer_name, 80),
            signatory_designation: tidy(content.customerSignatory?.designation || content.customer.representativeDesignation || row.lead_designation, 80),
            gst_number: await agreementGstNumber(row),
          }
        : {}),
    },
    min_start_date: today,
    accepted_at: row.accepted_at_text || null,
    accepted_name: row.accepted_name || null,
    accepted_designation: row.accepted_designation || null,
    info_requested_at: row.info_requested_at_text || null,
    contact: { name: sender?.name || "", phone: sender?.phone || "" },
    // The customer's own name and number, filled in on the Need More Info page (they may change them).
    customer_contact: {
      name: String(content.customerSignatory?.name || content.customer.representative || row.lead_customer_name || "").trim().slice(0, 120),
      phone: String(row.lead_phone || "").trim().slice(0, 20),
    },
  };
}

const badLink = (res, what) => res.status(403).json({ error: `This link is not valid. Please use the ${what} button in the agreement email we sent you.` });

router.get("/public/agreements/:agreementId/accept", async (req, res) => {
  try {
    if (!verifyAgreementAcceptLink(req.params.agreementId, req.query.s)) return badLink(res, "Accept Agreement");
    const a = await loadPublicAgreement(req.params.agreementId);
    if (!a) return res.status(404).json({ error: "This agreement is no longer available." });
    res.setHeader("Cache-Control", "private, no-store");
    res.json(await publicSummary(a));
  } catch (err) {
    console.error("Public agreement accept (load) failed:", err);
    res.status(500).json({ error: "The agreement could not be opened. Please try again." });
  }
});

// POST { company_name, address, start_date, same_site?, site_name?, site_address?, signatory_name, signatory_designation,
// gst_number } - the customer confirms the details printed in the
// agreement and accepts it: the final PDF (with "Accepted online by ...") replaces the agreement's
// PDF, the term runs from their start date, the sales team is told and the final copy is emailed.
router.post("/public/agreements/:agreementId/accept", async (req, res) => {
  try {
    if (!verifyAgreementAcceptLink(req.params.agreementId, req.query.s)) return badLink(res, "Accept Agreement");
    const clean = (v) => (typeof v === "string" ? v.trim().replace(/[ \t]+/g, " ") : "");
    const companyName = clean(req.body?.company_name);
    const address = clean(req.body?.address).replace(/\r\n/g, "\n");
    const startDate = clean(req.body?.start_date);
    if (companyName.length < 2) return res.status(400).json({ error: "Please enter your company name." });
    if (companyName.length > 150) return res.status(400).json({ error: "The company name is too long." });
    if (address.length < 5) return res.status(400).json({ error: "Please enter the full address." });
    if (address.length > 400) return res.status(400).json({ error: "The address is too long." });
    const today = todayIst();
    const latest = toIso(new Date(Date.now() + 5.5 * 3600000 + 180 * 86400000));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || Number.isNaN(Date.parse(startDate))) return res.status(400).json({ error: "Please pick the service start date." });
    if (startDate < today) return res.status(400).json({ error: "The service start date cannot be in the past." });
    if (startDate > latest) return res.status(400).json({ error: "Please pick a start date within the next 6 months." });
    // The service site: same_site true = at the address above (any site is taken off); false = at the
    // site they give (printed as the Premises); not sent (an older page) = as the agreement has it.
    let site = null;
    if (req.body?.same_site === true) site = { siteName: "", siteAddress: "" };
    else if (req.body?.same_site === false) {
      const siteName = clean(req.body?.site_name);
      const siteAddress = clean(req.body?.site_address).replace(/\r\n/g, "\n");
      if (siteAddress.length < 5) return res.status(400).json({ error: "Please enter the full address of the service site." });
      if (siteAddress.length > 400) return res.status(400).json({ error: "The service site address is too long." });
      if (siteName.length > 150) return res.status(400).json({ error: "The site name is too long." });
      site = { siteName, siteAddress };
    }

    const a = await loadPublicAgreement(req.params.agreementId);
    if (!a) return res.status(404).json({ error: "This agreement is no longer available." });
    if (a.state === "WITHDRAWN") return res.status(410).json({ error: "This agreement has been replaced. Please contact us for the latest one." });
    if (a.state === "ACCEPTED") return res.json(await publicSummary(a)); // already accepted - nothing changes

    const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim().slice(0, 45) || null;
    // The authorised signatory and the GST number, asked on this page (an older page without them
    // keeps the agreement's signatory and gives no GST number).
    const asked = typeof req.body?.signatory_name === "string";
    const signerName = asked ? clean(req.body.signatory_name) : a.content.customerSignatory?.name || a.content.customer.representative || companyName;
    const signerTitle = asked ? clean(req.body?.signatory_designation) : a.content.customerSignatory?.designation || "";
    let gstNumber = null;
    if (asked) {
      if (signerName.length < 2) return res.status(400).json({ error: "Please enter the name of the authorised signatory." });
      if (signerName.length > 80) return res.status(400).json({ error: "The signatory's name is too long." });
      if (signerTitle.length < 2) return res.status(400).json({ error: "Please enter the signatory's designation." });
      if (signerTitle.length > 80) return res.status(400).json({ error: "The designation is too long." });
      gstNumber = readGstNumber(clean(req.body?.gst_number));
      if (gstNumber === null) return res.status(400).json({ error: "Please enter your GST number." });
      if (gstNumber === false) return res.status(400).json({ error: "Please enter a correct 15-character GST number." });
    }
    const [[{ now }]] = await pool.query("SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS now");
    let content;
    try {
      content = normalizeAgreementContent({
        ...a.content,
        customer: {
          ...a.content.customer,
          name: companyName,
          shortName: shortNameOf(companyName),
          address,
          ...(site || {}),
          // "Represented by" is the signatory they gave
          ...(asked ? { representative: signerName, representativeDesignation: signerTitle } : {}),
        },
        termStart: startDate,
        termEnd: termEndOf(startDate, Number(a.content.months) || 12),
        signingDate: today,
        customerSignatory: { name: signerName, designation: signerTitle, date: today },
      });
    } catch (err) {
      if (err instanceof AgreementInputError) return res.status(400).json({ error: err.message });
      throw err;
    }
    content.acceptance = { name: signerName, designation: signerTitle, at_text: `${istText(now)} (IST)` };

    const objectKey = `crm-agreements/${a.row.lead_id}/${a.row.id}-accepted.pdf`;
    const signature = a.row.created_by ? await loadSignatureImage(a.row.created_by) : null;
    const pdf = await renderAgreementPdf(content, { number: a.row.agreement_number, draft: false, signature });
    await ensureBucket();
    await minioClient.putObject(process.env.MINIO_BUCKET, objectKey, pdf, pdf.length, { "Content-Type": "application/pdf" });
    const accepted = await inTransaction(async (conn) => {
      const [upd] = await conn.query(
        `UPDATE crm_lead_agreements
            SET accepted_at = ?, accepted_name = ?, accepted_designation = ?, accepted_ip = ?,
                content = ?, pdf_object_key = ?, term_start = ?, term_end = ?
          WHERE id = ? AND accepted_at IS NULL AND status <> 'CANCELLED'`,
        [now, signerName, signerTitle || null, ip, JSON.stringify(content), objectKey, content.termStart, content.termEnd, a.row.id]
      );
      if (!upd.affectedRows) return false;
      if (gstNumber) await saveAgreementGstNumber(conn, a.row, gstNumber);
      await logLeadHistory(conn, a.row.lead_id, "AGREEMENT_ACCEPTED", {
        note: `${a.row.agreement_number} accepted online by ${signerName}${signerTitle ? ` (${signerTitle})` : ""}${gstNumber ? `, GST ${gstNumber}` : ""}, service from ${content.termStart}`.slice(0, 500),
        changedBy: null,
      });
      return true;
    });
    if (!accepted) {
      minioClient.removeObject(process.env.MINIO_BUCKET, objectKey).catch(() => {});
    } else {
      notifyLead(a.row.lead_id, "AGREEMENT_ACCEPTED", { extra: { reason: a.row.agreement_number, name: signerName, salesId: a.row.created_by } });
      // The final copy - in the background, so the page does not wait and a mail problem never undoes it.
      (async () => {
        const fresh = await loadPublicAgreement(a.row.id);
        const to = splitEmails(fresh.row.sent_to).length ? splitEmails(fresh.row.sent_to) : splitEmails(fresh.row.customer_email);
        if (!to.length) return;
        await emailAgreement({ row: fresh.row, leadId: fresh.row.lead_id, to, cc: await ccOf(fresh.row.created_by, to), pdf, stage: "accepted", label: "final copy " });
      })().catch((err) => console.error("Accepted agreement email failed:", err?.message || err));
    }
    res.json(await publicSummary(await loadPublicAgreement(a.row.id)));
  } catch (err) {
    console.error("Public agreement accept failed:", err);
    res.status(500).json({ error: "The agreement could not be accepted. Please try again." });
  }
});

router.get("/public/agreements/:agreementId/more-info", async (req, res) => {
  try {
    if (!verifyAgreementInfoLink(req.params.agreementId, req.query.s)) return badLink(res, "Need More Info");
    const a = await loadPublicAgreement(req.params.agreementId);
    if (!a) return res.status(404).json({ error: "This agreement is no longer available." });
    res.setHeader("Cache-Control", "private, no-store");
    res.json(await publicSummary(a));
  } catch (err) {
    console.error("Public agreement more-info (load) failed:", err);
    res.status(500).json({ error: "The agreement could not be opened. Please try again." });
  }
});

// POST { name, message? } - records the question on the agreement and tells the sales team.
router.post("/public/agreements/:agreementId/more-info", async (req, res) => {
  try {
    if (!verifyAgreementInfoLink(req.params.agreementId, req.query.s)) return badLink(res, "Need More Info");
    const name = typeof req.body?.name === "string" ? req.body.name.trim().replace(/\s+/g, " ") : "";
    const message = typeof req.body?.message === "string" ? req.body.message.trim().replace(/\r\n/g, "\n") : "";
    if (name.length < 2) return res.status(400).json({ error: "Please enter your name." });
    if (name.length > 120) return res.status(400).json({ error: "The name is too long." });
    if (message.length > 1000) return res.status(400).json({ error: "The message is too long (max 1000 characters)." });
    const phone = readInfoPhone(req.body?.phone);
    if (phone === false) return res.status(400).json({ error: "Please enter a valid 10-digit phone number." });
    // Who asked, as the sales team sees it: the name and the number to call back.
    const who = phone ? `${name} (${phone})` : name;
    const a = await loadPublicAgreement(req.params.agreementId);
    if (!a) return res.status(404).json({ error: "This agreement is no longer available." });
    if (a.state === "WITHDRAWN") return res.status(410).json({ error: "This agreement has been replaced. Please contact us for the latest one." });
    if (a.state === "ACCEPTED") return res.status(409).json({ error: "This agreement is already accepted. Our team will be in touch with you." });
    const saved = await inTransaction(async (conn) => {
      const [upd] = await conn.query(
        `UPDATE crm_lead_agreements SET info_requested_at = NOW(), info_request_name = ?, info_request_message = ?
          WHERE id = ? AND accepted_at IS NULL AND status <> 'CANCELLED'`,
        [name, message || null, a.row.id]
      );
      if (!upd.affectedRows) return false;
      await logLeadHistory(conn, a.row.lead_id, "AGREEMENT_INFO_REQUESTED", {
        note: `${a.row.agreement_number} more info asked by ${who}${message ? `: ${message}` : ""}`.slice(0, 500),
        changedBy: null,
      });
      return true;
    });
    if (saved) notifyLead(a.row.lead_id, "AGREEMENT_INFO_REQUESTED", { extra: { reason: a.row.agreement_number, name: who, message, salesId: a.row.created_by } });
    res.json(await publicSummary(await loadPublicAgreement(a.row.id)));
  } catch (err) {
    console.error("Public agreement more-info failed:", err);
    res.status(500).json({ error: "Your request could not be sent. Please try again." });
  }
});

module.exports = router;
module.exports.sendAgreementForAcceptedQuotation = sendAgreementForAcceptedQuotation;
