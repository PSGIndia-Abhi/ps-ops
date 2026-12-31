import { httpClient } from './httpClient';
import type { LocalPhoto } from './serviceCards';

/**
 * Supervisor app: the team's service cards, the Approvals list / Send back, and site visits.
 * Everything is limited on the server to the supervisor's own team (supervisor_technicians).
 */

// ---------- service cards ----------

export type CardStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface TeamCard {
  id: string;
  month: string;
  label: string;
  status: CardStatus;
  company_name: string;
  site_id: string | null;
  site_name: string | null;
  city: string | null;
  technician: { id: string; name: string };
  photo_count: number;
  thumb_path: string | null;
  reject_reason: string | null;
  uploaded_at: string | null;
}

export interface TeamCardDetail extends TeamCard {
  note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  photos: { id: string; file_name: string; path: string }[];
  visits: { visit_id: string; job_code: string; service: string; visit_number: number; date: string; technicians: string; by_this_technician: boolean }[];
  history: { action: string; by: string | null; at: string | null; reason: string | null }[];
}

export async function teamCardCount(): Promise<number> {
  const { data } = await httpClient.get<{ pending: number }>('/api/service-cards/team/count');
  return Number(data.pending) || 0;
}

export async function listTeamCards(status: CardStatus | 'ALL', month?: string) {
  const { data } = await httpClient.get<{ counts: Record<CardStatus, number>; cards: TeamCard[] }>('/api/service-cards/team', {
    params: { status, ...(month ? { month } : {}) },
  });
  return data;
}

export async function getTeamCard(id: string): Promise<TeamCardDetail> {
  const { data } = await httpClient.get<{ card: TeamCardDetail }>(`/api/service-cards/team/${encodeURIComponent(id)}`);
  return data.card;
}

export async function approveCard(id: string): Promise<void> {
  await httpClient.post(`/api/service-cards/team/${encodeURIComponent(id)}/approve`);
}

export async function rejectCard(id: string, reason: string): Promise<void> {
  await httpClient.post(`/api/service-cards/team/${encodeURIComponent(id)}/reject`, { reason });
}

export async function approveCards(ids: string[]): Promise<{ approved: string[]; skipped: { id: string; reason: string }[] }> {
  const { data } = await httpClient.post('/api/service-cards/team/approve-bulk', { ids });
  return data;
}

// ---------- visit approvals ----------

export interface ApprovalVisit {
  id: string;
  visit_number: number;
  job_id: string;
  job_code: string | null;
  service: string | null;
  site_name: string | null;
  city: string | null;
  company_name: string | null;
  scheduled_date: string | null;
  started_at: string | null;
  submitted_at: string | null;
  technicians: string | null;
}

export async function listApprovals(): Promise<ApprovalVisit[]> {
  const { data } = await httpClient.get<{ visits: ApprovalVisit[] }>('/api/visits/approvals');
  return data.visits || [];
}

export async function sendBackVisit(visitId: string, reason: string): Promise<void> {
  await httpClient.patch(`/api/visits/${encodeURIComponent(visitId)}/send-back`, { reason });
}

// ---------- site visits ----------

export type SiteVisitStatus = 'OPEN' | 'CLOSED' | 'AUTO_CLOSED';

export interface SiteVisit {
  id: string;
  supervisor: { id: string; name: string };
  site_id: string;
  site_name: string | null;
  city: string | null;
  address: string | null;
  company_name: string | null;
  job_id: string | null;
  job_code: string | null;
  service: string | null;
  status: SiteVisitStatus;
  punch_in_at: string;
  distance_m: number | null;
  away_from_site: boolean;
  site_has_location: boolean;
  quality_check: string | null;
  customer_concern: string | null;
  team_present: string[];
  team_present_names?: { id: string; name: string }[];
  team_other: string | null;
  note: string | null;
  punch_out_at: string | null;
  point_count: number;
  photo_count: number;
  photos?: { id: string; file_name: string; path: string }[];
  points?: { type: 'PUNCH_IN' | 'TRACK' | 'PUNCH_OUT'; captured_at: string; latitude: number; longitude: number; accuracy_m: number | null }[];
}

export interface SiteOption {
  id: string;
  name: string | null;
  city: string | null;
  address: string | null;
  company_name: string | null;
  has_location: boolean;
}

export interface TeamJobOption {
  job_id: string;
  job_code: string | null;
  service: string | null;
  site_id: string;
  site_name: string | null;
  city: string | null;
  company_name: string | null;
  technicians: string | null;
}

export interface Coords {
  latitude: number;
  longitude: number;
  accuracy_m?: number | null;
}

export async function currentSiteVisit(): Promise<SiteVisit | null> {
  const { data } = await httpClient.get<{ visit: SiteVisit | null }>('/api/supervisor-site-visits/current');
  return data.visit;
}

export async function searchSites(q: string): Promise<SiteOption[]> {
  const { data } = await httpClient.get<{ sites: SiteOption[] }>('/api/supervisor-site-visits/sites', { params: { q } });
  return data.sites || [];
}

export async function teamJobsToday(): Promise<TeamJobOption[]> {
  const { data } = await httpClient.get<{ jobs: TeamJobOption[] }>('/api/supervisor-site-visits/team-jobs');
  return data.jobs || [];
}

export async function punchIn(target: { site_id?: string; job_id?: string }, coords: Coords) {
  const { data } = await httpClient.post<{ visit: SiteVisit; tracking_id: string }>('/api/supervisor-site-visits/punch-in', {
    ...target,
    ...coords,
  });
  return data;
}

export async function saveSiteVisit(
  id: string,
  fields: Partial<Pick<SiteVisit, 'quality_check' | 'customer_concern' | 'team_present' | 'team_other' | 'note'>>,
): Promise<SiteVisit> {
  const { data } = await httpClient.put<{ visit: SiteVisit }>(`/api/supervisor-site-visits/${encodeURIComponent(id)}`, fields);
  return data.visit;
}

export async function addSiteVisitPhotos(id: string, photos: LocalPhoto[]) {
  const form = new FormData();
  for (const p of photos) form.append('photos', { uri: p.uri, name: p.name, type: p.type } as unknown as Blob);
  const { data } = await httpClient.post<{ photos: { id: string; file_name: string; path: string }[] }>(
    `/api/supervisor-site-visits/${encodeURIComponent(id)}/photos`,
    form,
    { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120000 + photos.length * 20000 },
  );
  return data.photos;
}

export async function punchOut(id: string, coords: Coords): Promise<SiteVisit> {
  const { data } = await httpClient.post<{ visit: SiteVisit }>(`/api/supervisor-site-visits/${encodeURIComponent(id)}/punch-out`, coords);
  return data.visit;
}

export async function listSiteVisits(params: { from?: string; to?: string } = {}): Promise<SiteVisit[]> {
  const { data } = await httpClient.get<{ visits: SiteVisit[] }>('/api/supervisor-site-visits', { params });
  return data.visits || [];
}

export async function getSiteVisit(id: string): Promise<SiteVisit> {
  const { data } = await httpClient.get<{ visit: SiteVisit }>(`/api/supervisor-site-visits/${encodeURIComponent(id)}`);
  return data.visit;
}

/** The native tracker's id for a site visit ("ssv:<id>"), so its points go to the site-visit endpoint. */
export const trackingIdFor = (visitId: string) => `ssv:${visitId}`;
/** GPS point every 15 minutes while a site visit is open. */
export const SITE_VISIT_TRACK_INTERVAL_MS = 15 * 60_000;
