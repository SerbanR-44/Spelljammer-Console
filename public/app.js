'use strict';

const $ = s => document.querySelector(s);
const lobby = $('#lobby'), consoleEl = $('#console'), view = $('#view'), notice = $('#notice');
let session = JSON.parse(localStorage.getItem('spelljammerSession') || 'null');
let state = null, source = null, active = 'overview';
const stations = ['overview', 'captain', 'pilot', 'gunner', 'engineer', 'lookout', 'dm'];

const esc = value => String(value ?? '').replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
const signed = n => Number(n) >= 0 ? `+${Number(n)}` : `${Number(n)}`;
const pct = (a,b) => Math.round(100 * Number(a || 0) / Math.max(1, Number(b || 0)));
const roleName = s => s[0].toUpperCase() + s.slice(1);

function setLobbyStatus(text, kind='') { const el=$('#lobbyStatus'); el.textContent=text; el.className=`status ${kind}`; }
function flash(text, kind='success') { notice.textContent=text; notice.className=`notice ${kind}`; setTimeout(()=>notice.classList.add('hidden'),4000); }
async function request(url, options={}) {
  const res = await fetch(url, { headers:{'content-type':'application/json'}, ...options });
  const data = await res.json().catch(()=>({error:`HTTP ${res.status}`}));
  if (!res.ok) throw new Error(data.error || 'Request failed.');
  return data;
}
function saveSession(s) { session=s; localStorage.setItem('spelljammerSession',JSON.stringify(s)); }
function enter(data) {
  saveSession({ code:data.code, token:data.token, role:data.role }); state=data.state; active=data.role==='dm'?'dm':data.role;
  lobby.classList.add('hidden'); consoleEl.classList.remove('hidden'); connect(); render();
}
function leave() { source?.close(); localStorage.removeItem('spelljammerSession'); session=null; state=null; consoleEl.classList.add('hidden'); lobby.classList.remove('hidden'); }

$('#createForm').addEventListener('submit', async e => {
  e.preventDefault(); const btn=e.submitter; btn.disabled=true; setLobbyStatus('Creating command room…');
  try { const p=Object.fromEntries(new FormData(e.currentTarget)); enter(await request('/api/rooms',{method:'POST',body:JSON.stringify(p)})); setLobbyStatus('Room created.','success'); }
  catch(err){setLobbyStatus(err.message,'error')} finally{btn.disabled=false}
});
$('#joinForm').addEventListener('submit', async e => {
  e.preventDefault(); const btn=e.submitter; btn.disabled=true; const p=Object.fromEntries(new FormData(e.currentTarget)); p.code=p.code.toUpperCase(); setLobbyStatus('Joining command room…');
  try { enter(await request(`/api/rooms/${p.code}/join`,{method:'POST',body:JSON.stringify(p)})); }
  catch(err){setLobbyStatus(err.message,'error')} finally{btn.disabled=false}
});
$('#leaveBtn').addEventListener('click',leave);

function connect() {
  source?.close(); if(!session)return;
  source=new EventSource(`/api/rooms/${session.code}/events?token=${encodeURIComponent(session.token)}`);
  source.addEventListener('state',e=>{const data=JSON.parse(e.data);state=data.state;render()});
  source.onerror=()=>flash('Live link interrupted; reconnecting automatically.','error');
}
async function action(type,payload={}) {
  try { const data=await request(`/api/rooms/${session.code}/action`,{method:'POST',body:JSON.stringify({token:session.token,action:{type,payload}})}); state=data.state; render(); }
  catch(err){flash(err.message,'error')}
}

function render() {
  if(!state)return;
  $('#roomCode').textContent=session.code; $('#shipName').textContent=state.ship.name; $('#hullStat').textContent=`${state.ship.hull.current}/${state.ship.hull.max}`; $('#shieldStat').textContent=`${state.ship.shields.current}/${state.ship.shields.max}`; $('#roundStat').textContent=state.round;
  const ab=$('#alertBadge');ab.textContent=state.alert;ab.className=`badge ${state.alert}`;
  const allowed=session.role==='dm'?stations:stations.filter(x=>x!=='dm');
  $('#stationNav').innerHTML=allowed.map(s=>`<button data-nav="${s}" class="${s===active?'active':''}">${roleName(s)}</button>`).join('');
  if(!allowed.includes(active))active='overview';
  view.innerHTML=renderView(active); bindView();
}
function renderView(name) {
  if(name==='dm')return renderDM(); if(name==='gunner')return renderGunner(); if(name==='pilot')return renderPilot(); if(name==='engineer')return renderEngineer(); if(name==='lookout')return renderLookout(); if(name==='captain')return renderCaptain(); return renderOverview();
}
function title(name,sub=''){return `<div class="section-title"><div><p class="eyebrow">${esc(session.role.toUpperCase())} STATION</p><h2>${esc(name)}</h2></div><span class="muted">${esc(sub)}</span></div>`}
function progress(current,max){return `<div class="progress"><i style="width:${pct(current,max)}%"></i></div>`}
function weaponCard(w,controls=false){const b=w.bonuses;return `<article class="card weapon-card" data-weapon="${w.id}"><h3><span>${esc(w.name)}</span><span class="bonus">Hit ${signed(b.totalToHit)} · Dmg ${signed(b.totalDamage)}</span></h3><div class="weapon-meta"><span class="stat">${esc(w.damageDice)}</span><span class="stat">${esc(w.arc)}</span><span class="stat">Magazine ${w.ammo}/${w.maxAmmo}</span><span class="stat">Reserve ${w.reserve}/${w.maxReserve}</span></div><div class="bonus-breakdown"><span>TO HIT: Pilot <b>${signed(b.pilot)}</b></span><span>Ship <b>${signed(b.shipToHit)}</b></span><span>This weapon <b>${signed(b.weaponToHit)}</b></span><span>DAMAGE: Ship <b>${signed(b.shipDamage)}</b></span><span>This weapon <b>${signed(b.weaponDamage)}</b></span></div>${controls?`<div class="toolbar"><button data-action="reload" data-id="${w.id}" ${w.ammo>=w.maxAmmo||w.reserve<=0?'disabled':''}>Reload</button></div>`:''}</article>`}
function renderOverview(){return `${title('Ship Overview','Live synchronized state')}<div class="grid"><section class="card"><h3>Flight</h3><div class="stat-row"><span class="stat">Heading ${state.ship.pilot.heading}</span><span class="stat">Speed ${state.ship.pilot.speed}/${state.ship.maxSpeed}</span><span class="stat">${esc(state.ship.pilot.maneuver)}</span></div></section><section class="card"><h3>Ship-wide weapon upgrades</h3><p class="muted">These bonuses apply to every weapon. Individual weapon upgrades stack on top.</p><div class="stat-row"><span class="stat">To Hit ${signed(state.ship.upgrades.toHit)}</span><span class="stat">Damage ${signed(state.ship.upgrades.damage)}</span><span class="stat">Magazine ${signed(state.ship.upgrades.magazine)}</span><span class="stat">Reserve ${signed(state.ship.upgrades.reserve)}</span></div></section><section class="card wide"><h3>Weapons</h3><div class="grid">${state.ship.weapons.map(w=>weaponCard(w)).join('')}</div></section><section class="card wide"><h3>Combat log</h3><div class="log">${state.log.map(x=>`<div class="log-item">${esc(x.text)}<small>${new Date(x.at).toLocaleString()}</small></div>`).join('')}</div></section></div>`}
function renderCaptain(){return `${title('Captain','Orders and command')}<div class="grid"><form class="card" data-form="order"><h3>Issue order</h3><label>Order<textarea name="text" required maxlength="180"></textarea></label><button class="primary">Transmit order</button></form><section class="card"><h3>Active orders</h3>${state.orders.length?state.orders.map(o=>`<div class="log-item"><b>${esc(o.text)}</b><small>${esc(o.by)} · ${new Date(o.at).toLocaleTimeString()}</small></div>`).join(''):'<p class="muted">No orders issued.</p>'}</section></div>`}
function renderPilot(){const p=state.ship.pilot;return `${title('Pilot','Maximum speed follows Helm integrity')}<form class="card" data-form="pilot"><div class="form-row three"><label>Heading<select name="heading">${['N','NE','E','SE','S','SW','W','NW'].map(x=>`<option ${x===p.heading?'selected':''}>${x}</option>`).join('')}</select></label><label>Maneuver<select name="maneuver">${['Hold Course','Standard Turn','Hard Turn','Evasive Action','Ram'].map(x=>`<option ${x===p.maneuver?'selected':''}>${x}</option>`).join('')}</select></label><label>Speed<select name="speed">${Array.from({length:state.ship.maxSpeed+1},(_,i)=>`<option ${i===p.speed?'selected':''}>${i}</option>`).join('')}</select></label></div><button class="primary">Set course</button></form><section class="card"><h3>Current fire-control effect</h3><p>Combined Pilot modifier: <span class="bonus">${signed(state.ship.weapons[0]?.bonuses.pilot||0)} To Hit</span></p></section>`}
function renderGunner(){const enemyOptions=state.enemies.map(e=>`<option value="${e.id}">${esc(e.name)}</option>`).join('');return `${title('Gunner','Per-weapon upgrades are included automatically')}<div class="grid">${state.ship.weapons.map(w=>`${weaponCard(w,true)}<form class="card" data-form="fire"><input type="hidden" name="weaponId" value="${w.id}"><h3>Fire ${esc(w.name)}</h3><label>Target<select name="enemyId">${enemyOptions}</select></label><label>Rolled damage <input name="rolledDamage" type="number" min="0" value="0" required></label><p class="muted">Final damage: rolled damage ${signed(w.bonuses.totalDamage)} combined ship + individual weapon bonus. The hit system is selected randomly.</p><button class="primary" ${w.ammo<=0?'disabled':''}>Fire</button></form>`).join('')}</div>`}
function renderEngineer(){return `${title('Engineer','Systems remain visible and scroll independently on large screens')}<div class="grid"><section class="card systems"><h3>Ship systems</h3>${state.ship.systems.map(s=>`<div class="system"><div class="system-head"><b>${esc(s.name)}</b><span>${pct(s.current,s.max)}%</span></div>${progress(s.current,s.max)}</div>`).join('')}</section><section class="card"><h3>Ammunition stores</h3>${state.ship.weapons.map(w=>`<div class="system"><div class="system-head"><b>${esc(w.name)}</b><span>${w.ammo}/${w.maxAmmo} · reserve ${w.reserve}/${w.maxReserve}</span></div>${progress(w.ammo,w.maxAmmo)}</div>`).join('')}</section></div>`}
function renderLookout(){return `${title('Lookout','Only DM-disclosed enemy intelligence is visible')}<div class="grid">${state.enemies.map(e=>`<section class="card"><h3>${esc(e.name)}</h3><p>Hull: <b>${e.hullPercent==null?'CLASSIFIED':e.hullPercent+'%'}</b> · Shields: <b>${e.shieldPercent==null?'CLASSIFIED':e.shieldPercent+'%'}</b> · AC: <b>${e.ac==null?'CLASSIFIED':e.ac}</b></p>${e.systems.map(s=>`<div class="system"><div class="system-head"><b>${esc(s.name)}</b><span>${s.percent==null?'CLASSIFIED':s.percent+'%'}</span></div>${s.percent==null?'':`<div class="progress"><i style="width:${s.percent}%"></i></div>`}</div>`).join('')}</section>`).join('')}</div>`}
function renderDM(){return `${title('Ship Master','Configure ship-wide bonuses and each weapon independently')}<div class="grid"><form class="card wide" data-form="ship-upgrades"><h3>Overall ship upgrades</h3><p class="muted">These continue to apply to all weapons.</p><div class="form-row six">${['toHit','damage','hull','shield','magazine','reserve'].map(k=>`<label>${({toHit:'To Hit',damage:'Damage',hull:'Hull',shield:'Shields',magazine:'Magazine / weapon',reserve:'Reserve / weapon'})[k]}<input type="number" name="${k}" value="${state.ship.upgrades[k]}"></label>`).join('')}</div><button class="primary">Save ship upgrades</button></form><section class="wide"><div class="section-title"><h2>Individual weapon upgrades</h2><span class="muted">Stacks with the overall ship values</span></div><div class="grid">${state.ship.weapons.map(renderWeaponEditor).join('')}</div></section><form class="card" data-form="add-weapon"><h3>Install weapon</h3><div class="form-row"><label>Name<input name="name" required></label><label>Damage dice<input name="damageDice" value="1d10"></label><label>Arc<input name="arc" value="Any"></label><label>Base magazine<input name="baseMaxAmmo" type="number" min="1" value="1"></label><label>Base reserve<input name="baseMaxReserve" type="number" min="0" value="3"></label></div><button class="primary">Install</button></form><form class="card" data-form="damage"><h3>Incoming damage</h3><label>Amount<input name="amount" type="number" min="0" value="10"></label><label><input name="bypass" type="checkbox"> Bypass shields</label><button class="danger">Apply to random system</button></form><section class="card wide"><div class="toolbar"><button data-action="export">Export campaign</button><label class="ghost">Import save<input id="importFile" type="file" accept="application/json" hidden><button type="button" data-action="import">Choose file</button></label></div></section></div>`}
function renderWeaponEditor(w){return `<form class="card weapon-card" data-form="weapon" data-id="${w.id}"><h3>${esc(w.name)}</h3><div class="upgrade-box"><p class="eyebrow">THIS WEAPON ONLY</p><div class="form-row"><label>To Hit upgrade<input name="toHit" type="number" value="${w.upgrade.toHit}" min="-99" max="99"></label><label>Damage upgrade<input name="damage" type="number" value="${w.upgrade.damage}" min="-999" max="999"></label></div><p class="muted">Effective: Hit ${signed(w.bonuses.totalToHit)} · Damage ${signed(w.bonuses.totalDamage)}</p></div><div class="form-row"><label>Name<input name="name" value="${esc(w.name)}"></label><label>Damage dice<input name="damageDice" value="${esc(w.damageDice)}"></label><label>Arc<input name="arc" value="${esc(w.arc)}"></label><label>Loaded ammo<input name="ammo" type="number" min="0" value="${w.ammo}"></label><label>Base magazine<input name="baseMaxAmmo" type="number" min="1" value="${w.baseMaxAmmo}"></label><label>Reserve<input name="reserve" type="number" min="0" value="${w.reserve}"></label><label>Base reserve capacity<input name="baseMaxReserve" type="number" min="0" value="${w.baseMaxReserve}"></label></div><div class="toolbar"><button class="primary">Save weapon</button><button type="button" class="danger" data-action="remove-weapon" data-id="${w.id}">Remove</button></div></form>`}

function bindView(){
  document.querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>{active=b.dataset.nav;render()});
  document.querySelectorAll('[data-form]').forEach(form=>form.onsubmit=async e=>{e.preventDefault();const p=Object.fromEntries(new FormData(form));for(const k of ['speed','rolledDamage','amount','toHit','damage','hull','shield','magazine','reserve','ammo','baseMaxAmmo','baseMaxReserve'])if(k in p)p[k]=Number(p[k]);const type=form.dataset.form;if(type==='order')await action('order:add',p);if(type==='pilot')await action('pilot:set',p);if(type==='fire')await action('weapon:fire',p);if(type==='ship-upgrades')await action('ship:upgrades',p);if(type==='add-weapon')await action('weapon:add',p);if(type==='damage'){p.bypass=form.elements.bypass.checked;await action('ship:damage',p)}if(type==='weapon'){p.weaponId=form.dataset.id;await action('weapon:upgrade',{weaponId:p.weaponId,toHit:p.toHit,damage:p.damage});await action('weapon:update',p)} });
  document.querySelectorAll('[data-action="reload"]').forEach(b=>b.onclick=()=>action('weapon:reload',{weaponId:b.dataset.id}));
  document.querySelectorAll('[data-action="remove-weapon"]').forEach(b=>b.onclick=()=>confirm('Remove this weapon?')&&action('weapon:remove',{weaponId:b.dataset.id}));
  document.querySelector('[data-action="export"]')?.addEventListener('click',()=>{const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`${state.ship.name.replace(/[^a-z0-9]+/gi,'-').toLowerCase()}-save.json`;a.click();URL.revokeObjectURL(a.href)});
  document.querySelector('[data-action="import"]')?.addEventListener('click',()=>$('#importFile').click());
  $('#importFile')?.addEventListener('change',async e=>{try{const imported=JSON.parse(await e.target.files[0].text());await action('state:replace',{state:imported})}catch(err){flash(`Import failed: ${err.message}`,'error')}});
}

(async function resume(){if(!session)return;try{const data=await request(`/api/rooms/${session.code}/state`,{method:'POST',body:JSON.stringify({token:session.token})});enter({...session,...data})}catch{localStorage.removeItem('spelljammerSession')}})();
if('serviceWorker' in navigator) window.addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}));
