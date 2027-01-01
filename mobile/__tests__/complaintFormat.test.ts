import { ACTIONS, NEW_STATUS, sitePlace } from '../src/screens/complaints/complaintFormat';
import type { ComplaintStatus } from '../src/api/complaints';

// The server's rules (backend supervisor-complaints.routes.js): which statuses each change is allowed from.
const ALLOWED_FROM: Record<ComplaintStatus, ComplaintStatus[]> = {
  IN_PROGRESS: ['OPEN'],
  RESOLVED: ['OPEN', 'IN_PROGRESS'],
  CLOSED: ['OPEN', 'IN_PROGRESS', 'RESOLVED'],
  OPEN: ['RESOLVED', 'CLOSED'],
};
const STATUSES = Object.keys(ACTIONS) as ComplaintStatus[];

test('offers exactly the changes the server allows from each status', () => {
  for (const from of STATUSES) {
    const offered = ACTIONS[from].flatMap((a) => (a === 'note' ? [] : [NEW_STATUS[a]])).sort();
    const allowed = STATUSES.filter((to) => ALLOWED_FROM[to].includes(from)).sort();
    expect(offered).toEqual(allowed);
  }
});

test('a note can be added in every status', () => {
  for (const s of STATUSES) expect(ACTIONS[s]).toContain('note');
});

test('site with and without a city', () => {
  expect(sitePlace({ name: 'Empire', city: 'Bengaluru' })).toBe('Empire, Bengaluru');
  expect(sitePlace({ name: 'Empire', city: null })).toBe('Empire');
  expect(sitePlace({ name: null, city: null })).toBe('Site');
});
