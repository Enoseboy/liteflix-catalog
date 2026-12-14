const path = require('node:path');
const APP = path.join(__dirname, '..', 'app');
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');

// 造一个可控的沙箱：lines 逻辑真实，fetch 由测试指定
function makeSandbox(fetchImpl) {
  const store = new Map();
  const sandbox = {
    URL, URLSearchParams, AbortController, setTimeout, clearTimeout, console,
    fetch: fetchImpl || (async () => { throw new Error('offline'); }),
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const f of ['settings.js', 'source-lines.js', 'health.js']) {
    vm.runInContext(fs.readFileSync(path.join(APP, f), 'utf8'), sandbox, { filename: f });
  }
  return sandbox;
}

const media = { name: 'Fight Club', type: 'movie', tmdb: '550' };
const line = { id: 'vidlink', label: 'VidLink', movie: (id) => `https://vidlink.pro/movie/${id}`, tv: (id) => `https://vidlink.pro/tv/${id}/1/1` };

test('探测成功返回 ok 并写入缓存', async () => {
  const sb = makeSandbox(async () => ({ ok: true }));
  const H = sb.LiteFlixHealth;
  assert.equal(await H.reachable('https://example.test/a'), 'ok');
  const res = await H.probe(line, media, {});
  assert.equal(res.status, 'ok');
  assert.equal(H.get(line), 'ok');
});

test('网络失败记为 fail，不抛异常', async () => {
  const sb = makeSandbox(async () => { throw new Error('ERR_CONNECTION_CLOSED'); });
  const H = sb.LiteFlixHealth;
  const res = await H.probe(line, media, {});
  assert.equal(res.status, 'fail');
  assert.equal(H.get(line), 'fail');
});

test('缺 ID 的线路记为 missing，不发请求', async () => {
  let called = 0;
  const sb = makeSandbox(async () => { called++; return {}; });
  const H = sb.LiteFlixHealth;
  const res = await H.probe(line, { name: 'x', type: 'movie' }, {});
  assert.equal(res.status, 'missing');
  assert.equal(called, 0);
});

test('排序把 ok 提前、fail 和 missing 压后', async () => {
  const sb = makeSandbox(async () => ({ ok: true }));
  const H = sb.LiteFlixHealth, L = sb.LiteFlixLines;
  const a = L.LINES[0], b = L.LINES[1], c = L.LINES[2];
  H.set(a, 'fail'); H.set(b, 'ok'); H.set(c, 'missing');
  const ranked = [...H.rank(L.LINES, media, {})].map((l) => l.id);
  assert.equal(ranked[0], b.id);                       // ok 排第一
  assert.ok(ranked.indexOf(b.id) < ranked.indexOf(a.id)); // fail 在 ok 之后
  assert.ok(ranked.indexOf(c.id) < ranked.indexOf(a.id)); // missing 也在 fail 之前
});

test('firstUsable 跳过 fail 线路', async () => {
  const sb = makeSandbox(async () => ({ ok: true }));
  const H = sb.LiteFlixHealth, L = sb.LiteFlixLines;
  const first = L.LINES[0], second = L.LINES[1];
  H.set(first, 'fail');
  const picked = H.firstUsable(L.LINES, media, {});
  assert.notEqual(picked.id, first.id);
  assert.equal(picked.id, second.id);
});

test('probeAll 分批并发，返回每条线的状态', async () => {
  const sb = makeSandbox(async () => ({ ok: true }));
  const H = sb.LiteFlixHealth, L = sb.LiteFlixLines;
  const res = await H.probeAll(L.LINES.slice(0, 5), media, {}, { concurrency: 2 });
  assert.deepEqual([...Object.keys(res).sort()], [...L.LINES.slice(0, 5).map((l) => l.id)].sort());
  assert.ok(Object.values(res).every((v) => v === 'ok'));
});

test('设置默认值可读，tmdbUrl 套用代理模板', () => {
  const sb = makeSandbox();
  const S = sb.LiteFlixSettings;
  assert.equal(S.get().tmdbBase, 'https://api.themoviedb.org');
  assert.ok(S.get().tmdbKey.length > 20);
  S.set({ tmdbProxy: 'https://proxy.example/?{url}' });
  const url = S.tmdbUrl('/3/search/movie', { query: 'fight club' });
  assert.ok(url.startsWith('https://proxy.example/?https%3A%2F%2Fapi.themoviedb.org%2F3%2Fsearch%2Fmovie'));
  assert.match(decodeURIComponent(url), /query=fight\+club/);
  S.set({ tmdbProxy: '' });
  S.reset();
  assert.equal(S.get().tmdbProxy, '');
});
