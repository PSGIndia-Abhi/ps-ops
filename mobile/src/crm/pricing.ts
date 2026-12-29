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
  siteTypes: { code: string; name: string }[];
  infestationLevels: { code: string; name: string; extraPct: number }[];
  /** The price of one manpower a month. */
  manpowerMonth: number;
};

let cache: PricingMaster | null = null;

/** Always read fresh (its prices can change); the last one is the fallback when offline. */
export async function loadPricingMaster(): Promise<PricingMaster> {
  try {
    const { data } = await httpClient.get<{ settings?: Row; services?: Row[]; segments?: Row[] }>('/api/crm/pricing-master');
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
      siteTypes: ((settings.site_types as Row[]) || []).map((x) => ({ code: str(x.code), name: str(x.name) })),
      infestationLevels: ((settings.infestation_levels as Row[]) || []).map((x) => ({ code: str(x.code), name: str(x.name), extraPct: Number(x.extra_pct) || 0 })),
      manpowerMonth: Number(settings.manpower_month) || 0,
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
export type CalcInput = { technicians: number; infestation?: string; discount_pct: number; lines: CalcLine[] };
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
