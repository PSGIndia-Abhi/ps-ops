import { countVisits, istToday, visitsToday } from '../src/utils/supervisorVisits';

test('each visit is counted once', () => {
  expect(
    countVisits([
      { status: 'OPEN', purpose: 'AUDIT' },
      { status: 'CLOSED', purpose: 'AUDIT' },
      { status: 'CLOSED', purpose: 'VISIT' },
      { status: 'AUTO_CLOSED', purpose: 'VISIT' },
      { status: 'AUTO_CLOSED', purpose: null },
    ]),
  ).toEqual({ open: 1, audits: 1, checks: 2, noPurpose: 1 });
});

test('today is the date in India', () => {
  expect(istToday(Date.parse('2026-12-31T18:29:00Z'))).toBe('2026-12-31');
  expect(istToday(Date.parse('2026-12-31T18:30:00Z'))).toBe('2027-01-01');
});

test('today keeps a visit that is still open from before', () => {
  const visits = [
    { id: 1, status: 'CLOSED' as const, punch_in_at: '2027-01-02 09:00:00' },
    { id: 2, status: 'OPEN' as const, punch_in_at: '2027-01-01 23:50:00' },
    { id: 3, status: 'CLOSED' as const, punch_in_at: '2027-01-01 10:00:00' },
  ];
  expect(visitsToday(visits, '2027-01-02').map((v) => v.id)).toEqual([1, 2]);
});
