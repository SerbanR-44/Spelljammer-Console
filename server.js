'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {
  ROLES,
  MOUNTS,
  MANEUVERS,
  HEADINGS,
  id,
  integer,
  defaultState,
  hullTotals,
  findSystem,
  addLog,
  setSystemHealth,
  addSystem,
  removeSystem,
  applyIncomingDamage,
  repairSystem,
  repairHull,
  scaledWeaponDice,
  weaponIntegrity,
  helmLimits,
  attackModifier,
  normalizeHeading,
  headingDegrees,
  syncDerivedState,
  normalizeEnemy,
  normalizeWeapon,
  enemyHullTotals,
  syncEnemyHull,
  findEnemySystem,
  systemsForHull,
  applyEnemyDamage,
  stateForViewer,
  migrateSavedState
} = require('./lib/model');

const PUBLIC_DIR = path.join(__dirname, 'public');
const rooms = new Map();
const streams = new Map();

function roomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = Array.from({ length: 5 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(data);
}

function readJson(req, limit = 2_000_000) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > limit) req.destroy(new Error('Request is too large.'));
    });
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); }
      catch { reject(new Error('Invalid JSON.')); }
    });
    req.on('error', reject);
  });
}

function getRoom(code) {
  const room = rooms.get(String(code || '').toUpperCase());
  if (!room) throw new Error('Room not found.');
  return room;
}

function viewerFor(room, clientId, pin) {
  const player = room.state.players.find(item => item.id === clientId);
  if (!player) throw new Error('Player session not found. Rejoin the room.');
  return { clientId: player.id, role: player.role, isDM: String(pin || '') === room.pin };
}

function requireDM(viewer) {
  if (!viewer.isDM) throw new Error('DM permission required.');
}

function requireRole(viewer, allowed) {
  if (!viewer.isDM && !allowed.includes(viewer.role)) throw new Error(`${allowed.join(' or ')} permission required.`);
}

function broadcast(code) {
  const targets = streams.get(code);
  if (!targets) return;
  const payload = `event: update\ndata: ${Date.now()}\n\n`;
  for (const response of targets) {
    try { response.write(payload); } catch { targets.delete(response); }
  }
}

function sanitizeName(value, fallback = 'Crew') {
  return String(value || fallback).trim().slice(0, 50) || fallback;
}

function updateUpgradeCapacity(resource, bonus, adding) {
  const amount = integer(bonus, 0, 999999);
  const damage = resource.max - resource.current;
  resource.max = Math.max(resource === null ? 0 : 0, resource.max + (adding ? amount : -amount));
  resource.current = Math.max(0, resource.max - damage);
}

function applyAction(room, viewer, type, payload = {}) {
  const state = room.state;
  const actor = state.players.find(item => item.id === viewer.clientId);
  switch (type) {
    case 'role.change': {
      if (!ROLES.includes(payload.role)) throw new Error('Invalid role.');
      actor.role = payload.role;
      addLog(state, `${actor.name} changed role to ${actor.role}.`, true);
      break;
    }
    case 'ship.pilot': {
      requireRole(viewer, ['Pilot', 'Captain']);
      const limits = helmLimits(state);
      if (!HEADINGS.includes(String(payload.heading || '').toUpperCase())) throw new Error('Select a valid heading.');
      const heading = normalizeHeading(payload.heading);
      const headingAngle = headingDegrees(heading);
      const previousAngle = headingDegrees(state.ship.heading);
      const turn = Math.abs((((headingAngle - previousAngle) % 360) + 540) % 360 - 180);
      if (turn > limits.maxTurn) throw new Error(`Helm integrity limits one maneuver to ${limits.maxTurn}°.`);
      const speed = integer(payload.speed, 0, 8);
      if (speed > limits.maxSpeed) throw new Error(`Helm integrity limits speed to ${limits.maxSpeed}.`);
      if (!MANEUVERS.includes(payload.maneuver)) throw new Error('Select a valid maneuver.');
      state.ship.heading = heading;
      state.ship.speed = speed;
      state.ship.maneuver = payload.maneuver;
      if (payload.engagementSide !== undefined) {
        if (!MOUNTS.includes(payload.engagementSide)) throw new Error('Invalid engagement side.');
        state.ship.engagementSide = payload.engagementSide;
      }
      const attack = attackModifier(state);
      const signed = attack.total >= 0 ? `+${attack.total}` : String(attack.total);
      addLog(state, `${actor.name} selected ${attack.maneuver}, heading ${heading}, speed ${speed}, ${state.ship.engagementSide} engagement. Weapons are ${signed} to hit.`, true);
      break;
    }
    case 'ship.engagement': {
      requireRole(viewer, ['Pilot', 'Captain']);
      if (!MOUNTS.includes(payload.engagementSide)) throw new Error('Invalid engagement side.');
      state.ship.engagementSide = payload.engagementSide;
      addLog(state, `${actor.name} presented the ${payload.engagementSide} firing arc.`, true);
      break;
    }
    case 'order.issue': {
      requireRole(viewer, ['Captain']);
      const assignee = state.players.find(item => item.id === payload.assigneeId);
      if (!assignee) throw new Error('Select a crew member.');
      state.orders.unshift({
        id: id('order'),
        assigneeId: assignee.id,
        assigneeName: assignee.name,
        issuerId: actor.id,
        priority: ['Routine', 'Urgent', 'Critical'].includes(payload.priority) ? payload.priority : 'Routine',
        type: String(payload.orderType || 'General').slice(0, 40),
        text: String(payload.text || '').trim().slice(0, 300),
        status: 'Issued',
        createdAt: new Date().toISOString()
      });
      if (!state.orders[0].text) throw new Error('Order instructions are required.');
      addLog(state, `${actor.name} issued a private order to ${assignee.name}.`, false);
      break;
    }
    case 'order.status': {
      const order = state.orders.find(item => item.id === payload.orderId);
      if (!order) throw new Error('Order not found.');
      if (!viewer.isDM && viewer.role !== 'Captain' && order.assigneeId !== viewer.clientId) throw new Error('This order is private.');
      if (!['Acknowledged', 'Completed'].includes(payload.status)) throw new Error('Invalid order status.');
      order.status = payload.status;
      break;
    }
    case 'target.select': {
      if (payload.enemyId && !state.enemies.some(enemy => enemy.id === payload.enemyId)) throw new Error('Enemy not found.');
      actor.targetId = payload.enemyId || null;
      addLog(state, `${actor.name} selected a target.`, false);
      break;
    }
    case 'weapon.fire': {
      requireRole(viewer, ['Gunner']);
      const weapon = state.ship.weapons.find(item => item.id === payload.weaponId);
      if (!weapon) throw new Error('Weapon not found.');
      if (weapon.status === 'Destroyed') throw new Error('Weapon is destroyed.');
      if (weapon.mount !== state.ship.engagementSide) throw new Error(`Only ${state.ship.engagementSide} weapons can fire.`);
      if (weapon.ammo <= 0) throw new Error('Weapon is out of ammunition.');
      const effective = scaledWeaponDice(weapon.dice, weaponIntegrity(state));
      if (!effective) throw new Error('Weapon Controls integrity has disabled this weapon.');
      const enemyId = payload.enemyId || actor.targetId;
      if (!enemyId) throw new Error('Select a target first.');
      const damage = integer(payload.damage, 1, 99999);
      applyEnemyDamage(state, enemyId, damage);
      weapon.ammo -= 1;
      actor.targetId = enemyId;
      addLog(state, `${actor.name} fired ${weapon.name} (${effective}) for ${damage} damage.`, true);
      break;
    }
    case 'weapon.reload': {
      requireRole(viewer, ['Gunner']);
      const weapon = state.ship.weapons.find(item => item.id === payload.weaponId);
      if (!weapon) throw new Error('Weapon not found.');
      if (weapon.ammo > 0) throw new Error('Reload is available only when ammunition reaches zero.');
      weapon.ammo = weapon.maxAmmo;
      addLog(state, `${actor.name} reloaded ${weapon.name}.`, true);
      break;
    }
    case 'engineer.repairSystem': {
      requireRole(viewer, ['Engineer']);
      repairSystem(state, payload.systemId, 10);
      break;
    }
    case 'engineer.repairHull': {
      requireRole(viewer, ['Engineer']);
      repairHull(state);
      break;
    }
    case 'dm.setDamageTarget': {
      requireDM(viewer);
      const system = findSystem(state.ship, payload.systemId);
      if (!system) throw new Error('System not found.');
      state.ship.systemDamageTarget = system.id;
      break;
    }
    case 'dm.applyDamage': {
      requireDM(viewer);
      applyIncomingDamage(state, payload);
      break;
    }
    case 'dm.setSystem': {
      requireDM(viewer);
      setSystemHealth(state, payload.systemId, payload.current, payload.max, payload.name);
      break;
    }
    case 'dm.addSystem': {
      requireDM(viewer);
      addSystem(state, payload);
      break;
    }
    case 'dm.removeSystem': {
      requireDM(viewer);
      removeSystem(state, payload.systemId);
      break;
    }
    case 'dm.setResources': {
      requireDM(viewer);
      if (payload.name !== undefined) state.ship.name = sanitizeName(payload.name, state.ship.name);
      if (payload.shieldMax !== undefined) state.ship.shields.max = integer(payload.shieldMax, 0, 999999);
      if (payload.shieldCurrent !== undefined) state.ship.shields.current = integer(payload.shieldCurrent, 0, state.ship.shields.max);
      else state.ship.shields.current = Math.min(state.ship.shields.current, state.ship.shields.max);
      if (payload.supplies !== undefined) state.ship.supplies = integer(payload.supplies, 0, 999999);
      addLog(state, 'DM adjusted ship resources.', false);
      break;
    }
    case 'dm.addWeapon': {
      requireDM(viewer);
      state.ship.weapons.push(normalizeWeapon(payload));
      addLog(state, 'DM added a player-ship weapon.', false);
      break;
    }
    case 'dm.removeWeapon': {
      requireDM(viewer);
      const before = state.ship.weapons.length;
      state.ship.weapons = state.ship.weapons.filter(weapon => weapon.id !== payload.weaponId);
      if (before === state.ship.weapons.length) throw new Error('Weapon not found.');
      break;
    }
    case 'dm.addUpgrade': {
      requireDM(viewer);
      const system = findSystem(state.ship, payload.systemId) || state.ship.systems[0];
      const upgrade = {
        id: id('upgrade'),
        name: sanitizeName(payload.name, 'Upgrade'),
        toHitBonus: integer(payload.toHitBonus, 0, 99999),
        damageBonus: integer(payload.damageBonus, 0, 99999),
        hullBonus: integer(payload.hullBonus, 0, 99999),
        shieldBonus: integer(payload.shieldBonus, 0, 99999),
        systemId: system.id
      };
      system.max += upgrade.hullBonus;
      system.current += upgrade.hullBonus;
      state.ship.shields.max += upgrade.shieldBonus;
      state.ship.shields.current += upgrade.shieldBonus;
      state.ship.upgrades.push(upgrade);
      addLog(state, `DM installed ${upgrade.name}.`, false);
      break;
    }
    case 'dm.removeUpgrade': {
      requireDM(viewer);
      const index = state.ship.upgrades.findIndex(upgrade => upgrade.id === payload.upgradeId);
      if (index < 0) throw new Error('Upgrade not found.');
      const [upgrade] = state.ship.upgrades.splice(index, 1);
      const system = findSystem(state.ship, upgrade.systemId) || state.ship.systems[0];
      const hullDamage = system.max - system.current;
      system.max = Math.max(1, system.max - upgrade.hullBonus);
      system.current = Math.max(0, system.max - hullDamage);
      const shieldDamage = state.ship.shields.max - state.ship.shields.current;
      state.ship.shields.max = Math.max(0, state.ship.shields.max - upgrade.shieldBonus);
      state.ship.shields.current = Math.max(0, state.ship.shields.max - shieldDamage);
      break;
    }
    case 'dm.addEnemy': {
      requireDM(viewer);
      state.enemies.push(normalizeEnemy(payload));
      addLog(state, 'A hostile contact entered the encounter.', true);
      break;
    }
    case 'dm.updateEnemy': {
      requireDM(viewer);
      const index = state.enemies.findIndex(enemy => enemy.id === payload.enemyId);
      if (index < 0) throw new Error('Enemy not found.');
      const current = state.enemies[index];
      const values = payload.values || {};
      const hullMax = integer(values.maxHull ?? current.hull.max, 1, 999999);
      const shieldMax = integer(values.maxShields ?? current.shields.max, 0, 999999);
      const oldHull = enemyHullTotals(current);
      const systems = values.maxHull !== undefined && hullMax !== oldHull.max
        ? systemsForHull(hullMax, Math.round(hullMax * (oldHull.max ? oldHull.current / oldHull.max : 0)))
        : structuredClone(current.systems);
      state.enemies[index] = normalizeEnemy({
        ...current,
        ...values,
        id: current.id,
        systems,
        hull: { current: Math.min(current.hull.current, hullMax), max: hullMax },
        shields: { current: Math.min(current.shields.current, shieldMax), max: shieldMax }
      });
      break;
    }
    case 'dm.removeEnemy': {
      requireDM(viewer);
      const before = state.enemies.length;
      state.enemies = state.enemies.filter(enemy => enemy.id !== payload.enemyId);
      if (before === state.enemies.length) throw new Error('Enemy not found.');
      for (const player of state.players) if (player.targetId === payload.enemyId) player.targetId = null;
      break;
    }
    case 'dm.enemyRepair': {
      requireDM(viewer);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      if (payload.shieldMax !== undefined) enemy.shields.max = integer(payload.shieldMax, 0, 999999);
      enemy.shields.current = integer(payload.shields, 0, enemy.shields.max);
      if (payload.hull !== undefined) {
        const hull = enemyHullTotals(enemy);
        enemy.systems = systemsForHull(hull.max, integer(payload.hull, 0, hull.max));
        enemy.systemDamageTarget = enemy.systems[enemy.systems.length - 1].id;
      }
      syncEnemyHull(enemy);
      break;
    }
    case 'dm.enemySetDamageTarget': {
      requireDM(viewer);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      const system = findEnemySystem(enemy, payload.systemId);
      if (!system) throw new Error('Enemy system not found.');
      enemy.systemDamageTarget = system.id;
      break;
    }
    case 'dm.enemySetSystem': {
      requireDM(viewer);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      const system = findEnemySystem(enemy, payload.systemId);
      if (!system) throw new Error('Enemy system not found.');
      if (payload.name !== undefined) system.name = sanitizeName(payload.name, system.name);
      if (payload.max !== undefined) system.max = integer(payload.max, 1, 999999);
      if (payload.current !== undefined) system.current = integer(payload.current, 0, system.max);
      else system.current = Math.min(system.current, system.max);
      syncEnemyHull(enemy);
      break;
    }
    case 'dm.enemyAddSystem': {
      requireDM(viewer);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      const maximum = integer(payload.max, 1, 999999);
      const system = { id: id('esys'), name: sanitizeName(payload.name, 'Enemy System'), max: maximum, current: integer(payload.current ?? maximum, 0, maximum) };
      enemy.systems.push(system);
      if (!enemy.systemDamageTarget) enemy.systemDamageTarget = system.id;
      syncEnemyHull(enemy);
      break;
    }
    case 'dm.enemyRemoveSystem': {
      requireDM(viewer);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      if (enemy.systems.length <= 1) throw new Error('An enemy ship must keep at least one system.');
      const index = enemy.systems.findIndex(system => system.id === payload.systemId);
      if (index < 0) throw new Error('Enemy system not found.');
      const [removed] = enemy.systems.splice(index, 1);
      if (enemy.systemDamageTarget === removed.id) enemy.systemDamageTarget = enemy.systems[0].id;
      syncEnemyHull(enemy);
      break;
    }
    case 'dm.toggleDisclosure': {
      requireDM(viewer);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      if (!['hull', 'shields', 'ac', 'weapons', 'systems'].includes(payload.field)) throw new Error('Invalid disclosure field.');
      enemy.disclose[payload.field] = Boolean(payload.value);
      break;
    }
    case 'dm.enemyAddWeapon': {
      requireDM(viewer);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      enemy.weapons.push(normalizeWeapon(payload.weapon));
      break;
    }
    case 'dm.enemyRemoveWeapon': {
      requireDM(viewer);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      enemy.weapons = enemy.weapons.filter(weapon => weapon.id !== payload.weaponId);
      break;
    }
    case 'dm.enemyAddUpgrade': {
      requireDM(viewer);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      const system = findEnemySystem(enemy, payload.systemId) || findEnemySystem(enemy, 'Hull Plating') || enemy.systems[0];
      const upgrade = {
        id: id('upgrade'),
        name: sanitizeName(payload.name, 'Enemy Upgrade'),
        hullBonus: integer(payload.hullBonus, 0, 99999),
        shieldBonus: integer(payload.shieldBonus, 0, 99999),
        systemId: system.id
      };
      system.max += upgrade.hullBonus;
      system.current += upgrade.hullBonus;
      enemy.shields.max += upgrade.shieldBonus;
      enemy.shields.current += upgrade.shieldBonus;
      enemy.upgrades.push(upgrade);
      syncEnemyHull(enemy);
      break;
    }
    case 'dm.enemyRemoveUpgrade': {
      requireDM(viewer);
      const enemy = state.enemies.find(item => item.id === payload.enemyId);
      if (!enemy) throw new Error('Enemy not found.');
      const index = enemy.upgrades.findIndex(upgrade => upgrade.id === payload.upgradeId);
      if (index < 0) throw new Error('Enemy upgrade not found.');
      const [upgrade] = enemy.upgrades.splice(index, 1);
      const system = findEnemySystem(enemy, upgrade.systemId) || findEnemySystem(enemy, 'Hull Plating') || enemy.systems[0];
      const hullDamage = system.max - system.current;
      system.max = Math.max(1, system.max - upgrade.hullBonus);
      system.current = Math.max(0, system.max - hullDamage);
      const shieldDamage = enemy.shields.max - enemy.shields.current;
      enemy.shields.max = Math.max(0, enemy.shields.max - upgrade.shieldBonus);
      enemy.shields.current = Math.max(0, enemy.shields.max - shieldDamage);
      syncEnemyHull(enemy);
      break;
    }
    case 'dm.templateSave': {
      requireDM(viewer);
      const template = normalizeEnemy(payload.enemy || payload);
      template.id = id('template');
      state.createdShips.push(template);
      break;
    }
    case 'dm.templateUpdate': {
      requireDM(viewer);
      const index = state.createdShips.findIndex(item => item.id === payload.templateId);
      if (index < 0) throw new Error('Template not found.');
      const current = state.createdShips[index];
      const values = payload.values || {};
      const hullMax = integer(values.maxHull ?? current.hull.max, 1, 999999);
      const shieldMax = integer(values.maxShields ?? current.shields.max, 0, 999999);
      const systems = values.maxHull !== undefined && integer(values.maxHull, 1, 999999) !== current.hull.max
        ? systemsForHull(hullMax, hullMax)
        : structuredClone(current.systems);
      state.createdShips[index] = normalizeEnemy({
        ...current,
        ...values,
        id: payload.templateId,
        systems,
        hull: { current: hullMax, max: hullMax },
        shields: { current: shieldMax, max: shieldMax }
      });
      break;
    }
    case 'dm.templateDelete': {
      requireDM(viewer);
      state.createdShips = state.createdShips.filter(item => item.id !== payload.templateId);
      break;
    }
    case 'dm.templateSpawn': {
      requireDM(viewer);
      const template = state.createdShips.find(item => item.id === payload.templateId);
      if (!template) throw new Error('Template not found.');
      const copy = normalizeEnemy(structuredClone(template));
      copy.id = id('enemy');
      copy.name = sanitizeName(payload.name, template.name);
      copy.hull.current = copy.hull.max;
      copy.shields.current = copy.shields.max;
      state.enemies.push(copy);
      break;
    }
    case 'dm.setCombat': {
      requireRole(viewer, ['Captain']);
      if (payload.round !== undefined) state.round = integer(payload.round, 1, 99999);
      if (payload.phase !== undefined) state.phase = String(payload.phase).slice(0, 30);
      break;
    }
    case 'dm.load': {
      requireDM(viewer);
      const loaded = migrateSavedState(payload.state, state.roomCode, state.players);
      room.state = loaded;
      addLog(room.state, 'DM loaded a campaign save.', true);
      return;
    }
    case 'dm.new': {
      requireDM(viewer);
      const players = state.players;
      room.state = defaultState(state.roomCode);
      room.state.players = players;
      addLog(room.state, 'DM started a new ship encounter.', true);
      return;
    }
    default:
      throw new Error('Unknown action.');
  }
  syncDerivedState(state);
  state.updatedAt = new Date().toISOString();
}

async function api(req, res, url) {
  if (req.method === 'POST' && url.pathname === '/api/rooms') {
    const body = await readJson(req);
    const code = roomCode();
    const pin = String(body.pin || '').replace(/\D/g, '').slice(0, 4);
    if (pin.length !== 4) return json(res, 400, { error: 'Choose a four-digit DM PIN.' });
    const state = defaultState(code);
    state.ship.name = sanitizeName(body.shipName, state.ship.name);
    const clientId = id('player');
    state.players.push({ id: clientId, name: sanitizeName(body.name, 'Dungeon Master'), role: 'Captain', online: true, targetId: null });
    rooms.set(code, { pin, state });
    return json(res, 201, { roomCode: code, clientId, pin });
  }

  if (req.method === 'POST' && url.pathname.match(/^\/api\/rooms\/[^/]+\/join$/)) {
    const code = url.pathname.split('/')[3].toUpperCase();
    const room = getRoom(code);
    const body = await readJson(req);
    if (!ROLES.includes(body.role)) return json(res, 400, { error: 'Choose a valid role.' });
    const clientId = id('player');
    room.state.players.push({ id: clientId, name: sanitizeName(body.name), role: body.role, online: true, targetId: null });
    addLog(room.state, `${sanitizeName(body.name)} joined as ${body.role}.`, true);
    broadcast(code);
    return json(res, 201, { roomCode: code, clientId });
  }

  const stateMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/state$/);
  if (req.method === 'GET' && stateMatch) {
    const code = stateMatch[1].toUpperCase();
    const room = getRoom(code);
    const viewer = viewerFor(room, url.searchParams.get('clientId'), url.searchParams.get('pin'));
    return json(res, 200, stateForViewer(room.state, viewer));
  }

  const eventsMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/events$/);
  if (req.method === 'GET' && eventsMatch) {
    const code = eventsMatch[1].toUpperCase();
    const room = getRoom(code);
    viewerFor(room, url.searchParams.get('clientId'), url.searchParams.get('pin'));
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write(`event: ready\ndata: ${Date.now()}\n\n`);
    if (!streams.has(code)) streams.set(code, new Set());
    streams.get(code).add(res);
    req.on('close', () => streams.get(code)?.delete(res));
    return;
  }

  const actionMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/action$/);
  if (req.method === 'POST' && actionMatch) {
    const code = actionMatch[1].toUpperCase();
    const room = getRoom(code);
    const body = await readJson(req);
    const viewer = viewerFor(room, body.clientId, body.pin);
    applyAction(room, viewer, body.type, body.payload || {});
    broadcast(code);
    const hull = hullTotals(room.state.ship);
    return json(res, 200, {
      ok: true,
      hull: viewer.isDM ? hull : { percentage: hull.percentage, condition: hull.condition }
    });
  }

  json(res, 404, { error: 'Not found.' });
}

function staticFile(req, res, url) {
  let requestPath = decodeURIComponent(url.pathname);
  if (requestPath === '/') requestPath = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, requestPath));
  if (!filePath.startsWith(PUBLIC_DIR)) return json(res, 403, { error: 'Forbidden.' });
  fs.readFile(filePath, (error, data) => {
    if (error) return json(res, 404, { error: 'Not found.' });
    const ext = path.extname(filePath);
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };
    res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream', 'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=3600' });
    res.end(data);
  });
}

function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    try {
      if (url.pathname.startsWith('/api/')) await api(req, res, url);
      else staticFile(req, res, url);
    } catch (error) {
      if (!res.headersSent) json(res, 400, { error: error.message || 'Request failed.' });
      else res.end();
    }
  });
}

function start(port = Number(process.env.PORT) || 3000) {
  const server = createServer();
  server.listen(port, '0.0.0.0', () => console.log(`Spelljammer console listening on http://localhost:${server.address().port}`));
  return server;
}

if (require.main === module) start();

module.exports = { createServer, start, rooms, applyAction, viewerFor };
