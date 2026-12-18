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
function setup() {
  const nodes = new Map(), timers = new Map(), intervals = new Map(), storage = new Map();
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
    Hls, LiteFlixMac: mac, LiteFlixSettings: { get: () => ({ autoSkip: true }) },
    LiteFlixStore: { addHistory: noop }, LiteFlixLibrary: { byId: () => media },
    LiteFlixLines: { order: () => lines, urlFor: l => 'about:blank#' + l.id },
    localStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) },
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
  vm.runInContext(read('playback-resume.js'), sb);
  vm.runInContext(read('playback-recovery.js'), sb);
  const marker = '  function boot() {';
  const hooks = '  mountControls = () => {}; global.api = { state, chipState, webDot, onClick, mountDirect, loadLine, switchDirect, closePlayer, openOfflinePlayer };';
  vm.runInContext(read('app.js').replace(marker, hooks + '\n' + marker), sb);
  const api = sb.api;
  api.state.m = media;
  return {
    ...api, sb, mac, get: id => nodes.get(id), health: sb.LiteFlixHealth, elapse:ms=>{now+=ms;},
    run(ms) { for (const [fn, n] of [...timers]) if (n === ms) { timers.delete(fn); fn(); } for(const [fn,n] of intervals)if(n===ms)fn(); },
    click(dataset) { api.onClick({ target: { closest: () => ({ dataset }) } }); },
    mount(id) { api.mountDirect(media, direct(id), { season: 1, episode: 1 }); return nodes.get('pVideo'); }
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
