import { httpClient } from './httpClient';

/**
 * Supervisor app: the team's service cards, the Approvals list / Send back, shifts and site visits.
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

export interface Coords {
  latitude: number;
  longitude: number;
  accuracy_m?: number | null;
}

// ---------- shift ----------

export interface SupervisorShift {
  id: string;
  status: 'ACTIVE' | 'ENDED' | 'AUTO_ENDED';
  started_at: string;
  ended_at: string | null;
  minutes: number;
  point_count: number;
  visit_count: number;
  /** The native tracker's id ("ssh:<shiftId>"): its points go to the supervisor-shift endpoint. */
  tracking_id: string;
}

/** The open site visit, as the shift endpoint gives it (for Home). */
export interface OpenVisitSummary {
  id: string;
  purpose: SiteVisitPurpose | null;
  punch_in_at: string;
  site_name: string | null;
  technician_name: string | null;
}

export async function currentShift(): Promise<{ shift: SupervisorShift | null; open_visit: OpenVisitSummary | null }> {
  const { data } = await httpClient.get('/api/supervisor-shifts/current');
  return data;
}

export async function startShift(coords: Coords): Promise<SupervisorShift> {
  const { data } = await httpClient.post<{ shift: SupervisorShift }>('/api/supervisor-shifts/start', coords);
  return data.shift;
}

/** Ends the shift; a site visit still open is closed with it. */
export async function endShift(coords: Coords): Promise<void> {
  await httpClient.post('/api/supervisor-shifts/end', coords);
}

/** The supervisor's own shifts started on these days (YYYY-MM-DD), newest first. */
export async function listShifts(params: { from: string; to: string }): Promise<SupervisorShift[]> {
  const { data } = await httpClient.get<{ shifts: SupervisorShift[] }>('/api/supervisor-shifts', { params });
  return data.shifts || [];
}

/** GPS point every 15 minutes while the shift runs. */
export const SHIFT_TRACK_INTERVAL_MS = 15 * 60_000;

// ---------- site visits ----------

export type SiteVisitStatus = 'OPEN' | 'CLOSED' | 'AUTO_CLOSED';
export type SiteVisitPurpose = 'AUDIT' | 'VISIT';

export interface SiteVisitComplaint {
  id: string;
  complaint_number: string;
  description: string;
  status: string;
  action_taken: string | null;
  created_at: string;
}

export interface SiteVisit {
  id: string;
  shift_id: string;
  technician: { id: string; name: string };
  service: { job_visit_id: string; visit_number: number; job_id: string; job_code: string | null; name: string | null; date: string | null };
  site_id: string;
  site_name: string | null;
  city: string | null;
  address: string | null;
  company_id: string | null;
  company_name: string | null;
  status: SiteVisitStatus;
  purpose: SiteVisitPurpose | null;
  audit: { id: string; audit_number: string; status: string } | null;
  visit_reason: string | null;
  punch_in_at: string;
  distance_m: number | null;
  away_from_site: boolean;
  site_has_location: boolean;
  punch_out_at: string | null;
  complaint_count: number;
  /** Only on one visit (getSiteVisit), not in the list. */
  complaints?: SiteVisitComplaint[];
  points?: { type: 'START' | 'TRACK' | 'END'; captured_at: string; latitude: number; longitude: number; accuracy_m: number | null }[];
}

export interface VisitTechnician {
  id: string;
  name: string;
  phone: string | null;
  services_30d: number;
}

/** A service a team technician did (completed or awaiting approval). */
export interface TechnicianService {
  job_visit_id: string;
  visit_number: number;
  job_code: string | null;
  service: string | null;
  service_date: string | null;
  site_id: string;
  site_name: string | null;
  city: string | null;
  company_name: string | null;
  site_has_location: boolean;
  checked_count: number;
}

/** What the audit page needs to open for the visit's site. */
export interface AuditPage {
  company_id: string;
  company_name: string | null;
  site_id: string;
  site_name: string | null;
  existing_audit: { id: string; audit_number: string } | null;
}

const visitUrl = (id: string) => `/api/supervisor-site-visits/${encodeURIComponent(id)}`;

export async function listVisitTechnicians(): Promise<VisitTechnician[]> {
  const { data } = await httpClient.get<{ technicians: VisitTechnician[] }>('/api/supervisor-site-visits/technicians');
  return data.technicians || [];
}

/** The technician's services of the last `days` days (at most 90), newest first. */
export async function listTechnicianServices(technicianId: string, days: number): Promise<TechnicianService[]> {
  const { data } = await httpClient.get<{ services: TechnicianService[] }>(
    `/api/supervisor-site-visits/technicians/${encodeURIComponent(technicianId)}/services`,
    { params: { days } },
  );
  return data.services || [];
}

export async function currentSiteVisit(): Promise<SiteVisit | null> {
  const { data } = await httpClient.get<{ visit: SiteVisit | null }>('/api/supervisor-site-visits/current');
  return data.visit;
}

export async function punchIn(target: { job_visit_id: string; technician_id: string }, coords: Coords): Promise<SiteVisit> {
  const { data } = await httpClient.post<{ visit: SiteVisit }>('/api/supervisor-site-visits/punch-in', { ...target, ...coords });
  return data.visit;
}

/** Purpose Audit: marks the visit and returns what the audit page needs. */
export async function chooseAudit(id: string): Promise<AuditPage> {
  const { data } = await httpClient.post<{ audit_page: AuditPage }>(`${visitUrl(id)}/audit`);
  return data.audit_page;
}

export async function linkAudit(id: string, auditId: string): Promise<void> {
  await httpClient.patch(`${visitUrl(id)}/audit`, { audit_id: auditId });
}

/** Purpose Visit: the reason, and a complaint for the operations team when there is one. */
export async function saveVisitReason(id: string, reason: string, complaint?: string): Promise<void> {
  await httpClient.post(`${visitUrl(id)}/visit`, { reason, ...(complaint ? { complaint } : {}) });
}

export async function addComplaint(id: string, description: string): Promise<void> {
  await httpClient.post(`${visitUrl(id)}/complaints`, { description });
}

export async function punchOut(id: string, coords: Coords): Promise<void> {
  await httpClient.post(`${visitUrl(id)}/punch-out`, coords);
}

export async function listSiteVisits(params: { from?: string; to?: string } = {}): Promise<SiteVisit[]> {
  const { data } = await httpClient.get<{ visits: SiteVisit[] }>('/api/supervisor-site-visits', { params });
  return data.visits || [];
}

export async function getSiteVisit(id: string): Promise<SiteVisit> {
  const { data } = await httpClient.get<{ visit: SiteVisit }>(visitUrl(id));
  return data.visit;
}
