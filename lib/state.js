const crypto = require('node:crypto');

const uid = (prefix = 'id') => `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
const clamp = (n, min, max) => Math.max(min, Math.min(max, Number(n) || 0));
const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const text = (value, fallback = '') => String(value ?? fallback).slice(0, 500);
const d20 = () => crypto.randomInt(1, 21);

const SYSTEM_DEFAULTS = [
  ['Hull Structure', 60, 12, 'hull'],
  ['Arcane Wards', 30, 2, 'shield'],
  ['Helm', 25, 0, 'helm'],
  ['Weapon Controls', 25, 0, 'weapons'],
  ['Astral Sails', 20, 0, 'sails']
];

function system(name, maxHp, baseAc, key) {
  return { id: uid('sys'), key, name, currentHp: maxHp, maxHp, baseAc, repairPerSupply: 10, upgrades: [] };
}

function weapon(name, damage, mount = 'Front', toHit = 0) {
  return {
    id: uid('wpn'), name, damage, mount, range: 'Medium', toHit,
    magazine: 4, magazineMax: 4, reserve: 12, reserveMax: 12, upgrades: []
  };
}

function enemyWeapon(name = 'Ballista', damage = '3d10', mount = 'Front', toHit = 0) {
  return { id: uid('ewpn'), name, damage, mount, range: 'Medium', toHit: number(toHit), upgrades: [] };
}

function enemySystem(name = 'Hull Structure', maxHp = 50, baseAc = 0, key = '') {
  return { id: uid('esys'), key: key || name.toLowerCase().replace(/\W+/g, '-'), name, currentHp: number(maxHp, 50), maxHp: number(maxHp, 50), baseAc: number(baseAc), upgrades: [] };
}

function defaultEnemy(name = 'Nautiloid Raider') {
  return {
    id: uid('enemy'), name, ac: 15, shields: { current: 20, max: 20 },
    systems: [enemySystem('Hull Structure', 60, 0, 'hull'), enemySystem('Helm', 20, 0, 'helm'), enemySystem('Weapon Controls', 20, 0, 'weapons')],
    weapons: [enemyWeapon('Tentacle Ram', '3d10+2', 'Front', 5)],
    upgrades: [], range: 'Long', threat: 'Dangerous', notes: '',
    reveal: { hull: false, shields: false, ac: false, weapons: false, systems: {} }
  };
}

function newState() {
  const systems = SYSTEM_DEFAULTS.map(([name, hp, ac, key]) => system(name, hp, ac, key));
  return {
    schemaVersion: 7,
    version: 1,
    createdAt: new Date().toISOString(),
    ship: {
      name: 'Astral Voyager', systems, shields: { current: 30, max: 30 },
      repairSupplies: 8, heading: 'N', speed: 0, maneuver: 'Hold Course', maxSpeed: 8,
      weapons: [weapon('Forward Arcane Cannon', '4d10+3', 'Front', 0), weapon('Port Ballista', '2d10', 'Port', 0), weapon('Starboard Ballista', '2d10', 'Starboard', 0)],
      upgrades: [], alert: 'Green'
    },
    enemies: [], enemyPresets: [], upgradeLibrary: [], orders: [], log: [],
    combat: { playerAdded: false, initiatives: {}, round: 1, activeId: null, lastEnemyRoll: null }
  };
}

function sumUpgrades(list, field) {
  return (Array.isArray(list) ? list : []).reduce((sum, item) => sum + number(item[field]), 0);
}

function getSystem(ship, key) {
  return ship.systems.find(s => s.key === key || s.name === key);
}

function hullTotals(ship) {
  return ship.systems.reduce((out, s) => {
    out.current += clamp(s.currentHp, 0, effectiveSystemMax(s));
    out.max += effectiveSystemMax(s);
    return out;
  }, { current: 0, max: 0 });
}

function effectiveSystemMax(sys) {
  return Math.max(1, number(sys.maxHp, 1) + sumUpgrades(sys.upgrades, 'hp'));
}

function systemIntegrity(sys) {
  return Math.round(clamp(sys.currentHp, 0, effectiveSystemMax(sys)) / effectiveSystemMax(sys) * 100);
}

function shipAlert(ship) {
  const hull = hullTotals(ship);
  if (hull.current <= hull.max / 2) return 'Red';
  if (number(ship.shields.current) <= 0) return 'Yellow';
  return 'Green';
}

const SPEED_HIT = { 0: 3, 1: 2, 2: 1, 3: 0, 4: -1, 5: -2, 6: -3, 7: -4, 8: -5 };
const MANEUVER_HIT = { 'Hold Course': 2, 'Standard Turn': 1, 'Hard Turn': -1, 'Evasive Action': -2, Ram: 0 };

function helmMaxSpeed(ship) {
  const helm = getSystem(ship, 'helm');
  if (!helm || helm.currentHp <= 0) return 0;
  const integrity = systemIntegrity(helm);
  const loss = integrity >= 100 ? 0 : integrity >= 75 ? 2 : integrity >= 50 ? 4 : integrity >= 25 ? 6 : 8;
  return clamp(number(ship.maxSpeed, 8) + sumUpgrades(helm.upgrades, 'speed') - loss, 0, 20);
}

function pilotHitModifier(ship) {
  const helm = getSystem(ship, 'helm');
  if (!helm || helm.currentHp <= 0) return -5;
  return number(SPEED_HIT[ship.speed], -5) + number(MANEUVER_HIT[ship.maneuver]);
}

function evasionAc(ship) {
  const helm = getSystem(ship, 'helm');
  if (!helm || helm.currentHp <= 0 || ship.maneuver !== 'Evasive Action') return 0;
  if (ship.speed >= 1 && ship.speed <= 4) return 1;
  if (ship.speed >= 5 && ship.speed <= 8) return 2;
  return 0;
}

function shipAc(ship) {
  const hull = getSystem(ship, 'hull');
  const shieldSys = getSystem(ship, 'shield');
  const hullAc = hull && hull.currentHp > 0 ? number(hull.baseAc) + sumUpgrades(hull.upgrades, 'ac') : 0;
  const shieldActive = shieldSys && shieldSys.currentHp > 0 && number(ship.shields.current) > 0;
  const shieldAc = shieldActive ? number(shieldSys.baseAc) + sumUpgrades(shieldSys.upgrades, 'ac') : 0;
  const shipUpgradeAc = sumUpgrades(ship.upgrades, 'ac');
  const evasion = evasionAc(ship);
  return { total: hullAc + shieldAc + shipUpgradeAc + evasion, hull: hullAc, shield: shieldAc, shipUpgrades: shipUpgradeAc, evasion, hullActive: !!(hull && hull.currentHp > 0), shieldActive: !!shieldActive };
}

function parseDamageDice(expr) {
  const match = String(expr).trim().match(/^(\d+)d(\d+)([+-]\d+)?$/i);
  return match ? { count: number(match[1]), sides: number(match[2]), flat: number(match[3]) } : null;
}

function scaledDamage(ship, wp) {
  const parsed = parseDamageDice(wp.damage);
  const controls = getSystem(ship, 'weapons');
  if (!parsed || !controls) return wp.damage;
  const lostSteps = Math.floor((100 - systemIntegrity(controls) + 0.001) / 25);
  const count = Math.max(0, parsed.count - lostSteps);
  if (!count) return 'Cannot fire';
  const weaponDamage = sumUpgrades(wp.upgrades, 'damage');
  const shipDamage = sumUpgrades(ship.upgrades, 'damage');
  const systemDamage = sumUpgrades(controls.upgrades, 'damage');
  const flat = parsed.flat + weaponDamage + shipDamage + systemDamage;
  return `${count}d${parsed.sides}${flat > 0 ? `+${flat}` : flat < 0 ? flat : ''}`;
}

function weaponToHit(ship, wp) {
  const controls = getSystem(ship, 'weapons');
  const base = number(wp.toHit);
  const weaponUpgrade = sumUpgrades(wp.upgrades, 'toHit');
  const shipUpgrade = sumUpgrades(ship.upgrades, 'toHit');
  const systemUpgrade = controls ? sumUpgrades(controls.upgrades, 'toHit') : 0;
  const pilot = pilotHitModifier(ship);
  return { total: base + weaponUpgrade + shipUpgrade + systemUpgrade + pilot, base, weaponUpgrade, shipUpgrade, systemUpgrade, pilot };
}

function enemyWeaponToHit(wp) {
  return number(wp.toHit) + sumUpgrades(wp.upgrades, 'toHit');
}

function conditionPercent(current, max) {
  const pct = Math.round(clamp(current, 0, max) / Math.max(1, max) * 100);
  return pct;
}

function conditionLabel(current, max) {
  const pct = conditionPercent(current, max);
  return pct <= 0 ? 'Destroyed' : pct <= 25 ? 'Critical' : pct <= 50 ? 'Damaged' : pct <= 75 ? 'Scarred' : 'Operational';
}

function enemyHull(enemy) {
  return enemy.systems.reduce((o, s) => ({ current: o.current + clamp(s.currentHp, 0, effectiveSystemMax(s)), max: o.max + effectiveSystemMax(s) }), { current: 0, max: 0 });
}

function sanitizeUpgrade(raw = {}) {
  return {
    id: raw.id || uid('upg'), name: text(raw.name, 'Upgrade'),
    hp: number(raw.hp), repair: number(raw.repair), ac: number(raw.ac), speed: number(raw.speed),
    toHit: number(raw.toHit), damage: number(raw.damage), magazine: number(raw.magazine), reserve: number(raw.reserve), shield: number(raw.shield)
  };
}

function sanitizeWeapon(raw = {}, enemy = false) {
  const wp = enemy ? enemyWeapon() : weapon('Arcane Weapon', '2d10');
  wp.id = raw.id || uid(enemy ? 'ewpn' : 'wpn');
  wp.name = text(raw.name, wp.name);
  wp.damage = /^\d+d\d+([+-]\d+)?$/i.test(String(raw.damage || '')) ? String(raw.damage) : wp.damage;
  wp.mount = ['Front', 'Port', 'Starboard', 'Aft'].includes(raw.mount) ? raw.mount : 'Front';
  wp.range = text(raw.range, 'Medium');
  wp.toHit = number(raw.toHit);
  wp.upgrades = Array.isArray(raw.upgrades) ? raw.upgrades.map(sanitizeUpgrade) : [];
  if (!enemy) {
    wp.magazineMax = Math.max(1, number(raw.magazineMax, 4));
    wp.magazine = clamp(number(raw.magazine, wp.magazineMax), 0, wp.magazineMax);
    wp.reserveMax = Math.max(0, number(raw.reserveMax, 12));
    wp.reserve = clamp(number(raw.reserve, wp.reserveMax), 0, wp.reserveMax);
  }
  return wp;
}

function sanitizeEnemy(raw = {}) {
  const e = defaultEnemy(text(raw.name, 'Enemy Ship'));
  e.id = raw.id || uid('enemy');
  e.ac = number(raw.ac, 15);
  e.shields = { current: Math.max(0, number(raw.shields?.current, 20)), max: Math.max(0, number(raw.shields?.max, 20)) };
  e.systems = Array.isArray(raw.systems) && raw.systems.length ? raw.systems.map(s => ({
    id: s.id || uid('esys'), key: text(s.key || s.name), name: text(s.name, 'System'),
    currentHp: Math.max(0, number(s.currentHp, s.maxHp || 10)), maxHp: Math.max(1, number(s.maxHp, 10)),
    baseAc: number(s.baseAc), repairPerSupply: number(s.repairPerSupply, 10), upgrades: Array.isArray(s.upgrades) ? s.upgrades.map(sanitizeUpgrade) : []
  })) : e.systems;
  e.weapons = Array.isArray(raw.weapons) ? raw.weapons.map(w => sanitizeWeapon(w, true)) : e.weapons;
  e.upgrades = Array.isArray(raw.upgrades) ? raw.upgrades.map(sanitizeUpgrade) : [];
  e.range = text(raw.range, 'Long'); e.threat = text(raw.threat, 'Dangerous'); e.notes = text(raw.notes);
  e.reveal = { hull: !!raw.reveal?.hull, shields: !!raw.reveal?.shields, ac: !!raw.reveal?.ac, weapons: !!raw.reveal?.weapons, systems: raw.reveal?.systems && typeof raw.reveal.systems === 'object' ? raw.reveal.systems : {} };
  return e;
}

function normalizeState(raw) {
  const base = newState();
  if (!raw || typeof raw !== 'object') return base;
  const out = { ...base, ...raw, ship: { ...base.ship, ...(raw.ship || {}) }, combat: { ...base.combat, ...(raw.combat || {}) } };
  const shieldMax = Math.max(0, number(raw.ship?.shields?.max, base.ship.shields.max));
  out.ship.shields = { max: shieldMax, current: clamp(number(raw.ship?.shields?.current, shieldMax), 0, shieldMax) };
  out.ship.systems = Array.isArray(raw.ship?.systems) && raw.ship.systems.length ? raw.ship.systems.map(s => ({
    id: s.id || uid('sys'), key: text(s.key || s.name), name: text(s.name, 'System'), currentHp: Math.max(0, number(s.currentHp, s.maxHp || 10)), maxHp: Math.max(1, number(s.maxHp, 10)), baseAc: number(s.baseAc), repairPerSupply: number(s.repairPerSupply, 10), upgrades: Array.isArray(s.upgrades) ? s.upgrades.map(sanitizeUpgrade) : []
  })) : base.ship.systems;
  out.ship.weapons = Array.isArray(raw.ship?.weapons) ? raw.ship.weapons.map(w => sanitizeWeapon(w, false)) : base.ship.weapons;
  out.ship.upgrades = Array.isArray(raw.ship?.upgrades) ? raw.ship.upgrades.map(sanitizeUpgrade) : [];
  out.enemies = Array.isArray(raw.enemies) ? raw.enemies.map(sanitizeEnemy) : [];
  out.enemyPresets = Array.isArray(raw.enemyPresets) ? raw.enemyPresets.map(sanitizeEnemy) : [];
  out.upgradeLibrary = Array.isArray(raw.upgradeLibrary) ? raw.upgradeLibrary.map(u => ({ ...sanitizeUpgrade(u), scope: ['ship', 'system', 'weapon'].includes(u.scope) ? u.scope : 'weapon' })) : [];
  out.orders = Array.isArray(raw.orders) ? raw.orders.slice(-100) : [];
  out.log = Array.isArray(raw.log) ? raw.log.slice(-200) : [];
  out.schemaVersion = 7;
  out.ship.alert = shipAlert(out.ship);
  out.ship.speed = clamp(out.ship.speed, 0, helmMaxSpeed(out.ship));
  return out;
}

function publicEnemy(enemy, role, isDm) {
  const hull = enemyHull(enemy);
  if (isDm) return { ...enemy, hull, weapons: enemy.weapons.map(w => ({ ...w, effectiveToHit: enemyWeaponToHit(w) })) };
  if (role === 'Lookout') {
    return {
      id: enemy.id, name: enemy.name, range: enemy.range, threat: enemy.threat, condition: conditionLabel(hull.current, hull.max),
      hullPercent: enemy.reveal.hull ? conditionPercent(hull.current, hull.max) : null,
      shieldPercent: enemy.reveal.shields ? conditionPercent(enemy.shields.current, enemy.shields.max) : null,
      ac: enemy.reveal.ac ? enemy.ac : null,
      weapons: enemy.reveal.weapons ? enemy.weapons.map(w => ({ id: w.id, name: w.name, damage: w.damage, mount: w.mount, range: w.range, toHit: enemyWeaponToHit(w) })) : null,
      systems: enemy.systems.map(s => enemy.reveal.systems[s.id] ? { id: s.id, name: s.name, percent: systemIntegrity(s) } : { id: s.id, name: s.name, percent: null })
    };
  }
  return { id: enemy.id, name: enemy.name, range: enemy.range, threat: enemy.threat, condition: conditionLabel(hull.current, hull.max) };
}

function shipForRole(ship, isDm) {
  const hull = hullTotals(ship);
  const ac = shipAc(ship);
  const systems = ship.systems.map(s => isDm ? { ...s, effectiveMaxHp: effectiveSystemMax(s), integrity: systemIntegrity(s) } : { id: s.id, key: s.key, name: s.name, integrity: systemIntegrity(s), status: conditionLabel(s.currentHp, effectiveSystemMax(s)) });
  const weapons = ship.weapons.map(w => ({ ...w, effectiveDamage: scaledDamage(ship, w), effectiveToHit: weaponToHit(ship, w) }));
  return { ...ship, systems, weapons, hull, ac, maxAllowedSpeed: helmMaxSpeed(ship), pilotHitModifier: pilotHitModifier(ship), alert: shipAlert(ship) };
}

function publicState(state, player) {
  const isDm = player.role === 'DM';
  return {
    version: state.version, schemaVersion: state.schemaVersion,
    ship: shipForRole(state.ship, isDm),
    enemies: state.enemies.map(e => publicEnemy(e, player.role, isDm)),
    enemyPresets: isDm ? state.enemyPresets.map(e => publicEnemy(e, 'DM', true)) : undefined,
    upgradeLibrary: isDm ? state.upgradeLibrary : undefined,
    orders: state.orders.filter(o => isDm || o.to === player.role || o.to === 'All'),
    log: isDm ? state.log : state.log.filter(x => x.public),
    combat: isDm ? combatView(state) : undefined
  };
}

function combatView(state) {
  const rows = state.enemies.map(e => {
    const hull = enemyHull(e);
    return { id: e.id, kind: 'enemy', name: e.name, initiative: state.combat.initiatives[e.id] ?? null, hull, shields: e.shields, ac: e.ac, systems: e.systems.map(s => ({ ...s, integrity: systemIntegrity(s) })), weapons: e.weapons.map(w => ({ ...w, effectiveToHit: enemyWeaponToHit(w) })), range: e.range, threat: e.threat, notes: e.notes };
  });
  if (state.combat.playerAdded) rows.push({ id: 'player-ship', kind: 'player', name: state.ship.name, initiative: state.combat.initiatives['player-ship'] ?? null, ...shipForRole(state.ship, true) });
  rows.sort((a, b) => (b.initiative ?? -999) - (a.initiative ?? -999) || a.name.localeCompare(b.name));
  return { ...state.combat, rows };
}

function rollEnemyInitiatives(state) {
  const rolls = [];
  for (const e of state.enemies) {
    const roll = d20();
    state.combat.initiatives[e.id] = roll;
    rolls.push({ id: e.id, name: e.name, die: roll, total: roll });
  }
  state.combat.lastEnemyRoll = { at: new Date().toISOString(), rolls };
  if (!state.combat.activeId && rolls.length) state.combat.activeId = [...rolls].sort((a, b) => b.total - a.total)[0].id;
  return rolls;
}

function randomLivingSystem(systems) {
  const living = systems.filter(s => s.currentHp > 0);
  return living.length ? living[crypto.randomInt(0, living.length)] : null;
}

function applyEnemyDamage(enemy, amount) {
  let remaining = Math.max(0, number(amount));
  const absorbed = Math.min(remaining, enemy.shields.current);
  enemy.shields.current -= absorbed;
  remaining -= absorbed;
  const target = remaining > 0 ? randomLivingSystem(enemy.systems) : null;
  const systemDamage = target ? Math.min(remaining, target.currentHp) : 0;
  if (target) target.currentHp -= systemDamage;
  return { absorbed, systemDamage, systemName: target?.name || null };
}

function applyPlayerDamage(ship, amount) {
  let remaining = Math.max(0, number(amount));
  const absorbed = Math.min(remaining, ship.shields.current);
  ship.shields.current -= absorbed;
  remaining -= absorbed;
  const target = remaining > 0 ? randomLivingSystem(ship.systems) : null;
  const systemDamage = target ? Math.min(remaining, target.currentHp) : 0;
  if (target) target.currentHp -= systemDamage;
  ship.alert = shipAlert(ship);
  return { absorbed, systemDamage, systemName: target?.name || null };
}

module.exports = {
  uid, clamp, number, text, d20, newState, normalizeState, sanitizeUpgrade, sanitizeWeapon, sanitizeEnemy,
  publicState, combatView, rollEnemyInitiatives, hullTotals, enemyHull, effectiveSystemMax, systemIntegrity,
  shipAlert, helmMaxSpeed, pilotHitModifier, shipAc, scaledDamage, weaponToHit, enemyWeaponToHit,
  conditionLabel, conditionPercent, getSystem, applyEnemyDamage, applyPlayerDamage, sumUpgrades
};
