const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const http = require('node:http');
const S = require('./lib/state');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.ROOM_DATA_DIR || path.join(__dirname, 'data');
const rooms = new Map();
const sessions = new Map();
const streams = new Map();

function makeCode() {
  let code;
  do code = crypto.randomBytes(4).toString('base64url').slice(0, 5).toUpperCase(); while (rooms.has(code));
  return code;
}
function roomFile(code) { return path.join(DATA_DIR, `${code}.json`); }
function persist(room) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(roomFile(room.code), JSON.stringify({ code: room.code, dmKey: room.dmKey, state: room.state, savedAt: new Date().toISOString() }, null, 2));
  } catch (error) { console.error(`Room ${room.code} could not be saved:`, error.message); }
}
function loadRoom(code) {
  const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (rooms.has(clean)) return rooms.get(clean);
  try {
    const stored = JSON.parse(fs.readFileSync(roomFile(clean), 'utf8'));
    const room = { code: clean, dmKey: stored.dmKey || crypto.randomBytes(24).toString('base64url'), state: S.normalizeState(stored.state), players: new Map() };
    rooms.set(clean, room);
    return room;
  } catch { return null; }
}
function playerForSession(sessionId) {
  const session = sessions.get(sessionId);
  const room = session && rooms.get(session.roomCode);
  return room ? { room, player: room.players.get(sessionId) } : {};
}
function roomPayload(room, player) {
  return { code: room.code, player, state: S.publicState(room.state, player), players: [...room.players.values()].map(({ id, name, role }) => ({ id, name, role })) };
}
function sendEvent(response, event, data) {
  response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
function broadcast(room) {
  room.state.version = S.number(room.state.version, 0) + 1;
  room.state.ship.alert = S.shipAlert(room.state.ship);
  persist(room);
  for (const [sessionId, player] of room.players) {
    for (const response of streams.get(sessionId) || []) sendEvent(response, 'room:state', roomPayload(room, player));
  }
}
function log(state, message, isPublic = true) {
  state.log.push({ id: S.uid('log'), at: new Date().toISOString(), message: S.text(message), public: isPublic });
  state.log = state.log.slice(-200);
}
function requireDm(player) { if (player?.role !== 'DM') throw new Error('Only the DM can use this control.'); }
function requireRole(player, ...roles) { if (!roles.includes(player?.role) && player?.role !== 'DM') throw new Error(`Requires ${roles.join(' or ')} role.`); }
function findEnemy(state, id) { const e = state.enemies.find(x => x.id === id); if (!e) throw new Error('Enemy ship not found.'); return e; }
function findWeapon(list, id) { const w = list.find(x => x.id === id); if (!w) throw new Error('Weapon not found.'); return w; }
function findSystem(list, id) { const s = list.find(x => x.id === id || x.key === id); if (!s) throw new Error('System not found.'); return s; }
function clone(value) { return JSON.parse(JSON.stringify(value)); }

function handleAction(room, player, type, p = {}) {
  const state = room.state;
  switch (type) {
    case 'player:setRole': {
      const roles = ['Captain', 'Pilot', 'Engineer', 'Gunner', 'Lookout', 'Crew'];
      if (!roles.includes(p.role)) throw new Error('Invalid role.');
      player.role = p.role; log(state, `${player.name} changed role to ${p.role}.`); break;
    }
    case 'pilot:set': {
      requireRole(player, 'Pilot');
      const headings = ['N','NE','E','SE','S','SW','W','NW'];
      const maneuvers = ['Hold Course','Standard Turn','Hard Turn','Evasive Action','Ram'];
      state.ship.heading = headings.includes(p.heading) ? p.heading : state.ship.heading;
      state.ship.maneuver = maneuvers.includes(p.maneuver) ? p.maneuver : state.ship.maneuver;
      state.ship.speed = S.clamp(p.speed, 0, S.helmMaxSpeed(state.ship));
      log(state, `${player.name} set ${state.ship.heading}, speed ${state.ship.speed}, ${state.ship.maneuver}.`); break;
    }
    case 'captain:order': {
      requireRole(player, 'Captain');
      const order = { id: S.uid('order'), at: new Date().toISOString(), from: player.name, to: S.text(p.to, 'All'), text: S.text(p.text) };
      if (!order.text) throw new Error('Order text is required.');
      state.orders.push(order); state.orders = state.orders.slice(-100); log(state, `Order to ${order.to}: ${order.text}`); break;
    }
    case 'engineer:repairSystem': {
      requireRole(player, 'Engineer');
      const sys = findSystem(state.ship.systems, p.systemId);
      if (state.ship.repairSupplies < 1) throw new Error('No repair supplies remain.');
      const max = S.effectiveSystemMax(sys); if (sys.currentHp >= max) throw new Error('System is already fully repaired.');
      const amount = Math.max(1, S.number(sys.repairPerSupply, 10) + S.sumUpgrades(sys.upgrades, 'repair'));
      sys.currentHp = Math.min(max, sys.currentHp + amount); state.ship.repairSupplies -= 1;
      log(state, `${player.name} repaired ${sys.name} for ${amount} HP (1 supply).`); break;
    }
    case 'engineer:repairHull': {
      requireRole(player, 'Engineer');
      if (state.ship.repairSupplies < 1) throw new Error('No repair supplies remain.');
      const damaged = state.ship.systems.filter(x => x.currentHp < S.effectiveSystemMax(x)).sort((a,b) => (a.currentHp/S.effectiveSystemMax(a)) - (b.currentHp/S.effectiveSystemMax(b)))[0];
      if (!damaged) throw new Error('Hull systems are already fully repaired.');
      damaged.currentHp = Math.min(S.effectiveSystemMax(damaged), damaged.currentHp + 10); state.ship.repairSupplies -= 1;
      log(state, `${player.name} repaired hull (${damaged.name}) for 10 HP (1 supply).`); break;
    }
    case 'gunner:reload': {
      requireRole(player, 'Gunner');
      const w = findWeapon(state.ship.weapons, p.weaponId);
      const max = w.magazineMax + S.sumUpgrades(w.upgrades, 'magazine') + S.sumUpgrades(state.ship.upgrades, 'magazine');
      const needed = Math.max(0, max - w.magazine); const moved = Math.min(needed, w.reserve);
      if (!moved) throw new Error(w.reserve <= 0 ? 'Reserve ammunition is empty.' : 'Magazine is already full.');
      w.magazine += moved; w.reserve -= moved; log(state, `${player.name} reloaded ${w.name}: ${moved} round(s).`); break;
    }
    case 'gunner:fire': {
      requireRole(player, 'Gunner');
      const w = findWeapon(state.ship.weapons, p.weaponId); const enemy = findEnemy(state, p.enemyId);
      if (w.magazine <= 0) throw new Error('Weapon magazine is empty.');
      if (S.scaledDamage(state.ship, w) === 'Cannot fire') throw new Error('Weapon Controls damage prevents firing.');
      w.magazine -= 1;
      const damage = Math.max(0, S.number(p.damage)); const result = S.applyEnemyDamage(enemy, damage);
      log(state, `${player.name} fired ${w.name} at ${enemy.name} (${damage} damage; ${result.absorbed} shields${result.systemName ? `, ${result.systemDamage} to ${result.systemName}` : ''}).`); break;
    }
    case 'dm:setShip': {
      requireDm(player);
      if (p.name != null) state.ship.name = S.text(p.name, state.ship.name);
      if (p.shieldMax != null) state.ship.shields.max = Math.max(0, S.number(p.shieldMax));
      if (p.shieldCurrent != null) state.ship.shields.current = S.clamp(p.shieldCurrent, 0, state.ship.shields.max);
      if (p.supplies != null) state.ship.repairSupplies = Math.max(0, S.number(p.supplies));
      if (p.maxSpeed != null) state.ship.maxSpeed = Math.max(0, S.number(p.maxSpeed, 8));
      break;
    }
    case 'dm:updateSystem': {
      requireDm(player); const sys = findSystem(state.ship.systems, p.systemId);
      if (p.name != null) sys.name = S.text(p.name, sys.name);
      if (p.maxHp != null) sys.maxHp = Math.max(1, S.number(p.maxHp, 1));
      if (p.currentHp != null) sys.currentHp = S.clamp(p.currentHp, 0, S.effectiveSystemMax(sys));
      if (p.baseAc != null) sys.baseAc = S.number(p.baseAc);
      if (p.repairPerSupply != null) sys.repairPerSupply = Math.max(1, S.number(p.repairPerSupply, 10));
      break;
    }
    case 'dm:addSystem': {
      requireDm(player); state.ship.systems.push({ id: S.uid('sys'), key: S.text(p.key || p.name).toLowerCase().replace(/\W+/g,'-'), name: S.text(p.name,'New System'), currentHp: Math.max(1,S.number(p.maxHp,10)), maxHp: Math.max(1,S.number(p.maxHp,10)), baseAc: S.number(p.baseAc), repairPerSupply: Math.max(1,S.number(p.repairPerSupply,10)), upgrades: [] }); break;
    }
    case 'dm:removeSystem': requireDm(player); state.ship.systems = state.ship.systems.filter(x => x.id !== p.systemId); break;
    case 'dm:damagePlayer': {
      requireDm(player); const result = S.applyPlayerDamage(state.ship, p.amount); log(state, `Player ship took ${Math.max(0,S.number(p.amount))} damage (${result.absorbed} shields${result.systemName ? `, ${result.systemDamage} to random system ${result.systemName}` : ''}).`); break;
    }
    case 'dm:addPlayerWeapon': requireDm(player); state.ship.weapons.push(S.sanitizeWeapon(p.weapon, false)); break;
    case 'dm:updatePlayerWeapon': {
      requireDm(player); const i = state.ship.weapons.findIndex(x => x.id === p.weaponId); if (i < 0) throw new Error('Weapon not found.');
      const old = state.ship.weapons[i]; state.ship.weapons[i] = { ...S.sanitizeWeapon({ ...old, ...p.weapon }, false), id: old.id, upgrades: old.upgrades };
      break;
    }
    case 'dm:removePlayerWeapon': requireDm(player); state.ship.weapons = state.ship.weapons.filter(x => x.id !== p.weaponId); break;
    case 'dm:setAmmo': {
      requireDm(player); const w = findWeapon(state.ship.weapons, p.weaponId);
      if (p.magazineMax != null) w.magazineMax = Math.max(1,S.number(p.magazineMax,1));
      if (p.magazine != null) w.magazine = S.clamp(p.magazine,0,w.magazineMax + S.sumUpgrades(w.upgrades,'magazine'));
      if (p.reserveMax != null) w.reserveMax = Math.max(0,S.number(p.reserveMax));
      if (p.reserve != null) w.reserve = Math.max(0,S.number(p.reserve)); break;
    }
    case 'dm:addUpgrade': {
      requireDm(player); const up = S.sanitizeUpgrade(p.upgrade);
      if (p.scope === 'ship') state.ship.upgrades.push(up);
      else if (p.scope === 'system') findSystem(state.ship.systems,p.targetId).upgrades.push(up);
      else if (p.scope === 'weapon') findWeapon(state.ship.weapons,p.targetId).upgrades.push(up);
      else throw new Error('Invalid upgrade scope.'); break;
    }
    case 'dm:removeUpgrade': {
      requireDm(player); let list;
      if (p.scope === 'ship') list = state.ship.upgrades;
      else if (p.scope === 'system') list = findSystem(state.ship.systems,p.targetId).upgrades;
      else if (p.scope === 'weapon') list = findWeapon(state.ship.weapons,p.targetId).upgrades;
      else throw new Error('Invalid upgrade scope.');
      const i=list.findIndex(x=>x.id===p.upgradeId); if(i>=0) list.splice(i,1); break;
    }
    case 'dm:librarySave': requireDm(player); state.upgradeLibrary.push({ ...S.sanitizeUpgrade(p.upgrade), scope: ['ship','system','weapon'].includes(p.scope)?p.scope:'weapon' }); break;
    case 'dm:libraryDelete': requireDm(player); state.upgradeLibrary = state.upgradeLibrary.filter(x=>x.id!==p.upgradeId); break;
    case 'dm:libraryApply': {
      requireDm(player); const source=state.upgradeLibrary.find(x=>x.id===p.upgradeId); if(!source) throw new Error('Preset not found.'); const copy={...clone(source),id:S.uid('upg')}; delete copy.scope;
      if(source.scope==='ship') state.ship.upgrades.push(copy); else if(source.scope==='system') findSystem(state.ship.systems,p.targetId).upgrades.push(copy); else findWeapon(state.ship.weapons,p.targetId).upgrades.push(copy); break;
    }
    case 'dm:addEnemy': requireDm(player); state.enemies.push(S.sanitizeEnemy(p.enemy)); break;
    case 'dm:updateEnemy': {
      requireDm(player); const i=state.enemies.findIndex(x=>x.id===p.enemyId); if(i<0) throw new Error('Enemy not found.'); state.enemies[i]=S.sanitizeEnemy({...state.enemies[i],...p.enemy,id:state.enemies[i].id}); break;
    }
    case 'dm:removeEnemy': requireDm(player); state.enemies=state.enemies.filter(x=>x.id!==p.enemyId); delete state.combat.initiatives[p.enemyId]; if(state.combat.activeId===p.enemyId) state.combat.activeId=null; break;
    case 'dm:damageEnemy': { requireDm(player); const e=findEnemy(state,p.enemyId); const r=S.applyEnemyDamage(e,p.amount); log(state,`${e.name} took ${Math.max(0,S.number(p.amount))} damage (${r.absorbed} shields${r.systemName?`, ${r.systemDamage} to ${r.systemName}`:''}).`); break; }
    case 'dm:addEnemySystem': { requireDm(player); const e=findEnemy(state,p.enemyId); e.systems.push({id:S.uid('esys'),key:S.text(p.system?.name,'system').toLowerCase().replace(/\W+/g,'-'),name:S.text(p.system?.name,'System'),currentHp:Math.max(1,S.number(p.system?.maxHp,10)),maxHp:Math.max(1,S.number(p.system?.maxHp,10)),baseAc:S.number(p.system?.baseAc),repairPerSupply:10,upgrades:[]}); break; }
    case 'dm:updateEnemySystem': { requireDm(player); const e=findEnemy(state,p.enemyId); const s=findSystem(e.systems,p.systemId); if(p.system?.name!=null)s.name=S.text(p.system.name,s.name); if(p.system?.maxHp!=null)s.maxHp=Math.max(1,S.number(p.system.maxHp,1)); if(p.system?.currentHp!=null)s.currentHp=S.clamp(p.system.currentHp,0,S.effectiveSystemMax(s)); if(p.system?.baseAc!=null)s.baseAc=S.number(p.system.baseAc); break; }
    case 'dm:removeEnemySystem': { requireDm(player); const e=findEnemy(state,p.enemyId); e.systems=e.systems.filter(x=>x.id!==p.systemId); break; }
    case 'dm:addEnemyWeapon': requireDm(player); findEnemy(state,p.enemyId).weapons.push(S.sanitizeWeapon(p.weapon,true)); break;
    case 'dm:updateEnemyWeapon': { requireDm(player); const e=findEnemy(state,p.enemyId); const i=e.weapons.findIndex(x=>x.id===p.weaponId); if(i<0)throw new Error('Weapon not found.'); const old=e.weapons[i]; e.weapons[i]={...S.sanitizeWeapon({...old,...p.weapon},true),id:old.id,upgrades:old.upgrades}; break; }
    case 'dm:removeEnemyWeapon': { requireDm(player); const e=findEnemy(state,p.enemyId); e.weapons=e.weapons.filter(x=>x.id!==p.weaponId); break; }
    case 'dm:reveal': { requireDm(player); const e=findEnemy(state,p.enemyId); if(['hull','shields','ac','weapons'].includes(p.field)) e.reveal[p.field]=!!p.value; else if(p.field==='system')e.reveal.systems[p.systemId]=!!p.value; break; }
    case 'dm:savePreset': { requireDm(player); const source=findEnemy(state,p.enemyId); const preset=S.sanitizeEnemy({...clone(source),id:S.uid('preset'),name:S.text(p.name,source.name)}); state.enemyPresets.push(preset); break; }
    case 'dm:updatePreset': { requireDm(player); const i=state.enemyPresets.findIndex(x=>x.id===p.presetId); if(i<0)throw new Error('Preset not found.'); state.enemyPresets[i]=S.sanitizeEnemy({...clone(p.enemy),id:p.presetId}); break; }
    case 'dm:deletePreset': requireDm(player); state.enemyPresets=state.enemyPresets.filter(x=>x.id!==p.presetId); break;
    case 'dm:spawnPreset': { requireDm(player); const source=state.enemyPresets.find(x=>x.id===p.presetId); if(!source)throw new Error('Preset not found.'); const copy=S.sanitizeEnemy({...clone(source),id:S.uid('enemy'),name:S.text(p.name,source.name)}); copy.systems.forEach(s=>s.id=S.uid('esys')); copy.weapons.forEach(w=>w.id=S.uid('ewpn')); copy.reveal={hull:false,shields:false,ac:false,weapons:false,systems:{}}; state.enemies.push(copy); break; }
    case 'combat:addPlayer': requireDm(player); state.combat.playerAdded=true; break;
    case 'combat:removePlayer': requireDm(player); state.combat.playerAdded=false; delete state.combat.initiatives['player-ship']; break;
    case 'combat:setInitiative': { requireDm(player); if(p.value===''||p.value==null) delete state.combat.initiatives[p.id]; else state.combat.initiatives[p.id]=S.number(p.value); break; }
    case 'combat:rollEnemyInitiatives': { requireDm(player); const rolls=S.rollEnemyInitiatives(state); log(state,`Enemy initiatives rolled: ${rolls.map(x=>`${x.name} ${x.total}`).join(', ') || 'no enemies'}.`,false); break; }
    case 'combat:setActive': requireDm(player); state.combat.activeId=p.id||null; break;
    case 'combat:next': {
      requireDm(player); const rows=S.combatView(state).rows; if(!rows.length)break; let i=rows.findIndex(x=>x.id===state.combat.activeId); i=(i+1)%rows.length; if(i===0)state.combat.round+=1; state.combat.activeId=rows[i].id; break;
    }
    case 'combat:reset': requireDm(player); state.combat={playerAdded:false,initiatives:{},round:1,activeId:null,lastEnemyRoll:null}; break;
    case 'dm:import': requireDm(player); room.state=S.normalizeState(p.state); log(room.state,'Campaign imported.',false); break;
    default: throw new Error('Unknown action.');
  }
}

const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8', '.webmanifest':'application/manifest+json' };
function json(response, status, result) { response.writeHead(status, { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' }); response.end(JSON.stringify(result)); }
function body(request) {
  return new Promise((resolve, reject) => {
    let data = '';
    request.on('data', chunk => { data += chunk; if (data.length > 2e6) request.destroy(); });
    request.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('Invalid JSON body.')); } });
    request.on('error', reject);
  });
}
function authSession(request, url) {
  const bearer = String(request.headers.authorization || '').replace(/^Bearer\s+/i, '');
  return bearer || url.searchParams.get('session') || '';
}
function staticFile(requestPath, response) {
  const requested = requestPath === '/' ? '/index.html' : requestPath;
  const clean = path.normalize(requested).replace(/^(\.\.(\/|\\|$))+/, '');
  const file = path.join(__dirname, 'public', clean);
  if (!file.startsWith(path.join(__dirname, 'public'))) return json(response, 403, { ok:false, error:'Forbidden.' });
  fs.readFile(file, (error, data) => {
    if (error) return json(response, 404, { ok:false, error:'Not found.' });
    response.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': file.endsWith('index.html') ? 'no-cache' : 'public, max-age=300' }); response.end(data);
  });
}
async function route(request, response) {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  try {
    if (request.method === 'GET' && url.pathname === '/api/health') return json(response, 200, { ok:true, version:'6.10.1', rooms:rooms.size });
    if (request.method === 'POST' && url.pathname === '/api/create') {
      const payload=await body(request); const code=makeCode(); const state=S.newState(); const room={code,dmKey:crypto.randomBytes(24).toString('base64url'),state,players:new Map()}; rooms.set(code,room);
      const sessionId=crypto.randomBytes(24).toString('base64url'); const player={id:S.uid('player'),name:S.text(payload.name,'Dungeon Master'),role:'DM'};
      room.players.set(sessionId,player); sessions.set(sessionId,{roomCode:code}); persist(room); return json(response,200,{ok:true,code,player,sessionId,dmKey:room.dmKey});
    }
    if (request.method === 'POST' && url.pathname === '/api/join') {
      const payload=await body(request); const room=loadRoom(payload.code); if(!room)throw new Error('Room not found. Check the code.');
      const roles=['Captain','Pilot','Engineer','Gunner','Lookout','Crew']; const role=roles.includes(payload.role)?payload.role:'Crew';
      const sessionId=crypto.randomBytes(24).toString('base64url'); const player={id:S.uid('player'),name:S.text(payload.name,'Crewmate'),role};
      room.players.set(sessionId,player); sessions.set(sessionId,{roomCode:room.code}); broadcast(room); return json(response,200,{ok:true,code:room.code,player,sessionId});
    }
    if (request.method === 'POST' && url.pathname === '/api/rejoin') {
      const payload=await body(request); const room=loadRoom(payload.code); if(!room)throw new Error('Saved room no longer exists.');
      const roles=['Captain','Pilot','Engineer','Gunner','Lookout','Crew']; const wantsDm=payload.role==='DM';
      if(wantsDm && payload.dmKey!==room.dmKey)throw new Error('The saved DM reconnect key is not valid.');
      const role=wantsDm?'DM':roles.includes(payload.role)?payload.role:'Crew'; const sessionId=crypto.randomBytes(24).toString('base64url');
      const player={id:S.uid('player'),name:S.text(payload.name,wantsDm?'Dungeon Master':'Crewmate'),role}; room.players.set(sessionId,player); sessions.set(sessionId,{roomCode:room.code}); broadcast(room);
      return json(response,200,{ok:true,code:room.code,player,sessionId,...(wantsDm?{dmKey:room.dmKey}:{})});
    }
    if (request.method === 'GET' && url.pathname === '/api/events') {
      const sessionId=authSession(request,url); const {room,player}=playerForSession(sessionId); if(!room||!player)return json(response,401,{ok:false,error:'Session expired. Rejoin the room.'});
      response.writeHead(200,{ 'content-type':'text/event-stream', 'cache-control':'no-cache, no-transform', connection:'keep-alive', 'x-accel-buffering':'no' }); response.write(': connected\n\n');
      if(!streams.has(sessionId))streams.set(sessionId,new Set()); streams.get(sessionId).add(response); sendEvent(response,'room:state',roomPayload(room,player));
      const ping=setInterval(()=>response.write(': keepalive\n\n'),20000); request.on('close',()=>{clearInterval(ping);streams.get(sessionId)?.delete(response);}); return;
    }
    if (request.method === 'POST' && url.pathname === '/api/action') {
      const sessionId=authSession(request,url); const {room,player}=playerForSession(sessionId); if(!room||!player)throw new Error('Join a room first.');
      const payload=await body(request); handleAction(room,player,payload.type,payload.payload||{}); broadcast(room); return json(response,200,{ok:true});
    }
    if (request.method === 'POST' && url.pathname === '/api/export') {
      const sessionId=authSession(request,url); const {room,player}=playerForSession(sessionId); requireDm(player); return json(response,200,{ok:true,state:room.state});
    }
    if (request.method === 'GET') return staticFile(url.pathname,response);
    return json(response,404,{ok:false,error:'Not found.'});
  } catch(error) { return json(response,400,{ok:false,error:error.message}); }
}
const server = http.createServer(route);

if (require.main === module) server.listen(PORT, '0.0.0.0', () => console.log(`Spelljammer console v6.10.1 listening on ${PORT}`));
module.exports = { server, rooms, sessions, handleAction, broadcast, route };
