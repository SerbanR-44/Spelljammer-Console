const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../lib/state');

function dm() { return { id: 'dm', name: 'DM', role: 'DM' }; }
function crew(role = 'Crew') { return { id: 'p', name: role, role }; }

// Baseline and migration
test('new state preserves the full ship-console baseline', () => {
  const state = S.newState();
  assert.equal(state.ship.systems.length, 5);
  assert.equal(state.ship.weapons.length, 3);
  assert.equal(state.ship.weapons[0].magazineMax, 4);
  assert.equal(state.ship.weapons[0].reserveMax, 12);
  assert.deepEqual(state.combat, { playerAdded: false, initiatives: {}, round: 1, activeId: null, lastEnemyRoll: null });
  assert.ok(Array.isArray(state.enemyPresets));
  assert.ok(Array.isArray(state.upgradeLibrary));
});

test('older weapons migrate with a valid zero To Hit default', () => {
  const state = S.normalizeState({ ship: { weapons: [{ name: 'Old Cannon', damage: '2d10' }] } });
  assert.equal(state.ship.weapons[0].toHit, 0);
  assert.equal(state.ship.weapons[0].magazineMax, 4);
  assert.equal(state.schemaVersion, 7);
});

test('numeric values are normalized without NaN', () => {
  const state = S.normalizeState({ ship: { shields: { current: 'x', max: 'x' }, weapons: [{ name: 'W', damage: '2d10', toHit: '' }] } });
  assert.ok(Number.isFinite(state.ship.weapons[0].toHit));
  assert.ok(Number.isFinite(state.ship.shields.current));
});

// AC rules
test('ship AC combines active hull, shield, ship upgrades, and evasion', () => {
  const state = S.newState();
  const ship = state.ship;
  const hull = S.getSystem(ship, 'hull');
  const shield = S.getSystem(ship, 'shield');
  hull.baseAc = 12; shield.baseAc = 2;
  hull.upgrades.push(S.sanitizeUpgrade({ name: 'Hull plating', ac: 1 }));
  shield.upgrades.push(S.sanitizeUpgrade({ name: 'Ward lens', ac: 2 }));
  ship.upgrades.push(S.sanitizeUpgrade({ name: 'Ship ward', ac: 1 }));
  ship.speed = 5; ship.maneuver = 'Evasive Action';
  assert.deepEqual(S.shipAc(ship), { total: 20, hull: 13, shield: 4, shipUpgrades: 1, evasion: 2, hullActive: true, shieldActive: true });
});

test('hull AC switches off at zero Hull Structure HP', () => {
  const ship = S.newState().ship;
  S.getSystem(ship, 'hull').baseAc = 12;
  S.getSystem(ship, 'shield').baseAc = 2;
  S.getSystem(ship, 'hull').currentHp = 0;
  const ac = S.shipAc(ship);
  assert.equal(ac.hull, 0); assert.equal(ac.hullActive, false); assert.equal(ac.shield, 2);
});

test('shield AC switches off when shield pool or shield system is zero', () => {
  const ship = S.newState().ship;
  S.getSystem(ship, 'shield').baseAc = 3;
  ship.shields.current = 0;
  assert.equal(S.shipAc(ship).shield, 0);
  ship.shields.current = 10; S.getSystem(ship, 'shield').currentHp = 0;
  assert.equal(S.shipAc(ship).shield, 0);
});

test('evasive action grants AC only at valid moving speeds', () => {
  const ship = S.newState().ship; ship.maneuver = 'Evasive Action';
  ship.speed = 0; assert.equal(S.shipAc(ship).evasion, 0);
  ship.speed = 1; assert.equal(S.shipAc(ship).evasion, 1);
  ship.speed = 4; assert.equal(S.shipAc(ship).evasion, 1);
  ship.speed = 5; assert.equal(S.shipAc(ship).evasion, 2);
  ship.speed = 8; assert.equal(S.shipAc(ship).evasion, 2);
  S.getSystem(ship, 'helm').currentHp = 0; assert.equal(S.shipAc(ship).evasion, 0);
});

// Per-weapon To Hit
test('player weapon To Hit stacks base, weapon, ship, system, and Pilot modifiers', () => {
  const ship = S.newState().ship; const w = ship.weapons[0];
  w.toHit = 4; w.upgrades.push(S.sanitizeUpgrade({ name: 'Sight', toHit: 2 }));
  ship.upgrades.push(S.sanitizeUpgrade({ name: 'Fleet targeting', toHit: 1 }));
  S.getSystem(ship, 'weapons').upgrades.push(S.sanitizeUpgrade({ name: 'Fire control', toHit: 3 }));
  ship.speed = 2; ship.maneuver = 'Standard Turn';
  const result = S.weaponToHit(ship, w);
  assert.deepEqual(result, { total: 12, base: 4, weaponUpgrade: 2, shipUpgrade: 1, systemUpgrade: 3, pilot: 2 });
});

test('every enemy weapon has an independent To Hit value', () => {
  const a = S.sanitizeWeapon({ name: 'A', damage: '2d10', toHit: 3 }, true);
  const b = S.sanitizeWeapon({ name: 'B', damage: '1d8', toHit: 7 }, true);
  a.upgrades.push(S.sanitizeUpgrade({ name: 'Scope', toHit: 2 }));
  assert.equal(S.enemyWeaponToHit(a), 5);
  assert.equal(S.enemyWeaponToHit(b), 7);
});

test('combat tracker exposes effective enemy weapon To Hit', () => {
  const state = S.newState();
  const enemy = S.sanitizeEnemy({ name: 'Corsair', weapons: [{ name: 'Ram', damage: '3d10', toHit: 6 }] });
  state.enemies.push(enemy);
  assert.equal(S.combatView(state).rows[0].weapons[0].effectiveToHit, 6);
});

// Initiative
test('one roll operation assigns a d20 initiative to every enemy', () => {
  const state = S.newState();
  state.enemies = [S.sanitizeEnemy({ name: 'A' }), S.sanitizeEnemy({ name: 'B' }), S.sanitizeEnemy({ name: 'C' })];
  const rolls = S.rollEnemyInitiatives(state);
  assert.equal(rolls.length, 3);
  for (const enemy of state.enemies) assert.ok(state.combat.initiatives[enemy.id] >= 1 && state.combat.initiatives[enemy.id] <= 20);
  assert.equal(state.combat.lastEnemyRoll.rolls.length, 3);
});

test('enemy initiative roll preserves manually entered player initiative', () => {
  const state = S.newState(); state.enemies = [S.sanitizeEnemy({ name: 'A' })];
  state.combat.playerAdded = true; state.combat.initiatives['player-ship'] = 18;
  S.rollEnemyInitiatives(state);
  assert.equal(state.combat.initiatives['player-ship'], 18);
});

test('combat rows sort descending and retain all ships', () => {
  const state = S.newState(); state.enemies = [S.sanitizeEnemy({ name: 'Low' }), S.sanitizeEnemy({ name: 'High' })];
  state.combat.playerAdded = true;
  state.combat.initiatives[state.enemies[0].id] = 4; state.combat.initiatives[state.enemies[1].id] = 19; state.combat.initiatives['player-ship'] = 12;
  assert.deepEqual(S.combatView(state).rows.map(x => x.name), ['High', state.ship.name, 'Low']);
});

// Systems, damage, ammunition, privacy
test('weapon damage dice lose one die per 25 percent Weapon Controls loss', () => {
  const ship = S.newState().ship; const w = ship.weapons[0]; const controls = S.getSystem(ship, 'weapons');
  controls.currentHp = controls.maxHp * .75; assert.equal(S.scaledDamage(ship, w), '3d10+3');
  controls.currentHp = controls.maxHp * .5; assert.equal(S.scaledDamage(ship, w), '2d10+3');
  controls.currentHp = 0; assert.equal(S.scaledDamage(ship, w), 'Cannot fire');
});

test('incoming damage depletes shields then damages one random living system', () => {
  const state = S.newState(); state.ship.shields.current = 5;
  const before = state.ship.systems.reduce((n,s)=>n+s.currentHp,0);
  const result = S.applyPlayerDamage(state.ship, 12);
  const after = state.ship.systems.reduce((n,s)=>n+s.currentHp,0);
  assert.equal(result.absorbed, 5); assert.equal(before - after, 7); assert.ok(result.systemName);
});

test('non-DM receives no combat tracker or preset library', () => {
  const state = S.newState(); state.enemies.push(S.sanitizeEnemy({ name: 'Hidden' }));
  const view = S.publicState(state, crew('Gunner'));
  assert.equal(view.combat, undefined); assert.equal(view.enemyPresets, undefined); assert.equal(view.upgradeLibrary, undefined);
});

test('Lookout receives percentages only when each category is disclosed', () => {
  const state = S.newState(); const e = S.sanitizeEnemy({ name: 'Scout' }); state.enemies.push(e);
  let view = S.publicState(state, crew('Lookout')).enemies[0];
  assert.equal(view.hullPercent, null); assert.equal(view.shieldPercent, null); assert.equal(view.weapons, null);
  e.reveal.hull = true; e.reveal.weapons = true; e.reveal.systems[e.systems[0].id] = true;
  view = S.publicState(state, crew('Lookout')).enemies[0];
  assert.equal(typeof view.hullPercent, 'number'); assert.equal(typeof view.weapons[0].toHit, 'number'); assert.equal(typeof view.systems[0].percent, 'number');
  assert.equal('currentHp' in view.systems[0], false);
});

test('DM receives complete combat tracker stats and exact HP', () => {
  const state = S.newState(); state.enemies.push(S.sanitizeEnemy({ name: 'Warship' }));
  const view = S.publicState(state, dm());
  assert.equal(view.combat.rows.length, 1); assert.ok(view.enemies[0].hull.max > 0); assert.ok(view.enemies[0].systems[0].currentHp > 0);
});

// Front-end quick-entry contract
test('all generated numeric fields use the shared quick-entry class and defaults', () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  assert.match(source, /class=\"numeric-input\"/);
  assert.match(source, /event\.target\.select\(\)/);
  assert.match(source, /data-allow-blank/);
  assert.match(source, /data-default/);
  assert.match(source, /Numeric value was adjusted to its valid range/);
});

test('combat initiative uses blank placeholder behavior', () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  assert.match(source, /placeholder:'—',allowBlank:true/);
});

test('Helm maximum speed drops by two at each 25 percent threshold', () => {
  const ship = S.newState().ship; const helm = S.getSystem(ship, 'helm');
  helm.currentHp = 25; assert.equal(S.helmMaxSpeed(ship), 8);
  helm.currentHp = 18.75; assert.equal(S.helmMaxSpeed(ship), 6);
  helm.currentHp = 12.5; assert.equal(S.helmMaxSpeed(ship), 4);
  helm.currentHp = 6.25; assert.equal(S.helmMaxSpeed(ship), 2);
  helm.currentHp = 0; assert.equal(S.helmMaxSpeed(ship), 0);
});

test('depleted shields set Yellow alert while hull remains above half', () => {
  const ship = S.newState().ship; ship.shields.current = 0;
  assert.equal(S.shipAlert(ship), 'Yellow');
});

test('half hull or lower sets Red alert', () => {
  const ship = S.newState().ship; ship.shields.current = ship.shields.max;
  for (const system of ship.systems) system.currentHp = system.maxHp / 2;
  assert.equal(S.shipAlert(ship), 'Red');
});

test('condition labels cover operational through destroyed', () => {
  assert.equal(S.conditionLabel(100, 100), 'Operational');
  assert.equal(S.conditionLabel(70, 100), 'Scarred');
  assert.equal(S.conditionLabel(50, 100), 'Damaged');
  assert.equal(S.conditionLabel(20, 100), 'Critical');
  assert.equal(S.conditionLabel(0, 100), 'Destroyed');
});

test('invalid damage dice use a safe weapon default', () => {
  const weapon = S.sanitizeWeapon({ name: 'Broken', damage: 'not dice' }, false);
  assert.equal(weapon.damage, '2d10');
});

test('system HP upgrades increase effective maximum HP', () => {
  const sys = S.getSystem(S.newState().ship, 'hull');
  sys.upgrades.push(S.sanitizeUpgrade({ name: 'Bracing', hp: 15 }));
  assert.equal(S.effectiveSystemMax(sys), 75);
});

test('enemy hull is the sum of its system HP', () => {
  const enemy = S.sanitizeEnemy({ name: 'Sum', systems: [{ name:'A', currentHp:4, maxHp:10 }, { name:'B', currentHp:7, maxHp:20 }] });
  assert.deepEqual(S.enemyHull(enemy), { current:11, max:30 });
});

test('blank upgrade bonuses normalize to zero', () => {
  const upgrade = S.sanitizeUpgrade({ name:'Blank', hp:'', ac:null, toHit:undefined });
  assert.equal(upgrade.hp, 0); assert.equal(upgrade.ac, 0); assert.equal(upgrade.toHit, 0);
});

test('player Combat Tracker row carries the calculated AC object', () => {
  const state = S.newState(); state.combat.playerAdded = true;
  const player = S.combatView(state).rows.find(x => x.id === 'player-ship');
  assert.equal(player.ac.total, 14); assert.equal(player.kind, 'player');
});

test('crew system payload omits exact HP', () => {
  const sys = S.publicState(S.newState(), crew('Crew')).ship.systems[0];
  assert.equal('currentHp' in sys, false); assert.equal(typeof sys.integrity, 'number');
});

test('hidden Lookout categories do not leak exact enemy values', () => {
  const state = S.newState(); state.enemies.push(S.sanitizeEnemy({ name:'Secret', ac:21, shields:{current:9,max:20} }));
  const enemy = S.publicState(state, crew('Lookout')).enemies[0];
  assert.equal(enemy.ac, null); assert.equal(enemy.shieldPercent, null); assert.equal('shields' in enemy, false);
});

test('new player weapons retain four loaded and twelve reserve rounds', () => {
  const weapon = S.sanitizeWeapon({ name:'New', damage:'1d10' }, false);
  assert.equal(weapon.magazine, 4); assert.equal(weapon.reserve, 12);
});

test('enemy presets survive state normalization', () => {
  const state = S.normalizeState({ enemyPresets:[{ name:'Saved Ship', weapons:[{name:'Gun',damage:'1d10',toHit:4}] }] });
  assert.equal(state.enemyPresets[0].name, 'Saved Ship'); assert.equal(state.enemyPresets[0].weapons[0].toHit, 4);
});
