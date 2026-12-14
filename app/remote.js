'use strict';
/*
 * remote.js — 片库热更新（这一层是「资源能一直更新」的关键）
 *
 * 壳子里打包一份片库（catalog-data.js）当兜底。启动时如果配置里给了地址，
 * 就去取一个小的 config.json：
 *   { "catalogVersion": "2026.12.13.0600",
 *     "catalogUrl": "https://…/catalog.json",
 *     "app": { "version": "1.9.1", "url": "https://…/LiteFlix.apk", "notes": "…" },
 *     "notice": "…" }
 * 只有版本比本机新才去下整份片库，下完存进 localStorage 并立刻生效，不用重装 APK。
 *
 * 片库地址可以留给用户自己填（设置 → 片库更新地址），不填就永远用壳子里的版本。
 */
(function (global) {
  const K_REMOTE = 'liteflix-catalog-remote';   // {version, payload}
  const K_CFG = 'liteflix-remote-config';       // {t, config}

  function readJson(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
  }
  function writeJson(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch { return false; }
  }

  function settings() {
    return (global.LiteFlixSettings && global.LiteFlixSettings.get()) || {};
  }
  function def(key) {
    const d = (global.LiteFlixSettings && global.LiteFlixSettings.DEFAULT) || {};
    return d[key] || '';
  }
  function configUrl() {
    const s = settings();
    return String(s.catalogConfigUrl || s.remoteUrl || def('catalogConfigUrl') || '').trim();
  }
  // 主地址拉不到时的备用地址（同一份数据的镜像），国内不同网络能通哪个不一定
  function mirrors() {
    const s = settings();
    return String(s.catalogMirror || def('catalogMirror') || '').split(',').map((x) => x.trim()).filter(Boolean);
  }

  function bundledVersion() {
    const c = global.liteflixCatalog || {};
    return String(c.version || '0');
  }
  function installed() {
    const r = readJson(K_REMOTE);
    return { remote: r, version: String((r && r.version) || bundledVersion()) };
  }

  // 启动时：本机存过的热更新片库比壳子里的新，就换上
  function boot() {
    const r = readJson(K_REMOTE);
    if (!r || !r.payload || !r.payload.items) return false;
    if (Number(r.version.replace(/\D/g, '')) <= Number(bundledVersion().replace(/\D/g, ''))) return false;
    global.liteflixCatalog = r.payload;
    if (global.LiteFlixLibrary && global.LiteFlixLibrary.reset) global.LiteFlixLibrary.reset();
    return true;
  }

  function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), ms);
      promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
    });
  }

  // 拉配置：返回 {skipped} 或 {config, fresh}
  async function fetchConfig(force) {
    const url = configUrl();
    if (!url) return { skipped: true };
    const cached = readJson(K_CFG);
    if (!force && cached && Date.now() - cached.t < 30 * 60 * 1000) return { config: cached.config, cached: true };
    const tries = [url].concat(mirrors());
    let lastErr = null;
    for (const u of tries) {
      try {
        const r = await withTimeout(fetch(u, { cache: 'no-store' }), 9000);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const config = await r.json();
        writeJson(K_CFG, { t: Date.now(), config, via: u });
        return { config, cached: false, via: u };
      } catch (e) {
        lastErr = e;
      }
    }
    const msg = String((lastErr && lastErr.message) || lastErr || '连不上');
    if (cached) return { config: cached.config, cached: true, error: msg };
    return { error: msg, tried: tries.length };
  }

  // 完整检查：配置 → 需要就下整份片库 → 应用
  async function check(options) {
    const opts = options || {};
    const got = await fetchConfig(!!opts.force);
    if (got.skipped) return { skipped: true, message: '没有配置片库更新地址' };
    if (!got.config) return { ok: false, message: got.error ? '连不上更新地址（' + got.error + '）' : '拿不到配置' };

    const config = got.config;
    const local = installed().version;
    const target = String(config.catalogVersion || '');
    const app = config.app || null;
    const result = { ok: true, config, localVersion: local, targetVersion: target, changed: false, app };

    if (!target || !config.catalogUrl || Number(target.replace(/\D/g, '')) <= Number(local.replace(/\D/g, ''))) {
      result.message = target ? '片库已是最新（' + local + '）' : '配置里没有片库版本号';
      return result;
    }
    try {
      const sep = config.catalogUrl.includes('?') ? '&' : '?';
      const target0 = config.catalogUrl + sep + 't=' + Date.now();
      const tries = /^https:\/\/raw\.githubusercontent\.com\//.test(target0)
        ? [target0, 'https://gh-proxy.com/' + target0, 'https://ghproxy.net/' + target0]
        : [target0];
      let payload = null, lastErr = null;
      for (const u of tries) {
        try {
          const r = await withTimeout(fetch(u, { cache: 'no-store' }), 30000);
          if (!r.ok) throw new Error('HTTP ' + r.status);
          payload = await r.json();
          break;
        } catch (e) { lastErr = e; }
      }
      if (!payload) throw lastErr || new Error('下载失败');
      if (!payload || !payload.items) throw new Error('片库格式不对');
      if (!writeJson(K_REMOTE, { version: target, t: Date.now(), payload })) throw new Error('本机存储已满');
      global.liteflixCatalog = payload;
      if (global.LiteFlixLibrary && global.LiteFlixLibrary.reset) global.LiteFlixLibrary.reset();
      result.changed = true;
      result.message = '片库已更新到 ' + target;
    } catch (e) {
      result.ok = false;
      result.message = '下载片库失败（' + String(e && e.message || e) + '）';
    }
    return result;
  }

  function clearRemote() {
    try { localStorage.removeItem(K_REMOTE); localStorage.removeItem(K_CFG); } catch {}
  }

  global.LiteFlixRemote = { boot, check, fetchConfig, installed, bundledVersion, clearRemote, configUrl };
})(typeof window !== 'undefined' ? window : globalThis);
