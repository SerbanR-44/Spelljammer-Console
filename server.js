'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const rooms = new Map();
const clients = new Map();

const SPEED_TO_HIT = { 0: 3, 1: 2, 2: 1, 3: 0, 4: -1, 5: -2, 6: -3, 7: -4, 8: -5 };
const MANEUVER_TO_HIT = {
  'Hold Course': 2,
  'Standard Turn': 1,
  'Hard Turn': -1,
  'Evasive Action': -2,
  'Ram': 0
};
const ROLES = ['Captain', 'Pilot', 'Gunner', 'Engineer', 'Lookout'];
const HEADINGS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const MANEUVERS = Object.keys(MANEUVER_TO_HIT);
const ARCS = ['Front', 'Port', 'Starboard'];

function id(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}
function clamp(value, min, max) {
  const n = Number(value);
  return Math.min(max, Math.max(min, Number.isFinite(n) ? n : min));
}
function safeText(value, max = 120) {
  return String(value ?? '').replace(/[<>]/g, '').trim().slice(0, max);
}
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
function percentage(current, max) {
  return max > 0 ? Math.round((current / max) * 100) : 0;
}
function conditionFromPercent(pct) {
  if (pct <= 0) return 'Destroyed';
  if (pct <= 10) return 'Critical';
  if (pct <= 25) return 'Heavily Damaged';
  if (pct <= 50) return 'Damaged';
  if (pct <= 75) return 'Lightly Damaged';
  return 'Pristine';
}
function parseDice(notation) {
  const match = /^\s*(\d+)d(\d+)(?:\s*([+-])\s*(\d+))?\s*$/i.exec(String(notation || ''));
  if (!match) return null;
  return {
    dice: clamp(match[1], 1, 100),
    sides: clamp(match[2], 2, 1000),
    flat: match[4] ? Number(match[4]) * (match[3] === '-' ? -1 : 1) : 0
  };
}
function formatDice(parts) {
  if (!parts || parts.dice <= 0) return 'DISABLED';
  return `${parts.dice}d${parts.sides}${parts.flat > 0 ? `+${parts.flat}` : parts.flat < 0 ? parts.flat : ''}`;
}
function effectiveDamage(notation, controlsPercent, upgradeDamage = 0) {
  const parsed = parseDice(notation);
  if (!parsed) return 'INVALID';
  const lostSteps = Math.floor((100 - clamp(controlsPercent, 0, 100)) / 25);
  parsed.dice = Math.max(0, parsed.dice - lostSteps);
  parsed.flat += Number(upgradeDamage || 0);
  return formatDice(parsed);
}
function createSystems() {
  return [
    { id: id('sys'), name: 'Helm', current: 60, max: 60 },
    { id: id('sys'), name: 'Astral Sails', current: 80, max: 80 },
    { id: id('sys'), name: 'Weapon Controls', current: 60, max: 60 },
    { id: id('sys'), name: 'Life Support', current: 50, max: 50 },
    { id: id('sys'), name: 'Hull Frame', current: 50, max: 50 }
  ];
}
function createEnemy(name = 'Scavenger') {
  const systems = [
    { id: id('esys'), name: 'Bridge', current: 40, max: 40 },
    { id: id('esys'), name: 'Engines', current: 50, max: 50 },
    { id: id('esys'), name: 'Weapon Controls', current: 35, max: 35 },
    { id: id('esys'), name: 'Hull Frame', current: 75, max: 75 }
  ];
  return {
    id: id('enemy'), name, ac: 15, range: 'Medium', threat: 'Moderate', notes: '',
    shields: { current: 40, max: 40 }, systems,
    weapons: [{ id: id('ew'), name: 'Mangonel', damage: '3d10', arc: 'Front' }],
    upgrades: [],
    disclosures: { hull: false, shields: false, ac: false, weapons: false, systemIds: [] }
  };
}
function createInitialState(shipName = 'The Astral Wren') {
  return {
    version: 3,
    ship: {
      name: safeText(shipName, 60) || 'The Astral Wren',
      shields: { current: 80, max: 80 },
      systems: createSystems(),
      supplies: 12,
      weapons: [
        { id: id('weapon'), name: 'Forward Ballista', damage: '4d10+3', range: 'Long', ammo: 4, magazine: 4, arc: 'Front' },
        { id: id('weapon'), name: 'Port Mangonel', damage: '3d10', range: 'Medium', ammo: 3, magazine: 3, arc: 'Port' },
        { id: id('weapon'), name: 'Starboard Mangonel', damage: '3d10', range: 'Medium', ammo: 3, magazine: 3, arc: 'Starboard' }
      ],
      upgrades: [],
      navigation: { heading: 'N', speed: 0, maneuver: 'Hold Course', engagement: 'Front' }
    },
    enemies: [],
    createdShips: [],
    round: 1,
    phase: 'Command',
    orders: [],
    members: [],
    log: [{ id: id('log'), at: new Date().toISOString(), text: 'Ship console initialized.' }]
  };
}
function upgradeTotals(upgrades = []) {
  return upgrades.reduce((sum, up) => {
    sum.hull += Number(up.hullBonus || 0);
    sum.shields += Number(up.shieldBonus || 0);
    sum.toHit += Number(up.toHit || 0);
    sum.damage += Number(up.damage || 0);
    return sum;
  }, { hull: 0, shields: 0, toHit: 0, damage: 0 });
}
function hullStats(entity) {
  const systems = entity.systems || [];
  const upgrades = upgradeTotals(entity.upgrades);
  const current = systems.reduce((sum, system) => sum + Number(system.current || 0), 0) + upgrades.hull;
  const max = systems.reduce((sum, system) => sum + Number(system.max || 0), 0) + upgrades.hull;
  return { current: Math.max(0, current), max: Math.max(0, max), percentage: percentage(current, max) };
}
function shieldStats(entity) {
  const bonus = upgradeTotals(entity.upgrades).shields;
  const current = Number(entity.shields?.current || 0) + bonus;
  const max = Number(entity.shields?.max || 0) + bonus;
  return { current: Math.max(0, current), max: Math.max(0, max), percentage: percentage(current, max) };
}
function findSystem(entity, name) {
  return (entity.systems || []).find(system => system.name.toLowerCase() === String(name).toLowerCase());
}
function systemPercent(entity, name) {
  const system = findSystem(entity, name);
  return system ? percentage(system.current, system.max) : 100;
}
function maxSpeed(ship) {
  const pct = systemPercent(ship, 'Helm');
  if (pct <= 0) return 0;
  if (pct <= 25) return 2;
  if (pct <= 50) return 4;
  if (pct <= 75) return 6;
  return 8;
}
function attackModifier(ship) {
  const upgrades = upgradeTotals(ship.upgrades);
  return (SPEED_TO_HIT[Number(ship.navigation.speed)] ?? -5) +
    (MANEUVER_TO_HIT[ship.navigation.maneuver] ?? 0) + upgrades.toHit;
}
function alertLevel(state) {
  if (hullStats(state.ship).percentage <= 50) return 'Red';
  if (shieldStats(state.ship).current <= 0) return 'Yellow';
  return 'Green';
}
function addLog(state, text) {
  state.log.unshift({ id: id('log'), at: new Date().toISOString(), text: safeText(text, 300) });
  state.log = state.log.slice(0, 150);
}
function publicSystem(system) {
  const pct = percentage(system.current, system.max);
  return { id: system.id, name: system.name, percentage: pct, condition: conditionFromPercent(pct) };
}
function enemyEstimate(enemy) {
  const pct = hullStats(enemy).percentage;
  return conditionFromPercent(pct);
}
function decoratedShip(ship, exact) {
  const hull = hullStats(ship);
  const shields = shieldStats(ship);
  const controlsPct = systemPercent(ship, 'Weapon Controls');
  const totals = upgradeTotals(ship.upgrades);
  return {
    ...clone(ship),
    hull: exact ? hull : { percentage: hull.percentage },
    shieldStatus: exact ? shields : { percentage: shields.percentage },
    systems: exact ? clone(ship.systems) : ship.systems.map(publicSystem),
    maxSpeed: maxSpeed(ship),
    attackModifier: attackModifier(ship),
    upgradeTotals: totals,
    weapons: ship.weapons.map(weapon => ({
      ...clone(weapon),
      effectiveDamage: effectiveDamage(weapon.damage, controlsPct, totals.damage),
      canFire: weapon.ammo > 0 && weapon.arc === ship.navigation.engagement && effectiveDamage(weapon.damage, controlsPct, totals.damage) !== 'DISABLED'
    }))
  };
}
function filterEnemy(enemy, role, isDm) {
  const hull = hullStats(enemy);
  const shields = shieldStats(enemy);
  if (isDm) return { ...clone(enemy), hull, shieldStatus: shields, estimate: enemyEstimate(enemy) };

  const base = {
    id: enemy.id,
    name: enemy.name,
    range: enemy.range,
    threat: enemy.threat,
    notes: enemy.notes,
    estimate: enemyEstimate(enemy)
  };
  if (role === 'Lookout') {
    base.intel = {
      hull: enemy.disclosures.hull ? `${hull.percentage}%` : 'CLASSIFIED',
      shields: enemy.disclosures.shields ? `${shields.percentage}%` : 'CLASSIFIED',
      ac: enemy.disclosures.ac ? String(enemy.ac) : 'CLASSIFIED',
      weapons: enemy.disclosures.weapons
        ? enemy.weapons.map(weapon => ({ name: weapon.name, damage: weapon.damage, range: weapon.range, arc: weapon.arc }))
        : 'CLASSIFIED',
      systems: enemy.systems.map(system => {
        const revealed = enemy.disclosures.systemIds.includes(system.id);
        return { id: system.id, name: system.name, value: revealed ? `${percentage(system.current, system.max)}%` : 'CLASSIFIED' };
      })
    };
  }
  return base;
}
function filteredState(room, role, clientId, pin) {
  const isDm = role === 'DM' && String(pin) === String(room.pin);
  const state = room.state;
  return {
    version: state.version,
    code: room.code,
    isDm,
    role: isDm ? 'DM' : (ROLES.includes(role) ? role : 'Lookout'),
    ship: decoratedShip(state.ship, isDm),
    enemies: state.enemies.map(enemy => filterEnemy(enemy, role, isDm)),
    createdShips: isDm ? clone(state.createdShips) : [],
    round: state.round,
    phase: state.phase,
    alert: alertLevel(state),
    orders: state.orders.filter(order => isDm || order.createdBy === clientId || order.assignedTo === clientId),
    members: state.members.map(member => ({ id: member.id, name: member.name, role: member.role, online: clients.has(member.id) })),
    log: state.log.slice(0, 80)
  };
}
function normalizeImportedState(input) {
  if (!input || typeof input !== 'object' || !input.ship) throw new Error('Invalid save file.');
  const state = clone(input);
  state.version = 3;
  state.ship.systems = Array.isArray(state.ship.systems) && state.ship.systems.length ? state.ship.systems : createSystems();
  state.ship.upgrades = Array.isArray(state.ship.upgrades) ? state.ship.upgrades : [];
  state.ship.weapons = Array.isArray(state.ship.weapons) ? state.ship.weapons : [];
  state.ship.navigation = state.ship.navigation || { heading: 'N', speed: 0, maneuver: 'Hold Course', engagement: 'Front' };
  if (!HEADINGS.includes(state.ship.navigation.heading)) {
    const numeric = Number(state.ship.navigation.heading);
    state.ship.navigation.heading = HEADINGS[Math.round((((numeric % 360) + 360) % 360) / 45) % 8] || 'N';
  }
  state.enemies = Array.isArray(state.enemies) ? state.enemies : [];
  state.enemies.forEach(enemy => {
    enemy.systems = Array.isArray(enemy.systems) && enemy.systems.length ? enemy.systems : createEnemy(enemy.name).systems;
    enemy.weapons = Array.isArray(enemy.weapons) ? enemy.weapons : [];
    enemy.upgrades = Array.isArray(enemy.upgrades) ? enemy.upgrades : [];
    enemy.disclosures = enemy.disclosures || { hull: false, shields: false, ac: false, weapons: false, systemIds: [] };
    enemy.disclosures.systemIds = Array.isArray(enemy.disclosures.systemIds) ? enemy.disclosures.systemIds : [];
  });
  state.createdShips = Array.isArray(state.createdShips) ? state.createdShips : [];
  state.orders = Array.isArray(state.orders) ? state.orders : [];
  state.members = Array.isArray(state.members) ? state.members : [];
  state.log = Array.isArray(state.log) ? state.log : [];
  return state;
}
function requireDm(room, role, pin) {
  if (role !== 'DM' || String(pin) !== String(room.pin)) throw new Error('DM authorization required.');
}
function requireRole(role, allowed) {
  if (!allowed.includes(role)) throw new Error(`Requires role: ${allowed.join(' or ')}.`);
}
function applyDamageToSystem(entity, systemId, amount, bypassShields = false) {
  const system = entity.systems.find(item => item.id === systemId);
  if (!system) throw new Error('Select a valid target system.');
  let remaining = clamp(amount, 0, 100000);
  let shieldDamage = 0;
  if (!bypassShields) {
    shieldDamage = Math.min(Number(entity.shields.current || 0), remaining);
    entity.shields.current -= shieldDamage;
    remaining -= shieldDamage;
  }
  const systemDamage = Math.min(system.current, remaining);
  system.current -= systemDamage;
  return { shieldDamage, systemDamage, system };
}
function selectRandomSystem(entity, random = Math.random) {
  const systems = Array.isArray(entity?.systems) ? entity.systems : [];
  if (!systems.length) throw new Error('The ship has no systems that can be damaged.');
  const operational = systems.filter(system => Number(system.current || 0) > 0);
  const candidates = operational.length ? operational : systems;
  const roll = Math.min(0.9999999999999999, Math.max(0, Number(random()) || 0));
  return candidates[Math.floor(roll * candidates.length)];
}
function applyRandomDamage(entity, amount, bypassShields = false, random = Math.random) {
  const system = selectRandomSystem(entity, random);
  return applyDamageToSystem(entity, system.id, amount, bypassShields);
}
function executeAction(room, actor, type, payload = {}) {
  const state = room.state;
  const role = actor.role;
  const dm = role === 'DM' && String(actor.pin) === String(room.pin);
  const member = state.members.find(item => item.id === actor.clientId);

  switch (type) {
    case 'changeRole': {
      if (!member || !ROLES.includes(payload.role)) throw new Error('Invalid role.');
      member.role = payload.role;
      addLog(state, `${member.name} changed role to ${payload.role}.`);
      break;
    }
    case 'setNavigation': {
      if (!dm) requireRole(role, ['Pilot', 'Captain']);
      const heading = HEADINGS.includes(payload.heading) ? payload.heading : state.ship.navigation.heading;
      const maneuver = MANEUVERS.includes(payload.maneuver) ? payload.maneuver : state.ship.navigation.maneuver;
      const engagement = ARCS.includes(payload.engagement) ? payload.engagement : state.ship.navigation.engagement;
      const speed = clamp(payload.speed, 0, maxSpeed(state.ship));
      state.ship.navigation = { heading, maneuver, engagement, speed };
      addLog(state, `Course set: ${heading}, speed ${speed}, ${maneuver}, ${engagement} arc.`);
      break;
    }
    case 'createOrder': {
      if (!dm) requireRole(role, ['Captain']);
      const assignee = state.members.find(item => item.id === payload.assignedTo);
      if (!assignee) throw new Error('Select a connected crew member.');
      state.orders.unshift({ id: id('order'), assignedTo: assignee.id, assignedName: assignee.name, createdBy: actor.clientId, priority: safeText(payload.priority, 20), kind: safeText(payload.kind, 40), text: safeText(payload.text, 240), status: 'Assigned', at: new Date().toISOString() });
      addLog(state, `Captain issued a private order to ${assignee.name}.`);
      break;
    }
    case 'orderStatus': {
      const order = state.orders.find(item => item.id === payload.orderId);
      if (!order || (!dm && order.assignedTo !== actor.clientId && order.createdBy !== actor.clientId)) throw new Error('Order not available.');
      if (!['Acknowledged', 'Completed'].includes(payload.status)) throw new Error('Invalid order status.');
      order.status = payload.status;
      break;
    }
    case 'repairSystem': {
      if (!dm) requireRole(role, ['Engineer']);
      const system = state.ship.systems.find(item => item.id === payload.systemId);
      if (!system || state.ship.supplies < 1 || system.current >= system.max) throw new Error('Repair unavailable.');
      system.current = Math.min(system.max, system.current + 10);
      state.ship.supplies -= 1;
      addLog(state, `${system.name} repaired by 10 HP; 1 supply spent.`);
      break;
    }
    case 'repairHull': {
      if (!dm) requireRole(role, ['Engineer']);
      if (state.ship.supplies < 1) throw new Error('No repair supplies.');
      const damaged = [...state.ship.systems].filter(system => system.current < system.max).sort((a, b) => (a.current / a.max) - (b.current / b.max))[0];
      if (!damaged) throw new Error('Hull is already fully repaired.');
      damaged.current = Math.min(damaged.max, damaged.current + 10);
      state.ship.supplies -= 1;
      addLog(state, `Hull repair restored 10 HP to ${damaged.name}; 1 supply spent.`);
      break;
    }
    case 'reloadWeapon': {
      if (!dm) requireRole(role, ['Gunner']);
      const weapon = state.ship.weapons.find(item => item.id === payload.weaponId);
      if (!weapon || weapon.ammo > 0) throw new Error('Weapon does not need reloading.');
      weapon.ammo = weapon.magazine;
      addLog(state, `${weapon.name} reloaded.`);
      break;
    }
    case 'fireWeapon': {
      if (!dm) requireRole(role, ['Gunner']);
      const weapon = state.ship.weapons.find(item => item.id === payload.weaponId);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!weapon || !enemy) throw new Error('Select a valid weapon and enemy.');
      const controlsPct = systemPercent(state.ship, 'Weapon Controls');
      const effective = effectiveDamage(weapon.damage, controlsPct, upgradeTotals(state.ship.upgrades).damage);
      if (effective === 'DISABLED') throw new Error('Weapon Controls damage has disabled this weapon.');
      if (weapon.arc !== state.ship.navigation.engagement) throw new Error(`Present the ${weapon.arc} arc before firing.`);
      if (weapon.ammo <= 0) throw new Error('Weapon is out of ammunition.');
      const damage = clamp(payload.damage, 0, 100000);
      if (damage <= 0) throw new Error('Enter rolled damage.');
      weapon.ammo -= 1;
      const result = applyRandomDamage(enemy, damage, false);
      addLog(state, `${weapon.name} fired at ${enemy.name}; random hit: ${result.system.name}. ${damage} damage (${result.shieldDamage} shields, ${result.systemDamage} system).`);
      break;
    }
    case 'addEnemy': {
      requireDm(room, role, actor.pin);
      const enemy = createEnemy(safeText(payload.name, 60) || 'Unknown Vessel');
      state.enemies.push(enemy);
      addLog(state, `${enemy.name} entered the encounter.`);
      break;
    }
    case 'removeEnemy': {
      requireDm(room, role, actor.pin);
      state.enemies = state.enemies.filter(enemy => enemy.id !== payload.enemyId);
      break;
    }
    case 'updateEnemy': {
      requireDm(room, role, actor.pin);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      enemy.name = safeText(payload.name, 60) || enemy.name;
      enemy.ac = clamp(payload.ac, 0, 99);
      enemy.range = safeText(payload.range, 30);
      enemy.threat = safeText(payload.threat, 30);
      enemy.notes = safeText(payload.notes, 240);
      break;
    }
    case 'toggleDisclosure': {
      requireDm(room, role, actor.pin);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      if (['hull', 'shields', 'ac', 'weapons'].includes(payload.field)) enemy.disclosures[payload.field] = Boolean(payload.value);
      else throw new Error('Invalid disclosure field.');
      break;
    }
    case 'toggleSystemDisclosure': {
      requireDm(room, role, actor.pin);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy || !enemy.systems.some(system => system.id === payload.systemId)) throw new Error('Enemy system not found.');
      const set = new Set(enemy.disclosures.systemIds);
      payload.value ? set.add(payload.systemId) : set.delete(payload.systemId);
      enemy.disclosures.systemIds = [...set];
      break;
    }
    case 'addSystem': {
      requireDm(room, role, actor.pin);
      const target = payload.enemyId ? state.enemies.find(enemy => enemy.id === payload.enemyId) : state.ship;
      if (!target) throw new Error('Ship not found.');
      const max = clamp(payload.max, 1, 100000);
      target.systems.push({ id: id(payload.enemyId ? 'esys' : 'sys'), name: safeText(payload.name, 60) || 'New System', current: max, max });
      break;
    }
    case 'updateSystem': {
      requireDm(room, role, actor.pin);
      const target = payload.enemyId ? state.enemies.find(enemy => enemy.id === payload.enemyId) : state.ship;
      const system = target?.systems.find(item => item.id === payload.systemId);
      if (!system) throw new Error('System not found.');
      system.name = safeText(payload.name, 60) || system.name;
      system.max = clamp(payload.max, 1, 100000);
      system.current = clamp(payload.current, 0, system.max);
      break;
    }
    case 'removeSystem': {
      requireDm(room, role, actor.pin);
      const target = payload.enemyId ? state.enemies.find(enemy => enemy.id === payload.enemyId) : state.ship;
      if (!target || target.systems.length <= 1) throw new Error('A ship must keep at least one system.');
      target.systems = target.systems.filter(system => system.id !== payload.systemId);
      if (target.disclosures) target.disclosures.systemIds = target.disclosures.systemIds.filter(systemId => systemId !== payload.systemId);
      break;
    }
    case 'applyPlayerDamage': {
      requireDm(room, role, actor.pin);
      const damage = clamp(payload.damage, 0, 100000);
      if (damage <= 0) throw new Error('Enter incoming damage.');
      const result = applyRandomDamage(state.ship, damage, Boolean(payload.bypassShields));
      addLog(state, `Incoming damage randomly hit ${result.system.name}: ${result.shieldDamage} shields, ${result.systemDamage} system.`);
      break;
    }
    case 'setResources': {
      requireDm(room, role, actor.pin);
      state.ship.shields.max = clamp(payload.shieldMax, 0, 100000);
      state.ship.shields.current = clamp(payload.shieldCurrent, 0, state.ship.shields.max);
      state.ship.supplies = clamp(payload.supplies, 0, 100000);
      break;
    }
    case 'addWeapon': {
      requireDm(room, role, actor.pin);
      const target = payload.enemyId ? state.enemies.find(enemy => enemy.id === payload.enemyId) : state.ship;
      if (!target) throw new Error('Ship not found.');
      if (!parseDice(payload.damage)) throw new Error('Damage must use dice notation, such as 3d10+2.');
      const magazine = clamp(payload.magazine, 1, 1000);
      target.weapons.push({ id: id(payload.enemyId ? 'ew' : 'weapon'), name: safeText(payload.name, 60) || 'New Weapon', damage: payload.damage, range: safeText(payload.range, 30), ammo: magazine, magazine, arc: ARCS.includes(payload.arc) ? payload.arc : 'Front' });
      break;
    }
    case 'removeWeapon': {
      requireDm(room, role, actor.pin);
      const target = payload.enemyId ? state.enemies.find(enemy => enemy.id === payload.enemyId) : state.ship;
      if (!target) throw new Error('Ship not found.');
      target.weapons = target.weapons.filter(weapon => weapon.id !== payload.weaponId);
      break;
    }
    case 'addUpgrade': {
      requireDm(room, role, actor.pin);
      const target = payload.enemyId ? state.enemies.find(enemy => enemy.id === payload.enemyId) : state.ship;
      if (!target) throw new Error('Ship not found.');
      const upgrade = {
        id: id('upgrade'), name: safeText(payload.name, 60) || 'Unnamed Upgrade',
        hullBonus: clamp(payload.hullBonus, -100000, 100000),
        shieldBonus: clamp(payload.shieldBonus, -100000, 100000),
        toHit: clamp(payload.toHit, -99, 99),
        damage: clamp(payload.damage, -999, 999)
      };
      target.upgrades = target.upgrades || [];
      target.upgrades.push(upgrade);
      addLog(state, `${upgrade.name} installed: ${upgrade.toHit >= 0 ? '+' : ''}${upgrade.toHit} To Hit, ${upgrade.damage >= 0 ? '+' : ''}${upgrade.damage} Damage.`);
      break;
    }
    case 'removeUpgrade': {
      requireDm(room, role, actor.pin);
      const target = payload.enemyId ? state.enemies.find(enemy => enemy.id === payload.enemyId) : state.ship;
      if (!target) throw new Error('Ship not found.');
      target.upgrades = (target.upgrades || []).filter(upgrade => upgrade.id !== payload.upgradeId);
      break;
    }
    case 'saveTemplate': {
      requireDm(room, role, actor.pin);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      const template = clone(enemy);
      template.id = id('template');
      template.name = safeText(payload.name, 60) || enemy.name;
      template.disclosures = { hull: false, shields: false, ac: false, weapons: false, systemIds: [] };
      state.createdShips.push(template);
      break;
    }
    case 'spawnTemplate': {
      requireDm(room, role, actor.pin);
      const template = state.createdShips.find(item => item.id === payload.templateId);
      if (!template) throw new Error('Template not found.');
      const enemy = clone(template);
      enemy.id = id('enemy');
      enemy.systems.forEach(system => { system.id = id('esys'); });
      enemy.weapons.forEach(weapon => { weapon.id = id('ew'); });
      enemy.upgrades.forEach(upgrade => { upgrade.id = id('upgrade'); });
      enemy.disclosures = { hull: false, shields: false, ac: false, weapons: false, systemIds: [] };
      state.enemies.push(enemy);
      break;
    }
    case 'deleteTemplate': {
      requireDm(room, role, actor.pin);
      state.createdShips = state.createdShips.filter(template => template.id !== payload.templateId);
      break;
    }
    case 'setRound': {
      if (!dm) requireRole(role, ['Captain']);
      state.round = clamp(payload.round, 1, 9999);
      state.phase = safeText(payload.phase, 30) || state.phase;
      break;
    }
    case 'newShip': {
      requireDm(room, role, actor.pin);
      const members = state.members;
      room.state = createInitialState(payload.name || state.ship.name);
      room.state.members = members;
      break;
    }
    case 'loadState': {
      requireDm(room, role, actor.pin);
      const imported = normalizeImportedState(payload.state);
      const members = state.members;
      imported.members = members;
      room.state = imported;
      addLog(room.state, 'Campaign save loaded by the DM.');
      break;
    }
    default:
      throw new Error('Unknown action.');
  }
  return room.state;
}
function roomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 5 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
  } while (rooms.has(code));
  return code;
}
function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
async function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 2_000_000) req.destroy();
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch (error) { reject(new Error('Invalid JSON.')); }
    });
    req.on('error', reject);
  });
}
function broadcast(room) {
  for (const connection of room.connections) {
    if (connection.res.destroyed) continue;
    const data = filteredState(room, connection.role(), connection.clientId, connection.pin());
    connection.res.write(`event: state\ndata: ${JSON.stringify(data)}\n\n`);
  }
}
function serveStatic(req, res, pathname) {
  const requested = pathname === '/' ? '/index.html' : pathname;
  const file = path.normalize(path.join(PUBLIC_DIR, requested));
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return false;
  const ext = path.extname(file).toLowerCase();
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };
  res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600' });
  fs.createReadStream(file).pipe(res);
  return true;
}
async function handleRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  try {
    if (req.method === 'GET' && pathname === '/api/health') return sendJson(res, 200, { ok: true, rooms: rooms.size });
    if (req.method === 'POST' && pathname === '/api/rooms') {
      const body = await readJson(req);
      const code = roomCode();
      const pin = String(body.pin || '').replace(/\D/g, '').slice(0, 8);
      if (pin.length < 4) throw new Error('Choose a DM PIN with at least four digits.');
      const clientId = id('client');
      const state = createInitialState(body.shipName);
      state.members.push({ id: clientId, name: safeText(body.name, 40) || 'Dungeon Master', role: 'DM' });
      const room = { code, pin, state, connections: new Set() };
      rooms.set(code, room);
      return sendJson(res, 201, { code, clientId, state: filteredState(room, 'DM', clientId, pin) });
    }
    const roomMatch = /^\/api\/rooms\/([A-Z0-9]{5})(?:\/(join|state|events|action))?$/.exec(pathname);
    if (roomMatch) {
      const code = roomMatch[1];
      const operation = roomMatch[2] || 'state';
      const room = rooms.get(code);
      if (!room) return sendJson(res, 404, { error: 'Room not found. Check the code or ask the DM to create it again.' });
      if (req.method === 'POST' && operation === 'join') {
        const body = await readJson(req);
        const requestedDm = body.role === 'DM';
        if (requestedDm && String(body.pin) !== room.pin) throw new Error('Incorrect DM PIN.');
        const clientId = id('client');
        const role = requestedDm ? 'DM' : (ROLES.includes(body.role) ? body.role : 'Lookout');
        room.state.members.push({ id: clientId, name: safeText(body.name, 40) || 'Crew', role });
        broadcast(room);
        return sendJson(res, 200, { code, clientId, state: filteredState(room, role, clientId, body.pin) });
      }
      if (req.method === 'GET' && operation === 'state') {
        return sendJson(res, 200, filteredState(room, url.searchParams.get('role'), url.searchParams.get('clientId'), url.searchParams.get('pin')));
      }
      if (req.method === 'GET' && operation === 'events') {
        const clientId = url.searchParams.get('clientId');
        const pin = () => url.searchParams.get('pin') || '';
        const role = () => {
          const member = room.state.members.find(item => item.id === clientId);
          return member?.role || url.searchParams.get('role') || 'Lookout';
        };
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write('retry: 2000\n\n');
        const connection = { res, clientId, role, pin };
        room.connections.add(connection);
        clients.set(clientId, { room: code, at: Date.now() });
        res.write(`event: state\ndata: ${JSON.stringify(filteredState(room, role(), clientId, pin()))}\n\n`);
        const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 20000);
        req.on('close', () => {
          clearInterval(heartbeat);
          room.connections.delete(connection);
          clients.delete(clientId);
          broadcast(room);
        });
        return;
      }
      if (req.method === 'POST' && operation === 'action') {
        const body = await readJson(req);
        const member = room.state.members.find(item => item.id === body.clientId);
        const role = member?.role || body.role;
        executeAction(room, { clientId: body.clientId, role, pin: body.pin }, body.type, body.payload);
        broadcast(room);
        return sendJson(res, 200, { ok: true });
      }
    }
    if (req.method === 'GET' && serveStatic(req, res, pathname)) return;
    sendJson(res, 404, { error: 'Not found.' });
  } catch (error) {
    sendJson(res, 400, { error: error.message || 'Request failed.' });
  }
}
function createServer() {
  return http.createServer(handleRequest);
}
if (require.main === module) {
  createServer().listen(PORT, '0.0.0.0', () => {
    console.log(`Spelljammer console listening on http://0.0.0.0:${PORT}`);
  });
}

module.exports = {
  createServer, createInitialState, createEnemy, filteredState, executeAction,
  hullStats, shieldStats, maxSpeed, attackModifier, effectiveDamage, percentage,
  selectRandomSystem, applyRandomDamage,
  SPEED_TO_HIT, MANEUVER_TO_HIT
};
