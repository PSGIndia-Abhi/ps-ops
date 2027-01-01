import { alarmFor, DEFAULT_SETTINGS, dueAlarmFor, type ReminderItem } from '../src/reminders-engine/engine';
import { taskToReminder } from '../src/reminders-engine/sources';
import type { WorkTask } from '../src/tasks/types';

jest.mock('../src/crm/secureKv', () => ({ kvGet: jest.fn(async () => null), kvSet: jest.fn(async () => {}) }));

const meeting: ReminderItem = {
  key: 'task:1',
  kind: 'meeting',
  title: 'TestToday',
  detail: 'Site visit',
  date: '2030-01-15',
  time: '11:00:00',
  fromSomeoneElse: true,
  route: { app: 'lead', screen: 'LeadDetail', params: { leadId: 'L1' } },
};

describe('dueAlarmFor', () => {
  const payment: ReminderItem = { ...meeting, key: 'task:9', kind: 'payment', title: 'Payment Reminder - Kims', detail: undefined, route: null };
  const now = new Date(2030, 0, 15, 8, 0).getTime();

  const at11 = new Date(2030, 0, 15, 11, 0).getTime();

  it('rings a payment reminder at its own time', () => {
    const due = dueAlarmFor(payment, now)!;
    expect(due.kind).toBe('alarm');
    expect(due.title).toBe('Payment reminder');
    expect(due.fireAt).toBe(at11);
  });

  it('announces a personal reminder by its own words', () => {
    const mine: ReminderItem = { ...meeting, kind: 'personal', title: 'Call Ravi', detail: undefined };
    expect(dueAlarmFor(mine, now)!.title).toBe('⏰ Call Ravi');
    expect(dueAlarmFor(mine, now)!.fireAt).toBe(at11);
  });

  it('rings follow-ups, call backs and tasks at their time, and opens the right screen', () => {
    const due = dueAlarmFor(meeting, now)!;
    expect(due.title).toBe('⏰ Follow-up reminder');
    expect(due.fireAt).toBe(at11);
    expect(due.body).toContain('TestToday');
    expect(JSON.parse(due.route)).toEqual(meeting.route);
    expect(dueAlarmFor({ ...meeting, kind: 'followup' }, now)!.title).toBe('⏰ Call back reminder');
    expect(dueAlarmFor({ ...meeting, kind: 'task' }, now)!.title).toBe('⏰ Task reminder');
  });

  it('is only for items that ring, have a time and are still ahead', () => {
    expect(dueAlarmFor({ ...meeting, ring: false }, now)).toBeNull();
    expect(dueAlarmFor({ ...payment, time: null }, now)).toBeNull();
    expect(dueAlarmFor(payment, new Date(2030, 0, 15, 11, 1).getTime())).toBeNull();
  });

  it('gives a moved meeting a new alarm id, so the old alarm is dropped', () => {
    expect(dueAlarmFor(meeting, now)!.id).not.toBe(dueAlarmFor({ ...meeting, time: '12:00:00' }, now)!.id);
  });
});

describe('alarmFor', () => {
  const allDay: ReminderItem = { ...meeting, time: null };
  const at7 = new Date(2030, 0, 15, 7, 0).getTime();

  it('gives a timed item no early alarm, whatever the lead time', () => {
    expect(alarmFor(meeting, DEFAULT_SETTINGS, at7)).toBeNull();
    expect(alarmFor(meeting, { enabled: true, leadMinutes: 15 }, at7)).toBeNull();
  });

  it('rings at 9:00 on the day for an item with no time', () => {
    const alarm = alarmFor(allDay, DEFAULT_SETTINGS, at7)!;
    expect(alarm.fireAt).toBe(new Date(2030, 0, 15, 9, 0).getTime());
    expect(alarm.title).toBe('Follow-up today');
  });

  it('skips an alarm whose moment has passed, or one that must not ring', () => {
    expect(alarmFor(allDay, DEFAULT_SETTINGS, new Date(2030, 0, 15, 9, 1).getTime())).toBeNull();
    expect(alarmFor({ ...allDay, ring: false }, DEFAULT_SETTINGS, at7)).toBeNull();
  });
});

describe('taskToReminder', () => {
  const base = {
    id: 'T1',
    title: 'Site visit - TestToday',
    task_type: 'LEAD_MEETING',
    source_module: 'LEAD',
    source_id: 'L1',
    status: 'OPEN',
    due_date: '2030-01-15',
    due_time: '11:00:00',
    created_by: 5,
    assigned_to: 7,
  } as unknown as WorkTask;

  it('turns a lead meeting task into a meeting that opens its lead', () => {
    const r = taskToReminder(base, '7');
    expect(r.kind).toBe('meeting');
    expect(r.title).toBe('TestToday');
    expect(r.detail).toBe('Site visit');
    expect(r.fromSomeoneElse).toBe(true);
    expect(r.route).toEqual({ app: 'lead', screen: 'LeadDetail', params: { leadId: 'L1' } });
  });

  it('marks your own items so they do not pop up', () => {
    expect(taskToReminder({ ...base, created_by: 7 } as WorkTask, '7').fromSomeoneElse).toBe(false);
  });

  it('sends a Task Management task to its task screen', () => {
    const r = taskToReminder({ ...base, task_type: 'GENERAL', source_module: 'TASK', title: 'Send GST summary' } as unknown as WorkTask, '7');
    expect(r.kind).toBe('task');
    expect(r.route).toEqual({ app: 'task', screen: 'TaskDetail', params: { taskId: 'T1' } });
  });

  it('recognises a payment follow-up', () => {
    expect(taskToReminder({ ...base, task_type: 'PAYMENT_FOLLOW_UP', source_module: 'PAYMENT' } as unknown as WorkTask, '7').kind).toBe('payment');
  });
});
