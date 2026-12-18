import test from 'node:test';
import assert from 'node:assert/strict';
import { BusMotion, ScheduledMotion } from '../public/js/motion.js';
import { RoadGraph, buildPath } from '../public/js/snap.js';

const graph = new RoadGraph({ cls: [7], npts: [2], xy: [0, 0, 5000, 0] });   // one long road running east
const near = (actual, expected, tol = 2) => assert.ok(Math.abs(actual - expected) <= tol, `${actual.toFixed(1)} is not within ${tol} of ${expected}`);
// a bus reporting from x at time t (seconds); `age` is how old the report already is when we receive it
const report = (m, x, t, age = 0, g = graph) => m.report({ xy: [x, 0], recorded: t, bearing: 90 }, g, age, (t + age) * 1000);
const x = (m, seconds) => m.pose(seconds * 1000).x;

test('a bus seen once stays where it reported', () => {
  const m = new BusMotion(); report(m, 100, 0, 20);
  near(x(m, 20), 100); near(x(m, 40), 100);
});

test('once its speed is known it is drawn where it should be now, not where it was', () => {
  const m = new BusMotion(); report(m, 100, 0); report(m, 300, 20, 25);      // 10 m/s, report 25 s old
  near(x(m, 45 + 15), 300 + 5.5 * 40, 5);    // deliberately cautious: 55% of its speed, as buses stop often
  near(m.pose(60000).heading, 90);
});

test('keeps moving between reports but stops guessing after 40 seconds', () => {
  const m = new BusMotion(); report(m, 100, 0); report(m, 300, 20);
  near(x(m, 30), 355, 5);
  near(x(m, 60), 520, 5); near(x(m, 120), 520, 5);
});

test('a repeat of the same report changes nothing', () => {
  const m = new BusMotion(); report(m, 100, 0); report(m, 300, 20);
  const before = x(m, 30);
  m.report({ xy: [300, 0], recorded: 20, bearing: 90 }, graph, 10, 30000);
  near(x(m, 30), before, 0.01);
});

test('after guessing too far ahead it waits instead of reversing', () => {
  const m = new BusMotion(); report(m, 100, 0); report(m, 300, 20);
  let last = x(m, 45);                            // guessed about 437
  report(m, 330, 40, 5);                          // it had barely moved: the new guess is behind the old one
  for (let s = 45.1; s < 75; s += 0.1) { const now = x(m, s); assert.ok(now >= last - 0.01, `went backwards at ${s.toFixed(1)}: ${last} -> ${now}`); last = now; }
});

test('a stationary bus is not pushed forward', () => {
  const m = new BusMotion(); report(m, 100, 0); report(m, 300, 20); report(m, 301, 40);
  near(x(m, 70), 301, 3);
});

test('eases small corrections and jumps large ones', () => {
  const m = new BusMotion(); report(m, 100, 0, 0, null); report(m, 200, 20, 0, null);
  near(x(m, 20), 100); near(x(m, 21), 140, 15); near(x(m, 32), 200);
  report(m, 3000, 40, 0, null);
  near(x(m, 40), 3000);
});

test('a big overshoot is corrected smoothly, never by teleporting', () => {
  for (const real of [250, 310, 330, 360]) {
    const m = new BusMotion(); report(m, 100, 0); report(m, 300, 20);
    let last = x(m, 45);
    report(m, real, 40, 5);
    for (let s = 45; s < 80; s += 1 / 60) { const now = x(m, s); assert.ok(Math.abs(now - last) < 10, `jumped ${(now - last).toFixed(0)} m at ${s.toFixed(1)} s (real ${real})`); last = now; }
  }
});

// a route that turns north at x = 500, where the road graph would carry straight on east
const turn = buildPath([[0, 0], [500, 0], [500, 2000]]);
const on = (m, xy, t, bearing = 90, route = turn) => m.report({ xy, recorded: t, bearing, route }, graph, 0, t * 1000);

test('follows its own route round a turn', () => {
  const m = new BusMotion(); on(m, [100, 0], 0); on(m, [300, 0], 20);     // 10 m/s, so 5.5 is assumed
  const p = m.pose(60000);                                                // 220 m on: round the corner
  near(p.x, 500, 3); near(p.n, 20, 3); near(p.heading, 0, 1);
});

test('where the route runs both ways along a street, picks the way the bus is heading', () => {
  const there_and_back = buildPath([[0, 0], [1000, 0], [1000, 8], [0, 8]]);
  const m = new BusMotion(); on(m, [800, 4], 0, 270, there_and_back); on(m, [600, 4], 20, 270, there_and_back);
  near(m.pose(60000).x, 600 - 220, 5); near(m.pose(60000).heading, 270, 1);
});

test('falls back to the road network when the bus is off its route', () => {
  const elsewhere = buildPath([[0, 900], [3000, 900]]);
  const m = new BusMotion(); on(m, [100, 0], 0, 90, elsewhere); on(m, [300, 0], 20, 90, elsewhere);
  near(x(m, 60), 520, 5);
});

test('a scheduled bus is where its timings say, between one stop and the next', () => {
  const m = new ScheduledMotion([-60, 0, 60, 600, 120, 900], turn, 1000);   // loaded at clock 1000 ms
  near(m.pose(1000).x, 300); near(m.pose(31000).x, 450);
  near(m.pose(61000).n, 100); near(m.pose(61000).heading, 0);
  near(m.pose(500000).n, 400);                                              // waits at its last known point
});

test('a scheduled bus has no position until its route has arrived', () => {
  const m = new ScheduledMotion([0, 0, 60, 600], null, 0);
  assert.equal(m.pose(1000), null);
  m.path = turn;
  near(m.pose(31000).x, 310);
});
