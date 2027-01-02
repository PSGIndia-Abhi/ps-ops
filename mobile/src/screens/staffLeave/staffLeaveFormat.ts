import type { StaffLeave } from '../../api/staffLeaves';

/** Who has the request now, or who decided it. */
export function staffLeaveNote(leave: Pick<StaffLeave, 'status' | 'approver' | 'decided_by'>): string {
  if (leave.status === 'PENDING') return `With ${leave.approver.name}`;
  if (leave.status === 'CANCELLED' || !leave.decided_by) return '';
  return `${leave.status === 'APPROVED' ? 'Approved' : 'Rejected'} by ${leave.decided_by.name}`;
}

/** Requests whose applicant, role or reason has the text. */
export function searchStaffLeaves(leaves: StaffLeave[], text: string): StaffLeave[] {
  const q = text.trim().toLowerCase();
  if (!q) return leaves;
  return leaves.filter((l) => [l.applicant.name, l.applicant.role, l.reason].some((v) => v?.toLowerCase().includes(q)));
}
