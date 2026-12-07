/* Spelljammer Multiplayer Console v6.10.1 */
const socket = (() => {
  const listeners = new Map();
  let sessionId = '';
  let events = null;
  const notify = (name, value) => (listeners.get(name) || []).forEach(fn => fn(value));
  function connectStream() {
    events?.close();
    events = new EventSource(`/api/events?session=${encodeURIComponent(sessionId)}`);
    events.onopen = () => notify('connect');
    events.onerror = () => notify('disconnect');
    events.addEventListener('room:state', event => notify('room:state', JSON.parse(event.data)));
  }
  async function request(endpoint, payload) {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type':'application/json', ...(sessionId ? { authorization:`Bearer ${sessionId}` } : {}) }, body: JSON.stringify(payload || {}) });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || 'Request failed.');
    return data;
  }
  return {
    on(name, fn) { if (!listeners.has(name)) listeners.set(name, []); listeners.get(name).push(fn); },
    emit(name, payload, callback = () => {}) {
      const endpoint = { 'room:create':'/api/create', 'room:join':'/api/join', 'room:rejoin':'/api/rejoin', 'room:action':'/api/action', 'room:export':'/api/export' }[name];
      request(endpoint, payload).then(data => { callback(data); if (data.sessionId) { sessionId = data.sessionId; connectStream(); } }).catch(error => callback({ ok:false, error:error.message }));
    }
  };
})();
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone = value => JSON.parse(JSON.stringify(value));
let model = null;
let activeTab = 'overview';
let toastTimer;

const signed = n => Number(n) >= 0 ? `+${Number(n) || 0}` : String(Number(n));
const pct = n => Math.max(0, Math.min(100, Number(n) || 0));
const val = (v, fallback = 0) => v === '' || v == null || Number.isNaN(Number(v)) ? fallback : Number(v);
const field = (name, label, value = '', attrs = '') => `<label>${esc(label)}<input name="${esc(name)}" value="${esc(value)}" ${attrs}></label>`;
function ni(name, value, { label = '', placeholder = '0', fallback = 0, min = '', max = '', step = '1', allowBlank = false, attrs = '' } = {}) {
  const limits = `${min !== '' ? `min="${min}"` : ''} ${max !== '' ? `max="${max}"` : ''}`;
  const input = `<input class="numeric-input" type="number" inputmode="decimal" name="${esc(name)}" value="${value == null ? '' : esc(value)}" placeholder="${esc(placeholder)}" step="${esc(step)}" ${limits} data-default="${esc(fallback)}" ${allowBlank ? 'data-allow-blank="true"' : ''} ${attrs}>`;
  return label ? `<label>${esc(label)}${input}</label>` : input;
}
function toast(message, bad = false) {
  const box = $('#toast'); box.textContent = message; box.className = `toast show${bad ? ' bad' : ''}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => box.className = 'toast', 3200);
}
function emit(event, payload = {}) {
  return new Promise((resolve, reject) => socket.emit(event, payload, response => response?.ok ? resolve(response) : reject(new Error(response?.error || 'Request failed.'))));
}
async function act(type, payload = {}, quiet = false) {
  try { await emit('room:action', { type, payload }); if (!quiet) toast('Updated.'); }
  catch (error) { toast(error.message, true); throw error; }
}
function formData(form) { return Object.fromEntries(new FormData(form)); }
function heading(title, description = '', buttons = '') { return `<div class="section-head"><div><h1>${esc(title)}</h1>${description ? `<p>${esc(description)}</p>` : ''}</div><div class="toolbar">${buttons}</div></div>`; }
function bar(percent) { return `<div class="bar" title="${pct(percent)}%"><i style="width:${pct(percent)}%"></i></div>`; }
function tag(text, cls = '') { return `<span class="tag ${cls}">${esc(text)}</span>`; }
function inputUpgradeFields() {
  return `${field('name','Upgrade name','', 'required placeholder="Reinforced matrix"')}${ni('hp',null,{label:'System HP',placeholder:'0',fallback:0})}${ni('repair',null,{label:'Repair',placeholder:'0',fallback:0})}${ni('ac',null,{label:'AC',placeholder:'0',fallback:0})}${ni('speed',null,{label:'Speed',placeholder:'0',fallback:0})}${ni('toHit',null,{label:'To Hit',placeholder:'0',fallback:0})}${ni('damage',null,{label:'Damage',placeholder:'0',fallback:0})}${ni('magazine',null,{label:'Magazine',placeholder:'0',fallback:0})}${ni('reserve',null,{label:'Reserve',placeholder:'0',fallback:0})}${ni('shield',null,{label:'Shield',placeholder:'0',fallback:0})}`;
}
function upgradeTags(u) {
  const keys = [['hp','HP'],['repair','Repair'],['ac','AC'],['speed','Speed'],['toHit','To Hit'],['damage','Damage'],['magazine','Mag'],['reserve','Reserve'],['shield','Shield']];
  return keys.filter(([k]) => Number(u[k])).map(([k,l]) => tag(`${l} ${signed(u[k])}`, 'cyan')).join('') || tag('No numeric bonus');
}
function upgradeList(list = [], scope, targetId) {
  if (!list.length) return '<span class="muted">No installed upgrades.</span>';
  return list.map(u => `<div class="upgrade-row row"><strong>${esc(u.name)}</strong>${upgradeTags(u)}<button class="danger small" data-remove-upgrade data-scope="${scope}" data-target="${esc(targetId || '')}" data-id="${esc(u.id)}">Delete upgrade</button></div>`).join('');
}

$('#create-form').addEventListener('submit', async e => {
  e.preventDefault(); $('#login-error').textContent = '';
  try { const r = await emit('room:create', formData(e.currentTarget)); enterRoom(r); }
  catch (error) { $('#login-error').textContent = error.message; }
});
$('#join-form').addEventListener('submit', async e => {
  e.preventDefault(); $('#login-error').textContent = '';
  try { const r = await emit('room:join', formData(e.currentTarget)); enterRoom(r); }
  catch (error) { $('#login-error').textContent = error.message; }
});
function enterRoom(r) {
  localStorage.setItem('spelljammer-session', JSON.stringify({ code: r.code, name: r.player.name, role: r.player.role, ...(r.dmKey ? { dmKey:r.dmKey } : {}) }));
  $('#login').classList.add('hidden'); $('#console').classList.remove('hidden');
  $('#room-code').textContent = r.code; $('#player-label').textContent = `${r.player.name} · ${r.player.role}`;
}
socket.on('connect', () => $('#connection-dot')?.classList.remove('offline'));
socket.on('disconnect', () => $('#connection-dot')?.classList.add('offline'));
socket.on('room:state', payload => { model = payload; render(); });

function tabSet(role) {
  if (role === 'DM') return [['overview','Ship Overview'],['workshop','DM Workshop'],['enemies','Enemies'],['presets','Enemy Presets'],['library','Upgrade Library'],['combat','Combat Tracker'],['save','Save & Logs']];
  const own = { Captain:['bridge','Bridge'], Pilot:['pilot','Helm'], Engineer:['engineer','Engineering'], Gunner:['gunner','Gunnery'], Lookout:['lookout','Lookout'], Crew:['crew','Crew'] }[role] || ['crew','Crew'];
  return [['overview','Ship Overview'], own];
}
function render() {
  if (!model) return;
  const { state, player } = model; $('#ship-title').textContent = state.ship.name; $('#player-label').textContent = `${player.name} · ${player.role}`;
  const tabs = tabSet(player.role); if (!tabs.some(([id]) => id === activeTab)) activeTab = tabs[0][0];
  $('#tabs').innerHTML = tabs.map(([id,label]) => `<button class="${id===activeTab?'active':''}" data-tab="${id}">${esc(label)}</button>`).join('');
  $('#status-strip').innerHTML = statusStrip(state.ship);
  const renderers = { overview:renderOverview, workshop:renderWorkshop, enemies:renderEnemies, presets:renderPresets, library:renderLibrary, combat:renderCombat, save:renderSave, bridge:renderBridge, pilot:renderPilot, engineer:renderEngineer, gunner:renderGunner, lookout:renderLookout, crew:renderCrew };
  $('#content').innerHTML = (renderers[activeTab] || renderOverview)(state, player);
  bindCurrent();
}
function statusStrip(ship) {
  return [
    ['Alert', `<span class="alert-${ship.alert}">${ship.alert}</span>`], ['Hull', `${ship.hull.current} / ${ship.hull.max}`],
    ['Shields', `${ship.shields.current} / ${ship.shields.max}`], ['AC', ship.ac.total], ['Heading', ship.heading], ['Speed', `${ship.speed} / ${ship.maxAllowedSpeed}`]
  ].map(([l,v]) => `<div class="status-item"><span>${l}</span><b>${v}</b></div>`).join('');
}
function systemRows(systems, dm = false) {
  return systems.map(s => `<div class="system-row"><div><strong>${esc(s.name)}</strong><small class="muted"> ${dm ? `${s.currentHp}/${s.effectiveMaxHp ?? s.maxHp} HP` : s.status}</small></div><div>${bar(s.integrity)}<small>${s.integrity}% integrity</small></div>${dm ? `<div class="row">${tag(`Base AC ${signed(s.baseAc||0)}`)}${(s.upgrades||[]).length?tag(`${s.upgrades.length} upgrades`):''}</div>`:''}</div>`).join('');
}
function weaponRows(ship, interactive = false) {
  return ship.weapons.map(w => `<div class="weapon-row"><div class="weapon-name"><strong>${esc(w.name)}</strong><small>${esc(w.mount)} · ${esc(w.range)}</small></div><div class="stat"><span>Damage</span><b>${esc(w.effectiveDamage)}</b></div><div class="stat"><span>To Hit</span><b>${signed(w.effectiveToHit.total)}</b></div><div class="stat"><span>Magazine</span><b>${w.magazine}/${w.magazineMax}</b></div><div class="stat"><span>Reserve</span><b>${w.reserve}/${w.reserveMax}</b></div>${interactive?`<button class="small" data-reload="${w.id}">Reload</button>`:''}</div>`).join('');
}
function renderOverview(state, player) {
  return `${heading(state.ship.name,'Live ship status shared with every station')}
  <div class="metric-grid"><div class="metric"><span>Total AC</span><strong>${state.ship.ac.total}</strong><small>Hull ${state.ship.ac.hull} + Shield ${state.ship.ac.shield} + Upgrades ${state.ship.ac.shipUpgrades} + Evasion ${state.ship.ac.evasion}</small></div><div class="metric"><span>Weapon modifier</span><strong>${signed(state.ship.pilotHitModifier)}</strong><small>Current helm effect</small></div><div class="metric"><span>Repair supplies</span><strong>${state.ship.repairSupplies}</strong></div><div class="metric"><span>Contacts</span><strong>${state.enemies.length}</strong></div></div>
  <div class="grid two" style="margin-top:14px"><section class="panel"><h2>Ship systems</h2><div class="stack">${systemRows(state.ship.systems, player.role==='DM')}</div></section><section class="panel"><h2>Weapons</h2><div class="weapons">${weaponRows(state.ship)}</div></section></div>
  <section class="panel" style="margin-top:14px"><h2>Orders for your station</h2><div class="stack">${state.orders.length?state.orders.slice().reverse().map(o=>`<div class="order"><b>${esc(o.to)}</b> · ${esc(o.text)}<small class="muted"> — ${esc(o.from)}</small></div>`).join(''):'<p class="muted">No current orders.</p>'}</div></section>`;
}
function renderWorkshop(state) {
  const s = state.ship;
  return `${heading('DM Workshop','Edit the player ship, systems, weapons, ammunition, and installed upgrades')}
  <section class="panel"><h2>Player ship</h2><form id="ship-form" class="inline-form">${field('name','Ship name',s.name,'required')}${ni('shieldCurrent',s.shields.current,{label:'Shield current',min:0,max:s.shields.max,fallback:0})}${ni('shieldMax',s.shields.max,{label:'Shield max',min:0,fallback:1})}${ni('supplies',s.repairSupplies,{label:'Repair supplies',min:0,fallback:0})}${ni('maxSpeed',s.maxSpeed,{label:'Base max speed',min:0,fallback:8})}<button class="primary" type="submit">Save ship</button></form><form id="damage-player-form" class="inline-form subtle" style="margin-top:10px">${ni('amount',null,{label:'Incoming damage',placeholder:'Enter damage',min:0,fallback:0})}<button class="danger">Apply random-system damage</button></form></section>
  <section class="panel" style="margin-top:14px"><div class="section-head"><div><h2>Systems</h2><p>Exact HP is DM-only; crew receives percentages.</p></div></div><div class="stack">${s.systems.map(sys=>`<div class="system-row"><form class="inline-form grow system-edit" data-id="${sys.id}">${field('name','Name',sys.name,'required')}${ni('currentHp',sys.currentHp,{label:'Current HP',min:0,fallback:0})}${ni('maxHp',sys.maxHp,{label:'Base max HP',min:1,fallback:1})}${ni('baseAc',sys.baseAc,{label:'Base AC',fallback:0})}${ni('repairPerSupply',sys.repairPerSupply,{label:'Repair / supply',min:1,fallback:10})}<button>Save</button></form><button class="danger small" data-remove-system="${sys.id}">Remove</button><div class="grow">${upgradeList(sys.upgrades,'system',sys.id)}</div></div>`).join('')}</div><hr><form id="add-system-form" class="inline-form">${field('name','New system','', 'required placeholder="Life Support"')}${ni('maxHp',null,{label:'Max HP',placeholder:'10',min:1,fallback:10})}${ni('baseAc',null,{label:'Base AC',placeholder:'0',fallback:0})}<button class="primary">Add system</button></form></section>
  <section class="panel" style="margin-top:14px"><h2>Player weapons</h2><div class="stack">${s.weapons.map(w=>`<div class="weapon-row"><form class="inline-form grow player-weapon-edit" data-id="${w.id}">${field('name','Weapon',w.name,'required')}${field('damage','Damage dice',w.damage,'required pattern="\\d+d\\d+([+-]\\d+)?"')}${field('mount','Mount',w.mount,'list="mounts"')}${field('range','Range',w.range)}${ni('toHit',w.toHit,{label:'Base +To Hit',fallback:0})}${ni('magazine',w.magazine,{label:'Loaded',min:0,fallback:0})}${ni('magazineMax',w.magazineMax,{label:'Magazine max',min:1,fallback:1})}${ni('reserve',w.reserve,{label:'Reserve',min:0,fallback:0})}${ni('reserveMax',w.reserveMax,{label:'Reserve max',min:0,fallback:0})}<button>Save</button></form><button class="danger small" data-remove-player-weapon="${w.id}">Remove</button><div class="grow">${upgradeList(w.upgrades,'weapon',w.id)}</div></div>`).join('')}</div><hr><form id="add-player-weapon-form" class="inline-form">${field('name','Weapon name','', 'required placeholder="Arcane Cannon"')}${field('damage','Damage dice','', 'required placeholder="3d10+2" pattern="\\d+d\\d+([+-]\\d+)?"')}${field('mount','Mount','Front','list="mounts"')}${field('range','Range','Medium')}${ni('toHit',null,{label:'Base +To Hit',placeholder:'0',fallback:0})}${ni('magazineMax',null,{label:'Magazine',placeholder:'4',min:1,fallback:4})}${ni('reserveMax',null,{label:'Reserve',placeholder:'12',min:0,fallback:12})}<button class="primary">Add weapon</button></form><datalist id="mounts"><option>Front</option><option>Port</option><option>Starboard</option><option>Aft</option></datalist></section>
  <section class="panel" style="margin-top:14px"><h2>Install upgrade</h2><form id="install-upgrade-form" class="inline-form"><label>Scope<select name="scope"><option value="ship">Ship-wide</option><option value="system">System</option><option value="weapon">Weapon</option></select></label><label>Target<select name="targetId"><option value="">Ship-wide</option>${s.systems.map(x=>`<option value="${x.id}">System: ${esc(x.name)}</option>`).join('')}${s.weapons.map(x=>`<option value="${x.id}">Weapon: ${esc(x.name)}</option>`).join('')}</select></label>${inputUpgradeFields()}<button class="primary">Install</button></form><h3>Ship-wide upgrades</h3>${upgradeList(s.upgrades,'ship','')}</section>`;
}
function enemyWeaponLine(w) { return `<div class="enemy-line"><strong>${esc(w.name)}</strong>${tag(w.damage)}${tag(`${signed(w.effectiveToHit ?? w.toHit)} To Hit`,'cyan')}${tag(w.mount)}${tag(w.range)}</div>`; }
function enemySystemLine(s) { return `<div class="enemy-line"><strong>${esc(s.name)}</strong>${tag(`${s.currentHp}/${s.effectiveMaxHp ?? s.maxHp} HP`)}${tag(`${s.integrity ?? Math.round(s.currentHp/s.maxHp*100)}%`)}${Number(s.baseAc)?tag(`${signed(s.baseAc)} AC`,'cyan'):''}</div>`; }
function renderEnemies(state) {
  return `${heading('Encounter Enemies','Manage ships in the encounter and control what the Lookout can see')}
  <section class="panel"><h2>Add enemy ship</h2><form id="add-enemy-form" class="inline-form">${field('name','Name','', 'required placeholder="Scro Warship"')}${ni('ac',null,{label:'AC',placeholder:'15',fallback:15,min:0})}${ni('shieldMax',null,{label:'Shields',placeholder:'20',fallback:20,min:0})}${ni('hullMax',null,{label:'Hull system HP',placeholder:'60',fallback:60,min:1})}${field('range','Range','Long')}${field('threat','Threat','Dangerous')}<button class="primary">Add enemy</button></form></section>
  <div class="stack" style="margin-top:14px">${state.enemies.length?state.enemies.map(e=>`<section class="panel enemy-card"><div class="section-head"><div><h2>${esc(e.name)}</h2><p>${esc(e.range)} range · ${esc(e.threat)}</p></div><div class="toolbar"><button data-save-preset="${e.id}">Save as preset</button><button class="danger" data-remove-enemy="${e.id}">Remove</button></div></div>
  <form class="inline-form enemy-edit" data-id="${e.id}">${field('name','Name',e.name,'required')}${ni('ac',e.ac,{label:'AC',min:0,fallback:0})}${ni('shieldCurrent',e.shields.current,{label:'Shield current',min:0,fallback:0})}${ni('shieldMax',e.shields.max,{label:'Shield max',min:0,fallback:0})}${field('range','Range',e.range)}${field('threat','Threat',e.threat)}<button>Save enemy</button></form>
  <div class="row subtle"><b>Lookout disclosure:</b>${['hull','shields','ac','weapons'].map(k=>`<label class="tag"><input type="checkbox" data-reveal="${k}" data-enemy="${e.id}" ${e.reveal[k]?'checked':''}> ${k}</label>`).join('')}</div>
  <h3>Systems — compact lines</h3><div class="enemy-lines">${e.systems.map(s=>`<div class="enemy-line"><form class="inline-form grow enemy-system-edit" data-enemy="${e.id}" data-id="${s.id}">${field('name','System',s.name,'required')}${ni('currentHp',s.currentHp,{label:'Current HP',min:0,fallback:0})}${ni('maxHp',s.maxHp,{label:'Max HP',min:1,fallback:1})}${ni('baseAc',s.baseAc,{label:'AC contribution',fallback:0})}<label class="tag"><input type="checkbox" data-reveal="system" data-enemy="${e.id}" data-system="${s.id}" ${e.reveal.systems[s.id]?'checked':''}> Lookout</label><button>Save</button></form><button class="danger small" data-remove-enemy-system="${s.id}" data-enemy="${e.id}">Remove</button></div>`).join('')}</div>
  <form class="inline-form add-enemy-system" data-enemy="${e.id}">${field('name','New system','', 'required placeholder="Propulsion"')}${ni('maxHp',null,{label:'Max HP',placeholder:'20',min:1,fallback:20})}${ni('baseAc',null,{label:'AC',placeholder:'0',fallback:0})}<button>Add system</button></form>
  <h3>Weapons — each has its own +To Hit</h3><div class="enemy-lines">${e.weapons.map(w=>`<div class="enemy-line"><form class="inline-form grow enemy-weapon-edit" data-enemy="${e.id}" data-id="${w.id}">${field('name','Weapon',w.name,'required')}${field('damage','Damage',w.damage,'required pattern="\\d+d\\d+([+-]\\d+)?"')}${ni('toHit',w.toHit,{label:'+To Hit',fallback:0})}${field('mount','Mount',w.mount)}${field('range','Range',w.range)}<button>Save</button></form><button class="danger small" data-remove-enemy-weapon="${w.id}" data-enemy="${e.id}">Remove</button></div>`).join('')}</div>
  <form class="inline-form add-enemy-weapon" data-enemy="${e.id}">${field('name','New weapon','', 'required placeholder="Heavy Ballista"')}${field('damage','Damage','', 'required placeholder="3d10" pattern="\\d+d\\d+([+-]\\d+)?"')}${ni('toHit',null,{label:'+To Hit',placeholder:'0',fallback:0})}${field('mount','Mount','Front')}${field('range','Range','Medium')}<button>Add weapon</button></form>
  <form class="inline-form damage-enemy-form" data-enemy="${e.id}">${ni('amount',null,{label:'Apply damage',placeholder:'0',min:0,fallback:0})}<button class="danger">Damage random system</button></form></section>`).join(''):'<section class="panel muted">No enemy ships in the encounter.</section>'}</div>`;
}
function renderPresets(state) {
  return `${heading('Enemy Presets','Compact horizontal ship lines replace the previous bulky columns')}
  <div class="stack">${state.enemyPresets.length?state.enemyPresets.map(p=>`<section class="preset-line"><div><h3>${esc(p.name)}</h3><div class="row">${tag(`AC ${p.ac}`)}${tag(`Shields ${p.shields.max}`)}${tag(p.range)}${tag(p.threat)}</div></div><div class="preset-details"><b>Systems</b>${p.systems.map(enemySystemLine).join('')}<b>Weapons</b>${p.weapons.map(enemyWeaponLine).join('')}</div><div class="toolbar"><button class="primary" data-spawn-preset="${p.id}">Add to encounter</button><button class="danger" data-delete-preset="${p.id}">Delete</button></div></section>`).join(''):'<section class="panel muted">Save an encounter enemy as a reusable preset.</section>'}</div>`;
}
function renderLibrary(state) {
  return `${heading('Upgrade Library','Save reusable ship, system, and weapon upgrade presets')}
  <section class="panel"><h2>Create upgrade preset</h2><form id="library-form" class="inline-form"><label>Preset type<select name="scope"><option value="weapon">Weapon</option><option value="system">System</option><option value="ship">Ship-wide</option></select></label>${inputUpgradeFields()}<button class="primary">Save preset</button></form></section>
  <div class="stack" style="margin-top:14px">${state.upgradeLibrary.length?state.upgradeLibrary.map(u=>`<div class="panel"><div class="section-head"><div><h3>${esc(u.name)}</h3><div class="row">${tag(u.scope)}${upgradeTags(u)}</div></div><button class="danger small" data-library-delete="${u.id}">Delete preset</button></div><form class="inline-form library-apply" data-id="${u.id}"><label>Install on<select name="targetId">${u.scope==='ship'?'<option value="">Player ship</option>':u.scope==='system'?state.ship.systems.map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join(''):state.ship.weapons.map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label><button class="primary">Install copy</button></form></div>`).join(''):'<section class="panel muted">No saved upgrade presets.</section>'}</div>`;
}
function renderCombat(state) {
  const c = state.combat;
  const rollSummary = c.lastEnemyRoll?.rolls?.length ? c.lastEnemyRoll.rolls.map(r=>`${esc(r.name)}: <b>${r.total}</b>`).join(' · ') : 'No enemy initiatives rolled yet.';
  return `${heading('DM Combat Tracker','Enemy ships are synchronized automatically. Roll all enemy initiatives with one button.',`<button class="primary" id="roll-enemy-initiative">🎲 Roll all enemy initiatives</button>${c.playerAdded?'<button id="remove-player-combat">Remove player ship</button>':'<button id="add-player-combat">Add player ship</button>'}<button id="next-turn">Next turn</button><button class="danger" id="reset-combat">Reset</button>`)}
  <div class="role-banner"><b>Round ${c.round}</b> · ${rollSummary}<div class="numeric-hint">Initiative inputs stay blank until set. Focus any numeric field to select its value for immediate replacement.</div></div>
  <div class="combat-list">${c.rows.length?c.rows.map(row=>`<article class="combatant ${row.kind==='player'?'player':''} ${c.activeId===row.id?'active':''}"><div class="combat-head"><label class="initiative">INIT${ni('initiative',row.initiative,{placeholder:'—',allowBlank:true,fallback:0,attrs:`data-combat-initiative="${row.id}"`})}</label><div><h2>${esc(row.name)}</h2><div class="row">${tag(row.kind==='player'?'PLAYER SHIP':'ENEMY',row.kind==='player'?'cyan':'red')}${tag(row.range||'—')}${tag(row.threat||'—')}</div></div><div class="toolbar"><button data-active-combat="${row.id}">Set active</button></div></div><div class="combat-stats">${tag(`Hull ${row.hull.current}/${row.hull.max}`)}${tag(`Shields ${row.shields.current}/${row.shields.max}`)}${tag(`AC ${row.kind==='player'?row.ac.total:row.ac}`,'cyan')}</div><div class="combat-columns"><div><h3>Systems</h3><div class="enemy-lines">${row.systems.map(enemySystemLine).join('')}</div></div><div><h3>Weapons</h3><div class="enemy-lines">${row.weapons.map(w=>`<div class="enemy-line"><strong>${esc(w.name)}</strong>${tag(w.effectiveDamage||w.damage)}${tag(`${signed(typeof w.effectiveToHit==='object'?w.effectiveToHit.total:w.effectiveToHit)} To Hit`,'cyan')}${tag(w.mount)}${w.magazine!=null?tag(`${w.magazine}/${w.magazineMax} loaded`):''}</div>`).join('')||'<span class="muted">No weapons.</span>'}</div></div></div></article>`).join(''):'<section class="panel muted">Add enemies to the encounter, or add the player ship.</section>'}</div>`;
}
function renderSave(state) {
  return `${heading('Save, Import & Activity','Campaign saves include enemies, presets, upgrades, combat tracker, and full ship state')}
  <section class="panel"><div class="toolbar"><button class="primary" id="export-save">Download campaign save</button><label class="tag">Import JSON<input id="import-save" type="file" accept="application/json" hidden></label></div></section><section class="panel" style="margin-top:14px"><h2>DM Activity Log</h2><div class="log">${state.log.slice().reverse().map(x=>`<div><b>${new Date(x.at).toLocaleTimeString()}</b> ${esc(x.message)}</div>`).join('')||'<p class="muted">No activity yet.</p>'}</div></section>`;
}
function renderBridge(state) {
  return `${heading('Bridge','Issue private or ship-wide orders to the crew')}<section class="panel"><form id="order-form" class="inline-form"><label>Recipient<select name="to"><option>All</option><option>Pilot</option><option>Engineer</option><option>Gunner</option><option>Lookout</option><option>Crew</option></select></label>${field('text','Order','', 'required placeholder="Bring us about to port"')}<button class="primary">Issue order</button></form></section><section class="panel" style="margin-top:14px"><h2>Enemy contacts</h2>${state.enemies.map(e=>`<div class="enemy-line"><strong>${esc(e.name)}</strong>${tag(e.condition)}${tag(e.range)}${tag(e.threat)}</div>`).join('')||'<p class="muted">No contacts.</p>'}</section>`;
}
function renderPilot(state) {
  const s=state.ship; return `${heading('Helm','Heading, speed, and maneuver change weapon accuracy and Evasion AC')}<section class="panel"><form id="pilot-form" class="inline-form"><label>Heading<select name="heading">${['N','NE','E','SE','S','SW','W','NW'].map(x=>`<option ${x===s.heading?'selected':''}>${x}</option>`).join('')}</select></label><label>Speed<select name="speed">${Array.from({length:s.maxAllowedSpeed+1},(_,i)=>`<option ${i===s.speed?'selected':''}>${i}</option>`).join('')}</select></label><label>Maneuver<select name="maneuver">${['Hold Course','Standard Turn','Hard Turn','Evasive Action','Ram'].map(x=>`<option ${x===s.maneuver?'selected':''}>${x}</option>`).join('')}</select></label><button class="primary">Set helm</button></form><div class="metric-grid" style="margin-top:14px"><div class="metric"><span>Weapon modifier</span><strong>${signed(s.pilotHitModifier)}</strong></div><div class="metric"><span>Evasion AC</span><strong>${signed(s.ac.evasion)}</strong></div><div class="metric"><span>Allowed speed</span><strong>0–${s.maxAllowedSpeed}</strong></div></div></section>`;
}
function renderEngineer(state) {
  return `${heading('Engineering','Repair systems with exact effects while crew sees integrity percentages')}<div class="role-banner">Repair supplies: <b>${state.ship.repairSupplies}</b></div><div class="stack">${state.ship.systems.map(s=>`<section class="panel"><div class="section-head"><div><h2>${esc(s.name)}</h2><p>${s.integrity}% · ${esc(s.status)}</p></div><button data-repair-system="${s.id}" ${s.integrity>=100||state.ship.repairSupplies<1?'disabled':''}>Repair system</button></div>${bar(s.integrity)}</section>`).join('')}</div><button class="primary" id="repair-hull" style="margin-top:14px">Repair hull · 1 supply → 10 HP</button>`;
}
function renderGunner(state) {
  return `${heading('Gunnery','Weapon +To Hit includes base weapon, upgrades, Weapon Controls, and Pilot modifiers')}<div class="stack">${state.ship.weapons.map(w=>`<section class="panel"><div class="section-head"><div><h2>${esc(w.name)}</h2><p>${esc(w.mount)} · ${esc(w.range)}</p></div><div class="row">${tag(`Damage ${w.effectiveDamage}`)}${tag(`To Hit ${signed(w.effectiveToHit.total)}`,'cyan')}${tag(`Ammo ${w.magazine}/${w.magazineMax}`)}${tag(`Reserve ${w.reserve}/${w.reserveMax}`)}</div></div><form class="inline-form fire-form" data-weapon="${w.id}"><label>Target<select name="enemyId" required>${state.enemies.map(e=>`<option value="${e.id}">${esc(e.name)} · ${esc(e.condition)}</option>`).join('')}</select></label>${ni('damage',null,{label:'Damage dealt',placeholder:'Enter rolled damage',min:0,fallback:0})}<button class="danger" ${!state.enemies.length||w.magazine<=0||w.effectiveDamage==='Cannot fire'?'disabled':''}>Fire</button><button type="button" data-reload="${w.id}" ${w.magazine>=w.magazineMax||w.reserve<=0?'disabled':''}>Reload</button></form><details><summary>To Hit breakdown</summary><div class="row">${Object.entries(w.effectiveToHit).filter(([k])=>k!=='total').map(([k,v])=>tag(`${k}: ${signed(v)}`)).join('')}</div></details></section>`).join('')}</div>`;
}
function renderLookout(state) {
  return `${heading('Lookout','Only intelligence disclosed by the DM is shown; undisclosed values remain server-filtered')}<div class="stack">${state.enemies.length?state.enemies.map(e=>`<section class="panel enemy-card"><h2>${esc(e.name)}</h2><div class="row">${tag(e.condition)}${tag(e.range)}${tag(e.threat)}${e.hullPercent==null?'<span class="classified">HULL CLASSIFIED</span>':tag(`Hull ${e.hullPercent}%`)}${e.shieldPercent==null?'<span class="classified">SHIELDS CLASSIFIED</span>':tag(`Shields ${e.shieldPercent}%`)}${e.ac==null?'<span class="classified">AC CLASSIFIED</span>':tag(`AC ${e.ac}`)}</div><h3>Systems</h3><div class="enemy-lines">${e.systems.map(s=>`<div class="enemy-line"><strong>${esc(s.name)}</strong>${s.percent==null?'<span class="classified">CLASSIFIED</span>':`${bar(s.percent)} ${s.percent}%`}</div>`).join('')}</div><h3>Weapons</h3>${e.weapons?e.weapons.map(w=>`<div class="enemy-line"><strong>${esc(w.name)}</strong>${tag(w.damage)}${tag(`${signed(w.toHit)} To Hit`,'cyan')}${tag(w.mount)}</div>`).join(''):'<span class="classified">CLASSIFIED</span>'}</section>`).join(''):'<section class="panel muted">No enemy contacts.</section>'}</div>`;
}
function renderCrew(state) { return `${heading('Crew Station','Monitor the ship and follow Bridge orders')}<section class="panel"><h2>Systems</h2>${systemRows(state.ship.systems)}</section>`; }

function bindCurrent() {
  $$('[data-tab]').forEach(b=>b.onclick=()=>{activeTab=b.dataset.tab;render();});
  $$('[data-remove-upgrade]').forEach(b=>b.onclick=()=>confirm('Delete this installed upgrade?')&&act('dm:removeUpgrade',{scope:b.dataset.scope,targetId:b.dataset.target,upgradeId:b.dataset.id}));
  bindForm('#ship-form','dm:setShip',d=>d);
  bindForm('#damage-player-form','dm:damagePlayer',d=>({amount:val(d.amount)}));
  $$('.system-edit').forEach(f=>f.onsubmit=e=>submit(e,'dm:updateSystem',d=>({systemId:f.dataset.id,...d,currentHp:val(d.currentHp),maxHp:val(d.maxHp,1),baseAc:val(d.baseAc),repairPerSupply:val(d.repairPerSupply,10)})));
  bindForm('#add-system-form','dm:addSystem',d=>({...d,maxHp:val(d.maxHp,10),baseAc:val(d.baseAc)}));
  $$('[data-remove-system]').forEach(b=>b.onclick=()=>confirm('Remove this system?')&&act('dm:removeSystem',{systemId:b.dataset.removeSystem}));
  $$('.player-weapon-edit').forEach(f=>f.onsubmit=e=>submit(e,'dm:updatePlayerWeapon',d=>({weaponId:f.dataset.id,weapon:{...d,toHit:val(d.toHit),magazine:val(d.magazine),magazineMax:val(d.magazineMax,1),reserve:val(d.reserve),reserveMax:val(d.reserveMax)}})));
  bindForm('#add-player-weapon-form','dm:addPlayerWeapon',d=>({weapon:{...d,toHit:val(d.toHit),magazineMax:val(d.magazineMax,4),magazine:val(d.magazineMax,4),reserveMax:val(d.reserveMax,12),reserve:val(d.reserveMax,12)}}));
  $$('[data-remove-player-weapon]').forEach(b=>b.onclick=()=>confirm('Remove this weapon?')&&act('dm:removePlayerWeapon',{weaponId:b.dataset.removePlayerWeapon}));
  bindForm('#install-upgrade-form','dm:addUpgrade',d=>({scope:d.scope,targetId:d.targetId,upgrade:upgradeData(d)}));
  bindForm('#add-enemy-form','dm:addEnemy',d=>({enemy:{name:d.name,ac:val(d.ac,15),shields:{current:val(d.shieldMax,20),max:val(d.shieldMax,20)},systems:[{name:'Hull Structure',key:'hull',currentHp:val(d.hullMax,60),maxHp:val(d.hullMax,60)},{name:'Helm',key:'helm',currentHp:20,maxHp:20},{name:'Weapon Controls',key:'weapons',currentHp:20,maxHp:20}],weapons:[],range:d.range,threat:d.threat}}));
  $$('.enemy-edit').forEach(f=>f.onsubmit=e=>submit(e,'dm:updateEnemy',d=>({enemyId:f.dataset.id,enemy:{name:d.name,ac:val(d.ac),shields:{current:val(d.shieldCurrent),max:val(d.shieldMax)},range:d.range,threat:d.threat}})));
  $$('[data-remove-enemy]').forEach(b=>b.onclick=()=>confirm('Remove enemy from encounter?')&&act('dm:removeEnemy',{enemyId:b.dataset.removeEnemy}));
  $$('[data-save-preset]').forEach(b=>b.onclick=()=>{const name=prompt('Preset name:');if(name)act('dm:savePreset',{enemyId:b.dataset.savePreset,name});});
  $$('[data-reveal]').forEach(c=>c.onchange=()=>act('dm:reveal',{enemyId:c.dataset.enemy,field:c.dataset.reveal,systemId:c.dataset.system,value:c.checked},true));
  $$('.enemy-system-edit').forEach(f=>f.onsubmit=e=>submit(e,'dm:updateEnemySystem',d=>({enemyId:f.dataset.enemy,systemId:f.dataset.id,system:{name:d.name,currentHp:val(d.currentHp),maxHp:val(d.maxHp,1),baseAc:val(d.baseAc)}})));
  $$('.add-enemy-system').forEach(f=>f.onsubmit=e=>submit(e,'dm:addEnemySystem',d=>({enemyId:f.dataset.enemy,system:{name:d.name,maxHp:val(d.maxHp,20),baseAc:val(d.baseAc)}})));
  $$('[data-remove-enemy-system]').forEach(b=>b.onclick=()=>confirm('Remove enemy system?')&&act('dm:removeEnemySystem',{enemyId:b.dataset.enemy,systemId:b.dataset.removeEnemySystem}));
  $$('.enemy-weapon-edit').forEach(f=>f.onsubmit=e=>submit(e,'dm:updateEnemyWeapon',d=>({enemyId:f.dataset.enemy,weaponId:f.dataset.id,weapon:{...d,toHit:val(d.toHit)}})));
  $$('.add-enemy-weapon').forEach(f=>f.onsubmit=e=>submit(e,'dm:addEnemyWeapon',d=>({enemyId:f.dataset.enemy,weapon:{...d,toHit:val(d.toHit)}})));
  $$('[data-remove-enemy-weapon]').forEach(b=>b.onclick=()=>confirm('Remove enemy weapon?')&&act('dm:removeEnemyWeapon',{enemyId:b.dataset.enemy,weaponId:b.dataset.removeEnemyWeapon}));
  $$('.damage-enemy-form').forEach(f=>f.onsubmit=e=>submit(e,'dm:damageEnemy',d=>({enemyId:f.dataset.enemy,amount:val(d.amount)})));
  $$('[data-spawn-preset]').forEach(b=>b.onclick=()=>act('dm:spawnPreset',{presetId:b.dataset.spawnPreset}));
  $$('[data-delete-preset]').forEach(b=>b.onclick=()=>confirm('Delete preset? Existing encounter ships are unaffected.')&&act('dm:deletePreset',{presetId:b.dataset.deletePreset}));
  bindForm('#library-form','dm:librarySave',d=>({scope:d.scope,upgrade:upgradeData(d)}));
  $$('[data-library-delete]').forEach(b=>b.onclick=()=>confirm('Delete upgrade preset? Installed copies remain.')&&act('dm:libraryDelete',{upgradeId:b.dataset.libraryDelete}));
  $$('.library-apply').forEach(f=>f.onsubmit=e=>submit(e,'dm:libraryApply',d=>({upgradeId:f.dataset.id,targetId:d.targetId})));
  $('#roll-enemy-initiative')?.addEventListener('click',()=>act('combat:rollEnemyInitiatives'));
  $('#add-player-combat')?.addEventListener('click',()=>act('combat:addPlayer'));
  $('#remove-player-combat')?.addEventListener('click',()=>act('combat:removePlayer'));
  $('#next-turn')?.addEventListener('click',()=>act('combat:next'));
  $('#reset-combat')?.addEventListener('click',()=>confirm('Reset combat round, initiatives, and player tracker entry?')&&act('combat:reset'));
  $$('[data-combat-initiative]').forEach(i=>i.onchange=()=>act('combat:setInitiative',{id:i.dataset.combatInitiative,value:i.value},true));
  $$('[data-active-combat]').forEach(b=>b.onclick=()=>act('combat:setActive',{id:b.dataset.activeCombat}));
  bindForm('#order-form','captain:order',d=>d); bindForm('#pilot-form','pilot:set',d=>({...d,speed:val(d.speed)}));
  $$('[data-repair-system]').forEach(b=>b.onclick=()=>act('engineer:repairSystem',{systemId:b.dataset.repairSystem}));
  $('#repair-hull')?.addEventListener('click',()=>act('engineer:repairHull'));
  $$('[data-reload]').forEach(b=>b.onclick=()=>act('gunner:reload',{weaponId:b.dataset.reload}));
  $$('.fire-form').forEach(f=>f.onsubmit=e=>submit(e,'gunner:fire',d=>({weaponId:f.dataset.weapon,enemyId:d.enemyId,damage:val(d.damage)})));
  $('#export-save')?.addEventListener('click',exportSave); $('#import-save')?.addEventListener('change',importSave);
}
function upgradeData(d) { return { name:d.name, hp:val(d.hp), repair:val(d.repair), ac:val(d.ac), speed:val(d.speed), toHit:val(d.toHit), damage:val(d.damage), magazine:val(d.magazine), reserve:val(d.reserve), shield:val(d.shield) }; }
function bindForm(selector, type, map) { const f=$(selector); if(f)f.onsubmit=e=>submit(e,type,map); }
async function submit(event, type, map) { event.preventDefault(); const form=event.currentTarget; if(!form.reportValidity())return; const data=formData(form); try{await act(type,map(data));}catch{} }
async function exportSave() { try { const r=await emit('room:export'); const blob=new Blob([JSON.stringify(r.state,null,2)],{type:'application/json'}); const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`spelljammer-${model.code}-${new Date().toISOString().slice(0,10)}.json`;a.click();URL.revokeObjectURL(a.href); } catch(e){toast(e.message,true);} }
async function importSave(event) { const file=event.target.files[0];if(!file)return;try{const state=JSON.parse(await file.text());await act('dm:import',{state});}catch(e){toast(`Import failed: ${e.message}`,true);} }

document.addEventListener('focusin', event => {
  if (event.target.matches('input[type="number"]')) {
    requestAnimationFrame(() => event.target.select());
  }
});
document.addEventListener('pointerdown', event => {
  if (event.target.matches('input[type="number"]') && document.activeElement === event.target) event.target.select();
});
document.addEventListener('focusout', event => {
  const input=event.target;if(!input.matches?.('input[type="number"]'))return;
  if(input.value==='' && input.dataset.allowBlank!=='true') input.value=input.dataset.default ?? '0';
  if(input.value!=='' && !input.checkValidity()) {
    const min=input.min===''?-Infinity:Number(input.min),max=input.max===''?Infinity:Number(input.max);
    input.value=String(Math.max(min,Math.min(max,val(input.value,val(input.dataset.default)))));
    toast('Numeric value was adjusted to its valid range.',true);
  }
}, true);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(()=>{});

try {
  const saved = JSON.parse(localStorage.getItem('spelljammer-session') || 'null');
  if (saved?.code && saved?.name && saved?.role) socket.emit('room:rejoin', saved, result => result.ok ? enterRoom(result) : localStorage.removeItem('spelljammer-session'));
} catch { localStorage.removeItem('spelljammer-session'); }
