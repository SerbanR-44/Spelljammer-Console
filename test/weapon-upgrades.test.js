'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, rooms, defaultState, migrateState, createRoom, applyAction, safeState, weaponBonuses, effectiveMaxAmmo, effectiveMaxReserve } = require('../server');

function dmRoom() {
  const { room, session } = createRoom('Test Ship', 'DM');
  return { room, session };
}

test.afterEach(() => rooms.clear());

test('each weapon has independent To Hit and damage upgrades that stack with ship upgrades', () => {
  const { room, session } = dmRoom();
  const [first, second] = room.state.ship.weapons;
  applyAction(room, session, { type: 'ship:upgrades', payload: { toHit: 2, damage: 3 } });
  applyAction(room, session, { type: 'weapon:upgrade', payload: { weaponId: first.id, toHit: 4, damage: 5 } });
  assert.deepEqual(weaponBonuses(room.state, first), {
    pilot: 5, shipToHit: 2, weaponToHit: 4, totalToHit: 11,
    shipDamage: 3, weaponDamage: 5, totalDamage: 8
  });
  assert.equal(weaponBonuses(room.state, second).weaponToHit, 0);
  assert.equal(weaponBonuses(room.state, second).weaponDamage, 0);
  assert.equal(weaponBonuses(room.state, second).totalToHit, 7);
  assert.equal(weaponBonuses(room.state, second).totalDamage, 3);
});

test('per-weapon upgrade can be changed or removed without changing overall ship upgrades', () => {
  const { room, session } = dmRoom();
  const w = room.state.ship.weapons[0];
  applyAction(room, session, { type: 'ship:upgrades', payload: { toHit: 3, damage: 6 } });
  applyAction(room, session, { type: 'weapon:upgrade', payload: { weaponId: w.id, toHit: 2, damage: 4 } });
  applyAction(room, session, { type: 'weapon:upgrade', payload: { weaponId: w.id, toHit: 0, damage: 0 } });
  assert.equal(room.state.ship.upgrades.toHit, 3);
  assert.equal(room.state.ship.upgrades.damage, 6);
  assert.equal(weaponBonuses(room.state, w).totalDamage, 6);
});

test('older saves migrate weapons with zero individual upgrades', () => {
  const old = defaultState();
  delete old.ship.weapons[0].upgrade;
  const migrated = migrateState(old);
  assert.deepEqual(migrated.ship.weapons[0].upgrade, { toHit: 0, damage: 0 });
});

test('safe state exposes effective bonus breakdown to gunner', () => {
  const state = defaultState();
  state.ship.upgrades.toHit = 1;
  state.ship.upgrades.damage = 2;
  state.ship.weapons[0].upgrade = { toHit: 3, damage: 7 };
  const safe = safeState(state, 'gunner');
  assert.equal(safe.ship.weapons[0].bonuses.weaponToHit, 3);
  assert.equal(safe.ship.weapons[0].bonuses.totalDamage, 9);
});

test('fire applies ship and selected weapon damage bonuses', () => {
  const { room, session } = dmRoom();
  const w = room.state.ship.weapons[0];
  const e = room.state.enemies[0];
  e.shields.current = 0;
  e.systems = [{ id: 'only', name: 'Only System', current: 100, max: 100, revealed: false }];
  room.state.ship.upgrades.damage = 3;
  w.upgrade.damage = 4;
  const before = e.systems[0].current;
  applyAction(room, session, { type: 'weapon:fire', payload: { weaponId: w.id, enemyId: e.id, rolledDamage: 10 } });
  assert.equal(before - e.systems[0].current, 17);
});

test('magazine and reserve remain separate and ship upgrades alter capacities', () => {
  const { room, session } = dmRoom();
  const w = room.state.ship.weapons[0];
  applyAction(room, session, { type: 'ship:upgrades', payload: { magazine: 2, reserve: 5 } });
  assert.equal(effectiveMaxAmmo(room.state, w), w.baseMaxAmmo + 2);
  assert.equal(effectiveMaxReserve(room.state, w), w.baseMaxReserve + 5);
  w.ammo = 0; w.reserve = 2;
  applyAction(room, session, { type: 'weapon:reload', payload: { weaponId: w.id } });
  assert.equal(w.ammo, 2);
  assert.equal(w.reserve, 0);
});

test('non-DM cannot edit an individual weapon upgrade', () => {
  const { room } = dmRoom();
  const w = room.state.ship.weapons[0];
  assert.throws(() => applyAction(room, { role: 'gunner', name: 'Gunner' }, { type: 'weapon:upgrade', payload: { weaponId: w.id, toHit: 99 } }), /not authorized/);
});

test('HTTP room creation returns a working five-character room code', async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/api/rooms`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shipName: 'HTTP Test', name: 'DM' }) });
    assert.equal(res.status, 201);
    const data = await res.json();
    assert.match(data.code, /^[A-Z0-9]{5}$/);
    assert.equal(data.role, 'dm');
    assert.ok(data.token);
    assert.equal(data.state.ship.weapons[0].upgrade.toHit, 0);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
