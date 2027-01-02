import { NativeModules } from 'react-native';
import { hasStaffLeave, type StaffLeave } from '../src/api/staffLeaves';
import { leaveRouteOfPush, routeOfPush } from '../src/reminders-engine/push';
import { searchStaffLeaves, staffLeaveNote } from '../src/screens/staffLeave/staffLeaveFormat';

const leave = {
  id: '1',
  applicant: { id: '5', name: 'Ravi', phone: null, role: 'Sales Executive' },
  reason: 'Family function',
  status: 'PENDING',
  approver: { id: '6', name: 'Asha' },
  decided_by: null,
} as StaffLeave;

describe('staff leave', () => {
  it('is for staff logins other than technician and supervisor', () => {
    expect(['telecaller', 'Operations Manager', 'feedback_collector'].every(hasStaffLeave)).toBe(true);
    expect(['technician', 'Supervisor', 'client', 'temporary_worker', null].some(hasStaffLeave)).toBe(false);
  });

  it('says who has it or who decided it', () => {
    expect(staffLeaveNote(leave)).toBe('With Asha');
    expect(staffLeaveNote({ ...leave, status: 'APPROVED', decided_by: { id: '7', name: 'Meera' } })).toBe('Approved by Meera');
    expect(staffLeaveNote({ ...leave, status: 'CANCELLED' })).toBe('');
  });

  it('finds by name, role and reason', () => {
    expect(searchStaffLeaves([leave], 'sales')).toHaveLength(1);
    expect(searchStaffLeaves([leave], 'FAMILY')).toHaveLength(1);
    expect(searchStaffLeaves([leave], 'meera')).toHaveLength(0);
  });
});

describe('leave pushes', () => {
  it('open the right request', () => {
    expect(leaveRouteOfPush({ entityType: 'staff_leave', entityId: 'a' })).toEqual({ app: 'leave', screen: 'StaffLeaveRequest', params: { leaveId: 'a' } });
    expect(leaveRouteOfPush({ entityType: 'technician_leave', entityId: 'b' })?.screen).toBe('LeaveRequest');
  });

  it('leave the other pushes to their apps', () => {
    expect(leaveRouteOfPush({ entityType: 'lead', entityId: 'c' })).toBeNull();
    expect(leaveRouteOfPush({ entityType: 'staff_leave' })).toBeNull();
    expect(routeOfPush({ entityType: 'staff_leave', entityId: 'a' })).toBeNull();
  });
});

describe('the popup that started the app', () => {
  const load = (raw: string) => {
    let pending: string | null = raw;
    NativeModules.BestServeReminders = {
      consumeOpenedRoute: () => {
        const r = pending;
        pending = null;
        return Promise.resolve(r);
      },
    };
    const { Platform } = require('react-native');
    Platform.OS = 'android';
    let native!: typeof import('../src/reminders-engine/native');
    jest.isolateModules(() => {
      jest.doMock('react-native', () => ({ NativeModules, Platform, NativeEventEmitter: jest.fn() }));
      native = require('../src/reminders-engine/native');
    });
    jest.dontMock('react-native');
    return native;
  };

  it('reaches the one it is for, whoever asks first', async () => {
    const a = load('{"app":"leave"}');
    expect(await a.consumeOpenedRoute()).toBeNull();
    expect(await a.consumeOpenedLeave()).toBe('{"app":"leave"}');
    expect(await a.consumeOpenedLeave()).toBeNull();
    const b = load('{"app":"task"}');
    expect(await b.consumeOpenedLeave()).toBeNull();
    expect(await b.consumeOpenedRoute()).toBe('{"app":"task"}');
  });
});
