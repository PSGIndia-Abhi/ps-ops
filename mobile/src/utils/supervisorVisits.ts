import type { SiteVisit } from '../api/supervisor';

/** Today in India, "YYYY-MM-DD" (the server sends and filters by IST dates). */
export const istToday = (now = Date.now()) => new Date(now + 330 * 60_000).toISOString().slice(0, 10);

export interface VisitCounts {
  audits: number;
  checks: number;
  /** Not finished: see isPending. */
  pending: number;
}

/** Still at the site, or closed (by itself at 23:59, or before this was a must) without choosing Audit or Visit. */
export const isPending = (v: Pick<SiteVisit, 'status' | 'purpose'>) => v.status === 'OPEN' || !v.purpose;

/** Every visit is counted once: pending, or by what it was for. */
export function countVisits(visits: Pick<SiteVisit, 'status' | 'purpose'>[]): VisitCounts {
  const counts: VisitCounts = { audits: 0, checks: 0, pending: 0 };
  visits.forEach((v) => {
    if (isPending(v)) counts.pending += 1;
    else if (v.purpose === 'AUDIT') counts.audits += 1;
    else counts.checks += 1;
  });
  return counts;
}

/** Today's visits, and one still open from before. */
export const visitsToday = <T extends Pick<SiteVisit, 'status' | 'punch_in_at'>>(visits: T[], today = istToday()): T[] =>
  visits.filter((v) => v.status === 'OPEN' || v.punch_in_at.slice(0, 10) === today);
