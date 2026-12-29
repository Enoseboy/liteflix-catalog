'use strict';
const {readFileSync}=require('node:fs'),vm=require('node:vm'),test=require('node:test'),a=require('node:assert/strict');
const src=readFileSync(require('node:path').join(__dirname,'../app/app.js'),'utf8');
function mount(native=false){
 const ev={},he={},log=[],stage=[],v={addEventListener:(key,f)=>ev[key]=f,play:()=>Promise.resolve()},
 old={cloneNode:()=>v,replaceWith:()=>current=v};let current=old,active=true,media;
 const flow={current:()=>active,arm:()=>{},progressed:()=>{},fail:()=>{}};
 class H {static Events={ERROR:'error',MANIFEST_PARSED:'manifest',FRAG_BUFFERED:'data'};static isSupported(){return !native} on(k,f){he[k]=f}loadSource(){}attachMedia(){}}
 const state={liveRecovery:flow,liveUserPaused:false};const ctx={window:{Hls:H},state,syncLivePlayButton(){},syncLiveBars(){},$:()=>current,setLiveWaiting:x=>log.push(x),setLiveStage:x=>stage.push(x),observePlayback:(v,g,f)=>media=f};
 const code=src.slice(src.indexOf('  function throughProxy(url'),src.indexOf('  function destroyLive()'));vm.runInNewContext(code+';playLive',ctx)('https://example.invalid/mock',flow,1);
 return {ev,he,log,stage,state,media:x=>media(x),end:()=>active=false};
}
test('live overlay distinguishes manifest, media and confirmed picture without regressing or claiming playback early',()=>{
 const r=mount();r.he.manifest();a.match(r.log.at(-1),/清单/);r.ev.waiting();a.match(r.log.at(-1),/清单/);r.he.data();r.he.manifest();a.match(r.log.at(-1),/媒体数据/);a.ok(!r.stage.includes('playing'));r.media('playing');a.equal(r.log.at(-1),'');r.ev.waiting();a.match(r.log.at(-1),/恢复当前频道/);r.he.data();a.match(r.log.at(-1),/恢复当前频道/);
});
test('paused or obsolete attempt cannot replace a current live hint; native path does not infer manifest status',()=>{
 const r=mount(true);r.ev.waiting();a.match(r.log.at(-1),/等待直播数据/);r.ev.loadedmetadata();a.match(r.log.at(-1),/媒体数据/);r.state.liveUserPaused=true;const n=r.log.length;r.ev.waiting();r.ev.loadedmetadata();a.equal(r.log.length,n);r.state.liveUserPaused=false;r.end();r.ev.waiting();a.equal(r.log.length,n);
});
test('landscape navigation hides only while a player is actually open',()=>{const html=readFileSync(require('node:path').join(__dirname,'../app/index.html'),'utf8');a.doesNotMatch(html,/^\s*#tabbar\s*\{display:none\}/m);a.match(html,/body:has\(#player\.open, #liveplay\.open\) #tabbar\{display:none\}/)});
