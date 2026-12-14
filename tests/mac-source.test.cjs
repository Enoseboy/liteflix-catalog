const fs = require('fs');
const path = require('path');
const assert = require('assert');

global.window = global;
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'mac-source.js'), 'utf8');
new Function('window', src)(global);
const M = global.LiteFlixMac;

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}

const VOD = {
  vod_id: 550,
  vod_name: '搏击俱乐部',
  vod_year: '1999',
  vod_play_from: 'ffm3u8$$$kuaikan$$$wolong',
  vod_play_url: '正片$https://a.example/x/index.m3u8$$$第1集$https://b.example/e1.m3u8#第2集$https://b.example/e2.m3u8$$$正片$https://c.example/play/550.html'
};

t('splitEpisodes 收下 m3u8、丢掉网页播放页', () => {
  const eps = M.splitEpisodes('第01集$https://x/1.m3u8#第02集$https://x/2.m3u8#HD$https://y/p/1.html');
  assert.equal(eps.length, 2);
  assert.equal(eps[0].n, 1);
  assert.equal(eps[1].n, 2);
});

t('splitEpisodes 没有第N集字样时按顺序编号', () => {
  const eps = M.splitEpisodes('HD$https://x/a.m3u8');
  assert.equal(eps[0].n, 1);
  assert.equal(eps[0].label, 'HD');
});

t('splitEpisodes 忽略没有 $ 的行', () => {
  assert.equal(M.splitEpisodes('abc').length, 0);
  assert.equal(M.splitEpisodes('').length, 0);
});

t('playGroups 按 $$$ 对齐来源名并丢掉 iframe 来源', () => {
  const g = M.playGroups(VOD);
  assert.equal(g.length, 2);
  assert.deepEqual(g.map((x) => x.from), ['ffm3u8', 'kuaikan']);
});

t('norm 去掉季号、括号年份、标点与空格', () => {
  assert.equal(M.norm('《怪奇物语》 第一季'), '怪奇物语');
  assert.equal(M.norm('The Office (2005)'), 'theoffice');
  assert.equal(M.norm('Season 2 绝命毒师'), '绝命毒师');
});

t('score 片名+年份全中时最高分', () => {
  const media = { name: '搏击俱乐部', year: '1999', type: 'movie' };
  const exact = M.score(VOD, media);
  const other = M.score({ ...VOD, vod_year: '2010' }, media);
  const stranger = M.score({ ...VOD, vod_name: '别的片' }, media);
  assert.ok(exact > other, '同年应高于跨年');
  assert.equal(stranger, -1, '片名不沾边直接放弃');
});

t('score 没有 m3u8 的条目被压分', () => {
  const media = { name: '搏击俱乐部', year: '1999', type: 'movie' };
  const noPlay = { ...VOD, vod_play_from: 'wolong', vod_play_url: '正片$https://c.example/play/x.html' };
  assert.ok(M.score(VOD, media) > M.score(noPlay, media));
});

t('SITES 只放当天验证可用的四家', () => {
  assert.deepEqual(M.SITES.map((s) => s.id), ['ffzy', 'bdzy', 'hhzy', 'guangsu']);
  M.SITES.forEach((s) => assert.ok(/^https:\/\//.test(s.api), s.id + ' 必须是 https'));
});

/* ---------------- searchSites：片源里搜片 ---------------- */
const VOD_A = {
  vod_id: 901, vod_name: '庆余年', vod_year: '2019', vod_pic: 'https://images.tmdb.org/a.jpg',
  vod_play_from: 'ffm3u8',
  vod_play_url: '第01集$https://a.example/1.m3u8#第02集$https://a.example/2.m3u8#第46集$https://a.example/46.m3u8'
};
const VOD_B = { ...VOD_A, vod_id: 3302, vod_pic: 'http://insecure.example/b.jpg' };
const VOD_NO_M3U8 = { vod_id: 7, vod_name: '庆余年', vod_year: '2019', vod_play_from: 'ffm3u8', vod_play_url: '正片$https://c.example/play/7.html' };

function stubFetch(table) {
  const calls = [];
  global.fetch = async (url) => {
    calls.push(url);
    const id = M.SITES.find((s) => String(url).indexOf(s.api.replace('https://', '')) >= 0);
    const row = id ? table[id.id] : null;
    if (row === 'boom') throw new Error('network down');
    return { ok: true, status: 200, text: async () => JSON.stringify({ list: row || [] }) };
  };
  return calls;
}

(async () => {
  const calls = stubFetch({ ffzy: [VOD_A], bdzy: [VOD_B], hhzy: [VOD_NO_M3U8], guangsu: 'boom' });
  const hits = await M.searchSites('庆余年');

  t('searchSites 同名同年合成一条，并记下多出来的来源', () => {
    assert.equal(hits.length, 1);
    assert.equal(hits[0].name, '庆余年');
    assert.deepEqual(hits[0].also, ['非凡', '百度']);
  });

  t('searchSites 没有 m3u8 的条目被丢掉', () => {
    assert.ok(!hits.some((h) => h.site.id === 'hhzy'));
  });

  t('searchSites 一家挂掉不影响其它家', () => {
    assert.equal(hits[0].sources.length, 2);
    assert.ok(hits[0].url.indexOf('.m3u8') > 0);
    assert.equal(hits[0].episodes, 46);
    assert.equal(hits[0].type, 'tv');
  });

  t('searchSites 丢掉 http 图片，只留 https', () => {
    assert.ok(/^https:\/\//.test(hits[0].pic));
  });

  t('searchSites 一次请求问完每一家', () => {
    assert.equal(calls.length, 4);
    M.SITES.forEach((s) => assert.ok(calls.some((u) => u.indexOf(s.api.replace('https://', '')) >= 0), s.id + ' 没被问到'));
  });

  t('searchSites 同一个关键词走缓存，不重复请求', async () => {
    const before = calls.length;
    await M.searchSites('庆余年');
    assert.equal(calls.length, before);
  });

  t('searchSites 关键词太短直接返回空', async () => {
    assert.deepEqual(await M.searchSites('a'), []);
  });

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
