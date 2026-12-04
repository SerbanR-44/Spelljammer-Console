'use strict';

const crypto = require('node:crypto');

const ROLES = ['captain', 'pilot', 'gunner', 'engineer', 'lookout'];
const HEADINGS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const MANEUVERS = ['Hold Course', 'Standard Turn', 'Hard Turn', 'Evasive Action', 'Ram'];
const SIDES = ['Front', 'Port', 'Starboard'];
const SPEED_TO_HIT = { 0: 3, 1: 2, 2: 1, 3: 0, 4: -1, 5: -2, 6: -3, 7: -4, 8: -5 };
const MANEUVER_TO_HIT = { 'Hold Course': 2, 'Standard Turn': 1, 'Hard Turn': -1, 'Evasive Action': -2, Ram: 0 };

function id(prefix = 'id') {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function clamp(value, min, max) {
  const n = Number(value);
  return Math.min(max, Math.max(min, Number.isFinite(n) ? n : min));
}

function clean(value, max = 80) {
  return String(value ?? '').trim().slice(0, max);
}

function percent(current, max) {
  return max > 0 ? Math.round((current / max) * 100) : 0;
}

function condition(pct) {
  if (pct <= 0) return 'Destroyed';
  if (pct <= 25) return 'Critical';
  if (pct <= 50) return 'Heavily Damaged';
  if (pct <= 75) return 'Damaged';
  if (pct < 100) return 'Lightly Damaged';
  return 'Operational';
}

function defaultSystems() {
  return [
    { id: id('sys'), name: 'Helm', current: 60, max: 60 },
    { id: id('sys'), name: 'Astral Sails', current: 60, max: 60 },
    { id: id('sys'), name: 'Weapon Controls', current: 60, max: 60 },
    { id: id('sys'), name: 'Life Support', current: 60, max: 60 }
  ];
}

function defaultWeapons() {
  return [
    { id: id('wpn'), name: 'Forward Ballista', mount: 'Front', damage: '3d10', ammo: 6, baseMaxAmmo: 6, status: 'Operational' },
    { id: id('wpn'), name: 'Port Mangonel', mount: 'Port', damage: '4d10+2', ammo: 4, baseMaxAmmo: 4, status: 'Operational' },
    { id: id('wpn'), name: 'Starboard Mangonel', mount: 'Starboard', damage: '4d10+2', ammo: 4, baseMaxAmmo: 4, status: 'Operational' }
  ];
}

function defaultState(shipName = 'The Astral Wren') {
  const state = {
    version: 1,
    ship: {
      name: clean(shipName, 60) || 'The Astral Wren',
      shields: { current: 80, max: 80 },
      repairSupplies: 8,
      systems: defaultSystems(),
      weapons: defaultWeapons(),
      upgrades: [],
      navigation: { heading: 'N', speed: 0, maneuver: 'Hold Course', side: 'Front' },
      alert: 'Green'
    },
    enemies: [],
    templates: [],
    orders: [],
    log: []
  };
  updateDerived(state);
  pushLog(state, 'Ship console initialized.');
  return state;
}

function getHull(ship) {
  const systems = Array.isArray(ship.systems) ? ship.systems : [];
  return systems.reduce((sum, system) => {
    sum.current += clamp(system.current, 0, Number(system.max) || 0);
    sum.max += Math.max(0, Number(system.max) || 0);
    return sum;
  }, { current: 0, max: 0 });
}

function upgradeTotals(ship) {
  return (ship.upgrades || []).reduce((sum, upgrade) => {
    sum.hull += Number(upgrade.hull) || 0;
    sum.shields += Number(upgrade.shields) || 0;
    sum.toHit += Number(upgrade.toHit) || 0;
    sum.damage += Number(upgrade.damage) || 0;
    sum.maxAmmo += Number(upgrade.maxAmmo) || 0;
    return sum;
  }, { hull: 0, shields: 0, toHit: 0, damage: 0, maxAmmo: 0 });
}

function effectiveMaxAmmo(ship, weapon) {
  return Math.max(0, Math.floor((Number(weapon.baseMaxAmmo) || Number(weapon.maxAmmo) || 0) + upgradeTotals(ship).maxAmmo));
}

function findSystem(ship, name) {
  return (ship.systems || []).find(system => system.name.toLowerCase() === name.toLowerCase());
}

function systemPercent(ship, name) {
  const system = findSystem(ship, name);
  return system ? percent(system.current, system.max) : 100;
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
  const nav = ship.navigation || {};
  const totals = upgradeTotals(ship);
  return (SPEED_TO_HIT[Number(nav.speed)] ?? 0) + (MANEUVER_TO_HIT[nav.maneuver] ?? 0) + totals.toHit;
}

function parseDamageDice(notation) {
  const match = clean(notation, 30).match(/^(\d+)d(\d+)([+-]\d+)?$/i);
  if (!match) throw new Error('Damage must use dice notation such as 3d10 or 2d8+2.');
  return { dice: Number(match[1]), sides: Number(match[2]), modifier: Number(match[3] || 0) };
}

function effectiveDamage(ship, weapon) {
  const parsed = parseDamageDice(weapon.damage);
  const integrity = systemPercent(ship, 'Weapon Controls');
  const stepsLost = Math.floor((100 - integrity) / 25);
  const dice = Math.max(0, parsed.dice - stepsLost);
  const modifier = parsed.modifier + upgradeTotals(ship).damage;
  if (!dice) return { disabled: true, notation: 'DISABLED', dice: 0, sides: parsed.sides, modifier };
  const suffix = modifier === 0 ? '' : modifier > 0 ? `+${modifier}` : String(modifier);
  return { disabled: false, notation: `${dice}d${parsed.sides}${suffix}`, dice, sides: parsed.sides, modifier };
}

function pushLog(state, message) {
  state.log.unshift({ id: id('log'), at: new Date().toISOString(), message: clean(message, 300) });
  state.log = state.log.slice(0, 100);
}

function updateDerived(state) {
  normalizeState(state);
  const hull = getHull(state.ship);
  const shieldPct = percent(state.ship.shields.current, state.ship.shields.max);
  state.ship.navigation.speed = clamp(state.ship.navigation.speed, 0, maxSpeed(state.ship));
  state.ship.alert = hull.max > 0 && percent(hull.current, hull.max) <= 50 ? 'Red' : shieldPct <= 0 ? 'Yellow' : 'Green';
  for (const weapon of state.ship.weapons) {
    weapon.ammo = clamp(weapon.ammo, 0, effectiveMaxAmmo(state.ship, weapon));
  }
  return state;
}

function normalizeSystem(system, fallbackName = 'System') {
  const max = Math.max(1, Math.round(Number(system?.max) || 1));
  return {
    id: clean(system?.id, 40) || id('sys'),
    name: clean(system?.name, 60) || fallbackName,
    current: clamp(Math.round(Number(system?.current) || 0), 0, max),
    max
  };
}

function normalizeWeapon(weapon) {
  const baseMaxAmmo = Math.max(0, Math.round(Number(weapon?.baseMaxAmmo ?? weapon?.maxAmmo) || 0));
  return {
    id: clean(weapon?.id, 40) || id('wpn'),
    name: clean(weapon?.name, 60) || 'Weapon',
    mount: SIDES.includes(weapon?.mount) ? weapon.mount : 'Front',
    damage: clean(weapon?.damage, 30) || '1d10',
    ammo: clamp(Math.round(Number(weapon?.ammo) || 0), 0, 9999),
    baseMaxAmmo,
    status: clean(weapon?.status, 30) || 'Operational'
  };
}

function normalizeEnemy(enemy) {
  const systems = (Array.isArray(enemy?.systems) && enemy.systems.length ? enemy.systems : defaultSystems())
    .map((system, index) => normalizeSystem(system, `System ${index + 1}`));
  return {
    id: clean(enemy?.id, 40) || id('enemy'),
    name: clean(enemy?.name, 60) || 'Unknown Vessel',
    shields: {
      current: clamp(Math.round(Number(enemy?.shields?.current) || 0), 0, Math.max(0, Math.round(Number(enemy?.shields?.max) || 0))),
      max: Math.max(0, Math.round(Number(enemy?.shields?.max) || 0))
    },
    ac: Math.max(0, Math.round(Number(enemy?.ac) || 10)),
    range: clean(enemy?.range, 30) || 'Long',
    threat: clean(enemy?.threat, 30) || 'Unknown',
    notes: clean(enemy?.notes, 300),
    systems,
    weapons: (enemy?.weapons || []).map(normalizeWeapon),
    upgrades: Array.isArray(enemy?.upgrades) ? enemy.upgrades : [],
    reveal: {
      hull: Boolean(enemy?.reveal?.hull),
      shields: Boolean(enemy?.reveal?.shields),
      ac: Boolean(enemy?.reveal?.ac),
      weapons: Boolean(enemy?.reveal?.weapons),
      systemIds: Array.isArray(enemy?.reveal?.systemIds) ? enemy.reveal.systemIds.map(String) : []
    }
  };
}

function normalizeState(state) {
  state.ship ||= {};
  const ship = state.ship;
  ship.name = clean(ship.name, 60) || 'The Astral Wren';
  ship.shields ||= { current: 0, max: 0 };
  ship.shields.max = Math.max(0, Math.round(Number(ship.shields.max) || 0));
  ship.shields.current = clamp(Math.round(Number(ship.shields.current) || 0), 0, ship.shields.max);
  ship.repairSupplies = Math.max(0, Math.round(Number(ship.repairSupplies) || 0));
  ship.systems = (Array.isArray(ship.systems) && ship.systems.length ? ship.systems : defaultSystems()).map(normalizeSystem);
  ship.weapons = (Array.isArray(ship.weapons) ? ship.weapons : defaultWeapons()).map(normalizeWeapon);
  ship.upgrades = (Array.isArray(ship.upgrades) ? ship.upgrades : []).map(upgrade => ({
    id: clean(upgrade.id, 40) || id('upg'),
    name: clean(upgrade.name, 60) || 'Upgrade',
    hull: Math.round(Number(upgrade.hull) || 0),
    shields: Math.round(Number(upgrade.shields) || 0),
    toHit: Math.round(Number(upgrade.toHit) || 0),
    damage: Math.round(Number(upgrade.damage) || 0),
    maxAmmo: Math.round(Number(upgrade.maxAmmo) || 0)
  }));
  ship.navigation ||= {};
  ship.navigation.heading = HEADINGS.includes(ship.navigation.heading) ? ship.navigation.heading : headingFromLegacy(ship.navigation.heading);
  ship.navigation.speed = clamp(ship.navigation.speed, 0, 8);
  ship.navigation.maneuver = MANEUVERS.includes(ship.navigation.maneuver) ? ship.navigation.maneuver : 'Hold Course';
  ship.navigation.side = SIDES.includes(ship.navigation.side) ? ship.navigation.side : 'Front';
  state.enemies = (Array.isArray(state.enemies) ? state.enemies : []).map(normalizeEnemy);
  state.templates = (Array.isArray(state.templates) ? state.templates : []).map(normalizeEnemy);
  state.orders = Array.isArray(state.orders) ? state.orders : [];
  state.log = Array.isArray(state.log) ? state.log : [];
  state.version = Math.max(1, Number(state.version) || 1);
  return state;
}

function headingFromLegacy(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 'N';
  const normalized = ((number % 360) + 360) % 360;
  return HEADINGS[Math.round(normalized / 45) % 8];
}

function randomOperationalSystem(ship, random = Math.random) {
  const options = (ship.systems || []).filter(system => system.current > 0);
  if (!options.length) return null;
  return options[Math.min(options.length - 1, Math.floor(random() * options.length))];
}

function applyDamageToShip(ship, amount, options = {}) {
  let remaining = Math.max(0, Math.round(Number(amount) || 0));
  const result = { total: remaining, shield: 0, system: 0, systemName: null };
  if (!options.bypassShields && ship.shields.current > 0) {
    result.shield = Math.min(ship.shields.current, remaining);
    ship.shields.current -= result.shield;
    remaining -= result.shield;
  }
  if (remaining > 0) {
    const system = randomOperationalSystem(ship, options.random);
    if (system) {
      result.systemName = system.name;
      result.system = Math.min(system.current, remaining);
      system.current -= result.system;
    }
  }
  return result;
}

function repairSystem(ship, systemId, amount = 10) {
  if (ship.repairSupplies <= 0) throw new Error('No repair supplies remain.');
  const system = ship.systems.find(item => item.id === systemId);
  if (!system) throw new Error('System not found.');
  if (system.current >= system.max) throw new Error('That system is already at full integrity.');
  const repaired = Math.min(amount, system.max - system.current);
  system.current += repaired;
  ship.repairSupplies -= 1;
  return repaired;
}

function repairHull(ship, amount = 10) {
  if (ship.repairSupplies <= 0) throw new Error('No repair supplies remain.');
  const damaged = ship.systems.filter(system => system.current < system.max).sort((a, b) => (a.current / a.max) - (b.current / b.max));
  if (!damaged.length) throw new Error('Hull is already at full integrity.');
  const repaired = Math.min(amount, damaged[0].max - damaged[0].current);
  damaged[0].current += repaired;
  ship.repairSupplies -= 1;
  return { repaired, systemName: damaged[0].name };
}

function addUpgrade(ship, payload) {
  const before = ship.shields.max;
  const upgrade = {
    id: id('upg'),
    name: clean(payload.name, 60) || 'Upgrade',
    hull: Math.round(Number(payload.hull) || 0),
    shields: Math.round(Number(payload.shields) || 0),
    toHit: Math.round(Number(payload.toHit) || 0),
    damage: Math.round(Number(payload.damage) || 0),
    maxAmmo: Math.round(Number(payload.maxAmmo) || 0)
  };
  ship.upgrades.push(upgrade);
  if (upgrade.hull !== 0 && ship.systems.length) {
    ship.systems[0].max = Math.max(1, ship.systems[0].max + upgrade.hull);
    ship.systems[0].current = Math.min(ship.systems[0].max, ship.systems[0].current + Math.max(0, upgrade.hull));
  }
  ship.shields.max = Math.max(0, before + upgrade.shields);
  if (upgrade.shields > 0) ship.shields.current += upgrade.shields;
  return upgrade;
}

function removeUpgrade(ship, upgradeId) {
  const index = ship.upgrades.findIndex(upgrade => upgrade.id === upgradeId);
  if (index < 0) throw new Error('Upgrade not found.');
  const [upgrade] = ship.upgrades.splice(index, 1);
  if (upgrade.hull !== 0 && ship.systems.length) {
    ship.systems[0].max = Math.max(1, ship.systems[0].max - upgrade.hull);
    ship.systems[0].current = Math.min(ship.systems[0].current, ship.systems[0].max);
  }
  ship.shields.max = Math.max(0, ship.shields.max - upgrade.shields);
  ship.shields.current = Math.min(ship.shields.current, ship.shields.max);
  for (const weapon of ship.weapons) weapon.ammo = Math.min(weapon.ammo, effectiveMaxAmmo(ship, weapon));
  return upgrade;
}

function addWeapon(ship, payload) {
  parseDamageDice(payload.damage);
  const weapon = normalizeWeapon({
    id: id('wpn'),
    name: payload.name,
    mount: payload.mount,
    damage: payload.damage,
    ammo: payload.maxAmmo,
    baseMaxAmmo: payload.maxAmmo,
    status: 'Operational'
  });
  ship.weapons.push(weapon);
  return weapon;
}

function fireWeapon(state, weaponId, enemyId, rolledDamage, random = Math.random) {
  const ship = state.ship;
  const weapon = ship.weapons.find(item => item.id === weaponId);
  const enemy = state.enemies.find(item => item.id === enemyId);
  if (!weapon || !enemy) throw new Error('Weapon or enemy not found.');
  if (weapon.mount !== ship.navigation.side) throw new Error(`${weapon.name} cannot fire while ${ship.navigation.side} is presented.`);
  const effective = effectiveDamage(ship, weapon);
  if (effective.disabled) throw new Error('Weapon Controls damage has disabled this weapon.');
  if (weapon.ammo <= 0) throw new Error('Weapon is out of ammunition. Reload it first.');
  const damage = Math.max(0, Math.round(Number(rolledDamage) || 0));
  if (!damage) throw new Error('Enter the rolled damage.');
  weapon.ammo -= 1;
  const result = applyDamageToShip(enemy, damage, { random });
  pushLog(state, `${weapon.name} hit ${enemy.name} for ${damage}; ${result.shield} shields and ${result.system} ${result.systemName || 'system'} damage.`);
  return { weapon, enemy, effective, result };
}

function reloadWeapon(ship, weaponId) {
  const weapon = ship.weapons.find(item => item.id === weaponId);
  if (!weapon) throw new Error('Weapon not found.');
  const maximum = effectiveMaxAmmo(ship, weapon);
  if (weapon.ammo >= maximum) throw new Error('Weapon ammunition is already full.');
  weapon.ammo = maximum;
  return weapon;
}

function playerShipView(state, exact = false) {
  const ship = state.ship;
  const hull = getHull(ship);
  const systems = ship.systems.map(system => exact ? { ...system, percent: percent(system.current, system.max), condition: condition(percent(system.current, system.max)) } : {
    id: system.id,
    name: system.name,
    percent: percent(system.current, system.max),
    condition: condition(percent(system.current, system.max))
  });
  return {
    name: ship.name,
    hull: exact ? { ...hull, percent: percent(hull.current, hull.max) } : { percent: percent(hull.current, hull.max) },
    shields: exact ? { ...ship.shields, percent: percent(ship.shields.current, ship.shields.max) } : { percent: percent(ship.shields.current, ship.shields.max) },
    repairSupplies: ship.repairSupplies,
    systems,
    weapons: ship.weapons.map(weapon => ({ ...weapon, maxAmmo: effectiveMaxAmmo(ship, weapon), effectiveDamage: effectiveDamage(ship, weapon) })),
    upgrades: ship.upgrades,
    upgradeTotals: upgradeTotals(ship),
    navigation: { ...ship.navigation, maxSpeed: maxSpeed(ship) },
    attackModifier: attackModifier(ship),
    alert: ship.alert
  };
}

function enemyCondition(enemy) {
  const hull = getHull(enemy);
  return condition(percent(hull.current, hull.max));
}

function enemyView(enemy, role, isDm = false) {
  const hull = getHull(enemy);
  if (isDm) return {
    ...enemy,
    hull: { ...hull, percent: percent(hull.current, hull.max) },
    shields: { ...enemy.shields, percent: percent(enemy.shields.current, enemy.shields.max) },
    systems: enemy.systems.map(system => ({ ...system, percent: percent(system.current, system.max) }))
  };
  const base = { id: enemy.id, name: enemy.name, range: enemy.range, threat: enemy.threat, condition: enemyCondition(enemy) };
  if (role !== 'lookout') return base;
  return {
    ...base,
    hull: enemy.reveal.hull ? { percent: percent(hull.current, hull.max) } : null,
    shields: enemy.reveal.shields ? { percent: percent(enemy.shields.current, enemy.shields.max) } : null,
    ac: enemy.reveal.ac ? enemy.ac : null,
    weapons: enemy.reveal.weapons ? enemy.weapons.map(weapon => ({ name: weapon.name, mount: weapon.mount, damage: weapon.damage })) : null,
    systems: enemy.systems.map(system => enemy.reveal.systemIds.includes(system.id) ? {
      id: system.id,
      name: system.name,
      percent: percent(system.current, system.max)
    } : { id: system.id, name: system.name, classified: true })
  };
}

function publicState(state, player, isDm = false) {
  updateDerived(state);
  const role = player?.role || 'lookout';
  return {
    version: state.version,
    ship: playerShipView(state, isDm),
    enemies: state.enemies.map(enemy => enemyView(enemy, role, isDm)),
    templates: isDm ? state.templates.map(template => enemyView(template, role, true)) : [],
    orders: state.orders.filter(order => isDm || role === 'captain' || order.assigneeId === player?.id),
    log: state.log.slice(0, isDm ? 100 : 30),
    roles: ROLES,
    headings: HEADINGS,
    maneuvers: MANEUVERS,
    sides: SIDES
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

module.exports = {
  ROLES, HEADINGS, MANEUVERS, SIDES, SPEED_TO_HIT, MANEUVER_TO_HIT,
  id, clamp, clean, percent, condition, defaultState, normalizeState, updateDerived,
  getHull, upgradeTotals, effectiveMaxAmmo, maxSpeed, attackModifier, parseDamageDice,
  effectiveDamage, randomOperationalSystem, applyDamageToShip, repairSystem, repairHull,
  addUpgrade, removeUpgrade, addWeapon, fireWeapon, reloadWeapon, pushLog,
  playerShipView, enemyView, publicState, normalizeEnemy, clone
};
