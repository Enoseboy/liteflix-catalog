const path = require('node:path');
const APP = path.join(__dirname, '..', 'app');
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');

// 在无 DOM 的沙箱里加载 source-lines.js（window 用一个带最小 localStorage 的对象模拟）
function loadLines() {
  const code = fs.readFileSync(path.join(APP, 'source-lines.js'), 'utf8');
  const store = new Map();
  const sandbox = {
    URL,
    fetch: async () => { throw new Error('network disabled in test'); },
    AbortController,
    setTimeout,
    clearTimeout,
    console,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v))
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox.LiteFlixLines;
}

const L = loadLines();

test('13 条线路齐备，顺序与原站 settings.serverOrder 一致', () => {
  assert.equal(L.LINES.length, 13);
  assert.deepEqual([...L.DEFAULT_ORDER], ['vidlink', 'helium', 'cinezo', 'vidsrcvip', 'vidfast', 'vidbolt',
    'vidsrc', 'multiembed', 'embed2', 'vidcore', 'vidbinge', 'vidnest', 'vidup']);
  assert.equal(L.order().length, L.LINES.length + L.LEGACY.length + 1); // +1 = videasy 动画线路
});

test('动画线路按 AniList ID 拼 URL，集数进路径', () => {
  const media = { name: 'BLEACH', type: 'tv', anilist: '269' };
  const url = L.urlFor('videasy', media, { episode: 3 });
  assert.match(url, /^https:\/\/player\.videasy\.net\/anime\/269\/3\?/);
  assert.equal(L.urlFor('videasy', { name: 'x', type: 'tv' }, {}), '');
});

test('电影按 TMDB id 拼 URL，并补齐自动播放参数', () => {
  const media = { name: 'Fight Club', type: 'movie', tmdb: '550' };
  const url = L.urlFor('vidlink', media, {});
  assert.match(url, /^https:\/\/vidlink\.pro\/movie\/550\?/);
  assert.match(url, /autoplay=true/);
  assert.match(url, /poster=false/);
});

test('剧集把季集拼进路径', () => {
  const media = { name: 'Game of Thrones', type: 'tv', tmdb: '1399' };
  assert.match(L.urlFor('vidsrc', media, { season: 2, episode: 5 }), /season=2&episode=5/);
  assert.match(L.urlFor('helium', media, { season: 2, episode: 5 }), /\/tv\/1399\/2\/5/);
  assert.match(L.urlFor('multiembed', media, { season: 2, episode: 5 }), /s=2&e=5/);
});

test('缺 TMDB id 时线路返回空串，不抛异常', () => {
  const media = { name: 'Some Show', type: 'tv' };
  assert.equal(L.urlFor('vidlink', media, {}), '');
  assert.equal(L.urlFor(undefined, media, {}), '');
  assert.equal(L.urlFor('vidlink', undefined, {}), '');
});

test('没有 TMDB id 的媒体可退回 IMDb 线路', () => {
  const media = { name: 'Stranger Things', type: 'tv', imdb: 'tt4574334' };
  assert.equal(L.urlFor('vidlink', media, {}), '');
  assert.equal(L.urlFor('vidsrc-mov', media, { season: 1, episode: 1 }), 'https://vidsrc.mov/embed/tv/tt4574334/1/1');
});

test('TMDB id 可来自 JtgFlix 页面地址', () => {
  const media = { name: 'Avengers', type: 'movie', url: 'https://jtgflix.xyz/movie/1003596' };
  assert.equal(L.resolveTmdb(media), '1003596');
});

test('TMDB id 可从内置源站目录按标题反查', () => {
  const catalog = [['movie', 'https://jtgflix.xyz/movie/550', 'Fight Club', false]];
  L.catalogMap(catalog); // 首次调用后内部缓存
  assert.equal(L.resolveTmdb({ name: 'Fight Club', type: 'movie', catalog }), '550');
});

test('远程解析失败时写冷却标记，不反复请求', async () => {
  const media = { name: 'Nobody Knows This', type: 'movie' };
  assert.equal(await L.resolveTmdbRemote(media), null);
  assert.equal(await L.resolveTmdbRemote(media), null); // 冷却期内直接返回
});
