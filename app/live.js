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
    if (typeof url !== 'string' || !/^https?:\/\/[^/?#@\s\\]+(?:[/?#]|$)/i.test(url) || /[\s\\\x00-\x1f]/.test(url)) return false;
    try {
      if (typeof URL === 'undefined') return true;
      const parsed = new URL(url);
      return !!parsed.hostname && !parsed.username && !parsed.password;
    } catch (e) { return false; }
  }

  function routes(c) {
    return [...new Set([c.url, ...(Array.isArray(c.urls) ? c.urls : [])].filter(usable))];
  }

  function expired(c) {
    if (c.expiresAt == null) return false;
    const t = Number(c.expiresAt);
    return !Number.isFinite(t) || (t < 1e12 ? t * 1000 : t) <= Date.now();
  }

  function cctvId(ch) {
    const id = /^https:\/\/tv\.cctv\.com\/live\/cctv([1-4])\/$/.exec(ch?.page || '')?.[1];
    return id && ch.group === '央视' && ch.name.startsWith('CCTV-'+id+' ') ? id : '';
  }

  // Short lived, per-channel and per-CDN. Never retain query strings or signed URLs.
  const sparseUntil = new Map();
  function endpoint(url) {
    const u=new URL(url);
    return u.origin+u.pathname;
  }
  function validatedCctv(id,url) {
    try {
      const u=new URL(url);
      const prefix=/^\/(ld[no]?cctvwbcd)\//.exec(u.pathname)?.[1];
      if (!prefix || u.pathname!=='/'+prefix+'/cdrmldcctv'+id+'_1/index.m3u8' ||
          u.protocol!=='https:' || u.username || u.password || u.port || u.hash ||
          !['txy.liveplay.myqcloud.com','ks.v.kcdnvip.com','ali.v.myalicdn.com','cnc.v.wscdns.com','byte.volcfcdn.com','bd.a.bdydns.com'].some(s=>u.hostname===prefix+s)) return '';
      return u.href;
    } catch (_) { return ''; }
  }
  function noteSparse(channel,url) {
    const id=cctvId(channel);
    if (!id || !validatedCctv(id,url)) return;
    sparseUntil.set(endpoint(url),Date.now()+60000);
  }

  async function resolveCctv(id) {
    if (!/^[1-4]$/.test(id)) return '';
    const ctl=new AbortController(), timer=setTimeout(()=>ctl.abort(),5500);
    try {
      const response=await fetch('https://vdn.live.cntv.cn/api2/liveHtml5.do?channel=pw://cctv_p2p_hdcctv'+id+'&client=html5',
        {signal:ctl.signal,cache:'no-store',credentials:'omit',redirect:'error'});
      if (!response.ok) return '';
      const text=await response.text();
      if (text.length>65536) return '';
      const data=JSON.parse(text.slice(text.indexOf('{'),text.lastIndexOf('}')+1));
      if (data.ack!=='yes') return '';
      const url=validatedCctv(id,data.hls_url.hls2);
      if (!url || (sparseUntil.get(endpoint(url)) || 0)>Date.now()) return '';
      return url;
    } catch (_) { return ''; }
    finally { clearTimeout(timer); }
  }

  async function resolveRoute(channel, failedUrl) {
    const id=cctvId(channel);
    if (id && !channel.url) return resolveCctv(id);
    const current = clean([channel])[0];
    if (!current || !current.url) return '';
    const known = expired(current) ? [] : routes(current);
    if (!failedUrl && known.length) return known[0];
    const index = known.indexOf(failedUrl);
    if (index >= 0 && index + 1 < known.length) return known[index + 1];

    // Only a unique station may replace the selected entry. Never infer by list position.
    const result = await refresh(true);
    if (!result.ok) return expired(current) ? '' : known[0] || '';
    const cache = readCache();
    const matches = cache ? cache.channels.filter(c => (c.fullName || c.name) === (current.fullName || current.name) &&
      c.group === current.group && (c.page || '') === (current.page || '')) : [];
    if (matches.length === 1) {
      const row = matches[0];
      if (!row.url || expired(row)) return '';
      const next = routes(row);
      const failed = next.indexOf(failedUrl);
      return next[(failed + 1) % next.length];
    }
    return expired(current) ? '' : known[0] || '';
  }

  function usablePage(url) {
    return usable(url) && /^https:\/\//i.test(String(url || ''));
  }

  function clean(list) {
    const seen = new Set();
    return (list || [])
      .filter((c) => c && c.name && (routes(c).length || usablePage(c.page)))
      .map((c) => {
        const out = { name: String(c.name).slice(0, 24), group: c.group || '其他' };
        const full = typeof c.fullName === 'string' && c.fullName.slice(0,24) === c.name ? c.fullName : String(c.name);
        if (full.length > 24) out.fullName = full;
        const direct = routes(c);
        if (direct.length) out.url = direct[0];
        if (direct.length > 1) out.urls = direct.slice(1);
        if (c.expiresAt != null) out.expiresAt = Number(c.expiresAt) || 0;
        if (usablePage(c.page)) out.page = c.page;
        out.type = out.url ? 'hls' : 'page';
        return out;
      }).filter(c => {
        const key = JSON.stringify([c.fullName || c.name,c.group,c.url||'',c.page||'',c.urls,c.expiresAt]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  function list() {
    const c = readCache();
    return c ? c.channels.map(ch => ch.urls ? { ...ch, urls: ch.urls.slice() } : { ...ch }) : clean(BUILTIN);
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
    inFlight = fetchCatalog(force).finally(() => { inFlight = null; });
    return inFlight;
  }

  async function fetchCatalog(force) {
    for (const url of REMOTE) {
      try {
        // 带小时级 cache-buster：raw / 加速节点会把「文件还不存在时」的 404 缓存很久，
        // 不带参数会一直拿到旧的 404（2026-12-13 实测）
        const bust = 'v=' + (force ? Date.now() : Math.floor(Date.now() / 3600000));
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

  global.LiteFlixLive = { cctvId, noteSparse, resolveRoute, list: list, groups: groups, refresh: refresh, BUILTIN: BUILTIN };
})(window);
