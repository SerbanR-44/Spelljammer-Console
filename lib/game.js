const crypto = require('node:crypto');

const VERSION = '6.9.0';
const ROLES = ['Captain', 'Pilot', 'Gunner', 'Engineer', 'Lookout', 'DM'];
const HEADINGS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const MANEUVERS = ['Hold Course', 'Standard Turn', 'Hard Turn', 'Evasive Action', 'Ram'];
const uid = (prefix = 'id') => `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
const clamp = (n, min, max) => Math.max(min, Math.min(max, Number(n) || 0));
const sum = (items, fn) => items.reduce((n, item) => n + Number(fn(item) || 0), 0);
const pct = (value, max) => max <= 0 ? 0 : Math.round((value / max) * 100);
const escText = value => String(value ?? '').slice(0, 120);

const SYSTEM_BONUS_FIELDS = [
  'hpBonus', 'repairBonus', 'acBonus', 'maxSpeedBonus', 'toHitBonus',
  'damageBonus', 'magazineBonus', 'reserveBonus', 'shieldBonus'
];

function makeUpgrade(data = {}, type = 'system') {
  const upgrade = {
    id: data.id || uid('upgrade'),
    type,
    name: escText(data.name || 'Unnamed upgrade'),
    hpBonus: Number(data.hpBonus) || 0,
    repairBonus: Number(data.repairBonus) || 0,
    acBonus: Number(data.acBonus) || 0,
    maxSpeedBonus: Number(data.maxSpeedBonus) || 0,
    toHitBonus: Number(data.toHitBonus) || 0,
    damageBonus: Number(data.damageBonus) || 0,
    magazineBonus: Number(data.magazineBonus) || 0,
    reserveBonus: Number(data.reserveBonus) || 0,
    shieldBonus: Number(data.shieldBonus) || 0,
    createdAt: data.createdAt || Date.now()
  };
  if (type === 'weapon') {
    return { id: upgrade.id, type, name: upgrade.name, toHitBonus: upgrade.toHitBonus, damageBonus: upgrade.damageBonus, createdAt: upgrade.createdAt };
  }
  return upgrade;
}

function makeSystem(name, maxHp, category, baseAC = 0) {
  return { id: uid('system'), name, category, hp: maxHp, maxHp, baseAC, upgrades: [] };
}

function makeWeapon(name, arc, dice, magazine = 4, reserve = 12) {
  return {
    id: uid('weapon'), name, arc, dice, magazine, magazineMax: magazine,
    reserve, reserveMax: reserve, upgrades: [], reloading: false
  };
}

function defaultShip(name = 'Astral Wren') {
  return {
    name: escText(name),
    shields: 40,
    shieldsMax: 40,
    repairSupplies: 8,
    heading: 'N',
    speed: 0,
    maneuver: 'Hold Course',
    systems: [
      makeSystem('Hull Structure', 100, 'hull', 15),
      makeSystem('Helm', 40, 'helm'),
      makeSystem('Astral Sails', 40, 'propulsion'),
      makeSystem('Weapon Controls', 40, 'weapons'),
      makeSystem('Arcane Wards', 20, 'shields')
    ],
    weapons: [
      makeWeapon('Forward Ballista', 'Front', '3d10+2'),
      makeWeapon('Port Mangonel', 'Port', '4d10'),
      makeWeapon('Starboard Mangonel', 'Starboard', '4d10')
    ],
    shipUpgrades: [],
    selectedTargetId: null
  };
}

function defaultState(shipName) {
  return {
    version: VERSION,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    round: 1,
    phase: 'Command',
    alertOverride: null,
    ship: defaultShip(shipName),
    enemies: [],
    templates: [],
    upgradeLibrary: [],
    orders: [],
    log: [{ id: uid('log'), at: Date.now(), text: 'Command room commissioned.' }],
    crew: []
  };
}

function systemBonuses(system) {
  const out = Object.fromEntries(SYSTEM_BONUS_FIELDS.map(key => [key, 0]));
  for (const upgrade of system.upgrades || []) {
    for (const key of SYSTEM_BONUS_FIELDS) out[key] += Number(upgrade[key]) || 0;
  }
  return out;
}

function shipBonuses(ship) {
  const out = {
    hullBonus: 0, shieldBonus: 0, acBonus: 0, toHitBonus: 0,
    damageBonus: 0, magazineBonus: 0, reserveBonus: 0
  };
  for (const u of ship.shipUpgrades || []) {
    for (const key of Object.keys(out)) out[key] += Number(u[key]) || 0;
  }
  return out;
}

function effectiveSystemMax(system) {
  return Math.max(1, Number(system.maxHp || 0) + systemBonuses(system).hpBonus);
}

function systemPercent(system) {
  return pct(clamp(system.hp, 0, effectiveSystemMax(system)), effectiveSystemMax(system));
}

function findSystem(ship, categoryOrName) {
  const q = String(categoryOrName || '').toLowerCase();
  return ship.systems.find(s => String(s.category).toLowerCase() === q || String(s.name).toLowerCase() === q);
}

function hullTotals(ship) {
  const baseMax = sum(ship.systems, effectiveSystemMax);
  const baseCurrent = sum(ship.systems, s => clamp(s.hp, 0, effectiveSystemMax(s)));
  const globalHullBonus = ship.shipUpgrades ? shipBonuses(ship).hullBonus : 0;
  const max = Math.max(1, baseMax + globalHullBonus);
  const current = clamp(baseCurrent + globalHullBonus, 0, max);
  return { current, max, percent: pct(current, max) };
}

function helmSpeedLimit(ship) {
  const helm = findSystem(ship, 'helm');
  if (!helm) return 0;
  const base = systemPercent(helm) >= 100 ? 8 : systemPercent(helm) >= 75 ? 6 : systemPercent(helm) >= 50 ? 4 : systemPercent(helm) >= 25 ? 2 : 0;
  return clamp(base + systemBonuses(helm).maxSpeedBonus, 0, 12);
}

function pilotToHit(ship) {
  const speedMods = { 0: 3, 1: 2, 2: 1, 3: 0, 4: -1, 5: -2, 6: -3, 7: -4, 8: -5, 9: -6, 10: -7, 11: -8, 12: -9 };
  const maneuverMods = { 'Hold Course': 2, 'Standard Turn': 1, 'Hard Turn': -1, 'Evasive Action': -2, Ram: 0 };
  return (speedMods[ship.speed] ?? -9) + (maneuverMods[ship.maneuver] ?? 0);
}

function weaponControlsDiceLoss(ship) {
  const controls = findSystem(ship, 'weapons') || findSystem(ship, 'Weapon Controls');
  if (!controls) return 0;
  return Math.floor((100 - systemPercent(controls)) / 25);
}

function parseDice(expression) {
  const match = String(expression || '').trim().match(/^(\d+)d(\d+)([+-]\d+)?$/i);
  return match ? { count: Number(match[1]), sides: Number(match[2]), flat: Number(match[3] || 0) } : null;
}

function effectiveDice(ship, weapon) {
  const parsed = parseDice(weapon.dice);
  if (!parsed) return weapon.dice;
  const count = Math.max(0, parsed.count - weaponControlsDiceLoss(ship));
  const flat = parsed.flat ? (parsed.flat > 0 ? `+${parsed.flat}` : String(parsed.flat)) : '';
  return count ? `${count}d${parsed.sides}${flat}` : 'Cannot fire';
}

function weaponBonuses(ship, weapon) {
  const global = shipBonuses(ship);
  const controls = findSystem(ship, 'weapons') || { upgrades: [] };
  const system = systemBonuses(controls);
  const localHit = sum(weapon.upgrades || [], u => u.toHitBonus);
  const localDamage = sum(weapon.upgrades || [], u => u.damageBonus);
  return {
    pilot: pilotToHit(ship),
    shipToHit: global.toHitBonus,
    systemToHit: system.toHitBonus,
    weaponToHit: localHit,
    totalToHit: pilotToHit(ship) + global.toHitBonus + system.toHitBonus + localHit,
    shipDamage: global.damageBonus,
    systemDamage: system.damageBonus,
    weaponDamage: localDamage,
    totalDamage: global.damageBonus + system.damageBonus + localDamage
  };
}

function ammoCaps(ship, weapon) {
  const global = shipBonuses(ship);
  const controls = findSystem(ship, 'weapons') || { upgrades: [] };
  const local = systemBonuses(controls);
  return {
    magazineMax: Math.max(0, Number(weapon.magazineMax || 0) + global.magazineBonus + local.magazineBonus),
    reserveMax: Math.max(0, Number(weapon.reserveMax || 0) + global.reserveBonus + local.reserveBonus)
  };
}

function evasionAC(ship) {
  const helm = findSystem(ship, 'helm');
  if (!helm || systemPercent(helm) <= 0 || ship.maneuver !== 'Evasive Action') return 0;
  if (ship.speed >= 1 && ship.speed <= 4) return 1;
  if (ship.speed >= 5) return 2;
  return 0;
}

function armorClass(ship) {
  const hull = findSystem(ship, 'hull') || findSystem(ship, 'Hull Structure');
  const base = Number(hull?.baseAC) || 10;
  const global = shipBonuses(ship).acBonus;
  const system = hull ? systemBonuses(hull).acBonus : 0;
  const evasion = evasionAC(ship);
  return { base, shipUpgrade: global, systemUpgrade: system, evasion, total: base + global + system + evasion };
}

function shieldMax(ship) {
  const wards = findSystem(ship, 'shields');
  return Math.max(0, Number(ship.shieldsMax || 0) + shipBonuses(ship).shieldBonus + (wards ? systemBonuses(wards).shieldBonus : 0));
}

function alertLevel(ship) {
  const hull = hullTotals(ship);
  if (hull.percent <= 50) return 'Red';
  if (ship.shields <= 0) return 'Yellow';
  return 'Green';
}

function statusFromPercent(percent) {
  if (percent <= 0) return 'Destroyed';
  if (percent <= 25) return 'Critical';
  if (percent <= 50) return 'Damaged';
  if (percent <= 75) return 'Strained';
  return 'Operational';
}

function addLog(state, text) {
  state.log.unshift({ id: uid('log'), at: Date.now(), text: escText(text).slice(0, 240) });
  state.log = state.log.slice(0, 120);
  state.updatedAt = Date.now();
}

function randomOperationalSystem(systems, rng = Math.random) {
  const operational = systems.filter(s => Number(s.hp) > 0);
  if (!operational.length) return null;
  return operational[Math.floor(rng() * operational.length)];
}

function applyDamageToShip(ship, amount, { bypassShields = false, rng = Math.random } = {}) {
  let remaining = Math.max(0, Number(amount) || 0);
  let shieldDamage = 0;
  if (!bypassShields && ship.shields > 0) {
    shieldDamage = Math.min(ship.shields, remaining);
    ship.shields -= shieldDamage;
    remaining -= shieldDamage;
  }
  const target = remaining > 0 ? randomOperationalSystem(ship.systems, rng) : null;
  const systemDamage = target ? Math.min(target.hp, remaining) : 0;
  if (target) target.hp -= systemDamage;
  if (ship.speed > helmSpeedLimit(ship)) ship.speed = helmSpeedLimit(ship);
  return { shieldDamage, systemDamage, systemId: target?.id || null, systemName: target?.name || null };
}

function makeEnemy(data = {}) {
  const names = Array.isArray(data.systems) && data.systems.length ? data.systems : [
    { name: 'Hull Structure', hp: 90, maxHp: 90, category: 'hull' },
    { name: 'Helm', hp: 30, maxHp: 30, category: 'helm' },
    { name: 'Weapon Controls', hp: 30, maxHp: 30, category: 'weapons' }
  ];
  return {
    id: data.id || uid('enemy'), name: escText(data.name || 'Unknown Vessel'), ac: Number(data.ac) || 14,
    shields: Number(data.shields ?? 25), shieldsMax: Number(data.shieldsMax ?? data.shields ?? 25),
    bearing: data.bearing || 'Front',
    systems: names.map(s => ({ id: s.id || uid('esys'), name: escText(s.name), category: s.category || 'other', hp: Number(s.hp ?? s.maxHp) || 1, maxHp: Number(s.maxHp ?? s.hp) || 1 })),
    weapons: (data.weapons || [{ name: 'Arcane Cannon', dice: '3d10' }]).map(w => ({ id: w.id || uid('eweapon'), name: escText(w.name), dice: escText(w.dice) })),
    reveal: { hull: false, shields: false, ac: false, weapons: false, systems: false, ...(data.reveal || {}) },
    revealedSystemIds: [...(data.revealedSystemIds || [])]
  };
}

function migrateState(input = {}) {
  const state = structuredClone(input);
  state.version = VERSION;
  state.ship ||= defaultShip();
  state.ship.systems ||= defaultShip().systems;
  if (!state.ship.systems.length && state.ship.hullMax) state.ship.systems = [makeSystem('Hull Structure', state.ship.hullMax, 'hull', state.ship.ac || 15)];
  for (const system of state.ship.systems) {
    system.id ||= uid('system'); system.category ||= system.name === 'Hull Structure' ? 'hull' : 'other';
    system.maxHp = Number(system.maxHp || system.hp || 1); system.hp = clamp(system.hp ?? system.maxHp, 0, Number.MAX_SAFE_INTEGER);
    system.upgrades = (system.upgrades || []).map(u => makeUpgrade(u, 'system'));
    if (system.category === 'hull') system.baseAC = Number(system.baseAC ?? state.ship.ac ?? 15);
  }
  state.ship.weapons ||= [];
  for (const weapon of state.ship.weapons) {
    weapon.id ||= uid('weapon'); weapon.arc ||= 'Front'; weapon.dice ||= '1d10';
    weapon.magazineMax = Number(weapon.magazineMax ?? weapon.maxAmmo ?? 4);
    weapon.magazine = clamp(weapon.magazine ?? weapon.ammo ?? weapon.magazineMax, 0, Number.MAX_SAFE_INTEGER);
    weapon.reserveMax = Number(weapon.reserveMax ?? weapon.magazineMax * 3);
    weapon.reserve = clamp(weapon.reserve ?? weapon.reserveMax, 0, Number.MAX_SAFE_INTEGER);
    weapon.upgrades = (weapon.upgrades || []).map(u => makeUpgrade(u, 'weapon'));
    if ((!weapon.upgrades.length) && (weapon.toHitBonus || weapon.damageBonus)) weapon.upgrades.push(makeUpgrade({ name: 'Legacy weapon upgrade', toHitBonus: weapon.toHitBonus, damageBonus: weapon.damageBonus }, 'weapon'));
  }
  state.ship.shipUpgrades ||= state.ship.upgrades || [];
  state.ship.heading = HEADINGS.includes(state.ship.heading) ? state.ship.heading : HEADINGS[Number(state.ship.heading) % 8] || 'N';
  state.ship.maneuver = MANEUVERS.includes(state.ship.maneuver) ? state.ship.maneuver : 'Hold Course';
  state.ship.speed = clamp(state.ship.speed, 0, helmSpeedLimit(state.ship));
  state.ship.shieldsMax = Number(state.ship.shieldsMax ?? 0); state.ship.shields = clamp(state.ship.shields, 0, shieldMax(state.ship));
  state.enemies = (state.enemies || []).map(makeEnemy);
  state.templates ||= []; state.upgradeLibrary ||= []; state.orders ||= []; state.log ||= []; state.crew ||= [];
  state.round ||= 1; state.phase ||= 'Command'; state.createdAt ||= Date.now(); state.updatedAt = Date.now();
  return state;
}

function derivedState(state) {
  const ship = state.ship;
  return {
    hull: hullTotals(ship), ac: armorClass(ship), shieldMax: shieldMax(ship),
    alert: state.alertOverride || alertLevel(ship), speedLimit: helmSpeedLimit(ship),
    pilotToHit: pilotToHit(ship),
    systems: ship.systems.map(s => ({ id: s.id, percent: systemPercent(s), status: statusFromPercent(systemPercent(s)), max: effectiveSystemMax(s), bonuses: systemBonuses(s) })),
    weapons: ship.weapons.map(w => ({ id: w.id, dice: effectiveDice(ship, w), bonuses: weaponBonuses(ship, w), ammoCaps: ammoCaps(ship, w) }))
  };
}

function publicView(state, role = 'Lookout', isDM = false) {
  const clean = structuredClone(state);
  const derived = derivedState(state);
  clean.derived = derived;
  if (!isDM) {
    clean.templates = [];
    clean.upgradeLibrary = [];
    clean.derived.systems = clean.derived.systems.map(({ max, ...visible }) => visible);
    clean.ship.systems = clean.ship.systems.map(s => ({
      id: s.id, name: s.name, category: s.category, percent: systemPercent(s),
      status: statusFromPercent(systemPercent(s)), baseAC: s.category === 'hull' ? s.baseAC : undefined,
      upgrades: (s.upgrades || []).map(u => ({ id: u.id, name: u.name }))
    }));
    clean.enemies = clean.enemies.map(enemy => {
      const hull = hullTotals(enemy);
      return {
        id: enemy.id, name: enemy.name, bearing: enemy.bearing,
        hull: enemy.reveal.hull ? `${hull.percent}%` : 'CLASSIFIED',
        shields: enemy.reveal.shields ? `${pct(enemy.shields, enemy.shieldsMax)}%` : 'CLASSIFIED',
        ac: enemy.reveal.ac ? enemy.ac : 'CLASSIFIED',
        weapons: enemy.reveal.weapons ? enemy.weapons : 'CLASSIFIED',
        systems: enemy.reveal.systems ? enemy.systems.map(s => enemy.revealedSystemIds.includes(s.id) ? ({ id: s.id, name: s.name, percent: pct(s.hp, s.maxHp), status: statusFromPercent(pct(s.hp, s.maxHp)) }) : ({ id: s.id, name: s.name, status: 'CLASSIFIED' })) : 'CLASSIFIED'
      };
    });
  }
  clean.sessionRole = role;
  clean.isDM = isDM;
  return clean;
}

function requireDM(isDM) {
  if (!isDM) throw Object.assign(new Error('DM authorization required.'), { status: 403 });
}

function findById(list, id, label) {
  const item = list.find(x => x.id === id);
  if (!item) throw Object.assign(new Error(`${label} not found.`), { status: 404 });
  return item;
}

function applyAction(state, action, payload = {}, context = {}) {
  const { isDM = false, role = 'Lookout', rng = Math.random } = context;
  const ship = state.ship;
  switch (action) {
    case 'pilot:set': {
      if (!(isDM || role === 'Pilot')) throw Object.assign(new Error('Pilot or DM role required.'), { status: 403 });
      if (payload.heading && HEADINGS.includes(payload.heading)) ship.heading = payload.heading;
      if (payload.maneuver && MANEUVERS.includes(payload.maneuver)) ship.maneuver = payload.maneuver;
      if (payload.speed !== undefined) ship.speed = clamp(payload.speed, 0, helmSpeedLimit(ship));
      addLog(state, `${role} set ${ship.heading}, speed ${ship.speed}, ${ship.maneuver}.`); break;
    }
    case 'captain:order': {
      if (!(isDM || role === 'Captain')) throw Object.assign(new Error('Captain or DM role required.'), { status: 403 });
      const order = { id: uid('order'), to: ROLES.includes(payload.to) ? payload.to : 'Crew', priority: payload.priority || 'Normal', text: escText(payload.text), at: Date.now(), acknowledgedBy: [] };
      if (!order.text) throw new Error('Order text is required.');
      state.orders.unshift(order); addLog(state, `Order to ${order.to}: ${order.text}`); break;
    }
    case 'order:ack': {
      const order = findById(state.orders, payload.orderId, 'Order');
      if (!order.acknowledgedBy.includes(role)) order.acknowledgedBy.push(role);
      addLog(state, `${role} acknowledged an order.`); break;
    }
    case 'system:add': {
      requireDM(isDM); const system = makeSystem(escText(payload.name || 'New System'), Math.max(1, Number(payload.maxHp) || 10), payload.category || 'other', Number(payload.baseAC) || 0);
      ship.systems.push(system); addLog(state, `DM installed system: ${system.name}.`); break;
    }
    case 'system:update': {
      requireDM(isDM); const s = findById(ship.systems, payload.systemId, 'System');
      if (payload.name !== undefined) s.name = escText(payload.name);
      if (payload.category !== undefined) s.category = escText(payload.category);
      if (payload.maxHp !== undefined) s.maxHp = Math.max(1, Number(payload.maxHp) || 1);
      if (payload.hp !== undefined) s.hp = clamp(payload.hp, 0, effectiveSystemMax(s));
      if (payload.baseAC !== undefined && s.category === 'hull') s.baseAC = Number(payload.baseAC) || 0;
      if (ship.speed > helmSpeedLimit(ship)) ship.speed = helmSpeedLimit(ship);
      addLog(state, `DM updated ${s.name}.`); break;
    }
    case 'system:delete': {
      requireDM(isDM); const s = findById(ship.systems, payload.systemId, 'System');
      ship.systems = ship.systems.filter(x => x.id !== s.id); addLog(state, `DM removed ${s.name}.`); break;
    }
    case 'systemUpgrade:add': {
      requireDM(isDM); const s = findById(ship.systems, payload.systemId, 'System');
      const upgrade = makeUpgrade(payload.upgrade, 'system');
      const oldMax = effectiveSystemMax(s); s.upgrades.push(upgrade); const newMax = effectiveSystemMax(s);
      if (newMax > oldMax) s.hp += newMax - oldMax;
      if (s.category === 'shields' && upgrade.shieldBonus > 0) ship.shields += upgrade.shieldBonus;
      addLog(state, `Installed ${upgrade.name} on ${s.name}.`); break;
    }
    case 'systemUpgrade:delete': {
      requireDM(isDM); const s = findById(ship.systems, payload.systemId, 'System'); const u = findById(s.upgrades, payload.upgradeId, 'System upgrade');
      s.upgrades = s.upgrades.filter(x => x.id !== u.id); s.hp = Math.min(s.hp, effectiveSystemMax(s)); ship.shields = Math.min(ship.shields, shieldMax(ship));
      if (ship.speed > helmSpeedLimit(ship)) ship.speed = helmSpeedLimit(ship);
      for (const w of ship.weapons) { const caps = ammoCaps(ship, w); w.magazine = Math.min(w.magazine, caps.magazineMax); w.reserve = Math.min(w.reserve, caps.reserveMax); }
      addLog(state, `Removed ${u.name} from ${s.name}.`); break;
    }
    case 'shipUpgrade:add': {
      requireDM(isDM); const u = { id: uid('shipup'), type: 'ship', name: escText(payload.name || 'Ship upgrade'), hullBonus: Number(payload.hullBonus)||0, shieldBonus: Number(payload.shieldBonus)||0, acBonus: Number(payload.acBonus)||0, toHitBonus: Number(payload.toHitBonus)||0, damageBonus: Number(payload.damageBonus)||0, magazineBonus: Number(payload.magazineBonus)||0, reserveBonus: Number(payload.reserveBonus)||0 };
      ship.shipUpgrades.push(u); ship.shields += Math.max(0, u.shieldBonus); addLog(state, `Installed ship upgrade: ${u.name}.`); break;
    }
    case 'shipUpgrade:delete': {
      requireDM(isDM); const u = findById(ship.shipUpgrades, payload.upgradeId, 'Ship upgrade'); ship.shipUpgrades = ship.shipUpgrades.filter(x => x.id !== u.id); ship.shields = Math.min(ship.shields, shieldMax(ship)); addLog(state, `Removed ship upgrade: ${u.name}.`); break;
    }
    case 'weapon:add': {
      requireDM(isDM); const w = makeWeapon(escText(payload.name || 'New Weapon'), payload.arc || 'Front', payload.dice || '1d10', Math.max(0, Number(payload.magazineMax) || 4), Math.max(0, Number(payload.reserveMax) || 12)); ship.weapons.push(w); addLog(state, `Installed weapon: ${w.name}.`); break;
    }
    case 'weapon:delete': {
      requireDM(isDM); const w = findById(ship.weapons, payload.weaponId, 'Weapon'); ship.weapons = ship.weapons.filter(x => x.id !== w.id); addLog(state, `Removed weapon: ${w.name}.`); break;
    }
    case 'weapon:update': {
      requireDM(isDM); const w = findById(ship.weapons, payload.weaponId, 'Weapon');
      for (const key of ['name','arc','dice']) if (payload[key] !== undefined) w[key] = escText(payload[key]);
      for (const key of ['magazine','magazineMax','reserve','reserveMax']) if (payload[key] !== undefined) w[key] = Math.max(0, Number(payload[key]) || 0);
      const caps = ammoCaps(ship, w); w.magazine = Math.min(w.magazine, caps.magazineMax); w.reserve = Math.min(w.reserve, caps.reserveMax); addLog(state, `DM updated ${w.name}.`); break;
    }
    case 'weaponUpgrade:add': {
      requireDM(isDM); const w = findById(ship.weapons, payload.weaponId, 'Weapon'); const u = makeUpgrade(payload.upgrade, 'weapon'); w.upgrades.push(u); addLog(state, `Installed ${u.name} on ${w.name}.`); break;
    }
    case 'weaponUpgrade:delete': {
      requireDM(isDM); const w = findById(ship.weapons, payload.weaponId, 'Weapon'); const u = findById(w.upgrades, payload.upgradeId, 'Weapon upgrade'); w.upgrades = w.upgrades.filter(x => x.id !== u.id); addLog(state, `Removed ${u.name} from ${w.name}.`); break;
    }
    case 'weapon:reload': {
      if (!(isDM || role === 'Gunner')) throw Object.assign(new Error('Gunner or DM role required.'), { status: 403 });
      const w = findById(ship.weapons, payload.weaponId, 'Weapon'); const caps = ammoCaps(ship, w); const needed = Math.max(0, caps.magazineMax - w.magazine); const moved = Math.min(needed, w.reserve); if (!moved) throw new Error('No reserve ammunition available.'); w.magazine += moved; w.reserve -= moved; addLog(state, `${w.name} reloaded ${moved} round${moved===1?'':'s'}.`); break;
    }
    case 'weapon:fire': {
      if (!(isDM || role === 'Gunner')) throw Object.assign(new Error('Gunner or DM role required.'), { status: 403 });
      const w = findById(ship.weapons, payload.weaponId, 'Weapon'); const enemy = findById(state.enemies, payload.enemyId, 'Enemy');
      if (effectiveDice(ship, w) === 'Cannot fire') throw new Error('Weapon Controls integrity is too low to fire this weapon.');
      if (w.magazine <= 0) throw new Error('Weapon magazine is empty.');
      if (String(w.arc).toLowerCase() !== 'all' && String(w.arc).toLowerCase() !== String(enemy.bearing).toLowerCase()) throw new Error(`${w.name} cannot bear on a ${enemy.bearing} target.`);
      w.magazine -= 1; const rolled = Math.max(0, Number(payload.damage) || 0); const total = rolled + weaponBonuses(ship,w).totalDamage;
      const result = applyDamageToShip(enemy, total, { rng }); addLog(state, `${w.name} hit ${enemy.name} for ${total}; ${result.systemName || 'shields'} was struck.`); break;
    }
    case 'damage:incoming': {
      requireDM(isDM); const result = applyDamageToShip(ship, payload.amount, { bypassShields: !!payload.bypassShields, rng }); addLog(state, `Incoming damage: ${result.shieldDamage} shields, ${result.systemDamage} to ${result.systemName || 'no system'}.`); break;
    }
    case 'repair:system': {
      if (!(isDM || role === 'Engineer')) throw Object.assign(new Error('Engineer or DM role required.'), { status: 403 });
      if (ship.repairSupplies <= 0) throw new Error('No repair supplies remain.'); const s = findById(ship.systems, payload.systemId, 'System'); const amount = 10 + systemBonuses(s).repairBonus; const healed = Math.min(amount, effectiveSystemMax(s) - s.hp); if (healed <= 0) throw new Error('System is already fully repaired.'); s.hp += healed; ship.repairSupplies -= 1; addLog(state, `${s.name} repaired for ${healed} HP; 1 supply spent.`); break;
    }
    case 'enemy:add': {
      requireDM(isDM); const enemy = makeEnemy(payload); state.enemies.push(enemy); addLog(state, `Contact added: ${enemy.name}.`); break;
    }
    case 'enemy:delete': {
      requireDM(isDM); const e = findById(state.enemies, payload.enemyId, 'Enemy'); state.enemies = state.enemies.filter(x => x.id !== e.id); addLog(state, `Contact removed: ${e.name}.`); break;
    }
    case 'enemy:reveal': {
      requireDM(isDM); const e = findById(state.enemies, payload.enemyId, 'Enemy'); if (payload.field === 'system') { const id = payload.systemId; e.revealedSystemIds = payload.value ? [...new Set([...e.revealedSystemIds, id])] : e.revealedSystemIds.filter(x => x !== id); } else if (Object.hasOwn(e.reveal, payload.field)) e.reveal[payload.field] = !!payload.value; break;
    }
    case 'template:save': {
      requireDM(isDM); const enemy = findById(state.enemies, payload.enemyId, 'Enemy'); state.templates.push({ id: uid('template'), name: escText(payload.name || enemy.name), enemy: structuredClone(enemy) }); addLog(state, `Saved enemy template: ${payload.name || enemy.name}.`); break;
    }
    case 'template:spawn': {
      requireDM(isDM); const t = findById(state.templates, payload.templateId, 'Template'); const e = makeEnemy({ ...structuredClone(t.enemy), id: undefined, name: payload.name || t.enemy.name }); state.enemies.push(e); addLog(state, `Deployed ${e.name} from template.`); break;
    }
    case 'library:add': {
      requireDM(isDM); const type = ['system','weapon','ship'].includes(payload.type) ? payload.type : 'system'; let preset;
      if (type === 'ship') preset = { ...payload.upgrade, id: uid('preset'), type, name: escText(payload.upgrade?.name || 'Ship preset') };
      else preset = makeUpgrade({ ...(payload.upgrade || {}), id: uid('preset') }, type);
      state.upgradeLibrary.push(preset); addLog(state, `Saved ${preset.name} to Upgrade Library.`); break;
    }
    case 'library:delete': {
      requireDM(isDM); const p = findById(state.upgradeLibrary, payload.presetId, 'Preset'); state.upgradeLibrary = state.upgradeLibrary.filter(x => x.id !== p.id); addLog(state, `Deleted library preset ${p.name}.`); break;
    }
    case 'library:install': {
      requireDM(isDM); const p = findById(state.upgradeLibrary, payload.presetId, 'Preset');
      if (p.type === 'system') return applyAction(state, 'systemUpgrade:add', { systemId: payload.targetId, upgrade: { ...p, id: undefined } }, context);
      if (p.type === 'weapon') return applyAction(state, 'weaponUpgrade:add', { weaponId: payload.targetId, upgrade: { ...p, id: undefined } }, context);
      if (p.type === 'ship') return applyAction(state, 'shipUpgrade:add', { ...p, id: undefined }, context);
      break;
    }
    case 'round:set': {
      requireDM(isDM); state.round = Math.max(1, Number(payload.round) || 1); state.phase = escText(payload.phase || state.phase); addLog(state, `Round ${state.round}: ${state.phase}.`); break;
    }
    default: throw Object.assign(new Error(`Unknown action: ${action}`), { status: 400 });
  }
  state.updatedAt = Date.now();
  return state;
}

module.exports = {
  VERSION, ROLES, HEADINGS, MANEUVERS, SYSTEM_BONUS_FIELDS, uid, clamp, pct,
  defaultState, defaultShip, makeEnemy, makeUpgrade, migrateState, publicView,
  applyAction, derivedState, systemBonuses, shipBonuses, effectiveSystemMax,
  systemPercent, hullTotals, helmSpeedLimit, pilotToHit, effectiveDice,
  weaponBonuses, ammoCaps, armorClass, shieldMax, applyDamageToShip, statusFromPercent
};
