'use strict';
/* settings.js — LiteFlix 本地设置（localStorage） */
(function (global) {
  const KEY = 'liteflix-settings-v1';
  const DEFAULT = {
    tmdbKey: 'c0b79a81a6aa67a832364e4a44df5319',
    tmdbBase: 'https://api.themoviedb.org',
    tmdbProxy: '',          // 可填 {url} 模板，例如 https://my-cors.example/?{url}
    lang: 'zh-CN',
    wifiOnly: false,        // 只限制在线播放，不影响本地缓存
    autoSkip: true,         // 线路 12 秒没加载出来自动换下一条
    probeOnOpen: true,      // 打开播放器前先探测线路可达性
    animeLine: true,        // 显示 videasy 动画线路
    // 片库热更新：GitHub 上是唯一真源（Enoseboy/liteflix-catalog），每天采集后覆盖
    catalogConfigUrl: 'https://raw.githubusercontent.com/Enoseboy/liteflix-catalog/main/config.json',
    // 主地址连不上时的镜像（jsDelivr 走 Fastly 节点，国内多数线路可达）
    catalogMirror: 'https://gh-proxy.com/https://raw.githubusercontent.com/Enoseboy/liteflix-catalog/main/config.json,https://ghproxy.net/https://raw.githubusercontent.com/Enoseboy/liteflix-catalog/main/config.json,https://fastly.jsdelivr.net/gh/Enoseboy/liteflix-catalog@main/config.json'
  };

  function get() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch {}
    return Object.assign({}, DEFAULT, saved);
  }
  function set(patch) {
    const next = Object.assign(get(), patch || {});
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {}
    return next;
  }
  function reset() {
    try { localStorage.removeItem(KEY); } catch {}
    return get();
  }
  // 把 TMDB API 地址按设置拼好（含可选代理模板）
  function tmdbUrl(path, params) {
    const c = get();
    const qs = new URLSearchParams(Object.assign({ api_key: c.tmdbKey, language: c.lang || 'zh-CN' }, params || {}));
    let url = `${(c.tmdbBase || DEFAULT.tmdbBase).replace(/\/+$/, '')}${path}?${qs.toString()}`;
    const proxy = (c.tmdbProxy || '').trim();
    if (proxy) url = proxy.includes('{url}') ? proxy.replace('{url}', encodeURIComponent(url)) : proxy.replace(/\/+$/, '') + '/' + url;
    return url;
  }

  function canStream(bridge) {
    if (get().wifiOnly !== true) return true;
    try { return !!bridge && bridge.isPlaybackOnWifi() === true; }
    catch { return false; }
  }

  global.LiteFlixSettings = { get, set, reset, tmdbUrl, canStream, DEFAULT };
})(typeof window !== 'undefined' ? window : globalThis);
