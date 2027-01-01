// Pricing Master: the commercial quotation price, worked out from the Price Table the sales
// manager types in Leads > Pricing Master.
//
//   price per visit  = the service's Price Table cell for the sq ft column its area falls in
//                      ("up to 1,000", "1,001 - 5,000", ... "above 50,000"), in the table of the
//                      site's type (Floor / Building / With garden): the first site type's table is
//                      slab_prices, the others' are site_prices; an empty cell there uses the first's
//   the plan's price = price per visit x the services of the service's plan (Weekly Once = 4 a
//                      month, AMC 3 a year; a plan with no number: typed on the quotation),
//                      billed as the plan is: monthly, yearly (AMC) or one-time
//   monthly bill     = the monthly plans' sum; with dedicated manpower it is manpower x the price
//                      of one manpower a month (manpower_month), whatever the monthly services
//   then the salesperson's discount (up to their Sales Team Discounts limit, above it the sales
//   manager approves), then GST. Termite: one-time area x slab rate (hidden for now).
//
// The data: crm_pricing_settings (one JSON row: sq ft columns, manpower price,
// site types...), crm_pricing_service_rates (per Quotation Master service: its price table and
// plan), crm_industry_type_services (segment -> default services), crm_sales_discount_limits.

class PricingInputError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

// Used for any setting the saved row lacks.
const DEFAULT_SETTINGS = Object.freeze({
  // How everyone prices a new quotation: "MANUAL" = as before the Pricing Master (plan, rate and
  // price typed); "MASTER" = the Pricing Master fills them in. Manual until a manager switches it on.
  quotation_pricing: "MANUAL",
  gst_pct: 18,
  // The price of one dedicated manpower a month: with manpower the monthly bill is manpower x this.
  manpower_month: 80000,
  // The sq ft price table's columns: up to 1,000 / 1,001 - 5,000 / ... / above the last one.
  price_columns: [1000, 5000, 10000, 20000, 50000],
  termite_slabs: [
    { above: 0, rate: 12 },
    { above: 4000, rate: 11 },
    { above: 10000, rate: 10 },
    { above: 25000, rate: 9 },
    { above: 200000, rate: 8 },
  ],
  termite_min_bill: 12000,
  // services: the Quotation Master services the site type ticks on the lead form (with the segment's).
  site_types: [
    { code: "floor", name: "Floor", services: [] },
    { code: "building", name: "Building", services: [] },
    { code: "with_garden", name: "With garden", services: [] },
  ],
});
const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS);

// ---------------------------------------------------------------------------
// Settings: checked on save, so the calculator can trust them.
// ---------------------------------------------------------------------------
function num(value, label, { min = 0, max = 1e9, integer = false } = {}) {
  const n = Number(value);
  if (value === "" || value === null || value === undefined || !Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw new PricingInputError(`Enter a valid ${label}`);
  }
  return n;
}
function text(value, label, max) {
  const t = typeof value === "string" ? value.trim() : "";
  if (!t) throw new PricingInputError(`Enter the ${label}`);
  if (t.length > max) throw new PricingInputError(`The ${label} is too long (max ${max} characters)`);
  return t;
}
function list(value, label, minLength = 1, maxLength = 20) {
  if (!Array.isArray(value) || value.length < minLength) throw new PricingInputError(minLength === 1 ? `Add at least one of the ${label}` : `Add at least ${minLength} ${label}`);
  if (value.length > maxLength) throw new PricingInputError(`At most ${maxLength} ${label}`);
  return value;
}
const pct = (value, label) => num(value, `${label} (%)`, { max: 100 });
const money = (value, label) => num(value, `${label} (Rs.)`, { max: 1e9 });
/** A stored code: the one given, else made from the name ("With garden" -> with_garden). */
const codeOf = (x, name) =>
  typeof x?.code === "string" && /^[a-z0-9_]{1,30}$/.test(x.code) ? x.code : name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30);

/** A full, checked settings object from what the master screen sends. Throws PricingInputError. */
function normalizeSettings(input) {
  const s = { ...DEFAULT_SETTINGS, ...(input && typeof input === "object" ? input : {}) };
  const slabs = list(s.termite_slabs, "termite slabs", 1, 20)
    .map((x, i) => ({ above: num(x?.above, `termite slab ${i + 1} "area above"`, { max: 1e8 }), rate: money(x?.rate, `termite slab ${i + 1} rate per sq ft`) }))
    .sort((a, b) => a.above - b.above);
  if (slabs[0].above !== 0) throw new PricingInputError("The first termite slab must start at 0 sq ft");
  const columns = list(s.price_columns, "sq ft columns", 1, 12).map((c, i) => num(c, `sq ft column ${i + 1} (up to)`, { min: 1, max: 1e8, integer: true }));
  columns.forEach((c, i) => {
    if (i > 0 && c <= columns[i - 1]) throw new PricingInputError("Each sq ft column must be bigger than the one before it");
  });
  const siteTypes = list(s.site_types, "site types", 1, 20).map((x, i) => {
    const name = text(x?.name, `site type ${i + 1}`, 40);
    const code = codeOf(x, name);
    if (!code) throw new PricingInputError(`Site type ${i + 1} needs letters or digits in its name`);
    // The services this site type ticks on the lead form (added to the segment's), in order.
    const services = Array.isArray(x?.services)
      ? [...new Set(x.services.filter((id) => typeof id === "string" && id.length > 0 && id.length <= 64))].slice(0, 60)
      : [];
    return { code, name, services };
  });
  const unique = (items, label) => {
    const seen = new Set();
    for (const it of items) {
      if (seen.has(it.code)) throw new PricingInputError(`Two ${label} have the same name: ${it.name}`);
      seen.add(it.code);
    }
  };
  unique(siteTypes, "site types");

  const out = {
    quotation_pricing: s.quotation_pricing === "MASTER" ? "MASTER" : "MANUAL",
    gst_pct: pct(s.gst_pct, "GST"),
    manpower_month: money(s.manpower_month, "price of one manpower a month"),
    price_columns: columns,
    termite_slabs: slabs,
    termite_min_bill: money(s.termite_min_bill, "termite minimum bill"),
    site_types: siteTypes,
  };
  return out;
}

/** True when quotations are priced by the Pricing Master (the switch is on). */
const pricingMasterOn = (settings) => settings?.quotation_pricing === "MASTER";

/** The saved settings, filled in from the defaults where a key is missing (older keys left out). */
async function loadPricingSettings(db) {
  let saved = {};
  try {
    const [[row]] = await db.query("SELECT settings FROM crm_pricing_settings WHERE id = 1");
    saved = (row ? (typeof row.settings === "string" ? JSON.parse(row.settings) : row.settings) : {}) || {};
  } catch (err) {
    if (err?.code !== "ER_NO_SUCH_TABLE") throw err;
  }
  return Object.fromEntries(SETTING_KEYS.map((k) => [k, saved[k] ?? DEFAULT_SETTINGS[k]]));
}

/**
 * { [service_id]: { is_termite, slab_prices: number[] | null, site_prices: { [site code]: (number | null)[] },
 *   plan_id: string | null } } - slab_prices is the first site type's table; site_prices the others'
 *   (null = that cell uses the first site type's price).
 */
async function loadServiceRates(db) {
  let rows;
  try {
    [rows] = await db.query("SELECT service_id, is_termite, slab_prices, site_prices, plan_id FROM crm_pricing_service_rates");
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return {};
    if (err?.code !== "ER_BAD_FIELD_ERROR") throw err;
    // Before the site_prices column (20270102 migration not run yet): one table for every site type.
    [rows] = await db.query("SELECT service_id, is_termite, slab_prices, plan_id FROM crm_pricing_service_rates");
  }
  const json = (v) => (typeof v === "string" ? JSON.parse(v) : v);
  const slabs = (v) => {
    const a = json(v);
    return Array.isArray(a) && a.length && a.every((n) => Number.isFinite(Number(n)) && Number(n) > 0) ? a.map(Number) : null;
  };
  const sites = (v) => {
    const o = json(v);
    if (!o || typeof o !== "object" || Array.isArray(o)) return {};
    const out = {};
    for (const [code, a] of Object.entries(o)) {
      if (!Array.isArray(a)) continue;
      const cells = a.map((n) => (n !== null && Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : null));
      if (cells.some((n) => n !== null)) out[code] = cells;
    }
    return out;
  };
  return Object.fromEntries(
    rows.map((r) => [
      r.service_id,
      { is_termite: Number(r.is_termite) === 1, slab_prices: slabs(r.slab_prices), site_prices: sites(r.site_prices), plan_id: r.plan_id || null },
    ])
  );
}

/** The discount limit (%) of one user: their own from Sales Team Discounts, else 0 (none alone). */
async function discountLimitPct(db, userId, _settings) {
  try {
    const [[row]] = await db.query("SELECT max_discount_pct FROM crm_sales_discount_limits WHERE user_id = ?", [userId]);
    if (row) return Number(row.max_discount_pct);
  } catch (err) {
    if (err?.code !== "ER_NO_SUCH_TABLE") throw err;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// The calculation
// ---------------------------------------------------------------------------
const BILLINGS = ["MONTHLY", "YEARLY", "ONE_TIME"];
// Rounded as Excel does: to 15 significant digits first, so 15150 x 0.93 (14089.4999... in binary)
// is 14089.5 and rounds to 14090. Halves go away from zero.
const excelRound = (n, places) => {
  const f = 10 ** places;
  const x = Number((n * f).toPrecision(15));
  return (Math.sign(x) * Math.round(Math.abs(x))) / f;
};
const round0 = (n) => excelRound(n, 0);
const round2 = (n) => excelRound(n, 2);

/** The termite rate per sq ft: the slab whose "above" the area is over. */
function termiteRate(area, slabs) {
  let rate = slabs[0]?.rate ?? 0;
  for (const s of slabs) if (area - 1 >= s.above) rate = s.rate;
  return rate;
}

/**
 * A service's typed Price Table (one price per column + "above"), else null (not priced).
 * With a site type other than the first: that site type's prices, each empty cell taking the first
 * site type's price.
 */
function servicePriceTable(rate, s, siteType) {
  const cols = s.price_columns || DEFAULT_SETTINGS.price_columns;
  const base = rate && !rate.is_termite && rate.slab_prices && rate.slab_prices.length === cols.length + 1 ? rate.slab_prices : null;
  if (!base || !siteType) return base;
  const own = rate.site_prices?.[siteType];
  if (!Array.isArray(own) || own.length !== base.length) return base;
  return base.map((p, i) => own[i] ?? p);
}

/** The site type a quotation is priced for: a code from the settings' site types; none = the first. */
function readPriceSiteType(value, s) {
  const types = s.site_types || DEFAULT_SETTINGS.site_types;
  if (value === undefined || value === null || value === "") return types[0]?.code || null;
  const found = types.find((t) => t.code === value);
  if (!found) throw new PricingInputError("Choose a site type from the list");
  return found.code;
}

/** Which column an area falls in: the first whose "up to" it does not pass; else the last (above). */
function priceColumnIndex(area, cols) {
  const i = cols.findIndex((c) => area <= c);
  return i === -1 ? cols.length : i;
}

/** "Up to 1,000 sq ft" / "1,001 - 5,000 sq ft" / "Above 50,000 sq ft" */
function priceColumnLabel(i, cols) {
  const f = (n) => Number(n).toLocaleString("en-IN");
  if (i >= cols.length) return `Above ${f(cols[cols.length - 1])} sq ft`;
  return i === 0 ? `Up to ${f(cols[0])} sq ft` : `${f(cols[i - 1] + 1)} - ${f(cols[i])} sq ft`;
}

/**
 * Price a quotation.
 * input: { technicians, discount_pct, site_type, lines: [{ service_id, area, visits, billing }] }
 *   site_type = a code from the settings' site types (none = the first): whose Price Table is used
 *   visits = the plan's services (termite: one-time, not needed); billing = the plan's MONTHLY
 *   (default) | YEARLY | ONE_TIME
 * services: { [service_id]: { name } } - the Quotation Master services (for names and checks)
 * rates: loadServiceRates(); settings: loadPricingSettings(); salesLimitPct: discountLimitPct().
 */
function calculatePrice({ settings, rates, services, salesLimitPct, input }) {
  const s = settings;
  const technicians = num(input?.technicians ?? 0, "number of dedicated manpower", { max: 1000, integer: true });
  const discountPct = num(input?.discount_pct ?? 0, "discount (%)", { max: 100 });
  const d = discountPct / 100;
  const rawLines = list(input?.lines, "services", 1, 30);
  const siteType = readPriceSiteType(input?.site_type, s);

  const seen = new Set();

  const lines = rawLines.map((l, i) => {
    const serviceId = typeof l?.service_id === "string" ? l.service_id : "";
    const service = services[serviceId];
    if (!service) throw new PricingInputError(`Service ${i + 1} is not in the Quotation Master`);
    if (seen.has(serviceId)) throw new PricingInputError(`${service.name} is listed twice`);
    seen.add(serviceId);
    const rate = rates[serviceId];
    // With dedicated manpower every service is in the manpower price: no area needed, no price of its own.
    if (technicians > 0) {
      const visits = Number.isInteger(Number(l?.visits)) && Number(l.visits) >= 1 ? Number(l.visits) : 1;
      const area = Number(l?.area) > 0 ? Number(l.area) : null;
      return { service_id: serviceId, name: service.name, is_termite: !!rate?.is_termite, area, visits, billing: "MONTHLY", price_column: null, table_price: null, price_per_visit: 0, price: 0 };
    }
    const area = num(l?.area, `area (sq ft) for ${service.name}`, { min: 1, max: 1e8 });
    if (rate?.is_termite) {
      const price = Math.max(s.termite_min_bill, round0(area * termiteRate(area, s.termite_slabs)));
      return { service_id: serviceId, name: service.name, is_termite: true, area, visits: 1, billing: "ONE_TIME", price_column: null, table_price: null, price_per_visit: price, price };
    }
    const table = servicePriceTable(rate, s, siteType);
    if (!table) throw new PricingInputError(`${service.name} has no price in the Price Table yet`);
    const visits = num(l?.visits, `number of services for ${service.name}`, { min: 1, max: 1000, integer: true });
    const billing = BILLINGS.includes(l?.billing) ? l.billing : "MONTHLY";
    const column = priceColumnIndex(area, s.price_columns);
    const perVisit = table[column];
    return {
      service_id: serviceId, name: service.name, is_termite: false, area, visits, billing,
      price_column: priceColumnLabel(column, s.price_columns), table_price: table[column],
      price_per_visit: perVisit, price: perVisit * visits,
    };
  });

  const sum = (keep) => lines.filter((l) => !l.is_termite && keep(l)).reduce((a, l) => a + l.price, 0);
  const servicesTotal = sum((l) => l.billing === "MONTHLY");
  // With dedicated manpower every service is in the manpower price (monthly), whatever its plan.
  const yearlyTotal = technicians > 0 ? 0 : sum((l) => l.billing === "YEARLY");
  const oneTimeTotal = technicians > 0 ? 0 : sum((l) => l.billing === "ONE_TIME");
  // Dedicated manpower: the monthly bill is manpower x the price of one manpower, whatever the services.
  const manpowerBill = technicians * s.manpower_month;
  const monthlyBilling = technicians > 0 ? manpowerBill : servicesTotal;
  const monthlyDiscount = round2(monthlyBilling * d);
  const monthlyNet = round2(monthlyBilling - monthlyDiscount);
  const monthlyGst = round2(monthlyNet * (s.gst_pct / 100));

  const termiteTotal = lines.filter((l) => l.is_termite).reduce((a, l) => a + l.price, 0);
  const termiteDiscount = round2(termiteTotal * d);
  const termiteNet = round2(termiteTotal - termiteDiscount);
  const termiteGst = round2(termiteNet * (s.gst_pct / 100));

  // The salesperson may give up to their own limit (Sales Team Discounts); above it needs the sales manager.
  const salesLimit = salesLimitPct / 100;
  const reasons = [];
  let approval = "SALES";
  if (d > salesLimit + 1e-9) {
    approval = "SALES_MANAGER";
    reasons.push("Discount above your limit.");
  }

  return {
    lines,
    site_type: siteType,
    technicians,
    manpower_month: s.manpower_month,
    discount_pct: discountPct,
    monthly: {
      services_total: servicesTotal,
      manpower_bill: manpowerBill,
      billing: monthlyBilling,
      discount: monthlyDiscount,
      net: monthlyNet,
      gst: monthlyGst,
      total: round2(monthlyNet + monthlyGst),
    },
    yearly: { price: yearlyTotal },
    one_time: { price: oneTimeTotal },
    termite: { price: termiteTotal, discount: termiteDiscount, net: termiteNet, gst: termiteGst, total: round2(termiteNet + termiteGst) },
    contract_value_12m: round2(monthlyNet * 12 + yearlyTotal + oneTimeTotal + termiteNet),
    sales_discount_limit_pct: round2(salesLimit * 100),
    approval, // SALES | SALES_MANAGER
    reasons,
  };
}

// ---------------------------------------------------------------------------
// The lead's site type (Floor / Building / With garden): picked on the lead form, kept with the
// lead (crm_leads.site_type, a code from the settings' site_types). Never printed, never priced.
// ---------------------------------------------------------------------------
/**
 * The site type from a request: undefined = not sent (leave it as it is), null = cleared,
 * a code = one of the Pricing Master's site types, false = not one of them.
 */
async function readSiteType(db, value) {
  if (value === undefined) return undefined;
  if (value === null || String(value).trim() === "") return null;
  const code = String(value).trim();
  const { site_types: types } = await loadPricingSettings(db);
  return (types || []).some((t) => t.code === code) ? code : false;
}
/** Saves a lead's site type (null clears it). Before the migration there is no column: not kept. */
async function saveLeadSiteType(executor, leadId, code) {
  try {
    await executor.query("UPDATE crm_leads SET site_type = ? WHERE id = ?", [code || null, leadId]);
  } catch (err) {
    if (err?.code !== "ER_BAD_FIELD_ERROR") throw err;
    console.warn("crm_leads.site_type is missing - run migration 20261228_crm_pricing_master.sql");
  }
}
/** lead id -> site type code, for the leads that have one (empty before the migration). */
async function leadSiteTypes(executor, leadIds) {
  if (!leadIds.length) return new Map();
  try {
    const [rows] = await executor.query("SELECT id, site_type FROM crm_leads WHERE id IN (?) AND site_type IS NOT NULL", [leadIds]);
    return new Map(rows.map((r) => [r.id, r.site_type]));
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") return new Map();
    throw err;
  }
}

// ---------------------------------------------------------------------------
// The lead's sq ft per requested service (crm_leads.service_areas, {"<service id>": 5000}): typed
// on the lead form, the quotation's areas start from it. Before the migration: not kept.
// ---------------------------------------------------------------------------
/**
 * The areas from a request, for the lead's services: undefined = not sent (leave them), null =
 * none, an object {id: sq ft} with only those services and whole sq ft, false = not valid.
 */
function readServiceAreas(value, serviceIds) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return false;
  const keep = new Set(serviceIds || []);
  const out = {};
  for (const [id, raw] of Object.entries(value)) {
    if (!keep.has(id) || raw === null || raw === "" || raw === undefined) continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 1 || n > 1e8) return false;
    out[id] = Math.round(n);
  }
  return Object.keys(out).length ? out : null;
}
async function saveLeadServiceAreas(executor, leadId, areas) {
  try {
    await executor.query("UPDATE crm_leads SET service_areas = ? WHERE id = ?", [areas ? JSON.stringify(areas) : null, leadId]);
  } catch (err) {
    if (err?.code !== "ER_BAD_FIELD_ERROR") throw err;
    console.warn("crm_leads.service_areas is missing - run migration 20261228_crm_pricing_master.sql");
  }
}
/** lead id -> {service id: sq ft}, for the leads that have any (empty before the migration). */
async function leadServiceAreas(executor, leadIds) {
  if (!leadIds.length) return new Map();
  try {
    const [rows] = await executor.query("SELECT id, service_areas FROM crm_leads WHERE id IN (?) AND service_areas IS NOT NULL", [leadIds]);
    return new Map(rows.map((r) => [r.id, typeof r.service_areas === "string" ? JSON.parse(r.service_areas) : r.service_areas]));
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") return new Map();
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Dedicated manpower (crm_leads.manpower): typed on the lead form, the quotation starts from it.
// ---------------------------------------------------------------------------
/** undefined = not sent, null = none, a whole number 0 - 1000, false = not valid. */
function readManpower(value) {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 1000 ? n : false;
}
/** Saves a lead's manpower (null clears it). Before the migration: not kept. */
async function saveLeadManpower(executor, leadId, manpower) {
  try {
    await executor.query("UPDATE crm_leads SET manpower = ? WHERE id = ?", [manpower, leadId]);
  } catch (err) {
    if (err?.code !== "ER_BAD_FIELD_ERROR") throw err;
    console.warn("crm_leads.manpower is missing - run migration 20261228_crm_pricing_master.sql");
  }
}
/** lead id -> manpower, for the leads that have it (empty before the migration). */
async function leadManpower(executor, leadIds) {
  if (!leadIds.length) return new Map();
  try {
    const [rows] = await executor.query("SELECT id, manpower FROM crm_leads WHERE id IN (?) AND manpower IS NOT NULL", [leadIds]);
    return new Map(rows.map((r) => [r.id, Number(r.manpower)]));
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") return new Map();
    throw err;
  }
}

module.exports = {
  readManpower, saveLeadManpower, leadManpower,
  readSiteType, saveLeadSiteType, leadSiteTypes, readServiceAreas, saveLeadServiceAreas, leadServiceAreas,
  DEFAULT_SETTINGS, pricingMasterOn, PricingInputError, normalizeSettings, loadPricingSettings, loadServiceRates, discountLimitPct, calculatePrice,
  servicePriceTable, readPriceSiteType, priceColumnLabel,
};
