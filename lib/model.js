'use strict';

const crypto = require('node:crypto');
const ROLES = ['Captain', 'Pilot', 'Gunner', 'Engineer', 'Lookout', 'DM'];
const CARDINAL_HEADINGS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const MANEUVERS = ['Hold Course', 'Standard Turn', 'Hard Turn', 'Evasive Action', 'Ram'];
const MOUNTS = ['Front', 'Port', 'Starboard'];

const id = (prefix = 'id') => `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
const clamp = (n, min, max) => Math.max(min, Math.min(max, Number(n) || 0));
const pct = (current, max) => max > 0 ? Math.round(clamp(current, 0, max) / max * 100) : 0;
const signed = n => Number(n) >= 0 ? `+${Number(n)}` : String(Number(n));
const deepClone = value => JSON.parse(JSON.stringify(value));

function defaultSystems() {
  return [
    { id: id('sys'), name: 'Helm', current: 60, max: 60 },
    { id: id('sys'), name: 'Astral Sails', current: 60, max: 60 },
    { id: id('sys'), name: 'Weapon Controls', current: 60, max: 60 },
    { id: id('sys'), name: 'Hull Structure', current: 90, max: 90 },
    { id: id('sys'), name: 'Crew Quarters', current: 30, max: 30 }
  ];
}

function defaultPlayerShip(name = 'Astral Wren') {
  return {
    name,
    systems: defaultSystems(),
    shields: { current: 100, max: 100 },
    supplies: 10,
    pilot: { heading: 'N', speed: 0, maneuver: 'Hold Course', engagementSide: 'Front' },
    selectedDamageSystemId: null,
    selectedTargetId: null,
    weapons: [
      { id: id('wpn'), name: 'Forward Arcane Ballista', damage: '4d10+3', mount: 'Front', range: 12, ammo: 4, maxAmmo: 4 },
      { id: id('wpn'), name: 'Port Bombard', damage: '2d10', mount: 'Port', range: 8, ammo: 2, maxAmmo: 2 },
      { id: id('wpn'), name: 'Starboard Bombard', damage: '2d10', mount: 'Starboard', range: 8, ammo: 2, maxAmmo: 2 }
    ],
    upgrades: []
  };
}

function defaultState(shipName) {
  return {
    version: 2,
    round: 1,
    phase: 'Command',
    playerShip: defaultPlayerShip(shipName),
    enemies: [],
    createdShips: [],
    orders: [],
    log: [{ at: new Date().toISOString(), text: 'Ship console initialized.' }]
  };
}

function sumSystems(systems, field) {
  return (systems || []).reduce((sum, system) => sum + Math.max(0, Number(system[field]) || 0), 0);
}

function shipHull(ship) {
  return { current: sumSystems(ship.systems, 'current'), max: sumSystems(ship.systems, 'max') };
}

function findSystem(ship, name) {
  return (ship.systems || []).find(system => system.name.toLowerCase() === name.toLowerCase());
}

function systemPercent(ship, name) {
  const system = findSystem(ship, name);
  return system ? pct(system.current, system.max) : 0;
}

function helmMaxSpeed(ship) {
  const integrity = systemPercent(ship, 'Helm');
  return clamp(Math.floor(integrity / 25) * 2, 0, 8);
}

function speedToHit(speed) {
  return 3 - clamp(speed, 0, 8);
}

function maneuverToHit(maneuver) {
  return ({ 'Hold Course': 2, 'Standard Turn': 1, 'Hard Turn': -1, 'Evasive Action': -2, 'Ram': 0 })[maneuver] ?? 0;
}

function upgradeBonuses(ship) {
  return (ship.upgrades || []).reduce((sum, upgrade) => ({
    hull: sum.hull + (Number(upgrade.hullBonus) || 0),
    shields: sum.shields + (Number(upgrade.shieldBonus) || 0),
    toHit: sum.toHit + (Number(upgrade.toHitBonus) || 0),
    damage: sum.damage + (Number(upgrade.damageBonus) || 0)
  }), { hull: 0, shields: 0, toHit: 0, damage: 0 });
}

function parseDamage(notation) {
  const match = /^\s*(\d+)d(\d+)\s*([+-]\s*\d+)?\s*$/i.exec(String(notation || ''));
  if (!match) return null;
  return { dice: Number(match[1]), sides: Number(match[2]), modifier: Number((match[3] || '0').replace(/\s/g, '')) };
}

function formatDamage(parts) {
  if (!parts || parts.dice <= 0) return 'DISABLED';
  return `${parts.dice}d${parts.sides}${parts.modifier ? signed(parts.modifier) : ''}`;
}

function effectiveWeapon(ship, weapon) {
  const parsed = parseDamage(weapon.damage);
  if (!parsed) return { disabled: true, damage: 'INVALID', toHit: 0, reason: 'Invalid damage notation' };
  const control = systemPercent(ship, 'Weapon Controls');
  const lostSteps = Math.floor((100 - control) / 25);
  const dice = Math.max(0, parsed.dice - lostSteps);
  const bonuses = upgradeBonuses(ship);
  const toHit = speedToHit(ship.pilot.speed) + maneuverToHit(ship.pilot.maneuver) + bonuses.toHit;
  const correctMount = weapon.mount === ship.pilot.engagementSide;
  const disabled = dice <= 0 || weapon.ammo <= 0 || !correctMount;
  const reasons = [];
  if (dice <= 0) reasons.push('Weapon Controls');
  if (weapon.ammo <= 0) reasons.push('Out of ammunition');
  if (!correctMount) reasons.push(`${weapon.mount} mount not presented`);
  return {
    disabled,
    damage: formatDamage({ dice, sides: parsed.sides, modifier: parsed.modifier + bonuses.damage }),
    baseDamage: weapon.damage,
    toHit,
    pilotToHit: speedToHit(ship.pilot.speed) + maneuverToHit(ship.pilot.maneuver),
    upgradeToHit: bonuses.toHit,
    upgradeDamage: bonuses.damage,
    reason: reasons.join(', ')
  };
}

function conditionFromPercent(value) {
  if (value <= 0) return 'Destroyed';
  if (value <= 20) return 'Critical';
  if (value <= 40) return 'Heavily Damaged';
  if (value <= 60) return 'Damaged';
  if (value <= 80) return 'Lightly Damaged';
  return 'Pristine';
}

function alertLevel(ship) {
  const hull = shipHull(ship);
  if (pct(hull.current, hull.max) <= 50) return 'RED';
  if ((ship.shields?.current || 0) <= 0) return 'YELLOW';
  return 'GREEN';
}

function createEnemy(input = {}) {
  const systems = Array.isArray(input.systems) && input.systems.length ? input.systems.map(system => ({
    id: system.id || id('esys'),
    name: String(system.name || 'System').slice(0, 60),
    current: clamp(system.current ?? system.max ?? 40, 0, 99999),
    max: clamp(system.max ?? 40, 1, 99999)
  })) : [
    { id: id('esys'), name: 'Helm', current: 40, max: 40 },
    { id: id('esys'), name: 'Weapon Controls', current: 40, max: 40 },
    { id: id('esys'), name: 'Hull Structure', current: 80, max: 80 }
  ];
  for (const system of systems) system.current = clamp(system.current, 0, system.max);
  const shieldsMax = clamp(input.shields?.max ?? input.shieldsMax ?? 60, 0, 99999);
  return {
    id: input.id || id('enemy'),
    name: String(input.name || 'Unknown Vessel').slice(0, 80),
    systems,
    shields: { current: clamp(input.shields?.current ?? shieldsMax, 0, shieldsMax), max: shieldsMax },
    ac: clamp(input.ac ?? 15, 0, 99),
    range: clamp(input.range ?? 10, 0, 9999),
    threat: String(input.threat || 'Moderate').slice(0, 30),
    notes: String(input.notes || '').slice(0, 1000),
    selectedDamageSystemId: input.selectedDamageSystemId || systems[0].id,
    weapons: Array.isArray(input.weapons) ? input.weapons.map(weapon => ({
      id: weapon.id || id('ewpn'), name: String(weapon.name || 'Enemy Weapon').slice(0, 80),
      damage: String(weapon.damage || '2d10').slice(0, 30), mount: MOUNTS.includes(weapon.mount) ? weapon.mount : 'Front',
      range: clamp(weapon.range ?? 8, 0, 9999), ammo: clamp(weapon.ammo ?? weapon.maxAmmo ?? 3, 0, 9999), maxAmmo: clamp(weapon.maxAmmo ?? 3, 0, 9999)
    })) : [],
    upgrades: Array.isArray(input.upgrades) ? input.upgrades : [],
    disclosures: { hull: false, shields: false, ac: false, weapons: false, systems: false, ...(input.disclosures || {}) }
  };
}

function normalizeState(state) {
  const next = deepClone(state || defaultState());
  next.version = 2;
  next.playerShip ||= defaultPlayerShip();
  next.playerShip.systems = Array.isArray(next.playerShip.systems) && next.playerShip.systems.length ? next.playerShip.systems : defaultSystems();
  next.playerShip.upgrades ||= [];
  next.playerShip.weapons ||= [];
  next.playerShip.pilot ||= { heading: 'N', speed: 0, maneuver: 'Hold Course', engagementSide: 'Front' };
  if (!CARDINAL_HEADINGS.includes(next.playerShip.pilot.heading)) {
    const old = Number(next.playerShip.pilot.heading);
    next.playerShip.pilot.heading = CARDINAL_HEADINGS[((Math.round(old / 45) % 8) + 8) % 8] || 'N';
  }
  next.playerShip.pilot.speed = clamp(next.playerShip.pilot.speed, 0, helmMaxSpeed(next.playerShip));
  next.enemies = (next.enemies || []).map(createEnemy);
  next.createdShips ||= [];
  next.orders ||= [];
  next.log ||= [];
  return next;
}

function publicSystem(system) {
  return { id: system.id, name: system.name, percent: pct(system.current, system.max), condition: conditionFromPercent(pct(system.current, system.max)) };
}

function baseView(state) {
  const ship = state.playerShip;
  const hull = shipHull(ship);
  return {
    version: state.version,
    round: state.round,
    phase: state.phase,
    alert: alertLevel(ship),
    cardinalHeadings: CARDINAL_HEADINGS,
    maneuvers: MANEUVERS,
    mounts: MOUNTS,
    playerShip: {
      name: ship.name,
      hullPercent: pct(hull.current, hull.max),
      shieldPercent: pct(ship.shields.current, ship.shields.max),
      supplies: ship.supplies,
      systems: ship.systems.map(publicSystem),
      pilot: deepClone(ship.pilot),
      maxSpeed: helmMaxSpeed(ship),
      weapons: ship.weapons.map(weapon => ({ ...deepClone(weapon), effective: effectiveWeapon(ship, weapon) })),
      upgrades: deepClone(ship.upgrades),
      selectedTargetId: ship.selectedTargetId
    },
    log: state.log.slice(-30)
  };
}

function enemyPublicSummary(enemy) {
  const hull = shipHull(enemy);
  const hullPercent = pct(hull.current, hull.max);
  return { id: enemy.id, name: enemy.name, range: enemy.range, threat: enemy.threat, condition: conditionFromPercent(hullPercent) };
}

function lookoutEnemy(enemy) {
  const summary = enemyPublicSummary(enemy);
  const hull = shipHull(enemy);
  const disclosed = {};
  if (enemy.disclosures.hull) disclosed.hullPercent = pct(hull.current, hull.max);
  if (enemy.disclosures.shields) disclosed.shieldPercent = pct(enemy.shields.current, enemy.shields.max);
  if (enemy.disclosures.ac) disclosed.ac = enemy.ac;
  if (enemy.disclosures.weapons) disclosed.weapons = enemy.weapons.map(({ id, name, damage, mount, range }) => ({ id, name, damage, mount, range }));
  if (enemy.disclosures.systems) disclosed.systems = enemy.systems.map(publicSystem);
  return { ...summary, disclosed, disclosureState: deepClone(enemy.disclosures) };
}

function viewFor(state, role, playerName) {
  state = normalizeState(state);
  const view = baseView(state);
  view.role = role;
  view.playerName = playerName;
  view.enemies = role === 'Lookout' ? state.enemies.map(lookoutEnemy) : state.enemies.map(enemyPublicSummary);
  view.orders = role === 'DM' || role === 'Captain'
    ? deepClone(state.orders)
    : state.orders.filter(order => order.assignee === playerName).map(deepClone);
  if (role === 'DM') {
    view.playerShip = deepClone(state.playerShip);
    const hull = shipHull(state.playerShip);
    view.playerShip.hull = hull;
    view.playerShip.hullPercent = pct(hull.current, hull.max);
    view.playerShip.shieldPercent = pct(view.playerShip.shields.current, view.playerShip.shields.max);
    view.playerShip.maxSpeed = helmMaxSpeed(view.playerShip);
    view.playerShip.weapons = view.playerShip.weapons.map(weapon => ({ ...weapon, effective: effectiveWeapon(view.playerShip, weapon) }));
    view.enemies = deepClone(state.enemies).map(enemy => ({ ...enemy, hull: shipHull(enemy), hullPercent: pct(shipHull(enemy).current, shipHull(enemy).max) }));
    view.createdShips = deepClone(state.createdShips);
  }
  return view;
}

function requireRole(role, allowed) {
  if (!allowed.includes(role)) throw new Error('This station is not authorized for that action.');
}

function log(state, text) {
  state.log.push({ at: new Date().toISOString(), text });
  if (state.log.length > 200) state.log.splice(0, state.log.length - 200);
}

function damageShip(ship, amount, systemId, bypassShields = false) {
  let remaining = clamp(amount, 0, 99999);
  let shieldDamage = 0;
  if (!bypassShields && ship.shields.current > 0) {
    shieldDamage = Math.min(ship.shields.current, remaining);
    ship.shields.current -= shieldDamage;
    remaining -= shieldDamage;
  }
  const system = ship.systems.find(item => item.id === systemId) || ship.systems[0];
  const systemDamage = system ? Math.min(system.current, remaining) : 0;
  if (system) system.current -= systemDamage;
  return { shieldDamage, systemDamage, systemName: system?.name || 'none' };
}

function repairSystem(ship, systemId, amount = 10) {
  if (ship.supplies <= 0) throw new Error('No repair supplies remain.');
  const system = ship.systems.find(item => item.id === systemId);
  if (!system) throw new Error('System not found.');
  if (system.current >= system.max) throw new Error('System is already fully repaired.');
  const restored = Math.min(amount, system.max - system.current);
  system.current += restored;
  ship.supplies -= 1;
  return { system, restored };
}

function applyAction(rawState, actor, type, payload = {}) {
  const state = normalizeState(rawState);
  const role = actor.role;
  const ship = state.playerShip;
  const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;

  switch (type) {
    case 'setRole': {
      if (!ROLES.includes(payload.role) || payload.role === 'DM') throw new Error('Invalid player role.');
      actor.role = payload.role;
      log(state, `${actor.name} changed role to ${actor.role}.`);
      break;
    }
    case 'pilotUpdate': {
      requireRole(role, ['Pilot', 'Captain', 'DM']);
      if (payload.heading !== undefined) {
        if (!CARDINAL_HEADINGS.includes(payload.heading)) throw new Error('Heading must be a cardinal point.');
        ship.pilot.heading = payload.heading;
      }
      if (payload.maneuver !== undefined) {
        if (!MANEUVERS.includes(payload.maneuver)) throw new Error('Invalid maneuver.');
        ship.pilot.maneuver = payload.maneuver;
      }
      if (payload.engagementSide !== undefined) {
        if (!MOUNTS.includes(payload.engagementSide)) throw new Error('Invalid engagement side.');
        ship.pilot.engagementSide = payload.engagementSide;
      }
      if (payload.speed !== undefined) ship.pilot.speed = clamp(payload.speed, 0, helmMaxSpeed(ship));
      log(state, `${actor.name} set heading ${ship.pilot.heading}, speed ${ship.pilot.speed}, ${ship.pilot.maneuver}.`);
      break;
    }
    case 'issueOrder': {
      requireRole(role, ['Captain', 'DM']);
      const order = { id: id('order'), assignee: String(payload.assignee || '').slice(0, 80), priority: String(payload.priority || 'Normal'), type: String(payload.orderType || 'General'), text: String(payload.text || '').slice(0, 500), status: 'Issued', issuedBy: actor.name, at: new Date().toISOString() };
      if (!order.assignee || !order.text) throw new Error('Assignee and instructions are required.');
      state.orders.unshift(order);
      log(state, `${actor.name} issued a ${order.priority} order to ${order.assignee}.`);
      break;
    }
    case 'orderStatus': {
      const order = state.orders.find(item => item.id === payload.orderId);
      if (!order) throw new Error('Order not found.');
      if (!['Captain', 'DM'].includes(role) && order.assignee !== actor.name) throw new Error('That order is private.');
      if (!['Acknowledged', 'Completed'].includes(payload.status)) throw new Error('Invalid order status.');
      order.status = payload.status;
      log(state, `${actor.name} marked an order ${payload.status.toLowerCase()}.`);
      break;
    }
    case 'selectTarget': {
      ship.selectedTargetId = state.enemies.some(enemy => enemy.id === payload.enemyId) ? payload.enemyId : null;
      break;
    }
    case 'fireWeapon': {
      requireRole(role, ['Gunner', 'DM']);
      const weapon = ship.weapons.find(item => item.id === payload.weaponId);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!weapon || !enemy) throw new Error('Weapon or target not found.');
      const effective = effectiveWeapon(ship, weapon);
      if (effective.disabled) throw new Error(`Weapon cannot fire: ${effective.reason}.`);
      const rolledDamage = clamp(payload.damage, 0, 99999);
      if (!rolledDamage) throw new Error('Enter the rolled damage.');
      weapon.ammo -= 1;
      const result = damageShip(enemy, rolledDamage, enemy.selectedDamageSystemId, false);
      log(state, `${actor.name} fired ${weapon.name} at ${enemy.name} for ${rolledDamage} damage (${result.shieldDamage} shields, ${result.systemDamage} ${result.systemName}).`);
      break;
    }
    case 'reloadWeapon': {
      requireRole(role, ['Gunner', 'DM']);
      const weapon = ship.weapons.find(item => item.id === payload.weaponId);
      if (!weapon) throw new Error('Weapon not found.');
      if (weapon.ammo > 0) throw new Error('Reload is available only when the magazine is empty.');
      weapon.ammo = weapon.maxAmmo;
      log(state, `${actor.name} reloaded ${weapon.name}.`);
      break;
    }
    case 'repairSystem': {
      requireRole(role, ['Engineer', 'DM']);
      const result = repairSystem(ship, payload.systemId, 10);
      log(state, `${actor.name} repaired ${result.system.name} for ${result.restored} HP, spending 1 supply.`);
      break;
    }
    case 'repairHull': {
      requireRole(role, ['Engineer', 'DM']);
      const preferred = findSystem(ship, 'Hull Structure');
      const damaged = ship.systems.filter(system => system.current < system.max).sort((a, b) => pct(a.current, a.max) - pct(b.current, b.max));
      const target = preferred?.current < preferred?.max ? preferred : damaged[0];
      if (!target) throw new Error('All systems are fully repaired.');
      const result = repairSystem(ship, target.id, 10);
      log(state, `${actor.name} repaired hull via ${result.system.name} for ${result.restored} HP, spending 1 supply.`);
      break;
    }
    case 'setRound': {
      requireRole(role, ['Captain', 'DM']);
      state.round = clamp(payload.round, 1, 9999);
      state.phase = String(payload.phase || state.phase).slice(0, 40);
      break;
    }
    case 'damagePlayer': {
      requireRole(role, ['DM']);
      const result = damageShip(ship, number(payload.amount), payload.systemId, Boolean(payload.bypassShields));
      log(state, `DM applied ${number(payload.amount)} incoming damage (${result.shieldDamage} shields, ${result.systemDamage} ${result.systemName}).`);
      break;
    }
    case 'updatePlayerResources': {
      requireRole(role, ['DM']);
      ship.shields.max = clamp(payload.shieldsMax ?? ship.shields.max, 0, 99999);
      ship.shields.current = clamp(payload.shieldsCurrent ?? ship.shields.current, 0, ship.shields.max);
      ship.supplies = clamp(payload.supplies ?? ship.supplies, 0, 99999);
      if (payload.name) ship.name = String(payload.name).slice(0, 80);
      break;
    }
    case 'upsertPlayerSystem': {
      requireRole(role, ['DM']);
      let system = ship.systems.find(item => item.id === payload.id);
      if (!system) { system = { id: id('sys'), name: 'New System', current: 10, max: 10 }; ship.systems.push(system); }
      system.name = String(payload.name || system.name).slice(0, 60);
      system.max = clamp(payload.max ?? system.max, 1, 99999);
      system.current = clamp(payload.current ?? system.current, 0, system.max);
      ship.pilot.speed = clamp(ship.pilot.speed, 0, helmMaxSpeed(ship));
      break;
    }
    case 'removePlayerSystem': {
      requireRole(role, ['DM']);
      if (ship.systems.length <= 1) throw new Error('The ship must retain at least one system.');
      ship.systems = ship.systems.filter(item => item.id !== payload.id);
      break;
    }
    case 'addPlayerWeapon': {
      requireRole(role, ['DM']);
      if (!parseDamage(payload.damage)) throw new Error('Damage must use dice notation such as 4d10+3.');
      ship.weapons.push({ id: id('wpn'), name: String(payload.name || 'New Weapon').slice(0, 80), damage: String(payload.damage), mount: MOUNTS.includes(payload.mount) ? payload.mount : 'Front', range: clamp(payload.range ?? 8, 0, 9999), ammo: clamp(payload.maxAmmo ?? 1, 0, 9999), maxAmmo: clamp(payload.maxAmmo ?? 1, 0, 9999) });
      break;
    }
    case 'removePlayerWeapon': {
      requireRole(role, ['DM']);
      ship.weapons = ship.weapons.filter(item => item.id !== payload.id);
      break;
    }
    case 'addPlayerUpgrade': {
      requireRole(role, ['DM']);
      const upgrade = {
        id: id('upgrade'), name: String(payload.name || 'Ship Upgrade').slice(0, 80),
        hullBonus: clamp(payload.hullBonus, -9999, 9999), shieldBonus: clamp(payload.shieldBonus, -9999, 9999),
        toHitBonus: clamp(payload.toHitBonus, -99, 99), damageBonus: clamp(payload.damageBonus, -999, 999)
      };
      ship.upgrades.push(upgrade);
      if (upgrade.hullBonus) {
        let hullSystem = findSystem(ship, 'Hull Structure') || ship.systems[0];
        hullSystem.max = Math.max(1, hullSystem.max + upgrade.hullBonus);
        hullSystem.current = clamp(hullSystem.current + upgrade.hullBonus, 0, hullSystem.max);
      }
      if (upgrade.shieldBonus) {
        ship.shields.max = Math.max(0, ship.shields.max + upgrade.shieldBonus);
        ship.shields.current = clamp(ship.shields.current + upgrade.shieldBonus, 0, ship.shields.max);
      }
      log(state, `DM installed ${upgrade.name} (${signed(upgrade.toHitBonus)} To Hit, ${signed(upgrade.damageBonus)} damage).`);
      break;
    }
    case 'removePlayerUpgrade': {
      requireRole(role, ['DM']);
      const upgrade = ship.upgrades.find(item => item.id === payload.id);
      if (!upgrade) throw new Error('Upgrade not found.');
      ship.upgrades = ship.upgrades.filter(item => item.id !== payload.id);
      if (upgrade.hullBonus) { const system = findSystem(ship, 'Hull Structure') || ship.systems[0]; system.max = Math.max(1, system.max - upgrade.hullBonus); system.current = Math.min(system.current, system.max); }
      if (upgrade.shieldBonus) { ship.shields.max = Math.max(0, ship.shields.max - upgrade.shieldBonus); ship.shields.current = Math.min(ship.shields.current, ship.shields.max); }
      break;
    }
    case 'addEnemy': {
      requireRole(role, ['DM']);
      state.enemies.push(createEnemy(payload));
      break;
    }
    case 'removeEnemy': {
      requireRole(role, ['DM']);
      state.enemies = state.enemies.filter(enemy => enemy.id !== payload.id);
      if (ship.selectedTargetId === payload.id) ship.selectedTargetId = null;
      break;
    }
    case 'updateEnemy': {
      requireRole(role, ['DM']);
      const enemy = state.enemies.find(item => item.id === payload.id);
      if (!enemy) throw new Error('Enemy not found.');
      if (payload.name !== undefined) enemy.name = String(payload.name).slice(0, 80);
      if (payload.ac !== undefined) enemy.ac = clamp(payload.ac, 0, 99);
      if (payload.range !== undefined) enemy.range = clamp(payload.range, 0, 9999);
      if (payload.threat !== undefined) enemy.threat = String(payload.threat).slice(0, 30);
      if (payload.notes !== undefined) enemy.notes = String(payload.notes).slice(0, 1000);
      if (payload.shieldsMax !== undefined) enemy.shields.max = clamp(payload.shieldsMax, 0, 99999);
      if (payload.shieldsCurrent !== undefined) enemy.shields.current = clamp(payload.shieldsCurrent, 0, enemy.shields.max);
      if (payload.selectedDamageSystemId !== undefined && enemy.systems.some(system => system.id === payload.selectedDamageSystemId)) enemy.selectedDamageSystemId = payload.selectedDamageSystemId;
      break;
    }
    case 'toggleEnemyDisclosure': {
      requireRole(role, ['DM']);
      const enemy = state.enemies.find(item => item.id === payload.id);
      if (!enemy || !['hull', 'shields', 'ac', 'weapons', 'systems'].includes(payload.field)) throw new Error('Invalid disclosure.');
      enemy.disclosures[payload.field] = Boolean(payload.value);
      break;
    }
    case 'upsertEnemySystem': {
      requireRole(role, ['DM']);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      let system = enemy.systems.find(item => item.id === payload.id);
      if (!system) { system = { id: id('esys'), name: 'New System', current: 10, max: 10 }; enemy.systems.push(system); }
      system.name = String(payload.name || system.name).slice(0, 60);
      system.max = clamp(payload.max ?? system.max, 1, 99999);
      system.current = clamp(payload.current ?? system.current, 0, system.max);
      enemy.selectedDamageSystemId ||= system.id;
      break;
    }
    case 'removeEnemySystem': {
      requireRole(role, ['DM']);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy || enemy.systems.length <= 1) throw new Error('Enemy must retain at least one system.');
      enemy.systems = enemy.systems.filter(item => item.id !== payload.id);
      if (!enemy.systems.some(item => item.id === enemy.selectedDamageSystemId)) enemy.selectedDamageSystemId = enemy.systems[0].id;
      break;
    }
    case 'damageEnemy': {
      requireRole(role, ['DM']);
      const enemy = state.enemies.find(item => item.id === payload.id);
      if (!enemy) throw new Error('Enemy not found.');
      const result = damageShip(enemy, number(payload.amount), payload.systemId || enemy.selectedDamageSystemId, Boolean(payload.bypassShields));
      log(state, `DM damaged ${enemy.name}: ${result.shieldDamage} shields, ${result.systemDamage} ${result.systemName}.`);
      break;
    }
    case 'addEnemyWeapon': {
      requireRole(role, ['DM']);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      if (!parseDamage(payload.damage)) throw new Error('Damage must use dice notation such as 3d12+2.');
      enemy.weapons.push({
        id: id('ewpn'), name: String(payload.name || 'Enemy Weapon').slice(0, 80),
        damage: String(payload.damage), mount: MOUNTS.includes(payload.mount) ? payload.mount : 'Front',
        range: clamp(payload.range ?? 8, 0, 9999), ammo: clamp(payload.maxAmmo ?? 1, 0, 9999),
        maxAmmo: clamp(payload.maxAmmo ?? 1, 0, 9999)
      });
      break;
    }
    case 'removeEnemyWeapon': {
      requireRole(role, ['DM']);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      enemy.weapons = enemy.weapons.filter(item => item.id !== payload.id);
      break;
    }
    case 'addEnemyUpgrade': {
      requireRole(role, ['DM']);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      const upgrade = {
        id: id('eupgrade'), name: String(payload.name || 'Enemy Upgrade').slice(0, 80),
        hullBonus: clamp(payload.hullBonus, -9999, 9999), shieldBonus: clamp(payload.shieldBonus, -9999, 9999),
        toHitBonus: clamp(payload.toHitBonus, -99, 99), damageBonus: clamp(payload.damageBonus, -999, 999)
      };
      enemy.upgrades.push(upgrade);
      if (upgrade.hullBonus) {
        const system = findSystem(enemy, 'Hull Structure') || enemy.systems[0];
        system.max = Math.max(1, system.max + upgrade.hullBonus);
        system.current = clamp(system.current + upgrade.hullBonus, 0, system.max);
      }
      if (upgrade.shieldBonus) {
        enemy.shields.max = Math.max(0, enemy.shields.max + upgrade.shieldBonus);
        enemy.shields.current = clamp(enemy.shields.current + upgrade.shieldBonus, 0, enemy.shields.max);
      }
      break;
    }
    case 'removeEnemyUpgrade': {
      requireRole(role, ['DM']);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      const upgrade = enemy?.upgrades.find(item => item.id === payload.id);
      if (!enemy || !upgrade) throw new Error('Enemy upgrade not found.');
      enemy.upgrades = enemy.upgrades.filter(item => item.id !== payload.id);
      if (upgrade.hullBonus) {
        const system = findSystem(enemy, 'Hull Structure') || enemy.systems[0];
        system.max = Math.max(1, system.max - upgrade.hullBonus);
        system.current = Math.min(system.current, system.max);
      }
      if (upgrade.shieldBonus) {
        enemy.shields.max = Math.max(0, enemy.shields.max - upgrade.shieldBonus);
        enemy.shields.current = Math.min(enemy.shields.current, enemy.shields.max);
      }
      break;
    }
    case 'saveEnemyTemplate': {
      requireRole(role, ['DM']);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      const existing = payload.templateId && state.createdShips.find(item => item.id === payload.templateId);
      const template = deepClone(enemy);
      template.id = existing?.id || id('template');
      template.name = String(payload.name || enemy.name).slice(0, 80);
      template.savedAt = new Date().toISOString();
      if (existing) Object.assign(existing, template); else state.createdShips.push(template);
      break;
    }
    case 'addTemplateToEncounter': {
      requireRole(role, ['DM']);
      const template = state.createdShips.find(item => item.id === payload.templateId);
      if (!template) throw new Error('Created ship not found.');
      const source = deepClone(template);
      source.id = undefined;
      source.name = String(payload.name || template.name);
      source.systems = (source.systems || []).map(system => ({ ...system, id: undefined }));
      source.weapons = (source.weapons || []).map(weapon => ({ ...weapon, id: undefined }));
      const copy = createEnemy(source);
      state.enemies.push(copy);
      break;
    }
    case 'deleteTemplate': {
      requireRole(role, ['DM']);
      state.createdShips = state.createdShips.filter(item => item.id !== payload.templateId);
      break;
    }
    case 'updateTemplate': {
      requireRole(role, ['DM']);
      const template = state.createdShips.find(item => item.id === payload.templateId);
      if (!template) throw new Error('Created ship not found.');
      if (payload.name !== undefined) template.name = String(payload.name).slice(0, 80);
      if (payload.ac !== undefined) template.ac = clamp(payload.ac, 0, 99);
      if (payload.range !== undefined) template.range = clamp(payload.range, 0, 9999);
      if (payload.threat !== undefined) template.threat = String(payload.threat).slice(0, 30);
      if (payload.notes !== undefined) template.notes = String(payload.notes).slice(0, 1000);
      if (payload.shieldsMax !== undefined) {
        template.shields.max = clamp(payload.shieldsMax, 0, 99999);
        template.shields.current = clamp(payload.shieldsCurrent ?? template.shields.current, 0, template.shields.max);
      }
      template.savedAt = new Date().toISOString();
      break;
    }
    case 'importState': {
      requireRole(role, ['DM']);
      const imported = normalizeState(payload.state);
      log(imported, `Campaign imported by ${actor.name}.`);
      return imported;
    }
    default: throw new Error('Unknown action.');
  }

  ship.pilot.speed = clamp(ship.pilot.speed, 0, helmMaxSpeed(ship));
  return state;
}

module.exports = {
  ROLES, CARDINAL_HEADINGS, MANEUVERS, MOUNTS, defaultState, normalizeState, shipHull, systemPercent,
  helmMaxSpeed, speedToHit, maneuverToHit, upgradeBonuses, parseDamage, formatDamage, effectiveWeapon,
  conditionFromPercent, alertLevel, createEnemy, viewFor, applyAction, pct, signed, deepClone
};
