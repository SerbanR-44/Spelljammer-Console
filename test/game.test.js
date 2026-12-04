'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const game = require('../game');

function state() { return game.defaultState('Test Ship'); }

test('every weapon exposes an effective maximum ammunition value', () => {
  const s = state();
  const view = game.playerShipView(s, false);
  assert.equal(view.weapons[0].maxAmmo, 6);
  assert.equal(view.weapons[0].ammo, 6);
});

test('maximum-ammo upgrade increases capacity on every player weapon', () => {
  const s = state();
  game.addUpgrade(s.ship, { name: 'Expanded Magazine Racks', maxAmmo: 3 });
  game.updateDerived(s);
  const view = game.playerShipView(s, true);
  assert.deepEqual(view.weapons.map(weapon => weapon.maxAmmo), [9, 7, 7]);
  assert.deepEqual(view.weapons.map(weapon => weapon.ammo), [6, 4, 4], 'installing capacity does not create ammunition');
  assert.equal(view.upgradeTotals.maxAmmo, 3);
});

test('Gunner reload fills the upgraded maximum ammunition capacity', () => {
  const s = state();
  game.addUpgrade(s.ship, { name: 'Ammo Feed', maxAmmo: 2 });
  s.ship.weapons[0].ammo = 0;
  game.reloadWeapon(s.ship, s.ship.weapons[0].id);
  assert.equal(s.ship.weapons[0].ammo, 8);
});

test('removing ammo upgrade clamps current ammo to the reduced capacity', () => {
  const s = state();
  const upgrade = game.addUpgrade(s.ship, { name: 'Ammo Feed', maxAmmo: 4 });
  game.reloadWeapon(s.ship, s.ship.weapons[0].id);
  assert.equal(s.ship.weapons[0].ammo, 10);
  game.removeUpgrade(s.ship, upgrade.id);
  assert.equal(s.ship.weapons[0].ammo, 6);
  assert.equal(game.effectiveMaxAmmo(s.ship, s.ship.weapons[0]), 6);
});

test('random incoming damage selects an operational player system after shields', () => {
  const s = state();
  s.ship.shields.current = 5;
  const target = s.ship.systems[1];
  const result = game.applyDamageToShip(s.ship, 15, { random: () => 0.26 });
  assert.equal(result.shield, 5);
  assert.equal(result.system, 10);
  assert.equal(result.systemName, target.name);
  assert.equal(target.current, 50);
});

test('destroyed systems are excluded from random damage selection', () => {
  const s = state();
  s.ship.shields.current = 0;
  s.ship.systems[0].current = 0;
  const result = game.applyDamageToShip(s.ship, 5, { random: () => 0 });
  assert.equal(result.systemName, s.ship.systems[1].name);
});

test('weapon control integrity removes one damage die per full 25 percent lost', () => {
  const s = state();
  const control = s.ship.systems.find(system => system.name === 'Weapon Controls');
  const weapon = s.ship.weapons[1];
  control.current = 45;
  assert.equal(game.effectiveDamage(s.ship, weapon).notation, '3d10+2');
  control.current = 30;
  assert.equal(game.effectiveDamage(s.ship, weapon).notation, '2d10+2');
  control.current = 15;
  assert.equal(game.effectiveDamage(s.ship, weapon).notation, '1d10+2');
  control.current = 0;
  assert.equal(game.effectiveDamage(s.ship, weapon).disabled, true);
});

test('Engineer repair hull spends one supply and restores ten HP', () => {
  const s = state();
  s.ship.systems[0].current -= 18;
  const supplies = s.ship.repairSupplies;
  const result = game.repairHull(s.ship, 10);
  assert.equal(result.repaired, 10);
  assert.equal(s.ship.repairSupplies, supplies - 1);
  assert.equal(s.ship.systems[0].current, 52);
});

test('players see percentages while DM sees exact player system HP', () => {
  const s = state();
  const player = { id: 'p1', role: 'engineer' };
  const playerView = game.publicState(s, player, false);
  const dmView = game.publicState(s, player, true);
  assert.equal(playerView.ship.systems[0].current, undefined);
  assert.equal(typeof playerView.ship.systems[0].percent, 'number');
  assert.equal(dmView.ship.systems[0].current, 60);
});

test('Lookout receives only individually revealed enemy system percentages', () => {
  const s = state();
  const enemy = game.normalizeEnemy({ name: 'Raider', shields: { current: 20, max: 40 }, systems: [{ id: 'e1', name: 'Helm', current: 20, max: 40 }, { id: 'e2', name: 'Weapons', current: 40, max: 40 }], reveal: { hull: true, systemIds: ['e1'] } });
  s.enemies.push(enemy);
  const view = game.publicState(s, { id: 'p', role: 'lookout' }, false).enemies[0];
  assert.equal(view.hull.percent, 75);
  assert.equal(view.systems[0].percent, 50);
  assert.equal(view.systems[0].current, undefined);
  assert.equal(view.systems[1].classified, true);
});

test('Engineer layout keeps the systems area visible and responsive', () => {
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  assert.match(css, /\.engineer-layout\{display:grid/);
  assert.match(css, /\.engineer-systems\{min-height:320px;overflow:visible\}/);
  assert.match(css, /@media\(max-width:1000px\)[\s\S]*\.engineer-layout\{grid-template-columns:1fr\}/);
  assert.match(app, /Engineering — Ship Systems/);
  assert.match(app, /ship\.systems\.map/);
});

test('save normalization preserves base and upgraded ammunition fields', () => {
  const s = state();
  game.addUpgrade(s.ship, { name: 'Magazine', maxAmmo: 2 });
  const copy = game.clone(s);
  game.normalizeState(copy);
  assert.equal(copy.ship.weapons[0].baseMaxAmmo, 6);
  assert.equal(copy.ship.upgrades[0].maxAmmo, 2);
  assert.equal(game.effectiveMaxAmmo(copy.ship, copy.ship.weapons[0]), 8);
});
