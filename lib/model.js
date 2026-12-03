'use strict';

const crypto = require('node:crypto');

const ROLES = ['Captain', 'Pilot', 'Gunner', 'Engineer', 'Lookout'];
const MOUNTS = ['Front', 'Port', 'Starboard'];
const HEADINGS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const MANEUVERS = ['Hold Course', 'Standard Turn', 'Hard Turn', 'Evasive Action', 'Ram'];
const MANEUVER_TO_HIT = Object.freeze({
  'Hold Course': 2,
  'Standard Turn': 1,
  'Hard Turn': -1,
  'Evasive Action': -2,
  Ram: 0
});

function id(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

function clamp(value, min, max) {
  const n = Number(value);
  return Math.min(max, Math.max(min, Number.isFinite(n) ? n : min));
}

function integer(value, min = 0, max = 999999) {
  return Math.round(clamp(value, min, max));
}

function percent(current, maximum) {
  return maximum > 0 ? Math.round((clamp(current, 0, maximum) / maximum) * 100) : 0;
}

function conditionFromPercent(p) {
  if (p <= 0) return 'Destroyed';
  if (p <= 10) return 'Critical';
  if (p <= 25) return 'Heavily Damaged';
  if (p <= 50) return 'Damaged';
  if (p <= 75) return 'Lightly Damaged';
  return 'Operational';
}

function defaultSystems() {
  return [
    { id: id('sys'), name: 'Helm', current: 40, max: 40 },
    { id: id('sys'), name: 'Astral Sails', current: 40, max: 40 },
    { id: id('sys'), name: 'Weapon Controls', current: 50, max: 50 },
    { id: id('sys'), name: 'Life Support', current: 35, max: 35 },
    { id: id('sys'), name: 'Hull Plating', current: 75, max: 75 }
  ];
}

function defaultState(code = 'LOCAL') {
  const systems = defaultSystems();
  return {
    schemaVersion: 11,
    roomCode: code,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    round: 1,
    phase: 'Command',
    alert: 'Green',
    ship: {
      name: 'The Astral Wren',
      shields: { current: 60, max: 60 },
      supplies: 12,
      systems,
      systemDamageTarget: systems[4].id,
      heading: 'N',
      speed: 0,
      maneuver: 'Hold Course',
      engagementSide: 'Front',
      weapons: [
        { id: id('wpn'), name: 'Arcane Ballista', dice: '4d10+3', range: 12, mount: 'Front', ammo: 4, maxAmmo: 4, status: 'Operational' },
        { id: id('wpn'), name: 'Port Mangonel', dice: '2d10', range: 8, mount: 'Port', ammo: 3, maxAmmo: 3, status: 'Operational' },
        { id: id('wpn'), name: 'Starboard Mangonel', dice: '2d10', range: 8, mount: 'Starboard', ammo: 3, maxAmmo: 3, status: 'Operational' }
      ],
      upgrades: []
    },
    enemies: [],
    createdShips: [],
    players: [],
    orders: [],
    log: [{ id: id('log'), at: new Date().toISOString(), public: true, text: 'Ship console initialized.' }]
  };
}

function hullTotals(ship) {
  const systems = Array.isArray(ship.systems) ? ship.systems : [];
  const current = systems.reduce((sum, system) => sum + integer(system.current, 0, integer(system.max)), 0);
  const max = systems.reduce((sum, system) => sum + integer(system.max), 0);
  return { current, max, percentage: percent(current, max), condition: conditionFromPercent(percent(current, max)) };
}

function allocateTotal(total, weights, minimum = 0) {
  total = integer(total, minimum * weights.length, 999999);
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  const raw = weights.map(weight => (weight / weightTotal) * total);
  const values = raw.map(value => Math.max(minimum, Math.floor(value)));
  let difference = total - values.reduce((sum, value) => sum + value, 0);
  const order = raw.map((value, index) => ({ index, fraction: value - Math.floor(value) })).sort((a, b) => b.fraction - a.fraction);
  for (let cursor = 0; difference > 0; cursor = (cursor + 1) % order.length) {
    values[order[cursor].index] += 1;
    difference -= 1;
  }
  for (let cursor = order.length - 1; difference < 0 && cursor >= 0; cursor -= 1) {
    const index = order[cursor].index;
    const removable = Math.min(values[index] - minimum, -difference);
    values[index] -= removable;
    difference += removable;
  }
  return values;
}

function systemsForHull(maximum, current = maximum) {
  const definitions = [
    ['Helm', 40],
    ['Propulsion', 40],
    ['Weapon Controls', 50],
    ['Life Support', 35],
    ['Hull Plating', 75]
  ];
  const maxima = allocateTotal(integer(maximum, 5, 999999), definitions.map(item => item[1]), 1);
  const currents = allocateTotal(integer(current, 0, maxima.reduce((sum, value) => sum + value, 0)), maxima, 0);
  return definitions.map((definition, index) => ({
    id: id('esys'),
    name: definition[0],
    current: Math.min(currents[index], maxima[index]),
    max: maxima[index]
  }));
}

function findSystem(ship, nameOrId) {
  const needle = String(nameOrId || '').toLowerCase();
  return ship.systems.find(system => system.id === nameOrId || system.name.toLowerCase() === needle);
}

function systemView(system, exact = false) {
  const percentage = percent(system.current, system.max);
  const base = { id: system.id, name: system.name, percentage, condition: conditionFromPercent(percentage) };
  return exact ? { ...base, current: system.current, max: system.max } : base;
}

function addLog(state, text, isPublic = true) {
  state.log.unshift({ id: id('log'), at: new Date().toISOString(), public: Boolean(isPublic), text: String(text).slice(0, 300) });
  state.log = state.log.slice(0, 100);
  state.updatedAt = new Date().toISOString();
}

function setSystemHealth(state, systemId, current, maximum, name) {
  const system = findSystem(state.ship, systemId);
  if (!system) throw new Error('System not found.');
  if (name !== undefined) system.name = String(name).trim().slice(0, 50) || system.name;
  if (maximum !== undefined) system.max = integer(maximum, 1, 99999);
  if (current !== undefined) system.current = integer(current, 0, system.max);
  else system.current = Math.min(system.current, system.max);
  addLog(state, `DM adjusted ${system.name}.`, false);
  return system;
}

function addSystem(state, values = {}) {
  const maximum = integer(values.max, 1, 99999);
  const system = {
    id: id('sys'),
    name: String(values.name || 'New System').trim().slice(0, 50) || 'New System',
    max: maximum,
    current: integer(values.current === undefined ? maximum : values.current, 0, maximum)
  };
  state.ship.systems.push(system);
  if (!state.ship.systemDamageTarget) state.ship.systemDamageTarget = system.id;
  addLog(state, `DM added ship system ${system.name}.`, false);
  return system;
}

function removeSystem(state, systemId) {
  if (state.ship.systems.length <= 1) throw new Error('The ship must keep at least one system.');
  const index = state.ship.systems.findIndex(system => system.id === systemId);
  if (index < 0) throw new Error('System not found.');
  const [removed] = state.ship.systems.splice(index, 1);
  if (state.ship.systemDamageTarget === removed.id) state.ship.systemDamageTarget = state.ship.systems[0].id;
  addLog(state, `DM removed ship system ${removed.name}.`, false);
}

function applyIncomingDamage(state, values = {}) {
  const amount = integer(values.amount, 0, 999999);
  if (!amount) throw new Error('Damage must be greater than zero.');
  const system = findSystem(state.ship, values.systemId || state.ship.systemDamageTarget);
  if (!system) throw new Error('Select a valid system to receive damage.');
  state.ship.systemDamageTarget = system.id;
  const bypass = Boolean(values.bypassShields);
  const absorbed = bypass ? 0 : Math.min(state.ship.shields.current, amount);
  state.ship.shields.current -= absorbed;
  const penetrating = amount - absorbed;
  const inflicted = Math.min(system.current, penetrating);
  system.current -= inflicted;
  addLog(state, `${amount} incoming damage: ${absorbed} absorbed by shields; ${inflicted} struck ${system.name}.`, true);
  return { amount, absorbed, penetrating, inflicted, systemId: system.id, systemName: system.name, destroyed: system.current === 0 };
}

function repairSystem(state, systemId, amount = 10) {
  if (state.ship.supplies < 1) throw new Error('No repair supplies remain.');
  const system = findSystem(state.ship, systemId);
  if (!system) throw new Error('System not found.');
  if (system.current >= system.max) throw new Error('That system is already fully repaired.');
  const restored = Math.min(integer(amount, 1, 10), system.max - system.current);
  system.current += restored;
  state.ship.supplies -= 1;
  addLog(state, `Engineering restored ${restored} HP to ${system.name}; 1 supply spent.`, true);
  return restored;
}

function repairHull(state) {
  const damaged = state.ship.systems
    .filter(system => system.current < system.max)
    .sort((a, b) => percent(a.current, a.max) - percent(b.current, b.max))[0];
  if (!damaged) throw new Error('The hull is already fully repaired.');
  return { restored: repairSystem(state, damaged.id, 10), systemId: damaged.id, systemName: damaged.name };
}

function parseDice(notation) {
  const match = String(notation || '').trim().match(/^(\d+)d(\d+)([+-]\d+)?$/i);
  if (!match) throw new Error('Use dice notation such as 4d10+3.');
  return { count: integer(match[1], 1, 99), sides: integer(match[2], 2, 1000), modifier: Number(match[3] || 0) };
}

function scaledWeaponDice(notation, integrityPercentage) {
  const parsed = parseDice(notation);
  const lostSteps = Math.floor((100 - clamp(integrityPercentage, 0, 100)) / 25);
  const count = Math.max(0, parsed.count - lostSteps);
  if (!count) return null;
  const modifier = parsed.modifier === 0 ? '' : parsed.modifier > 0 ? `+${parsed.modifier}` : String(parsed.modifier);
  return `${count}d${parsed.sides}${modifier}`;
}

function addDamageBonus(notation, bonus = 0) {
  if (!notation) return null;
  const parsed = parseDice(notation);
  const modifierValue = parsed.modifier + integer(bonus, 0, 99999);
  const modifier = modifierValue === 0 ? '' : modifierValue > 0 ? `+${modifierValue}` : String(modifierValue);
  return `${parsed.count}d${parsed.sides}${modifier}`;
}

function upgradeBonuses(ship) {
  return (ship.upgrades || []).reduce((totals, upgrade) => ({
    toHit: totals.toHit + integer(upgrade.toHitBonus, 0, 99999),
    damage: totals.damage + integer(upgrade.damageBonus, 0, 99999)
  }), { toHit: 0, damage: 0 });
}

function normalizeHeading(value) {
  const text = String(value ?? '').trim().toUpperCase();
  if (HEADINGS.includes(text)) return text;
  const degrees = ((Number(value) % 360) + 360) % 360;
  if (!Number.isFinite(degrees)) return 'N';
  return HEADINGS[Math.round(degrees / 45) % HEADINGS.length];
}

function headingDegrees(value) {
  return HEADINGS.indexOf(normalizeHeading(value)) * 45;
}

function weaponIntegrity(state) {
  const controls = findSystem(state.ship, 'Weapon Controls');
  return controls ? percent(controls.current, controls.max) : 100;
}

function helmLimits(state) {
  const helm = findSystem(state.ship, 'Helm');
  const helmPct = helm ? percent(helm.current, helm.max) : 100;
  const lostSteps = Math.floor((100 - helmPct) / 25);
  return {
    maxTurn: helmPct <= 0 ? 0 : helmPct <= 25 ? 15 : helmPct <= 50 ? 30 : helmPct <= 75 ? 45 : 90,
    maxSpeed: Math.max(0, 8 - (lostSteps * 2))
  };
}

function speedToHit(speed) {
  return 3 - integer(speed, 0, 8);
}

function attackModifier(state) {
  const speed = integer(state.ship.speed, 0, 8);
  const maneuver = MANEUVERS.includes(state.ship.maneuver) ? state.ship.maneuver : 'Hold Course';
  const speedModifier = speedToHit(speed);
  const maneuverModifier = MANEUVER_TO_HIT[maneuver];
  const upgradeModifier = upgradeBonuses(state.ship).toHit;
  return { speed, maneuver, speedModifier, maneuverModifier, upgradeModifier, total: speedModifier + maneuverModifier + upgradeModifier };
}

function automaticAlert(state) {
  const hull = hullTotals(state.ship);
  if (hull.percentage <= 50) return 'Red';
  if (state.ship.shields.current <= 0) return 'Yellow';
  return 'Green';
}

function syncDerivedState(state) {
  const limits = helmLimits(state);
  state.ship.speed = integer(state.ship.speed, 0, limits.maxSpeed);
  if (!MANEUVERS.includes(state.ship.maneuver)) state.ship.maneuver = 'Hold Course';
  state.ship.heading = normalizeHeading(state.ship.heading);
  state.alert = automaticAlert(state);
  for (const enemy of state.enemies || []) syncEnemyHull(enemy);
  for (const template of state.createdShips || []) syncEnemyHull(template);
  return state;
}

function enemyCondition(enemy) {
  const hull = enemyHullTotals(enemy);
  const p = hull.percentage;
  if (p <= 0) return 'Destroyed';
  if (p <= 25) return 'Critical';
  if (p <= 50) return 'Damaged';
  if (p <= 75) return 'Lightly Damaged';
  return 'Pristine';
}

function enemyHullTotals(enemy) {
  return hullTotals({ systems: Array.isArray(enemy.systems) ? enemy.systems : [] });
}

function syncEnemyHull(enemy) {
  enemy.hull = enemyHullTotals(enemy);
  return enemy.hull;
}

function findEnemySystem(enemy, nameOrId) {
  const needle = String(nameOrId || '').toLowerCase();
  return (enemy.systems || []).find(system => system.id === nameOrId || system.name.toLowerCase() === needle);
}

function normalizeEnemy(values = {}) {
  const hullMax = integer(values.hull?.max ?? values.maxHull ?? 100, 1, 999999);
  const hullCurrent = integer(values.hull?.current ?? values.hull ?? hullMax, 0, hullMax);
  const shieldMax = integer(values.shields?.max ?? values.maxShields ?? 0, 0, 999999);
  const systems = Array.isArray(values.systems) && values.systems.length
    ? values.systems.map((system, index) => normalizeSystem(system, `Enemy System ${index + 1}`))
    : systemsForHull(hullMax, hullCurrent);
  const enemy = {
    id: values.id || id('enemy'),
    name: String(values.name || 'Unknown Vessel').trim().slice(0, 60) || 'Unknown Vessel',
    type: String(values.type || 'Ship').slice(0, 40),
    hull: { current: 0, max: 0, percentage: 0, condition: 'Destroyed' },
    shields: { current: integer(values.shields?.current ?? values.shields ?? shieldMax, 0, shieldMax), max: shieldMax },
    systems,
    systemDamageTarget: systems.some(system => system.id === values.systemDamageTarget) ? values.systemDamageTarget : systems[systems.length - 1].id,
    ac: integer(values.ac ?? 15, 0, 99),
    range: integer(values.range ?? 10, 0, 99999),
    threat: String(values.threat || 'Medium').slice(0, 20),
    notes: String(values.notes || '').slice(0, 500),
    weapons: Array.isArray(values.weapons) ? values.weapons.map(normalizeWeapon) : [],
    upgrades: Array.isArray(values.upgrades) ? structuredClone(values.upgrades) : [],
    disclose: {
      hull: Boolean(values.disclose?.hull),
      shields: Boolean(values.disclose?.shields),
      ac: Boolean(values.disclose?.ac),
      weapons: Boolean(values.disclose?.weapons),
      systems: Boolean(values.disclose?.systems)
    }
  };
  syncEnemyHull(enemy);
  return enemy;
}

function normalizeWeapon(values = {}) {
  parseDice(values.dice || '1d10');
  const maxAmmo = integer(values.maxAmmo ?? values.ammo ?? 1, 0, 9999);
  return {
    id: values.id || id('wpn'),
    name: String(values.name || 'Weapon').trim().slice(0, 60) || 'Weapon',
    dice: String(values.dice || '1d10').trim(),
    range: integer(values.range ?? 10, 0, 99999),
    mount: MOUNTS.includes(values.mount) ? values.mount : 'Front',
    ammo: integer(values.ammo ?? maxAmmo, 0, maxAmmo),
    maxAmmo,
    status: values.status === 'Destroyed' ? 'Destroyed' : 'Operational'
  };
}

function applyEnemyDamage(state, enemyId, damage, systemId) {
  const enemy = state.enemies.find(item => item.id === enemyId);
  if (!enemy) throw new Error('Enemy not found.');
  const system = findEnemySystem(enemy, systemId || enemy.systemDamageTarget);
  if (!system) throw new Error('Select a valid enemy system to receive damage.');
  enemy.systemDamageTarget = system.id;
  let remaining = integer(damage, 0, 999999);
  if (!remaining) throw new Error('Damage must be greater than zero.');
  const absorbed = Math.min(enemy.shields.current, remaining);
  enemy.shields.current -= absorbed;
  remaining -= absorbed;
  const systemDamage = Math.min(system.current, remaining);
  system.current -= systemDamage;
  syncEnemyHull(enemy);
  addLog(state, `${enemy.name} took ${damage} damage; ${systemDamage} struck ${system.name}. It now appears ${enemyCondition(enemy)}.`, true);
  return { absorbed, hullDamage: systemDamage, systemDamage, systemId: system.id };
}

function enemyForViewer(enemy, viewer) {
  syncEnemyHull(enemy);
  const base = { id: enemy.id, name: enemy.name, type: enemy.type, range: enemy.range, threat: enemy.threat, condition: enemyCondition(enemy) };
  if (viewer.isDM) return { ...structuredClone(enemy), systems: enemy.systems.map(system => systemView(system, true)), condition: base.condition };
  if (viewer.role !== 'Lookout') return base;
  return {
    ...base,
    hull: enemy.disclose.hull ? { percentage: enemy.hull.percentage } : 'CLASSIFIED',
    shields: enemy.disclose.shields ? { percentage: percent(enemy.shields.current, enemy.shields.max) } : 'CLASSIFIED',
    ac: enemy.disclose.ac ? enemy.ac : 'CLASSIFIED',
    weapons: enemy.disclose.weapons ? structuredClone(enemy.weapons) : 'CLASSIFIED',
    systems: enemy.disclose.systems ? enemy.systems.map(system => systemView(system, false)) : 'CLASSIFIED'
  };
}

function stateForViewer(state, viewer = {}) {
  syncDerivedState(state);
  const isDM = Boolean(viewer.isDM);
  const role = viewer.role || 'Lookout';
  const hull = hullTotals(state.ship);
  const controlsIntegrity = weaponIntegrity(state);
  const bonuses = upgradeBonuses(state.ship);
  const ship = {
    name: state.ship.name,
    hull: isDM ? hull : { percentage: hull.percentage, condition: hull.condition },
    shields: isDM ? structuredClone(state.ship.shields) : { percentage: percent(state.ship.shields.current, state.ship.shields.max) },
    supplies: isDM || role === 'Engineer' ? state.ship.supplies : undefined,
    systems: state.ship.systems.map(system => systemView(system, isDM)),
    systemDamageTarget: isDM ? state.ship.systemDamageTarget : undefined,
    heading: state.ship.heading,
    speed: state.ship.speed,
    maneuver: state.ship.maneuver,
    engagementSide: state.ship.engagementSide,
    limits: helmLimits(state),
    attackModifier: attackModifier(state),
    weapons: state.ship.weapons.map(weapon => ({
      ...weapon,
      effectiveDice: weapon.status === 'Destroyed' ? null : addDamageBonus(scaledWeaponDice(weapon.dice, controlsIntegrity), bonuses.damage),
      toHit: attackModifier(state).total,
      canFire: weapon.status !== 'Destroyed' && weapon.ammo > 0 && weapon.mount === state.ship.engagementSide && Boolean(scaledWeaponDice(weapon.dice, controlsIntegrity))
    })),
    upgrades: isDM ? structuredClone(state.ship.upgrades) : state.ship.upgrades.map(upgrade => ({ id: upgrade.id, name: upgrade.name })),
    upgradeBonuses: bonuses
  };
  const orders = state.orders.filter(order => isDM || role === 'Captain' || order.assigneeId === viewer.clientId);
  return {
    schemaVersion: state.schemaVersion,
    roomCode: state.roomCode,
    updatedAt: state.updatedAt,
    round: state.round,
    phase: state.phase,
    alert: state.alert,
    ship,
    players: state.players.map(player => ({ id: player.id, name: player.name, role: player.role, targetId: player.targetId || null, online: player.online !== false })),
    orders: structuredClone(orders),
    enemies: state.enemies.map(enemy => enemyForViewer(enemy, { isDM, role })),
    createdShips: isDM ? structuredClone(state.createdShips) : undefined,
    log: state.log.filter(entry => isDM || entry.public).slice(0, 40),
    permissions: { isDM, role }
  };
}

function normalizeSystem(system, fallbackName = 'System') {
  const maximum = integer(system?.max ?? system?.maximum ?? 1, 1, 99999);
  return {
    id: system?.id || id('sys'),
    name: String(system?.name || fallbackName).slice(0, 50),
    current: integer(system?.current ?? maximum, 0, maximum),
    max: maximum
  };
}

function migrateSavedState(raw, roomCode, currentPlayers = []) {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid save file.');
  const base = defaultState(roomCode);
  const sourceShip = raw.ship || {};
  let systems;
  if (Array.isArray(sourceShip.systems) && sourceShip.systems.length) {
    systems = sourceShip.systems.map((system, index) => normalizeSystem(system, `System ${index + 1}`));
  } else {
    const oldMax = integer(sourceShip.hull?.max ?? 240, 5, 99999);
    const oldCurrent = integer(sourceShip.hull?.current ?? oldMax, 0, oldMax);
    const defaults = defaultSystems();
    const maxima = allocateTotal(oldMax, defaults.map(system => system.max), 1);
    const currents = allocateTotal(oldCurrent, maxima, 0);
    systems = defaults.map((system, index) => ({ ...system, max: maxima[index], current: Math.min(currents[index], maxima[index]) }));
  }
  const state = {
    ...base,
    ...structuredClone(raw),
    schemaVersion: 11,
    roomCode,
    players: structuredClone(currentPlayers),
    ship: {
      ...base.ship,
      ...structuredClone(sourceShip),
      systems,
      shields: {
        max: integer(sourceShip.shields?.max ?? base.ship.shields.max, 0, 999999),
        current: 0
      },
      weapons: Array.isArray(sourceShip.weapons) ? sourceShip.weapons.map(normalizeWeapon) : base.ship.weapons,
      upgrades: Array.isArray(sourceShip.upgrades) ? sourceShip.upgrades.map(upgrade => ({
        ...structuredClone(upgrade),
        toHitBonus: integer(upgrade.toHitBonus, 0, 99999),
        damageBonus: integer(upgrade.damageBonus, 0, 99999),
        hullBonus: integer(upgrade.hullBonus, 0, 99999),
        shieldBonus: integer(upgrade.shieldBonus, 0, 99999)
      })) : []
    },
    enemies: Array.isArray(raw.enemies) ? raw.enemies.map(normalizeEnemy) : [],
    createdShips: Array.isArray(raw.createdShips) ? raw.createdShips.map(normalizeEnemy) : [],
    orders: Array.isArray(raw.orders) ? structuredClone(raw.orders) : [],
    log: Array.isArray(raw.log) ? structuredClone(raw.log).slice(0, 100) : base.log
  };
  state.ship.shields.current = integer(sourceShip.shields?.current ?? state.ship.shields.max, 0, state.ship.shields.max);
  state.ship.heading = normalizeHeading(sourceShip.heading ?? state.ship.heading);
  if (!state.ship.systems.some(system => system.id === sourceShip.systemDamageTarget)) state.ship.systemDamageTarget = state.ship.systems[0].id;
  state.updatedAt = new Date().toISOString();
  return syncDerivedState(state);
}

module.exports = {
  ROLES,
  MOUNTS,
  HEADINGS,
  MANEUVERS,
  id,
  clamp,
  integer,
  percent,
  conditionFromPercent,
  defaultState,
  hullTotals,
  findSystem,
  systemView,
  addLog,
  setSystemHealth,
  addSystem,
  removeSystem,
  applyIncomingDamage,
  repairSystem,
  repairHull,
  parseDice,
  scaledWeaponDice,
  addDamageBonus,
  upgradeBonuses,
  weaponIntegrity,
  helmLimits,
  speedToHit,
  attackModifier,
  normalizeHeading,
  headingDegrees,
  automaticAlert,
  syncDerivedState,
  enemyCondition,
  enemyHullTotals,
  syncEnemyHull,
  findEnemySystem,
  systemsForHull,
  normalizeEnemy,
  normalizeWeapon,
  applyEnemyDamage,
  stateForViewer,
  migrateSavedState
};
