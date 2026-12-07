const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../lib/state');
const { handleAction } = require('../server');

function setup() {
  return { room: { code: 'TEST', state: S.newState(), players: new Map() }, dm: { id: 'dm', name: 'DM', role: 'DM' }, gunner: { id: 'g', name: 'Gunner', role: 'Gunner' }, crew: { id: 'c', name: 'Crew', role: 'Crew' } };
}

test('DM can add enemy weapons with independent To Hit values', () => {
  const { room, dm } = setup();
  handleAction(room, dm, 'dm:addEnemy', { enemy: { name: 'Raider', weapons: [] } });
  const id = room.state.enemies[0].id;
  handleAction(room, dm, 'dm:addEnemyWeapon', { enemyId: id, weapon: { name: 'Bombard', damage: '4d10', toHit: 8, mount: 'Front' } });
  assert.equal(room.state.enemies[0].weapons[0].toHit, 8);
  assert.equal(S.combatView(room.state).rows[0].weapons[0].effectiveToHit, 8);
});

test('DM can update a player weapon base To Hit without losing ammunition', () => {
  const { room, dm } = setup(); const w = room.state.ship.weapons[0];
  w.magazine = 2; w.reserve = 9;
  handleAction(room, dm, 'dm:updatePlayerWeapon', { weaponId: w.id, weapon: { ...w, toHit: 5 } });
  const updated = room.state.ship.weapons[0];
  assert.equal(updated.toHit, 5); assert.equal(updated.magazine, 2); assert.equal(updated.reserve, 9);
});

test('one combat action rolls initiative for every enemy and not the player', () => {
  const { room, dm } = setup();
  handleAction(room, dm, 'dm:addEnemy', { enemy: { name: 'One' } });
  handleAction(room, dm, 'dm:addEnemy', { enemy: { name: 'Two' } });
  handleAction(room, dm, 'combat:addPlayer');
  handleAction(room, dm, 'combat:setInitiative', { id: 'player-ship', value: 14 });
  handleAction(room, dm, 'combat:rollEnemyInitiatives');
  assert.equal(room.state.combat.initiatives['player-ship'], 14);
  assert.equal(room.state.combat.lastEnemyRoll.rolls.length, 2);
});

test('crew cannot mutate DM combat tracker', () => {
  const { room, crew } = setup();
  assert.throws(() => handleAction(room, crew, 'combat:rollEnemyInitiatives'), /Only the DM/);
  assert.throws(() => handleAction(room, crew, 'combat:addPlayer'), /Only the DM/);
});

test('crew cannot add an enemy before authorization check', () => {
  const { room, crew } = setup();
  assert.throws(() => handleAction(room, crew, 'dm:addEnemy', { enemy: { name: 'Injected' } }), /Only the DM/);
  assert.equal(room.state.enemies.length, 0);
});

test('initiative can remain blank and is removed from tracker state', () => {
  const { room, dm } = setup(); room.state.combat.initiatives.x = 1;
  handleAction(room, dm, 'combat:setInitiative', { id: 'x', value: '' });
  assert.equal(room.state.combat.initiatives.x, undefined);
});

test('Gunner firing consumes ammunition and applies reported damage', () => {
  const { room, dm, gunner } = setup();
  handleAction(room, dm, 'dm:addEnemy', { enemy: { name: 'Target', shields: { current: 0, max: 0 } } });
  const w = room.state.ship.weapons[0]; const enemy = room.state.enemies[0]; const before = S.enemyHull(enemy).current;
  handleAction(room, gunner, 'gunner:fire', { weaponId: w.id, enemyId: enemy.id, damage: 6 });
  assert.equal(w.magazine, 3); assert.equal(before - S.enemyHull(enemy).current, 6);
});

test('weapon reload transfers from reserve to magazine and stops at capacity', () => {
  const { room, gunner } = setup(); const w = room.state.ship.weapons[0]; w.magazine = 1; w.reserve = 2;
  handleAction(room, gunner, 'gunner:reload', { weaponId: w.id });
  assert.equal(w.magazine, 3); assert.equal(w.reserve, 0);
});

test('combat next advances round after wrapping sorted rows', () => {
  const { room, dm } = setup();
  handleAction(room, dm, 'dm:addEnemy', { enemy: { name: 'A' } });
  handleAction(room, dm, 'combat:addPlayer');
  const enemy = room.state.enemies[0];
  handleAction(room, dm, 'combat:setInitiative', { id: enemy.id, value: 20 });
  handleAction(room, dm, 'combat:setInitiative', { id: 'player-ship', value: 10 });
  handleAction(room, dm, 'combat:setActive', { id: 'player-ship' });
  handleAction(room, dm, 'combat:next');
  assert.equal(room.state.combat.round, 2); assert.equal(room.state.combat.activeId, enemy.id);
});

test('magazine upgrades increase the Gunner reload ceiling', () => {
  const { room, dm, gunner } = setup(); const weapon = room.state.ship.weapons[0];
  handleAction(room, dm, 'dm:addUpgrade', { scope:'weapon', targetId:weapon.id, upgrade:{name:'Extended feed',magazine:2} });
  weapon.magazine = 0; weapon.reserve = 20;
  handleAction(room, gunner, 'gunner:reload', { weaponId:weapon.id });
  assert.equal(weapon.magazine, 6); assert.equal(weapon.reserve, 14);
});

test('Engineer system repair consumes one supply and respects maximum HP', () => {
  const { room } = setup(); const engineer={id:'e',name:'Engineer',role:'Engineer'}; const system=room.state.ship.systems[0];
  system.currentHp -= 4; const before=room.state.ship.repairSupplies;
  handleAction(room, engineer, 'engineer:repairSystem', { systemId:system.id });
  assert.equal(system.currentHp, system.maxHp); assert.equal(room.state.ship.repairSupplies, before-1);
});

test('Captain orders are visible only to intended role and DM', () => {
  const { room } = setup(); const captain={id:'cap',name:'Captain',role:'Captain'};
  handleAction(room, captain, 'captain:order', { to:'Gunner', text:'Fire when ready' });
  assert.equal(S.publicState(room.state,{role:'Gunner'}).orders.length,1);
  assert.equal(S.publicState(room.state,{role:'Pilot'}).orders.length,0);
  assert.equal(S.publicState(room.state,{role:'DM'}).orders.length,1);
});
