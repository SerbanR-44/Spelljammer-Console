'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, 'public');
const rooms = new Map();
const streams = new Map();

const SPEED_TO_HIT = { 0: 3, 1: 2, 2: 1, 3: 0, 4: -1, 5: -2, 6: -3, 7: -4, 8: -5 };
const MANEUVER_TO_HIT = { 'Hold Course': 2, 'Standard Turn': 1, 'Hard Turn': -1, 'Evasive Action': -2, Ram: 0 };
const ROLES = new Set(['dm', 'captain', 'pilot', 'gunner', 'engineer', 'lookout']);

const clamp = (n, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(n)) ? Number(n) : min));
const integer = (n, min = -999, max = 999) => Math.round(clamp(n, min, max));
const id = () => crypto.randomUUID();
const code = () => Math.random().toString(36).slice(2, 7).toUpperCase();
const now = () => new Date().toISOString();

function defaultState(shipName = 'The Astral Wren') {
  return {
    version: 1,
    round: 1,
    alert: 'GREEN',
    ship: {
      name: String(shipName || 'The Astral Wren').slice(0, 60),
      shields: { current: 60, max: 60 },
      pilot: { speed: 0, heading: 'N', maneuver: 'Hold Course' },
      upgrades: { toHit: 0, damage: 0, hull: 0, shield: 0, magazine: 0, reserve: 0 },
      systems: [
        { id: id(), name: 'Helm', current: 80, max: 80 },
        { id: id(), name: 'Astral Sails', current: 70, max: 70 },
        { id: id(), name: 'Weapon Controls', current: 70, max: 70 },
        { id: id(), name: 'Life Support', current: 60, max: 60 }
      ],
      weapons: [
        weapon('Forward Ballista', '3d10', 'Forward', 1, 3, 9, 9),
        weapon('Port Mangonel', '4d10', 'Port', 1, 2, 6, 6),
        weapon('Starboard Mangonel', '4d10', 'Starboard', 1, 2, 6, 6)
      ]
    },
    enemies: [enemy('Nautiloid Raider')],
    orders: [],
    log: [{ at: now(), text: 'Command room commissioned.' }]
  };
}

function weapon(name, damageDice, arc, ammo, baseMaxAmmo, reserve, baseMaxReserve) {
  return {
    id: id(), name, damageDice, arc,
    ammo: integer(ammo, 0, 999),
    baseMaxAmmo: integer(baseMaxAmmo, 1, 999),
    reserve: integer(reserve, 0, 9999),
    baseMaxReserve: integer(baseMaxReserve, 0, 9999),
    reload: false,
    upgrade: { toHit: 0, damage: 0 }
  };
}

function enemy(name) {
  return {
    id: id(), name,
    shields: { current: 30, max: 30 },
    systems: [
      { id: id(), name: 'Hull', current: 90, max: 90, revealed: true },
      { id: id(), name: 'Helm', current: 40, max: 40, revealed: false },
      { id: id(), name: 'Weapons', current: 50, max: 50, revealed: false }
    ],
    reveal: { hull: true, shields: false, ac: false, weapons: false },
    ac: 15
  };
}

function migrateState(input) {
  const base = defaultState(input?.ship?.name || input?.shipName);
  const state = input && typeof input === 'object' ? structuredClone(input) : base;
  state.version = integer(state.version || 1, 1, 999999999);
  state.round = integer(state.round || 1, 1, 9999);
  state.alert ||= 'GREEN';
  state.ship ||= base.ship;
  state.ship.pilot = { ...base.ship.pilot, ...(state.ship.pilot || {}) };
  state.ship.upgrades = { ...base.ship.upgrades, ...(state.ship.upgrades || {}) };
  state.ship.systems = Array.isArray(state.ship.systems) && state.ship.systems.length ? state.ship.systems : base.ship.systems;
  state.ship.weapons = Array.isArray(state.ship.weapons) ? state.ship.weapons : base.ship.weapons;
  for (const w of state.ship.weapons) {
    w.id ||= id();
    w.name ||= 'Unnamed Weapon';
    w.damageDice ||= '1d10';
    w.arc ||= 'Any';
    w.baseMaxAmmo = integer(w.baseMaxAmmo ?? w.maxAmmo ?? 1, 1, 999);
    w.ammo = integer(w.ammo ?? w.baseMaxAmmo, 0, effectiveMaxAmmo(state, w));
    w.baseMaxReserve = integer(w.baseMaxReserve ?? w.maxReserve ?? w.baseMaxAmmo * 3, 0, 9999);
    w.reserve = integer(w.reserve ?? w.baseMaxReserve, 0, effectiveMaxReserve(state, w));
    w.upgrade = { toHit: 0, damage: 0, ...(w.upgrade || {}) };
    w.upgrade.toHit = integer(w.upgrade.toHit);
    w.upgrade.damage = integer(w.upgrade.damage);
  }
  state.enemies = Array.isArray(state.enemies) ? state.enemies : [];
  state.orders = Array.isArray(state.orders) ? state.orders : [];
  state.log = Array.isArray(state.log) ? state.log : [];
  updateDerived(state);
  return state;
}

function hull(state) {
  return state.ship.systems.reduce((a, s) => ({ current: a.current + integer(s.current, 0, s.max), max: a.max + integer(s.max, 1, 99999) }), { current: 0, max: 0 });
}

function helmSpeed(state) {
  const helm = state.ship.systems.find(s => String(s.name).toLowerCase() === 'helm');
  if (!helm) return 8;
  const pct = helm.max ? helm.current / helm.max : 0;
  if (pct <= 0) return 0;
  if (pct <= .25) return 2;
  if (pct <= .5) return 4;
  if (pct <= .75) return 6;
  return 8;
}

function effectiveMaxAmmo(state, w) {
  return Math.max(1, integer(w.baseMaxAmmo, 1, 999) + integer(state.ship?.upgrades?.magazine || 0, -999, 999));
}
function effectiveMaxReserve(state, w) {
  return Math.max(0, integer(w.baseMaxReserve, 0, 9999) + integer(state.ship?.upgrades?.reserve || 0, -9999, 9999));
}
function pilotModifier(state) {
  return (SPEED_TO_HIT[state.ship.pilot.speed] ?? 0) + (MANEUVER_TO_HIT[state.ship.pilot.maneuver] ?? 0);
}
function weaponBonuses(state, w) {
  const pilot = pilotModifier(state);
  const shipToHit = integer(state.ship.upgrades.toHit || 0);
  const weaponToHit = integer(w.upgrade?.toHit || 0);
  const shipDamage = integer(state.ship.upgrades.damage || 0);
  const weaponDamage = integer(w.upgrade?.damage || 0);
  return {
    pilot, shipToHit, weaponToHit,
    totalToHit: pilot + shipToHit + weaponToHit,
    shipDamage, weaponDamage,
    totalDamage: shipDamage + weaponDamage
  };
}

function updateDerived(state) {
  const h = hull(state);
  state.ship.pilot.speed = Math.min(integer(state.ship.pilot.speed, 0, 8), helmSpeed(state));
  for (const w of state.ship.weapons) {
    w.ammo = integer(w.ammo, 0, effectiveMaxAmmo(state, w));
    w.reserve = integer(w.reserve, 0, effectiveMaxReserve(state, w));
  }
  state.alert = h.max && h.current / h.max <= .5 ? 'RED' : state.ship.shields.current <= 0 ? 'YELLOW' : 'GREEN';
}

function safeState(state, role) {
  const out = structuredClone(state);
  out.ship.hull = hull(state);
  out.ship.maxSpeed = helmSpeed(state);
  out.ship.weapons = out.ship.weapons.map(w => ({
    ...w,
    maxAmmo: effectiveMaxAmmo(state, w),
    maxReserve: effectiveMaxReserve(state, w),
    bonuses: weaponBonuses(state, w)
  }));
  if (role !== 'dm') {
    for (const e of out.enemies) {
      const eh = e.systems.reduce((a, s) => ({ current: a.current + s.current, max: a.max + s.max }), { current: 0, max: 0 });
      e.hullPercent = e.reveal?.hull ? Math.round(100 * eh.current / Math.max(1, eh.max)) : null;
      e.shieldPercent = e.reveal?.shields ? Math.round(100 * e.shields.current / Math.max(1, e.shields.max)) : null;
      e.ac = e.reveal?.ac ? e.ac : null;
      e.systems = e.systems.map(s => ({ id: s.id, name: s.revealed ? s.name : 'CLASSIFIED', percent: s.revealed ? Math.round(100 * s.current / Math.max(1, s.max)) : null, revealed: !!s.revealed }));
      delete e.shields;
      delete e.reveal;
    }
  }
  return out;
}

function addLog(state, text) {
  state.log.unshift({ at: now(), text: String(text).slice(0, 240) });
  state.log = state.log.slice(0, 120);
}

function requireRole(session, allowed) {
  if (!session || !allowed.includes(session.role)) throw new Error('This station is not authorized for that action.');
}

function randomOperationalSystem(systems) {
  const options = systems.filter(s => Number(s.current) > 0);
  return options.length ? options[Math.floor(Math.random() * options.length)] : null;
}

function applyDamage(target, amount, bypass = false) {
  amount = integer(amount, 0, 99999);
  let shieldDamage = 0;
  if (!bypass && target.shields?.current > 0) {
    shieldDamage = Math.min(target.shields.current, amount);
    target.shields.current -= shieldDamage;
    amount -= shieldDamage;
  }
  const system = randomOperationalSystem(target.systems || []);
  const systemDamage = system ? Math.min(system.current, amount) : 0;
  if (system) system.current -= systemDamage;
  return { shieldDamage, systemDamage, system };
}

function applyAction(room, session, action) {
  const state = room.state;
  const p = action.payload || {};
  switch (action.type) {
    case 'pilot:set': {
      requireRole(session, ['dm', 'pilot']);
      if (p.heading) state.ship.pilot.heading = ['N','NE','E','SE','S','SW','W','NW'].includes(p.heading) ? p.heading : 'N';
      if (p.maneuver) state.ship.pilot.maneuver = Object.hasOwn(MANEUVER_TO_HIT, p.maneuver) ? p.maneuver : 'Hold Course';
      if (p.speed !== undefined) state.ship.pilot.speed = integer(p.speed, 0, helmSpeed(state));
      addLog(state, `${session.name} set ${state.ship.pilot.maneuver}, heading ${state.ship.pilot.heading}, speed ${state.ship.pilot.speed}.`);
      break;
    }
    case 'ship:upgrades': {
      requireRole(session, ['dm']);
      for (const key of ['toHit','damage','hull','shield','magazine','reserve']) if (p[key] !== undefined) state.ship.upgrades[key] = integer(p[key], -9999, 9999);
      addLog(state, `${session.name} updated ship-wide upgrades.`);
      break;
    }
    case 'weapon:add': {
      requireRole(session, ['dm']);
      state.ship.weapons.push(weapon(String(p.name || 'New Weapon').slice(0, 60), String(p.damageDice || '1d10').slice(0, 20), String(p.arc || 'Any').slice(0, 30), p.ammo ?? 1, p.baseMaxAmmo ?? 1, p.reserve ?? 3, p.baseMaxReserve ?? 3));
      addLog(state, `${session.name} installed ${p.name || 'a new weapon'}.`);
      break;
    }
    case 'weapon:update': {
      requireRole(session, ['dm']);
      const w = state.ship.weapons.find(x => x.id === p.weaponId);
      if (!w) throw new Error('Weapon not found.');
      if (p.name !== undefined) w.name = String(p.name).slice(0, 60);
      if (p.damageDice !== undefined) w.damageDice = String(p.damageDice).slice(0, 20);
      if (p.arc !== undefined) w.arc = String(p.arc).slice(0, 30);
      if (p.baseMaxAmmo !== undefined) w.baseMaxAmmo = integer(p.baseMaxAmmo, 1, 999);
      if (p.baseMaxReserve !== undefined) w.baseMaxReserve = integer(p.baseMaxReserve, 0, 9999);
      if (p.ammo !== undefined) w.ammo = integer(p.ammo, 0, effectiveMaxAmmo(state, w));
      if (p.reserve !== undefined) w.reserve = integer(p.reserve, 0, effectiveMaxReserve(state, w));
      addLog(state, `${session.name} updated ${w.name}.`);
      break;
    }
    case 'weapon:upgrade': {
      requireRole(session, ['dm']);
      const w = state.ship.weapons.find(x => x.id === p.weaponId);
      if (!w) throw new Error('Weapon not found.');
      w.upgrade ||= { toHit: 0, damage: 0 };
      if (p.toHit !== undefined) w.upgrade.toHit = integer(p.toHit, -99, 99);
      if (p.damage !== undefined) w.upgrade.damage = integer(p.damage, -999, 999);
      addLog(state, `${session.name} set ${w.name} upgrades to ${signed(w.upgrade.toHit)} To Hit and ${signed(w.upgrade.damage)} Damage.`);
      break;
    }
    case 'weapon:remove': {
      requireRole(session, ['dm']);
      const i = state.ship.weapons.findIndex(x => x.id === p.weaponId);
      if (i < 0) throw new Error('Weapon not found.');
      const [w] = state.ship.weapons.splice(i, 1);
      addLog(state, `${session.name} removed ${w.name}.`);
      break;
    }
    case 'weapon:reload': {
      requireRole(session, ['dm', 'gunner']);
      const w = state.ship.weapons.find(x => x.id === p.weaponId);
      if (!w) throw new Error('Weapon not found.');
      const needed = effectiveMaxAmmo(state, w) - w.ammo;
      const moved = Math.min(needed, w.reserve);
      if (needed <= 0) throw new Error('Magazine is already full.');
      if (moved <= 0) throw new Error('Reserve is empty. The DM must add ammunition.');
      w.ammo += moved; w.reserve -= moved; w.reload = false;
      addLog(state, `${session.name} reloaded ${w.name}: ${moved} round${moved === 1 ? '' : 's'} transferred from reserve.`);
      break;
    }
    case 'weapon:fire': {
      requireRole(session, ['dm', 'gunner']);
      const w = state.ship.weapons.find(x => x.id === p.weaponId);
      const e = state.enemies.find(x => x.id === p.enemyId);
      if (!w || !e) throw new Error('Select a valid weapon and enemy ship.');
      if (w.ammo <= 0) throw new Error(`${w.name} is empty.`);
      w.ammo -= 1;
      const rolled = integer(p.rolledDamage, 0, 9999);
      const b = weaponBonuses(state, w);
      const total = Math.max(0, rolled + b.totalDamage);
      const hit = applyDamage(e, total, false);
      addLog(state, `${session.name} fired ${w.name} at ${e.name}; random system ${hit.system?.name || 'none'}, ${rolled} rolled ${signed(b.totalDamage)} damage bonus = ${total} (${hit.shieldDamage} shields, ${hit.systemDamage} system).`);
      break;
    }
    case 'ship:damage': {
      requireRole(session, ['dm']);
      const hit = applyDamage(state.ship, p.amount, !!p.bypass);
      addLog(state, `${session.name} applied damage: ${hit.shieldDamage} shields, ${hit.systemDamage} to random system ${hit.system?.name || 'none'}.`);
      break;
    }
    case 'enemy:reveal-system': {
      requireRole(session, ['dm']);
      const e = state.enemies.find(x => x.id === p.enemyId);
      const s = e?.systems.find(x => x.id === p.systemId);
      if (!s) throw new Error('Enemy system not found.');
      s.revealed = !!p.revealed;
      break;
    }
    case 'order:add': {
      requireRole(session, ['dm', 'captain']);
      const text = String(p.text || '').trim().slice(0, 180);
      if (!text) throw new Error('Order cannot be empty.');
      state.orders.unshift({ id: id(), text, by: session.name, at: now() });
      state.orders = state.orders.slice(0, 30);
      addLog(state, `${session.name} issued order: ${text}`);
      break;
    }
    case 'state:replace': {
      requireRole(session, ['dm']);
      room.state = migrateState(p.state);
      addLog(room.state, `${session.name} imported a campaign save.`);
      return;
    }
    default: throw new Error('Unknown action.');
  }
  state.version += 1;
  updateDerived(state);
}

function signed(n) { n = Number(n) || 0; return n >= 0 ? `+${n}` : `${n}`; }
function token() { return crypto.randomBytes(18).toString('base64url'); }
function createRoom(shipName, captainName) {
  let roomCode; do roomCode = code(); while (rooms.has(roomCode));
  const dmToken = token();
  const room = { code: roomCode, state: defaultState(shipName), sessions: new Map(), touchedAt: Date.now() };
  room.sessions.set(dmToken, { token: dmToken, role: 'dm', name: String(captainName || 'Ship Master').slice(0, 40) });
  rooms.set(roomCode, room);
  return { room, session: room.sessions.get(dmToken) };
}
function joinRoom(room, role, name) {
  role = ROLES.has(role) && role !== 'dm' ? role : 'lookout';
  const t = token();
  const session = { token: t, role, name: String(name || role).slice(0, 40) };
  room.sessions.set(t, session);
  return session;
}
function getSession(room, t) { return room?.sessions.get(String(t || '')); }
function broadcast(room) {
  room.touchedAt = Date.now();
  const clients = streams.get(room.code);
  if (!clients) return;
  for (const client of [...clients]) {
    const session = getSession(room, client.token);
    if (!session) { clients.delete(client); continue; }
    try { client.res.write(`event: state\ndata: ${JSON.stringify({ state: safeState(room.state, session.role), role: session.role })}\n\n`); }
    catch { clients.delete(client); }
  }
}

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(data), 'cache-control': 'no-store' });
  res.end(data);
}
async function body(req) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 2_000_000) throw new Error('Request is too large.'); }
  return raw ? JSON.parse(raw) : {};
}
function serveStatic(req, res) {
  const urlPath = req.url === '/' ? '/index.html' : decodeURIComponent(req.url.split('?')[0]);
  const file = path.normalize(path.join(PUBLIC, urlPath));
  if (!file.startsWith(PUBLIC)) return json(res, 403, { error: 'Forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) return json(res, 404, { error: 'Not found' });
    const ext = path.extname(file);
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webmanifest': 'application/manifest+json' };
    res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream', 'cache-control': ext === '.html' ? 'no-store' : 'public, max-age=300' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { ok: true, rooms: rooms.size, version: '6.6.0' });
    if (req.method === 'POST' && url.pathname === '/api/rooms') {
      const p = await body(req); const { room, session } = createRoom(p.shipName, p.name);
      return json(res, 201, { code: room.code, token: session.token, role: session.role, state: safeState(room.state, 'dm') });
    }
    const match = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})\/(join|action|state)$/i);
    if (match && req.method === 'POST') {
      const room = rooms.get(match[1].toUpperCase());
      if (!room) return json(res, 404, { error: 'Command room not found.' });
      const p = await body(req);
      if (match[2] === 'join') {
        const session = joinRoom(room, String(p.role || '').toLowerCase(), p.name);
        broadcast(room);
        return json(res, 200, { code: room.code, token: session.token, role: session.role, state: safeState(room.state, session.role) });
      }
      const session = getSession(room, p.token);
      if (!session) return json(res, 401, { error: 'Session expired. Rejoin the room.' });
      if (match[2] === 'state') return json(res, 200, { state: safeState(room.state, session.role), role: session.role });
      applyAction(room, session, p.action || {}); broadcast(room);
      return json(res, 200, { ok: true, state: safeState(room.state, session.role) });
    }
    const eventMatch = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})\/events$/i);
    if (eventMatch && req.method === 'GET') {
      const room = rooms.get(eventMatch[1].toUpperCase()); const t = url.searchParams.get('token'); const session = getSession(room, t);
      if (!room || !session) return json(res, 401, { error: 'Invalid room session.' });
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write(`event: state\ndata: ${JSON.stringify({ state: safeState(room.state, session.role), role: session.role })}\n\n`);
      const client = { res, token: t }; if (!streams.has(room.code)) streams.set(room.code, new Set()); streams.get(room.code).add(client);
      const keep = setInterval(() => res.write(': keepalive\n\n'), 20000);
      req.on('close', () => { clearInterval(keep); streams.get(room.code)?.delete(client); });
      return;
    }
    if (req.method === 'GET') return serveStatic(req, res);
    return json(res, 404, { error: 'Not found' });
  } catch (error) { return json(res, 400, { error: error.message || 'Request failed.' }); }
});

if (require.main === module) server.listen(PORT, '0.0.0.0', () => console.log(`Spelljammer console ready on port ${PORT}`));
module.exports = { server, rooms, defaultState, migrateState, createRoom, joinRoom, applyAction, safeState, weaponBonuses, effectiveMaxAmmo, effectiveMaxReserve };
