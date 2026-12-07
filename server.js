const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const {
  VERSION, ROLES, defaultState, migrateState, publicView, applyAction, uid
} = require('./lib/game');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'rooms.json');
const rooms = new Map();
const streams = new Map();
let saveTimer;

const send = (res, status, body, type = 'application/json; charset=utf-8') => {
  const data = type.startsWith('application/json') ? JSON.stringify(body) : body;
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'no-store' });
  res.end(data);
};
const readBody = req => new Promise((resolve, reject) => {
  let data = '';
  req.on('data', chunk => { data += chunk; if (data.length > 2_000_000) req.destroy(); });
  req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(Object.assign(new Error('Invalid JSON body.'), { status: 400 })); } });
  req.on('error', reject);
});
const randomCode = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do { code = Array.from({ length: 5 }, () => alphabet[crypto.randomInt(alphabet.length)]).join(''); } while (rooms.has(code));
  return code;
};
const token = () => crypto.randomBytes(24).toString('base64url');

function hydrateStoredRoom(raw) {
  return { code: raw.code, dmToken: raw.dmToken, state: migrateState(raw.state), sessions: new Map(raw.sessions || []) };
}
function loadRooms() {
  try {
    const stored = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    for (const raw of stored) rooms.set(raw.code, hydrateStoredRoom(raw));
    console.log(`Restored ${rooms.size} command room(s).`);
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Room restore warning:', error.message);
  }
}
function persistSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const stored = [...rooms.values()].map(room => ({ code: room.code, dmToken: room.dmToken, state: room.state, sessions: [...room.sessions.entries()] }));
      fs.writeFileSync(DATA_FILE, JSON.stringify(stored, null, 2));
    } catch (error) { console.error('Room save warning:', error.message); }
  }, 100);
}
function sessionFor(room, authToken) {
  if (authToken === room.dmToken) return { id: 'dm', name: 'Dungeon Master', role: 'DM', isDM: true };
  const session = room.sessions.get(authToken);
  return session ? { ...session, isDM: false } : null;
}
function broadcast(room) {
  const clients = streams.get(room.code) || new Set();
  for (const client of clients) {
    const session = sessionFor(room, client.token);
    if (!session) { client.res.end(); clients.delete(client); continue; }
    client.res.write(`event: state\ndata: ${JSON.stringify(publicView(room.state, session.role, session.isDM))}\n\n`);
  }
}
function roomAndSession(code, authToken) {
  const room = rooms.get(String(code || '').toUpperCase());
  if (!room) throw Object.assign(new Error('Command room not found.'), { status: 404 });
  const session = sessionFor(room, authToken);
  if (!session) throw Object.assign(new Error('Session expired. Join the room again.'), { status: 401 });
  return { room, session };
}
function bearer(req, url) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : url.searchParams.get('token');
}
function mime(file) {
  return ({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' })[path.extname(file)] || 'application/octet-stream';
}
function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  if (rel.includes('..')) return send(res, 403, { error: 'Forbidden.' });
  const file = path.join(PUBLIC, rel);
  fs.readFile(file, (error, data) => {
    if (error) return send(res, 404, { error: 'Not found.' });
    res.writeHead(200, { 'Content-Type': mime(file), 'Cache-Control': rel === 'sw.js' ? 'no-cache' : 'public, max-age=300' }); res.end(data);
  });
}

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean);
  if (url.pathname === '/api/health') return send(res, 200, { ok: true, version: VERSION, rooms: rooms.size });
  if (req.method === 'POST' && url.pathname === '/api/rooms') {
    const body = await readBody(req); const code = randomCode(); const dmToken = token();
    const room = { code, dmToken, sessions: new Map(), state: defaultState(body.shipName || 'Astral Wren') };
    rooms.set(code, room); persistSoon();
    return send(res, 201, { code, token: dmToken, role: 'DM', state: publicView(room.state, 'DM', true) });
  }
  if (parts[0] !== 'api' || parts[1] !== 'rooms' || !parts[2]) return send(res, 404, { error: 'API route not found.' });
  const code = parts[2].toUpperCase();
  if (req.method === 'POST' && parts[3] === 'join') {
    const room = rooms.get(code); if (!room) return send(res, 404, { error: 'Command room not found.' });
    const body = await readBody(req); const role = ROLES.includes(body.role) && body.role !== 'DM' ? body.role : 'Lookout'; const authToken = token();
    const session = { id: uid('crew'), name: String(body.name || role).slice(0, 60), role };
    room.sessions.set(authToken, session); room.state.crew = [...room.sessions.values()]; persistSoon(); broadcast(room);
    return send(res, 200, { code, token: authToken, role, state: publicView(room.state, role, false) });
  }
  const authToken = bearer(req, url); const { room, session } = roomAndSession(code, authToken);
  if (req.method === 'GET' && parts[3] === 'state') return send(res, 200, publicView(room.state, session.role, session.isDM));
  if (req.method === 'GET' && parts[3] === 'events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`event: state\ndata: ${JSON.stringify(publicView(room.state, session.role, session.isDM))}\n\n`);
    const client = { res, token: authToken }; if (!streams.has(code)) streams.set(code, new Set()); streams.get(code).add(client);
    const heartbeat = setInterval(() => res.write(': keepalive\n\n'), 20000);
    req.on('close', () => { clearInterval(heartbeat); streams.get(code)?.delete(client); }); return;
  }
  if (req.method === 'POST' && parts[3] === 'action') {
    const body = await readBody(req);
    applyAction(room.state, body.action, body.payload, { isDM: session.isDM, role: session.role });
    persistSoon(); broadcast(room); return send(res, 200, { ok: true, state: publicView(room.state, session.role, session.isDM) });
  }
  if (req.method === 'POST' && parts[3] === 'role') {
    if (session.isDM) throw Object.assign(new Error('The DM role cannot be changed.'), { status: 400 });
    const body = await readBody(req); if (!ROLES.includes(body.role) || body.role === 'DM') throw Object.assign(new Error('Invalid role.'), { status: 400 });
    room.sessions.set(authToken, { ...session, isDM: undefined, role: body.role }); room.state.crew = [...room.sessions.values()]; persistSoon(); broadcast(room);
    return send(res, 200, { ok: true, role: body.role, state: publicView(room.state, body.role, false) });
  }
  if (req.method === 'GET' && parts[3] === 'export') {
    if (!session.isDM) throw Object.assign(new Error('DM authorization required.'), { status: 403 });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="spelljammer-${code}.json"` }); return res.end(JSON.stringify(room.state, null, 2));
  }
  if (req.method === 'POST' && parts[3] === 'import') {
    if (!session.isDM) throw Object.assign(new Error('DM authorization required.'), { status: 403 });
    const body = await readBody(req); room.state = migrateState(body.state || body); persistSoon(); broadcast(room); return send(res, 200, { ok: true, state: publicView(room.state, 'DM', true) });
  }
  return send(res, 404, { error: 'API route not found.' });
}

loadRooms();
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) await api(req, res, url); else serveStatic(req, res, url.pathname);
  } catch (error) {
    if (!res.headersSent) send(res, error.status || 500, { error: error.message || 'Unexpected server error.' });
    else res.end();
  }
});
server.listen(PORT, HOST, () => console.log(`Spelljammer Console v${VERSION} listening on http://${HOST}:${PORT}`));

module.exports = { server, rooms };
