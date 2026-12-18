import test from 'node:test';
import assert from 'node:assert/strict';
import feed from '../lib/feed.js';

const { shared, cleanText } = feed;

// an upstream that does whatever the test says next, on a clock the test controls
function setup() {
  const s = { time: 1000000, calls: 0, reply: () => 'a' };
  s.get = shared(async () => { s.calls++; return s.reply(); }, { ttl: 5000, staleFor: 120000, retry: 10000, now: () => s.time });
  return s;
}
const fail = () => { throw new Error('429'); };

test('visitors share one upstream request while it is fresh or in flight', async () => {
  const s = setup();
  assert.deepEqual(await Promise.all([s.get(), s.get()]), ['a', 'a']);
  s.time += 4000; await s.get();
  assert.equal(s.calls, 1);
  s.time += 2000; s.reply = () => 'b';
  assert.equal(await s.get(), 'b');
});

test('a failing upstream is not retried for every visitor', async () => {
  const s = setup(); s.reply = fail;
  await assert.rejects(s.get(), /429/);
  s.time += 5000;
  await assert.rejects(s.get(), /429/);
  assert.equal(s.calls, 1);
  s.time += 6000; s.reply = () => 'back';
  assert.equal(await s.get(), 'back');
});

test('serves the last good data through an outage, but not for ever', async () => {
  const s = setup(); await s.get();
  s.reply = fail; s.time += 6000;
  assert.equal(await s.get(), 'a');
  s.time += 1000;
  assert.equal(await s.get(), 'a');
  assert.equal(s.calls, 2);
  s.time += 200000;
  await assert.rejects(s.get(), /429/);
});

test('cleans up BODS names', () => {
  assert.equal(cleanText('Shopping_Centre___Academy'), 'Shopping Centre Academy');
  assert.equal(cleanText('King&apos;s College &amp; Library'), "King's College & Library");
  assert.equal(cleanText(null), null);
});
