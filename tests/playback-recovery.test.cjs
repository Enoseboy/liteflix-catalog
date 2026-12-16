'use strict';
const test = require('node:test');
const {strict: assert} = require('node:assert');
const {create} = require('../app/playback-recovery.js');

const A = {key:'A', kind:'direct'}, B = {key:'B', kind:'direct'},
  C = {key:'C', kind:'direct'}, D = {key:'D', kind:'direct'},
  W = {key:'W', kind:'web'}, X = {key:'X', kind:'web'};
const L = {key:'L', kind:'live'}, M = {key:'M', kind:'live'};
function harness(mode = 'vod') {
  let now = 0, serial = 0, listener = null, pending = new Map(), removed = 0;
  let starts = [], waits = [], dropped = [], metrics = [];
  const clock = {now: () => now, set: (fn, ms) => {
    pending.set(++serial, {at: now + ms, fn});
    return serial;
  }, clear: (id) => pending.delete(id)};
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      const next = [...pending.entries()].sort((a,b) => a[1].at-b[1].at)[0];
      if (!next || next[1].at > end) break;
      pending.delete(next[0]);
      now = next[1].at;
      next[1].fn();
    }
    now = end;
  }
  const controller = create({mode, clock, events: {
    addEventListener(type, callback) {
      assert.equal(type, 'online');
      assert.equal(listener, null);
      listener = callback;
    },
    removeEventListener(type, callback) {
      assert.equal(type, 'online');
      assert.equal(listener, callback);
      listener = null;
      removed++;
    }
  }, onStart(x) { starts.push(x); controller.arm(x.token); },
  onWait: (x) => waits.push(x), onMetric: (x) => metrics.push(x), onAbandon: (token) => {
    dropped.push(token);
    assert.equal(controller.current(token), false);
    assert.equal(controller.fail(token), false); // e.g. destroy emits a final callback synchronously
  }});
  return {controller, starts, waits, metrics, advance, dropped, online: () => listener?.(),
    last: () => starts.at(-1), pending: () => pending.size, removes: () => removed,
    timer: () => [...pending.values()][0]?.fn};
}

test('startup 8s, at most two automatic source switches, timer probes only one line', () => {
  const h = harness(), c = h.controller;
  c.choose([A,B,C,D], A);
  h.advance(7999);
  assert.equal(h.starts.length, 1);
  h.advance(1);
  assert.equal(h.last().reason, 'startup-fallback');
  h.advance(16000);
  assert.deepEqual(h.starts.map(x => x.line.key), ['A','B','C']);
  assert.deepEqual(h.waits.at(-1), {kind:'exhausted',delay:2000,reason:'startup-timeout'});
  h.advance(2000);
  assert.equal(h.last().line, C);
  h.advance(8000);
  assert.equal(h.starts.length, 4);
  assert.equal(h.waits.at(-1).delay, 5000);
});

test('fatal error advances immediately and shares startup switch limit', () => {
  const h = harness(), c = h.controller;
  c.choose([A,B,C,D], A);
  c.fail(h.last().token);
  assert.equal(h.last().reason,'fatal-fallback');
  c.fail(h.last().token);
  c.fail(h.last().token);
  assert.deepEqual(h.starts.map(x => x.line.key), ['A','B','C']);
  assert.equal(h.waits.at(-1).reason, 'fatal');
  assert.equal(h.pending(),1);
});

test('online reawakens exhausted playback immediately; no double retry or timer leak', () => {
  const h=harness(), c=h.controller;
  c.choose([A],A);
  c.fail(h.last().token);
  const oldTimer=h.timer();
  h.online(); h.online(); oldTimer();
  assert.equal(h.starts.length,2);
  assert.equal(h.last().reason,'online');
  assert.equal(h.pending(),1);
});

test('manual retry preempts delayed retry; same checkpoint, genuine progress metric', () => {
  const h=harness(), c=h.controller, point={at:25.5, duration:100, identity:'A1'};
  c.choose([A],A);h.advance(300);
  c.progressed(h.last().token, point);
  c.fail(h.last().token);
  h.advance(550);c.retry();
  assert.equal(h.last().checkpoint, point);
  assert.equal(h.last().reason,'manual-retry');
  h.advance(250);
  c.progressed(h.last().token, {at:25.9});
  c.progressed(h.last().token, {at:26.2});
  assert.deepEqual(h.metrics, [
    {kind:'first-confirmed-progress', startupMs:300, recoveryMs:null},
    {kind:'first-confirmed-progress', startupMs:250, recoveryMs:800}
  ]);
  assert.equal(h.pending(),0);
});

test('manual selection receives full startup budget; late old events do nothing', () => {
  const h=harness(), c=h.controller;
  const old=c.choose([A,B],A);
  h.advance(7999);
  const previousTimer=h.timer();
  const selected=c.choose([A,B], B, {manual:true});
  previousTimer();c.fail(old);c.progressed(old, {at:29});h.online();
  h.advance(7999);
  assert.equal(h.last().token,selected);
  assert.equal(h.last().reason,'manual');
  h.advance(1);
  assert.equal(h.last().line,A);
  c.fail(h.last().token);
  h.online();
  assert.equal(h.last().line,B); // user's chosen line remains the retry preference
});

test('explicit ignore of stale progress; new episode never inherits checkpoint', () => {
  const h=harness(), c=h.controller;
  const old=c.choose([A],A);
  c.progressed(old,{at:27});
  const token=c.choose([{...B,key:'e2'}],{...B,key:'e2'});
  assert.equal(h.last().checkpoint,null);
  c.progressed(old,{at:100});
  c.fail(token); h.online();
  assert.equal(h.last().checkpoint,null);
});

test('handoff across direct lines uses latest verified checkpoint only', () => {
  const h=harness(), c=h.controller, cp={at:18.3};
  c.choose([A,B,C],A);
  c.progressed(h.last().token,cp);
  const old=h.last().token;
  c.fail(old,'stall');
  assert.equal(h.last().checkpoint,cp);
  c.progressed(old,{at:75});
  c.fail(h.last().token);
  assert.equal(h.last().checkpoint,cp);
});

test('iframe fallback never takes a direct checkpoint; 12s timer only tracks document load', () => {
  const h=harness(), c=h.controller;
  c.choose([A,W,X],A);
  c.progressed(h.last().token,{at:18}); c.fail(h.last().token);
  assert.equal(h.last().line,W);assert.equal(h.last().checkpoint,null);
  h.advance(11999); assert.equal(h.last().line,W);
  h.advance(1); assert.equal(h.last().line,X);
  c.loadedWeb(h.last().token);
  assert.equal(c.progressed(h.last().token,{at:80}),false);
  assert.equal(h.pending(),0);
  h.advance(100000);
  assert.equal(h.starts.length,3);
  assert.equal(h.metrics.length,1);
});

test('disarm paused attempt, rearm on user play without immediately falling back', () => {
  const h=harness(), c=h.controller, token=c.choose([A,B],A);
  h.advance(2000); c.disarm(token);
  h.advance(60000); assert.equal(h.last().token,token);
  c.arm(token);
  h.advance(7999); assert.equal(h.last().token,token);
  h.advance(1); assert.equal(h.last().line,B);
});

test('close removes online listener and invalidates queued timers and callbacks', () => {
  const h=harness(), c=h.controller;
  c.choose([A,B],A);
  c.fail(h.last().token);c.fail(h.last().token);
  const stale=h.timer();
  c.close();c.close();stale();h.online(); c.retry();h.advance(60000);
  assert.equal(h.removes(),1); assert.equal(h.pending(),0);
  assert.equal(h.starts.length,2);
  assert.equal(c.fail(h.last().token),false);
});

test('live retries same channel after 2s/5s/10s, then selects only next eligible channel', () => {
  const h=harness('live'), c=h.controller;
  c.choose([L,M],L);
  for(const ms of [2000,5000,10000]){
    c.fail(h.last().token);
    assert.equal(h.waits.at(-1).delay,ms);
    const length=h.starts.length;
    h.advance(ms - 1);assert.equal(h.starts.length,length);
    h.advance(1);
    assert.equal(h.last().line,L);
    assert.equal(h.last().checkpoint,null);
  }
  c.fail(h.last().token);
  assert.equal(h.last().line,M);
  assert.equal(h.last().reason,'live-fallback');
  c.fail(h.last().token);assert.equal(h.waits.at(-1).delay,2000);
});

test('live online resumes current channel during backoff and does not replenish the retry allowance', () => {
  const h=harness('live'), c=h.controller; c.choose([L,M],L);
  c.fail(h.last().token);
  h.online(); assert.equal(h.last().line,L);assert.equal(h.last().reason,'online');
  c.fail(h.last().token);
  assert.equal(h.waits.at(-1).delay,5000);
});

test('live started with a real advancing sample re-earns initial backoff and is never seeked', () => {
  const h=harness('live'), c=h.controller, token=c.choose([L,M],L);
  c.fail(token);h.advance(2000);
  c.progressed(h.last().token,{at:31});
  c.fail(h.last().token);
  assert.equal(h.waits.at(-1).delay,2000);h.advance(2000);
  assert.equal(h.last().checkpoint,null);
});

test('live final channel exhaustion waits in the player; online restarts the selected channel', () => {
  const h=harness('live'),c=h.controller;c.choose([L,M],L);
  for(const expect of [L,M]){
    for(const ms of [2000,5000,10000]){
      assert.equal(h.last().line,expect);
      c.fail(h.last().token);
      h.advance(ms);
    }
    c.fail(h.last().token);
  }
  assert.equal(h.waits.at(-1).kind,'exhausted');
  h.online();
  assert.equal(h.last().line,L);
});

test('live channel selection cancels prior wait and rejects page-only rows', () => {
  const h=harness('live'),c=h.controller;
  const expired=c.choose([L,M],L);c.fail(expired);const task=h.timer();
  c.choose([L,M],M,{manual:true});task();c.progressed(expired);h.advance(1000);
  assert.equal(h.last().line,M);assert.equal(h.starts.length,2);
  assert.throws(() => c.choose([L,{key:'official',kind:'page'}],L),'eligible');
});

test('do not execute periodic retries faster and faster if offline persists', () => {
  const h=harness(),c=h.controller;c.choose([A],A);
  for(const ms of [2000,5000,10000,20000,30000,60000,60000]){
    c.fail(h.last().token);
    assert.equal(h.waits.at(-1).delay,ms);
    h.advance(ms);
  }
  assert.equal(h.pending(),1);
});

test('only current media may clear an ended or invalidated direct checkpoint', () => {
  const h=harness(),c=h.controller;
  const one=c.choose([A,B],A);
  c.progressed(one,{at:12});c.fail(one);
  const two=h.last().token;assert.equal(h.last().checkpoint.at,12);
  assert.equal(c.clearProgress(one),false);
  c.clearProgress(two);
  c.fail(two);h.online();
  assert.equal(h.last().checkpoint,null);
});

test('a held automatic timer or online event cannot win over manual selection', () => {
  const h=harness(), c=h.controller, first=c.choose([A,B],A);
  c.hold();
  c.fail(first);
  h.online();
  h.advance(30000);
  assert.equal(h.starts.length,1);
  c.release();
  assert.equal(h.last().line,B);
});
test('restore initial verified checkpoint for a same-episode manual line change', () => {
  const h=harness(),c=h.controller,cp={at:15, duration:90, identity:'fixture'};
  c.choose([B,A],B,{manual:true,checkpoint:cp});
  assert.equal(h.last().checkpoint,cp);
});
