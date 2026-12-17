'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../app/app.js'),'utf8');
const from=source.indexOf('  function openLive(i)');
const end=source.indexOf('\n  function stepStream(',from);
assert.ok(from>=0&&end>from);
function harness(){
 const seen=[];
 const channels=[{name:'CCTV-1',page:'https://example.test/official'},{name:'DIRECT',url:'https://example.test/live.m3u8'}];
 const state={};
 const box={classList:{add(){},contains(){return true;}}};
 const c=vm.createContext({state,liveAll:()=>channels,showLiveOfficialPage:x=>seen.push(['notice',x.name]),openExternal:x=>seen.push(['external',x]),toast:x=>seen.push(['toast',x]),window:{},buildLiveShell:()=>box,stopLiveRecovery(){},playbackMetric(){},destroyLive(){},renderLiveChannel(){},playLive:url=>seen.push(['direct',url]),liveUi(){},syncLiveBars(){},RECOVERY:{create(o){return {choose(xs,line){o.onStart({token:1,line});}};}}});
 vm.runInContext(source.slice(from,end)+'\nthis.open=openLive;',c);
 return {seen,c};
}
test('tapping a PAGE-only channel stays in the app and displays an explanation',()=>{
 const {seen,c}=harness();c.open(0);assert.deepEqual(seen,[['notice','CCTV-1']]);
});
test('a DIRECT channel still starts the in-app player',()=>{
 const {seen,c}=harness();c.open(1);assert.deepEqual(seen,[['direct','https://example.test/live.m3u8']]);
});
test('official channel notice opens the browser only on explicit confirmation',()=>{
 const seen=[], buttons=[{},{}];
 const title={};
 const dlg={open:false,setAttribute(){},querySelector(){return title;},querySelectorAll(){return buttons;},showModal(){this.open=true;},close(){this.open=false;}};
 const c=vm.createContext({$:()=>null,document:{createElement:()=>dlg,body:{appendChild(){}}},openExternal:url=>seen.push(url),toast:()=>{}});
 const first=source.indexOf('  function showLiveOfficialPage(');
 const last=source.indexOf('\n  function openExternal(',first);
 assert.ok(first>=0&&last>first);
 vm.runInContext(source.slice(first,last)+'\nthis.notice=showLiveOfficialPage;',c);
 const ch={name:'CCTV-1',page:'https://example.test/official'};
 c.notice(ch);assert.equal(dlg.open,true);assert.equal(title.textContent,'CCTV-1 · 仅官网');assert.deepEqual(seen,[]);
 buttons[0].onclick();assert.equal(dlg.open,false);assert.deepEqual(seen,[]);
 c.notice(ch);buttons[1].onclick();assert.deepEqual(seen,[ch.page]);
});
