import test from 'node:test';
import assert from 'node:assert/strict';
import { sunPosition, skyState, LAT } from '../public/js/sky.js';

const at = iso => new Date(iso);
const near = (actual, expected, tol) => assert.ok(Math.abs(actual - expected) <= tol, `${actual.toFixed(2)} is not within ${tol} of ${expected}`);

// Solar noon elevation = 90 - latitude + declination. Solar noon in Aberdeen is 12:00 UTC + 8 min (2° west) - equation of time.
for (const [name, iso, declination] of [
  ['June solstice', '2026-06-21T12:10:00Z', 23.44],
  ['December solstice', '2026-12-21T12:07:00Z', -23.44],
  ['March equinox', '2026-03-20T12:16:00Z', 0],
]) {
  test(`solar noon at the ${name}: right height, due south`, () => {
    const s = sunPosition(at(iso));
    near(s.elevation, 90 - LAT + declination, 0.5);
    near(s.azimuth, 180, 1.5);
  });
}

// Published Aberdeen sunrise/sunset times; the sun's centre is then 0.83° below the horizon.
for (const [name, iso, side] of [
  ['midsummer sunrise 04:12 BST', '2026-06-21T03:12:00Z', 'east'],
  ['midsummer sunset 22:08 BST', '2026-06-21T21:08:00Z', 'west'],
  ['midwinter sunrise 08:46 GMT', '2026-12-21T08:46:00Z', 'east'],
  ['midwinter sunset 15:27 GMT', '2026-12-21T15:27:00Z', 'west'],
]) {
  test(name, () => {
    const s = sunPosition(at(iso));
    near(s.elevation, -0.83, 0.7);
    assert.equal(s.azimuth < 180 ? 'east' : 'west', side);
  });
}

test('midsummer midnight never gets astronomically dark', () => {
  near(sunPosition(at('2026-06-21T00:10:00Z')).elevation, -(90 - LAT - 23.44), 0.5);
});

test('skyState: full day at noon, full night at midnight, with more bloom at night', () => {
  const noon = skyState(at('2026-06-21T12:00:00Z')), night = skyState(at('2026-12-21T00:00:00Z'));
  assert.equal(noon.day, 1);
  assert.equal(night.night, 1);
  assert.ok(night.bloom > noon.bloom);
  assert.ok(night.lightDir.y > 0, 'moonlight comes from above while the sun is below the horizon');
});
