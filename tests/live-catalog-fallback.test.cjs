'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const liveCode = fs.readFileSync(path.join(__dirname, '../app/live.js'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../live.json'), 'utf8'));
const cctv = catalog.channels.find(c => c.name === 'CCTV-1 综合');
const direct = {name:'Fixture',group:'Testing',url:'https://example.test/live.m3u8'};
function setup(saved, upstream, denyWrite=false) {
  let raw = saved;
  let calls = 0;
  const ctx = {window:{},AbortController,setTimeout,clearTimeout,
    localStorage:{getItem:()=>raw,setItem:(k,v)=>{if(denyWrite)throw Error('quota');raw=v;}},
    fetch:async()=>{calls++;return {ok:true,json:async()=>upstream};}
  };
  vm.runInNewContext(liveCode,ctx);
  return {api:ctx.window.LiteFlixLive,calls:()=>calls,stored:()=>raw};
}
test('bundled CCTV-1 uses the same official-only destination as the committed channel list',()=>{
  assert.ok(cctv.page && !cctv.url);
  const h=setup(null,null);
  const row=h.api.list().find(c=>c.name===cctv.name);
  assert.equal(row?.page,cctv.page);assert.equal(row?.url,undefined);
  assert.ok(h.api.list().some(c=>c.name!==row.name && c.url));
});
test('fresh but wholly unusable cache cannot blank the library or suppress a refresh',async()=>{
  const bad=JSON.stringify({at:Date.now(),channels:[{name:'broken',url:'rtp://example.test/clear'}]});
  const h=setup(bad,{channels:[direct]});
  assert.ok(h.api.list().length>0);
  const result=await h.api.refresh(false);
  assert.equal(result.ok,true);assert.equal(h.calls(),1);
  assert.equal(h.api.list()[0].url,direct.url);
});
test('invalid remote refresh cannot erase the last usable cache',async()=>{
  const old=JSON.stringify({at:1,channels:[direct]});
  const h=setup(old,{channels:[{name:'missing'}]});
  assert.equal((await h.api.refresh(true)).ok,false);
  assert.equal(h.api.list()[0].url,direct.url);assert.equal(h.stored(),old);
});
test('when persistence fails the loaded channel list is still usable for this session',async()=>{
  const old=JSON.stringify({at:1,channels:[{name:'OLD',group:'Testing',url:'https://example.test/old'}]});
  const h=setup(old,{channels:[direct]},true);
  assert.equal((await h.api.refresh(true)).ok,true);assert.equal(h.api.list()[0].name,direct.name);
  assert.equal((await h.api.refresh(false)).cached,true);assert.equal(h.calls(),1);
});

test('duplicate records collapse but web and direct alternatives remain distinct',async()=>{
 const h=setup(null,{channels:[direct,{...direct},{...direct,url:'https://example.test/backup.m3u8'},
 {name:direct.name,group:direct.group,page:'https://example.test/watch'},
 {name:direct.name,group:direct.group,page:'https://example.test/watch'}]});
 await h.api.refresh(true);
 const rows=h.api.list();
 assert.equal(rows.length,3);
 assert.equal(rows.filter(x=>x.type==='hls').length,2);
 assert.equal(rows.filter(x=>x.type==='page').length,1);
});
