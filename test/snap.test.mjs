import test from 'node:test';
import assert from 'node:assert/strict';
import { RoadGraph, buildPath, pathPose } from '../public/js/snap.js';

// same shape as the baked roads pack: one class and point count per segment, coordinates flattened
const graph = (...segments) => new RoadGraph({
  cls: segments.map(s => s.cls ?? 7),
  npts: segments.map(s => s.pts.length),
  xy: segments.flatMap(s => s.pts.flat()),
});
const road = (...pts) => ({ pts });
const length = route => buildPath(route).L;
const passes = (route, x, y) => route.some(p => Math.hypot(p[0] - x, p[1] - y) < 0.1);
const near = (actual, expected, tol = 0.5) => assert.ok(Math.abs(actual - expected) <= tol, `${actual} is not within ${tol} of ${expected}`);

test('routes round a corner instead of cutting across it', () => {
  const r = graph(road([0, 0], [100, 0], [100, 100])).route([10, 2], [98, 90], 500);
  assert.ok(passes(r, 100, 0));
  near(length(r), 90 + 90);
});

test('picks the shorter of two ways round', () => {
  const g = graph(road([0, 0], [100, 0]), road([0, 0], [0, 300], [100, 300], [100, 0]), road([-50, 0], [0, 0]), road([100, 0], [150, 0]));
  near(length(g.route([-40, 0], [140, 0], 2000)), 180);
});

test('joins roads that share a junction point', () => {
  const g = graph(road([0, 0], [100, 0], [200, 0]), road([100, 0], [100, 100]));
  near(length(g.route([50, 0], [100, 80], 500)), 130);
});

test('stitches a side street that stops just short of the road it meets', () => {
  const g = graph(road([0, 0], [200, 0]), road([100, 3], [100, 100]));
  const r = g.route([20, 0], [100, 80], 500);
  assert.ok(r, 'no route');
  near(length(r), 80 + 80);
});

test('does not stitch across a gap wider than 4 m', () => {
  const g = graph(road([0, 0], [200, 0]), road([100, 8], [100, 100]));
  assert.equal(g.route([20, 0], [100, 80], 5000), null);
});

test('a side street near the end of a long segment joins where it touches, not at the far-off end node', () => {
  const g = graph(road([0, 0], [500, 0]), road([8, 1], [8, 100]));
  const r = g.route([100, 0], [8, 80], 2000);
  assert.ok(passes(r, 8, 0), 'route should turn at x = 8: ' + JSON.stringify(r));
  near(length(r), 92 + 80);
});

test('a side street ending beside a road end joins that end node', () => {
  const g = graph(road([0, 0], [500, 0]), road([0.4, 2], [0.4, 100]));
  near(length(g.route([100, 0], [0.4, 80], 2000)), 100 + 2 + 78, 1);
});

test('ignores footpaths, rail and rivers', () => {
  for (const cls of [12, 20, 30]) assert.equal(graph({ cls, pts: [[0, 0], [100, 0]] }).route([10, 0], [90, 0], 500), null, 'class ' + cls);
});

test('gives up when the route is longer than maxLen, and later searches are unaffected', () => {
  const g = graph(road([0, 0], [100, 0]), road([100, 0], [100, 400]), road([100, 400], [0, 400]));
  assert.equal(g.route([0, 0], [0, 400], 300), null);
  near(length(g.route([0, 0], [0, 400], 1000)), 600);
  near(length(g.route([0, 0], [0, 400], 1000)), 600);
});

test('returns null for a fix more than 35 m from any road', () => {
  assert.equal(graph(road([0, 0], [100, 0])).route([10, 50], [90, 0], 500), null);
});

test('two fixes on the same segment are joined directly', () => {
  assert.deepEqual(graph(road([0, 0], [100, 0])).route([10, 3], [60, -3], 500), [[10, 0], [60, 0]]);
});

test('pathPose interpolates by distance and reports compass heading', () => {
  const P = buildPath([[0, 0], [0, 0], [100, 0], [100, 100]]);
  near(P.L, 200);
  assert.deepEqual(pathPose(P, 0.25), { x: 50, n: 0, heading: 90 });
  assert.deepEqual(pathPose(P, 0.75), { x: 100, n: 50, heading: 0 });
});

const end = pts => pts[pts.length - 1];

test('ahead follows the road from a fix in the direction of travel', () => {
  const g = graph(road([0, 0], [100, 0], [100, 100]));
  assert.deepEqual(end(g.ahead([20, 2], 90, 130)), [100, 50]);   // east, then round the bend
  assert.deepEqual(end(g.ahead([20, 2], 270, 15)), [5, 0]);      // or west
});

test('ahead goes straight on at a junction and stops at a dead end or far from any road', () => {
  const g = graph(road([0, 0], [100, 0], [200, 0]), road([100, 0], [100, 100]));
  assert.deepEqual(end(g.ahead([50, 0], 90, 100)), [150, 0]);
  assert.deepEqual(end(g.ahead([50, 0], 90, 900)), [200, 0]);
  assert.equal(g.ahead([50, 80], 90, 100), null);
});
