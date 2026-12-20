const fs = require('fs');
const path = require('path');
const assert = require('assert');

global.window = global;
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'mac-source.js'), 'utf8');
new Function('window', src)(global);
const M = global.LiteFlixMac;

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' -> ' + detail : '')); }
}

M.SITES.push({ id: 'gddyrs', name: '人生', api: 'https://gddyrs.cc', kind: 'gddyrs' });

const LIST = {
  list: [
    { id: 'v1', name: '狂飙', year: 2023, remark: '39集', category: 'dianshiju' },
    { id: 'v2', name: '狂飙奶爸', year: 2024, remark: '全24集', category: 'dianshiju' }
  ]
};
const DETAIL = {
  data: { id: 'v1', name: '狂飙', year: 2023, remark: '39集', category: 'dianshiju', pic: { oss_url: 'https://img.example/p.jpg' } },
  PlayUrlList: [
    { Origin: '超级线路', List: [
      { title: '第01集', url: '/api/m3u8?origin=%E8%B6%85%E7%BA%A7%E7%BA%BF%E8%B7%AF&url=1' },
      { title: '第02集', url: '/api/m3u8?origin=%E8%B6%85%E7%BA%A7%E7%BA%BF%E8%B7%AF&url=2' }
    ] },
    { Origin: 'xiguam3u8', List: [
      { title: '第1集', url: 'https://cdn.example/1.m3u8' },
      { title: '第2集', url: 'https://cdn.example/2.m3u8' }
    ] }
  ]
};

global.fetch = async (url) => {
  const u = String(url);
  if (u.indexOf('/api/video_list') >= 0) return { ok: true, status: 200, json: async () => LIST };
  if (u.indexOf('/api/video?id=v1') >= 0) return { ok: true, status: 200, json: async () => DETAIL };
  if (u.indexOf('/api/video?id=v2') >= 0) return { ok: true, status: 200, json: async () => ({ data: { id: 'v2', name: '狂飙奶爸', year: 2024 }, PlayUrlList: [] }) };
  return { ok: false, status: 404, json: async () => ({}) };
};

(async () => {
  const media = { key: 'tv:404045', name: '狂飙', year: 2023, type: 'tv' };
  ok('人生 API：/api/m3u8 线路通过 splitEpisodes 校验',
    M.splitEpisodes('第01集$https://gddyrs.cc/api/m3u8?origin=x&url=1').length === 1);

  const all = await M.resolve(media, { season: 1, episode: 2 });
  const hit = all && all.all.find((x) => x.site.id === 'gddyrs');
  ok('人生 API：resolve 能拿到第二集',
    !!hit && hit.source === '超级线路' && hit.label === '第02集' &&
    hit.url.indexOf('/api/m3u8') > 0 && hit.total === 2,
    JSON.stringify(hit && { source: hit.source, label: hit.label, total: hit.total, url: hit.url }));

  const one = await M.resolveOn('gddyrs', media, { season: 1, episode: 1 });
  ok('人生 API：resolveOn 能手动切到该源',
    !!one && one.url.indexOf('/api/m3u8') > 0 && one.label === '第01集');

  const hits = await M.searchSites('狂飙');
  const h = hits.find((x) => x.site.id === 'gddyrs');
  ok('人生 API：片源里搜片能合成在线片并保留集数',
    !!h && h.name === '狂飙' && h.episodes === 2 && h.type === 'tv' && h.also.indexOf('人生') >= 0,
    JSON.stringify(h && { name: h.name, episodes: h.episodes, type: h.type, also: h.also }));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
