'use strict';

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const PORT = Number(process.env.PORT || 3000);
const rooms = new Map();
const WebSocket = { OPEN: 1 };
const wss = new EventEmitter();

class WSConnection extends EventEmitter {
  constructor(socket) {
    super(); this.socket = socket; this.readyState = WebSocket.OPEN; this.buffer = Buffer.alloc(0);
    socket.on('data', chunk => this.consume(chunk));
    socket.on('close', () => { this.readyState = 3; this.emit('close'); });
    socket.on('error', () => { this.readyState = 3; });
  }
  send(value) {
    if (this.readyState !== WebSocket.OPEN) return;
    const payload = Buffer.from(String(value));
    let header;
    if (payload.length < 126) header = Buffer.from([0x81, payload.length]);
    else if (payload.length < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(payload.length, 2); }
    else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(payload.length), 2); }
    this.socket.write(Buffer.concat([header, payload]));
  }
  close() { if (this.readyState === WebSocket.OPEN) this.socket.end(Buffer.from([0x88,0])); }
  consume(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 2) {
      const first = this.buffer[0], second = this.buffer[1], opcode = first & 15, masked = !!(second & 128);
      let length = second & 127, offset = 2;
      if (length === 126) { if (this.buffer.length < 4) return; length = this.buffer.readUInt16BE(2); offset = 4; }
      else if (length === 127) { if (this.buffer.length < 10) return; length = Number(this.buffer.readBigUInt64BE(2)); offset = 10; }
      const maskBytes = masked ? 4 : 0;
      if (this.buffer.length < offset + maskBytes + length) return;
      const mask = masked ? this.buffer.subarray(offset, offset + 4) : null; offset += maskBytes;
      const payload = Buffer.from(this.buffer.subarray(offset, offset + length));
      this.buffer = this.buffer.subarray(offset + length);
      if (masked) for (let i=0;i<payload.length;i++) payload[i] ^= mask[i%4];
      if (opcode === 8) { this.close(); return; }
      if (opcode === 9) { this.socket.write(Buffer.from([0x8a, payload.length, ...payload])); continue; }
      if (opcode === 1) this.emit('message', payload);
    }
  }
}

const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'application/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.webmanifest':'application/manifest+json', '.png':'image/png', '.svg':'image/svg+xml' };
function json(res, status, value) { const body=JSON.stringify(value); res.writeHead(status, {'content-type':'application/json; charset=utf-8','content-length':Buffer.byteLength(body),'cache-control':'no-store'}); res.end(body); }
function app(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { ok:true, version:'6.11.0', rooms:rooms.size });
  if (req.method === 'POST' && url.pathname === '/api/rooms') {
    let roomCode; do roomCode = code(); while (rooms.has(roomCode));
    const dmToken = uid('dm_'); rooms.set(roomCode, { code:roomCode, dmToken, state:defaultState(), clients:new Set(), createdAt:now() });
    return json(res, 201, { roomCode, dmToken, version:'6.11.0' });
  }
  if (req.method === 'GET' && /^\/api\/rooms\/[A-Za-z0-9]+$/.test(url.pathname)) {
    const room = rooms.get(url.pathname.split('/').pop().toUpperCase());
    return room ? json(res,200,{roomCode:room.code,players:publicPlayers(room).length,createdAt:room.createdAt}) : json(res,404,{error:'Room not found.'});
  }
  if (req.method !== 'GET') return json(res,405,{error:'Method not allowed.'});
  const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
  const root = path.join(__dirname,'public'), file = path.resolve(root, relative);
  if (!file.startsWith(root + path.sep)) return json(res,403,{error:'Forbidden.'});
  fs.stat(file, (error, stat) => {
    if (error || !stat.isFile()) return json(res,404,{error:'Not found.'});
    res.writeHead(200, {'content-type':mime[path.extname(file)]||'application/octet-stream','cache-control':relative==='index.html'?'no-cache':'public, max-age=3600'});
    fs.createReadStream(file).pipe(res);
  });
}
const server = http.createServer(app);
server.on('upgrade', (req, socket) => {
  if (new URL(req.url,'http://localhost').pathname !== '/ws' || String(req.headers.upgrade).toLowerCase() !== 'websocket') return socket.destroy();
  const key=req.headers['sec-websocket-key']; if(!key)return socket.destroy();
  const accept=crypto.createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
  wss.emit('connection', new WSConnection(socket));
});

const uid = (prefix = '') => prefix + crypto.randomBytes(5).toString('hex');
const code = () => crypto.randomBytes(3).toString('hex').toUpperCase();
const clamp = (n, min, max) => Math.max(min, Math.min(max, Number(n) || 0));
const clone = value => JSON.parse(JSON.stringify(value));
const now = () => new Date().toISOString();

function makeSystem(name, max, ac = 0) {
  return { id: uid('sys_'), name, current: max, max, ac, upgrades: [] };
}
function makeWeapon(name, mount, damage, toHit, magazine, reserve) {
  return { id: uid('wpn_'), name, mount, damage, toHit, magazine, magazineMax: magazine, reserve, enabled: true, upgrades: [] };
}
function defaultState() {
  const systems = [
    makeSystem('Hull Structure', 80, 13),
    makeSystem('Shield Generator', 40, 2),
    makeSystem('Helm', 30),
    makeSystem('Weapon Controls', 30),
    makeSystem('Life Support', 20)
  ];
  return {
    version: '6.11.0',
    updatedAt: now(),
    alert: 'GREEN',
    supplies: 8,
    playerShip: {
      name: 'Astral Venture',
      systems,
      shield: { current: 40, max: 40 },
      weapons: [
        makeWeapon('Starboard Ballista', 'starboard', '3d10+2', 4, 2, 8),
        makeWeapon('Port Arcane Cannon', 'port', '2d12', 5, 1, 5),
        makeWeapon('Forward Mangonel', 'front', '4d10', 3, 1, 4)
      ],
      upgrades: [],
      helm: { heading: 'N', speed: 0, maneuver: 'Hold Course', targetSide: 'front' }
    },
    enemies: [],
    enemyPresets: [],
    upgradeLibrary: [],
    orders: [],
    combat: { round: 1, activeIndex: 0, entries: [] },
    log: [{ id: uid('log_'), at: now(), text: 'Command deck initialized.' }]
  };
}

function sumSystems(ship) {
  const systems = Array.isArray(ship.systems) ? ship.systems : [];
  return {
    current: systems.reduce((n, s) => n + clamp(s.current, 0, s.max), 0),
    max: systems.reduce((n, s) => n + Math.max(0, Number(s.max) || 0), 0)
  };
}
function systemByName(ship, name) {
  return (ship.systems || []).find(s => s.name.toLowerCase() === name.toLowerCase());
}
function percentage(current, max) { return max > 0 ? Math.round(current / max * 100) : 0; }
function condition(current, max) {
  const p = percentage(current, max);
  if (p <= 0) return 'DESTROYED';
  if (p <= 25) return 'CRITICAL';
  if (p <= 50) return 'HEAVILY DAMAGED';
  if (p <= 75) return 'DAMAGED';
  return 'INTACT';
}
function upgradeTotal(list, key) {
  return (list || []).reduce((n, u) => n + (Number(u[key]) || 0), 0);
}
function shipAC(ship) {
  const hull = systemByName(ship, 'Hull Structure');
  const shieldSys = systemByName(ship, 'Shield Generator');
  let ac = 0;
  if (hull && hull.current > 0) ac += Number(hull.ac) || 0;
  if (shieldSys && shieldSys.current > 0 && ship.shield.current > 0) ac += Number(shieldSys.ac) || 0;
  ac += upgradeTotal(ship.upgrades, 'ac');
  for (const s of ship.systems || []) if (s.current > 0) ac += upgradeTotal(s.upgrades, 'ac');
  if (ship.helm.maneuver === 'Evasive Action' && ship.helm.speed > 0) ac += ship.helm.speed <= 4 ? 1 : 2;
  return ac;
}
function maxSpeed(ship) {
  const helm = systemByName(ship, 'Helm');
  if (!helm || helm.current <= 0) return 0;
  const p = percentage(helm.current, helm.max);
  return p > 75 ? 8 : p > 50 ? 6 : p > 25 ? 4 : 2;
}
function pilotToHit(ship) {
  const speed = Number(ship.helm.speed) || 0;
  const speedMods = { 0: 3, 1: 2, 2: 1, 3: 0, 4: -1, 5: -2, 6: -3, 7: -4, 8: -5 };
  const maneuverMods = { 'Hold Course': 2, 'Standard Turn': 1, 'Hard Turn': -1, 'Evasive Action': -2, 'Ram': 0 };
  return (speedMods[speed] ?? -5) + (maneuverMods[ship.helm.maneuver] ?? 0);
}
function effectiveWeapon(ship, weapon) {
  const control = systemByName(ship, 'Weapon Controls');
  const integrity = control ? percentage(control.current, control.max) : 0;
  const match = String(weapon.damage || '0').match(/^(\d+)d(\d+)([+-]\d+)?$/i);
  let effectiveDamage = weapon.damage || '0';
  let canFire = !!weapon.enabled && weapon.magazine > 0 && integrity > 0;
  if (match) {
    const baseDice = Number(match[1]);
    const dice = Math.max(0, baseDice - Math.floor((100 - integrity) / 25));
    effectiveDamage = dice ? `${dice}d${match[2]}${match[3] || ''}` : '0';
    canFire = canFire && dice > 0;
  }
  const toHit = (Number(weapon.toHit) || 0) + upgradeTotal(weapon.upgrades, 'toHit') +
    upgradeTotal(ship.upgrades, 'toHit') + (ship.systems || []).reduce((n,s)=>n+upgradeTotal(s.upgrades,'toHit'),0) + pilotToHit(ship);
  const damageBonus = upgradeTotal(weapon.upgrades, 'damage') + upgradeTotal(ship.upgrades, 'damage') +
    (ship.systems || []).reduce((n,s)=>n+upgradeTotal(s.upgrades,'damage'),0);
  const magazineMax = Math.max(0, (Number(weapon.magazineMax) || 0) + upgradeTotal(ship.upgrades, 'ammo') +
    (ship.systems || []).reduce((n,s)=>n+upgradeTotal(s.upgrades,'ammo'),0));
  const reserveMaxBonus = upgradeTotal(ship.upgrades, 'reserve') + (ship.systems || []).reduce((n,s)=>n+upgradeTotal(s.upgrades,'reserve'),0);
  return { ...weapon, effectiveDamage, damageBonus, totalToHit: toHit, magazineMax, reserveMaxBonus, integrity, canFire };
}
function refreshDerived(state) {
  const hull = sumSystems(state.playerShip);
  state.playerShip.hull = hull;
  state.playerShip.ac = shipAC(state.playerShip);
  state.playerShip.maxSpeed = maxSpeed(state.playerShip);
  state.playerShip.helm.speed = clamp(state.playerShip.helm.speed, 0, state.playerShip.maxSpeed);
  if (hull.current <= hull.max * .5) state.alert = 'RED';
  else if (state.playerShip.shield.current <= 0) state.alert = 'YELLOW';
  else state.alert = 'GREEN';
  state.updatedAt = now();
  return state;
}
function addLog(state, text) {
  state.log.unshift({ id: uid('log_'), at: now(), text: String(text).slice(0, 300) });
  state.log = state.log.slice(0, 100);
}
function normalizeState(input) {
  const base = defaultState();
  const s = clone(input && typeof input === 'object' ? input : base);
  s.version = '6.11.0';
  s.playerShip ||= base.playerShip;
  s.playerShip.systems = Array.isArray(s.playerShip.systems) ? s.playerShip.systems : base.playerShip.systems;
  s.playerShip.weapons = Array.isArray(s.playerShip.weapons) ? s.playerShip.weapons : [];
  s.playerShip.upgrades = Array.isArray(s.playerShip.upgrades) ? s.playerShip.upgrades : [];
  s.playerShip.helm ||= base.playerShip.helm;
  s.playerShip.shield ||= base.playerShip.shield;
  s.enemies = Array.isArray(s.enemies) ? s.enemies : [];
  s.enemyPresets = Array.isArray(s.enemyPresets) ? s.enemyPresets : [];
  s.upgradeLibrary = Array.isArray(s.upgradeLibrary) ? s.upgradeLibrary : [];
  s.orders = Array.isArray(s.orders) ? s.orders : [];
  s.log = Array.isArray(s.log) ? s.log : [];
  s.combat ||= { round: 1, activeIndex: 0, entries: [] };
  s.combat.entries = Array.isArray(s.combat.entries) ? s.combat.entries : [];
  for (const ship of [s.playerShip, ...s.enemies, ...s.enemyPresets]) {
    ship.systems = Array.isArray(ship.systems) ? ship.systems : [];
    ship.weapons = Array.isArray(ship.weapons) ? ship.weapons : [];
    ship.upgrades = Array.isArray(ship.upgrades) ? ship.upgrades : [];
    for (const sys of ship.systems) sys.upgrades = Array.isArray(sys.upgrades) ? sys.upgrades : [];
    for (const w of ship.weapons) w.upgrades = Array.isArray(w.upgrades) ? w.upgrades : [];
  }
  return refreshDerived(s);
}

function publicPlayers(room) {
  return [...room.clients].filter(c => c.readyState === WebSocket.OPEN).map(c => ({ id: c.clientId, name: c.playerName, role: c.role, isDM: c.isDM }));
}
function enemyHull(enemy) {
  if (Array.isArray(enemy.systems) && enemy.systems.length) return sumSystems(enemy);
  if (enemy.hull && Number.isFinite(Number(enemy.hull.current))) return enemy.hull;
  return { current: 0, max: 0 };
}
function stateFor(room, client) {
  refreshDerived(room.state);
  if (client.isDM) return clone(room.state);
  const s = clone(room.state);
  delete s.enemyPresets;
  delete s.upgradeLibrary;
  delete s.combat;
  s.playerShip.weapons = s.playerShip.weapons.map(w => effectiveWeapon(s.playerShip, w));
  s.playerShip.systems = s.playerShip.systems.map(sys => ({ id: sys.id, name: sys.name, percent: percentage(sys.current, sys.max), upgrades: sys.upgrades.map(u => ({ id: u.id, name: u.name })) }));
  s.playerShip.hull = { percent: percentage(room.state.playerShip.hull.current, room.state.playerShip.hull.max) };
  s.playerShip.shield = { percent: percentage(room.state.playerShip.shield.current, room.state.playerShip.shield.max) };
  s.supplies = room.state.supplies;
  if (client.role === 'lookout') {
    s.enemies = room.state.enemies.map(enemy => {
      const hull = enemyHull(enemy);
      const disclosedSystems = (enemy.systems || []).filter(sys => !!enemy.disclosures?.systems?.[sys.id]);
      return {
        id: enemy.id,
        name: enemy.name,
        disclosures: {
          hull: !!enemy.disclosures?.hull,
          shields: !!enemy.disclosures?.shields,
          ac: !!enemy.disclosures?.ac,
          weapons: !!enemy.disclosures?.weapons,
          systems: Object.fromEntries(disclosedSystems.map(sys => [sys.id, true]))
        },
        hullPercent: enemy.disclosures?.hull ? percentage(hull.current, hull.max) : undefined,
        shieldPercent: enemy.disclosures?.shields ? percentage(enemy.shield?.current || 0, enemy.shield?.max || 0) : undefined,
        ac: enemy.disclosures?.ac ? Number(enemy.ac) || 0 : undefined,
        systems: disclosedSystems.map(sys => ({ id: sys.id, name: sys.name, percent: percentage(sys.current, sys.max) })),
        hasClassifiedSystems: disclosedSystems.length < (enemy.systems || []).length,
        weaponNames: enemy.disclosures?.weapons ? (enemy.weapons || []).map(w => w.name) : []
      };
    });
  } else {
    s.enemies = room.state.enemies.map(enemy => {
      const hull = enemyHull(enemy);
      return { id: enemy.id, name: enemy.name, condition: condition(hull.current, hull.max) };
    });
  }
  s.orders = s.orders.filter(o => !o.recipientRole || o.recipientRole === client.role || o.recipientName === client.playerName);
  s.log = s.log.slice(0, 20);
  return s;
}
function send(ws, type, payload = {}) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, ...payload }));
}
function broadcast(room) {
  const players = publicPlayers(room);
  for (const c of room.clients) if (c.readyState === WebSocket.OPEN) send(c, 'STATE', { state: stateFor(room, c), players, self: { id: c.clientId, name: c.playerName, role: c.role, isDM: c.isDM } });
}
function requireRole(client, roles) { return client.isDM || roles.includes(client.role); }
function randomSystem(ship) {
  const available = (ship.systems || []).filter(s => s.current > 0);
  return available.length ? available[Math.floor(Math.random() * available.length)] : null;
}
function applyDamage(ship, amount) {
  let remaining = Math.max(0, Number(amount) || 0);
  let shieldDamage = 0;
  if (ship.shield && ship.shield.current > 0) {
    shieldDamage = Math.min(ship.shield.current, remaining);
    ship.shield.current -= shieldDamage;
    remaining -= shieldDamage;
  }
  const system = remaining > 0 ? randomSystem(ship) : null;
  let systemDamage = 0;
  if (system) {
    systemDamage = Math.min(system.current, remaining);
    system.current -= systemDamage;
  }
  ship.hull = sumSystems(ship);
  return { shieldDamage, systemDamage, systemName: system?.name || null };
}

function handleCommand(room, client, action, payload = {}) {
  const s = room.state;
  if (action === 'SET_ROLE') {
    client.role = ['captain','pilot','gunner','engineer','lookout','crew'].includes(payload.role) ? payload.role : 'crew';
    return `${client.playerName} changed role to ${client.role}.`;
  }
  if (action === 'DM_REPLACE_STATE' && client.isDM) {
    room.state = normalizeState(payload.state);
    addLog(room.state, 'DM updated command data.');
    return null;
  }
  if (action === 'PILOT_SET' && requireRole(client, ['pilot'])) {
    const h = s.playerShip.helm;
    h.heading = ['N','NE','E','SE','S','SW','W','NW'].includes(payload.heading) ? payload.heading : h.heading;
    h.maneuver = ['Hold Course','Standard Turn','Hard Turn','Evasive Action','Ram'].includes(payload.maneuver) ? payload.maneuver : h.maneuver;
    h.targetSide = ['front','starboard','port'].includes(payload.targetSide) ? payload.targetSide : h.targetSide;
    h.speed = clamp(payload.speed, 0, maxSpeed(s.playerShip));
    refreshDerived(s);
    return `${client.playerName} set ${h.heading}, speed ${h.speed}, ${h.maneuver}; target on ${h.targetSide}.`;
  }
  if (action === 'CAPTAIN_ORDER' && requireRole(client, ['captain'])) {
    const order = { id: uid('ord_'), at: now(), from: client.playerName, recipientRole: String(payload.recipientRole || ''), recipientName: String(payload.recipientName || ''), text: String(payload.text || '').trim().slice(0, 300) };
    if (!order.text) throw new Error('Order text is required.');
    s.orders.unshift(order); s.orders = s.orders.slice(0, 50);
    return `Order issued to ${order.recipientName || order.recipientRole || 'crew'}.`;
  }
  if (action === 'RELOAD' && requireRole(client, ['gunner'])) {
    const w = s.playerShip.weapons.find(x => x.id === payload.weaponId);
    if (!w) throw new Error('Weapon not found.');
    const cap = effectiveWeapon(s.playerShip, w).magazineMax;
    const moved = Math.min(Math.max(0, cap - w.magazine), Math.max(0, w.reserve));
    if (!moved) throw new Error('Magazine is full or reserve is empty.');
    w.magazine += moved; w.reserve -= moved;
    return `${client.playerName} reloaded ${w.name}: +${moved} round${moved === 1 ? '' : 's'}.`;
  }
  if (action === 'FIRE' && requireRole(client, ['gunner'])) {
    const w = s.playerShip.weapons.find(x => x.id === payload.weaponId);
    const enemy = s.enemies.find(x => x.id === payload.enemyId);
    if (!w || !enemy) throw new Error('Select a valid weapon and target.');
    const ew = effectiveWeapon(s.playerShip, w);
    if (!ew.canFire) throw new Error('Weapon cannot fire: check ammunition and Weapon Controls.');
    if (w.mount !== s.playerShip.helm.targetSide) throw new Error(`${w.name} cannot bear on the ${s.playerShip.helm.targetSide} target side.`);
    const amount = Math.max(0, Number(payload.damage) || 0);
    if (!amount) throw new Error('Enter rolled damage.');
    w.magazine -= 1;
    const hit = applyDamage(enemy, amount);
    const detail = hit.systemName ? ` Random impact: ${hit.systemName} (${hit.systemDamage}).` : '';
    return `${client.playerName} fired ${w.name} at ${enemy.name} for ${amount}.${detail}`;
  }
  if (action === 'ENGINEER_REPAIR' && requireRole(client, ['engineer'])) {
    if (s.supplies <= 0) throw new Error('No repair supplies remain.');
    const sys = s.playerShip.systems.find(x => x.id === payload.systemId);
    if (!sys || sys.current >= sys.max) throw new Error('Select a damaged system.');
    const strength = 10 + upgradeTotal(sys.upgrades, 'repair') + upgradeTotal(s.playerShip.upgrades, 'repair');
    const healed = Math.min(strength, sys.max - sys.current);
    sys.current += healed; s.supplies -= 1; refreshDerived(s);
    return `${client.playerName} repaired ${sys.name} for ${healed} HP using 1 supply.`;
  }
  if (action === 'DM_DAMAGE_PLAYER' && client.isDM) {
    const amount = Math.max(0, Number(payload.amount) || 0);
    const hit = applyDamage(s.playerShip, amount); refreshDerived(s);
    return `Player ship received ${amount} damage.${hit.systemName ? ` Random impact: ${hit.systemName}.` : ''}`;
  }
  if (action === 'ROLL_ENEMY_INIT' && client.isDM) {
    const playerEntries = s.combat.entries.filter(e => e.kind === 'player');
    const enemyEntries = s.enemies.map(e => ({ id: `enemy_${e.id}`, sourceId: e.id, kind: 'enemy', name: e.name, initiative: 1 + Math.floor(Math.random() * 20) }));
    s.combat.entries = [...playerEntries, ...enemyEntries].sort((a,b)=>(b.initiative ?? -1)-(a.initiative ?? -1));
    s.combat.activeIndex = 0;
    return `Rolled initiative for ${enemyEntries.length} enemy ship${enemyEntries.length === 1 ? '' : 's'}.`;
  }
  if (action === 'ADD_PLAYER_COMBAT' && client.isDM) {
    if (!s.combat.entries.some(e => e.kind === 'player')) s.combat.entries.push({ id: 'player_ship', kind: 'player', name: s.playerShip.name, initiative: null });
    return 'Player ship added to the combat tracker.';
  }
  if (action === 'SET_INIT' && client.isDM) {
    const e = s.combat.entries.find(x => x.id === payload.id); if (e) e.initiative = payload.initiative === '' ? null : Number(payload.initiative);
    s.combat.entries.sort((a,b)=>(b.initiative ?? -1)-(a.initiative ?? -1));
    return null;
  }
  if (action === 'NEXT_TURN' && client.isDM) {
    if (s.combat.entries.length) {
      s.combat.activeIndex = (s.combat.activeIndex + 1) % s.combat.entries.length;
      if (s.combat.activeIndex === 0) s.combat.round += 1;
    }
    return `Combat advanced to round ${s.combat.round}.`;
  }
  if (action === 'RESET_COMBAT' && client.isDM) {
    s.combat = { round: 1, activeIndex: 0, entries: [] };
    return 'Combat tracker reset.';
  }
  throw new Error('You are not authorized for that command.');
}

wss.on('connection', ws => {
  ws.clientId = uid('ply_'); ws.playerName = 'Crew'; ws.role = 'crew'; ws.isDM = false; ws.room = null;
  send(ws, 'HELLO', { version: '6.11.0' });
  ws.on('message', raw => {
    try {
      const message = JSON.parse(raw.toString());
      if (message.type === 'JOIN') {
        const room = rooms.get(String(message.roomCode || '').toUpperCase());
        if (!room) throw new Error('Room not found. Check the six-character code.');
        ws.room = room; ws.playerName = String(message.name || 'Crew').trim().slice(0, 40) || 'Crew';
        const suppliedToken = String(message.dmToken || '');
        ws.isDM = suppliedToken.length === room.dmToken.length && crypto.timingSafeEqual(Buffer.from(suppliedToken), Buffer.from(room.dmToken));
        ws.role = ws.isDM ? 'dm' : (['captain','pilot','gunner','engineer','lookout','crew'].includes(message.role) ? message.role : 'crew');
        room.clients.add(ws); addLog(room.state, `${ws.playerName} joined as ${ws.role}.`); broadcast(room); return;
      }
      if (message.type === 'COMMAND') {
        if (!ws.room) throw new Error('Join a room first.');
        const log = handleCommand(ws.room, ws, message.action, message.payload || {});
        if (log) addLog(ws.room.state, log);
        broadcast(ws.room); return;
      }
    } catch (error) { send(ws, 'ERROR', { message: error.message || 'Command failed.' }); }
  });
  ws.on('close', () => { if (ws.room) { ws.room.clients.delete(ws); addLog(ws.room.state, `${ws.playerName} disconnected.`); broadcast(ws.room); } });
});

setInterval(() => {
  const cutoff = Date.now() - 1000 * 60 * 60 * 24;
  for (const [key, room] of rooms) if (!room.clients.size && Date.parse(room.createdAt) < cutoff) rooms.delete(key);
}, 1000 * 60 * 30).unref();

if (require.main === module) server.listen(PORT, () => console.log(`Spelljammer Console v6.11.0 listening on ${PORT}`));
module.exports = { app, server, rooms, defaultState, normalizeState, stateFor, effectiveWeapon, maxSpeed, shipAC, applyDamage, refreshDerived };
