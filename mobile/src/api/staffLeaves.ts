import { httpClient } from './httpClient';
import type { LeaveHistoryEntry, LeaveStatus } from './leaves';

/**
 * Staff leave (backend/src/routes/staff-leaves.routes.js), for every staff login except technicians
 * and supervisors (theirs is leaves.ts). It goes to the reporting manager in the user hierarchy, who
 * approves it, rejects it, or forwards it to their own manager. The server sends a notification to
 * the phone at each step.
 */

interface Person {
  id: string;
  name: string;
}

export interface StaffLeave {
  id: string;
  applicant: Person & { phone: string | null; role: string | null };
  /** YYYY-MM-DD */
  from_date: string;
  to_date: string;
  days: number;
  reason: string;
  status: LeaveStatus;
  /** Who it waits for (or who had it when it was decided). */
  approver: Person;
  decided_by: Person | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
}

export interface StaffLeaveHistoryEntry {
  action: LeaveHistoryEntry['action'];
  note: string | null;
  by: string;
  /** Who it went to (applied / forwarded). */
  to: string | null;
  at: string;
}

export interface StaffLeaveDetail extends StaffLeave {
  history: StaffLeaveHistoryEntry[];
  can_approve: boolean;
  can_reject: boolean;
  can_forward: boolean;
  /** Set when it can be forwarded. */
  forward_to: Person | null;
  can_cancel: boolean;
  /** I forwarded it and the next manager has not acted yet. */
  can_take_back?: boolean;
}

/** Who my leave goes to; without a reporting manager I cannot apply, and `reason` says so. */
export interface StaffLeaveMe {
  manager: Person | null;
  can_apply: boolean;
  reason: string | null;
  /** Someone reports to me. */
  has_team?: boolean;
}

/** Everyone else has their own leave (technician, supervisor) or none. Matched on the raw role name. */
const NOT_STAFF = ['client', 'temporary_worker', 'technician', 'supervisor'];
export function hasStaffLeave(role: string | null | undefined): boolean {
  const r = (role || '').toLowerCase().trim();
  return !!r && !NOT_STAFF.includes(r);
}

const BASE = '/api/staff-leaves';
const leaveUrl = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

async function list(path: string): Promise<StaffLeave[]> {
  const { data } = await httpClient.get<{ leaves: StaffLeave[] }>(`${BASE}${path}`);
  return data.leaves || [];
}

export async function getStaffLeaveMe(): Promise<StaffLeaveMe> {
  const { data } = await httpClient.get<StaffLeaveMe>(`${BASE}/me`);
  return data;
}

export const listMyStaffLeaves = () => list('/mine');
/** Waiting for my answer, oldest first. */
export const listStaffLeaveInbox = () => list('/inbox');
/** Waiting for me, or that passed through me. */
export const listTeamStaffLeaves = () => list('/team');

export async function staffLeaveInboxCount(): Promise<number> {
  const { data } = await httpClient.get<{ pending: number }>(`${BASE}/count`);
  return Number(data.pending) || 0;
}

export async function getStaffLeave(id: string): Promise<StaffLeaveDetail> {
  const { data } = await httpClient.get<{ leave: StaffLeaveDetail }>(leaveUrl(id));
  return data.leave;
}

export async function applyForStaffLeave(input: { from: string; to: string; reason: string }): Promise<StaffLeave> {
  const { data } = await httpClient.post<{ leave: StaffLeave }>(BASE, { from_date: input.from, to_date: input.to, reason: input.reason });
  return data.leave;
}

export async function cancelStaffLeave(id: string): Promise<void> {
  await httpClient.post(`${leaveUrl(id)}/cancel`, {});
}

/** Back to me from the manager I forwarded it to. */
export async function takeBackStaffLeave(id: string): Promise<void> {
  await httpClient.post(`${leaveUrl(id)}/take-back`, {});
}

export async function decideStaffLeave(id: string, action: 'approve' | 'reject' | 'forward', note?: string): Promise<void> {
  await httpClient.post(`${leaveUrl(id)}/${action}`, note ? { note } : {});
}
