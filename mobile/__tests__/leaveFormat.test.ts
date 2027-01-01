import type { Leave, LeaveDetail } from '../src/api/leaves';
import { addDays, approvalSteps, clock, leaveDays, leaveNote, leaveRange, leavesInPeriod, longDay, searchLeaves } from '../src/screens/leave/leaveFormat';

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

describe('approvalSteps', () => {
  const steps = (leave: Partial<LeaveDetail>) => approvalSteps({ status: 'PENDING', current_level: 'SUPERVISOR', history: [], ...leave }).map((s) => `${s.state}:${s.note}`);
  const forwarded = { action: 'FORWARDED', level: 'SUPERVISOR', to_level: 'SERVICE_COORDINATOR', note: null, by: 'A', at: '' } as const;

  it('shows who has it and who forwarded it', () => {
    expect(steps({})).toEqual(['current:Waiting', 'off:', 'off:']);
    expect(steps({ current_level: 'SERVICE_COORDINATOR', history: [forwarded] })).toEqual(['done:Forwarded', 'current:Waiting', 'off:']);
  });

  it('marks a level nobody was at as skipped', () => {
    expect(steps({ current_level: 'SERVICE_COORDINATOR' })[0]).toBe('off:Skipped');
  });

  it('shows the decision where it was made', () => {
    expect(steps({ status: 'APPROVED' })[0]).toBe('done:Approved');
    expect(steps({ status: 'REJECTED', current_level: 'SERVICE_COORDINATOR', history: [forwarded] })[1]).toBe('rejected:Rejected');
    expect(steps({ status: 'CANCELLED' })[0]).toBe('off:Cancelled');
  });
});

test('searchLeaves looks in the names, branch and reason', () => {
  const leaves = [
    { technician: { name: 'Ravi', phone: null }, supervisor: { name: 'Suresh' }, branch: { name: 'Mysuru' }, reason: 'Doctor' },
    { technician: { name: 'Anil', phone: '98' }, supervisor: null, branch: null, reason: null },
  ] as Leave[];
  expect(searchLeaves(leaves, ' ')).toHaveLength(2);
  expect(searchLeaves(leaves, 'mysu')).toEqual([leaves[0]]);
  expect(searchLeaves(leaves, 'anil')).toEqual([leaves[1]]);
  expect(searchLeaves(leaves, 'zzz')).toEqual([]);
});

test('leavesInPeriod keeps leave that touches the period', () => {
  const a = { from_date: '2026-12-30', to_date: '2027-01-02' } as Leave;
  const b = { from_date: '2027-01-10', to_date: '2027-01-10' } as Leave;
  expect(leavesInPeriod([a, b], null, null)).toEqual([a, b]);
  expect(leavesInPeriod([a, b], '2027-01-02', '2027-01-09')).toEqual([a]);
  expect(leavesInPeriod([a, b], '2027-01-03', null)).toEqual([b]);
  expect(leavesInPeriod([a, b], null, '2026-12-29')).toEqual([]);
});
