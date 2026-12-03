'use strict';
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const M=require('./model');
const PORT=Number(process.env.PORT)||3000, PUBLIC=path.join(__dirname,'public');
const rooms=new Map(), sessions=new Map();
const code=()=>{let c;do c=crypto.randomBytes(4).toString('hex').slice(0,5).toUpperCase();while(rooms.has(c));return c};
const token=()=>crypto.randomBytes(20).toString('hex');
const send=(res,status,data,type='application/json')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'});res.end(type==='application/json'?JSON.stringify(data):data)};
const body=req=>new Promise((resolve,reject)=>{let s='';req.on('data',c=>{s+=c;if(s.length>2e6)reject(Error('Request too large'))});req.on('end',()=>{try{resolve(s?JSON.parse(s):{})}catch(e){reject(Error('Invalid JSON'))}})});
function roomFor(tok){const sess=sessions.get(tok);if(!sess)throw Error('Session expired');const room=rooms.get(sess.code);if(!room)throw Error('Room not found');return {sess,room};}
function broadcast(room){for(const [tok,res] of room.streams){const sess=sessions.get(tok);if(!sess){room.streams.delete(tok);continue}res.write(`event: state\ndata: ${JSON.stringify(M.publicState(room.state,sess.role))}\n\n`);}}
function requireRole(sess,roles){if(!roles.includes(sess.role))throw Error('This station is not authorized');}
function log(state,text){state.log.unshift({at:new Date().toISOString(),text});state.log=state.log.slice(0,100)}
function act(room,sess,a){const s=room.state,p=a.payload||{};
 switch(a.type){
  case'changeRole': if(!['Captain','Pilot','Gunner','Engineer','Lookout'].includes(p.role))throw Error('Invalid role');sess.role=p.role;break;
  case'navigate':requireRole(sess,['Pilot','DM']);if(p.speed!==undefined)s.ship.navigation.speed=Number(p.speed);if(p.maneuver)s.ship.navigation.maneuver=p.maneuver;if(p.heading)s.ship.navigation.heading=p.heading;M.recalc(s);log(s,`${sess.name} set ${s.ship.navigation.maneuver}, speed ${s.ship.navigation.speed}, heading ${s.ship.navigation.heading}.`);break;
  case'setSide':requireRole(sess,['Captain','Pilot','DM']);if(!['Front','Port','Starboard'].includes(p.side))throw Error('Invalid firing side');s.ship.navigation.side=p.side;break;
  case'fire':requireRole(sess,['Gunner','DM']);M.fire(s,p);break;
  case'reload':requireRole(sess,['Gunner','DM']);{const w=s.ship.weapons.find(x=>x.id===p.weaponId);if(!w)throw Error('Weapon not found');if(w.ammo>0)throw Error('Reload is available only at 0 ammo');w.ammo=w.maxAmmo;log(s,`${sess.name} reloaded ${w.name}.`);}break;
  case'repairHull':requireRole(sess,['Engineer','DM']);{const healed=M.repairHull(s);log(s,`${sess.name} spent 1 supply and restored ${healed} hull HP.`);}break;
  case'repairSystem':requireRole(sess,['Engineer','DM']);{if(s.ship.repairSupplies<1)throw Error('No repair supplies');const x=s.ship.systems.find(x=>x.id===p.systemId);if(!x)throw Error('System not found');if(x.hp>=x.maxHp)throw Error('System is fully repaired');x.hp=Math.min(x.maxHp,x.hp+10);s.ship.repairSupplies--;M.recalc(s);}break;
  case'order':requireRole(sess,['Captain','DM']);s.orders.unshift({id:M.id('ord'),to:p.to||'Crew',text:String(p.text||'').trim(),status:'New',createdBy:sess.name});break;
  case'orderStatus':{const o=s.orders.find(x=>x.id===p.orderId);if(!o)throw Error('Order not found');if(sess.role!=='DM'&&sess.role!=='Captain'&&o.to!==sess.role&&o.to!==sess.name)throw Error('Not your order');o.status=p.status==='Completed'?'Completed':'Acknowledged';}break;
  case'selectEnemy':{const e=s.enemies.find(x=>x.id===p.enemyId);if(!e)throw Error('Enemy not found');sess.targetEnemyId=e.id;}break;
  case'dm':requireRole(sess,['DM']);dmAction(s,p);break;
  default:throw Error('Unknown action');
 }M.recalc(s);broadcast(room);return M.publicState(s,sess.role);
}
function dmAction(s,p){switch(p.op){
 case'addEnemy':{const e=M.enemyTemplate(String(p.name||'Enemy Ship'));s.enemies.push(e);break}
 case'removeEnemy':s.enemies=s.enemies.filter(e=>e.id!==p.enemyId);break;
 case'setDisclosure':{const e=s.enemies.find(e=>e.id===p.enemyId);if(!e)throw Error('Enemy not found');if(!['hull','shields','ac','weapons','systems'].includes(p.field))throw Error('Invalid disclosure');e.disclosures[p.field]=!!p.value;break}
 case'setResource':{const key=p.key,val=Number(p.value);if(!Number.isFinite(val))throw Error('Invalid value');if(!['shields','maxShields','repairSupplies','maxRepairSupplies'].includes(key))throw Error('Invalid resource');s.ship[key]=Math.max(0,val);break}
 case'setSystem':{const owner=p.enemyId?s.enemies.find(e=>e.id===p.enemyId):s.ship;if(!owner)throw Error('Ship not found');const x=owner.systems.find(x=>x.id===p.systemId);if(!x)throw Error('System not found');if(p.name!==undefined)x.name=String(p.name).trim()||x.name;if(p.hp!==undefined)x.hp=Number(p.hp);if(p.maxHp!==undefined)x.maxHp=Number(p.maxHp);break}
 case'addSystem':{const owner=p.enemyId?s.enemies.find(e=>e.id===p.enemyId):s.ship;if(!owner)throw Error('Ship not found');owner.systems.push(M.system(String(p.name||'System'),Math.max(1,Number(p.maxHp)||10)));break}
 case'removeSystem':{const owner=p.enemyId?s.enemies.find(e=>e.id===p.enemyId):s.ship;if(!owner||owner.systems.length<=1)throw Error('A ship needs at least one system');owner.systems=owner.systems.filter(x=>x.id!==p.systemId);break}
 case'addWeapon':{const owner=p.enemyId?s.enemies.find(e=>e.id===p.enemyId):s.ship;if(!owner)throw Error('Ship not found');owner.weapons.push(M.weapon(String(p.name||'Weapon'),String(p.damage||'1d10'),p.mount||'Front',Math.max(0,Number(p.ammo)||1)));break}
 case'removeWeapon':{const owner=p.enemyId?s.enemies.find(e=>e.id===p.enemyId):s.ship;owner.weapons=owner.weapons.filter(w=>w.id!==p.weaponId);break}
 case'addUpgrade':s.ship.upgrades.push({id:M.id('upg'),name:String(p.name||'Upgrade'),toHitBonus:Number(p.toHitBonus)||0,damageBonus:Number(p.damageBonus)||0,shieldBonus:Number(p.shieldBonus)||0});s.ship.maxShields+=Number(p.shieldBonus)||0;s.ship.shields+=Number(p.shieldBonus)||0;break;
 case'damagePlayer':{const x=M.damageEntity(s.ship,p.amount,p.systemId,!!p.bypass);log(s,`DM applied ${p.amount} damage to ${x.systemName}.`);break}
 case'saveTemplate':{const e=s.enemies.find(e=>e.id===p.enemyId);if(!e)throw Error('Enemy not found');const t=structuredClone(e);t.id=M.id('tpl');s.createdShips.push(t);break}
 case'addTemplate':{const t=s.createdShips.find(t=>t.id===p.templateId);if(!t)throw Error('Template not found');const e=structuredClone(t);e.id=M.id('enemy');e.name=p.name||t.name;e.systems=e.systems.map(x=>({...x,id:M.id('sys'),hp:x.maxHp}));e.weapons=e.weapons.map(x=>({...x,id:M.id('wpn'),ammo:x.maxAmmo}));e.shields=e.maxShields;s.enemies.push(e);break}
 case'deleteTemplate':s.createdShips=s.createdShips.filter(t=>t.id!==p.templateId);break;
 case'load':{const n=M.normalize(p.state);for(const k of Object.keys(s))delete s[k];Object.assign(s,n);break}
 case'new':{const n=M.createState(p.shipName||'Astral Wren');for(const k of Object.keys(s))delete s[k];Object.assign(s,n);break}
 default:throw Error('Unknown DM action');}}
const server=http.createServer(async(req,res)=>{try{const u=new URL(req.url,`http://${req.headers.host}`);
 if(req.method==='GET'&&u.pathname==='/health')return send(res,200,{ok:true,rooms:rooms.size});
 if(req.method==='POST'&&u.pathname==='/api/create'){const b=await body(req),c=code(),t=token(),pin=String(b.pin||'').padStart(4,'0').slice(-4);const room={state:M.createState(b.shipName),pin,streams:new Map()};rooms.set(c,room);sessions.set(t,{code:c,role:'DM',name:b.name||'Dungeon Master'});return send(res,200,{code:c,token:t,role:'DM',state:M.publicState(room.state,'DM')});}
 if(req.method==='POST'&&u.pathname==='/api/join'){const b=await body(req),c=String(b.code||'').toUpperCase(),room=rooms.get(c);if(!room)throw Error('Room not found');let role=b.role||'Captain';if(role==='DM'&&String(b.pin)!==room.pin)throw Error('Incorrect DM PIN');if(!['DM','Captain','Pilot','Gunner','Engineer','Lookout'].includes(role))throw Error('Invalid role');const t=token();sessions.set(t,{code:c,role,name:String(b.name||role)});broadcast(room);return send(res,200,{code:c,token:t,role,state:M.publicState(room.state,role)});}
 if(req.method==='GET'&&u.pathname==='/api/events'){const t=u.searchParams.get('token'),{sess,room}=roomFor(t);res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'});res.write(`event: state\ndata: ${JSON.stringify(M.publicState(room.state,sess.role))}\n\n`);room.streams.set(t,res);const timer=setInterval(()=>res.write(': keepalive\n\n'),20000);req.on('close',()=>{clearInterval(timer);room.streams.delete(t)});return;}
 if(req.method==='POST'&&u.pathname==='/api/action'){const b=await body(req),{sess,room}=roomFor(b.token);const state=act(room,sess,b);return send(res,200,{ok:true,role:sess.role,state});}
 if(req.method==='GET'&&u.pathname==='/api/export'){const t=u.searchParams.get('token'),{sess,room}=roomFor(t);requireRole(sess,['DM']);res.writeHead(200,{'Content-Type':'application/json','Content-Disposition':`attachment; filename="spelljammer-${sess.code}.json"`});return res.end(JSON.stringify(room.state,null,2));}
 let file=u.pathname==='/'?'index.html':u.pathname.slice(1);if(file.includes('..'))return send(res,403,'Forbidden','text/plain');const fp=path.join(PUBLIC,file);if(!fs.existsSync(fp)||fs.statSync(fp).isDirectory())return send(res,404,'Not found','text/plain');const ext=path.extname(fp),types={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml'};return send(res,200,fs.readFileSync(fp),types[ext]||'application/octet-stream');
 }catch(e){return send(res,400,{error:e.message})}});
if(require.main===module)server.listen(PORT,()=>console.log(`Spelljammer console listening on http://localhost:${PORT}`));
module.exports={server,rooms,sessions};
