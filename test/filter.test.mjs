import test from 'node:test';
import assert from 'node:assert/strict';
import { lineKey, lineOptions } from '../public/js/filter.js';

const bus = (operator, line) => ({ operator, line });

test('lists each line once, in the order people count them', () => {
  const buses = ['X17', '10', '2', '1B', '1', '2', '1A'].map(l => bus('FABD', l));
  assert.deepEqual(lineOptions(buses).map(o => o.label), ['1', '1A', '1B', '2', '10', 'X17']);
  assert.equal(lineOptions(buses).find(o => o.label === '2').value, lineKey(bus('FABD', '2')));
});

test('names the operator only when two of them use the same number', () => {
  assert.deepEqual(lineOptions([bus('FABD', '8'), bus('SCNH', '8'), bus('FABD', '9')]).map(o => o.label), ['8 (FABD)', '8 (SCNH)', '9']);
});

test('keeps the chosen line in the list while none of its buses are reporting', () => {
  const chosen = lineKey(bus('FABD', 'N1'));
  assert.deepEqual(lineOptions([bus('FABD', '9')], chosen).map(o => o.label), ['9', 'N1 · none live']);
});
