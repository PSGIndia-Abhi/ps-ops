import { httpClient } from './httpClient';

/**
 * Technician leave (backend/src/routes/technician-leaves.routes.js). The technician applies with a
 * written reason and/or a voice message; it waits for the supervisor, then the Service Coordinator,
 * then the Operations Manager. Each one approves, rejects or (the first two) forwards it. A
 * supervisor applies the same way for their own leave, which starts at the Service Coordinator.
 */

export type LeaveStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type LeaveLevel = 'SUPERVISOR' | 'SERVICE_COORDINATOR' | 'OPERATIONS_MANAGER';

export interface Leave {
  id: string;
  /** Who applied: a technician, or a supervisor for their own leave (see applicant_role). */
  technician: { id: string; name: string; phone: string | null };
  applicant_role?: string | null;
  /** The technician's branch when they applied. */
  branch: { id: string; name: string } | null;
  supervisor: { id: string; name: string } | null;
  /** YYYY-MM-DD */
  from_date: string;
  to_date: string;
  days: number;
  reason: string | null;
  /** `path` streams the recording (needs the login token). */
  voice: { path: string; file_type: string | null; duration_seconds: number | null } | null;
  status: LeaveStatus;
  /** Who it waits for (or who had it when it was decided). */
  current_level: LeaveLevel;
  current_level_label: string;
  decided_by: { id: string; name: string } | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
}

export interface LeaveHistoryEntry {
  action: 'APPLIED' | 'FORWARDED' | 'TAKEN_BACK' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  level: LeaveLevel | null;
  to_level: LeaveLevel | null;
  note: string | null;
  by: string;
  at: string;
}

export interface LeaveDetail extends Leave {
  history: LeaveHistoryEntry[];
  can_approve: boolean;
  can_reject: boolean;
  can_forward: boolean;
  can_cancel: boolean;
  /** I forwarded it and the next level has not acted yet. */
  can_take_back?: boolean;
}

export const LEVEL_LABEL: Record<LeaveLevel, string> = {
  SUPERVISOR: 'Supervisor',
  SERVICE_COORDINATOR: 'Service Coordinator',
  OPERATIONS_MANAGER: 'Operations Manager',
};

/** A supervisor's own leave: there is no supervisor step. */
export const isSupervisorLeave = (leave: Pick<Leave, 'applicant_role'>): boolean => leave.applicant_role === 'supervisor';

/** Who a request goes to when the level it waits at forwards it (null at the last level). */
export function nextLevelLabel(level: LeaveLevel): string | null {
  if (level === 'SUPERVISOR') return LEVEL_LABEL.SERVICE_COORDINATOR;
  if (level === 'SERVICE_COORDINATOR') return LEVEL_LABEL.OPERATIONS_MANAGER;
  return null;
}

/**
 * The 2nd and 3rd approvers (the supervisor has their own Home tile). They reach Leave requests
 * from Customer Feedback and Task Management. Matched on the raw role name.
 */
export function isLeaveDeskRole(role: string | null | undefined): boolean {
  const r = (role || '').toLowerCase().trim();
  return r === 'service coordinator' || r === 'operations manager';
}

/** The backend's limits. */
export const MAX_LEAVE_DAYS = 60;
export const MAX_BACKDATE_DAYS = 30;

const leaveUrl = (id: string) => `/api/technician-leaves/${encodeURIComponent(id)}`;

// ---------- technician ----------

export async function applyForLeave(input: {
  from: string;
  to: string;
  reason: string;
  voice: { uri: string; seconds: number } | null;
}): Promise<void> {
  const form = new FormData();
  form.append('from_date', input.from);
  form.append('to_date', input.to);
  if (input.reason) form.append('reason', input.reason);
  if (input.voice) {
    form.append('voice_duration_seconds', String(input.voice.seconds));
    // React Native's FormData streams this {uri,name,type} shape from the uri (same as serviceCards.ts).
    form.append('voice', { uri: input.voice.uri, name: 'leave-voice.m4a', type: 'audio/m4a' } as unknown as Blob);
  }
  await httpClient.post('/api/technician-leaves', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 120000,
  });
}

export async function listMyLeaves(): Promise<Leave[]> {
  const { data } = await httpClient.get<{ leaves: Leave[] }>('/api/technician-leaves/mine');
  return data.leaves || [];
}

export async function cancelLeave(id: string): Promise<void> {
  await httpClient.post(`${leaveUrl(id)}/cancel`);
}

// ---------- approver ----------

/** Requests waiting for the signed-in approver, oldest first. */
export async function listLeaveInbox(): Promise<Leave[]> {
  const { data } = await httpClient.get<{ leaves: Leave[] }>('/api/technician-leaves/inbox');
  return data.leaves || [];
}

/** Every request the approver may see, whatever its status. */
export async function listAllLeaves(): Promise<Leave[]> {
  const { data } = await httpClient.get<{ leaves: Leave[] }>('/api/technician-leaves', { params: { status: 'ALL' } });
  return data.leaves || [];
}

export async function leaveInboxCount(): Promise<number> {
  const { data } = await httpClient.get<{ pending: number }>('/api/technician-leaves/count');
  return Number(data.pending) || 0;
}

/** Back to me from the level I forwarded it to. */
export async function takeBackLeave(id: string): Promise<void> {
  await httpClient.post(`${leaveUrl(id)}/take-back`, {});
}

export async function decideLeave(id: string, action: 'approve' | 'reject' | 'forward', note?: string): Promise<void> {
  await httpClient.post(`${leaveUrl(id)}/${action}`, note ? { note } : {});
}

// ---------- both ----------

export async function getLeave(id: string): Promise<LeaveDetail> {
  const { data } = await httpClient.get<{ leave: LeaveDetail }>(leaveUrl(id));
  return data.leave;
}
