'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { defaultState, normalizeState, viewFor, applyAction, ROLES } = require('./src/model');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC = path.join(__dirname, 'public');
const ROOM_DIR = path.join(__dirname, 'data', 'rooms');
fs.mkdirSync(ROOM_DIR, { recursive: true });

const rooms = new Map();
const sessions = new Map();
const streams = new Map();
const token = () => crypto.randomBytes(24).toString('hex');
const roomCode = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) code += chars[crypto.randomInt(chars.length)];
  return code;
};

function cleanCode(value) { return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5); }
function roomPath(code) { return path.join(ROOM_DIR, `${code}.json`); }
function saveRoom(room) {
  const data = JSON.stringify({ code: room.code, dmPin: room.dmPin, state: room.state }, null, 2);
  const temp = `${roomPath(room.code)}.tmp`;
  fs.writeFileSync(temp, data);
  fs.renameSync(temp, roomPath(room.code));
}
function loadRoom(code) {
  if (rooms.has(code)) return rooms.get(code);
  try {
    const parsed = JSON.parse(fs.readFileSync(roomPath(code), 'utf8'));
    const room = { code, dmPin: String(parsed.dmPin || '0000'), state: normalizeState(parsed.state) };
    rooms.set(code, room);
    return room;
  } catch { return null; }
}

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(text);
}

function body(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 1_000_000) { reject(new Error('Request is too large.')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('Invalid JSON.')); }
    });
    req.on('error', reject);
  });
}

function authenticate(code, sessionToken) {
  const session = sessions.get(sessionToken);
  if (!session || session.code !== code) return null;
  return session;
}

function sendEvent(sessionToken) {
  const session = sessions.get(sessionToken);
  const room = session && rooms.get(session.code);
  const targets = streams.get(sessionToken);
  if (!session || !room || !targets) return;
  const payload = `data: ${JSON.stringify({ type: 'state', view: viewFor(room.state, session.role, session.name) })}\n\n`;
  for (const res of targets) res.write(payload);
}

function broadcast(code) {
  for (const [sessionToken, session] of sessions) if (session.code === code) sendEvent(sessionToken);
}

function routeStatic(req, res, pathname) {
  const requested = pathname === '/' ? '/index.html' : pathname;
  const file = path.normalize(path.join(PUBLIC, requested));
  if (!file.startsWith(PUBLIC)) return json(res, 403, { error: 'Forbidden' });
  fs.readFile(file, (error, data) => {
    if (error) return json(res, 404, { error: 'Not found' });
    const ext = path.extname(file);
    const mime = ({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' })[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'"
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  try {
    if (pathname === '/api/health') return json(res, 200, { ok: true, rooms: rooms.size });

    if (req.method === 'POST' && pathname === '/api/room') {
      const input = await body(req);
      let code;
      do code = roomCode(); while (rooms.has(code) || fs.existsSync(roomPath(code)));
      const dmPin = String(input.dmPin || '').replace(/\D/g, '').slice(0, 4);
      if (dmPin.length !== 4) return json(res, 400, { error: 'DM PIN must contain four digits.' });
      const room = { code, dmPin, state: defaultState(String(input.shipName || 'Astral Wren').slice(0, 80)) };
      rooms.set(code, room);
      const sessionToken = token();
      sessions.set(sessionToken, { code, name: String(input.name || 'Dungeon Master').slice(0, 80), role: 'DM' });
      saveRoom(room);
      return json(res, 201, { code, token: sessionToken, role: 'DM' });
    }

    if (req.method === 'POST' && pathname === '/api/join') {
      const input = await body(req);
      const code = cleanCode(input.code);
      const room = loadRoom(code);
      if (!room) return json(res, 404, { error: 'Ship room not found.' });
      const role = ROLES.includes(input.role) ? input.role : 'Lookout';
      if (role === 'DM' && String(input.dmPin || '') !== room.dmPin) return json(res, 403, { error: 'Incorrect DM PIN.' });
      const name = String(input.name || '').trim().slice(0, 80);
      if (!name) return json(res, 400, { error: 'Enter your crew name.' });
      const sessionToken = token();
      sessions.set(sessionToken, { code, name, role });
      return json(res, 200, { code, token: sessionToken, role });
    }

    if (req.method === 'GET' && pathname === '/api/events') {
      const code = cleanCode(url.searchParams.get('code'));
      const sessionToken = url.searchParams.get('token');
      const session = authenticate(code, sessionToken);
      if (!session) return json(res, 401, { error: 'Session expired.' });
      res.writeHead(200, {
        'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive',
        'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff'
      });
      res.write(': connected\n\n');
      if (!streams.has(sessionToken)) streams.set(sessionToken, new Set());
      streams.get(sessionToken).add(res);
      sendEvent(sessionToken);
      const ping = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => {
        clearInterval(ping);
        streams.get(sessionToken)?.delete(res);
        if (!streams.get(sessionToken)?.size) streams.delete(sessionToken);
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/action') {
      const input = await body(req);
      const code = cleanCode(input.code);
      const session = authenticate(code, input.token);
      const room = loadRoom(code);
      if (!session || !room) return json(res, 401, { error: 'Session expired.' });
      room.state = applyAction(room.state, session, String(input.type || ''), input.payload || {});
      saveRoom(room);
      broadcast(code);
      return json(res, 200, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/api/export') {
      const code = cleanCode(url.searchParams.get('code'));
      const session = authenticate(code, url.searchParams.get('token'));
      const room = loadRoom(code);
      if (!session || !room || session.role !== 'DM') return json(res, 403, { error: 'DM access required.' });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="spelljammer-${code}.json"`, 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(room.state, null, 2));
    }

    if (req.method === 'GET') return routeStatic(req, res, pathname);
    return json(res, 404, { error: 'Not found' });
  } catch (error) {
    console.error(error);
    if (!res.headersSent) json(res, 400, { error: error.message || 'Request failed.' });
    else res.end();
  }
});

if (require.main === module) server.listen(PORT, HOST, () => console.log(`Spelljammer console listening on http://${HOST}:${PORT}`));
module.exports = { server, rooms, sessions, saveRoom, loadRoom };
