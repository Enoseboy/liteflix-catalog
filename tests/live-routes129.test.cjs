'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const code = require('node:fs').readFileSync(require('node:path').join(__dirname, '../app/live.js'), 'utf8');
const a = 'https://a.invalid/live', b = 'http://b.invalid/live', c = 'https://c.invalid/live';
const station = {name:'News', group:'G', url:a};
function setup(channels) {
  let raw = JSON.stringify({at:Date.now(),channels:[station]});
  const calls = [];
  const ctx = {window:{}, URL, AbortController, setTimeout, clearTimeout,
    localStorage:{getItem:()=>raw,setItem:(_,v)=>{raw=v;}},
    fetch:async url=>{
      calls.push(url);
      if (!channels) throw Error('offline');
      return {ok:true,json:async()=>({channels})};
    }};
  vm.runInNewContext(code,ctx);
  return {api:ctx.window.LiteFlixLive,calls};
}
test('fresh cache bypassed after a failed single route, new address persisted', async()=>{
  const {api,calls}=setup([{...station,url:c}]);
  assert.equal(await api.resolveRoute(station),a);
  assert.equal(calls.length,0);
  assert.equal(await api.resolveRoute(station,a),c);
  assert.equal(api.list()[0].url,c);
  assert.equal(new URL(calls[0]).searchParams.get('v').length,13);
});
test('safe distinct backup plays immediately, exhausted routes refresh and wrap',async()=>{
  const row={...station,urls:[a,'javascript:bad','https://user@bad.invalid','https://bad.invalid:99999',b,b,c]};
  const {api,calls}=setup([row]);
  assert.equal(await api.resolveRoute(row,a),b);
  assert.equal(await api.resolveRoute(row,b),c);
  assert.equal(calls.length,0);
  assert.equal(await api.resolveRoute(row,c),a);
  assert.equal(calls.length,1);
  assert.deepEqual(Array.from(api.list()[0].urls),[b,c]);
});
test('offline retains single route but never returns expired addresses or pages',async()=>{
  const {api,calls}=setup(null);
  assert.equal(await api.resolveRoute({name:'Web',page:a}),'');
  assert.equal(calls.length,0);
  assert.equal(await api.resolveRoute(station,a),a);
  const stale={...station,expiresAt:Date.now()-1,urls:[b]};
  assert.equal(await api.resolveRoute(stale),'');
});
test('expired seconds trigger renewal even on initial play and reject stale responses',async()=>{
  const stale={...station,expiresAt:Math.floor(Date.now()/1000)-1};
  assert.equal(await setup([{...stale,url:b}]).api.resolveRoute(stale),'');
  assert.equal(await setup([{...station,url:c,expiresAt:Date.now()+60000}]).api.resolveRoute(stale),c);
});
test('do not guess between ambiguous matches or cross official pages or groups',async()=>{
  for(const rows of [[{...station,url:b},{...station,url:c}],[{...station,url:b,page:c}],[{...station,url:c,group:'Other'}]]) {
    assert.equal(await setup(rows).api.resolveRoute(station,a),a);
  }
});

test('matching uses the full name even after cache normalization',async()=>{
  const name='x'.repeat(24);
  const {api}=setup([{...station,name:name+'B',url:b}]);
  await api.refresh(true);
  const row=api.list()[0];
  assert.equal(row.name,name);
  assert.equal(row.fullName,name+'B');
  assert.equal(await api.resolveRoute({...station,name:name+'A'},a),a);
  assert.equal(await api.resolveRoute({...row,url:a},a),b);
});
