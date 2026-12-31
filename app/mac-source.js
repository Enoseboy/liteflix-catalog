'use strict';
/*
 * mac-source.js — LiteFlix v2.0 直连片源层
 *
 * 数据来源：苹果CMS V10 标准 JSON 接口（LibreTV / MoonTV 那一套公开生态）。
 *   {api}/api.php/provide/vod/?ac=detail&wd=片名     搜索
 *   {api}/api.php/provide/vod/?ac=detail&ids=12345   按 vod_id 取详情
 * 返回体里 vod_play_from 用 $$$ 分隔来源，vod_play_url 用 $$$ 分隔，每条再用 #
 * 分隔剧集，每集是「第01集$https://…/index.m3u8」。这里只收 m3u8 直链，
 * 嵌入页（iframe）那种播放页一律丢掉。
 *
 * 2026-12-12 实测（本机直连，不走代理）：非凡/百度/豪华/光速 四家接口与分片全通，
 * CDN 全是 Access-Control-Allow-Origin: *，不需要 Referer，也不需要反代。
 * 量子/索尼/暴风/闪电/天空/快看/极速/如意/魔都/红牛 这些域名当天全挂，不进清单。
 */
(function (global) {
  const UA_OK = true;

  // 内置兜底：探测过能用的四家，顺序就是默认优先级。
  // 真正的清单在 GitHub 的 sources.json，改那边就能加站/换域名，不用重新发版。
  const DEFAULT_SITES = [
    { id: 'ffzy', name: '非凡', api: 'https://api.ffzyapi.com' },
    { id: 'bdzy', name: '百度', api: 'https://api.apibdzy.com' },
    { id: 'hhzy', name: '豪华', api: 'https://hhzyapi.com' },
    { id: 'guangsu', name: '光速', api: 'https://api.guangsuapi.com' }
  ];
  const SITES = DEFAULT_SITES.map((s) => ({ id: s.id, name: s.name, api: s.api }));

  const SOURCES_URL = 'https://raw.githubusercontent.com/Enoseboy/liteflix-catalog/main/sources.json';
  const K_SRC = 'liteflix-sources-v2';
  const SRC_TTL = 30 * 60 * 1000;   // 30 分钟，和直播清单对齐

  function readSrcCache() {
    try { return JSON.parse(localStorage.getItem(K_SRC) || 'null'); } catch (e) { return null; }
  }

  // 把清单灌进内置表和原生代发表；返回是否成功
  let sourceRevision = 0;
  function applySources(list, notify) {
    const clean = (list || []).filter((s) => s && /^[a-z0-9._-]+$/i.test(s.id || '')
      && /^https:\/\//i.test(s.api || '') && s.on !== false);
    if (!clean.length) return false;
    const before = SITES.map((x) => x.id).join(",");
    const after = clean.slice(0, 12).map((x) => x.id).join(",");
    SITES.length = 0;
    clean.slice(0, 12).forEach((s) => SITES.push({
      id: s.id, name: s.name || s.id, api: String(s.api).replace(/\/+$/, ''),
      kind: s.kind === 'gddyrs' ? 'gddyrs' : undefined
    }));
    const nb = window.LiteFlixNative;
    if (nb && nb.setSources) {
      try { nb.setSources(JSON.stringify(SITES)); } catch (e) { /* 老壳子没有这个方法 */ }
    }
    sourceRevision++;
    searchCache.clear();
    memCache.clear();
    // 真的变了才广播，让界面提示一句；同一份清单反复拉不打扰
    if (notify && before && after !== before) {
      try {
        document.dispatchEvent(new CustomEvent('lf-sources', {
          detail: { n: clean.length, changed: clean.length - before.split(',').length }
        }));
      } catch (e) { /* */ }
    }
    return true;
  }

  function sourcesUrlCandidates(url) {
    return [url, 'https://gh-proxy.com/' + url, 'https://ghproxy.net/' + url];
  }

  async function bootSources() {
    const cached = readSrcCache();
    if (cached && cached.sites) applySources(cached.sites);
    if (cached && Date.now() - (cached.at || 0) < SRC_TTL) return;
    for (const u of sourcesUrlCandidates(SOURCES_URL)) {
      try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 10000);
        let r;
        try { r = await fetch(u + (u.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store', signal: ctl.signal }); }
        finally { clearTimeout(t); }
        if (!r.ok) continue;
        const j = await r.json();
        if (!j || !Array.isArray(j.sites)) continue;
        if (!applySources(j.sites, true)) continue;
        try { localStorage.setItem(K_SRC, JSON.stringify({ at: Date.now(), sites: j.sites })); } catch (e) { /* */ }
        return;
      } catch (e) { /* 试下一个 */ }
    }
  }

  const TIMEOUT = 9000;
  // 并发问全站时不用等满 9 秒：慢的让用户手动切过去再问（resolveOn 走满超时）
  const FANOUT_TIMEOUT = 5000;
  const memCache = new Map(); // `${site}|${tmdbKey}|${season}|${ep}` -> resolved
  const TTL = 30 * 60 * 1000;

  function now() { return Date.now(); }

  // —— 片名归一化：去季号、去标点、去「(2010)」这类尾巴 ——
  function norm(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/第[一二三四五六七八九十\d]+季/g, '')
      .replace(/season\s*\d+/gi, '')
      .replace(/[（(]\s*\d{4}\s*[)）]/g, '')
      .replace(/[\s·:：,，.。!！?？'‘’"“”\-_/\\|《》〈〉「」『』【】\[\]()（）]+/g, '')
      .trim();
  }

  // 接口本身不带 CORS 头，页面里直连会被浏览器拦。壳子会把
  // https://mac-api.liteflix.local/<site>/ 反代成真接口并补上 CORS（见 MainActivity.serveMac）。
  let apiOverride = '';
  function apiBase(site) {
    if (site && site.kind === 'gddyrs') return site.api.replace(/\/+$/, '');
    if (apiOverride) return apiOverride.replace(/\/+$/, '') + '/' + site.id;
    const nb = global.LiteFlixNative;
    if (nb && typeof nb.macProxy === 'function') {
      try { return String(nb.macProxy()).replace(/\/+$/, '') + '/' + site.id; } catch (e) { /* */ }
    }
    return site.api.replace(/\/+$/, '');
  }

  async function getJSON(site, params, timeout) {
    const qs = Object.keys(params)
      .map((k) => k + '=' + encodeURIComponent(params[k]))
      .join('&');
    const url = apiBase(site) + '/api.php/provide/vod/?' + qs;
    // 壳子的代发请求是 shouldInterceptRequest 造出来的，abort() 不一定能掐断，
    // 所以除了 signal 再加一道 Promise.race 的硬超时，界面不会被某一家拖死。
    const ctl = new AbortController();
    const ms = timeout || TIMEOUT;
    let timer = null;
    const work = (async () => {
      const res = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      const body = JSON.parse(text);
      if (!body || !Array.isArray(body.list)) throw new Error('bad body');
      return body;
    })();
    const guard = new Promise((_, reject) => {
      timer = setTimeout(() => {
        try { ctl.abort(); } catch (e) { /* */ }
        reject(new Error('timeout'));
      }, ms);
    });
    try {
      return await Promise.race([work, guard]);
    } finally {
      clearTimeout(timer);
    }
  }

  // 「第01集$url#第02集$url」→ [{ n, label, url }]
  function chineseNumber(value) {
    if (/^\d+$/.test(value)) return Number(value);
    const digits = {'零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
    let sum=0, digit=0;
    for (const c of value) {
      if (c in digits) digit=digits[c];
      else if (c==='十'||c==='百') { sum+=(digit||1)*(c==='十'?10:100); digit=0; }
      else return null;
    }
    return sum+digit;
  }
  function splitEpisodes(raw) {
    const out = [];
    const seen = new Set();
    let implicit = 0;
    const parts = String(raw || '').split('#');
    for (const part of parts) {
      const at = part.indexOf('$');
      if (at < 0) continue;
      const label = part.slice(0, at).trim();
      const url = part.slice(at + 1).trim();
      if (!/^https?:\/\//i.test(url)) continue;
      // 人生（gddyrs）的线路有一类是 https://gddyrs.cc/api/m3u8?origin=… 返回的就是 m3u8
      if (!/(\.m3u8|\/api\/m3u8)(\?|$)/i.test(url)) continue;
      if (/预告|花絮|片段|特辑|trial|trailer/i.test(label)) continue;
      const seasonEpisode = /^S(\d{1,3})E(\d{1,4})(?:\b|[._ -])/i.exec(label + ' ');
      const chineseEpisode = /第\s*([零〇一二两三四五六七八九十百\d]+)\s*集/.exec(label);
      const chineseSeason = /第\s*([零〇一二两三四五六七八九十百\d]+)\s*季/.exec(label);
      const num = seasonEpisode ? [seasonEpisode[0], seasonEpisode[2]] : chineseEpisode ? [chineseEpisode[0], chineseNumber(chineseEpisode[1])] : null
        || /^ep(?:isode)?[\s._-]*(\d{1,4})$/i.exec(label)
        || /^(?!480$|720$)(\d{1,3})$/.exec(label);
      if (!num && /第.*集|^S\d+E/i.test(label)) continue;
      const n = num ? Number(num[1]) : ++implicit;
      const season = seasonEpisode ? Number(seasonEpisode[1]) : chineseSeason ? chineseNumber(chineseSeason[1]) : null;
      const key = JSON.stringify([season,n,!!num]);
      if (!Number.isInteger(n) || n < 1 || seen.has(key)) continue;
      seen.add(key);
      out.push({
        n,
        numberExplicit: !!num,
        season,
        label: label || '第' + (out.length + 1) + '集',
        url
      });
    }
    return out;
  }

  // 一条 vod → [{ from, episodes }]，只保留有 m3u8 的来源
  function playGroups(vod) {
    const froms = String(vod.vod_play_from || '').split('$$$');
    const urls = String(vod.vod_play_url || '').split('$$$');
    const groups = [];
    urls.forEach((raw, i) => {
      const eps = splitEpisodes(raw);
      if (!eps.length) return;
      const trial = eps.every((e) => /预告|花絮|片段|特辑|trial|trailer/i.test(e.label));
      groups.push({ from: (froms[i] || 'm3u8').trim(), episodes: eps, trial });
    });
    return groups;
  }

  function score(vod, media) {
    const want = norm(media.name);
    const got = norm(vod.vod_name);
    let s = 0;
    if (!want || !got) return -1;
    if (want === got) s += 100;
    else if (got.startsWith(want) || want.startsWith(got) || got.endsWith(want)) s += 40;
    else if (got.includes(want) || want.includes(got)) s += 22;
    else return -1;
    const year = parseInt(vod.vod_year, 10) || 0;
    if (year && media.year) s += year === Number(media.year) ? 40 : -12 * Math.min(3, Math.abs(year - Number(media.year)));
    if (media.type === 'tv' && /综艺|动漫|动画/.test(String(vod.vod_class || '') + String(vod.vod_name))) s -= 15;
    const groups = playGroups(vod);
    if (!groups.length) s -= 60;
    if (groups.length && groups.every((g) => g.trial)) s -= 55;
    return s;
  }

  // 人生（gddyrs.cc）：搜索 /api/video_list，详情 /api/video 直接给 PlayUrlList。
  // 实测接口和所有线路 CDN 都带 Access-Control-Allow-Origin: *，不需要壳子代发。
  // 它返回的不是苹果CMS结构，这里转成合成 vod，复用下面的 playGroups / pickEpisode / score。
  function gddyrsFetchJSON(url, timeout) {
    const ctl = new AbortController();
    const ms = timeout || TIMEOUT;
    let timer = null;
    const work = (async () => {
      const res = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    })();
    const guard = new Promise((_, reject) => {
      timer = setTimeout(() => {
        try { ctl.abort(); } catch (e) { /* */ }
        reject(new Error('timeout'));
      }, ms);
    });
    return Promise.race([work, guard]).finally(() => clearTimeout(timer));
  }

  function gddyrsNameScore(item, media) {
    const want = norm(media.name);
    const got = norm(item && item.name);
    if (!want || !got) return -1;
    let s = 0;
    if (want === got) s += 100;
    else if (got.startsWith(want) || want.startsWith(got) || got.endsWith(want)) s += 40;
    else if (got.includes(want) || want.includes(got)) s += 22;
    else return -1;
    const year = parseInt(item && item.year, 10) || 0;
    if (year && media.year) s += year === Number(media.year) ? 40 : -12 * Math.min(3, Math.abs(year - Number(media.year)));
    return s;
  }

  function gddyrsPic(pic) {
    if (!pic) return '';
    if (typeof pic === 'string') return /^https?:\/\//i.test(pic) ? pic : '';
    const u = pic.oss_url || pic.url || '';
    return /^https?:\/\//i.test(u) ? u : '';
  }

  function gddyrsToVod(item, detail) {
    const d = (detail && detail.data) || {};
    const lists = Array.isArray(detail && detail.PlayUrlList) ? detail.PlayUrlList : [];
    const froms = [];
    const urls = [];
    lists.forEach((line) => {
      const eps = (line && Array.isArray(line.List)) ? line.List : [];
      const parts = [];
      eps.forEach((ep) => {
        if (!ep || !ep.url) return;
        let u = String(ep.url).trim();
        if (!/^https?:\/\//i.test(u)) u = 'https://gddyrs.cc' + (u.charAt(0) === '/' ? '' : '/') + u;
        const label = String(ep.title || ('第' + (parts.length + 1) + '集')).trim();
        parts.push(label + '$' + u);
      });
      if (!parts.length) return;
      froms.push(String(line.Origin || line.origin || ('线路' + (froms.length + 1))).trim());
      urls.push(parts.join('#'));
    });
    const catMap = { dianying: '电影', dianshiju: '电视剧', dongman: '动漫', zongyi: '综艺', duanju: '短剧' };
    const category = String(d.category || item.category || '');
    return {
      vod_id: String(item.id || d.id || ''),
      vod_name: String(d.name || item.name || ''),
      vod_year: String(d.year || item.year || ''),
      vod_pic: gddyrsPic(d.pic) || gddyrsPic(item.pic),
      vod_remarks: String(d.remark || item.remark || ''),
      vod_class: catMap[category] || category,
      vod_play_from: froms.join('$$$'),
      vod_play_url: urls.join('$$$')
    };
  }

  async function findGddyrs(site, media, timeout) {
    const query = site.api.replace(/\/+$/, '') + '/api/video_list?name=' + encodeURIComponent(media.name) + '&page=1&page_size=10';
    const body = await gddyrsFetchJSON(query, timeout);
    const list = (body && Array.isArray(body.list)) ? body.list : [];
    const ranked = list.map((it) => ({ it, s: gddyrsNameScore(it, media) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 3);
    let best = null;
    let bestScore = -1;
    const docs = await Promise.all(ranked.map((row) =>
      gddyrsFetchJSON(site.api.replace(/\/+$/, '') + '/api/video?id=' + encodeURIComponent(String(row.it.id)), timeout)
        .then((detail) => gddyrsToVod(row.it, detail))
        .catch(() => null)
    ));
    docs.forEach((vod) => {
      if (!vod) return;
      const s = score(vod, media);
      if (s > bestScore) { bestScore = s; best = vod; }
    });
    if (!best || bestScore < 30) return null;
    const groups = playGroups(best);
    if (!groups.length) return null;
    return { site, vod: best, groups, score: bestScore };
  }

  async function searchGddyrs(site, keyword, timeout, limit) {
    const query = site.api.replace(/\/+$/, '') + '/api/video_list?name=' + encodeURIComponent(keyword) + '&page=1&page_size=10';
    const body = await gddyrsFetchJSON(query, timeout);
    const list = (body && Array.isArray(body.list)) ? body.list : [];
    const want = norm(keyword);
    const ranked = list.slice().sort((a, b) => gddyrsNameScore(b, { name: keyword }) - gddyrsNameScore(a, { name: keyword })).slice(0, Math.min(4, limit || 20));
    const picked = ranked.filter((it) => {
      const nm = norm(it.name);
      return nm && (!want || nm.includes(want) || want.includes(nm));
    });
    const docs = await Promise.all(picked.map((it) =>
      gddyrsFetchJSON(site.api.replace(/\/+$/, '') + '/api/video?id=' + encodeURIComponent(String(it.id)), timeout)
        .then((detail) => gddyrsToVod(it, detail))
        .catch(() => null)
    ));
    return docs.filter((vod) => vod && playGroups(vod).length);
  }

  // 在一家站点里按片名找最合适的一条
  async function findOnSite(site, media, timeout, opts) {
    if (site && site.kind === 'gddyrs') return findGddyrs(site, media, timeout);
    const deadline = now() + (timeout || TIMEOUT);
    const remaining = () => Math.max(0, deadline - now());
    const query = (params) => {
      const ms = remaining();
      if (!ms) throw new Error('timeout');
      return getJSON(site, params, ms);
    };
    // 在线搜索条目的 key 带着原站 vod_id；同站解析应先取这条，
    // 否则重搜同名影片可能选到另一版本或无播放字段的条目。
    const onlineKey = /^on:([^:]+):(.+)$/.exec(String(media.key || ''));
    if (onlineKey && onlineKey[1] === site.id && /^[a-z0-9._-]+$/i.test(onlineKey[2])) {
      try {
        const detail = await query({ ac: 'detail', ids: onlineKey[2] });
        const exact = detail.list.find((vod) => String(vod.vod_id) === onlineKey[2]);
        if (exact && norm(exact.vod_name) === norm(media.name)
            && (!media.year || !exact.vod_year || Number(exact.vod_year) === Number(media.year))) {
          const groups = playGroups(exact);
          if (groups.length) return { site, vod: exact, groups, score: score(exact, media) };
        }
      } catch (e) { /* 条目已下架或详情不可用，继续按名称搜索 */ }
    }
    if (!remaining()) return null;
    const body = await query({ ac: 'detail', wd: media.name });
    const ranked = body.list.map((vod) => ({ vod, s: score(vod, media) }))
      .filter((row) => row.s >= 30).sort((a, b) => b.s - a.s).slice(0, 5);
    for (const row of ranked) {
      if (!remaining()) return null;
      let vod = row.vod;
      let groups = playGroups(vod);
      // 有些站点搜索接口不给 play_url，需要按 id 再取一次。
      if (!groups.length && vod.vod_id) {
        try {
          const again = await query({ ac: 'detail', ids: String(vod.vod_id) });
          vod = again.list.find((item) => String(item.vod_id) === String(vod.vod_id)) || vod;
          groups = playGroups(vod);
        } catch (e) { /* 继续检查下一个候选 */ }
      }
      if (groups.length) return { site, vod, groups, score: row.s };
    }
    return null;
  }

  // 计数和选集共享季范围；无季号条目沿用当前季，但不与显式编号混计。
  function seasonEpisodes(group, season) {
    const entries = group.episodes.filter(e =>
      (e.season == null || e.season === Number(season)) &&
      !/预告|花絮|片段|特辑|trial|trailer/i.test(e.label));
    return group.episodes.some(e => e.numberExplicit) ? entries.filter(e => e.numberExplicit) : entries;
  }

  // 优先正片和明确编号。缺集不能借用另一个明确编号的数组位置。
  function pickEpisode(groups, season, episode) {
    let best = null;
    let rank = Infinity;
    for (const g of groups) {
      const entries = seasonEpisodes(g, season);
      for (const e of entries) {
        if (e.n !== Number(episode)) continue;
        const trial = g.trial || /预告|花絮|片段|特辑|trial|trailer/i.test(e.label);
        if (trial) continue;
        const priority = e.numberExplicit ? 0 : 1;
        if (priority >= rank) continue;
        rank = priority;
        best = { group: trial && !g.trial ? {...g, trial: true} : g, episode: e, total: entries.reduce((max, entry) => Math.max(max, entry.n || 0), 0) };
      }
    }
    return best;
  }

  // 主入口：并发问四家，谁先给出可用结果就用谁；其它家的结果留在缓存里备用
  async function resolve(media, opts) {
    const season = (opts && opts.season) || 1;
    const episode = (opts && opts.episode) || 1;
    const revision = sourceRevision;
    const cacheKey = media.key + '|' + season + '|' + episode;
    const cached = memCache.get(cacheKey);
    if (cached && !opts?.fresh && now() - cached.at < TTL) return cached.value;

    const attempts = SITES.map((site) =>
      findOnSite(site, media, FANOUT_TIMEOUT, { season, episode }).then((hit) => {
        if (!hit) return null;
        const picked = pickEpisode(hit.groups, season, episode);
        if (!picked) return null;
        return {
          site: hit.site,
          score: hit.score,
          vodId: hit.vod.vod_id,
          vodName: hit.vod.vod_name,
          vodYear: hit.vod.vod_year,
          remark: hit.vod.vod_remarks || '',
          source: picked.group.from,
          url: picked.episode.url,
          label: picked.episode.label,
          episodeNumber: picked.episode.n,
          episodeExplicit: picked.episode.numberExplicit,
          trial: picked.group.trial,
          total: picked.total,
          groups: hit.groups
        };
      }).catch(() => null)
    );

    const results = await Promise.all(attempts);
    const alive = results.filter(Boolean)
      .map((r, i) => ({ r, i }))
      .sort((a, b) => (b.r.score - a.r.score) || (a.i - b.i))
      .map((x) => x.r);
    if (!alive.length) return null;
    const value = { primary: alive[0], all: alive };
    if (revision === sourceRevision) memCache.set(cacheKey, { at: now(), value });
    return value;
  }

  // 只刷新单家：用户手动切源时用，绕开缓存
  async function resolveOn(siteId, media, opts) {
    const site = SITES.find((s) => s.id === siteId);
    if (!site) return null;
    const season = (opts && opts.season) || 1;
    const episode = (opts && opts.episode) || 1;
    const hit = await findOnSite(site, media, undefined, { season, episode });
    if (!hit) return null;
    const picked = pickEpisode(hit.groups, season, episode);
    if (!picked) return null;
    return {
      site, score: hit.score, vodId: hit.vod.vod_id, vodName: hit.vod.vod_name, vodYear: hit.vod.vod_year,
      remark: hit.vod.vod_remarks || '', source: picked.group.from, url: picked.episode.url,
      label: picked.episode.label, episodeNumber: picked.episode.n,
      episodeExplicit: picked.episode.numberExplicit, trial: picked.group.trial,
      total: picked.total, groups: hit.groups
    };
  }

  // 全量列表（用于「搜索」页在没有本地结果时兜底）
  async function search(siteId, keyword, limit) {
    const site = SITES.find((s) => s.id === siteId) || SITES[0];
    let list;
    if (site.kind === 'gddyrs') list = await searchGddyrs(site, keyword, TIMEOUT, limit || 20);
    else {
      const body = await getJSON(site, { ac: 'detail', wd: keyword }, TIMEOUT);
      list = body.list || [];
    }
    return list.slice(0, limit || 20).map((vod) => ({
      site: site.id,
      siteName: site.name,
      vodId: vod.vod_id,
      name: vod.vod_name,
      year: vod.vod_year,
      pic: vod.vod_pic,
      remark: vod.vod_remarks,
      groups: playGroups(vod)
    }));
  }

  // —— 片源里搜片：本地片库没有的片，用它联网搜 ——
  // 一条 vod 压成一张可播放的「在线片」；没 m3u8 的直接丢掉
  function toOnlineHit(site, vod) {
    const groups = playGroups(vod);
    if (!groups.length) return null;
    const picked = pickEpisode(groups, 1, 1);
    if (!picked) return null;
    const name = String(vod.vod_name || '').trim();
    if (!name) return null;
    // 首季展示与实际选集保持一致，最大显式集号保留缺集入口。
    const total = picked.total;
    const category = String(vod.type_name || vod.vod_class || '');
    const type = /电影|movie|film/i.test(category) ? 'movie'
      : /剧|动漫|动画|综艺|电视|series|tv/i.test(category) ? 'tv'
      : total > 1 || picked.episode.season != null ? 'tv' : 'movie';
    return {
      site: { id: site.id, name: site.name, api: site.api },
      vodId: String(vod.vod_id || ''),
      key: 'on:' + site.id + ':' + (String(vod.vod_id || '') || norm(name)),
      name,
      year: String(vod.vod_year || '').trim(),
      type,
      pic: /^https?:\/\//i.test(String(vod.vod_pic || '')) ? String(vod.vod_pic) : '',
      remark: String(vod.vod_remarks || ''),
      groups,
      episodes: total,
      url: picked.episode.url,
      label: picked.episode.label,
      from: picked.group.from
    };
  }

  const SEARCH_TTL = 10 * 60 * 1000;
  const searchCache = new Map();

  // 并发问每一家，同名同年合成一条，并把多出来的来源记进 also
  async function searchSites(keyword, opts) {
    const kw = String(keyword || '').trim();
    if (kw.length < 2) return [];
    const revision = sourceRevision;
    const ck = 'kw|' + kw.toLowerCase();
    const hit = searchCache.get(ck);
    if (hit && now() - hit.at < SEARCH_TTL) return hit.value;

    const timeout = (opts && opts.timeout) || 7000;
    const limit = (opts && opts.limit) || 24;
    const parts = await Promise.all(SITES.map((site) =>
      (site.kind === 'gddyrs'
        ? searchGddyrs(site, kw, timeout, limit)
        : getJSON(site, { ac: 'detail', wd: kw }, timeout).then((body) => body.list || []))
        .then((list) => (list || []).map((v) => toOnlineHit(site, v)).filter(Boolean))
        .catch(() => [])
    ));

    const merged = new Map();
    parts.forEach((list) => {
      list.forEach((h) => {
        const k = norm(h.name) + '|' + h.year;
        const had = merged.get(k);
        if (!had) {
          merged.set(k, Object.assign({}, h, { also: [h.site.name], sources: [h] }));
          return;
        }
        if (had.also.indexOf(h.site.name) < 0) {
          had.also.push(h.site.name);
          had.sources.push(h);
        }
      });
    });

    const want = norm(kw);
    const value = Array.from(merged.values()).map((h) => {
      const got = norm(h.name);
      let s = 0;
      if (got === want) s += 100;
      else if (got.indexOf(want) === 0 || want.indexOf(got) === 0) s += 45;
      else if (got.indexOf(want) >= 0 || want.indexOf(got) >= 0) s += 25;
      s += Math.min(24, h.also.length * 6 + Math.min(h.episodes, 40) / 2);
      return Object.assign(h, { score: Math.round(s) });
    }).sort((a, b) => (b.score - a.score) || ((Number(b.year) || 0) - (Number(a.year) || 0)))
      .slice(0, limit);

    if (revision === sourceRevision) searchCache.set(ck, { at: now(), value });
    return value;
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootSources);
    else setTimeout(bootSources, 0);
  }

  global.LiteFlixMac = {
    SITES, resolve, resolveOn, search, searchSites, toOnlineHit, playGroups, splitEpisodes, norm, score, bootSources,
    apiBase, setApiOverride: (v) => { apiOverride = String(v || ''); memCache.clear(); },
    _cache: memCache, UA_OK
  };
})(window);
