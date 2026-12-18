import test from 'node:test';
import assert from 'node:assert/strict';
import { gableRoof } from '../public/js/roofs.js';

const rect = (w, d, angle = 0) => [[0, 0], [w, 0], [w, d], [0, d]].map(([x, y]) => [
  500 + x * Math.cos(angle) - y * Math.sin(angle), -300 + x * Math.sin(angle) + y * Math.cos(angle)]);
const area = pts => Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

test('a house gets two slopes, with the ridge along the long side at the original height', () => {
  for (const angle of [0, 0.7, 2.4]) {
    const r = gableRoof(rect(12, 6, angle), 8);
    assert.equal(r.ring.length, 6, 'a ridge point is added on each gable end');
    assert.equal(r.faces.length, 2);
    near(Math.max(...r.top), 8);
    near(Math.min(...r.top), r.eave);
    near(r.eave, 8 - 3 * 0.75);
    const ridge = r.ring.filter((_, i) => Math.abs(r.top[i] - 8) < 0.01);
    assert.equal(ridge.length, 2);
    near(Math.hypot(ridge[0][0] - ridge[1][0], ridge[0][1] - ridge[1][1]), 12);
  }
});

test('the two slopes cover exactly the footprint', () => {
  const r = gableRoof(rect(12, 6, 0.3), 8);
  near(r.faces.reduce((s, f) => s + area(f.map(i => r.ring[i])), 0), 72);
});

test('low buildings get a shallower roof so the walls keep most of the height', () => {
  near(gableRoof(rect(20, 12), 5).eave, 5 - 5 * 0.4);
});

test('keeps flat roofs on big, wide, tiny, tall or irregular footprints', () => {
  assert.equal(gableRoof(rect(60, 30), 9), null, 'big');
  assert.equal(gableRoof(rect(30, 18), 8), null, 'wide');
  assert.equal(gableRoof(rect(4, 3), 3), null, 'tiny');
  assert.equal(gableRoof(rect(12, 8), 24), null, 'tall');
  assert.equal(gableRoof([[0, 0], [16, 0], [16, 4], [4, 4], [4, 16], [0, 16]], 7), null, 'L shape');
});
