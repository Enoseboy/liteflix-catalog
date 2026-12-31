const test=require('node:test'),a=require('node:assert/strict'),vm=require('node:vm');

const route=()=> 'https://example.invalid/stream.m3u8',station=()=>({name:'CCTV-1 综合'});
const app=require('fs').readFileSync(require('path').join(__dirname,'../app/app.js'),'utf8');
function playback(){
 const calls=[],video={webkitDecodedFrameCount:0,currentTime:0,readyState:0,paused:true},state={};
 let timer,start;
 const ctx={window:{LiteFlixNative:{playOfficialCctv:id=>calls.push(id)},LiteFlixLive:{resolveRoute:async()=>route(1)}},
 state,document:{hidden:false},$:()=>video,setTimeout:f=>{timer=f},liveAll:()=>[{...station(1),dynamic:'1'}],
 buildLiveShell:()=>({classList:{add(){},contains:()=>true}}),closeLive(){state.liveRecovery=null},
 stopLiveRecovery(){},destroyLive(){},setLiveWaiting(){},renderLiveChannel(){},liveUi(){},syncLiveBars(){},
 playLive:()=>calls.push('direct'),RECOVERY:{create(o){return {choose(xs,line){start=()=>o.onStart({token:1,line})},current:()=>true}}}};
 vm.runInNewContext(app.slice(app.indexOf('  function openLive(i)'),app.indexOf('  function stepStream(')),ctx);
 return {ctx,video,state,calls,tick(t,f,waiting=false){video.currentTime=t;video.webkitDecodedFrameCount=f;video.readyState=waiting?2:4;video.paused=false;const fn=timer;timer=null;fn?.()},async direct(){ctx.openLive(0,'direct');await start()}};
}

test('sustained sparse frames after healthy start trigger one fallback',async()=>{
 const h=playback();await h.direct();h.tick(4,100);h.tick(8,200);h.tick(12,205);h.tick(16,208);h.tick(20,209);
 a.deepEqual(h.calls,['direct','1']);
});
test('short buffer and late startup recover without fallback',async()=>{
 const h=playback();await h.direct();h.tick(0,0,true);h.tick(0,0,true);h.tick(1,21);h.tick(5,121);h.tick(5,121,true);h.tick(8,190);
 a.deepEqual(h.calls,['direct']);
});
test('sustained stall with no time advance is detected',async()=>{
 const h=playback();await h.direct();h.tick(5,120);for(let i=0;i<4;i++)h.tick(5,120,true);
 a.deepEqual(h.calls,['direct','1']);
});
test('pause, background and replacement invalidate old observations',async()=>{
 const h=playback();await h.direct();h.tick(4,101);h.tick(8,102);h.ctx.document.hidden=true;h.tick(12,102);h.ctx.document.hidden=false;h.tick(16,102);h.state.liveUserPaused=true;h.tick(20,102);h.state.liveUserPaused=false;h.tick(24,102);h.ctx.closeLive();h.tick(28,102);a.deepEqual(h.calls,['direct']);
});
test('reset counters or absent metrics cannot imply sparse playback',async()=>{
 const h=playback();await h.direct();h.tick(4,100);h.tick(8,1);h.tick(12,100);h.tick(16,undefined);h.tick(20,undefined);a.deepEqual(h.calls,['direct']);
});

test('use native HLS only when requested and supported; keep ordinary HLS on its original engine',()=>{
 for(const [prefer,support,expected] of [[true,'maybe','native'],[true,'','js'],[false,'maybe','js']]){
  const calls=[],v={canPlayType:()=>support,addEventListener(){},play(){calls.push('native');return Promise.resolve()}};
  const old={cloneNode:()=>v,replaceWith(){ctx.$=()=>v}};
  class Hls{static isSupported(){return true}static Events={};on(){}loadSource(){calls.push('js')}attachMedia(){}}
  const flow={arm(){},current:()=>true},ctx={window:{Hls},state:{liveRecovery:flow},$:()=>old,syncLivePlayButton(){},observePlayback(){},setLiveWaiting(){}};
  vm.runInNewContext(app.slice(app.indexOf('  function throughProxy(url'),app.indexOf('  function destroyLive()'))+';playLive',ctx)(route(),flow,1,prefer);
  a.deepEqual(calls,[expected]);
 }
});
test('sustained dropped frames override a healthy decoded counter',async()=>{
 const h=playback();await h.direct();let total=0;
 h.video.getVideoPlaybackQuality=()=>({totalVideoFrames:total,droppedVideoFrames:total-1});
 for(let t=4;t<=12;t+=4){total+=100;h.tick(t,total)}
 a.deepEqual(h.calls,['direct','1']);
});

test('persistently slow audio clock with no frames is not a healthy window',async()=>{
 const h=playback();await h.direct();for(let i=0;i<10;i++)h.tick(i,0);
 a.deepEqual(h.calls,['direct','1']);
});

test('alternating slow clock and stalls never hide sustained zero frames',async()=>{
 const h=playback();await h.direct();for(let i=0;i<20;i++)h.tick(Math.floor(i/2),0,true);
 a.deepEqual(h.calls,['direct','1']);
});
