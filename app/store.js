'use strict';
/*
 * store.js — 本机数据：收藏 / 观看历史 / 缓存片单 / 求片反馈 / 本地资料
 * 一个 key 存整块 JSON，写入一次落盘，避免多处状态打架。
 */
(function (global) {
  const KEY = 'liteflix-v19';
  const LIMIT = { fav: 500, hist: 200, dl: 300, fb: 100 };

  function blank() {
    return { fav: [], hist: [], dl: [], fb: [], profile: { name: '', emoji: '🍿' }, seen: false };
  }
  let state = null;
  function load() {
    if (state) return state;
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      state = Object.assign(blank(), raw || {});
      state.profile = Object.assign({ name: '', emoji: '🍿' }, state.profile || {});
    } catch { state = blank(); }
    return state;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
  }

  function has(list, key) { return list.some((x) => x.key === key); }
  function toggle(list, key, extra) {
    const i = list.findIndex((x) => x.key === key);
    if (i >= 0) { list.splice(i, 1); return false; }
    list.unshift(Object.assign({ key, t: Date.now() }, extra || {}));
    return true;
  }

  const api = {
    favorites() { return load().fav.slice(); },
    isFavorite(key) { return has(load().fav, key); },
    toggleFavorite(key) {
      const s = load();
      const on = toggle(s.fav, key);
      if (s.fav.length > LIMIT.fav) s.fav.length = LIMIT.fav;
      save();
      return on;
    },

    history() { return load().hist.slice(); },
    addHistory(key, extra) {
      const s = load();
      const i = s.hist.findIndex((x) => x.key === key);
      if (i >= 0) s.hist.splice(i, 1);
      s.hist.unshift(Object.assign({ key, t: Date.now() }, extra || {}));
      if (s.hist.length > LIMIT.hist) s.hist.length = LIMIT.hist;
      save();
    },
    clearHistory() { load().hist = []; save(); },

    downloads() { return load().dl.slice(); },
    isDownload(key) { return has(load().dl, key); },
    toggleDownload(key) {
      const s = load();
      const on = toggle(s.dl, key);
      if (s.dl.length > LIMIT.dl) s.dl.length = LIMIT.dl;
      save();
      return on;
    },

    feedback() { return load().fb.slice(); },
    addFeedback(entry) {
      const s = load();
      s.fb.unshift(Object.assign({ id: 'fb' + Date.now(), t: Date.now(), status: '待处理' }, entry || {}));
      if (s.fb.length > LIMIT.fb) s.fb.length = LIMIT.fb;
      save();
      return s.fb[0];
    },
    removeFeedback(id) {
      const s = load();
      s.fb = s.fb.filter((x) => x.id !== id);
      save();
    },

    profile() { return Object.assign({}, load().profile); },
    setProfile(patch) {
      const s = load();
      s.profile = Object.assign({}, s.profile, patch || {});
      save();
      return Object.assign({}, s.profile);
    },

    markSeen() { const s = load(); s.seen = true; save(); },

    // 清掉本机数据（收藏/历史/缓存/求片），不碰设置和片库
    clearAll() { state = blank(); save(); global.LiteFlixResume?.createPersistence(global.localStorage).clear(); }
  };

  global.LiteFlixStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
