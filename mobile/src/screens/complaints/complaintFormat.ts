import type { ComplaintHistoryEntry, ComplaintStatus } from '../../api/complaints';

export type ComplaintAction = 'start' | 'resolve' | 'close' | 'reopen' | 'note';

/** What can be done from each status, the usual next step first (the same rules as the server). */
export const ACTIONS: Record<ComplaintStatus, ComplaintAction[]> = {
  OPEN: ['start', 'resolve', 'close', 'note'],
  IN_PROGRESS: ['resolve', 'close', 'note'],
  RESOLVED: ['close', 'reopen', 'note'],
  CLOSED: ['reopen', 'note'],
};

/** The status each action sets; a note changes nothing. */
export const NEW_STATUS: Record<Exclude<ComplaintAction, 'note'>, ComplaintStatus> = {
  start: 'IN_PROGRESS',
  resolve: 'RESOLVED',
  close: 'CLOSED',
  reopen: 'OPEN',
};

export const HISTORY_TITLE: Record<ComplaintHistoryEntry['action'], string> = {
  RAISED: 'Raised',
  IN_PROGRESS: 'Work started',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
  REOPENED: 'Reopened',
  NOTE: 'Note',
};

/** "Site name, City" */
export const sitePlace = (site: { name: string | null; city: string | null }) => [site.name, site.city].filter(Boolean).join(', ') || 'Site';
