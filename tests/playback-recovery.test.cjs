'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {create}=require('../app/playback-recovery.js');
const line=(key,kind='direct')=>({key,kind});
const A=line('A'), B=line('B'), C=line('C'), D=line('D'), W=line('W','web'), X=line('X','web');
const L=line('L','live'), M=line('M','live');
function harness(mode='vod',options={}){
  let now=0, id=0, on;
  const timers=new Map(), starts=[], waits=[], metrics=[];
  const clock={now:()=>now,set(fn,delay){timers.set(++id,{at:now+delay,fn});return id;},clear(i){timers.delete(i);}};
  const c=create({...options,mode,clock,events:{addEventListener(k,fn){assert.equal(k,'online');on=fn;},
    removeEventListener(k,fn){assert.equal(k,'online');assert.equal(fn,on);on=null;}},
    onStart(x){starts.push(x);c.arm(x.token);},onWait:x=>waits.push(x),onMetric:x=>metrics.push(x),
    onAbandon(tok){assert.equal(c.current(tok),false);assert.equal(c.fail(tok),false);}});
  const advance=(ms)=>{
    const limit=now+ms;
    for(;;){const p=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];if(!p||p[1].at>limit)break;
      timers.delete(p[0]);now=p[1].at;p[1].fn();}
    now=limit;
  };
  return {c,starts,waits,metrics, advance,timers,last:()=>starts.at(-1),online:()=>on?.(),
    keys:()=>starts.map(x=>x.line.key)};
}
test('startup only advances at 8s and stops after two fallback lines',()=>{
  const h=harness();h.c.choose([A,B,C,D],A);h.advance(7999);
  assert.deepEqual(h.keys(),['A']);h.advance(16001);
  assert.deepEqual(h.keys(),['A','B','C']);assert.equal(h.waits.at(-1).delay,2000);
  h.advance(10000);assert.deepEqual(h.keys(),['A','B','C','C']);assert.equal(h.waits.at(-1).delay,5000);
});
test('fatal switches immediately, preserves check point and dismisses stale fatal',()=>{
  const h=harness();const p={at:17.8},a=h.c.choose([A,B],A);h.c.progressed(a,p);
  h.c.fail(a);assert.equal(h.last().checkpoint,p);assert.equal(h.last().reason,'fatal-fallback');
  assert.equal(h.c.fail(a),false);assert.equal(h.c.progressed(a,{at:90}),false);
  h.c.fail(h.last().token);h.online();assert.equal(h.last().line,A);assert.equal(h.last().checkpoint,p);
});
test('online once, backoff cancel, current confirmed recovery telemetry',()=>{
  const h=harness();h.c.choose([A],A);h.c.fail(h.last().token);h.advance(500);h.online();h.online();h.advance(200);
  h.c.progressed(h.last().token,{at:23});assert.equal(h.metrics.at(-1).recoveryMs,700);
  assert.equal(h.starts.length,2);assert.equal(h.timers.size,0);
});
test('manual choice owns retry preference and is not preempted by stale delayed callback',()=>{
  const h=harness();const a=h.c.choose([A,B],A);
  const oldTimer=[...h.timers.values()][0].fn;h.c.hold();h.c.fail(a);h.online();h.advance(30000);
  h.c.choose([A,B],B,{manual:true,checkpoint:{at:8.5}});oldTimer();
  h.advance(7999);assert.equal(h.last().line,B);assert.equal(h.last().checkpoint.at,8.5);
  h.advance(1);assert.equal(h.last().line,A);h.c.fail(h.last().token);h.online();assert.equal(h.last().line,B);
});
test('new episode clear old point and replacement disposed listeners',()=>{
  const h=harness();let t=h.c.choose([A],A);h.c.progressed(t,{at:23});h.c.choose([B],B);
  assert.equal(h.last().checkpoint,null);assert.equal(h.c.progressed(t,{at:33}),false);
  h.c.fail(h.last().token);const old=[...h.timers.values()][0].fn;h.c.close();old();h.online();h.advance(120000);
  assert.equal(h.starts.length,2);assert.equal(h.timers.size,0);
});
test('iframe uses 12s deadline and never borrows VOD seek point',()=>{
  const h=harness();let t=h.c.choose([A,W,X],A);h.c.progressed(t,{at:15});h.c.fail(t);
  assert.equal(h.last().checkpoint,null);h.advance(11999);assert.equal(h.last().line,W);
  h.advance(1);assert.equal(h.last().line,X);h.c.loadedWeb(h.last().token);
  assert.equal(h.c.progressed(h.last().token,{at:10}),false);assert.equal(h.timers.size,0);
});
test('live starts with same-channel 2/5/10s, then switches to direct fallback',()=>{
 const h=harness('live');h.c.choose([L,M],L);
 for(const n of [2000,5000,10000]){h.c.fail(h.last().token);assert.equal(h.waits.at(-1).delay,n);h.advance(n);assert.equal(h.last().line,L);}
 h.c.fail(h.last().token);assert.deepEqual(h.keys(),['L','L','L','L','M']);assert.equal(h.last().checkpoint,null);
 assert.throws(()=>h.c.choose([L,line('official','page')],L),'eligible');
});
test('live online accelerates current retry without resetting its remaining limit',()=>{
 const h=harness('live');h.c.choose([L,M],L);h.c.fail(h.last().token);h.online();h.online();
 assert.deepEqual(h.keys(),['L','L']);h.c.fail(h.last().token);assert.equal(h.waits.at(-1).delay,5000);
 h.c.choose([L,M],M,{manual:true});h.advance(5000);assert.deepEqual(h.keys(),['L','L','M']);
});
test('held VOD reconnect forgets a failure and signal superseded by confirmed progress',()=>{
  const events=new EventTarget(), starts=[], blocked=[];
  const c=create({mode:'vod',autoFallback:false,events,onStart:x=>starts.push(x),onBlocked:x=>blocked.push(x)});
  const token=c.choose([A,B],A);
  c.progressed(token,{at:41});
  c.hold();c.fail(token);events.dispatchEvent(new Event('online'));
  c.progressed(token,{at:43});
  c.release();
  assert.equal(starts.length,1);
  assert.equal(blocked.length,0);
  c.fail(token);events.dispatchEvent(new Event('online'));
  assert.equal(starts.length,2);
  assert.equal(starts[1].checkpoint.at,43);
  c.close();
});

test('a paused live retry still waits its full same-channel delay after online',()=>{
  const h=harness('live');
  const token=h.c.choose([L,M],L);
  h.c.fail(token);h.c.hold();h.online();h.advance(5000);
  h.c.release();h.advance(1999);
  assert.deepEqual(h.keys(),['L']);
  h.advance(1);
  assert.deepEqual(h.keys(),['L','L']);
  assert.equal(h.last().reason,'same-channel-retry');
});
test('persistent loss uses capped low-frequency retry and no automatic rotation',()=>{
 const h=harness();h.c.choose([A],A);
 for(const n of [2000,5000,10000,20000,30000,60000,60000]){
   h.c.fail(h.last().token);assert.equal(h.waits.at(-1).delay,n);h.advance(n);
 }
});

test('direct VOD fixed reconnect deadline survives duplicate signals and media disarm',()=>{
  const h=harness('vod',{autoFallback:false,onlineDelay:120});
  const token=h.c.choose([A],A);
  h.c.progressed(token,{at:41});
  h.c.fail(token);h.online();h.advance(31);h.online();h.c.disarm(token);
  h.advance(88);assert.deepEqual(h.keys(),['A']);
  h.advance(1);assert.deepEqual(h.keys(),['A','A']);
  assert.equal(h.last().reason,'online');
  assert.equal(h.last().checkpoint.at,41);
});

test('confirmed progress or explicit retry invalidates a queued reconnect callback',()=>{
  for(const retry of [false,true]){
    const h=harness('vod',{autoFallback:false,onlineDelay:120});
    const token=h.c.choose([A],A);
    h.c.progressed(token,{at:41});
    h.c.fail(token);h.online();
    const late=[...h.timers.values()][0].fn;
    if(retry)h.c.retry();
    else h.c.progressed(token,{at:42});
    late();h.advance(120);
    assert.deepEqual(h.keys(),retry?['A','A']:['A']);
    if(retry)assert.equal(h.last().reason,'manual-retry');
  }
});
