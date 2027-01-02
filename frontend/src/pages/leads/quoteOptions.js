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

/** A Daily plan ("Daily", "Daily (Weekly 6 Days)"): its Frequency follows the month's days. */
export const isDailyPlan = (plan) => /\bdaily\b/i.test(plan?.name || "");
/**
 * The "Other" plan (named Other / Others in the Quotation Master): the salesperson types the plan as it
 * is printed, the number of services and the price - nothing comes from the master or the Price Table.
 */
export const isOtherPlan = (plan) => /^\s*others?\s*$/i.test(plan?.name || "");

/**
 * The Frequency filled in when a plan is picked, for a quotation dated `ymd` ("YYYY-MM-DD"):
 *  - Daily: the days in that month (28 / 29 / 30 / 31); "Daily ... 6 Days": those days less the Sundays.
 *  - One Time (no number in the master): 1.
 *  - Any other plan: its services per period from the master (Weekly Once 4, Fortnightly 2, ...).
 * null when the master has no number for the plan: the Frequency then stays as typed.
 */
export function planVisitsOn(plan, ymd) {
  if (!plan) return null;
  if (isDailyPlan(plan)) {
    const m = /^(\d{4})-(\d{2})/.exec(String(ymd || ""));
    const now = new Date();
    const year = m ? Number(m[1]) : now.getFullYear();
    const month = m ? Number(m[2]) : now.getMonth() + 1;
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (!/\b6\s*days?\b/i.test(plan.name)) return days;
    let sundays = 0;
    for (let d = 1; d <= days; d += 1) if (new Date(Date.UTC(year, month - 1, d)).getUTCDay() === 0) sundays += 1;
    return days - sundays;
  }
  const n = Number(plan.visits_per_month);
  if (n > 0) return n;
  if (plan.billing === "ONE_TIME" && /one\s*time/i.test(plan.name || "")) return 1;
  return null;
}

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
