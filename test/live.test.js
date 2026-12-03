'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('../server');

let base;
let createdCode;

test.before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise(resolve => server.close(resolve));
  if (createdCode) fs.rmSync(path.join(__dirname, '..', 'data', 'rooms', `${createdCode}.json`), { force: true });
});

async function post(route, payload) {
  const response = await fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const result = await response.json();
  return { response, result };
}

async function nextEvent(code, token) {
  const controller = new AbortController();
  const response = await fetch(`${base}/api/events?code=${code}&token=${token}`, { signal: controller.signal });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while (!text.includes('\n\n')) text += decoder.decode((await reader.read()).value, { stream: true });
  if (text.startsWith(':')) {
    text = text.slice(text.indexOf('\n\n') + 2);
    while (!text.includes('\n\n')) text += decoder.decode((await reader.read()).value, { stream: true });
  }
  controller.abort();
  const line = text.split('\n').find(item => item.startsWith('data: '));
  return JSON.parse(line.slice(6));
}

test('live server creates rooms and serves the mobile console', async () => {
  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  const html = await (await fetch(`${base}/`)).text();
  assert.match(html, /Spelljammer Ship Console/);
  const { response, result } = await post('/api/room', { name: 'DM', shipName: 'Nightjar', dmPin: '4826' });
  assert.equal(response.status, 201);
  assert.match(result.code, /^[A-Z2-9]{5}$/);
  createdCode = result.code;
  global.dm = result;
});

test('live server enforces DM PIN', async () => {
  const denied = await post('/api/join', { code: createdCode, name: 'Intruder', role: 'DM', dmPin: '0000' });
  assert.equal(denied.response.status, 403);
  const joined = await post('/api/join', { code: createdCode, name: 'Lia', role: 'Lookout' });
  assert.equal(joined.response.status, 200);
  global.lookout = joined.result;
});

test('live Lookout stream contains percentages and no exact enemy HP', async () => {
  let added = await post('/api/action', { code: createdCode, token: global.dm.token, type: 'addEnemy', payload: { name: 'Scarlet Pike', shieldsMax: 80 } });
  assert.equal(added.response.status, 200);
  const initialDM = await nextEvent(createdCode, global.dm.token);
  const enemy = initialDM.view.enemies[0];
  for (const field of ['hull', 'shields', 'systems']) {
    const changed = await post('/api/action', { code: createdCode, token: global.dm.token, type: 'toggleEnemyDisclosure', payload: { id: enemy.id, field, value: true } });
    assert.equal(changed.response.status, 200);
  }
  const event = await nextEvent(createdCode, global.lookout.token);
  const liveEnemy = event.view.enemies[0];
  assert.equal(typeof liveEnemy.disclosed.hullPercent, 'number');
  assert.equal(typeof liveEnemy.disclosed.shieldPercent, 'number');
  assert.ok(Array.isArray(liveEnemy.disclosed.systems));
  const serialized = JSON.stringify(liveEnemy);
  assert.equal(serialized.includes('"current"'), false);
  assert.equal(serialized.includes('"max"'), false);
});

test('non-DM cannot export authoritative campaign state', async () => {
  const response = await fetch(`${base}/api/export?code=${createdCode}&token=${global.lookout.token}`);
  assert.equal(response.status, 403);
});
