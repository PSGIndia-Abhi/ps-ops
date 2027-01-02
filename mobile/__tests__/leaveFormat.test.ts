import type { Leave, LeaveDetail } from '../src/api/leaves';
import { addDays, approvalSteps, clock, leaveDays, leaveNote, leaveRange, leavesInPeriod, longDay, overlappingLeave, searchLeaves, spanLabel, stepsFromList } from '../src/screens/leave/leaveFormat';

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
    expect(leaveNote({ ...leave, status: 'APPROVED' })).toBe('Approved by Supervisor');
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

  it('has no supervisor step for a supervisor\'s own leave', () => {
    expect(steps({ applicant_role: 'supervisor', current_level: 'SERVICE_COORDINATOR' })).toEqual(['current:Waiting', 'off:']);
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

test('spanLabel names the days', () => {
  expect(spanLabel('2027-01-12', '2027-01-14')).toBe('3 days · Tue to Thu');
  expect(spanLabel('2027-02-03', '2027-02-03')).toBe('1 day · Wednesday');
});

test('overlappingLeave looks at pending and approved leave only', () => {
  const at = (status: Leave['status']) => ({ from_date: '2027-01-12', to_date: '2027-01-14', status }) as Leave;
  expect(overlappingLeave([at('PENDING')], '2027-01-14', '2027-01-20')).toBeTruthy();
  expect(overlappingLeave([at('APPROVED')], '2027-01-15', '2027-01-20')).toBeUndefined();
  expect(overlappingLeave([at('CANCELLED'), at('REJECTED')], '2027-01-12', '2027-01-12')).toBeUndefined();
});

test('stepsFromList knows the steps up to the Service Coordinator', () => {
  const leave = { status: 'PENDING', current_level: 'SERVICE_COORDINATOR', supervisor: { id: '1', name: 'A' } } as Leave;
  const states = (l: Leave) => stepsFromList(l)?.map((s) => s.state);
  expect(states(leave)).toEqual(['done', 'current', 'off']);
  expect(states({ ...leave, supervisor: null })).toEqual(['off', 'current', 'off']);
  expect(states({ ...leave, supervisor: null, applicant_role: 'supervisor' })).toEqual(['current', 'off']);
  expect(stepsFromList({ ...leave, current_level: 'OPERATIONS_MANAGER' })).toBeNull();
});

test('forwardNote is the note of the last forward, while it waits', () => {
  const { forwardNote } = require('../src/screens/leave/leaveFormat');
  const step = (action: string, note: string | null) => ({ action, note, by: 'Asha' });
  const sent = { status: 'PENDING', history: [step('APPLIED', 'x'), step('FORWARDED', 'please check')] };
  expect(forwardNote(sent)).toEqual({ by: 'Asha', note: 'please check' });
  expect(forwardNote({ ...sent, status: 'APPROVED' })).toBeNull();
  expect(forwardNote({ ...sent, history: [...sent.history, step('TAKEN_BACK', null)] })).toBeNull();
  expect(forwardNote({ ...sent, history: [step('APPLIED', 'x')] })).toBeNull();
});

describe('reachedRole', () => {
  const { reachedRole } = require('../src/screens/leave/leaveFormat');
  const at = (current_level: string) => ({ current_level });
  it('hides a request from the higher approver until it comes up to them', () => {
    expect(reachedRole(at('SERVICE_COORDINATOR'), 'Operations Manager')).toBe(false);
    expect(reachedRole(at('OPERATIONS_MANAGER'), 'Operations Manager')).toBe(true);
    expect(reachedRole(at('SUPERVISOR'), 'Service Coordinator')).toBe(false);
  });
  it('keeps what the lower approver sent up', () => {
    expect(reachedRole(at('OPERATIONS_MANAGER'), 'Service Coordinator')).toBe(true);
    expect(reachedRole(at('OPERATIONS_MANAGER'), 'supervisor')).toBe(true);
  });
});
