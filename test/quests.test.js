'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const {createServer,rooms,migrateState}=require('../server');
test('quest bank is seeded only for habitable systems; DM controls disclosure, custom quests and save migration',async()=>{
 rooms.clear();const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${server.address().port}`;
 const request=async(path,method='GET',sid=null,body=null)=>{const r=await fetch(base+path,{method,headers:{'content-type':'application/json',...(sid?{'x-session-id':sid}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};};
 try{
 const dm=(await request('/api/rooms','POST',null,{dmPin:'2468'})).data;
 const crew=(await request(`/api/rooms/${dm.code}/join`,'POST',null,{role:'crew'})).data;
 const act=(sid,type,payload)=>request(`/api/rooms/${dm.code}/action`,'POST',sid,{type,payload});
 const systems=Array.from({length:48},(_,i)=>({name:`System ${i}`,x:5+i,y:10+i/2,celestialType:'star',revealed:true,locations:[],events:[],planets:i===0?[{name:'Haven',hab:true,revealed:true},{name:'Rock',hab:false,revealed:true}]:[{name:'Barren',hab:false,revealed:true}]}));
 let r=await act(dm.sessionId,'atlasUpdate',{systems});assert.equal(r.status,200);
 assert.equal(r.data.state.quests.length,15);assert.ok(r.data.state.quests.every(q=>q.systemIndex===0));
 let player=await request(`/api/rooms/${dm.code}/state`,'GET',crew.sessionId);assert.equal(player.data.quests.length,0);
 const quest=r.data.state.quests[0];assert.equal((await act(crew.sessionId,'dmQuestUpdate',{id:quest.id,revealed:true})).status,400);
 r=await act(dm.sessionId,'dmQuestUpdate',{id:quest.id,revealed:true});assert.equal(r.status,200);
 player=await request(`/api/rooms/${dm.code}/state`,'GET',crew.sessionId);assert.equal(player.data.quests.length,1);assert.equal(player.data.quests[0].title,quest.title);assert.equal(player.data.quests[0].complication,undefined);
 r=await act(dm.sessionId,'dmQuestUpsert',{systemIndex:0,planetIndex:0,title:'Custom Rescue',description:'Save the miners',reward:'300 gp'});assert.equal(r.status,200);const custom=r.data.state.quests.find(q=>q.title==='Custom Rescue');assert.equal(custom.revealed,false);
 assert.equal((await act(dm.sessionId,'dmQuestUpsert',{systemIndex:1,planetIndex:null,title:'Invalid',description:'No habitable planet'})).status,400);
 r=await act(dm.sessionId,'dmQuestUpdate',{id:custom.id,revealed:true,status:'Active'});assert.equal(r.status,200);
 player=await request(`/api/rooms/${dm.code}/state`,'GET',crew.sessionId);assert.equal(player.data.quests.length,2);
 const exported=(await request(`/api/rooms/${dm.code}/export`,'GET',dm.sessionId)).data;assert.equal(migrateState(exported).quests.length,16);
 r=await act(dm.sessionId,'dmNewState',{shipName:'New Ship'});assert.equal(r.data.state.quests.length,16);
 r=await act(dm.sessionId,'dmQuestDelete',{id:custom.id});assert.equal(r.status,200);assert.equal(r.data.state.quests.length,15);
 }finally{await new Promise(r=>server.close(r));}
});
