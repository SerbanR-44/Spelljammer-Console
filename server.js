'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PUBLIC_DIR = path.join(__dirname, 'public');
const rooms = new Map();
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROLES = ['captain', 'pilot', 'gunner', 'engineer', 'lookout', 'drone_controller', 'crew'];
const MANEUVER_MODIFIERS = {
  'Hold Course': 2,
  'Standard Turn': 1,
  'Hard Turn': -1,
  'Evasive Action': -2,
  'Ram': 0
};
const SPEED_MODIFIERS = { 0: 3, 1: 2, 2: 1, 3: 0, 4: -1, 5: -2, 6: -3, 7: -4, 8: -5 };

function id(prefix = 'id') {
  return `${prefix}_${crypto.randomUUID()}`;
}

function clamp(value, min, max) {
  const n = Number(value);
  return Math.min(max, Math.max(min, Number.isFinite(n) ? n : min));
}

function text(value, max = 120) {
  return String(value ?? '').trim().slice(0, max);
}

function roomCode() {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    let code = '';
    for (let i = 0; i < 5; i += 1) code += ROOM_ALPHABET[crypto.randomInt(ROOM_ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error('Unable to allocate a room code');
}

function defaultSystems() {
  return [
    { id: id('sys'), name: 'Helm', current: 60, max: 60, upgrades: [] },
    { id: id('sys'), name: 'Astral Sails', current: 60, max: 60, upgrades: [] },
    { id: id('sys'), name: 'Weapon Controls', current: 70, max: 70, upgrades: [] },
    { id: id('sys'), name: 'Life Support', current: 50, max: 50, upgrades: [] },
    { id: id('sys'), name: 'Hull Structure', current: 60, max: 60, baseAc: 15, upgrades: [] }
  ];
}

const QUEST_TEMPLATES = [
 ['planet','The Vanished Surveyors','Find a missing survey team beyond the settled frontier.','Recover the survey log and escort any survivors.','Rare minerals and 300 gp'],
 ['planet','The Silent Village','Investigate a settlement that stopped answering magical messages.','Discover the cause and restore communication.','500 gp and local favor'],
 ['planet','Roots of the Old World','Track a strange growth threatening farms and water supplies.','Identify its origin and contain it.','Healing herbs and 350 gp'],
 ['planet','The Broken Oath','Settle a dispute between rival planetary guilds.','Find evidence and negotiate a durable agreement.','Guild access and 400 gp'],
 ['planet','The Sunken Vault','Explore a newly exposed ancient vault.','Retrieve its map without triggering the wards.','Arcane component and 450 gp'],
 ['planet','The Beast Below','Protect travelers from a creature displaced by mining.','Resolve the threat and identify its habitat.','500 gp and crafted hide'],
 ['planet','The False Heir','Unmask an impostor influencing the local governor.','Find proof and protect a witness.','600 gp and political contact'],
 ['planet','The Ember Harvest','Secure an endangered alchemical harvest before a storm.','Gather samples and return them safely.','Rare reagents and 300 gp'],
 ['system','The Ghost Beacon','Trace a distress signal from a drifting vessel.','Board the ship and recover its flight recorder.','Salvage rights and 450 gp'],
 ['system','Corsair Intercept','Stop raiders targeting merchant ships in the system.','Locate the raider route and protect a convoy.','700 gp and trade reputation'],
 ['system','The Shattered Ring','Navigate dangerous debris surrounding an orbital ruin.','Retrieve the sealed navigation core.','Ship parts and 500 gp'],
 ['system','The Stolen Cargo','Find a cargo pod stolen during a transfer in orbit.','Follow the transponder and recover the cargo.','550 gp'],
 ['system','A Star Gone Quiet','Investigate an abandoned orbital research station.','Restore its power and extract the research.','Magical charts and 600 gp'],
 ['linked','The Smuggler’s Trail','Follow contraband from a planetary port to a hidden orbital cache.','Identify the supplier on the planet and seize the cache in space.','750 gp and merchant favor'],
 ['linked','The Falling Star','Investigate strange fragments falling on inhabited land.','Study the impact site and intercept the source in orbit.','Meteoric metal and 800 gp']
];
function seedQuests(state) {
  if (!Array.isArray(state.quests)) state.quests = [];
  (state.atlas?.systems || []).forEach((system, si) => {
    const habitable = (system.planets || []).map((planet, pi) => ({planet,pi})).filter(({planet}) => planet.hab === true);
    if (!habitable.length) return;
    QUEST_TEMPLATES.forEach(([scope,title,hook,objective,reward],ti) => {
      const qid = `atlas-${si}-${ti}`;
      if (state.quests.some(q => q.id === qid)) return;
      const target = habitable[ti % habitable.length];
      state.quests.push({id:qid,systemIndex:si,planetIndex:target.pi,scope,title,hook: `${hook} (${system.name}, ${target.planet.name})`,objective,reward,visible:false,status:'Available',custom:false});
    });
  });
}

function defaultState(shipName = 'The Astral Wren') {
  return {
    schemaVersion: 14,
    ship: {
      name: text(shipName, 60) || 'The Astral Wren',
      shields: { current: 100, max: 100, baseAc: 0 },
      repairSupplies: 12,
      navigation: { baseMaxFuel: 100, maxFuel: 100, fuel: 100, travelSpeed: 12, system: 0, planet: null, mapView: 'universe', daysElapsed: 0 },
      systems: defaultSystems(),
      weapons: [
        { id: id('wpn'), name: 'Port Ballista', damage: '4d10', toHit: 0, mount: 'Port', ammo: 4, baseMaxAmmo: 4, reserveAmmo: 12, baseMaxReserveAmmo: 12, status: 'Operational', upgrades: [] },
        { id: id('wpn'), name: 'Starboard Ballista', damage: '4d10', toHit: 0, mount: 'Starboard', ammo: 4, baseMaxAmmo: 4, reserveAmmo: 12, baseMaxReserveAmmo: 12, status: 'Operational', upgrades: [] }
      ],
      upgrades: []
    },
    atlas: { systems: [], revision: 0 },
    quests: [],
    upgradeLibrary: [],
    pilot: { speed: 0, maneuver: 'Hold Course', heading: 'N', engagementSide: 'Front' },
    enemies: [],
    drones: [],
    dronePresets: [],
    templates: [],
    combatTracker: { includePlayerShip: false, round: 1, activeCombatantId: null, initiatives: {}, lastEnemyRoll: null, lastDroneRoll: null, enforceDroneTurns: false },
    orders: [],
    log: [{ id: id('log'), at: new Date().toISOString(), text: 'Command room initialized.' }]
  };
}

function totals(systems) {
  return systems.reduce((a, s) => ({ current: a.current + clamp(Number(s.current || 0), 0, effectiveSystemMax(s)), max: a.max + effectiveSystemMax(s) }), { current: 0, max: 0 });
}

function percentage(current, max) {
  return max > 0 ? Math.round((current / max) * 100) : 0;
}

function condition(current, max) {
  const p = percentage(current, max);
  if (p <= 0) return 'Destroyed';
  if (p < 25) return 'Critical';
  if (p < 50) return 'Heavily Damaged';
  if (p < 75) return 'Damaged';
  if (p < 100) return 'Lightly Damaged';
  return 'Pristine';
}

function systemView(system, exact = false) {
  const max = effectiveSystemMax(system);
  const view = {
    id: system.id,
    name: system.name,
    percent: percentage(system.current, max),
    condition: condition(system.current, max),
    upgrades: (system.upgrades || []).map(upgrade => exact ? { ...upgrade } : { id: upgrade.id, name: upgrade.name })
  };
  if (exact) {
    view.current = system.current;
    view.max = max;
    view.baseMax = system.max;
    view.upgrade = systemUpgradeSums(system);
    if (system.baseAc !== undefined) view.baseAc = system.baseAc;
  }
  return view;
}

function findSystem(ship, needle) {
  const wanted = needle.toLowerCase();
  return ship.systems.find(s => s.name.toLowerCase().includes(wanted));
}

function maxSpeed(ship) {
  const helm = findSystem(ship, 'helm');
  const p = helm ? percentage(helm.current, effectiveSystemMax(helm)) : 0;
  const base = p >= 100 ? 8 : p >= 75 ? 6 : p >= 50 ? 4 : p >= 25 ? 2 : 0;
  return clamp(base + (helm ? systemUpgradeSums(helm).maxSpeed : 0), 0, 12);
}

const SYSTEM_UPGRADE_FIELDS = ['hp', 'repair', 'ac', 'maxSpeed', 'toHit', 'damage', 'maxAmmo', 'reserveAmmo', 'shields'];

function normalizeSystemUpgrade(raw = {}, existing) {
  const value = (primary, legacy) => Math.floor(Number(raw[primary] ?? raw[legacy] ?? existing?.[primary] ?? 0) || 0);
  return {
    id: existing?.id || raw.id || id('supg'),
    name: text(raw.name ?? existing?.name ?? 'System upgrade', 60) || 'System upgrade',
    hp: value('hp', 'hpBonus'),
    repair: value('repair', 'repairBonus'),
    ac: value('ac', 'acBonus'),
    maxSpeed: value('maxSpeed', 'maxSpeedBonus'),
    toHit: value('toHit', 'toHitBonus'),
    damage: value('damage', 'damageBonus'),
    maxAmmo: value('maxAmmo', 'magazineBonus'),
    reserveAmmo: value('reserveAmmo', 'reserveBonus'),
    shields: value('shields', 'shieldBonus')
  };
}

function systemUpgradeSums(system) {
  return (system?.upgrades || []).reduce((sum, upgrade) => {
    for (const field of SYSTEM_UPGRADE_FIELDS) sum[field] += Number(upgrade[field] || 0);
    return sum;
  }, Object.fromEntries(SYSTEM_UPGRADE_FIELDS.map(field => [field, 0])));
}

function effectiveSystemMax(system) {
  return Math.max(1, Number(system?.max || 0) + systemUpgradeSums(system).hp);
}

function shieldSystem(ship) {
  return ship.systems.find(system => /ward|shield/i.test(system.name));
}

function effectiveShieldMax(ship) {
  const system = shieldSystem(ship);
  return Math.max(0, Number(ship.shields.max || 0) + (system ? systemUpgradeSums(system).shields : 0));
}

function upgradeSums(ship) {
  return ship.upgrades.reduce((sum, u) => {
    sum.ac += Number(u.ac || 0);
    sum.toHit += Number(u.toHit || 0);
    sum.damage += Number(u.damage || 0);
    sum.maxAmmo += Number(u.maxAmmo || 0);
    sum.reserveAmmo += Number(u.reserveAmmo || 0);
    return sum;
  }, { ac: 0, toHit: 0, damage: 0, maxAmmo: 0, reserveAmmo: 0 });
}

function navigationStats(ship) {
  const n=ship.navigation || {baseMaxFuel:100,fuel:100};
  const fuelBonus=(ship.upgrades||[]).reduce((v,u)=>v+Number(u.fuel||0),0);
  const speedBonus=(ship.upgrades||[]).reduce((v,u)=>v+Number(u.travelSpeed||0),0);
  return {maxFuel:Math.max(1,Math.floor(Number(n.baseMaxFuel??n.maxFuel??100)+fuelBonus)),travelSpeed:Math.max(1,12*(1+speedBonus/100))};
}
function syncNavigation(ship) {
  const n=ship.navigation; const stats=navigationStats(ship);
  n.maxFuel=stats.maxFuel;n.fuel=clamp(n.fuel,0,n.maxFuel);n.travelSpeed=stats.travelSpeed;
}
function playerShipAc(ship, pilot) {
  const hullStructure = findSystem(ship, 'hull structure');
  const helm = findSystem(ship, 'helm');
  const shield = shieldSystem(ship);
  const hullBase = hullStructure ? clamp(Math.floor(Number(hullStructure.baseAc ?? 15)), 0, 99) : 0;
  const hullUpgrades = hullStructure ? systemUpgradeSums(hullStructure).ac : 0;
  const hullActive = Boolean(hullStructure && Number(hullStructure.current) > 0);
  const hullContribution = hullActive ? hullBase + hullUpgrades : 0;
  const shieldBase = clamp(Math.floor(Number(ship.shields?.baseAc ?? 0)), 0, 99);
  const shieldUpgrades = shield ? systemUpgradeSums(shield).ac : 0;
  const shieldActive = Number(ship.shields?.current || 0) > 0;
  const shieldContribution = shieldActive ? shieldBase + shieldUpgrades : 0;
  const shipUpgrades = upgradeSums(ship).ac;
  const systemUpgrades = (hullActive ? hullUpgrades : 0) + (shieldActive ? shieldUpgrades : 0);
  const upgrades = shipUpgrades + systemUpgrades;
  const base = (hullActive ? hullBase : 0) + (shieldActive ? shieldBase : 0);
  const speed = Number(pilot?.speed || 0);
  const canEvade = pilot?.maneuver === 'Evasive Action' && Boolean(helm && Number(helm.current) > 0);
  const evasion = canEvade && speed >= 1 && speed <= 4 ? 1 : canEvade && speed >= 5 && speed <= 8 ? 2 : 0;
  return {
    base, upgrades, shipUpgrades, systemUpgrades,
    hullBase, hullUpgrades, hullActive, hullContribution,
    shieldBase, shieldUpgrades, shieldActive, shieldContribution,
    evasion, total: Math.max(0, hullContribution + shieldContribution + shipUpgrades + evasion)
  };
}

function weaponUpgradeSums(weapon) {
  return (weapon.upgrades || []).reduce((sum, upgrade) => {
    sum.toHit += Number(upgrade.toHit || 0);
    sum.damage += Number(upgrade.damage || 0);
    return sum;
  }, { toHit: 0, damage: 0 });
}

function parseDice(notation) {
  const match = /^\s*(\d+)d(\d+)(?:\s*([+-])\s*(\d+))?\s*$/i.exec(String(notation || ''));
  if (!match) return null;
  return { count: Number(match[1]), sides: Number(match[2]), modifier: match[3] ? (match[3] === '-' ? -1 : 1) * Number(match[4]) : 0 };
}

function formatDice(dice) {
  if (!dice || dice.count <= 0) return 'Disabled';
  const mod = dice.modifier > 0 ? `+${dice.modifier}` : dice.modifier < 0 ? String(dice.modifier) : '';
  return `${dice.count}d${dice.sides}${mod}`;
}

function effectiveWeapon(ship, weapon, pilot) {
  const controls = findSystem(ship, 'weapon control');
  const controlPercent = controls ? percentage(controls.current, effectiveSystemMax(controls)) : 0;
  const lostQuarters = Math.floor((100 - controlPercent + 0.0001) / 25);
  const parsed = parseDice(weapon.damage);
  const bonuses = upgradeSums(ship);
  const systemBonuses = controls ? systemUpgradeSums(controls) : systemUpgradeSums(null);
  const weaponUpgrade = weaponUpgradeSums(weapon);
  const pilotBonus = Number(SPEED_MODIFIERS[pilot.speed] ?? -5) + Number(MANEUVER_MODIFIERS[pilot.maneuver] ?? 0);
  const totalDamageBonus = bonuses.damage + systemBonuses.damage + weaponUpgrade.damage;
  const dice = parsed ? { ...parsed, count: parsed.count - lostQuarters } : null;
  const maximumAmmo = Math.max(0, Number(weapon.baseMaxAmmo || 0) + bonuses.maxAmmo + systemBonuses.maxAmmo);
  const maximumReserveAmmo = Math.max(0, Number(weapon.baseMaxReserveAmmo || 0) + bonuses.reserveAmmo + systemBonuses.reserveAmmo);
  const loadedAmmo = Math.min(Number(weapon.ammo || 0), maximumAmmo);
  const reserveAmmo = Math.min(Number(weapon.reserveAmmo || 0), maximumReserveAmmo);
  const baseToHit = Number(weapon.toHit || 0);
  const attackModifier = baseToHit + pilotBonus + bonuses.toHit + systemBonuses.toHit + weaponUpgrade.toHit;
  return {
    ...weapon,
    upgrade: weaponUpgrade,
    maxAmmo: maximumAmmo,
    ammo: loadedAmmo,
    maxReserveAmmo: maximumReserveAmmo,
    reserveAmmo,
    effectiveDamage: formatDice(dice),
    canFire: Boolean(parsed && dice.count > 0 && weapon.status !== 'Destroyed' && loadedAmmo > 0),
    canReload: loadedAmmo < maximumAmmo && reserveAmmo > 0,
    attackModifier,
    damageBonus: totalDamageBonus,
    bonusBreakdown: {
      baseToHit,
      pilotToHit: pilotBonus,
      shipToHit: bonuses.toHit,
      systemToHit: systemBonuses.toHit,
      weaponToHit: weaponUpgrade.toHit,
      totalToHit: attackModifier,
      shipDamage: bonuses.damage,
      systemDamage: systemBonuses.damage,
      weaponDamage: weaponUpgrade.damage,
      totalDamage: totalDamageBonus
    },
    controlPercent
  };
}

function enemyCondition(enemy) {
  const hull = totals(enemy.systems || []);
  return condition(hull.current, hull.max);
}

function sanitizeEnemyForPlayer(enemy, role) {
  if (role === 'lookout') {
    const reveals = enemy.reveals || {};
    const hull = totals(enemy.systems || []);
    const revealedSystemIds = new Set(Array.isArray(reveals.systems) ? reveals.systems : []);
    const disclosedSystems = (enemy.systems || []).filter(system => revealedSystemIds.has(system.id));
    return {
      id: enemy.id,
      name: enemy.name,
      reveals: {
        hull: Boolean(reveals.hull),
        shields: Boolean(reveals.shields),
        ac: Boolean(reveals.ac),
        weapons: Boolean(reveals.weapons),
        systems: disclosedSystems.map(system => system.id)
      },
      // Exact enemy HP never leaves the server. Lookouts receive percentages only when the DM reveals them.
      hullPercent: reveals.hull ? percentage(hull.current, hull.max) : undefined,
      shieldPercent: reveals.shields ? percentage(enemy.shields?.current || 0, enemy.shields?.max || 0) : undefined,
      ac: reveals.ac ? Number(enemy.ac || 0) : undefined,
      systems: disclosedSystems.map(system => ({ id: system.id, name: system.name, percent: percentage(system.current, system.max) })),
      hasClassifiedSystems: disclosedSystems.length < (enemy.systems || []).length,
      // Weapon names/types are the only weapon data a Lookout can receive.
      weapons: reveals.weapons ? (enemy.weapons || []).map(weapon => ({ name: weapon.name })) : 'CLASSIFIED'
    };
  }
  return { id: enemy.id, name: enemy.name, range: enemy.range, threat: enemy.threat, condition: enemyCondition(enemy) };
}

function publicSession(session) {
  return { id: session.id, name: session.name, role: session.role, targetId: session.targetId || null, connected: Boolean(session.connected) };
}

function canControlDrone(session, drone) {
  return session.role === 'dm' || (session.role === 'drone_controller' && drone.controllerSessionId === session.id);
}

function droneView(drone, session) {
  const assignedToMe = session.role !== 'dm' && canControlDrone(session, drone);
  if (session.role === 'dm') return { ...drone, assignedToMe: false };
  const { controllerSessionId: _privateControllerSessionId, ...visible } = drone;
  return { ...visible, controllerName: drone.controllerName || null, assignedToMe };
}

function enforceDroneTurn(state, session, drone) {
  if (session.role === 'dm' || !state.combatTracker.enforceDroneTurns || !state.combatTracker.activeCombatantId) return;
  if (state.combatTracker.activeCombatantId !== drone.id) throw new Error(`It is not ${drone.name}'s active turn.`);
}

function stateFor(room, session) {
  const isDm = session.role === 'dm';
  const state = room.state;
  const hull = totals(state.ship.systems);
  const base = {
    room: { code: room.code, name: state.ship.name },
    me: publicSession(session),
    roles: ROLES,
    players: [...room.sessions.values()].map(publicSession),
    pilot: { ...state.pilot, maxSpeed: maxSpeed(state.ship) },
    ship: {
      name: state.ship.name,
      hullPercent: percentage(hull.current, hull.max),
      shieldPercent: percentage(state.ship.shields.current, effectiveShieldMax(state.ship)),
      repairSupplies: state.ship.repairSupplies,
      navigation: state.ship.navigation,
      ac: playerShipAc(state.ship, state.pilot),
      systems: state.ship.systems.map(s => systemView(s, isDm)),
      weapons: state.ship.weapons.map(w => effectiveWeapon(state.ship, w, state.pilot)),
      upgrades: state.ship.upgrades
    },
    atlas: { revision: state.atlas?.revision || 0, systems: isDm ? (state.atlas?.systems || []) : (state.atlas?.systems || []).map(s => {
      if (!s.revealed) return { name: 'Undiscovered', revealed: false, planets: [], locations: [], events: [] };
      return { ...s, feature: undefined, locations: (s.locations || []).filter(l => l.revealed), events: (s.events || []).filter(e => e.revealed), planets: (s.planets || []).map(p => p.revealed ? { ...p, feature: undefined, moons: (p.moons || []).filter(m => m.revealed), locations: (p.locations || []).filter(l => l.revealed), events: (p.events || []).filter(e => e.revealed) } : { name: 'Undiscovered', revealed: false, locations: [], events: [] }) };
    }) },
    quests: (state.quests || []).filter(q => isDm || q.visible).map(q => isDm ? q : ({...q, custom:undefined})),
    enemies: isDm ? state.enemies : state.enemies.map(e => sanitizeEnemyForPlayer(e, session.role)),
    drones: state.drones.map(drone => ({ ...droneView(drone, session), initiative: state.combatTracker.initiatives[drone.id] ?? null })),
    dronePresets: isDm ? state.dronePresets : [],
    templates: isDm ? state.templates : [],
    upgradeLibrary: isDm ? state.upgradeLibrary : [],
    orders: state.orders.filter(o => isDm || session.role === 'captain' || o.toSession === session.id || o.toRole === session.role),
    log: state.log.slice(-100),
    combat: {
      round: state.combatTracker.round,
      activeCombatantId: state.combatTracker.activeCombatantId,
      enforceDroneTurns: state.combatTracker.enforceDroneTurns
    }
  };
  if (isDm) {
    base.ship.hull = hull;
    base.ship.shields = { current: state.ship.shields.current, max: effectiveShieldMax(state.ship), baseMax: state.ship.shields.max, baseAc: state.ship.shields.baseAc || 0 };
    base.combatTracker = state.combatTracker;
    base.fullState = state;
  }
  return base;
}

function log(room, message) {
  room.state.log.push({ id: id('log'), at: new Date().toISOString(), text: text(message, 300) });
  if (room.state.log.length > 300) room.state.log.splice(0, room.state.log.length - 300);
}

function randomLiveSystem(systems) {
  const live = (systems || []).filter(s => Number(s.current) > 0);
  if (!live.length) return null;
  return live[crypto.randomInt(live.length)];
}

function applyDamage(target, amount, bypassShields = false) {
  let remaining = Math.max(0, Math.floor(Number(amount) || 0));
  const original = remaining;
  let shieldDamage = 0;
  if (!bypassShields && target.shields && remaining > 0) {
    shieldDamage = Math.min(target.shields.current, remaining);
    target.shields.current -= shieldDamage;
    remaining -= shieldDamage;
  }
  const system = randomLiveSystem(target.systems);
  let systemDamage = 0;
  if (system && remaining > 0) {
    systemDamage = Math.min(system.current, remaining);
    system.current -= systemDamage;
  }
  return { original, shieldDamage, systemDamage, systemName: system?.name || 'none' };
}

function enemyWeaponStats(enemy, weapon) {
  const shipBonuses = upgradeSums(enemy);
  const controls = findSystem(enemy, 'weapon');
  const systemBonuses = controls ? systemUpgradeSums(controls) : systemUpgradeSums(null);
  const weaponBonuses = weaponUpgradeSums(weapon);
  const maxAmmo = Math.max(0, Number(weapon.baseMaxAmmo || 0) + shipBonuses.maxAmmo + systemBonuses.maxAmmo);
  const maxReserveAmmo = Math.max(0, Number(weapon.baseMaxReserveAmmo || 0) + shipBonuses.reserveAmmo + systemBonuses.reserveAmmo);
  return {
    maxAmmo,
    ammo: Math.min(Math.max(0, Number(weapon.ammo || 0)), maxAmmo),
    maxReserveAmmo,
    reserveAmmo: Math.min(Math.max(0, Number(weapon.reserveAmmo || 0)), maxReserveAmmo),
    damageBonus: shipBonuses.damage + systemBonuses.damage + weaponBonuses.damage
  };
}

function roleAllowed(session, ...roles) {
  return session.role === 'dm' || roles.includes(session.role);
}

function requireDm(session) {
  if (session.role !== 'dm') throw new Error('DM access required.');
}

function combatantIds(state) {
  return [
    ...(state.combatTracker.includePlayerShip ? ['player-ship'] : []),
    ...state.drones.map(drone => drone.id),
    ...state.enemies.map(enemy => enemy.id)
  ];
}

function normalizeSystem(raw, existing) {
  const max = Math.max(1, Math.floor(Number(raw.max ?? raw.maxHp ?? existing?.max ?? 10)));
  const upgrades = Array.isArray(raw.upgrades)
    ? raw.upgrades.map(upgrade => normalizeSystemUpgrade(upgrade))
    : Array.isArray(existing?.upgrades) ? existing.upgrades.map(upgrade => normalizeSystemUpgrade(upgrade, upgrade)) : [];
  const normalized = {
    id: existing?.id || id('sys'),
    name: text(raw.name ?? existing?.name ?? 'System', 60) || 'System',
    current: Math.floor(Number(raw.current ?? raw.hp ?? existing?.current ?? max)),
    max,
    upgrades
  };
  normalized.current = clamp(normalized.current, 0, effectiveSystemMax(normalized));
  if (normalized.name.toLowerCase().includes('hull structure') || raw.baseAc !== undefined || raw.baseAC !== undefined || existing?.baseAc !== undefined) {
    normalized.baseAc = clamp(Math.floor(Number(raw.baseAc ?? raw.baseAC ?? existing?.baseAc ?? 15)), 0, 99);
  }
  return normalized;
}

function normalizeWeapon(raw, existing) {
  const rawDamage = raw.damage ?? raw.dice ?? existing?.damage;
  const damage = parseDice(rawDamage) ? text(rawDamage, 30) : '1d10';
  const maxAmmo = Math.max(0, Math.floor(Number(raw.baseMaxAmmo ?? raw.maxAmmo ?? raw.magazineMax ?? existing?.baseMaxAmmo ?? 1)));
  const legacyReserve = Math.max(0, maxAmmo * 3);
  const maxReserveAmmo = Math.max(0, Math.floor(Number(raw.baseMaxReserveAmmo ?? raw.maxReserveAmmo ?? raw.reserveMax ?? existing?.baseMaxReserveAmmo ?? legacyReserve)));
  const legacyToHit = Math.floor(Number(raw.upgrade?.toHit ?? raw.weaponToHit ?? existing?.upgrade?.toHit ?? 0) || 0);
  const legacyDamage = Math.floor(Number(raw.upgrade?.damage ?? raw.weaponDamage ?? existing?.upgrade?.damage ?? 0) || 0);
  let upgrades;
  if (Array.isArray(raw.upgrades)) upgrades = raw.upgrades.map(upgrade => normalizeWeaponUpgrade(upgrade));
  else if (Array.isArray(existing?.upgrades)) upgrades = existing.upgrades.map(upgrade => normalizeWeaponUpgrade(upgrade, upgrade));
  else upgrades = legacyToHit || legacyDamage ? [normalizeWeaponUpgrade({ name: 'Legacy weapon upgrade', toHit: legacyToHit, damage: legacyDamage })] : [];
  return {
    id: existing?.id || id('wpn'),
    name: text(raw.name ?? existing?.name ?? 'Weapon', 60) || 'Weapon',
    damage,
    toHit: clamp(Math.floor(Number(raw.toHit ?? raw.baseToHit ?? existing?.toHit ?? 0) || 0), -99, 99),
    mount: ['Front', 'Port', 'Starboard', 'All'].includes(raw.mount ?? raw.arc ?? existing?.mount) ? (raw.mount ?? raw.arc ?? existing.mount) : 'Front',
    ammo: clamp(Math.floor(Number(raw.ammo ?? raw.magazine ?? existing?.ammo ?? maxAmmo)), 0, maxAmmo + 999),
    baseMaxAmmo: maxAmmo,
    reserveAmmo: clamp(Math.floor(Number(raw.reserveAmmo ?? raw.reserve ?? existing?.reserveAmmo ?? maxReserveAmmo)), 0, maxReserveAmmo + 999),
    baseMaxReserveAmmo: maxReserveAmmo,
    status: text(raw.status ?? existing?.status ?? 'Operational', 30) || 'Operational',
    upgrades
  };
}

function normalizeWeaponUpgrade(raw, existing) {
  return {
    id: existing?.id || id('wupg'),
    name: text(raw.name ?? existing?.name ?? 'Weapon upgrade', 60) || 'Weapon upgrade',
    toHit: Math.floor(Number(raw.toHit ?? raw.toHitBonus ?? existing?.toHit ?? 0) || 0),
    damage: Math.floor(Number(raw.damage ?? raw.damageBonus ?? existing?.damage ?? 0) || 0)
  };
}

function normalizeUpgrade(raw, existing) {
  return {
    id: existing?.id || id('upg'),
    name: text(raw.name ?? existing?.name ?? 'Upgrade', 60) || 'Upgrade',
    hull: Math.floor(Number(raw.hull ?? raw.hullBonus ?? existing?.hull ?? 0) || 0),
    shields: Math.floor(Number(raw.shields ?? raw.shieldBonus ?? existing?.shields ?? 0) || 0),
    ac: Math.floor(Number(raw.ac ?? raw.acBonus ?? existing?.ac ?? 0) || 0),
    toHit: Math.floor(Number(raw.toHit ?? raw.toHitBonus ?? existing?.toHit ?? 0) || 0),
    damage: Math.floor(Number(raw.damage ?? raw.damageBonus ?? existing?.damage ?? 0) || 0),
    maxAmmo: Math.floor(Number(raw.maxAmmo ?? raw.magazineBonus ?? existing?.maxAmmo ?? 0) || 0),
    reserveAmmo: Math.floor(Number(raw.reserveAmmo ?? raw.reserveBonus ?? existing?.reserveAmmo ?? 0) || 0),
      fuel: clamp(Math.floor(Number(raw.fuel ?? existing?.fuel ?? 0)),0,100000),
      travelSpeed: clamp(Math.floor(Number(raw.travelSpeed ?? existing?.travelSpeed ?? 0)),0,500)
    };
}

function normalizeUpgradePreset(raw, existing) {
  const requestedKind = raw.kind ?? raw.type ?? existing?.kind;
  const kind = ['ship', 'weapon', 'system'].includes(requestedKind) ? requestedKind : 'weapon';
  const preset = {
    id: existing?.id || id('preset'),
    kind,
    name: text(raw.name ?? existing?.name ?? (kind === 'ship' ? 'Ship upgrade' : kind === 'system' ? 'System upgrade' : 'Weapon upgrade'), 60) || 'Upgrade preset',
    hull: Math.floor(Number(raw.hull ?? existing?.hull ?? 0) || 0),
    shields: Math.floor(Number(raw.shields ?? existing?.shields ?? 0) || 0),
    ac: Math.floor(Number(raw.ac ?? existing?.ac ?? 0) || 0),
    toHit: Math.floor(Number(raw.toHit ?? existing?.toHit ?? 0) || 0),
    damage: Math.floor(Number(raw.damage ?? existing?.damage ?? 0) || 0),
    maxAmmo: Math.floor(Number(raw.maxAmmo ?? existing?.maxAmmo ?? 0) || 0),
    reserveAmmo: Math.floor(Number(raw.reserveAmmo ?? existing?.reserveAmmo ?? 0) || 0),
      fuel: clamp(Math.floor(Number(raw.fuel ?? existing?.fuel ?? 0)),0,100000),
      travelSpeed: clamp(Math.floor(Number(raw.travelSpeed ?? existing?.travelSpeed ?? 0)),0,500)
    };
  if (kind === 'system') return { ...normalizeSystemUpgrade(raw, existing), id: preset.id, kind, name: preset.name };
  if (kind === 'weapon') {
    preset.hull = 0;
    preset.shields = 0;
    preset.ac = 0;
    preset.maxAmmo = 0;
    preset.reserveAmmo = 0;
  }
  return preset;
}

function applyCapacityUpgrade(ship, upgrade, direction) {
  const hullSystem = findSystem(ship, 'hull structure') || ship.systems[ship.systems.length - 1];
  if (hullSystem && upgrade.hull) {
    const oldMax = effectiveSystemMax(hullSystem);
    const damage = oldMax - hullSystem.current;
    hullSystem.max = Math.max(1, hullSystem.max + direction * upgrade.hull);
    hullSystem.current = clamp(effectiveSystemMax(hullSystem) - damage, 0, effectiveSystemMax(hullSystem));
  }
  if (upgrade.shields) {
    const oldMax = effectiveShieldMax(ship);
    const damage = oldMax - ship.shields.current;
    ship.shields.max = Math.max(0, ship.shields.max + direction * upgrade.shields);
    ship.shields.current = clamp(effectiveShieldMax(ship) - damage, 0, effectiveShieldMax(ship));
  }
}

function capWeaponAmmo(ship) {
  for (const weapon of ship.weapons) {
    const effective = effectiveWeapon(ship, weapon, { speed: 0, maneuver: 'Hold Course' });
    weapon.ammo = Math.min(weapon.ammo, effective.maxAmmo);
    weapon.reserveAmmo = Math.min(weapon.reserveAmmo, effective.maxReserveAmmo);
  }
}

function adjustReserveForUpgrade(ship, upgrade, direction) {
  const change = direction * Number(upgrade.reserveAmmo || 0);
  if (!change) return;
  for (const weapon of ship.weapons) weapon.reserveAmmo = Math.max(0, Number(weapon.reserveAmmo || 0) + change);
}

function makeEnemy(raw = {}) {
  const systems = Array.isArray(raw.systems) && raw.systems.length ? raw.systems.map(s => normalizeSystem(s)) : [
    normalizeSystem({ name: 'Helm', current: 40, max: 40 }),
    normalizeSystem({ name: 'Weapons', current: 50, max: 50 }),
    normalizeSystem({ name: 'Hull Structure', current: 110, max: 110 })
  ];
  return {
    id: id('enemy'),
    name: text(raw.name, 60) || 'Unknown Vessel',
    ac: clamp(Math.floor(Number(raw.ac || 15)), 0, 99),
    range: text(raw.range, 40) || 'Long',
    threat: text(raw.threat, 30) || 'Unknown',
    notes: text(raw.notes, 500),
    shields: { current: Math.max(0, Math.floor(Number(raw.shields?.current ?? raw.shields ?? 50))), max: Math.max(0, Math.floor(Number(raw.shields?.max ?? raw.shields ?? 50))) },
    systems,
    weapons: Array.isArray(raw.weapons) ? raw.weapons.map(w => normalizeWeapon(w)) : [],
    upgrades: Array.isArray(raw.upgrades) ? raw.upgrades.map(u => normalizeUpgrade(u)) : [],
    reveals: { hull: false, shields: false, ac: false, weapons: false, systems: [] }
  };
}

function normalizeDrone(raw = {}, existing) {
  const max = Math.max(1, Math.floor(Number(raw.max ?? raw.maxHp ?? existing?.max ?? 30)));
  const existingWeapons = new Map((existing?.weapons || []).map(weapon => [weapon.id, weapon]));
  const weapons = Array.isArray(raw.weapons)
    ? raw.weapons.map(weapon => normalizeWeapon(weapon, existingWeapons.get(weapon.id)))
    : (existing?.weapons || []).map(weapon => normalizeWeapon(weapon, weapon));
  return {
    id: existing?.id || text(raw.id, 100) || id('drone'),
    name: text(raw.name ?? existing?.name ?? 'Allied Drone', 60) || 'Allied Drone',
    current: clamp(Math.floor(Number(raw.current ?? raw.hp ?? existing?.current ?? max)), 0, max),
    max,
    ac: clamp(Math.floor(Number(raw.ac ?? existing?.ac ?? 15)), 0, 99),
    notes: text(raw.notes ?? existing?.notes ?? '', 500),
    weapons,
    controllerSessionId: text(raw.controllerSessionId ?? existing?.controllerSessionId ?? '', 100) || null,
    controllerName: text(raw.controllerName ?? existing?.controllerName ?? '', 60) || null
  };
}

function normalizeDronePreset(raw = {}, existing) {
  const source = raw.drone || raw.payload || raw;
  const preset = normalizeDrone(source);
  preset.id = existing?.id || text(raw.id, 100) || id('drone-preset');
  preset.name = text(raw.name ?? source.name ?? existing?.name, 60) || 'Allied Drone Preset';
  preset.controllerSessionId = null;
  preset.controllerName = null;
  return preset;
}

function normalizeTemplate(raw = {}, existing) {
  const source = raw.enemy || raw;
  const template = makeEnemy(source);
  template.id = existing?.id || text(raw.id, 100) || id('template');
  template.name = text(raw.name ?? source.name, 60) || 'Enemy preset';
  template.reveals = { hull: false, shields: false, ac: false, weapons: false, systems: [] };
  return template;
}

function normalizeCombatTracker(raw = {}, enemies = [], drones = []) {
  const validIds = new Set(['player-ship', ...enemies.map(enemy => enemy.id), ...drones.map(drone => drone.id)]);
  const enemyIds = new Set(enemies.map(enemy => enemy.id));
  const droneIds = new Set(drones.map(drone => drone.id));
  const initiatives = {};
  if (raw.initiatives && typeof raw.initiatives === 'object' && !Array.isArray(raw.initiatives)) {
    for (const [combatantId, value] of Object.entries(raw.initiatives)) {
      if (validIds.has(combatantId) && Number.isFinite(Number(value))) initiatives[combatantId] = clamp(Math.floor(Number(value)), -99, 999);
    }
  }
  const includePlayerShip = Boolean(raw.includePlayerShip);
  if (!includePlayerShip) delete initiatives['player-ship'];
  const activeCombatantId = validIds.has(raw.activeCombatantId) && (raw.activeCombatantId !== 'player-ship' || includePlayerShip)
    ? raw.activeCombatantId
    : null;
  const lastEnemyRoll = raw.lastEnemyRoll && Array.isArray(raw.lastEnemyRoll.rolls) ? {
    at: text(raw.lastEnemyRoll.at, 40),
    rolls: raw.lastEnemyRoll.rolls
      .filter(roll => enemyIds.has(String(roll.enemyId)))
      .map(roll => ({ enemyId: String(roll.enemyId), name: text(roll.name, 60), total: clamp(Math.floor(Number(roll.total)), 1, 20) }))
  } : null;
  const lastDroneRoll = raw.lastDroneRoll && Array.isArray(raw.lastDroneRoll.rolls) ? {
    at: text(raw.lastDroneRoll.at, 40),
    rolls: raw.lastDroneRoll.rolls
      .filter(roll => droneIds.has(String(roll.droneId)))
      .map(roll => ({ droneId: String(roll.droneId), name: text(roll.name, 60), total: clamp(Math.floor(Number(roll.total)), 1, 20) }))
  } : null;
  return {
    includePlayerShip,
    round: Math.max(1, Math.floor(Number(raw.round) || 1)),
    activeCombatantId,
    initiatives,
    lastEnemyRoll,
    lastDroneRoll,
    enforceDroneTurns: Boolean(raw.enforceDroneTurns)
  };
}

function migrateState(raw, fallbackName) {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid save file.');
  const fresh = defaultState(raw.ship?.name || fallbackName);
  fresh.atlas = raw.atlas && Array.isArray(raw.atlas.systems) ? raw.atlas : fresh.atlas;
  fresh.quests = Array.isArray(raw.quests) ? raw.quests.slice(0, 5000) : [];
  seedQuests(fresh);
  const ship = raw.ship || {};
  const sourceShieldMax = typeof ship.shields === 'number' ? (ship.shieldsMax ?? ship.shields) : (ship.shields?.max ?? fresh.ship.shields.max);
  const sourceShieldCurrent = typeof ship.shields === 'number' ? ship.shields : (ship.shields?.current ?? fresh.ship.shields.current);
  fresh.ship.shields = {
    max: Math.max(0, Math.floor(Number(sourceShieldMax))),
    current: clamp(Math.floor(Number(sourceShieldCurrent)), 0, Math.max(0, Math.floor(Number(sourceShieldMax)))),
    baseAc: clamp(Math.floor(Number((typeof ship.shields === 'object' ? ship.shields?.baseAc : ship.shieldBaseAc) ?? 0)), 0, 99)
  };
  fresh.ship.navigation = { ...fresh.ship.navigation, ...(ship.navigation || {}) };
  if (!['universe','system','planet'].includes(fresh.ship.navigation.mapView)) fresh.ship.navigation.mapView = 'universe';
  fresh.ship.navigation.baseMaxFuel = Number(ship.navigation?.baseMaxFuel ?? ship.navigation?.maxFuel ?? 100);
  fresh.ship.repairSupplies = Math.max(0, Math.floor(Number(ship.repairSupplies ?? fresh.ship.repairSupplies)));
  if (Array.isArray(ship.systems) && ship.systems.length) fresh.ship.systems = ship.systems.map(s => normalizeSystem(s));
  if (Array.isArray(ship.weapons)) fresh.ship.weapons = ship.weapons.map(w => normalizeWeapon(w));
  if (Array.isArray(ship.upgrades || ship.shipUpgrades)) fresh.ship.upgrades = (ship.upgrades || ship.shipUpgrades).map(u => normalizeUpgrade(u));
  if (Array.isArray(raw.upgradeLibrary)) fresh.upgradeLibrary = raw.upgradeLibrary.slice(0, 200).map(preset => normalizeUpgradePreset(preset));
  syncNavigation(fresh.ship);
  capWeaponAmmo(fresh.ship);
  fresh.ship.shields.current = Math.min(fresh.ship.shields.current, effectiveShieldMax(fresh.ship));
  fresh.pilot = {
    speed: clamp(Math.floor(Number(raw.pilot?.speed ?? ship.speed ?? 0)), 0, 12),
    maneuver: Object.hasOwn(MANEUVER_MODIFIERS, raw.pilot?.maneuver ?? ship.maneuver) ? (raw.pilot?.maneuver ?? ship.maneuver) : 'Hold Course',
    heading: ['N','NE','E','SE','S','SW','W','NW'].includes(raw.pilot?.heading ?? ship.heading) ? (raw.pilot?.heading ?? ship.heading) : 'N',
    engagementSide: ['Front','Port','Starboard'].includes(raw.pilot?.engagementSide) ? raw.pilot.engagementSide : 'Front'
  };
  fresh.enemies = Array.isArray(raw.enemies) ? raw.enemies.map(e => {
    const enemy = makeEnemy(e);
    enemy.id = text(e.id, 100) || enemy.id;
    enemy.reveals = {
      hull: Boolean(e.reveals?.hull), shields: Boolean(e.reveals?.shields), ac: Boolean(e.reveals?.ac), weapons: Boolean(e.reveals?.weapons),
      systems: Array.isArray(e.reveals?.systems) ? e.reveals.systems.map(String) : []
    };
    return enemy;
  }) : [];
  fresh.drones = Array.isArray(raw.drones) ? raw.drones.slice(0, 100).map(drone => normalizeDrone(drone)) : [];
  fresh.dronePresets = Array.isArray(raw.dronePresets) ? raw.dronePresets.slice(0, 200).map(preset => normalizeDronePreset(preset)) : [];
  fresh.templates = Array.isArray(raw.templates) ? raw.templates.slice(0, 100).map(template => normalizeTemplate(template)) : [];
  fresh.combatTracker = normalizeCombatTracker(raw.combatTracker, fresh.enemies, fresh.drones);
  fresh.orders = Array.isArray(raw.orders) ? raw.orders.slice(-200) : [];
  fresh.log = Array.isArray(raw.log) ? raw.log.slice(-300) : fresh.log;
  return fresh;
}

function handleAction(room, session, type, payload = {}) {
  const state = room.state;
  switch (type) {
    case 'questUpdate': {
      requireDm(session);
      const quest = (state.quests || []).find(q => q.id === payload.id);
      if (!quest) throw new Error('Quest not found.');
      if (typeof payload.visible === 'boolean') quest.visible = payload.visible;
      if (['Available','Active','Completed','Failed'].includes(payload.status)) quest.status = payload.status;
      break;
    }
    case 'questCreate': {
      requireDm(session);
      const si = Number(payload.systemIndex), pi = Number(payload.planetIndex);
      const sys = state.atlas?.systems?.[si];
      if (!sys || !sys.planets?.[pi]?.hab) throw new Error('Select a habitable planet.');
      if ((state.quests || []).length >= 5000) throw new Error('Quest limit reached.');
      const title = text(payload.title,100), hook = text(payload.hook,2000), reward = text(payload.reward,500);
      if (!title || !hook || !reward) throw new Error('Title, quest and reward are required.');
      const scope = ['planet','system','linked'].includes(payload.scope) ? payload.scope : 'planet';
      state.quests.push({id:id('quest'),systemIndex:si,planetIndex:pi,scope,title,hook,objective:hook,reward,visible:false,status:'Available',custom:true});
      break;
    }
    case 'questEdit': {
      requireDm(session);
      const quest = (state.quests || []).find(q => q.id === payload.id && q.custom);
      if (!quest) throw new Error('Custom quest not found.');
      const title=text(payload.title,100), hook=text(payload.hook,2000), reward=text(payload.reward,500);
      if (!title || !hook || !reward) throw new Error('Title, quest and reward are required.');
      quest.title=title; quest.hook=hook; quest.objective=hook; quest.reward=reward;
      break;
    }
    case 'questDelete': {
      requireDm(session);
      if (!(state.quests || []).some(q => q.id === payload.id && q.custom)) throw new Error('Custom quest not found.');
      state.quests=state.quests.filter(q => q.id !== payload.id);
      break;
    }
    case 'atlasUpdate': {
      requireDm(session);
      if (!Array.isArray(payload.systems) || payload.systems.length < 48 || payload.systems.length > 200 || JSON.stringify(payload.systems).length > 600000) throw new Error('Invalid atlas.');
      const systems = payload.systems;
      if (!systems.every(s => s && typeof s.name === 'string' && s.name.length <= 100 && Number.isFinite(s.x) && Number.isFinite(s.y) && s.x >= 0 && s.x <= 100 && s.y >= 0 && s.y <= 100 && Array.isArray(s.planets) && s.planets.length >= 0 && s.planets.length <= 4 && (!s.celestialType || ['star','blackhole','nebula'].includes(s.celestialType)) && (s.celestialType !== 'nebula' || s.planets.length === 0) && (!s.stars || (Array.isArray(s.stars) && s.stars.length <= 3 && s.stars.every(c => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)))) && s.planets.every(p => p && typeof p.name === 'string' && (!p.moons || (Array.isArray(p.moons) && p.moons.length <= 8 && p.moons.every(m => m && typeof m.name === 'string' && m.name.length <= 60)))))) throw new Error('Invalid atlas system.');
      state.atlas = { systems: structuredClone(systems), revision: (state.atlas?.revision || 0) + 1 };
      seedQuests(state);
      if (!systems[state.ship.navigation.system]?.planets[state.ship.navigation.planet] && state.ship.navigation.planet !== null) state.ship.navigation.planet = null;
      break;
    }
    case 'atlasFuel': {
      if (session.role !== 'dm') throw new Error('DM access required.');
      const n = state.ship.navigation;
      const max = Number(payload.maxFuel), fuel = Number(payload.fuel);
      if (!Number.isFinite(max) || !Number.isFinite(fuel) || max < 1 || max > 100000 || fuel < 0 || fuel > max) throw new Error('Invalid fuel values.');
      n.baseMaxFuel = Math.max(1,Math.floor(max)-state.ship.upgrades.reduce((v,u)=>v+Number(u.fuel||0),0)); n.fuel = Math.floor(fuel); syncNavigation(state.ship);
      break;
    }
    case 'atlasTravel': {
      if (!roleAllowed(session, 'pilot', 'captain')) throw new Error('Pilot, Captain or DM required.');
      const n = state.ship.navigation;
      const system = Number(payload.system), planet = payload.planet === null ? null : Number(payload.planet);
      const worlds = state.atlas?.systems || [];
      if (!Number.isInteger(system) || !worlds[system] || (planet !== null && (!Number.isInteger(planet) || !worlds[system].planets[planet]))) throw new Error('Invalid destination.');
      if (session.role !== 'dm' && (!worlds[system].revealed || (planet !== null && !worlds[system].planets[planet].revealed))) throw new Error('Destination not revealed.');
      const from = worlds[n.system];
      if (!from) throw new Error('Ship origin unavailable.');
      const same = system === n.system;
      const already = same && n.planet === planet;
      const dist = same ? 0 : Math.hypot(from.x - worlds[system].x, from.y - worlds[system].y);
      const days = already ? 0 : same ? 1 : Math.ceil(dist / navigationStats(state.ship).travelSpeed) + (planet === null ? 0 : 1);
      const cost = already ? 0 : same ? 2 : Math.ceil(dist * 0.6) + (planet === null ? 0 : 2);
      if (cost > n.fuel) throw new Error('Not enough fuel.');
      // Encounter lifetimes belong to physical travel, not to map/display switches.
      // Preserve revealed places and discoveries while discarding encounters on exit.
      let cleared = false;
      const clearEvents = body => {
        if (Array.isArray(body?.events) && body.events.length) { body.events = []; cleared = true; }
      };
      if (!same) {
        clearEvents(from);
        for (const body of from.planets || []) clearEvents(body);
      } else if (n.planet !== null && n.planet !== planet) {
        clearEvents(from.planets?.[n.planet]);
      }
      if (cleared) state.atlas.revision++;
      n.fuel -= cost; n.daysElapsed += days; n.system = system; n.planet = planet;
      // Travel drives the shared read-only player display, not the DM's editing viewport.
      n.mapView = planet === null ? 'system' : 'planet';
      log(room, `${session.name} navigated to system ${system}, planet ${planet ?? 'orbit'} (${days} days, ${cost} fuel).`);
      break;
    }
    case 'atlasMapView': {
      if (!roleAllowed(session, 'pilot', 'captain')) throw new Error('Pilot, Captain or DM required.');
      const mapView = payload.view;
      if (!['universe', 'system', 'planet'].includes(mapView)) throw new Error('Invalid map view.');
      const n = state.ship.navigation;
      if (mapView !== 'universe') {
        const system = state.atlas?.systems?.[n.system];
        if (!system || (session.role !== 'dm' && !system.revealed)) throw new Error('Current system not available to players.');
        if (mapView === 'planet' && (n.planet === null || !system.planets?.[n.planet] || (session.role !== 'dm' && !system.planets[n.planet].revealed))) throw new Error('Current planet not available to players.');
      }
      n.mapView = mapView;
      // Changing the display does not alter ship position, travel days or fuel.
      break;
    }
    case 'changeRole': {
      if (session.role === 'dm') throw new Error('The DM role cannot be changed.');
      const role = text(payload.role, 20).toLowerCase();
      if (!ROLES.includes(role)) throw new Error('Invalid role.');
      if (role !== 'drone_controller') {
        for (const drone of state.drones) {
          if (drone.controllerSessionId === session.id) {
            drone.controllerSessionId = null;
            drone.controllerName = null;
          }
        }
      }
      session.role = role;
      log(room, `${session.name} changed role to ${role}.`);
      break;
    }
    case 'selectTarget': {
      if (payload.enemyId && !state.enemies.some(e => e.id === payload.enemyId)) throw new Error('Enemy not found.');
      session.targetId = payload.enemyId || null;
      break;
    }
    case 'pilotUpdate': {
      if (!roleAllowed(session, 'pilot', 'captain')) throw new Error('Pilot or Captain access required.');
      if (payload.heading !== undefined && ['N','NE','E','SE','S','SW','W','NW'].includes(payload.heading)) state.pilot.heading = payload.heading;
      if (payload.maneuver !== undefined && Object.hasOwn(MANEUVER_MODIFIERS, payload.maneuver)) state.pilot.maneuver = payload.maneuver;
      if (payload.engagementSide !== undefined && ['Front','Port','Starboard'].includes(payload.engagementSide)) state.pilot.engagementSide = payload.engagementSide;
      if (payload.speed !== undefined) state.pilot.speed = clamp(Math.floor(Number(payload.speed)), 0, maxSpeed(state.ship));
      log(room, `${session.name} updated helm settings.`);
      break;
    }
    case 'fireWeapon': {
      if (!roleAllowed(session, 'gunner')) throw new Error('Gunner access required.');
      const weapon = state.ship.weapons.find(w => w.id === payload.weaponId);
      const enemy = state.enemies.find(e => e.id === (payload.enemyId || session.targetId));
      if (!weapon || !enemy) throw new Error('Select a valid weapon and enemy.');
      if (weapon.mount !== 'All' && weapon.mount !== state.pilot.engagementSide) throw new Error(`${weapon.name} cannot fire on the ${state.pilot.engagementSide} side.`);
      const effective = effectiveWeapon(state.ship, weapon, state.pilot);
      if (!effective.canFire) throw new Error('This weapon cannot fire. Reload it or restore Weapon Controls.');
      const rolledDamage = Math.max(0, Math.floor(Number(payload.damage)));
      if (!rolledDamage) throw new Error('Enter the rolled damage.');
      weapon.ammo = Math.max(0, weapon.ammo - 1);
      const totalDamage = Math.max(0, rolledDamage + effective.damageBonus);
      const result = applyDamage(enemy, totalDamage, false);
      log(room, `${session.name} fired ${weapon.name} at ${enemy.name}; random hit: ${result.systemName}; ${rolledDamage} rolled ${effective.damageBonus >= 0 ? '+' : ''}${effective.damageBonus} bonus = ${totalDamage}; ${result.shieldDamage} shield / ${result.systemDamage} system damage.`);
      break;
    }
    case 'reloadWeapon': {
      if (!roleAllowed(session, 'gunner')) throw new Error('Gunner access required.');
      const weapon = state.ship.weapons.find(w => w.id === payload.weaponId);
      if (!weapon) throw new Error('Weapon not found.');
      const effective = effectiveWeapon(state.ship, weapon, state.pilot);
      const needed = Math.max(0, effective.maxAmmo - effective.ammo);
      if (!needed) throw new Error(`${weapon.name} is already fully loaded.`);
      if (effective.reserveAmmo <= 0) throw new Error(`${weapon.name} has no reserve ammunition remaining.`);
      const transferred = Math.min(needed, effective.reserveAmmo);
      weapon.ammo = effective.ammo + transferred;
      weapon.reserveAmmo = effective.reserveAmmo - transferred;
      log(room, `${session.name} reloaded ${weapon.name}: ${transferred} round${transferred === 1 ? '' : 's'} moved from reserve (${weapon.reserveAmmo} remaining).`);
      break;
    }
    case 'repairSystem': {
      if (!roleAllowed(session, 'engineer')) throw new Error('Engineer access required.');
      const system = state.ship.systems.find(s => s.id === payload.systemId);
      if (!system) throw new Error('System not found.');
      if (state.ship.repairSupplies < 1) throw new Error('No repair supplies remain.');
      const maximum = effectiveSystemMax(system);
      if (system.current >= maximum) throw new Error('System is already fully repaired.');
      state.ship.repairSupplies -= 1;
      const repair = Math.max(0, 10 + systemUpgradeSums(system).repair);
      system.current = Math.min(maximum, system.current + repair);
      log(room, `${session.name} repaired ${system.name} by up to ${repair} HP.`);
      break;
    }
    case 'repairHull': {
      if (!roleAllowed(session, 'engineer')) throw new Error('Engineer access required.');
      if (state.ship.repairSupplies < 1) throw new Error('No repair supplies remain.');
      const damaged = state.ship.systems.filter(s => s.current < effectiveSystemMax(s)).sort((a, b) => (a.current / effectiveSystemMax(a)) - (b.current / effectiveSystemMax(b)));
      if (!damaged.length) throw new Error('Hull is already fully repaired.');
      state.ship.repairSupplies -= 1;
      let points = 10;
      for (const system of damaged) {
        const restored = Math.min(points, effectiveSystemMax(system) - system.current);
        system.current += restored;
        points -= restored;
        if (!points) break;
      }
      log(room, `${session.name} spent 1 supply and restored ${10 - points} hull HP.`);
      break;
    }
    case 'captainOrder': {
      if (!roleAllowed(session, 'captain')) throw new Error('Captain access required.');
      const targetSession = text(payload.toSession, 100);
      const targetRole = text(payload.toRole, 20).toLowerCase();
      if (!targetSession && !ROLES.includes(targetRole)) throw new Error('Select a crew member or role.');
      state.orders.push({ id: id('order'), issuedBy: session.id, toSession: targetSession || null, toRole: targetRole || null, priority: text(payload.priority, 20) || 'Normal', type: text(payload.orderType, 40) || 'General', text: text(payload.text, 500), status: 'Issued', createdAt: new Date().toISOString() });
      log(room, `${session.name} issued a private crew order.`);
      break;
    }
    case 'orderStatus': {
      const order = state.orders.find(o => o.id === payload.orderId);
      if (!order) throw new Error('Order not found.');
      const canUpdate = session.role === 'dm' || session.role === 'captain' || order.toSession === session.id || order.toRole === session.role;
      if (!canUpdate) throw new Error('This order is not assigned to you.');
      if (!['Acknowledged', 'Completed'].includes(payload.status)) throw new Error('Invalid order status.');
      order.status = payload.status;
      break;
    }
    case 'dmApplyDamage': {
      requireDm(session);
      const result = applyDamage({ shields: state.ship.shields, systems: state.ship.systems }, payload.damage, Boolean(payload.bypassShields));
      log(room, `DM applied damage; random hit: ${result.systemName}; ${result.shieldDamage} shield / ${result.systemDamage} system damage.`);
      break;
    }
    case 'dmSetResource': {
      requireDm(session);
      if (payload.resource === 'repairSupplies') state.ship.repairSupplies = Math.max(0, Math.floor(Number(payload.current) || 0));
      if (payload.resource === 'shields') {
        state.ship.shields.max = Math.max(0, Math.floor(Number(payload.max) || 0));
        state.ship.shields.current = clamp(Math.floor(Number(payload.current) || 0), 0, effectiveShieldMax(state.ship));
      }
      break;
    }
    case 'dmSetHullBaseAc': {
      requireDm(session);
      const hullStructure = findSystem(state.ship, 'hull structure');
      if (!hullStructure) throw new Error('Hull Structure system not found. Add it before setting player-ship AC.');
      hullStructure.baseAc = clamp(Math.floor(Number(payload.baseAc)), 0, 99);
      log(room, `DM set Hull Structure base AC to ${hullStructure.baseAc}.`);
      break;
    }
    case 'dmSetShieldBaseAc': {
      requireDm(session);
      state.ship.shields.baseAc = clamp(Math.floor(Number(payload.baseAc)), 0, 99);
      log(room, `DM set Shield base AC to ${state.ship.shields.baseAc}.`);
      break;
    }
    case 'dmUpsertSystem': {
      requireDm(session);
      const existing = state.ship.systems.find(s => s.id === payload.system?.id);
      const normalized = normalizeSystem(payload.system || {}, existing);
      if (existing) Object.assign(existing, normalized); else state.ship.systems.push(normalized);
      state.ship.shields.current = Math.min(state.ship.shields.current, effectiveShieldMax(state.ship));
      state.pilot.speed = Math.min(state.pilot.speed, maxSpeed(state.ship));
      capWeaponAmmo(state.ship);
      log(room, `DM updated player system ${normalized.name}.`);
      break;
    }
    case 'dmRemoveSystem': {
      requireDm(session);
      if (state.ship.systems.length <= 1) throw new Error('At least one ship system is required.');
      state.ship.systems = state.ship.systems.filter(s => s.id !== payload.systemId);
      state.ship.shields.current = Math.min(state.ship.shields.current, effectiveShieldMax(state.ship));
      state.pilot.speed = Math.min(state.pilot.speed, maxSpeed(state.ship));
      capWeaponAmmo(state.ship);
      break;
    }
    case 'dmAddSystemUpgrade': {
      requireDm(session);
      const system = state.ship.systems.find(item => item.id === payload.systemId);
      if (!system) throw new Error('System not found.');
      const oldMax = effectiveSystemMax(system);
      const oldShieldMax = effectiveShieldMax(state.ship);
      const upgrade = normalizeSystemUpgrade(payload.upgrade || {});
      system.upgrades = Array.isArray(system.upgrades) ? system.upgrades : [];
      system.upgrades.push(upgrade);
      const newMax = effectiveSystemMax(system);
      if (newMax > oldMax) system.current += newMax - oldMax;
      const newShieldMax = effectiveShieldMax(state.ship);
      if (newShieldMax > oldShieldMax) state.ship.shields.current += newShieldMax - oldShieldMax;
      capWeaponAmmo(state.ship);
      log(room, `DM installed ${upgrade.name} on ${system.name}.`);
      break;
    }
    case 'dmRemoveSystemUpgrade': {
      requireDm(session);
      const system = state.ship.systems.find(item => item.id === payload.systemId);
      if (!system) throw new Error('System not found.');
      const upgrade = (system.upgrades || []).find(item => item.id === payload.upgradeId);
      if (!upgrade) throw new Error('System upgrade not found.');
      system.upgrades = system.upgrades.filter(item => item.id !== upgrade.id);
      system.current = Math.min(system.current, effectiveSystemMax(system));
      state.ship.shields.current = Math.min(state.ship.shields.current, effectiveShieldMax(state.ship));
      state.pilot.speed = Math.min(state.pilot.speed, maxSpeed(state.ship));
      capWeaponAmmo(state.ship);
      log(room, `DM removed ${upgrade.name} from ${system.name}.`);
      break;
    }
    case 'dmUpsertWeapon': {
      requireDm(session);
      const existing = state.ship.weapons.find(w => w.id === payload.weapon?.id);
      const normalized = normalizeWeapon(payload.weapon || {}, existing);
      if (existing) {
        Object.assign(existing, normalized);
      } else {
        normalized.reserveAmmo += upgradeSums(state.ship).reserveAmmo;
        state.ship.weapons.push(normalized);
      }
      capWeaponAmmo(state.ship);
      log(room, `DM updated player weapon ${normalized.name}.`);
      break;
    }
    case 'dmRemoveWeapon': {
      requireDm(session);
      state.ship.weapons = state.ship.weapons.filter(w => w.id !== payload.weaponId);
      break;
    }
    case 'dmAddWeaponUpgrade': {
      requireDm(session);
      const weapon = state.ship.weapons.find(w => w.id === payload.weaponId);
      if (!weapon) throw new Error('Weapon not found.');
      const upgrade = normalizeWeaponUpgrade(payload.upgrade || {});
      weapon.upgrades = Array.isArray(weapon.upgrades) ? weapon.upgrades : [];
      weapon.upgrades.push(upgrade);
      log(room, `DM installed ${upgrade.name} on ${weapon.name}.`);
      break;
    }
    case 'dmRemoveWeaponUpgrade': {
      requireDm(session);
      const weapon = state.ship.weapons.find(w => w.id === payload.weaponId);
      if (!weapon) throw new Error('Weapon not found.');
      const upgrade = (weapon.upgrades || []).find(item => item.id === payload.upgradeId);
      if (!upgrade) throw new Error('Weapon upgrade not found.');
      weapon.upgrades = weapon.upgrades.filter(item => item.id !== upgrade.id);
      log(room, `DM removed ${upgrade.name} from ${weapon.name}.`);
      break;
    }
    case 'dmAddUpgrade': {
      requireDm(session);
      const upgrade = normalizeUpgrade(payload.upgrade || {});
      applyCapacityUpgrade(state.ship, upgrade, 1);
      state.ship.upgrades.push(upgrade);
      syncNavigation(state.ship);
      adjustReserveForUpgrade(state.ship, upgrade, 1);
      capWeaponAmmo(state.ship);
      log(room, `DM installed upgrade ${upgrade.name}.`);
      break;
    }
    case 'dmRemoveUpgrade': {
      requireDm(session);
      const upgrade = state.ship.upgrades.find(u => u.id === payload.upgradeId);
      if (!upgrade) throw new Error('Upgrade not found.');
      state.ship.upgrades = state.ship.upgrades.filter(u => u.id !== upgrade.id);
      syncNavigation(state.ship);
      applyCapacityUpgrade(state.ship, upgrade, -1);
      adjustReserveForUpgrade(state.ship, upgrade, -1);
      capWeaponAmmo(state.ship);
      log(room, `DM removed upgrade ${upgrade.name}.`);
      break;
    }
    case 'dmSaveUpgradePreset': {
      requireDm(session);
      const preset = normalizeUpgradePreset(payload.preset || {});
      state.upgradeLibrary.push(preset);
      log(room, `DM saved ${preset.name} to the upgrade library.`);
      break;
    }
    case 'dmDeleteUpgradePreset': {
      requireDm(session);
      const preset = state.upgradeLibrary.find(item => item.id === payload.presetId);
      if (!preset) throw new Error('Upgrade preset not found.');
      state.upgradeLibrary = state.upgradeLibrary.filter(item => item.id !== preset.id);
      log(room, `DM deleted ${preset.name} from the upgrade library.`);
      break;
    }
    case 'dmApplyUpgradePreset': {
      requireDm(session);
      const preset = state.upgradeLibrary.find(item => item.id === payload.presetId);
      if (!preset) throw new Error('Upgrade preset not found.');
      if (preset.kind === 'system') {
        const system = state.ship.systems.find(item => item.id === payload.systemId);
        if (!system) throw new Error('Select a system for this preset.');
        const oldMax = effectiveSystemMax(system);
        const oldShieldMax = effectiveShieldMax(state.ship);
        const upgrade = normalizeSystemUpgrade(preset);
        system.upgrades = Array.isArray(system.upgrades) ? system.upgrades : [];
        system.upgrades.push(upgrade);
        if (effectiveSystemMax(system) > oldMax) system.current += effectiveSystemMax(system) - oldMax;
        if (effectiveShieldMax(state.ship) > oldShieldMax) state.ship.shields.current += effectiveShieldMax(state.ship) - oldShieldMax;
        capWeaponAmmo(state.ship);
        log(room, `DM installed saved upgrade ${upgrade.name} on ${system.name}.`);
      } else if (preset.kind === 'weapon') {
        const weapon = state.ship.weapons.find(item => item.id === payload.weaponId);
        if (!weapon) throw new Error('Select a weapon for this preset.');
        const upgrade = normalizeWeaponUpgrade(preset);
        weapon.upgrades = Array.isArray(weapon.upgrades) ? weapon.upgrades : [];
        weapon.upgrades.push(upgrade);
        log(room, `DM installed saved upgrade ${upgrade.name} on ${weapon.name}.`);
      } else {
        const upgrade = normalizeUpgrade(preset);
        applyCapacityUpgrade(state.ship, upgrade, 1);
        state.ship.upgrades.push(upgrade);
        syncNavigation(state.ship);
        adjustReserveForUpgrade(state.ship, upgrade, 1);
        capWeaponAmmo(state.ship);
        log(room, `DM installed saved ship upgrade ${upgrade.name}.`);
      }
      break;
    }
    case 'dmTogglePlayerCombatant': {
      requireDm(session);
      state.combatTracker.includePlayerShip = Boolean(payload.include);
      if (!state.combatTracker.includePlayerShip) {
        delete state.combatTracker.initiatives['player-ship'];
        if (state.combatTracker.activeCombatantId === 'player-ship') state.combatTracker.activeCombatantId = null;
        log(room, 'DM removed the player ship from the combat tracker.');
      } else {
        log(room, 'DM added the player ship to the combat tracker.');
      }
      break;
    }
    case 'dmSetCombatantInitiative': {
      requireDm(session);
      const combatantId = text(payload.combatantId, 100);
      if (!combatantIds(state).includes(combatantId)) throw new Error('Combatant is not available in the tracker.');
      state.combatTracker.initiatives[combatantId] = clamp(Math.floor(Number(payload.initiative)), -99, 999);
      break;
    }
    case 'dmRollEnemyInitiatives': {
      requireDm(session);
      const rolls = state.enemies.map(enemy => {
        const total = crypto.randomInt(1, 21);
        state.combatTracker.initiatives[enemy.id] = total;
        return { enemyId: enemy.id, name: enemy.name, total };
      });
      state.combatTracker.lastEnemyRoll = { at: new Date().toISOString(), rolls };
      log(room, `DM rolled enemy initiative${rolls.length === 1 ? '' : 's'}: ${rolls.map(roll => `${roll.name} ${roll.total}`).join(', ') || 'no enemies'}.`);
      break;
    }
    case 'dmRollDroneInitiatives': {
      requireDm(session);
      const rolls = state.drones.map(drone => {
        const total = crypto.randomInt(1, 21);
        state.combatTracker.initiatives[drone.id] = total;
        return { droneId: drone.id, name: drone.name, total };
      });
      state.combatTracker.lastDroneRoll = { at: new Date().toISOString(), rolls };
      log(room, `DM rolled allied drone initiative${rolls.length === 1 ? '' : 's'}: ${rolls.map(roll => `${roll.name} ${roll.total}`).join(', ') || 'no drones'}.`);
      break;
    }
    case 'dmSetActiveCombatant': {
      requireDm(session);
      const combatantId = text(payload.combatantId, 100);
      if (!combatantIds(state).includes(combatantId)) throw new Error('Combatant is not available in the tracker.');
      state.combatTracker.activeCombatantId = combatantId;
      break;
    }
    case 'dmAdvanceCombatTurn': {
      requireDm(session);
      const order = combatantIds(state).sort((a, b) => {
        const initiativeDifference = Number(state.combatTracker.initiatives[b] || 0) - Number(state.combatTracker.initiatives[a] || 0);
        return initiativeDifference || a.localeCompare(b);
      });
      if (!order.length) throw new Error('Add an enemy or the player ship before advancing combat.');
      const currentIndex = order.indexOf(state.combatTracker.activeCombatantId);
      if (currentIndex < 0) state.combatTracker.activeCombatantId = order[0];
      else if (currentIndex === order.length - 1) {
        state.combatTracker.activeCombatantId = order[0];
        state.combatTracker.round += 1;
      } else state.combatTracker.activeCombatantId = order[currentIndex + 1];
      break;
    }
    case 'dmResetCombatTracker': {
      requireDm(session);
      state.combatTracker.round = 1;
      state.combatTracker.activeCombatantId = null;
      state.combatTracker.initiatives = {};
      state.combatTracker.lastEnemyRoll = null;
      state.combatTracker.lastDroneRoll = null;
      log(room, 'DM reset the combat tracker.');
      break;
    }
    case 'dmSetDroneTurnEnforcement': {
      requireDm(session);
      state.combatTracker.enforceDroneTurns = Boolean(payload.value);
      log(room, `DM ${state.combatTracker.enforceDroneTurns ? 'enabled' : 'disabled'} Drone Controller turn enforcement.`);
      break;
    }
    case 'dmEnemyAttack': {
      requireDm(session);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy ship not found.');
      const weapon = enemy.weapons.find(item => item.id === payload.weaponId);
      if (!weapon) throw new Error('Enemy weapon not found.');
      if (weapon.status === 'Destroyed') throw new Error(`${weapon.name} is destroyed and cannot fire.`);
      const stats = enemyWeaponStats(enemy, weapon);
      if (stats.ammo <= 0) throw new Error(`${weapon.name} has no loaded ammunition. Reload it from reserve first.`);
      const rolledDamage = Math.max(0, Math.floor(Number(payload.damage)));
      if (!rolledDamage) throw new Error('Enter the rolled damage.');

      // Validate the target before spending a round. Rejected or forged requests
      // therefore cannot consume ammunition from the selected enemy weapon.
      const targetType = text(payload.targetType, 20);
      const drone = targetType === 'drone' ? state.drones.find(item => item.id === payload.targetId) : null;
      if (targetType !== 'player-ship' && targetType !== 'drone') throw new Error('Select the player ship or an allied drone as the target.');
      if (targetType === 'drone' && !drone) throw new Error('Target drone not found.');
      if (drone && Number(drone.current) <= 0) throw new Error(`${drone.name} is already destroyed.`);

      weapon.ammo = stats.ammo - 1;
      const totalDamage = Math.max(0, rolledDamage + stats.damageBonus);
      if (targetType === 'player-ship') {
        const result = applyDamage({ shields: state.ship.shields, systems: state.ship.systems }, totalDamage, false);
        log(room, `DM controlled ${enemy.name} and fired ${weapon.name} at ${state.ship.name}; random hit: ${result.systemName}; ${rolledDamage} rolled ${stats.damageBonus >= 0 ? '+' : ''}${stats.damageBonus} bonus = ${totalDamage}; ${result.shieldDamage} shield / ${result.systemDamage} system damage; ammo ${weapon.ammo}/${stats.maxAmmo}, reserve ${stats.reserveAmmo}/${stats.maxReserveAmmo}.`);
      } else {
        const applied = Math.min(Number(drone.current), totalDamage);
        drone.current = Math.max(0, Number(drone.current) - totalDamage);
        log(room, `DM controlled ${enemy.name} and fired ${weapon.name} at allied drone ${drone.name}; ${rolledDamage} rolled ${stats.damageBonus >= 0 ? '+' : ''}${stats.damageBonus} bonus = ${totalDamage}; ${applied} HP damage; ammo ${weapon.ammo}/${stats.maxAmmo}, reserve ${stats.reserveAmmo}/${stats.maxReserveAmmo}.`);
      }
      break;
    }
    case 'dmEnemyReload': {
      requireDm(session);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy ship not found.');
      const weapon = enemy.weapons.find(item => item.id === payload.weaponId);
      if (!weapon) throw new Error('Enemy weapon not found.');
      if (weapon.status === 'Destroyed') throw new Error(`${weapon.name} is destroyed and cannot be reloaded.`);
      const stats = enemyWeaponStats(enemy, weapon);
      const needed = Math.max(0, stats.maxAmmo - stats.ammo);
      if (!needed) throw new Error(`${weapon.name} is already fully loaded.`);
      if (stats.reserveAmmo <= 0) throw new Error(`${weapon.name} has no reserve ammunition remaining.`);
      const transferred = Math.min(needed, stats.reserveAmmo);
      weapon.ammo = stats.ammo + transferred;
      weapon.reserveAmmo = stats.reserveAmmo - transferred;
      log(room, `DM reloaded ${enemy.name}'s ${weapon.name}: ${transferred} round${transferred === 1 ? '' : 's'} moved from reserve (${weapon.reserveAmmo} remaining).`);
      break;
    }
    case 'dmAddDrone': {
      requireDm(session);
      const drone = normalizeDrone(payload.drone || {});
      state.drones.push(drone);
      log(room, `DM added allied drone ${drone.name}.`);
      break;
    }
    case 'dmUpdateDrone': {
      requireDm(session);
      const drone = state.drones.find(item => item.id === payload.drone?.id);
      if (!drone) throw new Error('Drone not found.');
      Object.assign(drone, normalizeDrone(payload.drone || {}, drone));
      log(room, `DM updated allied drone ${drone.name}.`);
      break;
    }
    case 'dmRemoveDrone': {
      requireDm(session);
      const drone = state.drones.find(item => item.id === payload.droneId);
      if (!drone) throw new Error('Drone not found.');
      state.drones = state.drones.filter(item => item.id !== drone.id);
      delete state.combatTracker.initiatives[drone.id];
      if (state.combatTracker.activeCombatantId === drone.id) state.combatTracker.activeCombatantId = null;
      if (state.combatTracker.lastDroneRoll) state.combatTracker.lastDroneRoll.rolls = state.combatTracker.lastDroneRoll.rolls.filter(roll => roll.droneId !== drone.id);
      log(room, `DM removed allied drone ${drone.name}.`);
      break;
    }
    case 'dmAssignDroneController': {
      requireDm(session);
      const drone = state.drones.find(item => item.id === payload.droneId);
      if (!drone) throw new Error('Drone not found.');
      const controllerSessionId = text(payload.sessionId, 100);
      if (!controllerSessionId) {
        drone.controllerSessionId = null;
        drone.controllerName = null;
        log(room, `DM unassigned the controller for ${drone.name}.`);
        break;
      }
      const controller = room.sessions.get(controllerSessionId);
      if (!controller || controller.role !== 'drone_controller') throw new Error('Select a player at the Drone Controller station.');
      for (const other of state.drones) {
        if (other.controllerSessionId === controller.id) {
          other.controllerSessionId = null;
          other.controllerName = null;
        }
      }
      drone.controllerSessionId = controller.id;
      drone.controllerName = controller.name;
      log(room, `DM assigned ${controller.name} to control ${drone.name}.`);
      break;
    }
    case 'droneAttack': {
      const drone = state.drones.find(item => item.id === payload.droneId);
      if (!drone) throw new Error('Drone not found.');
      if (!canControlDrone(session, drone)) throw new Error('You are not assigned to control this drone.');
      if (Number(drone.current) <= 0) throw new Error('This drone is destroyed.');
      enforceDroneTurn(state, session, drone);
      const weapon = drone.weapons.find(item => item.id === payload.weaponId);
      if (!weapon) throw new Error('Drone weapon not found.');
      if (weapon.status === 'Destroyed') throw new Error('This drone weapon is destroyed.');
      if (Number(weapon.ammo || 0) <= 0) throw new Error('This drone weapon has no loaded ammunition.');
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      const rolledDamage = Math.max(0, Math.floor(Number(payload.damage)));
      if (!rolledDamage) throw new Error('Enter the rolled damage.');
      weapon.ammo = Math.max(0, Number(weapon.ammo || 0) - 1);
      const damageBonus = weaponUpgradeSums(weapon).damage;
      const totalDamage = Math.max(0, rolledDamage + damageBonus);
      const result = applyDamage(enemy, totalDamage, false);
      log(room, `${session.name} controlled ${drone.name} and fired ${weapon.name} at ${enemy.name}; random hit: ${result.systemName}; ${rolledDamage} rolled ${damageBonus >= 0 ? '+' : ''}${damageBonus} bonus = ${totalDamage}; ${result.shieldDamage} shield / ${result.systemDamage} system damage.`);
      break;
    }
    case 'droneReload': {
      const drone = state.drones.find(item => item.id === payload.droneId);
      if (!drone) throw new Error('Drone not found.');
      if (!canControlDrone(session, drone)) throw new Error('You are not assigned to control this drone.');
      if (Number(drone.current) <= 0) throw new Error('This drone is destroyed.');
      enforceDroneTurn(state, session, drone);
      const weapon = drone.weapons.find(item => item.id === payload.weaponId);
      if (!weapon) throw new Error('Drone weapon not found.');
      if (weapon.status === 'Destroyed') throw new Error('This drone weapon is destroyed.');
      const maximum = Math.max(0, Number(weapon.baseMaxAmmo || 0));
      const loaded = Math.min(Math.max(0, Number(weapon.ammo || 0)), maximum);
      const reserve = Math.max(0, Number(weapon.reserveAmmo || 0));
      const needed = Math.max(0, maximum - loaded);
      if (!needed) throw new Error(`${weapon.name} is already fully loaded.`);
      if (!reserve) throw new Error(`${weapon.name} has no reserve ammunition remaining.`);
      const transferred = Math.min(needed, reserve);
      weapon.ammo = loaded + transferred;
      weapon.reserveAmmo = reserve - transferred;
      log(room, `${session.name} reloaded ${drone.name}'s ${weapon.name}: ${transferred} round${transferred === 1 ? '' : 's'} moved from reserve (${weapon.reserveAmmo} remaining).`);
      break;
    }
    case 'dmUpsertDroneWeapon': {
      requireDm(session);
      const drone = state.drones.find(item => item.id === payload.droneId);
      if (!drone) throw new Error('Drone not found.');
      const existing = drone.weapons.find(weapon => weapon.id === payload.weapon?.id);
      const normalized = normalizeWeapon(payload.weapon || {}, existing);
      if (existing) Object.assign(existing, normalized); else drone.weapons.push(normalized);
      log(room, `DM updated ${drone.name} weapon ${normalized.name}.`);
      break;
    }
    case 'dmRemoveDroneWeapon': {
      requireDm(session);
      const drone = state.drones.find(item => item.id === payload.droneId);
      if (!drone) throw new Error('Drone not found.');
      drone.weapons = drone.weapons.filter(weapon => weapon.id !== payload.weaponId);
      break;
    }
    case 'dmSaveDronePreset': {
      requireDm(session);
      const drone = state.drones.find(item => item.id === payload.droneId);
      if (!drone) throw new Error('Drone not found.');
      const preset = normalizeDronePreset({ ...drone, id: undefined, name: text(payload.name, 60) || drone.name, controllerSessionId: null, controllerName: null });
      state.dronePresets.push(preset);
      log(room, `DM saved allied drone preset ${preset.name}.`);
      break;
    }
    case 'dmAddDronePreset': {
      requireDm(session);
      const preset = state.dronePresets.find(item => item.id === payload.presetId);
      if (!preset) throw new Error('Drone preset not found.');
      const drone = normalizeDrone({ ...preset, id: undefined, name: text(payload.name, 60) || preset.name, controllerSessionId: null, controllerName: null });
      state.drones.push(drone);
      log(room, `DM deployed allied drone ${drone.name} from a preset.`);
      break;
    }
    case 'dmDeleteDronePreset': {
      requireDm(session);
      const preset = state.dronePresets.find(item => item.id === payload.presetId);
      if (!preset) throw new Error('Drone preset not found.');
      state.dronePresets = state.dronePresets.filter(item => item.id !== preset.id);
      log(room, `DM deleted allied drone preset ${preset.name}.`);
      break;
    }
    case 'dmAddEnemy': {
      requireDm(session);
      const enemy = makeEnemy(payload.enemy || {});
      state.enemies.push(enemy);
      log(room, `DM added enemy ${enemy.name}.`);
      break;
    }
    case 'dmUpdateEnemy': {
      requireDm(session);
      const enemy = state.enemies.find(e => e.id === payload.enemy?.id);
      if (!enemy) throw new Error('Enemy not found.');
      if (payload.enemy.name !== undefined) enemy.name = text(payload.enemy.name, 60) || enemy.name;
      if (payload.enemy.ac !== undefined) enemy.ac = clamp(Math.floor(Number(payload.enemy.ac)), 0, 99);
      if (payload.enemy.range !== undefined) enemy.range = text(payload.enemy.range, 40);
      if (payload.enemy.threat !== undefined) enemy.threat = text(payload.enemy.threat, 30);
      if (payload.enemy.notes !== undefined) enemy.notes = text(payload.enemy.notes, 500);
      if (payload.enemy.shields) {
        enemy.shields.max = Math.max(0, Math.floor(Number(payload.enemy.shields.max) || 0));
        enemy.shields.current = clamp(Math.floor(Number(payload.enemy.shields.current) || 0), 0, enemy.shields.max);
      }
      break;
    }
    case 'dmRemoveEnemy': {
      requireDm(session);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      state.enemies = state.enemies.filter(item => item.id !== enemy.id);
      delete state.combatTracker.initiatives[enemy.id];
      if (state.combatTracker.lastEnemyRoll) {
        state.combatTracker.lastEnemyRoll.rolls = state.combatTracker.lastEnemyRoll.rolls.filter(roll => roll.enemyId !== enemy.id);
      }
      if (state.combatTracker.activeCombatantId === enemy.id) {
        const remaining = combatantIds(state).sort((a, b) => Number(state.combatTracker.initiatives[b] || 0) - Number(state.combatTracker.initiatives[a] || 0) || a.localeCompare(b));
        state.combatTracker.activeCombatantId = state.combatTracker.includePlayerShip ? 'player-ship' : (remaining[0] || null);
      }
      for (const s of room.sessions.values()) if (s.targetId === enemy.id) s.targetId = null;
      log(room, `DM removed enemy ${enemy.name} from the encounter and Combat Tracker.`);
      break;
    }
    case 'dmUpsertEnemySystem': {
      requireDm(session);
      const enemy = state.enemies.find(e => e.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      const existing = enemy.systems.find(s => s.id === payload.system?.id);
      const normalized = normalizeSystem(payload.system || {}, existing);
      if (existing) Object.assign(existing, normalized); else enemy.systems.push(normalized);
      break;
    }
    case 'dmRemoveEnemySystem': {
      requireDm(session);
      const enemy = state.enemies.find(e => e.id === payload.enemyId);
      if (!enemy || enemy.systems.length <= 1) throw new Error('Enemy must retain at least one system.');
      enemy.systems = enemy.systems.filter(s => s.id !== payload.systemId);
      enemy.reveals.systems = enemy.reveals.systems.filter(id => id !== payload.systemId);
      break;
    }
    case 'dmUpsertEnemyWeapon': {
      requireDm(session);
      const enemy = state.enemies.find(e => e.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      const existing = enemy.weapons.find(w => w.id === payload.weapon?.id);
      const normalized = normalizeWeapon(payload.weapon || {}, existing);
      if (existing) Object.assign(existing, normalized); else enemy.weapons.push(normalized);
      break;
    }
    case 'dmRemoveEnemyWeapon': {
      requireDm(session);
      const enemy = state.enemies.find(e => e.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      enemy.weapons = enemy.weapons.filter(w => w.id !== payload.weaponId);
      break;
    }
    case 'dmSetReveal': {
      requireDm(session);
      const enemy = state.enemies.find(e => e.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      if (['hull','shields','ac','weapons'].includes(payload.field)) enemy.reveals[payload.field] = Boolean(payload.value);
      if (payload.field === 'system') {
        const set = new Set(enemy.reveals.systems);
        if (payload.value) set.add(payload.systemId); else set.delete(payload.systemId);
        enemy.reveals.systems = [...set];
      }
      break;
    }
    case 'dmSaveTemplate': {
      requireDm(session);
      const enemy = state.enemies.find(e => e.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      const template = normalizeTemplate(enemy);
      template.name = text(payload.name, 60) || enemy.name;
      state.templates.push(template);
      log(room, `DM saved enemy preset ${template.name}.`);
      break;
    }
    case 'dmAddTemplate': {
      requireDm(session);
      const template = state.templates.find(t => t.id === payload.templateId);
      if (!template) throw new Error('Template not found.');
      const enemy = makeEnemy(template);
      enemy.name = text(payload.name, 60) || template.name;
      state.enemies.push(enemy);
      log(room, `DM added ${enemy.name} from enemy presets.`);
      break;
    }
    case 'dmUpdateTemplate': {
      requireDm(session);
      const template = state.templates.find(item => item.id === payload.template?.id);
      if (!template) throw new Error('Template not found.');
      if (payload.template.name !== undefined) template.name = text(payload.template.name, 60) || template.name;
      if (payload.template.ac !== undefined) template.ac = clamp(Math.floor(Number(payload.template.ac)), 0, 99);
      if (payload.template.range !== undefined) template.range = text(payload.template.range, 40);
      if (payload.template.threat !== undefined) template.threat = text(payload.template.threat, 30);
      if (payload.template.notes !== undefined) template.notes = text(payload.template.notes, 500);
      if (payload.template.shields) {
        template.shields.max = Math.max(0, Math.floor(Number(payload.template.shields.max) || 0));
        template.shields.current = clamp(Math.floor(Number(payload.template.shields.current) || 0), 0, template.shields.max);
      }
      log(room, `DM updated enemy preset ${template.name}.`);
      break;
    }
    case 'dmUpsertTemplateSystem': {
      requireDm(session);
      const template = state.templates.find(item => item.id === payload.templateId);
      if (!template) throw new Error('Template not found.');
      const existing = template.systems.find(system => system.id === payload.system?.id);
      const normalized = normalizeSystem(payload.system || {}, existing);
      if (existing) Object.assign(existing, normalized); else template.systems.push(normalized);
      break;
    }
    case 'dmRemoveTemplateSystem': {
      requireDm(session);
      const template = state.templates.find(item => item.id === payload.templateId);
      if (!template || template.systems.length <= 1) throw new Error('Enemy preset must retain at least one system.');
      template.systems = template.systems.filter(system => system.id !== payload.systemId);
      break;
    }
    case 'dmUpsertTemplateWeapon': {
      requireDm(session);
      const template = state.templates.find(item => item.id === payload.templateId);
      if (!template) throw new Error('Template not found.');
      const existing = template.weapons.find(weapon => weapon.id === payload.weapon?.id);
      const normalized = normalizeWeapon(payload.weapon || {}, existing);
      if (existing) Object.assign(existing, normalized); else template.weapons.push(normalized);
      break;
    }
    case 'dmRemoveTemplateWeapon': {
      requireDm(session);
      const template = state.templates.find(item => item.id === payload.templateId);
      if (!template) throw new Error('Template not found.');
      template.weapons = template.weapons.filter(weapon => weapon.id !== payload.weaponId);
      break;
    }
    case 'dmDeleteTemplate': {
      requireDm(session);
      const template = state.templates.find(item => item.id === payload.templateId);
      if (!template) throw new Error('Template not found.');
      state.templates = state.templates.filter(t => t.id !== payload.templateId);
      log(room, `DM deleted enemy preset ${template.name}.`);
      break;
    }
    case 'dmLoadState': {
      requireDm(session);
      room.state = migrateState(payload.state, state.ship.name);
      log(room, 'DM loaded a saved encounter.');
      break;
    }
    case 'dmNewState': {
      requireDm(session);
      const upgradeLibrary = state.upgradeLibrary.map(preset => normalizeUpgradePreset(preset, preset));
      const templates = state.templates.map(template => normalizeTemplate(template, template));
      const dronePresets = state.dronePresets.map(preset => normalizeDronePreset(preset, preset));
      room.state = defaultState(payload.shipName || state.ship.name);
      room.state.upgradeLibrary = upgradeLibrary;
      room.state.templates = templates;
      room.state.dronePresets = dronePresets;
      log(room, 'DM started a new encounter.');
      break;
    }
    default:
      throw new Error('Unknown action.');
  }
}

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store'
  });
  res.end(data);
}

async function body(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 2_000_000) reject(new Error('Request body too large.'));
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('Invalid JSON.')); }
    });
    req.on('error', reject);
  });
}

function sessionFor(req, room) {
  const requestUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const sid = req.headers['x-session-id'] || requestUrl.searchParams.get('sessionId');
  if (!sid || !room.sessions.has(sid)) return null;
  const session = room.sessions.get(sid);
  session.lastSeen = Date.now();
  return session;
}

function broadcast(room) {
  for (const session of room.sessions.values()) {
    if (!session.streams) continue;
    const payload = `event: state\ndata: ${JSON.stringify(stateFor(room, session))}\n\n`;
    for (const res of [...session.streams]) {
      try { res.write(payload); } catch { session.streams.delete(res); }
    }
  }
}

function serveStatic(req, res, pathname) {
  let relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.normalize(path.join(PUBLIC_DIR, relative));
  if (!filePath.startsWith(PUBLIC_DIR)) return json(res, 403, { error: 'Forbidden' });
  fs.readFile(filePath, (err, data) => {
    if (err) {
      if (!path.extname(relative)) return serveStatic(req, res, '/index.html');
      return json(res, 404, { error: 'Not found' });
    }
    const ext = path.extname(filePath);
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
    const cacheControl = ext === '.html' || ext === '.js' ? 'no-cache, max-age=0' : 'public, max-age=3600';
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': cacheControl });
    res.end(data);
  });
}

function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;
        if (pathname === '/api/health') return json(res, 200, { ok: true, transport: 'http+sse', version: '6.15.0' });

      if (pathname === '/api/rooms' && req.method === 'POST') {
        const input = await body(req);
        const code = roomCode();
        const dmPin = /^\d{4}$/.test(String(input.dmPin || '')) ? String(input.dmPin) : '1234';
        const sid = id('session');
        const room = {
          code,
          dmPin,
          createdAt: Date.now(),
          sessions: new Map(),
          state: defaultState(input.shipName)
        };
        room.sessions.set(sid, { id: sid, name: text(input.playerName, 50) || 'Dungeon Master', role: 'dm', lastSeen: Date.now(), streams: new Set(), connected: false, targetId: null });
        rooms.set(code, room);
        return json(res, 201, { ok: true, code, sessionId: sid, role: 'dm', state: stateFor(room, room.sessions.get(sid)) });
      }

      const roomMatch = /^\/api\/rooms\/([A-Z0-9]{5})(?:\/(join|state|events|action|export))?$/.exec(pathname);
      if (roomMatch) {
        const code = roomMatch[1];
        const operation = roomMatch[2] || '';
        const room = rooms.get(code);
        if (!room) return json(res, 404, { error: 'Command room not found. Check the five-character code.' });

        if (operation === 'join' && req.method === 'POST') {
          const input = await body(req);
          const requestedRole = text(input.role, 20).toLowerCase();
          const asDm = requestedRole === 'dm' && String(input.dmPin || '') === room.dmPin;
          if (requestedRole === 'dm' && !asDm) return json(res, 403, { error: 'Incorrect DM PIN.' });
          const role = asDm ? 'dm' : (ROLES.includes(requestedRole) ? requestedRole : 'crew');
          const sid = id('session');
          room.sessions.set(sid, { id: sid, name: text(input.playerName, 50) || 'Crew Member', role, lastSeen: Date.now(), streams: new Set(), connected: false, targetId: null });
          log(room, `${room.sessions.get(sid).name} joined as ${role}.`);
          broadcast(room);
          return json(res, 200, { ok: true, code, sessionId: sid, role, state: stateFor(room, room.sessions.get(sid)) });
        }

        const session = sessionFor(req, room);
        if (!session) return json(res, 401, { error: 'Session expired. Return to the lobby and join again.' });

        if (operation === 'state' && req.method === 'GET') return json(res, 200, stateFor(room, session));
        if (operation === 'export' && req.method === 'GET') {
          requireDm(session);
          return json(res, 200, room.state);
        }
        if (operation === 'events' && req.method === 'GET') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'Connection': 'keep-alive',
            'X-Accel-Buffering': 'no'
          });
          res.write(`retry: 2000\nevent: state\ndata: ${JSON.stringify(stateFor(room, session))}\n\n`);
          session.streams.add(res);
          session.connected = true;
          broadcast(room);
          const keepalive = setInterval(() => { try { res.write(': keepalive\n\n'); } catch {} }, 20000);
          req.on('close', () => {
            clearInterval(keepalive);
            session.streams.delete(res);
            session.connected = session.streams.size > 0;
            broadcast(room);
          });
          return;
        }
        if (operation === 'action' && req.method === 'POST') {
          const input = await body(req);
          handleAction(room, session, input.type, input.payload || {});
          broadcast(room);
          return json(res, 200, { ok: true, state: stateFor(room, session) });
        }
      }

      if (pathname.startsWith('/api/')) return json(res, 404, { error: 'API route not found.' });
      return serveStatic(req, res, pathname);
    } catch (error) {
      console.error(error);
      return json(res, 400, { error: error.message || 'Request failed.' });
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const server = createServer();
  server.listen(port, '0.0.0.0', () => {
    console.log(`Spelljammer console listening on http://localhost:${port}`);
    console.log('Room creation transport: HTTP POST; live sync: Server-Sent Events');
  });
}

module.exports = { createServer, rooms, defaultState, effectiveWeapon, maxSpeed, playerShipAc, applyDamage, migrateState, systemUpgradeSums, effectiveSystemMax, effectiveShieldMax };
