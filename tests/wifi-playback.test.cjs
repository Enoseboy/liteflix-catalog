'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = path.join(__dirname, '..', 'app');

function fixture(useRealClose = false) {
  let saved = null;
  const notices = [], closed = [];
  const nodes = new Map([['#toast', { classList: { add() {}, remove() {} } }]]);
  for (const key of ["#tabbar", "#tbSearch", "#tbRefresh"]) nodes.set(key, { addEventListener() {} });
  const s = {
    URLSearchParams, setTimeout: () => 1, clearTimeout() {},
    setInterval(callback) { s.tick = callback; return 1; },
    clearInterval() { s.tick = null; },
    localStorage: { getItem: () => saved, setItem(_, value) { saved = value; }, removeItem() { saved = null; } },
    document: { readyState: 'loading', addEventListener() {}, querySelectorAll: () => [], querySelector: key => nodes.get(key) || null },
    notices, closed
  };
  s.window = s;
  vm.createContext(s);
  vm.runInContext(fs.readFileSync(path.join(app, 'settings.js'), 'utf8'), s);
  const file = fs.readFileSync(path.join(app, 'app.js'), 'utf8');
  const hook = [
    'toast = message => notices.push(message);',
    useRealClose ? '' : 'closePlayer = () => { closed.push("vod"); document.querySelector("#player.open #pframe").remove(); syncWifiWatch(); };',
    useRealClose ? '' : 'closeLive = () => { closed.push("live"); document.querySelector("#liveplay.open").remove(); syncWifiWatch(); };',
    'global.qa = { state, openPlayer, openLive, openExternal, mountDirect, loadLine, playLive, syncWifiWatch: () => syncWifiWatch() };'
  ].join('\n');
  vm.runInContext(file.replace("  if (document.readyState", hook + "\n  if (document.readyState"), s);
  return { s, nodes, notices, closed };
}

test('defaults to off, persists opt-in and can reset it', () => {
  const { s } = fixture();
  const settings = s.LiteFlixSettings;
  assert.equal(settings.get().wifiOnly, false);
  settings.set({ wifiOnly: true });
  assert.equal(settings.get().wifiOnly, true);
  assert.equal(settings.reset().wifiOnly, false);
});

test('enabled playback requires a definite native Wi-Fi result', () => {
  const { s } = fixture();
  const settings = s.LiteFlixSettings;
  assert.equal(settings.canStream(null), true);
  settings.set({ wifiOnly: true });
  for (const bridge of [null, {}, { isPlaybackOnWifi: () => false },
      { isPlaybackOnWifi: () => 'true' }, { isPlaybackOnWifi() { throw Error('unknown'); } }]) {
    assert.equal(settings.canStream(bridge), false);
  }
  assert.equal(settings.canStream({ isPlaybackOnWifi: () => true }), true);
});

test('blocks all online entry points, including remounts, before they touch the network', () => {
  const { s, notices } = fixture();
  s.LiteFlixSettings.set({ wifiOnly: true });
  s.LiteFlixNative = { isPlaybackOnWifi: () => false };
  const before = notices.length;
  s.qa.openPlayer('media');
  s.qa.openLive(0);
  s.qa.openExternal('https://example.invalid/live');
  s.qa.mountDirect({}, {}, {});
  s.qa.loadLine({}, {});
  s.qa.playLive('https://example.invalid/test.m3u8');
  assert.equal(notices.length - before, 6);
});

test('drops open online players after Wi-Fi loss and stops watching', () => {
  const { s, nodes, closed } = fixture();
  let wifi = true;
  s.LiteFlixSettings.set({ wifiOnly: true });
  s.LiteFlixNative = { isPlaybackOnWifi: () => wifi };
  for (const key of ['#player.open #pframe', '#liveplay.open']) nodes.set(key, { remove: () => nodes.delete(key) });
  s.qa.syncWifiWatch();
  assert.equal(typeof s.tick, 'function');
  s.tick();
  assert.deepEqual(closed, []);
  wifi = false;
  s.tick();
  assert.deepEqual(closed, ['vod', 'live']);
  assert.equal(s.tick, null);
});

test('offline player and inactive setting do not create a watcher', () => {
  const { s, nodes } = fixture();
  s.LiteFlixSettings.set({ wifiOnly: true });
  nodes.set('#player.open', {});
  s.qa.syncWifiWatch();
  assert.equal(s.tick ?? null, null);
  s.LiteFlixSettings.reset();
  nodes.set('#player.open #pframe', {});
  s.qa.syncWifiWatch();
  assert.equal(s.tick ?? null, null);
});

test('Wi-Fi loss really destroys both HLS sessions and blanks the web player', () => {
  const { s, nodes, notices } = fixture(true);
  const events = [];
  const frame = { src: 'https://example.invalid/iframe' };
  const classList = (key) => ({ remove() { nodes.delete(key); }, contains() { return nodes.has(key); } });
  nodes.set('#player', { querySelector: () => null, classList: classList('#player.open #pframe') });
  nodes.set('#pframe', frame);
  nodes.set('#player.open #pframe', frame);
  nodes.set('#liveplay', { classList: classList('#liveplay.open') });
  nodes.set('#liveplay.open', {});
  s.qa.state.hls = { destroy: () => events.push('vod') };
  s.qa.state.liveHls = { destroy: () => events.push('live') };
  s.LiteFlixSettings.set({ wifiOnly: true });
  s.LiteFlixNative = { isPlaybackOnWifi: () => false };
  s.qa.syncWifiWatch();
  s.tick();
  assert.deepEqual(events, ['vod', 'live']);
  assert.equal(frame.src, 'about:blank');
  assert.equal(s.tick, null);
  assert.match(notices.at(-1), /已停止在线播放/);
});
