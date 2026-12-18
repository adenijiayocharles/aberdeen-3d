import test from 'node:test';
import assert from 'node:assert/strict';
import { areasFromStops, declutter, readableAngle } from '../public/js/places.js';

const stop = (locality, lon, lat) => ({ geometry: { coordinates: [lon, lat] }, properties: { locality } });

test('names each area once, at the middle of its stops, ignoring a stray one', () => {
  const stops = [[-2.20, 57.10], [-2.19, 57.11], [-2.18, 57.12], [-2.17, 57.13], [-1.0, 58.0]].map(p => stop('Cults', ...p));
  assert.deepEqual(areasFromStops(stops), [{ name: 'Cults', lon: -2.18, lat: 57.12, stops: 5 }]);
});

test('skips localities with too few stops or no name, biggest areas first', () => {
  const many = (name, n) => Array.from({ length: n }, () => stop(name, -2.1, 57.1));
  assert.deepEqual(areasFromStops([...many('Dyce', 4), ...many('Torry', 9), ...many('Findon', 2), ...many(undefined, 8)]).map(a => a.name), ['Torry', 'Dyce']);
});

test("calls the stops' catch-all locality 'City Centre'", () => {
  assert.equal(areasFromStops(Array.from({ length: 4 }, () => stop('Aberdeen', -2.1, 57.1)))[0].name, 'City Centre');
});

test('turns text along a street so it is never upside down', () => {
  assert.equal(readableAngle(10, 0), 0);
  assert.equal(readableAngle(-10, 0), 0);
  assert.equal(readableAngle(10, 10), 45);
  assert.equal(readableAngle(-10, -10), 45);
  assert.equal(readableAngle(-10, 10), -45);
});

test('drops a label that would overlap a more important one', () => {
  const box = (name, x, y) => ({ name, x, y, w: 100, h: 20 });
  assert.deepEqual(declutter([box('a', 0, 0), box('b', 60, 5), box('c', 101, 0), box('d', 0, 30)]).map(l => l.name), ['a', 'c', 'd']);
});
