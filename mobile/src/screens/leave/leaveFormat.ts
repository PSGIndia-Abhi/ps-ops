import { isSupervisorLeave, LEVEL_LABEL, type Leave, type LeaveDetail, type LeaveLevel, type LeaveStatus } from '../../api/leaves';

/** Leave dates and texts. Dates are plain "YYYY-MM-DD" days: never shifted through a time zone. */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LONG_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const read = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return { y, m, d };
};
const utc = (day: string) => {
  const { y, m, d } = read(day);
  return Date.UTC(y, m - 1, d);
};

/** Days from the first to the last, both counted. */
export function leaveDays(from: string, to: string): number {
  return Math.round((utc(to) - utc(from)) / 86_400_000) + 1;
}

export function addDays(day: string, n: number): string {
  return new Date(utc(day) + n * 86_400_000).toISOString().slice(0, 10);
}

export const daysLabel = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** "Mon, 4 Jan 2027" */
export function longDay(day: string): string {
  const { y, m, d } = read(day);
  return `${WEEKDAYS[new Date(utc(day)).getUTCDay()]}, ${d} ${MONTHS[m - 1]} ${y}`;
}

/** "4 – 5 Jan 2027", "20 Dec 2026", "30 Dec 2026 – 2 Jan 2027" */
export function leaveRange(from: string, to: string): string {
  const a = read(from);
  const b = read(to);
  const end = `${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
  if (from === to) return end;
  if (a.y !== b.y) return `${a.d} ${MONTHS[a.m - 1]} ${a.y} – ${end}`;
  return a.m === b.m ? `${a.d} – ${end}` : `${a.d} ${MONTHS[a.m - 1]} – ${end}`;
}

/** "3 days · Tue to Thu", "1 day · Wednesday" */
export function spanLabel(from: string, to: string): string {
  const name = (day: string) => WEEKDAYS[new Date(utc(day)).getUTCDay()];
  const days = leaveDays(from, to);
  return `${daysLabel(days)} · ${days === 1 ? LONG_WEEKDAYS[new Date(utc(from)).getUTCDay()] : `${name(from)} to ${name(to)}`}`;
}

/** Own pending or approved leave that has one of these days: the server does not take them twice. */
export const overlappingLeave = <T extends Pick<Leave, 'from_date' | 'to_date' | 'status'>>(leaves: T[], from: string, to: string): T | undefined =>
  leavesInPeriod(leaves, from, to).find((l) => l.status === 'PENDING' || l.status === 'APPROVED');

/** For the person who applied: who has the request, or at which step it was approved. */
export function leaveNote(leave: Leave): string {
  if (leave.status === 'PENDING') return leave.current_level === 'SUPERVISOR' ? 'With your supervisor' : `With the ${leave.current_level_label}`;
  return leave.status === 'APPROVED' ? `Approved by ${leave.current_level_label}` : '';
}

const LEVELS: LeaveLevel[] = ['SUPERVISOR', 'SERVICE_COORDINATOR', 'OPERATIONS_MANAGER'];
const DECIDED: Record<LeaveStatus, string> = { PENDING: 'Waiting', APPROVED: 'Approved', REJECTED: 'Rejected', CANCELLED: 'Cancelled' };

export interface ApprovalStep {
  label: string;
  state: 'done' | 'current' | 'rejected' | 'off';
  /** What happened there; empty for a level it has not reached. */
  note: string;
}

/**
 * Supervisor, Service Coordinator, Operations Manager: what each one did, and who has the request
 * now. A supervisor's own leave has only the last two.
 */
export function approvalSteps(leave: Pick<LeaveDetail, 'status' | 'current_level' | 'history' | 'applicant_role'>): ApprovalStep[] {
  const levels = isSupervisorLeave(leave) ? LEVELS.slice(1) : LEVELS;
  const at = levels.indexOf(leave.current_level);
  return levels.map((level, i) => {
    const label = LEVEL_LABEL[level];
    if (i > at) return { label, state: 'off', note: '' };
    if (i < at) {
      const forwarded = leave.history.some((h) => h.action === 'FORWARDED' && h.level === level);
      return { label, state: forwarded ? 'done' : 'off', note: forwarded ? 'Forwarded' : 'Skipped' };
    }
    const state = leave.status === 'PENDING' ? 'current' : leave.status === 'APPROVED' ? 'done' : leave.status === 'REJECTED' ? 'rejected' : 'off';
    return { label, state, note: DECIDED[leave.status] };
  });
}

/**
 * The steps of a request from a list, which has no history. Past the supervisor means they forwarded
 * it. Null when it is not known whether the Service Coordinator forwarded it or was skipped.
 */
export function stepsFromList(leave: Leave): ApprovalStep[] | null {
  if (leave.current_level === 'OPERATIONS_MANAGER') return null;
  const passed = leave.current_level !== 'SUPERVISOR' && !!leave.supervisor;
  return approvalSteps({
    ...leave,
    history: passed ? [{ action: 'FORWARDED', level: 'SUPERVISOR', to_level: null, note: null, by: '', at: '' }] : [],
  });
}

/** The note of whoever forwarded it to the person who has it now, or null. Technician and staff leave. */
export function forwardNote(leave: { status: LeaveStatus; history: { action: string; note: string | null; by: string }[] }): { by: string; note: string } | null {
  const last = leave.history[leave.history.length - 1];
  return leave.status === 'PENDING' && last?.action === 'FORWARDED' && last.note ? { by: last.by, note: last.note } : null;
}

/** Leave with a day in the period; an end left open (null) does not limit it. */
export function leavesInPeriod<T extends Pick<Leave, 'from_date' | 'to_date'>>(leaves: T[], from: string | null, to: string | null): T[] {
  return leaves.filter((l) => (!from || l.to_date >= from) && (!to || l.from_date <= to));
}

/** Leave requests whose technician, phone, supervisor, branch or reason has the text. */
export function searchLeaves(leaves: Leave[], text: string): Leave[] {
  const q = text.trim().toLowerCase();
  if (!q) return leaves;
  return leaves.filter((l) => [l.technician.name, l.technician.phone, l.supervisor?.name, l.branch?.name, l.reason].some((v) => v?.toLowerCase().includes(q)));
}

/** "0:24" */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const LEVEL_ORDER: LeaveLevel[] = ['SUPERVISOR', 'SERVICE_COORDINATOR', 'OPERATIONS_MANAGER'];

/** Has a request come up to this approver? One still with a lower level is not shown to the higher one. */
export function reachedRole(leave: Pick<Leave, 'current_level'>, role: string | null | undefined): boolean {
  const r = (role || '').toLowerCase().trim();
  const mine: LeaveLevel = r === 'operations manager' ? 'OPERATIONS_MANAGER' : r === 'service coordinator' ? 'SERVICE_COORDINATOR' : 'SUPERVISOR';
  return LEVEL_ORDER.indexOf(leave.current_level) >= LEVEL_ORDER.indexOf(mine);
}
