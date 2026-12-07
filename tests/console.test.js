'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server, defaultState, stateFor, effectiveWeapon, maxSpeed, shipAC, applyDamage, refreshDerived } = require('../server');

function roomWith(enemy) {
  const state = defaultState();
  state.enemies = [enemy];
  return { state, clients: new Set() };
}
function enemy() {
  return {
    id: 'enemy_secret', name: 'Night Manta', ac: 17,
    shield: { current: 10, max: 40 },
    systems: [
      { id: 'visible_sys', name: 'Helm', current: 10, max: 20, upgrades: [] },
      { id: 'hidden_sys', name: 'Secret Core', current: 777, max: 999, upgrades: [] }
    ],
    weapons: [{ id: 'secret_weapon', name: 'Void Lance', damage: '9d99+88', toHit: 44, mount: 'port', magazine: 6, magazineMax: 8, reserve: 123, status: 'secret', upgrades: [{ id:'u', name:'Hidden Upgrade', damage:55 }] }],
    upgrades: [], disclosures: { hull: false, shields: false, ac: false, weapons: false, systems: {} }
  };
}
const lookout = { isDM: false, role: 'lookout', playerName: 'Scout' };

test('undisclosed Lookout intelligence is classified and exact values never leave server', () => {
  const view = stateFor(roomWith(enemy()), lookout);
  const e = view.enemies[0];
  assert.equal(e.name, 'Night Manta');
  assert.equal(e.hullPercent, undefined);
  assert.equal(e.shieldPercent, undefined);
  assert.equal(e.ac, undefined);
  assert.deepEqual(e.systems, []);
  assert.deepEqual(e.weaponNames, []);
  assert.equal(e.hasClassifiedSystems, true);
  const wire = JSON.stringify(e);
  for (const secret of ['Secret Core','777','999','9d99','44','port','123','Hidden Upgrade']) assert.equal(wire.includes(secret), false, `wire leaked ${secret}`);
});

test('Lookout receives revealed percentages and AC, but weapon names only', () => {
  const target = enemy();
  target.disclosures = { hull: true, shields: true, ac: true, weapons: true, systems: { visible_sys: true } };
  const view = stateFor(roomWith(target), lookout);
  const e = view.enemies[0];
  assert.equal(e.hullPercent, 77); // 787 / 1019
  assert.equal(e.shieldPercent, 25);
  assert.equal(e.ac, 17);
  assert.deepEqual(e.systems, [{ id:'visible_sys', name:'Helm', percent:50 }]);
  assert.deepEqual(e.weaponNames, ['Void Lance']);
  const wire = JSON.stringify(e);
  for (const secret of ['Secret Core','9d99','toHit','mount','magazine','reserve','status','Hidden Upgrade']) assert.equal(wire.includes(secret), false, `wire leaked ${secret}`);
});

test('non-Lookout roles receive condition estimate, not enemy exact stats', () => {
  const view = stateFor(roomWith(enemy()), { isDM:false, role:'gunner', playerName:'Gunner' });
  assert.equal(view.enemies[0].name, 'Night Manta');
  assert.ok(view.enemies[0].condition);
  assert.equal(JSON.stringify(view.enemies).includes('Secret Core'), false);
});

test('Weapon Controls reduces one damage die per complete 25 percent lost', () => {
  const s = defaultState();
  const w = s.playerShip.weapons.find(x => x.damage.startsWith('4d10'));
  const controls = s.playerShip.systems.find(x => x.name === 'Weapon Controls');
  controls.current = controls.max * .5;
  assert.equal(effectiveWeapon(s.playerShip, w).effectiveDamage, '2d10');
  controls.current = controls.max * .25;
  assert.equal(effectiveWeapon(s.playerShip, w).effectiveDamage, '1d10');
  controls.current = 0;
  assert.equal(effectiveWeapon(s.playerShip, w).canFire, false);
});

test('Helm damage reduces maximum speed and Evasive Action adds AC only while active', () => {
  const s = defaultState();
  const helm = s.playerShip.systems.find(x => x.name === 'Helm');
  helm.current = helm.max * .5;
  assert.equal(maxSpeed(s.playerShip), 4);
  const normal = shipAC(s.playerShip);
  s.playerShip.helm.maneuver = 'Evasive Action'; s.playerShip.helm.speed = 3;
  assert.equal(shipAC(s.playerShip), normal + 1);
  s.playerShip.helm.speed = 6;
  assert.equal(shipAC(s.playerShip), normal + 2);
});

test('Hull and Shield AC deactivate independently at zero', () => {
  const s = defaultState();
  const hull = s.playerShip.systems.find(x => x.name === 'Hull Structure');
  const shield = s.playerShip.systems.find(x => x.name === 'Shield Generator');
  const full = shipAC(s.playerShip);
  s.playerShip.shield.current = 0;
  assert.equal(shipAC(s.playerShip), full - shield.ac);
  hull.current = 0;
  assert.equal(shipAC(s.playerShip), 0);
});

test('damage depletes shields before randomly striking one system', () => {
  const target = enemy();
  const before = target.systems.reduce((n,s)=>n+s.current,0);
  const hit = applyDamage(target, 15);
  assert.equal(hit.shieldDamage, 10);
  assert.equal(hit.systemDamage, 5);
  assert.equal(target.systems.reduce((n,s)=>n+s.current,0), before - 5);
});

test('alert state follows shields and hull', () => {
  const s = defaultState();
  s.playerShip.shield.current = 0; refreshDerived(s); assert.equal(s.alert, 'YELLOW');
  s.playerShip.shield.current = 1;
  for (const sys of s.playerShip.systems) sys.current = Math.floor(sys.max * .4);
  refreshDerived(s); assert.equal(s.alert, 'RED');
});

test('health endpoint and room creation work over HTTP', async t => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const health = await fetch(base + '/api/health').then(r => r.json());
  assert.equal(health.ok, true); assert.equal(health.version, '6.11.0');
  const response = await fetch(base + '/api/rooms', { method:'POST', headers:{'content-type':'application/json'}, body:'{}' });
  assert.equal(response.status, 201);
  const created = await response.json();
  assert.match(created.roomCode, /^[A-F0-9]{6}$/);
  assert.match(created.dmToken, /^dm_[a-f0-9]{10}$/);
  const live = await new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace('http','ws') + '/ws');
    const timeout = setTimeout(() => reject(new Error('WebSocket state timeout')), 2000);
    ws.addEventListener('open', () => ws.send(JSON.stringify({ type:'JOIN', roomCode:created.roomCode, dmToken:created.dmToken, name:'DM', role:'dm' })));
    ws.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.type === 'STATE') { clearTimeout(timeout); ws.close(); resolve(message); }
    });
    ws.addEventListener('error', reject);
  });
  assert.equal(live.self.isDM, true);
  assert.equal(live.state.version, '6.11.0');
});
