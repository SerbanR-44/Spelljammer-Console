'use strict';

const root = document.querySelector('#root');
const toastEl = document.querySelector('#toast');
const SESSION_KEY = 'spelljammer-v10-session';
let session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
let state = null;
let activeTab = 'overview';
let events = null;
let toastTimer = null;

const esc = value => String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
const pct = value => Math.max(0, Math.min(100, Number(value) || 0));
const formObject = form => Object.fromEntries(new FormData(form).entries());

function toast(message, error = false) {
  toastEl.textContent = message;
  toastEl.className = `show${error ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.className = ''; }, 3500);
}

async function api(path, options = {}) {
  const response = await fetch(path, { headers: { 'content-type': 'application/json', ...(options.headers || {}) }, ...options });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
  return result;
}

function saveSession(next) {
  session = next;
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function logout() {
  events?.close();
  events = null;
  session = null;
  state = null;
  localStorage.removeItem(SESSION_KEY);
  renderAuth();
}

function renderAuth() {
  root.innerHTML = `
    <div class="auth-shell"><section class="auth-card">
      <h1>✦ Spelljammer Ship Console</h1>
      <p class="muted">A synchronized console for the DM and remote crew. The DM creates a room; every player joins with the five-character code.</p>
      <div class="auth-grid">
        <form id="create-room" class="card stack">
          <h2>Create as DM</h2>
          <label>Your name<input name="name" required maxlength="50" value="Dungeon Master"></label>
          <label>Ship name<input name="shipName" required maxlength="50" value="The Astral Wren"></label>
          <label>Four-digit DM PIN<input name="pin" required inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="1234"></label>
          <button class="primary">Create room</button>
        </form>
        <form id="join-room" class="card stack">
          <h2>Join as crew</h2>
          <label>Room code<input name="roomCode" required maxlength="5" autocapitalize="characters" placeholder="A7K2P"></label>
          <label>Your name<input name="name" required maxlength="50"></label>
          <label>Role<select name="role"><option>Captain</option><option>Pilot</option><option>Gunner</option><option>Engineer</option><option>Lookout</option></select></label>
          <button class="primary">Join crew</button>
        </form>
      </div>
      <p class="footer-note">Node.js host • phone-friendly • server-enforced privacy</p>
    </section></div>`;
  document.querySelector('#create-room').addEventListener('submit', async event => {
    event.preventDefault();
    try {
      const body = formObject(event.currentTarget);
      const result = await api('/api/rooms', { method: 'POST', body: JSON.stringify(body) });
      saveSession({ roomCode: result.roomCode, clientId: result.clientId, pin: result.pin });
      await boot();
    } catch (error) { toast(error.message, true); }
  });
  document.querySelector('#join-room').addEventListener('submit', async event => {
    event.preventDefault();
    try {
      const body = formObject(event.currentTarget);
      body.roomCode = body.roomCode.toUpperCase();
      const result = await api(`/api/rooms/${encodeURIComponent(body.roomCode)}/join`, { method: 'POST', body: JSON.stringify(body) });
      saveSession({ roomCode: result.roomCode, clientId: result.clientId, pin: '' });
      await boot();
    } catch (error) { toast(error.message, true); }
  });
}

async function refresh() {
  if (!session) return;
  const query = new URLSearchParams({ clientId: session.clientId, pin: session.pin || '' });
  state = await api(`/api/rooms/${session.roomCode}/state?${query}`);
  if (state.permissions.isDM) localStorage.setItem(`spelljammer-autosave-${session.roomCode}`, JSON.stringify(state));
  renderApp();
}

async function act(type, payload = {}) {
  try {
    await api(`/api/rooms/${session.roomCode}/action`, { method: 'POST', body: JSON.stringify({ clientId: session.clientId, pin: session.pin || '', type, payload }) });
    await refresh();
    return true;
  } catch (error) {
    toast(error.message, true);
    return false;
  }
}

function connectEvents() {
  events?.close();
  const query = new URLSearchParams({ clientId: session.clientId, pin: session.pin || '' });
  events = new EventSource(`/api/rooms/${session.roomCode}/events?${query}`);
  events.addEventListener('update', () => refresh().catch(error => toast(error.message, true)));
  events.onerror = () => { /* EventSource reconnects automatically. */ };
}

async function boot() {
  try {
    await refresh();
    connectEvents();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  } catch (error) {
    logout();
    toast(error.message, true);
  }
}

function progress(percentage) {
  return `<div class="progress" aria-label="${pct(percentage)} percent"><span style="width:${pct(percentage)}%"></span></div>`;
}

function ownPlayer() {
  return state.players.find(player => player.id === session.clientId);
}

function availableTabs() {
  const role = state.permissions.role;
  const dm = state.permissions.isDM;
  const tabs = [{ id: 'overview', label: 'Overview' }, { id: 'enemies', label: 'Enemies' }];
  if (dm || role === 'Captain') tabs.push({ id: 'bridge', label: 'Bridge' });
  if (dm || role === 'Pilot' || role === 'Captain') tabs.push({ id: 'pilot', label: 'Pilot' });
  if (dm || role === 'Gunner') tabs.push({ id: 'gunner', label: 'Gunner' });
  if (dm || role === 'Engineer') tabs.push({ id: 'engineer', label: 'Engineer' });
  if (dm || role === 'Lookout') tabs.push({ id: 'lookout', label: 'Lookout' });
  if (dm) tabs.push({ id: 'systems', label: 'DM Systems' }, { id: 'workshop', label: 'DM Workshop' }, { id: 'created', label: 'Created Ships' }, { id: 'saves', label: 'DM / Saves' });
  return tabs;
}

function renderApp() {
  const tabs = availableTabs();
  if (!tabs.some(tab => tab.id === activeTab)) activeTab = tabs[0].id;
  const player = ownPlayer();
  const hull = state.ship.hull;
  const hullText = state.permissions.isDM ? `${hull.current} / ${hull.max}` : `${hull.percentage}%`;
  const shieldText = state.permissions.isDM ? `${state.ship.shields.current} / ${state.ship.shields.max}` : `${state.ship.shields.percentage}%`;
  root.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <div class="brand"><span>✦</span><div><h1>${esc(state.ship.name)}</h1><div class="room">ROOM ${esc(state.roomCode)}</div></div></div>
        <div class="top-controls">
          ${state.permissions.isDM ? '<span class="badge gold">DM</span>' : ''}
          <label><span class="sr-only">Role</span><select id="role-select">${['Captain','Pilot','Gunner','Engineer','Lookout'].map(role => `<option ${role === player.role ? 'selected' : ''}>${role}</option>`).join('')}</select></label>
          <button id="leave" class="ghost">Leave</button>
        </div>
      </header>
      <section class="summary">
        <div class="metric"><span class="muted">Total hull</span><b>${hullText}</b>${progress(hull.percentage)}</div>
        <div class="metric"><span class="muted">Shields</span><b>${shieldText}</b>${progress(state.permissions.isDM ? (state.ship.shields.max ? state.ship.shields.current/state.ship.shields.max*100 : 0) : state.ship.shields.percentage)}</div>
        <div class="metric"><span class="muted">Round / Phase</span><b>${esc(state.round)} · ${esc(state.phase)}</b><span class="mini">Alert ${esc(state.alert)}</span></div>
        <div class="metric"><span class="muted">Station</span><b>${esc(player.role)}</b><span class="mini">${state.players.filter(p => p.online).length} crew connected</span></div>
      </section>
      <nav class="tabs">${tabs.map(tab => `<button class="tab ${tab.id === activeTab ? 'active' : ''}" data-tab="${tab.id}">${tab.label}</button>`).join('')}</nav>
      <main class="content">${renderTab(activeTab)}</main>
    </div>`;
  bindApp();
}

function renderTab(tab) {
  return ({ overview: renderOverview, enemies: renderEnemies, bridge: renderBridge, pilot: renderPilot, gunner: renderGunner, engineer: renderEngineer, lookout: renderLookout, systems: renderSystems, workshop: renderWorkshop, created: renderCreated, saves: renderSaves }[tab] || renderOverview)();
}

function renderSystemsList(exact, repair = false) {
  return `<div class="grid">${state.ship.systems.map(system => `
    <article class="system-row ${exact && state.ship.systemDamageTarget === system.id ? 'damage-target' : ''}">
      <div class="system-head"><strong>${esc(system.name)}</strong><span class="badge">${system.percentage}% · ${esc(system.condition)}</span></div>
      ${progress(system.percentage)}
      ${exact ? `<div class="mini">DM health: <b>${system.current} / ${system.max} HP</b></div>` : '<div class="mini muted">Exact health is visible only to the DM.</div>'}
      ${repair && system.percentage < 100 ? `<button data-repair-system="${system.id}">Repair +10 HP · 1 supply</button>` : ''}
    </article>`).join('')}</div>`;
}

function renderOverview() {
  return `
    <div class="section-title"><div><h2>Ship overview</h2><p class="muted">Total hull is the sum of every ship system.</p></div></div>
    <div class="notice privacy"><b>Subsystem privacy:</b> crew see percentages and condition only. Exact subsystem HP and maximums are withheld by the server and sent only to the DM.</div>
    <h3 style="margin-top:1rem">Ship systems</h3>${renderSystemsList(state.permissions.isDM)}
    <section class="panel" style="margin-top:1rem"><h3>Combat log</h3>${state.log.length ? `<ul class="log">${state.log.slice(0,12).map(entry => `<li><span class="mini muted">${new Date(entry.at).toLocaleTimeString()}</span> ${esc(entry.text)}</li>`).join('')}</ul>` : '<div class="empty">No events yet.</div>'}</section>`;
}

function renderEnemies() {
  const me = ownPlayer();
  if (!state.enemies.length) return '<h2>Enemies</h2><div class="empty">No hostile ships have been added by the DM.</div>';
  return `<div class="section-title"><div><h2>Enemy contacts</h2><p class="muted">Select the ship your station intends to attack.</p></div></div><div class="grid">${state.enemies.map(enemy => `
    <article class="enemy-row ${me.targetId === enemy.id ? 'damage-target' : ''}">
      <div class="row-between"><h3>${esc(enemy.name)}</h3><span class="badge">${esc(enemy.condition || 'Unknown')}</span></div>
      <div class="mini">${esc(enemy.type)} · Range ${esc(enemy.range)} · Threat ${esc(enemy.threat)}</div>
      ${enemy.hull && enemy.hull !== 'CLASSIFIED' ? `<div class="mini">Hull ${enemy.hull.percentage}%${enemy.hull.current !== undefined ? ` · DM ${enemy.hull.current}/${enemy.hull.max}` : ''}</div>` : ''}
      <button data-target="${enemy.id}" class="${me.targetId === enemy.id ? 'primary' : ''}">${me.targetId === enemy.id ? 'Current target' : 'Select target'}</button>
    </article>`).join('')}</div>`;
}

function renderBridge() {
  const others = state.players.filter(player => player.id !== session.clientId);
  return `<h2>Captain’s Bridge</h2>
    <div class="grid">
      <form id="order-form" class="panel form-grid">
        <label>Crew member<select name="assigneeId" required>${others.map(player => `<option value="${player.id}">${esc(player.name)} · ${esc(player.role)}</option>`).join('')}</select></label>
        <label>Priority<select name="priority"><option>Routine</option><option>Urgent</option><option>Critical</option></select></label>
        <label>Order type<input name="orderType" value="General"></label>
        <label style="grid-column:1/-1">Instructions<textarea name="text" required maxlength="300"></textarea></label>
        <button class="primary">Issue private order</button>
      </form>
      <form id="combat-form" class="panel form-grid">
        <label>Round<input type="number" min="1" name="round" value="${state.round}"></label>
        <label>Phase<select name="phase">${['Command','Movement','Action','Enemy','End'].map(v => `<option ${v === state.phase ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <button>Update combat</button>
        <div class="notice" style="grid-column:1/-1"><b>Automatic alert:</b> Green normally, Yellow when shields are depleted, and Red when total hull reaches 50% or less.</div>
      </form>
    </div>
    <h3 style="margin-top:1rem">Orders</h3>${state.orders.length ? `<div class="stack">${state.orders.map(order => `<article class="order-row"><div class="row-between"><strong>${esc(order.priority)} · ${esc(order.type)}</strong><span class="badge">${esc(order.status)}</span></div><div>To ${esc(order.assigneeName)}: ${esc(order.text)}</div><div class="actions">${order.status !== 'Completed' ? `<button data-order="${order.id}" data-status="Acknowledged">Acknowledge</button><button data-order="${order.id}" data-status="Completed">Complete</button>` : ''}</div></article>`).join('')}</div>` : '<div class="empty">No private orders.</div>'}`;
}

function renderPilot() {
  const attack = state.ship.attackModifier;
  const signed = value => value >= 0 ? `+${value}` : String(value);
  return `<h2>Pilot station</h2><div class="notice">Helm damage is enforced by the server. Current limits: turn up to <b>${state.ship.limits.maxTurn}°</b>, speed up to <b>${state.ship.limits.maxSpeed}</b>. Maximum speed starts at 8 and falls by 2 for each complete 25% Helm integrity lost.</div>
    <form id="pilot-form" class="panel form-grid" style="margin-top:1rem">
      <label>Heading<select name="heading">${['N','NE','E','SE','S','SW','W','NW'].map(value => `<option ${value === state.ship.heading ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
      <label>Speed<select name="speed">${Array.from({ length: state.ship.limits.maxSpeed + 1 }, (_, speed) => `<option value="${speed}" ${speed === state.ship.speed ? 'selected' : ''}>${speed} · ${signed(3 - speed)} to hit</option>`).join('')}</select></label>
      <label>Maneuver<select name="maneuver">${['Hold Course','Standard Turn','Hard Turn','Evasive Action','Ram'].map(value => `<option ${value === state.ship.maneuver ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
      <label>Engagement side<select name="engagementSide">${['Front','Port','Starboard'].map(v => `<option ${v === state.ship.engagementSide ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <button class="primary">Execute maneuver</button>
    </form><div class="notice" style="margin-top:1rem"><b>Current weapon attack modifier: ${signed(attack.total)} to hit</b> (${signed(attack.speedModifier)} from speed ${attack.speed}; ${signed(attack.maneuverModifier)} from ${esc(attack.maneuver)}; ${signed(attack.upgradeModifier)} from upgrades).</div>`;
}

function renderGunner() {
  const me = ownPlayer();
  const attack = state.ship.attackModifier;
  const signedHit = attack.total >= 0 ? `+${attack.total}` : String(attack.total);
  return `<div class="section-title"><div><h2>Gunner station</h2><p class="muted">Only ${esc(state.ship.engagementSide)} weapons have a firing solution. Weapon Controls damage removes one die per complete 25% lost; upgrade damage bonuses remain applied.</p><p><b>Attack modifier: ${signedHit} to hit</b> (${attack.speedModifier >= 0 ? '+' : ''}${attack.speedModifier} speed, ${attack.maneuverModifier >= 0 ? '+' : ''}${attack.maneuverModifier} ${esc(attack.maneuver)}, ${attack.upgradeModifier >= 0 ? '+' : ''}${attack.upgradeModifier} upgrades). <b>Weapon damage bonus: +${state.ship.upgradeBonuses.damage}</b>.</p></div></div>
    <label>Selected target<select id="gunner-target"><option value="">Choose target</option>${state.enemies.map(enemy => `<option value="${enemy.id}" ${me.targetId === enemy.id ? 'selected' : ''}>${esc(enemy.name)} · ${esc(enemy.condition)}</option>`).join('')}</select></label>
    <div class="grid" style="margin-top:1rem">${state.ship.weapons.map(weapon => `<article class="weapon-row"><div class="row-between"><strong>${esc(weapon.name)}</strong><span class="badge">${esc(weapon.mount)}</span></div><div>Base ${esc(weapon.dice)} → <b>${weapon.effectiveDice ? esc(weapon.effectiveDice) : 'DISABLED'}</b></div><div><b>${weapon.toHit >= 0 ? '+' : ''}${weapon.toHit} to hit</b></div><div class="mini">Ammo ${weapon.ammo}/${weapon.maxAmmo} · Range ${weapon.range}</div><div class="actions"><button data-fire="${weapon.id}" ${!weapon.canFire || !me.targetId ? 'disabled' : ''}>Fire weapon</button><button data-reload="${weapon.id}" ${weapon.ammo !== 0 ? 'disabled' : ''}>Reload</button></div></article>`).join('')}</div>`;
}

function renderEngineer() {
  return `<div class="section-title"><div><h2>Engineer station</h2><p class="muted">Repair supplies: <b>${state.ship.supplies}</b>. Each repair spends 1 supply and restores up to 10 HP.</p></div><button id="repair-hull">Repair hull +10</button></div>${renderSystemsList(false, true)}`;
}

function intel(value, render) {
  return value === 'CLASSIFIED' || value === undefined ? '<div class="classified">CLASSIFIED</div>' : render(value);
}

function renderLookout() {
  return `<h2>Lookout station</h2><p class="muted">The DM reveals Hull, Shields, AC, Weapons, and Systems independently. Exact enemy HP is filtered by the server; revealed health is percentage-only.</p>${state.enemies.length ? `<div class="grid">${state.enemies.map(enemy => `<article class="enemy-row"><div class="row-between"><h3>${esc(enemy.name)}</h3><span class="badge">${esc(enemy.condition)}</span></div><div><b>Hull</b>${intel(enemy.hull, value => `<div>${value.percentage}%</div>${progress(value.percentage)}`)}</div><div><b>Shields</b>${intel(enemy.shields, value => `<div>${value.percentage}%</div>${progress(value.percentage)}`)}</div><div><b>AC</b>${intel(enemy.ac, value => `<div>${esc(value)}</div>`)}</div><div><b>Weapons</b>${intel(enemy.weapons, value => `<ul>${value.map(weapon => `<li>${esc(weapon.name)} · ${esc(weapon.dice)} · ${esc(weapon.mount)}</li>`).join('')}</ul>`)}</div><div><b>Systems</b>${intel(enemy.systems, value => `<div class="stack">${value.map(system => `<div class="system-row"><div class="row-between mini"><span>${esc(system.name)}</span><b>${system.percentage}%</b></div>${progress(system.percentage)}</div>`).join('')}</div>`)}</div></article>`).join('')}</div>` : '<div class="empty">No contacts.</div>'}`;
}

function renderSystems() {
  const hull = state.ship.hull;
  return `<div class="section-title"><div><h2>DM Systems & Damage</h2><p class="muted">Exact HP is DM-only. Total hull is calculated as ${hull.current} / ${hull.max} from all systems.</p></div></div>
    <div class="notice"><b>Directed damage:</b> choose a system below or in the damage form. Shields absorb first unless bypassed; remaining damage reduces only that system’s HP.</div>
    <form id="damage-form" class="panel form-grid" style="margin-top:1rem">
      <label>Damage<input type="number" min="1" name="amount" value="10" required></label>
      <label>System target<select name="systemId">${state.ship.systems.map(system => `<option value="${system.id}" ${state.ship.systemDamageTarget === system.id ? 'selected' : ''}>${esc(system.name)} · ${system.current}/${system.max}</option>`).join('')}</select></label>
      <label><span>Shield behavior</span><span><input type="checkbox" name="bypassShields" value="true"> Bypass shields</span></label>
      <button class="danger">Apply incoming damage</button>
    </form>
    <h3 style="margin-top:1rem">Subsystem health</h3><div class="stack">${state.ship.systems.map(system => `<form class="system-edit system-row ${state.ship.systemDamageTarget === system.id ? 'damage-target' : ''}" data-system-id="${system.id}"><div class="form-grid"><label>Name<input name="name" value="${esc(system.name)}" required></label><label>Current HP<input type="number" min="0" name="current" value="${system.current}" required></label><label>Maximum HP<input type="number" min="1" name="max" value="${system.max}" required></label><div class="actions"><button class="primary">Save</button><button type="button" data-damage-target="${system.id}">Select for damage</button><button type="button" class="danger" data-remove-system="${system.id}" ${state.ship.systems.length <= 1 ? 'disabled' : ''}>Remove</button></div></div>${progress(system.percentage)}</form>`).join('')}</div>
    <form id="add-system" class="panel form-grid" style="margin-top:1rem"><h3 style="grid-column:1/-1">Add ship system</h3><label>Name<input name="name" required placeholder="Arcane Core"></label><label>Current HP<input type="number" min="0" name="current" value="30"></label><label>Maximum HP<input type="number" min="1" name="max" value="30"></label><button>Add system</button></form>
    <form id="resource-form" class="panel form-grid" style="margin-top:1rem"><h3 style="grid-column:1/-1">Ship resources</h3><label>Ship name<input name="name" value="${esc(state.ship.name)}"></label><label>Shields current<input type="number" min="0" name="shieldCurrent" value="${state.ship.shields.current}"></label><label>Shields max<input type="number" min="0" name="shieldMax" value="${state.ship.shields.max}"></label><label>Repair supplies<input type="number" min="0" name="supplies" value="${state.ship.supplies}"></label><button>Save resources</button></form>`;
}

function renderEnemyWorkshop(enemy) {
  return `<article class="enemy-row">
    <div class="row-between"><h3>${esc(enemy.name)}</h3><button class="danger" data-remove-enemy="${enemy.id}">Remove</button></div>
    <div class="notice"><b>Total hull ${enemy.hull.current}/${enemy.hull.max}</b> is the sum of this enemy ship’s systems. Incoming player damage strikes the system marked as the damage target after shields.</div>
    <form class="enemy-health form-grid" data-enemy-id="${enemy.id}"><label>Shields current<input type="number" min="0" max="${enemy.shields.max}" name="shields" value="${enemy.shields.current}"></label><label>Shields max<input type="number" min="0" name="shieldMax" value="${enemy.shields.max}"></label><button>Save shields</button></form>
    <div><b>Ship systems</b><div class="stack">${enemy.systems.map(system => `<form class="enemy-system-edit system-row ${enemy.systemDamageTarget === system.id ? 'damage-target' : ''}" data-enemy-id="${enemy.id}" data-system-id="${system.id}"><div class="form-grid"><label>Name<input name="name" value="${esc(system.name)}" required></label><label>Current HP<input type="number" min="0" name="current" value="${system.current}" required></label><label>Maximum HP<input type="number" min="1" name="max" value="${system.max}" required></label><div class="actions"><button>Save</button><button type="button" data-enemy-damage-target="${enemy.id}" data-system-id="${system.id}">Damage target</button><button type="button" class="danger" data-enemy-remove-system="${enemy.id}" data-system-id="${system.id}" ${enemy.systems.length <= 1 ? 'disabled' : ''}>Remove</button></div></div>${progress(system.percentage)}</form>`).join('')}</div></div>
    <form class="enemy-add-system form-grid" data-enemy-id="${enemy.id}"><label>New system name<input name="name" required placeholder="Arcane Core"></label><label>Current HP<input type="number" min="0" name="current" value="20"></label><label>Maximum HP<input type="number" min="1" name="max" value="20"></label><button>Add enemy system</button></form>
    <div class="actions">${['hull','shields','ac','weapons','systems'].map(field => `<label><span><input type="checkbox" data-disclosure="${enemy.id}" data-field="${field}" ${enemy.disclose[field] ? 'checked' : ''}> Reveal ${field}</span></label>`).join('')}</div>
    <div><b>Weapons</b>${enemy.weapons.length ? enemy.weapons.map(weapon => `<div class="row-between mini"><span>${esc(weapon.name)} · ${esc(weapon.dice)} · ${esc(weapon.mount)}</span><button class="danger" data-enemy-remove-weapon="${weapon.id}" data-enemy-id="${enemy.id}">Remove</button></div>`).join('') : '<div class="mini muted">No weapons.</div>'}</div>
    <form class="enemy-add-weapon form-grid" data-enemy-id="${enemy.id}"><label>Name<input name="name" required></label><label>Dice<input name="dice" value="2d10" required></label><label>Mount<select name="mount"><option>Front</option><option>Port</option><option>Starboard</option></select></label><label>Magazine<input type="number" min="0" name="maxAmmo" value="3"></label><button>Add enemy weapon</button></form>
    <div><b>Upgrades</b>${enemy.upgrades.length ? enemy.upgrades.map(upgrade => `<div class="row-between mini"><span>${esc(upgrade.name)} · Hull +${upgrade.hullBonus} · Shields +${upgrade.shieldBonus}</span><button class="danger" data-enemy-remove-upgrade="${upgrade.id}" data-enemy-id="${enemy.id}">Remove</button></div>`).join('') : '<div class="mini muted">No upgrades.</div>'}</div>
    <form class="enemy-add-upgrade form-grid" data-enemy-id="${enemy.id}"><label>Name<input name="name" required></label><label>Hull bonus<input type="number" min="0" name="hullBonus" value="10"></label><label>Apply hull to system<select name="systemId">${enemy.systems.map(system => `<option value="${system.id}">${esc(system.name)}</option>`).join('')}</select></label><label>Shield bonus<input type="number" min="0" name="shieldBonus" value="0"></label><button>Add enemy upgrade</button></form>
    <button data-template-from-enemy="${enemy.id}">Save as reusable template</button>
  </article>`;
}

function renderWorkshop() {
  return `<h2>DM Workshop</h2><div class="grid">
    <form id="add-weapon" class="panel form-grid"><h3 style="grid-column:1/-1">Add player weapon</h3><label>Name<input name="name" required></label><label>Damage dice<input name="dice" value="2d10" required></label><label>Mount<select name="mount"><option>Front</option><option>Port</option><option>Starboard</option></select></label><label>Range<input type="number" min="0" name="range" value="10"></label><label>Magazine<input type="number" min="0" name="maxAmmo" value="3"></label><button>Add weapon</button></form>
    <form id="add-upgrade" class="panel form-grid"><h3 style="grid-column:1/-1">Install ship upgrade</h3><label>Name<input name="name" required placeholder="Reinforced Plating"></label><label>To Hit bonus<input type="number" min="0" name="toHitBonus" value="0"></label><label>+Damage bonus<input type="number" min="0" name="damageBonus" value="0"></label><label>Hull bonus<input type="number" min="0" name="hullBonus" value="20"></label><label>Apply hull to system<select name="systemId">${state.ship.systems.map(system => `<option value="${system.id}">${esc(system.name)}</option>`).join('')}</select></label><label>Shield bonus<input type="number" min="0" name="shieldBonus" value="0"></label><button>Install upgrade</button></form>
  </div>
  <h3 style="margin-top:1rem">Player weapons</h3><div class="grid">${state.ship.weapons.map(weapon => `<article class="weapon-row"><div class="row-between"><strong>${esc(weapon.name)}</strong><span class="badge">${esc(weapon.mount)}</span></div><div>${esc(weapon.dice)} · ammo ${weapon.ammo}/${weapon.maxAmmo}</div><button class="danger" data-remove-weapon="${weapon.id}">Remove</button></article>`).join('')}</div>
  <h3 style="margin-top:1rem">Upgrades</h3>${state.ship.upgrades.length ? `<div class="grid">${state.ship.upgrades.map(upgrade => `<article class="card"><strong>${esc(upgrade.name)}</strong><p>To Hit +${upgrade.toHitBonus || 0} · Damage +${upgrade.damageBonus || 0} · Hull +${upgrade.hullBonus} · Shields +${upgrade.shieldBonus}</p><button class="danger" data-remove-upgrade="${upgrade.id}">Remove</button></article>`).join('')}</div>` : '<div class="empty">No upgrades installed.</div>'}
  <h3 style="margin-top:1rem">Enemy management</h3>
  <form id="add-enemy" class="panel form-grid"><label>Name<input name="name" required></label><label>Type<input name="type" value="Ship"></label><label>Hull max<input type="number" min="1" name="maxHull" value="100"></label><label>Shields max<input type="number" min="0" name="maxShields" value="20"></label><label>AC<input type="number" min="0" name="ac" value="15"></label><label>Range<input type="number" min="0" name="range" value="10"></label><label>Threat<input name="threat" value="Medium"></label><label>Notes<input name="notes"></label><button>Add enemy</button></form>
  <div class="stack" style="margin-top:1rem">${state.enemies.map(renderEnemyWorkshop).join('')}</div>`;
}

function renderCreated() {
  return `<div class="section-title"><div><h2>Created Ships</h2><p class="muted">Save an enemy design once, then add independent full-health copies to any encounter.</p></div></div>
    <form id="create-template" class="panel form-grid"><label>Name<input name="name" required></label><label>Type<input name="type" value="Ship"></label><label>Hull max<input type="number" min="1" name="maxHull" value="100"></label><label>Shields max<input type="number" min="0" name="maxShields" value="20"></label><label>AC<input type="number" name="ac" value="15"></label><label>Range<input type="number" min="0" name="range" value="10"></label><label>Threat<input name="threat" value="Medium"></label><label>Notes<input name="notes"></label><button>Save template</button></form>
    <div class="grid" style="margin-top:1rem">${state.createdShips.length ? state.createdShips.map(template => `<article class="card"><form class="template-edit form-grid" data-template-id="${template.id}"><label>Name<input name="name" value="${esc(template.name)}" required></label><label>Type<input name="type" value="${esc(template.type)}"></label><label>Hull max<input type="number" min="1" name="maxHull" value="${template.hull.max}"></label><label>Shields max<input type="number" min="0" name="maxShields" value="${template.shields.max}"></label><label>AC<input type="number" name="ac" value="${template.ac}"></label><label>Range<input type="number" min="0" name="range" value="${template.range}"></label><label>Threat<input name="threat" value="${esc(template.threat)}"></label><label>Notes<input name="notes" value="${esc(template.notes)}"></label><button>Save changes</button></form><div class="actions"><button data-spawn-template="${template.id}">Add to encounter</button><button class="danger" data-delete-template="${template.id}">Delete</button></div></article>`).join('') : '<div class="empty">No reusable ships yet.</div>'}</div>`;
}

function renderSaves() {
  return `<h2>DM / Saves</h2><div class="grid"><article class="card stack"><h3>Campaign file</h3><p>Includes systems, exact HP, enemies, Created Ships, orders, weapons, upgrades, and combat state.</p><button id="save-file" class="primary">💾 Save Ship</button><label>Load JSON save<input id="load-file" type="file" accept="application/json,.json"></label></article><article class="card stack"><h3>Local recovery</h3><p>The latest DM state is automatically saved in this browser after every synchronization.</p><button id="restore-local">Restore Local Backup</button><button id="new-ship" class="danger">🆕 New Ship</button></article></div>`;
}

function bindSubmit(selector, type, transform = value => value) {
  document.querySelector(selector)?.addEventListener('submit', async event => {
    event.preventDefault();
    const values = transform(formObject(event.currentTarget));
    if (await act(type, values)) toast('Updated.');
  });
}

function bindApp() {
  document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => { activeTab = button.dataset.tab; renderApp(); }));
  document.querySelector('#leave').addEventListener('click', logout);
  document.querySelector('#role-select').addEventListener('change', event => act('role.change', { role: event.target.value }));
  document.querySelectorAll('[data-target]').forEach(button => button.addEventListener('click', () => act('target.select', { enemyId: button.dataset.target })));
  bindSubmit('#order-form', 'order.issue');
  bindSubmit('#combat-form', 'dm.setCombat');
  bindSubmit('#pilot-form', 'ship.pilot');
  document.querySelectorAll('[data-order]').forEach(button => button.addEventListener('click', () => act('order.status', { orderId: button.dataset.order, status: button.dataset.status })));
  document.querySelector('#gunner-target')?.addEventListener('change', event => act('target.select', { enemyId: event.target.value }));
  document.querySelectorAll('[data-fire]').forEach(button => button.addEventListener('click', async () => {
    const target = ownPlayer().targetId;
    const modifier = state.ship.attackModifier.total;
    const damage = prompt(`Attack roll uses ${modifier >= 0 ? '+' : ''}${modifier} to hit. If the attack hits, enter the actual rolled damage:`);
    if (damage !== null) await act('weapon.fire', { weaponId: button.dataset.fire, enemyId: target, damage });
  }));
  document.querySelectorAll('[data-reload]').forEach(button => button.addEventListener('click', () => act('weapon.reload', { weaponId: button.dataset.reload })));
  document.querySelectorAll('[data-repair-system]').forEach(button => button.addEventListener('click', () => act('engineer.repairSystem', { systemId: button.dataset.repairSystem })));
  document.querySelector('#repair-hull')?.addEventListener('click', () => act('engineer.repairHull'));
  bindSubmit('#damage-form', 'dm.applyDamage', values => ({ ...values, bypassShields: values.bypassShields === 'true' }));
  document.querySelectorAll('.system-edit').forEach(form => form.addEventListener('submit', async event => {
    event.preventDefault();
    await act('dm.setSystem', { systemId: form.dataset.systemId, ...formObject(form) });
  }));
  document.querySelectorAll('[data-damage-target]').forEach(button => button.addEventListener('click', () => act('dm.setDamageTarget', { systemId: button.dataset.damageTarget })));
  document.querySelectorAll('[data-remove-system]').forEach(button => button.addEventListener('click', () => { if (confirm('Remove this system? Its HP will be removed from total hull.')) act('dm.removeSystem', { systemId: button.dataset.removeSystem }); }));
  bindSubmit('#add-system', 'dm.addSystem');
  bindSubmit('#resource-form', 'dm.setResources');
  bindSubmit('#add-weapon', 'dm.addWeapon', values => ({ ...values, ammo: values.maxAmmo }));
  bindSubmit('#add-upgrade', 'dm.addUpgrade');
  document.querySelectorAll('[data-remove-weapon]').forEach(button => button.addEventListener('click', () => act('dm.removeWeapon', { weaponId: button.dataset.removeWeapon })));
  document.querySelectorAll('[data-remove-upgrade]').forEach(button => button.addEventListener('click', () => act('dm.removeUpgrade', { upgradeId: button.dataset.removeUpgrade })));
  bindSubmit('#add-enemy', 'dm.addEnemy');
  document.querySelectorAll('[data-remove-enemy]').forEach(button => button.addEventListener('click', () => { if (confirm('Remove this enemy?')) act('dm.removeEnemy', { enemyId: button.dataset.removeEnemy }); }));
  document.querySelectorAll('.enemy-health').forEach(form => form.addEventListener('submit', event => { event.preventDefault(); act('dm.enemyRepair', { enemyId: form.dataset.enemyId, ...formObject(form) }); }));
  document.querySelectorAll('.enemy-system-edit').forEach(form => form.addEventListener('submit', event => {
    event.preventDefault();
    act('dm.enemySetSystem', { enemyId: form.dataset.enemyId, systemId: form.dataset.systemId, ...formObject(form) });
  }));
  document.querySelectorAll('[data-enemy-damage-target]').forEach(button => button.addEventListener('click', () => act('dm.enemySetDamageTarget', { enemyId: button.dataset.enemyDamageTarget, systemId: button.dataset.systemId })));
  document.querySelectorAll('.enemy-add-system').forEach(form => form.addEventListener('submit', event => {
    event.preventDefault();
    act('dm.enemyAddSystem', { enemyId: form.dataset.enemyId, ...formObject(form) });
  }));
  document.querySelectorAll('[data-enemy-remove-system]').forEach(button => button.addEventListener('click', () => {
    if (confirm('Remove this enemy system? Its HP will be removed from enemy total hull.')) act('dm.enemyRemoveSystem', { enemyId: button.dataset.enemyRemoveSystem, systemId: button.dataset.systemId });
  }));
  document.querySelectorAll('[data-disclosure]').forEach(input => input.addEventListener('change', () => act('dm.toggleDisclosure', { enemyId: input.dataset.disclosure, field: input.dataset.field, value: input.checked })));
  document.querySelectorAll('.enemy-add-weapon').forEach(form => form.addEventListener('submit', event => {
    event.preventDefault();
    const weapon = formObject(form);
    weapon.ammo = weapon.maxAmmo;
    act('dm.enemyAddWeapon', { enemyId: form.dataset.enemyId, weapon });
  }));
  document.querySelectorAll('[data-enemy-remove-weapon]').forEach(button => button.addEventListener('click', () => act('dm.enemyRemoveWeapon', { enemyId: button.dataset.enemyId, weaponId: button.dataset.enemyRemoveWeapon })));
  document.querySelectorAll('.enemy-add-upgrade').forEach(form => form.addEventListener('submit', event => {
    event.preventDefault();
    act('dm.enemyAddUpgrade', { enemyId: form.dataset.enemyId, ...formObject(form) });
  }));
  document.querySelectorAll('[data-enemy-remove-upgrade]').forEach(button => button.addEventListener('click', () => act('dm.enemyRemoveUpgrade', { enemyId: button.dataset.enemyId, upgradeId: button.dataset.enemyRemoveUpgrade })));
  document.querySelectorAll('[data-template-from-enemy]').forEach(button => button.addEventListener('click', () => {
    const enemy = state.enemies.find(item => item.id === button.dataset.templateFromEnemy);
    if (enemy) act('dm.templateSave', { enemy });
  }));
  bindSubmit('#create-template', 'dm.templateSave');
  document.querySelectorAll('.template-edit').forEach(form => form.addEventListener('submit', event => {
    event.preventDefault();
    act('dm.templateUpdate', { templateId: form.dataset.templateId, values: formObject(form) });
  }));
  document.querySelectorAll('[data-spawn-template]').forEach(button => button.addEventListener('click', () => act('dm.templateSpawn', { templateId: button.dataset.spawnTemplate })));
  document.querySelectorAll('[data-delete-template]').forEach(button => button.addEventListener('click', () => act('dm.templateDelete', { templateId: button.dataset.deleteTemplate })));
  document.querySelector('#save-file')?.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(blob);
    anchor.download = `${state.ship.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${new Date().toISOString().slice(0,10)}.json`;
    anchor.click();
    URL.revokeObjectURL(anchor.href);
  });
  document.querySelector('#load-file')?.addEventListener('change', async event => {
    try { const loaded = JSON.parse(await event.target.files[0].text()); if (confirm('Replace the current encounter with this save?')) await act('dm.load', { state: loaded }); }
    catch (error) { toast(`Could not load save: ${error.message}`, true); }
  });
  document.querySelector('#restore-local')?.addEventListener('click', async () => {
    const raw = localStorage.getItem(`spelljammer-autosave-${session.roomCode}`);
    if (!raw) return toast('No local backup found.', true);
    if (confirm('Restore the latest local backup?')) await act('dm.load', { state: JSON.parse(raw) });
  });
  document.querySelector('#new-ship')?.addEventListener('click', () => { if (confirm('Start a new ship? Download a save first if needed.')) act('dm.new'); });
}

if (session) boot(); else renderAuth();
