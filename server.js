"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, "public");
const rooms = new Map();
const MAX_BODY = 2 * 1024 * 1024;

const clone = value => JSON.parse(JSON.stringify(value));
const id = prefix => `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
const clamp = (n, min, max) => Math.min(max, Math.max(min, Number(n) || 0));
const text = (v, max = 120) => String(v ?? "").trim().slice(0, max);
const num = (v, fallback = 0) => Number.isFinite(Number(v)) ? Number(v) : fallback;
const bool = v => v === true || v === "true";
const percent = (current, maximum) => maximum > 0 ? Math.round(current / maximum * 100) : 0;

function weapon(data = {}) {
  const magazineMax = clamp(data.magazineMax ?? data.maxAmmo ?? 1, 0, 9999);
  const reserveMax = clamp(data.reserveMax ?? 0, 0, 99999);
  return {
    id: text(data.id, 80) || id("wpn"),
    name: text(data.name) || "Unnamed Weapon",
    damage: text(data.damage, 40) || "1d10",
    toHit: num(data.toHit),
    mount: ["Front", "Port", "Starboard", "Turret"].includes(data.mount) ? data.mount : "Front",
    magazine: clamp(data.magazine ?? data.ammo ?? magazineMax, 0, magazineMax),
    magazineMax,
    reserve: clamp(data.reserve ?? reserveMax, 0, reserveMax),
    reserveMax,
    status: ["Operational", "Damaged", "Disabled"].includes(data.status) ? data.status : "Operational",
    upgrades: Array.isArray(data.upgrades) ? data.upgrades.map(upgrade) : []
  };
}

function upgrade(data = {}) {
  return {
    id: text(data.id, 80) || id("upg"), name: text(data.name) || "Upgrade",
    hp: num(data.hp), shields: num(data.shields), ac: num(data.ac), speed: num(data.speed),
    toHit: num(data.toHit), damage: num(data.damage), magazine: num(data.magazine),
    reserve: num(data.reserve), repair: num(data.repair)
  };
}

function system(data = {}) {
  const maxHp = clamp(data.maxHp ?? 25, 0, 99999);
  return {
    id: text(data.id, 80) || id("sys"), name: text(data.name) || "Ship System",
    hp: clamp(data.hp ?? maxHp, 0, maxHp), maxHp, baseAC: clamp(data.baseAC ?? 0, 0, 99),
    upgrades: Array.isArray(data.upgrades) ? data.upgrades.map(upgrade) : []
  };
}

function enemy(data = {}) {
  const maxHull = clamp(data.maxHull ?? data.hull ?? 100, 1, 99999);
  const maxShields = clamp(data.maxShields ?? data.shields ?? 0, 0, 99999);
  return {
    id: text(data.id, 80) || id("enemy"), name: text(data.name) || "Enemy Ship",
    hull: clamp(data.hull ?? maxHull, 0, maxHull), maxHull,
    shields: clamp(data.shields ?? maxShields, 0, maxShields), maxShields,
    ac: clamp(data.ac ?? 10, 0, 99), range: text(data.range, 60) || "Medium",
    threat: text(data.threat, 60) || "Unknown", notes: text(data.notes, 1000),
    initiative: data.initiative === "" || data.initiative == null ? null : num(data.initiative),
    systems: (Array.isArray(data.systems) && data.systems.length ? data.systems : [
      { name: "Hull Structure", maxHp: Math.ceil(maxHull * .4) },
      { name: "Helm", maxHp: Math.ceil(maxHull * .2) },
      { name: "Weapon Controls", maxHp: Math.ceil(maxHull * .2) },
      { name: "Arcane Wards", maxHp: Math.ceil(maxHull * .2) }
    ]).map(system),
    weapons: (Array.isArray(data.weapons) ? data.weapons : []).map(weapon),
    reveals: {
      hull: bool(data.reveals?.hull), shields: bool(data.reveals?.shields),
      ac: bool(data.reveals?.ac), weapons: bool(data.reveals?.weapons),
      systems: Array.isArray(data.reveals?.systems) ? data.reveals.systems.map(String) : []
    }
  };
}

function drone(data = {}) {
  const maxHp = clamp(data.maxHp ?? data.hp ?? 20, 1, 99999);
  return {
    id: text(data.id, 80) || id("drone"), name: text(data.name) || "Allied Drone",
    hp: clamp(data.hp ?? maxHp, 0, maxHp), maxHp, ac: clamp(data.ac ?? 12, 0, 99),
    notes: text(data.notes, 1000), initiative: data.initiative === "" || data.initiative == null ? null : num(data.initiative),
    weapons: (Array.isArray(data.weapons) ? data.weapons : []).map(weapon)
  };
}

function preset(data, kind) {
  const payload = kind === "drone" ? drone(data.payload || data) : enemy(data.payload || data);
  delete payload.id; payload.initiative = null;
  return { id: text(data.id, 80) || id(`${kind}preset`), name: text(data.name) || payload.name, payload };
}

function baseState() {
  const systems = [
    system({ name: "Hull Structure", maxHp: 60, baseAC: 12 }),
    system({ name: "Helm", maxHp: 30 }), system({ name: "Weapon Controls", maxHp: 30 }),
    system({ name: "Arcane Wards", maxHp: 30, baseAC: 2 }), system({ name: "Astral Sails", maxHp: 25 }),
    system({ name: "Life Support", maxHp: 25 })
  ];
  return {
    schemaVersion: 13, appVersion: "6.13.0", updatedAt: new Date().toISOString(),
    ship: {
      name: "The Astral Wren", shields: 40, maxShields: 40, repairSupplies: 10,
      systems,
      weapons: [weapon({ name: "Ballista", damage: "3d10", toHit: 2, mount: "Front", magazineMax: 1, reserveMax: 5 })],
      upgrades: [],
      helm: { heading: "North", speed: 0, maneuver: "Hold Course", engagementSide: "Front" }
    },
    enemies: [], drones: [], enemyPresets: [], dronePresets: [], upgradeLibrary: [],
    combat: { round: 1, playerInitiative: null, activeId: "player", alert: "GREEN" },
    orders: [], log: [{ id: id("log"), at: new Date().toISOString(), text: "Command room initialized." }]
  };
}

function migrate(raw) {
  const fresh = baseState();
  if (!raw || typeof raw !== "object") return fresh;
  const out = { ...fresh, ...clone(raw) };
  const s = raw.ship || {};
  out.ship = {
    ...fresh.ship, ...s,
    shields: clamp(s.shields ?? fresh.ship.shields, 0, s.maxShields ?? fresh.ship.maxShields),
    maxShields: clamp(s.maxShields ?? fresh.ship.maxShields, 0, 99999),
    repairSupplies: clamp(s.repairSupplies ?? fresh.ship.repairSupplies, 0, 99999),
    systems: (Array.isArray(s.systems) && s.systems.length ? s.systems : fresh.ship.systems).map(system),
    weapons: (Array.isArray(s.weapons) ? s.weapons : fresh.ship.weapons).map(weapon),
    upgrades: (Array.isArray(s.upgrades) ? s.upgrades : []).map(upgrade),
    helm: { ...fresh.ship.helm, ...(s.helm || {}) }
  };
  out.enemies = (Array.isArray(raw.enemies) ? raw.enemies : []).map(enemy);
  out.drones = (Array.isArray(raw.drones) ? raw.drones : []).map(drone);
  out.enemyPresets = (Array.isArray(raw.enemyPresets) ? raw.enemyPresets : raw.createdShips || []).map(p => preset(p, "enemy"));
  out.dronePresets = (Array.isArray(raw.dronePresets) ? raw.dronePresets : []).map(p => preset(p, "drone"));
  out.upgradeLibrary = (Array.isArray(raw.upgradeLibrary) ? raw.upgradeLibrary : []).map(upgrade);
  out.combat = { ...fresh.combat, ...(raw.combat || {}) };
  out.orders = Array.isArray(raw.orders) ? raw.orders : [];
  out.log = Array.isArray(raw.log) ? raw.log.slice(-500) : fresh.log;
  out.schemaVersion = 13; out.appVersion = "6.13.0"; out.updatedAt = new Date().toISOString();
  return out;
}

function totalSystemHp(ship, max = false) { return ship.systems.reduce((n, s) => n + (max ? s.maxHp : s.hp), 0); }
function shipAC(ship) {
  const hull = ship.systems.find(s => /hull/i.test(s.name));
  const shield = ship.systems.find(s => /shield|ward/i.test(s.name));
  const sumUps = list => (list || []).reduce((n, u) => n + num(u.ac), 0);
  const hullAC = hull?.hp > 0 ? num(hull.baseAC) + sumUps(hull.upgrades) : 0;
  const shieldAC = ship.shields > 0 && shield?.hp > 0 ? num(shield.baseAC) + sumUps(shield.upgrades) : 0;
  const shipUp = sumUps(ship.upgrades);
  const helm = ship.systems.find(s => /helm/i.test(s.name));
  const evasion = helm?.hp > 0 && ship.helm.maneuver === "Evasive Action" && ship.helm.speed > 0 ? (ship.helm.speed <= 4 ? 1 : 2) : 0;
  return hullAC + shieldAC + shipUp + evasion;
}
function condition(current, maximum) { const p = percent(current, maximum); return p === 100 ? "Pristine" : p >= 75 ? "Lightly Damaged" : p >= 50 ? "Damaged" : p >= 25 ? "Heavily Damaged" : p > 0 ? "Critical" : "Destroyed"; }
function clientRole(room, clientId) { return room.members.get(clientId)?.role || "Spectator"; }
function requireDM(room, clientId) { if (clientRole(room, clientId) !== "DM") throw new Error("DM authorization required."); }
function find(list, itemId, label) { const x = list.find(v => v.id === itemId); if (!x) throw new Error(`${label} not found.`); return x; }
function addLog(state, message) { state.log.push({ id: id("log"), at: new Date().toISOString(), text: text(message, 500) }); state.log = state.log.slice(-500); }
function randomLiveSystem(list) { const live = list.filter(s => s.hp > 0); return live.length ? live[crypto.randomInt(live.length)] : null; }
function applySystemDamage(target, amount) { const before = target.hp; target.hp = clamp(target.hp - amount, 0, target.maxHp); return before - target.hp; }

function publicState(room, clientId) {
  const role = clientRole(room, clientId);
  const state = clone(room.state);
  state.members = [...room.members.values()].map(({ clientId: _, ...m }) => m);
  state.ship.hull = totalSystemHp(state.ship); state.ship.maxHull = totalSystemHp(state.ship, true); state.ship.ac = shipAC(state.ship);
  if (role !== "DM") {
    state.enemyPresets = []; state.dronePresets = []; state.upgradeLibrary = [];
    state.ship.systems = state.ship.systems.map(s => ({ ...s, hp: undefined, maxHp: undefined, integrity: percent(s.hp, s.maxHp) }));
    state.enemies = state.enemies.map(e => {
      const r = e.reveals || {}; const visibleSystems = new Set(r.systems || []);
      return {
        id: e.id, name: e.name, initiative: undefined, condition: condition(e.hull, e.maxHull),
        hullPercent: r.hull ? percent(e.hull, e.maxHull) : null,
        shieldPercent: r.shields ? percent(e.shields, e.maxShields) : null,
        ac: r.ac ? e.ac : null,
        weapons: r.weapons ? e.weapons.map(w => ({ id: w.id, name: w.name })) : [],
        systems: e.systems.map(s => visibleSystems.has(s.id) ? ({ id: s.id, name: s.name, integrity: percent(s.hp, s.maxHp) }) : ({ id: s.id, name: s.name, classified: true })),
        reveals: r
      };
    });
    state.orders = state.orders.filter(o => o.toRole === role || o.toClientId === clientId || role === "Captain");
  }
  return state;
}

function recomputeWeaponCapacity(w, ship, systemObj) {
  const allUps = [...(ship.upgrades || []), ...(systemObj?.upgrades || [])];
  const magBonus = allUps.reduce((n, u) => n + num(u.magazine), 0);
  const reserveBonus = allUps.reduce((n, u) => n + num(u.reserve), 0);
  w.magazineMax = Math.max(0, w.magazineMax + magBonus); w.reserveMax = Math.max(0, w.reserveMax + reserveBonus);
  w.magazine = Math.min(w.magazine, w.magazineMax); w.reserve = Math.min(w.reserve, w.reserveMax);
}

function action(room, clientId, type, p = {}) {
  const state = room.state; const role = clientRole(room, clientId); const member = room.members.get(clientId);
  const dm = () => requireDM(room, clientId);
  switch (type) {
    case "setRole": {
      const nextRole = text(p.role, 40) || "Spectator";
      if (nextRole === "DM" && role !== "DM") throw new Error("DM authorization required.");
      member.role = nextRole;
      break;
    }
    case "setHelm": {
      if (!["DM", "Pilot"].includes(role)) throw new Error("Pilot authorization required.");
      const helm = state.ship.systems.find(s => /helm/i.test(s.name)); const integrity = helm ? percent(helm.hp, helm.maxHp) : 100;
      const maxSpeed = integrity >= 100 ? 8 : integrity >= 75 ? 6 : integrity >= 50 ? 4 : integrity >= 25 ? 2 : 0;
      state.ship.helm = { heading: text(p.heading, 30), speed: clamp(p.speed, 0, maxSpeed), maneuver: text(p.maneuver, 50), engagementSide: text(p.engagementSide, 20) };
      addLog(state, `${member.name} set helm: ${state.ship.helm.heading}, speed ${state.ship.helm.speed}, ${state.ship.helm.maneuver}.`); break;
    }
    case "addEnemy": dm(); state.enemies.push(enemy(p.enemy)); addLog(state, `Enemy ship ${state.enemies.at(-1).name} entered the encounter.`); break;
    case "editEnemy": dm(); { const i = state.enemies.findIndex(e => e.id === p.enemy?.id); if (i < 0) throw new Error("Enemy not found."); state.enemies[i] = enemy({ ...state.enemies[i], ...p.enemy, id: state.enemies[i].id }); } break;
    case "removeEnemy": dm(); { const e = find(state.enemies, p.enemyId, "Enemy"); state.enemies = state.enemies.filter(x => x.id !== p.enemyId); if (state.combat.activeId === p.enemyId) state.combat.activeId = "player"; addLog(state, `${e.name} was removed from the encounter.`); } break;
    case "addEnemySystem": dm(); find(state.enemies, p.enemyId, "Enemy").systems.push(system(p.system)); break;
    case "removeEnemySystem": dm(); { const e = find(state.enemies, p.enemyId, "Enemy"); e.systems = e.systems.filter(s => s.id !== p.systemId); } break;
    case "addEnemyWeapon": dm(); find(state.enemies, p.enemyId, "Enemy").weapons.push(weapon(p.weapon)); break;
    case "removeEnemyWeapon": dm(); { const e = find(state.enemies, p.enemyId, "Enemy"); e.weapons = e.weapons.filter(w => w.id !== p.weaponId); } break;
    case "setEnemyReveal": dm(); { const e = find(state.enemies, p.enemyId, "Enemy"); if (p.field === "system") { const set = new Set(e.reveals.systems); bool(p.value) ? set.add(String(p.systemId)) : set.delete(String(p.systemId)); e.reveals.systems = [...set]; } else if (["hull", "shields", "ac", "weapons"].includes(p.field)) e.reveals[p.field] = bool(p.value); } break;
    case "saveEnemyPreset": dm(); { const e = find(state.enemies, p.enemyId, "Enemy"); state.enemyPresets.push(preset({ name: text(p.name) || e.name, payload: e }, "enemy")); } break;
    case "addEnemyPreset": dm(); { const pr = find(state.enemyPresets, p.presetId, "Enemy preset"); const copy = enemy({ ...pr.payload, id: undefined, name: text(p.name) || pr.payload.name }); state.enemies.push(copy); addLog(state, `${copy.name} was added from an enemy preset.`); } break;
    case "deleteEnemyPreset": dm(); state.enemyPresets = state.enemyPresets.filter(x => x.id !== p.presetId); break;
    case "addDrone": dm(); state.drones.push(drone(p.drone)); addLog(state, `Allied drone ${state.drones.at(-1).name} joined the encounter.`); break;
    case "editDrone": dm(); { const i = state.drones.findIndex(d => d.id === p.drone?.id); if (i < 0) throw new Error("Drone not found."); state.drones[i] = drone({ ...state.drones[i], ...p.drone, id: state.drones[i].id }); } break;
    case "removeDrone": dm(); { const d = find(state.drones, p.droneId, "Drone"); state.drones = state.drones.filter(x => x.id !== p.droneId); if (state.combat.activeId === p.droneId) state.combat.activeId = "player"; addLog(state, `${d.name} was removed from the encounter.`); } break;
    case "addDroneWeapon": dm(); find(state.drones, p.droneId, "Drone").weapons.push(weapon(p.weapon)); break;
    case "removeDroneWeapon": dm(); { const d = find(state.drones, p.droneId, "Drone"); d.weapons = d.weapons.filter(w => w.id !== p.weaponId); } break;
    case "saveDronePreset": dm(); { const d = find(state.drones, p.droneId, "Drone"); state.dronePresets.push(preset({ name: text(p.name) || d.name, payload: d }, "drone")); addLog(state, `${d.name} saved to Drone Presets.`); } break;
    case "addDronePreset": dm(); { const pr = find(state.dronePresets, p.presetId, "Drone preset"); const copy = drone({ ...pr.payload, id: undefined, name: text(p.name) || pr.payload.name, initiative: null }); state.drones.push(copy); addLog(state, `${copy.name} was deployed from a drone preset.`); } break;
    case "deleteDronePreset": dm(); { const pr = find(state.dronePresets, p.presetId, "Drone preset"); state.dronePresets = state.dronePresets.filter(x => x.id !== p.presetId); addLog(state, `Drone preset ${pr.name} was deleted.`); } break;
    case "rollEnemyInitiatives": dm(); for (const e of state.enemies) e.initiative = crypto.randomInt(1, 21); addLog(state, "Enemy initiatives rolled."); break;
    case "rollDroneInitiatives": dm(); for (const d of state.drones) d.initiative = crypto.randomInt(1, 21); addLog(state, "Allied drone initiatives rolled."); break;
    case "setInitiative": dm(); if (p.targetId === "player") state.combat.playerInitiative = num(p.value); else { const t = [...state.enemies, ...state.drones].find(x => x.id === p.targetId); if (!t) throw new Error("Combatant not found."); t.initiative = num(p.value); } break;
    case "setActiveTurn": dm(); state.combat.activeId = text(p.targetId, 80) || "player"; break;
    case "nextRound": dm(); state.combat.round += 1; state.combat.activeId = "player"; break;
    case "incomingDamage": dm(); {
      let remaining = clamp(p.amount, 0, 99999), absorbed = 0;
      if (!bool(p.bypassShields)) { absorbed = Math.min(state.ship.shields, remaining); state.ship.shields -= absorbed; remaining -= absorbed; }
      const target = randomLiveSystem(state.ship.systems); const dealt = target ? applySystemDamage(target, remaining) : 0;
      state.combat.alert = totalSystemHp(state.ship) / totalSystemHp(state.ship, true) <= .25 ? "RED" : "YELLOW";
      addLog(state, `Incoming ${num(p.amount)} damage: ${absorbed} shields, ${dealt} to ${target?.name || "no live system"}.`); break;
    }
    case "fireWeapon": {
      if (!["DM", "Gunner"].includes(role)) throw new Error("Gunner authorization required.");
      const e = find(state.enemies, p.enemyId, "Enemy"); const w = find(state.ship.weapons, p.weaponId, "Weapon");
      if (w.status !== "Operational" || w.magazine < 1) throw new Error("Weapon cannot fire.");
      if (w.mount !== "Turret" && w.mount !== state.ship.helm.engagementSide) throw new Error(`Weapon requires ${w.mount} firing side.`);
      w.magazine -= 1; let damage = clamp(p.damage, 0, 99999); const shieldDamage = Math.min(e.shields, damage); e.shields -= shieldDamage; damage -= shieldDamage;
      const target = randomLiveSystem(e.systems); const systemDamage = target ? applySystemDamage(target, damage) : 0; e.hull = Math.max(0, e.hull - systemDamage);
      addLog(state, `${member.name} fired ${w.name} at ${e.name}: ${shieldDamage} shields, ${systemDamage} to ${target?.name || "no live system"}.`); break;
    }
    case "reloadWeapon": {
      if (!["DM", "Gunner"].includes(role)) throw new Error("Gunner authorization required."); const w = find(state.ship.weapons, p.weaponId, "Weapon");
      const amount = Math.min(w.magazineMax - w.magazine, w.reserve); if (amount <= 0) throw new Error("No reserve ammunition or magazine already full."); w.magazine += amount; w.reserve -= amount; addLog(state, `${member.name} reloaded ${w.name} (${amount}).`); break;
    }
    case "repairSystem": {
      if (!["DM", "Engineer"].includes(role)) throw new Error("Engineer authorization required."); if (state.ship.repairSupplies < 1) throw new Error("No repair supplies.");
      const s = find(state.ship.systems, p.systemId, "System"); const bonus = [...state.ship.upgrades, ...s.upgrades].reduce((n, u) => n + num(u.repair), 0); const healed = Math.min(10 + bonus, s.maxHp - s.hp); if (healed <= 0) throw new Error("System is already fully repaired."); s.hp += healed; state.ship.repairSupplies -= 1; addLog(state, `${member.name} repaired ${s.name} for ${healed} HP.`); break;
    }
    case "addShipWeapon": dm(); state.ship.weapons.push(weapon(p.weapon)); break;
    case "removeShipWeapon": dm(); state.ship.weapons = state.ship.weapons.filter(w => w.id !== p.weaponId); break;
    case "addSystem": dm(); state.ship.systems.push(system(p.system)); break;
    case "removeSystem": dm(); state.ship.systems = state.ship.systems.filter(s => s.id !== p.systemId); break;
    case "addShipUpgrade": dm(); state.ship.upgrades.push(upgrade(p.upgrade)); break;
    case "removeShipUpgrade": dm(); state.ship.upgrades = state.ship.upgrades.filter(u => u.id !== p.upgradeId); break;
    case "addSystemUpgrade": dm(); find(state.ship.systems, p.systemId, "System").upgrades.push(upgrade(p.upgrade)); break;
    case "removeSystemUpgrade": dm(); { const s = find(state.ship.systems, p.systemId, "System"); s.upgrades = s.upgrades.filter(u => u.id !== p.upgradeId); } break;
    case "addWeaponUpgrade": dm(); find(state.ship.weapons, p.weaponId, "Weapon").upgrades.push(upgrade(p.upgrade)); break;
    case "removeWeaponUpgrade": dm(); { const w = find(state.ship.weapons, p.weaponId, "Weapon"); w.upgrades = w.upgrades.filter(u => u.id !== p.upgradeId); } break;
    case "saveUpgradePreset": dm(); state.upgradeLibrary.push(upgrade(p.upgrade)); break;
    case "deleteUpgradePreset": dm(); state.upgradeLibrary = state.upgradeLibrary.filter(u => u.id !== p.upgradeId); break;
    case "sendOrder": {
      if (!["DM", "Captain"].includes(role)) throw new Error("Captain authorization required."); state.orders.push({ id: id("order"), from: member.name, toRole: text(p.toRole, 40), toClientId: text(p.toClientId, 80), priority: text(p.priority, 20) || "Normal", type: text(p.orderType, 60) || "General", instructions: text(p.instructions, 1000), status: "Issued", createdAt: new Date().toISOString() }); break;
    }
    case "updateOrder": { const o = find(state.orders, p.orderId, "Order"); if (!["DM", "Captain"].includes(role) && o.toRole !== role && o.toClientId !== clientId) throw new Error("Order authorization required."); o.status = ["Acknowledged", "Complete"].includes(p.status) ? p.status : o.status; } break;
    case "replaceState": dm(); room.state = migrate(p.state); break;
    case "resetState": dm(); room.state = baseState(); break;
    default: throw new Error("Unknown action.");
  }
  room.state.updatedAt = new Date().toISOString();
}

function broadcast(room) {
  for (const [clientId, res] of room.streams) {
    try { res.write(`event: state\ndata: ${JSON.stringify(publicState(room, clientId))}\n\n`); } catch { room.streams.delete(clientId); }
  }
}
function code() { let c; do c = crypto.randomBytes(4).toString("hex").slice(0, 5).toUpperCase(); while (rooms.has(c)); return c; }
function json(res, status, body) { const data = JSON.stringify(body); res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data), "Cache-Control": "no-store" }); res.end(data); }
function readBody(req) { return new Promise((resolve, reject) => { let total = 0, data = ""; req.on("data", c => { total += c.length; if (total > MAX_BODY) { reject(new Error("Request too large.")); req.destroy(); } else data += c; }); req.on("end", () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error("Invalid JSON.")); } }); req.on("error", reject); }); }
function serve(req, res, pathname) {
  const rel = pathname === "/" ? "index.html" : pathname.slice(1); const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return false;
  const ext = path.extname(file); const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml" };
  res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream", "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=300" }); fs.createReadStream(file).pipe(res); return true;
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host || "localhost"}`); const parts = u.pathname.split("/").filter(Boolean);
  try {
    if (req.method === "GET" && u.pathname === "/api/health") return json(res, 200, { ok: true, version: "6.13.0", rooms: rooms.size });
    if (req.method === "POST" && u.pathname === "/api/rooms") {
      const body = await readBody(req); const roomCode = code(); const dmSecret = crypto.randomBytes(18).toString("hex"); const clientId = id("client");
      const room = { code: roomCode, dmSecret, state: baseState(), members: new Map(), streams: new Map() };
      room.members.set(clientId, { clientId, name: text(body.name) || "Dungeon Master", role: "DM" }); rooms.set(roomCode, room);
      return json(res, 201, { roomCode, clientId, dmSecret, role: "DM", state: publicState(room, clientId) });
    }
    if (parts[0] === "api" && parts[1] === "rooms" && parts[2]) {
      const room = rooms.get(parts[2].toUpperCase()); if (!room) return json(res, 404, { error: "Room not found." });
      if (req.method === "POST" && parts[3] === "join") {
        const body = await readBody(req); const clientId = id("client"); const wantsDM = body.dmSecret && body.dmSecret === room.dmSecret;
        room.members.set(clientId, { clientId, name: text(body.name) || "Crew Member", role: wantsDM ? "DM" : text(body.role, 40) || "Spectator" }); broadcast(room);
        return json(res, 200, { roomCode: room.code, clientId, dmSecret: wantsDM ? room.dmSecret : undefined, role: clientRole(room, clientId), state: publicState(room, clientId) });
      }
      if (req.method === "GET" && parts[3] === "state") { const clientId = u.searchParams.get("clientId"); if (!room.members.has(clientId)) return json(res, 401, { error: "Join the room first." }); return json(res, 200, publicState(room, clientId)); }
      if (req.method === "GET" && parts[3] === "events") {
        const clientId = u.searchParams.get("clientId"); if (!room.members.has(clientId)) return json(res, 401, { error: "Join the room first." });
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" }); room.streams.set(clientId, res); res.write(`event: state\ndata: ${JSON.stringify(publicState(room, clientId))}\n\n`); const ping = setInterval(() => res.write(": ping\n\n"), 25000); req.on("close", () => { clearInterval(ping); room.streams.delete(clientId); }); return;
      }
      if (req.method === "POST" && parts[3] === "actions") {
        const body = await readBody(req); if (!room.members.has(body.clientId)) return json(res, 401, { error: "Join the room first." }); action(room, body.clientId, body.type, body.payload || {}); broadcast(room); return json(res, 200, { ok: true, state: publicState(room, body.clientId) });
      }
    }
    if (req.method === "GET" && serve(req, res, u.pathname)) return;
    json(res, 404, { error: "Not found." });
  } catch (error) { if (!res.headersSent) json(res, 400, { error: error.message || "Request failed." }); }
});

if (require.main === module) server.listen(PORT, () => console.log(`Spelljammer console v6.13.0 listening on ${PORT}`));
module.exports = { server, rooms, baseState, migrate, enemy, drone, weapon, action, publicState, shipAC, condition };
