const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let child, base, dataDir;
async function waitFor(url) {
  for (let i=0;i<50;i++) { try { const r=await fetch(url); if(r.ok)return; } catch {} await new Promise(r=>setTimeout(r,50)); }
  throw new Error('Server did not start');
}
async function json(url, method='GET', body, token) {
  const r=await fetch(url,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:`Bearer ${token}`}:{})},body:body?JSON.stringify(body):undefined});
  const data=await r.json(); return {status:r.status,data};
}

test.before(async()=>{
  const port=32100+Math.floor(Math.random()*1000);base=`http://127.0.0.1:${port}`;dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'spelljammer-test-'));
  child=spawn(process.execPath,['server.js'],{cwd:path.join(__dirname,'..'),env:{...process.env,PORT:String(port),HOST:'127.0.0.1',DATA_DIR:dataDir},stdio:['ignore','pipe','pipe']});
  await waitFor(`${base}/api/health`);
});
test.after(()=>{child?.kill();fs.rmSync(dataDir,{recursive:true,force:true});});

test('health endpoint reports v6.9.0',async()=>{const {status,data}=await json(`${base}/api/health`);assert.equal(status,200);assert.equal(data.version,'6.9.0');});

test('HTTP room creation, joining, action authorization, and system upgrade synchronization',async()=>{
  const made=await json(`${base}/api/rooms`,'POST',{shipName:'Integration Wren'});assert.equal(made.status,201);assert.match(made.data.code,/^[A-Z2-9]{5}$/);assert.equal(made.data.state.ship.name,'Integration Wren');
  const {code,token:dmToken}=made.data;
  const joined=await json(`${base}/api/rooms/${code}/join`,'POST',{name:'Mira',role:'Engineer'});assert.equal(joined.status,200);const crewToken=joined.data.token;
  const hull=made.data.state.ship.systems.find(s=>s.category==='hull');
  const denied=await json(`${base}/api/rooms/${code}/action`,'POST',{action:'systemUpgrade:add',payload:{systemId:hull.id,upgrade:{name:'Illegal',hpBonus:99}}},crewToken);assert.equal(denied.status,403);
  const added=await json(`${base}/api/rooms/${code}/action`,'POST',{action:'systemUpgrade:add',payload:{systemId:hull.id,upgrade:{name:'Adamant Bracing',hpBonus:12,acBonus:1}}},dmToken);assert.equal(added.status,200);assert.equal(added.data.state.derived.ac.systemUpgrade,1);
  const crewState=await json(`${base}/api/rooms/${code}/state`,'GET',null,crewToken);assert.equal(crewState.status,200);const visibleHull=crewState.data.ship.systems.find(s=>s.id===hull.id);assert.equal(visibleHull.hp,undefined);assert.equal(visibleHull.upgrades[0].name,'Adamant Bracing');assert.equal(crewState.data.derived.hull.max,252);
});

test('static app and PWA assets are served',async()=>{
  for(const file of ['/','/app.js','/styles.css','/manifest.webmanifest','/sw.js']){const r=await fetch(base+file);assert.equal(r.status,200,file);assert.ok((await r.text()).length>100,file);}
});
