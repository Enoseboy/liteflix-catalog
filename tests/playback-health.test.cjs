'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'app', name), 'utf8');
const media = { key: 'demo', name: 'Demo', type: 'movie', year: 2026, seasons: [] };
const lines = ['A', 'B'].map(id => ({ id, label: id }));
const direct = id => ({ site: { id, name: id }, url: 'about:blank#' + id });
const noop = () => {};

// Exercise the actual click handler, player and health module. DOM, CDNs, timers
// and video events are local doubles; boot, gestures and subtitles are not run.
function setup(storage = new Map(), settings = {vodAutoSwitch:false}) {
  const nodes = new Map(), timers = new Map(), intervals = new Map();
  const node = id => {
    const listeners = {}, classes = new Set(id === 'player' ? ['open'] : []);
    const el = {
      id, dataset:{}, buffered:{length:0}, classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) },
      querySelector: () => null, querySelectorAll: () => [],
      appendChild(child) { if (child.id) nodes.set(child.id, child); },
      cloneNode() { return node(this.id); },
      replaceWith(next) { nodes.set(this.id, next); },
      remove() { nodes.delete(this.id); },
      addEventListener(e, fn) { (listeners[e] ||= []).push(fn); },
      removeEventListener(e, fn) { if (listeners[e]) listeners[e] = listeners[e].filter(f => f !== fn); },
      dispatchEvent(e) { this.emit(e.type); return true; },
      emit(e) { (listeners[e] || []).forEach(fn => fn({ type: e })); },
      setAttribute: noop, removeAttribute: noop, load: noop, pause: noop,
      play: () => Promise.reject(new Error('NotAllowedError')),
      canPlayType: () => 'maybe', paused: true, currentTime: 0, readyState: 0, duration: 90,
      videoWidth: 0, videoHeight: 0
    };
    return el;
  };
  for (const id of ['tbSearch','tbRefresh','tabbar','player','pStage','pStatus','pMsg','pframe','psrc','pQ','toast']) nodes.set(id, node(id));
  // innerHTML in the offline route creates its own video.
  Object.defineProperty(nodes.get('player'), 'innerHTML', {
    set(html) {
      if (html.includes('id="pVideo"')) {
        nodes.set('pVideo', node('pVideo'));
        nodes.set('pWrap', node('pWrap'));
      }
    }
  });
  class Hls {
    static isSupported() { return true; }
    static Events = { MANIFEST_PARSED:'manifest', LEVEL_SWITCHED:'switch', LEVEL_LOADED:'level', ERROR:'error' };
    static ErrorTypes = { MEDIA_ERROR: 'media' };
    constructor() { this.handlers = {}; this.levels = [{ height: 720 }, { height: 1080 }]; this.currentLevel = 0; }
    on(e, fn) { this.handlers[e] = fn; }
    emit(e, data) { this.handlers[e](e, data); }
    attachMedia() {}
    destroy() {}
    loadSource() {}
  }
  const mac = { SITES: [direct('X').site, direct('Y').site], resolve: async () => null, resolveOn: async () => null };
  const sb = {
    Event: class { constructor(type) { this.type=type; } },
    Hls, LiteFlixMac: mac, LiteFlixSettings: { get: () => ({ autoSkip: true, ...settings }) },
    LiteFlixStore: { addHistory: noop }, LiteFlixLibrary: { byId: () => media },
    LiteFlixLines: { order: () => lines, urlFor: l => 'about:blank#' + l.id },
    localStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v), removeItem:k=>storage.delete(k) },
    fetch: async () => ({ type: 'opaque', status: 0, ok: false }),
    document: {
      readyState: 'loading', addEventListener: noop, createElement: () => node(''),
      body: { contains: v => nodes.get(v.id) === v },
      querySelector: s => s === '#pQ .on' ? { dataset:{ l:'-1' } } : nodes.get(s.slice(1)),
      querySelectorAll: () => []
    },
    addEventListener: noop, removeEventListener: noop,
    setTimeout(fn, ms) { timers.set(fn, ms); return fn; },
    clearTimeout(fn) { timers.delete(fn); }, setInterval(fn,ms){intervals.set(fn,ms);return fn;}, clearInterval(fn){intervals.delete(fn);}
  };
  let now=1000; sb.Date={now:()=>now};
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(read('health.js'), sb);
  vm.runInContext(read('vod-quality.js'), sb);
  vm.runInContext(read('playback-resume.js'), sb);
  vm.runInContext(read('playback-recovery.js'), sb);
  const marker = '  function boot() {';
  const hooks = '  mountControls = () => {}; global.api = { state, VOD_QUALITY, qualityRank, startDirect, chipState, webDot, onClick, mountDirect, loadLine, switchDirect, closePlayer, openOfflinePlayer };';
  vm.runInContext(read('app.js').replace(marker, hooks + '\n' + marker), sb);
  const api = sb.api;
  api.state.m = media;
  return {
    ...api, sb, mac, get: id => nodes.get(id), health: sb.LiteFlixHealth, elapse:ms=>{now+=ms;},
    run(ms) { for (const [fn, n] of [...timers]) if (n === ms) { timers.delete(fn); fn(); } for(const [fn,n] of intervals)if(n===ms)fn(); },
    click(dataset) { api.onClick({ target: { closest: () => ({ dataset }) } }); },
    mount(id,source=direct(id)) { api.mountDirect(media, source, { season: 1, episode: 1 }); return nodes.get('pVideo'); }
  };
}

test('web probes: opaque and status zero unknown, HTTP error fail, 2xx not playback', async () => {
  const x = setup();
  assert.equal((await x.health.probe(lines[0], media)).status, 'unknown');
  assert.equal(x.health.get(lines[0]), 'unknown');
  x.sb.fetch = async () => ({ status:0, ok:true });
  assert.equal(await x.health.reachable('about:blank'), 'unknown');
  x.sb.fetch = async () => ({ status:403, ok:false });
  assert.equal(await x.health.reachable('about:blank'), 'fail');
  x.sb.fetch = async () => ({ status:200, ok:true });
  assert.equal(x.webDot(await x.health.reachable('about:blank')), 'unknown');
  assert.equal(x.webDot('fail'), 'fail');
});

test('detail click respects explicit B; iframe load stays unverified and does not auto-skip', () => {
  const x = setup();
  x.click({ act:'play', key:media.key, line:'B' });
  assert.equal(x.get('pframe').src, 'about:blank#B');
  x.get('pframe').onload();
  x.run(12000);
  assert.equal(x.state.lineId, 'B');
  assert.equal(x.get('pStatus').className, 'p-status');
  assert.match(x.get('pMsg').textContent, /播放未确认/);
});

test('a slow iframe stays selected; a stale load cannot confirm after manual change', () => {
  const x = setup();
  x.loadLine(media, lines[0]);
  const old = x.get('pframe').onload;
  x.run(12000);
  assert.equal(x.state.lineId, 'A');
  assert.match(x.get('pMsg').textContent,/加载偏慢/);
  x.loadLine(media, lines[1]);
  old();
  assert.equal(x.state.loaded, false);
});

test('HLS manifest, level, denied autoplay, seek and audio-only time do not turn the chip green', async () => {
  const x = setup(), v = x.mount('X'), hls = x.state.hls;
  hls.emit('manifest');
  hls.emit('switch');
  await Promise.resolve();
  assert.equal(x.get('pStatus').className, 'p-status');
  assert.equal(x.chipState('X'), 'unknown');
  v.paused = false; v.readyState = 3;
  v.emit('playing');
  v.currentTime = 1;
  v.emit('timeupdate');
  assert.equal(x.chipState('X'), 'unknown');
  v.videoWidth = 640; v.videoHeight = 360;
  v.seeking = true; v.currentTime = 20; v.emit('timeupdate');
  v.seeking = false; v.emit('seeked'); v.emit('timeupdate');
  assert.equal(x.chipState('X'), 'unknown');
  v.currentTime += 0.25; v.emit('timeupdate');
  assert.equal(x.chipState('X'), 'ok');
  assert.equal(x.get('pStatus').className, 'p-status ok');
  v.emit('waiting');
  hls.emit('switch');
  assert.notEqual(x.chipState('X'), 'ok');
  assert.match(x.get('pMsg').textContent, /缓冲/);
  v.emit('playing'); v.currentTime += 0.25; v.emit('timeupdate');
  assert.equal(x.chipState('X'), 'ok');
  v.paused = true; v.emit('pause');
  assert.notEqual(x.chipState('X'), 'ok');
});

test('native metadata and cached candidates are not proof of playback', () => {
  const x = setup();
  x.sb.Hls = null;
  x.state.directAll = [direct('X'), direct('Y')];
  x.state.directTried.Y = true;
  const v = x.mount('X');
  v.emit('loadedmetadata');
  assert.notEqual(x.chipState('X'), 'ok');
  assert.notEqual(x.chipState('Y'), 'ok');
  Object.assign(v, { readyState:3, paused:false, videoWidth:640, videoHeight:360 });
  v.emit('playing'); v.currentTime = 0.25; v.emit('timeupdate');
  assert.equal(x.chipState('X'), 'ok');
});

test('old HLS error and video progress cannot replace the new player', () => {
  const x = setup(), old = x.mount('X'), hls = x.state.hls, v = x.mount('Y');
  Object.assign(old, { readyState:3, paused:false, videoWidth:640, videoHeight:360 });
  old.emit('playing'); old.currentTime = 1; old.emit('timeupdate');
  hls.emit('manifest'); hls.emit('error', { fatal:true, type:'network' });
  assert.equal(x.get('pVideo'), v);
  assert.equal(x.state.direct.site.id, 'Y');
  assert.equal(x.get('pStatus').className, 'p-status');
});

test('late direct result cannot replace an explicit web choice or reopen a closed player', async () => {
  for (const close of [false, true]) {
    const x = setup();
    let resolve;
    x.mac.resolveOn = () => new Promise(done => { resolve = done; });
    const pending = x.switchDirect('X');
    if (close) x.closePlayer();
    else x.loadLine(media, lines[1]);
    resolve(direct('X'));
    await pending;
    assert.equal(x.state.direct, null);
    assert.equal(x.get('pVideo'), undefined);
  }
});
test('fatal direct error is not confused with a cached match or a manual switch', async () => {
  const x = setup();
  x.state.directAll = [direct('X')];
  x.mac.resolveOn = async id => direct(id);
  x.mount('X');
  x.state.hls.emit('error', { fatal:true, type:'network' });
  await new Promise(setImmediate);
  assert.equal(x.state.direct.site.id, 'X');
  assert.equal(x.chipState('X'), 'fail');
  assert.match(x.get('psrc').innerHTML, /播放失败/);
  await x.switchDirect('X');
  assert.equal(x.chipState('X'), 'unknown');
  assert.notEqual(x.chipState('Y'), 'fail');
});

test('manual VOD switch after a fatal network error resumes only a compatible source', async () => {
  for (const compatible of [true, false]) {
    const x = setup();
    x.state.directAll = ['X', 'Y'].map(id => ({
      ...direct(id), vodName: media.name, total: 1,
      vodYear: id === 'Y' && !compatible ? '2025' : String(media.year)
    }));
    await x.switchDirect('X');
    const old = x.get('pVideo');
    Object.assign(old, { paused: false, readyState: 3, videoWidth: 640, videoHeight: 360, currentTime: 37 });
    old.emit('playing');
    old.currentTime = 37.25;
    old.emit('timeupdate');
    assert.equal(x.chipState('X'), 'ok');

    x.state.hls.emit('error', { fatal: true, type: 'network' });
    assert.equal(x.get('pVideo'), old);
    assert.equal(x.chipState('X'), 'fail');
    // A late event from the failed line must neither advance nor clear the saved position.
    old.currentTime = 78;
    old.emit('timeupdate');
    old.emit('ended');

    await x.switchDirect('Y');
    const next = x.get('pVideo');
    assert.equal(x.state.direct.site.id, 'Y');
    next.emit('loadedmetadata');
    assert.equal(next.currentTime, 0);
    next.seekable = { length: 1, start: () => 0, end: () => next.duration };
    next.emit('progress');
    assert.equal(next.currentTime, compatible ? 37.25 : 0);
  }
});

// Only resolve a request when the test chooses to. No media or network access.
function pendingVodSwitch(failure = 'before') {
  const x = setup(), events = new EventTarget();
  x.sb.addEventListener = events.addEventListener.bind(events);
  x.sb.removeEventListener = events.removeEventListener.bind(events);
  const calls = [], requests = {};
  x.mac.resolveOn = id => new Promise((resolve, reject) => {
    calls.push(id);
    requests[id] = { resolve, reject };
  });
  const old = x.mount('X');
  Object.assign(old, { paused: false, readyState: 3, videoWidth: 640, videoHeight: 360, currentTime: 41 });
  old.emit('playing');
  old.currentTime = 41.25;
  old.emit('timeupdate');
  assert.equal(x.chipState('X'), 'ok');
  const fail = () => x.state.hls.emit('error', { fatal: true, type: 'network' });
  if (failure === 'before') fail();
  const selecting = x.switchDirect('Y');
  if (failure === 'during') fail();
  return { x, old, calls, requests, selecting, online: () => events.dispatchEvent(new Event('online')) };
}

for (const timing of ['before', 'during']) {
  test('held VOD reconnect retries X once with its confirmed point after Y fails (X failed ' + timing + ' selection)', async () => {
    const { x, old, calls, requests, selecting, online } = pendingVodSwitch(timing);
    online();
    if (timing === 'during') online();
    assert.deepEqual(calls, ['Y']);
    assert.equal(x.get('pVideo'), old);
    if (timing === 'before') requests.Y.resolve(null);
    else requests.Y.reject(new Error('lookup failed'));
    await selecting;
    x.run(120);
    assert.deepEqual(calls, ['Y', 'X']);
    assert.equal(x.get('pStatus').className, 'p-status');
    assert.match(x.get('pMsg').textContent, /正在.*(重试|解析)/);
    online();
    old.currentTime = 79;
    old.emit('timeupdate');
    old.emit('ended');
    requests.X.resolve(direct('X'));
    await new Promise(setImmediate);
    const video = x.get('pVideo');
    assert.notEqual(video, old);
    assert.equal(x.state.direct.site.id, 'X');
    video.emit('loadedmetadata');
    assert.equal(video.currentTime, 0);
    video.seekable = { length: 1, start: () => 0, end: () => video.duration };
    video.emit('progress');
    assert.equal(video.currentTime, 41.25);
    video.emit('seeked');
    online();
    assert.deepEqual(calls, ['Y', 'X']);
  });
}

test('held VOD reconnect cannot revive X after a successful switch or close', async () => {
  for (const close of [false, true]) {
    const { x, calls, requests, selecting, online } = pendingVodSwitch();
    online();
    if (close) x.closePlayer();
    requests.Y.resolve(close ? null : direct('Y'));
    await selecting;
    online();
    x.run(8000);
    assert.deepEqual(calls, ['Y']);
    assert.equal(x.state.direct?.site.id, close ? undefined : 'Y');
    assert.equal(x.get('player').classList.contains('open'), !close);
    if (close) assert.equal(x.get('pVideo'), undefined);
  }
});

test('held VOD reconnect needs both a failed line and an online signal', async () => {
  for (const failure of ['before', 'none']) {
    const { x, old, calls, requests, selecting, online } = pendingVodSwitch(failure);
    if (failure === 'none') online();
    requests.Y.resolve(null);
    await selecting;
    assert.deepEqual(calls, ['Y']);
    assert.equal(x.get('pVideo'), old);
    if (failure === 'before') {
      online();
      x.run(120);
      assert.deepEqual(calls, ['Y', 'X']);
    }
  }
});

test('held VOD reconnect discards a late retry result when a new choice or close wins', async () => {
  for (const close of [false, true]) {
    const { x, calls, requests, selecting, online } = pendingVodSwitch();
    online();
    requests.Y.resolve(null);
    await selecting;
    x.run(120);
    assert.deepEqual(calls, ['Y', 'X']);
    if (close) x.closePlayer();
    else {
      const change = x.switchDirect('Y');
      requests.Y.resolve(direct('Y'));
      await change;
    }
    const winner = x.get('pVideo');
    requests.X.resolve(direct('X'));
    await new Promise(setImmediate);
    online();
    assert.equal(x.get('pVideo'), winner);
    assert.equal(x.state.direct?.site.id, close ? undefined : 'Y');
    assert.deepEqual(calls, close ? ['Y', 'X'] : ['Y', 'X', 'Y']);
  }
});

test('held VOD reconnect reuses the same X lookup if another manual choice also fails', async () => {
  for (const retryFirst of [true, false]) {
    const { x, calls, requests, selecting, online } = pendingVodSwitch();
    online();
    requests.Y.resolve(null);
    await selecting;
    x.run(120);
    const second = x.switchDirect('Z');
    if (retryFirst) {
      requests.X.resolve(direct('X'));
      await new Promise(setImmediate);
      assert.equal(x.get('pVideo'), undefined);
      assert.match(x.get('pMsg').textContent, /解析 Z/);
    }
    requests.Z.resolve(null);
    await second;
    if (!retryFirst) {
      assert.match(x.get('pMsg').textContent, /正在重试原线路/);
      requests.X.resolve(direct('X'));
    }
    await new Promise(setImmediate);
    assert.deepEqual(calls, ['Y', 'X', 'Z']);
    assert.equal(x.state.direct?.site.id, 'X');
    const video = x.get('pVideo');
    video.seekable = { length: 1, start: () => 0, end: () => video.duration };
    video.emit('progress');
    assert.equal(video.currentTime, 41.25);
  }
});

test('initial delay does not start web; manual B still wins over late lookup', async () => {
  for (const manual of [false, true]) {
    const x = setup();
    let resolve;
    x.mac.resolve = () => new Promise(done => { resolve = done; });
    x.click({ act:'play', key:media.key });
    x.run(3000);
    assert.equal(x.get('pframe').src, undefined);
    if (manual) x.click({ act:'line', id:'B' });
    resolve({ primary:direct('X'), all:[direct('X')] });
    await new Promise(setImmediate);
    if (manual) {
      assert.equal(x.state.direct, null);
      assert.equal(x.get('pframe').src, 'about:blank#B');
    } else {
      assert.equal(x.state.direct.site.id, 'X');
      assert.equal(x.get('pframe').onload, null);
    }
  }
});

test('offline HLS waits for video progress as well', () => {
  const x = setup();
  x.openOfflinePlayer({ id: 'fixture', bytes: 0 });
  const v = x.get('pVideo');
  x.state.hls.emit('manifest');
  assert.notEqual(x.get('pStatus').className, 'p-status ok');
  Object.assign(v, { readyState:3, paused:false, videoWidth:640, videoHeight:360 });
  v.emit('playing'); v.currentTime = 0.25; v.emit('timeupdate');
  assert.match(x.get('pMsg').textContent, /离线播放中/);
});

function earlyBufferingFixture() {
  const x = setup();
  x.state.directAll = [direct('X')];
  x.mac.resolveOn = async id => direct(id);
  const v = x.mount('X');
  Object.assign(v, { paused: false, readyState: 3, videoWidth: 640, videoHeight: 360, currentTime: 2 });
  v.emit('play');
  v.emit('playing');
  v.emit('timeupdate');
  v.currentTime = 2.25;
  v.emit('timeupdate');
  assert.equal(x.chipState('X'), 'ok');
  v.readyState = 2;
  v.emit('waiting');
  return { x, v };
}

test('a confirmed early stall keeps the same line', async () => {
  const {x, v} = earlyBufferingFixture();
  x.run(7999);
  assert.equal(x.get('pVideo'), v);
  x.run(8000);
  await new Promise(setImmediate);
  assert.equal(x.state.direct.site.id, 'X');
  assert.equal(x.get('pVideo'), v);
  assert.equal(v.currentTime, 2.25);
});

test('an early buffering timer does not switch on pause or an unrelated seek', async () => {
  for (const change of ['pause', 'seek', 'resumed']) {
    const {x, v} = earlyBufferingFixture();
    if (change === 'pause') { v.paused = true; v.emit('pause'); }
    if (change === 'seek') { v.seeking = true; v.currentTime = 45; v.emit('seeking'); }
    if (change === 'resumed') { v.readyState = 3; v.emit('playing'); }
    x.run(8000);
    await new Promise(setImmediate);
    assert.equal(x.get('pVideo'), v, change);
    assert.equal(x.state.direct.site.id, 'X', change);
  }
});

test('real player gate starts with fast contiguous buffer and leaves user pause alone', async ()=>{
 const x=setup(),v=x.mount('X');let plays=0;
 v.play=()=>{plays++;v.paused=false;v.emit('play');return Promise.resolve();};
 v.readyState=3;v.buffered={length:1,start:()=>0,end:()=>1};
 v.emit('progress');assert.equal(plays,0);
 v.buffered.end=()=>2;v.emit('progress');await Promise.resolve();
 assert.equal(plays,1);
 v.paused=true;v.emit('pause');v.emit('progress');assert.equal(plays,1);
});
test('slow source presents contiguous buffer and waits for six seconds',async()=>{
 const x=setup(),v=x.mount('X');let plays=0;
 v.play=()=>{plays++;v.paused=false;v.emit('play');return Promise.resolve();};
 x.elapse(4000);
 v.readyState=3;v.buffered={length:2,start:i=>i?25:0,end:i=>i?60:3};
 v.emit('progress');assert.equal(plays,0);
 assert.match(x.get('pMsg').textContent,/3.0 \/ 6.0/);
 v.buffered.end=i=>i?60:6;v.emit('progress');await Promise.resolve();
 assert.equal(plays,1);assert.equal(x.state.direct.site.id,'X');
});

test('stall offers same-line hold and wait, then playback only when explicitly requested', async ()=>{
 const {x,v}=earlyBufferingFixture();let plays=0;
 v.pause=()=>{v.paused=true;v.emit('pause');};
 v.play=()=>{plays++;v.paused=false;v.emit('play');return Promise.resolve();};
 x.elapse(4000);x.run(500);assert.match(x.get('pMsg').textContent,/当前线路卡顿/);
 x.click({act:'vodBufferHold'});assert.equal(v.paused,true);
 v.buffered={length:1,start:()=>0,end:()=>10.25};v.emit('progress');x.run(500);
 assert.match(x.get('pMsg').textContent,/已缓冲 8.0 秒/);assert.equal(plays,0);
 x.click({act:'vodPlayNow'});await Promise.resolve();assert.equal(plays,1);
 assert.equal(v.currentTime,2.25);assert.equal(x.get('pVideo'),v);
});

test('fatal stops cached frames once, stale fatal leaves the next manual choice alone', async () => {
  const x = setup();
  x.state.directAll = ['X', 'Y'].map(id => ({
    ...direct(id), vodName: media.name, total: 1, vodYear: String(media.year)
  }));
  await x.switchDirect('X');
  const old = x.get('pVideo'), hls = x.state.hls;
  let pauses = 0;
  Object.assign(old, { paused:false, readyState:3, videoWidth:640, videoHeight:360, currentTime:9.5,
    pause() { pauses++; this.paused = true; this.emit('pause'); } });
  old.emit('playing');
  old.currentTime = 9.931;
  old.emit('timeupdate');
  const fail = () => hls.emit('error', { fatal:true, type:'network' });
  fail();
  fail();
  assert.equal(old.paused,true);
  assert.equal(pauses,1);
  await x.switchDirect('Y');
  const next = x.get('pVideo');
  next.emit('loadedmetadata');
  next.seekable = { length:1, start:() => 0, end:() => next.duration };
  next.emit('progress');
  assert.equal(next.currentTime,9.931);
  next.paused = false;
  next.pause = () => { next.paused = true; };
  fail();
  assert.equal(next.paused,false);
  assert.equal(x.state.direct.site.id,'Y');
});

test('blocked direct VOD merges a reconnect burst and retries a later media failure', async () => {
  const { x, old, calls, requests, selecting, online } = pendingVodSwitch();
  requests.Y.resolve(null);
  await selecting;
  online();
  x.elapse(31);
  online();
  assert.deepEqual(calls, ['Y']);
  assert.equal(x.get('pVideo'), old);
  x.run(120);
  assert.deepEqual(calls, ['Y','X']);
  requests.X.resolve(direct('X'));
  await new Promise(setImmediate);
  const replacement = x.get('pVideo');
  assert.notEqual(replacement, old);
  x.run(120);
  assert.equal(x.get('pVideo'), replacement);
  x.state.hls.emit('error', { fatal: true, type: 'network' });
  online();
  x.run(120);
  assert.deepEqual(calls, ['Y','X','X']);
  x.closePlayer();
});

test('a pending reconnect yields to close or a new choice and survives a miss', async () => {
  for (const action of ['close','hit','miss']) {
    const { x, calls, requests, selecting, online } = pendingVodSwitch();
    requests.Y.resolve(null);
    await selecting;
    online();
    if (action === 'close') x.closePlayer();
    else {
      const change = x.switchDirect('Z');
      x.run(120);
      assert.deepEqual(calls, ['Y','Z']);
      requests.Z.resolve(action === 'hit' ? direct('Z') : null);
      await change;
    }
    x.run(120);
    assert.deepEqual(calls, action === 'close' ? ['Y'] : action === 'hit' ? ['Y','Z'] : ['Y','Z','X']);
    if (action === 'hit') assert.equal(x.state.direct.site.id,'Z');
    if (action === 'close') assert.equal(x.get('pVideo'),undefined);
  }
});


test('VOD quality counts confirmed playback once and fatal failure, never metadata or stale video', () => {
  const x=setup(), ctx={season:1,episode:1}, v=x.mount('X');
  v.emit('loadedmetadata'); v.emit('canplay');
  assert.equal(x.VOD_QUALITY.snapshot(media,ctx,'X'),null);
  Object.assign(v,{readyState:3,paused:false,videoWidth:640,videoHeight:360});
  x.elapse(1200); v.emit('playing'); v.currentTime=0.3;v.emit('timeupdate');
  assert.equal(x.VOD_QUALITY.snapshot(media,ctx,'X').startupMs,1200);
  v.emit('waiting');v.emit('playing');v.currentTime=0.6;v.emit('timeupdate');
  assert.equal(x.VOD_QUALITY.snapshot(media,ctx,'X').successes,1);
  x.state.hls.emit('error',{fatal:true,type:'network'});
  assert.ok(x.VOD_QUALITY.snapshot(media,ctx,'X').until>0);
  x.mount('Y'); v.emit('playing');v.currentTime=4;v.emit('timeupdate');
  assert.equal(x.VOD_QUALITY.snapshot(media,ctx,'X').successes,1);
});
test('trial labels rank below real HD even when labelled 4K or 1080P',()=>{
  const x=setup();
  for(const label of ['1080P预告','4K TS','4K trailer'])assert.equal(x.qualityRank(label),-1);
  assert.ok(x.qualityRank('720P')>x.qualityRank('1080P预告'));
});
test('VOD ranked automatic result differs from metadata primary but explicit manual choice wins',async()=>{
  const x=setup(), ctx={season:1,episode:1};
  x.mac.resolve=async()=>({primary:direct('X'),all:[direct('X'),direct('Y')]});
  x.VOD_QUALITY.confirmed(media,ctx,'Y',1000);
  await x.startDirect(media,ctx,[]);
  assert.equal(x.state.direct.site.id,'Y');
  await x.switchDirect('X');
  assert.equal(x.state.direct.site.id,'X');
  assert.equal(x.VOD_QUALITY.preferred(media,ctx),'X');
});


test('online-only movie survives close and new app context with confirmed seconds; stale events cannot restore closed player', () => {
  const disk=new Map();
  const online={...media,key:'on:fixture:17'};
  const res={...direct('X'),vodId:'17',vodName:'Demo',vodYear:'2026',total:1};
  const prepare=(x)=>{
    x.sb.LiteFlixLibrary.byId=()=>null;
    x.state.m={...online};
    x.mountDirect(x.state.m,res,{season:1,episode:1});
    const v=x.get('pVideo');
    Object.assign(v,{readyState:4,videoWidth:640,videoHeight:360,duration:90,
      seekable:{length:1,start:()=>0,end:()=>90}});
    v.emit('loadedmetadata');
    return v;
  };
  const x=setup(disk), old=prepare(x);
  old.paused=false;old.emit('playing');old.currentTime=29.216;old.emit('timeupdate');
  old.currentTime=29.416;old.emit('timeupdate');
  x.closePlayer();
  old.currentTime=80;old.emit('timeupdate');old.emit('ended');
  assert.equal(x.get('pVideo'),undefined);
  const y=setup(disk), v=prepare(y);
  assert.equal(v.currentTime,29.416);
  v.emit('seeked');v.paused=false;v.emit('playing');v.currentTime=70.606;v.emit('timeupdate');
  y.elapse(5000);v.currentTime=70.806;v.emit('timeupdate');
  // No close event: a new VM represents loss of the old process after a periodic save.
  const z=setup(disk), resumed=prepare(z);
  assert.equal(resumed.currentTime,70.806);
  resumed.emit('seeked');resumed.emit('ended');z.closePlayer();
  const done=setup(disk);assert.equal(prepare(done).currentTime,0);
});

test('unconfirmed incompatible replacement and duration mismatch leave persisted stop intact; clearAll removes it', () => {
  const disk=new Map(), x=setup(disk);
  const res={...direct('X'),vodId:'17',vodName:'Demo',vodYear:'2026',total:1};
  const id=x.sb.LiteFlixResume.variant(media,{season:1,episode:1},res);
  const saved=x.sb.LiteFlixResume.createPersistence(x.sb.localStorage);
  saved.put({identity:id,at:37.25,duration:90});
  x.mountDirect(media,{...res,vodYear:'2025'},{season:1,episode:1});
  x.closePlayer();assert.equal(saved.get(id).at,37.25);
  const y=setup(disk);y.mountDirect(media,res,{season:1,episode:1});
  const v=y.get('pVideo');Object.assign(v,{duration:60,seekable:{length:1,start:()=>0,end:()=>60}});
  v.emit('loadedmetadata');assert.equal(v.currentTime,0);
  y.closePlayer();assert.equal(saved.get(id).at,37.25);
  vm.runInContext(read('store.js'),y.sb);y.sb.LiteFlixStore.clearAll();
  assert.equal(saved.get(id),null);
});


test('clearAll invalidates the active writer so late progress cannot repopulate cleared data', () => {
  const x=setup(),v=x.mount('X');
  Object.assign(v,{readyState:4,videoWidth:640,videoHeight:360,paused:false});
  v.emit('playing');v.currentTime=20;v.emit('timeupdate');
  const store=x.sb.LiteFlixResume.createPersistence(x.sb.localStorage);
  const id=x.sb.LiteFlixResume.variant(media,{season:1,episode:1},direct('X'));
  assert.equal(store.get(id).at,20);
  vm.runInContext(read('store.js'),x.sb);x.sb.LiteFlixStore.clearAll();
  x.elapse(6000);v.currentTime=26;v.emit('timeupdate');x.closePlayer();
  assert.equal(store.get(id),null);
});


for (const target of [0,3]) test(`paused rewind to ${target} then immediate close reopens at the selected position`, () => {
  const disk=new Map(),x=setup(disk),v=x.mount('X');
  Object.assign(v,{readyState:4,videoWidth:640,videoHeight:360,paused:false});
  v.emit('playing');v.currentTime=20.2;v.emit('timeupdate');v.paused=true;v.emit('pause');
  v.seeking=true;v.currentTime=target;v.emit('seeking');v.seeking=false;v.emit('seeked');x.closePlayer();
  const y=setup(disk),reopened=y.mount('X');
  Object.assign(reopened,{duration:90,seekable:{length:1,start:()=>0,end:()=>90}});
  reopened.emit('loadedmetadata');assert.equal(reopened.currentTime,target);
});

test('automatic direct playback resumes a compatible backup after a fatal fragment error at 313.2s',async()=>{
  const x=setup(new Map(),{});
  const [a,b]=x.state.directAll=['X','Y'].map(id=>({...direct(id),vodName:media.name,total:1,vodYear:String(media.year)}));
  const v=x.mount('X',a);
  Object.assign(v,{duration:2744,paused:false,readyState:3,videoWidth:1920,videoHeight:814,currentTime:313});
  v.emit('playing');v.currentTime=313.2;v.emit('timeupdate');
  x.state.hls.emit('error',{fatal:true,type:'network',response:{code:403}});
  await new Promise(setImmediate);
  assert.equal(x.state.direct.site.id,b.site.id);
  const next=x.get('pVideo');
  Object.assign(next,{duration:2744,seekable:{length:1,start:()=>0,end:()=>2744}});
  next.emit('loadedmetadata');next.emit('progress');
  assert.equal(next.currentTime,313.2);
  v.emit('ended');assert.equal(x.get('pVideo'),next);
});

test('a different edit cannot silently restart a fallback at zero',async()=>{
  const x=setup(new Map(),{});
  const [a]=x.state.directAll=['X','Y'].map(id=>({...direct(id),vodName:media.name,total:1,vodYear:String(media.year)}));
  const v=x.mount('X',a);
  Object.assign(v,{duration:2744,paused:false,readyState:3,videoWidth:1920,videoHeight:814,currentTime:313});
  v.emit('playing');v.currentTime=313.2;v.emit('timeupdate');
  x.state.hls.emit('error',{fatal:true,type:'network'});
  await new Promise(setImmediate);
  const next=x.get('pVideo');
  Object.assign(next,{duration:2624,seekable:{length:1,start:()=>0,end:()=>2624}});
  next.emit('loadedmetadata');
  assert.equal(next.paused,true);
  assert.equal(x.state.resumeCarry.at,313.2);
});
