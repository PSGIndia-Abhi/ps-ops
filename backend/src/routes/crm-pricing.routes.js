// ---------------------------------------------------------------------------
// Pricing Master (Leads app): the Rate Card that prices a commercial quotation (utils/crmPricing.js).
//
// GET  /api/crm/pricing-master                     everything the master screen and the quotation
//                                                  builder need (anyone who works leads)
// PUT  /api/crm/pricing-master/settings            { settings }                  - lead managers
// PUT  /api/crm/pricing-master/service-rates       { rates: [{ service_id, slab_prices, plan_id, is_termite }] }
// PUT  /api/crm/pricing-master/temperature         { hot_days, cold_days } - Hot / Warm / Cold by closing date
// PUT  /api/crm/pricing-master/segments/:id        { services: [{ service_id }] }
// PUT  /api/crm/pricing-master/discount-limits     { limits: [{ user_id, max_discount_pct | null }] }
// POST /api/crm/pricing/calculate                  { technicians, discount_pct, lines: [{ service_id, area, visits, billing }] }
//
// Lead managers = MANAGE_LEADS (sales manager, MD, PA) and admin, the same people who keep the
// Quotation Master. The quotation PDF is not changed by any of this.
// ---------------------------------------------------------------------------
const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const { hasPerm, loadTemperatureDays, loadIndustryTypes, RESIDENCE_INDUSTRY, SALES_EXECUTIVE_ROLES } = require("../utils/crmLeadManagement");
const {
  PricingInputError, normalizeSettings, loadPricingSettings, loadServiceRates, discountLimitPct, calculatePrice, servicePriceTable,
} = require("../utils/crmPricing");

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function sendError(res, err, fallback) {
  if (err instanceof HttpError || err instanceof PricingInputError) return res.status(err.status).json({ error: err.message });
  if (err?.code === "ER_NO_SUCH_TABLE") return res.status(503).json({ error: "Pricing Master is not set up on the server yet (run 20261228_crm_pricing_master.sql)" });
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
function requireManager(req) {
  if (!hasPerm(req, "MANAGE_LEADS")) throw new HttpError(403, "Only a sales manager or admin can change the Pricing Master");
}
function amount(value, label) {
  const n = Number(value);
  if (value === "" || value === null || value === undefined || !Number.isFinite(n) || n < 0 || n > 99999999) throw new HttpError(400, `Enter a valid ${label}`);
  return Math.round(n * 100) / 100;
}

/** Quotation Master services: { [id]: { id, name, is_active } }. */
async function loadServices(db) {
  const [rows] = await db.query("SELECT id, name, is_active FROM crm_quote_services ORDER BY sort_order, name");
  return rows;
}

/**
 * The Quotation Master's active plans: a service's plan is one of them. visits = its fixed number
 * of services (Weekly Once = 4 a month, AMC 3 a year), null = typed on the quotation.
 */
async function loadPlans(db) {
  const [rows] = await db.query("SELECT id, name, billing, visits_per_month FROM crm_quote_plans WHERE is_active = 1 ORDER BY sort_order, name");
  return rows.map((p) => ({ id: p.id, name: p.name, billing: p.billing, visits: Number(p.visits_per_month) > 0 ? Number(p.visits_per_month) : null }));
}

/** The sales executives (active), each with their own discount limit or null (= no discount alone). */
async function loadDiscountLimits(db) {
  const [rows] = await db.query(
    `SELECT u.id, u.name, r.name AS role, l.max_discount_pct
       FROM users u JOIN roles r ON r.id = u.role_id
       LEFT JOIN crm_sales_discount_limits l ON l.user_id = u.id
      WHERE r.name IN (?) AND COALESCE(u.is_active, 1) = 1
      ORDER BY u.name`,
    [SALES_EXECUTIVE_ROLES]
  );
  return rows.map((r) => ({
    user_id: Number(r.id), name: String(r.name || "").trim(), role: r.role,
    max_discount_pct: r.max_discount_pct === null ? null : Number(r.max_discount_pct),
  }));
}

// ---------------------------------------------------------------------------
// GET /api/crm/pricing-master
// -> { settings, services: [{ id, name, is_active,
//        rate: { is_termite, slab_prices: [per column] | null, plan_id,
//                site_prices: { [site type code]: [per column, null = as the first site type] } } | null (null = not priced) }],
//      segments: [{ id, code, name, services: [{ service_id }] }],
//      plans: [{ id, name, billing, visits | null }] (the Quotation Master's plans: a service's plan in the Price Table),
//      my_discount_limit_pct, discount_limits?: [...] (lead managers only) }
// ---------------------------------------------------------------------------
router.get("/pricing-master", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const manager = hasPerm(req, "MANAGE_LEADS");
    const settings = await loadPricingSettings(pool);
    const rates = await loadServiceRates(pool);
    const services = (await loadServices(pool))
      .filter((s) => manager || Number(s.is_active) === 1)
      .map((s) => {
        const rate = rates[s.id];
        // Priced = termite, or a full row in the Price Table.
        const table = rate ? servicePriceTable(rate, settings) : null;
        const priced = rate && (rate.is_termite || table);
        // The other site types' own prices, only for site types there are now and the current columns.
        const sitePrices = {};
        if (table) {
          for (const t of settings.site_types.slice(1)) {
            const own = rate.site_prices?.[t.code];
            if (Array.isArray(own) && own.length === table.length) sitePrices[t.code] = own;
          }
        }
        return {
          id: s.id, name: s.name, is_active: Number(s.is_active) === 1,
          rate: priced ? { is_termite: rate.is_termite, slab_prices: table, site_prices: sitePrices, plan_id: rate.plan_id } : null,
        };
      });
    const types = await loadIndustryTypes(pool);
    let links = [];
    try {
      [links] = await pool.query("SELECT industry_type_id, service_id FROM crm_industry_type_services ORDER BY sort_order");
    } catch (err) {
      if (err?.code !== "ER_NO_SUCH_TABLE") throw err;
    }
    // Residence opens the residential form (its own price list), so it has no services here.
    const segments = types
      .filter((t) => t.code !== RESIDENCE_INDUSTRY && (manager || t.is_active !== false))
      .map((t) => ({
        id: t.id, code: t.code, name: t.name, is_active: t.is_active !== false,
        services: links.filter((l) => l.industry_type_id === t.id).map((l) => ({ service_id: l.service_id })),
      }));
    const plans = await loadPlans(pool);
    res.json({
      settings,
      temperature: await loadTemperatureDays(pool),
      services,
      segments,
      plans,
      my_discount_limit_pct: await discountLimitPct(pool, req.user.id, settings),
      ...(manager ? { discount_limits: await loadDiscountLimits(pool).catch((err) => (err?.code === "ER_NO_SUCH_TABLE" ? [] : Promise.reject(err))) } : {}),
    });
  } catch (err) {
    sendError(res, err, "Failed to load the Pricing Master");
  }
});

// ---------------------------------------------------------------------------
// PUT /api/crm/pricing-master/settings { settings } - the whole Rate Card, checked.
// ---------------------------------------------------------------------------
router.put("/pricing-master/settings", auth, async (req, res) => {
  try {
    requireManager(req);
    const settings = normalizeSettings(req.body?.settings);
    await pool.query(
      `INSERT INTO crm_pricing_settings (id, settings, updated_by) VALUES (1, ?, ?)
       ON DUPLICATE KEY UPDATE settings = VALUES(settings), updated_by = VALUES(updated_by)`,
      [JSON.stringify(settings), req.user.id]
    );
    res.json({ settings: await loadPricingSettings(pool) });
  } catch (err) {
    sendError(res, err, "Failed to save the Pricing Master");
  }
});

// ---------------------------------------------------------------------------
// PUT /api/crm/pricing-master/temperature { hot_days, cold_days } - the Hot / Warm / Cold master:
// closing within hot_days = Hot, within cold_days = Warm, later = Cold (no quotation). An open lead
// cools after the same days. Applies to every open lead at once.
// ---------------------------------------------------------------------------
router.put("/pricing-master/temperature", auth, async (req, res) => {
  try {
    requireManager(req);
    const hot = Number(req.body?.hot_days);
    const cold = Number(req.body?.cold_days);
    if (!Number.isInteger(hot) || hot < 1 || hot > 365) throw new HttpError(400, "Enter the Hot days, 1 to 365");
    if (!Number.isInteger(cold) || cold > 365) throw new HttpError(400, "Enter the Cold days, up to 365");
    if (cold <= hot) throw new HttpError(400, "The Cold days must be more than the Hot days");
    await pool.query(
      `INSERT INTO crm_temperature_settings (id, hot_days, cold_days, updated_by) VALUES (1, ?, ?, ?)
       ON DUPLICATE KEY UPDATE hot_days = VALUES(hot_days), cold_days = VALUES(cold_days), updated_by = VALUES(updated_by)`,
      [hot, cold, req.user.id]
    );
    res.json(await loadTemperatureDays(pool));
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return res.status(503).json({ error: "Hot / Warm / Cold is not set up on the server yet (run 20261229_crm_lead_closing_date.sql)" });
    sendError(res, err, "Failed to save the Hot / Warm / Cold days");
  }
});

// ---------------------------------------------------------------------------
// PUT /api/crm/pricing-master/service-rates
//   { rates: [{ service_id, slab_prices: [price per visit per sq ft column] | null, plan_id, is_termite,
//               site_prices?: { [site type code]: [price | null per column] } }],
//     price_columns?: [up to sq ft, ...] }
// Replaces the rates: a service left out has no rate (its quotation price is typed, as before).
// slab_prices has one price per column plus one for "above the last column" - the first site type's
// table; site_prices the other site types' (an empty cell = the first site type's price); plan_id = its plan
// (a monthly plan with visits: Weekly Once = 4...), which the quotation uses without asking.
// price_columns (optional) changes the columns in the same save.
// ---------------------------------------------------------------------------
router.put("/pricing-master/service-rates", auth, async (req, res) => {
  try {
    requireManager(req);
    const input = req.body?.rates;
    if (!Array.isArray(input) || input.length > 200) throw new HttpError(400, "Send the list of service rates");
    const current = await loadPricingSettings(pool);
    const settings = req.body?.price_columns === undefined ? null : normalizeSettings({ ...current, price_columns: req.body.price_columns });
    const columns = (settings || current).price_columns;
    const siteTypes = current.site_types;
    const known = new Map((await loadServices(pool)).map((s) => [s.id, s.name]));
    const plans = new Set((await loadPlans(pool)).map((p) => p.id));
    const seen = new Set();
    const rows = input.map((r) => {
      const id = typeof r?.service_id === "string" ? r.service_id : "";
      const name = known.get(id);
      if (!name) throw new HttpError(400, "A service is not in the Quotation Master");
      if (seen.has(id)) throw new HttpError(400, `${name} is listed twice`);
      seen.add(id);
      let slabs = null;
      if (!r.is_termite && r.slab_prices !== null && r.slab_prices !== undefined) {
        if (!Array.isArray(r.slab_prices) || r.slab_prices.length !== columns.length + 1) throw new HttpError(400, `Fill every sq ft column for ${name}`);
        slabs = r.slab_prices.map((p) => {
          const n = amount(p, `price per visit for ${name}`);
          if (n <= 0) throw new HttpError(400, `Fill every sq ft column for ${name}`);
          return n;
        });
      }
      if (!r.is_termite && !slabs) throw new HttpError(400, `Fill every sq ft column for ${name}`);
      // The other site types' prices: any cell may be empty (it then uses the first site type's).
      const sitePrices = {};
      if (slabs && r.site_prices && typeof r.site_prices === "object") {
        for (const t of siteTypes.slice(1)) {
          const cells = r.site_prices[t.code];
          if (cells === undefined || cells === null) continue;
          if (!Array.isArray(cells) || cells.length !== columns.length + 1) throw new HttpError(400, `${t.name}: check the sq ft columns for ${name}`);
          const clean = cells.map((p) => {
            if (p === null || p === "" || p === undefined) return null;
            const n = amount(p, `${t.name} price per visit for ${name}`);
            if (n <= 0) throw new HttpError(400, `${t.name}: enter a price above 0 for ${name}, or leave it empty`);
            return n;
          });
          if (clean.some((n) => n !== null)) sitePrices[t.code] = clean;
        }
      }
      const planId = r.is_termite ? null : typeof r.plan_id === "string" ? r.plan_id : "";
      if (!r.is_termite && !plans.has(planId)) throw new HttpError(400, `Choose the plan for ${name}`);
      return [id, r.is_termite ? 1 : 0, slabs ? JSON.stringify(slabs) : null, Object.keys(sitePrices).length ? JSON.stringify(sitePrices) : null, planId];
    });
    await inTransaction(async (conn) => {
      if (settings) {
        await conn.query(
          `INSERT INTO crm_pricing_settings (id, settings, updated_by) VALUES (1, ?, ?)
           ON DUPLICATE KEY UPDATE settings = VALUES(settings), updated_by = VALUES(updated_by)`,
          [JSON.stringify(settings), req.user.id]
        );
      }
      await conn.query("DELETE FROM crm_pricing_service_rates");
      if (rows.length) {
        await conn.query("INSERT INTO crm_pricing_service_rates (service_id, is_termite, slab_prices, site_prices, plan_id) VALUES ?", [rows]);
      }
    });
    res.json({ rates: await loadServiceRates(pool) });
  } catch (err) {
    sendError(res, err, "Failed to save the service rates");
  }
});

// ---------------------------------------------------------------------------
// PUT /api/crm/pricing-master/segments/:id { services: [{ service_id }] }
// The services a segment (industry type) picks by default, in this order.
// ---------------------------------------------------------------------------
router.put("/pricing-master/segments/:id", auth, async (req, res) => {
  try {
    requireManager(req);
    const [[type]] = await pool.query("SELECT id, name FROM crm_industry_types WHERE id = ?", [req.params.id]);
    if (!type) throw new HttpError(404, "Segment not found");
    const input = req.body?.services;
    if (!Array.isArray(input) || input.length > 50) throw new HttpError(400, "Send the list of services");
    const known = new Map((await loadServices(pool)).map((s) => [s.id, s.name]));
    const seen = new Set();
    const rows = input.map((s, i) => {
      const id = typeof s?.service_id === "string" ? s.service_id : "";
      const name = known.get(id);
      if (!name) throw new HttpError(400, "A service is not in the Quotation Master");
      if (seen.has(id)) throw new HttpError(400, `${name} is listed twice`);
      seen.add(id);
      return [type.id, id, (i + 1) * 10];
    });
    await inTransaction(async (conn) => {
      await conn.query("DELETE FROM crm_industry_type_services WHERE industry_type_id = ?", [type.id]);
      if (rows.length) {
        await conn.query("INSERT INTO crm_industry_type_services (industry_type_id, service_id, sort_order) VALUES ?", [rows]);
      }
    });
    res.json({ id: type.id, services: rows.map(([, service_id]) => ({ service_id })) });
  } catch (err) {
    sendError(res, err, "Failed to save the segment's services");
  }
});

// ---------------------------------------------------------------------------
// PUT /api/crm/pricing-master/discount-limits { limits: [{ user_id, max_discount_pct | null }] }
// null = no limit set (no discount alone). Only sales executives.
// ---------------------------------------------------------------------------
router.put("/pricing-master/discount-limits", auth, async (req, res) => {
  try {
    requireManager(req);
    const input = req.body?.limits;
    if (!Array.isArray(input) || input.length > 500) throw new HttpError(400, "Send the list of discount limits");
    const team = new Map((await loadDiscountLimits(pool)).map((u) => [u.user_id, u.name]));
    const set = [];
    const clear = [];
    for (const l of input) {
      const userId = Number(l?.user_id);
      const name = team.get(userId);
      if (!name) throw new HttpError(400, "Discount limits are only for sales executives");
      if (l.max_discount_pct === null || l.max_discount_pct === "") {
        clear.push(userId);
        continue;
      }
      const pct = Number(l.max_discount_pct);
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw new HttpError(400, `Enter a valid discount limit for ${name}`);
      set.push([userId, Math.round(pct * 100) / 100, req.user.id]);
    }
    await inTransaction(async (conn) => {
      if (clear.length) await conn.query("DELETE FROM crm_sales_discount_limits WHERE user_id IN (?)", [clear]);
      if (set.length) {
        await conn.query(
          `INSERT INTO crm_sales_discount_limits (user_id, max_discount_pct, updated_by) VALUES ?
           ON DUPLICATE KEY UPDATE max_discount_pct = VALUES(max_discount_pct), updated_by = VALUES(updated_by)`,
          [set]
        );
      }
    });
    res.json({ discount_limits: await loadDiscountLimits(pool) });
  } catch (err) {
    sendError(res, err, "Failed to save the discount limits");
  }
});

// ---------------------------------------------------------------------------
// POST /api/crm/pricing/calculate { technicians, discount_pct, lines: [{ service_id, area, visits, billing }] }
// The price, line by line and in total, with the approval level for the person asking.
// ---------------------------------------------------------------------------
router.post("/pricing/calculate", auth, requirePermission("CRM_VIEW_LEAD"), async (req, res) => {
  try {
    const settings = await loadPricingSettings(pool);
    const rates = await loadServiceRates(pool);
    const services = Object.fromEntries((await loadServices(pool)).map((s) => [s.id, { name: s.name }]));
    const salesLimitPct = await discountLimitPct(pool, req.user.id, settings);
    res.json(calculatePrice({ settings, rates, services, salesLimitPct, input: req.body }));
  } catch (err) {
    sendError(res, err, "Failed to work out the price");
  }
});

module.exports = router;
