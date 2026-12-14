const path = require('node:path');
const APP = path.join(__dirname, '..', 'app');
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');

// 在沙箱里按浏览器的顺序加载片库和数据层
const sandbox = { console, localStorage: { getItem: () => null, setItem: () => {} } };
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const f of ['catalog-data.js', 'library.js']) {
  vm.runInContext(fs.readFileSync(path.join(APP, f), 'utf8'), sandbox, { filename: f });
}
const L = sandbox.LiteFlixLibrary;
const CAT = sandbox.liteflixCatalog;

test('片库能加载且有版本号', () => {
  assert.equal(L.available(), true);
  assert.match(L.version(), /\d{4}\.\d{2}\.\d{2}/);
  assert.ok(L.all().length > 500, '片库应该有 500 部以上');
});

test('13 条首页轨都在，每条不超过 40 部', () => {
  const rails = L.rails();
  assert.ok(rails.length >= 13, '至少 13 条轨');
  for (const r of rails) {
    assert.ok(r.items.length > 0, r.id + ' 不应该为空');
    assert.ok(r.items.length <= 40, r.id + ' 超过 40 部');
  }
});

test('每条轨里的片子都能解析出播放所需字段', () => {
  for (const r of L.rails()) {
    for (const m of r.items) {
      assert.ok(m.tmdb, m.name + ' 缺 TMDB id');
      assert.ok(['movie', 'tv'].includes(m.type), m.name + ' 类型不对');
      assert.ok(m.date, m.name + ' 缺上映日期');
    }
  }
});

test('上映表按年份分组，月份倒序，每天有片', () => {
  const y = String(new Date().getFullYear());
  const months = L.calendar(y);
  assert.ok(months.length > 0, y + ' 年应该有上映表');
  for (const mo of months) {
    assert.ok(mo.days.length > 0);
    for (const d of mo.days) assert.ok(d.items.length > 0, d.date + ' 是空的一天');
  }
  const keys = months.map((m) => m.key);
  assert.deepEqual(keys, keys.slice().sort().reverse(), '月份应该倒序');
});

test('即将上映只包含今天以后的片子', () => {
  const t = L.today();
  for (const mo of L.calendar('soon')) {
    for (const d of mo.days) assert.ok(d.date > t, d.date + ' 不该出现在即将上映');
  }
});

test('年份选择器包含今年，且不是无限长', () => {
  const ys = L.years();
  const now = new Date().getFullYear();
  assert.ok(ys.years.includes(String(now)));
  assert.ok(ys.years.length <= 30, '年份太多会滚不完，现在 ' + ys.years.length);
});

test('角标：未来的片子是预约，剧集是全N集', () => {
  const future = { date: '2099-01-01', type: 'movie', seasons: [], rating: 7 };
  assert.equal(L.badge(future), '预约');
  const tv = { date: '2020-01-01', type: 'tv', seasons: [24, 12], rating: 8 };
  assert.equal(L.badge(tv), '全24集');
  const movie = { date: '2020-01-01', type: 'movie', seasons: [], rating: 8 };
  assert.equal(L.badge(movie), 'HD');
});

test('本地搜索：精确名排第一，能搜到老片', () => {
  const hit = L.search('沙丘', 10);
  assert.ok(hit.length >= 2);
  assert.equal(hit[0].name, '沙丘');
  assert.ok(L.search('肖申克').length > 0);
});

test('筛选按类型和年份生效', () => {
  const pool = L.all().slice(0, 300);
  for (const m of L.filter(pool, { type: 'movie' })) assert.equal(m.type, 'movie');
  const y = pool[0].year;
  for (const m of L.filter(pool, { year: y })) assert.equal(m.year, y);
});

test('剧集记录了真实季集数', () => {
  const tv = L.all().filter((m) => m.type === 'tv' && m.seasons.length).slice(0, 50);
  assert.ok(tv.length > 0, '应该有带集数的剧');
  assert.ok(tv[0].seasons[0] > 0);
});
