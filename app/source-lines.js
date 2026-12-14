'use strict';
/*
 * source-lines.js — LiteFlix v1.7.0 线路层
 *
 * 来源：2026-12-12 对 jtgflix.xyz 客户端 chunk 的逆向（js/1m8i7trm__3jr.js、
 * js/04qaoa7e_67cu.js）。JtgFlix 自己不留视频，播放 = 13 条第三方嵌入线路，
 * 每条用 TMDB id 拼 URL；站点默认线路顺序、参数规范化、postMessage 约定均照抄自原站。
 *
 * 只做「把原站已经公开在浏览器里的线路表搬进本地 UI」，不做任何鉴权绕过或 DRM 处理。
 */
(function (global) {
  // 原站 chunk 中的明文 TMDB v3 key（原站前端直接调用 api.themoviedb.org）
  const TMDB_KEY = 'c0b79a81a6aa67a832364e4a44df5319';

  // ---- 13 条线路（原站 MOVIE_TV_SERVERS） ----
  const LINES = [
    { id: 'cinezo', label: 'Cinezo Live', probe: '200',
      movie: (id) => `https://player.cinezo.live/embed/movie/${id}`,
      tv: (id, s, e) => `https://player.cinezo.live/embed/tv/${id}/${s}/${e}` },
    { id: 'helium', label: 'Helium 多语言', probe: '200',
      movie: (id) => `https://111movies.net/movie/${id}`,
      tv: (id, s, e) => `https://111movies.net/tv/${id}/${s}/${e}` },
    { id: 'vidlink', label: 'VidLink Pro', probe: '200',
      movie: (id) => `https://vidlink.pro/movie/${id}`,
      tv: (id, s, e) => `https://vidlink.pro/tv/${id}/${s}/${e}?autoplay=true` },
    { id: 'vidsrcvip', label: 'VidSrc TO VIP', probe: '200',
      movie: (id) => `https://vidsrc.to/embed/movie/${id}`,
      tv: (id, s, e) => `https://vidsrc.to/embed/tv/${id}/${s}/${e}` },
    { id: 'vidfast', label: 'VidFast', probe: '200',
      movie: (id) => `https://vidfast.vc/movie/${id}`,
      tv: (id, s, e) => `https://vidfast.vc/tv/${id}/${s}/${e}?autoPlay=true&nextButton=true&autoNext=true` },
    { id: 'vidbolt', label: 'VidBolt', probe: '404',
      movie: (id) => `https://vidbolt.xyz/movie/${id}`,
      tv: (id, s, e) => `https://vidbolt.xyz/tv/${id}/${s}/${e}?autoPlay=true` },
    { id: 'vidsrc', label: 'VidSrc', probe: '200',
      movie: (id) => `https://vidsrc.sh/embed/movie?tmdb=${id}&autoplay=1`,
      tv: (id, s, e) => `https://vidsrc.sh/embed/tv?tmdb=${id}&season=${s}&episode=${e}&autoplay=1` },
    { id: 'multiembed', label: 'MultiEmbed', probe: '200',
      movie: (id) => `https://multiembed.mov/?video_id=${id}&tmdb=1`,
      tv: (id, s, e) => `https://multiembed.mov/?video_id=${id}&tmdb=1&s=${s}&e=${e}` },
    { id: 'embed2', label: '2Embed', probe: '404',
      movie: (id) => `https://www.2embed.cc/embed/${id}`,
      tv: (id, s, e) => `https://www.2embed.cc/embedtv/${id}&s=${s}&e=${e}` },
    { id: 'vidcore', label: 'VidCore', probe: '200',
      movie: (id) => `https://vidcore.org/embed/movie/${id}`,
      tv: (id, s, e) => `https://vidcore.org/embed/tv/${id}/${s}/${e}` },
    { id: 'vidbinge', label: 'VidBinge', probe: '200',
      movie: (id) => `https://www.vidbinge.com/embed/movie/${id}`,
      tv: (id, s, e) => `https://www.vidbinge.com/embed/tv/${id}/${s}/${e}` },
    { id: 'vidnest', label: 'VidNest', probe: '200',
      movie: (id) => `https://vidnest.pro/movie/${id}`,
      tv: (id, s, e) => `https://vidnest.pro/tv/${id}/${s}/${e}?autoplay=1` },
    { id: 'vidup', label: 'Vidup', probe: '200',
      movie: (id) => `https://vidup.to/movie/${id}`,
      tv: (id, s, e) => `https://vidup.to/tv/${id}/${s}/${e}?autoPlay=true&nextButton=true&autoNext=true` }
  ];

  // 原站 settings.serverOrder 的默认值
  const DEFAULT_ORDER = ['vidlink', 'helium', 'cinezo', 'vidsrcvip', 'vidfast', 'vidbolt',
    'vidsrc', 'multiembed', 'embed2', 'vidcore', 'vidbinge', 'vidnest', 'vidup'];

  // 动画专线：videasy 按 AniList ID（原站 ANIME_SERVERS 里的额外一条）
  const ANIME_LINE = {
    id: 'videasy', label: 'Videasy 动画', kind: 'anilist', probe: 'relocated',
    movie: (id) => `https://player.videasy.net/anime/${id}/1`,
    tv: (id, s, e) => `https://player.videasy.net/anime/${id}/${e || 1}`
  };

  // v1.6.1 原有的两条 IMDb 线路，保留作兜底（老片/无 TMDB id 时）
  const LEGACY = [
    { id: 'vidsrc-ir', label: 'VidSrc IR (IMDb)', kind: 'imdb', base: 'https://vidsrc.ir/embed/' },
    { id: 'vidsrc-mov', label: 'VidSrc MOV (IMDb)', kind: 'imdb', base: 'https://vidsrc.mov/embed/' }
  ];

  function cfg() {
    return (global.LiteFlixSettings && global.LiteFlixSettings.get()) || {
      tmdbKey: TMDB_KEY, tmdbBase: 'https://api.themoviedb.org', tmdbProxy: '', lang: 'zh-CN'
    };
  }

  const ID_CACHE_KEY = 'liteflix-tmdb-cache';
  const ANILIST_CACHE_KEY = 'liteflix-anilist-cache';
  const REMOTE_FAIL_KEY = 'liteflix-tmdb-blocked-until';

  function readJson(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v ?? fallback; } catch { return fallback; }
  }
  function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
  }

  // 原站函数 s(e)：给嵌入地址补自动播放 / 音量参数
  function embedParams(url) {
    try {
      const u = new URL(url);
      const set = { autoplay: 'true', autoPlay: 'true', poster: 'false', title: 'false', volume: '1',
        playerVolume: '1', muted: 'false', mute: '0', startMuted: 'false' };
      for (const k in set) u.searchParams.set(k, set[k]);
      return u.href;
    } catch { return url; }
  }

  // 从 JtgFlix 页面地址里取 TMDB id
  function tmdbFromUrl(url) {
    const m = /jtgflix\.xyz\/(?:movie|tv|collection)\/(\d+)/i.exec(String(url || ''));
    return m ? m[1] : null;
  }

  // 从内置的 975 条源站目录建「标题 → TMDB id」映射（离线可用）
  let catalogIndex = null;
  function catalogMap(catalog) {
    const provided = Array.isArray(catalog) && catalog.length ? catalog : null;
    if (catalogIndex && !provided) return catalogIndex;
    if (catalogIndex && provided && Object.keys(catalogIndex).length) return catalogIndex;
    catalogIndex = Object.create(null);
    const list = provided || (typeof sourceCatalog !== 'undefined' ? sourceCatalog : []);
    for (const row of list) {
      if (!Array.isArray(row)) continue;
      const tmdb = tmdbFromUrl(row[1]);
      const title = String(row[2] || '').trim().toLowerCase();
      if (tmdb && title && !(title in catalogIndex)) catalogIndex[title] = tmdb;
    }
    return catalogIndex;
  }

  function normTitle(t) {
    return String(t || '').toLowerCase().replace(/\s*\(\d{4}\)\s*$/, '').replace(/[：:]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function cacheGet(media) {
    const c = readJson(ID_CACHE_KEY, {});
    if (media.imdb && c['imdb:' + String(media.imdb).toLowerCase()]) return c['imdb:' + String(media.imdb).toLowerCase()];
    const t = normTitle(media.name);
    if (t && c['title:' + t]) return c['title:' + t];
    return null;
  }
  function cachePut(media, tmdb) {
    if (!tmdb) return;
    const c = readJson(ID_CACHE_KEY, {});
    if (media.imdb) c['imdb:' + String(media.imdb).toLowerCase()] = String(tmdb);
    const t = normTitle(media.name);
    if (t) c['title:' + t] = String(tmdb);
    writeJson(ID_CACHE_KEY, c);
  }

  // 同步解析：media.tmdb → 页面地址 → 标题目录 → 本地缓存
  function resolveTmdb(media) {
    if (!media) return null;
    if (/^\d{1,10}$/.test(String(media.tmdb || ''))) return String(media.tmdb);
    const fromUrl = tmdbFromUrl(media.url || media.href || '');
    if (fromUrl) return fromUrl;
    const map = catalogMap(media.catalog);
    const keys = [media.name, media.name && media.name.replace(/\s*\(\d{4}\)\s*$/, '')].filter(Boolean);
    for (const k of keys) {
      const hit = map[normTitle(k)];
      if (hit) return hit;
    }
    const cached = cacheGet(media);
    if (cached) return String(cached);
    return null;
  }

  function remoteBlocked() {
    const until = Number(localStorage.getItem(REMOTE_FAIL_KEY) || 0);
    return Number.isFinite(until) && Date.now() < until;
  }
  function markRemoteBlocked() {
    try { localStorage.setItem(REMOTE_FAIL_KEY, String(Date.now() + 60 * 60 * 1000)); } catch {}
  }

  // 可选远程解析：TMDB 搜索（国内网络通常直连不通，失败则 1 小时内不再重试）
  async function resolveTmdbRemote(media, options) {
    const opts = options || {};
    const q = normTitle(media && media.name);
    if (!q) return null;
    if (remoteBlocked() && !opts.force) return null;
    const type = media.type === 'movie' ? 'movie' : 'tv';
    const query = encodeURIComponent(String(media.name || '').replace(/\s*\(\d{4}\)\s*$/, '') || q);
    const url = (global.LiteFlixSettings && global.LiteFlixSettings.tmdbUrl)
      ? global.LiteFlixSettings.tmdbUrl(`/3/search/${type}`, { query })
      : `https://api.themoviedb.org/3/search/${type}?api_key=${cfg().tmdbKey}&language=zh-CN&query=${query}`;
    try {
      const ctl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), opts.timeout || 5000) : null;
      const r = await fetch(url, { signal: ctl ? ctl.signal : undefined });
      if (timer) clearTimeout(timer);
      if (!r.ok) { markRemoteBlocked(); return null; }
      const data = await r.json();
      const hit = (data && data.results || []).find((x) => x && x.id);
      if (!hit) return null;
      cachePut(media, hit.id);
      return String(hit.id);
    } catch {
      markRemoteBlocked();
      return null;
    }
  }

  function order() {
    const byId = Object.create(null);
    for (const l of LINES) byId[l.id] = l;
    const ordered = DEFAULT_ORDER.map((id) => byId[id]).filter(Boolean);
    // 探测到 404 的线路排到最后，避免默认就撞死链
    ordered.sort((a, b) => (a.probe === '404' ? 1 : 0) - (b.probe === '404' ? 1 : 0));
    const rest = LINES.filter((l) => !DEFAULT_ORDER.includes(l.id));
    const setting = cfg();
    const anime = setting.animeLine === false ? [] : [ANIME_LINE];
    return [...ordered, ...rest, ...anime, ...LEGACY.map((l) => ({ ...l, legacy: true }))];
  }

  function build(line, ctx) {
    if (!line || !ctx) return '';
    const id = ctx.id;
    if (!id) return '';
    if (line.kind === 'anilist') {
      if (!/^\d{1,8}$/.test(String(id))) return '';
      const raw = line.tv ? line.tv(id, 1, ctx.episode || 1) : line.movie(id);
      return embedParams(raw);
    }
    if (line.kind === 'imdb') {
      if (!/^tt\d{5,12}$/i.test(String(id))) return '';
      const type = ctx.type === 'movie' ? 'movie' : 'tv';
      const suffix = type === 'tv' ? `/${ctx.season || 1}/${ctx.episode || 1}` : '';
      return `${line.base}${type}/${id}${suffix}`;
    }
    if (!/^\d{1,10}$/.test(String(id))) return '';
    const type = ctx.type === 'movie' ? 'movie' : 'tv';
    const raw = type === 'movie' ? line.movie(id) : line.tv(id, ctx.season || 1, ctx.episode || 1);
    return embedParams(raw);
  }

  // 给定 media，算出每条线是否可用（供 UI 置灰）
  function urlFor(lineOrId, media, ctx) {
    const line = typeof lineOrId === 'string'
      ? (LINES.find((l) => l.id === lineOrId) || LEGACY.find((l) => l.id === lineOrId) ||
         (ANIME_LINE.id === lineOrId ? ANIME_LINE : null))
      : lineOrId;
    if (!line || !media) return '';
    const seed = { type: media.type === 'movie' ? 'movie' : 'tv',
      season: (ctx && ctx.season) || 1, episode: (ctx && ctx.episode) || 1 };
    if (line.kind === 'imdb') return build(line, { ...seed, id: media.imdb });
    if (line.kind === 'anilist') return build(line, { ...seed, id: media.anilist || (ctx && ctx.anilist) });
    return build(line, { ...seed, id: resolveTmdb(media) });
  }

  // 动画：标题 → AniList ID（公开 GraphQL，国内可直连，实测 200）
  async function resolveAnilist(media, options) {
    if (!media) return null;
    if (/^\d{1,8}$/.test(String(media.anilist || ''))) return String(media.anilist);
    const cache = readJson(ANILIST_CACHE_KEY, {}) || {};
    const key = normTitle(media.name);
    if (key && cache[key]) return String(cache[key]);
    const opts = options || {};
    if (!key && !media.name) return null;
    const query = `query($s:String){Media(search:$s,type:ANIME,sort:SEARCH_MATCH){id title{romaji english native}}}`;
    try {
      const ctl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), opts.timeout || 6000) : null;
      const r = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, variables: { s: String(media.name || '').replace(/\s*\(\d{4}\)\s*$/, '') } }),
        signal: ctl ? ctl.signal : undefined
      });
      if (timer) clearTimeout(timer);
      if (!r.ok) return null;
      const data = await r.json();
      const hit = data && data.data && data.data.Media;
      if (!hit || !hit.id) return null;
      if (key) { cache[key] = String(hit.id); writeJson(ANILIST_CACHE_KEY, cache); }
      return String(hit.id);
    } catch {
      return null;
    }
  }

  global.LiteFlixLines = {
    TMDB_KEY, LINES, LEGACY, DEFAULT_ORDER,
    order, embedParams, tmdbFromUrl, catalogMap, resolveTmdb, resolveTmdbRemote, resolveAnilist,
    build, urlFor, cachePut, normTitle, ANIME_LINE
  };
})(typeof window !== 'undefined' ? window : globalThis);
