/*
 * 直播频道：数据从仓库的 live.json 拉，30 分钟缓存一份；拉不到就用壳子里自带的几条。
 * url 允许 http/https：http 明文源由壳子里的本地代理（/__proxy）转发，页面仍是 https 同源；
 * （2.7.7 以前只收 https，旧版客户端会自动忽略 http 源）
 * 名单里每条都实测过「能取到 #EXTM3U + 带视频轨」，否则 hls.js 播不了。
 */
(function (global) {
  'use strict';

  const K_CACHE = 'liteflix-live-v1';
  const TTL = 30 * 60 * 1000;      // 30 分钟：清单每天由 Actions 更新，6 小时太钝了
  const REMOTE = [
    'https://raw.githubusercontent.com/Enoseboy/liteflix-catalog/main/live.json',
    'https://gh-proxy.com/https://raw.githubusercontent.com/Enoseboy/liteflix-catalog/main/live.json',
    'https://ghproxy.net/https://raw.githubusercontent.com/Enoseboy/liteflix-catalog/main/live.json'
  ];

  // 兜底：首次启动没网也能点开几个台
  const BUILTIN = [
    { name: 'CCTV-1 综合', group: '央视', page: 'https://tv.cctv.com/live/cctv1/' },
    { name: 'CCTV-4 欧洲', group: '央视', url: 'https://r.eu.cdn-redge.media/livehls/oeu/mt/live/cctv_4/live.livx/playlist.m3u8' },
    { name: 'CGTN', group: '央视', url: 'https://hlspackager.akamaized.net/live/DB/CGTN_ENGLISH/HLS/CGTN_ENGLISH.m3u8' },
    { name: 'CGTN 纪录', group: '央视', url: 'https://hlspackager.akamaized.net/live/DB/CGTN_DOCUMENTARY/HLS/CGTN_DOCUMENTARY.m3u8' },
    { name: '安徽卫视', group: '卫视', url: 'https://restream.pdtvhd.com/memfs/c1cd2ed0-3b2b-4c25-af98-a7fb0b1eb130.m3u8' },
    { name: '河北卫视', group: '卫视', url: 'https://event.pull.hebtv.com/live/live101.m3u8' },
    { name: '浙江国际', group: '卫视', url: 'https://ali-m-l.cztv.com/channels/lantian/channel10/1080p.m3u8' },
    { name: '湖南经视', group: '地方台', url: 'https://p8.vzan.com/slowlive/415983998730568937/live.m3u8' },
    { name: '广州综合', group: '地方台', url: 'https://tencentplaybusiness.gztv.com/live/zonghes.m3u8' },
    { name: '哈尔滨影视', group: '地方台', url: 'https://stream.hrbtv.net/yspd/playlist.m3u8' }
  ];

  // Keep a successful refresh usable even if localStorage is full or read-only.
  let volatileCache = null;

  function readCache() {
    if (volatileCache) return volatileCache;
    try {
      const raw = JSON.parse(localStorage.getItem(K_CACHE) || 'null');
      if (!raw || !Array.isArray(raw.channels)) return null;
      const channels = clean(raw.channels);
      return channels.length ? { at: raw.at, version: raw.version, channels } : null;
    } catch (e) {
      return null;
    }
  }

  function saveCache(obj) {
    try {
      localStorage.setItem(K_CACHE, JSON.stringify(obj));
      volatileCache = null;
    } catch (e) { volatileCache = obj; }
  }

  function usable(url) {
    return /^https?:\/\//i.test(String(url || ''));
  }

  function usablePage(url) {
    return /^https:\/\//i.test(String(url || ''));
  }

  function clean(list) {
    const seen = new Set();
    return (list || [])
      .filter((c) => c && c.name && (usable(c.url) || usablePage(c.page)))
      .map((c) => {
        const out = { name: String(c.name).slice(0, 24), group: c.group || '其他' };
        if (usable(c.url)) out.url = c.url;
        if (usablePage(c.page)) out.page = c.page;
        out.type = out.url ? 'hls' : 'page';
        return out;
      }).filter(c => {
        const key = JSON.stringify([c.name,c.group,c.url||'',c.page||'']);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  function list() {
    const c = readCache();
    return c ? c.channels.map(ch => ({ ...ch })) : clean(BUILTIN);
  }

  function groups() {
    const out = [];
    list().forEach((c) => { if (out.indexOf(c.group) < 0) out.push(c.group); });
    return out;
  }

  let inFlight = null;
  function refresh(force) {
    if (inFlight) return inFlight;
    const c = readCache();
    if (!force && c && Date.now() - Number(c.at || 0) < TTL) return Promise.resolve({ ok: true, cached: true, n: c.channels.length });
    inFlight = fetchCatalog().finally(() => { inFlight = null; });
    return inFlight;
  }

  async function fetchCatalog() {
    for (const url of REMOTE) {
      try {
        // 带小时级 cache-buster：raw / 加速节点会把「文件还不存在时」的 404 缓存很久，
        // 不带参数会一直拿到旧的 404（2026-12-13 实测）
        const bust = 'v=' + Math.floor(Date.now() / 3600000);
        const full = url + (url.indexOf('?') >= 0 ? '&' : '?') + bust;
        const ctl = new AbortController();
        const timer = setTimeout(() => { try { ctl.abort(); } catch (e) { /* */ } }, 8000);
        let body;
        try {
          const res = await fetch(full, { signal: ctl.signal });
          if (!res.ok) continue;
          // A mirror can send headers and then stall, so keep the abort armed until the body is parsed.
          body = await res.json();
        } finally {
          clearTimeout(timer);
        }
        const chs = clean(body && body.channels);
        if (chs.length) {
          saveCache({ at: Date.now(), version: body.version || '', channels: chs });
          return { ok: true, n: chs.length };
        }
      } catch (e) {
        /* 换下一个地址 */
      }
    }
    return { ok: false, n: list().length };
  }

  global.LiteFlixLive = { list: list, groups: groups, refresh: refresh, BUILTIN: BUILTIN };
})(window);
