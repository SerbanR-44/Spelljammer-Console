'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createServer, rooms, defaultState, effectiveWeapon, maxSpeed, playerShipAc, migrateState, effectiveSystemMax, effectiveShieldMax } = require('../server');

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
  assert.equal(data.version, '6.15.0');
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

test('Lookout receives only disclosed percentages, AC, system percentages, and weapon names', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const dmHeaders = {'content-type':'application/json','x-session-id':created.sessionId};
  const added = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {
    method:'POST', headers:dmHeaders, body:JSON.stringify({type:'dmAddEnemy',payload:{enemy:{
      name:'Void Corsair', ac:19, range:'Close', threat:'Deadly', shields:{current:44,max:60},
      systems:[{name:'Secret Helm',current:12,max:40},{name:'Hidden Engine',current:25,max:50}],
      weapons:[{name:'Void Bombard',damage:'4d10',toHit:8,mount:'Front',ammo:2,baseMaxAmmo:5,reserveAmmo:9,baseMaxReserveAmmo:12,status:'Damaged'}]
    }}})
  });
  const enemy = added.data.state.enemies[0];
  for (const field of ['hull','shields','ac','weapons']) await jsonFetch(`${base}/api/rooms/${created.code}/action`, {
    method:'POST', headers:dmHeaders, body:JSON.stringify({type:'dmSetReveal',payload:{enemyId:enemy.id,field,value:true}})
  });
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {
    method:'POST', headers:dmHeaders, body:JSON.stringify({type:'dmSetReveal',payload:{enemyId:enemy.id,field:'system',systemId:enemy.systems[0].id,value:true}})
  });
  const lookout = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {
    method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({playerName:'Lookout',role:'lookout'})
  })).data;
  const contact = lookout.state.enemies[0];
  assert.equal(contact.name, 'Void Corsair');
  assert.equal(contact.hullPercent, 41);
  assert.equal(contact.shieldPercent, 73);
  assert.equal(contact.ac, 19);
  assert.deepEqual(contact.systems, [{id:enemy.systems[0].id,name:'Secret Helm',percent:30}]);
  assert.equal(contact.hasClassifiedSystems, true);
  assert.deepEqual(contact.weapons, [{name:'Void Bombard'}]);
  const serialized = JSON.stringify(contact);
  for (const secret of ['4d10','"toHit"','"mount"','"ammo"','"status"','Hidden Engine','Deadly','Close','"current"','"max"']) assert.doesNotMatch(serialized, new RegExp(secret));
}));

test('undisclosed Lookout intelligence stays classified and exact values never leave the server', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const added = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmAddEnemy',payload:{enemy:{name:'Silent Hunter',ac:22,shields:{current:37,max:80},systems:[{name:'Ghost Helm',current:17,max:45}],weapons:[{name:'Needle Cannon',damage:'9d9',toHit:13}]}}})});
  const enemyId = added.data.state.enemies[0].id;
  const lookout = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Scout',role:'lookout'})})).data.state.enemies[0];
  assert.equal(lookout.id, enemyId);
  assert.deepEqual(lookout.reveals, {hull:false,shields:false,ac:false,weapons:false,systems:[]});
  assert.equal(lookout.hullPercent, undefined);
  assert.equal(lookout.shieldPercent, undefined);
  assert.equal(lookout.ac, undefined);
  assert.deepEqual(lookout.systems, []);
  assert.equal(lookout.hasClassifiedSystems, true);
  assert.equal(lookout.weapons, 'CLASSIFIED');
  for (const secret of ['Ghost Helm','Needle Cannon','9d9','"current"','"max"','"toHit"']) assert.doesNotMatch(JSON.stringify(lookout), new RegExp(secret));
}));

test('Lookout interface exposes selective intelligence within the redesigned navigation shell', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  for (const feature of ['Hull, Shields, AC, and individual systems','Weapon profile classified','Weapon names / types','Lookout disclosure','data-reveal-system','aria-selected']) assert.match(app,new RegExp(feature));
  for (const selector of ['.sidebar','.workspace','.intel-grid','.lookout-grid','.weapon-chip','.disclosure-grid','focus-visible','prefers-reduced-motion']) assert.match(css,new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  for (const landmark of ['id="tabs"','id="tab-content"','data-lobby-mode="join"','data-lobby-mode="create"','id="nav-toggle"']) assert.match(html,new RegExp(landmark));
});

test('full-capacity build still includes every major DM and crew workspace', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  for (const retained of ['renderBridge','renderPilot','renderGunner','renderEngineer','renderCombatTracker','renderWorkshop','renderUpgradeLibrary','renderTemplates','renderSaves','Roll all enemy initiatives','Enemy Presets / Created Ships']) assert.match(app,new RegExp(retained));
});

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

test('reload fills the magazine by transferring exactly the missing rounds from reserve', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})})).data;
  const weapon = created.state.fullState.ship.weapons[0];
  weapon.ammo = 1;
  weapon.reserveAmmo = 10;
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmUpsertWeapon',payload:{weapon}})});
  const gunner = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Gunner',role:'gunner'})})).data;
  const result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':gunner.sessionId},body:JSON.stringify({type:'reloadWeapon',payload:{weaponId:weapon.id}})});
  const reloaded = result.data.state.ship.weapons.find(w => w.id === weapon.id);
  assert.equal(reloaded.ammo, 4);
  assert.equal(reloaded.reserveAmmo, 7);
  assert.equal(reloaded.canReload, false);
  assert.match(result.data.state.log.at(-1).text, /3 rounds moved from reserve \(7 remaining\)/);
}));

test('reload is partial when reserve is low and is rejected after reserve reaches zero', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})})).data;
  const weapon = created.state.fullState.ship.weapons[0];
  weapon.ammo = 0;
  weapon.reserveAmmo = 2;
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmUpsertWeapon',payload:{weapon}})});
  const gunner = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Gunner',role:'gunner'})})).data;
  const first = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':gunner.sessionId},body:JSON.stringify({type:'reloadWeapon',payload:{weaponId:weapon.id}})});
  const partial = first.data.state.ship.weapons.find(w => w.id === weapon.id);
  assert.equal(partial.ammo, 2);
  assert.equal(partial.reserveAmmo, 0);
  assert.equal(partial.canReload, false);
  const second = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':gunner.sessionId},body:JSON.stringify({type:'reloadWeapon',payload:{weaponId:weapon.id}})});
  assert.equal(second.response.status, 400);
  assert.match(second.data.error, /no reserve ammunition/i);
}));

test('DM can replenish one weapon reserve and reserve upgrades affect every weapon', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})})).data;
  const weapon = created.state.fullState.ship.weapons[0];
  weapon.reserveAmmo = 5;
  weapon.baseMaxReserveAmmo = 20;
  let result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmUpsertWeapon',payload:{weapon}})});
  let edited = result.data.state.ship.weapons.find(w => w.id === weapon.id);
  assert.equal(edited.reserveAmmo, 5);
  assert.equal(edited.maxReserveAmmo, 20);
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmAddUpgrade',payload:{upgrade:{name:'Expanded Ammunition Stores',maxAmmo:2,reserveAmmo:6}}})});
  assert.deepEqual(result.data.state.ship.weapons.map(w => w.maxAmmo), [6, 6]);
  assert.deepEqual(result.data.state.ship.weapons.map(w => w.reserveAmmo), [11, 18]);
  assert.deepEqual(result.data.state.ship.weapons.map(w => w.maxReserveAmmo), [26, 18]);
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmUpsertWeapon',payload:{weapon:{name:'Forward Bombard',damage:'2d10',mount:'Front',ammo:2,baseMaxAmmo:2,reserveAmmo:8,baseMaxReserveAmmo:8,status:'Operational'}}})});
  assert.equal(result.data.state.ship.weapons[2].reserveAmmo, 14, 'future weapons receive the installed reserve upgrade');
  assert.equal(result.data.state.ship.weapons[2].maxReserveAmmo, 14);
  const upgradeId = result.data.state.ship.upgrades[0].id;
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmRemoveUpgrade',payload:{upgradeId}})});
  assert.deepEqual(result.data.state.ship.weapons.map(w => w.maxAmmo), [4, 4, 2]);
  assert.deepEqual(result.data.state.ship.weapons.map(w => w.reserveAmmo), [5, 12, 8]);
  assert.deepEqual(result.data.state.ship.weapons.map(w => w.maxReserveAmmo), [20, 12, 8]);
}));

test('legacy saves gain finite reserves and new reserve fields survive save migration', () => {
  const oldSave = defaultState('Legacy Ship');
  oldSave.schemaVersion = 4;
  delete oldSave.ship.weapons[0].reserveAmmo;
  delete oldSave.ship.weapons[0].baseMaxReserveAmmo;
  const migrated = require('../server').migrateState(oldSave);
  assert.equal(migrated.schemaVersion, 14);
  assert.equal(migrated.ship.weapons[0].baseMaxReserveAmmo, migrated.ship.weapons[0].baseMaxAmmo * 3);
  assert.equal(migrated.ship.weapons[0].reserveAmmo, migrated.ship.weapons[0].baseMaxReserveAmmo);
  migrated.ship.upgrades.push({id:'reserve-upgrade',name:'Reserve Racks',hull:0,shields:0,toHit:0,damage:0,maxAmmo:0,reserveAmmo:4});
  const savedAgain = require('../server').migrateState(JSON.parse(JSON.stringify(migrated)));
  assert.equal(savedAgain.ship.upgrades[0].reserveAmmo, 4);
  assert.equal(effectiveWeapon(savedAgain.ship, savedAgain.ship.weapons[0], savedAgain.pilot).maxReserveAmmo, 16);
});

test('Gunner and DM interfaces expose magazine, reserve, reload, and reserve-upgrade controls', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  assert.match(app, /Magazine \$\{w\.ammo\}\/\$\{w\.maxAmmo\}/);
  assert.match(app, /Reserve \$\{w\.reserveAmmo\}\/\$\{w\.maxReserveAmmo\}/);
  assert.match(app, /Reload from reserve/);
  assert.match(app, /Current reserve ammo \(DM\)/);
  assert.match(app, /Reserve ammo \/ weapon/);
});

test('individual weapon To Hit and Damage upgrades stack without changing other weapons', () => {
  const state = defaultState();
  state.ship.upgrades.push({id:'ship-upgrade',name:'Ship targeting',hull:0,shields:0,toHit:2,damage:3,maxAmmo:0,reserveAmmo:0});
  state.ship.weapons[0].upgrades = [
    { id:'scope', name:'Arcane scope', toHit:3, damage:0 },
    { id:'payload', name:'Starburst payload', toHit:1, damage:5 }
  ];
  const first = effectiveWeapon(state.ship, state.ship.weapons[0], state.pilot);
  const second = effectiveWeapon(state.ship, state.ship.weapons[1], state.pilot);
  assert.deepEqual(first.bonusBreakdown, {
    baseToHit: 0,
    pilotToHit: 5,
    shipToHit: 2,
    systemToHit: 0,
    weaponToHit: 4,
    totalToHit: 11,
    shipDamage: 3,
    systemDamage: 0,
    weaponDamage: 5,
    totalDamage: 8
  });
  assert.equal(first.damageBonus, 8);
  assert.equal(second.attackModifier, 7);
  assert.equal(second.damageBonus, 3);
  assert.equal(second.upgrade.toHit, 0);
  assert.equal(second.upgrade.damage, 0);
  assert.deepEqual(first.upgrades.map(upgrade => upgrade.name), ['Arcane scope', 'Starburst payload']);
});

test('firing applies ship-wide and selected-weapon damage bonuses once', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})})).data;
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmAddEnemy',payload:{enemy:{name:'Bonus Target',shields:0}}})});
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'pilotUpdate',payload:{engagementSide:'Port'}})});
  let dmState = (await jsonFetch(`${base}/api/rooms/${created.code}/state`,{headers:{'x-session-id':created.sessionId}})).data;
  const weapon = dmState.fullState.ship.weapons.find(w => w.mount === 'Port');
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmAddWeaponUpgrade',payload:{weaponId:weapon.id,upgrade:{name:'Focused payload',toHit:1,damage:4}}})});
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmAddUpgrade',payload:{upgrade:{name:'Ship damage',damage:3}}})});
  dmState = (await jsonFetch(`${base}/api/rooms/${created.code}/state`,{headers:{'x-session-id':created.sessionId}})).data;
  const enemyId = dmState.enemies[0].id;
  const before = dmState.enemies[0].systems.reduce((n,s)=>n+s.current,0);
  const fired = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'fireWeapon',payload:{enemyId,weaponId:weapon.id,damage:10}})});
  const after = fired.data.state.enemies[0].systems.reduce((n,s)=>n+s.current,0);
  assert.equal(before - after, 17);
  assert.match(fired.data.state.log.at(-1).text, /10 rolled \+7 bonus = 17/);
}));

test('older saves migrate legacy aggregate weapon bonuses into removable entries', () => {
  const old = defaultState('Legacy Upgrade Ship');
  old.schemaVersion = 6;
  delete old.ship.weapons[0].upgrades;
  old.ship.weapons[0].upgrade = { toHit: 0, damage: 0 };
  delete old.ship.weapons[1].upgrades;
  old.ship.weapons[1].upgrade = { toHit: 2, damage: 6 };
  const migrated = require('../server').migrateState(JSON.parse(JSON.stringify(old)));
  assert.deepEqual(migrated.ship.weapons[0].upgrades, []);
  assert.equal(migrated.ship.weapons[1].upgrades.length, 1);
  assert.equal(migrated.ship.weapons[1].upgrades[0].name, 'Legacy weapon upgrade');
  assert.equal(effectiveWeapon(migrated.ship, migrated.ship.weapons[1], migrated.pilot).upgrade.toHit, 2);
  assert.equal(effectiveWeapon(migrated.ship, migrated.ship.weapons[1], migrated.pilot).upgrade.damage, 6);
});

test('full DM interface exposes removable per-weapon upgrades and the upgrade library without removing ammunition controls', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  assert.match(app, /Upgrade Library/);
  assert.match(app, /Add weapon upgrade/);
  assert.match(app, /Delete upgrade/);
  assert.match(app, /Save to library/);
  assert.match(app, /dmRemoveWeaponUpgrade/);
  assert.match(app, /dmApplyUpgradePreset/);
  assert.match(app, /Base magazine capacity/);
  assert.match(app, /Base reserve capacity/);
});

test('DM can add multiple named upgrades to one weapon and delete either upgrade independently', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})})).data;
  const weaponId = created.state.ship.weapons[0].id;
  let result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmAddWeaponUpgrade',payload:{weaponId,upgrade:{name:'Runic sights',toHit:2,damage:0}}})});
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmAddWeaponUpgrade',payload:{weaponId,upgrade:{name:'Heavy bolts',toHit:-1,damage:5}}})});
  let weapon = result.data.state.ship.weapons.find(item => item.id === weaponId);
  assert.deepEqual(weapon.upgrades.map(item => item.name), ['Runic sights', 'Heavy bolts']);
  assert.equal(weapon.upgrade.toHit, 1);
  assert.equal(weapon.upgrade.damage, 5);
  const sightsId = weapon.upgrades.find(item => item.name === 'Runic sights').id;
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmRemoveWeaponUpgrade',payload:{weaponId,upgradeId:sightsId}})});
  weapon = result.data.state.ship.weapons.find(item => item.id === weaponId);
  assert.deepEqual(weapon.upgrades.map(item => item.name), ['Heavy bolts']);
  assert.equal(weapon.upgrade.toHit, -1);
  assert.equal(weapon.upgrade.damage, 5);
  assert.match(result.data.state.log.at(-1).text, /removed Runic sights from Port Ballista/);
}));

test('upgrade library saves, reapplies, deletes, migrates, and survives a new encounter', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({shipName:'Library Test'})})).data;
  const weaponId = created.state.ship.weapons[0].id;
  let result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmSaveUpgradePreset',payload:{preset:{kind:'weapon',name:'Repeating sights',toHit:3,damage:2}}})});
  const weaponPreset = result.data.state.upgradeLibrary[0];
  assert.equal(weaponPreset.kind, 'weapon');
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmApplyUpgradePreset',payload:{presetId:weaponPreset.id,weaponId}})});
  assert.equal(result.data.state.ship.weapons[0].upgrades[0].name, 'Repeating sights');
  assert.notEqual(result.data.state.ship.weapons[0].upgrades[0].id, weaponPreset.id);
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmDeleteUpgradePreset',payload:{presetId:weaponPreset.id}})});
  assert.equal(result.data.state.upgradeLibrary.length, 0);
  assert.equal(result.data.state.ship.weapons[0].upgrades.length, 1, 'deleting a preset does not uninstall applied copies');

  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmSaveUpgradePreset',payload:{preset:{kind:'ship',name:'Deep magazines',maxAmmo:1,reserveAmmo:5}}})});
  const shipPreset = result.data.state.upgradeLibrary[0];
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmApplyUpgradePreset',payload:{presetId:shipPreset.id}})});
  assert.deepEqual(result.data.state.ship.weapons.map(item => item.maxAmmo), [5, 5]);
  assert.deepEqual(result.data.state.ship.weapons.map(item => item.maxReserveAmmo), [17, 17]);
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmNewState',payload:{shipName:'Next Ship'}})});
  assert.equal(result.data.state.ship.name, 'Next Ship');
  assert.equal(result.data.state.upgradeLibrary.length, 1);
  assert.equal(result.data.state.upgradeLibrary[0].name, 'Deep magazines');

  const migrated = require('../server').migrateState(result.data.state.fullState);
  assert.equal(migrated.upgradeLibrary[0].kind, 'ship');
  assert.equal(migrated.upgradeLibrary[0].reserveAmmo, 5);
}));

test('upgrade library and weapon upgrade mutations require DM access', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})})).data;
  const joined = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Crew',role:'gunner'})})).data;
  assert.deepEqual(joined.state.upgradeLibrary, []);
  const save = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':joined.sessionId},body:JSON.stringify({type:'dmSaveUpgradePreset',payload:{preset:{kind:'weapon',name:'Forbidden',toHit:99}}})});
  assert.equal(save.response.status, 400);
  assert.match(save.data.error, /DM access required/);
  const add = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':joined.sessionId},body:JSON.stringify({type:'dmAddWeaponUpgrade',payload:{weaponId:created.state.ship.weapons[0].id,upgrade:{name:'Forbidden'}}})});
  assert.equal(add.response.status, 400);
  assert.match(add.data.error, /DM access required/);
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

test('player-ship AC starts with active Hull and zero-base active Shields', () => {
  const state = defaultState();
  const hull = state.ship.systems.find(system => system.name === 'Hull Structure');
  assert.equal(hull.baseAc, 15);
  const ac = playerShipAc(state.ship, state.pilot);
  assert.equal(ac.hullActive, true);
  assert.equal(ac.hullContribution, 15);
  assert.equal(ac.shieldActive, true);
  assert.equal(ac.shieldContribution, 0);
  assert.equal(ac.total, 15);
  state.ship.systems.find(system => system.name === 'Astral Sails').baseAc = 99;
  assert.equal(playerShipAc(state.ship, state.pilot).total, 15, 'non-Hull systems cannot contribute base AC');
});

test('Evasive Action grants the correct AC bonus for both speed tiers', () => {
  const state = defaultState();
  state.pilot.maneuver = 'Evasive Action';
  for (const speed of [1, 2, 3, 4]) {
    state.pilot.speed = speed;
    assert.equal(playerShipAc(state.ship, state.pilot).evasion, 1, `speed ${speed}`);
  }
  for (const speed of [5, 6, 7, 8]) {
    state.pilot.speed = speed;
    assert.equal(playerShipAc(state.ship, state.pilot).evasion, 2, `speed ${speed}`);
  }
});

test('speed zero, other maneuvers, and a destroyed Helm provide no Evasion AC', () => {
  const state = defaultState();
  state.pilot.maneuver = 'Evasive Action';
  state.pilot.speed = 0;
  assert.equal(playerShipAc(state.ship, state.pilot).evasion, 0);
  state.pilot.speed = 8;
  state.pilot.maneuver = 'Hold Course';
  assert.equal(playerShipAc(state.ship, state.pilot).evasion, 0);
  state.pilot.maneuver = 'Evasive Action';
  state.ship.systems.find(system => system.name === 'Helm').current = 0;
  assert.equal(playerShipAc(state.ship, state.pilot).evasion, 0);
});

test('DM can set Hull and Shield base AC and all roles receive the synchronized breakdown', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})})).data;
  let result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmSetHullBaseAc',payload:{baseAc:18}})});
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmSetShieldBaseAc',payload:{baseAc:4}})});
  assert.equal(result.data.state.ship.ac.hullContribution, 18);
  assert.equal(result.data.state.ship.ac.shieldContribution, 4);
  assert.equal(result.data.state.ship.ac.total, 22);
  const pilot = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Pilot',role:'pilot'})})).data;
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':pilot.sessionId},body:JSON.stringify({type:'pilotUpdate',payload:{maneuver:'Evasive Action',speed:5}})});
  assert.equal(result.data.state.ship.ac.evasion, 2);
  assert.equal(result.data.state.ship.ac.total, 24);
}));

test('ship-upgrade AC stacks, removes cleanly, and is independent of combat bonuses', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})})).data;
  let result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmAddUpgrade',payload:{upgrade:{name:'Adamant Plating',ac:3}}})});
  assert.equal(result.data.state.ship.ac.shipUpgrades, 3);
  assert.equal(result.data.state.ship.ac.total, 18);
  assert.equal(result.data.state.ship.weapons[0].attackModifier, 5);
  const upgradeId = result.data.state.ship.upgrades[0].id;
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmRemoveUpgrade',payload:{upgradeId}})});
  assert.equal(result.data.state.ship.ac.shipUpgrades, 0);
  assert.equal(result.data.state.ship.ac.total, 15);
}));

test('ship upgrade presets retain and apply their AC bonus', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})})).data;
  let result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmSaveUpgradePreset',payload:{preset:{kind:'ship',name:'Reinforced Hull',ac:2}}})});
  const preset = result.data.state.upgradeLibrary[0];
  assert.equal(preset.ac, 2);
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmApplyUpgradePreset',payload:{presetId:preset.id}})});
  assert.equal(result.data.state.ship.ac.total, 17);
  assert.equal(result.data.state.ship.upgrades[0].ac, 2);
}));

test('legacy saves migrate Hull, Shield, and upgrade AC defaults without data loss', () => {
  const legacy = defaultState('Legacy AC Ship');
  legacy.schemaVersion = 7;
  delete legacy.ship.systems.find(system => system.name === 'Hull Structure').baseAc;
  legacy.ship.upgrades.push({id:'old',name:'Old plating',hull:5,shields:4,toHit:1,damage:2,maxAmmo:1,reserveAmmo:3});
  legacy.upgradeLibrary.push({id:'old-preset',kind:'ship',name:'Old preset',hull:1,shields:2,toHit:3,damage:4,maxAmmo:5,reserveAmmo:6});
  const migrated = migrateState(JSON.parse(JSON.stringify(legacy)));
  assert.equal(migrated.schemaVersion, 14);
  assert.equal(migrated.ship.systems.find(system => system.name === 'Hull Structure').baseAc, 15);
  assert.equal(migrated.ship.shields.baseAc, 0);
  assert.equal(migrated.ship.upgrades[0].ac, 0);
  assert.equal(migrated.upgradeLibrary[0].ac, 0);
  assert.equal(migrated.ship.upgrades[0].reserveAmmo, 3);
});

test('regular players cannot mutate Hull Structure base AC', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})})).data;
  const joined = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Crew',role:'captain'})})).data;
  const result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':joined.sessionId},body:JSON.stringify({type:'dmSetHullBaseAc',payload:{baseAc:99}})});
  assert.equal(result.response.status, 400);
  assert.match(result.data.error, /DM access required/);
}));

test('full UI exposes Hull and Shield AC, Evasion rules, and upgrade AC fields', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const index = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const worker = fs.readFileSync(path.join(__dirname, '../public/sw.js'), 'utf8');
  assert.match(app, /ARMOR CLASS/);
  assert.match(app, /Hull Structure base AC/);
  assert.match(app, /Shield base AC/);
  assert.match(app, /OFFLINE \(0 HP\)/);
  assert.match(app, /Evasive Action adds \+1 AC at speed 1–4 and \+2 AC at speed 5–8/);
  assert.match(app, /Armor Class bonus/);
  assert.match(index, /Console v6\.15\.0/);
  assert.match(worker, /spelljammer-v6150-pilot-navigation-player-display/);
});

test('every default player system owns an independent upgrade list', () => {
  const state = defaultState();
  assert.ok(state.ship.systems.every(system => Array.isArray(system.upgrades)));
  state.ship.systems[0].upgrades.push({ id:'one', name:'Only Helm', hp:1 });
  assert.equal(state.ship.systems[1].upgrades.length, 0);
});

test('system HP and Hull Structure AC upgrades stack and remove independently', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const hull = created.state.ship.systems.find(system => system.name === 'Hull Structure');
  let result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmAddSystemUpgrade',payload:{systemId:hull.id,upgrade:{name:'Adamant Frames',hp:20,ac:2}}})});
  let upgraded = result.data.state.ship.systems.find(system => system.id === hull.id);
  assert.equal(upgraded.max, 80);
  assert.equal(upgraded.current, 80);
  assert.equal(result.data.state.ship.ac.systemUpgrades, 2);
  assert.equal(result.data.state.ship.ac.total, 17);
  const upgradeId = upgraded.upgrades[0].id;
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmRemoveSystemUpgrade',payload:{systemId:hull.id,upgradeId}})});
  upgraded = result.data.state.ship.systems.find(system => system.id === hull.id);
  assert.equal(upgraded.max, 60);
  assert.equal(upgraded.current, 60);
  assert.equal(result.data.state.ship.ac.total, 15);
}));

test('Helm and Weapon Controls upgrades affect only their matching mechanics', () => {
  const state = defaultState();
  const helm = state.ship.systems.find(system => system.name === 'Helm');
  const controls = state.ship.systems.find(system => system.name === 'Weapon Controls');
  helm.current = helm.max * 0.5;
  helm.upgrades.push({id:'helm-upgrade',name:'Overdrive',hp:0,repair:0,ac:0,maxSpeed:2,toHit:0,damage:0,maxAmmo:0,reserveAmmo:0,shields:0});
  assert.equal(maxSpeed(state.ship), 6);
  controls.upgrades.push({id:'controls-upgrade',name:'Fire Director',hp:0,repair:0,ac:0,maxSpeed:0,toHit:2,damage:3,maxAmmo:1,reserveAmmo:5,shields:0});
  const weapon = effectiveWeapon(state.ship, state.ship.weapons[0], state.pilot);
  assert.equal(weapon.bonusBreakdown.systemToHit, 2);
  assert.equal(weapon.bonusBreakdown.systemDamage, 3);
  assert.equal(weapon.maxAmmo, 5);
  assert.equal(weapon.maxReserveAmmo, 17);
  assert.equal(playerShipAc(state.ship, state.pilot).total, 15, 'non-Hull AC remains isolated');
});

test('system repair bonus increases repair amount for that system only', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const helm = created.state.ship.systems.find(system => system.name === 'Helm');
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmAddSystemUpgrade',payload:{systemId:helm.id,upgrade:{name:'Repair Drones',repair:7}}})});
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmUpsertSystem',payload:{system:{...created.state.fullState.ship.systems.find(system => system.id === helm.id),current:20,upgrades:[{name:'Repair Drones',repair:7}]}}})});
  const engineer = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Engineer',role:'engineer'})})).data;
  const repaired = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':engineer.sessionId},body:JSON.stringify({type:'repairSystem',payload:{systemId:helm.id}})});
  const exact = rooms.get(created.code).state.ship.systems.find(system => system.id === helm.id);
  assert.equal(repaired.response.status, 200);
  assert.equal(exact.current, 37);
}));

test('Arcane Wards shield upgrade changes effective capacity and clamps on removal', () => {
  const state = defaultState();
  const wards = state.ship.systems.find(system => system.name === 'Life Support');
  wards.name = 'Arcane Wards';
  wards.upgrades.push({id:'ward-upgrade',name:'Shield Matrix',hp:0,repair:0,ac:0,maxSpeed:0,toHit:0,damage:0,maxAmmo:0,reserveAmmo:0,shields:30});
  assert.equal(effectiveShieldMax(state.ship), 130);
  state.ship.shields.current = 130;
  wards.upgrades = [];
  state.ship.shields.current = Math.min(state.ship.shields.current, effectiveShieldMax(state.ship));
  assert.equal(state.ship.shields.current, 100);
});

test('system presets save, install, migrate, and survive a new encounter', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const helmId = created.state.ship.systems.find(system => system.name === 'Helm').id;
  let result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmSaveUpgradePreset',payload:{preset:{kind:'system',name:'Helm Overdrive',hp:5,maxSpeed:1,repair:2}}})});
  const preset = result.data.state.upgradeLibrary[0];
  assert.equal(preset.kind, 'system');
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmApplyUpgradePreset',payload:{presetId:preset.id,systemId:helmId}})});
  assert.equal(result.data.state.ship.systems.find(system => system.id === helmId).upgrades[0].name, 'Helm Overdrive');
  assert.equal(result.data.state.pilot.maxSpeed, 9);
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'dmNewState',payload:{shipName:'Next Full Ship'}})});
  assert.equal(result.data.state.upgradeLibrary[0].kind, 'system');
  assert.equal(migrateState(result.data.state.fullState).upgradeLibrary[0].maxSpeed, 1);
}));

test('corrected build retains the complete tabs and controls removed by the smaller replacement', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  for (const feature of ['Created Ships', 'Saves', 'private crew order', 'save-template', 'restore-backup', 'edit-enemy-system', 'select-target', 'engagementSide']) assert.match(app, new RegExp(feature));
  assert.match(app, /Add system upgrade/);
  assert.match(app, /System upgrade presets/);
});

test('saves from the smaller v6.9 data model migrate into the corrected full build', () => {
  const migrated = migrateState({
    ship: {
      name:'Imported 6.9 Ship', shields:55, shieldsMax:70, repairSupplies:6, heading:'SW', speed:5, maneuver:'Evasive Action',
      systems:[
        {id:'hull',name:'Hull Structure',category:'hull',hp:90,maxHp:100,baseAC:16,upgrades:[{name:'Frames',hpBonus:10,acBonus:2}]},
        {id:'helm',name:'Helm',category:'helm',hp:40,maxHp:40,upgrades:[{name:'Overdrive',maxSpeedBonus:1}]},
        {id:'controls',name:'Weapon Controls',category:'weapons',hp:40,maxHp:40,upgrades:[{name:'Director',toHitBonus:2,magazineBonus:1}]}
      ],
      weapons:[{name:'Imported Cannon',arc:'All',dice:'3d10+2',magazine:3,magazineMax:4,reserve:8,reserveMax:12,upgrades:[{name:'Scope',toHitBonus:1,damageBonus:2}]}],
      shipUpgrades:[{name:'Imported plating',acBonus:1,shieldBonus:5}], selectedTargetId:null
    },
    upgradeLibrary:[{id:'preset',type:'system',name:'Saved coils',maxSpeedBonus:2}], enemies:[], templates:[], orders:[], log:[]
  });
  assert.equal(migrated.schemaVersion, 14);
  assert.equal(migrated.ship.systems[0].upgrades[0].hp, 10);
  assert.equal(migrated.ship.systems[0].upgrades[0].ac, 2);
  assert.equal(migrated.ship.weapons[0].mount, 'All');
  assert.equal(migrated.ship.weapons[0].damage, '3d10+2');
  assert.equal(migrated.ship.weapons[0].upgrades[0].toHit, 1);
  assert.equal(migrated.ship.upgrades[0].ac, 1);
  assert.equal(migrated.upgradeLibrary[0].kind, 'system');
  assert.equal(migrated.upgradeLibrary[0].maxSpeed, 2);
  assert.equal(migrated.pilot.heading, 'SW');
  assert.equal(migrated.pilot.speed, 5);
});

test('Hull and Shield AC contributions disable independently at zero HP', () => {
  const state = defaultState();
  const hull = state.ship.systems.find(system => system.name === 'Hull Structure');
  const wards = state.ship.systems.find(system => system.name === 'Life Support');
  wards.name = 'Arcane Wards';
  hull.upgrades.push({id:'hull-ac',name:'Hull plating',hp:0,repair:0,ac:3,maxSpeed:0,toHit:0,damage:0,maxAmmo:0,reserveAmmo:0,shields:0});
  wards.upgrades.push({id:'shield-ac',name:'Deflection lattice',hp:0,repair:0,ac:2,maxSpeed:0,toHit:0,damage:0,maxAmmo:0,reserveAmmo:0,shields:0});
  state.ship.shields.baseAc = 4;
  state.ship.upgrades.push({id:'ship-ac',name:'Command ward',hull:0,shields:0,ac:1,toHit:0,damage:0,maxAmmo:0,reserveAmmo:0});
  state.pilot.maneuver = 'Evasive Action';
  state.pilot.speed = 5;
  let ac = playerShipAc(state.ship, state.pilot);
  assert.equal(ac.hullContribution, 18);
  assert.equal(ac.shieldContribution, 6);
  assert.equal(ac.shipUpgrades, 1);
  assert.equal(ac.evasion, 2);
  assert.equal(ac.total, 27);
  hull.current = 0;
  ac = playerShipAc(state.ship, state.pilot);
  assert.equal(ac.hullActive, false);
  assert.equal(ac.hullContribution, 0);
  assert.equal(ac.total, 9, 'Shield, ship-wide, and Evasion AC remain');
  hull.current = 10;
  state.ship.shields.current = 0;
  ac = playerShipAc(state.ship, state.pilot);
  assert.equal(ac.shieldActive, false);
  assert.equal(ac.shieldContribution, 0);
  assert.equal(ac.total, 21, 'Hull, ship-wide, and Evasion AC remain');
  hull.current = 0;
  ac = playerShipAc(state.ship, state.pilot);
  assert.equal(ac.total, 3, 'Only ship-wide and Evasion AC remain when Hull and Shields are at zero');
});

test('Enemy Presets support save, edit, independent copies, delete, campaign save, and new encounter persistence', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({shipName:'Preset Test'})})).data;
  const headers = {'content-type':'application/json','x-session-id':created.sessionId};
  const act = (type, payload={}) => jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type,payload})});
  let result = await act('dmAddEnemy',{enemy:{name:'Nautiloid Raider',ac:14,range:'Long',threat:'High',shields:{current:30,max:30},weapons:[{name:'Tentacle Cannon',damage:'3d10',mount:'Front',ammo:3,baseMaxAmmo:3,reserveAmmo:9,baseMaxReserveAmmo:9}]}});
  const enemyId = result.data.state.enemies[0].id;
  result = await act('dmSaveTemplate',{enemyId,name:'Raider Preset'});
  let preset = result.data.state.templates[0];
  assert.equal(preset.name, 'Raider Preset');
  assert.equal(preset.weapons[0].name, 'Tentacle Cannon');
  result = await act('dmUpdateTemplate',{template:{id:preset.id,name:'Raider Preset Mk II',ac:18,range:'Medium',threat:'Deadly',notes:'Reusable test preset',shields:{current:50,max:60}}});
  preset = result.data.state.templates[0];
  assert.equal(preset.ac, 18);
  assert.equal(preset.shields.max, 60);
  result = await act('dmUpsertTemplateSystem',{templateId:preset.id,system:{name:'Cloaking Vanes',current:25,max:25}});
  result = await act('dmUpsertTemplateWeapon',{templateId:preset.id,weapon:{name:'Void Bombard',damage:'4d10',mount:'All',ammo:2,baseMaxAmmo:2,reserveAmmo:6,baseMaxReserveAmmo:6,status:'Operational'}});
  preset = result.data.state.templates[0];
  const presetSystemIds = new Set(preset.systems.map(system => system.id));
  const presetWeaponIds = new Set(preset.weapons.map(weapon => weapon.id));
  result = await act('dmAddTemplate',{templateId:preset.id,name:'Encounter Copy'});
  const copy = result.data.state.enemies.find(enemy => enemy.name === 'Encounter Copy');
  assert.equal(copy.ac, 18);
  assert.equal(copy.systems.some(system => system.name === 'Cloaking Vanes'), true);
  assert.equal(copy.weapons.some(weapon => weapon.name === 'Void Bombard'), true);
  assert.ok(copy.systems.every(system => !presetSystemIds.has(system.id)), 'spawned systems receive independent IDs');
  assert.ok(copy.weapons.every(weapon => !presetWeaponIds.has(weapon.id)), 'spawned weapons receive independent IDs');
  await act('dmUpdateEnemy',{enemy:{id:copy.id,name:'Changed Copy',ac:9}});
  result = await jsonFetch(`${base}/api/rooms/${created.code}/state`,{headers:{'x-session-id':created.sessionId}});
  assert.equal(result.data.templates[0].ac, 18, 'editing an encounter copy does not change the preset');
  const exported = await jsonFetch(`${base}/api/rooms/${created.code}/export`,{headers:{'x-session-id':created.sessionId}});
  assert.equal(exported.data.templates[0].name, 'Raider Preset Mk II');
  await act('dmDeleteTemplate',{templateId:preset.id});
  assert.equal(rooms.get(created.code).state.templates.length, 0);
  result = await act('dmLoadState',{state:exported.data});
  assert.equal(result.data.state.templates[0].name, 'Raider Preset Mk II', 'campaign load restores presets');
  result = await act('dmNewState',{shipName:'Next Encounter'});
  assert.equal(result.data.state.templates[0].name, 'Raider Preset Mk II', 'new encounters retain reusable presets');
  const restoredPresetId = result.data.state.templates[0].id;
  result = await act('dmDeleteTemplate',{templateId:restoredPresetId});
  assert.equal(result.data.state.templates.length, 0);
}));

test('Enemy Presets UI exposes full reusable-template controls and autosave coverage', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  for (const feature of ['Enemy Presets / Created Ships','Save encounter enemy as preset','Add independent copy','Edit preset stats','Add system','Add weapon','Delete preset','dmUpdateTemplate','dmUpsertTemplateSystem','dmUpsertTemplateWeapon']) assert.match(app, new RegExp(feature));
  assert.match(app, /spelljammerAutosave/);
  assert.match(app, /state\.fullState/);
  assert.match(app, /enemies, templates, orders/);
});

test('DM-only combat tracker includes enemies, optionally adds the player ship, and advances initiative rounds', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({shipName:'Astral Wren',dmPin:'2468'})})).data;
  const headers = {'content-type':'application/json','x-session-id':created.sessionId};
  const act = (type, payload={}) => jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type,payload})});
  let result = await act('dmAddEnemy',{enemy:{name:'Raider',ac:14,weapons:[{name:'Bombard',damage:'3d10',mount:'Front'}]}});
  const raiderId = result.data.state.enemies[0].id;
  result = await act('dmAddEnemy',{enemy:{name:'Dreadnought',ac:18,weapons:[{name:'Heavy Cannon',damage:'4d10',mount:'All'}]}});
  const dreadnoughtId = result.data.state.enemies.find(enemy => enemy.name === 'Dreadnought').id;
  await act('dmTogglePlayerCombatant',{include:true});
  await act('dmSetCombatantInitiative',{combatantId:raiderId,initiative:12});
  await act('dmSetCombatantInitiative',{combatantId:'player-ship',initiative:15});
  await act('dmSetCombatantInitiative',{combatantId:dreadnoughtId,initiative:18});
  result = await act('dmAdvanceCombatTurn');
  assert.equal(result.data.state.combatTracker.activeCombatantId,dreadnoughtId);
  result = await act('dmAdvanceCombatTurn');
  assert.equal(result.data.state.combatTracker.activeCombatantId,'player-ship');
  result = await act('dmAdvanceCombatTurn');
  assert.equal(result.data.state.combatTracker.activeCombatantId,raiderId);
  result = await act('dmAdvanceCombatTurn');
  assert.equal(result.data.state.combatTracker.activeCombatantId,dreadnoughtId);
  assert.equal(result.data.state.combatTracker.round,2);
  const exported = await jsonFetch(`${base}/api/rooms/${created.code}/export`,{headers:{'x-session-id':created.sessionId}});
  assert.equal(exported.data.combatTracker.includePlayerShip,true);
  assert.equal(exported.data.combatTracker.initiatives['player-ship'],15);
}));

test('combat tracker is private to the DM and rejects crew changes', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const joined = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Crew',role:'captain'})})).data;
  assert.equal(joined.state.combatTracker,undefined);
  const denied = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':joined.sessionId},body:JSON.stringify({type:'dmTogglePlayerCombatant',payload:{include:true}})});
  assert.equal(denied.response.status,400);
  assert.match(denied.data.error,/DM access required/);
}));

test('combat tracker migration filters stale combatants and preserves valid state', () => {
  const raw = defaultState('Migrated Tracker');
  raw.enemies = [{name:'Valid Enemy'}];
  const migratedOnce = migrateState(raw);
  const enemyId = migratedOnce.enemies[0].id;
  migratedOnce.combatTracker = {includePlayerShip:true,round:4,activeCombatantId:enemyId,initiatives:{[enemyId]:17,'player-ship':13,stale:99}};
  const migrated = migrateState(migratedOnce);
  assert.equal(migrated.combatTracker.round,4);
  assert.equal(migrated.combatTracker.activeCombatantId,enemyId);
  assert.equal(migrated.combatTracker.initiatives[enemyId],17);
  assert.equal(migrated.combatTracker.initiatives['player-ship'],13);
  assert.equal(migrated.combatTracker.initiatives.stale,undefined);
});

test('compact Enemy Presets and the DM Combat Tracker are present in the full UI', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  for (const feature of ['Combat Tracker','DM ONLY','Add player ship','Every encounter enemy appears automatically','Set initiative','Next turn','one system per line']) assert.match(app,new RegExp(feature));
  assert.match(app,/role === 'dm'.*combat/);
  assert.match(app,/dmTogglePlayerCombatant/);
  assert.match(app,/dmAdvanceCombatTurn/);
  assert.match(css,/\.preset-system-line/);
  assert.match(css,/\.combat-detail-line/);
  assert.match(css,/\.active-combatant/);
});

test('editable base To Hit is preserved for player, enemy, presets, and migration', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({shipName:'To Hit Test',dmPin:'2468'})})).data;
  const headers = {'content-type':'application/json','x-session-id':created.sessionId};
  const act = (type, payload={}) => jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type,payload})});
  const playerWeapon = created.state.ship.weapons[0];
  let result = await act('dmUpsertWeapon',{weapon:{...playerWeapon,toHit:6}});
  const updatedPlayerWeapon = result.data.state.ship.weapons.find(weapon => weapon.id === playerWeapon.id);
  assert.equal(updatedPlayerWeapon.toHit,6);
  assert.equal(updatedPlayerWeapon.bonusBreakdown.baseToHit,6);
  result = await act('dmAddEnemy',{enemy:{name:'Gith Raider',weapons:[{name:'Bombard',damage:'3d10',toHit:8,mount:'Front'}]}});
  const enemy = result.data.state.enemies[0];
  assert.equal(enemy.weapons[0].toHit,8);
  result = await act('dmSaveTemplate',{enemyId:enemy.id,name:'Gith Raider Preset'});
  assert.equal(result.data.state.templates[0].weapons[0].toHit,8);
  const exported = await jsonFetch(`${base}/api/rooms/${created.code}/export`,{headers:{'x-session-id':created.sessionId}});
  const migrated = migrateState(exported.data);
  assert.equal(migrated.ship.weapons[0].toHit,6);
  assert.equal(migrated.enemies[0].weapons[0].toHit,8);
  assert.equal(migrated.templates[0].weapons[0].toHit,8);
}));

test('one DM action rolls every enemy initiative and preserves the player ship initiative', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const headers = {'content-type':'application/json','x-session-id':created.sessionId};
  const act = (type, payload={}) => jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type,payload})});
  let result = await act('dmAddEnemy',{enemy:{name:'Raider One'}});
  const firstId = result.data.state.enemies[0].id;
  result = await act('dmAddEnemy',{enemy:{name:'Raider Two'}});
  const secondId = result.data.state.enemies.find(enemy => enemy.name === 'Raider Two').id;
  await act('dmTogglePlayerCombatant',{include:true});
  await act('dmSetCombatantInitiative',{combatantId:'player-ship',initiative:17});
  result = await act('dmRollEnemyInitiatives');
  assert.equal(result.data.state.combatTracker.initiatives['player-ship'],17);
  for (const enemyId of [firstId,secondId]) assert.ok(result.data.state.combatTracker.initiatives[enemyId] >= 1 && result.data.state.combatTracker.initiatives[enemyId] <= 20);
  assert.equal(result.data.state.combatTracker.lastEnemyRoll.rolls.length,2);
}));

test('crew cannot roll enemy initiative', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const joined = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Crew',role:'captain'})})).data;
  const denied = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':joined.sessionId},body:JSON.stringify({type:'dmRollEnemyInitiatives',payload:{}})});
  assert.equal(denied.response.status,400);
  assert.match(denied.data.error,/DM access required/);
}));

test('full restored UI contains enemy initiative, base To Hit, and clear-on-focus numeric entry', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  for (const feature of ['Roll all enemy initiatives','dmRollEnemyInitiatives','Base +To Hit','baseToHit','quick-number','quickEditing','Enemy Presets / Created Ships','Upgrade Library','Combat Tracker']) assert.match(app,new RegExp(feature.replace(/[+]/g,'\\+')));
});

test('DM can add and update a player-side drone visible to every crew role', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const headers = {'content-type':'application/json','x-session-id':created.sessionId};
  let result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type:'dmAddDrone',payload:{drone:{name:'Copper Wasp',current:18,max:24,ac:17,notes:'Scout support'}}})});
  const drone = result.data.state.drones[0];
  assert.equal(drone.name,'Copper Wasp');
  assert.equal(drone.current,18);
  assert.equal(drone.max,24);
  assert.equal(drone.ac,17);
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type:'dmUpdateDrone',payload:{drone:{...drone,current:9,ac:19}}})});
  assert.equal(result.data.state.drones[0].current,9);
  assert.equal(result.data.state.drones[0].ac,19);
  const crew = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Pilot',role:'pilot'})})).data;
  assert.deepEqual(crew.state.drones.map(item => ({name:item.name,current:item.current,max:item.max,ac:item.ac})), [{name:'Copper Wasp',current:9,max:24,ac:19}]);
}));

test('allied drone weapons support full stats and survive campaign migration', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const headers = {'content-type':'application/json','x-session-id':created.sessionId};
  let result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type:'dmAddDrone',payload:{drone:{name:'Aegis Drone',current:30,max:30,ac:16}}})});
  const droneId = result.data.state.drones[0].id;
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type:'dmUpsertDroneWeapon',payload:{droneId,weapon:{name:'Arc Bolt',damage:'2d8',toHit:5,mount:'All',ammo:3,baseMaxAmmo:3,reserveAmmo:6,baseMaxReserveAmmo:6,status:'Operational'}}})});
  const weapon = result.data.state.drones[0].weapons[0];
  assert.equal(weapon.name,'Arc Bolt');
  assert.equal(weapon.damage,'2d8');
  assert.equal(weapon.toHit,5);
  const exported = (await jsonFetch(`${base}/api/rooms/${created.code}/export`,{headers:{'x-session-id':created.sessionId}})).data;
  const migrated = migrateState(exported);
  assert.equal(migrated.drones[0].id,droneId);
  assert.equal(migrated.drones[0].weapons[0].baseMaxReserveAmmo,6);
}));

test('allied drones automatically join the Combat Tracker and can roll initiative', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const headers = {'content-type':'application/json','x-session-id':created.sessionId};
  let result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type:'dmAddDrone',payload:{drone:{name:'Ward Drone',max:40,current:40,ac:18}}})});
  const droneId = result.data.state.drones[0].id;
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type:'dmRollDroneInitiatives',payload:{}})});
  assert.ok(result.data.state.combatTracker.initiatives[droneId] >= 1 && result.data.state.combatTracker.initiatives[droneId] <= 20);
  assert.equal(result.data.state.combatTracker.lastDroneRoll.rolls[0].droneId,droneId);
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type:'dmSetActiveCombatant',payload:{combatantId:droneId}})});
  assert.equal(result.data.state.combatTracker.activeCombatantId,droneId);
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type:'dmRemoveDrone',payload:{droneId}})});
  assert.equal(result.data.state.drones.length,0);
  assert.equal(result.data.state.combatTracker.initiatives[droneId],undefined);
  assert.equal(result.data.state.combatTracker.activeCombatantId,null);
}));

test('crew cannot create drones and the full UI exposes drone management', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const joined = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Crew',role:'captain'})})).data;
  const denied = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':joined.sessionId},body:JSON.stringify({type:'dmAddDrone',payload:{drone:{name:'Unauthorized'}}})});
  assert.equal(denied.response.status,400);
  assert.match(denied.data.error,/DM access required/);
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  for (const feature of ['renderDrones','Add allied drone','dmAddDrone','dmUpsertDroneWeapon','Roll all drone initiatives','PLAYER SIDE · ALLIED DRONE']) assert.match(app,new RegExp(feature));
}));

test('enemy deletion clears tracker, roll summary, active turn, and crew target references', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const dmHeaders = {'content-type':'application/json','x-session-id':created.sessionId};
  const act = (type, payload={}) => jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:dmHeaders,body:JSON.stringify({type,payload})});
  let result = await act('dmAddEnemy',{enemy:{name:'Disposable Raider'}});
  const enemyId = result.data.state.enemies[0].id;
  await act('dmTogglePlayerCombatant',{include:true});
  await act('dmSetCombatantInitiative',{combatantId:'player-ship',initiative:10});
  await act('dmRollEnemyInitiatives');
  await act('dmSetActiveCombatant',{combatantId:enemyId});
  const crew = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Gunner',role:'gunner'})})).data;
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':crew.sessionId},body:JSON.stringify({type:'selectTarget',payload:{enemyId}})});
  result = await act('dmRemoveEnemy',{enemyId});
  assert.equal(result.data.state.enemies.length,0);
  assert.equal(result.data.state.combatTracker.initiatives[enemyId],undefined);
  assert.equal(result.data.state.combatTracker.lastEnemyRoll.rolls.length,0);
  assert.equal(result.data.state.combatTracker.activeCombatantId,'player-ship');
  const crewState = (await jsonFetch(`${base}/api/rooms/${created.code}/state`, {headers:{'x-session-id':crew.sessionId}})).data;
  assert.equal(crewState.me.targetId,null);
  assert.match(result.data.state.log.at(-1).text,/removed enemy Disposable Raider/);
}));

test('drone presets preserve a complete loadout and deploy independent copies', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const headers = {'content-type':'application/json','x-session-id':created.sessionId};
  const act = (type, payload={}) => jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type,payload})});
  let result = await act('dmAddDrone',{drone:{name:'Iron Moth',current:21,max:30,ac:18,notes:'Boarding escort'}});
  const originalId = result.data.state.drones[0].id;
  result = await act('dmUpsertDroneWeapon',{droneId:originalId,weapon:{name:'Pulse Lance',damage:'3d8+2',toHit:7,mount:'Front',ammo:2,baseMaxAmmo:4,reserveAmmo:9,baseMaxReserveAmmo:12,status:'Damaged',upgrades:[{name:'Focused crystal',toHit:2,damage:1}]}});
  result = await act('dmSaveDronePreset',{droneId:originalId,name:'Iron Moth Mk II'});
  const preset = result.data.state.dronePresets[0];
  assert.equal(preset.name,'Iron Moth Mk II');
  assert.equal(preset.current,21);
  assert.equal(preset.ac,18);
  assert.equal(preset.weapons[0].reserveAmmo,9);
  assert.equal(preset.weapons[0].status,'Damaged');
  assert.equal(preset.weapons[0].upgrades[0].name,'Focused crystal');
  result = await act('dmAddDronePreset',{presetId:preset.id,name:'Iron Moth Alpha'});
  result = await act('dmAddDronePreset',{presetId:preset.id,name:'Iron Moth Beta'});
  assert.equal(result.data.state.drones.length,3);
  const copies = result.data.state.drones.filter(drone => drone.id !== originalId);
  assert.deepEqual(copies.map(drone => drone.name),['Iron Moth Alpha','Iron Moth Beta']);
  assert.notEqual(copies[0].id,copies[1].id);
  assert.notEqual(copies[0].weapons[0].id,copies[1].weapons[0].id);
  assert.equal(copies[0].weapons[0].damage,'3d8+2');
}));

test('deleting a drone preset does not remove deployed drones and crew cannot manage presets', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const dmHeaders = {'content-type':'application/json','x-session-id':created.sessionId};
  const act = (type, payload={}) => jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:dmHeaders,body:JSON.stringify({type,payload})});
  let result = await act('dmAddDrone',{drone:{name:'Ward Sprite',max:20,current:20,ac:16}});
  const droneId = result.data.state.drones[0].id;
  result = await act('dmSaveDronePreset',{droneId,name:'Ward Sprite Preset'});
  const presetId = result.data.state.dronePresets[0].id;
  result = await act('dmAddDronePreset',{presetId,name:'Ward Sprite Two'});
  result = await act('dmDeleteDronePreset',{presetId});
  assert.equal(result.data.state.dronePresets.length,0);
  assert.equal(result.data.state.drones.length,2);
  const crew = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Crew',role:'captain'})})).data;
  assert.deepEqual(crew.state.dronePresets,[]);
  const denied = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':crew.sessionId},body:JSON.stringify({type:'dmSaveDronePreset',payload:{droneId}})});
  assert.equal(denied.response.status,400);
  assert.match(denied.data.error,/DM access required/);
}));

test('drone presets survive export, migration, autosave state, and New Encounter', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const headers = {'content-type':'application/json','x-session-id':created.sessionId};
  const act = (type, payload={}) => jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type,payload})});
  let result = await act('dmAddDrone',{drone:{name:'Save Test Drone',current:11,max:15,ac:14}});
  result = await act('dmSaveDronePreset',{droneId:result.data.state.drones[0].id,name:'Persistent Drone'});
  const exported = (await jsonFetch(`${base}/api/rooms/${created.code}/export`,{headers:{'x-session-id':created.sessionId}})).data;
  assert.equal(exported.dronePresets[0].name,'Persistent Drone');
  assert.equal(migrateState(exported).dronePresets[0].current,11);
  result = await act('dmNewState',{shipName:'New Ship'});
  assert.equal(result.data.state.ship.name,'New Ship');
  assert.equal(result.data.state.drones.length,0);
  assert.equal(result.data.state.dronePresets[0].name,'Persistent Drone');
}));

test('full UI exposes enemy deletion and drone preset controls in the requested workspaces', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  for (const feature of ['Delete enemy ship','DM Workshop','Combat Tracker','Drone Presets','Save as preset','Deploy copy','Delete preset','dmSaveDronePreset','dmAddDronePreset','dmDeleteDronePreset']) assert.match(app,new RegExp(feature));
  assert.match(app,/data-action="remove-enemy"/);
  assert.match(app,/open-drone-presets/);
});

test('players can join and switch to the Drone Controller station', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const joined = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Radu',role:'drone_controller'})})).data;
  assert.equal(joined.state.me.role,'drone_controller');
  assert.ok(joined.state.roles.includes('drone_controller'));
  const changed = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':joined.sessionId},body:JSON.stringify({type:'changeRole',payload:{role:'gunner'}})});
  assert.equal(changed.data.state.me.role,'gunner');
  const returned = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':joined.sessionId},body:JSON.stringify({type:'changeRole',payload:{role:'drone_controller'}})});
  assert.equal(returned.data.state.me.role,'drone_controller');
}));

test('DM assigns one deployed drone to a Drone Controller and private session IDs stay filtered', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const dmHeaders = {'content-type':'application/json','x-session-id':created.sessionId};
  const controller = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Controller',role:'drone_controller'})})).data;
  let result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:dmHeaders,body:JSON.stringify({type:'dmAddDrone',payload:{drone:{name:'Wasp',current:20,max:20,ac:16}}})});
  const droneId = result.data.state.drones[0].id;
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:dmHeaders,body:JSON.stringify({type:'dmAssignDroneController',payload:{droneId,sessionId:controller.sessionId}})});
  assert.equal(result.data.state.drones[0].controllerSessionId,controller.sessionId);
  assert.equal(result.data.state.drones[0].controllerName,'Controller');
  const playerState = (await jsonFetch(`${base}/api/rooms/${created.code}/state`, {headers:{'x-session-id':controller.sessionId}})).data;
  assert.equal(playerState.drones[0].assignedToMe,true);
  assert.equal(playerState.drones[0].controllerName,'Controller');
  assert.equal(playerState.drones[0].controllerSessionId,undefined);
}));

test('assigned Drone Controller attacks an enemy with server-authorized ammo, bonus, shields, and random system damage', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const dmHeaders = {'content-type':'application/json','x-session-id':created.sessionId};
  const controller = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Radu',role:'drone_controller'})})).data;
  const actDm = (type,payload={}) => jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:dmHeaders,body:JSON.stringify({type,payload})});
  let result = await actDm('dmAddEnemy',{enemy:{name:'Raider',shields:{current:4,max:4},systems:[{name:'Hull',current:20,max:20}]}});
  const enemyId = result.data.state.enemies[0].id;
  result = await actDm('dmAddDrone',{drone:{name:'Wasp',current:20,max:20,ac:16,weapons:[{name:'Stinger',damage:'2d8',toHit:5,ammo:2,baseMaxAmmo:2,reserveAmmo:4,baseMaxReserveAmmo:4,status:'Operational',upgrades:[{name:'Focused emitter',toHit:1,damage:2}]}]}});
  const droneId = result.data.state.drones[0].id;
  const weaponId = result.data.state.drones[0].weapons[0].id;
  await actDm('dmAssignDroneController',{droneId,sessionId:controller.sessionId});
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':controller.sessionId},body:JSON.stringify({type:'droneAttack',payload:{droneId,weaponId,enemyId,damage:6}})});
  assert.equal(result.response.status,200);
  assert.equal(result.data.state.drones[0].weapons[0].ammo,1);
  const exact = (await jsonFetch(`${base}/api/rooms/${created.code}/state`, {headers:{'x-session-id':created.sessionId}})).data;
  assert.equal(exact.enemies[0].shields.current,0);
  assert.equal(exact.enemies[0].systems[0].current,16);
  assert.match(exact.log.at(-1).text,/Radu controlled Wasp and fired Stinger/);
  assert.match(exact.log.at(-1).text,/6 rolled \+2 bonus = 8/);
}));

test('server rejects forged drone control by another player without spending ammunition', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const dmHeaders = {'content-type':'application/json','x-session-id':created.sessionId};
  const one = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'One',role:'drone_controller'})})).data;
  const two = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Two',role:'drone_controller'})})).data;
  const actDm = (type,payload={}) => jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:dmHeaders,body:JSON.stringify({type,payload})});
  let result = await actDm('dmAddEnemy',{enemy:{name:'Target',shields:{current:0,max:0},systems:[{name:'Hull',current:10,max:10}]}});
  const enemyId = result.data.state.enemies[0].id;
  result = await actDm('dmAddDrone',{drone:{name:'Assigned',weapons:[{name:'Gun',ammo:1,baseMaxAmmo:1,reserveAmmo:0,baseMaxReserveAmmo:0}]}});
  const drone = result.data.state.drones[0];
  await actDm('dmAssignDroneController',{droneId:drone.id,sessionId:one.sessionId});
  const denied = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':two.sessionId},body:JSON.stringify({type:'droneAttack',payload:{droneId:drone.id,weaponId:drone.weapons[0].id,enemyId,damage:3}})});
  assert.equal(denied.response.status,400);
  assert.match(denied.data.error,/not assigned/i);
  const exact = (await jsonFetch(`${base}/api/rooms/${created.code}/state`, {headers:{'x-session-id':created.sessionId}})).data;
  assert.equal(exact.drones[0].weapons[0].ammo,1);
  assert.equal(exact.enemies[0].systems[0].current,10);
}));

test('assigned Drone Controller reloads from finite reserve and receives a partial reload', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const dmHeaders = {'content-type':'application/json','x-session-id':created.sessionId};
  const controller = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Loader',role:'drone_controller'})})).data;
  let result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:dmHeaders,body:JSON.stringify({type:'dmAddDrone',payload:{drone:{name:'Moth',weapons:[{name:'Repeater',ammo:0,baseMaxAmmo:4,reserveAmmo:2,baseMaxReserveAmmo:2}]}}})});
  const drone = result.data.state.drones[0];
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:dmHeaders,body:JSON.stringify({type:'dmAssignDroneController',payload:{droneId:drone.id,sessionId:controller.sessionId}})});
  result = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':controller.sessionId},body:JSON.stringify({type:'droneReload',payload:{droneId:drone.id,weaponId:drone.weapons[0].id}})});
  assert.equal(result.data.state.drones[0].weapons[0].ammo,2);
  assert.equal(result.data.state.drones[0].weapons[0].reserveAmmo,0);
  const denied = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':controller.sessionId},body:JSON.stringify({type:'droneReload',payload:{droneId:drone.id,weaponId:drone.weapons[0].id}})});
  assert.equal(denied.response.status,400);
  assert.match(denied.data.error,/no reserve ammunition/i);
}));

test('optional turn enforcement blocks off-turn drone actions and permits the active drone', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const dmHeaders = {'content-type':'application/json','x-session-id':created.sessionId};
  const controller = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Controller',role:'drone_controller'})})).data;
  const actDm = (type,payload={}) => jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:dmHeaders,body:JSON.stringify({type,payload})});
  let result = await actDm('dmAddEnemy',{enemy:{name:'Target',shields:{current:0,max:0},systems:[{name:'Hull',current:20,max:20}]}});
  const enemyId = result.data.state.enemies[0].id;
  result = await actDm('dmAddDrone',{drone:{name:'Turn Drone',weapons:[{name:'Bolt',ammo:2,baseMaxAmmo:2,reserveAmmo:2,baseMaxReserveAmmo:2}]}});
  const drone = result.data.state.drones[0];
  await actDm('dmAssignDroneController',{droneId:drone.id,sessionId:controller.sessionId});
  await actDm('dmTogglePlayerCombatant',{include:true});
  await actDm('dmSetActiveCombatant',{combatantId:'player-ship'});
  await actDm('dmSetDroneTurnEnforcement',{value:true});
  const controllerHeaders = {'content-type':'application/json','x-session-id':controller.sessionId};
  let attempt = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:controllerHeaders,body:JSON.stringify({type:'droneAttack',payload:{droneId:drone.id,weaponId:drone.weapons[0].id,enemyId,damage:2}})});
  assert.equal(attempt.response.status,400);
  assert.match(attempt.data.error,/not Turn Drone's active turn/);
  await actDm('dmSetActiveCombatant',{combatantId:drone.id});
  attempt = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:controllerHeaders,body:JSON.stringify({type:'droneAttack',payload:{droneId:drone.id,weaponId:drone.weapons[0].id,enemyId,damage:2}})});
  assert.equal(attempt.response.status,200);
  assert.equal(attempt.data.state.drones[0].weapons[0].ammo,1);
}));

test('assigning a controller moves the link and switching away clears it', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).data;
  const dmHeaders = {'content-type':'application/json','x-session-id':created.sessionId};
  const controller = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Controller',role:'drone_controller'})})).data;
  const actDm = (type,payload={}) => jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:dmHeaders,body:JSON.stringify({type,payload})});
  let result = await actDm('dmAddDrone',{drone:{name:'First'}});
  const firstId = result.data.state.drones[0].id;
  result = await actDm('dmAddDrone',{drone:{name:'Second'}});
  const secondId = result.data.state.drones[1].id;
  await actDm('dmAssignDroneController',{droneId:firstId,sessionId:controller.sessionId});
  result = await actDm('dmAssignDroneController',{droneId:secondId,sessionId:controller.sessionId});
  assert.equal(result.data.state.drones.find(drone=>drone.id===firstId).controllerSessionId,null);
  assert.equal(result.data.state.drones.find(drone=>drone.id===secondId).controllerSessionId,controller.sessionId);
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers:{'content-type':'application/json','x-session-id':controller.sessionId},body:JSON.stringify({type:'changeRole',payload:{role:'crew'}})});
  const exact = (await jsonFetch(`${base}/api/rooms/${created.code}/state`, {headers:{'x-session-id':created.sessionId}})).data;
  assert.equal(exact.drones.find(drone=>drone.id===secondId).controllerSessionId,null);
}));

test('drone presets clear controller assignments while campaign migration preserves deployed assignments', () => {
  const raw = defaultState('Assignment Save');
  raw.drones = [{id:'drone-one',name:'Assigned Drone',current:12,max:12,ac:15,controllerSessionId:'session-one',controllerName:'Radu',weapons:[]}];
  raw.dronePresets = [{id:'preset-one',name:'Preset Drone',current:12,max:12,ac:15,controllerSessionId:'session-one',controllerName:'Radu',weapons:[]}];
  raw.combatTracker.enforceDroneTurns = true;
  const migrated = migrateState(raw);
  assert.equal(migrated.drones[0].controllerSessionId,'session-one');
  assert.equal(migrated.drones[0].controllerName,'Radu');
  assert.equal(migrated.dronePresets[0].controllerSessionId,null);
  assert.equal(migrated.dronePresets[0].controllerName,null);
  assert.equal(migrated.combatTracker.enforceDroneTurns,true);
});

test('full v6.13.1 UI is retained and exposes the integrated Drone Controller controls', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  for (const feature of ['renderDroneController','DM-selected controller','Drone control assignments','Fire assigned drone weapon','droneAttack','droneReload','dmAssignDroneController','Drone Controller turn enforcement']) assert.match(app,new RegExp(feature));
  assert.match(html,/value="drone_controller">Drone Controller/);
  for (const retained of ['Enemy Presets','Upgrade Library','Combat Tracker','DM Workshop','Lookout']) assert.match(app,new RegExp(retained));
});

test('DM enemy attack spends selected weapon ammo and damages player-ship shields', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'DM',shipName:'Astral Wren',dmPin:'2468'})})).data;
  const headers = {'content-type':'application/json','x-session-id':created.sessionId};
  const added = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type:'dmAddEnemy',payload:{enemy:{name:'Red Corsair',systems:[{name:'Hull',current:30,max:30}],weapons:[{name:'Bombard',damage:'3d10',ammo:2,baseMaxAmmo:2,reserveAmmo:4,baseMaxReserveAmmo:4,status:'Operational'}]}}})});
  const enemy = added.data.state.enemies[0], weapon = enemy.weapons[0];
  const fired = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type:'dmEnemyAttack',payload:{enemyId:enemy.id,weaponId:weapon.id,targetType:'player-ship',damage:12}})});
  assert.equal(fired.response.status,200);
  assert.equal(fired.data.state.enemies[0].weapons[0].ammo,1);
  assert.equal(fired.data.state.ship.shields.current,88);
  assert.match(fired.data.state.log.at(-1).text,/Red Corsair.*Bombard.*Astral Wren/);
  assert.match(fired.data.state.log.at(-1).text,/ammo 1\/2, reserve 4\/4/);
}));

test('enemy attack overflows player shields into one random live system', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const headers = {'content-type':'application/json','x-session-id':created.sessionId};
  await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type:'dmSetResource',payload:{resource:'shields',current:3,max:100}})});
  const added = await jsonFetch(`${base}/api/rooms/${created.code}/action`, {method:'POST',headers,body:JSON.stringify({type:'dmAddEnemy',payload:{enemy:{name:'Ram Ship',weapons:[{name:'Cannon',damage:'2d10',ammo:1,baseMaxAmmo:1,reserveAmmo:0,baseMaxReserveAmmo:0}]}}})});
  const enemy=added.data.state.enemies[0], before=added.data.state.ship.hull.current;
  const fired=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers,body:JSON.stringify({type:'dmEnemyAttack',payload:{enemyId:enemy.id,weaponId:enemy.weapons[0].id,targetType:'player-ship',damage:10}})});
  assert.equal(fired.data.state.ship.shields.current,0);
  assert.equal(fired.data.state.ship.hull.current,before-7);
  assert.match(fired.data.state.log.at(-1).text,/3 shield \/ 7 system damage/);
}));

test('DM enemy attack can target an allied drone and reduce its HP directly', async () => withServer(async base => {
  const created=(await jsonFetch(`${base}/api/rooms`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const headers={'content-type':'application/json','x-session-id':created.sessionId};
  const drone=(await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers,body:JSON.stringify({type:'dmAddDrone',payload:{drone:{name:'Ward Drone',current:25,max:25,ac:15}}})})).data.state.drones[0];
  const added=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers,body:JSON.stringify({type:'dmAddEnemy',payload:{enemy:{name:'Hunter',weapons:[{name:'Needler',damage:'2d6',ammo:2,baseMaxAmmo:2,reserveAmmo:3,baseMaxReserveAmmo:3}]}}})});
  const enemy=added.data.state.enemies[0];
  const fired=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers,body:JSON.stringify({type:'dmEnemyAttack',payload:{enemyId:enemy.id,weaponId:enemy.weapons[0].id,targetType:'drone',targetId:drone.id,damage:9}})});
  assert.equal(fired.data.state.drones[0].current,16);
  assert.equal(fired.data.state.enemies[0].weapons[0].ammo,1);
  assert.match(fired.data.state.log.at(-1).text,/allied drone Ward Drone/);
}));

test('empty enemy magazine blocks attack without changing target', async () => withServer(async base => {
  const created=(await jsonFetch(`${base}/api/rooms`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const headers={'content-type':'application/json','x-session-id':created.sessionId};
  const added=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers,body:JSON.stringify({type:'dmAddEnemy',payload:{enemy:{name:'Dry Ship',weapons:[{name:'Dry Gun',ammo:0,baseMaxAmmo:2,reserveAmmo:2,baseMaxReserveAmmo:2}]}}})});
  const enemy=added.data.state.enemies[0], shields=added.data.state.ship.shields.current;
  const rejected=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers,body:JSON.stringify({type:'dmEnemyAttack',payload:{enemyId:enemy.id,weaponId:enemy.weapons[0].id,targetType:'player-ship',damage:8}})});
  assert.equal(rejected.response.status,400);assert.match(rejected.data.error,/no loaded ammunition/);
  const state=(await jsonFetch(`${base}/api/rooms/${created.code}/state`,{headers:{'x-session-id':created.sessionId}})).data;
  assert.equal(state.ship.shields.current,shields);assert.equal(state.enemies[0].weapons[0].ammo,0);
}));

test('invalid enemy target is rejected before ammunition is consumed', async () => withServer(async base => {
  const created=(await jsonFetch(`${base}/api/rooms`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const headers={'content-type':'application/json','x-session-id':created.sessionId};
  const added=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers,body:JSON.stringify({type:'dmAddEnemy',payload:{enemy:{name:'Careful Ship',weapons:[{name:'Gun',ammo:2,baseMaxAmmo:2,reserveAmmo:0,baseMaxReserveAmmo:0}]}}})});
  const enemy=added.data.state.enemies[0];
  const rejected=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers,body:JSON.stringify({type:'dmEnemyAttack',payload:{enemyId:enemy.id,weaponId:enemy.weapons[0].id,targetType:'drone',targetId:'missing',damage:5}})});
  assert.equal(rejected.response.status,400);assert.match(rejected.data.error,/Target drone not found/);
  const state=(await jsonFetch(`${base}/api/rooms/${created.code}/state`,{headers:{'x-session-id':created.sessionId}})).data;
  assert.equal(state.enemies[0].weapons[0].ammo,2);
}));

test('DM enemy reload transfers finite reserve and supports a partial reload', async () => withServer(async base => {
  const created=(await jsonFetch(`${base}/api/rooms`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const headers={'content-type':'application/json','x-session-id':created.sessionId};
  const added=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers,body:JSON.stringify({type:'dmAddEnemy',payload:{enemy:{name:'Reload Ship',weapons:[{name:'Repeater',ammo:1,baseMaxAmmo:5,reserveAmmo:2,baseMaxReserveAmmo:2}]}}})});
  const enemy=added.data.state.enemies[0];
  const reloaded=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers,body:JSON.stringify({type:'dmEnemyReload',payload:{enemyId:enemy.id,weaponId:enemy.weapons[0].id}})});
  const weapon=reloaded.data.state.enemies[0].weapons[0];
  assert.equal(weapon.ammo,3);assert.equal(weapon.reserveAmmo,0);
  const rejected=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers,body:JSON.stringify({type:'dmEnemyReload',payload:{enemyId:enemy.id,weaponId:weapon.id}})});
  assert.equal(rejected.response.status,400);assert.match(rejected.data.error,/no reserve ammunition/);
}));

test('crew cannot control enemy attacks or enemy reloads', async () => withServer(async base => {
  const created=(await jsonFetch(`${base}/api/rooms`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const dmHeaders={'content-type':'application/json','x-session-id':created.sessionId};
  const added=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers:dmHeaders,body:JSON.stringify({type:'dmAddEnemy',payload:{enemy:{name:'Locked Ship',weapons:[{name:'Locked Gun',ammo:1,baseMaxAmmo:2,reserveAmmo:1,baseMaxReserveAmmo:1}]}}})});
  const enemy=added.data.state.enemies[0];
  const crew=(await jsonFetch(`${base}/api/rooms/${created.code}/join`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Crew',role:'gunner'})})).data;
  const crewHeaders={'content-type':'application/json','x-session-id':crew.sessionId};
  for (const body of [
    {type:'dmEnemyAttack',payload:{enemyId:enemy.id,weaponId:enemy.weapons[0].id,targetType:'player-ship',damage:4}},
    {type:'dmEnemyReload',payload:{enemyId:enemy.id,weaponId:enemy.weapons[0].id}}
  ]) {
    const result=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers:crewHeaders,body:JSON.stringify(body)});
    assert.equal(result.response.status,400);assert.match(result.data.error,/DM access required/);
  }
}));

test('enemy ship and weapon damage upgrades apply once to enemy attack', async () => withServer(async base => {
  const created=(await jsonFetch(`${base}/api/rooms`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const headers={'content-type':'application/json','x-session-id':created.sessionId};
  const added=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers,body:JSON.stringify({type:'dmAddEnemy',payload:{enemy:{name:'Upgraded Ship',upgrades:[{name:'Ship amplifier',damage:3}],weapons:[{name:'Boosted Gun',ammo:1,baseMaxAmmo:1,reserveAmmo:0,baseMaxReserveAmmo:0,upgrades:[{name:'Weapon amplifier',damage:2}]}]}}})});
  const enemy=added.data.state.enemies[0];
  const fired=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers,body:JSON.stringify({type:'dmEnemyAttack',payload:{enemyId:enemy.id,weaponId:enemy.weapons[0].id,targetType:'player-ship',damage:10}})});
  assert.equal(fired.data.state.ship.shields.current,85);
  assert.match(fired.data.state.log.at(-1).text,/10 rolled \+5 bonus = 15/);
}));

test('full Combat Tracker UI exposes enemy target, fire, reload, and ammunition controls', () => {
  const app=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
  const css=fs.readFileSync(path.join(__dirname,'../public/styles.css'),'utf8');
  for (const feature of ['enemyAttackControls','Attack a player-side target','Fire selected weapon','dmEnemyAttack','dmEnemyReload','Player-side target','Rolled damage']) assert.match(app,new RegExp(feature));
  for (const selector of ['.enemy-attack-panel','.enemy-attack-form','.enemy-reload-actions']) assert.match(css,new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
});

test('Atlas supports zero-planet nebulas, black holes, multiple suns, moons, and player filtering', async () => withServer(async base => {
  const created = (await jsonFetch(`${base}/api/rooms`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const crew = (await jsonFetch(`${base}/api/rooms/${created.code}/join`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Explorer',role:'lookout'})})).data;
  const systems=Array.from({length:48},(_,i)=>({name:`Sector ${i}`,x:5+i/2,y:10+i/3,color:'#ffce72',celestialType:'star',stars:[],asteroidBelt:false,planets:[{name:'World',revealed:true,hab:true,port:true,moons:[]}],locations:[],events:[],revealed:true}));
  systems[2].celestialType='nebula'; systems[2].planets=[];
  systems[3].celestialType='blackhole'; systems[3].planets=[];
  systems[4].stars=['#a4d9ff','#ff9a6c'];systems[4].asteroidBelt=true;
  systems[4].planets[0].moons=[{name:'Known Moon',color:'#ababab',revealed:true},{name:'Secret Moon',color:'#bbbbbb',revealed:false}];
  let response=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'atlasUpdate',payload:{systems}})});
  assert.equal(response.response.status,200);
  assert.equal(response.data.state.atlas.systems[2].planets.length,0);
  const player=(await jsonFetch(`${base}/api/rooms/${created.code}/state`, {headers:{'x-session-id':crew.sessionId}})).data;
  assert.equal(player.atlas.systems[2].celestialType,'nebula');
  assert.equal(player.atlas.systems[3].celestialType,'blackhole');
  assert.equal(player.atlas.systems[4].stars.length,2);
  assert.equal(player.atlas.systems[4].planets[0].moons.length,1);
  assert.equal(player.atlas.systems[4].planets[0].moons[0].name,'Known Moon');
  systems[2].planets=[{name:'Illegal world'}];
  response=await jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers:{'content-type':'application/json','x-session-id':created.sessionId},body:JSON.stringify({type:'atlasUpdate',payload:{systems}})});
  assert.notEqual(response.response.status,200);
}));

test('Pilot travels to revealed systems and planets, and controls the shared player map independently of DM atlas view', async () => withServer(async base => {
  const created=(await jsonFetch(`${base}/api/rooms`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const pilot=(await jsonFetch(`${base}/api/rooms/${created.code}/join`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Helmsman',role:'pilot'})})).data;
  const gunner=(await jsonFetch(`${base}/api/rooms/${created.code}/join`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({playerName:'Crewmate',role:'gunner'})})).data;
  const headersFor = s => ({'content-type':'application/json','x-session-id':s.sessionId});
  const act = (session,type,payload) => jsonFetch(`${base}/api/rooms/${created.code}/action`,{method:'POST',headers:headersFor(session),body:JSON.stringify({type,payload})});
  const get = s => jsonFetch(`${base}/api/rooms/${created.code}/state`,{headers:{'x-session-id':s.sessionId}});
  const systems=Array.from({length:48},(_,i)=>({name:`Region ${i}`,x:10+(i%12)*5,y:10+Math.floor(i/12)*10,celestialType:'star',planets:[{name:'World A',revealed:true},{name:'World B',revealed:false}],locations:[],events:[],revealed:i===0||i===1}));
  assert.equal((await act(created,'atlasUpdate',{systems})).response.status,200);
  let result=await act(gunner,'atlasMapView',{view:'system'});
  assert.equal(result.response.status,400);
  assert.match(result.data.error,/Pilot, Captain or DM/);
  result=await act(pilot,'atlasTravel',{system:2,planet:null});
  assert.equal(result.response.status,400);
  assert.match(result.data.error,/not revealed/);
  result=await act(pilot,'atlasTravel',{system:1,planet:1});
  assert.equal(result.response.status,400);
  assert.match(result.data.error,/not revealed/);
  result=await act(pilot,'atlasTravel',{system:1,planet:null});
  assert.equal(result.response.status,200);
  assert.equal(result.data.state.ship.navigation.system,1);
  assert.equal(result.data.state.ship.navigation.planet,null);
  assert.equal(result.data.state.ship.navigation.mapView,'system');
  const fuelAfterSystem=result.data.state.ship.navigation.fuel;
  const daysAfterSystem=result.data.state.ship.navigation.daysElapsed;
  assert.ok(fuelAfterSystem<100);
  result=await act(pilot,'atlasTravel',{system:1,planet:0});
  assert.equal(result.response.status,200);
  assert.equal(result.data.state.ship.navigation.mapView,'planet');
  assert.equal(result.data.state.ship.navigation.planet,0);
  assert.equal(result.data.state.ship.navigation.fuel,fuelAfterSystem-2);
  assert.equal(result.data.state.ship.navigation.daysElapsed,daysAfterSystem+1);
  const stateBeforeViewChange=result.data.state.ship.navigation;
  result=await act(pilot,'atlasMapView',{view:'universe'});
  assert.equal(result.response.status,200);
  assert.equal(result.data.state.ship.navigation.mapView,'universe');
  for (const key of ['fuel','system','planet','daysElapsed']) assert.equal(result.data.state.ship.navigation[key],stateBeforeViewChange[key]);
  const crewState=(await get(gunner)).data;
  assert.equal(crewState.ship.navigation.mapView,'universe');
  assert.equal(crewState.ship.navigation.system,1);
  assert.equal(crewState.atlas.systems[1].planets[1].revealed,false);
  assert.equal((await act(pilot,'atlasMapView',{view:'planet'})).response.status,200);
  assert.equal((await get(gunner)).data.ship.navigation.mapView,'planet');
  result=await act(pilot,'atlasTravel',{system:1,planet:null});
  assert.equal(result.response.status,200);
  assert.equal(result.data.state.ship.navigation.mapView,'system');
  result=await act(pilot,'atlasMapView',{view:'planet'});
  assert.equal(result.response.status,400);
  assert.match(result.data.error,/Current planet not available/);
}));

test('Pilot navigation UI only offers DM-revealed destinations and the player display follows server mapView', () => {
  const app=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
  const atlas=fs.readFileSync(path.join(__dirname,'../public/atlas.html'),'utf8');
  for (const text of ['pilot-destination-system','pilot-destination-planet','pilot-travel-system','pilot-travel-planet','pilot-show-universe','pilot-show-system','atlasMapView']) assert.ok(app.includes(text),text);
  assert.match(app,/filter\(system => system\.revealed\)/);
  assert.match(app,/filter\(planet => planet\.revealed\)/);
  assert.match(atlas,/const mapView=n\.mapView\|\|'universe'/);
  assert.match(atlas,/planet=mapView==='planet'&&targetPlanet\?\.revealed===true/);
  assert.match(atlas,/if\(view==='player'\)\{/);
});

test('Travel clears expired planet and system encounters but map toggles preserve them and discoveries', async () => withServer(async base => {
  const dm = (await jsonFetch(`${base}/api/rooms`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dmPin:'2468'})})).data;
  const pilot = (await jsonFetch(`${base}/api/rooms/${dm.code}/join`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({role:'pilot'})})).data;
  const act = (session,type,payload) => jsonFetch(`${base}/api/rooms/${dm.code}/action`,{method:'POST',headers:{'content-type':'application/json','x-session-id':session.sessionId},body:JSON.stringify({type,payload})});
  const systems=Array.from({length:48},(_,i)=>({name:`Sector ${i}`,x:10+i/2,y:10+i/3,celestialType:'star',revealed:true,locations:[{name:'Explored Base',revealed:true}],events:[{name:`System Event ${i}`,revealed:true}],planets:[{name:'A',revealed:true,events:[{name:'Planet Event',revealed:true}],locations:[{name:'Ancient Ruins',revealed:true}]}]}));
  assert.equal((await act(dm,'atlasUpdate',{systems})).response.status,200);
  assert.equal((await act(pilot,'atlasTravel',{system:0,planet:0})).response.status,200);
  const toggled=await act(pilot,'atlasMapView',{view:'universe'});
  assert.equal(toggled.data.state.atlas.systems[0].planets[0].events.length,1);
  const left=await act(pilot,'atlasTravel',{system:1,planet:null});
  assert.equal(left.response.status,200);
  assert.equal(left.data.state.atlas.systems[0].events.length,0);
  assert.equal(left.data.state.atlas.systems[0].planets[0].events.length,0);
  assert.equal(left.data.state.atlas.systems[0].locations[0].revealed,true);
  assert.equal(left.data.state.atlas.systems[0].planets[0].locations[0].revealed,true);
  assert.equal(left.data.state.atlas.systems[1].events.length,1);
}));
