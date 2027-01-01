import { useEffect, useState } from 'react';
import { httpClient } from '../api/httpClient';

/**
 * The Pricing Master (GET /api/crm/pricing-master), as the website uses it: a segment's default
 * services, the site types and the sq ft prices. The prices themselves
 * are always worked out by the server (POST /api/crm/pricing/calculate).
 */
type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

/** How a priced service is priced: termite is a one-time job; the others start on `planId`. */
export type ServiceRate = { isTermite: boolean; planId: string };
export type PricingMaster = {
  /**
   * The master's switch: quotations are priced from it, and the lead form asks the site type, sq ft and
   * manpower. Off (Manual, or an older server): every price is typed and those are not asked.
   */
  on: boolean;
  /** Service id -> its rate; a service without one has no price in the master (none while the switch is off). */
  rates: Record<string, ServiceRate>;
  /** Segment code -> its default services (only those switched on). */
  segmentServices: Record<string, string[]>;
  /** Site types; services = the ones it ticks on the lead form (with the segment's; only those switched on). */
  siteTypes: { code: string; name: string; services: string[] }[];
  infestationLevels: { code: string; name: string; extraPct: number }[];
  /** The price of one manpower a month. */
  manpowerMonth: number;
  /** Hot / Warm / Cold by the closing date: within hotDays Hot, within coldDays Warm, later Cold. */
  temperature: { hotDays: number; coldDays: number };
};

export type ClosingTemperature = 'HOT' | 'WARM' | 'COLD';

/** What a closing date ('YYYY-MM-DD') makes a lead today - the server's rule. null without a date. */
export function closingTemperature(
  closingDate: string,
  days: { hotDays: number; coldDays: number } = { hotDays: 4, coldDays: 10 },
  today: string,
): ClosingTemperature | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(closingDate || '')) return null;
  const left = Math.round((Date.parse(`${closingDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  if (left <= days.hotDays) return 'HOT';
  return left <= days.coldDays ? 'WARM' : 'COLD';
}

let cache: PricingMaster | null = null;

/** A whole number of days from the server, or the usual one when it is missing. */
const dayCount = (v: unknown, usual: number) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? usual : Number(v));

/** Always read fresh (its prices can change); the last one is the fallback when offline. */
export async function loadPricingMaster(): Promise<PricingMaster> {
  try {
    const { data } = await httpClient.get<{ settings?: Row; services?: Row[]; segments?: Row[]; temperature?: Row }>('/api/crm/pricing-master');
    const services = data.services || [];
    const active = new Set(services.filter((s) => s.is_active).map((s) => str(s.id)));
    const settings = data.settings || {};
    const on = settings.quotation_pricing === 'MASTER';
    cache = {
      on,
      rates: Object.fromEntries(
        services
          .filter((s) => on && s.rate)
          .map((s) => [str(s.id), { isTermite: !!(s.rate as Row).is_termite, planId: str((s.rate as Row).plan_id) }]),
      ),
      segmentServices: Object.fromEntries(
        (data.segments || []).map((g) => [str(g.code), ((g.services as Row[]) || []).map((x) => str(x.service_id)).filter((id) => active.has(id))]),
      ),
      siteTypes: ((settings.site_types as Row[]) || []).map((x) => ({
        code: str(x.code),
        name: str(x.name),
        services: ((x.services as unknown[]) || []).map((id) => str(id)).filter((id) => active.has(id)),
      })),
      infestationLevels: ((settings.infestation_levels as Row[]) || []).map((x) => ({ code: str(x.code), name: str(x.name), extraPct: Number(x.extra_pct) || 0 })),
      manpowerMonth: Number(settings.manpower_month) || 0,
      temperature: {
        hotDays: dayCount(data.temperature?.hot_days, 4),
        coldDays: dayCount(data.temperature?.cold_days, 10),
      },
    };
    return cache;
  } catch (err) {
    if (cache) return cache;
    throw err;
  }
}

/** The master for a form: null until it is read (or when it cannot be). */
export function usePricingMaster(): PricingMaster | null {
  const [pricing, setPricing] = useState<PricingMaster | null>(cache);
  useEffect(() => {
    let alive = true;
    loadPricingMaster()
      .then((p) => alive && setPricing(p))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return pricing;
}

export type CalcLine = { service_id: string; area: number; visits: number; billing: string };
/** site_type: the site type code whose Price Table is used (none = the first). */
export type CalcInput = { technicians: number; infestation?: string; site_type?: string; discount_pct: number; lines: CalcLine[] };
export type CalcResult = {
  lines: { service_id: string; is_termite: boolean; price_per_visit: number; price: number }[];
  technicians: number;
  monthly: { services_total: number; billing: number };
  /** SALES = may be given by the person asking; else who has to agree to the discount. */
  approval: string;
  reasons: string[];
};

/** POST /api/crm/pricing/calculate - the price of each service and of the month. Saves nothing. */
export async function calculatePrice(input: CalcInput): Promise<CalcResult> {
  const { data } = await httpClient.post<CalcResult>('/api/crm/pricing/calculate', input);
  return { ...data, lines: data.lines.map((l) => ({ ...l, service_id: String(l.service_id) })), reasons: data.reasons || [] };
}
