import { httpClient } from './httpClient';

/**
 * Complaints a supervisor raised on a site visit. The server limits what each person sees: the supervisor
 * their own, the Service Coordinator and Operations Manager their branch. Only those two act on them.
 */

export type ComplaintStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';

export interface Complaint {
  id: string;
  complaint_number: string;
  status: ComplaintStatus;
  description: string;
  action_taken: string | null;
  created_at: string;
  handled_at: string | null;
  resolved_at: string | null;
  raised_by: { id: string; name: string };
  technician: { id: string; name: string };
  handled_by: { id: string; name: string } | null;
  job: { id: string; code: string | null; service: string | null; visit_number: number | null };
  site: { id: string; name: string | null; city: string | null; company_name: string | null };
}

export interface ComplaintHistoryEntry {
  action: 'RAISED' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED' | 'REOPENED' | 'NOTE';
  note: string | null;
  by: string;
  at: string;
}

export interface ComplaintDetail extends Complaint {
  site_visit: { visit_reason: string | null; punch_in_at: string; distance_m: number | null; away_from_site: boolean } | null;
  history: ComplaintHistoryEntry[];
  can_act: boolean;
}

/** ACTIVE = open and in progress. */
export type ComplaintFilter = 'ACTIVE' | 'RESOLVED' | 'CLOSED' | 'ALL';

const complaintUrl = (id: string) => `/api/supervisor-complaints/${encodeURIComponent(id)}`;

export async function listComplaints(status: ComplaintFilter, q = '') {
  const { data } = await httpClient.get<{ counts: Record<ComplaintStatus, number>; complaints: Complaint[] }>('/api/supervisor-complaints', {
    params: { status, ...(q ? { q } : {}) },
  });
  return data;
}

/** Open and in-progress complaints the signed-in person can see. */
export async function openComplaintCount(): Promise<number> {
  const { data } = await httpClient.get<{ open: number }>('/api/supervisor-complaints/count');
  return Number(data.open) || 0;
}

export async function getComplaint(id: string): Promise<ComplaintDetail> {
  const { data } = await httpClient.get<{ complaint: ComplaintDetail }>(complaintUrl(id));
  return data.complaint;
}

/** OPEN reopens a resolved or closed complaint. The server needs a note for every change. */
export async function setComplaintStatus(id: string, status: ComplaintStatus, note: string): Promise<void> {
  await httpClient.patch(complaintUrl(id), { status, note });
}

export async function addComplaintNote(id: string, note: string): Promise<void> {
  await httpClient.post(`${complaintUrl(id)}/notes`, { note });
}
