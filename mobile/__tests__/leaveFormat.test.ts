import type { Leave } from '../src/api/leaves';
import { addDays, clock, leaveDays, leaveNote, leaveRange, longDay } from '../src/screens/leave/leaveFormat';

describe('leave dates', () => {
  it('counts the first and the last day', () => {
    expect(leaveDays('2027-01-04', '2027-01-04')).toBe(1);
    expect(leaveDays('2027-01-04', '2027-01-05')).toBe(2);
    expect(leaveDays('2026-12-30', '2027-01-02')).toBe(4);
  });

  it('adds days across a month and a year', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('writes a range once per month and year', () => {
    expect(leaveRange('2026-12-20', '2026-12-20')).toBe('20 Dec 2026');
    expect(leaveRange('2027-01-04', '2027-01-05')).toBe('4 – 5 Jan 2027');
    expect(leaveRange('2027-01-30', '2027-02-02')).toBe('30 Jan – 2 Feb 2027');
    expect(leaveRange('2026-12-30', '2027-01-02')).toBe('30 Dec 2026 – 2 Jan 2027');
    expect(longDay('2027-01-04')).toBe('Mon, 4 Jan 2027');
  });

  it('shows seconds as a clock', () => {
    expect(clock(24)).toBe('0:24');
    expect(clock(65)).toBe('1:05');
  });
});

describe('leaveNote', () => {
  const leave = { status: 'PENDING', current_level: 'SUPERVISOR', current_level_label: 'Supervisor', decided_by: null, decision_note: null } as Leave;

  it('tells the technician where the request stands', () => {
    expect(leaveNote(leave)).toBe('With your supervisor');
    expect(leaveNote({ ...leave, current_level: 'SERVICE_COORDINATOR', current_level_label: 'Service Coordinator' })).toBe('With the Service Coordinator');
    expect(leaveNote({ ...leave, status: 'APPROVED', decided_by: { id: '2', name: 'Ravi' } })).toBe('Approved by Ravi');
    expect(leaveNote({ ...leave, status: 'REJECTED', decision_note: 'Too many jobs' })).toBe('Reason: Too many jobs');
    expect(leaveNote({ ...leave, status: 'CANCELLED' })).toBe('');
  });
});
