const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** This month and the ones before it, newest first: { key: "2026-12", label: "Dec 2026" }. */
export function recentMonths(count: number, now: Date = new Date()): { key: string; label: string }[] {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return { key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getFullYear()}` };
  });
}

/**
 * The card's month ("2026-12") from a "Service card rejected" notification, whose text is
 * "Outlet, December 2026: reason" (backend notifyCardRejected). Null when it is not in there.
 */
export function monthInMessage(message: string | null): string | null {
  const m = new RegExp(`, (${MONTHS.join('|')}) (\\d{4}):`).exec(message || '');
  return m ? `${m[2]}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, '0')}` : null;
}
