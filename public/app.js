(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const lobby = $('#lobby');
  const consoleEl = $('#console');
  const view = $('#view');
  const tabsEl = $('#tabs');
  const toastEl = $('#toast');
  let session = JSON.parse(localStorage.getItem('spelljammerSession') || 'null');
  let state = null;
  let activeTab = 'overview';
  let source = null;

  const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, char => ({ '&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;' })[char]);
  const signed = value => `${Number(value) >= 0 ? '+' : ''}${Number(value)}`;
  const meter = pct => `<div class="meter ${pct <= 25 ? 'danger' : pct <= 50 ? 'warning' : ''}"><span style="width:${Math.max(0, Math.min(100, pct))}%"></span></div>`;
  const option = (value, selected, label = value) => `<option value="${escapeHtml(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${escapeHtml(label)}</option>`;
  const fmtTime = value => { try { return new Date(value).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' }); } catch { return ''; } };
  const serialize = form => Object.fromEntries(new FormData(form).entries());

  function showToast(message, error = false) {
    toastEl.textContent = message;
    toastEl.classList.toggle('error-toast', error);
    toastEl.classList.remove('hidden');
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toastEl.classList.add('hidden'), 3500);
  }
  async function api(url, options = {}) {
    const response = await fetch(url, { headers: { 'Content-Type':'application/json', ...(options.headers || {}) }, ...options });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || 'Request failed.');
    return body;
  }
  async function action(type, payload = {}) {
    if (!session) return;
    try {
      await api(`/api/rooms/${session.code}/action`, {
        method:'POST',
        body:JSON.stringify({ clientId:session.clientId, role:session.role, pin:session.pin || '', type, payload })
      });
    } catch (error) { showToast(error.message, true); }
  }
  function saveSession() { localStorage.setItem('spelljammerSession', JSON.stringify(session)); }
  function openConsole(initial) {
    state = initial;
    session.role = state.role;
    saveSession();
    lobby.classList.add('hidden');
    consoleEl.classList.remove('hidden');
    connectEvents();
    render();
  }
  function connectEvents() {
    if (source) source.close();
    const params = new URLSearchParams({ clientId:session.clientId, role:session.role, pin:session.pin || '' });
    source = new EventSource(`/api/rooms/${session.code}/events?${params}`);
    source.addEventListener('state', event => {
      state = JSON.parse(event.data);
      if (state.role !== session.role) { session.role = state.role; saveSession(); }
      render();
    });
    source.onerror = () => showToast('Connection interrupted — reconnecting…', true);
  }
  function disconnect() {
    source?.close();
    localStorage.removeItem('spelljammerSession');
    session = null; state = null;
    consoleEl.classList.add('hidden');
    lobby.classList.remove('hidden');
  }

  document.querySelectorAll('.mode').forEach(button => button.addEventListener('click', () => {
    document.querySelectorAll('.mode').forEach(item => item.classList.toggle('active', item === button));
    $('#join-form').classList.toggle('hidden', button.dataset.mode !== 'join');
    $('#create-form').classList.toggle('hidden', button.dataset.mode !== 'create');
    $('#lobby-error').textContent = '';
  }));
  $('#join-form [name="role"]').addEventListener('change', event => document.querySelector('.dm-pin').classList.toggle('hidden', event.target.value !== 'DM'));
  $('#join-form').addEventListener('submit', async event => {
    event.preventDefault();
    $('#lobby-error').textContent = '';
    const data = serialize(event.target); data.code = data.code.toUpperCase().trim();
    try {
      const result = await api(`/api/rooms/${data.code}/join`, { method:'POST', body:JSON.stringify(data) });
      session = { code:result.code, clientId:result.clientId, role:data.role, pin:data.pin || '' };
      openConsole(result.state);
    } catch (error) { $('#lobby-error').textContent = error.message; }
  });
  $('#create-form').addEventListener('submit', async event => {
    event.preventDefault(); $('#lobby-error').textContent = '';
    const data = serialize(event.target);
    try {
      const result = await api('/api/rooms', { method:'POST', body:JSON.stringify(data) });
      session = { code:result.code, clientId:result.clientId, role:'DM', pin:data.pin };
      openConsole(result.state);
    } catch (error) { $('#lobby-error').textContent = error.message; }
  });
  $('#disconnect').addEventListener('click', disconnect);
  $('#role-select').addEventListener('change', async event => {
    const newRole = event.target.value;
    if (newRole === 'DM') return;
    await action('changeRole', { role:newRole });
    session.role = newRole; saveSession(); connectEvents(); activeTab = 'overview';
  });

  function availableTabs() {
    const common = [{ id:'overview', label:'Ship' }, { id:'enemies', label:'Enemies' }];
    const byRole = {
      Captain:[{ id:'bridge', label:'Bridge' }, { id:'pilot', label:'Course' }],
      Pilot:[{ id:'pilot', label:'Pilot' }],
      Gunner:[{ id:'gunner', label:'Gunner' }],
      Engineer:[{ id:'engineer', label:'Engineer' }],
      Lookout:[{ id:'lookout', label:'Lookout' }],
      DM:[{ id:'bridge', label:'Bridge' }, { id:'pilot', label:'Pilot' }, { id:'gunner', label:'Gunner' }, { id:'engineer', label:'Engineer' }, { id:'lookout', label:'Lookout' }, { id:'workshop', label:'DM Workshop' }, { id:'created', label:'Created Ships' }, { id:'saves', label:'Saves' }]
    };
    return [...common, ...(byRole[state.role] || []), { id:'log', label:'Log' }];
  }
  function renderHeader() {
    $('#ship-name').textContent = state.ship.name;
    $('#room-code').textContent = state.code;
    const roles = state.isDm ? ['DM'] : ['Captain','Pilot','Gunner','Engineer','Lookout'];
    $('#role-select').innerHTML = roles.map(role => option(role, state.role)).join('');
    const hull = state.ship.hull;
    const shields = state.ship.shieldStatus;
    const hullLabel = state.isDm ? `${hull.current}/${hull.max}` : `${hull.percentage}%`;
    const shieldLabel = state.isDm ? `${shields.current}/${shields.max}` : `${shields.percentage}%`;
    $('#status-strip').innerHTML = `
      <div class="stat"><small>Hull</small><strong>${hullLabel}</strong><span class="mini">${hull.percentage}% integrity</span></div>
      <div class="stat"><small>Shields</small><strong>${shieldLabel}</strong><span class="mini">${shields.percentage}% charge</span></div>
      <div class="stat"><small>Alert</small><strong class="alert-${state.alert}">${state.alert}</strong></div>
      <div class="stat"><small>Round / Phase</small><strong>${state.round}</strong><span class="mini">${escapeHtml(state.phase)}</span></div>
      <div class="stat"><small>Course</small><strong>${escapeHtml(state.ship.navigation.heading)} · ${state.ship.navigation.speed}</strong><span class="mini">${escapeHtml(state.ship.navigation.maneuver)}</span></div>
      <div class="stat"><small>Attack modifier</small><strong>${signed(state.ship.attackModifier)}</strong><span class="mini">all player weapons</span></div>`;
    const tabs = availableTabs();
    if (!tabs.some(tab => tab.id === activeTab)) activeTab = tabs[0].id;
    tabsEl.innerHTML = tabs.map(tab => `<button class="tab ${tab.id === activeTab ? 'active' : ''}" data-tab="${tab.id}">${tab.label}</button>`).join('');
  }
  function render() {
    if (!state) return;
    renderHeader();
    const renderers = { overview, enemies, bridge, pilot, gunner, engineer, lookout, workshop, created, saves, log };
    view.innerHTML = (renderers[activeTab] || overview)();
  }

  function systemCards(systems, repair = false) {
    return systems.map(system => {
      const pct = system.percentage ?? Math.round(system.current / system.max * 100);
      return `<article class="card"><h4>${escapeHtml(system.name)}</h4><div class="value">${pct}%</div>${meter(pct)}<p>${escapeHtml(system.condition || '')}</p>${repair && pct < 100 ? `<button class="secondary" data-action="repairSystem" data-system-id="${system.id}">REPAIR +10 HP</button>` : ''}</article>`;
    }).join('');
  }
  function overview() {
    const upgrades = state.ship.upgrades || [];
    return `<div class="grid">
      <section class="panel col-8"><div class="section-title"><div><h3>Ship systems</h3><p>Players see system integrity as percentages; exact HP is DM-only.</p></div><span class="tag">${state.ship.systems.length} SYSTEMS</span></div><div class="cards">${systemCards(state.ship.systems)}</div></section>
      <section class="panel col-4"><div class="section-title"><div><h3>Navigation</h3><p>Current Pilot solution</p></div></div>
        <div class="kv"><span>Heading</span><strong>${state.ship.navigation.heading}</strong></div><div class="kv"><span>Speed</span><strong>${state.ship.navigation.speed} / ${state.ship.maxSpeed}</strong></div><div class="kv"><span>Maneuver</span><strong>${state.ship.navigation.maneuver}</strong></div><div class="kv"><span>Firing arc</span><strong>${state.ship.navigation.engagement}</strong></div><div class="kv"><span>To Hit</span><strong>${signed(state.ship.attackModifier)}</strong></div>
      </section>
      <section class="panel col-8"><div class="section-title"><div><h3>Weapons</h3><p>Effective values include Weapon Controls integrity and upgrade bonuses.</p></div></div><div class="cards">${state.ship.weapons.map(weapon => `<article class="card"><h4>${escapeHtml(weapon.name)}</h4><div class="value">${escapeHtml(weapon.effectiveDamage)}</div><p>${weapon.arc} · ${weapon.range}</p><p>Ammo ${weapon.ammo}/${weapon.magazine}</p><span class="tag">${weapon.canFire ? 'READY' : 'INHIBITED'}</span></article>`).join('') || '<p>No weapons installed.</p>'}</div></section>
      <section class="panel col-4"><div class="section-title"><div><h3>Upgrades</h3><p>Bonuses affect every player weapon.</p></div></div>${upgrades.map(up => `<div class="card"><h4>${escapeHtml(up.name)}</h4><p>Hull ${signed(up.hullBonus)} · Shields ${signed(up.shieldBonus)}</p><p><strong>${signed(up.toHit)} To Hit · ${signed(up.damage)} Damage</strong></p></div>`).join('') || '<p class="intel-classified">NO UPGRADES INSTALLED</p>'}</section>
    </div>`;
  }
  function enemies() {
    return `<section class="panel"><div class="section-title"><div><h3>Enemy tactical board</h3><p>Select targets from the Gunner station. Exact enemy values remain filtered by the server.</p></div><span class="tag">${state.enemies.length} CONTACTS</span></div><div class="cards">${state.enemies.map(enemy => `<article class="card enemy ${enemy.estimate === 'Destroyed' ? 'destroyed' : ''}"><h4>${escapeHtml(enemy.name)}</h4><div class="value">${escapeHtml(enemy.estimate)}</div><p>${escapeHtml(enemy.range || 'Unknown range')} · ${escapeHtml(enemy.threat || 'Unknown threat')}</p><p>${escapeHtml(enemy.notes || 'No additional intelligence.')}</p>${state.isDm ? `<p>Hull ${enemy.hull.current}/${enemy.hull.max} · Shields ${enemy.shieldStatus.current}/${enemy.shieldStatus.max} · AC ${enemy.ac}</p>` : ''}</article>`).join('') || '<div class="empty"><h3>NO CONTACTS</h3><p>The DM has not added enemy ships.</p></div>'}</div></section>`;
  }
  function bridge() {
    const crew = state.members.filter(member => member.role !== 'DM');
    return `<div class="grid"><section class="panel col-5"><div class="section-title"><div><h3>Captain orders</h3><p>Orders are private to the Captain, DM, and assigned crew member.</p></div></div>
      <form class="form-stack" data-form="createOrder"><label>Crew member<select name="assignedTo" required><option value="">Select crew…</option>${crew.map(member => option(member.id, '', `${member.name} — ${member.role}`)).join('')}</select></label><label>Priority<select name="priority"><option>Routine</option><option>Priority</option><option>Emergency</option></select></label><label>Order type<input name="kind" placeholder="Repair, attack, evade…" required></label><label>Instructions<textarea name="text" required></textarea></label><button class="primary">ISSUE ORDER</button></form>
      <hr><form class="inline-form" data-form="setRound"><label>Round<input name="round" type="number" min="1" value="${state.round}"></label><label>Phase<select name="phase">${['Command','Pilot','Gunnery','Engineering','End'].map(v => option(v,state.phase)).join('')}</select></label><button class="secondary">UPDATE</button></form></section>
      <section class="panel col-7"><div class="section-title"><div><h3>Order queue</h3><p>Assigned crew can acknowledge and complete their orders.</p></div></div><div class="cards">${state.orders.map(order => `<article class="card order"><span class="tag">${escapeHtml(order.priority)}</span><h4>${escapeHtml(order.kind)} → ${escapeHtml(order.assignedName)}</h4><p>${escapeHtml(order.text)}</p><p>Status: <strong>${escapeHtml(order.status)}</strong></p><div class="button-row"><button class="secondary" data-action="orderStatus" data-order-id="${order.id}" data-status="Acknowledged">ACKNOWLEDGE</button><button class="primary" data-action="orderStatus" data-order-id="${order.id}" data-status="Completed">COMPLETE</button></div></article>`).join('') || '<p>No active orders.</p>'}</div></section></div>`;
  }
  function pilot() {
    const nav = state.ship.navigation;
    return `<div class="grid"><section class="panel col-7"><div class="section-title"><div><h3>Pilot station</h3><p>Helm integrity limits the available speed list.</p></div><span class="tag">MAX SPEED ${state.ship.maxSpeed}</span></div><form class="form-stack" data-form="setNavigation">
      <label>Heading<select name="heading">${['N','NE','E','SE','S','SW','W','NW'].map(v => option(v,nav.heading)).join('')}</select></label>
      <label>Speed<select name="speed">${Array.from({length:state.ship.maxSpeed+1},(_,i)=>option(i,nav.speed)).join('')}</select></label>
      <label>Maneuver<select name="maneuver">${['Hold Course','Standard Turn','Hard Turn','Evasive Action','Ram'].map(v => option(v,nav.maneuver)).join('')}</select></label>
      <label>Presented firing arc<select name="engagement">${['Front','Port','Starboard'].map(v => option(v,nav.engagement)).join('')}</select></label><button class="primary">COMMIT COURSE</button></form></section>
      <section class="panel col-5"><div class="section-title"><div><h3>Gunnery solution</h3><p>Speed and maneuver combine with upgrade bonuses.</p></div></div><div class="value" style="font-size:64px;color:var(--cyan);font-weight:900">${signed(state.ship.attackModifier)}</div><div class="kv"><span>Speed</span><strong>${nav.speed}</strong></div><div class="kv"><span>Maneuver</span><strong>${nav.maneuver}</strong></div><div class="kv"><span>Upgrade To Hit</span><strong>${signed(state.ship.upgradeTotals.toHit)}</strong></div><p class="notice">Weapons outside the ${nav.engagement} arc cannot fire.</p></section></div>`;
  }
  function gunner() {
    const enemyOptions = state.enemies.map(enemy => option(enemy.id, '', `${enemy.name} — ${enemy.estimate}`)).join('');
    return `<div class="grid"><section class="panel col-7"><div class="section-title"><div><h3>Gunner fire control</h3><p>Choose the enemy ship and weapon; the hit system is rolled automatically.</p></div><span class="tag">TO HIT ${signed(state.ship.attackModifier)}</span></div>
      <form class="form-stack" data-form="fireWeapon"><label>1. Enemy target<select name="enemyId" required><option value="">Select enemy…</option>${enemyOptions}</select></label><label>2. Weapon<select name="weaponId" required><option value="">Select weapon…</option>${state.ship.weapons.map(w => option(w.id,'',`${w.name} · ${w.effectiveDamage} · ammo ${w.ammo}`)).join('')}</select></label><label>3. Actual rolled damage<input name="damage" type="number" min="1" placeholder="Enter the rolled damage" required></label><button class="primary">FIRE AT SHIP</button></form>
      <p class="notice">Shields absorb damage first. The server randomly selects an operational enemy system for any remaining damage.</p></section>
      <section class="panel col-5"><div class="section-title"><div><h3>Weapon rack</h3><p>${state.ship.navigation.engagement} arc presented</p></div></div><div class="cards">${state.ship.weapons.map(w => `<article class="card"><h4>${escapeHtml(w.name)}</h4><div class="value">${escapeHtml(w.effectiveDamage)}</div><p>${w.arc} · ammo ${w.ammo}/${w.magazine}</p><span class="tag">${w.canFire ? 'READY' : 'INHIBITED'}</span>${w.ammo === 0 ? `<button class="secondary" data-action="reloadWeapon" data-weapon-id="${w.id}">RELOAD WEAPON</button>` : ''}</article>`).join('')}</div></section></div>`;
  }
  function engineer() {
    return `<div class="grid"><section class="panel col-9"><div class="section-title"><div><h3>Engineering</h3><p>Repair equipment or the most damaged hull system. Each repair spends 1 supply and restores 10 HP.</p></div><span class="tag">${state.ship.supplies} SUPPLIES</span></div><div class="cards">${systemCards(state.ship.systems,true)}</div></section><section class="panel col-3"><h3>Damage control</h3><p class="value">${state.ship.hull.percentage}%</p>${meter(state.ship.hull.percentage)}<button class="primary" data-action="repairHull">REPAIR HULL +10</button><p class="notice">The Hull button automatically repairs the system with the lowest integrity.</p></section></div>`;
  }
  function lookout() {
    return `<section class="panel"><div class="section-title"><div><h3>Lookout intelligence</h3><p>The DM reveals Hull, Shields, AC, Weapons, and each enemy system independently.</p></div><span class="tag">PERCENTAGE INTEL</span></div><div class="cards">${state.enemies.map(enemy => {
      const intel = enemy.intel || { hull:'CLASSIFIED', shields:'CLASSIFIED', ac:'CLASSIFIED', weapons:'CLASSIFIED', systems:[] };
      const weapons = Array.isArray(intel.weapons) ? intel.weapons.map(w=>`${escapeHtml(w.name)} (${escapeHtml(w.damage)})`).join('<br>') : intel.weapons;
      return `<article class="card enemy"><h4>${escapeHtml(enemy.name)}</h4><div class="kv"><span>Condition</span><strong>${escapeHtml(enemy.estimate)}</strong></div><div class="kv"><span>Hull</span><strong class="${intel.hull==='CLASSIFIED'?'intel-classified':'intel-visible'}">${escapeHtml(intel.hull)}</strong></div><div class="kv"><span>Shields</span><strong class="${intel.shields==='CLASSIFIED'?'intel-classified':'intel-visible'}">${escapeHtml(intel.shields)}</strong></div><div class="kv"><span>AC</span><strong class="${intel.ac==='CLASSIFIED'?'intel-classified':'intel-visible'}">${escapeHtml(intel.ac)}</strong></div><div class="kv"><span>Weapons</span><strong class="${intel.weapons==='CLASSIFIED'?'intel-classified':'intel-visible'}">${weapons}</strong></div><h4 style="margin-top:18px">Systems</h4>${intel.systems.map(system=>`<div class="kv"><span>${escapeHtml(system.name)}</span><strong class="${system.value==='CLASSIFIED'?'intel-classified':'intel-visible'}">${escapeHtml(system.value)}</strong></div>`).join('')}</article>`;
    }).join('') || '<div class="empty"><h3>NO CONTACTS</h3></div>'}</div></section>`;
  }
  function workshop() {
    const ship = state.ship;
    return `<div class="grid">
      <section class="panel col-4"><div class="section-title"><div><h3>Incoming damage</h3><p>The affected player system is selected randomly.</p></div></div><form class="form-stack" data-form="applyPlayerDamage"><label>Damage<input name="damage" type="number" min="1" required></label><label style="display:flex;grid-template-columns:auto 1fr;align-items:center"><input style="width:auto" name="bypassShields" type="checkbox"> Bypass shields</label><button class="danger">APPLY RANDOM DAMAGE</button></form><p class="notice">Shields absorb damage first unless bypassed. Overflow hits a random operational system.</p><hr><form class="inline-form" data-form="setResources"><label>Shields current<input name="shieldCurrent" type="number" value="${ship.shields.current}"></label><label>Shields max<input name="shieldMax" type="number" value="${ship.shields.max}"></label><label>Supplies<input name="supplies" type="number" value="${ship.supplies}"></label><button class="secondary">UPDATE</button></form></section>
      <section class="panel col-8"><div class="section-title"><div><h3>Player systems</h3><p>Exact HP is visible only here. Total hull is the sum of system HP plus upgrades.</p></div><span class="tag">HULL ${ship.hull.current}/${ship.hull.max}</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>System</th><th>Current HP</th><th>Max HP</th><th>Integrity</th><th></th></tr></thead><tbody>${ship.systems.map(s=>`<tr><td><input data-field="name" value="${escapeHtml(s.name)}"></td><td><input data-field="current" type="number" value="${s.current}"></td><td><input data-field="max" type="number" value="${s.max}"></td><td>${Math.round(s.current/s.max*100)}%</td><td><button class="secondary compact" data-action="updateSystem" data-system-id="${s.id}">SAVE</button> <button class="danger compact" data-action="removeSystem" data-system-id="${s.id}">×</button></td></tr>`).join('')}</tbody></table></div><form class="inline-form" data-form="addSystem"><label>New system<input name="name" required></label><label>Max HP<input name="max" type="number" min="1" value="40"></label><button class="secondary">ADD SYSTEM</button></form></section>
      <section class="panel col-6"><div class="section-title"><div><h3>Player upgrades</h3><p>Add Hull, Shields, To Hit, and +Damage separately.</p></div></div><form class="inline-form" data-form="addUpgrade"><label>Name<input name="name" required></label><label>Hull bonus<input name="hullBonus" type="number" value="0"></label><label>Shield bonus<input name="shieldBonus" type="number" value="0"></label><label>To Hit bonus<input name="toHit" type="number" value="0"></label><label>+Damage<input name="damage" type="number" value="0"></label><button class="primary">INSTALL</button></form><div class="cards" style="margin-top:15px">${ship.upgrades.map(up=>`<article class="card"><h4>${escapeHtml(up.name)}</h4><p>Hull ${signed(up.hullBonus)} · Shields ${signed(up.shieldBonus)}</p><p><strong>${signed(up.toHit)} To Hit · ${signed(up.damage)} Damage</strong></p><button class="danger compact" data-action="removeUpgrade" data-upgrade-id="${up.id}">REMOVE</button></article>`).join('') || '<p>No upgrades.</p>'}</div></section>
      <section class="panel col-6"><div class="section-title"><div><h3>Player weapons</h3><p>Directional mounts and dice-based damage.</p></div></div><form class="inline-form" data-form="addWeapon"><label>Name<input name="name" required></label><label>Damage dice<input name="damage" placeholder="3d10+2" required></label><label>Range<input name="range" value="Medium"></label><label>Magazine<input name="magazine" type="number" min="1" value="3"></label><label>Arc<select name="arc"><option>Front</option><option>Port</option><option>Starboard</option></select></label><button class="primary">ADD WEAPON</button></form><div class="cards" style="margin-top:15px">${ship.weapons.map(w=>`<article class="card"><h4>${escapeHtml(w.name)}</h4><p>${w.damage} · ${w.arc}</p><button class="danger compact" data-action="removeWeapon" data-weapon-id="${w.id}">REMOVE</button></article>`).join('')}</div></section>
      ${state.enemies.map(enemy => enemyWorkshop(enemy)).join('')}
    </div>`;
  }
  function enemyWorkshop(enemy) {
    return `<section class="panel col-12"><div class="section-title"><div><h3>${escapeHtml(enemy.name)} — DM Control</h3><p>Reveal each system separately to the Lookout; combat hits choose systems randomly.</p></div><button class="danger compact" data-action="removeEnemy" data-enemy-id="${enemy.id}">REMOVE ENEMY</button></div>
      <div class="grid"><div class="col-4"><form class="form-stack" data-form="updateEnemy" data-enemy-id="${enemy.id}"><label>Name<input name="name" value="${escapeHtml(enemy.name)}"></label><label>AC<input name="ac" type="number" value="${enemy.ac}"></label><label>Range<input name="range" value="${escapeHtml(enemy.range)}"></label><label>Threat<input name="threat" value="${escapeHtml(enemy.threat)}"></label><label>Notes<textarea name="notes">${escapeHtml(enemy.notes)}</textarea></label><button class="secondary">SAVE PROFILE</button></form>
        <h4>Lookout disclosures</h4>${['hull','shields','ac','weapons'].map(field=>`<label style="display:flex;grid-template-columns:auto 1fr;align-items:center;margin:8px 0"><input style="width:auto" type="checkbox" data-disclosure="${field}" data-enemy-id="${enemy.id}" ${enemy.disclosures[field]?'checked':''}> Reveal ${field}</label>`).join('')}</div>
      <div class="col-8"><div class="table-wrap"><table class="data-table"><thead><tr><th>Enemy system</th><th>Current HP</th><th>Max HP</th><th>Lookout</th><th></th></tr></thead><tbody>${enemy.systems.map(s=>`<tr><td><input data-field="name" value="${escapeHtml(s.name)}"></td><td><input data-field="current" type="number" value="${s.current}"></td><td><input data-field="max" type="number" value="${s.max}"></td><td><label style="display:flex;grid-template-columns:auto 1fr;align-items:center"><input style="width:auto" type="checkbox" data-system-disclosure data-enemy-id="${enemy.id}" data-system-id="${s.id}" ${enemy.disclosures.systemIds.includes(s.id)?'checked':''}> ${Math.round(s.current/s.max*100)}%</label></td><td><button class="secondary compact" data-action="updateSystem" data-enemy-id="${enemy.id}" data-system-id="${s.id}">SAVE</button> <button class="danger compact" data-action="removeSystem" data-enemy-id="${enemy.id}" data-system-id="${s.id}">×</button></td></tr>`).join('')}</tbody></table></div><form class="inline-form" data-form="addSystem" data-enemy-id="${enemy.id}"><label>New enemy system<input name="name" required></label><label>Max HP<input name="max" type="number" value="40"></label><button class="secondary">ADD SYSTEM</button></form>
        <h4 style="margin-top:20px">Enemy weapons</h4><form class="inline-form" data-form="addWeapon" data-enemy-id="${enemy.id}"><label>Name<input name="name" required></label><label>Damage dice<input name="damage" placeholder="3d10+2" required></label><label>Range<input name="range" value="Medium"></label><label>Magazine<input name="magazine" type="number" min="1" value="3"></label><label>Arc<select name="arc"><option>Front</option><option>Port</option><option>Starboard</option></select></label><button class="secondary">ADD</button></form><div class="cards" style="margin-top:10px">${enemy.weapons.map(w=>`<article class="card"><h4>${escapeHtml(w.name)}</h4><p>${escapeHtml(w.damage)} · ${escapeHtml(w.arc)}</p><button class="danger compact" data-action="removeWeapon" data-enemy-id="${enemy.id}" data-weapon-id="${w.id}">REMOVE</button></article>`).join('') || '<p>No enemy weapons.</p>'}</div>
        <h4 style="margin-top:20px">Enemy upgrades</h4><form class="inline-form" data-form="addUpgrade" data-enemy-id="${enemy.id}"><label>Name<input name="name" required></label><label>Hull<input name="hullBonus" type="number" value="0"></label><label>Shields<input name="shieldBonus" type="number" value="0"></label><label>To Hit<input name="toHit" type="number" value="0"></label><label>+Damage<input name="damage" type="number" value="0"></label><button class="secondary">INSTALL</button></form><div class="cards" style="margin-top:10px">${(enemy.upgrades||[]).map(up=>`<article class="card"><h4>${escapeHtml(up.name)}</h4><p>Hull ${signed(up.hullBonus)} · Shields ${signed(up.shieldBonus)} · To Hit ${signed(up.toHit)} · Damage ${signed(up.damage)}</p><button class="danger compact" data-action="removeUpgrade" data-enemy-id="${enemy.id}" data-upgrade-id="${up.id}">REMOVE</button></article>`).join('') || '<p>No enemy upgrades.</p>'}</div>
        <div class="button-row"><button class="secondary" data-action="saveTemplate" data-enemy-id="${enemy.id}">SAVE AS TEMPLATE</button></div></div></div></section>`;
  }
  function created() {
    return `<div class="grid"><section class="panel col-4"><div class="section-title"><div><h3>Add enemy ship</h3><p>Create a default enemy, then customize it in DM Workshop.</p></div></div><form class="form-stack" data-form="addEnemy"><label>Enemy name<input name="name" required></label><button class="primary">ADD TO ENCOUNTER</button></form></section><section class="panel col-8"><div class="section-title"><div><h3>Created Ships</h3><p>Reusable enemy templates are included in campaign saves.</p></div></div><div class="cards">${state.createdShips.map(template=>`<article class="card"><h4>${escapeHtml(template.name)}</h4><p>${template.systems.length} systems · ${template.weapons.length} weapons</p><div class="button-row"><button class="primary" data-action="spawnTemplate" data-template-id="${template.id}">ADD COPY</button><button class="danger" data-action="deleteTemplate" data-template-id="${template.id}">DELETE</button></div></article>`).join('') || '<p>No templates saved. Save an encounter enemy from DM Workshop.</p>'}</div></section></div>`;
  }
  function saves() {
    return `<div class="grid"><section class="panel col-6"><div class="section-title"><div><h3>Campaign save</h3><p>Download the complete authoritative state as JSON.</p></div></div><button class="primary" data-action="downloadSave">SAVE SHIP</button><p>Includes systems, upgrades, disclosures, Created Ships, weapons, orders, and log.</p></section><section class="panel col-6"><div class="section-title"><div><h3>Restore campaign</h3><p>Loading immediately synchronizes every connected station.</p></div></div><label>Save file<input id="load-file" type="file" accept="application/json,.json"></label><div class="button-row"><button class="secondary" data-action="loadSave">LOAD SHIP</button><button class="danger" data-action="newShip">NEW SHIP</button></div></section></div>`;
  }
  function log() {
    return `<section class="panel"><div class="section-title"><div><h3>Ship log</h3><p>Recent synchronized encounter events.</p></div></div><div class="log-list">${state.log.map(item=>`<div class="log-item"><time>${fmtTime(item.at)}</time>${escapeHtml(item.text)}</div>`).join('')}</div></section>`;
  }

  tabsEl.addEventListener('click', event => {
    const button = event.target.closest('[data-tab]');
    if (!button) return;
    activeTab = button.dataset.tab; render();
  });
  view.addEventListener('change', event => {
    if (event.target.matches('[data-disclosure]')) action('toggleDisclosure', { enemyId:event.target.dataset.enemyId, field:event.target.dataset.disclosure, value:event.target.checked });
    if (event.target.matches('[data-system-disclosure]')) action('toggleSystemDisclosure', { enemyId:event.target.dataset.enemyId, systemId:event.target.dataset.systemId, value:event.target.checked });
  });
  view.addEventListener('submit', event => {
    const form = event.target.closest('form[data-form]'); if (!form) return;
    event.preventDefault(); const data = serialize(form); const type = form.dataset.form;
    data.enemyId = form.dataset.enemyId || data.enemyId;
    if (type === 'applyPlayerDamage') data.bypassShields = form.elements.bypassShields.checked;
    action(type, data);
  });
  view.addEventListener('click', async event => {
    const button = event.target.closest('[data-action]'); if (!button) return;
    const type = button.dataset.action;
    if (type === 'downloadSave') {
      const blob = new Blob([JSON.stringify({ ...state, code:undefined, isDm:undefined, role:undefined, alert:undefined }, null, 2)], { type:'application/json' });
      const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `${state.ship.name.toLowerCase().replace(/[^a-z0-9]+/g,'-')}-save.json`; link.click(); URL.revokeObjectURL(link.href); return;
    }
    if (type === 'loadSave') {
      const file = $('#load-file')?.files[0]; if (!file) return showToast('Choose a JSON save file.', true);
      try { await action('loadState', { state:JSON.parse(await file.text()) }); } catch (error) { showToast(error.message, true); } return;
    }
    if (type === 'newShip') { if (confirm('Reset this room to a new ship? Connected players will update immediately.')) action('newShip', { name:state.ship.name }); return; }
    if (type === 'repairHull') return action(type);
    if (type === 'saveTemplate') return action(type, { enemyId:button.dataset.enemyId, name:state.enemies.find(e=>e.id===button.dataset.enemyId)?.name });
    if (type === 'updateSystem') {
      const row = button.closest('tr');
      return action(type, { enemyId:button.dataset.enemyId, systemId:button.dataset.systemId, name:row.querySelector('[data-field="name"]').value, current:row.querySelector('[data-field="current"]').value, max:row.querySelector('[data-field="max"]').value });
    }
    const payload = { enemyId:button.dataset.enemyId, systemId:button.dataset.systemId, weaponId:button.dataset.weaponId, upgradeId:button.dataset.upgradeId, orderId:button.dataset.orderId, status:button.dataset.status, templateId:button.dataset.templateId };
    action(type, payload);
  });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (session?.code && session?.clientId) {
    const params = new URLSearchParams({ role:session.role, clientId:session.clientId, pin:session.pin || '' });
    api(`/api/rooms/${session.code}/state?${params}`).then(openConsole).catch(() => { localStorage.removeItem('spelljammerSession'); session = null; });
  }
})();
