'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer, rooms } = require('../server');

let server;
let base;

test.before(async () => {
  server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise(resolve => server.close(resolve));
  rooms.clear();
});

async function request(path, options = {}) {
  const response = await fetch(`${base}${path}`, { headers: { 'content-type': 'application/json' }, ...options });
  const data = await response.json();
  return { response, data };
}

test('live API enforces DM damage control and player subsystem privacy', async () => {
  const created = await request('/api/rooms', { method: 'POST', body: JSON.stringify({ name: 'DM', shipName: 'Test Ship', pin: '2468' }) });
  assert.equal(created.response.status, 201);
  const { roomCode, clientId: dmId, pin } = created.data;
  const joined = await request(`/api/rooms/${roomCode}/join`, { method: 'POST', body: JSON.stringify({ name: 'Engineer', role: 'Engineer' }) });
  assert.equal(joined.response.status, 201);
  const playerId = joined.data.clientId;

  const dmState = await request(`/api/rooms/${roomCode}/state?clientId=${dmId}&pin=${pin}`);
  const helm = dmState.data.ship.systems.find(system => system.name === 'Helm');
  assert.equal(helm.current, 40);

  const selected = await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: dmId, pin, type: 'dm.setDamageTarget', payload: { systemId: helm.id } }) });
  assert.equal(selected.response.status, 200);
  const damaged = await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: dmId, pin, type: 'dm.applyDamage', payload: { amount: 15, systemId: helm.id, bypassShields: true } }) });
  assert.equal(damaged.response.status, 200);
  assert.equal(damaged.data.hull.current, 225);

  const playerState = await request(`/api/rooms/${roomCode}/state?clientId=${playerId}`);
  const playerHelm = playerState.data.ship.systems.find(system => system.name === 'Helm');
  assert.equal(playerHelm.percentage, 63);
  assert.equal('current' in playerHelm, false);
  assert.equal('max' in playerHelm, false);
  assert.deepEqual(playerState.data.ship.hull, { percentage: 94, condition: 'Operational' });

  const forbidden = await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: playerId, type: 'dm.setSystem', payload: { systemId: helm.id, current: 40 } }) });
  assert.equal(forbidden.response.status, 400);
  assert.match(forbidden.data.error, /DM permission/);
});

test('engineer repairs damaged subsystem through server authorization', async () => {
  const created = await request('/api/rooms', { method: 'POST', body: JSON.stringify({ name: 'DM2', shipName: 'Repair Ship', pin: '1357' }) });
  const { roomCode, clientId: dmId, pin } = created.data;
  const joined = await request(`/api/rooms/${roomCode}/join`, { method: 'POST', body: JSON.stringify({ name: 'Fixer', role: 'Engineer' }) });
  const dmState = await request(`/api/rooms/${roomCode}/state?clientId=${dmId}&pin=${pin}`);
  const sails = dmState.data.ship.systems.find(system => system.name === 'Astral Sails');
  await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: dmId, pin, type: 'dm.applyDamage', payload: { amount: 20, systemId: sails.id, bypassShields: true } }) });
  const repair = await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: joined.data.clientId, type: 'engineer.repairSystem', payload: { systemId: sails.id } }) });
  assert.equal(repair.response.status, 200);
  assert.equal('current' in repair.data.hull, false);
  assert.equal('max' in repair.data.hull, false);
  assert.equal(repair.data.hull.percentage, 96);
  const after = await request(`/api/rooms/${roomCode}/state?clientId=${dmId}&pin=${pin}`);
  assert.equal(after.data.ship.systems.find(system => system.id === sails.id).current, 30);
  assert.equal(after.data.ship.supplies, 11);
});

test('live API enforces Helm speed options, attack modifiers, automatic alerts, and enemy systems', async () => {
  const created = await request('/api/rooms', { method: 'POST', body: JSON.stringify({ name: 'DM3', shipName: 'Combat Ship', pin: '9876' }) });
  const { roomCode, clientId: dmId, pin } = created.data;
  const pilot = await request(`/api/rooms/${roomCode}/join`, { method: 'POST', body: JSON.stringify({ name: 'Pilot', role: 'Pilot' }) });

  let pilotAction = await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: pilot.data.clientId, type: 'ship.pilot', payload: { heading: 'N', speed: 4, maneuver: 'Evasive Action', engagementSide: 'Front' } }) });
  assert.equal(pilotAction.response.status, 200);
  let pilotState = await request(`/api/rooms/${roomCode}/state?clientId=${pilot.data.clientId}`);
  assert.equal(pilotState.data.ship.attackModifier.total, -3);
  assert.equal(pilotState.data.ship.weapons[0].toHit, -3);

  let dmState = await request(`/api/rooms/${roomCode}/state?clientId=${dmId}&pin=${pin}`);
  const helm = dmState.data.ship.systems.find(system => system.name === 'Helm');
  await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: dmId, pin, type: 'dm.setSystem', payload: { systemId: helm.id, current: 20 } }) });
  pilotState = await request(`/api/rooms/${roomCode}/state?clientId=${pilot.data.clientId}`);
  assert.equal(pilotState.data.ship.limits.maxSpeed, 4);
  pilotAction = await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: pilot.data.clientId, type: 'ship.pilot', payload: { heading: 'N', speed: 5, maneuver: 'Hold Course', engagementSide: 'Front' } }) });
  assert.equal(pilotAction.response.status, 400);
  assert.match(pilotAction.data.error, /Helm integrity limits speed/);

  await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: dmId, pin, type: 'dm.setResources', payload: { shieldCurrent: 0 } }) });
  dmState = await request(`/api/rooms/${roomCode}/state?clientId=${dmId}&pin=${pin}`);
  assert.equal(dmState.data.alert, 'Yellow');

  await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: dmId, pin, type: 'dm.addEnemy', payload: { name: 'Enemy Test', maxHull: 120, maxShields: 0 } }) });
  dmState = await request(`/api/rooms/${roomCode}/state?clientId=${dmId}&pin=${pin}`);
  const enemy = dmState.data.enemies.find(item => item.name === 'Enemy Test');
  assert.equal(enemy.systems.length, 5);
  const targetSystem = enemy.systems[0];
  await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: dmId, pin, type: 'dm.enemySetDamageTarget', payload: { enemyId: enemy.id, systemId: targetSystem.id } }) });
  await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: dmId, pin, type: 'dm.enemySetSystem', payload: { enemyId: enemy.id, systemId: targetSystem.id, current: 1, max: 30 } }) });
  dmState = await request(`/api/rooms/${roomCode}/state?clientId=${dmId}&pin=${pin}`);
  const updatedEnemy = dmState.data.enemies.find(item => item.id === enemy.id);
  assert.equal(updatedEnemy.systemDamageTarget, targetSystem.id);
  assert.equal(updatedEnemy.systems.find(item => item.id === targetSystem.id).current, 1);
});

test('live API keeps exact enemy HP DM-only and applies player upgrade bonuses', async () => {
  const created = await request('/api/rooms', { method: 'POST', body: JSON.stringify({ name: 'DM4', shipName: 'Intel Ship', pin: '1122' }) });
  const { roomCode, clientId: dmId, pin } = created.data;
  const lookout = await request(`/api/rooms/${roomCode}/join`, { method: 'POST', body: JSON.stringify({ name: 'Scout', role: 'Lookout' }) });

  await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: dmId, pin, type: 'dm.addUpgrade', payload: { name: 'Arcane Focus', toHitBonus: 2, damageBonus: 3, hullBonus: 0, shieldBonus: 0 } }) });
  await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: dmId, pin, type: 'dm.addEnemy', payload: { name: 'Hidden Systems', maxHull: 100, maxShields: 20 } }) });
  let dmState = await request(`/api/rooms/${roomCode}/state?clientId=${dmId}&pin=${pin}`);
  const enemy = dmState.data.enemies.find(item => item.name === 'Hidden Systems');
  for (const field of ['hull', 'shields', 'systems']) {
    const toggled = await request(`/api/rooms/${roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: dmId, pin, type: 'dm.toggleDisclosure', payload: { enemyId: enemy.id, field, value: true } }) });
    assert.equal(toggled.response.status, 200);
  }

  const lookoutState = await request(`/api/rooms/${roomCode}/state?clientId=${lookout.data.clientId}`);
  const intel = lookoutState.data.enemies.find(item => item.id === enemy.id);
  assert.deepEqual(intel.hull, { percentage: 100 });
  assert.deepEqual(intel.shields, { percentage: 100 });
  assert.equal('current' in intel.systems[0], false);
  assert.equal('max' in intel.systems[0], false);
  assert.equal(lookoutState.data.ship.attackModifier.upgradeModifier, 2);
  assert.equal(lookoutState.data.ship.weapons[0].effectiveDice, '4d10+6');
});
