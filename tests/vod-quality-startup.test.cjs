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
    mount(id) { api.mountDirect(media, direct(id), { season: 1, episode: 1 }); return nodes.get('pVideo'); }
  };
}

// Local synthetic player harness; no remote media or device access.
function confirmQuality(x,v) {
  v.readyState=3;v.paused=false;v.videoWidth=1280;v.videoHeight=720;
  v.emit('playing');v.currentTime+=0.3;v.emit('timeupdate');
}
const ctx={season:1,episode:1};
test('quality startup ignores autoplay permission wait while retaining actual success and prior speed', async()=>{
  const x=setup();x.VOD_QUALITY.confirmed(media,ctx,'X',800);
  const v=x.mount('X');v.readyState=3;v.buffered={length:1,start:()=>0,end:()=>30};
  v.play=()=>Promise.reject(Object.assign(new Error('blocked'),{name:'NotAllowedError'}));
  x.elapse(1200);v.emit('canplay');
  await new Promise(resolve=>setImmediate(resolve));
  x.elapse(60000);confirmQuality(x,v);
  const r=x.VOD_QUALITY.snapshot(media,ctx,'X');
  assert.equal(r.successes,2);assert.equal(r.startupMs,800);
});
test('quality startup ignores manual pause before confirmation, with no invented speed',()=>{
  const x=setup(),v=x.mount('X');
  v.readyState=3;v.paused=false;v.emit('play');v.emit('playing');
  v.paused=true;v.emit('pause');x.elapse(45000);confirmQuality(x,v);
  const r=x.VOD_QUALITY.snapshot(media,ctx,'X');
  assert.equal(r.successes,1);assert.equal(r.startupMs,null);
});
test('quality automatic startup remains measured once across later pause and resume',()=>{
  const x=setup(),v=x.mount('X');x.elapse(1200);confirmQuality(x,v);
  v.paused=true;v.emit('pause');x.elapse(45000);confirmQuality(x,v);
  const r=x.VOD_QUALITY.snapshot(media,ctx,'X');
  assert.equal(r.successes,1);assert.equal(r.startupMs,1200);
});