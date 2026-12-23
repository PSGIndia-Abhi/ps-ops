import { kvGet, kvSet } from '../crm/secureKv';
import { listComplaints, listDocuments, listPhotos } from './api';
import { stageOf } from './complaints';
import { getSeenMap, isUnread } from './seen';

/**
 * "New" badges on the home tiles. The server keeps no read record, so this phone remembers which
 * items were already there when each page was last opened (per login), and anything not in that
 * list counts as new:
 *   docs    shared documents / invoices (not audits or photos)
 *   audits  audit reports
 *   photos  jobs with photos (a job counts again when it gets more photos) and shared photos
 * Complaints count the ones with a BestServe reply not yet read (the list's blue dot).
 * The first time on a phone the current items become the starting point, so nothing shows as new.
 */

export type Section = 'docs' | 'audits' | 'photos' | 'invoices';
export interface NewCounts {
  complaints: number;
  docs: number;
  audits: number;
  photos: number;
}

const MAX_KEYS = 500;
const keyOf = (s: Section) => `clientPortal.seenKeys.${s}`;

/** Keys of the newest items in a section (first page, all outlets). */
async function currentKeys(section: Section): Promise<string[]> {
  if (section === 'photos') {
    const p = await listPhotos({ page: 1 });
    return [...p.shared.map((s) => `s:${s.id}`), ...p.jobs.map((j) => `j:${j.id}:${j.photo_count}`)];
  }
  if (section === 'invoices') {
    const d = await listDocuments({ page: 1, kind: 'invoice' });
    return d.documents.filter((x) => x.kind === 'invoice').map((x) => x.key);
  }
  const d = await listDocuments({ page: 1, kind: section === 'audits' ? 'audit' : '' });
  return d.documents.filter((x) => (section === 'audits' ? x.kind === 'audit' : x.kind !== 'audit' && x.kind !== 'photos')).map((x) => x.key);
}

async function save(scope: string, section: Section, keys: string[]) {
  await kvSet(scope, keyOf(section), keys.slice(-MAX_KEYS));
}

/** How many items in the section are new since it was last opened. */
async function countNew(scope: string, section: Section): Promise<number> {
  const keys = await currentKeys(section);
  const seen = await kvGet<string[]>(scope, keyOf(section));
  if (!seen) {
    await save(scope, section, keys); // first time on this phone: start from here
    return 0;
  }
  const known = new Set(seen);
  return keys.filter((k) => !known.has(k)).length;
}

async function unreadComplaints(scope: string): Promise<number> {
  const [list, seen] = await Promise.all([listComplaints({ page: 1, status: 'open' }), getSeenMap(scope)]);
  return list.complaints.filter((c) => c.awaiting_you && stageOf(c.status) !== 'CLOSED' && isUnread(seen, c.id, c.last_message_at || c.updated_at)).length;
}

/** All badge counts for the home tiles; a part that fails counts as 0. */
export async function getNewCounts(scope: string): Promise<NewCounts> {
  if (!scope) return { complaints: 0, docs: 0, audits: 0, photos: 0 };
  const safe = (p: Promise<number>) => p.catch(() => 0);
  const [complaints, docs, audits, photos] = await Promise.all([safe(unreadComplaints(scope)), safe(countNew(scope, 'docs')), safe(countNew(scope, 'audits')), safe(countNew(scope, 'photos'))]);
  return { complaints, docs, audits, photos };
}

/** New invoices since Documents > Invoices was last opened (Profile's Invoices card; head office only). */
export async function countNewInvoices(scope: string): Promise<number> {
  if (!scope) return 0;
  return countNew(scope, 'invoices').catch(() => 0);
}

/** The page was opened: everything in it now counts as seen. */
export async function markSectionSeen(scope: string, section: Section): Promise<void> {
  if (!scope) return;
  try {
    const keys = await currentKeys(section);
    const seen = (await kvGet<string[]>(scope, keyOf(section))) || [];
    const merged = [...seen.filter((k) => !keys.includes(k)), ...keys];
    await save(scope, section, merged);
  } catch {
    // Offline or a server hiccup: the badge simply stays until the next visit.
  }
}
