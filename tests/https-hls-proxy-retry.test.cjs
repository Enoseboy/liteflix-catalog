'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../app/app.js'),'utf8');
const code=source.slice(source.indexOf('  function throughProxy(url'),source.indexOf('  function destroyLive()'));

function live(url='https://example.invalid/live.m3u8') {
  let video, active=true, failures=0;
  const handlers={},loads=[],timers=new Map();let timerId=0,lastDelay=0;
  const old={cloneNode:()=>({addEventListener(){},play:()=>Promise.resolve()}),replaceWith(v){video=v}};
  let selected=old;
  const flow={current:()=>active,arm(){},fail(){failures++}};
  class Hls {
    static Events={ERROR:'error',MANIFEST_PARSED:'manifest',FRAG_BUFFERED:'frag'};
    static ErrorTypes={NETWORK_ERROR:'networkError'};
    static isSupported(){return true}
    on(type,fn){handlers[type]=fn}
    loadSource(value){loads.push(value)}
    attachMedia(){}
  }
  const ctx={window:{Hls},URL,state:{liveRecovery:flow,liveUserPaused:false},setTimeout(fn,delay){lastDelay=delay;const id=++timerId;timers.set(id,fn);return id},clearTimeout(id){timers.delete(id)},
    $:()=>selected,syncLivePlayButton(){},syncLiveBars(){},setLiveWaiting(){},setLiveStage(){},observePlayback(){}};
  const playLive=vm.runInNewContext(code+';playLive',ctx);
  old.replaceWith=v=>{video=v;selected=v};
  playLive(url,flow,1);
  return {loads,failures:()=>failures,error:data=>handlers.error(null,data),manifest:()=>handlers.manifest(),
    tick:()=>{for(const [id,fn] of [...timers]){timers.delete(id);fn()}},pending:()=>timers.size,delay:()=>lastDelay,
    close:()=>{active=false;ctx.state.liveProxyRetryCleanup?.()},switch:()=>{selected={};ctx.state.liveProxyRetryCleanup?.()}};
}

const manifest=(url,code=0)=>({fatal:true,type:'networkError',details:'manifestLoadError',response:{code},context:{url}});

test('HTTPS live manifest retries through native proxy once, then fails normally',()=>{
  const url='https://example.invalid/live.m3u8',p=live(url);
  assert.deepEqual(p.loads,[url]);
  p.error(manifest(url));
  assert.deepEqual(p.loads,[url,'https://appassets.androidplatform.net/__proxy?u='+encodeURIComponent(url)]);
  assert.equal(p.failures(),0);
  p.error(manifest(url)); // late original error cannot defeat the proxy attempt
  assert.equal(p.failures(),0);
  p.error(manifest(p.loads[1]));
  assert.equal(p.failures(),1);
  assert.equal(p.loads.length,2);
});

test('other errors and internal URLs do not retry; obsolete player cannot retry',()=>{
  const p=live();p.error(manifest(p.loads[0],403));
  assert.equal(p.loads.length,1);assert.equal(p.failures(),1);
  const internal=live('https://appassets.androidplatform.net/internal.m3u8');
  internal.error(manifest(internal.loads[0]));assert.equal(internal.loads.length,1);
  const closed=live();closed.close();closed.error(manifest(closed.loads[0]));assert.equal(closed.loads.length,1);
  const switched=live();switched.switch();switched.error(manifest(switched.loads[0]));assert.equal(switched.loads.length,1);
});

test('untagged and response.url errors are bounded around proxy manifest',()=>{
  const p=live(),url=p.loads[0];
  p.error(manifest(url));
  p.error({fatal:true,type:'networkError',details:'manifestLoadError',response:{code:0}});
  assert.equal(p.failures(),0);assert.equal(p.pending(),1);assert.equal(p.delay(),25000);
  p.manifest();assert.equal(p.pending(),0);
  p.error({fatal:true,type:'networkError',details:'manifestLoadError',response:{code:0}});
  assert.equal(p.failures(),0);
  p.error({fatal:true,type:'networkError',details:'manifestLoadError',response:{code:0,url}});
  assert.equal(p.failures(),0);
  p.error({fatal:true,type:'networkError',details:'manifestLoadError',response:{code:0,url:p.loads[1]}});
  assert.equal(p.failures(),1);
  const q=live();q.error(manifest(q.loads[0]));q.error({fatal:true,type:'networkError',details:'manifestLoadError',response:{code:0}});
  q.tick();assert.equal(q.failures(),1);
  const closed=live();closed.error(manifest(closed.loads[0]));closed.error({fatal:true,type:'networkError',details:'manifestLoadError',response:{code:0}});closed.close();closed.tick();assert.equal(closed.failures(),0);
});

test('VOD fatal handler gates the same one-shot proxy retry by ownership',()=>{
  const start=source.indexOf('      hls.on(window.Hls.Events.ERROR, (evt, data) => {');
  const end=source.indexOf('      hls.loadSource(throughProxy(res.url));',start);
  assert.ok(start>0&&end>start);
  const handler=source.slice(start,end);
  const url='https://example.invalid/movie.m3u8',loads=[];
  let active=true,failed=0;
  const hls={on(_event,fn){this.error=fn},loadSource(u){loads.push(u)}};
  const ctx={window:{Hls:{Events:{ERROR:'error'},ErrorTypes:{NETWORK_ERROR:'networkError',MEDIA_ERROR:'mediaError'}}},
    hls,current:()=>active,res:{url},failed:()=>failed++,recovered:false,proxyRetried:false,
    hlsErrorUrl:d=>d?.context?.url||d?.response?.url||'',proxyUrl:u=>'https://appassets.androidplatform.net/__proxy?u='+encodeURIComponent(u),
    isZeroStatusManifestError:d=>d?.type==='networkError'&&d?.details==='manifestLoadError'&&d?.response?.code===0,
    proxyManifestParsed:false,proxyUnknownGraceUntil:0,proxyUnknownErrorTimer:null,setTimeout:()=>1,Date,
    shouldRetryHttpsManifest:(u,d)=>u===url&&d.type==='networkError'&&d.details==='manifestLoadError'&&d.response?.code===0};
  vm.runInNewContext(handler,ctx);
  hls.error(null,manifest(url));assert.equal(loads.length,1);assert.equal(failed,0);
  hls.error(null,manifest(url));assert.equal(failed,0);
  hls.error(null,manifest(loads[0]));assert.equal(failed,1);
  active=false;hls.error(null,manifest(url));assert.equal(loads.length,1);
});

test('VOD untagged proxy error waits for native timeout budget and obeys ownership',()=>{
  const start=source.indexOf('      hls.on(window.Hls.Events.ERROR, (evt, data) => {');
  const end=source.indexOf('      hls.loadSource(throughProxy(res.url));',start);
  const url='https://example.invalid/movie.m3u8';let callback,delay,failed=0,active=true;
  const hls={on(_event,fn){this.error=fn},loadSource(){}};
  const ctx={window:{Hls:{Events:{ERROR:'error'},ErrorTypes:{NETWORK_ERROR:'networkError',MEDIA_ERROR:'mediaError'}}},hls,
    current:()=>active,res:{url},failed:()=>failed++,recovered:false,proxyRetried:false,proxyManifestParsed:false,
    proxyUnknownGraceUntil:0,proxyUnknownErrorTimer:null,Date,
    hlsErrorUrl:d=>d?.context?.url||d?.response?.url||'',proxyUrl:u=>u,
    isZeroStatusManifestError:d=>d?.type==='networkError'&&d?.details==='manifestLoadError'&&d?.response?.code===0,
    shouldRetryHttpsManifest:(u,d)=>u===url&&d.type==='networkError'&&d.details==='manifestLoadError'&&d.response?.code===0,
    setTimeout:(fn,ms)=>(callback=fn,delay=ms,1)};
  vm.runInNewContext(source.slice(start,end),ctx);
  hls.error(null,manifest(url));
  hls.error(null,{fatal:true,type:'networkError',details:'manifestLoadError',response:{code:0}});
  assert.equal(failed,0);assert.equal(delay,25000);
  active=false;callback();assert.equal(failed,0);
  active=true;hls.error(null,{fatal:true,type:'networkError',details:'manifestLoadError',response:{code:0}});
  callback();assert.equal(failed,1);
});
