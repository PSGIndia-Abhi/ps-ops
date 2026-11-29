/**
 * Service request helpers shared by My requests, the request detail page and the "request sent"
 * screen - the same labels and reference format as the web portal (clientPortal/requestUtils.js).
 */

export type RequestTone = 'amber' | 'green' | 'red' | 'slate';

/** Status -> label / tone. NEW = waiting for our team. */
export const REQUEST_STATUS: Record<string, { label: string; tone: RequestTone }> = {
  NEW: { label: 'Waiting', tone: 'amber' },
  ASSIGNED: { label: 'Scheduled', tone: 'green' },
  REJECTED: { label: 'Declined', tone: 'red' },
  CANCELLED: { label: 'Cancelled', tone: 'slate' },
};
export const requestStatus = (s: string) => REQUEST_STATUS[s] || { label: s, tone: 'slate' as const };

/** Status filter tabs on My requests. */
export const REQUEST_TABS: { key: 'all' | 'NEW' | 'ASSIGNED' | 'REJECTED' | 'CANCELLED'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'NEW', label: 'Waiting' },
  { key: 'ASSIGNED', label: 'Scheduled' },
  { key: 'REJECTED', label: 'Declined' },
  { key: 'CANCELLED', label: 'Cancelled' },
];

export const SLOT_LABEL: Record<string, string> = { ANY: 'Any time', MORNING: 'Morning', AFTERNOON: 'Afternoon', EVENING: 'Evening' };

/** Short reference shown to the client, e.g. "REQ-8F2A1C". */
export const requestRef = (id: string | null | undefined) => `REQ-${String(id || '').replace(/-/g, '').slice(0, 6).toUpperCase()}`;

/** Gradient for the service icon tile. */
export const REQ_GRADIENT: Record<string, [string, string]> = {
  PEST: ['#34C3A0', '#12936F'],
  DEEP: ['#4CC3E6', '#1F8FBF'],
  BOTH: ['#B07CF2', '#7B46D8'],
};
