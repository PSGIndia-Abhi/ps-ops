const crypto = require("crypto");
const { closingDateSaved } = require("../jobs/leadClosingDate.cron");
const express = require("express");
const { v4: uuid } = require("uuid");
const multer = require("multer");

const router = express.Router();

const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const { pool } = require("../../db");
const minioClient = require("../lib/minio");
const { createCompanyForPaidLead } = require("../utils/crmCustomerCompany");
const {
  nextLeadNumber, logLeadHistory, resolveVisibleUserIds, isOwnLead,
  SALES_EXECUTIVE_ROLES, salesOwnLeadFilter, isHiddenSalesOwnLead, findLeadAssignee, assignmentFor,
  readCompetitor, COMPETITOR_SET_SQL, loadQuoteServices, quoteServiceNames, resolveLeadServices, isValidDate,
  isAllowedIndustryType,
  leadTemperatures, temperatureFields, readClosingDate, saveLeadClosingDate, readPincode, saveLeadPincode, saveLeadExecLocation, readGstNumber, saveLeadGstNumber,
  canPickCustomer, activeCompanyId, saveLeadCustomerCompany, leadsAwaitingAgreement, leadAgreementStatuses, leadsWithAcceptedQuotation,
} = require("../utils/crmLeadManagement");
const { notifyLead } = require("../utils/crmLeadNotifications");
const {
  readSiteType, saveLeadSiteType, readServiceAreas, saveLeadServiceAreas, readManpower, saveLeadManpower,
  leadSiteTypes, leadServiceAreas, leadManpower,
} = require("../utils/crmPricing");
const { notifyUsers } = require("../services/notifications.service");

// Lead responses name the services a lead asks for (toLead -> services_requested_names): keep the
// Quotation Master service names cached. One small query a minute at most; a failure only means
// the names are left out.
router.use(async (req, res, next) => {
  try {
    await loadQuoteServices(pool);
  } catch (err) {
    console.error("CRM quote service names error:", err.message);
  }
  next();
});

// Never let the company-hand-off break the lead flow it rides along with - log and move on.
async function handleNewCustomer(customerName) {
  try {
    await createCompanyForPaidLead(pool, customerName);
  } catch (err) {
    console.error("CRM lead -> companies hand-off error:", err);
  }
}

// CRM (Sales & Marketing) - Phase 1: service price list, create a lead, list leads.
// Every route needs a logged-in user holding the matching CRM_* permission
// (admin bypasses permission checks, same as the rest of the API). The
// permissions are granted to the `sales` and `marketing` roles by
// crm_roles_permissions.sql.

const LEAD_SOURCES = ["website", "apartment", "referral", "social_media", "other"];
const PAYMENT_METHODS = ["cash", "online", "other"];
const PAYMENT_STATUSES = ["paid", "pending"];
const LEAD_STATUSES = ["new", "contacted", "converted", "lost"];
const LIST_LIMIT = 500;

// A commercial lead is a business enquiry: company + address + approximate quote + photos,
// with no house type / service / plan and no payment. Everything else is a consumer lead.
const COMMERCIAL_LEAD_SOURCES = ["google", "website", "referral", "social_media", "other"];
// Industry type: an active type from the Industry Types master (crm_industry_types) - see isAllowedIndustryType.
// Services requested: Quotation Master service ids (crm_quote_services) - see resolveLeadServices.
const MAX_LEAD_PHOTOS = 5;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const PHOTO_TYPES = { "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/webp": "webp" };

// Same coupons as the bestserve.in website (Bestserve Website/backend/server.js). Keep the two lists
// in step until they move into a shared table. `expiresAt` is optional.
const COUPONS = {
  SHOBHA26: { percentage: 20 },
  NANDI20: { percentage: 20, expiresAt: "2026-10-12T23:59:59+05:30" },
};

// -> { code, percentage } for a usable coupon, null when unknown or expired.
function findCoupon(rawCode) {
  const code = String(rawCode || "").trim().toUpperCase();
  const coupon = COUPONS[code];
  if (!coupon) return null;
  if (coupon.expiresAt && new Date() > new Date(coupon.expiresAt)) return null;
  return { code, percentage: coupon.percentage };
}

// A DATE column as 'YYYY-MM-DD' (mysql2 hands it back as a Date at local midnight).
function toDateOnly(value) {
  if (!(value instanceof Date)) return String(value).slice(0, 10);
  const pad = (n) => String(n).padStart(2, "0");
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

function toLead(row) {
  return {
    id: row.id,
    lead_type: row.lead_type || "consumer",
    customer_name: row.customer_name,
    company_name: row.company_name || "",
    industry_type: row.industry_type || null,
    contact_designation: row.contact_designation || "",
    gst_number: row.gst_number || "", // commercial leads; empty before migration 20261228 or when not given
    services_requested: row.services_requested ? String(row.services_requested).split(",").filter(Boolean) : [],
    // Their names from the Quotation Master (cache warmed for every request - see router.use below).
    services_requested_names: row.services_requested ? quoteServiceNames(String(row.services_requested).split(",")) : [],
    latitude: row.latitude === null || row.latitude === undefined ? null : Number(row.latitude),
    longitude: row.longitude === null || row.longitude === undefined ? null : Number(row.longitude),
    phone: row.phone,
    alternate_phone: row.alternate_phone || "",
    email: row.customer_email || "",
    house_type: row.house_type,
    service_name: row.service_name,
    plan_type: row.plan_type,
    standard_amount: row.standard_amount === null ? null : Number(row.standard_amount),
    amount: Number(row.amount),
    coupon_code: row.coupon_code || "",
    location: row.location || "",
    // Commercial leads: where the sales executive was when they added it (their fetched address).
    // Empty before migration 20261222 or when not given.
    exec_location: row.exec_location || "",
    // the existing customer (companies.id) this lead is for - its conversion uses that company
    customer_company_id: row.customer_company_id || null,
    pincode: row.pincode || "", // commercial leads; empty before migration 20261202 or when not given
    lead_source: row.lead_source || null,
    reference_by: row.reference_by || "",
    notes: row.notes || "",
    payment_method: row.payment_method,
    payment_status: row.payment_status,
    lead_status: row.lead_status,
    created_by_user_id: row.created_by_user_id === null ? null : String(row.created_by_user_id),
    created_by_name: row.created_by_name || "",
    created_at: row.created_at,
    paid_at: row.paid_at || null,
    // Competitor details (commercial leads only, all optional).
    competitor_name: row.competitor_name || "",
    competitor_amount: row.competitor_amount === null || row.competitor_amount === undefined ? null : Number(row.competitor_amount),
    competitor_contract_end: row.competitor_contract_end ? toDateOnly(row.competitor_contract_end) : null,
    competitor_notes: row.competitor_notes || "",
    // Lead Management fields -- always present, but only ever set for lead_type='commercial'.
    lead_number: row.lead_number || null,
    provider_id: row.provider_id === null || row.provider_id === undefined ? null : String(row.provider_id),
    pipeline_stage: row.pipeline_stage || null,
    assigned_telecaller_id: row.assigned_telecaller_id === null || row.assigned_telecaller_id === undefined ? null : String(row.assigned_telecaller_id),
    assigned_sales_employee_id: row.assigned_sales_employee_id === null || row.assigned_sales_employee_id === undefined ? null : String(row.assigned_sales_employee_id),
    loss_reason_id: row.loss_reason_id || null,
    row_version: row.row_version === undefined ? null : Number(row.row_version),
  };
}

// Who may see which leads: a sales / marketing user sees only the leads they created. Roles
// holding CRM_VIEW_ALL_LEADS (Managing Director, Personal Assistant) and admin see everyone's,
// including website leads, which have no creator.
function canViewAllLeads(req) {
  return req.user.role === "admin" || !!req.user.permissions?.includes("CRM_VIEW_ALL_LEADS");
}

const LEAD_WITH_CREATOR_SQL = `SELECT l.*, u.name AS created_by_name
                                 FROM crm_leads l LEFT JOIN users u ON u.id = l.created_by_user_id`;

// The lead with this id if the caller is allowed to see it, otherwise undefined.
async function loadVisibleLead(req, id) {
  const own = canViewAllLeads(req) ? "" : "AND l.created_by_user_id = ?";
  const [[row]] = await pool.query(
    `${LEAD_WITH_CREATOR_SQL} WHERE l.id = ? ${own} LIMIT 1`,
    canViewAllLeads(req) ? [id] : [id, req.user.id]
  );
  return row;
}

// --------------------
// SERVICE PRICE LIST
// --------------------
// GET /api/crm/services -> [{ id, name, category, prices: [{ house_type, plan_type, price }] }]
router.get("/services", auth, requirePermission("CRM_VIEW_SERVICE_PRICE"), async (req, res) => {
  try {
    const [services] = await pool.query(
      `SELECT id, name, category
       FROM crm_services
       WHERE is_active = 1
       ORDER BY sort_order, name`
    );

    const [prices] = await pool.query(
      `SELECT service_id, house_type, plan_type, price
       FROM crm_service_prices
       WHERE is_active = 1
       ORDER BY sort_order`
    );

    const byService = new Map(services.map((s) => [s.id, []]));
    for (const p of prices) {
      byService.get(p.service_id)?.push({
        house_type: p.house_type,
        plan_type: p.plan_type,
        price: Number(p.price),
      });
    }

    res.json(services.map((s) => ({ ...s, prices: byService.get(s.id) || [] })));
  } catch (err) {
    console.error("CRM services error:", err);
    res.status(500).json({ error: "Failed to load services" });
  }
});

// --------------------
// LEADS
// --------------------
// One-time or AMC for commercial leads (the tag on the app's lead list): chosen at conversion, else
// the latest standing quotation's choice. Map of lead id -> "ONE_TIME" | "AMC" (leads with neither
// are left out).
async function contractTypesFor(leadIds) {
  if (!leadIds.length) return new Map();
  const [rows] = await pool.query(
    `SELECT l.id,
            COALESCE((SELECT c.contract_type FROM crm_lead_conversions c WHERE c.lead_id = l.id),
              (SELECT JSON_UNQUOTE(JSON_EXTRACT(d.content, '$.contractType'))
                 FROM crm_lead_quotations q JOIN crm_lead_quotation_documents d ON d.quotation_id = q.id
                WHERE q.lead_id = l.id AND q.status <> 'CANCELLED'
                  AND JSON_UNQUOTE(JSON_EXTRACT(d.content, '$.contractType')) IN ('ONE_TIME', 'AMC')
                ORDER BY q.created_at DESC LIMIT 1)) AS contract_type
       FROM crm_leads l WHERE l.id IN (?)`,
    [leadIds]
  );
  return new Map(rows.filter((r) => r.contract_type === "ONE_TIME" || r.contract_type === "AMC").map((r) => [r.id, r.contract_type]));
}

// The latest standing (not cancelled) quotation's total per lead, for the app's lead list.
// Map of lead id -> number (leads with no such quotation are left out). Read-only.
async function latestQuotedFor(leadIds) {
  if (!leadIds.length) return new Map();
  const [rows] = await pool.query(
    `SELECT l.id,
            (SELECT q.total_amount FROM crm_lead_quotations q
              WHERE q.lead_id = l.id AND q.status <> 'CANCELLED'
              ORDER BY q.created_at DESC LIMIT 1) AS latest_quoted_amount
       FROM crm_leads l WHERE l.id IN (?)`,
    [leadIds]
  );
  return new Map(rows.filter((r) => r.latest_quoted_amount !== null && Number(r.latest_quoted_amount) > 0).map((r) => [r.id, Number(r.latest_quoted_amount)]));
}

// GET /api/crm/leads -> newest first (capped)
// Consumer leads only unless ?lead_type=commercial or ?lead_type=all is sent, so app versions
// from before commercial leads existed keep getting exactly the list they always got.
router.get("/leads", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const wanted = req.query.lead_type;
    const leadType = wanted === "commercial" || wanted === "all" ? wanted : "consumer";
    // Commercial leads get Lead Management's visibility scoping + filters.
    // Consumer leads (and lead_type=all, which includes consumer rows) keep
    // their original behaviour, for backward compatibility with the existing mobile app.
    if (leadType === "commercial") {
      const where = ["l.lead_type = 'commercial'"];
      const params = [];
      const visibleIds = await resolveVisibleUserIds(pool, req);
      if (visibleIds !== null) {
        where.push("(l.created_by_user_id IN (?) OR l.assigned_telecaller_id IN (?) OR l.assigned_sales_employee_id IN (?))");
        params.push(visibleIds, visibleIds, visibleIds);
      }
      // Other people's sales-own leads stay with them and lead managers.
      const salesOwn = salesOwnLeadFilter(req, "l");
      if (salesOwn) {
        where.push(salesOwn.sql);
        params.push(...salesOwn.params);
      }
      if (req.query.pipeline_stage) { where.push("l.pipeline_stage = ?"); params.push(String(req.query.pipeline_stage)); }
      if (req.query.assigned_telecaller_id) { where.push("l.assigned_telecaller_id = ?"); params.push(Number(req.query.assigned_telecaller_id)); }
      if (req.query.assigned_sales_employee_id) { where.push("l.assigned_sales_employee_id = ?"); params.push(Number(req.query.assigned_sales_employee_id)); }
      if (req.query.lead_source) { where.push("l.lead_source = ?"); params.push(String(req.query.lead_source)); }
      if (req.query.from_date) { where.push("DATE(l.created_at) >= ?"); params.push(String(req.query.from_date)); }
      if (req.query.to_date) { where.push("DATE(l.created_at) <= ?"); params.push(String(req.query.to_date)); }

      const [rows] = await pool.query(
        `${LEAD_WITH_CREATOR_SQL} WHERE ${where.join(" AND ")} ORDER BY l.created_at DESC LIMIT ${LIST_LIMIT}`,
        params
      );
      const kinds = await contractTypesFor(rows.map((r) => r.id));
      const quoted = await latestQuotedFor(rows.map((r) => r.id));
      const temps = await leadTemperatures(pool, rows.map((r) => r.id)); // Hot / Warm / Cold
      const awaiting = await leadsAwaitingAgreement(pool, rows.map((r) => r.id)); // quotation accepted, no agreement yet
      const agreements = await leadAgreementStatuses(pool, rows.map((r) => r.id)); // online agreement: SENT / INFO / ACCEPTED
      const acceptedQuotes = await leadsWithAcceptedQuotation(pool, rows.map((r) => r.id)); // customer accepted a quotation online
      return res.json(rows.map((r) => ({ ...toLead(r), contract_type: kinds.get(r.id) || null, latest_quoted_amount: quoted.get(r.id) ?? null, agreement_pending: awaiting.has(r.id), agreement_status: agreements.get(r.id) || null, quotation_accepted: acceptedQuotes.has(r.id), ...temperatureFields(temps, r.id) })));
    }

    const where = [];
    const params = [];
    if (leadType !== "all") {
      where.push("l.lead_type = ?");
      params.push(leadType);
    }
    if (!canViewAllLeads(req)) {
      where.push("l.created_by_user_id = ?");
      params.push(req.user.id);
    }
    const [rows] = await pool.query(
      `${LEAD_WITH_CREATOR_SQL} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY l.created_at DESC LIMIT ${LIST_LIMIT}`,
      params
    );
    res.json(rows.map(toLead));
  } catch (err) {
    console.error("CRM leads list error:", err);
    res.status(500).json({ error: "Failed to load leads" });
  }
});

// GET /api/crm/leads/:id
// GET /api/crm/customers?q= -- "Existing? > Customer" on the new-lead form (sales manager / MD / PA /
// admin): our customers (`companies`) whose name or code matches, each with its active sites (the
// address and pincode to fill in) and the lead it already has - an open lead linked to it, else the
// lead it was converted from. With a lead, the form opens that lead; without, it starts a new lead
// linked to the company.
router.get("/customers", auth, requirePermission("CRM_CREATE_LEAD"), async (req, res) => {
  if (!canPickCustomer(req)) return res.status(403).json({ error: "Only the sales manager, MD or PA can pick an existing customer" });
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
  if (q.length < 2) return res.json([]);
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  try {
    const [companies] = await pool.query(
      `SELECT id, name, display_name, code FROM companies
        WHERE is_active = 1 AND (name LIKE ? OR display_name LIKE ? OR code LIKE ?)
        ORDER BY name ASC LIMIT 20`,
      [like, like, like]
    );
    if (!companies.length) return res.json([]);
    const ids = companies.map((c) => c.id);
    const [sites] = await pool.query(
      `SELECT s.id, s.company_id, s.name, s.address, s.city, s.state, l.postal_code
         FROM sites s LEFT JOIN locations l ON l.id = s.location_id
        WHERE s.is_active = 1 AND s.company_id IN (?) ORDER BY s.name ASC`,
      [ids]
    );
    const [converted] = await pool.query(
      `SELECT c.company_id, l.id, l.lead_number, l.company_name, l.pipeline_stage
         FROM crm_lead_conversions c JOIN crm_leads l ON l.id = c.lead_id
        WHERE c.company_id IN (?) ORDER BY c.converted_at DESC`,
      [ids]
    );
    let open = [];
    try {
      [open] = await pool.query(
        `SELECT customer_company_id AS company_id, id, lead_number, company_name, pipeline_stage
           FROM crm_leads
          WHERE customer_company_id IN (?) AND COALESCE(pipeline_stage, '') NOT IN ('LOST', 'NOT_GENUINE', 'WON', 'CONVERTED')
            AND COALESCE(lead_status, '') <> 'converted'
          ORDER BY created_at DESC`,
        [ids]
      );
    } catch (err) {
      if (err?.code !== "ER_BAD_FIELD_ERROR") throw err; // before migration 20261223b: no linked leads yet
    }
    const firstFor = (rows, id) => rows.find((r) => r.company_id === id) || null;
    const pin = (p) => (/^[1-9]\d{5}$/.test(String(p || "").trim()) ? String(p).trim() : "");
    res.json(
      companies.map((c) => {
        const lead = firstFor(open, c.id) || firstFor(converted, c.id);
        return {
          id: c.id,
          name: c.display_name || c.name,
          code: c.code || "",
          sites: sites
            .filter((s) => s.company_id === c.id)
            .map((s) => {
              const base = String(s.address || "").trim();
              const extra = [s.city, s.state].map((x) => String(x || "").trim()).filter((x) => x && !base.toLowerCase().includes(x.toLowerCase()));
              const address = [base, ...extra].filter(Boolean).join(", ").slice(0, 255);
              return { id: s.id, name: s.name || "", address, pincode: pin(s.postal_code) || (address.match(/(?:^|\D)([1-9]\d{5})(?!\d)/) || [])[1] || "" };
            }),
          lead: lead ? { id: lead.id, lead_number: lead.lead_number || "", company_name: lead.company_name || "", stage: lead.pipeline_stage || "" } : null,
        };
      })
    );
  } catch (err) {
    console.error("CRM customer search error:", err);
    res.status(500).json({ error: "Could not search customers" });
  }
});

router.get("/leads/:id", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const [[row]] = await pool.query(`${LEAD_WITH_CREATOR_SQL} WHERE l.id = ? LIMIT 1`, [req.params.id]);
    if (!row) return res.status(404).json({ error: "Lead not found" });
    if (row.lead_type === "commercial") {
      // Commercial: Lead Management's visibility (own, assigned, or a visible team member's).
      const visibleIds = await resolveVisibleUserIds(pool, req);
      if (visibleIds !== null && !isOwnLead(row, req.user.id) && !visibleIds.some((id) => isOwnLead(row, id))) {
        return res.status(404).json({ error: "Lead not found" });
      }
      if (await isHiddenSalesOwnLead(pool, req, row)) return res.status(404).json({ error: "Lead not found" });
      const kinds = await contractTypesFor([row.id]);
      const temps = await leadTemperatures(pool, [row.id]); // Hot / Warm / Cold
      // Pricing Master details from the lead form: the quotation starts from them.
      // ... and where the customer stands on the quotation / agreement, as the lead list gives it.
      const [siteTypes, areas, manpower, awaiting, agreements, acceptedQuotes] = await Promise.all([
        leadSiteTypes(pool, [row.id]), leadServiceAreas(pool, [row.id]), leadManpower(pool, [row.id]),
        leadsAwaitingAgreement(pool, [row.id]), leadAgreementStatuses(pool, [row.id]), leadsWithAcceptedQuotation(pool, [row.id]),
      ]);
      return res.json({
        ...toLead(row), contract_type: kinds.get(row.id) || null, ...temperatureFields(temps, row.id),
        site_type: siteTypes.get(row.id) || null, service_areas: areas.get(row.id) || {},
        manpower: manpower.get(row.id) ?? null,
        agreement_pending: awaiting.has(row.id), agreement_status: agreements.get(row.id) || null,
        quotation_accepted: acceptedQuotes.has(row.id),
      });
    } else if (!canViewAllLeads(req) && Number(row.created_by_user_id) !== Number(req.user.id)) {
      return res.status(404).json({ error: "Lead not found" });
    }
    res.json(toLead(row));
  } catch (err) {
    console.error("CRM lead fetch error:", err);
    res.status(500).json({ error: "Failed to load lead" });
  }
});

// GET /api/crm/coupons/:code -> { code, percentage } | 400 (unknown or expired)
router.get("/coupons/:code", auth, requirePermission("CRM_CREATE_LEAD"), (req, res) => {
  const coupon = findCoupon(req.params.code);
  if (!coupon) return res.status(400).json({ error: "This coupon is not valid or has expired" });
  res.json(coupon);
});

// POST /api/crm/leads
router.post("/leads", auth, requirePermission("CRM_CREATE_LEAD"), async (req, res) => {
  const body = req.body || {};

  const customerName = typeof body.customer_name === "string" ? body.customer_name.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.replace(/\D/g, "") : "";
  const houseType = typeof body.house_type === "string" ? body.house_type.trim() : "";
  const serviceName = typeof body.service_name === "string" ? body.service_name.trim() : "";
  const planType = typeof body.plan_type === "string" ? body.plan_type.trim() : "";
  // An empty amount is missing (not 0); 0 itself is allowed.
  const amount = body.amount === "" || body.amount === null || body.amount === undefined ? NaN : Number(body.amount);
  const couponCode = typeof body.coupon_code === "string" ? body.coupon_code.trim() : "";
  const location = typeof body.location === "string" ? body.location.trim() : "";
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const referenceBy = typeof body.reference_by === "string" ? body.reference_by.trim() : "";
  // Sent by the mobile app with every save. If a save is retried (poor network: the first attempt
  // reached us but the reply was lost), the same reference returns the lead we already made.
  const clientRef =
    typeof body.client_ref === "string" && /^APP-[A-Za-z0-9-]{8,36}$/.test(body.client_ref) ? body.client_ref : null;
  const leadSource = body.lead_source || null;
  const paymentMethod = body.payment_method;
  const leadStatus = body.lead_status || "new";

  if (customerName.length < 2) return res.status(400).json({ error: "Customer name is required" });
  if (phone.length !== 10) return res.status(400).json({ error: "A valid 10-digit phone number is required" });
  if (email && (email.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return res.status(400).json({ error: "Enter a valid email address" });
  }
  if (body.lead_type === "commercial") {
    return createCommercialLead(req, res, {
      customerName,
      phone,
      email,
      amount,
      location,
      notes,
      referenceBy,
      clientRef,
      leadStatus,
    });
  }
  if (referenceBy.length > 100) return res.status(400).json({ error: "Reference name is too long (max 100)" });
  if (!houseType) return res.status(400).json({ error: "House type is required" });
  if (!serviceName) return res.status(400).json({ error: "Service is required" });
  if (!planType) return res.status(400).json({ error: "Plan is required" });
  // 0 is allowed (nothing to collect); negative or missing is not.
  if (!Number.isFinite(amount) || amount < 0) return res.status(400).json({ error: "A valid amount is required" });
  let coupon = null;
  if (couponCode) {
    coupon = findCoupon(couponCode);
    if (!coupon) return res.status(400).json({ error: "This coupon is not valid or has expired" });
  }
  if (leadSource !== null && !LEAD_SOURCES.includes(leadSource)) {
    return res.status(400).json({ error: "Invalid lead source" });
  }
  if (!PAYMENT_METHODS.includes(paymentMethod)) return res.status(400).json({ error: "Invalid payment method" });
  if (!LEAD_STATUSES.includes(leadStatus)) return res.status(400).json({ error: "Invalid lead status" });

  // Online payments are only "paid" once the gateway confirms them (a later
  // step), so a new online lead is always pending regardless of what was sent.
  let paymentStatus = body.payment_status || "pending";
  if (!PAYMENT_STATUSES.includes(paymentStatus)) return res.status(400).json({ error: "Invalid payment status" });
  if (paymentMethod === "online") paymentStatus = "pending";

  try {
    // The list price comes from the price master, never from the client - the
    // client only supplies the (possibly negotiated) amount actually charged.
    const [[priceRow]] = await pool.query(
      `SELECT p.price
       FROM crm_service_prices p
       JOIN crm_services s ON s.id = p.service_id
       WHERE s.name = ? AND p.house_type = ? AND p.plan_type = ?
         AND s.is_active = 1 AND p.is_active = 1
       LIMIT 1`,
      [serviceName, houseType, planType]
    );
    if (!priceRow) {
      return res.status(400).json({ error: "That service, house type and plan combination is not in the price list" });
    }

    if (clientRef) {
      const [[already]] = await pool.query(
        `SELECT * FROM crm_leads WHERE external_ref = ? AND created_by_user_id = ? LIMIT 1`,
        [clientRef, req.user.id]
      );
      if (already) return res.status(200).json(toLead(already));
    }

    const id = uuid();
    await pool.query(
      `INSERT INTO crm_leads
        (id, customer_name, phone, customer_email, house_type, service_name, plan_type,
         standard_amount, amount, coupon_code, location, lead_source, reference_by, notes,
         payment_method, payment_status, lead_status, created_by_user_id, external_ref)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        customerName,
        phone,
        email || null,
        houseType,
        serviceName,
        planType,
        priceRow.price,
        amount,
        coupon ? coupon.code : null,
        location || null,
        leadSource,
        referenceBy || null,
        notes || null,
        paymentMethod,
        paymentStatus,
        leadStatus,
        req.user.id,
        clientRef,
      ]
    );

    const [[created]] = await pool.query(`SELECT * FROM crm_leads WHERE id = ?`, [id]);
    if (paymentStatus === "paid") await handleNewCustomer(customerName);
    res.status(201).json(toLead(created));
  } catch (err) {
    if (err && err.code === "ER_DUP_ENTRY" && clientRef) {
      // Two copies of the same save arrived at once: the other one won, so return its lead.
      try {
        const [[winner]] = await pool.query(
          `SELECT * FROM crm_leads WHERE external_ref = ? AND created_by_user_id = ? LIMIT 1`,
          [clientRef, req.user.id]
        );
        if (winner) return res.status(200).json(toLead(winner));
      } catch (lookupErr) {
        console.error("CRM lead duplicate lookup error:", lookupErr);
      }
    }
    console.error("CRM lead create error:", err);
    res.status(500).json({ error: "Failed to save lead" });
  }
});

// The commercial half of POST /api/crm/leads. Name, phone and email were already checked by the
// caller. No price list and no payment: `amount` is the approximate quote. Where the business is
// comes from the phone's GPS (latitude / longitude); `location` is an address typed by hand, used
// when the GPS could not be read. Industry type and services are checked only when sent, so the
// app version from before they existed can still save.
// Reads and checks the commercial-only fields of a lead - shared by create and edit.
// `lead` carries what the caller already read (location, referenceBy, amount, leadStatus).
// -> { error } when something is wrong, otherwise { values }. Async: the source may come from the master.
/**
 * The lead a customer (companies.id) already has in the app, or null: an open lead linked to it
 * ("Existing > Customer"), else the lead it was converted from. Used so a customer never gets two.
 */
async function existingCustomerLeadId(companyId) {
  try {
    const [[open]] = await pool.query(
      `SELECT id FROM crm_leads WHERE customer_company_id = ? AND COALESCE(pipeline_stage, '') NOT IN ('LOST', 'NOT_GENUINE', 'CANCELLED')
        ORDER BY created_at DESC LIMIT 1`,
      [companyId]
    );
    if (open) return open.id;
  } catch (err) {
    if (err?.code !== "ER_BAD_FIELD_ERROR") throw err; // customer_company_id not added yet
  }
  const [[converted]] = await pool.query("SELECT lead_id FROM crm_lead_conversions WHERE company_id = ? ORDER BY converted_at DESC LIMIT 1", [companyId]);
  return converted ? converted.lead_id : null;
}

async function readCommercialFields(body, lead) {
  const companyName = typeof body.company_name === "string" ? body.company_name.trim() : "";
  const alternatePhone = typeof body.alternate_phone === "string" ? body.alternate_phone.replace(/\D/g, "") : "";
  const leadSource = body.lead_source || null;
  const industryType = body.industry_type || null;
  const designation = typeof body.contact_designation === "string" ? body.contact_designation.trim() : "";
  const hasPoint = body.latitude !== null && body.latitude !== undefined && body.latitude !== "" &&
    body.longitude !== null && body.longitude !== undefined && body.longitude !== "";
  const latitude = hasPoint ? Number(body.latitude) : null;
  const longitude = hasPoint ? Number(body.longitude) : null;

  if (companyName.length < 2) return { error: "Company / business name is required" };
  if (companyName.length > 150) return { error: "Company / business name is too long (max 150)" };
  if (!(await isAllowedIndustryType(pool, industryType, lead.currentIndustryType ?? null))) return { error: "Invalid industry type" };
  if (designation.length > 100) return { error: "Designation is too long (max 100)" };
  const picked = await resolveLeadServices(pool, body.services_requested);
  if (picked.error) return { error: picked.error };
  if (lead.referenceBy.length > 100) return { error: "Reference name is too long (max 100)" };
  if (hasPoint && (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180)) {
    return { error: "Invalid location" };
  }
  if (!hasPoint && !lead.location) return { error: "The current location or an address is required" };
  if (lead.location.length > 255) return { error: "Address is too long (max 255)" };
  if (alternatePhone && alternatePhone.length !== 10) {
    return { error: "Alternate number must be a valid 10-digit phone number" };
  }
  // Where the executive was (the app's fetched address); optional, older builds do not send it.
  const execLocation = typeof body.exec_location === "string" ? body.exec_location.trim() : "";
  if (execLocation.length > 255) return { error: "Your location address is too long (max 255)" };
  // Pincode: asked on the web form; optional here so app builds that do not send it still save.
  const pincode = readPincode(body.pincode);
  if (pincode === false) return { error: "Pincode must be 6 digits" };
  const gstNumber = readGstNumber(body.gst_number); // optional
  if (gstNumber === false) return { error: "Enter a correct 15-character GST number, or leave it empty" };
  // The fixed codes the mobile app sends, or any active source from the lead source master.
  if (!COMMERCIAL_LEAD_SOURCES.includes(leadSource)) {
    let master = null;
    if (typeof leadSource === "string") {
      [[master]] = await pool.query("SELECT id FROM crm_lead_sources WHERE name = ? AND is_active = 1", [leadSource]);
    }
    if (!master) return { error: "Source of lead is required" };
  }
  // 0 is allowed for an approximate quote; negative or missing is not.
  if (!Number.isFinite(lead.amount) || lead.amount < 0 || lead.amount > 99999999) {
    return { error: "A valid approximate quote is required" };
  }
  if (!LEAD_STATUSES.includes(lead.leadStatus)) return { error: "Invalid lead status" };
  // Site type (Pricing Master: Floor / Building / With garden): optional; undefined = not sent.
  const siteType = await readSiteType(pool, body.site_type);
  if (siteType === false) return { error: "Choose a site type from the list" };
  // Sq ft per requested service: optional; undefined = not sent.
  const serviceAreas = readServiceAreas(body.service_areas, picked.ids);
  if (serviceAreas === false) return { error: "Enter a valid sq ft for each service" };
  // Dedicated manpower: optional; undefined = not sent.
  const manpower = readManpower(body.manpower);
  if (manpower === false) return { error: "Enter a valid number of manpower" };

  return {
    values: {
      companyName, alternatePhone, leadSource, industryType, designation, services: picked.ids, latitude, longitude, pincode, execLocation, gstNumber, siteType, serviceAreas,
      manpower,
    },
  };
}

// The lead date: the Managing Director, Personal Assistant, sales manager and admin may give a new
// commercial lead an earlier date (leads that came in before the app was in use), so date filters
// and reports put it in the right month. Never in the future; not given or today = now, as before.
// A chosen date is stored at noon, so it never slips into the day before.
const LEAD_DATE_ROLES = ["admin", "sales_manager", "Managing Director", "Personal Assistant"];
const istToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
/** -> { date: "YYYY-MM-DD" | null } or { error, status }. */
function readLeadDate(req) {
  const value = req.body?.lead_date;
  if (value === undefined || value === null || value === "") return { date: null };
  const ymd = String(value).slice(0, 10);
  if (!isValidDate(ymd)) return { error: "Enter a valid lead date", status: 400 };
  if (ymd > istToday()) return { error: "The lead date cannot be in the future", status: 400 };
  if (ymd === istToday()) return { date: null };
  if (!LEAD_DATE_ROLES.includes(req.user.role)) {
    return { error: "Only the Managing Director, Personal Assistant or a sales manager can choose the lead date", status: 403 };
  }
  return { date: ymd };
}

async function createCommercialLead(req, res, lead) {
  // "Existing > Customer" for a customer we had before the Lead app (in companies, no lead here):
  // saved already converted to that company - no Hot / Warm / Cold, source or competitor is asked,
  // and it is not counted as a new sale (crm_lead_conversions.is_existing_customer, see below).
  const existingCustomer = req.body?.existing_customer === true || req.body?.existing_customer === "true";
  let read;
  try {
    const fields = existingCustomer && !req.body?.lead_source ? { ...req.body, lead_source: "other" } : req.body || {};
    read = await readCommercialFields(fields, lead);
  } catch (err) {
    console.error("CRM lead source lookup error:", err);
    return res.status(500).json({ error: "Failed to save lead" });
  }
  if (read.error) return res.status(400).json({ error: read.error });
  const { companyName, alternatePhone, leadSource, industryType, designation, services, latitude, longitude, pincode, execLocation, gstNumber, siteType, serviceAreas, manpower } =
    read.values;
  const competitor = readCompetitor(req.body || {});
  if (competitor.error) return res.status(400).json({ error: competitor.error });
  const leadDate = readLeadDate(req);
  if (leadDate.error) return res.status(leadDate.status).json({ error: leadDate.error });
  // Expected closing date: the lead's Hot / Warm / Cold comes from it. Older app builds do not send it.
  const closingDate = readClosingDate((req.body || {}).expected_closing_date);
  if (closingDate === false) return res.status(400).json({ error: "The expected closing date must be today or later" });

  // A lead for a customer we already have ("Existing? > Customer"): linked to that company, so its
  // conversion uses it instead of adding a second one. Sales manager / MD / PA / admin only.
  const body = req.body || {};
  let customerCompanyId = null;
  if (body.customer_company_id !== undefined && body.customer_company_id !== null && body.customer_company_id !== "") {
    if (!canPickCustomer(req)) {
      return res.status(403).json({ error: "Only the sales manager, MD or PA can add a lead for an existing customer" });
    }
    try {
      customerCompanyId = await activeCompanyId(pool, body.customer_company_id);
    } catch (err) {
      console.error("CRM lead customer lookup error:", err);
      return res.status(500).json({ error: "Failed to save lead" });
    }
    if (!customerCompanyId) return res.status(400).json({ error: "That customer was not found. Pick it again." });
  }
  if (existingCustomer) {
    if (!customerCompanyId) return res.status(400).json({ error: "Pick the existing customer again." });
    // One lead per customer: if it already has one here (open, or the one it was converted from),
    // that lead is used - the app opens it - so no duplicate is made.
    try {
      const already = await existingCustomerLeadId(customerCompanyId);
      if (already) return res.status(409).json({ error: "This customer already has a lead in the app.", lead_id: already });
    } catch (err) {
      console.error("CRM existing customer lead lookup error:", err);
      return res.status(500).json({ error: "Failed to save lead" });
    }
  }

  // The sales manager (MANAGE_LEADS) / admin may give the new lead to someone straight away:
  // `assign_to` = a sales executive, a telecaller, or themselves (see assignmentFor).
  let assignee = null;
  if (req.body?.assign_to !== undefined && req.body?.assign_to !== null && req.body?.assign_to !== "") {
    if (req.user.role !== "admin" && !req.user.permissions?.includes("MANAGE_LEADS")) {
      return res.status(403).json({ error: "You cannot assign leads" });
    }
    try {
      assignee = await findLeadAssignee(pool, req.body.assign_to, req.user.id);
    } catch (err) {
      console.error("CRM lead assignee lookup error:", err);
      return res.status(500).json({ error: "Failed to save lead" });
    }
    if (!assignee) return res.status(400).json({ error: "Choose who to assign this lead to" });
  }

  const findByRef = async () => {
    const [[row]] = await pool.query(
      `SELECT * FROM crm_leads WHERE external_ref = ? AND created_by_user_id = ? LIMIT 1`,
      [lead.clientRef, req.user.id]
    );
    return row;
  };

  try {
    if (lead.clientRef) {
      const already = await findByRef();
      if (already) return res.status(200).json(toLead(already));
    }

    const id = uuid();
    // A sales executive's own lead skips the telecaller: they met or know the customer, so it starts
    // verified (QUALIFIED) and assigned to them. Every other lead joins the telecaller queue as NEW.
    // One transaction: the lead number, the commercial fields, the pipeline start and the history rows.
    const salesOwn = SALES_EXECUTIVE_ROLES.includes(req.user.role);
    // Assigned on the form: where it goes instead of the telecaller queue.
    const plan = assignee ? assignmentFor({ pipeline_stage: "NEW", assigned_telecaller_id: null }, assignee) : null;
    // An existing customer is a customer already: converted from the start, no telecaller step,
    // with the person it is assigned to (else who added it) as its sales person.
    const startStage = existingCustomer ? "CONVERTED" : plan ? plan.stage : salesOwn ? "QUALIFIED" : "NEW";
    const startSales = existingCustomer ? (plan?.salesId ?? req.user.id) : plan ? plan.salesId : salesOwn ? req.user.id : null;
    const startTelecaller = existingCustomer ? null : plan ? plan.telecallerId : null;
    const startStatus = existingCustomer ? "converted" : lead.leadStatus;
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const leadNumber = await nextLeadNumber(conn);
      await conn.query(
        `INSERT INTO crm_leads
          (id, lead_number, lead_type, customer_name, company_name, industry_type, contact_designation,
           phone, alternate_phone, customer_email,
           house_type, service_name, plan_type, standard_amount, amount, services_requested,
           location, latitude, longitude, lead_source, reference_by, notes,
           payment_method, payment_status, lead_status, pipeline_stage, assigned_sales_employee_id,
           assigned_telecaller_id, created_by_user_id, external_ref)
         VALUES (?, ?, 'commercial', ?, ?, ?, ?, ?, ?, ?, '', '', '', NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'none', 'na', ?, ?, ?, ?, ?, ?)`,
        [
          id,
          leadNumber,
          lead.customerName,
          companyName,
          industryType,
          designation || null,
          lead.phone,
          alternatePhone || null,
          lead.email || null,
          lead.amount,
          services.length ? services.join(",") : null,
          lead.location || null,
          latitude,
          longitude,
          leadSource,
          lead.referenceBy || null,
          lead.notes || null,
          startStatus,
          startStage,
          startSales,
          startTelecaller,
          req.user.id,
          lead.clientRef,
        ]
      );
      if (competitor.present) {
        await conn.query(`UPDATE crm_leads SET ${COMPETITOR_SET_SQL} WHERE id = ?`, [...competitor.values, id]);
      }
      if (pincode) await saveLeadPincode(conn, id, pincode);
      if (siteType) await saveLeadSiteType(conn, id, siteType);
      if (serviceAreas) await saveLeadServiceAreas(conn, id, serviceAreas);
      if (manpower) await saveLeadManpower(conn, id, manpower);
      if (execLocation) await saveLeadExecLocation(conn, id, execLocation);
      if (gstNumber) await saveLeadGstNumber(conn, id, gstNumber);
      if (closingDate && !existingCustomer) {
        await saveLeadClosingDate(conn, id, closingDate, { userId: req.user.id }).catch((err) => {
          if (err?.code !== "ER_BAD_FIELD_ERROR") throw err; // not set up yet: the lead itself still saves
          console.warn("crm_leads.expected_closing_date is missing - run migration 20261229_crm_lead_closing_date.sql");
        });
      }
      if (customerCompanyId) {
        await saveLeadCustomerCompany(conn, id, customerCompanyId);
        await logLeadHistory(conn, id, "CUSTOMER_LINKED", { note: `For existing customer ${customerCompanyId}`, changedBy: req.user.id });
      }
      await logLeadHistory(conn, id, "CREATE", { note: `Submitted by user #${req.user.id}`, changedBy: req.user.id });
      if (existingCustomer) {
        // Converted to the existing company (no new companies row), flagged so it is not counted.
        await conn.query(
          "INSERT INTO crm_lead_conversions (id, lead_id, company_id, converted_by, notes, is_existing_customer) VALUES (?, ?, ?, ?, ?, 1)",
          [uuid(), id, customerCompanyId, req.user.id, "Added as an existing customer"]
        );
        await logLeadHistory(conn, id, "CONVERTED", {
          note: `Added as an existing customer (${companyName}) - not counted as a new conversion`.slice(0, 500),
          changedBy: req.user.id,
        });
      }
      if (leadDate.date) {
        await conn.query("UPDATE crm_leads SET created_at = ? WHERE id = ?", [`${leadDate.date} 12:00:00`, id]);
        const pretty = new Date(`${leadDate.date}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
        await logLeadHistory(conn, id, "LEAD_DATE_SET", { note: `Lead date set to ${pretty} (entered today)`, changedBy: req.user.id });
      }
      if (assignee) {
        const who = assignee.id === Number(req.user.id) ? "themselves" : `${assignee.name}${startTelecaller ? " (telecaller)" : ""}`;
        await logLeadHistory(conn, id, "ASSIGNED", { note: `Assigned to ${who}`.slice(0, 500), changedBy: req.user.id });
      } else if (salesOwn && !existingCustomer) {
        await logLeadHistory(conn, id, "QUALIFY", { note: "Marked GENUINE - the sales executive's own lead, no telecaller call needed", changedBy: req.user.id });
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }

    const [[created]] = await pool.query(`SELECT * FROM crm_leads WHERE id = ?`, [id]);
    // Best effort, after the change is saved: never holds up or fails the request. An assigned lead
    // is told only to the person it went to (not the whole telecaller queue).
    if (assignee) {
      if (assignee.id !== Number(req.user.id)) {
        notifyUsers([assignee.id], {
          type: "LEAD_ASSIGNED",
          title: existingCustomer ? `Existing customer for you: ${companyName}` : startTelecaller ? `Lead to verify: ${companyName}` : `New lead for you: ${companyName}`,
          message: existingCustomer
            ? `${created.lead_number || "A lead"} was added for an existing customer and assigned to you - quotations and agreements can be made on it.`
            : `${created.lead_number || "A lead"} was assigned to you${startTelecaller ? " for a verification call" : ""}.`,
          entityType: "lead",
          entityId: id,
        }).catch(() => {});
      }
    } else if (!existingCustomer) {
      // (an existing customer needs no telecaller and is not news to the team)
      notifyLead(id, salesOwn ? "VERIFIED" : "SUBMITTED", { actorId: req.user.id });
    }
    // A closing date for today / tomorrow given after the 9:30 run: its alert goes now (not awaited).
    if (closingDate && !existingCustomer) closingDateSaved(id);
    res.status(201).json(toLead(created));
  } catch (err) {
    if (err && err.code === "ER_DUP_ENTRY" && lead.clientRef) {
      // Two copies of the same save arrived at once: the other one won, so return its lead.
      try {
        const winner = await findByRef();
        if (winner) return res.status(200).json(toLead(winner));
      } catch (lookupErr) {
        console.error("CRM lead duplicate lookup error:", lookupErr);
      }
    }
    console.error("CRM commercial lead create error:", err);
    res.status(500).json({ error: "Failed to save lead" });
  }
}

// --------------------
// EDIT A LEAD
// --------------------
// PUT /api/crm/leads/:id -> the updated lead
// Anyone who can see a lead can edit it (a sales user their own; the roles that see every lead,
// any of them). The body is the same shape POST /leads takes.
//
// Residential leads: the customer's details and the lead status can always be changed. The
// service, the amount and the payment can be changed only while the payment is pending - once a
// lead is paid they are locked and whatever is sent for them is ignored. A cash / other payment
// can be marked paid here; an online payment still becomes paid only through Razorpay.
router.put("/leads/:id", auth, requirePermission("CRM_CREATE_LEAD"), async (req, res) => {
  const body = req.body || {};

  const customerName = typeof body.customer_name === "string" ? body.customer_name.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.replace(/\D/g, "") : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const location = typeof body.location === "string" ? body.location.trim() : "";
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  const referenceBy = typeof body.reference_by === "string" ? body.reference_by.trim() : "";
  // An empty amount is missing (not 0); 0 itself is allowed.
  const amount = body.amount === "" || body.amount === null || body.amount === undefined ? NaN : Number(body.amount);
  const leadStatus = body.lead_status || "new";

  if (customerName.length < 2) return res.status(400).json({ error: "Customer name is required" });
  if (phone.length !== 10) return res.status(400).json({ error: "A valid 10-digit phone number is required" });
  if (email && (email.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return res.status(400).json({ error: "Enter a valid email address" });
  }
  if (referenceBy.length > 100) return res.status(400).json({ error: "Reference name is too long (max 100)" });
  if (!LEAD_STATUSES.includes(leadStatus)) return res.status(400).json({ error: "Invalid lead status" });

  try {
    const existing = await loadVisibleLead(req, req.params.id);
    if (!existing) return res.status(404).json({ error: "Lead not found" });

    if (existing.lead_type === "commercial") {
      // A commercial lead can be edited (e.g. another number added) until it becomes a customer.
      if (existing.lead_status === "converted" || ["WON", "CONVERTED"].includes(existing.pipeline_stage)) {
        return res.status(400).json({ error: "A converted lead cannot be edited" });
      }
      const read = await readCommercialFields(body, { location, referenceBy, amount, leadStatus, currentIndustryType: existing.industry_type });
      if (read.error) return res.status(400).json({ error: read.error });
      const v = read.values;

      await pool.query(
        `UPDATE crm_leads
            SET customer_name = ?, company_name = ?, industry_type = ?, contact_designation = ?,
                phone = ?, alternate_phone = ?, customer_email = ?, amount = ?, services_requested = ?,
                location = ?, latitude = ?, longitude = ?, lead_source = ?, reference_by = ?, notes = ?,
                lead_status = ?
          WHERE id = ?`,
        [
          customerName,
          v.companyName,
          v.industryType,
          v.designation || null,
          phone,
          v.alternatePhone || null,
          email || null,
          amount,
          v.services.length ? v.services.join(",") : null,
          location || null,
          v.latitude,
          v.longitude,
          v.leadSource,
          referenceBy || null,
          notes || null,
          leadStatus,
          existing.id,
        ]
      );
      const competitor = readCompetitor(body);
      if (competitor.error) return res.status(400).json({ error: competitor.error });
      if (competitor.present) {
        await pool.query(`UPDATE crm_leads SET ${COMPETITOR_SET_SQL} WHERE id = ?`, [...competitor.values, existing.id]);
      }
      // Only when sent: an app build without the pincode field never clears it.
      if (body.pincode !== undefined) await saveLeadPincode(pool, existing.id, v.pincode);
      // Site type: only when sent, so app builds without it never clear it.
      if (v.siteType !== undefined) await saveLeadSiteType(pool, existing.id, v.siteType);
      if (v.serviceAreas !== undefined) await saveLeadServiceAreas(pool, existing.id, v.serviceAreas);
      if (v.manpower !== undefined) await saveLeadManpower(pool, existing.id, v.manpower);
      // Likewise the executive's location: only app builds that send it can change it.
      if (body.exec_location !== undefined) await saveLeadExecLocation(pool, existing.id, v.execLocation);
      if (body.gst_number !== undefined) await saveLeadGstNumber(pool, existing.id, v.gstNumber);
    } else {
      const leadSource = body.lead_source || null;
      if (leadSource !== null && !LEAD_SOURCES.includes(leadSource)) {
        return res.status(400).json({ error: "Invalid lead source" });
      }

      const wasPaid = existing.payment_status === "paid";
      // What the service / money columns end up as: unchanged for a paid lead.
      let houseType = existing.house_type;
      let serviceName = existing.service_name;
      let planType = existing.plan_type;
      let standardAmount = existing.standard_amount;
      let newAmount = Number(existing.amount);
      let paymentMethod = existing.payment_method;
      let paymentStatus = existing.payment_status;
      let razorpayOrderId = existing.razorpay_order_id;

      if (!wasPaid) {
        houseType = typeof body.house_type === "string" ? body.house_type.trim() : "";
        serviceName = typeof body.service_name === "string" ? body.service_name.trim() : "";
        planType = typeof body.plan_type === "string" ? body.plan_type.trim() : "";
        newAmount = amount;
        paymentMethod = body.payment_method;
        paymentStatus = body.payment_status || "pending";

        if (!houseType) return res.status(400).json({ error: "House type is required" });
        if (!serviceName) return res.status(400).json({ error: "Service is required" });
        if (!planType) return res.status(400).json({ error: "Plan is required" });
        if (!Number.isFinite(newAmount) || newAmount < 0) return res.status(400).json({ error: "A valid amount is required" });
        if (!PAYMENT_METHODS.includes(paymentMethod)) return res.status(400).json({ error: "Invalid payment method" });
        if (!PAYMENT_STATUSES.includes(paymentStatus)) return res.status(400).json({ error: "Invalid payment status" });
        // Online payments are only "paid" once Razorpay confirms them.
        if (paymentMethod === "online") paymentStatus = "pending";

        // The list price is looked up again only when the service itself changed, so an old lead
        // whose service has since left the price list can still have its other details edited.
        const serviceChanged =
          houseType !== existing.house_type || serviceName !== existing.service_name || planType !== existing.plan_type;
        if (serviceChanged) {
          const [[priceRow]] = await pool.query(
            `SELECT p.price
               FROM crm_service_prices p
               JOIN crm_services s ON s.id = p.service_id
              WHERE s.name = ? AND p.house_type = ? AND p.plan_type = ?
                AND s.is_active = 1 AND p.is_active = 1
              LIMIT 1`,
            [serviceName, houseType, planType]
          );
          if (!priceRow) {
            return res.status(400).json({ error: "That service, house type and plan combination is not in the price list" });
          }
          standardAmount = priceRow.price;
        }

        // An open Razorpay order is for the old amount: drop it so the next payment starts a new one.
        if (paymentMethod !== "online" || newAmount !== Number(existing.amount)) razorpayOrderId = null;
      }

      const nowPaid = !wasPaid && paymentStatus === "paid";
      await pool.query(
        `UPDATE crm_leads
            SET customer_name = ?, phone = ?, customer_email = ?, house_type = ?, service_name = ?, plan_type = ?,
                standard_amount = ?, amount = ?, location = ?, lead_source = ?, reference_by = ?, notes = ?,
                payment_method = ?, payment_status = ?, lead_status = ?, razorpay_order_id = ?
                ${nowPaid ? ", paid_at = NOW()" : ""}
          WHERE id = ?`,
        [
          customerName,
          phone,
          email || null,
          houseType,
          serviceName,
          planType,
          standardAmount,
          newAmount,
          location || null,
          leadSource,
          referenceBy || null,
          notes || null,
          paymentMethod,
          paymentStatus,
          leadStatus,
          razorpayOrderId,
          existing.id,
        ]
      );
      if (nowPaid) await handleNewCustomer(customerName);
    }

    const updated = await loadVisibleLead(req, existing.id);
    res.json(toLead(updated));
  } catch (err) {
    console.error("CRM lead update error:", err);
    res.status(500).json({ error: "Failed to save the changes" });
  }
});

// --------------------
// LEAD PHOTOS (commercial leads)
// --------------------
// Files live in MinIO (same bucket as job / task attachments); the DB row is metadata only.
// Anyone who can see leads can see the photos; adding one needs the create-lead permission.

const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });

const PHOTO_SQL = `SELECT id, file_name, file_type, file_size, created_at FROM crm_lead_photos`;

// Checks the lead BEFORE the upload body is read.
async function precheckPhotoUpload(req, res, next) {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    if (!lead) return res.status(404).json({ error: "Lead not found" });
    if (lead.lead_type !== "commercial") return res.status(400).json({ error: "Photos can only be added to commercial leads" });
    next();
  } catch (err) {
    console.error("CRM lead photo precheck error:", err);
    res.status(500).json({ error: "Failed to check lead" });
  }
}

function acceptPhoto(req, res, next) {
  photoUpload.single("file")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "Photo is too large (max 10 MB)" });
    return res.status(400).json({ error: "Invalid upload. Send one photo in the 'file' field." });
  });
}

// GET /api/crm/leads/:id/photos -> [{ id, file_name, file_type, file_size, created_at }]
router.get("/leads/:id/photos", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    if (!(await loadVisibleLead(req, req.params.id))) return res.status(404).json({ error: "Lead not found" });
    const [rows] = await pool.query(`${PHOTO_SQL} WHERE lead_id = ? ORDER BY created_at ASC`, [req.params.id]);
    res.json(rows);
  } catch (err) {
    console.error("CRM lead photos list error:", err);
    res.status(500).json({ error: "Failed to load photos" });
  }
});

// POST /api/crm/leads/:id/photos -- multipart/form-data: one image in "file", optional "client_ref"
router.post(
  "/leads/:id/photos",
  auth,
  requirePermission("CRM_CREATE_LEAD"),
  precheckPhotoUpload,
  acceptPhoto,
  async (req, res) => {
    const leadId = req.params.id;
    let objectKey = null;
    try {
      if (!req.file) return res.status(400).json({ error: "file is required" });
      const ext = PHOTO_TYPES[req.file.mimetype];
      if (!ext) return res.status(400).json({ error: "Only JPG, PNG or WEBP photos can be added" });

      // Sent by the app with every photo, so a retried upload returns the photo we already stored.
      const rawRef = req.body ? req.body.client_ref : null;
      const clientRef = typeof rawRef === "string" && /^[A-Za-z0-9-]{8,40}$/.test(rawRef) ? rawRef : null;
      if (clientRef) {
        const [[already]] = await pool.query(`${PHOTO_SQL} WHERE lead_id = ? AND client_ref = ? LIMIT 1`, [leadId, clientRef]);
        if (already) return res.status(200).json(already);
      }

      const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM crm_lead_photos WHERE lead_id = ?`, [leadId]);
      if (total >= MAX_LEAD_PHOTOS) {
        return res.status(400).json({ error: `A lead can have at most ${MAX_LEAD_PHOTOS} photos` });
      }

      // multer decodes filenames as latin1; restore the real UTF-8 name.
      const fileName = Buffer.from(req.file.originalname || `photo.${ext}`, "latin1").toString("utf8").slice(0, 255);
      const id = uuid();
      objectKey = `crm-leads/${leadId}/${uuid()}.${ext}`;

      // Same lazy bucket creation the task attachments already do.
      if (!(await minioClient.bucketExists(process.env.MINIO_BUCKET))) {
        await minioClient.makeBucket(process.env.MINIO_BUCKET, process.env.MINIO_REGION || "us-east-1");
      }
      await minioClient.putObject(process.env.MINIO_BUCKET, objectKey, req.file.buffer, req.file.buffer.length, {
        "Content-Type": req.file.mimetype,
      });
      await pool.query(
        `INSERT INTO crm_lead_photos (id, lead_id, object_key, file_name, file_type, file_size, client_ref, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, leadId, objectKey, fileName, req.file.mimetype, req.file.buffer.length, clientRef, req.user.id]
      );
      const [[row]] = await pool.query(`${PHOTO_SQL} WHERE id = ?`, [id]);
      res.status(201).json(row);
    } catch (err) {
      // DB failed after the file was stored: don't leave an orphan file behind.
      if (objectKey) minioClient.removeObject(process.env.MINIO_BUCKET, objectKey).catch(() => {});
      if (err && err.code === "ER_DUP_ENTRY") {
        // Two copies of the same upload arrived at once: the other one won, so return its photo.
        try {
          const [[winner]] = await pool.query(`${PHOTO_SQL} WHERE lead_id = ? AND client_ref = ? LIMIT 1`, [
            leadId,
            req.body && req.body.client_ref,
          ]);
          if (winner) return res.status(200).json(winner);
        } catch (lookupErr) {
          console.error("CRM lead photo duplicate lookup error:", lookupErr);
        }
      }
      console.error("CRM lead photo upload error:", err);
      res.status(500).json({ error: "Failed to upload photo" });
    }
  }
);

// GET /api/crm/leads/:id/photos/:photoId/view -- streams the image
router.get("/leads/:id/photos/:photoId/view", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    if (!(await loadVisibleLead(req, req.params.id))) return res.status(404).json({ error: "Lead not found" });
    const [[photo]] = await pool.query(
      `SELECT object_key, file_type FROM crm_lead_photos WHERE id = ? AND lead_id = ? LIMIT 1`,
      [req.params.photoId, req.params.id]
    );
    if (!photo) return res.status(404).json({ error: "Photo not found" });

    const stream = await minioClient.getObject(process.env.MINIO_BUCKET, photo.object_key);
    res.setHeader("Content-Type", photo.file_type);
    res.setHeader("Content-Disposition", "inline");
    res.setHeader("X-Content-Type-Options", "nosniff");
    stream.on("error", (err) => {
      console.error("CRM lead photo stream failed:", err.message);
      res.destroy(err);
    });
    stream.pipe(res);
  } catch (err) {
    console.error("CRM lead photo view error:", err);
    res.status(500).json({ error: "Failed to load photo" });
  }
});

// DELETE /api/crm/leads/:id/photos/:photoId
router.delete("/leads/:id/photos/:photoId", auth, requirePermission("CRM_CREATE_LEAD"), async (req, res) => {
  try {
    if (!(await loadVisibleLead(req, req.params.id))) return res.status(404).json({ error: "Lead not found" });
    const [[photo]] = await pool.query(
      `SELECT object_key FROM crm_lead_photos WHERE id = ? AND lead_id = ? LIMIT 1`,
      [req.params.photoId, req.params.id]
    );
    if (!photo) return res.status(404).json({ error: "Photo not found" });

    await pool.query(`DELETE FROM crm_lead_photos WHERE id = ? AND lead_id = ?`, [req.params.photoId, req.params.id]);
    try {
      await minioClient.removeObject(process.env.MINIO_BUCKET, photo.object_key);
    } catch (err) {
      console.error(`Failed to remove lead photo file ${photo.object_key}:`, err.message);
    }
    res.json({ success: true });
  } catch (err) {
    console.error("CRM lead photo delete error:", err);
    res.status(500).json({ error: "Failed to remove photo" });
  }
});

// --------------------
// RAZORPAY (online payments)
// --------------------
// The secret key lives only in backend/.env (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) -
// it is never sent to the app. The app only receives the public key id, the
// order id and the amount to show in Razorpay's checkout. The amount is always
// read from the lead in the database, never from the request, and a lead only
// becomes "paid" after the payment signature is verified with the secret.

const RAZORPAY_ORDERS_URL = "https://api.razorpay.com/v1/orders";

function razorpayKeys() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  return keyId && keySecret ? { keyId, keySecret } : null;
}

async function createRazorpayOrder({ keyId, keySecret }, { amountPaise, receipt, leadId }) {
  const res = await fetch(RAZORPAY_ORDERS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64"),
    },
    body: JSON.stringify({ amount: amountPaise, currency: "INR", receipt, notes: { crm_lead_id: leadId } }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.id) {
    const detail = data?.error?.description || `HTTP ${res.status}`;
    throw new Error(`Razorpay order failed: ${detail}`);
  }
  return data;
}

function signatureMatches(secret, orderId, paymentId, signature) {
  if (typeof signature !== "string") return false;
  const expected = crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// POST /api/crm/leads/:id/payment-order
// -> { order_id, amount (paise), currency, key_id, name, phone }
router.post("/leads/:id/payment-order", auth, requirePermission("CRM_COLLECT_PAYMENT"), async (req, res) => {
  const keys = razorpayKeys();
  if (!keys) return res.status(503).json({ error: "Online payments are not configured on the server yet" });

  try {
    const [[lead]] = await pool.query(`SELECT * FROM crm_leads WHERE id = ? LIMIT 1`, [req.params.id]);
    if (!lead) return res.status(404).json({ error: "Lead not found" });
    if (lead.payment_method !== "online") return res.status(400).json({ error: "This lead is not an online payment" });
    if (lead.payment_status === "paid") return res.status(409).json({ error: "This lead is already paid" });

    const amountPaise = Math.round(Number(lead.amount) * 100);
    if (amountPaise <= 0) return res.status(400).json({ error: "The amount is 0 - there is nothing to collect" });
    if (!Number.isFinite(amountPaise) || amountPaise < 100) {
      return res.status(400).json({ error: "The lead amount is too small for an online payment" });
    }

    // Reuse the lead's existing open order so retries don't pile up orders.
    let orderId = lead.razorpay_order_id;
    if (!orderId) {
      const order = await createRazorpayOrder(keys, { amountPaise, receipt: lead.id, leadId: lead.id });
      orderId = order.id;
      await pool.query(`UPDATE crm_leads SET razorpay_order_id = ? WHERE id = ?`, [orderId, lead.id]);
    }

    res.json({
      order_id: orderId,
      amount: amountPaise,
      currency: "INR",
      key_id: keys.keyId,
      name: lead.customer_name,
      phone: lead.phone,
    });
  } catch (err) {
    console.error("CRM payment order error:", err.message);
    res.status(502).json({ error: "Could not start the online payment. Please try again." });
  }
});

// POST /api/crm/leads/:id/payment-verify
// body: { razorpay_order_id, razorpay_payment_id, razorpay_signature } -> the updated lead
router.post("/leads/:id/payment-verify", auth, requirePermission("CRM_COLLECT_PAYMENT"), async (req, res) => {
  const keys = razorpayKeys();
  if (!keys) return res.status(503).json({ error: "Online payments are not configured on the server yet" });

  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body || {};
  if (!orderId || !paymentId || !signature) {
    return res.status(400).json({ error: "Payment details are missing" });
  }

  try {
    const [[lead]] = await pool.query(`SELECT * FROM crm_leads WHERE id = ? LIMIT 1`, [req.params.id]);
    if (!lead) return res.status(404).json({ error: "Lead not found" });

    // A valid signature for some OTHER order must not mark this lead paid.
    if (!lead.razorpay_order_id || lead.razorpay_order_id !== orderId) {
      return res.status(400).json({ error: "That payment does not belong to this lead" });
    }
    if (!signatureMatches(keys.keySecret, orderId, paymentId, signature)) {
      return res.status(400).json({ error: "Payment could not be verified" });
    }

    // Idempotent: verifying the same payment twice just returns the lead.
    if (lead.payment_status !== "paid") {
      await pool.query(
        `UPDATE crm_leads
         SET payment_status = 'paid', razorpay_payment_id = ?, paid_at = NOW()
         WHERE id = ? AND payment_status <> 'paid'`,
        [paymentId, lead.id]
      );
      await handleNewCustomer(lead.customer_name);
    }

    const [[updated]] = await pool.query(`SELECT * FROM crm_leads WHERE id = ? LIMIT 1`, [lead.id]);
    res.json(toLead(updated));
  } catch (err) {
    console.error("CRM payment verify error:", err.message);
    res.status(500).json({ error: "Failed to confirm the payment" });
  }
});

module.exports = router;
