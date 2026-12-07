const test = require('node:test');
const assert = require('node:assert/strict');
const {
  VERSION, defaultState, makeEnemy, migrateState, publicView, applyAction,
  derivedState, systemBonuses, effectiveSystemMax, hullTotals, helmSpeedLimit,
  pilotToHit, effectiveDice, weaponBonuses, ammoCaps, armorClass, shieldMax,
  applyDamageToShip
} = require('../lib/game');

const dm = { isDM: true, role: 'DM' };
const as = role => ({ isDM: false, role });
const system = (state, category) => state.ship.systems.find(s => s.category === category);

test('default state carries the current version and full stations', () => {
  const state = defaultState('Test Wren');
  assert.equal(state.version, VERSION);
  assert.equal(state.ship.name, 'Test Wren');
  assert.deepEqual(state.ship.systems.map(s => s.category), ['hull','helm','propulsion','weapons','shields']);
  assert.equal(state.ship.weapons.length, 3);
});

test('every player system starts with an independent upgrade list', () => {
  const state = defaultState();
  assert.ok(state.ship.systems.every(s => Array.isArray(s.upgrades) && s.upgrades.length === 0));
});

test('system HP upgrade changes only its target system', () => {
  const state = defaultState(); const hull = system(state,'hull'); const helm = system(state,'helm');
  applyAction(state,'systemUpgrade:add',{systemId:helm.id,upgrade:{name:'Reinforced Helm',hpBonus:15}},dm);
  assert.equal(effectiveSystemMax(helm),55); assert.equal(helm.hp,55); assert.equal(effectiveSystemMax(hull),100);
});

test('removing an HP upgrade clamps the target current HP', () => {
  const state = defaultState(); const helm=system(state,'helm');
  applyAction(state,'systemUpgrade:add',{systemId:helm.id,upgrade:{name:'Armor',hpBonus:20}},dm);
  const id=helm.upgrades[0].id; assert.equal(helm.hp,60);
  applyAction(state,'systemUpgrade:delete',{systemId:helm.id,upgradeId:id},dm);
  assert.equal(helm.hp,40); assert.equal(effectiveSystemMax(helm),40);
});

test('multiple upgrades on one system stack', () => {
  const state=defaultState(); const controls=system(state,'weapons');
  applyAction(state,'systemUpgrade:add',{systemId:controls.id,upgrade:{name:'Targeter',toHitBonus:2,damageBonus:1}},dm);
  applyAction(state,'systemUpgrade:add',{systemId:controls.id,upgrade:{name:'Amplifier',toHitBonus:1,damageBonus:3}},dm);
  assert.equal(systemBonuses(controls).toHitBonus,3); assert.equal(systemBonuses(controls).damageBonus,4);
});

test('Weapon Controls upgrades affect weapon combat but not another system', () => {
  const state=defaultState(); const controls=system(state,'weapons'); const weapon=state.ship.weapons[0];
  applyAction(state,'systemUpgrade:add',{systemId:controls.id,upgrade:{name:'Arcane Director',toHitBonus:2,damageBonus:4}},dm);
  const bonuses=weaponBonuses(state.ship,weapon);
  assert.equal(bonuses.systemToHit,2); assert.equal(bonuses.systemDamage,4);
  assert.equal(systemBonuses(system(state,'helm')).toHitBonus,0);
});

test('Weapon Controls ammunition upgrades affect all weapon caps', () => {
  const state=defaultState(); const controls=system(state,'weapons');
  applyAction(state,'systemUpgrade:add',{systemId:controls.id,upgrade:{name:'Expanded Feed',magazineBonus:2,reserveBonus:8}},dm);
  for(const weapon of state.ship.weapons){assert.equal(ammoCaps(state.ship,weapon).magazineMax,6);assert.equal(ammoCaps(state.ship,weapon).reserveMax,20);}
});

test('Helm upgrade raises only the speed ceiling', () => {
  const state=defaultState(); const helm=system(state,'helm'); helm.hp=20;
  assert.equal(helmSpeedLimit(state.ship),4);
  applyAction(state,'systemUpgrade:add',{systemId:helm.id,upgrade:{name:'Overdrive',maxSpeedBonus:1}},dm);
  assert.equal(helmSpeedLimit(state.ship),5); assert.equal(systemBonuses(system(state,'weapons')).maxSpeedBonus,0);
});

test('Hull Structure upgrade contributes AC independently from ship upgrades', () => {
  const state=defaultState(); const hull=system(state,'hull');
  applyAction(state,'systemUpgrade:add',{systemId:hull.id,upgrade:{name:'Adamant Plates',acBonus:2}},dm);
  applyAction(state,'shipUpgrade:add',{name:'Deflection Field',acBonus:1},dm);
  const ac=armorClass(state.ship); assert.equal(ac.base,15); assert.equal(ac.systemUpgrade,2); assert.equal(ac.shipUpgrade,1); assert.equal(ac.total,18);
});

test('ship-wide hull bonus still increases combined hull capacity', () => {
  const state=defaultState(); const before=hullTotals(state.ship);
  applyAction(state,'shipUpgrade:add',{name:'Structural Lattice',hullBonus:20},dm);
  const after=hullTotals(state.ship); assert.equal(after.max,before.max+20); assert.equal(after.current,before.current+20);
});

test('Arcane Wards upgrade raises shield capacity only', () => {
  const state=defaultState(); const wards=system(state,'shields');
  applyAction(state,'systemUpgrade:add',{systemId:wards.id,upgrade:{name:'Ward Matrix',shieldBonus:25}},dm);
  assert.equal(shieldMax(state.ship),65); assert.equal(state.ship.shields,65); assert.equal(armorClass(state.ship).total,15);
});

test('repair bonus increases repair amount and still spends one supply', () => {
  const state=defaultState(); const sails=system(state,'propulsion'); sails.hp=10;
  applyAction(state,'systemUpgrade:add',{systemId:sails.id,upgrade:{name:'Mending Runes',repairBonus:5}},dm);
  const supplies=state.ship.repairSupplies;
  applyAction(state,'repair:system',{systemId:sails.id},as('Engineer'));
  assert.equal(sails.hp,25); assert.equal(state.ship.repairSupplies,supplies-1);
});

test('non-DM cannot install or remove system upgrades', () => {
  const state=defaultState(); const helm=system(state,'helm');
  assert.throws(()=>applyAction(state,'systemUpgrade:add',{systemId:helm.id,upgrade:{name:'Hack'}},as('Engineer')),/DM authorization/);
});

test('system preset installs an independent copy on selected target', () => {
  const state=defaultState(); const helm=system(state,'helm');
  applyAction(state,'library:add',{type:'system',upgrade:{name:'Precision Gimbals',maxSpeedBonus:1,hpBonus:5}},dm);
  const preset=state.upgradeLibrary[0]; applyAction(state,'library:install',{presetId:preset.id,targetId:helm.id},dm);
  assert.equal(helm.upgrades.length,1); assert.notEqual(helm.upgrades[0].id,preset.id); assert.equal(effectiveSystemMax(helm),45);
});

test('deleting a system preset does not remove installed copies', () => {
  const state=defaultState(); const hull=system(state,'hull');
  applyAction(state,'library:add',{type:'system',upgrade:{name:'Bracing',hpBonus:5}},dm); const id=state.upgradeLibrary[0].id;
  applyAction(state,'library:install',{presetId:id,targetId:hull.id},dm); applyAction(state,'library:delete',{presetId:id},dm);
  assert.equal(state.upgradeLibrary.length,0); assert.equal(hull.upgrades.length,1);
});

test('evasion AC matches speed bands and requires working helm', () => {
  const state=defaultState();
  applyAction(state,'pilot:set',{speed:4,maneuver:'Evasive Action'},as('Pilot')); assert.equal(armorClass(state.ship).evasion,1);
  applyAction(state,'pilot:set',{speed:7,maneuver:'Evasive Action'},as('Pilot')); assert.equal(armorClass(state.ship).evasion,2);
  system(state,'helm').hp=0; assert.equal(armorClass(state.ship).evasion,0);
});

test('pilot modifiers reproduce the requested speed and maneuver table', () => {
  const state=defaultState(); state.ship.speed=0;state.ship.maneuver='Hold Course';assert.equal(pilotToHit(state.ship),5);
  state.ship.speed=4;state.ship.maneuver='Evasive Action';assert.equal(pilotToHit(state.ship),-3);
  state.ship.speed=8;state.ship.maneuver='Ram';assert.equal(pilotToHit(state.ship),-5);
});

test('Weapon Controls integrity removes one damage die per lost quarter', () => {
  const state=defaultState(); const controls=system(state,'weapons'); const weapon=state.ship.weapons.find(w=>w.dice==='4d10');
  controls.hp=30;assert.equal(effectiveDice(state.ship,weapon),'3d10');
  controls.hp=20;assert.equal(effectiveDice(state.ship,weapon),'2d10');
  controls.hp=0;assert.equal(effectiveDice(state.ship,weapon),'Cannot fire');
});

test('flat weapon damage modifier survives dice degradation', () => {
  const state=defaultState(); const controls=system(state,'weapons'); const weapon=state.ship.weapons[0];
  controls.hp=30;assert.equal(effectiveDice(state.ship,weapon),'2d10+2');
});

test('reload transfers from reserve to magazine and supports partial reload', () => {
  const state=defaultState(); const w=state.ship.weapons[0]; w.magazine=0;w.reserve=2;
  applyAction(state,'weapon:reload',{weaponId:w.id},as('Gunner'));
  assert.equal(w.magazine,2);assert.equal(w.reserve,0);
  assert.throws(()=>applyAction(state,'weapon:reload',{weaponId:w.id},as('Gunner')),/No reserve/);
});

test('weapon and ship-wide bonuses stack with system bonuses', () => {
  const state=defaultState(); const w=state.ship.weapons[0]; const controls=system(state,'weapons');
  applyAction(state,'pilot:set',{speed:3,maneuver:'Hold Course'},as('Pilot'));
  applyAction(state,'shipUpgrade:add',{name:'Fleet Director',toHitBonus:1,damageBonus:2},dm);
  applyAction(state,'systemUpgrade:add',{systemId:controls.id,upgrade:{name:'Controls',toHitBonus:2,damageBonus:3}},dm);
  applyAction(state,'weaponUpgrade:add',{weaponId:w.id,upgrade:{name:'Scope',toHitBonus:1,damageBonus:4}},dm);
  const b=weaponBonuses(state.ship,w);assert.equal(b.pilot,2);assert.equal(b.totalToHit,6);assert.equal(b.totalDamage,9);
});

test('incoming damage hits shields before a random operational system', () => {
  const state=defaultState(); const first=state.ship.systems[0];
  const result=applyDamageToShip(state.ship,50,{rng:()=>0});
  assert.equal(result.shieldDamage,40);assert.equal(result.systemDamage,10);assert.equal(result.systemId,first.id);
});

test('destroyed systems are excluded from random damage selection', () => {
  const state=defaultState(); state.ship.shields=0;state.ship.systems[0].hp=0;
  const result=applyDamageToShip(state.ship,5,{rng:()=>0}); assert.equal(result.systemId,state.ship.systems[1].id);
});

test('firing consumes ammunition and applies random enemy subsystem damage', () => {
  const state=defaultState(); const w=state.ship.weapons[0]; const enemy=makeEnemy({name:'Raider',bearing:'Front',shields:0,shieldsMax:0});state.enemies.push(enemy);
  const before=w.magazine; const hp=enemy.systems[0].hp;
  applyAction(state,'weapon:fire',{weaponId:w.id,enemyId:enemy.id,damage:7},{...as('Gunner'),rng:()=>0});
  assert.equal(w.magazine,before-1);assert.ok(enemy.systems[0].hp<hp);
});

test('weapon arcs block an invalid target bearing', () => {
  const state=defaultState();const w=state.ship.weapons[0];const enemy=makeEnemy({bearing:'Port'});state.enemies.push(enemy);
  assert.throws(()=>applyAction(state,'weapon:fire',{weaponId:w.id,enemyId:enemy.id,damage:5},as('Gunner')),/cannot bear/);
});

test('player public view hides exact player and enemy subsystem HP', () => {
  const state=defaultState();state.enemies.push(makeEnemy({name:'Secret'}));
  const view=publicView(state,'Lookout',false);
  assert.equal(view.ship.systems[0].hp,undefined);assert.equal(view.ship.systems[0].maxHp,undefined);assert.equal(view.derived.systems[0].max,undefined);
  assert.equal(view.enemies[0].systems,'CLASSIFIED');assert.equal(view.enemies[0].shields,'CLASSIFIED');
});

test('selective Lookout reveal exposes percentages, never exact HP', () => {
  const state=defaultState();const enemy=makeEnemy({name:'Scout',reveal:{hull:true,shields:true,systems:true}});enemy.revealedSystemIds=[enemy.systems[0].id];state.enemies.push(enemy);
  const view=publicView(state,'Lookout',false);assert.match(view.enemies[0].hull,/%$/);assert.match(view.enemies[0].shields,/%$/);
  assert.equal(view.enemies[0].systems[0].hp,undefined);assert.equal(view.enemies[0].systems[0].percent,100);assert.equal(view.enemies[0].systems[1].status,'CLASSIFIED');
});

test('migration adds upgrade arrays and converts legacy weapon bonuses', () => {
  const legacy=defaultState();delete legacy.ship.systems[0].upgrades;legacy.ship.weapons[0].upgrades=[];legacy.ship.weapons[0].toHitBonus=2;legacy.ship.weapons[0].damageBonus=3;legacy.version='6.6.0';
  const migrated=migrateState(legacy);assert.equal(migrated.version,VERSION);assert.ok(Array.isArray(migrated.ship.systems[0].upgrades));assert.equal(migrated.ship.weapons[0].upgrades[0].name,'Legacy weapon upgrade');
});

test('derived state reports every system bonus and effective maximum', () => {
  const state=defaultState();const helm=system(state,'helm');applyAction(state,'systemUpgrade:add',{systemId:helm.id,upgrade:{name:'Core',hpBonus:7,maxSpeedBonus:1}},dm);
  const d=derivedState(state);const entry=d.systems.find(s=>s.id===helm.id);assert.equal(entry.max,47);assert.equal(entry.bonuses.maxSpeedBonus,1);
});

test('hull total is the sum of effective system health', () => {
  const state=defaultState();const before=hullTotals(state.ship);const sails=system(state,'propulsion');applyAction(state,'systemUpgrade:add',{systemId:sails.id,upgrade:{name:'Booms',hpBonus:10}},dm);const after=hullTotals(state.ship);assert.equal(after.max,before.max+10);assert.equal(after.current,before.current+10);
});
