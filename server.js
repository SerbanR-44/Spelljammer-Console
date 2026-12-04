'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const game = require('./game');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const rooms = new Map();
const clients = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(data) });
  res.end(data);
}

const server = http.createServer((req, res) => {
  if (req.url === '/health') return json(res, 200, { ok: true, rooms: rooms.size });
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { pathname = '/'; }
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(PUBLIC, relative);
  if (!file.startsWith(`${PUBLIC}${path.sep}`) && file !== path.join(PUBLIC, 'index.html')) return json(res, 403, { error: 'Forbidden' });
  fs.stat(file, (error, stat) => {
    if (error || !stat.isFile()) return json(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
});

function roomCode() {
  let code;
  do code = Math.random().toString(36).slice(2, 7).toUpperCase(); while (rooms.has(code));
  return code;
}

function wsFrame(payload) {
  const body = Buffer.from(JSON.stringify(payload));
  let header;
  if (body.length < 126) header = Buffer.from([0x81, body.length]);
  else if (body.length < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(body.length, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(body.length), 2); }
  return Buffer.concat([header, body]);
}

function send(client, type, payload = {}) {
  if (!client || client.socket.destroyed) return;
  client.socket.write(wsFrame({ type, ...payload }));
}

function reply(client, requestId, ok, payload = {}) {
  send(client, 'reply', { requestId, ok, ...(ok ? payload : { error: payload.error || 'Request failed.' }) });
}

function frameClose(socket) {
  if (!socket.destroyed) socket.end(Buffer.from([0x88, 0x00]));
}

function parseFrames(client, chunk) {
  client.buffer = Buffer.concat([client.buffer, chunk]);
  while (client.buffer.length >= 2) {
    const first = client.buffer[0];
    const second = client.buffer[1];
    const opcode = first & 0x0f;
    const masked = Boolean(second & 0x80);
    let length = second & 0x7f;
    let offset = 2;
    if (length === 126) { if (client.buffer.length < 4) return; length = client.buffer.readUInt16BE(2); offset = 4; }
    else if (length === 127) { if (client.buffer.length < 10) return; const big = client.buffer.readBigUInt64BE(2); if (big > BigInt(1e7)) return frameClose(client.socket); length = Number(big); offset = 10; }
    const maskLength = masked ? 4 : 0;
    if (client.buffer.length < offset + maskLength + length) return;
    let payload = Buffer.from(client.buffer.subarray(offset + maskLength, offset + maskLength + length));
    if (masked) {
      const mask = client.buffer.subarray(offset, offset + 4);
      for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
    }
    client.buffer = client.buffer.subarray(offset + maskLength + length);
    if (opcode === 0x8) return frameClose(client.socket);
    if (opcode === 0x9) { client.socket.write(Buffer.from([0x8a, payload.length, ...payload])); continue; }
    if (opcode !== 0x1) continue;
    try { handleMessage(client, JSON.parse(payload.toString('utf8'))); }
    catch (error) { send(client, 'server:error', { error: error.message || 'Malformed message.' }); }
  }
}

function roomFor(client) {
  return client.roomCode ? rooms.get(client.roomCode) : null;
}

function playerFor(client, room = roomFor(client)) {
  return room && client.playerId ? room.players.get(client.playerId) : null;
}

function isDm(client, room = roomFor(client)) {
  return Boolean(room && client.dmAuthenticated && client.playerId === room.dmPlayerId);
}

function publicRoom(room, player, dm = false) {
  return { code: room.code, player, presence: [...room.players.values()].map(({ id, name, role }) => ({ id, name, role })), state: game.publicState(room.state, player, dm) };
}

function broadcast(room) {
  game.updateDerived(room.state);
  room.state.version += 1;
  room.touchedAt = Date.now();
  for (const player of room.players.values()) {
    const client = clients.get(player.socketId);
    if (client) send(client, 'room:state', { room: publicRoom(room, player, isDm(client, room)) });
  }
}

function requireRoomPlayer(client) {
  const room = roomFor(client);
  const player = playerFor(client, room);
  if (!room || !player) throw new Error('Join a ship room first.');
  return { room, player };
}

function requireRole(player, dm, roles) {
  if (!dm && !roles.includes(player.role)) throw new Error(`This action requires: ${roles.join(' or ')}.`);
}

function action(client, payload) {
  const { room, player } = requireRoomPlayer(client);
  const dm = isDm(client, room);
  const state = room.state;
  const ship = state.ship;
  switch (payload.action) {
    case 'role:change': {
      if (!game.ROLES.includes(payload.role)) throw new Error('Invalid role.');
      player.role = payload.role;
      game.pushLog(state, `${player.name} changed role to ${payload.role}.`);
      break;
    }
    case 'navigation:set': {
      requireRole(player, dm, ['pilot', 'captain']);
      if (!game.HEADINGS.includes(payload.heading) || !game.MANEUVERS.includes(payload.maneuver) || !game.SIDES.includes(payload.side)) throw new Error('Invalid navigation setting.');
      const speed = game.clamp(payload.speed, 0, game.maxSpeed(ship));
      ship.navigation = { heading: payload.heading, maneuver: payload.maneuver, side: payload.side, speed };
      game.pushLog(state, `${player.name}: ${payload.heading}, speed ${speed}, ${payload.maneuver}, ${payload.side} side.`);
      break;
    }
    case 'weapon:fire': {
      requireRole(player, dm, ['gunner']);
      game.fireWeapon(state, payload.weaponId, payload.enemyId, payload.damage);
      break;
    }
    case 'weapon:reload': {
      requireRole(player, dm, ['gunner']);
      const weapon = game.reloadWeapon(ship, payload.weaponId);
      game.pushLog(state, `${player.name} reloaded ${weapon.name} to ${game.effectiveMaxAmmo(ship, weapon)} ammunition.`);
      break;
    }
    case 'engineer:repair-system': {
      requireRole(player, dm, ['engineer']);
      const system = ship.systems.find(item => item.id === payload.systemId);
      const repaired = game.repairSystem(ship, payload.systemId, 10);
      game.pushLog(state, `${player.name} repaired ${system.name} for ${repaired} HP (1 supply).`);
      break;
    }
    case 'engineer:repair-hull': {
      requireRole(player, dm, ['engineer']);
      const result = game.repairHull(ship, 10);
      game.pushLog(state, `${player.name} restored ${result.repaired} hull HP through ${result.systemName} (1 supply).`);
      break;
    }
    case 'order:add': {
      requireRole(player, dm, ['captain']);
      const assignee = room.players.get(String(payload.assigneeId));
      if (!assignee) throw new Error('Crew member not found.');
      state.orders.unshift({ id: game.id('order'), assigneeId: assignee.id, assigneeName: assignee.name, from: player.name, priority: game.clean(payload.priority, 20) || 'Normal', type: game.clean(payload.orderType, 40) || 'General', text: game.clean(payload.text, 240), status: 'Issued', at: new Date().toISOString() });
      game.pushLog(state, `Captain issued a ${payload.priority || 'Normal'} order to ${assignee.name}.`);
      break;
    }
    case 'order:status': {
      const order = state.orders.find(item => item.id === payload.orderId);
      if (!order || (!dm && order.assigneeId !== player.id && player.role !== 'captain')) throw new Error('Order not found.');
      order.status = ['Acknowledged', 'Complete'].includes(payload.status) ? payload.status : order.status;
      break;
    }
    case 'dm:incoming-damage': {
      if (!dm) throw new Error('DM access required.');
      const result = game.applyDamageToShip(ship, payload.amount, { bypassShields: Boolean(payload.bypassShields) });
      game.pushLog(state, `Incoming damage: ${result.shield} shields, ${result.system} to random system ${result.systemName || 'none'}.`);
      break;
    }
    case 'dm:set-resources': {
      if (!dm) throw new Error('DM access required.');
      ship.shields.max = Math.max(0, Math.round(Number(payload.shieldMax) || 0));
      ship.shields.current = game.clamp(payload.shieldCurrent, 0, ship.shields.max);
      ship.repairSupplies = Math.max(0, Math.round(Number(payload.supplies) || 0));
      break;
    }
    case 'dm:set-system': {
      if (!dm) throw new Error('DM access required.');
      const system = ship.systems.find(item => item.id === payload.systemId);
      if (!system) throw new Error('System not found.');
      system.name = game.clean(payload.name, 60) || system.name;
      system.max = Math.max(1, Math.round(Number(payload.max) || system.max));
      system.current = game.clamp(payload.current, 0, system.max);
      break;
    }
    case 'dm:add-system': {
      if (!dm) throw new Error('DM access required.');
      const max = Math.max(1, Math.round(Number(payload.max) || 20));
      ship.systems.push({ id: game.id('sys'), name: game.clean(payload.name, 60) || 'New System', current: max, max });
      break;
    }
    case 'dm:remove-system': {
      if (!dm) throw new Error('DM access required.');
      if (ship.systems.length <= 1) throw new Error('The ship must retain at least one system.');
      ship.systems = ship.systems.filter(item => item.id !== payload.systemId);
      break;
    }
    case 'dm:add-weapon': {
      if (!dm) throw new Error('DM access required.');
      const weapon = game.addWeapon(ship, payload);
      game.pushLog(state, `${weapon.name} installed with ${game.effectiveMaxAmmo(ship, weapon)} maximum ammunition.`);
      break;
    }
    case 'dm:remove-weapon': {
      if (!dm) throw new Error('DM access required.');
      ship.weapons = ship.weapons.filter(item => item.id !== payload.weaponId);
      break;
    }
    case 'dm:add-upgrade': {
      if (!dm) throw new Error('DM access required.');
      const upgrade = game.addUpgrade(ship, payload);
      game.pushLog(state, `${upgrade.name} installed; ammo capacity ${upgrade.maxAmmo >= 0 ? '+' : ''}${upgrade.maxAmmo} per weapon.`);
      break;
    }
    case 'dm:remove-upgrade': {
      if (!dm) throw new Error('DM access required.');
      game.removeUpgrade(ship, payload.upgradeId);
      break;
    }
    case 'dm:add-enemy': {
      if (!dm) throw new Error('DM access required.');
      const hull = Math.max(1, Math.round(Number(payload.hull) || 100));
      const enemy = game.normalizeEnemy({ id: game.id('enemy'), name: payload.name, shields: { current: payload.shields, max: payload.shields }, ac: payload.ac, range: payload.range, threat: payload.threat, notes: payload.notes, systems: [{ id: game.id('esys'), name: 'Hull Structure', current: hull, max: hull }], weapons: [], reveal: {} });
      state.enemies.push(enemy);
      break;
    }
    case 'dm:remove-enemy': {
      if (!dm) throw new Error('DM access required.');
      state.enemies = state.enemies.filter(item => item.id !== payload.enemyId);
      break;
    }
    case 'dm:enemy-system': {
      if (!dm) throw new Error('DM access required.');
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      if (payload.mode === 'add') {
        const max = Math.max(1, Math.round(Number(payload.max) || 20));
        enemy.systems.push({ id: game.id('esys'), name: game.clean(payload.name, 60) || 'System', current: max, max });
      } else if (payload.mode === 'remove') {
        if (enemy.systems.length <= 1) throw new Error('Enemy must retain one system.');
        enemy.systems = enemy.systems.filter(item => item.id !== payload.systemId);
        enemy.reveal.systemIds = enemy.reveal.systemIds.filter(item => item !== payload.systemId);
      } else {
        const system = enemy.systems.find(item => item.id === payload.systemId);
        if (!system) throw new Error('Enemy system not found.');
        system.name = game.clean(payload.name, 60) || system.name;
        system.max = Math.max(1, Math.round(Number(payload.max) || system.max));
        system.current = game.clamp(payload.current, 0, system.max);
      }
      break;
    }
    case 'dm:enemy-reveal': {
      if (!dm) throw new Error('DM access required.');
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      if (['hull', 'shields', 'ac', 'weapons'].includes(payload.field)) enemy.reveal[payload.field] = Boolean(payload.value);
      else if (payload.field === 'system') {
        const ids = new Set(enemy.reveal.systemIds);
        if (payload.value) ids.add(payload.systemId); else ids.delete(payload.systemId);
        enemy.reveal.systemIds = [...ids];
      }
      break;
    }
    case 'dm:template-save': {
      if (!dm) throw new Error('DM access required.');
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      const template = game.clone(enemy);
      template.id = game.id('template');
      template.name = game.clean(payload.name, 60) || enemy.name;
      state.templates.push(template);
      break;
    }
    case 'dm:template-spawn': {
      if (!dm) throw new Error('DM access required.');
      const template = state.templates.find(item => item.id === payload.templateId);
      if (!template) throw new Error('Template not found.');
      const enemy = game.clone(template);
      enemy.id = game.id('enemy');
      enemy.name = `${template.name} ${state.enemies.filter(item => item.name.startsWith(template.name)).length + 1}`;
      enemy.systems.forEach(system => { system.id = game.id('esys'); });
      enemy.reveal = { hull: false, shields: false, ac: false, weapons: false, systemIds: [] };
      state.enemies.push(enemy);
      break;
    }
    case 'dm:template-delete': {
      if (!dm) throw new Error('DM access required.');
      state.templates = state.templates.filter(item => item.id !== payload.templateId);
      break;
    }
    case 'dm:load-state': {
      if (!dm) throw new Error('DM access required.');
      const loaded = game.clone(payload.state);
      game.normalizeState(loaded);
      room.state = loaded;
      game.pushLog(room.state, 'Campaign save loaded by DM.');
      break;
    }
    case 'dm:new-ship': {
      if (!dm) throw new Error('DM access required.');
      room.state = game.defaultState(payload.name || 'The Astral Wren');
      break;
    }
    default: throw new Error('Unknown action.');
  }
  game.updateDerived(room.state);
  broadcast(room);
  return { room: publicRoom(room, player, dm) };
}

function handleMessage(client, message) {
  const requestId = String(message.requestId || '');
  try {
    if (message.type === 'room:create') {
      const code = roomCode();
      const player = { id: game.id('player'), socketId: client.id, name: game.clean(message.name, 40) || 'DM', role: 'captain' };
      const room = { code, dmPin: String(message.dmPin || '0000').slice(0, 12), dmPlayerId: player.id, players: new Map([[player.id, player]]), state: game.defaultState(message.shipName), touchedAt: Date.now() };
      rooms.set(code, room);
      client.roomCode = code; client.playerId = player.id; client.dmAuthenticated = true;
      reply(client, requestId, true, { room: publicRoom(room, player, true) });
      broadcast(room);
      return;
    }
    if (message.type === 'room:join') {
      const code = game.clean(message.code, 8).toUpperCase();
      const room = rooms.get(code);
      if (!room) throw new Error('Ship code not found.');
      const wantsDm = message.role === 'dm';
      if (wantsDm && String(message.dmPin || '') !== room.dmPin) throw new Error('Incorrect DM PIN.');
      const player = { id: game.id('player'), socketId: client.id, name: game.clean(message.name, 40) || 'Crew', role: wantsDm ? 'captain' : (game.ROLES.includes(message.role) ? message.role : 'lookout') };
      room.players.set(player.id, player);
      client.roomCode = code; client.playerId = player.id; client.dmAuthenticated = wantsDm;
      if (wantsDm) room.dmPlayerId = player.id;
      reply(client, requestId, true, { room: publicRoom(room, player, wantsDm) });
      broadcast(room);
      return;
    }
    if (message.type === 'action') {
      const result = action(client, message.payload || {});
      reply(client, requestId, true, result);
      return;
    }
    throw new Error('Unknown message type.');
  } catch (error) {
    reply(client, requestId, false, { error: error.message });
  }
}

function disconnect(client) {
  clients.delete(client.id);
  const room = roomFor(client);
  if (!room || !client.playerId) return;
  room.players.delete(client.playerId);
  broadcast(room);
}

server.on('upgrade', (req, socket) => {
  if (req.url !== '/ws' || String(req.headers.upgrade).toLowerCase() !== 'websocket') return socket.destroy();
  const key = req.headers['sec-websocket-key'];
  if (!key) return socket.destroy();
  const accept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${accept}`, '\r\n'].join('\r\n'));
  const client = { id: game.id('socket'), socket, buffer: Buffer.alloc(0), roomCode: null, playerId: null, dmAuthenticated: false };
  clients.set(client.id, client);
  socket.on('data', chunk => parseFrames(client, chunk));
  socket.on('close', () => disconnect(client));
  socket.on('error', () => disconnect(client));
  send(client, 'server:ready', { ok: true });
});

setInterval(() => {
  const cutoff = Date.now() - 12 * 60 * 60 * 1000;
  for (const [code, room] of rooms) if (!room.players.size && room.touchedAt < cutoff) rooms.delete(code);
}, 60 * 60 * 1000).unref();

function startServer(port = PORT, callback) {
  return server.listen(port, '0.0.0.0', callback);
}

if (require.main === module) startServer(PORT, () => console.log(`Spelljammer console ready on port ${PORT}`));

module.exports = { server, rooms, clients, startServer };
