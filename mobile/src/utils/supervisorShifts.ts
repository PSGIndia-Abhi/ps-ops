import type { SupervisorShift } from '../api/supervisor';

/** First and last day of "YYYY-MM". */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  return { from: `${month}-01`, to: `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}` };
}

/** "8 h 25 min" */
export function hoursLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  return h ? `${h} h ${minutes % 60} min` : `${minutes} min`;
}

/** The month's totals. A shift still running has no hours yet, so its time is not added. */
export function shiftTotals(shifts: Pick<SupervisorShift, 'status' | 'minutes' | 'visit_count'>[]): { shifts: number; minutes: number; visits: number } {
  return shifts.reduce(
    (t, s) => ({ shifts: t.shifts + 1, minutes: t.minutes + (s.status === 'ACTIVE' ? 0 : s.minutes), visits: t.visits + s.visit_count }),
    { shifts: 0, minutes: 0, visits: 0 },
  );
}
