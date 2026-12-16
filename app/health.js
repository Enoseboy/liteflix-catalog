'use strict';
/*
 * health.js — 线路健康探测 + 排序 + 自动跳线
 *
 * no-cors 探测只判断连接，不读取或承诺播放。跨域不透明响应标为 unknown，
 * 即使可读的 2xx 也只供内部排序使用，不作为网页已播放的证据。
 */
(function (global) {
  const KEY = 'liteflix-health-v2'; // v1 把不透明响应记成 ok，不能沿用
  const TTL = 30 * 60 * 1000;       // 结果缓存 30 分钟
  const TIMEOUT = 8000;             // 单条探测超时

  function read() {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; }
  }
  function write(map) {
    try { localStorage.setItem(KEY, JSON.stringify(map)); } catch {}
  }

  function get(line) {
    if (!line) return null;
    const entry = read()[line.id];
    if (!entry || typeof entry.t !== 'number') return null;
    if (Date.now() - entry.t > TTL) return null;
    return entry.s;
  }
  function set(line, status) {
    if (!line || !line.id) return;
    const map = read();
    map[line.id] = { s: status, t: Date.now() };
    write(map);
  }
  function forget(line) {
    const map = read();
    delete map[line && line.id];
    write(map);
  }

  async function reachable(url, timeout) {
    if (!url) return 'missing';
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeout || TIMEOUT) : null;
    try {
      const response = await fetch(url, {
        mode: 'no-cors', cache: 'no-store', credentials: 'omit',
        redirect: 'follow', signal: ctl ? ctl.signal : undefined
      });
      if (!response || response.type === 'opaque' || response.type === 'opaqueredirect' || response.status === 0) return 'unknown';
      return response.ok ? 'ok' : 'fail';
    } catch {
      return 'fail';
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // 单条探测：先算出这条线在当前影片下的地址，再试可达性
  async function probe(line, media, ctx) {
    const useCtx = ctx || {};
    if (line && line.kind === 'anilist' && global.LiteFlixLines) {
      // 动画线路要先拿到 AniList ID
      const anilist = await global.LiteFlixLines.resolveAnilist(media, useCtx);
      if (!anilist) { set(line, 'missing'); return { status: 'missing', url: '' }; }
      if (!media.anilist) media.anilist = String(anilist);
      const url = global.LiteFlixLines.urlFor(line, media, Object.assign({}, useCtx, { anilist }));
      const status = await reachable(url);
      set(line, status);
      return { status, url };
    }
    const url = global.LiteFlixLines ? global.LiteFlixLines.urlFor(line, media, useCtx) : '';
    if (!url) { set(line, 'missing'); return { status: 'missing', url: '' }; }
    const status = await reachable(url);
    set(line, status);
    return { status, url };
  }

  // 并发 4 条一批探测全部线路
  async function probeAll(lines, media, ctx, options) {
    const opts = options || {};
    const list = (lines || []).filter((l) => !opts.skipLegacy || !l.legacy);
    const results = {};
    const batch = opts.concurrency || 4;
    for (let i = 0; i < list.length; i += batch) {
      const group = list.slice(i, i + batch);
      const settled = await Promise.all(group.map((l) => probe(l, media, ctx).catch(() => ({ status: 'fail' }))));
      group.forEach((l, idx) => { results[l.id] = settled[idx].status; });
    }
    return results;
  }

  // ok 优先，未探测居中，缺 ID 与失败靠后
  const WEIGHT = { ok: 0, unknown: 1, missing: 2, fail: 3 };
  function rank(lines, media, ctx) {
    const scored = (lines || []).map((line, index) => {
      const known = get(line);
      const usable = global.LiteFlixLines ? !!global.LiteFlixLines.urlFor(line, media, ctx) : false;
      const status = known || (usable ? 'unknown' : 'missing');
      return { line, index, status, weight: WEIGHT[status] === undefined ? 1 : WEIGHT[status] };
    });
    scored.sort((a, b) => (a.weight - b.weight) || (a.index - b.index));
    return scored.map((x) => x.line);
  }

  // 第一次可用的线路（自动跳线落点）
  function firstUsable(lines, media, ctx) {
    for (const line of rank(lines, media, ctx)) {
      const status = get(line);
      if (status === 'fail') continue;
      if (global.LiteFlixLines && !global.LiteFlixLines.urlFor(line, media, ctx)) continue;
      if (line.kind === 'anilist') continue; // 需要异步解析，跳过同步挑选
      return line;
    }
    return null;
  }

  global.LiteFlixHealth = { get, set, forget, reachable, probe, probeAll, rank, firstUsable, TTL, TIMEOUT };
})(typeof window !== 'undefined' ? window : globalThis);
