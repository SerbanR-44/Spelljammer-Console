'use strict';

const $ = selector => document.querySelector(selector);
const landing = $('#landing');
const consoleEl = $('#console');
const content = $('#content');
const tabsEl = $('#tabs');
const notice = $('#notice');
let auth = JSON.parse(localStorage.getItem('spelljammerSession') || 'null');
let view = null;
let activeTab = 'Overview';
let events = null;

const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
const signed = value => Number(value) >= 0 ? `+${Number(value)}` : String(Number(value));
const progress = (value, red = false) => `<div class="progress ${red ? 'red' : ''}"><i style="width:${Math.max(0, Math.min(100, Number(value) || 0))}%"></i></div>`;
const option = (value, selected) => `<option${String(value) === String(selected) ? ' selected' : ''}>${escapeHtml(value)}</option>`;
const field = (label, name, value = '', type = 'text', extra = '') => `<label>${escapeHtml(label)}<input name="${name}" type="${type}" value="${escapeHtml(value)}" ${extra}></label>`;

function flash(message, error = false) {
  notice.textContent = message;
  notice.classList.remove('hidden', 'error');
  if (error) notice.classList.add('error');
  clearTimeout(flash.timer);
  flash.timer = setTimeout(() => notice.classList.add('hidden'), 4500);
}

async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

async function send(type, payload = {}) {
  if (!auth) throw new Error('Not connected.');
  try {
    await api('/api/action', { method: 'POST', body: JSON.stringify({ ...auth, type, payload }) });
  } catch (error) { flash(error.message, true); throw error; }
}

function connect() {
  if (!auth) return;
  landing.classList.add('hidden');
  consoleEl.classList.remove('hidden');
  $('#room-code').textContent = auth.code;
  events?.close();
  events = new EventSource(`/api/events?code=${encodeURIComponent(auth.code)}&token=${encodeURIComponent(auth.token)}`);
  events.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.type !== 'state') return;
    view = message.view;
    auth.role = view.role;
    localStorage.setItem('spelljammerSession', JSON.stringify(auth));
    render();
  };
  events.onerror = () => flash('Ship link interrupted. Reconnecting…', true);
}

$('#create-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const payload = Object.fromEntries(new FormData(event.currentTarget));
    auth = await api('/api/room', { method: 'POST', body: JSON.stringify(payload) });
    localStorage.setItem('spelljammerSession', JSON.stringify(auth));
    connect();
  } catch (error) { flash(error.message, true); }
});

$('#join-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const payload = Object.fromEntries(new FormData(event.currentTarget));
    auth = await api('/api/join', { method: 'POST', body: JSON.stringify(payload) });
    localStorage.setItem('spelljammerSession', JSON.stringify(auth));
    connect();
  } catch (error) { flash(error.message, true); }
});

$('#role-select').addEventListener('change', event => send('setRole', { role: event.target.value }));

document.addEventListener('submit', async event => {
  const form = event.target.closest('form[data-action]');
  if (!form) return;
  event.preventDefault();
  const payload = Object.fromEntries(new FormData(form));
  for (const box of form.querySelectorAll('input[type=checkbox]')) payload[box.name] = box.checked;
  try {
    await send(form.dataset.action, payload);
    if (form.dataset.reset === 'true') form.reset();
  } catch {}
});

document.addEventListener('change', event => {
  const disclosure = event.target.closest('[data-disclosure]');
  if (disclosure) send('toggleEnemyDisclosure', { id: disclosure.dataset.enemy, field: disclosure.dataset.disclosure, value: disclosure.checked });
});

document.addEventListener('click', async event => {
  const tab = event.target.closest('[data-tab]');
  if (tab) { activeTab = tab.dataset.tab; render(); return; }
  const button = event.target.closest('[data-cmd]');
  if (!button) return;
  const cmd = button.dataset.cmd;
  try {
    if (cmd === 'logout') { localStorage.removeItem('spelljammerSession'); location.reload(); }
    else if (cmd === 'remove-player-system') await send('removePlayerSystem', { id: button.dataset.id });
    else if (cmd === 'remove-player-weapon') await send('removePlayerWeapon', { id: button.dataset.id });
    else if (cmd === 'remove-upgrade') await send('removePlayerUpgrade', { id: button.dataset.id });
    else if (cmd === 'remove-enemy') await send('removeEnemy', { id: button.dataset.id });
    else if (cmd === 'remove-enemy-system') await send('removeEnemySystem', { enemyId: button.dataset.enemy, id: button.dataset.id });
    else if (cmd === 'remove-enemy-weapon') await send('removeEnemyWeapon', { enemyId: button.dataset.enemy, id: button.dataset.id });
    else if (cmd === 'remove-enemy-upgrade') await send('removeEnemyUpgrade', { enemyId: button.dataset.enemy, id: button.dataset.id });
    else if (cmd === 'delete-template') await send('deleteTemplate', { templateId: button.dataset.id });
    else if (cmd === 'add-template') await send('addTemplateToEncounter', { templateId: button.dataset.id });
    else if (cmd === 'reload') await send('reloadWeapon', { weaponId: button.dataset.id });
    else if (cmd === 'order-status') await send('orderStatus', { orderId: button.dataset.id, status: button.dataset.status });
  } catch {}
});

function tabsForRole(role) {
  const tabs = ['Overview'];
  const station = { Captain: 'Bridge', Pilot: 'Pilot', Gunner: 'Gunner', Engineer: 'Engineer', Lookout: 'Lookout' }[role];
  if (station) tabs.push(station);
  if (role === 'DM') tabs.push('DM Control', 'Created Ships');
  tabs.push('Log');
  return tabs;
}

function render() {
  if (!view) return;
  const ship = view.playerShip;
  $('#ship-title').textContent = ship.name;
  $('#room-code').textContent = auth.code;
  $('#role-select').value = view.role === 'DM' ? 'Captain' : view.role;
  $('.role-picker').classList.toggle('hidden', view.role === 'DM');
  const alert = $('#alert');
  alert.textContent = view.alert;
  alert.className = `alert ${view.alert.toLowerCase()}`;
  $('#status-strip').innerHTML = `
    <div class="metric"><span>Hull integrity</span><strong>${ship.hullPercent}%</strong>${progress(ship.hullPercent, ship.hullPercent <= 50)}</div>
    <div class="metric"><span>Shield integrity</span><strong>${ship.shieldPercent}%</strong>${progress(ship.shieldPercent)}</div>
    <div class="metric"><span>Heading / speed</span><strong>${escapeHtml(ship.pilot.heading)} · ${ship.pilot.speed}/${ship.maxSpeed}</strong></div>
    <div class="metric"><span>Round / phase</span><strong>${view.round} · ${escapeHtml(view.phase)}</strong></div>
    <div class="metric"><span>Station</span><strong>${escapeHtml(view.role)}</strong></div>`;
  const available = tabsForRole(view.role);
  if (!available.includes(activeTab)) activeTab = available[0];
  tabsEl.innerHTML = available.map(name => `<button data-tab="${name}" class="${name === activeTab ? 'active' : ''}">${name}</button>`).join('') + '<button data-cmd="logout" class="ghost">Disconnect</button>';
  content.innerHTML = ({ Overview: renderOverview, Bridge: renderBridge, Pilot: renderPilot, Gunner: renderGunner, Engineer: renderEngineer, Lookout: renderLookout, 'DM Control': renderDM, 'Created Ships': renderTemplates, Log: renderLog })[activeTab]();
}

function enemyOptions(selected) {
  return view.enemies.map(enemy => `<option value="${enemy.id}"${enemy.id === selected ? ' selected' : ''}>${escapeHtml(enemy.name)} — ${escapeHtml(enemy.condition)}</option>`).join('');
}

function renderOverview() {
  const enemies = view.enemies.length ? view.enemies.map(enemy => `<div class="list-row"><div><strong>${escapeHtml(enemy.name)}</strong><div class="meta">${escapeHtml(enemy.condition)} · Range ${enemy.range} · ${escapeHtml(enemy.threat)} threat</div></div><form data-action="selectTarget"><input type="hidden" name="enemyId" value="${enemy.id}"><button ${view.playerShip.selectedTargetId === enemy.id ? 'disabled' : ''}>${view.playerShip.selectedTargetId === enemy.id ? 'Targeted' : 'Select target'}</button></form></div>`).join('') : '<div class="empty">No hostile contacts in the encounter.</div>';
  return `<div class="grid"><article class="card col-8"><div class="card-head"><div><p class="eyebrow">TACTICAL PLOT</p><h2>Known contacts</h2></div><span class="badge cyan">${view.enemies.length} CONTACTS</span></div><div class="list">${enemies}</div></article><article class="card col-4"><p class="eyebrow">SHIP SYSTEMS</p><h2>Integrity</h2><div class="list">${view.playerShip.systems.map(system => `<div><div class="card-head"><strong>${escapeHtml(system.name)}</strong><span>${system.percent}%</span></div>${progress(system.percent, system.percent <= 25)}</div>`).join('')}</div></article>${renderOrdersCard('col-12')}</div>`;
}

function renderOrdersCard(cls = 'col-12') {
  const orders = view.orders || [];
  return `<article class="card ${cls}"><div class="card-head"><h2>Orders</h2><span class="badge">${orders.length}</span></div><div class="list">${orders.length ? orders.map(order => `<div class="list-row"><div><strong>${escapeHtml(order.priority)} · ${escapeHtml(order.type)}</strong><div>${escapeHtml(order.text)}</div><div class="meta">To ${escapeHtml(order.assignee)} · ${escapeHtml(order.status)}</div></div><div class="button-row">${order.status === 'Issued' ? `<button data-cmd="order-status" data-id="${order.id}" data-status="Acknowledged">Acknowledge</button>` : ''}${order.status !== 'Completed' ? `<button data-cmd="order-status" data-id="${order.id}" data-status="Completed">Complete</button>` : ''}</div></div>`).join('') : '<div class="empty">No active orders.</div>'}</div></article>`;
}

function renderBridge() {
  return `<div class="grid"><article class="card col-6"><p class="eyebrow">CAPTAIN'S BRIDGE</p><h2>Issue private order</h2><form data-action="issueOrder" data-reset="true" class="stack">${field('Crew member name', 'assignee', '', 'text', 'required')}<div class="form-grid two"><label>Priority<select name="priority"><option>Normal</option><option>High</option><option>Critical</option></select></label><label>Order type<select name="orderType"><option>General</option><option>Navigation</option><option>Weapons</option><option>Damage Control</option><option>Reconnaissance</option></select></label></div><label>Instructions<textarea name="text" required></textarea></label><button class="primary">Transmit order</button></form></article><article class="card col-6"><p class="eyebrow">COMBAT CLOCK</p><h2>Round control</h2><form data-action="setRound" class="stack"><div class="form-grid two">${field('Round','round',view.round,'number','min="1"')}<label>Phase<select name="phase">${['Command','Maneuver','Weapons','Damage Control'].map(x=>option(x,view.phase)).join('')}</select></label></div><button>Update combat phase</button></form></article>${renderOrdersCard()}</div>`;
}

function renderPilot() {
  const pilot = view.playerShip.pilot;
  const speeds = Array.from({ length: view.playerShip.maxSpeed + 1 }, (_, i) => i);
  return `<div class="grid"><article class="card col-8"><p class="eyebrow">NAVIGATION</p><h2>Pilot station</h2><p class="subtle">Heading uses the eight cardinal and intercardinal points. Helm integrity limits the speed list automatically.</p><form data-action="pilotUpdate" class="stack"><div class="form-grid"><label>Heading<select name="heading">${view.cardinalHeadings.map(x=>option(x,pilot.heading)).join('')}</select></label><label>Speed<select name="speed">${speeds.map(x=>option(x,pilot.speed)).join('')}</select></label><label>Maneuver<select name="maneuver">${view.maneuvers.map(x=>option(x,pilot.maneuver)).join('')}</select></label><label>Presented side<select name="engagementSide">${view.mounts.map(x=>option(x,pilot.engagementSide)).join('')}</select></label></div><button class="primary">Commit maneuver</button></form></article><article class="card col-4"><h2>Firing solution</h2><p>Speed modifier: <strong>${signed(3 - pilot.speed)}</strong></p><p>Maneuver: <strong>${escapeHtml(pilot.maneuver)}</strong></p><p>All weapon cards show the combined Pilot and upgrade To Hit modifier.</p></article></div>`;
}

function renderGunner() {
  const weapons = view.playerShip.weapons.length ? view.playerShip.weapons.map(weapon => `<article class="card col-4 weapon"><div class="card-head"><div><p class="eyebrow">${escapeHtml(weapon.mount)} MOUNT</p><h3>${escapeHtml(weapon.name)}</h3></div><span class="badge ${weapon.effective.disabled ? '' : 'cyan'}">${weapon.ammo}/${weapon.maxAmmo}</span></div><div class="weapon-stats"><span class="badge gold">${escapeHtml(weapon.effective.damage)}</span><span class="badge">${signed(weapon.effective.toHit)} TO HIT</span><span class="badge">RANGE ${weapon.range}</span></div><div class="meta">Base ${escapeHtml(weapon.damage)} · Pilot ${signed(weapon.effective.pilotToHit)} · Upgrades ${signed(weapon.effective.upgradeToHit)} To Hit / ${signed(weapon.effective.upgradeDamage)} damage</div>${weapon.effective.reason ? `<div class="classification">${escapeHtml(weapon.effective.reason)}</div>` : ''}${weapon.ammo === 0 ? `<button data-cmd="reload" data-id="${weapon.id}">Reload weapon</button>` : `<form data-action="fireWeapon" class="stack"><input type="hidden" name="weaponId" value="${weapon.id}"><label>Target<select name="enemyId" required><option value="">Select contact</option>${enemyOptions(view.playerShip.selectedTargetId)}</select></label>${field('Actual rolled damage','damage','','number','min="1" required')}<button class="primary" ${weapon.effective.disabled ? 'disabled' : ''}>Fire weapon</button></form>`}</article>`).join('') : '<div class="empty col-12">No weapons installed.</div>';
  return `<div class="grid">${weapons}</div>`;
}

function renderEngineer() {
  return `<div class="grid"><article class="card col-8"><p class="eyebrow">DAMAGE CONTROL</p><h2>Systems</h2><div class="list">${view.playerShip.systems.map(system => `<div class="list-row"><div><div class="card-head"><strong>${escapeHtml(system.name)}</strong><span>${system.percent}% · ${escapeHtml(system.condition)}</span></div>${progress(system.percent,system.percent<=25)}</div><form data-action="repairSystem"><input type="hidden" name="systemId" value="${system.id}"><button ${system.percent >= 100 || view.playerShip.supplies <= 0 ? 'disabled' : ''}>Repair +10</button></form></div>`).join('')}</div></article><article class="card col-4"><p class="eyebrow">REPAIR STORES</p><h2>${view.playerShip.supplies} supplies</h2><p class="subtle">Every repair spends one supply and restores up to 10 HP. Players see percentages only; exact HP remains DM-only.</p><form data-action="repairHull"><button class="primary" ${view.playerShip.hullPercent >= 100 || view.playerShip.supplies <= 0 ? 'disabled' : ''}>Repair Hull (+10)</button></form></article></div>`;
}

function classified(label) { return `<div><span class="small">${escapeHtml(label)}</span><div class="classification">CLASSIFIED</div></div>`; }
function renderLookout() {
  if (!view.enemies.length) return '<div class="empty">No hostile contacts.</div>';
  return `<div class="grid">${view.enemies.map(enemy => {
    const d = enemy.disclosed || {};
    const systems = d.systems ? `<div class="list">${d.systems.map(system => `<div><div class="card-head"><strong>${escapeHtml(system.name)}</strong><span>${system.percent}%</span></div>${progress(system.percent,system.percent<=25)}</div>`).join('')}</div>` : classified('Ship systems');
    const weapons = d.weapons ? `<div class="list">${d.weapons.length ? d.weapons.map(w=>`<div class="list-row"><div><strong>${escapeHtml(w.name)}</strong><div class="meta">${escapeHtml(w.damage)} · ${escapeHtml(w.mount)} · Range ${w.range}</div></div></div>`).join('') : '<div class="subtle">No weapons detected.</div>'}</div>` : classified('Weapons');
    return `<article class="card col-6"><div class="card-head"><div><p class="eyebrow">${escapeHtml(enemy.threat)} THREAT · RANGE ${enemy.range}</p><h2>${escapeHtml(enemy.name)}</h2></div><span class="badge">${escapeHtml(enemy.condition)}</span></div><div class="form-grid two"><div><span class="small">Hull integrity</span>${d.hullPercent !== undefined ? `<strong>${d.hullPercent}%</strong>${progress(d.hullPercent,d.hullPercent<=25)}` : '<div class="classification">CLASSIFIED</div>'}</div><div><span class="small">Shield integrity</span>${d.shieldPercent !== undefined ? `<strong>${d.shieldPercent}%</strong>${progress(d.shieldPercent)}` : '<div class="classification">CLASSIFIED</div>'}</div><div><span class="small">Armor class</span>${d.ac !== undefined ? `<h3>AC ${d.ac}</h3>` : '<div class="classification">CLASSIFIED</div>'}</div></div><div class="divider"></div><h3>System scan</h3>${systems}<div class="divider"></div><h3>Weapon scan</h3>${weapons}</article>`;
  }).join('')}</div>`;
}

function renderDM() {
  const ship = view.playerShip;
  const enemyCards = view.enemies.length ? view.enemies.map(renderDMEnemy).join('') : '<div class="empty col-12">No enemies. Add one below.</div>';
  return `<div class="grid"><article class="card col-12"><div class="card-head"><div><p class="eyebrow">PLAYER SHIP</p><h2>Resources and incoming damage</h2></div><span class="badge">HULL ${ship.hull.current}/${ship.hull.max}</span></div><div class="form-grid"><form data-action="updatePlayerResources" class="stack">${field('Ship name','name',ship.name)}${field('Shields current','shieldsCurrent',ship.shields.current,'number')}${field('Shields maximum','shieldsMax',ship.shields.max,'number')}${field('Repair supplies','supplies',ship.supplies,'number')}<button>Update resources</button></form><form data-action="damagePlayer" class="stack"><label>Target system<select name="systemId">${ship.systems.map(s=>`<option value="${s.id}">${escapeHtml(s.name)} (${s.current}/${s.max})</option>`).join('')}</select></label>${field('Incoming damage','amount',10,'number','min="1"')}<label class="toggle"><input type="checkbox" name="bypassShields"> Bypass shields</label><button class="danger">Apply damage</button></form><form data-action="addPlayerWeapon" class="stack">${field('Weapon name','name','New Weapon')}${field('Damage dice','damage','2d10+0')}<label>Mount<select name="mount">${view.mounts.map(x=>option(x,'Front')).join('')}</select></label>${field('Range','range',8,'number')}${field('Magazine','maxAmmo',2,'number')}<button>Add player weapon</button></form><form data-action="addPlayerUpgrade" class="stack">${field('Upgrade name','name','Targeting Matrix')}${field('Hull bonus','hullBonus',0,'number')}${field('Shield bonus','shieldBonus',0,'number')}${field('To Hit bonus','toHitBonus',0,'number')}${field('+Damage bonus','damageBonus',0,'number')}<button class="primary">Install upgrade</button></form></div></article><article class="card col-6"><h2>Player systems · exact DM telemetry</h2><div class="list">${ship.systems.map(system => `<form data-action="upsertPlayerSystem" class="list-row"><input type="hidden" name="id" value="${system.id}"><div class="form-grid">${field('System','name',system.name)}${field('Current HP','current',system.current,'number')}${field('Maximum HP','max',system.max,'number')}</div><div class="button-row"><button>Save</button><button type="button" class="danger" data-cmd="remove-player-system" data-id="${system.id}">×</button></div></form>`).join('')}</div><form data-action="upsertPlayerSystem"><button>Add system</button></form></article><article class="card col-6"><h2>Weapons and upgrades</h2><div class="list">${ship.weapons.map(w=>`<div class="list-row"><div><strong>${escapeHtml(w.name)}</strong><div class="meta">${escapeHtml(w.damage)} · ${escapeHtml(w.mount)} · ${w.ammo}/${w.maxAmmo}</div></div><button class="danger" data-cmd="remove-player-weapon" data-id="${w.id}">Remove</button></div>`).join('')}${ship.upgrades.map(u=>`<div class="list-row"><div><strong>${escapeHtml(u.name)}</strong><div class="meta">Hull ${signed(u.hullBonus)} · Shields ${signed(u.shieldBonus)} · To Hit ${signed(u.toHitBonus)} · Damage ${signed(u.damageBonus)}</div></div><button class="danger" data-cmd="remove-upgrade" data-id="${u.id}">Remove</button></div>`).join('')}</div></article><article class="card col-12"><p class="eyebrow">HOSTILE CONTACTS</p><h2>Enemy control and Lookout intelligence</h2><p class="subtle">Reveal fields independently. Hull, shields, and every ship system reach the Lookout as percentages only; exact HP stays on the DM console and is filtered from the player payload.</p></article>${enemyCards}<article class="card col-12"><h2>Add enemy ship</h2><form data-action="addEnemy" data-reset="true" class="form-grid">${field('Name','name','Enemy Vessel')}${field('Shields','shieldsMax',60,'number')}${field('AC','ac',15,'number')}${field('Range','range',10,'number')}${field('Threat','threat','Moderate')}<button class="primary">Add contact</button></form></article><article class="card col-12"><h2>Campaign files</h2><div class="button-row"><a href="/api/export?code=${auth.code}&token=${auth.token}"><button>Download campaign save</button></a><form id="import-form" class="button-row"><input type="file" name="file" accept="application/json" required><button>Import campaign save</button></form></div></article></div>`;
}

function renderDMEnemy(enemy) {
  const hull = enemy.hull;
  const toggles = ['hull','shields','ac','weapons','systems'].map(name => `<label class="toggle"><input type="checkbox" data-disclosure="${name}" data-enemy="${enemy.id}" ${enemy.disclosures[name] ? 'checked' : ''}> ${name[0].toUpperCase()+name.slice(1)}</label>`).join('');
  const weapons = enemy.weapons.map(weapon => `<div class="list-row"><div><strong>${escapeHtml(weapon.name)}</strong><div class="meta">${escapeHtml(weapon.damage)} · ${escapeHtml(weapon.mount)} · Range ${weapon.range}</div></div><button class="danger" data-cmd="remove-enemy-weapon" data-enemy="${enemy.id}" data-id="${weapon.id}">Remove</button></div>`).join('');
  const upgrades = enemy.upgrades.map(upgrade => `<div class="list-row"><div><strong>${escapeHtml(upgrade.name)}</strong><div class="meta">Hull ${signed(upgrade.hullBonus)} · Shields ${signed(upgrade.shieldBonus)} · To Hit ${signed(upgrade.toHitBonus)} · Damage ${signed(upgrade.damageBonus)}</div></div><button class="danger" data-cmd="remove-enemy-upgrade" data-enemy="${enemy.id}" data-id="${upgrade.id}">Remove</button></div>`).join('');
  return `<article class="card col-12"><div class="card-head"><div><p class="eyebrow">ENEMY · ${escapeHtml(enemy.threat)}</p><h2>${escapeHtml(enemy.name)}</h2><div class="meta">Hull ${hull.current}/${hull.max} · Shields ${enemy.shields.current}/${enemy.shields.max} · AC ${enemy.ac}</div></div><button class="danger" data-cmd="remove-enemy" data-id="${enemy.id}">Remove enemy</button></div><h3>Reveal to Lookout</h3><div class="disclosures">${toggles}</div><div class="divider"></div><div class="grid"><form data-action="updateEnemy" class="stack col-4"><input type="hidden" name="id" value="${enemy.id}">${field('Name','name',enemy.name)}${field('AC','ac',enemy.ac,'number')}${field('Range','range',enemy.range,'number')}${field('Threat','threat',enemy.threat)}${field('Shields current','shieldsCurrent',enemy.shields.current,'number')}${field('Shields maximum','shieldsMax',enemy.shields.max,'number')}<label>Damage target<select name="selectedDamageSystemId">${enemy.systems.map(s=>`<option value="${s.id}"${s.id===enemy.selectedDamageSystemId?' selected':''}>${escapeHtml(s.name)}</option>`).join('')}</select></label><button>Update enemy</button></form><div class="col-8"><h3>Systems · exact DM telemetry</h3><div class="list">${enemy.systems.map(system=>`<form data-action="upsertEnemySystem" class="list-row"><input type="hidden" name="enemyId" value="${enemy.id}"><input type="hidden" name="id" value="${system.id}"><div class="form-grid">${field('System','name',system.name)}${field('Current HP','current',system.current,'number')}${field('Maximum HP','max',system.max,'number')}</div><div class="button-row"><button>Save</button><button type="button" class="danger" data-cmd="remove-enemy-system" data-enemy="${enemy.id}" data-id="${system.id}">×</button></div></form>`).join('')}</div><div class="button-row"><form data-action="upsertEnemySystem"><input type="hidden" name="enemyId" value="${enemy.id}"><button>Add enemy system</button></form><form data-action="damageEnemy" class="button-row"><input type="hidden" name="id" value="${enemy.id}"><label>System<select name="systemId">${enemy.systems.map(s=>`<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}</select></label>${field('Damage','amount',10,'number','min="1"')}<label class="toggle"><input type="checkbox" name="bypassShields"> Bypass shields</label><button class="danger">Damage</button></form><form data-action="saveEnemyTemplate" class="button-row"><input type="hidden" name="enemyId" value="${enemy.id}">${field('Template name','name',enemy.name)}<button>Save as Created Ship</button></form></div><div class="divider"></div><div class="form-grid two"><form data-action="addEnemyWeapon" class="stack"><input type="hidden" name="enemyId" value="${enemy.id}"><h3>Add enemy weapon</h3>${field('Name','name','Void Cannon')}${field('Damage','damage','3d10+2')}<label>Mount<select name="mount">${view.mounts.map(x=>option(x,'Front')).join('')}</select></label>${field('Range','range',8,'number')}${field('Magazine','maxAmmo',2,'number')}<button>Add weapon</button></form><form data-action="addEnemyUpgrade" class="stack"><input type="hidden" name="enemyId" value="${enemy.id}"><h3>Add enemy upgrade</h3>${field('Name','name','Reinforced Keel')}${field('Hull bonus','hullBonus',0,'number')}${field('Shield bonus','shieldBonus',0,'number')}${field('To Hit bonus','toHitBonus',0,'number')}${field('+Damage bonus','damageBonus',0,'number')}<button>Add upgrade</button></form></div><div class="list">${weapons}${upgrades}</div></div></div></article>`;
}

function renderTemplates() {
  const templates = view.createdShips || [];
  return `<div class="grid"><article class="card col-12"><p class="eyebrow">CREATED SHIPS</p><h2>Reusable enemy library</h2><p class="subtle">Edit saved designs here or add independent copies to the encounter. Campaign exports and server autosaves include this library.</p></article>${templates.length ? templates.map(template=>{const max=template.systems.reduce((n,s)=>n+s.max,0);return `<article class="card col-6"><div class="card-head"><div><h3>${escapeHtml(template.name)}</h3><p class="subtle">${template.systems.length} systems · ${max} hull · ${template.weapons.length} weapons</p></div><button class="danger" data-cmd="delete-template" data-id="${template.id}">Delete</button></div><form data-action="updateTemplate" class="stack"><input type="hidden" name="templateId" value="${template.id}"><div class="form-grid two">${field('Name','name',template.name)}${field('AC','ac',template.ac,'number')}${field('Range','range',template.range,'number')}${field('Threat','threat',template.threat)}${field('Shields current','shieldsCurrent',template.shields.current,'number')}${field('Shields maximum','shieldsMax',template.shields.max,'number')}</div><label>Notes<textarea name="notes">${escapeHtml(template.notes)}</textarea></label><div class="button-row"><button>Save edits</button><button type="button" class="primary" data-cmd="add-template" data-id="${template.id}">Add copy to encounter</button></div></form></article>`}).join(''):'<div class="empty col-12">No templates saved yet.</div>'}</div>`;
}

function renderLog() {
  return `<article class="card"><div class="card-head"><h2>Ship log</h2><span class="badge">LAST ${view.log.length}</span></div><div class="log">${[...view.log].reverse().map(item=>`<p><time>${new Date(item.at).toLocaleTimeString()}</time>${escapeHtml(item.text)}</p>`).join('')}</div></article>`;
}

document.addEventListener('submit', async event => {
  if (event.target.id !== 'import-form') return;
  event.preventDefault();
  const file = event.target.elements.file.files[0];
  if (!file) return;
  try { await send('importState', { state: JSON.parse(await file.text()) }); flash('Campaign imported.'); } catch (error) { flash(error.message, true); }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
if (auth) connect();
