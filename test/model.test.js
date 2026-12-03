'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CARDINAL_HEADINGS, defaultState, createEnemy, viewFor, applyAction, effectiveWeapon,
  helmMaxSpeed, alertLevel, shipHull
} = require('../src/model');

const actor = (role = 'DM', name = 'Tester') => ({ role, name });

function stateWithEnemy() {
  const state = defaultState('Test Ship');
  const enemy = createEnemy({
    name: 'Red Manta', shields: { current: 20, max: 80 }, ac: 17,
    systems: [
      { name: 'Helm', current: 30, max: 40 },
      { name: 'Weapon Controls', current: 10, max: 40 },
      { name: 'Hull Structure', current: 50, max: 100 }
    ],
    weapons: [{ name: 'Void Cannon', damage: '3d12+2', mount: 'Front', range: 10, ammo: 2, maxAmmo: 2 }],
    disclosures: { hull: true, shields: true, ac: true, weapons: true, systems: true }
  });
  state.enemies.push(enemy);
  return { state, enemy };
}

test('Pilot headings are cardinal and intercardinal points', () => {
  assert.deepEqual(CARDINAL_HEADINGS, ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);
  let state = defaultState();
  state = applyAction(state, actor('Pilot'), 'pilotUpdate', { heading: 'SW' });
  assert.equal(state.playerShip.pilot.heading, 'SW');
  assert.throws(() => applyAction(state, actor('Pilot'), 'pilotUpdate', { heading: '270' }), /cardinal/);
});

test('Lookout receives percentage-only enemy Hull, Shields, and Systems', () => {
  const { state } = stateWithEnemy();
  const lookout = viewFor(state, 'Lookout', 'Lia');
  const enemy = lookout.enemies[0];
  assert.equal(enemy.disclosed.hullPercent, 50);
  assert.equal(enemy.disclosed.shieldPercent, 25);
  assert.deepEqual(enemy.disclosed.systems.map(s => s.percent), [75, 25, 50]);
  const serialized = JSON.stringify(enemy);
  assert.equal(serialized.includes('"current"'), false);
  assert.equal(serialized.includes('"max"'), false);
  assert.equal(serialized.includes('shields'), true);
});

test('unrevealed enemy telemetry is absent rather than only hidden in the interface', () => {
  const { state, enemy } = stateWithEnemy();
  enemy.disclosures = { hull: false, shields: false, ac: false, weapons: false, systems: false };
  const lookout = viewFor(state, 'Lookout', 'Lia').enemies[0];
  assert.deepEqual(lookout.disclosed, {});
  assert.equal(JSON.stringify(lookout).includes('Void Cannon'), false);
  assert.equal(JSON.stringify(lookout).includes('17'), false);
});

test('non-Lookout roles receive enemy condition estimates only', () => {
  const { state } = stateWithEnemy();
  const gunnerEnemy = viewFor(state, 'Gunner', 'Gus').enemies[0];
  assert.equal(gunnerEnemy.condition, 'Damaged');
  assert.equal('disclosed' in gunnerEnemy, false);
  assert.equal(JSON.stringify(gunnerEnemy).includes('Void Cannon'), false);
});

test('player upgrade To Hit and damage bonuses apply to every weapon', () => {
  let state = defaultState();
  state.playerShip.pilot.speed = 3;
  state.playerShip.pilot.maneuver = 'Ram';
  state = applyAction(state, actor(), 'addPlayerUpgrade', { name: 'War Matrix', toHitBonus: 2, damageBonus: 4, hullBonus: 0, shieldBonus: 0 });
  for (const weapon of state.playerShip.weapons) {
    const result = effectiveWeapon(state.playerShip, weapon);
    assert.equal(result.toHit, 2);
    const baseModifier = Number((weapon.damage.match(/([+-]\d+)$/) || [0, 0])[1]);
    assert.ok(result.damage.endsWith(baseModifier + 4 > 0 ? `+${baseModifier + 4}` : String(baseModifier + 4)) || baseModifier + 4 === 0);
  }
  assert.equal(state.playerShip.upgrades[0].toHitBonus, 2);
  assert.equal(state.playerShip.upgrades[0].damageBonus, 4);
});

test('Weapon Controls removes one damage die per complete 25% lost and keeps modifiers', () => {
  const state = defaultState();
  const control = state.playerShip.systems.find(s => s.name === 'Weapon Controls');
  const weapon = state.playerShip.weapons[0];
  control.current = control.max * .5;
  assert.equal(effectiveWeapon(state.playerShip, weapon).damage, '2d10+3');
  control.current = control.max * .25;
  assert.equal(effectiveWeapon(state.playerShip, weapon).damage, '1d10+3');
  control.current = 0;
  assert.equal(effectiveWeapon(state.playerShip, weapon).damage, 'DISABLED');
});

test('Helm integrity restricts maximum speed by two per 25%', () => {
  const state = defaultState();
  const helm = state.playerShip.systems.find(s => s.name === 'Helm');
  assert.equal(helmMaxSpeed(state.playerShip), 8);
  helm.current = helm.max * .75; assert.equal(helmMaxSpeed(state.playerShip), 6);
  helm.current = helm.max * .5; assert.equal(helmMaxSpeed(state.playerShip), 4);
  helm.current = helm.max * .25; assert.equal(helmMaxSpeed(state.playerShip), 2);
  helm.current = 0; assert.equal(helmMaxSpeed(state.playerShip), 0);
});

test('Engineer repair spends one supply and restores ten system HP', () => {
  let state = defaultState();
  const system = state.playerShip.systems[0];
  system.current -= 20;
  const supplies = state.playerShip.supplies;
  state = applyAction(state, actor('Engineer'), 'repairSystem', { systemId: system.id });
  const repaired = state.playerShip.systems.find(s => s.id === system.id);
  assert.equal(repaired.current, system.max - 10);
  assert.equal(state.playerShip.supplies, supplies - 1);
});

test('total Hull is the sum of ship system HP and selected systems receive damage', () => {
  let state = defaultState();
  const target = state.playerShip.systems[1];
  state.playerShip.shields.current = 0;
  const before = shipHull(state.playerShip).current;
  state = applyAction(state, actor(), 'damagePlayer', { amount: 13, systemId: target.id, bypassShields: true });
  assert.equal(state.playerShip.systems.find(s => s.id === target.id).current, target.current - 13);
  assert.equal(shipHull(state.playerShip).current, before - 13);
});

test('automatic alert changes Yellow at zero shields and Red at half Hull', () => {
  const state = defaultState();
  assert.equal(alertLevel(state.playerShip), 'GREEN');
  state.playerShip.shields.current = 0;
  assert.equal(alertLevel(state.playerShip), 'YELLOW');
  for (const system of state.playerShip.systems) system.current = system.max / 2;
  assert.equal(alertLevel(state.playerShip), 'RED');
});

test('DM can independently reveal enemy systems', () => {
  let { state, enemy } = stateWithEnemy();
  enemy.disclosures.systems = false;
  state = applyAction(state, actor(), 'toggleEnemyDisclosure', { id: enemy.id, field: 'systems', value: true });
  assert.equal(viewFor(state, 'Lookout', 'Lia').enemies[0].disclosed.systems.length, 3);
});

test('Created Ships make independent encounter copies', () => {
  let { state, enemy } = stateWithEnemy();
  state = applyAction(state, actor(), 'saveEnemyTemplate', { enemyId: enemy.id, name: 'Manta Template' });
  const templateId = state.createdShips[0].id;
  state = applyAction(state, actor(), 'addTemplateToEncounter', { templateId });
  assert.equal(state.enemies.length, 2);
  assert.notEqual(state.enemies[0].id, state.enemies[1].id);
  assert.notEqual(state.enemies[0].systems[0].id, state.enemies[1].systems[0].id);
});

test('authorization blocks players from DM mutations', () => {
  const state = defaultState();
  assert.throws(() => applyAction(state, actor('Lookout'), 'addPlayerUpgrade', { toHitBonus: 99 }), /not authorized/);
  assert.throws(() => applyAction(state, actor('Gunner'), 'toggleEnemyDisclosure', {}), /not authorized/);
});
