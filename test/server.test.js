'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, startServer } = require('../server');

test('HTTP server starts and reports healthy without dependencies', async t => {
  await new Promise((resolve, reject) => {
    startServer(0, resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, rooms: 0 });
  const page = await fetch(`http://127.0.0.1:${address.port}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Spelljammer Ship Console/);
});
