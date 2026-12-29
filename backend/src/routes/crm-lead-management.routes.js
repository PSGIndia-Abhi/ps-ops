const express = require("express");
const { closingDateSaved } = require("../jobs/leadClosingDate.cron");
const router = express.Router();
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const {
  uuid, isValidDate, logLeadHistory, hasPerm, isLeadHead, isConvertedLead, resolveVisibleUserIds, isOwnLead, isHiddenSalesOwnLead,
  findLeadAssignee, assignmentFor, LEAD_ASSIGNEE_ROLES, LEAD_OWNER_ROLES, readCompetitor, COMPETITOR_SET_SQL,
  isAllowedIndustryType, loadIndustryTypes, RESIDENCE_INDUSTRY, resolveLeadServices, readPincode, saveLeadPincode, readGstNumber, saveLeadGstNumber,
  LEAD_TEMPERATURES, TEMPERATURE_LABEL, leadTemperatures, temperatureFields, istNowSql, readClosingDate, saveLeadClosingDate,
  addTemperatureAudit, syncTemperatureAudit,
} = require("../utils/crmLeadManagement");
const {
  readSiteType, saveLeadSiteType, readServiceAreas, saveLeadServiceAreas, readManpower, saveLeadManpower,
} = require("../utils/crmPricing");
const { notifyLead } = require("../utils/crmLeadNotifications");
const { notifyUsers } = require("../services/notifications.service");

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
function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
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

// Loads a commercial lead and checks the requester may see it. 404 (never
// 403) so visibility never leaks whether a lead exists. `anyType`: a residential
// (consumer) lead too - only for Hot / Warm / Cold, which both kinds of lead carry.
async function loadVisibleLead(req, leadId, { anyType = false } = {}) {
  const [[lead]] = await pool.query(
    `SELECT * FROM crm_leads WHERE id = ?${anyType ? "" : " AND lead_type = 'commercial'"}`,
    [leadId]
  );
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
// GET /api/crm/lead-sources, /api/crm/lead-loss-reasons -- configurable
// master data. Any signed-in user may read these.
// ---------------------------------------------------------------------------
// ?all=1 (lead managers only) also returns switched-off sources, for the master screen.
// `team`: "FIELD" (Field Sales), "INSIDE" (Inside Sales) or null (both) - migration 20261202.
// Read with s.*, so it is simply null until that migration has been run.
const SOURCE_TEAMS = ["FIELD", "INSIDE"];
const teamOf = (row) => (SOURCE_TEAMS.includes(row.team) ? row.team : null);
router.get("/lead-sources", auth, async (req, res) => {
  try {
    if (req.query.all === "1" && hasPerm(req, "MANAGE_LEADS")) {
      const [rows] = await pool.query(
        `SELECT s.*,
                (SELECT COUNT(*) FROM crm_leads l WHERE l.lead_type = 'commercial' AND l.lead_source = s.name) AS lead_count
           FROM crm_lead_sources s ORDER BY s.name ASC`
      );
      return res.json(rows.map((r) => ({ id: r.id, name: r.name, team: teamOf(r), is_active: Number(r.is_active) === 1, lead_count: Number(r.lead_count) })));
    }
    const [rows] = await pool.query("SELECT s.* FROM crm_lead_sources s WHERE s.is_active = 1 ORDER BY s.name ASC");
    res.json(rows.map((r) => ({ id: r.id, name: r.name, team: teamOf(r) })));
  } catch (err) {
    sendError(res, err, "Failed to load lead sources");
  }
});

/** `team` from a request: undefined when not sent, null for both teams, else FIELD / INSIDE. */
function readSourceTeam(value) {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const team = String(value).toUpperCase();
  if (!SOURCE_TEAMS.includes(team)) throw new HttpError(400, "team must be FIELD, INSIDE or empty");
  return team;
}
/** Saves a source's team. Before migration 20261202 there is no column to keep it in. */
async function saveSourceTeam(executor, id, team) {
  try {
    await executor.query("UPDATE crm_lead_sources SET team = ? WHERE id = ?", [team, id]);
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") throw new HttpError(503, "Teams for lead sources are not set up on the server yet");
    throw err;
  }
}

// ---------------------------------------------------------------------------
// POST /api/crm/lead-sources, PATCH /api/crm/lead-sources/:id -- the lead
// source master, kept by whoever manages leads (sales manager, admin). A source
// is never deleted: leads store its name, so it is switched off instead.
// ---------------------------------------------------------------------------
function sourceName(value) {
  const name = optionalText(value, 60);
  if (name === false) throw new HttpError(400, "Name is too long (max 60 characters)");
  if (!name || name.length < 2) throw new HttpError(400, "Enter a source name");
  return name;
}

router.post("/lead-sources", auth, async (req, res) => {
  try {
    if (!hasPerm(req, "MANAGE_LEADS")) throw new HttpError(403, "You cannot manage lead sources");
    const name = sourceName(req.body?.name);
    const team = readSourceTeam(req.body?.team) ?? null;
    const [[taken]] = await pool.query("SELECT id FROM crm_lead_sources WHERE name = ?", [name]);
    if (taken) throw new HttpError(409, "A source with this name already exists");
    const id = uuid();
    await inTransaction(async (conn) => {
      await conn.query("INSERT INTO crm_lead_sources (id, name, is_active) VALUES (?, ?, 1)", [id, name]);
      if (team) await saveSourceTeam(conn, id, team);
    });
    res.status(201).json({ id, name, team, is_active: true, lead_count: 0 });
  } catch (err) {
    if (err?.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "A source with this name already exists" });
    sendError(res, err, "Failed to add lead source");
  }
});

router.patch("/lead-sources/:id", auth, async (req, res) => {
  try {
    if (!hasPerm(req, "MANAGE_LEADS")) throw new HttpError(403, "You cannot manage lead sources");
    const [[source]] = await pool.query("SELECT * FROM crm_lead_sources WHERE id = ?", [req.params.id]);
    if (!source) throw new HttpError(404, "Lead source not found");

    const body = req.body || {};
    const team = readSourceTeam(body.team);
    const name = body.name !== undefined ? sourceName(body.name) : source.name;
    const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : Number(source.is_active);
    if (name !== source.name) {
      const [[taken]] = await pool.query("SELECT id FROM crm_lead_sources WHERE name = ? AND id <> ?", [name, source.id]);
      if (taken) throw new HttpError(409, "A source with this name already exists");
    }

    await inTransaction(async (conn) => {
      await conn.query("UPDATE crm_lead_sources SET name = ?, is_active = ? WHERE id = ?", [name, isActive, source.id]);
      if (team !== undefined) await saveSourceTeam(conn, source.id, team);
      // Leads keep the source as text, so a rename carries over to the commercial leads already using it.
      if (name !== source.name) {
        await conn.query("UPDATE crm_leads SET lead_source = ? WHERE lead_type = 'commercial' AND lead_source = ?", [name, source.name]);
      }
    });
    res.json({ id: source.id, name, team: team !== undefined ? team : teamOf(source), is_active: isActive === 1 });
  } catch (err) {
    if (err?.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "A source with this name already exists" });
    sendError(res, err, "Failed to update lead source");
  }
});

// ---------------------------------------------------------------------------
// GET /api/crm/industry-types -- the Industry Types master (crm_industry_types), for the lead
// forms, lead detail, the proposal email and the agreement. Any signed-in user may read it.
// Switched-off types are included (flagged is_active: false) so a lead that still has one shows
// its name; the forms offer only the active ones. ?all=1 (lead managers) adds how many
// commercial leads use each type, for the master screen.
//
// POST /api/crm/industry-types, PATCH /api/crm/industry-types/:id -- kept by whoever manages
// leads (sales manager, Managing Director, Personal Assistant, admin). A type is never deleted:
// leads store its code, so it is switched off instead. The code is set once from the name when
// the type is added and never changes, so a rename never touches the leads that use it.
// ---------------------------------------------------------------------------
const toIndustryType = (r) => ({
  id: r.id,
  code: r.code,
  name: r.name,
  agreement_word: r.agreement_word,
  sort_order: Number(r.sort_order) || 0,
  is_active: r.is_active === true || Number(r.is_active) === 1,
});

router.get("/industry-types", auth, async (req, res) => {
  try {
    // "Residence" only for who asks for it (the master screen; the app sends ?residence=1): older
    // apps would offer it as a plain industry, which the server refuses on save.
    const withResidence = req.query.all === "1" || req.query.residence === "1";
    const types = (await loadIndustryTypes(pool)).filter((t) => withResidence || t.code !== RESIDENCE_INDUSTRY).map(toIndustryType);
    if (req.query.all === "1" && hasPerm(req, "MANAGE_LEADS")) {
      const [counts] = await pool.query(
        "SELECT industry_type AS code, COUNT(*) AS n FROM crm_leads WHERE lead_type = 'commercial' AND industry_type IS NOT NULL GROUP BY industry_type"
      );
      const byCode = new Map(counts.map((c) => [c.code, Number(c.n)]));
      return res.json(types.map((t) => ({ ...t, lead_count: byCode.get(t.code) || 0 })));
    }
    res.json(types);
  } catch (err) {
    sendError(res, err, "Failed to load industry types");
  }
});

function industryText(value, label, max) {
  const text = optionalText(value, max);
  if (text === false) throw new HttpError(400, `${label} is too long (max ${max} characters)`);
  if (!text || text.length < 2) throw new HttpError(400, `Enter the ${label.toLowerCase()}`);
  return text;
}

function industrySortOrder(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 9999) throw new HttpError(400, "Order must be a whole number from 0 to 9999");
  return n;
}

// "Hotel & Resort" -> "hotel_resort"; made unique against the codes already taken.
async function newIndustryCode(name) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24) || "industry";
  const [rows] = await pool.query("SELECT code FROM crm_industry_types WHERE code = ? OR code LIKE ?", [base, `${base}\\_%`]);
  const taken = new Set(rows.map((r) => r.code));
  taken.add(RESIDENCE_INDUSTRY); // kept for the fixed "Residence" row
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i += 1) {
    if (!taken.has(`${base}_${i}`)) return `${base}_${i}`;
  }
  return `${base}_${Date.now()}`.slice(0, 30);
}

router.post("/industry-types", auth, async (req, res) => {
  try {
    if (!hasPerm(req, "MANAGE_LEADS")) throw new HttpError(403, "You cannot manage industry types");
    const body = req.body || {};
    const name = industryText(body.name, "Industry name", 60);
    // The agreement word defaults to the name ("Hotel" -> "the Hotel has agreed ...").
    const agreementWord = body.agreement_word ? industryText(body.agreement_word, "Agreement word", 40) : name.slice(0, 40);
    const [[taken]] = await pool.query("SELECT id FROM crm_industry_types WHERE name = ?", [name]);
    if (taken) throw new HttpError(409, "An industry type with this name already exists");
    const [[last]] = await pool.query("SELECT MAX(sort_order) AS m FROM crm_industry_types WHERE code <> 'other'");
    const sortOrder = industrySortOrder(body.sort_order, Math.min((Number(last?.m) || 0) + 10, 998));
    const id = uuid();
    const code = await newIndustryCode(name);
    await pool.query(
      "INSERT INTO crm_industry_types (id, code, name, agreement_word, sort_order, is_active) VALUES (?, ?, ?, ?, ?, 1)",
      [id, code, name, agreementWord, sortOrder]
    );
    res.status(201).json({ id, code, name, agreement_word: agreementWord, sort_order: sortOrder, is_active: true, lead_count: 0 });
  } catch (err) {
    if (err?.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "An industry type with this name already exists" });
    sendError(res, err, "Failed to add industry type");
  }
});

router.patch("/industry-types/:id", auth, async (req, res) => {
  try {
    if (!hasPerm(req, "MANAGE_LEADS")) throw new HttpError(403, "You cannot manage industry types");
    const [[type]] = await pool.query(
      "SELECT id, code, name, agreement_word, sort_order, is_active FROM crm_industry_types WHERE id = ?",
      [req.params.id]
    );
    if (!type) throw new HttpError(404, "Industry type not found");

    const body = req.body || {};
    // "Residence" opens the residential form: it can be moved or switched off, not renamed.
    if (type.code === RESIDENCE_INDUSTRY && ((body.name !== undefined && body.name !== type.name) || (body.agreement_word !== undefined && body.agreement_word !== type.agreement_word))) {
      throw new HttpError(400, "Residence cannot be renamed - it opens the residential lead form");
    }
    const name = body.name !== undefined ? industryText(body.name, "Industry name", 60) : type.name;
    const agreementWord = body.agreement_word !== undefined ? industryText(body.agreement_word, "Agreement word", 40) : type.agreement_word;
    const sortOrder = industrySortOrder(body.sort_order, Number(type.sort_order));
    const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : Number(type.is_active);
    if (name !== type.name) {
      const [[taken]] = await pool.query("SELECT id FROM crm_industry_types WHERE name = ? AND id <> ?", [name, type.id]);
      if (taken) throw new HttpError(409, "An industry type with this name already exists");
    }

    await pool.query(
      "UPDATE crm_industry_types SET name = ?, agreement_word = ?, sort_order = ?, is_active = ? WHERE id = ?",
      [name, agreementWord, sortOrder, isActive, type.id]
    );
    res.json(toIndustryType({ ...type, name, agreement_word: agreementWord, sort_order: sortOrder, is_active: isActive }));
  } catch (err) {
    if (err?.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "An industry type with this name already exists" });
    sendError(res, err, "Failed to update industry type");
  }
});

// ---------------------------------------------------------------------------
// GET /api/crm/contact-designations -- the contact person's Designation dropdown on the new
// commercial lead form (crm_contact_designations, migration 20261219). Any signed-in user may read
// it; the app offers the active ones (plus "Other", typed, which is not stored here). ?all=1 (lead
// managers) also returns the switched-off ones and how many commercial leads use each title.
// An empty list until the migration has been run (the app then uses its built-in list).
//
// POST /api/crm/contact-designations, PATCH /api/crm/contact-designations/:id -- kept by whoever
// manages leads. A title is never deleted, only switched off. A lead keeps the title's text, so
// renaming or switching one off never changes a saved lead.
// ---------------------------------------------------------------------------
const toContactDesignation = (r) => ({
  id: r.id,
  name: r.name,
  sort_order: Number(r.sort_order) || 0,
  is_active: r.is_active === true || Number(r.is_active) === 1,
});

router.get("/contact-designations", auth, async (req, res) => {
  try {
    const all = req.query.all === "1" && hasPerm(req, "MANAGE_LEADS");
    let rows;
    try {
      [rows] = await pool.query(
        `SELECT id, name, sort_order, is_active FROM crm_contact_designations
          ${all ? "" : "WHERE is_active = 1"} ORDER BY sort_order ASC, name ASC`
      );
    } catch (err) {
      if (err?.code === "ER_NO_SUCH_TABLE") return res.json([]);
      throw err;
    }
    const list = rows.map(toContactDesignation);
    if (!all) return res.json(list);
    const [counts] = await pool.query(
      `SELECT contact_designation AS name, COUNT(*) AS n FROM crm_leads
        WHERE lead_type = 'commercial' AND contact_designation IS NOT NULL GROUP BY contact_designation`
    );
    const byName = new Map(counts.map((c) => [String(c.name).toLowerCase(), Number(c.n)]));
    res.json(list.map((d) => ({ ...d, lead_count: byName.get(d.name.toLowerCase()) || 0 })));
  } catch (err) {
    sendError(res, err, "Failed to load contact designations");
  }
});

router.post("/contact-designations", auth, async (req, res) => {
  try {
    if (!hasPerm(req, "MANAGE_LEADS")) throw new HttpError(403, "You cannot manage contact designations");
    const body = req.body || {};
    const name = industryText(body.name, "Designation", 60);
    if (name.toLowerCase() === "other") throw new HttpError(400, "\"Other\" is always offered - no need to add it");
    const [[taken]] = await pool.query("SELECT id FROM crm_contact_designations WHERE name = ?", [name]);
    if (taken) throw new HttpError(409, "A designation with this name already exists");
    const [[last]] = await pool.query("SELECT MAX(sort_order) AS m FROM crm_contact_designations");
    const sortOrder = industrySortOrder(body.sort_order, Math.min((Number(last?.m) || 0) + 10, 9999));
    const id = uuid();
    await pool.query(
      "INSERT INTO crm_contact_designations (id, name, sort_order, is_active) VALUES (?, ?, ?, 1)",
      [id, name, sortOrder]
    );
    res.status(201).json({ id, name, sort_order: sortOrder, is_active: true, lead_count: 0 });
  } catch (err) {
    if (err?.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "A designation with this name already exists" });
    if (err?.code === "ER_NO_SUCH_TABLE") return res.status(503).json({ error: "Contact designations are not set up on the server yet" });
    sendError(res, err, "Failed to add designation");
  }
});

router.patch("/contact-designations/:id", auth, async (req, res) => {
  try {
    if (!hasPerm(req, "MANAGE_LEADS")) throw new HttpError(403, "You cannot manage contact designations");
    const [[row]] = await pool.query(
      "SELECT id, name, sort_order, is_active FROM crm_contact_designations WHERE id = ?",
      [req.params.id]
    );
    if (!row) throw new HttpError(404, "Designation not found");

    const body = req.body || {};
    const name = body.name !== undefined ? industryText(body.name, "Designation", 60) : row.name;
    if (name.toLowerCase() === "other") throw new HttpError(400, "\"Other\" is always offered - no need to add it");
    const sortOrder = industrySortOrder(body.sort_order, Number(row.sort_order));
    const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : Number(row.is_active);
    if (name !== row.name) {
      const [[taken]] = await pool.query("SELECT id FROM crm_contact_designations WHERE name = ? AND id <> ?", [name, row.id]);
      if (taken) throw new HttpError(409, "A designation with this name already exists");
    }

    await pool.query(
      "UPDATE crm_contact_designations SET name = ?, sort_order = ?, is_active = ? WHERE id = ?",
      [name, sortOrder, isActive, row.id]
    );
    res.json(toContactDesignation({ ...row, name, sort_order: sortOrder, is_active: isActive }));
  } catch (err) {
    if (err?.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "A designation with this name already exists" });
    sendError(res, err, "Failed to update designation");
  }
});

router.get("/lead-loss-reasons", auth, async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT id, name FROM crm_lead_loss_reasons WHERE is_active = 1 ORDER BY name ASC");
    res.json(rows);
  } catch (err) {
    sendError(res, err, "Failed to load loss reasons");
  }
});

// ---------------------------------------------------------------------------
// PATCH /api/crm/leads/:id -- edit permitted fields. Optimistic locking via
// row_version: the caller must send the version it last read; a stale write
// gets 409, not a silent overwrite.
// ---------------------------------------------------------------------------
router.patch("/leads/:id", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    if (isConvertedLead(lead)) {
      // Once it is a customer, only the heads of sales can still change its details.
      if (!isLeadHead(req)) throw new HttpError(400, "A converted lead can only be edited by a sales manager, the Managing Director or the Personal Assistant");
    } else if (!canManageLead(req, lead)) {
      throw new HttpError(403, "You cannot edit this lead");
    }

    const body = req.body || {};
    if (!Number.isInteger(Number(body.row_version))) throw new HttpError(400, "row_version is required");

    const next = {
      company_name: lead.company_name, customer_name: lead.customer_name, phone: lead.phone,
      alternate_phone: lead.alternate_phone, customer_email: lead.customer_email,
      location: lead.location, notes: lead.notes, amount: lead.amount, lead_source: lead.lead_source,
      contact_designation: lead.contact_designation ?? null, reference_by: lead.reference_by ?? null,
    };
    if (body.company_name !== undefined) {
      const v = optionalText(body.company_name, 150);
      if (v === false) throw new HttpError(400, "Company name is too long (max 150 characters)");
      if (!v) throw new HttpError(400, "Company name is required");
      next.company_name = v;
    }
    if (body.contact_person !== undefined) {
      const v = optionalText(body.contact_person, 150);
      if (v === false) throw new HttpError(400, "Contact person is too long (max 150 characters)");
      if (!v) throw new HttpError(400, "Contact person is required");
      next.customer_name = v;
    }
    if (body.phone_number !== undefined) {
      const v = String(body.phone_number).replace(/\D/g, "");
      if (v.length !== 10) throw new HttpError(400, "A valid 10-digit phone number is required");
      next.phone = v;
    }
    if (body.alternate_phone !== undefined) {
      const v = String(body.alternate_phone || "").replace(/\D/g, "");
      if (v && v.length !== 10) throw new HttpError(400, "Alternate number must be a valid 10-digit phone number");
      next.alternate_phone = v || null;
    }
    if (body.email !== undefined) {
      const v = optionalText(body.email, 150);
      if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new HttpError(400, "Enter a valid email address");
      next.customer_email = v || null;
    }
    if (body.address !== undefined) {
      const v = optionalText(body.address, 255);
      if (v === false) throw new HttpError(400, "Address is too long (max 255 characters)");
      if (!v) throw new HttpError(400, "Address is required");
      next.location = v;
    }
    if (body.requirement !== undefined) next.notes = optionalText(body.requirement);
    if (body.approx_quote_amount !== undefined) {
      // 0 is allowed; an empty value is missing.
      const v = body.approx_quote_amount === "" || body.approx_quote_amount === null ? NaN : Number(body.approx_quote_amount);
      if (!Number.isFinite(v) || v < 0 || v > 99999999) throw new HttpError(400, "A valid approximate quote is required");
      next.amount = v;
    }
    // The contact's designation (Contact Designations master, or typed) and who referred the lead -
    // the same fields the app's lead form saves. Changed only when sent.
    if (body.contact_designation !== undefined) {
      const v = optionalText(body.contact_designation, 100);
      if (v === false) throw new HttpError(400, "Designation is too long (max 100)");
      next.contact_designation = v;
    }
    if (body.reference_by !== undefined) {
      const v = optionalText(body.reference_by, 100);
      if (v === false) throw new HttpError(400, "Reference name is too long (max 100)");
      next.reference_by = v;
    }
    // Source by name (as the lead form sends it): a fixed code, or an active lead source master name.
    if (body.lead_source !== undefined && body.lead_source_id === undefined) {
      const v = typeof body.lead_source === "string" ? body.lead_source.trim() : "";
      if (!v) throw new HttpError(400, "Source of lead is required");
      if (!["google", "website", "referral", "social_media", "other"].includes(v)) {
        const [[source]] = await pool.query("SELECT id FROM crm_lead_sources WHERE name = ? AND is_active = 1", [v]);
        if (!source && v !== lead.lead_source) throw new HttpError(400, "Invalid source of lead");
      }
      next.lead_source = v;
    }
    if (body.lead_source_id !== undefined) {
      const [[source]] = await pool.query("SELECT id, name FROM crm_lead_sources WHERE id = ? AND is_active = 1", [body.lead_source_id]);
      if (!source) throw new HttpError(400, "Invalid lead_source_id");
      next.lead_source = source.name;
    }

    // Industry (optional): an active type from the Industry Types master, or the one it already has.
    let industryType = lead.industry_type ?? null;
    if (body.industry_type !== undefined) {
      industryType = body.industry_type || null;
      if (!(await isAllowedIndustryType(pool, industryType, lead.industry_type))) throw new HttpError(400, "Invalid industry type");
    }
    // Services: Quotation Master service ids (old app codes are converted).
    let services = lead.services_requested ?? null;
    if (body.services_requested !== undefined) {
      const picked = await resolveLeadServices(pool, body.services_requested);
      if (picked.error) throw new HttpError(400, picked.error);
      services = picked.ids.length ? picked.ids.join(",") : null;
    }

    const competitor = readCompetitor(body);
    if (competitor.error) throw new HttpError(400, competitor.error);
    // Pincode: changed only when sent (null / "" clears it).
    const pincode = body.pincode !== undefined ? readPincode(body.pincode) : undefined;
    if (pincode === false) throw new HttpError(400, "Pincode must be 6 digits");
    // GST number: likewise.
    const gstNumber = body.gst_number !== undefined ? readGstNumber(body.gst_number) : undefined;
    if (gstNumber === false) throw new HttpError(400, "Enter a correct 15-character GST number, or leave it empty");
    // Site type (Floor / Building / With garden): changed only when sent.
    const siteType = await readSiteType(pool, body.site_type);
    if (siteType === false) throw new HttpError(400, "Choose a site type from the list");
    // Sq ft per requested service: changed only when sent; kept for the lead's services only.
    const serviceAreas = readServiceAreas(body.service_areas, services ? String(services).split(",").filter(Boolean) : []);
    if (serviceAreas === false) throw new HttpError(400, "Enter a valid sq ft for each service");
    // Dedicated manpower: changed only when sent.
    const manpower = readManpower(body.manpower);
    if (manpower === false) throw new HttpError(400, "Enter a valid number of manpower");

    await inTransaction(async (conn) => {
      if (competitor.present) {
        await conn.query(`UPDATE crm_leads SET ${COMPETITOR_SET_SQL} WHERE id = ?`, [...competitor.values, lead.id]);
      }
      if (pincode !== undefined) await saveLeadPincode(conn, lead.id, pincode);
      if (gstNumber !== undefined) await saveLeadGstNumber(conn, lead.id, gstNumber);
      if (siteType !== undefined) await saveLeadSiteType(conn, lead.id, siteType);
      if (serviceAreas !== undefined) await saveLeadServiceAreas(conn, lead.id, serviceAreas);
      if (manpower !== undefined) await saveLeadManpower(conn, lead.id, manpower);
      const [upd] = await conn.query(
        `UPDATE crm_leads SET company_name=?, customer_name=?, phone=?, alternate_phone=?, customer_email=?,
                location=?, notes=?, amount=?, lead_source=?, contact_designation=?, reference_by=?,
                industry_type=?, services_requested=?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
        [next.company_name, next.customer_name, next.phone, next.alternate_phone, next.customer_email,
         next.location, next.notes, next.amount, next.lead_source, next.contact_designation, next.reference_by,
         industryType, services, lead.id, body.row_version]
      );
      if (!upd.affectedRows) throw new HttpError(409, "This lead was changed by someone else. Reload and try again.");
      await logLeadHistory(conn, lead.id, "UPDATE", { changedBy: req.user.id });
    });
    const [[updated]] = await pool.query("SELECT * FROM crm_leads WHERE id = ?", [lead.id]);
    res.json(updated);
  } catch (err) {
    sendError(res, err, "Failed to update lead");
  }
});

// ---------------------------------------------------------------------------
// POST /api/crm/leads/:id/assign-telecaller -- hand the lead to a telecaller
// for verification. A telecaller may self-claim an unassigned lead; assigning
// someone ELSE needs MANAGE_LEADS.
// ---------------------------------------------------------------------------
router.post("/leads/:id/assign-telecaller", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    const telecallerId = parseId(req.body?.telecaller_id);
    if (!telecallerId) throw new HttpError(400, "telecaller_id is required");
    const selfClaim = telecallerId === Number(req.user.id);
    if (!selfClaim && !hasPerm(req, "MANAGE_LEADS")) throw new HttpError(403, "You cannot assign leads to someone else");

    const [[user]] = await pool.query("SELECT id, name FROM users WHERE id = ? AND is_active = 1", [telecallerId]);
    if (!user) throw new HttpError(400, "Invalid telecaller_id");

    await inTransaction(async (conn) => {
      await conn.query(
        `UPDATE crm_leads SET assigned_telecaller_id = ?, pipeline_stage = IF(pipeline_stage IS NULL OR pipeline_stage = 'NEW', 'TO_CALL', pipeline_stage), row_version = row_version + 1 WHERE id = ?`,
        [telecallerId, lead.id]
      );
      await logLeadHistory(conn, lead.id, "ASSIGN_TELECALLER", { note: `Assigned to ${user.name}`, changedBy: req.user.id });
    });
    const [[updated]] = await pool.query("SELECT * FROM crm_leads WHERE id = ?", [lead.id]);
    res.json(updated);
  } catch (err) {
    sendError(res, err, "Failed to assign telecaller");
  }
});

// ---------------------------------------------------------------------------
// GET /api/crm/lead-assignees -- who the sales manager can give a lead to: active sales executives,
// sales managers and the MD / PA (who work as sales managers) - LEAD_OWNER_ROLES - with their role.
// POST /api/crm/leads/:id/assign { user_id } -- give the lead to that person (sales manager / admin
// only). A telecaller gets it to verify; a sales person to work (see assignmentFor). The person it
// left stops seeing it unless they added it; the change is in the lead's history and they are told.
// ---------------------------------------------------------------------------
function canAssignLeads(req) {
  return req.user.role === "admin" || hasPerm(req, "MANAGE_LEADS");
}

router.get("/lead-assignees", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    if (!canAssignLeads(req)) throw new HttpError(403, "You cannot assign leads");
    const [rows] = await pool.query(
      `SELECT DISTINCT u.id, u.name, r.name AS role
         FROM users u
         JOIN roles r ON r.id = u.role_id
         JOIN role_permissions rp ON rp.role_id = r.id
         JOIN permissions p ON p.id = rp.permission_id
        WHERE u.is_active = 1 AND p.name = 'CRM_VIEW_LEAD' AND r.name IN (?)
        ORDER BY u.name ASC`,
      [LEAD_OWNER_ROLES]
    );
    res.json(rows);
  } catch (err) {
    sendError(res, err, "Failed to load people");
  }
});

router.post("/leads/:id/assign", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    if (!canAssignLeads(req)) throw new HttpError(403, "You cannot assign leads");
    const lead = await loadVisibleLead(req, req.params.id);
    const assignee = await findLeadAssignee(pool, req.body?.user_id, req.user.id);
    if (!assignee) throw new HttpError(400, "Choose who to assign this lead to");
    const plan = assignmentFor(lead, assignee);
    if (plan.error) throw new HttpError(400, plan.error);
    const me = Number(req.user.id);
    const toTelecaller = String(assignee.role).toLowerCase() === "telecaller";
    const already = toTelecaller
      ? Number(lead.assigned_telecaller_id) === assignee.id && !lead.assigned_sales_employee_id
      : Number(lead.assigned_sales_employee_id) === assignee.id;
    if (already) throw new HttpError(400, `This lead is already with ${assignee.id === me ? "you" : assignee.name}`);

    await inTransaction(async (conn) => {
      await conn.query(
        `UPDATE crm_leads SET pipeline_stage = ?, assigned_telecaller_id = ?, assigned_sales_employee_id = ?, row_version = row_version + 1 WHERE id = ?`,
        [plan.stage, plan.telecallerId, plan.salesId, lead.id]
      );
      const who = assignee.id === me ? "themselves" : `${assignee.name}${toTelecaller ? " (telecaller)" : ""}`;
      await logLeadHistory(conn, lead.id, "ASSIGNED", { note: `Assigned to ${who}`.slice(0, 500), changedBy: me });
    });

    if (assignee.id !== me) {
      const name = lead.company_name || lead.customer_name || "A lead";
      notifyUsers([assignee.id], {
        type: "LEAD_ASSIGNED",
        title: toTelecaller ? `Lead to verify: ${name}` : `New lead for you: ${name}`,
        message: `${lead.lead_number || "A lead"} was assigned to you${toTelecaller ? " for a verification call" : ""}.`,
        entityType: "lead",
        entityId: lead.id,
      }).catch(() => {});
    }
    const [[updated]] = await pool.query("SELECT * FROM crm_leads WHERE id = ?", [lead.id]);
    res.json(updated);
  } catch (err) {
    sendError(res, err, "Failed to assign the lead");
  }
});

// ---------------------------------------------------------------------------
// POST /api/crm/leads/:id/call-activities -- log a call attempt. A pure log:
// it does not move pipeline_stage on its own -- /qualify and /reject are the
// deliberate actions that do that, so the lead's real status is always the
// result of an explicit decision, not inferred from a log entry.
// ---------------------------------------------------------------------------
const CALL_OUTCOMES = ["CONNECTED", "NO_ANSWER", "CALLBACK_REQUESTED", "INVALID_NUMBER"];

router.post("/leads/:id/call-activities", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    if (!canManageLead(req, lead)) throw new HttpError(403, "You cannot log a call on this lead");

    const body = req.body || {};
    const outcome = String(body.outcome || "").toUpperCase();
    if (!CALL_OUTCOMES.includes(outcome)) throw new HttpError(400, `outcome must be one of ${CALL_OUTCOMES.join(", ")}`);
    const comments = optionalText(body.comments, 2000);
    if (comments === false) throw new HttpError(400, "comments is too long (max 2000 characters)");
    let nextFollowUpAt = null;
    if (body.nextFollowUpAt !== undefined && body.nextFollowUpAt !== null) {
      const d = new Date(body.nextFollowUpAt);
      if (Number.isNaN(d.getTime())) throw new HttpError(400, "nextFollowUpAt must be a valid date-time");
      nextFollowUpAt = d.toISOString().slice(0, 19).replace("T", " ");
    }
    const qualificationStatus = body.qualificationStatus ? String(body.qualificationStatus).toUpperCase() : null;
    if (qualificationStatus && !["GENUINE", "NEEDS_INFO", "NOT_GENUINE"].includes(qualificationStatus)) {
      throw new HttpError(400, "qualificationStatus must be GENUINE, NEEDS_INFO or NOT_GENUINE");
    }

    const id = uuid();
    await inTransaction(async (conn) => {
      await conn.query(
        `INSERT INTO crm_lead_call_activities (id, lead_id, telecaller_id, outcome, qualification_status, comments, next_follow_up_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, lead.id, req.user.id, outcome, qualificationStatus, comments, nextFollowUpAt]
      );
      await logLeadHistory(conn, lead.id, "CALL_LOGGED", {
        note: `${outcome}${qualificationStatus ? ` (${qualificationStatus})` : ""}${comments ? `: ${comments}` : ""}`.slice(0, 500),
        changedBy: req.user.id,
      });
    });
    const [[row]] = await pool.query("SELECT * FROM crm_lead_call_activities WHERE id = ?", [id]);
    res.status(201).json(row);
  } catch (err) {
    sendError(res, err, "Failed to save call activity");
  }
});

// ---------------------------------------------------------------------------
// POST /api/crm/leads/:id/qualify -- GENUINE -> QUALIFIED, or NEEDS_INFO ->
// NEED_MORE_INFO (the telecaller will call again later).
// ---------------------------------------------------------------------------
router.post("/leads/:id/qualify", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    if (!canManageLead(req, lead)) throw new HttpError(403, "You cannot qualify this lead");
    if (!["TO_CALL", "NEED_MORE_INFO", null].includes(lead.pipeline_stage)) {
      throw new HttpError(400, `Cannot qualify a lead that is ${lead.pipeline_stage}`);
    }
    const status = String(req.body?.status || "").toUpperCase();
    if (!["GENUINE", "NEEDS_INFO"].includes(status)) throw new HttpError(400, "status must be GENUINE or NEEDS_INFO");
    const stage = status === "GENUINE" ? "QUALIFIED" : "NEED_MORE_INFO";

    await inTransaction(async (conn) => {
      const [upd] = await conn.query(
        "UPDATE crm_leads SET pipeline_stage = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?",
        [stage, lead.id, lead.row_version]
      );
      if (!upd.affectedRows) throw new HttpError(409, "This lead was just changed by someone else. Reload and try again.");
      await logLeadHistory(conn, lead.id, "QUALIFY", { note: `Marked ${status}`, changedBy: req.user.id });
    });
    if (status === "GENUINE") notifyLead(lead.id, "VERIFIED", { actorId: req.user.id });
    const [[updated]] = await pool.query("SELECT * FROM crm_leads WHERE id = ?", [lead.id]);
    res.json(updated);
  } catch (err) {
    sendError(res, err, "Failed to qualify lead");
  }
});

// ---------------------------------------------------------------------------
// POST /api/crm/leads/:id/reject -- NOT_GENUINE, with a mandatory reason.
// Terminal for the telecaller stage (separate from the later sales-side
// "mark lost", which is for a genuine opportunity that doesn't close).
// ---------------------------------------------------------------------------
router.post("/leads/:id/reject", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    if (!canManageLead(req, lead)) throw new HttpError(403, "You cannot reject this lead");
    if (["NOT_GENUINE", "WON", "CONVERTED", "LOST", "CANCELLED"].includes(lead.pipeline_stage)) {
      throw new HttpError(400, `Cannot reject a lead that is ${lead.pipeline_stage}`);
    }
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
        "UPDATE crm_leads SET pipeline_stage = 'NOT_GENUINE', loss_reason_id = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?",
        [lossReasonId, lead.id, lead.row_version]
      );
      if (!upd.affectedRows) throw new HttpError(409, "This lead was just changed by someone else. Reload and try again.");
      await logLeadHistory(conn, lead.id, "REJECT", { note: reason, changedBy: req.user.id });
    });
    notifyLead(lead.id, "NOT_GENUINE", { actorId: req.user.id, extra: { reason } });
    const [[updated]] = await pool.query("SELECT * FROM crm_leads WHERE id = ?", [lead.id]);
    res.json(updated);
  } catch (err) {
    sendError(res, err, "Failed to reject lead");
  }
});

// ---------------------------------------------------------------------------
// POST /api/crm/leads/:id/temperature { temperature: "HOT" | "WARM" | "COLD" | null }
//   -> { lead_temperature, temperature_picked, temperature_changes_on, temperature_set_by,
//        temperature_set_by_name, temperature_set_at }
// Hot / Warm / Cold, picked by hand; null clears it. The website and the app now give the expected
// closing date instead (closing-date below); kept for phones with an older app. Only the people who own leads: the heads of sales (Sales
// Manager, MD, PA) and admin on any lead they can see, a Sales Executive on their own leads.
// Open leads only. It does not bump row_version. Logged to the timeline as TEMPERATURE_SET.
// Commercial and residential leads alike (the new-lead form asks it for both).
// ---------------------------------------------------------------------------
router.post("/leads/:id/temperature", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const admin = req.user.role === "admin";
    if (!admin && !LEAD_OWNER_ROLES.includes(req.user.role)) {
      throw new HttpError(403, "Only sales executives and the heads of sales can mark Hot / Warm / Cold");
    }
    const lead = await loadVisibleLead(req, req.params.id, { anyType: true });
    const me = Number(req.user.id);
    const ownsIt = Number(lead.created_by_user_id) === me || Number(lead.assigned_sales_employee_id) === me;
    if (!admin && !isLeadHead(req) && !ownsIt) throw new HttpError(403, "You can mark Hot / Warm / Cold on your own leads only");
    if (["NOT_GENUINE", "WON", "CONVERTED", "LOST", "CANCELLED"].includes(lead.pipeline_stage) || isConvertedLead(lead)) {
      throw new HttpError(400, "Hot / Warm / Cold can only be changed on an open lead");
    }

    const raw = req.body?.temperature;
    const next = raw === null || raw === undefined || raw === "" ? null : String(raw).toUpperCase();
    if (next !== null && !LEAD_TEMPERATURES.includes(next)) throw new HttpError(400, "temperature must be HOT, WARM, COLD or null");

    // What it shows today (after cooling), for the timeline note.
    const before = (await leadTemperatures(pool, [lead.id])).get(lead.id)?.lead_temperature || null;
    try {
      await inTransaction(async (conn) => {
        const was = await syncTemperatureAudit(conn, lead.id);
        const now = istNowSql();
        await conn.query(
          "UPDATE crm_leads SET lead_temperature = ?, temperature_set_by = ?, temperature_set_at = ? WHERE id = ?",
          [next, next ? me : null, next ? now : null, lead.id]
        );
        await addTemperatureAudit(conn, lead.id, {
          from: was.temperature, to: next, closingFrom: was.closingDate, closingTo: was.closingDate,
          type: "MANUAL_TEMPERATURE_CHANGE", reason: next ? "Picked by hand" : "Cleared by hand", by: me, on: now,
        });
        // "Hot", "Warm (was Hot)", "Cleared (was Cold)"
        const note = next
          ? `${TEMPERATURE_LABEL[next]}${before && before !== next ? ` (was ${TEMPERATURE_LABEL[before]})` : ""}`
          : `Cleared${before ? ` (was ${TEMPERATURE_LABEL[before]})` : ""}`;
        await logLeadHistory(conn, lead.id, "TEMPERATURE_SET", { note, changedBy: me });
      });
    } catch (err) {
      if (err?.code === "ER_BAD_FIELD_ERROR") throw new HttpError(503, "Hot / Warm / Cold is not set up on the server yet");
      throw err;
    }
    const map = await leadTemperatures(pool, [lead.id]);
    res.json(temperatureFields(map, lead.id));
  } catch (err) {
    sendError(res, err, "Failed to save Hot / Warm / Cold");
  }
});

// ---------------------------------------------------------------------------
// POST /api/crm/leads/:id/closing-date { expected_closing_date: "YYYY-MM-DD" } -> the temperature fields
// A new expected closing date, today or later: Hot / Warm / Cold is worked out from it and starts
// again from today - how a Cold lead is opened again for a quotation. Whoever may work on the lead
// (own leads, lead managers, admin), on an open lead.
// ---------------------------------------------------------------------------
router.post("/leads/:id/closing-date", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    if (!canManageLead(req, lead)) throw new HttpError(403, "You can change the closing date on your own leads only");
    if (["NOT_GENUINE", "WON", "CONVERTED", "LOST", "CANCELLED"].includes(lead.pipeline_stage) || isConvertedLead(lead)) {
      throw new HttpError(400, "The closing date can only be changed on an open lead");
    }
    const date = readClosingDate(req.body?.expected_closing_date);
    if (!date) throw new HttpError(400, "The expected closing date must be today or later");
    const before = (await leadTemperatures(pool, [lead.id])).get(lead.id)?.lead_temperature || null;
    try {
      await inTransaction((conn) => saveLeadClosingDate(conn, lead.id, date, { userId: Number(req.user.id), before }));
    } catch (err) {
      if (err?.code === "ER_BAD_FIELD_ERROR") throw new HttpError(503, "The closing date is not set up on the server yet (run 20261229_crm_lead_closing_date.sql)");
      throw err;
    }
    await closingDateSaved(lead.id); // a date for today / tomorrow given after the 9:30 run: told now
    res.json(temperatureFields(await leadTemperatures(pool, [lead.id]), lead.id));
  } catch (err) {
    sendError(res, err, "Failed to save the closing date");
  }
});

// GET /api/crm/leads/:id/timeline -- the unified audit trail, oldest first.
router.get("/leads/:id/timeline", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    const [rows] = await pool.query(
      `SELECT h.id, h.action, h.note, h.changed_at, h.changed_by, u.name AS changed_by_name
         FROM crm_lead_history h LEFT JOIN users u ON u.id = h.changed_by
        WHERE h.lead_id = ? ORDER BY h.id ASC`,
      [lead.id]
    );
    res.json(rows);
  } catch (err) {
    sendError(res, err, "Failed to load timeline");
  }
});

// GET /api/crm/leads/:id/temperature-history -- every Hot / Warm / Cold change, oldest first, by a
// person or by itself (changed_by null). Empty until 20261229b_crm_lead_temperature_audit.sql is run.
router.get("/leads/:id/temperature-history", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const lead = await loadVisibleLead(req, req.params.id);
    const [rows] = await pool.query(
      `SELECT a.id, a.previous_temperature, a.new_temperature,
              DATE_FORMAT(a.previous_closing_date, '%Y-%m-%d') AS previous_closing_date,
              DATE_FORMAT(a.new_closing_date, '%Y-%m-%d') AS new_closing_date,
              a.change_type, a.change_reason, a.changed_by, u.name AS changed_by_name,
              DATE_FORMAT(a.changed_on, '%Y-%m-%d %H:%i:%s') AS changed_on
         FROM crm_lead_temperature_audit a LEFT JOIN users u ON u.id = a.changed_by
        WHERE a.lead_id = ? ORDER BY a.changed_on ASC, a.id ASC`,
      [lead.id]
    );
    res.json(rows);
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return res.json([]);
    sendError(res, err, "Failed to load the temperature history");
  }
});

module.exports = router;
