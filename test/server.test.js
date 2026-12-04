'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer, rooms, defaultState, effectiveWeapon, maxSpeed } = require('../server');

async function withServer(fn) {
  rooms.clear();
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { await new Promise(resolve => server.close(resolve)); }
}

async function jsonFetch(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json();
  return { response, data };
}

test('health endpoint reports HTTP plus SSE transport', async () => withServer(async base => {
  const { response, data } = await jsonFetch(`${base}/api/health`);
  assert.equal(response.status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.transport, 'http+sse');
}));

test('Create command room returns immediately with a usable room and DM session', async () => withServer(async base => {
  const { response, data } = await jsonFetch(`${base}/api/rooms`, {
    method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify({playerName:'Radu',shipName:'Astral Wren',dmPin:'2468'})
  });
  assert.equal(response.status, 201);
  assert.match(data.code, /^[A-Z2-9]{5}$/);
  assert.ok(data.sessionId);
  assert.equal(data.state.me.role, 'dm');
  const state = await jsonFetch(`${base}/api/rooms/${data.code}/state`, {headers:{'x-session-id':data.sessionId}});
  assert.equal(state.response.status, 200);
  assert.equal(state.data.ship.name, 'Astral Wren');
}));

test('SSE live-sync connects with query session ID and sends initial state', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})})).data;
  const controller = new AbortController();
  const response = await fetch(`${base}/api/rooms/${created.code}/events?sessionId=${encodeURIComponent(created.sessionId)}`, {signal:controller.signal});
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const reader = response.body.getReader();
  const { value } = await reader.read();
  const chunk = new TextDecoder().decode(value);
  assert.match(chunk, /event: state/);
  assert.match(chunk, new RegExp(created.code));
  controller.abort();
}));

test('crew can join, change role, and receive filtered state', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const joined = await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Ana',role:'engineer'})});
  assert.equal(joined.response.status, 200);
  assert.equal(joined.data.state.me.role, 'engineer');
  assert.equal(joined.data.state.ship.systems[0].current, undefined);
  const changed = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':joined.data.sessionId},body:JSON.stringify({type:'changeRole',payload:{role:'gunner'}})});
  assert.equal(changed.data.state.me.role, 'gunner');
}));

test('incoming damage randomly hits a live player system after shields', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})})).data;
  const before = created.state.fullState.ship.systems.reduce((n,s)=>n+s.current,0);
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmApplyDamage',payload:{damage:120,bypassShields:false}})});
  const after = (await jsonFetch(`${base}/api/rooms/${created.code}/state`,{headers:{'x-session-id':created.sessionId}})).data;
  const afterHull = after.fullState.ship.systems.reduce((n,s)=>n+s.current,0);
  assert.equal(after.ship.shields.current, 0);
  assert.equal(before - afterHull, 20);
  assert.match(after.log.at(-1).text, /random hit/i);
}));

test('gunner attack chooses a random enemy system and spends ammo', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})})).data;
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmAddEnemy',payload:{enemy:{name:'Scorpion',shields:0}}})});
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'pilotUpdate',payload:{engagementSide:'Port'}})});
  const dmState = (await jsonFetch(`${base}/api/rooms/${created.code}/state`,{headers:{'x-session-id':created.sessionId}})).data;
  const enemyId = dmState.enemies[0].id;
  const weaponId = dmState.ship.weapons.find(w=>w.mount==='Port').id;
  const joined = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Gunner',role:'gunner'})})).data;
  const result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':joined.sessionId},body:JSON.stringify({type:'fireWeapon',payload:{enemyId,weaponId,damage:10}})});
  assert.equal(result.response.status, 200);
  assert.equal(result.data.state.ship.weapons.find(w=>w.id===weaponId).ammo, 3);
  assert.match(result.data.state.log.at(-1).text, /random hit/i);
}));

test('weapon dice degrade by one per complete 25% Weapon Controls loss', () => {
  const state = defaultState();
  const weapon = state.ship.weapons[0];
  const controls = state.ship.systems.find(s=>s.name==='Weapon Controls');
  controls.current = controls.max * .5;
  assert.equal(effectiveWeapon(state.ship, weapon, state.pilot).effectiveDamage, '2d10');
  weapon.damage = '2d10';
  assert.equal(effectiveWeapon(state.ship, weapon, state.pilot).effectiveDamage, 'Disabled');
  controls.current = controls.max * .75;
  assert.equal(effectiveWeapon(state.ship, weapon, state.pilot).effectiveDamage, '1d10');
});

test('Helm integrity controls maximum speed', () => {
  const state = defaultState();
  const helm = state.ship.systems.find(s=>s.name==='Helm');
  assert.equal(maxSpeed(state.ship), 8);
  helm.current = helm.max * .5;
  assert.equal(maxSpeed(state.ship), 4);
  helm.current = 0;
  assert.equal(maxSpeed(state.ship), 0);
});

test('DM save export is rejected for regular players', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})})).data;
  const joined = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Crew',role:'lookout'})})).data;
  const result = await jsonFetch(`${base}/api/rooms/${created.code}/export`, {headers:{'x-session-id':joined.sessionId}});
  assert.equal(result.response.status, 400);
  assert.match(result.data.error, /DM access/);
}));
