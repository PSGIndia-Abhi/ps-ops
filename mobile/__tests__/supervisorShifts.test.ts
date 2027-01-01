import { hoursLabel, monthRange, shiftTotals } from '../src/utils/supervisorShifts';

test('monthRange ends on the last day, also in a leap February', () => {
  expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  expect(monthRange('2028-02').to).toBe('2028-02-29');
});

test('hoursLabel', () => {
  expect(hoursLabel(505)).toBe('8 h 25 min');
  expect(hoursLabel(0)).toBe('0 min');
});

test('shiftTotals leaves out the time of a running shift', () => {
  expect(
    shiftTotals([
      { status: 'ACTIVE', minutes: 90, visit_count: 1 },
      { status: 'ENDED', minutes: 480, visit_count: 3 },
      { status: 'AUTO_ENDED', minutes: 60, visit_count: 0 },
    ]),
  ).toEqual({ shifts: 3, minutes: 540, visits: 4 });
});
