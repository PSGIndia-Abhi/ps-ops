import { monthInMessage, recentMonths } from '../src/utils/serviceCardMonths';

test('recentMonths goes back over the new year', () => {
  expect(recentMonths(3, new Date(2027, 0, 31))).toEqual([
    { key: '2027-01', label: 'Jan 2027' },
    { key: '2026-12', label: 'Dec 2026' },
    { key: '2026-11', label: 'Nov 2026' },
  ]);
});

test('monthInMessage reads the month of a rejected card', () => {
  expect(monthInMessage('KFC, Mysuru, December 2026: photo is not clear')).toBe('2026-12');
  expect(monthInMessage('Outlet, January 2027: x')).toBe('2027-01');
  expect(monthInMessage('something else')).toBeNull();
  expect(monthInMessage(null)).toBeNull();
});
