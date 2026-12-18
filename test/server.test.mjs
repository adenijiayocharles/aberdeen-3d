import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

// BODS is replaced by a stand-in that fails and repeats the request address, key included, in its error page
const stub = `globalThis.fetch = async url => new Response('bad request: ' + url, { status: 403 });`;

test('an error from BODS never carries its reply, or the key, to visitors', async t => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(stub), 'server.js'],
    { env: { ...process.env, PORT: String(port), BODS_API_KEY: 'not-a-real-key' }, stdio: 'ignore' });
  t.after(() => server.kill());
  let res;
  for (let i = 0; i < 50 && !res; i++) {
    res = await globalThis.fetch(`http://127.0.0.1:${port}/api/buses`).catch(() => new Promise(r => setTimeout(r, 100)));
  }
  const body = await res.text();
  assert.match(body, /BODS responded 403/);
  assert.doesNotMatch(body, /not-a-real-key|api_key|bad request/);
});
