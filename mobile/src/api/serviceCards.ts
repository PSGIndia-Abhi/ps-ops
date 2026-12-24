import { httpClient } from './httpClient';

/**
 * Monthly service cards (backend/src/routes/service-cards.routes.js) - a technician photographs the
 * card each outlet signed for the month and uploads it; an admin approves or rejects it on the web.
 * All endpoints need UPLOAD_SERVICE_CARD (the technician role).
 */

export type ServiceCardStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface ServiceCardMonth {
  month: string; // YYYY-MM
  label: string; // "December 2026"
  ended: boolean;
  customers: number;
  uploaded: number;
  approved: number;
  rejected: number;
  /** Outlets with no card yet, or a rejected one. */
  missing: number;
}

export interface ServiceCardPhoto {
  id: string;
  file_name: string;
  /** API path that streams the photo (needs the login token). */
  path: string;
}

export interface ServiceCardSummary {
  id: string;
  status: ServiceCardStatus;
  reject_reason: string | null;
  note: string | null;
  photo_count: number;
  uploaded_at: string | null;
  reviewed_at: string | null;
  photos: ServiceCardPhoto[];
}

export interface ServiceCardCustomer {
  site_id: string;
  site_name: string;
  city: string | null;
  company_id: string | null;
  company_name: string | null;
  visits: number;
  last_visit_date: string | null;
  card: ServiceCardSummary | null;
}

export interface ServiceCardReminder {
  show: boolean;
  months: { month: string; label: string; missing: number; rejected: number }[];
  total: number;
}

export interface LocalPhoto {
  uri: string;
  name: string;
  type: string;
}

// A card can have any number of photos (no limit on the backend either).
/** Longest note (the backend's parseNote limit). */
export const MAX_NOTE_LENGTH = 300;

// Uploads can carry many photos: 2 minutes, plus 20 seconds for every photo past the 4th.
const uploadTimeout = (photos: number) => 120000 + Math.max(0, photos - 4) * 20000;

/** GET /api/service-cards/months - months (newest first) with outlets served, and their counts. */
export async function listMonths(): Promise<ServiceCardMonth[]> {
  const { data } = await httpClient.get<{ months: ServiceCardMonth[] }>('/api/service-cards/months');
  return data.months || [];
}

/** GET /api/service-cards/customers?month= - outlets served that month, each with its card or null. */
export async function listCustomers(month: string): Promise<ServiceCardCustomer[]> {
  const { data } = await httpClient.get<{ customers: ServiceCardCustomer[] }>('/api/service-cards/customers', {
    params: { month },
  });
  return data.customers || [];
}

function photoForm(photos: LocalPhoto[], fields: Record<string, string>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  // React Native's FormData streams this {uri,name,type} shape from the uri (same as jobs.ts).
  for (const p of photos) {
    form.append('photos', { uri: p.uri, name: p.name, type: p.type } as unknown as Blob);
  }
  return form;
}

/** POST /api/service-cards - upload a new card (any number of photos) for one outlet and month. */
export async function uploadCard(input: {
  month: string;
  siteId: string;
  note?: string;
  photos: LocalPhoto[];
}): Promise<void> {
  const fields: Record<string, string> = { month: input.month, site_id: input.siteId };
  if (input.note?.trim()) fields.note = input.note.trim();
  await httpClient.post('/api/service-cards', photoForm(input.photos, fields), {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: uploadTimeout(input.photos.length),
  });
}

/** PUT /api/service-cards/:id - replace the photos of a waiting or rejected card (it goes back to waiting). */
export async function replaceCard(cardId: string, input: { note?: string; photos: LocalPhoto[] }): Promise<void> {
  const fields: Record<string, string> = {};
  if (input.note?.trim()) fields.note = input.note.trim();
  await httpClient.put(`/api/service-cards/${encodeURIComponent(cardId)}`, photoForm(input.photos, fields), {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: uploadTimeout(input.photos.length),
  });
}

/** DELETE /api/service-cards/:id - delete a card that is still waiting for approval. */
export async function deleteCard(cardId: string): Promise<void> {
  await httpClient.delete(`/api/service-cards/${encodeURIComponent(cardId)}`);
}

/** GET /api/service-cards/reminder - ended months that still have outlets without a card. */
export async function getReminder(): Promise<ServiceCardReminder> {
  const { data } = await httpClient.get<ServiceCardReminder>('/api/service-cards/reminder');
  return data;
}
