const test=require('node:test'),a=require('node:assert/strict'),vm=require('node:vm');
const src=require('fs').readFileSync(require('path').join(__dirname,'../app/live.js'),'utf8');
const station=id=>({page:'https://tv.cctv.com/live/cctv'+id+'/',group:'央视',name:'CCTV-'+id+' 测试'});
const route=id=>'https://ldncctvwbcdcnc.v.wscdns.com/ldncctvwbcd/cdrmldcctv'+id+'_1/index.m3u8';
function harness(data){
 const calls=[],ctx={window:{},URL,setTimeout,clearTimeout,AbortController,fetch:async(u,o)=>{
  calls.push([u,o]);return {ok:true,text:async()=>data.shift()};
 }};
 vm.runInNewContext(src,ctx);return {api:ctx.window.LiteFlixLive,calls};
}
const wrap=url=>"var html5VideoData = '"+JSON.stringify({ack:'yes',hls_url:{hls2:url}})+"';";
test('four channels use fresh upstream responses without persisting addresses',async()=>{
 for(let id=1;id<=4;id++){
  const {api,calls}=harness([wrap(route(id)),wrap(route(id)+'?v=2')]);
  a.equal(await api.resolveRoute(station(id)),route(id));
  a.equal(await api.resolveRoute(station(id),route(id)),route(id)+'?v=2');
  a.equal(calls.length,2);a.ok(calls[0][0].endsWith('hdcctv'+id+'&client=html5'));
  a.equal(calls[0][1].credentials,'omit');a.equal(calls[0][1].redirect,'error');
 }
});
test('refuse wrong channel, untrusted host, credentials, malformed or refused responses',async()=>{
 for(const s of [wrap(route(2)),wrap(route(1).replace('.com/','.com.invalid/')),wrap(route(1).replace('//','//user@')),wrap(route(1).replace('https','http')),'bad',wrap(route(1)).replace('yes','no')]){
  a.equal(await harness([s]).api.resolveRoute(station(1)),'');
 }
});
test('other guide entries never trigger upstream calls',async()=>{
 const {api,calls}=harness([]);
 for(const ch of [station(5),{...station(1),name:'CCTV-2 财经'},{...station(1),group:'其他'}])a.equal(await api.resolveRoute(ch),'');
 a.equal(calls.length,0);
});

const app=require('fs').readFileSync(require('path').join(__dirname,'../app/app.js'),'utf8');
function playback(){
 const calls=[],video={webkitDecodedFrameCount:0},state={};
 let timer,start;
 const ctx={window:{LiteFlixNative:{playOfficialCctv:id=>calls.push(id)},LiteFlixLive:{resolveRoute:async()=>route(1)}},
 state,document:{hidden:false},$:()=>video,setTimeout:f=>{timer=f},liveAll:()=>[{...station(1),dynamic:'1'}],
 buildLiveShell:()=>({classList:{add(){},contains:()=>true}}),closeLive(){state.liveRecovery=null},
 stopLiveRecovery(){},destroyLive(){},setLiveWaiting(){},renderLiveChannel(){},liveUi(){},syncLiveBars(){},
 playLive:()=>calls.push('direct'),RECOVERY:{create(o){return {choose(xs,line){start=()=>o.onStart({token:1,line})},current:()=>true}}}};
 vm.runInNewContext(app.slice(app.indexOf('  function openLive(i)'),app.indexOf('  function stepStream(')),ctx);
 return {ctx,video,state,calls,tick:()=>timer(),async direct(){ctx.openLive(0,'direct');await start()}};
}
test('official player is primary and sparse direct video returns to the same channel',async()=>{
 const h=playback();h.ctx.openLive(0);a.deepEqual(h.calls,['1']);
 await h.direct();for(const t of [4,8,12]){h.video.currentTime=t;h.tick()}a.deepEqual(h.calls,['1','direct','1']);
});
for(const kind of ['paused','healthy','closed','hidden','gesture'])test('watchdog respects '+kind,async()=>{
 const h=playback();await h.direct();
 if(kind==='paused')h.state.liveUserPaused=true;
 if(kind==='healthy')h.video.webkitDecodedFrameCount=200;
 if(kind==='closed')h.ctx.closeLive();
 if(kind==='hidden')h.ctx.document.hidden=true;
 if(kind==='gesture')h.state.liveGesture=()=>{};
 h.tick();a.deepEqual(h.calls,['direct']);
});
