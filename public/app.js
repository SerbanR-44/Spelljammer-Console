'use strict';

const $ = selector => document.querySelector(selector);
const lobby = $('#lobby');
const consoleView = $('#console');
const lobbyMessage = $('#lobby-message');
const appMessage = $('#app-message');
const networkPill = $('#network-pill');
const tabsEl = $('#tabs');
const contentEl = $('#tab-content');
const SESSION_KEY = 'spelljammerSessionV6141';
const LEGACY_SESSION_KEYS = ['spelljammerSessionV6131', 'spelljammerSessionV6120', 'spelljammerSessionV6111', 'spelljammerSessionV6103', 'spelljammerSessionV6102', 'spelljammerSessionV6100', 'spelljammerSessionV692', 'spelljammerSessionV691', 'spelljammerSessionV680', 'spelljammerSessionV670', 'spelljammerSessionV661', 'spelljammerSessionV641'];

let session = null;
let state = null;
let stream = null;
let activeTab = 'overview';
let requestInFlight = false;
let pilotDestinationSystem = null;
let pilotDestinationPlanet = null;
let pilotLastSystem = null;

const TAB_LABELS = {
  'atlas-dm': 'DM Universe Map', quests: 'Quests', overview: 'Ship', bridge: 'Bridge', pilot: 'Pilot', gunner: 'Gunner', engineer: 'Engineer', lookout: 'Lookout', 'drone-controller': 'Drone Controller', enemies: 'Enemies', drones: 'Drones', 'drone-presets': 'Drone Presets', combat: 'Combat Tracker', workshop: 'DM Workshop', library: 'Upgrade Library', templates: 'Enemy Presets', saves: 'Saves', log: 'Log'
};

const TAB_ICONS = { quests:'✦', overview:'◈', bridge:'⌁', pilot:'⌖', gunner:'⊹', engineer:'⬡', lookout:'◉', 'drone-controller':'◈', enemies:'◆', drones:'✣', 'drone-presets':'▤', combat:'⚔', workshop:'⚙', library:'◇', templates:'▦', saves:'⇩', log:'≡' };

const TAB_DESCRIPTIONS = {
  overview: 'Live ship status, crew presence, weapons, and your assigned orders.',
  bridge: 'Issue private orders and coordinate the crew.',
  pilot: 'Set helm controls, choose destinations, and control the shared Player Map.',
  gunner: 'Choose a target, check firing solutions, and operate the weapons.',
  engineer: 'Monitor system integrity and spend supplies on repairs.',
  lookout: 'Review only the Hull, Shields, AC, systems, and weapon names the DM has disclosed.',
  'drone-controller': 'Operate the allied drone assigned by the DM, fire its weapons, and reload from reserve ammunition.',
  enemies: 'Review vessels in the encounter and select a target.',
  drones: 'View the allied drones supporting the player crew, including HP, AC, and weapons.',
  'drone-presets': 'Save, deploy, and delete reusable allied-drone loadouts.',
  combat: 'DM-only initiative order and exact combatant details.',
  workshop: 'DM-only controls for ships, systems, weapons, ammunition, and upgrades.',
  library: 'Reusable system, weapon, and ship-wide upgrade presets.',
  templates: 'Reusable enemy ships with compact system and weapon rows.',
  saves: 'Download, restore, or reset the campaign state.',
  log: 'Recent synchronized actions from across the command room.'
};

const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
const signed = n => Number(n) >= 0 ? `+${Number(n)}` : String(Number(n));
const pct = n => Math.max(0, Math.min(100, Number(n) || 0));
const statusClass = value => /destroy|critical|heavy/i.test(value) ? 'bad' : /pristine|operational/i.test(value) ? 'good' : '';

function setNetwork(mode, label) {
  networkPill.className = `pill ${mode}`;
  networkPill.querySelector('b').textContent = label;
}

function showMessage(element, message, type = '') {
  element.textContent = message;
  element.className = `message ${type}`.trim();
  clearTimeout(element._timer);
  element._timer = setTimeout(() => element.classList.add('hidden'), type === 'error' ? 10000 : 5000);
}

function clearMessage(element) {
  element.className = 'message hidden';
  element.textContent = '';
}

async function api(path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeout || 12000);
  const headers = { ...(options.headers || {}) };
  if (session?.sessionId) headers['X-Session-ID'] = session.sessionId;
  if (options.body && typeof options.body !== 'string') {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }
  try {
    const response = await fetch(path, { ...options, headers, signal: controller.signal, cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('The server did not respond in time. Confirm it is running, then try again.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function healthCheck() {
  setNetwork('pending', 'Checking server…');
  try {
    const result = await api('/api/health', { timeout: 6000 });
    setNetwork('online', `Online · ${result.transport}`);
    return true;
  } catch (error) {
    setNetwork('offline', 'Server offline');
    showMessage(lobbyMessage, error.message, 'error');
    return false;
  }
}

function storeSession() {
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
  for (const key of LEGACY_SESSION_KEYS) localStorage.removeItem(key);
}

function enterConsole(newState) {
  state = newState;
  lobby.classList.add('hidden');
  consoleView.classList.remove('hidden');
  clearMessage(lobbyMessage);
  render();
  connectStream();
}

function leaveRoom(message = '') {
  if (stream) stream.close();
  stream = null;
  session = null;
  state = null;
  storeSession();
  consoleView.classList.add('hidden');
  lobby.classList.remove('hidden');
  if (message) showMessage(lobbyMessage, message, 'error');
  healthCheck();
}

function connectStream() {
  if (!session) return;
  if (stream) stream.close();
  setNetwork('pending', 'Connecting live sync…');
  stream = new EventSource(`/api/rooms/${encodeURIComponent(session.code)}/events?sessionId=${encodeURIComponent(session.sessionId)}`);
  stream.addEventListener('state', event => {
    state = JSON.parse(event.data);
    setNetwork('online', 'Live sync online');
    if (state.me.role === 'dm' && state.fullState) {
      localStorage.setItem(`spelljammerAutosave:${session.code}`, JSON.stringify({ savedAt: new Date().toISOString(), state: state.fullState }));
    }
    render();
  });
  stream.onerror = () => setNetwork('pending', 'Reconnecting live sync…');
}

function availableTabs(role) {
  const result = ['overview'];
  if(role==='dm')result.push('atlas-dm');
  if (['captain','dm'].includes(role)) result.push('bridge');
  if (['pilot','captain','dm'].includes(role)) result.push('pilot');
  if (['gunner','dm'].includes(role)) result.push('gunner');
  if (['engineer','dm'].includes(role)) result.push('engineer');
  if (['lookout','dm'].includes(role)) result.push('lookout');
  if (['drone_controller','dm'].includes(role)) result.push('drone-controller');
  result.push('enemies');
  result.push('drones');
  if (role === 'dm') result.push('combat','workshop','library','templates','drone-presets','saves');
  result.push('log');
  return result;
}

function render() {
  if (!state) return;
  $('#ship-title').textContent = state.ship.name;
  $('#room-code').textContent = state.room.code;
  $('#my-role').textContent = state.me.role.toUpperCase();
  $('#my-name').textContent = state.me.name;
  renderSummary();
  document.getElementById('ship-summary').style.display = activeTab === 'atlas-dm' ? 'none' : '';
  const tabKeys = availableTabs(state.me.role);
  if (!tabKeys.includes(activeTab)) activeTab = 'overview';
  tabsEl.innerHTML = tabKeys.map(key => `<button type="button" data-tab="${key}" class="${activeTab === key ? 'active' : ''}" aria-selected="${activeTab === key}"><span class="nav-icon" aria-hidden="true">${TAB_ICONS[key] || '•'}</span><span>${TAB_LABELS[key]}</span></button>`).join('');
  if (activeTab === 'atlas-dm' && document.getElementById('atlas-frame')) {
    document.getElementById('atlas-frame').contentWindow.postMessage({source:'spelljammer-console',type:'sync',navigation:state.ship.navigation,shipName:state.ship.name,role:state.me.role,atlas:state.atlas},location.origin);
    return;
  }
  contentEl.innerHTML = `<header class="tab-header"><div><p class="eyebrow">${escapeHtml(state.me.role)} station</p><h2>${escapeHtml(TAB_LABELS[activeTab])}</h2></div><p>${escapeHtml(TAB_DESCRIPTIONS[activeTab] || '')}</p></header>${renderTab(activeTab)}`;
  if(activeTab==='quests'){const f=document.getElementById('quest-system-filter');if(f)f.value=questSystemFilter;updateQuestPlanetOptions();}
}

function renderSummary() {
  const speed = state.pilot.speed;
  const side = state.pilot.engagementSide;
  $('#ship-summary').innerHTML = [
    `<div class="metric combined-defense">${metric('HULL INTEGRITY', `${state.ship.hullPercent}%`, state.ship.hullPercent)}${metric('SHIELDS', `${state.ship.shieldPercent}%`, state.ship.shieldPercent)}</div>`,
    `<div class="metric"><small>ARMOR CLASS</small><strong>${state.ship.ac.total}</strong><div class="subtle">Hull ${state.ship.ac.hullActive ? signed(state.ship.ac.hullContribution) : 'OFFLINE'} · Shield ${state.ship.ac.shieldActive ? signed(state.ship.ac.shieldContribution) : 'OFFLINE'} · Ship ${signed(state.ship.ac.shipUpgrades)} · Evasion ${signed(state.ship.ac.evasion)}</div></div>`,
    `<div class="metric"><small>HELM</small><strong>Speed ${speed} / ${state.pilot.maxSpeed}</strong><div class="bar"><i style="width:${state.pilot.maxSpeed ? (speed/state.pilot.maxSpeed)*100 : 0}%"></i></div><div class="subtle" style="margin-top:7px">Fuel Status: ${Math.round(100*(state.ship.navigation?.fuel ?? 0)/Math.max(1,state.ship.navigation?.maxFuel ?? 100))}%<br>Ship Warp Speed: ${Number(state.ship.navigation?.travelSpeed ?? 12).toFixed(1)} units/day</div></div>`,
    `<div class="metric"><small>FIRING SIDE</small><strong>${escapeHtml(side)}</strong><div class="subtle">${escapeHtml(state.pilot.heading)} · ${escapeHtml(state.pilot.maneuver)}</div></div>`
  ].join('');
}

function metric(label, value, percent) {
  return `<div class="metric"><small>${label}</small><strong>${escapeHtml(value)}</strong><div class="bar"><i style="width:${pct(percent)}%"></i></div></div>`;
}

function armorClassCard(title = 'Player-ship Armor Class') {
  const ac = state.ship.ac;
  return `<article class="card"><h3>${escapeHtml(title)}</h3><div class="row"><strong class="ac-total">AC ${ac.total}</strong><span class="tag">Hull + Shield</span></div><p class="subtle">Hull: base ${signed(ac.hullBase)} + upgrades ${signed(ac.hullUpgrades)} = ${ac.hullActive ? signed(ac.hullContribution) : 'OFFLINE (0 HP)'}</p><p class="subtle">Shield: base ${signed(ac.shieldBase)} + upgrades ${signed(ac.shieldUpgrades)} = ${ac.shieldActive ? signed(ac.shieldContribution) : 'OFFLINE (0 HP)'}</p><p class="subtle">Ship-wide ${signed(ac.shipUpgrades)} · Evasive Action ${signed(ac.evasion)}</p></article>`;
}

function renderTab(tab) {
  const renderers = { 'atlas-dm': () => `<div style="margin:0 0 12px"><a href="/player-map.html" target="_blank" rel="noopener" style="display:inline-block;padding:10px 16px;border:1px solid #4c6895;border-radius:8px;color:#eaf3ff;background:#1b3053">Open Read-Only Player Map on Another Screen ↗</a></div><iframe id="atlas-frame" title="DM Universe Map" src="/atlas.html?view=dm" style="width:100%;height:1050px;border:0;border-radius:12px"></iframe>`, quests: renderQuests, overview: renderOverview, bridge: renderBridge, pilot: renderPilot, gunner: renderGunner, engineer: renderEngineer, lookout: renderLookout, 'drone-controller': renderDroneController, enemies: renderEnemies, drones: renderDrones, 'drone-presets': renderDronePresets, combat: renderCombatTracker, workshop: renderWorkshop, library: renderUpgradeLibrary, templates: renderTemplates, saves: renderSaves, log: renderLog };
  return (renderers[tab] || renderOverview)();
}

  let questSystemFilter='all';
  function renderQuests() {
    const dm=state.me.role==='dm', systems=state.atlas?.systems||[], quests=state.quests||[];
    const eligible=systems.map((s,i)=>({s,i})).filter(({s})=>s?.planets?.some(p=>p.hab===true) && (dm||s.revealed));
    const options=eligible.map(({s,i})=>`<option value="${i}" ${String(questSystemFilter)===String(i)?'selected':''}>${escapeHtml(s.name)}</option>`).join('');
    const create=dm?`<article class="card full"><h3>DM Quest Workshop</h3><p class="subtle">Create a custom quest. Select a system with a habitable world, then choose system orbit or a habitable planet. New quests start hidden.</p><form id="quest-create-form"><div class="field-grid"><label>System<select id="quest-create-system" name="systemIndex" required>${options}</select></label><label>Location<select id="quest-create-planet" name="planetIndex"></select></label><label>Quest title<input name="title" maxlength="120" required></label><label>Reward<input name="reward" maxlength="300" placeholder="Gold, materials, equipment..."></label></div><label>Quest description<textarea name="description" rows="4" maxlength="2000" required></textarea></label><button type="submit">Add hidden quest</button></form></article>`:'';
    const chosen=eligible.filter(({i})=>questSystemFilter==='all'||String(i)===String(questSystemFilter));
    const sections=chosen.map(({s,i})=>{
      const group=quests.filter(q=>q.systemIndex===i && (dm||q.revealed));
      if(!dm&&!group.length)return '';
      const locations=[{name:'System / Orbit',pi:null},...s.planets.map((p,j)=>({name:p.name,pi:j})).filter(({pi})=>s.planets[pi].hab===true && (dm||s.planets[pi].revealed))];
      const cards=locations.map(({name,pi})=>{
        const list=group.filter(q=>q.planetIndex===pi);
        if(!dm&&!list.length)return '';
        const items=list.map(q=>`<div class="quest-entry"><div class="row"><strong>${escapeHtml(q.title)}</strong><span class="tag ${q.revealed?'good':''}">${dm?(q.revealed?'Revealed':'Hidden'):escapeHtml(q.status)}</span></div><p>${escapeHtml(q.description)}</p><p class="subtle"><b>Reward:</b> ${escapeHtml(q.reward||'DM discretion')} · <b>Status:</b> ${escapeHtml(q.status)}</p>${dm?`<div class="quest-controls"><button type="button" class="compact ${q.revealed?'ghost':''}" data-action="quest-reveal" data-id="${escapeHtml(q.id)}" data-value="${!q.revealed}">${q.revealed?'Hide from players':'Reveal to players'}</button><select aria-label="Quest status" data-quest-status="${escapeHtml(q.id)}">${['Available','Active','Completed'].map(v=>`<option ${v===q.status?'selected':''}>${v}</option>`).join('')}</select>${q.custom?`<button type="button" class="compact" data-action="quest-edit" data-id="${escapeHtml(q.id)}">Edit</button><button type="button" class="compact danger" data-action="quest-delete" data-id="${escapeHtml(q.id)}">Delete</button>`:''}</div>`:''}</div>`).join('');
        return `<details class="quest-location" ${list.length?'open':''}><summary>${escapeHtml(name)} <span class="tag">${list.length} quests</span></summary>${items||'<p class="subtle">No quests here.</p>'}</details>`;
      }).join('');
      return `<article class="card full quest-system"><h3>${escapeHtml(s.name)} <span class="tag">${group.length} quests</span></h3>${cards}</article>`;
    }).join('');
    return `<div class="content-grid"><article class="card full"><h3>✦ Quest Journal</h3><p class="subtle">${dm?'Only quests you reveal are sent to players.':'Only quests revealed by your Dungeon Master appear here.'}</p><label>Filter by system<select id="quest-system-filter"><option value="all">All systems</option>${options}</select></label></article>${create}${sections||'<article class="card full"><p class="subtle">No available quests yet.</p></article>'}</div>`;
  }
  function updateQuestPlanetOptions() {
    const si=Number(document.getElementById('quest-create-system')?.value);
    const select=document.getElementById('quest-create-planet'); if(!select)return;
    const planets=state.atlas?.systems?.[si]?.planets||[];
    select.innerHTML='<option value="">System / Orbit</option>'+planets.map((p,i)=>p.hab===true?`<option value="${i}">${escapeHtml(p.name)}</option>`:'').join('');
  }

function renderOverview() {
  const crew = state.players.map(p => `<div class="list-item"><div class="row"><strong>${escapeHtml(p.name)}</strong><span class="tag ${p.connected ? 'good' : ''}">${escapeHtml(p.role)} · ${p.connected ? 'online' : 'offline'}</span></div>${state.me.id === p.id && state.me.role !== 'dm' ? `<button class="compact ghost" data-action="change-role">Change my role</button>` : ''}</div>`).join('');
  const systems = state.ship.systems.map(systemCard).join('');
  const weapons = state.ship.weapons.map(w => `<div class="list-item"><div class="row"><strong>${escapeHtml(w.name)}</strong><span class="tag ${w.canFire ? 'good' : 'bad'}">${escapeHtml(w.mount)}</span></div><div class="subtle">${escapeHtml(w.effectiveDamage)} · To Hit ${signed(w.attackModifier)} (base ${signed(w.toHit)}) · Damage bonus ${signed(w.damageBonus)}</div><div class="subtle">Magazine ${w.ammo}/${w.maxAmmo} · Reserve ${w.reserveAmmo}/${w.maxReserveAmmo} · Controls ${w.controlPercent}%</div></div>`).join('');
  return `<div class="content-grid">
    ${armorClassCard()}
    <article class="card wide"><h3>Ship systems <span class="tag">Players see percentages</span></h3><div class="system-grid">${systems}</div></article>
    <article class="card"><h3>Crew link</h3><div class="list">${crew || empty('No crew connected.')}</div></article>
    <article class="card wide"><h3>Weapons</h3><div class="system-grid">${weapons || empty('No weapons installed.')}</div></article>
    <article class="card"><h3>Orders assigned to you</h3>${renderOrders(false)}</article>
  </div>`;
}

function systemCard(system, buttons = '') {
  const exact = system.current !== undefined ? `${system.current}/${system.max} HP · ` : '';
  const upgrades = (system.upgrades || []).map(upgrade => `<span class="tag">${escapeHtml(upgrade.name)}</span>`).join(' ');
  return `<div class="system"><div class="row"><h4>${escapeHtml(system.name)}</h4><span class="tag ${statusClass(system.condition)}">${escapeHtml(system.condition)}</span></div><div class="bar"><i style="width:${pct(system.percent)}%"></i></div><div class="subtle">${exact}${system.percent}% integrity</div>${upgrades ? `<div class="actions system-upgrade-tags">${upgrades}</div>` : ''}${buttons}</div>`;
}

function renderOrders(allCaptain) {
  const orders = state.orders.filter(o => allCaptain || o.toSession === state.me.id || o.toRole === state.me.role || state.me.role === 'dm');
  if (!orders.length) return empty('No active orders.');
  return `<div class="list">${orders.slice().reverse().map(o => `<div class="list-item"><div class="row"><strong>${escapeHtml(o.orderType)}</strong><span class="tag">${escapeHtml(o.priority)} · ${escapeHtml(o.status)}</span></div><div>${escapeHtml(o.text)}</div><div class="actions">${o.status === 'Issued' ? `<button class="compact" data-action="order-status" data-id="${o.id}" data-status="Acknowledged">Acknowledge</button>` : ''}${o.status !== 'Completed' ? `<button class="compact" data-action="order-status" data-id="${o.id}" data-status="Completed">Complete</button>` : ''}</div></div>`).join('')}</div>`;
}

function renderBridge() {
  const recipients = state.players.filter(p => p.role !== 'dm' && p.id !== state.me.id);
  return `<div class="content-grid">
    <form id="order-form" class="card wide"><h3>Issue private crew order</h3><div class="field-grid">
      <label>Crew member<select name="toSession"><option value="">Choose…</option>${recipients.map(p => `<option value="${p.id}">${escapeHtml(p.name)} · ${escapeHtml(p.role)}</option>`).join('')}</select></label>
      <label>Or role<select name="toRole"><option value="">Choose…</option>${state.roles.map(r => `<option value="${r}">${escapeHtml(r)}</option>`).join('')}</select></label>
      <label>Priority<select name="priority"><option>Normal</option><option>High</option><option>Critical</option></select></label>
      <label>Order type<input name="orderType" value="Maneuver"></label>
    </div><label>Instructions<textarea name="text" rows="3" required placeholder="Bring us about to port and prepare the ballistae."></textarea></label><button type="submit">Transmit order</button></form>
    <article class="card"><h3>Helm snapshot</h3><div class="list-item"><strong>${escapeHtml(state.pilot.heading)} · Speed ${state.pilot.speed}</strong><span class="subtle">${escapeHtml(state.pilot.maneuver)} · ${escapeHtml(state.pilot.engagementSide)} side</span></div></article>
    <article class="card full"><h3>Order board</h3>${renderOrders(true)}</article>
  </div>`;
}

function renderPilot() {
  const speeds = Array.from({length: state.pilot.maxSpeed + 1}, (_, i) => i);
  const nav = state.ship.navigation || {};
  const systems = state.atlas?.systems || [];
  const current = systems[nav.system];
  if (pilotLastSystem !== nav.system) { pilotDestinationPlanet = null; pilotLastSystem = nav.system; }
  const revealedSystems = systems.map((system, index) => ({...system, index})).filter(system => system.revealed);
  if (pilotDestinationSystem === null || !revealedSystems.some(system => system.index === pilotDestinationSystem)) {
    pilotDestinationSystem = revealedSystems.some(system => system.index === nav.system) ? nav.system : (revealedSystems[0]?.index ?? null);
  }
  const destination = systems[pilotDestinationSystem];
  const planets = (current?.planets || []).map((planet, index) => ({...planet, index})).filter(planet => planet.revealed);
  if (pilotDestinationPlanet !== null && !planets.some(p => p.index === pilotDestinationPlanet)) pilotDestinationPlanet = null;
  const selectedPlanet = planets.find(p => p.index === pilotDestinationPlanet);
  const distance = destination && current ? Math.hypot(destination.x - current.x, destination.y - current.y) : 0;
  const systemFuel = pilotDestinationSystem === nav.system ? (nav.planet === null ? 0 : 2) : Math.ceil(distance * .6);
  const systemDays = pilotDestinationSystem === nav.system ? (nav.planet === null ? 0 : 1) : Math.ceil(distance / Math.max(1, Number(nav.travelSpeed) || 12));
  const alreadyAtPlanet = pilotDestinationPlanet !== null && pilotDestinationPlanet === nav.planet;
  const planetFuel = alreadyAtPlanet ? 0 : 2;
  const viewText = nav.mapView === 'planet' ? 'Current planet' : nav.mapView === 'system' ? 'Current system' : 'Universe';
  const position = current?.revealed ? `${escapeHtml(current.name)}${nav.planet !== null && current?.planets?.[nav.planet]?.revealed ? ' / ' + escapeHtml(current.planets[nav.planet].name) : ' (system orbit)'}` : 'Undiscovered system';
  const navigationPanel = `<article class="card full" id="pilot-navigation"><h3>🌌 Player Universe Map · Pilot Navigation</h3>
    <p class="subtle">Shared display: <strong>${viewText}</strong> · Current position: <strong>${position}</strong></p>
    <p class="subtle">Warp speed: ${Number(nav.travelSpeed || 12).toFixed(1)} units/day · Fuel: ${Number(nav.fuel || 0)}/${Number(nav.maxFuel || 100)}</p>
    <div class="pilot-navigation-actions"><button type="button" data-action="pilot-show-universe">🌌 Universe Map</button><button type="button" data-action="pilot-show-system" ${!current?.revealed ? 'disabled' : ''}>View Current System</button><a href="/player-map.html" target="_blank" rel="noopener">Open Player Display ↗</a></div>
    <div class="field-grid"><label>Revealed destination systems<select id="pilot-destination-system" ${!revealedSystems.length ? 'disabled' : ''}>${revealedSystems.map(system => option({value:system.index,label:system.name},pilotDestinationSystem)).join('')}</select></label>
    <div><p class="subtle">${!revealedSystems.length ? 'The DM must reveal a system first.' : systemDays === 0 && systemFuel === 0 ? 'Already in this system orbit. Press Travel to show its map.' : `Estimated journey: ${systemDays} day(s), ${systemFuel} fuel.`}</p><button type="button" data-action="pilot-travel-system" ${!destination || systemFuel > nav.fuel ? 'disabled' : ''}>Travel to System</button></div></div>
    <div class="field-grid"><label>Revealed planets in current system<select id="pilot-destination-planet" ${!planets.length ? 'disabled' : ''}><option value="">Choose a planet…</option>${planets.map(p => option({value:p.index,label:p.name},pilotDestinationPlanet)).join('')}</select></label>
    <div><p class="subtle">${!planets.length ? 'No revealed planets in this system.' : !selectedPlanet ? 'Choose a planet to approach.' : alreadyAtPlanet ? 'Ship is already at this planet.' : `Planet approach: 1 day, ${planetFuel} fuel.`}</p><button type="button" data-action="pilot-travel-planet" ${!selectedPlanet || planetFuel > nav.fuel ? 'disabled' : ''}>Travel to Planet</button></div></div>
    <p class="subtle">Travel spends fuel and advances campaign time. Universe Map and View Current System change only the player display, not the ship's position. The DM map remains independent.</p></article>`;
  return `<div class="content-grid">${armorClassCard('Helm Armor Class effect')}<form id="pilot-form" class="card wide"><h3>Pilot station</h3><div class="field-grid">
    <label>Heading<select name="heading">${['N','NE','E','SE','S','SW','W','NW'].map(v => option(v, state.pilot.heading)).join('')}</select></label>
    <label>Speed<select name="speed">${speeds.map(v => option(v, state.pilot.speed)).join('')}</select></label>
    <label>Maneuver<select name="maneuver">${['Hold Course','Standard Turn','Hard Turn','Evasive Action','Ram'].map(v => option(v, state.pilot.maneuver)).join('')}</select></label>
    <label>Presented firing side<select name="engagementSide">${['Front','Port','Starboard'].map(v => option(v, state.pilot.engagementSide)).join('')}</select></label>
  </div><button type="submit">Apply helm settings</button></form>
  <article class="card"><h3>Helm restrictions</h3><p class="subtle">Maximum speed changes with Helm integrity: 100% → 8, 75% → 6, 50% → 4, 25% → 2, destroyed → 0.</p><p class="subtle">Evasive Action adds +1 AC at speed 1–4 and +2 AC at speed 5–8. Speed 0, another maneuver, or a destroyed Helm adds no Evasion AC.</p><strong>Current maximum: ${state.pilot.maxSpeed}</strong></article>
  ${navigationPanel}<article class="card full"><h3>Weapons affected by flight profile</h3><div class="system-grid">${state.ship.weapons.map(w => `<div class="system"><strong>${escapeHtml(w.name)}</strong><div class="subtle">To Hit ${signed(w.attackModifier)} · ${escapeHtml(w.effectiveDamage)} · ${escapeHtml(w.mount)}</div><div class="subtle">Base ${signed(w.bonusBreakdown.baseToHit)} · Pilot ${signed(w.bonusBreakdown.pilotToHit)} · Ship ${signed(w.bonusBreakdown.shipToHit)} · Weapon Controls ${signed(w.bonusBreakdown.systemToHit)} · Upgrades ${signed(w.bonusBreakdown.weaponToHit)}</div></div>`).join('')}</div></article></div>`;
}

function renderGunner() {
  const enemies = state.enemies;
  const target = enemies.find(e => e.id === state.me.targetId);
  const weapons = state.ship.weapons;
  return `<div class="content-grid">
    <article class="card wide"><h3>Target board <span class="tag">System hit is random</span></h3><div class="system-grid">${enemies.map(e => `<div class="system enemy-card ${state.me.targetId === e.id ? 'targeted' : ''}"><div class="row"><strong>${escapeHtml(e.name)}</strong><span class="tag ${statusClass(e.condition)}">${escapeHtml(e.condition)}</span></div><div class="subtle">Range ${escapeHtml(e.range)} · Threat ${escapeHtml(e.threat)}</div><button class="compact" data-action="select-target" data-id="${e.id}">${state.me.targetId === e.id ? 'Selected' : 'Select target'}</button></div>`).join('') || empty('The DM has not added enemies.')}</div></article>
    <article class="card"><h3>Selected target</h3>${target ? `<strong>${escapeHtml(target.name)}</strong><p class="subtle">${escapeHtml(target.condition)} · exact enemy HP remains hidden.</p>` : empty('Select an enemy ship.')}</article>
    <article class="card full"><h3>Weapon controls</h3><div class="system-grid">${weapons.map(w => `<div class="system"><div class="row"><strong>${escapeHtml(w.name)}</strong><span class="tag ${w.canFire ? 'good' : 'bad'}">${escapeHtml(w.mount)}</span></div><div class="subtle">${escapeHtml(w.effectiveDamage)} · To Hit ${signed(w.attackModifier)} · Damage bonus ${signed(w.damageBonus)}</div><div class="subtle">To Hit: Base ${signed(w.bonusBreakdown.baseToHit)} + Pilot ${signed(w.bonusBreakdown.pilotToHit)} + Ship ${signed(w.bonusBreakdown.shipToHit)} + Controls ${signed(w.bonusBreakdown.systemToHit)} + Upgrades ${signed(w.bonusBreakdown.weaponToHit)}</div><div class="subtle">Damage: Ship ${signed(w.bonusBreakdown.shipDamage)} + Controls ${signed(w.bonusBreakdown.systemDamage)} + Weapon ${signed(w.bonusBreakdown.weaponDamage)}</div><div class="subtle">Magazine ${w.ammo}/${w.maxAmmo} · Reserve ${w.reserveAmmo}/${w.maxReserveAmmo} · Controls ${w.controlPercent}%</div><div class="actions"><button data-action="fire" data-id="${w.id}" ${!target || !w.canFire || (w.mount !== 'All' && w.mount !== state.pilot.engagementSide) ? 'disabled' : ''}>Fire</button><button class="ghost" data-action="reload" data-id="${w.id}" ${!w.canReload ? 'disabled' : ''}>Reload from reserve</button></div>${w.reserveAmmo <= 0 ? `<p class="warning subtle">Reserve empty — the DM must add ammunition before this weapon can reload.</p>` : ''}${w.mount !== 'All' && w.mount !== state.pilot.engagementSide ? `<p class="warning subtle">Blocked: ship presents the ${escapeHtml(state.pilot.engagementSide)} side.</p>` : ''}</div>`).join('') || empty('No weapons installed.')}</div></article>
  </div>`;
}

function renderEngineer() {
  return `<div class="content-grid">
    <article class="card full"><h3>Ship systems <span class="tag">Visible panel</span></h3><div class="system-grid">${state.ship.systems.map(s => systemCard(s, `<button data-action="repair-system" data-id="${s.id}" ${s.percent >= 100 || state.ship.repairSupplies < 1 ? 'disabled' : ''}>Repair system · 1 supply</button>`)).join('')}</div></article>
    <article class="card"><h3>Damage control</h3><strong>${state.ship.repairSupplies} repair supplies</strong><p class="subtle">Repair Hull spends 1 supply and restores up to 10 HP across the most damaged systems.</p><button data-action="repair-hull" ${state.ship.hullPercent >= 100 || state.ship.repairSupplies < 1 ? 'disabled' : ''}>Repair Hull · +10 HP</button></article>
    <article class="card wide"><h3>Assigned orders</h3>${renderOrders(false)}</article>
  </div>`;
}

function lookoutField(label, disclosed, value) {
  return `<div class="intel-metric"><small>${escapeHtml(label)}</small>${disclosed ? `<strong>${escapeHtml(value)}</strong><span>DM-disclosed intelligence</span>` : `<div class="classified">CLASSIFIED</div>`}</div>`;
}

function lookoutView(enemy) {
  const reveals = enemy.reveals || {};
  if (state.me.role !== 'dm') return enemy;
  const systems = enemy.systems || [];
  const revealedSystemIds = new Set(Array.isArray(reveals.systems) ? reveals.systems : []);
  const hullCurrent = systems.reduce((sum, system) => sum + Number(system.current || 0), 0);
  const hullMax = systems.reduce((sum, system) => sum + Number(system.max || 0), 0);
  return {
    ...enemy,
    hullPercent: percentageNumber(hullCurrent, hullMax),
    shieldPercent: percentageNumber(enemy.shields?.current || 0, enemy.shields?.max || 0),
    systems: systems.filter(system => revealedSystemIds.has(system.id)).map(system => ({ id: system.id, name: system.name, percent: percentageNumber(system.current, system.max) })),
    hasClassifiedSystems: revealedSystemIds.size < systems.length,
    weapons: reveals.weapons ? (enemy.weapons || []).map(weapon => ({ name: weapon.name })) : 'CLASSIFIED'
  };
}

function percentageNumber(current, maximum) {
  return Number(maximum) > 0 ? Math.round((Number(current) / Number(maximum)) * 100) : 0;
}

function renderLookout() {
  const contacts = state.enemies.map(rawEnemy => {
    const enemy = lookoutView(rawEnemy);
    const reveals = enemy.reveals || {};
    const systems = Array.isArray(enemy.systems) ? enemy.systems : [];
    return `<section class="lookout-contact"><div class="contact-head"><div><p class="eyebrow">LIVE CONTACT</p><h3>${escapeHtml(enemy.name)}</h3></div><span class="tag">SERVER FILTERED</span></div><div class="intel-grid">${lookoutField('HULL', reveals.hull, `${enemy.hullPercent}%`)}${lookoutField('SHIELDS', reveals.shields, `${enemy.shieldPercent}%`)}${lookoutField('ARMOR CLASS', reveals.ac, enemy.ac)}</div><div class="contact-columns"><div><h4>Ship systems</h4><div class="intel-lines">${systems.map(system => `<div class="intel-line"><strong>${escapeHtml(system.name)}</strong><span>${system.percent}%</span></div>`).join('')}${enemy.hasClassifiedSystems ? '<div class="classified">UNDISCLOSED SYSTEMS</div>' : ''}${!systems.length && !enemy.hasClassifiedSystems ? '<div class="privacy-note clear"><span>✓</span><div><strong>No systems installed</strong><small>This contact has no system records.</small></div></div>' : ''}</div></div><div><h4>Weapon names / types</h4>${lookoutWeapons(enemy.weapons)}<p class="privacy-caption">Damage, To Hit, mount/arc, ammunition, reserve, range, status, upgrades, and all other weapon statistics are withheld by the server.</p></div></div></section>`;
  }).join('');
  return `<div class="content-grid"><article class="card full intel-shell"><div class="section-heading"><div><p class="eyebrow">LOOKOUT STATION</p><h3>Enemy intelligence</h3><p class="subtle">Hull, Shields, AC, and individual systems appear only when the DM reveals them. Weapons are always names/types only.</p></div><span class="tag good">SELECTIVE DISCLOSURE</span></div><div class="lookout-grid">${contacts || empty('No enemy contacts have been added.')}</div></article></div>`;
}

function lookoutWeapons(weapons) {
  if (weapons === 'CLASSIFIED') return `<div class="privacy-note"><span aria-hidden="true">◈</span><div><strong>Weapon profile classified</strong><small>The DM has not disclosed this contact's weapon names.</small></div></div>`;
  if (!Array.isArray(weapons) || !weapons.length) return `<div class="privacy-note clear"><span aria-hidden="true">✓</span><div><strong>No weapons identified</strong><small>Disclosure is active, but this contact has no weapons.</small></div></div>`;
  return `<div class="weapon-chips" aria-label="Identified weapons">${weapons.map(weapon => `<span class="weapon-chip">${escapeHtml(weapon.name)}</span>`).join('')}</div>`;
}

function renderEnemies() {
  const lookout = state.me.role === 'lookout';
  return `<div class="content-grid"><article class="card full"><h3>Enemy ships</h3>${lookout ? `<p class="subtle">Enemy statistics are hidden at the Lookout station. Open Lookout to review disclosed weapon names.</p>` : ''}<div class="system-grid">${state.enemies.map(enemy => `<div class="system enemy-card ${state.me.targetId === enemy.id ? 'targeted' : ''}"><div class="row"><strong>${escapeHtml(enemy.name)}</strong>${lookout ? '<span class="tag">Contact</span>' : `<span class="tag ${statusClass(enemy.condition || 'Pristine')}">${escapeHtml(enemy.condition || `${enemy.systems?.reduce((n,s)=>n+s.current,0)}/${enemy.systems?.reduce((n,s)=>n+s.max,0)} HP`)}</span>`}</div>${lookout ? '' : `<div class="subtle">Range ${escapeHtml(enemy.range)} · Threat ${escapeHtml(enemy.threat)}</div>`}${state.me.role !== 'dm' ? `<button class="compact" data-action="select-target" data-id="${enemy.id}">${state.me.targetId === enemy.id ? 'Target selected' : 'Select target'}</button>` : `<div class="actions"><button class="compact" data-action="edit-enemy" data-id="${enemy.id}">Edit</button><button class="compact ghost" data-action="save-template" data-id="${enemy.id}">Save template</button><button class="compact danger" data-action="remove-enemy" data-id="${enemy.id}">Remove</button></div>`}</div>`).join('') || empty('No enemy ships in this encounter.')}</div></article></div>`;
}

function renderDrones() {
  const isDm = state.me.role === 'dm';
  const controllers = state.players.filter(player => player.role === 'drone_controller');
  const cards = (state.drones || []).map(drone => {
    const integrity = percentageNumber(drone.current, drone.max);
    const droneCondition = drone.current <= 0 ? 'Destroyed' : integrity < 25 ? 'Critical' : integrity < 50 ? 'Heavily Damaged' : integrity < 100 ? 'Damaged' : 'Operational';
    const weapons = (drone.weapons || []).map(weapon => `<div class="combat-detail-line"><strong>${escapeHtml(weapon.name)}</strong><span>${escapeHtml(weapon.damage)} · To Hit ${signed(droneWeaponBonuses(weapon).toHit)} · Damage bonus ${signed(droneWeaponBonuses(weapon).damage)}</span><span>${escapeHtml(weapon.mount)} · Mag ${weapon.ammo}/${weapon.baseMaxAmmo} · Reserve ${weapon.reserveAmmo}/${weapon.baseMaxReserveAmmo}</span>${isDm ? `<div class="actions"><button class="compact" data-action="edit-drone-weapon" data-drone="${drone.id}" data-id="${weapon.id}">Edit</button><button class="compact danger" data-action="remove-drone-weapon" data-drone="${drone.id}" data-id="${weapon.id}">Remove</button></div>` : ''}</div>`).join('');
    const assignment = isDm ? `<label class="controller-assignment">DM-selected controller<select data-drone-assignment="${drone.id}"><option value="">Unassigned</option>${controllers.map(player => option({value:player.id,label:player.name}, drone.controllerSessionId)).join('')}</select></label>` : `<span><b>Controller</b> ${escapeHtml(drone.controllerName || 'Unassigned')}</span>`;
    return `<article class="card full drone-card ${drone.assignedToMe ? 'assigned-drone' : ''}"><div class="combat-card-header"><div><p class="eyebrow">PLAYER SIDE · ALLIED DRONE</p><h3>${escapeHtml(drone.name)}</h3></div><div class="actions"><span class="tag ${statusClass(droneCondition)}">${escapeHtml(droneCondition)}</span>${drone.assignedToMe ? '<span class="tag good">YOUR ASSIGNMENT</span>' : ''}${isDm ? `<button class="compact" data-action="edit-drone" data-id="${drone.id}">Edit stats</button><button class="compact" data-action="drone-weapon" data-id="${drone.id}">Add weapon</button><button class="compact ghost" data-action="save-drone-preset" data-id="${drone.id}">Save as preset</button><button class="compact danger" data-action="remove-drone" data-id="${drone.id}">Remove drone</button>` : ''}</div></div><div class="combat-stats"><span><b>HP</b> ${drone.current}/${drone.max}</span><span><b>AC</b> ${drone.ac}</span><span><b>Weapons</b> ${drone.weapons?.length || 0}</span>${isDm ? '' : assignment}</div>${isDm ? assignment : ''}<div class="bar"><i style="width:${pct(integrity)}%"></i></div>${drone.notes ? `<p class="subtle">${escapeHtml(drone.notes)}</p>` : ''}<details open><summary>Weapons · ${drone.weapons?.length || 0}</summary><div class="combat-detail-lines">${weapons || empty('No weapons installed on this drone.')}</div></details></article>`;
  }).join('');
  return `<div class="content-grid"><article class="card full"><div class="section-heading"><div><p class="eyebrow">PLAYER-SIDE SUPPORT</p><h3>Allied drones</h3><p class="subtle">Drones are visible to every crew member and automatically join the DM Combat Tracker. The DM can assign each deployed drone to one player at the Drone Controller station.</p></div>${isDm ? '<button data-action="add-drone">Add allied drone</button>' : '<span class="tag good">CREW ASSETS</span>'}</div></article>${cards || `<article class="card full">${empty(isDm ? 'No allied drones yet. Add one to support the player crew.' : 'The crew has no allied drones in this encounter.')}</article>`}</div>`;
}

function droneWeaponBonuses(weapon = {}) {
  return (weapon.upgrades || []).reduce((sum, upgrade) => ({ toHit: sum.toHit + Number(upgrade.toHit || 0), damage: sum.damage + Number(upgrade.damage || 0) }), { toHit: Number(weapon.toHit || 0), damage: 0 });
}

function renderDroneController() {
  const drone = (state.drones || []).find(item => item.assignedToMe);
  if (!drone) return `<div class="content-grid"><article class="card full"><div class="section-heading"><div><p class="eyebrow">AWAITING DM AUTHORIZATION</p><h3>No drone assigned</h3><p class="subtle">The DM must deploy a drone and select your name as its controller. Your controls will appear here immediately.</p></div><span class="tag">STANDBY</span></div></article><article class="card full"><h3>Available allied drones</h3>${renderDrones()}</article></div>`;
  const combat = state.combat || {activeCombatantId:null,enforceDroneTurns:false};
  const active = combat.activeCombatantId === drone.id;
  const turnBlocked = combat.enforceDroneTurns && combat.activeCombatantId && !active;
  const integrity = percentageNumber(drone.current, drone.max);
  const destroyed = Number(drone.current) <= 0;
  const weapons = (drone.weapons || []).map(weapon => {
    const bonus = droneWeaponBonuses(weapon);
    const canReload = !destroyed && !turnBlocked && weapon.status !== 'Destroyed' && Number(weapon.ammo || 0) < Number(weapon.baseMaxAmmo || 0) && Number(weapon.reserveAmmo || 0) > 0;
    return `<div class="system"><div class="row"><strong>${escapeHtml(weapon.name)}</strong><span class="tag ${weapon.status === 'Destroyed' ? 'bad' : 'good'}">${escapeHtml(weapon.status)}</span></div><div class="subtle">${escapeHtml(weapon.damage)} · To Hit ${signed(bonus.toHit)} · Damage bonus ${signed(bonus.damage)}</div><div class="subtle">Magazine ${weapon.ammo}/${weapon.baseMaxAmmo} · Reserve ${weapon.reserveAmmo}/${weapon.baseMaxReserveAmmo}</div><button class="ghost" data-action="drone-reload" data-id="${weapon.id}" data-drone="${drone.id}" ${canReload ? '' : 'disabled'}>Reload from reserve</button></div>`;
  }).join('');
  const usableWeapons = (drone.weapons || []).filter(weapon => weapon.status !== 'Destroyed' && Number(weapon.ammo || 0) > 0);
  return `<div class="content-grid"><article class="card full assigned-drone ${active ? 'active-combatant' : ''}"><div class="combat-card-header"><div><p class="eyebrow">DM-ASSIGNED CONTROL LINK</p><h3>${escapeHtml(drone.name)}</h3></div><span class="tag ${destroyed ? 'bad' : active ? 'good' : ''}">${destroyed ? 'DESTROYED' : active ? 'ACTIVE TURN' : turnBlocked ? 'STANDBY' : 'READY'}</span></div><div class="combat-stats"><span><b>HP</b> ${drone.current}/${drone.max}</span><span><b>AC</b> ${drone.ac}</span><span><b>Initiative</b> ${drone.initiative ?? '—'}</span><span><b>Integrity</b> ${integrity}%</span></div><div class="bar"><i style="width:${pct(integrity)}%"></i></div>${drone.notes ? `<p class="subtle">${escapeHtml(drone.notes)}</p>` : ''}${turnBlocked ? '<p class="warning">Combat turn enforcement is active. Wait for the DM to make this drone the active combatant.</p>' : ''}</article><article class="card full"><h3>Drone weapons</h3><div class="system-grid">${weapons || empty('The assigned drone has no weapons.')}</div></article><form id="drone-attack-form" class="card full"><h3>Attack an enemy ship</h3><p class="subtle">Choose the assigned drone weapon and target. The server consumes one loaded round, applies shields first, and randomly damages one operational enemy system.</p><div class="field-grid"><label>Drone weapon<select name="weaponId" required>${usableWeapons.map(weapon => option({value:weapon.id,label:`${weapon.name} · ${weapon.ammo}/${weapon.baseMaxAmmo} loaded`}, usableWeapons[0]?.id)).join('')}</select></label><label>Enemy ship<select name="enemyId" required>${state.enemies.map(enemy => option({value:enemy.id,label:`${enemy.name} · ${enemy.condition || 'Contact'}`}, state.me.targetId)).join('')}</select></label><label>Rolled damage<input name="damage" type="number" min="1" required placeholder="Enter the rolled total" data-allow-blank="true"></label></div><button type="submit" ${destroyed || turnBlocked || !usableWeapons.length || !state.enemies.length ? 'disabled' : ''}>Fire assigned drone weapon</button></form></div>`;
}

function dronePresetCards(compact = false) {
  const presets = state.dronePresets || [];
  if (!presets.length) return empty('No drone presets saved yet. Save a deployed drone to create one.');
  return presets.map(preset => {
    const weapons = (preset.weapons || []).map(weapon => `<span class="weapon-chip">${escapeHtml(weapon.name)} · ${escapeHtml(weapon.damage)} · To Hit ${signed(weapon.toHit || 0)}</span>`).join('');
    return `<div class="${compact ? 'list-item' : 'system'} drone-preset-card"><div class="row"><div><strong>${escapeHtml(preset.name)}</strong><div class="subtle">HP ${preset.current}/${preset.max} · AC ${preset.ac} · ${preset.weapons?.length || 0} weapon${preset.weapons?.length === 1 ? '' : 's'}</div></div><span class="tag">REUSABLE</span></div>${compact ? '' : `<div class="weapon-chips">${weapons || '<span class="subtle">No weapons installed.</span>'}</div>`}<div class="actions"><button class="compact" data-action="deploy-drone-preset" data-id="${preset.id}">Deploy copy</button><button class="compact danger" data-action="delete-drone-preset" data-id="${preset.id}">Delete preset</button></div></div>`;
  }).join('');
}

function renderDronePresets() {
  return `<div class="content-grid"><article class="card full"><div class="section-heading"><div><p class="eyebrow">DM LIBRARY</p><h3>Drone Presets</h3><p class="subtle">Save complete allied-drone loadouts, deploy any number of independent copies into the Combat Tracker, or delete presets without affecting deployed drones.</p></div><button data-action="open-combat-tracker">Open Combat Tracker</button></div></article><article class="card full"><div class="system-grid">${dronePresetCards(false)}</div></article></div>`;
}

function systemBonusText(upgrade = {}) {
  const fields = [
    ['hp', 'Max HP'], ['repair', 'Repair'], ['ac', 'AC'], ['maxSpeed', 'Max speed'],
    ['toHit', 'To Hit'], ['damage', 'Damage'], ['maxAmmo', 'Magazine'],
    ['reserveAmmo', 'Reserve'], ['shields', 'Shields']
  ];
  const active = fields.filter(([key]) => Number(upgrade[key] || 0) !== 0).map(([key, label]) => `${label} ${signed(upgrade[key])}`);
  return active.length ? active.join(' · ') : 'No numeric bonus';
}

function renderWorkshop() {
  const droneControllers = state.players.filter(player => player.role === 'drone_controller');
  const droneAssignments = (state.drones || []).map(drone => `<div class="list-item"><div class="row"><div><strong>${escapeHtml(drone.name)}</strong><div class="subtle">${escapeHtml(drone.controllerName || 'No controller assigned')}</div></div><span class="tag">DRONE CONTROL LINK</span></div><label>DM-selected controller<select data-drone-assignment="${drone.id}"><option value="">Unassigned</option>${droneControllers.map(player => option({value:player.id,label:`${player.name} · Drone Controller`}, drone.controllerSessionId)).join('')}</select></label></div>`).join('');
  const exactSystems = state.ship.systems.map(s => {
    const installed = (s.upgrades || []).map(upgrade => `<div class="list-item upgrade-entry"><div class="row"><strong>${escapeHtml(upgrade.name)}</strong><span class="tag">${escapeHtml(systemBonusText(upgrade))}</span></div><div class="actions"><button class="compact ghost" data-action="save-system-upgrade-preset" data-id="${upgrade.id}" data-system="${s.id}">Save to library</button><button class="compact danger" data-action="remove-system-upgrade" data-id="${upgrade.id}" data-system="${s.id}">Delete upgrade</button></div></div>`).join('');
    const controls = `<div class="list system-upgrades">${installed || empty('No system-specific upgrades installed.')}</div><p class="subtle">Base max ${s.baseMax} HP · Effective max ${s.max} HP · ${escapeHtml(systemBonusText(s.upgrade))}</p><div class="actions"><button class="compact" data-action="edit-system" data-id="${s.id}">Edit</button><button class="compact" data-action="add-system-upgrade" data-id="${s.id}">Add system upgrade</button><button class="compact ghost" data-action="open-upgrade-library">Choose saved upgrade</button><button class="compact danger" data-action="remove-system" data-id="${s.id}">Remove</button></div>`;
    return systemCard(s, controls);
  }).join('');
  const weapons = state.ship.weapons.map(w => {
    const installed = (w.upgrades || []).map(upgrade => `<div class="list-item upgrade-entry"><div class="row"><strong>${escapeHtml(upgrade.name)}</strong><span class="tag">To Hit ${signed(upgrade.toHit)} · Damage ${signed(upgrade.damage)}</span></div><div class="actions"><button class="compact ghost" data-action="save-weapon-upgrade-preset" data-id="${upgrade.id}" data-weapon="${w.id}">Save to library</button><button class="compact danger" data-action="remove-weapon-upgrade" data-id="${upgrade.id}" data-weapon="${w.id}">Delete upgrade</button></div></div>`).join('');
    return `<div class="list-item"><div class="row"><strong>${escapeHtml(w.name)}</strong><span class="tag">${escapeHtml(w.mount)}</span></div><div class="subtle">Base ${escapeHtml(w.damage)} · Base To Hit ${signed(w.toHit)} · Magazine ${w.ammo}/${w.maxAmmo} (${w.baseMaxAmmo} base) · Reserve ${w.reserveAmmo}/${w.maxReserveAmmo} (${w.baseMaxReserveAmmo} base)</div><div class="subtle"><b>This weapon only:</b> Upgrade To Hit ${signed(w.upgrade?.toHit || 0)} · Damage ${signed(w.upgrade?.damage || 0)} · Effective totals: To Hit ${signed(w.attackModifier)}, Damage ${signed(w.damageBonus)}</div><div class="list weapon-upgrades">${installed || empty('No individual upgrades installed.')}</div><div class="actions"><button class="compact" data-action="edit-weapon" data-id="${w.id}">Edit weapon & ammo</button><button class="compact" data-action="add-weapon-upgrade" data-id="${w.id}">Add weapon upgrade</button><button class="compact ghost" data-action="open-upgrade-library">Choose saved upgrade</button><button class="compact danger" data-action="remove-weapon" data-id="${w.id}">Remove weapon</button></div></div>`;
  }).join('');
  const upgrades = state.ship.upgrades.map(u => `<div class="list-item"><strong>${escapeHtml(u.name)}</strong><div class="subtle">Hull ${signed(u.hull)} · Shields ${signed(u.shields)} · AC ${signed(u.ac || 0)} · To Hit ${signed(u.toHit)} · Damage ${signed(u.damage)} · Magazine ${signed(u.maxAmmo)} · Reserve ${signed(u.reserveAmmo)} · Fuel ${signed(u.fuel||0)} · Travel speed ${signed(u.travelSpeed||0)}%</div><div class="actions"><button class="compact ghost" data-action="save-ship-upgrade-preset" data-id="${u.id}">Save to library</button><button class="compact danger" data-action="remove-upgrade" data-id="${u.id}">Remove</button></div></div>`).join('');
  const enemies = state.enemies.map(renderDmEnemy).join('');
  return `<div class="content-grid">
    <article class="card"><h3>Incoming damage</h3><div class="actions"><button data-action="incoming-damage">Apply random-system damage</button></div><p class="subtle">Shields absorb damage first unless bypassed. Destroyed systems are excluded.</p></article>
    <article class="card"><h3>Resources</h3><p class="subtle">Shields ${state.ship.shields.current}/${state.ship.shields.max} · Supplies ${state.ship.repairSupplies}</p><button data-action="edit-resources">Edit resources</button></article>
    <article class="card"><h3>Hull & Shield AC</h3><p><strong>AC ${state.ship.ac.total}</strong></p><p class="subtle">Hull ${state.ship.ac.hullActive ? `${signed(state.ship.ac.hullBase)} base + ${signed(state.ship.ac.hullUpgrades)} upgrades` : 'OFFLINE at 0 HP'} · Shield ${state.ship.ac.shieldActive ? `${signed(state.ship.ac.shieldBase)} base + ${signed(state.ship.ac.shieldUpgrades)} upgrades` : 'OFFLINE at 0 HP'} · Ship ${signed(state.ship.ac.shipUpgrades)} · Evasion ${signed(state.ship.ac.evasion)}</p><button data-action="edit-hull-ac">Set Hull and Shield base AC</button></article>
    <article class="card"><h3>Add enemy</h3><button data-action="add-enemy">Create enemy ship</button></article>
    <article class="card"><h3>Add allied drone</h3><p class="subtle">Player-side unit with independent HP, AC, weapons, and initiative.</p><button data-action="add-drone">Create player drone</button></article>
    <article class="card full"><div class="section-heading"><div><p class="eyebrow">DM AUTHORIZATION</p><h3>Drone control assignments</h3><p class="subtle">Only players currently at the Drone Controller station appear here. A controller can operate one DM-selected deployed drone at a time.</p></div><span class="tag">${droneControllers.length} CONTROLLER${droneControllers.length === 1 ? '' : 'S'} ONLINE</span></div><div class="list">${droneAssignments || empty('Deploy a drone, then assign a Drone Controller player.')}</div></article>
    <article class="card full"><h3>Player systems <button class="compact" data-action="add-system">Add system</button></h3><div class="system-grid">${exactSystems}</div></article>
    <article class="card wide"><h3>Player weapons <button class="compact" data-action="add-weapon">Add weapon</button></h3><p class="subtle">Add named upgrades to a weapon, remove them independently, or save them for reuse.</p><div class="list">${weapons || empty('No weapons.')}</div></article>
    <article class="card"><h3>Player upgrades <button class="compact" data-action="add-upgrade">Add upgrade</button></h3><div class="list">${upgrades || empty('No upgrades.')}</div></article>
    <article class="card full"><h3>Enemy workshop</h3><div class="list">${enemies || empty('Add an enemy to manage its systems and disclosures.')}</div></article>
  </div>`;
}

function renderUpgradeLibrary() {
  const presets = state.upgradeLibrary || [];
  const systemPresets = presets.filter(preset => preset.kind === 'system');
  const weaponPresets = presets.filter(preset => preset.kind === 'weapon');
  const shipPresets = presets.filter(preset => preset.kind === 'ship');
  const systemCards = systemPresets.map(preset => `<div class="system"><div class="row"><strong>${escapeHtml(preset.name)}</strong><span class="tag">System</span></div><p class="subtle">${escapeHtml(systemBonusText(preset))}</p><div class="actions"><button data-action="apply-upgrade-preset" data-id="${preset.id}">Install on system</button><button class="danger" data-action="delete-upgrade-preset" data-id="${preset.id}">Delete preset</button></div></div>`).join('');
  const weaponCards = weaponPresets.map(preset => `<div class="system"><div class="row"><strong>${escapeHtml(preset.name)}</strong><span class="tag">Weapon</span></div><p class="subtle">To Hit ${signed(preset.toHit)} · Damage ${signed(preset.damage)}</p><div class="actions"><button data-action="apply-upgrade-preset" data-id="${preset.id}">Install on weapon</button><button class="danger" data-action="delete-upgrade-preset" data-id="${preset.id}">Delete preset</button></div></div>`).join('');
  const shipCards = shipPresets.map(preset => `<div class="system"><div class="row"><strong>${escapeHtml(preset.name)}</strong><span class="tag">Ship-wide</span></div><p class="subtle">Hull ${signed(preset.hull)} · Shields ${signed(preset.shields)} · AC ${signed(preset.ac || 0)} · To Hit ${signed(preset.toHit)} · Damage ${signed(preset.damage)} · Magazine ${signed(preset.maxAmmo)} · Reserve ${signed(preset.reserveAmmo)} · Fuel ${signed(preset.fuel||0)} · Travel speed ${signed(preset.travelSpeed||0)}%</p><div class="actions"><button data-action="apply-upgrade-preset" data-id="${preset.id}">Install on ship</button><button class="danger" data-action="delete-upgrade-preset" data-id="${preset.id}">Delete preset</button></div></div>`).join('');
  return `<div class="content-grid">
    <article class="card full"><h3>Upgrade Library <span class="tag">DM presets</span></h3><p class="subtle">Saved presets remain available when you start a new encounter and are included in downloaded save files.</p><div class="actions"><button data-action="create-system-preset">Create system preset</button><button data-action="create-weapon-preset">Create weapon preset</button><button data-action="create-ship-preset">Create ship preset</button></div></article>
    <article class="card full"><h3>System upgrade presets</h3><div class="system-grid">${systemCards || empty('No saved system upgrades. Save one from the Workshop or create a preset here.')}</div></article>
    <article class="card wide"><h3>Weapon upgrade presets</h3><div class="system-grid">${weaponCards || empty('No saved weapon upgrades. Save one from the Workshop or create a preset here.')}</div></article>
    <article class="card"><h3>Ship upgrade presets</h3><div class="system-grid">${shipCards || empty('No saved ship upgrades.')}</div></article>
  </div>`;
}

const enemyFoldStates = new Map();
document.addEventListener('toggle', event => {
  const el = event.target;
  if (el.matches?.('details[data-enemy-fold]')) enemyFoldStates.set(`${el.dataset.enemyId}:${el.dataset.enemyFold}`, el.open);
}, true);

function renderDmEnemy(enemy) {
  const hull = enemy.systems.reduce((n,s)=>n+s.current,0), maxHull=enemy.systems.reduce((n,s)=>n+s.max,0);
  const reveals = enemy.reveals || {};
  return `<div class="list-item"><div class="row"><strong>${escapeHtml(enemy.name)}</strong><span class="tag">Hull ${hull}/${maxHull} · Shields ${enemy.shields.current}/${enemy.shields.max}</span></div>
  <div class="actions"><button class="compact" data-action="edit-enemy" data-id="${enemy.id}">Stats</button><button class="compact" data-action="enemy-system" data-id="${enemy.id}">Add system</button><button class="compact" data-action="enemy-weapon" data-id="${enemy.id}">Add weapon</button><button class="compact ghost" data-action="save-template" data-id="${enemy.id}">Save as preset</button><button class="compact danger" data-action="remove-enemy" data-id="${enemy.id}">Delete enemy ship</button></div>
  <div class="disclosure-panel"><p class="subtle"><strong>Lookout disclosure.</strong> Hull and Shields leave the server as percentages; revealed systems leave as name + percentage; weapons leave as names/types only.</p><div class="disclosure-grid"><label class="disclosure-toggle"><input type="checkbox" data-reveal="hull" data-enemy="${enemy.id}" ${reveals.hull?'checked':''}><span><strong>Hull %</strong><small>Percentage only</small></span></label><label class="disclosure-toggle"><input type="checkbox" data-reveal="shields" data-enemy="${enemy.id}" ${reveals.shields?'checked':''}><span><strong>Shield %</strong><small>Percentage only</small></span></label><label class="disclosure-toggle"><input type="checkbox" data-reveal="ac" data-enemy="${enemy.id}" ${reveals.ac?'checked':''}><span><strong>Armor Class</strong><small>Current AC only</small></span></label><label class="disclosure-toggle"><input type="checkbox" data-reveal="weapons" data-enemy="${enemy.id}" ${reveals.weapons?'checked':''}><span><strong>Weapon names</strong><small>Names/types only</small></span></label></div></div>
  <details class="enemy-fold" data-enemy-fold="systems" data-enemy-id="${enemy.id}" ${enemyFoldStates.get(`${enemy.id}:systems`) === false ? '' : 'open'}><summary>Ship Systems (${enemy.systems.length})</summary><div class="system-grid">${enemy.systems.map(s => systemCard({...s,percent:Math.round(s.current/s.max*100),condition:s.current<=0?'Destroyed':s.current<s.max*.5?'Heavily Damaged':s.current<s.max?'Damaged':'Pristine'}, `<label class="disclosure-toggle compact-toggle"><input type="checkbox" data-reveal-system="${s.id}" data-enemy="${enemy.id}" ${(reveals.systems || []).includes(s.id)?'checked':''}><span><strong>Show system %</strong><small>Name and integrity percentage only</small></span></label><div class="actions"><button class="compact" data-action="edit-enemy-system" data-enemy="${enemy.id}" data-id="${s.id}">Edit</button><button class="compact danger" data-action="remove-enemy-system" data-enemy="${enemy.id}" data-id="${s.id}">Remove</button></div>`)).join('')}</div></details>
  <details class="enemy-fold" data-enemy-fold="weapons" data-enemy-id="${enemy.id}" ${enemyFoldStates.get(`${enemy.id}:weapons`) === false ? '' : 'open'}><summary>Ship Weapons (${enemy.weapons.length})</summary><div class="list">${enemy.weapons.map(w=>`<div class="list-item"><span>${escapeHtml(w.name)} · ${escapeHtml(w.damage)} · To Hit ${signed(w.toHit || 0)} · ${escapeHtml(w.mount)}</span><div class="actions"><button class="compact" data-action="edit-enemy-weapon" data-enemy="${enemy.id}" data-id="${w.id}">Edit</button><button class="compact danger" data-action="remove-enemy-weapon" data-enemy="${enemy.id}" data-id="${w.id}">Remove</button></div></div>`).join('')}</div></details></div>`;
}

function renderTemplates() {
  const cards = state.templates.map(template => {
    const hull = (template.systems || []).reduce((total, system) => total + Number(system.current || 0), 0);
    const maxHull = (template.systems || []).reduce((total, system) => total + Number(system.max || 0), 0);
    const systems = (template.systems || []).map(system => `<div class="preset-line preset-system-line"><strong>${escapeHtml(system.name)}</strong><span>${system.current}/${system.max} HP</span><span>${percentageLabel(system.current, system.max)} integrity</span><div class="preset-line-actions"><button class="compact" data-action="edit-template-system" data-template="${template.id}" data-id="${system.id}">Edit</button><button class="compact danger" data-action="remove-template-system" data-template="${template.id}" data-id="${system.id}">Remove</button></div></div>`).join('');
    const weapons = (template.weapons || []).map(weapon => `<div class="preset-line preset-weapon-line"><strong>${escapeHtml(weapon.name)}</strong><span>${escapeHtml(weapon.damage)} · To Hit ${signed(weapon.toHit || 0)}</span><span>${escapeHtml(weapon.mount)} · Ammo ${weapon.ammo}/${weapon.baseMaxAmmo} · Reserve ${weapon.reserveAmmo}/${weapon.baseMaxReserveAmmo}</span><div class="preset-line-actions"><button class="compact" data-action="edit-template-weapon" data-template="${template.id}" data-id="${weapon.id}">Edit</button><button class="compact danger" data-action="remove-template-weapon" data-template="${template.id}" data-id="${weapon.id}">Remove</button></div></div>`).join('');
    return `<article class="card full preset-card"><div class="row"><div><h3>${escapeHtml(template.name)}</h3><p class="subtle">Reusable enemy ship preset · Hull ${hull}/${maxHull} · Shields ${template.shields.current}/${template.shields.max} · AC ${template.ac} · ${escapeHtml(template.range)} · ${escapeHtml(template.threat)}</p></div><span class="tag">${template.systems?.length || 0} systems · ${template.weapons?.length || 0} weapons</span></div><div class="actions"><button data-action="add-template" data-id="${template.id}">Add independent copy</button><button class="compact" data-action="edit-template" data-id="${template.id}">Edit preset stats</button><button class="compact" data-action="template-system" data-id="${template.id}">Add system</button><button class="compact" data-action="template-weapon" data-id="${template.id}">Add weapon</button><button class="danger" data-action="delete-template" data-id="${template.id}">Delete preset</button></div><section class="preset-section"><h4>Preset systems <span class="tag">one system per line</span></h4><div class="preset-lines">${systems || empty('No systems saved.')}</div></section><section class="preset-section"><h4>Preset weapons</h4><div class="preset-lines">${weapons || empty('No weapons saved.')}</div></section></article>`;
  }).join('');
  return `<div class="content-grid"><article class="card full"><h3>Enemy Presets / Created Ships</h3><p class="subtle">Save a configured enemy as a reusable preset, edit the preset independently, and add fresh copies to any encounter. Systems and weapons use compact horizontal lines instead of bulky columns. Presets are included in campaign downloads and DM local autosaves.</p><div class="actions"><button data-action="save-enemy-preset" ${state.enemies.length ? '' : 'disabled'}>Save encounter enemy as preset</button></div></article>${cards || `<article class="card full">${empty('No enemy presets saved yet. Configure an enemy, then save it here or from the Enemies/Workshop tabs.')}</article>`}</div>`;
}

function percentageLabel(current, maximum) {
  return `${maximum > 0 ? Math.round((Number(current) / Number(maximum)) * 100) : 0}%`;
}

function combatSystemRows(systems = []) {
  return systems.map(system => `<div class="combat-detail-line"><strong>${escapeHtml(system.name)}</strong><span>${system.current}/${system.max} HP</span><span>${percentageLabel(system.current, system.max)}</span></div>`).join('') || empty('No systems installed.');
}

function combatWeaponRows(weapons = [], playerShip = false) {
  return weapons.map(weapon => {
    const damage = playerShip ? weapon.effectiveDamage : weapon.damage;
    const loadedMax = playerShip ? weapon.maxAmmo : weapon.baseMaxAmmo;
    const reserveMax = playerShip ? weapon.maxReserveAmmo : weapon.baseMaxReserveAmmo;
    const attack = playerShip ? ` · To Hit ${signed(weapon.attackModifier)} (base ${signed(weapon.toHit || 0)}) · Damage ${signed(weapon.damageBonus)}` : ` · To Hit ${signed(weapon.toHit || 0)}`;
    return `<div class="combat-detail-line"><strong>${escapeHtml(weapon.name)}</strong><span>${escapeHtml(damage)}${attack}</span><span>${escapeHtml(weapon.mount)} · Mag ${weapon.ammo}/${loadedMax} · Reserve ${weapon.reserveAmmo}/${reserveMax}</span></div>`;
  }).join('') || empty('No weapons installed.');
}

function enemyAttackControls(enemy) {
  const liveDrones = (state.drones || []).filter(drone => Number(drone.current) > 0);
  const targets = [
    { value: 'player-ship', label: `${state.ship.name} · Player ship` },
    ...liveDrones.map(drone => ({ value: `drone:${drone.id}`, label: `${drone.name} · Allied drone ${drone.current}/${drone.max} HP` }))
  ];
  const weapons = (enemy.weapons || []).map(weapon => ({
    value: weapon.id,
    label: `${weapon.name} · ${weapon.damage} · Mag ${weapon.ammo}/${weapon.baseMaxAmmo} · Reserve ${weapon.reserveAmmo}/${weapon.baseMaxReserveAmmo}`
  }));
  const reloads = (enemy.weapons || []).map(weapon => `<button type="button" class="compact ghost" data-action="enemy-reload" data-enemy="${enemy.id}" data-id="${weapon.id}" ${Number(weapon.ammo) >= Number(weapon.baseMaxAmmo) || Number(weapon.reserveAmmo) <= 0 || weapon.status === 'Destroyed' ? 'disabled' : ''}>Reload ${escapeHtml(weapon.name)}</button>`).join('');
  return `<section class="enemy-attack-panel"><div><p class="eyebrow">DM ENEMY CONTROL</p><h4>Attack a player-side target</h4><p class="subtle">Choose this enemy's weapon and a target. Firing consumes one loaded round; player-ship shields absorb damage first, while drones lose HP directly.</p></div><form class="enemy-attack-form" data-enemy="${enemy.id}"><label>Enemy weapon<select name="weaponId" required><option value="">Select weapon…</option>${weapons.map(item => option(item, '')).join('')}</select></label><label>Player-side target<select name="target" required>${targets.map(item => option(item, '')).join('')}</select></label><label>Rolled damage<input class="quick-number" name="damage" type="number" min="1" placeholder="Enter total" data-allow-blank="true" required></label><button type="submit" ${weapons.length ? '' : 'disabled'}>Fire selected weapon</button></form><div class="actions enemy-reload-actions">${reloads || '<span class="subtle">This enemy has no weapons to reload.</span>'}</div></section>`;
}

function renderCombatTracker() {
  const tracker = state.combatTracker || {includePlayerShip:false,round:1,activeCombatantId:null,initiatives:{},lastEnemyRoll:null,lastDroneRoll:null,enforceDroneTurns:false};
  const combatants = state.enemies.map(enemy => ({id:enemy.id,name:enemy.name,kind:'enemy',enemy}));
  for (const drone of state.drones || []) combatants.push({id:drone.id,name:drone.name,kind:'drone',drone});
  if (tracker.includePlayerShip) combatants.push({id:'player-ship',name:state.ship.name,kind:'player'});
  combatants.sort((a, b) => Number(tracker.initiatives[b.id] || 0) - Number(tracker.initiatives[a.id] || 0) || a.name.localeCompare(b.name));
  const active = combatants.find(combatant => combatant.id === tracker.activeCombatantId);
  const cards = combatants.map(combatant => {
    const initiative = Number(tracker.initiatives[combatant.id] || 0);
    const isActive = combatant.id === tracker.activeCombatantId;
    if (combatant.kind === 'player') {
      return `<article class="card full combat-card ${isActive ? 'active-combatant' : ''}"><div class="combat-card-header"><div><p class="eyebrow">PLAYER SHIP</p><h3>${escapeHtml(state.ship.name)}</h3></div><div class="actions"><span class="tag ${isActive ? 'good' : ''}">${isActive ? 'ACTIVE TURN' : `Initiative ${initiative}`}</span><button class="compact" data-action="set-combat-initiative" data-id="player-ship">Set initiative</button><button class="compact ghost" data-action="set-active-combatant" data-id="player-ship">Make active</button><button class="compact danger" data-action="toggle-player-combatant" data-include="false">Remove player ship</button></div></div><div class="combat-stats"><span><b>Hull</b> ${state.ship.hull.current}/${state.ship.hull.max}</span><span><b>Shields</b> ${state.ship.shields.current}/${state.ship.shields.max}</span><span><b>AC</b> ${state.ship.ac.total}</span><span><b>Speed</b> ${state.pilot.speed}/${state.pilot.maxSpeed}</span></div><details open><summary>Systems · ${state.ship.systems.length}</summary><div class="combat-detail-lines">${combatSystemRows(state.ship.systems)}</div></details><details open><summary>Weapons · ${state.ship.weapons.length}</summary><div class="combat-detail-lines">${combatWeaponRows(state.ship.weapons, true)}</div></details></article>`;
    }
    if (combatant.kind === 'drone') {
      const drone = combatant.drone;
      return `<article class="card full combat-card drone-combatant ${isActive ? 'active-combatant' : ''}"><div class="combat-card-header"><div><p class="eyebrow">PLAYER SIDE · ALLIED DRONE</p><h3>${escapeHtml(drone.name)}</h3></div><div class="actions"><span class="tag ${isActive ? 'good' : ''}">${isActive ? 'ACTIVE TURN' : `Initiative ${initiative}`}</span><button class="compact" data-action="set-combat-initiative" data-id="${drone.id}">Set initiative</button><button class="compact ghost" data-action="set-active-combatant" data-id="${drone.id}">Make active</button><button class="compact ghost" data-action="save-drone-preset" data-id="${drone.id}">Save preset</button><button class="compact danger" data-action="remove-drone" data-id="${drone.id}">Remove drone</button></div></div><div class="combat-stats"><span><b>HP</b> ${drone.current}/${drone.max}</span><span><b>AC</b> ${drone.ac}</span><span><b>Side</b> Players</span><span><b>Controller</b> ${escapeHtml(drone.controllerName || 'Unassigned')}</span></div>${drone.notes ? `<p class="subtle">${escapeHtml(drone.notes)}</p>` : ''}<details open><summary>Weapons · ${drone.weapons.length}</summary><div class="combat-detail-lines">${combatWeaponRows(drone.weapons)}</div></details></article>`;
    }
    const enemy = combatant.enemy;
    const hull = enemy.systems.reduce((total, system) => total + Number(system.current || 0), 0);
    const maxHull = enemy.systems.reduce((total, system) => total + Number(system.max || 0), 0);
    return `<article class="card full combat-card ${isActive ? 'active-combatant' : ''}"><div class="combat-card-header"><div><p class="eyebrow">ENEMY SHIP</p><h3>${escapeHtml(enemy.name)}</h3></div><div class="actions"><span class="tag ${isActive ? 'good' : ''}">${isActive ? 'ACTIVE TURN' : `Initiative ${initiative}`}</span><button class="compact" data-action="set-combat-initiative" data-id="${enemy.id}">Set initiative</button><button class="compact ghost" data-action="set-active-combatant" data-id="${enemy.id}">Make active</button><button class="compact danger" data-action="remove-enemy" data-id="${enemy.id}">Delete enemy ship</button></div></div><div class="combat-stats"><span><b>Hull</b> ${hull}/${maxHull}</span><span><b>Shields</b> ${enemy.shields.current}/${enemy.shields.max}</span><span><b>AC</b> ${enemy.ac}</span><span><b>Range</b> ${escapeHtml(enemy.range)}</span><span><b>Threat</b> ${escapeHtml(enemy.threat)}</span></div>${enemy.notes ? `<p class="subtle">${escapeHtml(enemy.notes)}</p>` : ''}<details open><summary>Systems · ${enemy.systems.length}</summary><div class="combat-detail-lines">${combatSystemRows(enemy.systems)}</div></details><details open><summary>Weapons · ${enemy.weapons.length}</summary><div class="combat-detail-lines">${combatWeaponRows(enemy.weapons)}</div></details>${enemyAttackControls(enemy)}</article>`;
  }).join('');
  const rollSummary = tracker.lastEnemyRoll?.rolls?.length ? tracker.lastEnemyRoll.rolls.map(roll => `${escapeHtml(roll.name)}: <b>${roll.total}</b>`).join(' · ') : 'No enemy initiatives rolled yet.';
  const droneRollSummary = tracker.lastDroneRoll?.rolls?.length ? tracker.lastDroneRoll.rolls.map(roll => `${escapeHtml(roll.name)}: <b>${roll.total}</b>`).join(' · ') : 'No allied drone initiatives rolled yet.';
  return `<div class="content-grid"><article class="card full combat-toolbar"><div><p class="eyebrow">DM ONLY</p><h3>Combat Tracker · Round ${tracker.round}</h3><p class="subtle">Every encounter enemy appears automatically with exact stats and weapons, and every player-side drone appears automatically as an allied combatant. Add the player ship when it joins the initiative order.</p></div><div class="actions"><button data-action="roll-enemy-initiatives" ${state.enemies.length ? '' : 'disabled'}>Roll all enemy initiatives</button><button data-action="roll-drone-initiatives" ${(state.drones || []).length ? '' : 'disabled'}>Roll all drone initiatives</button><button data-action="toggle-drone-turn-enforcement" data-value="${tracker.enforceDroneTurns ? 'false' : 'true'}">${tracker.enforceDroneTurns ? 'Disable' : 'Enable'} Drone Controller turn enforcement</button><button data-action="toggle-player-combatant" data-include="true" ${tracker.includePlayerShip ? 'disabled' : ''}>Add player ship</button><button data-action="advance-combat-turn" ${combatants.length ? '' : 'disabled'}>Next turn</button><button class="ghost" data-action="reset-combat-tracker">Reset tracker</button><button class="ghost" data-action="open-drone-presets">Drone Presets</button></div><p class="subtle combat-roll-summary"><b>Enemies:</b> ${rollSummary}</p><p class="subtle combat-roll-summary"><b>Drones:</b> ${droneRollSummary}</p><p class="subtle"><b>Drone turns:</b> ${tracker.enforceDroneTurns ? 'Enforced — assigned players can attack or reload only on their drone turn.' : 'Open — assigned players can operate their drone at any time.'}</p><div class="active-turn-banner"><small>CURRENT TURN</small><strong>${active ? escapeHtml(active.name) : 'Not started'}</strong></div></article>${cards || `<article class="card full">${empty('No combatants yet. Add an enemy, add an allied drone, or add the player ship here.')}</article>`}<article class="card full"><div class="section-heading"><div><p class="eyebrow">QUICK DEPLOY</p><h3>Drone Presets</h3><p class="subtle">Deploy or delete saved drones without leaving the Combat Tracker.</p></div></div><div class="list">${dronePresetCards(true)}</div></article></div>`;
}

function renderSaves() {
  const backup = localStorage.getItem(`spelljammerAutosave:${session.code}`);
  let savedAt = 'No local backup';
  try { savedAt = backup ? new Date(JSON.parse(backup).savedAt).toLocaleString() : savedAt; } catch {}
  return `<div class="content-grid"><article class="card"><h3>Save encounter</h3><p class="subtle">Downloads ship systems, enemies, templates, orders, installed upgrades, the Upgrade Library, ammunition, disclosures, player-side drones, Drone Presets, Combat Tracker state, and log.</p><button data-action="save-file">Download save file</button></article><article class="card"><h3>Load encounter</h3><p class="subtle">Loading replaces the current encounter for every connected player.</p><button data-action="load-file">Choose save file</button><input id="save-file-input" class="hidden" type="file" accept="application/json,.json"></article><article class="card"><h3>Local autosave</h3><p class="subtle">Latest backup: ${escapeHtml(savedAt)}</p><button data-action="restore-backup" ${backup?'':'disabled'}>Restore local backup</button></article><article class="card"><h3>New encounter</h3><p class="subtle">Resets the room but keeps connected crew and reusable preset libraries.</p><button class="danger" data-action="new-encounter">New ship</button></article></div>`;
}

function renderLog() {
  return `<div class="content-grid"><article class="card full"><h3>Campaign log</h3><div class="log">${state.log.slice().reverse().map(entry => `<div class="log-entry"><b>${new Date(entry.at).toLocaleTimeString()}</b> · ${escapeHtml(entry.text)}</div>`).join('')}</div></article></div>`;
}

function empty(message) { return `<div class="empty">${escapeHtml(message)}</div>`; }
function option(item, selected) {
  const value = typeof item === 'object' ? item.value : item;
  const label = typeof item === 'object' ? item.label : item;
  return `<option value="${escapeHtml(value)}" ${String(value)===String(selected)?'selected':''}>${escapeHtml(label)}</option>`;
}

async function action(type, payload = {}) {
  if (requestInFlight) return;
  requestInFlight = true;
  try {
    const result = await api(`/api/rooms/${session.code}/action`, { method: 'POST', body: { type, payload } });
    state = result.state;
    render();
    showMessage(appMessage, 'Command synchronized.', 'success');
  } catch (error) {
    showMessage(appMessage, error.message, 'error');
  } finally {
    requestInFlight = false;
  }
}

function modalFields(title, fields) {
  return new Promise(resolve => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `<form class="modal"><h2>${escapeHtml(title)}</h2><div class="field-grid">${fields.map(f => `<label>${escapeHtml(f.label)}${f.type==='select'?`<select name="${f.name}">${f.options.map(v=>option(v,f.value)).join('')}</select>`:`<input name="${f.name}" type="${f.type||'text'}" value="${escapeHtml(f.value??'')}" ${f.type==='number'?'class="quick-number" inputmode="decimal"':''} ${f.placeholder!==undefined?`placeholder="${escapeHtml(f.placeholder)}"`:''} ${f.allowBlank?'data-allow-blank="true"':''} ${f.min!==undefined?`min="${f.min}"`:''}>`}</label>`).join('')}</div><div class="actions"><button type="submit">Apply</button><button type="button" class="ghost" data-cancel>Cancel</button></div></form>`;
    document.body.appendChild(backdrop);
    const form = backdrop.querySelector('form');
    form.addEventListener('submit', event => {
      event.preventDefault();
      for (const input of form.querySelectorAll('input[type="number"]')) {
        if (input.value === '' && input.dataset.allowBlank !== 'true') input.value = input.dataset.previousValue ?? '0';
      }
      const values = Object.fromEntries(new FormData(form));
      backdrop.remove();
      resolve(values);
    });
    backdrop.querySelector('[data-cancel]').addEventListener('click', () => { backdrop.remove(); resolve(null); });
    form.querySelector('input,select')?.focus();
  });
}

async function systemEditor(system = {}) {
  const values = await modalFields(system.id ? 'Edit system' : 'Add system', [
    {name:'name',label:'System name',value:system.name||''},{name:'current',label:'Current HP',type:'number',min:0,value:system.current??50},{name:'max',label:'Base maximum HP',type:'number',min:1,value:system.baseMax??system.max??50}
  ]);
  return values ? {...system,name:values.name,current:Number(values.current),max:Number(values.max)} : null;
}

async function weaponEditor(weapon = {}) {
  const values = await modalFields(weapon.id ? 'Edit weapon' : 'Add weapon', [
    {name:'name',label:'Weapon name',value:weapon.name||''},{name:'damage',label:'Damage dice',value:weapon.damage||'2d10'},{name:'toHit',label:'Base +To Hit',type:'number',value:weapon.toHit??0},{name:'mount',label:'Mount',type:'select',options:['Front','Port','Starboard','All'],value:weapon.mount||'Front'},{name:'ammo',label:'Loaded ammo',type:'number',min:0,value:weapon.ammo??4},{name:'baseMaxAmmo',label:'Base magazine capacity',type:'number',min:0,value:weapon.baseMaxAmmo??4},{name:'reserveAmmo',label:'Current reserve ammo (DM)',type:'number',min:0,value:weapon.reserveAmmo??12},{name:'baseMaxReserveAmmo',label:'Base reserve capacity',type:'number',min:0,value:weapon.baseMaxReserveAmmo??12},{name:'status',label:'Status',value:weapon.status||'Operational'}
  ]);
  return values ? {...weapon,...values,toHit:Number(values.toHit),ammo:Number(values.ammo),baseMaxAmmo:Number(values.baseMaxAmmo),reserveAmmo:Number(values.reserveAmmo),baseMaxReserveAmmo:Number(values.baseMaxReserveAmmo)} : null;
}

async function weaponUpgradeEditor(weapon, upgrade = {}, title = `Add upgrade · ${weapon.name}`) {
  const values = await modalFields(title, [
    {name:'name',label:'Upgrade name',value:upgrade.name||'Weapon upgrade'},
    {name:'toHit',label:'To Hit bonus',type:'number',value:upgrade.toHit??0},
    {name:'damage',label:'+Damage bonus',type:'number',value:upgrade.damage??0}
  ]);
  return values ? {name:values.name,toHit:Number(values.toHit),damage:Number(values.damage)} : null;
}

async function systemUpgradeEditor(system, upgrade = {}, title = `Add upgrade · ${system.name}`) {
  const values = await modalFields(title, [
    {name:'name',label:'Upgrade name',value:upgrade.name||'System upgrade'},
    {name:'hp',label:'Maximum system HP',type:'number',value:upgrade.hp??0},
    {name:'repair',label:'Repair HP per supply',type:'number',value:upgrade.repair??0},
    {name:'ac',label:'AC (Hull Structure)',type:'number',value:upgrade.ac??0},
    {name:'maxSpeed',label:'Maximum speed (Helm)',type:'number',value:upgrade.maxSpeed??0},
    {name:'toHit',label:'To Hit (Weapon Controls)',type:'number',value:upgrade.toHit??0},
    {name:'damage',label:'Damage (Weapon Controls)',type:'number',value:upgrade.damage??0},
    {name:'maxAmmo',label:'Magazine / weapon (Weapon Controls)',type:'number',value:upgrade.maxAmmo??0},
    {name:'reserveAmmo',label:'Reserve / weapon (Weapon Controls)',type:'number',value:upgrade.reserveAmmo??0},
    {name:'shields',label:'Shield capacity (Arcane Wards)',type:'number',value:upgrade.shields??0}
  ]);
  return values ? Object.fromEntries(Object.entries(values).map(([key,value]) => [key, key === 'name' ? value : Number(value)])) : null;
}

async function shipUpgradeEditor(title = 'Create ship upgrade', upgrade = {}) {
  const values = await modalFields(title, [{name:'name',label:'Name',value:upgrade.name||'Ship upgrade'},{name:'hull',label:'Hull capacity',type:'number',value:upgrade.hull??0},{name:'shields',label:'Shield capacity',type:'number',value:upgrade.shields??0},{name:'ac',label:'Armor Class bonus',type:'number',value:upgrade.ac??0},{name:'toHit',label:'To Hit bonus',type:'number',value:upgrade.toHit??0},{name:'damage',label:'+Damage bonus',type:'number',value:upgrade.damage??0},{name:'maxAmmo',label:'Magazine capacity / weapon',type:'number',value:upgrade.maxAmmo??0},{name:'reserveAmmo',label:'Reserve ammo / weapon',type:'number',value:upgrade.reserveAmmo??0},{name:'fuel',label:'Maximum fuel capacity bonus (units)',type:'number',min:0,value:upgrade.fuel??0},{name:'travelSpeed',label:'Interstellar travel speed bonus (%)',type:'number',min:0,value:upgrade.travelSpeed??0}]);
  return values ? Object.fromEntries(Object.entries(values).map(([key,value]) => [key, key === 'name' ? value : Number(value)])) : null;
}

async function enemyEditor(enemy = {}) {
  const values = await modalFields(enemy.id ? 'Edit enemy ship' : 'Add enemy ship', [
    {name:'name',label:'Name',value:enemy.name||''},{name:'ac',label:'Armor class',type:'number',min:0,value:enemy.ac??15},{name:'range',label:'Range',value:enemy.range||'Long'},{name:'threat',label:'Threat',value:enemy.threat||'Unknown'},{name:'shieldCurrent',label:'Current shields',type:'number',min:0,value:enemy.shields?.current??50},{name:'shieldMax',label:'Maximum shields',type:'number',min:0,value:enemy.shields?.max??50},{name:'notes',label:'Notes',value:enemy.notes||''}
  ]);
  return values ? {...enemy,name:values.name,ac:Number(values.ac),range:values.range,threat:values.threat,notes:values.notes,shields:{current:Number(values.shieldCurrent),max:Number(values.shieldMax)}} : null;
}

async function droneEditor(drone = {}) {
  const values = await modalFields(drone.id ? 'Edit allied drone' : 'Add allied drone', [
    {name:'name',label:'Drone name',value:drone.name||''},
    {name:'current',label:'Current HP',type:'number',min:0,value:drone.current??30},
    {name:'max',label:'Maximum HP',type:'number',min:1,value:drone.max??30},
    {name:'ac',label:'Armor class',type:'number',min:0,value:drone.ac??15},
    {name:'notes',label:'Notes',value:drone.notes||''}
  ]);
  return values ? {...drone,name:values.name,current:Number(values.current),max:Number(values.max),ac:Number(values.ac),notes:values.notes} : null;
}

$('#create-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (requestInFlight) return;
  const button = $('#create-room');
  requestInFlight = true;
  clearMessage(lobbyMessage);
  button.disabled = true;
  button.textContent = 'Creating secure room…';
  showMessage(lobbyMessage, 'Contacting the server…');
  try {
    const pin = $('#create-dm-pin').value.trim();
    if (!/^\d{4}$/.test(pin)) throw new Error('DM PIN must contain exactly four digits.');
    const result = await api('/api/rooms', { method: 'POST', body: { playerName: $('#create-player-name').value, shipName: $('#create-ship-name').value, dmPin: pin } });
    session = { code: result.code, sessionId: result.sessionId };
    storeSession();
    enterConsole(result.state);
    showMessage(appMessage, `Command room ${result.code} created.`, 'success');
  } catch (error) {
    showMessage(lobbyMessage, error.message, 'error');
    setNetwork('offline', 'Create request failed');
  } finally {
    requestInFlight = false;
    button.disabled = false;
    button.textContent = 'Create command room';
  }
});

$('#join-role').addEventListener('change', event => $('#join-pin-row').classList.toggle('hidden', event.target.value !== 'dm'));
$('#join-code').addEventListener('input', event => event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,5));

$('#join-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (requestInFlight) return;
  requestInFlight = true;
  const button = $('#join-room');
  button.disabled = true;
  button.textContent = 'Joining…';
  try {
    const code = $('#join-code').value.trim().toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code)) throw new Error('Enter the five-character room code.');
    const result = await api(`/api/rooms/${code}/join`, { method: 'POST', body: { playerName: $('#join-player-name').value, role: $('#join-role').value, dmPin: $('#join-dm-pin').value } });
    session = { code, sessionId: result.sessionId };
    storeSession();
    enterConsole(result.state);
  } catch (error) { showMessage(lobbyMessage, error.message, 'error'); }
  finally { requestInFlight = false; button.disabled = false; button.textContent = 'Join room'; }
});

$('#leave-room').addEventListener('click', () => leaveRoom());
$('#copy-code').addEventListener('click', async () => { await navigator.clipboard?.writeText(state.room.code); showMessage(appMessage, 'Room code copied.', 'success'); });
const sidebar = document.querySelector('.sidebar');
$('#nav-toggle')?.addEventListener('click', () => sidebar?.classList.toggle('open'));
document.querySelectorAll('[data-lobby-mode]').forEach(button => button.addEventListener('click', () => {
  const mode = button.dataset.lobbyMode;
  document.querySelectorAll('[data-lobby-mode]').forEach(item => item.classList.toggle('active', item === button));
  $('#join-form').classList.toggle('hidden', mode !== 'join');
  $('#create-form').classList.toggle('hidden', mode !== 'create');
}));
tabsEl.addEventListener('click', event => { const button = event.target.closest('[data-tab]'); if (!button) return; activeTab = button.dataset.tab; sidebar?.classList.remove('open'); render(); });

document.addEventListener('focusin', event => {
  const input = event.target.closest?.('input[type="number"]');
  if (!input || input.dataset.quickEditing === 'true') return;
  input.dataset.previousValue = input.value;
  input.dataset.quickEditing = 'true';
  input.value = '';
});

document.addEventListener('focusout', event => {
  const input = event.target.closest?.('input[type="number"]');
  if (!input || input.dataset.quickEditing !== 'true') return;
  if (input.value === '' && input.dataset.allowBlank !== 'true') input.value = input.dataset.previousValue ?? '0';
  delete input.dataset.previousValue;
  delete input.dataset.quickEditing;
});

contentEl.addEventListener('submit', async event => {
  event.preventDefault();
  if(event.target.id==='quest-create-form'){const d=Object.fromEntries(new FormData(event.target));await action('dmQuestUpsert',{systemIndex:Number(d.systemIndex),planetIndex:d.planetIndex===''?null:Number(d.planetIndex),title:d.title,description:d.description,reward:d.reward});return;}
  if (event.target.id === 'pilot-form') {
    const data = Object.fromEntries(new FormData(event.target));
    data.speed = Number(data.speed);
    await action('pilotUpdate', data);
  }
  if (event.target.id === 'order-form') await action('captainOrder', Object.fromEntries(new FormData(event.target)));
  if (event.target.id === 'drone-attack-form') {
    const data = Object.fromEntries(new FormData(event.target));
    const drone = (state.drones || []).find(item => item.assignedToMe);
    if (drone) await action('droneAttack', { droneId: drone.id, weaponId: data.weaponId, enemyId: data.enemyId, damage: Number(data.damage) });
  }
  if (event.target.matches('.enemy-attack-form')) {
    const data = Object.fromEntries(new FormData(event.target));
    const [targetType, targetId = ''] = String(data.target).split(':');
    await action('dmEnemyAttack', {
      enemyId: event.target.dataset.enemy,
      weaponId: data.weaponId,
      targetType,
      targetId,
      damage: Number(data.damage)
    });
  }
});

contentEl.addEventListener('change', async event => {
  const input = event.target;
  if(input.id==='quest-system-filter'){questSystemFilter=input.value;render();return;}
  if(input.id==='quest-create-system'){updateQuestPlanetOptions();return;}
  if(input.matches('[data-quest-status]')){await action('dmQuestUpdate',{id:input.dataset.questStatus,status:input.value});return;}
  if (input.id === 'pilot-destination-system') pilotDestinationSystem = Number(input.value);
  if (input.id === 'pilot-destination-planet') pilotDestinationPlanet = input.value === '' ? null : Number(input.value);
  if (['pilot-destination-system','pilot-destination-planet'].includes(input.id)) { render(); return; }
  if (input.matches('[data-reveal]')) await action('dmSetReveal', { enemyId: input.dataset.enemy, field: input.dataset.reveal, value: input.checked });
  if (input.matches('[data-reveal-system]')) await action('dmSetReveal', { enemyId: input.dataset.enemy, field: 'system', systemId: input.dataset.revealSystem, value: input.checked });
  if (input.matches('[data-drone-assignment]')) await action('dmAssignDroneController', { droneId: input.dataset.droneAssignment, sessionId: input.value });
  if (input.id === 'save-file-input' && input.files[0]) {
    try {
      const parsed = JSON.parse(await input.files[0].text());
      if (confirm('Load this save for every connected player?')) await action('dmLoadState', { state: parsed });
    } catch { showMessage(appMessage, 'That file is not valid Spelljammer JSON.', 'error'); }
  }
});

contentEl.addEventListener('click', async event => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const kind = button.dataset.action, id = button.dataset.id, enemyId = button.dataset.enemy, droneId = button.dataset.drone, weaponId = button.dataset.weapon, systemId = button.dataset.system, templateId = button.dataset.template;
  if(kind==='quest-reveal'){await action('dmQuestUpdate',{id,revealed:button.dataset.value==='true'});return;}
  if(kind==='quest-delete'&&confirm('Delete this custom quest?')){await action('dmQuestDelete',{id});return;}
  if(kind==='quest-edit'){const q=state.quests.find(q=>q.id===id);if(!q)return;const title=prompt('Quest title',q.title);if(title===null)return;const description=prompt('Quest description',q.description);if(description===null)return;const reward=prompt('Quest reward',q.reward);if(reward===null)return;await action('dmQuestUpsert',{...q,title,description,reward});return;}
  if (kind === 'pilot-show-universe') { await action('atlasMapView', {view:'universe'}); return; }
  if (kind === 'pilot-show-system') { await action('atlasMapView', {view:'system'}); return; }
  if (kind === 'pilot-travel-system' && pilotDestinationSystem !== null) {
    await action('atlasTravel', {system:pilotDestinationSystem, planet:null});
    pilotDestinationPlanet = null;
    return;
  }
  if (kind === 'pilot-travel-planet' && pilotDestinationPlanet !== null) {
    await action('atlasTravel', {system:state.ship.navigation.system, planet:pilotDestinationPlanet});
    return;
  }
  if (kind === 'change-role') {
    const values = await modalFields('Change role', [{name:'role',label:'Role',type:'select',options:state.roles,value:state.me.role}]);
    if (values) await action('changeRole', values);
  }
  if (kind === 'select-target') await action('selectTarget', { enemyId: id });
  if (kind === 'fire') {
    const target = state.enemies.find(e => e.id === state.me.targetId);
    const weapon = state.ship.weapons.find(w => w.id === id);
    const values = await modalFields(`Fire at ${target?.name || 'target'}`, [{name:'damage',label:`Rolled dice total before automatic ${signed(weapon?.damageBonus || 0)} damage bonus`,type:'number',min:1,value:1}]);
    if (values) await action('fireWeapon', { weaponId: id, enemyId: state.me.targetId, damage: Number(values.damage) });
  }
  if (kind === 'reload') await action('reloadWeapon', { weaponId: id });
  if (kind === 'enemy-reload') await action('dmEnemyReload', { enemyId, weaponId: id });
  if (kind === 'repair-system') await action('repairSystem', { systemId: id });
  if (kind === 'repair-hull') await action('repairHull');
  if (kind === 'order-status') await action('orderStatus', { orderId: id, status: button.dataset.status });
  if (kind === 'incoming-damage') {
    const values = await modalFields('Apply incoming damage', [{name:'damage',label:'Damage',type:'number',min:1,value:10},{name:'bypassShields',label:'Bypass shields? (yes/no)',value:'no'}]);
    if (values) await action('dmApplyDamage', { damage:Number(values.damage), bypassShields:/^y/i.test(values.bypassShields) });
  }
  if (kind === 'edit-resources') {
    const values = await modalFields('Edit resources', [{name:'shieldCurrent',label:'Current shields',type:'number',min:0,value:state.ship.shields.current},{name:'shieldMax',label:'Maximum shields',type:'number',min:0,value:state.ship.shields.max},{name:'supplies',label:'Repair supplies',type:'number',min:0,value:state.ship.repairSupplies}]);
    if (values) { await action('dmSetResource',{resource:'shields',current:Number(values.shieldCurrent),max:Number(values.shieldMax)}); await action('dmSetResource',{resource:'repairSupplies',current:Number(values.supplies)}); }
  }
  if (kind === 'edit-hull-ac') {
    const values = await modalFields('Hull and Shield Armor Class', [{name:'hullBaseAc',label:'Hull Structure base AC',type:'number',min:0,value:state.ship.ac.hullBase},{name:'shieldBaseAc',label:'Shield base AC',type:'number',min:0,value:state.ship.ac.shieldBase}]);
    if (values) { await action('dmSetHullBaseAc',{baseAc:Number(values.hullBaseAc)}); await action('dmSetShieldBaseAc',{baseAc:Number(values.shieldBaseAc)}); }
  }
  if (kind === 'add-system' || kind === 'edit-system') {
    const existing = state.ship.systems.find(s=>s.id===id) || {};
    const system = await systemEditor(existing); if(system) await action('dmUpsertSystem',{system});
  }
  if (kind === 'remove-system' && confirm('Remove this player-ship system?')) await action('dmRemoveSystem',{systemId:id});
  if (kind === 'add-system-upgrade') {
    const existing = state.ship.systems.find(system => system.id === id);
    const upgrade = existing ? await systemUpgradeEditor(existing) : null;
    if (upgrade) await action('dmAddSystemUpgrade',{systemId:id,upgrade});
  }
  if (kind === 'remove-system-upgrade' && confirm('Delete this upgrade from this system?')) await action('dmRemoveSystemUpgrade',{systemId,upgradeId:id});
  if (kind === 'save-system-upgrade-preset') {
    const system = state.ship.systems.find(item => item.id === systemId);
    const upgrade = system?.upgrades?.find(item => item.id === id);
    if (upgrade) await action('dmSaveUpgradePreset',{preset:{...upgrade,kind:'system',id:undefined}});
  }
  if (kind === 'add-weapon' || kind === 'edit-weapon') {
    const existing = state.ship.weapons.find(w=>w.id===id) || {};
    const weapon = await weaponEditor(existing); if(weapon) await action('dmUpsertWeapon',{weapon});
  }
  if (kind === 'add-weapon-upgrade') {
    const existing = state.ship.weapons.find(w=>w.id===id);
    const upgrade = existing ? await weaponUpgradeEditor(existing) : null;
    if (upgrade) await action('dmAddWeaponUpgrade',{weaponId:id,upgrade});
  }
  if (kind === 'remove-weapon-upgrade' && confirm('Delete this upgrade from this weapon?')) await action('dmRemoveWeaponUpgrade',{weaponId,upgradeId:id});
  if (kind === 'save-weapon-upgrade-preset') {
    const weapon = state.ship.weapons.find(item => item.id === weaponId);
    const upgrade = weapon?.upgrades?.find(item => item.id === id);
    if (upgrade) await action('dmSaveUpgradePreset',{preset:{kind:'weapon',name:upgrade.name,toHit:upgrade.toHit,damage:upgrade.damage}});
  }
  if (kind === 'open-upgrade-library') { activeTab = 'library'; render(); }
  if (kind === 'remove-weapon' && confirm('Remove this weapon?')) await action('dmRemoveWeapon',{weaponId:id});
  if (kind === 'add-upgrade') {
    const upgrade = await shipUpgradeEditor('Install player-ship upgrade');
    if(upgrade) await action('dmAddUpgrade',{upgrade});
  }
  if (kind === 'save-ship-upgrade-preset') {
    const upgrade = state.ship.upgrades.find(item => item.id === id);
    if (upgrade) await action('dmSaveUpgradePreset',{preset:{...upgrade,kind:'ship',id:undefined}});
  }
  if (kind === 'remove-upgrade' && confirm('Remove this upgrade?')) await action('dmRemoveUpgrade',{upgradeId:id});
  if (kind === 'create-weapon-preset') {
    const firstWeapon = state.ship.weapons[0] || {name:'Weapon'};
    const preset = await weaponUpgradeEditor(firstWeapon, {}, 'Create weapon upgrade preset');
    if (preset) await action('dmSaveUpgradePreset',{preset:{...preset,kind:'weapon'}});
  }
  if (kind === 'create-system-preset') {
    const firstSystem = state.ship.systems[0] || {name:'System'};
    const preset = await systemUpgradeEditor(firstSystem, {}, 'Create system upgrade preset');
    if (preset) await action('dmSaveUpgradePreset',{preset:{...preset,kind:'system'}});
  }
  if (kind === 'create-ship-preset') {
    const preset = await shipUpgradeEditor('Create ship upgrade preset');
    if (preset) await action('dmSaveUpgradePreset',{preset:{...preset,kind:'ship'}});
  }
  if (kind === 'apply-upgrade-preset') {
    const preset = (state.upgradeLibrary || []).find(item => item.id === id);
    if (preset?.kind === 'system') {
      if (!state.ship.systems.length) showMessage(appMessage, 'Add a player system before installing this preset.', 'error');
      else {
        const values = await modalFields(`Install ${preset.name}`, [{name:'systemId',label:'Player-ship system',type:'select',options:state.ship.systems.map(system => ({value:system.id,label:system.name})),value:state.ship.systems[0].id}]);
        if (values) await action('dmApplyUpgradePreset',{presetId:id,systemId:values.systemId});
      }
    } else if (preset?.kind === 'weapon') {
      if (!state.ship.weapons.length) showMessage(appMessage, 'Add a player weapon before installing this preset.', 'error');
      else {
        const values = await modalFields(`Install ${preset.name}`, [{name:'weaponId',label:'Weapon',type:'select',options:state.ship.weapons.map(weapon => ({value:weapon.id,label:weapon.name})),value:state.ship.weapons[0].id}]);
        if (values) await action('dmApplyUpgradePreset',{presetId:id,weaponId:values.weaponId});
      }
    } else if (preset && confirm(`Install ${preset.name} on the player ship?`)) await action('dmApplyUpgradePreset',{presetId:id});
  }
  if (kind === 'delete-upgrade-preset' && confirm('Delete this saved preset? Installed upgrades will not be affected.')) await action('dmDeleteUpgradePreset',{presetId:id});
  if (kind === 'toggle-player-combatant') await action('dmTogglePlayerCombatant',{include:button.dataset.include === 'true'});
  if (kind === 'roll-enemy-initiatives') await action('dmRollEnemyInitiatives');
  if (kind === 'roll-drone-initiatives') await action('dmRollDroneInitiatives');
  if (kind === 'toggle-drone-turn-enforcement') await action('dmSetDroneTurnEnforcement',{value:button.dataset.value === 'true'});
  if (kind === 'set-combat-initiative') {
    const initiatives = state.combatTracker?.initiatives || {};
    const current = Object.hasOwn(initiatives, id) ? initiatives[id] : '';
    const values = await modalFields('Set combat initiative', [{name:'initiative',label:'Initiative',type:'number',value:current,placeholder:'Enter initiative',allowBlank:true}]);
    if (values && values.initiative !== '') await action('dmSetCombatantInitiative',{combatantId:id,initiative:Number(values.initiative)});
  }
  if (kind === 'set-active-combatant') await action('dmSetActiveCombatant',{combatantId:id});
  if (kind === 'advance-combat-turn') await action('dmAdvanceCombatTurn');
  if (kind === 'reset-combat-tracker' && confirm('Reset the round, active turn, and all initiative values?')) await action('dmResetCombatTracker');
  if (kind === 'add-drone') { const drone=await droneEditor(); if(drone) await action('dmAddDrone',{drone}); }
  if (kind === 'edit-drone') { const drone=(state.drones||[]).find(item=>item.id===id); const update=await droneEditor(drone); if(update) await action('dmUpdateDrone',{drone:update}); }
  if (kind === 'remove-drone' && confirm('Remove this allied drone?')) await action('dmRemoveDrone',{droneId:id});
  if (kind === 'drone-reload') await action('droneReload',{droneId,weaponId:id});
  if (kind === 'drone-weapon' || kind === 'edit-drone-weapon') {
    const drone=(state.drones||[]).find(item=>item.id===(droneId||id)); const weapon=drone?.weapons.find(item=>item.id===id)||{}; const edited=await weaponEditor(weapon); if(edited) await action('dmUpsertDroneWeapon',{droneId:drone.id,weapon:edited});
  }
  if (kind === 'remove-drone-weapon' && confirm('Remove this drone weapon?')) await action('dmRemoveDroneWeapon',{droneId,weaponId:id});
  if (kind === 'save-drone-preset') {
    const drone = (state.drones || []).find(item => item.id === id);
    const name = drone ? prompt('Drone preset name', drone.name) : '';
    if (name) await action('dmSaveDronePreset',{droneId:id,name});
  }
  if (kind === 'deploy-drone-preset') {
    const preset = (state.dronePresets || []).find(item => item.id === id);
    const name = preset ? prompt('Name for this deployed drone', preset.name) : '';
    if (name) await action('dmAddDronePreset',{presetId:id,name});
  }
  if (kind === 'delete-drone-preset' && confirm('Delete this drone preset? Deployed drones will not be affected.')) await action('dmDeleteDronePreset',{presetId:id});
  if (kind === 'open-drone-presets') { activeTab = 'drone-presets'; render(); }
  if (kind === 'open-combat-tracker') { activeTab = 'combat'; render(); }
  if (kind === 'add-enemy') { const enemy=await enemyEditor(); if(enemy) await action('dmAddEnemy',{enemy}); }
  if (kind === 'edit-enemy') { const enemy=state.enemies.find(e=>e.id===id); const update=await enemyEditor(enemy); if(update) await action('dmUpdateEnemy',{enemy:update}); }
  if (kind === 'remove-enemy' && confirm('Delete this enemy ship from the encounter and Combat Tracker?')) await action('dmRemoveEnemy',{enemyId:id});
  if (kind === 'enemy-system' || kind === 'edit-enemy-system') {
    const enemy=state.enemies.find(e=>e.id===(enemyId||id)); const system=enemy?.systems.find(s=>s.id===id)||{}; const edited=await systemEditor(system); if(edited) await action('dmUpsertEnemySystem',{enemyId:enemy.id,system:edited});
  }
  if (kind === 'remove-enemy-system' && confirm('Remove this enemy system?')) await action('dmRemoveEnemySystem',{enemyId,systemId:id});
  if (kind === 'enemy-weapon' || kind === 'edit-enemy-weapon') {
    const enemy=state.enemies.find(e=>e.id===(enemyId||id)); const weapon=enemy?.weapons.find(w=>w.id===id)||{}; const edited=await weaponEditor(weapon); if(edited) await action('dmUpsertEnemyWeapon',{enemyId:enemy.id,weapon:edited});
  }
  if (kind === 'remove-enemy-weapon' && confirm('Remove this enemy weapon?')) await action('dmRemoveEnemyWeapon',{enemyId,weaponId:id});
  if (kind === 'save-template') { const name=prompt('Template name',state.enemies.find(e=>e.id===id)?.name||'Enemy'); if(name) await action('dmSaveTemplate',{enemyId:id,name}); }
  if (kind === 'save-enemy-preset') {
    if (!state.enemies.length) showMessage(appMessage, 'Add an enemy ship before creating a preset.', 'error');
    else {
      const values = await modalFields('Save encounter enemy as preset', [
        {name:'enemyId',label:'Enemy ship',type:'select',options:state.enemies.map(enemy => ({value:enemy.id,label:enemy.name})),value:state.enemies[0].id},
        {name:'name',label:'Preset name',value:state.enemies[0].name}
      ]);
      if (values) await action('dmSaveTemplate',{enemyId:values.enemyId,name:values.name});
    }
  }
  if (kind === 'add-template') {
    const template = state.templates.find(item => item.id === id);
    const values = template ? await modalFields('Add independent enemy copy', [{name:'name',label:'Enemy name in this encounter',value:template.name}]) : null;
    if (values) await action('dmAddTemplate',{templateId:id,name:values.name});
  }
  if (kind === 'edit-template') {
    const template = state.templates.find(item => item.id === id);
    const update = template ? await enemyEditor(template) : null;
    if (update) await action('dmUpdateTemplate',{template:update});
  }
  if (kind === 'template-system' || kind === 'edit-template-system') {
    const template = state.templates.find(item => item.id === (templateId || id));
    const system = template?.systems.find(item => item.id === id) || {};
    const edited = template ? await systemEditor(system) : null;
    if (edited) await action('dmUpsertTemplateSystem',{templateId:template.id,system:edited});
  }
  if (kind === 'remove-template-system' && confirm('Remove this system from the enemy preset?')) await action('dmRemoveTemplateSystem',{templateId,systemId:id});
  if (kind === 'template-weapon' || kind === 'edit-template-weapon') {
    const template = state.templates.find(item => item.id === (templateId || id));
    const weapon = template?.weapons.find(item => item.id === id) || {};
    const edited = template ? await weaponEditor(weapon) : null;
    if (edited) await action('dmUpsertTemplateWeapon',{templateId:template.id,weapon:edited});
  }
  if (kind === 'remove-template-weapon' && confirm('Remove this weapon from the enemy preset?')) await action('dmRemoveTemplateWeapon',{templateId,weaponId:id});
  if (kind === 'delete-template' && confirm('Delete this enemy preset? Existing encounter copies will not be affected.')) await action('dmDeleteTemplate',{templateId:id});
  if (kind === 'save-file') {
    const data = await api(`/api/rooms/${session.code}/export`);
    const blob = new Blob([JSON.stringify(data,null,2)],{type:'application/json'}); const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=`${state.ship.name.replace(/[^a-z0-9]+/gi,'-').toLowerCase()}-${new Date().toISOString().slice(0,10)}.json`; a.click(); URL.revokeObjectURL(a.href);
  }
  if (kind === 'load-file') $('#save-file-input')?.click();
  if (kind === 'restore-backup') { const raw=localStorage.getItem(`spelljammerAutosave:${session.code}`); if(raw&&confirm('Restore the latest local backup?')) await action('dmLoadState',{state:JSON.parse(raw).state}); }
  if (kind === 'new-encounter') { const name=prompt('New player ship name',state.ship.name); if(name&&confirm('Reset the encounter for everyone?')) await action('dmNewState',{shipName:name}); }
});

(async function init(){
  await healthCheck();
  try {
    const storedSession = localStorage.getItem(SESSION_KEY) || LEGACY_SESSION_KEYS.map(key => localStorage.getItem(key)).find(Boolean) || 'null';
    session = JSON.parse(storedSession);
    if (session) storeSession();
    if (session?.code && session?.sessionId) {
      const restored = await api(`/api/rooms/${session.code}/state`);
      enterConsole(restored);
    }
  } catch (error) {
    session = null; storeSession(); showMessage(lobbyMessage, `Previous room unavailable: ${error.message}`, 'error');
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(()=>{});
})();

// Atlas bridge: ship navigation lives in the multiplayer room's server state.
window.addEventListener('message', async event => {
  if (event.origin !== location.origin || !session || !state || !event.data || event.data.source !== 'spelljammer-atlas') return;
  const frame = document.getElementById('atlas-frame');
  if (!frame || event.source !== frame.contentWindow) return;
  if (event.data.type === 'ready') {
    frame.contentWindow.postMessage({source:'spelljammer-console',type:'sync',navigation:state.ship.navigation,shipName:state.ship.name,role:state.me.role,atlas:state.atlas},location.origin);
  } else if (['travel','fuel','atlasUpdate'].includes(event.data.type)) {
    if (activeTab !== 'atlas-dm' || state.me.role !== 'dm') return;
    const type = event.data.type === 'travel' ? 'atlasTravel' : event.data.type === 'fuel' ? 'atlasFuel' : 'atlasUpdate';
    try { await action(type,event.data.payload); } catch (error) { console.error('Atlas navigation:',error); }
  }
});
