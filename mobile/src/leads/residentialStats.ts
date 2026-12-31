import type { Lead } from '../crm/types';

/**
 * Residential (home-service) numbers for the Performance page - kept apart from the commercial
 * target. Worked out on the phone from the residential leads the CRM already loads
 * (GET /api/crm/leads): a sales executive gets their own, a sales manager everyone's.
 */
export type ResidentialMetric = 'added' | 'converted' | 'collected' | 'pending';

export interface ResidentialFigures {
  added: number;
  converted: number;
  /** ₹ paid in the period. */
  collected: number;
  /** ₹ still to collect on the leads added in the period. */
  pending: number;
}

/** 'YYYY-MM-DD' of a server timestamp, on this phone's calendar. */
function dayOf(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const within = (day: string | null, from: string, to: string) => !!day && day >= from && day <= to;

/** The leads behind one number. `who`: only leads added by these users (none = all of them). */
export function residentialItems(leads: Lead[], metric: ResidentialMetric, from: string, to: string, who?: string[]): Lead[] {
  const mine = who && who.length ? leads.filter((l) => !!l.createdById && who.includes(String(l.createdById))) : leads;
  const added = (l: Lead) => within(dayOf(l.createdAt), from, to);
  switch (metric) {
    case 'added':
      return mine.filter(added);
    case 'converted':
      return mine.filter((l) => added(l) && l.leadStatus === 'converted');
    case 'collected':
      // When it was paid (older leads have no paid date: the day they were added).
      return mine.filter((l) => l.paymentStatus === 'paid' && within(dayOf(l.paidAt ?? l.createdAt), from, to));
    case 'pending':
      return mine.filter((l) => added(l) && l.paymentStatus !== 'paid' && l.leadStatus !== 'lost');
  }
}

export function residentialFigures(leads: Lead[], from: string, to: string, who?: string[]): ResidentialFigures {
  const sum = (list: Lead[]) => list.reduce((n, l) => n + (l.amount || 0), 0);
  return {
    added: residentialItems(leads, 'added', from, to, who).length,
    converted: residentialItems(leads, 'converted', from, to, who).length,
    collected: sum(residentialItems(leads, 'collected', from, to, who)),
    pending: sum(residentialItems(leads, 'pending', from, to, who)),
  };
}

export const RESIDENTIAL_METRIC_LABEL: Record<ResidentialMetric, string> = {
  added: 'Leads added',
  converted: 'Converted',
  collected: 'Collected',
  pending: 'To collect',
};
