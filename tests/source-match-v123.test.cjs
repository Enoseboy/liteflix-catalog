const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const code = fs.readFileSync(require.resolve('../app/mac-source.js'), 'utf8');
const playable = (id, name, year) => ({ vod_id: id, vod_name: name, vod_year: year,
  vod_play_from: 'hls', vod_play_url: 'HD$https://media.invalid/' + id + '.m3u8' });
function setup(reply, elapsedPerRequest = 0) {
  const calls = [];
  const window = {};
  let tick = 0;
  const fetch = async (url) => {
    const u = new URL(url);
    calls.push({ wd: u.searchParams.get('wd'), ids: u.searchParams.get('ids') });
    tick += elapsedPerRequest;
    return { ok: true, text: async () => JSON.stringify({ list: reply(u) }) };
  };
  vm.runInNewContext(code, { window, fetch, AbortController, setTimeout, clearTimeout, URL,
    Date: { now: () => tick } });
  window.LiteFlixMac.SITES.splice(0, Infinity, { id: 'jyzy', api: 'https://source.invalid' });
  return { mac: window.LiteFlixMac, calls };
}

test('在线搜索原站身份优先取准确 vod_id，避免同名版本误选', async () => {
  const { mac, calls } = setup((u) => u.searchParams.has('ids')
    ? [playable('1925', '淘金记', '1925')]
    : [playable('new', '淘金记', '1925')]);
  const r = await mac.resolveOn('jyzy', { key: 'on:jyzy:1925', name: '淘金记', year: '1925', type: 'movie' });
  assert.equal(r.vodId, '1925');
  assert.equal(calls[0].ids, '1925');
});

test('另一站的 vod_id 不跨站复用，按片名查找', async () => {
  const { mac, calls } = setup(() => [playable('other', '淘金记', '1925')]);
  const r = await mac.resolveOn('jyzy', { key: 'on:ffzy:1925', name: '淘金记', year: '1925', type: 'movie' });
  assert.equal(r.vodId, 'other');
  assert.equal(calls[0].wd, '淘金记');
});

test('最高分条目无正片时继续检查可播放候选', async () => {
  const { mac } = setup((u) => u.searchParams.has('ids')
    ? [{ vod_id: 'empty', vod_name: '淘金记', vod_year: '1925' }]
    : [{ vod_id: 'empty', vod_name: '淘金记', vod_year: '1925' }, playable('good', '淘金记', '1924')]);
  const r = await mac.resolveOn('jyzy', { key: 'catalogue', name: '淘金记', year: '1925', type: 'movie' });
  assert.equal(r.vodId, 'good');
});

test('同站 ID 的年份不符时回退名称搜索', async () => {
  const { mac, calls } = setup((u) => u.searchParams.has('ids')
    ? [playable('1925', '淘金记', '2025')]
    : [playable('correct', '淘金记', '1925')]);
  const r = await mac.resolveOn('jyzy', { key: 'on:jyzy:1925', name: '淘金记', year: '1925', type: 'movie' });
  assert.equal(r.vodId, 'correct');
  assert.equal(calls[1].wd, '淘金记');
});

test('详情补取受单站总时间预算约束', async () => {
  const empty = Array.from({ length: 8 }, (_, n) => ({ vod_id: String(n), vod_name: '淘金记', vod_year: '1925' }));
  const { mac, calls } = setup((u) => u.searchParams.has('wd') ? empty : [], 3000);
  const r = await mac.resolveOn('jyzy', { key: 'catalogue', name: '淘金记', year: '1925', type: 'movie' });
  assert.equal(r, null);
  assert.equal(calls.length, 3);
});

test('无正片时只补取排名前五条', async () => {
  const empty = Array.from({ length: 8 }, (_, n) => ({ vod_id: String(n), vod_name: '淘金记', vod_year: '1925' }));
  const { mac, calls } = setup((u) => u.searchParams.has('wd') ? empty : []);
  assert.equal(await mac.resolveOn('jyzy', { key: 'catalogue', name: '淘金记', year: '1925', type: 'movie' }), null);
  assert.equal(calls.length, 6);
});
