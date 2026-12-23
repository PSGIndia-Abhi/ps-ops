// Shared helpers for quotations (the quotation master and the quotation builder).
// A treatment row's Frequency is chosen from the plans (One Time, Daily, Weekly Once, ...):
// a plan is named by how often the service is done, and picking a plan on a quotation sets the
// rows' frequency to that plan's name.

/** Plans in the order the sales manager set in the master (sort order, then name). */
export const sortPlans = (plans) => [...plans].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name));

/** The active plan names from a loaded quotation master, in master order: the Frequency choices. */
export const frequencyNames = (master) => sortPlans((master?.plans || []).filter((p) => p.is_active !== false)).map((p) => p.name);

/** A row's dropdown options: the plan names, plus the row's current value if it is not one of them (older data). */
export const frequencyOptions = (names, current) => (current && !names.includes(current) ? [current, ...names] : names);

// ---- price = frequency x price per service ----------------------------------------------------
// A service's price on a quotation is its Frequency (the number of services in the plan's period:
// a month, or a year for AMC; 1 for one-time) times the master's price for one service. A service
// with no price per service yet falls back to the older price chart (a price per plan).

/** The Frequency a plan starts with: its services per period, 1 for one-time (or when not set). */
export const planVisits = (plan) => (!plan || plan.billing === "ONE_TIME" ? 1 : Number(plan.visits_per_month) || 1);

/** One service visit's price from the master, or null when not set. */
export const unitPriceOf = (service) =>
  service?.service_price === null || service?.service_price === undefined || service?.service_price === "" ? null : Number(service.service_price);

/**
 * The price for `visits` services of `service` on `plan`: visits x the price per service, else the
 * older chart's price for the plan. undefined when neither is set.
 */
export function servicePrice(service, plan, visits) {
  const unit = unitPriceOf(service);
  if (unit !== null) return Math.round(unit * (Number(visits) || 0) * 100) / 100;
  const chart = plan ? service?.prices?.find((x) => x.plan_id === plan.id)?.price : undefined;
  return chart === undefined ? undefined : Number(chart);
}

/**
 * The plan a newly picked service starts on: the one named like its treatment rows' frequency in
 * the master (e.g. Weekly Once), else the first monthly plan, else the first plan.
 */
export function startPlanFor(service, plans) {
  const sorted = sortPlans(plans);
  const named = (service?.treatments || []).map((t) => String(t.frequency || "").trim().toLowerCase()).find(Boolean);
  return (named && sorted.find((p) => p.name.trim().toLowerCase() === named)) || sorted.find((p) => p.billing === "MONTHLY") || sorted[0] || null;
}
