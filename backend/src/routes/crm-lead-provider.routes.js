const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const {
  uuid, logLeadHistory, hasPerm, nextLeadNumber, resolveVisibleUserIds, isOwnLead, isHiddenSalesOwnLead,
  readPincode, saveLeadPincode, isAllowedIndustryType,
} = require("../utils/crmLeadManagement");

// What a provider says the lead is: a business or a home. Saved in crm_leads.house_type, which
// commercial leads otherwise leave empty (it is the old residential CRM's flat size there).
const PROPERTY_TYPES = ["COMMERCIAL", "RESIDENTIAL"];
const EXISTING_CHECKS = ["PENDING", "EXISTING", "NEW"];
const propertyTypeOf = (row) => (PROPERTY_TYPES.includes(row.house_type) ? row.house_type : null);
const { notifyLead } = require("../utils/crmLeadNotifications");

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

// The provider role deliberately holds none of the internal CRM_* permissions
// (least privilege) -- these endpoints are gated by role, not by that
// permission system. Admin can use them too, for support/testing.
function requireProvider(req, res, next) {
  if (req.user.role !== "lead_provider" && req.user.role !== "admin") {
    return res.status(403).json({ error: "This account cannot access the provider portal" });
  }
  next();
}

// Maps a pipeline_stage onto the 5 buckets the provider portal shows. A
// provider sees where their lead stands, never the internal stage names or
// who's working it.
function providerBucket(stage) {
  if (stage === null || ["NEW", "TO_CALL", "NEED_MORE_INFO"].includes(stage)) return "under_review";
  if (["NOT_GENUINE", "LOST", "CANCELLED"].includes(stage)) return "rejected";
  if (["WON", "CONVERTED"].includes(stage)) return "converted";
  return "qualified"; // QUALIFIED, MEETING_SCHEDULED, VISIT_COMPLETED, QUOTATION_SENT
}

// The step of the lead's journey the provider is shown: where it is, without
// who is working it. Added alongside `status`, which older app versions read.
function providerProgress(stage) {
  if (stage === null || stage === "NEW") return "SUBMITTED";
  if (["TO_CALL", "NEED_MORE_INFO"].includes(stage)) return "IN_VERIFICATION";
  if (stage === "QUALIFIED") return "VERIFIED";
  if (["WON", "CONVERTED"].includes(stage)) return "CONVERTED";
  if (["LOST", "CANCELLED"].includes(stage)) return "LOST";
  return stage; // MEETING_SCHEDULED, VISIT_COMPLETED, QUOTATION_SENT, NOT_GENUINE
}

// When each step of a lead's journey was first reached, from its history -- dates only, no notes or names.
const MILESTONE_OF = {
  QUALIFY: "verified", REJECT: "verified", MEETING_SCHEDULED: "meeting",
  VISIT_COMPLETED: "visit", QUOTATION_SENT: "quotation", CONVERTED: "closed", MARK_LOST: "closed",
};
async function loadMilestones(leadIds) {
  const byLead = new Map(leadIds.map((id) => [id, {}]));
  if (leadIds.length === 0) return byLead;
  const [rows] = await pool.query(
    `SELECT lead_id, action, DATE_FORMAT(MIN(changed_at), '%Y-%m-%d %H:%i:%s') AS at
       FROM crm_lead_history
      WHERE lead_id IN (?) AND action IN (?)
        -- a "needs more info" result is not the verification decision
        AND NOT (action = 'QUALIFY' AND note NOT LIKE 'Marked GENUINE%')
      GROUP BY lead_id, action`,
    [leadIds, Object.keys(MILESTONE_OF)]
  );
  for (const r of rows) {
    const m = byLead.get(r.lead_id);
    const key = MILESTONE_OF[r.action];
    if (m && (!m[key] || r.at < m[key])) m[key] = r.at;
  }
  return byLead;
}

function toProviderLead(row, milestones = {}) {
  return {
    id: row.id,
    lead_number: row.lead_number,
    company_name: row.company_name,
    contact_person: row.customer_name,
    phone_number: row.phone,
    alternate_phone: row.alternate_phone || null,
    email: row.customer_email || null,
    address: row.location,
    pincode: row.pincode || null,
    lead_source: row.lead_source,
    property_type: propertyTypeOf(row),
    // Existing-customer check: null (none needed), PENDING, EXISTING or NEW. Never the company.
    existing_customer_check: EXISTING_CHECKS.includes(row.existing_customer_check) ? row.existing_customer_check : null,
    industry_type: row.industry_type || null,
    approx_quote_amount: row.amount === null ? null : Number(row.amount),
    requirement: row.notes,
    status: providerBucket(row.pipeline_stage),
    progress: providerProgress(row.pipeline_stage),
    milestones,
    created_at: row.created_at_formatted,
  };
}

// Same mysql2 timezone-shift gotcha as everywhere else -- crm_leads.created_at
// is a TIMESTAMP and must never be read back as a raw Date object.
const LEAD_SELECT_WITH_FORMATTED_DATE = `*, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at_formatted`;

// ---------------------------------------------------------------------------
// GET /api/crm/provider/dashboard
// ---------------------------------------------------------------------------
router.get("/provider/dashboard", auth, requireProvider, async (req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT pipeline_stage FROM crm_leads WHERE lead_type = 'commercial' AND provider_id = ?",
      [req.user.id]
    );
    const counts = { total: rows.length, under_review: 0, qualified: 0, converted: 0, rejected: 0 };
    for (const r of rows) counts[providerBucket(r.pipeline_stage)] += 1;
    res.json(counts);
  } catch (err) {
    sendError(res, err, "Failed to load dashboard");
  }
});

// ---------------------------------------------------------------------------
// POST /api/crm/provider/leads -- submit a new commercial lead. provider_id
// and created_by are always derived from the authenticated account, never
// trusted from the request body.
// ---------------------------------------------------------------------------
router.post("/provider/leads", auth, requireProvider, async (req, res) => {
  try {
    const body = req.body || {};
    const companyName = optionalText(body.companyName, 150);
    if (!companyName) throw new HttpError(400, "companyName is required");
    const contactPerson = optionalText(body.contactPerson, 150);
    if (!contactPerson) throw new HttpError(400, "contactPerson is required");
    const phone = typeof body.phoneNumber === "string" ? body.phoneNumber.replace(/\D/g, "") : "";
    if (phone.length !== 10) throw new HttpError(400, "A valid 10-digit phoneNumber is required");
    // Optional second number (crm_leads.alternate_phone), 10 digits when given.
    const altPhone = typeof body.alternatePhone === "string" ? body.alternatePhone.replace(/\D/g, "") : "";
    if (altPhone && altPhone.length !== 10) throw new HttpError(400, "Alternate phone must be 10 digits");
    const email = optionalText(body.email, 150);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Enter a valid email address");
    const address = optionalText(body.address, 255);
    if (!address) throw new HttpError(400, "address is required");
    const requirement = optionalText(body.requirement, 2000); // optional
    if (requirement === false) throw new HttpError(400, "requirement is too long (max 2000 characters)");
    const city = optionalText(body.city, 100);
    const area = optionalText(body.area, 150);
    const fullAddress = [address, area, city].filter(Boolean).join(", ").slice(0, 255);

    let leadSourceName = null;
    if (body.leadSourceId) {
      const [[source]] = await pool.query("SELECT name FROM crm_lead_sources WHERE id = ? AND is_active = 1", [body.leadSourceId]);
      if (!source) throw new HttpError(400, "Invalid leadSourceId");
      leadSourceName = source.name;
    }
    // crm_leads.amount is NOT NULL, and the internal create-lead path already
    // treats the quote amount as required -- matching that here, not silently
    // defaulting to 0.
    const approxQuoteAmount = body.approxQuoteAmount === "" || body.approxQuoteAmount === null || body.approxQuoteAmount === undefined ? NaN : Number(body.approxQuoteAmount);
    if (!Number.isFinite(approxQuoteAmount) || approxQuoteAmount < 0 || approxQuoteAmount > 99999999) {
      throw new HttpError(400, "approxQuoteAmount is required and must be a valid positive number");
    }
    const pincode = readPincode(body.pincode); // optional here; the web form asks for it
    if (pincode === false) throw new HttpError(400, "Pincode must be 6 digits");
    // Commercial or Residential: asked on the web form. Optional here so older clients
    // (the Android app) that do not send it keep working; saved as '' as before.
    const propertyType = body.propertyType ? String(body.propertyType).toUpperCase() : "";
    if (propertyType && !PROPERTY_TYPES.includes(propertyType)) throw new HttpError(400, "propertyType must be COMMERCIAL or RESIDENTIAL");
    // Optional, from the Industry Types master (only an active type).
    const industryType = body.industryType ? String(body.industryType) : null;
    if (!(await isAllowedIndustryType(pool, industryType))) throw new HttpError(400, "Invalid industry type");

    // Duplicate detection: an active lead already using this phone number gets
    // a warning instead of a silent duplicate, unless the caller confirms it.
    if (!body.confirmDuplicate) {
      const [[dupe]] = await pool.query(
        `SELECT id, lead_number, company_name FROM crm_leads
          WHERE lead_type = 'commercial' AND phone = ?
            -- "IS NULL OR": a lead from before pipeline stages existed has no stage, and
            -- NULL NOT IN (...) is never true, so it would be missed as a duplicate.
            AND (pipeline_stage IS NULL OR pipeline_stage NOT IN ('NOT_GENUINE','LOST','CANCELLED'))
          LIMIT 1`,
        [phone]
      );
      if (dupe) {
        return res.status(409).json({
          error: "A lead with this phone number already exists",
          possible_duplicate: true,
          existing_lead: { id: dupe.id, lead_number: dupe.lead_number, company_name: dupe.company_name },
        });
      }
    }

    // Existing customer: a company with this phone (companies.phone). The provider is told and may
    // still submit; the lead is then marked PENDING for a telecaller to confirm. The company is
    // never named to the provider.
    const [[customer]] = await pool.query("SELECT id FROM companies WHERE phone = ? AND is_active = 1 LIMIT 1", [phone]);
    if (customer && !body.confirmExistingCustomer) {
      return res.status(409).json({
        error: "This phone number matches one of our existing customers",
        possible_existing_customer: true,
      });
    }

    const leadId = uuid();
    await inTransaction(async (conn) => {
      const leadNumber = await nextLeadNumber(conn);
      await conn.query(
        `INSERT INTO crm_leads
          (id, lead_number, lead_type, customer_name, company_name, industry_type, phone, alternate_phone, customer_email,
           house_type, service_name, plan_type, amount, location, lead_source, notes,
           payment_method, payment_status, lead_status, pipeline_stage, provider_id, created_by_user_id)
         VALUES (?, ?, 'commercial', ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, ?, ?, 'none', 'na', 'new', 'NEW', ?, ?)`,
        [leadId, leadNumber, contactPerson, companyName, industryType, phone, altPhone || null, email, propertyType, approxQuoteAmount, fullAddress, leadSourceName, requirement, req.user.id, req.user.id]
      );
      if (pincode) await saveLeadPincode(conn, leadId, pincode);
      if (customer) {
        await conn.query("UPDATE crm_leads SET existing_customer_check = 'PENDING', existing_company_id = ? WHERE id = ?", [customer.id, leadId]);
      }
      await logLeadHistory(conn, leadId, "CREATE", { note: "Submitted via the provider portal", changedBy: req.user.id });
    });

    const [[row]] = await pool.query(`SELECT ${LEAD_SELECT_WITH_FORMATTED_DATE} FROM crm_leads WHERE id = ?`, [leadId]);
    // Best effort, after the change is saved: never holds up or fails the request.
    notifyLead(leadId, "SUBMITTED", { actorId: req.user.id });
    res.status(201).json(toProviderLead(row));
  } catch (err) {
    sendError(res, err, "Failed to submit lead");
  }
});

// GET /api/crm/provider/leads -- only this provider's own submissions.
router.get("/provider/leads", auth, requireProvider, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT ${LEAD_SELECT_WITH_FORMATTED_DATE} FROM crm_leads WHERE lead_type = 'commercial' AND provider_id = ? ORDER BY created_at DESC`,
      [req.user.id]
    );
    const milestones = await loadMilestones(rows.map((r) => r.id));
    res.json(rows.map((r) => toProviderLead(r, milestones.get(r.id))));
  } catch (err) {
    sendError(res, err, "Failed to load leads");
  }
});

// GET /api/crm/provider/leads/:id -- own lead detail, 404 for anyone else's.
router.get("/provider/leads/:id", auth, requireProvider, async (req, res) => {
  try {
    const [[row]] = await pool.query(
      `SELECT ${LEAD_SELECT_WITH_FORMATTED_DATE} FROM crm_leads WHERE id = ? AND lead_type = 'commercial' AND provider_id = ?`,
      [req.params.id, req.user.id]
    );
    if (!row) throw new HttpError(404, "Lead not found");
    const milestones = await loadMilestones([row.id]);
    res.json(toProviderLead(row, milestones.get(row.id)));
  } catch (err) {
    sendError(res, err, "Failed to load lead");
  }
});

// GET /api/crm/provider/lead-sources
router.get("/provider/lead-sources", auth, requireProvider, async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT id, name FROM crm_lead_sources WHERE is_active = 1 ORDER BY name ASC");
    res.json(rows);
  } catch (err) {
    sendError(res, err, "Failed to load lead sources");
  }
});

// GET /api/crm/provider/leads/:id/feedback -- only feedback explicitly
// published to this lead's provider; never internal call notes.
router.get("/provider/leads/:id/feedback", auth, requireProvider, async (req, res) => {
  try {
    const [[lead]] = await pool.query(
      "SELECT id FROM crm_leads WHERE id = ? AND lead_type = 'commercial' AND provider_id = ?",
      [req.params.id, req.user.id]
    );
    if (!lead) throw new HttpError(404, "Lead not found");
    const [rows] = await pool.query(
      "SELECT id, message, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at FROM crm_lead_feedback WHERE lead_id = ? ORDER BY created_at ASC",
      [lead.id]
    );
    res.json(rows);
  } catch (err) {
    sendError(res, err, "Failed to load feedback");
  }
});

// ---------------------------------------------------------------------------
// POST /api/crm/leads/:id/feedback -- the INTERNAL side: staff publish
// feedback to the provider. Not under requireProvider -- this is a normal
// CRM-permissioned action, the mirror image of the read-only endpoint above.
// ---------------------------------------------------------------------------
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

router.post("/leads/:id/feedback", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    if (!canManageLead(req, lead)) throw new HttpError(403, "You cannot send feedback on this lead");
    if (!lead.provider_id) throw new HttpError(400, "This lead has no external provider to notify");
    const message = optionalText(req.body?.message, 1000);
    if (!message) throw new HttpError(400, "message is required");

    const id = uuid();
    await inTransaction(async (conn) => {
      await conn.query("INSERT INTO crm_lead_feedback (id, lead_id, message, created_by) VALUES (?, ?, ?, ?)", [id, lead.id, message, req.user.id]);
      await logLeadHistory(conn, lead.id, "FEEDBACK_SENT", { note: message.slice(0, 500), changedBy: req.user.id });
    });
    const [[row]] = await pool.query("SELECT id, message, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at FROM crm_lead_feedback WHERE id = ?", [id]);
    // Best effort, after the change is saved: never holds up or fails the request.
    notifyLead(lead.id, "FEEDBACK", { actorId: req.user.id, extra: { message } });
    res.status(201).json(row);
  } catch (err) {
    sendError(res, err, "Failed to send feedback");
  }
});

module.exports = router;
