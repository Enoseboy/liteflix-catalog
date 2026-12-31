const test=require('node:test'),a=require('node:assert/strict'),vm=require('node:vm');
const src=require('fs').readFileSync(require('path').join(__dirname,'../app/live.js'),'utf8');
const station=id=>({page:'https://tv.cctv.com/live/cctv'+id+'/',group:'央视',name:'CCTV-'+id+' 测试'});
const route=id=>'https://ldncctvwbcdcnc.v.wscdns.com/ldncctvwbcd/cdrmldcctv'+id+'_1/index.m3u8';
function harness(data){
 let now=1000;const calls=[],ctx={Date:{now:()=>now},window:{},URL,setTimeout,clearTimeout,AbortController,fetch:async(u,o)=>{
  calls.push([u,o]);return {ok:true,text:async()=>data.shift()};
 }};
 vm.runInNewContext(src,ctx);return {advance:ms=>now+=ms,api:ctx.window.LiteFlixLive,calls};
}
const wrap=url=>"var html5VideoData = '"+JSON.stringify({ack:'yes',hls_url:{hls2:url}})+"';";

test('confirmed low-frame endpoint cools down across refreshed query strings only temporarily',async()=>{
 const h=harness([wrap(route(1)+'?fresh=1'),wrap(route(1)+'?fresh=2')]);
 h.api.noteSparse(station(1),route(1)+'?expired=1');
 a.equal(await h.api.resolveRoute(station(1)),'');
 h.advance(60001);
 a.equal(await h.api.resolveRoute(station(1)),route(1)+'?fresh=2');
});
test('cooldown never prevents an alternate CDN or another channel',async()=>{
 const other=route(1).replace('cnc.v.wscdns.com','txy.liveplay.myqcloud.com');
 const h=harness([wrap(other),wrap(route(2))]);
 h.api.noteSparse(station(1),route(1));
 a.equal(await h.api.resolveRoute(station(1)),other);
 a.equal(await h.api.resolveRoute(station(2)),route(2));
});
test('a malformed or unrelated report cannot block a good channel',async()=>{
 const h=harness([wrap(route(2))]);
 h.api.noteSparse(station(1),route(2));
 h.api.noteSparse(station(2),'bad');
 a.equal(await h.api.resolveRoute(station(2)),route(2));
});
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


test('video watchdog quarantines the sparse route across two manual switches',async()=>{
 const h=playback(),source=harness([wrap(route(1)),wrap(route(1)+'?v=2')]);
 h.ctx.window.LiteFlixLive=source.api;
 await h.direct();h.tick(4,1);h.tick(8,3);h.tick(12,5);
 await h.direct();
 a.deepEqual(h.calls,['direct','1','1']);
 a.equal(source.calls.length,2);
});
