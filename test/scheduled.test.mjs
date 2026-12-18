import test from 'node:test';
import assert from 'node:assert/strict';
import scheduled from '../lib/scheduled.js';

const { running } = scheduled;
const fridays = { d: '0000100', s: '20260101', e: '20271231', a: [], r: [] };
const trip = (line, times, service = 0, shape = 's1') => [service, shape, line, 'Airport', 'SBLB', times];
const data = {
  services: [fridays, { ...fridays }],
  trips: [
    trip('727', [43200, 0, 43800, 3000, 44400, 6000]),       // 12:00 - 12:20
    trip('727', [43200, 0, 43800, 3000, 44400, 6000], 1),    // the same journey listed under a second calendar
    trip('N7', [87000, 0, 90000, 9000]),                     // 00:10 - 01:00 on Friday's timetable
  ],
};
const at = iso => new Date(iso);

test('lists trips on the road now, with times counted from now', () => {
  const out = running(data, at('2026-12-18T12:05:00Z'));      // a Friday
  assert.equal(out.length, 1, 'the duplicate is dropped');
  assert.deepEqual({ ...out[0], id: undefined }, { id: undefined, line: '727', operator: 'SBLB', destination: 'Airport', route: 's1', times: [-300, 0, 300, 3000, 900, 6000] });
});

test('ids stay the same from one request to the next', () => {
  assert.equal(running(data, at('2026-12-18T12:05:00Z'))[0].id, running(data, at('2026-12-18T12:06:00Z'))[0].id);
});

test('shows nothing before a trip starts, after it ends, or on a day it does not run', () => {
  for (const when of ['2026-12-18T11:59:00Z', '2026-12-18T12:21:00Z', '2026-12-17T12:05:00Z']) assert.deepEqual(running(data, at(when)), [], when);
});

test('after midnight, still runs the previous day’s late trips', () => {
  assert.deepEqual(running(data, at('2026-12-19T00:30:00Z')).map(t => t.line), ['N7']);
});

test('leaves out operators that are sending live positions', () => {
  assert.deepEqual(running(data, at('2026-12-18T12:05:00Z'), new Set(['SBLB'])), []);
});
