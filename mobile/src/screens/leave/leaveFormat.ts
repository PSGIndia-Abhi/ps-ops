import { LEVEL_LABEL, type Leave, type LeaveDetail, type LeaveLevel, type LeaveStatus } from '../../api/leaves';

/** Leave dates and texts. Dates are plain "YYYY-MM-DD" days: never shifted through a time zone. */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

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

/** Where a request stands, for the technician: who has it, who approved it, or why it was rejected. */
export function leaveNote(leave: Leave): string {
  if (leave.status === 'PENDING') return leave.current_level === 'SUPERVISOR' ? 'With your supervisor' : `With the ${leave.current_level_label}`;
  if (leave.status === 'APPROVED') return leave.decided_by ? `Approved by ${leave.decided_by.name}` : '';
  if (leave.status === 'REJECTED') return leave.decision_note ? `Reason: ${leave.decision_note}` : '';
  return '';
}

const LEVELS: LeaveLevel[] = ['SUPERVISOR', 'SERVICE_COORDINATOR', 'OPERATIONS_MANAGER'];
const DECIDED: Record<LeaveStatus, string> = { PENDING: 'Waiting', APPROVED: 'Approved', REJECTED: 'Rejected', CANCELLED: 'Cancelled' };

export interface ApprovalStep {
  label: string;
  state: 'done' | 'current' | 'rejected' | 'off';
  /** What happened there; empty for a level it has not reached. */
  note: string;
}

/** Supervisor, Service Coordinator, Operations Manager: what each one did, and who has the request now. */
export function approvalSteps(leave: Pick<LeaveDetail, 'status' | 'current_level' | 'history'>): ApprovalStep[] {
  const at = LEVELS.indexOf(leave.current_level);
  return LEVELS.map((level, i) => {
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

/** Leave with a day in the period; an end left open (null) does not limit it. */
export function leavesInPeriod(leaves: Leave[], from: string | null, to: string | null): Leave[] {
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
