const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const src=require('fs').readFileSync(require('path').join(__dirname,'../app/app.js'),'utf8');
function harness(){
 const seen=[],state={},channels=[{url:'one'},{url:'two'}];
 let resolve,start;
 const ctx={state,window:{LiteFlixLive:{resolveRoute:(ch,last)=>new Promise(r=>{resolve=r;seen.push([ch.url,last])})}},
 liveAll:()=>channels,buildLiveShell:()=>({classList:{add(){},contains:()=>true}}),
 stopLiveRecovery(){},destroyLive(){},setLiveWaiting(){},renderLiveChannel(){},liveUi(){},syncLiveBars(){},
 playLive:url=>seen.push(url),RECOVERY:{create(o){return {choose(xs,line){start=token=>o.onStart({token,line})},current:t=>t===1,fail:()=>seen.push('fail')}}}};
 vm.runInNewContext(src.slice(src.indexOf('  function openLive(i)'),src.indexOf('  function stepStream('))+';openLive(0)',ctx);
 return {seen,state,start:t=>start(t),done:url=>resolve(url),ctx};
}
test('retry passes the actual resolved URL and empty result fails without playback',async()=>{
 const h=harness();let p=h.start(1);h.done('fresh');await p;
 p=h.start(1);h.done('');await p;
 assert.deepEqual(h.seen,[['one',undefined],'fresh',['one','fresh'],'fail']);
});
for(const kind of ['closed','changed','old token'])test('late live result ignored: '+kind,async()=>{
 const h=harness(),p=h.start(kind==='old token'?0:1);
 if(kind==='closed')h.state.liveRecovery=null;
 if(kind==='changed')h.ctx.openLive(1);
 h.done('late');await p;assert.equal(h.seen.length,1);
});
