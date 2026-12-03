'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  defaultState,
  hullTotals,
  applyIncomingDamage,
  setSystemHealth,
  addSystem,
  removeSystem,
  repairSystem,
  scaledWeaponDice,
  helmLimits,
  speedToHit,
  attackModifier,
  addDamageBonus,
  normalizeHeading,
  automaticAlert,
  stateForViewer,
  normalizeEnemy,
  enemyHullTotals,
  applyEnemyDamage,
  migrateSavedState
} = require('../lib/model');

test('total hull is exactly the sum of subsystem HP', () => {
  const state = defaultState('TEST1');
  assert.deepEqual(hullTotals(state.ship), { current: 240, max: 240, percentage: 100, condition: 'Operational' });
  state.ship.systems[0].current -= 10;
  assert.equal(hullTotals(state.ship).current, 230);
  assert.equal(hullTotals(state.ship).percentage, 96);
});

test('incoming damage is directed to the DM-selected system after shields', () => {
  const state = defaultState('TEST2');
  const helm = state.ship.systems.find(system => system.name === 'Helm');
  state.ship.shields.current = 5;
  const result = applyIncomingDamage(state, { amount: 17, systemId: helm.id });
  assert.equal(result.absorbed, 5);
  assert.equal(result.inflicted, 12);
  assert.equal(helm.current, 28);
  assert.equal(hullTotals(state.ship).current, 228);
  assert.equal(state.ship.systems.find(system => system.name === 'Astral Sails').current, 40);
});

test('shield bypass sends all damage to the chosen system', () => {
  const state = defaultState('TEST3');
  const controls = state.ship.systems.find(system => system.name === 'Weapon Controls');
  applyIncomingDamage(state, { amount: 20, systemId: controls.id, bypassShields: true });
  assert.equal(state.ship.shields.current, 60);
  assert.equal(controls.current, 30);
});

test('DM can edit, add, and remove systems and hull recalculates', () => {
  const state = defaultState('TEST4');
  const helm = state.ship.systems[0];
  setSystemHealth(state, helm.id, 20, 60, 'Grand Helm');
  assert.equal(hullTotals(state.ship).max, 260);
  assert.equal(hullTotals(state.ship).current, 220);
  const core = addSystem(state, { name: 'Arcane Core', current: 15, max: 30 });
  assert.equal(hullTotals(state.ship).max, 290);
  assert.equal(hullTotals(state.ship).current, 235);
  removeSystem(state, core.id);
  assert.equal(hullTotals(state.ship).max, 260);
});

test('crew receive only system percentages while DM receives exact HP', () => {
  const state = defaultState('TEST5');
  state.players.push({ id: 'p1', name: 'Crew', role: 'Engineer' });
  const player = stateForViewer(state, { clientId: 'p1', role: 'Engineer', isDM: false });
  const dm = stateForViewer(state, { clientId: 'p1', role: 'Engineer', isDM: true });
  assert.equal(player.ship.systems[0].percentage, 100);
  assert.equal('current' in player.ship.systems[0], false);
  assert.equal('max' in player.ship.systems[0], false);
  assert.equal('current' in player.ship.hull, false);
  assert.equal(dm.ship.systems[0].current, 40);
  assert.equal(dm.ship.systems[0].max, 40);
  assert.equal(dm.ship.hull.current, 240);
});

test('engineering repair spends one supply and restores up to 10 system HP', () => {
  const state = defaultState('TEST6');
  const helm = state.ship.systems[0];
  helm.current = 35;
  const before = state.ship.supplies;
  const restored = repairSystem(state, helm.id, 10);
  assert.equal(restored, 5);
  assert.equal(helm.current, 40);
  assert.equal(state.ship.supplies, before - 1);
});

test('all weapons lose one die per complete 25 percent Weapon Controls loss', () => {
  assert.equal(scaledWeaponDice('4d10+3', 100), '4d10+3');
  assert.equal(scaledWeaponDice('4d10+3', 75), '3d10+3');
  assert.equal(scaledWeaponDice('4d10+3', 50), '2d10+3');
  assert.equal(scaledWeaponDice('4d10+3', 25), '1d10+3');
  assert.equal(scaledWeaponDice('4d10+3', 0), null);
  assert.equal(scaledWeaponDice('2d10', 50), null);
});

test('enemy health and systems are independently disclosed to Lookout as percentages only', () => {
  const state = defaultState('TEST7');
  const enemy = normalizeEnemy({ name: 'Nightspider', maxHull: 120, maxShields: 30, ac: 17, weapons: [{ name: 'Beam', dice: '2d8' }] });
  enemy.disclose.hull = true;
  enemy.disclose.systems = true;
  state.enemies.push(enemy);
  const lookout = stateForViewer(state, { clientId: 'l1', role: 'Lookout', isDM: false }).enemies[0];
  const gunner = stateForViewer(state, { clientId: 'g1', role: 'Gunner', isDM: false }).enemies[0];
  assert.deepEqual(lookout.hull, { percentage: 100 });
  assert.equal(lookout.shields, 'CLASSIFIED');
  assert.equal(lookout.ac, 'CLASSIFIED');
  assert.equal(lookout.weapons, 'CLASSIFIED');
  assert.equal(lookout.systems[0].percentage, 100);
  assert.equal('current' in lookout.systems[0], false);
  assert.equal('max' in lookout.systems[0], false);
  assert.equal('hull' in gunner, false);
  assert.equal(gunner.condition, 'Pristine');
});

test('older hull saves migrate to aggregate subsystem hull', () => {
  const migrated = migrateSavedState({ ship: { hull: { current: 120, max: 240 }, shields: { current: 10, max: 20 } } }, 'MIGRA', []);
  assert.equal(hullTotals(migrated.ship).max, 240);
  assert.equal(hullTotals(migrated.ship).current, 120);
  assert.equal(migrated.ship.shields.current, 10);
});

test('speed and maneuver produce the requested cumulative to-hit modifier', () => {
  const state = defaultState('ATTACK');
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8].map(speedToHit), [3, 2, 1, 0, -1, -2, -3, -4, -5]);
  state.ship.speed = 2;
  state.ship.maneuver = 'Hold Course';
  assert.deepEqual(attackModifier(state), { speed: 2, maneuver: 'Hold Course', speedModifier: 1, maneuverModifier: 2, upgradeModifier: 0, total: 3 });
  state.ship.speed = 4;
  state.ship.maneuver = 'Evasive Action';
  assert.equal(attackModifier(state).total, -3);
  state.ship.maneuver = 'Ram';
  assert.equal(attackModifier(state).total, -1);
});

test('player upgrades add to-hit and damage while preserving reduced weapon dice', () => {
  const state = defaultState('UPGRADE');
  state.ship.upgrades.push({ id: 'u1', name: 'Arcane Focus', toHitBonus: 2, damageBonus: 4, hullBonus: 0, shieldBonus: 0 });
  state.ship.speed = 2;
  state.ship.maneuver = 'Hold Course';
  assert.equal(attackModifier(state).total, 5);
  assert.equal(addDamageBonus(scaledWeaponDice('4d10+3', 50), 4), '2d10+7');
});

test('cardinal headings replace numeric headings and imported values are converted', () => {
  assert.equal(defaultState('HEAD').ship.heading, 'N');
  assert.equal(normalizeHeading(0), 'N');
  assert.equal(normalizeHeading(45), 'NE');
  assert.equal(normalizeHeading(181), 'S');
  const migrated = migrateSavedState({ ship: { heading: 270 } }, 'HEAD2', []);
  assert.equal(migrated.ship.heading, 'W');
});

test('Helm integrity reduces maximum speed by two per complete 25 percent lost', () => {
  const state = defaultState('HELM');
  const helm = state.ship.systems.find(system => system.name === 'Helm');
  assert.equal(helmLimits(state).maxSpeed, 8);
  helm.current = 30;
  assert.equal(helmLimits(state).maxSpeed, 6);
  helm.current = 20;
  assert.equal(helmLimits(state).maxSpeed, 4);
  helm.current = 10;
  assert.equal(helmLimits(state).maxSpeed, 2);
  helm.current = 0;
  assert.equal(helmLimits(state).maxSpeed, 0);
});

test('alert changes automatically from Green to Yellow or Red', () => {
  const state = defaultState('ALERT');
  assert.equal(automaticAlert(state), 'Green');
  state.ship.shields.current = 0;
  assert.equal(automaticAlert(state), 'Yellow');
  for (const system of state.ship.systems) system.current = Math.floor(system.max / 2);
  assert.equal(hullTotals(state.ship).percentage, 50);
  assert.equal(automaticAlert(state), 'Red');
});

test('enemy total hull is derived from systems and damage strikes the selected system', () => {
  const state = defaultState('ENEMY');
  const enemy = normalizeEnemy({ name: 'Nautiloid', maxHull: 100, maxShields: 5 });
  state.enemies.push(enemy);
  const helm = enemy.systems.find(system => system.name === 'Helm');
  enemy.systemDamageTarget = helm.id;
  const before = enemyHullTotals(enemy);
  const beforeHelm = helm.current;
  const result = applyEnemyDamage(state, enemy.id, 15);
  assert.equal(result.absorbed, 5);
  assert.equal(result.systemDamage, 10);
  assert.equal(helm.current, beforeHelm - 10);
  assert.equal(enemyHullTotals(enemy).current, before.current - 10);
  const ordinary = stateForViewer(state, { clientId: 'g1', role: 'Gunner', isDM: false }).enemies[0];
  assert.equal('systems' in ordinary, false);
  const dm = stateForViewer(state, { clientId: 'dm', role: 'Captain', isDM: true }).enemies[0];
  assert.equal(dm.systems.find(system => system.id === helm.id).current, helm.current);
});
