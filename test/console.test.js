'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createServer, createInitialState, createEnemy, filteredState, executeAction,
  effectiveDamage, maxSpeed, attackModifier, hullStats, selectRandomSystem
} = require('../server');

function fixture() {
  const state = createInitialState('Test Ship');
  const enemy = createEnemy('Red Scavver');
  state.enemies.push(enemy);
  state.members.push(
    { id:'dm1', name:'DM', role:'DM' },
    { id:'gun1', name:'Gunner', role:'Gunner' },
    { id:'look1', name:'Lookout', role:'Lookout' }
  );
  return { code:'ABCDE', pin:'1234', state, connections:new Set() };
}

test('Lookout receives percentage-only intelligence for only DM-selected enemy systems', () => {
  const room = fixture();
  const enemy = room.state.enemies[0];
  const first = enemy.systems[0];
  first.current = 20; first.max = 40;
  enemy.disclosures.systemIds = [first.id];
  enemy.disclosures.hull = true;
  enemy.disclosures.shields = true;
  const lookout = filteredState(room, 'Lookout', 'look1', '');
  const intel = lookout.enemies[0].intel;
  assert.equal(intel.systems[0].value, '50%');
  assert.equal(intel.systems[1].value, 'CLASSIFIED');
  assert.match(intel.hull, /^\d+%$/);
  assert.match(intel.shields, /^\d+%$/);
  assert.equal(JSON.stringify(lookout).includes('"current":20'), false);
});

test('DM can independently toggle one enemy system disclosure', () => {
  const room = fixture();
  const systemId = room.state.enemies[0].systems[2].id;
  executeAction(room, { clientId:'dm1', role:'DM', pin:'1234' }, 'toggleSystemDisclosure', { enemyId:room.state.enemies[0].id, systemId, value:true });
  assert.deepEqual(room.state.enemies[0].disclosures.systemIds, [systemId]);
});

test('Player upgrades add To Hit and flat damage to every player weapon', () => {
  const room = fixture();
  executeAction(room, { clientId:'dm1', role:'DM', pin:'1234' }, 'addUpgrade', { name:'Arcane Guidance', hullBonus:0, shieldBonus:0, toHit:2, damage:4 });
  assert.equal(attackModifier(room.state.ship), 7); // speed 0 (+3), hold course (+2), upgrade (+2)
  const dm = filteredState(room, 'DM', 'dm1', '1234');
  assert.equal(dm.ship.weapons[0].effectiveDamage, '4d10+7');
  assert.equal(dm.ship.weapons[1].effectiveDamage, '3d10+4');
});

test('Random selection chooses an operational system and skips destroyed systems', () => {
  const enemy = createEnemy('Test Target');
  enemy.systems[0].current = 0;
  assert.equal(selectRandomSystem(enemy, () => 0), enemy.systems[1]);
  assert.equal(selectRandomSystem(enemy, () => 0.999999), enemy.systems[3]);
});

test('Gunner attacks the enemy ship without selecting a system and shield overflow hits a random system', () => {
  const room = fixture();
  const weapon = room.state.ship.weapons[0];
  const enemy = room.state.enemies[0];
  const target = enemy.systems[1];
  for (const system of enemy.systems) system.current = system === target ? system.max : 0;
  enemy.shields.current = 5;
  const beforeTarget = target.current;
  executeAction(room, { clientId:'gun1', role:'Gunner', pin:'' }, 'fireWeapon', { weaponId:weapon.id, enemyId:enemy.id, damage:12 });
  assert.equal(enemy.shields.current, 0);
  assert.equal(target.current, beforeTarget - 7);
  assert.equal(weapon.ammo, weapon.magazine - 1);
  assert.match(room.state.log[0].text, new RegExp(target.name));
  assert.match(room.state.log[0].text, /random hit/i);
});

test('Incoming player damage randomly hits an operational player system', () => {
  const room = fixture();
  const target = room.state.ship.systems[2];
  for (const system of room.state.ship.systems) system.current = system === target ? system.max : 0;
  room.state.ship.shields.current = 4;
  const before = target.current;
  executeAction(room, { clientId:'dm1', role:'DM', pin:'1234' }, 'applyPlayerDamage', { damage:10, bypassShields:false });
  assert.equal(room.state.ship.shields.current, 0);
  assert.equal(target.current, before - 6);
  assert.match(room.state.log[0].text, new RegExp(target.name));
  assert.match(room.state.log[0].text, /randomly hit/i);
});

test('Weapon Controls lose one die per complete 25% integrity lost', () => {
  assert.equal(effectiveDamage('4d10+3', 100, 0), '4d10+3');
  assert.equal(effectiveDamage('4d10+3', 75, 0), '3d10+3');
  assert.equal(effectiveDamage('4d10+3', 50, 0), '2d10+3');
  assert.equal(effectiveDamage('2d10', 50, 0), 'DISABLED');
});

test('Helm integrity controls maximum speed', () => {
  const state = createInitialState();
  const helm = state.ship.systems.find(system => system.name === 'Helm');
  assert.equal(maxSpeed(state.ship), 8);
  helm.current = 45; assert.equal(maxSpeed(state.ship), 6);
  helm.current = 30; assert.equal(maxSpeed(state.ship), 4);
  helm.current = 15; assert.equal(maxSpeed(state.ship), 2);
  helm.current = 0; assert.equal(maxSpeed(state.ship), 0);
});

test('Hull is derived from the sum of ship systems and hull upgrades', () => {
  const state = createInitialState();
  const base = state.ship.systems.reduce((sum, system) => sum + system.max, 0);
  state.ship.upgrades.push({ name:'Armor', hullBonus:25, shieldBonus:0, toHit:0, damage:0 });
  assert.equal(hullStats(state.ship).max, base + 25);
});

test('HTTP server creates a room and serves the mobile app without dependencies', async () => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const health = await fetch(`http://127.0.0.1:${port}/api/health`).then(response => response.json());
    assert.equal(health.ok, true);
    const createdResponse = await fetch(`http://127.0.0.1:${port}/api/rooms`, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ name:'DM', shipName:'Astral Wren', pin:'4321' }) });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.match(created.code, /^[A-Z0-9]{5}$/);
    assert.equal(created.state.isDm, true);
    const html = await fetch(`http://127.0.0.1:${port}/`).then(response => response.text());
    assert.match(html, /Spelljammer/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
