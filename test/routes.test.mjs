import test from 'node:test';
import assert from 'node:assert/strict';
import routes from '../lib/routes.js';

const { matcher } = routes;
const weekdays = { d: '1111100', s: '20260101', e: '20271231', a: [], r: [] };
const sundays = { d: '0000001', s: '20260101', e: '20271231', a: [], r: [] };
const match = matcher({
  services: [weekdays, sundays],
  trips: {
    'FABD|18|639001|45960': [[1, 'sunday-shape'], [0, 'weekday-shape']],      // 12:46
    'FABD|N1|639001|88200': [[0, 'night-shape']],                             // 24:30, on the previous day's timetable
    'FABD|7|639001|32400': [[0, 'summer-nine']],                              // 09:00
  },
});
const bus = (over) => ({ operator: 'FABD', line: '18', originRef: '639001', originTime: '2026-12-18T12:46:00+00:00', date: '2026-12-18', ...over });

test('matches a bus to the trip running that day', () => {
  assert.equal(match(bus()), 'weekday-shape');                                // 18 December 2026 is a Friday
  assert.equal(match(bus({ originTime: '2026-12-20T12:46:00+00:00', date: '2026-12-20' })), 'sunday-shape');
});

test('allows a start time that is slightly out', () => {
  assert.equal(match(bus({ originTime: '2026-12-18T12:47:00+00:00' })), 'weekday-shape');
  assert.equal(match(bus({ originTime: '2026-12-18T12:55:00+00:00' })), null);
});

test('handles trips after midnight and British Summer Time', () => {
  assert.equal(match(bus({ line: 'N1', originTime: '2026-12-19T00:30:00+00:00' })), 'night-shape');
  assert.equal(match(bus({ line: '7', originTime: '2026-07-03T08:00:00+00:00', date: '2026-07-03' })), 'summer-nine');
});

test('gives no match for unknown or incomplete reports', () => {
  assert.equal(match(bus({ line: '999' })), null);
  assert.equal(match(bus({ originTime: null })), null);
  assert.equal(match(bus({ date: null })), null);
});
