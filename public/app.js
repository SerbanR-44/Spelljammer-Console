(() => {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = value => String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
  const fmt = n => Number(n) > 0 ? `+${n}` : String(Number(n) || 0);
  const pct = n => `${Math.max(0, Math.min(100, Math.round(Number(n) || 0)))}%`;
  const id = prefix => `${prefix}-${Math.random().toString(36).slice(2, 9)}`;

  const ui = { room: null, tab: 'bridge', selectedEnemy: null, socket: null, requests: new Map(), isDm: false, reconnectTimer: null };
  const tabDefs = {
    bridge: ['Bridge', 'captain'], pilot: ['Pilot', 'pilot'], gunner: ['Gunner', 'gunner'], engineer: ['Engineer', 'engineer'],
    lookout: ['Lookout', 'lookout'], enemies: ['Enemies', 'all'], workshop: ['DM Workshop', 'dm'], templates: ['Created Ships', 'dm'], saves: ['Saves', 'dm'], log: ['Log', 'all']
  };

  function toast(message, error = false) {
    if (!$('#lobby').classList.contains('hidden')) {
      const lobbyMessage = $('#lobby-message');
      lobbyMessage.textContent = message;
      lobbyMessage.className = error ? 'lobby-error' : 'muted';
      clearTimeout(toast.lobbyTimer);
      toast.lobbyTimer = setTimeout(() => { lobbyMessage.textContent = ''; lobbyMessage.className = 'muted'; }, error ? 8000 : 3800);
      return;
    }
    const el = $('#toast'); el.textContent = message; el.className = `toast${error ? ' error' : ''}`;
    clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.add('hidden'), 3800);
  }

  function setConnection(state, text) {
    const lobby = $('#lobby-connection');
    if (lobby) { lobby.textContent = text; lobby.className = `chip ${state}`; }
    const consoleChip = $('#connection');
    if (consoleChip) { consoleChip.textContent = text.replace('Ship network ', ''); consoleChip.className = `chip ${state}`; }
  }

  function rejectPending(message) {
    for (const pending of ui.requests.values()) pending.reject(new Error(message));
    ui.requests.clear();
  }

  function connect() {
    if (ui.socket && (ui.socket.readyState === WebSocket.OPEN || ui.socket.readyState === WebSocket.CONNECTING)) return;
    if (!['http:', 'https:'].includes(location.protocol)) {
      setConnection('red', 'Ship network unavailable');
      toast('Open the console from the address shown by npm start, not directly from the extracted folder.', true);
      return;
    }
    clearTimeout(ui.reconnectTimer);
    setConnection('warning', 'Connecting to ship network…');
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    try { ui.socket = new WebSocket(`${protocol}//${location.host}/ws`); }
    catch (error) { setConnection('red', 'Ship network unavailable'); toast(error.message || 'Could not connect to the ship network.', true); ui.reconnectTimer = setTimeout(connect, 1800); return; }
    ui.socket.addEventListener('open', () => { setConnection('good', 'Ship network online'); });
    ui.socket.addEventListener('error', () => { setConnection('red', 'Ship network unavailable'); });
    ui.socket.addEventListener('close', () => {
      setConnection('red', 'Ship network offline');
      rejectPending('The ship network disconnected. Please try again.');
      ui.reconnectTimer = setTimeout(connect, 1800);
    });
    ui.socket.addEventListener('message', event => {
      let message;
      try { message = JSON.parse(event.data); } catch { toast('The server sent an invalid response.', true); return; }
      if (message.type === 'reply') {
        const pending = ui.requests.get(message.requestId); if (!pending) return;
        ui.requests.delete(message.requestId); message.ok ? pending.resolve(message) : pending.reject(new Error(message.error));
      } else if (message.type === 'room:state') {
        ui.room = message.room; render(); autosave();
      } else if (message.type === 'server:error') toast(message.error, true);
    });
  }

  function waitForConnection(timeout = 12000) {
    if (ui.socket?.readyState === WebSocket.OPEN) return Promise.resolve();
    connect();
    return new Promise((resolve, reject) => {
      const socket = ui.socket;
      if (!socket) return reject(new Error('The ship network could not be started.'));
      const finish = error => { clearTimeout(timer); socket.removeEventListener('open', onOpen); socket.removeEventListener('close', onClose); error ? reject(error) : resolve(); };
      const onOpen = () => finish();
      const onClose = () => finish(new Error('The ship network is offline. Check that the server is running.'));
      const timer = setTimeout(() => finish(new Error('Could not connect to the ship network. Check that the server is running, then try again.')), timeout);
      socket.addEventListener('open', onOpen, { once: true });
      socket.addEventListener('close', onClose, { once: true });
      if (socket.readyState === WebSocket.OPEN) finish();
      else if (socket.readyState === WebSocket.CLOSED) finish(new Error('The ship network is offline. Check that the server is running.'));
    });
  }

  async function request(type, payload = {}) {
    await waitForConnection();
    return new Promise((resolve, reject) => {
      const requestId = id('req'); ui.requests.set(requestId, { resolve, reject });
      ui.socket.send(JSON.stringify({ type, requestId, ...payload }));
      setTimeout(() => { if (ui.requests.delete(requestId)) reject(new Error('The server did not answer in time.')); }, 12000);
    });
  }

  async function act(payload) {
    try { await request('action', { payload }); }
    catch (error) { toast(error.message, true); }
  }

  function enterRoom(message, dm = false) {
    ui.room = message.room; ui.isDm = dm; ui.tab = dm ? 'workshop' : roleDefault(ui.room.player.role);
    $('#lobby').classList.add('hidden'); $('#console').classList.remove('hidden'); render();
  }

  function roleDefault(role) { return ({ captain: 'bridge', pilot: 'pilot', gunner: 'gunner', engineer: 'engineer', lookout: 'lookout' }[role] || 'enemies'); }

  $('#create-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget, button = $('button[type=submit]', form), data = Object.fromEntries(new FormData(form));
    button.disabled = true; button.textContent = 'Creating room…';
    try { enterRoom(await request('room:create', data), true); } catch (error) { toast(error.message, true); }
    finally { button.disabled = false; button.textContent = 'Create command room'; }
  });
  $('#join-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget, button = $('button[type=submit]', form), data = Object.fromEntries(new FormData(form));
    button.disabled = true; button.textContent = 'Joining ship…';
    try { enterRoom(await request('room:join', data), data.role === 'dm'); } catch (error) { toast(error.message, true); }
    finally { button.disabled = false; button.textContent = 'Join ship'; }
  });
  $('#join-form select[name=role]').addEventListener('change', event => $('.dm-pin').classList.toggle('hidden', event.target.value !== 'dm'));
  $('#role-select').addEventListener('change', async event => { await act({ action: 'role:change', role: event.target.value }); ui.tab = roleDefault(event.target.value); render(); });
  $('#tabs').addEventListener('click', event => { const button = event.target.closest('[data-tab]'); if (button) { ui.tab = button.dataset.tab; render(); } });
  $('#load-file').addEventListener('change', async event => {
    const file = event.target.files[0]; if (!file) return;
    try { const state = JSON.parse(await file.text()); await act({ action: 'dm:load-state', state }); toast('Campaign save loaded.'); } catch (error) { toast(`Could not load save: ${error.message}`, true); }
    event.target.value = '';
  });

  function tabsFor() {
    const role = ui.room.player.role;
    return Object.entries(tabDefs).filter(([, [, access]]) => access === 'all' || access === role || (access === 'dm' && ui.isDm) || (ui.isDm && ['captain', 'pilot', 'gunner', 'engineer', 'lookout'].includes(access)));
  }

  function render() {
    if (!ui.room) return;
    const state = ui.room.state, ship = state.ship;
    $('#ship-name').textContent = ship.name; $('#room-code').textContent = `ROOM ${ui.room.code}`;
    $('#role-select').innerHTML = state.roles.map(role => `<option value="${role}" ${ui.room.player.role === role ? 'selected' : ''}>${role[0].toUpperCase() + role.slice(1)}</option>`).join('');
    renderStatus();
    const tabs = tabsFor(); if (!tabs.some(([key]) => key === ui.tab)) ui.tab = roleDefault(ui.room.player.role);
    $('#tabs').innerHTML = tabs.map(([key, [label]]) => `<button data-tab="${key}" class="${ui.tab === key ? 'active' : ''}">${label}</button>`).join('');
    const renderer = ({ bridge: renderBridge, pilot: renderPilot, gunner: renderGunner, engineer: renderEngineer, lookout: renderLookout, enemies: renderEnemies, workshop: renderWorkshop, templates: renderTemplates, saves: renderSaves, log: renderLog }[ui.tab] || renderEnemies);
    $('#view').innerHTML = renderer(); bindView();
  }

  function renderStatus() {
    const ship = ui.room.state.ship;
    const metrics = [
      ['Hull', ui.isDm ? `${ship.hull.current} / ${ship.hull.max}` : pct(ship.hull.percent), ship.hull.percent],
      ['Shields', ui.isDm ? `${ship.shields.current} / ${ship.shields.max}` : pct(ship.shields.percent), ship.shields.percent],
      ['Alert', ship.alert, ship.alert === 'Red' ? 25 : ship.alert === 'Yellow' ? 60 : 100],
      ['Speed', `${ship.navigation.speed} / ${ship.navigation.maxSpeed}`, ship.navigation.maxSpeed ? ship.navigation.speed / ship.navigation.maxSpeed * 100 : 0],
      ['Attack', fmt(ship.attackModifier), Math.min(100, Math.max(0, (ship.attackModifier + 5) * 10))],
      ['Supplies', ship.repairSupplies, Math.min(100, ship.repairSupplies * 10)]
    ];
    $('#status-strip').innerHTML = metrics.map(([label, value, valuePct]) => `<div class="metric"><small>${label}</small><strong>${esc(value)}</strong><div class="bar"><i style="width:${valuePct}%"></i></div></div>`).join('');
  }

  function progress(value, danger = false) { return `<div class="progress ${danger ? 'danger' : ''}"><i style="width:${Math.max(0, Math.min(100, value))}%"></i></div>`; }
  function empty(text) { return `<div class="empty">${esc(text)}</div>`; }
  function crewOptions() { return ui.room.presence.filter(player => player.id !== ui.room.player.id).map(player => `<option value="${player.id}">${esc(player.name)} — ${esc(player.role)}</option>`).join(''); }

  function renderBridge() {
    const orders = ui.room.state.orders;
    return `<div class="grid"><section class="card span-5"><div class="card-head"><h2>Captain's Bridge</h2><span class="tag">PRIVATE ORDERS</span></div>
      <form data-form="order" class="form-grid"><label class="half">Crew member<select name="assigneeId" required>${crewOptions()}</select></label><label class="half">Priority<select name="priority"><option>Normal</option><option>High</option><option>Critical</option></select></label><label class="half">Order type<input name="orderType" value="Maneuver"></label><label class="half">Instructions<input name="text" required placeholder="Bring us about to port"></label><button class="primary wide" type="submit">Transmit order</button></form></section>
      <section class="card span-7"><div class="card-head"><h2>Orders</h2><span class="muted">Captain, DM & assignee only</span></div><div class="list">${orders.length ? orders.map(order => `<div class="list-row compact"><div><strong>${esc(order.type)}</strong><p class="muted">${esc(order.text)}</p></div><div><span class="data-label">${esc(order.assigneeName)}</span><span class="data-value">${esc(order.priority)} · ${esc(order.status)}</span></div><div class="button-row"><button data-order="${order.id}" data-status="Acknowledged">Acknowledge</button><button data-order="${order.id}" data-status="Complete">Complete</button></div></div>`).join('') : empty('No active orders.')}</div></section></div>`;
  }

  function renderPilot() {
    const nav = ui.room.state.ship.navigation;
    return `<div class="grid"><section class="card span-7"><div class="card-head"><h2>Pilot / Helm</h2><span class="tag">HELM LIMIT ${nav.maxSpeed}</span></div><form data-form="navigation" class="form-grid">
      <label class="half">Heading<select name="heading">${ui.room.state.headings.map(v => `<option ${nav.heading === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="half">Speed<select name="speed">${Array.from({ length: nav.maxSpeed + 1 }, (_, v) => `<option value="${v}" ${nav.speed === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="half">Maneuver<select name="maneuver">${ui.room.state.maneuvers.map(v => `<option ${nav.maneuver === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="half">Engagement side<select name="side">${ui.room.state.sides.map(v => `<option ${nav.side === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label><button class="primary wide" type="submit">Commit maneuver</button></form></section>
      <section class="card span-5"><h2>Fire-control effect</h2><p class="muted">Speed and maneuver combine with upgrade bonuses.</p><div class="metric"><small>Current attack modifier</small><strong>${fmt(ui.room.state.ship.attackModifier)} to hit</strong></div><div class="metric"><small>Weapon side available</small><strong>${esc(nav.side)}</strong></div></section></div>`;
  }

  function renderGunner() {
    const state = ui.room.state, ship = state.ship, enemy = state.enemies.find(item => item.id === ui.selectedEnemy) || state.enemies[0]; ui.selectedEnemy = enemy?.id || null;
    const weapons = ship.weapons;
    return `<div class="grid"><section class="card span-7"><div class="card-head"><h2>Weapons Console</h2><span class="tag">${fmt(ship.attackModifier)} TO HIT</span></div>
      ${!enemy ? empty('The DM must add an enemy ship before weapons can fire.') : `<form data-form="fire" class="form-grid"><label class="wide">Target<select name="enemyId">${state.enemies.map(item => `<option value="${item.id}" ${item.id === enemy.id ? 'selected' : ''}>${esc(item.name)} — ${esc(item.condition)}</option>`).join('')}</select></label><label class="half">Weapon<select name="weaponId">${weapons.map(weapon => `<option value="${weapon.id}" ${weapon.ammo <= 0 || weapon.effectiveDamage.disabled || weapon.mount !== ship.navigation.side ? 'disabled' : ''}>${esc(weapon.name)} · ${esc(weapon.effectiveDamage.notation)} · ${weapon.ammo}/${weapon.maxAmmo}</option>`).join('')}</select></label><label class="half">Rolled damage<input name="damage" type="number" min="1" required placeholder="Enter dice total"></label><button class="primary wide" type="submit">Fire at ship — random system hit</button></form>`}</section>
      <section class="card span-5"><div class="card-head"><h2>Weapon status</h2><span class="muted">Presented: ${esc(ship.navigation.side)}</span></div><div class="list">${weapons.map(weapon => `<div class="list-row compact"><div><strong>${esc(weapon.name)}</strong><p class="muted">${esc(weapon.mount)} · ${esc(weapon.effectiveDamage.notation)}</p></div><div><span class="data-label">Ammunition</span><span class="data-value">${weapon.ammo} / ${weapon.maxAmmo}</span></div><button data-reload="${weapon.id}" ${weapon.ammo >= weapon.maxAmmo ? 'disabled' : ''}>Reload to ${weapon.maxAmmo}</button></div>`).join('')}</div></section></div>`;
  }

  function renderEngineer() {
    const ship = ui.room.state.ship;
    return `<div class="engineer-layout"><section class="card engineer-systems"><div class="card-head"><div><h2>Engineering — Ship Systems</h2><p class="muted">All systems are shown here. Exact HP is restricted to the DM; integrity percentage is live.</p></div><span class="tag">${ship.systems.length} SYSTEMS</span></div>
      <div class="systems-grid">${ship.systems.length ? ship.systems.map(system => `<article class="system-card"><div><h3>${esc(system.name)}</h3><span class="muted">${esc(system.condition)}</span>${progress(system.percent, system.percent <= 50)}</div><div class="percent">${pct(system.percent)}</div><div class="button-row"><button data-repair-system="${system.id}" ${system.percent >= 100 || ship.repairSupplies <= 0 ? 'disabled' : ''}>Repair +10</button></div></article>`).join('') : empty('No ship systems are configured.')}</div></section>
      <aside class="card engineer-actions"><h2>Damage Control</h2><div class="stack"><div class="metric"><small>Hull integrity</small><strong>${ui.isDm ? `${ship.hull.current} / ${ship.hull.max}` : pct(ship.hull.percent)}</strong>${progress(ship.hull.percent, ship.hull.percent <= 50)}</div><div class="metric"><small>Repair supplies</small><strong>${ship.repairSupplies}</strong></div><button class="primary" data-repair-hull ${ship.hull.percent >= 100 || ship.repairSupplies <= 0 ? 'disabled' : ''}>Repair Hull +10 (−1 supply)</button><p class="muted">Hull is the combined integrity of every ship system. Hull repair restores the most damaged system.</p></div></aside></div>`;
  }

  function renderLookout() {
    return `<section class="card"><div class="card-head"><h2>Lookout Intelligence</h2><span class="tag">DM CONTROLLED</span></div><div class="enemy-grid">${ui.room.state.enemies.length ? ui.room.state.enemies.map(enemy => `<article class="enemy"><h3>${esc(enemy.name)}</h3><p class="muted">${esc(enemy.range)} · ${esc(enemy.threat)} · ${esc(enemy.condition)}</p><div class="stack"><div><span class="data-label">Hull</span><span class="data-value ${enemy.hull ? '' : 'classified'}">${enemy.hull ? pct(enemy.hull.percent) : 'CLASSIFIED'}</span></div><div><span class="data-label">Shields</span><span class="data-value ${enemy.shields ? '' : 'classified'}">${enemy.shields ? pct(enemy.shields.percent) : 'CLASSIFIED'}</span></div><div><span class="data-label">AC</span><span class="data-value ${enemy.ac != null ? '' : 'classified'}">${enemy.ac ?? 'CLASSIFIED'}</span></div><div><span class="data-label">Weapons</span><span class="data-value ${enemy.weapons ? '' : 'classified'}">${enemy.weapons ? enemy.weapons.map(w => esc(w.name)).join(', ') || 'None' : 'CLASSIFIED'}</span></div><div><span class="data-label">Systems</span>${enemy.systems?.map(system => `<div class="list-row compact"><span>${esc(system.name)}</span><strong class="${system.classified ? 'classified' : ''}">${system.classified ? 'CLASSIFIED' : pct(system.percent)}</strong></div>`).join('') || '<span class="classified">CLASSIFIED</span>'}</div></div></article>`).join('') : empty('No enemy contacts.')}</div></section>`;
  }

  function renderEnemies() {
    return `<section class="card"><div class="card-head"><h2>Enemy Contacts</h2><span class="muted">Select a target in the Gunner tab</span></div><div class="enemy-grid">${ui.room.state.enemies.length ? ui.room.state.enemies.map(enemy => `<article class="enemy ${enemy.id === ui.selectedEnemy ? 'selected' : ''}"><h3>${esc(enemy.name)}</h3><p class="muted">${esc(enemy.range)} · Threat ${esc(enemy.threat)}</p><span class="tag">${esc(enemy.condition)}</span><button data-target="${enemy.id}">Select target</button></article>`).join('') : empty('No enemy ships have been added.')}</div></section>`;
  }

  function renderWorkshop() {
    const ship = ui.room.state.ship;
    return `<div class="grid">
      <section class="card span-12"><div class="card-head"><h2>DM Workshop</h2><span class="tag">EXACT VALUES</span></div><div class="form-grid"><form data-form="incoming" class="card span-3"><h3>Incoming damage</h3><label class="wide">Amount<input name="amount" type="number" min="1" required></label><label class="inline-check"><input type="checkbox" name="bypassShields"> Bypass shields</label><button class="danger wide">Apply random-system damage</button></form><form data-form="resources" class="card span-4"><h3>Ship resources</h3><label>Shield current<input name="shieldCurrent" type="number" value="${ship.shields.current}"></label><label>Shield max<input name="shieldMax" type="number" value="${ship.shields.max}"></label><label>Supplies<input name="supplies" type="number" value="${ship.repairSupplies}"></label><button class="primary wide">Update resources</button></form><form data-form="add-system" class="card span-5"><h3>Add player system</h3><label class="half">Name<input name="name" required></label><label class="half">HP<input name="max" type="number" value="30" min="1"></label><button class="primary wide">Add system</button></form></div></section>
      <section class="card span-12"><div class="card-head"><h2>Player systems</h2><span class="muted">Combined HP = hull</span></div><div class="systems-grid">${ship.systems.map(system => `<form data-form="set-system" data-id="${system.id}" class="system-card"><div><input name="name" value="${esc(system.name)}"><div class="form-grid"><label class="half">Current HP<input name="current" type="number" value="${system.current}"></label><label class="half">Maximum HP<input name="max" type="number" value="${system.max}"></label></div></div><div class="percent">${pct(system.percent)}</div><div class="button-row"><button>Save</button><button type="button" class="danger" data-remove-system="${system.id}">Remove</button></div></form>`).join('')}</div></section>
      <section class="card span-6"><div class="card-head"><h2>Player weapons</h2><span class="tag">MAX AMMO</span></div><form data-form="add-weapon" class="form-grid"><label class="half">Name<input name="name" required></label><label class="half">Mount<select name="mount"><option>Front</option><option>Port</option><option>Starboard</option></select></label><label class="half">Damage dice<input name="damage" value="3d10" required></label><label class="half">Base maximum ammo<input name="maxAmmo" type="number" value="6" min="0"></label><button class="primary wide">Install weapon</button></form><div class="list">${ship.weapons.map(weapon => `<div class="list-row compact"><div><strong>${esc(weapon.name)}</strong><p class="muted">${esc(weapon.mount)} · ${esc(weapon.damage)}</p></div><div><span class="data-label">Ammo capacity</span><span class="data-value">${weapon.ammo} / ${weapon.maxAmmo}</span></div><button class="danger" data-remove-weapon="${weapon.id}">Remove</button></div>`).join('')}</div></section>
      <section class="card span-6"><div class="card-head"><h2>Player upgrades</h2><span class="tag">AMMO CAPACITY</span></div><form data-form="add-upgrade" class="form-grid"><label class="wide">Upgrade name<input name="name" required placeholder="Expanded Magazine Racks"></label><label>Hull<input name="hull" type="number" value="0"></label><label>Shields<input name="shields" type="number" value="0"></label><label>To Hit<input name="toHit" type="number" value="0"></label><label>+Damage<input name="damage" type="number" value="0"></label><label>Max ammo / weapon<input name="maxAmmo" type="number" value="0"></label><button class="primary wide">Install upgrade</button></form><div class="list">${ship.upgrades.length ? ship.upgrades.map(upgrade => `<div class="list-row compact"><div><strong>${esc(upgrade.name)}</strong><p class="muted">Hull ${fmt(upgrade.hull)} · Shields ${fmt(upgrade.shields)} · Hit ${fmt(upgrade.toHit)} · Damage ${fmt(upgrade.damage)} · Ammo ${fmt(upgrade.maxAmmo)} per weapon</p></div><div><span class="data-label">Capacity effect</span><span class="data-value">${fmt(upgrade.maxAmmo)}</span></div><button class="danger" data-remove-upgrade="${upgrade.id}">Remove</button></div>`).join('') : empty('No upgrades installed.')}</div></section>
      <section class="card span-12"><div class="card-head"><h2>Enemy ships</h2><span class="muted">Damage randomly selects an operational system</span></div><form data-form="add-enemy" class="form-grid"><label>Name<input name="name" required></label><label>Hull<input name="hull" type="number" value="100"></label><label>Shields<input name="shields" type="number" value="40"></label><label>AC<input name="ac" type="number" value="15"></label><label>Range<input name="range" value="Long"></label><label>Threat<input name="threat" value="High"></label><label class="wide">Notes<input name="notes"></label><button class="primary wide">Add enemy ship</button></form>${renderDmEnemies()}</section>
    </div>`;
  }

  function renderDmEnemies() {
    return `<div class="stack">${ui.room.state.enemies.map(enemy => `<article class="enemy"><div class="card-head"><div><h3>${esc(enemy.name)}</h3><p class="muted">Hull ${enemy.hull.current}/${enemy.hull.max} · Shields ${enemy.shields.current}/${enemy.shields.max} · AC ${enemy.ac}</p></div><div class="button-row"><button data-template-save="${enemy.id}">Save template</button><button class="danger" data-remove-enemy="${enemy.id}">Remove</button></div></div><div class="button-row"><label class="inline-check"><input type="checkbox" data-reveal="hull" data-enemy="${enemy.id}" ${enemy.reveal.hull ? 'checked' : ''}> Hull %</label><label class="inline-check"><input type="checkbox" data-reveal="shields" data-enemy="${enemy.id}" ${enemy.reveal.shields ? 'checked' : ''}> Shield %</label><label class="inline-check"><input type="checkbox" data-reveal="ac" data-enemy="${enemy.id}" ${enemy.reveal.ac ? 'checked' : ''}> AC</label><label class="inline-check"><input type="checkbox" data-reveal="weapons" data-enemy="${enemy.id}" ${enemy.reveal.weapons ? 'checked' : ''}> Weapons</label></div><div class="systems-grid">${enemy.systems.map(system => `<form data-form="enemy-system" data-enemy="${enemy.id}" data-id="${system.id}" class="system-card"><div><input name="name" value="${esc(system.name)}"><div class="form-grid"><label class="half">HP<input name="current" type="number" value="${system.current}"></label><label class="half">Max<input name="max" type="number" value="${system.max}"></label></div></div><div><span class="data-label">Lookout</span><label class="inline-check"><input type="checkbox" data-reveal-system="${system.id}" data-enemy="${enemy.id}" ${enemy.reveal.systemIds.includes(system.id) ? 'checked' : ''}> Reveal ${pct(system.percent)}</label></div><div class="button-row"><button>Save</button><button type="button" class="danger" data-remove-enemy-system="${system.id}" data-enemy="${enemy.id}">Remove</button></div></form>`).join('')}</div><form data-form="add-enemy-system" data-enemy="${enemy.id}" class="form-grid"><label class="half">New system<input name="name" required></label><label class="half">HP<input name="max" type="number" value="30"></label><button class="wide">Add enemy system</button></form></article>`).join('')}</div>`;
  }

  function renderTemplates() {
    const templates = ui.room.state.templates;
    return `<section class="card"><div class="card-head"><h2>Created Ships</h2><span class="tag">REUSABLE ENEMY LIBRARY</span></div><div class="list">${templates.length ? templates.map(template => `<div class="list-row"><div><h3>${esc(template.name)}</h3><p class="muted">${template.systems.length} systems · ${template.weapons.length} weapons</p></div><div><span class="data-label">Hull</span><span class="data-value">${template.hull.max}</span></div><div><span class="data-label">Shields</span><span class="data-value">${template.shields.max}</span></div><div><span class="data-label">AC</span><span class="data-value">${template.ac}</span></div><div class="button-row"><button data-template-spawn="${template.id}">Add copy</button><button class="danger" data-template-delete="${template.id}">Delete</button></div></div>`).join('') : empty('Save an enemy from the DM Workshop to create a reusable ship template.')}</div></section>`;
  }

  function renderSaves() {
    return `<div class="grid"><section class="card span-6"><h2>Campaign save</h2><p class="muted">Downloads every ship system, weapon, ammunition value and maximum, upgrade, enemy, template, order, and log entry.</p><div class="button-row"><button class="primary" data-save>Save Ship JSON</button><button data-load>Load Ship JSON</button></div></section><section class="card span-6"><h2>Local recovery</h2><p class="muted">The DM browser stores the newest synchronized state automatically.</p><div class="button-row"><button data-restore>Restore local backup</button><button class="danger" data-new-ship>New ship</button></div></section></div>`;
  }

  function renderLog() {
    return `<section class="card"><div class="card-head"><h2>Combat Log</h2><span class="muted">Newest first</span></div><div class="log">${ui.room.state.log.map(item => `<div class="log-item"><time>${new Date(item.at).toLocaleString()}</time><div>${esc(item.message)}</div></div>`).join('')}</div></section>`;
  }

  function formData(form) { const data = Object.fromEntries(new FormData(form)); for (const [key, value] of Object.entries(data)) if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value)) data[key] = Number(value); return data; }

  function bindView() {
    $$('form[data-form]', $('#view')).forEach(form => form.addEventListener('submit', event => {
      event.preventDefault(); const data = formData(form), type = form.dataset.form;
      const payload = { order: { action: 'order:add' }, navigation: { action: 'navigation:set' }, fire: { action: 'weapon:fire' }, incoming: { action: 'dm:incoming-damage', bypassShields: Boolean(form.elements.bypassShields?.checked) }, resources: { action: 'dm:set-resources' }, 'add-system': { action: 'dm:add-system' }, 'set-system': { action: 'dm:set-system', systemId: form.dataset.id }, 'add-weapon': { action: 'dm:add-weapon' }, 'add-upgrade': { action: 'dm:add-upgrade' }, 'add-enemy': { action: 'dm:add-enemy' }, 'enemy-system': { action: 'dm:enemy-system', mode: 'update', enemyId: form.dataset.enemy, systemId: form.dataset.id }, 'add-enemy-system': { action: 'dm:enemy-system', mode: 'add', enemyId: form.dataset.enemy } }[type];
      if (payload) act({ ...payload, ...data });
    }));
    $$('[data-order]').forEach(el => el.onclick = () => act({ action: 'order:status', orderId: el.dataset.order, status: el.dataset.status }));
    $$('[data-reload]').forEach(el => el.onclick = () => act({ action: 'weapon:reload', weaponId: el.dataset.reload }));
    $$('[data-repair-system]').forEach(el => el.onclick = () => act({ action: 'engineer:repair-system', systemId: el.dataset.repairSystem }));
    const repairHull = $('[data-repair-hull]'); if (repairHull) repairHull.onclick = () => act({ action: 'engineer:repair-hull' });
    $$('[data-target]').forEach(el => el.onclick = () => { ui.selectedEnemy = el.dataset.target; ui.tab = 'gunner'; render(); });
    $$('[data-remove-system]').forEach(el => el.onclick = () => confirm('Remove this player ship system?') && act({ action: 'dm:remove-system', systemId: el.dataset.removeSystem }));
    $$('[data-remove-weapon]').forEach(el => el.onclick = () => confirm('Remove this weapon?') && act({ action: 'dm:remove-weapon', weaponId: el.dataset.removeWeapon }));
    $$('[data-remove-upgrade]').forEach(el => el.onclick = () => confirm('Remove this upgrade and its capacity bonuses?') && act({ action: 'dm:remove-upgrade', upgradeId: el.dataset.removeUpgrade }));
    $$('[data-remove-enemy]').forEach(el => el.onclick = () => confirm('Remove this enemy?') && act({ action: 'dm:remove-enemy', enemyId: el.dataset.removeEnemy }));
    $$('[data-remove-enemy-system]').forEach(el => el.onclick = () => confirm('Remove this enemy system?') && act({ action: 'dm:enemy-system', mode: 'remove', enemyId: el.dataset.enemy, systemId: el.dataset.removeEnemySystem }));
    $$('[data-reveal]').forEach(el => el.onchange = () => act({ action: 'dm:enemy-reveal', enemyId: el.dataset.enemy, field: el.dataset.reveal, value: el.checked }));
    $$('[data-reveal-system]').forEach(el => el.onchange = () => act({ action: 'dm:enemy-reveal', enemyId: el.dataset.enemy, field: 'system', systemId: el.dataset.revealSystem, value: el.checked }));
    $$('[data-template-save]').forEach(el => el.onclick = () => act({ action: 'dm:template-save', enemyId: el.dataset.templateSave, name: prompt('Template name') || '' }));
    $$('[data-template-spawn]').forEach(el => el.onclick = () => act({ action: 'dm:template-spawn', templateId: el.dataset.templateSpawn }));
    $$('[data-template-delete]').forEach(el => el.onclick = () => confirm('Delete this template?') && act({ action: 'dm:template-delete', templateId: el.dataset.templateDelete }));
    const save = $('[data-save]'); if (save) save.onclick = downloadSave;
    const load = $('[data-load]'); if (load) load.onclick = () => $('#load-file').click();
    const restore = $('[data-restore]'); if (restore) restore.onclick = restoreBackup;
    const fresh = $('[data-new-ship]'); if (fresh) fresh.onclick = () => confirm('Reset the complete encounter?') && act({ action: 'dm:new-ship', name: prompt('Ship name', ui.room.state.ship.name) || ui.room.state.ship.name });
  }

  function downloadSave() {
    const blob = new Blob([JSON.stringify(ui.room.state, null, 2)], { type: 'application/json' });
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `${ui.room.state.ship.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'ship'}-save.json`; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  function autosave() { if (ui.isDm && ui.room) localStorage.setItem(`spelljammer-backup-${ui.room.code}`, JSON.stringify(ui.room.state)); }
  function restoreBackup() { try { const state = JSON.parse(localStorage.getItem(`spelljammer-backup-${ui.room.code}`)); if (!state) throw new Error('No local backup found.'); act({ action: 'dm:load-state', state }); } catch (error) { toast(error.message, true); } }

  connect();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
